import { randomUUID } from 'node:crypto'
import { BrowserWindow, type WebContents } from 'electron'
import { getAgentEntry } from '@shared/agentTable'
import type { HandoffSource, HistoryListing, SessionMeta } from '@shared/types/session'
import type { TranscriptAction, TranscriptEvent } from '@shared/types/transcript'
import { IpcChannel, type SessionEnvelope, type SessionOpenStep } from '@shared/ipc'
import {
  openAcpSession,
  type AgentSessionInfo,
  type OpenedSession,
  type RestoreRequest
} from '../acp/connection'
import { projectsStore, sessionTitleStore } from '../persistence/store'
import {
  listSnapshotsForProject,
  loadSnapshot,
  readRecordsForProject,
  renameSnapshotTitle,
  softDeleteSnapshot
} from '../persistence/snapshot'
import { RESTORE_UNSUPPORTED_MARKER } from '@shared/restoreMarker'
import { buildHistoryEntries } from './historyEntries'
import { renameEverywhere } from './sessionRename'
import { runConnectPreflight } from './connectPreflight'
import { describeAdapterError, pruneOldAdapters, removeAdapters, waitForAdapterRemoval } from './acpCacheService'
import { ADAPTER_BUSY_MARKER } from '@shared/acpCache'
import { notePlanUsageActivity } from './planUsageService'
import { clearChatBusy, setChatBusy } from './keepAwakeService'
import { initialTranscriptState, transcriptReducer, type TranscriptState } from '@shared/transcriptState'
import { titleFromPrompt, type RemoteTabEntry } from '@shared/remote'

/**
 * 1タブ = 1 ACP セッションのランタイム状態をプロジェクト横断で保持し、
 * イベントを sessionId で webContents へルーティングする。
 */
const tabs = new Map<string, LiveTab>()

/** タブのイベントを受け取る、スマートフォンへの配信。 */
export interface TabListener {
  event(event: TranscriptEvent): void
  closed(): void
}

interface LiveTab {
  projectId: string
  webContents: WebContents
  opened: OpenedSession
  /** renderer と同じ reducer で組み立てた、いまのトランスクリプト。スマートフォンが途中から開くときに送る。 */
  transcript: TranscriptState
  /** エージェントが付けたタイトル。 */
  title: string | null
  running: boolean
  afterTurn: boolean
  listeners: Set<TabListener>
}

/** `openAcpSession` が返る前に出たイベントの一時置き場。開けたらまとめて送り、失敗したら捨てる。 */
const pendingEvents = new Map<string, TranscriptEvent[]>()

/** ウィンドウ（webContents）ごとに開いているタブ数。 */
function tabCountForWindow(webContents: WebContents): number {
  let count = 0
  for (const tab of tabs.values()) {
    if (tab.webContents === webContents) count++
  }
  return count
}

const MAX_TABS_PER_WINDOW = 10

export type OpenedTab = { sessionId: string; snapshotId: string; meta: SessionMeta }

type OpenProgress = (step: SessionOpenStep, detail?: string) => void

async function startTab(
  projectId: string,
  webContents: WebContents,
  sessionId: string,
  restore?: RestoreRequest,
  onProgress?: OpenProgress,
  continuedFrom?: HandoffSource
): Promise<OpenedTab> {
  if (tabCountForWindow(webContents) >= MAX_TABS_PER_WINDOW) {
    throw new Error('タブは最大10個までです。')
  }
  const project = projectsStore.findSandbox(projectId)
  if (!project) throw new Error(`project not found: ${projectId}`)
  const agent = getAgentEntry(project.agentId)
  if (!agent) throw new Error(`unknown agent: ${project.agentId}`)

  await waitForAdapterRemoval(project.sandboxName)
  await runConnectPreflight(project, agent, onProgress, BrowserWindow.fromWebContents(webContents))

  pendingEvents.set(sessionId, [])
  let opened: OpenedSession
  try {
    opened = await openAcpSession(
      sessionId,
      project,
      agent,
      {
        onEvent: (event) => {
          if (event.type === 'afterTurn') setChatBusy(sessionId, 'after', event.active)
          sendEnvelope(sessionId, event)
        },
        onMetaChanged: () => {},
        onFatalError: (message) => sendEnvelope(sessionId, { type: 'toast', text: message }),
        onLocalRecordsChanged: () => notifyHistoryChanged(webContents, projectId),
        onTurnSaved: () => notifyHistoryChanged(webContents, projectId),
        onProgress
      },
      restore,
      continuedFrom
    )
  } catch (err) {
    pendingEvents.delete(sessionId)
    throw await describeAdapterError(project.sandboxName, err)
  }
  tabs.set(sessionId, {
    projectId,
    webContents,
    opened,
    transcript: initialTranscriptState,
    title: null,
    running: false,
    afterTurn: false,
    listeners: new Set()
  })
  const buffered = pendingEvents.get(sessionId) ?? []
  pendingEvents.delete(sessionId)
  for (const event of buffered) sendEnvelope(sessionId, event)

  webContents.once('destroyed', () => {
    closeTab(sessionId)
  })

  void pruneOldAdapters(projectId)

  return { sessionId, snapshotId: opened.snapshotId, meta: opened.meta }
}

/** プロジェクトに接続中のタブがあるか。 */
export function hasLiveTabs(projectId: string): boolean {
  return liveTabFor(projectId) !== null
}

/** ACP アダプタを消し、次の接続で入れ直させる。接続中のタブがあれば断る。 */
export async function reinstallAdapter(projectId: string): Promise<void> {
  const project = projectsStore.findSandbox(projectId)
  if (!project) throw new Error(`project not found: ${projectId}`)
  if (hasLiveTabs(projectId)) throw new Error(ADAPTER_BUSY_MARKER)
  await removeAdapters(project)
}

export async function openTab(
  projectId: string,
  webContents: WebContents,
  onProgress?: OpenProgress,
  continuedFrom?: HandoffSource
): Promise<OpenedTab> {
  return startTab(projectId, webContents, randomUUID(), undefined, onProgress, continuedFrom)
}

/**
 * スナップショットからエージェント側の id を取り出し、`session/load` か `session/resume` で
 * 過去のセッションを再開する。書き込み先は元のスナップショットの id。タブ id も同じ id にするが、
 * 既にライブタブが使っていれば新しい UUID を振る。
 */
export async function resumeTab(
  projectId: string,
  snapshotSessionId: string,
  webContents: WebContents
): Promise<OpenedTab> {
  for (const tab of tabs.values()) {
    if (tab.opened.snapshotId === snapshotSessionId) throw new Error('このセッションはすでに開いています。')
  }
  const snapshot = await loadSnapshot(projectId, snapshotSessionId)
  // エージェント側の id が無ければ再開できないので「非対応」として扱う。
  if (!snapshot?.acpSessionId) throw new Error(RESTORE_UNSUPPORTED_MARKER)
  requireNotOpen(snapshot.acpSessionId)

  const tabId = tabs.has(snapshot.sessionId) || pendingEvents.has(snapshot.sessionId) ? randomUUID() : snapshot.sessionId
  const restore: RestoreRequest = {
    snapshotId: snapshot.sessionId,
    acpSessionId: snapshot.acpSessionId,
    entries: snapshot.entries,
    title: snapshot.title,
    systemPrompt: snapshot.systemPrompt,
    origin: snapshot.origin
  }
  return startTab(projectId, webContents, tabId, restore, undefined, snapshot.continuedFrom)
}

/**
 * ローカル記録が無い「エージェントのみ」のセッションを再開する。
 * スナップショット id とタブ id は新しく振る。
 */
export async function resumeAgentSession(
  projectId: string,
  acpSessionId: string,
  title: string | undefined,
  webContents: WebContents
): Promise<OpenedTab> {
  requireNotOpen(acpSessionId)
  const id = randomUUID()
  return startTab(projectId, webContents, id, { snapshotId: id, acpSessionId, entries: [], title, origin: 'external' })
}

function requireNotOpen(acpSessionId: string): void {
  for (const tab of tabs.values()) {
    if (tab.opened.acpSessionId === acpSessionId) throw new Error('このセッションはすでに開いています。')
  }
}

/** `session/list`・`session/delete`・`session/set_title` を送るために借りる、プロジェクトのライブタブ。 */
function liveTabFor(projectId: string): OpenedSession | null {
  for (const tab of tabs.values()) {
    if (tab.projectId === projectId && !tab.webContents.isDestroyed()) return tab.opened
  }
  return null
}

/**
 * `session/list` とローカル記録の和集合として履歴一覧を作る。開いているセッションと
 * ソフトデリート済み（`.deleted` の `acpSessionId`）は除く。`session/list` を取得できなければ、
 * ローカル記録だけを状態 `unknown` で返す。
 */
export async function listHistory(projectId: string): Promise<HistoryListing> {
  const openSnapshotIds = new Set<string>()
  const openAcpIds = new Set<string>()
  for (const tab of tabs.values()) {
    if (tab.projectId !== projectId) continue
    openSnapshotIds.add(tab.opened.snapshotId)
    if (tab.opened.acpSessionId) openAcpIds.add(tab.opened.acpSessionId)
  }

  const live = liveTabFor(projectId)
  let agentSessions: AgentSessionInfo[] | null = null
  if (live?.capabilities.list) {
    try {
      agentSessions = await live.listAgentSessions()
    } catch (err) {
      console.info('[acp] session/list failed; history falls back to local records', err)
    }
  }

  const deletedAcpIds = new Set<string>()
  for (const { snapshot } of await readRecordsForProject(projectId, () => true, new Set(['deleted']))) {
    if (snapshot.acpSessionId) deletedAcpIds.add(snapshot.acpSessionId)
  }
  const entries = buildHistoryEntries({
    snapshots: await listSnapshotsForProject(projectId),
    agentSessions,
    openSnapshotIds,
    openAcpIds,
    deletedAcpIds,
    titleOverride: (snapshotId) => sessionTitleStore.get(snapshotId)
  })
  return {
    entries,
    canDeleteAgentSessions: live?.capabilities.delete ?? false,
    canRenameAgentSessions: live?.capabilities.setTitle ?? false
  }
}

export function closeTab(sessionId: string): void {
  const tab = tabs.get(sessionId)
  if (!tab) return
  tabs.delete(sessionId)
  tab.opened.close()
  clearChatBusy(sessionId)
  for (const listener of tab.listeners) listener.closed()
  tab.listeners.clear()
}

/** ↻。新しい会話の書き込み先になるスナップショット id を返す。 */
export async function refreshTab(sessionId: string): Promise<string> {
  return requireTab(sessionId).opened.refresh()
}

/**
 * セッションの名前を変え、実際に付いた名前を返す。ローカル記録があれば上書きとして保存し、
 * 送れるなら `session/set_title` でエージェントにも送る。
 */
export async function renameSession(
  projectId: string,
  target: { snapshotId?: string; acpSessionId?: string },
  title: string
): Promise<string> {
  const { snapshotId } = target
  const acpSessionId = snapshotId ? await acpSessionIdOf(projectId, snapshotId) : target.acpSessionId
  const live = liveTabFor(projectId)
  return renameEverywhere(title, {
    saveLocal: snapshotId
      ? async (name) => {
          sessionTitleStore.set(snapshotId, name)
          await renameSnapshotTitle(projectId, snapshotId, name)
        }
      : undefined,
    sendToAgent:
      acpSessionId && live?.capabilities.setTitle
        ? (name) => live.setAgentSessionTitle(acpSessionId, name)
        : undefined
  })
}

/** スナップショット id に対応する、エージェント側のセッション id。開いているタブがあればその接続のもの。 */
async function acpSessionIdOf(projectId: string, snapshotId: string): Promise<string | undefined> {
  for (const tab of tabs.values()) {
    if (tab.opened.snapshotId === snapshotId) return tab.opened.acpSessionId ?? undefined
  }
  return (await loadSnapshot(projectId, snapshotId))?.acpSessionId
}

/**
 * セッションを削除する。
 *   1. ライブタブがあり、エージェントが `delete` に対応していれば `session/delete` を送る（失敗しても続行）。
 *   2. ローカル記録はバックアップと一緒に `.deleted` へ退避する。
 * `snapshotId` が無く `session/delete` も送れない場合は失敗にする。名前の上書きは残す。
 */
export async function deleteHistorySession(
  projectId: string,
  target: { snapshotId?: string; acpSessionId?: string }
): Promise<void> {
  const live = liveTabFor(projectId)
  let deletedOnAgent = false
  if (target.acpSessionId && live?.capabilities.delete) {
    try {
      await live.deleteAgentSession(target.acpSessionId)
      deletedOnAgent = true
    } catch (err) {
      console.info(`[acp] session/delete failed for ${target.acpSessionId}; continuing with local deletion`, err)
    }
  }
  if (target.snapshotId) {
    await softDeleteSnapshot(projectId, target.snapshotId)
  } else if (!deletedOnAgent) {
    throw new Error('このセッションはエージェント側にしか無く、いまは削除できません。')
  }
}

/** 履歴一覧を取り直すよう renderer に知らせる。 */
function notifyHistoryChanged(webContents: WebContents, projectId: string): void {
  if (!webContents.isDestroyed()) webContents.send(IpcChannel.SessionLocalRecordsChanged, projectId)
}

export async function promptSession(sessionId: string, text: string, attachmentRelPaths?: string[]): Promise<void> {
  const tab = requireTab(sessionId)
  if (tab.running) throw new Error('このチャットはターンの最中です。')
  tab.running = true
  sendEnvelope(sessionId, { type: 'turnRunning', running: true })
  setChatBusy(sessionId, 'turn', true)
  try {
    await tab.opened.prompt(text, attachmentRelPaths)
  } finally {
    tab.running = false
    // 待っている間にタブが閉じられていれば、clearChatBusy が済んでいる。
    if (tabs.get(sessionId) === tab) {
      setChatBusy(sessionId, 'turn', false)
      sendEnvelope(sessionId, { type: 'turnRunning', running: false })
    }
    notePlanUsageActivity()
  }
}

export async function cancelSession(sessionId: string): Promise<void> {
  await requireTab(sessionId).opened.cancel()
}

export async function setSessionMode(sessionId: string, modeId: string): Promise<void> {
  await requireTab(sessionId).opened.setMode(modeId)
}

export async function setSessionConfigOption(
  sessionId: string,
  configId: string,
  value: string | boolean
): Promise<void> {
  await requireTab(sessionId).opened.setConfigOption(configId, value)
}

export function dispatchTranscriptAction(action: TranscriptAction): void {
  switch (action.type) {
    case 'permission': {
      const tab = tabs.get(action.sessionId)
      tab?.opened.resolvePermission(action.id, action.optionId)
      return
    }
    case 'elicitation': {
      const tab = tabs.get(action.sessionId)
      tab?.opened.resolveElicitation(action.id, action.reply)
      return
    }
    case 'ready':
      // 何もしない。
      return
    case 'openUrl':
    case 'openFile':
    case 'openDiff':
    case 'openAttachment':
    case 'copyBlock':
    case 'copyText':
      // renderer 側で処理されるため main には届かない。
      return
  }
}

export function closeAllTabsForWindow(webContents: WebContents): void {
  for (const [sessionId, tab] of tabs) {
    if (tab.webContents === webContents) closeTab(sessionId)
  }
}

function requireTab(sessionId: string): LiveTab {
  const tab = tabs.get(sessionId)
  if (!tab) throw new Error(`session not found: ${sessionId}`)
  return tab
}

function sendEnvelope(sessionId: string, event: TranscriptEvent): void {
  const pending = pendingEvents.get(sessionId)
  if (pending) {
    pending.push(event)
    return
  }
  const tab = tabs.get(sessionId)
  if (!tab) return
  observe(tab, event)
  for (const listener of tab.listeners) listener.event(event)
  if (tab.webContents.isDestroyed()) return
  const envelope: SessionEnvelope = { sessionId, event }
  tab.webContents.send(IpcChannel.TranscriptEvent, envelope)
}

/** タブの状態（トランスクリプト・タイトル・作業中か）に、イベントを反映する。 */
function observe(tab: LiveTab, event: TranscriptEvent): void {
  if (event.type === 'title') tab.title = event.title
  else if (event.type === 'afterTurn') tab.afterTurn = event.active
  tab.transcript = transcriptReducer(tab.transcript, event)
}

function tabTitle(tab: LiveTab): string {
  const renamed = sessionTitleStore.get(tab.opened.snapshotId)
  if (renamed) return renamed
  if (tab.title) return tab.title
  const { order, blocks } = tab.transcript
  for (const entry of order) {
    const block = entry.kind === 'block' ? blocks[entry.id] : undefined
    if (block?.role === 'USER' && block.markdown.trim()) return titleFromPrompt(block.markdown)
  }
  return ''
}

function toRemoteTab(sessionId: string, tab: LiveTab): RemoteTabEntry {
  const { permissions, elicitations } = tab.transcript
  return {
    sessionId,
    title: tabTitle(tab),
    working: tab.running || tab.afterTurn,
    awaitingUser:
      Object.values(permissions).some((p) => p.status === 'pending') ||
      Object.values(elicitations).some((e) => e.status === 'pending')
  }
}

/** プロジェクトでつながっているチャットのタブ（開いた順）と、それを開いているウィンドウ。 */
export function listLiveTabsWithHost(projectId: string): { entry: RemoteTabEntry; host: WebContents }[] {
  const entries: { entry: RemoteTabEntry; host: WebContents }[] = []
  for (const [sessionId, tab] of tabs) {
    if (tab.projectId === projectId && !tab.webContents.isDestroyed()) {
      entries.push({ entry: toRemoteTab(sessionId, tab), host: tab.webContents })
    }
  }
  return entries
}

/** プロジェクトでつながっているチャットのタブ（開いた順）。 */
export function listLiveTabs(projectId: string): RemoteTabEntry[] {
  return listLiveTabsWithHost(projectId).map(({ entry }) => entry)
}

/** タブがあれば、そのプロジェクトの id。 */
export function liveTabProject(sessionId: string): string | null {
  return tabs.get(sessionId)?.projectId ?? null
}

/**
 * タブのイベントを購読する。いまの状態を返し、以降のイベントを `listener` へ送る。タブが無ければ `null`。
 */
export function subscribeLiveTab(
  sessionId: string,
  listener: TabListener
): { tab: RemoteTabEntry; transcript: TranscriptState; running: boolean; unsubscribe: () => void } | null {
  const tab = tabs.get(sessionId)
  if (!tab) return null
  tab.listeners.add(listener)
  return {
    tab: toRemoteTab(sessionId, tab),
    transcript: tab.transcript,
    running: tab.running,
    unsubscribe: () => tab.listeners.delete(listener)
  }
}
