import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { app, BrowserWindow, dialog, Notification, powerMonitor } from 'electron'
import { IpcChannel } from '@shared/ipc'
import {
  networkChanged,
  readCookie,
  REMOTE_COOKIE,
  REMOTE_IDLE_LIMIT_MS,
  REMOTE_INITIAL_STATE,
  REMOTE_PAIRING_MAX_FAILURES,
  REMOTE_PAIRING_TTL_MS,
  type NetworkFingerprint,
  type RemoteAddressCandidate,
  type RemotePairing,
  type RemoteProjectEntry,
  type RemoteState,
  type RemoteStopReason,
  type RemoteTabEntry
} from '@shared/remote'
import { resolveLocale } from '../locale'
import { projectsStore } from '../persistence/store'
import {
  cancelSession,
  dispatchTranscriptAction,
  listLiveTabs,
  listLiveTabsWithHost,
  liveTabProject,
  promptSession,
  subscribeLiveTab
} from '../domain/sessionManager'
import { chatTargetsOf } from '../windows/browserGuest'
import { listAddressCandidates, readFingerprint } from './networkWatch'
import { createRemoteHandler } from './remoteServer'

/**
 * スマートフォンからの操作の HTTP サーバー（アプリ全体で1つ）。開始・停止、ペアリング、
 * ネットワークの変化・スリープ・無操作での自動停止を受け持つ。
 */

const WATCH_INTERVAL_MS = 5 * 1000
const IDLE_CHECK_MS = 60 * 1000

const labels = {
  en: {
    approveTitle: 'Pair a smartphone',
    approveMessage: 'Allow this device to operate shovel?',
    approveDetail: (ua: string, replacing: boolean) =>
      `${ua || '(unknown device)'}${replacing ? '\n\nThe device paired now will be disconnected.' : ''}`,
    allow: 'Allow',
    deny: 'Deny',
    stoppedTitle: 'Smartphone access stopped',
    stopped: {
      network: 'The network changed.',
      sleep: 'The computer went to sleep.',
      idle: 'The smartphone was not used for an hour.',
      error: 'The server stopped because of an error.'
    }
  },
  ja: {
    approveTitle: 'スマートフォンのペアリング',
    approveMessage: 'この端末から shovel を操作できるようにしますか？',
    approveDetail: (ua: string, replacing: boolean) =>
      `${ua || '（不明な端末）'}${replacing ? '\n\nいまペアリングしている端末は切断されます。' : ''}`,
    allow: '許可する',
    deny: '許可しない',
    stoppedTitle: 'スマートフォンからの操作を停止しました',
    stopped: {
      network: 'ネットワークが変わりました。',
      sleep: 'コンピュータがスリープしました。',
      idle: 'スマートフォンから1時間操作がありませんでした。',
      error: 'エラーのため停止しました。'
    }
  }
}

interface Running {
  server: Server
  interfaceName: string
  address: string
  port: number
  fingerprint: NetworkFingerprint
  watchTimer: NodeJS.Timeout
  idleTimer: NodeJS.Timeout
  lastActivity: number
  pairing: { token: string; expiresAt: number; failures: number } | null
  device: { secret: string; userAgent: string; pairedAt: number } | null
  /** 承認のダイアログを出している間。重ねて出さない。 */
  approving: boolean
  streams: Set<ServerResponse>
}

let running: Running | null = null
let stopReason: RemoteStopReason | null = null
let state: RemoteState = REMOTE_INITIAL_STATE

export function getRemoteState(): RemoteState {
  return state
}

export function listRemoteCandidates(): RemoteAddressCandidate[] {
  return listAddressCandidates()
}

function broadcast(): void {
  state = {
    running: running !== null,
    listen: running ? { interfaceName: running.interfaceName, address: running.address, port: running.port } : null,
    device: running?.device ? { userAgent: running.device.userAgent, pairedAt: running.device.pairedAt } : null,
    stopReason
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(IpcChannel.RemoteChanged, state)
  }
}

function secretsEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function isAuthorized(req: IncomingMessage): boolean {
  const secret = readCookie(req.headers.cookie, REMOTE_COOKIE)
  return Boolean(secret && running?.device && secretsEqual(secret, running.device.secret))
}

function closeStreams(target: Running): void {
  for (const res of target.streams) res.end()
  target.streams.clear()
}

async function pair(
  token: string,
  userAgent: string
): Promise<{ ok: true; cookie: string } | { ok: false; status: number }> {
  const current = running
  if (!current) return { ok: false, status: 503 }
  const pairing = current.pairing
  if (!pairing || Date.now() > pairing.expiresAt) return { ok: false, status: 410 }
  if (!secretsEqual(token, pairing.token)) {
    pairing.failures++
    if (pairing.failures >= REMOTE_PAIRING_MAX_FAILURES) current.pairing = null
    return { ok: false, status: 403 }
  }
  if (current.approving) return { ok: false, status: 409 }
  // トークンは1回限り。
  current.pairing = null
  current.approving = true
  const t = labels[resolveLocale()]
  let approved: boolean
  try {
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      title: t.approveTitle,
      message: t.approveMessage,
      detail: t.approveDetail(userAgent, current.device !== null),
      buttons: [t.allow, t.deny],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }
    const parent = BrowserWindow.getFocusedWindow()
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
    approved = response === 0
  } finally {
    current.approving = false
  }
  // ダイアログの間に止まっていたら、何もしない。
  if (!approved || running !== current) return { ok: false, status: 403 }
  closeStreams(current)
  const secret = randomBytes(32).toString('base64url')
  current.device = { secret, userAgent, pairedAt: Date.now() }
  current.lastActivity = Date.now()
  broadcast()
  return { ok: true, cookie: `${REMOTE_COOKIE}=${secret}; HttpOnly; SameSite=Strict; Path=/` }
}

function listProjects(): RemoteProjectEntry[] {
  return [...projectsStore.list()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((project) => ({
      id: project.id,
      name: project.displayName,
      openable: project.kind !== 'local' && listLiveTabs(project.id).length > 0
    }))
}

/** PC のタブと同じ名前・並び（ペインの左から、タブの並び順）にする。PC が知らせていないタブは後ろに付ける。 */
function listTabs(projectId: string): RemoteTabEntry[] | null {
  if (!projectsStore.findSandbox(projectId)) return null
  const live = listLiveTabsWithHost(projectId)
  const placed: { entry: RemoteTabEntry; rank: number }[] = live.map(({ entry, host }, index) => {
    const targets = chatTargetsOf(host)
    const at = targets.findIndex((target) => target.id === entry.sessionId)
    const target = targets[at]
    return target
      ? { entry: { ...entry, title: target.title || entry.title }, rank: at }
      : { entry, rank: targets.length + index }
  })
  return placed.sort((a, b) => a.rank - b.rank).map(({ entry }) => entry)
}

function prompt(sessionId: string, text: string): 'ok' | 'busy' | 'notFound' {
  const projectId = liveTabProject(sessionId)
  if (!projectId) return 'notFound'
  if (listLiveTabs(projectId).find((tab) => tab.sessionId === sessionId)?.working) return 'busy'
  promptSession(sessionId, text).catch((err: unknown) => console.info('[remote] prompt failed', err))
  return 'ok'
}

/** 待ち受けを始める。すでに動いていれば止めてから始める。 */
export async function startRemote(interfaceName: string, address: string): Promise<void> {
  if (!listAddressCandidates().some((c) => c.interfaceName === interfaceName && c.address === address)) {
    throw new Error(`address not available: ${interfaceName} ${address}`)
  }
  stopRemote(null)
  const fingerprint = await readFingerprint(interfaceName, address)
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, address, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const port = (server.address() as { port: number }).port
  const target: Running = {
    server,
    interfaceName,
    address,
    port,
    fingerprint,
    watchTimer: setInterval(() => void watchNetwork(target), WATCH_INTERVAL_MS),
    idleTimer: setInterval(() => {
      if (running === target && Date.now() - target.lastActivity > REMOTE_IDLE_LIMIT_MS) stopRemote('idle')
    }, IDLE_CHECK_MS),
    lastActivity: Date.now(),
    pairing: null,
    device: null,
    approving: false,
    streams: new Set()
  }
  server.on(
    'request',
    createRemoteHandler({
      address,
      port,
      isAuthorized,
      pair,
      noteActivity: () => {
        target.lastActivity = Date.now()
      },
      trackStream: (res) => {
        target.streams.add(res)
        res.on('close', () => target.streams.delete(res))
      },
      listProjects,
      listTabs,
      subscribe: (sessionId, onEvent, onClosed) => subscribeLiveTab(sessionId, { event: onEvent, closed: onClosed }),
      prompt,
      cancel: (sessionId) => {
        if (!liveTabProject(sessionId)) return false
        cancelSession(sessionId).catch((err: unknown) => console.info('[remote] cancel failed', err))
        return true
      },
      permission: (sessionId, id, optionId) => {
        if (!liveTabProject(sessionId)) return false
        dispatchTranscriptAction({ type: 'permission', sessionId, id, optionId })
        return true
      },
      elicitation: (sessionId, id, reply) => {
        if (!liveTabProject(sessionId)) return false
        dispatchTranscriptAction({ type: 'elicitation', sessionId, id, reply })
        return true
      }
    })
  )
  server.on('error', (err) => {
    console.error('[remote] server error', err)
    if (running === target) stopRemote('error')
  })
  running = target
  stopReason = null
  broadcast()
}

async function watchNetwork(target: Running): Promise<void> {
  const now = await readFingerprint(target.interfaceName, target.address)
  if (running === target && networkChanged(target.fingerprint, now)) stopRemote('network')
}

/** 止める。`reason` があれば自動の停止として知らせる。 */
export function stopRemote(reason: RemoteStopReason | null): void {
  const target = running
  if (!target) return
  running = null
  clearInterval(target.watchTimer)
  clearInterval(target.idleTimer)
  closeStreams(target)
  target.server.close()
  target.server.closeAllConnections()
  stopReason = reason
  broadcast()
  if (reason && Notification.isSupported()) {
    const t = labels[resolveLocale()]
    new Notification({ title: t.stoppedTitle, body: t.stopped[reason] }).show()
  }
}

/** ペアリング用の URL を作り直す（前のトークンは使えなくなる）。 */
export function createRemotePairing(): RemotePairing {
  if (!running) throw new Error('remote access is not running')
  const token = randomBytes(24).toString('base64url')
  const expiresAt = Date.now() + REMOTE_PAIRING_TTL_MS
  running.pairing = { token, expiresAt, failures: 0 }
  return { url: `http://${running.address}:${running.port}/pair#${token}`, expiresAt }
}

/** ペアリング中の端末を取り消す。 */
export function revokeRemoteDevice(): void {
  if (!running?.device) return
  running.device = null
  closeStreams(running)
  broadcast()
}

/** スリープ・終了で止める。`app.whenReady()` の後に1回だけ呼ぶ。 */
export function installRemoteLifecycle(): void {
  powerMonitor.on('suspend', () => stopRemote('sleep'))
  app.on('will-quit', () => stopRemote(null))
}
