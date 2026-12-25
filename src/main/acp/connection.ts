import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type {
  ActiveSession,
  ActiveSessionMessage,
  ClientContext,
  ContentBlock,
  CreateElicitationResponse,
  InitializeResponse,
  ListSessionsResponse,
  LoadSessionResponse,
  PromptResponse,
  ResumeSessionResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionModeState,
  SessionUpdate,
  SetSessionConfigOptionResponse,
  SetSessionTitleResponse,
  SystemPrompt
} from '@agentclientprotocol/sdk'
import type { AgentEntry, SandboxProject } from '@shared/types/project'
import type {
  ConfigOption,
  SessionCapabilities,
  SessionCommand,
  SessionMeta,
  SessionMode,
  HandoffSource,
  SessionOrigin,
  SessionUsage,
  SnapshotEntry
} from '@shared/types/session'
import type { ElicitationField, ElicitationReply, TranscriptEvent } from '@shared/types/transcript'
import { checkElicitationContent } from '@shared/elicitationForm'
import type { SessionOpenStep } from '@shared/ipc'
import { snapshotEntriesToEvents } from '@shared/snapshotEvents'
import { sbxSpawnInteractive } from '../sbx/cli'
import { SessionLogger } from '../log'
import { buildAcpStream } from './stream'
import { loadAcpSdk } from './sdk'
import { permissionRequestToEvent, SessionTranslator } from './translate'
import {
  ELICITATION_CAPABILITIES,
  elicitationToEvent,
  parseElicitationRequest,
  replyToResponse,
  UnsupportedElicitationError
} from './elicitation'
import { backupSnapshot, saveSnapshot } from '../persistence/snapshot'
import { carriedConfigOptions, mergeConfigOptions } from './configOptions'
import { compareByMessageId, describeMessageIdComparison, SnapshotAccumulator } from './snapshotRecord'
import { projectsStore, sessionTitleStore } from '../persistence/store'
import { acpPackageSpec, recordAcpVersion } from '../domain/acpVersionService'
import { AUTH_REQUIRED_MARKER } from '@shared/authMarker'
import { RESTORE_UNSUPPORTED_MARKER } from '@shared/restoreMarker'
import { AfterTurnTracker } from './afterTurn'
import { ActiveSessionHandle, isSessionMessage, type LoopMessage, type SessionHandle } from './sessionHandle'

/** `initialize` のアイドルタイムアウト（既定 180 秒）。 */
const INITIALIZE_IDLE_TIMEOUT_MS = 180_000

function isAuthRequiredError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === -32000
}
/** `session/prompt` を除く、その他のリクエストの締切。 */
const REQUEST_DEADLINE_MS = 120_000
/** `session/close` の応答を待つ上限。過ぎたら待たずに先へ進む。 */
const CLOSE_SESSION_WAIT_MS = 3_000
/** `session/set_title` の締切。 */
const SET_TITLE_DEADLINE_MS = 10_000
/** ターンの外の作業の更新がこの間届かなければ、作業が途切れたとみなす。 */
const AFTER_TURN_SETTLE_MS = 1_000
/** shovel が話せる ACP のプロトコルバージョン。 */
const PROTOCOL_VERSION = 1

export interface SessionRuntimeCallbacks {
  onEvent: (event: TranscriptEvent) => void
  onMetaChanged: (meta: SessionMeta) => void
  onFatalError: (message: string) => void
  /** ローカル記録のファイル構成が変わった（バックアップが作られた）ことを知らせる。 */
  onLocalRecordsChanged: () => void
  /** ターンの記録を保存し終えたことを知らせる。 */
  onTurnSaved: () => void
  /** 接続の段階が進んだことを知らせる（タブを開く途中の表示用）。 */
  onProgress?: (step: Exclude<SessionOpenStep, 'docker' | 'auth' | 'sandbox'>, detail?: string) => void
}

/** `session/list` の1件。 */
export interface AgentSessionInfo {
  acpSessionId: string
  title?: string
  /** epoch millis。エージェントが報告しなければ undefined。 */
  updatedAt?: number
}

export interface OpenedSession {
  /** タブ id（イベントのルーティングに使う。↻ しても変わらない）。 */
  readonly sessionId: string
  /** いま接続している ACP セッションの id（↻ で変わる）。 */
  readonly acpSessionId: string | null
  /** `initialize` の応答が告げたエージェントの対応状況。 */
  readonly capabilities: SessionCapabilities
  /**
   * いま書き込んでいるスナップショットの id（`{snapshotId}.json`）。
   * 最初はタブ id と同じ（復元時は元のスナップショットの id）で、↻ のたびに新しい id に変わる。
   */
  readonly snapshotId: string
  readonly meta: SessionMeta
  readonly logger: SessionLogger
  /**
   * プロジェクトルートからの相対パスで渡された添付を、サンドボックス内の絶対パスの
   * `resource_link` に変換してプロンプトと一緒に送る。
   */
  prompt(text: string, attachmentRelPaths?: string[]): Promise<void>
  cancel(): Promise<void>
  setMode(modeId: string): Promise<void>
  setConfigOption(configId: string, value: string | boolean): Promise<void>
  resolvePermission(permissionId: string, optionId: string): void
  resolveElicitation(elicitationId: string, reply: ElicitationReply): void
  /**
   * `sbx exec` プロセスと `initialize` 済みの接続を再利用し、`session/new` で
   * ACP セッションだけを張り直す。
   */
  refresh(): Promise<string>
  /** この接続を借りて `session/list` を呼ぶ（`nextCursor` を辿って全件）。 */
  listAgentSessions(): Promise<AgentSessionInfo[]>
  /** この接続を借りて `session/delete` を送る。 */
  deleteAgentSession(acpSessionId: string): Promise<void>
  /** この接続を借りて `session/set_title` を送り、エージェントが保存した名前を返す。 */
  setAgentSessionTitle(acpSessionId: string, title: string): Promise<string>
  close(): void
}

class IdleWatchdog {
  private lastActivityAt = Date.now()
  bump(): void {
    this.lastActivityAt = Date.now()
  }
  idleMs(): number {
    return Date.now() - this.lastActivityAt
  }
}

/**
 * サンドボックス内の ACP アダプタへ接続し、1つの ACP セッションを開始する。
 * ログイン状態と到達の確認は呼び出し側（`runConnectPreflight`）で済ませておく。
 *   1. `sbx exec -i` でプロセス起動（`npx -y <package>@<version>`）、stdout/stderr を分離
 *   2. initialize（アイドルタイムアウト）。告げられたアダプタの版をプロジェクトに記録
 *   3. session/new（`restore` が指定されたときは session/load か session/resume）
 *
 * 戻り値の `sessionId` は shovel が払い出すタブ id で、ACP の `SessionId` とは別物。
 */
export async function openAcpSession(
  sessionId: string,
  project: SandboxProject,
  agent: AgentEntry,
  callbacks: SessionRuntimeCallbacks,
  restore?: RestoreRequest,
  continuedFrom?: HandoffSource
): Promise<OpenedSession> {
  const acp = await loadAcpSdk()
  const logger = new SessionLogger(sessionId, project.id)
  const packageSpec = acpPackageSpec(project, agent)
  callbacks.onProgress?.('adapter', `npx -y ${packageSpec}`)
  const child = sbxSpawnInteractive(project.sandboxName, ['npx', '-y', packageSpec], {
    cwd: project.sandboxPath
  })

  const watchdog = new IdleWatchdog()
  /**
   * セッションごとの、受信した `session/update` の通数（SDK に渡す前に数える）。
   * `ManualSession` が受け取った通数と突き合わせ、replay がすべてハンドラに届くまで待つのに使う。
   */
  const inboundUpdateCounts = new Map<string, number>()
  const stream = buildAcpStream({
    child,
    logger,
    ndJsonStream: acp.ndJsonStream,
    onStdoutActivity: () => watchdog.bump(),
    onIncomingMessage: (message) => {
      if (!('method' in message) || message.method !== 'session/update' || 'id' in message) return
      const sessionId = (message.params as { sessionId?: unknown } | undefined)?.sessionId
      if (typeof sessionId === 'string') inboundUpdateCounts.set(sessionId, (inboundUpdateCounts.get(sessionId) ?? 0) + 1)
    }
  })

  const translator = new SessionTranslator(project.sandboxPath)
  const snapshotAcc = new SnapshotAccumulator()
  const pendingPermissions = new Map<string, (optionId: string | null) => void>()
  /** 応答待ちの質問（`elicitation/create`）。null は取り消し（cancel）。 */
  const pendingElicitations = new Map<string, PendingElicitation>()

  /**
   * 応答待ちの承認カードと質問を、すべて取り消し（cancelled / cancel）で返す。
   * ターンの停止・終了、↻、タブを閉じたとき、接続が切れたときに呼ぶ。
   */
  function cancelPendingRequests(): void {
    for (const resolve of pendingPermissions.values()) resolve(null)
    pendingPermissions.clear()
    for (const pending of pendingElicitations.values()) pending.resolve(null)
    pendingElicitations.clear()
  }
  /** 復元した `ManualSession` を ACP セッション id で引くための表。 */
  const manualSessions = new Map<string, ManualSession>()
  /**
   * いま開いている ACP セッション id。スナップショットに書き戻しておくことで、
   * 次回この履歴を選んだときに `session/load` / `session/resume` へ渡せる。
   */
  let currentAcpSessionId: string | null = null
  /** 復元したスナップショットのタイトル。記録を replay で置き換えるときに引き継ぐ。 */
  let restoredTitle: string | undefined = restore?.title
  /** エージェントが `session_info_update` で付けたタイトル。最初の発言から作るタイトルより優先する。 */
  let agentTitle: string | undefined
  /** 書き込み先のスナップショット id（`OpenedSession.snapshotId` の説明を参照）。 */
  let snapshotId = restore?.snapshotId ?? sessionId
  /**
   * replay とローカル記録の非同期比較の世代番号。新しいターン・↻・タブを閉じたときに進め、
   * 古い比較結果を捨てる。
   */
  let restoreEpoch = 0
  /** `initialize` の応答から読んだ対応状況。接続が確立するまでは全部 false。 */
  let capabilities: SessionCapabilities = {
    list: false,
    load: false,
    resume: false,
    delete: false,
    close: false,
    setTitle: false,
    initialConfigOptions: false,
    systemPrompt: false
  }
  /**
   * いまの ACP セッションを始めたときに送ったシステムプロンプトの追記（スナップショットに記録する）。
   * 復元したセッションでは、スナップショットに記録されていた値。
   */
  let sessionSystemPrompt: string | undefined = restore?.systemPrompt
  /** いまのセッションの作成元（スナップショットに記録する）。 */
  let sessionOrigin: SessionOrigin | undefined = restore?.origin
  /** いまのセッションの引き継ぎ元（スナップショットに記録する）。 */
  let sessionContinuedFrom = continuedFrom

  /** ターン終了時: 記録を保存してから、履歴一覧を取り直す契機を知らせる。 */
  function persistAfterTurn(): void {
    void persistSnapshot().then(() => callbacks.onTurnSaved())
  }

  /** 開いているブロックを確定して renderer とスナップショットの蓄積へ流す。 */
  function closeOpenBlocks(): void {
    const events = translator.closeOpenBlocks()
    snapshotAcc.track(events)
    for (const event of events) callbacks.onEvent(event)
  }

  const afterTurn = new AfterTurnTracker(AFTER_TURN_SETTLE_MS, {
    onStart: () => callbacks.onEvent({ type: 'afterTurn', active: true }),
    onSettle: () => {
      const events = translator.settleOpenBlocks()
      snapshotAcc.track(events)
      for (const event of events) callbacks.onEvent(event)
      callbacks.onEvent({ type: 'afterTurn', active: false })
      persistAfterTurn()
    }
  })
  /** ループが処理した `stop` と更新を見張りへ伝える。 */
  const loopHooks: LoopHooks = {
    onStop: () => {
      afterTurn.turnEnded()
      persistAfterTurn()
    },
    onTurnFailed: (error) => {
      closeOpenBlocks()
      const event: TranscriptEvent = isAuthRequiredError(error)
        ? { type: 'stopReason', id: randomUUID(), reason: 'auth_required' }
        : { type: 'stopReason', id: randomUUID(), reason: 'error', detail: errorMessage(error) }
      snapshotAcc.track([event])
      callbacks.onEvent(event)
      persistAfterTurn()
    },
    onUpdate: (update) => afterTurn.update(update)
  }

  /**
   * `session_info_update` のタイトル。ターン終了の保存より後に届くことがあるので、ここで
   * 保存し直す。名前を変更済みのタブには知らせない（上書きを優先する）。
   */
  function applyAgentTitle(title: string): void {
    agentTitle = title
    if (sessionTitleStore.get(snapshotId) === undefined) callbacks.onEvent({ type: 'title', title })
    persistAfterTurn()
  }

  async function persistSnapshot(): Promise<void> {
    if (snapshotAcc.isEmpty()) return
    await saveSnapshot({
      schemaVersion: 1,
      sessionId: snapshotId,
      acpSessionId: currentAcpSessionId ?? undefined,
      projectId: project.id,
      // 名前変更の上書き → エージェントが付けたタイトル → 復元元のタイトル → 引き継ぎ元のタイトル → 最初の発言、の順。
      title:
        sessionTitleStore.get(snapshotId) ??
        agentTitle ??
        restoredTitle ??
        (sessionContinuedFrom?.title || snapshotAcc.title()),
      savedAt: Date.now(),
      systemPrompt: sessionSystemPrompt,
      origin: sessionOrigin,
      continuedFrom: sessionContinuedFrom,
      entries: snapshotAcc.snapshotEntries()
    }).catch(() => {
      // 書き込みに失敗しても接続は維持する。
    })
  }

  const clientApp = acp
    .client({ name: 'shovel' })
    .onRequest(acp.CLIENT_METHODS.session_request_permission, async ({ params, signal }) => {
      return handlePermissionRequest(params, callbacks, translator, pendingPermissions, signal)
    })
    .onRequest(acp.CLIENT_METHODS.fs_read_text_file, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.fs_read_text_file)
    })
    .onRequest(acp.CLIENT_METHODS.fs_write_text_file, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.fs_write_text_file)
    })
    .onRequest(acp.CLIENT_METHODS.terminal_create, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.terminal_create)
    })
    .onRequest(acp.CLIENT_METHODS.terminal_output, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.terminal_output)
    })
    .onRequest(acp.CLIENT_METHODS.terminal_release, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.terminal_release)
    })
    .onRequest(acp.CLIENT_METHODS.terminal_wait_for_exit, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.terminal_wait_for_exit)
    })
    .onRequest(acp.CLIENT_METHODS.terminal_kill, () => {
      throw acp.RequestError.methodNotFound(acp.CLIENT_METHODS.terminal_kill)
    })
    .onRequest(acp.CLIENT_METHODS.elicitation_create, async ({ params, signal }) => {
      let fields: ElicitationField[]
      try {
        fields = parseElicitationRequest(params)
      } catch (err) {
        // 広告していないモードや描けない項目を含む要求は Invalid params で断る。
        if (!(err instanceof UnsupportedElicitationError)) throw err
        logger.logDebug(`refusing elicitation/create: ${err.message}`)
        throw acp.RequestError.invalidParams(undefined, err.message)
      }
      const elicitationId = randomUUID()
      callbacks.onEvent(elicitationToEvent(elicitationId, params, fields))
      return awaitElicitationReply(elicitationId, fields, callbacks, pendingElicitations, signal)
    })
    // 復元したセッション宛ての `session/update` を `ManualSession` のキューへ流す。
    // 表に無い sessionId は SDK の `ActiveSession` 側で処理されるので捨てる。
    .onNotification(acp.CLIENT_METHODS.session_update, ({ params }) => {
      const manual = manualSessions.get(params.sessionId)
      if (!manual) return
      manual.enqueue({ kind: 'session_update', notification: params, update: params.update })
    })

  interface StartedSession {
    session: SessionHandle
    modes: SessionModeState | null | undefined
    configOptions: SessionConfigOption[] | null | undefined
    /** `session/load` が呼び出し中に流し込んできた過去分のうち、そのまま画面に描くもの。 */
    replayed: ActiveSessionMessage[]
    /**
     * ローカル記録があるときに `session/load` が流し込んできた過去分。画面には描かず、
     * ローカル記録との比較にだけ使う。比較しない経路では null。
     */
    replayForComparison: ActiveSessionMessage[] | null
  }

  /**
   * `session/new` を送る。プロジェクトにシステムプロンプトの追記があれば、エージェントが対応して
   * いるときだけ添え、送った値を `sessionSystemPrompt` に残す。`unsupported` は、追記があるのに
   * エージェントが対応していなかったこと。`previousOptions` は、設定を引き継ぐ前のセッションの `configOptions`。
   */
  async function createAgentSession(
    ctx: ClientContext,
    previousOptions: ConfigOption[] = []
  ): Promise<{ session: ActiveSession; unsupported: boolean }> {
    const initialOptions = capabilities.initialConfigOptions ? carriedConfigOptions(previousOptions) : []
    const wanted = projectsStore.findSandbox(project.id)?.systemPrompt ?? project.systemPrompt
    const sent = wanted && capabilities.systemPrompt ? wanted : undefined
    const session = await ctx
      .buildSession({
        cwd: project.sandboxPath,
        mcpServers: [],
        ...(sent ? { systemPrompt: appendSystemPrompt(sent) } : {}),
        ...(initialOptions.length > 0 ? { configOptions: initialOptions } : {})
      })
      .start()
    sessionSystemPrompt = sent
    return { session, unsupported: Boolean(wanted) && !sent }
  }

  function notifySystemPromptUnsupported(): void {
    callbacks.onEvent({ type: 'notice', id: randomUUID(), key: 'systemPromptUnsupported' })
  }

  async function startNewSession(ctx: ClientContext): Promise<StartedSession> {
    const { session, unsupported } = await createAgentSession(ctx)
    if (unsupported) notifySystemPromptUnsupported()
    return {
      session: new ActiveSessionHandle(session),
      modes: session.modes,
      configOptions: session.newSessionResponse.configOptions,
      replayed: [],
      replayForComparison: null
    }
  }

  /** ローカルスナップショットを描き起こし、蓄積にも積み直す（messageId ごと）。 */
  function seedFromSnapshot(entries: SnapshotEntry[]): void {
    snapshotAcc.seed(entries)
    for (const event of snapshotEntriesToEvents(entries)) callbacks.onEvent(event)
  }

  /**
   * 過去のセッションを復元して開く。ローカル記録の有無とエージェントの capability に応じて
   * `session/load` か `session/resume` を呼び、どちらも無ければ RESTORE_UNSUPPORTED で失敗する。
   */
  async function startRestoredSession(
    ctx: ClientContext,
    caps: SessionCapabilities,
    target: RestoreRequest
  ): Promise<StartedSession> {
    if (!caps.load && !caps.resume) throw new Error(RESTORE_UNSUPPORTED_MARKER)
    const hasLocal = target.entries.length > 0

    const acpSessionId = target.acpSessionId
    // 作成時に送ったシステムプロンプトを、再開でも同じく送る。
    const systemPromptParam =
      target.systemPrompt && caps.systemPrompt ? { systemPrompt: appendSystemPrompt(target.systemPrompt) } : {}
    const manual = new ManualSession(acpSessionId, ctx, acp.AGENT_METHODS.session_prompt, () =>
      manualSessions.delete(acpSessionId)
    )
    manualSessions.set(acpSessionId, manual)
    const inboundBaseline = inboundUpdateCounts.get(acpSessionId) ?? 0

    // ローカル記録があれば、エージェントの応答を待たずに描く。
    if (hasLocal) seedFromSnapshot(target.entries)
    if (target.systemPrompt && !caps.systemPrompt) notifySystemPromptUnsupported()

    if (!caps.load) {
      const response: ResumeSessionResponse = await withDeadline(
        (cancellationSignal) =>
          ctx.request(
            acp.AGENT_METHODS.session_resume,
            { sessionId: acpSessionId, cwd: project.sandboxPath, ...systemPromptParam },
            { cancellationSignal }
          ),
        REQUEST_DEADLINE_MS
      )
      return {
        session: manual,
        modes: response.modes,
        configOptions: response.configOptions,
        replayed: [],
        replayForComparison: null
      }
    }

    // ライブで描くときだけ replay モードにする。比較用の replay は別の翻訳器で読む。
    if (!hasLocal) translator.setReplayMode(true)
    try {
      const response: LoadSessionResponse = await withDeadline(
        (cancellationSignal) =>
          ctx.request(
            acp.AGENT_METHODS.session_load,
            { sessionId: acpSessionId, cwd: project.sandboxPath, mcpServers: [], ...systemPromptParam },
            { cancellationSignal }
          ),
        REQUEST_DEADLINE_MS
      )
      const expected = (inboundUpdateCounts.get(acpSessionId) ?? 0) - inboundBaseline
      const receivedAtResponse = manual.receivedUpdates
      const delivered = await waitForDelivery(() => manual.receivedUpdates >= expected, REPLAY_DELIVERY_TIMEOUT_MS)
      logger.logDebug(
        `replay-delivery session=${acpSessionId} expected=${expected} receivedAtResponse=${receivedAtResponse} received=${manual.receivedUpdates} complete=${delivered}`
      )
      const replay = manual.drainQueued()
      return {
        session: manual,
        modes: response.modes,
        configOptions: response.configOptions,
        replayed: hasLocal ? [] : replay,
        replayForComparison: hasLocal ? replay : null
      }
    } catch (err) {
      translator.setReplayMode(false)
      throw err
    }
  }

  /**
   * `session/load` の replay をローカル記録と `messageId` の並びで比較し、食い違っていたら
   *   1. 今のローカル記録を `.backup` へ退避し、
   *   2. replay の内容を新しい `{sessionId}.json` として書き込み、
   *   3. 画面も replay の内容で描き直して notice を1行差し込む。
   * 一致・比較不能なら何もしない。
   *
   * replay 中に届いたメタ情報（モード・configOptions・利用可能コマンド等）は同期的に反映する。
   * 比較と置き換えは非同期で、途中で `restoreEpoch` が進んだら結果を捨てる。
   */
  function reconcileReplay(replay: ActiveSessionMessage[], localEntries: SnapshotEntry[], metaState: MutableMetaState): void {
    const replayTranslator = new SessionTranslator(project.sandboxPath)
    replayTranslator.setReplayMode(true)
    const replayAcc = new SnapshotAccumulator()
    const replayEvents: TranscriptEvent[] = []
    const collect = (events: TranscriptEvent[]): void => {
      replayAcc.track(events)
      replayEvents.push(...events)
    }
    for (const message of replay) {
      if (message.kind === 'session_update' && applyMetaUpdate(message.update, metaState, callbacks)) continue
      if (message.kind === 'stop') collect(replayTranslator.handleStop(message.stopReason))
      else collect(replayTranslator.handleSessionUpdate(message.update))
    }
    collect(replayTranslator.handleStop('end_turn'))

    const replayEntries = replayAcc.snapshotEntries()
    const verdict = compareByMessageId(localEntries, replayEntries)
    console.info(`[acp] session/load replay vs local record (${snapshotId}): ${verdict}`)
    // 比較の中身をセッションログに残す。
    logger.logDebug(
      `replay-compare snapshot=${snapshotId} verdict=${verdict} ${JSON.stringify(describeMessageIdComparison(localEntries, replayEntries))}`
    )
    if (verdict !== 'different') return

    const epoch = restoreEpoch
    void (async () => {
      try {
        await backupSnapshot(project.id, snapshotId)
      } catch (err) {
        // 退避できなければ置き換えない。
        console.warn('[acp] failed to back up local snapshot; keeping it as-is', err)
        return
      }
      callbacks.onLocalRecordsChanged()
      if (epoch !== restoreEpoch) return
      snapshotAcc.replaceWith(replayEntries)
      callbacks.onEvent({ type: 'reset', sessionId })
      for (const event of replayEvents) callbacks.onEvent(event)
      callbacks.onEvent({ type: 'notice', id: randomUUID(), key: 'replayAdopted' })
      await persistSnapshot()
    })()
  }

  /**
   * エージェントが `session/close` に対応していれば送り、応答を最大 `CLOSE_SESSION_WAIT_MS` 待つ。
   * 失敗しても呼び出し元の処理は続ける。
   */
  async function closeAgentSession(ctx: ClientContext, acpSessionId: string): Promise<void> {
    if (!capabilities.close) return
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), CLOSE_SESSION_WAIT_MS)
    try {
      await Promise.race([
        ctx.request(
          acp.AGENT_METHODS.session_close,
          { sessionId: acpSessionId },
          { cancellationSignal: controller.signal }
        ),
        new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve()))
      ])
    } catch (err) {
      logger.logDebug(`session/close failed: ${errorMessage(err)}`)
    } finally {
      clearTimeout(timer)
    }
  }

  let releaseConnection: () => void = () => {}
  const closeSignal = new Promise<void>((resolve) => {
    releaseConnection = resolve
  })

  let ready: {
    ctx: ClientContext
    session: SessionHandle
  } | null = null
  let metaState: MutableMetaState | null = null
  const readyPromise = new Promise<{ ctx: ClientContext; session: SessionHandle }>(
    (resolveReady, rejectReady) => {
      const connectionPromise = clientApp.connectWith(stream, async (ctx) => {
        try {
          const initResponse = await raceIdleTimeout(
            ctx.request(acp.AGENT_METHODS.initialize, {
              protocolVersion: PROTOCOL_VERSION,
              clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                terminal: false,
                elicitation: ELICITATION_CAPABILITIES,
                session: { configOptions: { boolean: {} }, notices: {}, compaction: {} }
              },
              clientInfo: { name: 'shovel', version: app.getVersion() }
            }),
            watchdog,
            INITIALIZE_IDLE_TIMEOUT_MS
          )

          const agentProtocolVersion = (initResponse as InitializeResponse | undefined)?.protocolVersion
          if (agentProtocolVersion !== PROTOCOL_VERSION) {
            throw new Error(`エージェントが対応していないプロトコルバージョンを返しました（${String(agentProtocolVersion)}）`)
          }
          capabilities = readCapabilities(initResponse)
          // 実際に動いている版をプロジェクトに記録する。
          recordAcpVersion(project.id, (initResponse as InitializeResponse | undefined)?.agentInfo?.version)
          callbacks.onProgress?.(
            'session',
            !restore ? 'session/new' : capabilities.load ? 'session/load' : 'session/resume'
          )
          const started = restore
            ? await startRestoredSession(ctx, capabilities, restore)
            : await startNewSession(ctx)
          const session = started.session
          currentAcpSessionId = session.sessionId
          const readyValue = { ctx, session }
          ready = readyValue
          metaState = initialMetaState(started.modes, started.configOptions)
          resolveReady(readyValue)

          // ローカル記録がある `session/load`: replay は描かずに比較だけする。
          if (started.replayForComparison && restore) {
            reconcileReplay(started.replayForComparison, restore.entries, metaState)
          }

          // ローカル記録が無い `session/load`: 流し込んできた過去分をここで描き切る。翻訳が
          // 終わるまで replay モードを保ち、最後に stop を1つ通して開いたままのブロックを閉じ、
          // 復元後の内容でスナップショットを取り直す。
          if (started.replayed.length > 0) {
            for (const message of started.replayed) {
              handleSessionMessage(message, translator, callbacks, metaState, snapshotAcc, () => {}, applyAgentTitle)
            }
            handleSessionMessage(
              { kind: 'stop', response: { stopReason: 'end_turn' }, stopReason: 'end_turn' },
              translator,
              callbacks,
              metaState,
              snapshotAcc,
              persistAfterTurn,
              applyAgentTitle
            )
          }
          translator.setReplayMode(false)

          void runUpdateLoop(session, translator, callbacks, metaState, snapshotAcc, loopHooks, applyAgentTitle)
        } catch (err) {
          rejectReady(err)
          throw err
        }
        await closeSignal
      })
      connectionPromise.catch((err: unknown) => {
        cancelPendingRequests()
        callbacks.onFatalError(errorMessage(err))
      })
    }
  )

  let resolvedSession: SessionHandle
  try {
    resolvedSession = (await readyPromise).session
  } catch (err) {
    child.kill()
    logger.close()
    // 接続・ターンが認証エラーで失敗したら認証が必要であることを通知する。
    if (isAuthRequiredError(err)) throw new Error(AUTH_REQUIRED_MARKER, { cause: err })
    throw err
  }
  let currentSession = resolvedSession
  const resolvedMetaState = metaState as MutableMetaState | null
  if (!resolvedMetaState) throw new Error('unreachable: metaState must be set once readyPromise resolves')
  const meta: SessionMeta = {
    sessionId,
    projectId: project.id,
    modes: resolvedMetaState.modes,
    currentModeId: resolvedMetaState.currentModeId,
    configOptions: resolvedMetaState.configOptions,
    usage: resolvedMetaState.usage,
    commands: resolvedMetaState.commands
  }
  callbacks.onMetaChanged(meta)

  return {
    sessionId,
    get snapshotId() {
      return snapshotId
    },
    get acpSessionId() {
      return currentAcpSessionId
    },
    get capabilities() {
      return capabilities
    },
    meta,
    logger,
    async prompt(text: string, attachmentRelPaths: string[] = []) {
      restoreEpoch++
      afterTurn.turnStarted()
      const chips = attachmentRelPaths.map((relPath) => ({
        key: relPath,
        label: relPath.split('/').pop() ?? relPath,
        path: relPath
      }))
      const events = translator.userPrompt(text, chips)
      snapshotAcc.track(events)
      for (const event of events) callbacks.onEvent(event)

      const promptBlocks: ContentBlock[] = attachmentRelPaths.map((relPath) => ({
        type: 'resource_link',
        uri: `file://${path.posix.join(project.sandboxPath, relPath)}`,
        name: relPath.split('/').pop() ?? relPath
      }))
      promptBlocks.push({ type: 'text', text })
      try {
        await currentSession.prompt(promptBlocks)
      } catch (err) {
        afterTurn.turnEnded()
        // 認証エラーなら、renderer が認証画面を出せるように目印を付ける。
        if (isAuthRequiredError(err)) throw new Error(AUTH_REQUIRED_MARKER, { cause: err })
        throw err
      } finally {
        cancelPendingRequests()
      }
    },
    async cancel() {
      if (!ready) return
      cancelPendingRequests()
      await ready.ctx.notify(acp.AGENT_METHODS.session_cancel, { sessionId: currentSession.sessionId })
    },
    async setMode(modeId: string) {
      if (!ready) return
      const { ctx } = ready
      const modeIdBeforeRequest = resolvedMetaState.currentModeId
      await withDeadline(
        (cancellationSignal) =>
          ctx.request(
            acp.AGENT_METHODS.session_set_mode,
            { sessionId: currentSession.sessionId, modeId },
            { cancellationSignal }
          ),
        REQUEST_DEADLINE_MS
      )
      // 応答待ちの間に current_mode_update が届いていれば、そちらの値（実際に適用されたモード）を優先する。
      if (resolvedMetaState.currentModeId !== modeIdBeforeRequest) return
      resolvedMetaState.currentModeId = modeId
      callbacks.onEvent({ ...resolvedMetaState, type: 'sessionMeta' })
    },
    async setConfigOption(configId: string, value: string | boolean) {
      if (!ready) return
      const { ctx } = ready
      const params =
        typeof value === 'boolean'
          ? { sessionId: currentSession.sessionId, configId, type: 'boolean' as const, value }
          : { sessionId: currentSession.sessionId, configId, value }
      const response: SetSessionConfigOptionResponse | undefined = await withDeadline(
        (cancellationSignal) =>
          ctx.request(acp.AGENT_METHODS.session_set_config_option, params, { cancellationSignal }),
        REQUEST_DEADLINE_MS
      )
      // config_option_update が届かないエージェントもあるので、応答の configOptions で表示を更新する。
      if (!response?.configOptions) return
      resolvedMetaState.configOptions = mergeConfigOptions(
        resolvedMetaState.configOptions,
        response.configOptions.map(configOptionToPayload)
      )
      callbacks.onEvent({ ...resolvedMetaState, type: 'sessionMeta' })
    },
    resolvePermission(permissionId: string, optionId: string) {
      const resolve = pendingPermissions.get(permissionId)
      if (resolve) {
        pendingPermissions.delete(permissionId)
        resolve(optionId)
      }
    },
    resolveElicitation(elicitationId: string, reply: ElicitationReply) {
      const pending = pendingElicitations.get(elicitationId)
      if (!pending) return
      if (reply.action === 'accept') {
        // renderer でも検証しているが、送る前に要求のスキーマに照らしてもう一度確かめる。
        const content = checkElicitationContent(pending.fields, reply.content)
        if (!content) {
          logger.logDebug(`ignoring an elicitation answer that does not fit its schema: ${elicitationId}`)
          return
        }
        reply = { action: 'accept', content }
      }
      pendingElicitations.delete(elicitationId)
      pending.resolve(reply)
    },
    async refresh() {
      if (!ready) return snapshotId
      restoreEpoch++
      cancelPendingRequests()
      afterTurn.flush()
      closeOpenBlocks()
      // 前の会話の記録を閉じ、新しい会話は新しい `{snapshotId}.json` に書く。
      await persistSnapshot()
      restoredTitle = undefined
      agentTitle = undefined
      sessionOrigin = undefined
      sessionContinuedFrom = undefined
      snapshotId = randomUUID()
      const previousAcpSessionId = currentSession.sessionId
      currentSession.dispose()
      await closeAgentSession(ready.ctx, previousAcpSessionId)
      snapshotAcc.reset()
      translator.reset()

      const { session: newSession, unsupported } = await createAgentSession(
        ready.ctx,
        resolvedMetaState.configOptions
      )
      const newHandle = new ActiveSessionHandle(newSession)
      currentSession = newHandle
      currentAcpSessionId = newSession.sessionId
      const newMetaState = initialMetaState(newSession.modes, newSession.newSessionResponse.configOptions)
      resolvedMetaState.modes = newMetaState.modes
      resolvedMetaState.currentModeId = newMetaState.currentModeId
      resolvedMetaState.configOptions = newMetaState.configOptions
      // 使用量・利用可能コマンドを未受信の状態に戻す（usage は undefined、commands は空配列）。
      resolvedMetaState.usage = undefined
      resolvedMetaState.commands = []

      callbacks.onEvent({ type: 'reset', sessionId })
      if (unsupported) notifySystemPromptUnsupported()
      callbacks.onEvent({ ...resolvedMetaState, type: 'sessionMeta' })
      void runUpdateLoop(newHandle, translator, callbacks, resolvedMetaState, snapshotAcc, loopHooks, applyAgentTitle)
      return snapshotId
    },
    async listAgentSessions() {
      if (!ready || !capabilities.list) return []
      const { ctx } = ready
      const result: AgentSessionInfo[] = []
      let cursor: string | undefined
      do {
        const response: ListSessionsResponse = await withDeadline(
          (cancellationSignal) =>
            ctx.request(acp.AGENT_METHODS.session_list, { cwd: project.sandboxPath, cursor }, { cancellationSignal }),
          REQUEST_DEADLINE_MS
        )
        for (const info of response.sessions) {
          const updatedAt = info.updatedAt ? Date.parse(info.updatedAt) : NaN
          result.push({
            acpSessionId: info.sessionId,
            title: info.title ?? undefined,
            updatedAt: Number.isNaN(updatedAt) ? undefined : updatedAt
          })
        }
        cursor = response.nextCursor ?? undefined
      } while (cursor)
      return result
    },
    async deleteAgentSession(acpSessionId: string) {
      if (!ready || !capabilities.delete) throw new Error('session/delete is not available')
      const { ctx } = ready
      await withDeadline(
        (cancellationSignal) =>
          ctx.request(acp.AGENT_METHODS.session_delete, { sessionId: acpSessionId }, { cancellationSignal }),
        REQUEST_DEADLINE_MS
      )
    },
    async setAgentSessionTitle(acpSessionId: string, title: string) {
      if (!ready || !capabilities.setTitle) throw new Error('session/set_title is not available')
      const { ctx } = ready
      const response: SetSessionTitleResponse = await withDeadline(
        (cancellationSignal) =>
          ctx.request(
            acp.AGENT_METHODS.session_set_title,
            { sessionId: acpSessionId, title },
            { cancellationSignal }
          ),
        SET_TITLE_DEADLINE_MS
      )
      return response.title
    },
    close() {
      restoreEpoch++
      cancelPendingRequests()
      afterTurn.dispose()
      closeOpenBlocks()
      void persistSnapshot()
      // `session/close` を送れるなら、その応答（上限あり）を待ってからプロセスを終える。
      const closing = ready ? closeAgentSession(ready.ctx, currentSession.sessionId) : Promise.resolve()
      void closing.finally(() => {
        child.kill()
        releaseConnection()
        logger.close()
      })
    }
  }
}

/**
 * `session/load` / `session/resume` で開いたセッション用の `SessionHandle`。
 * `session/update` 通知を自前のキューへ積み、`ActiveSession` と同じ
 * 「`nextUpdate()` で1件ずつ」の形に揃える。`session/prompt` の応答は
 * `ActiveSession` と同様、`stop` メッセージとしてキューへ流す。
 */
/** replay の末尾がハンドラに届くのを待つ上限。普通はマイクロタスク数回で揃う。 */
const REPLAY_DELIVERY_TIMEOUT_MS = 2000

/** `done()` が真になるまでイベントループを1周ずつ譲って待つ。期限切れなら false。 */
async function waitForDelivery(done: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) return false
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return true
}

class ManualSession implements SessionHandle {
  private readonly queued: LoopMessage[] = []
  /** これまでに受け取った `session/update` の通数（replay の取りこぼし検出用）。 */
  receivedUpdates = 0
  private waiting: ((message: LoopMessage) => void) | null = null
  private disposed = false

  constructor(
    readonly sessionId: string,
    private readonly ctx: ClientContext,
    private readonly promptMethod: string,
    private readonly onDispose: () => void
  ) {}

  enqueue(message: LoopMessage): void {
    if (this.disposed) return
    if (message.kind === 'session_update') this.receivedUpdates++
    const waiting = this.waiting
    if (waiting) {
      this.waiting = null
      waiting(message)
      return
    }
    this.queued.push(message)
  }

  /**
   * いまキューに溜まっている分をすべて取り出して空にする。
   * `session/load` が呼び出し中に流し込んでくる replay を「ここまでが過去分」
   * と確定させるために使う（以降に届くものはライブの更新）。
   */
  drainQueued(): ActiveSessionMessage[] {
    return this.queued.splice(0, this.queued.length).filter(isSessionMessage)
  }

  nextUpdate(): Promise<LoopMessage> {
    const queued = this.queued.shift()
    if (queued) return Promise.resolve(queued)
    // dispose 済みなら永久に解決しない Promise を返す。runUpdateLoop は
    // ActiveSession の場合と同じく「もう更新は来ない」状態で止まればよい。
    if (this.disposed) return new Promise<LoopMessage>(() => {})
    return new Promise<LoopMessage>((resolve) => {
      this.waiting = resolve
    })
  }

  async prompt(blocks: ContentBlock[]): Promise<PromptResponse> {
    let response: PromptResponse
    try {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      response = (await this.ctx.request(this.promptMethod, {
        sessionId: this.sessionId,
        prompt: blocks
      })) as PromptResponse
    } catch (err) {
      this.enqueue({ kind: 'turnFailed', error: err })
      throw err
    }
    this.enqueue({ kind: 'stop', response, stopReason: response.stopReason })
    return response
  }

  dispose(): void {
    this.disposed = true
    this.waiting = null
    this.queued.length = 0
    this.onDispose()
  }
}

/**
 * `initialize` の応答からエージェントの対応状況を読む。
 * `load` は `agentCapabilities.loadSession`、他は `sessionCapabilities.*` の有無で判定する。
 */
function readCapabilities(response: unknown): SessionCapabilities {
  const agentCapabilities = (response as InitializeResponse | undefined)?.agentCapabilities
  const sessionCapabilities = agentCapabilities?.sessionCapabilities
  return {
    load: agentCapabilities?.loadSession === true,
    resume: sessionCapabilities?.resume != null,
    list: sessionCapabilities?.list != null,
    delete: sessionCapabilities?.delete != null,
    close: sessionCapabilities?.close != null,
    setTitle: sessionCapabilities?.title != null,
    initialConfigOptions: sessionCapabilities?.options != null,
    systemPrompt: sessionCapabilities?.systemPrompt != null
  }
}

/** ACP の `systemPrompt`（`append` モード、テキスト1ブロック）を組み立てる。 */
function appendSystemPrompt(text: string): SystemPrompt {
  return { mode: 'append', content: [{ type: 'text', text }] }
}

/** 過去のセッションを復元して開くときの指定。`sessionManager` が組み立てる。 */
export interface RestoreRequest {
  /** 復元するスナップショットの id。以降の保存もこの id のファイルへ行う。 */
  snapshotId: string
  /** エージェント側のセッション id（スナップショットに保存してある）。 */
  acpSessionId: string
  /** ローカルスナップショットの中身。描画し、スナップショットの蓄積にも積み直す。 */
  entries: SnapshotEntry[]
  /** 元のスナップショットのタイトル。記録を保存し直すときに引き継ぐ。 */
  title?: string
  /** 元のセッションを始めたときに送ったシステムプロンプトの追記（スナップショットに記録してある）。 */
  systemPrompt?: string
  /** セッションの作成元。以降の保存に引き継ぐ。 */
  origin?: SessionOrigin
}

interface MutableMetaState {
  modes: SessionMode[]
  currentModeId?: string
  configOptions: ConfigOption[]
  usage?: SessionUsage
  commands: SessionCommand[]
}

/**
 * メタ情報の更新（モード・configOptions・使用量・利用可能コマンド）なら
 * 状態へ反映して renderer に知らせ、true を返す。トランスクリプト本文に
 * 関わる更新なら何もせず false。
 */
function applyMetaUpdate(update: SessionUpdate, metaState: MutableMetaState, callbacks: SessionRuntimeCallbacks): boolean {
  if (update.sessionUpdate === 'current_mode_update') {
    metaState.currentModeId = update.currentModeId
  } else if (update.sessionUpdate === 'config_option_update') {
    metaState.configOptions = update.configOptions.map(configOptionToPayload)
  } else if (update.sessionUpdate === 'usage_update') {
    metaState.usage = {
      used: update.used,
      size: update.size,
      costAmount: update.cost?.amount,
      costCurrency: update.cost?.currency
    }
  } else if (update.sessionUpdate === 'available_commands_update') {
    metaState.commands = update.availableCommands.map((c) => ({
      name: c.name,
      description: c.description,
      inputHint: c.input?.hint
    }))
  } else {
    return false
  }
  callbacks.onEvent({ ...metaState, type: 'sessionMeta' })
  return true
}

/** 1件の更新（または `stop`）を翻訳して renderer へ流す。replay とライブで共用する。 */
function handleSessionMessage(
  message: ActiveSessionMessage,
  translator: SessionTranslator,
  callbacks: SessionRuntimeCallbacks,
  metaState: MutableMetaState,
  snapshotAcc: SnapshotAccumulator,
  onStop: () => void,
  onTitle: (title: string) => void
): void {
  {
    if (message.kind === 'stop') {
      const events = translator.handleStop(message.stopReason)
      snapshotAcc.track(events)
      for (const event of events) callbacks.onEvent(event)
      onStop()
      return
    }
    const update = message.update
    if (update.sessionUpdate === 'session_info_update') {
      if (update.title) onTitle(update.title)
      return
    }
    if (applyMetaUpdate(update, metaState, callbacks)) return
    const events = translator.handleSessionUpdate(update)
    snapshotAcc.track(events)
    for (const event of events) callbacks.onEvent(event)
  }
}

/** `runUpdateLoop` が処理した `stop` と更新の通知先。 */
interface LoopHooks {
  onStop: () => void
  /** `session/prompt` がエラーで返り、そのターンの更新を処理し終えたとき。 */
  onTurnFailed: (error: unknown) => void
  onUpdate: (update: SessionUpdate) => void
}

async function runUpdateLoop(
  session: SessionHandle,
  translator: SessionTranslator,
  callbacks: SessionRuntimeCallbacks,
  metaState: MutableMetaState,
  snapshotAcc: SnapshotAccumulator,
  hooks: LoopHooks,
  onTitle: (title: string) => void
): Promise<void> {
  // prompt() の完了は `stop` メッセージとして下のループに流れてくる。
  for (;;) {
    let message: LoopMessage
    try {
      message = await session.nextUpdate()
    } catch {
      // セッションが閉じられた（dispose/接続終了）。ループを終える。
      return
    }
    if (message.kind === 'turnFailed') {
      hooks.onTurnFailed(message.error)
      continue
    }
    handleSessionMessage(message, translator, callbacks, metaState, snapshotAcc, hooks.onStop, onTitle)
    if (message.kind === 'session_update') hooks.onUpdate(message.update)
  }
}

async function handlePermissionRequest(
  params: RequestPermissionRequest,
  callbacks: SessionRuntimeCallbacks,
  translator: SessionTranslator,
  pending: Map<string, (optionId: string | null) => void>,
  signal: AbortSignal
): Promise<RequestPermissionResponse> {
  const permissionId = randomUUID()
  callbacks.onEvent(permissionRequestToEvent(permissionId, params))

  const optionId = await new Promise<string | null>((resolve) => {
    pending.set(permissionId, resolve)
    signal.addEventListener('abort', () => {
      pending.delete(permissionId)
      resolve(null)
    })
  })

  if (optionId === null) {
    callbacks.onEvent({ type: 'permissionResolved', id: permissionId, status: 'cancelled' })
    return { outcome: { outcome: 'cancelled' } }
  }
  callbacks.onEvent({ type: 'permissionResolved', id: permissionId, status: 'selected', optionId })
  return { outcome: { outcome: 'selected', optionId } }
}

interface PendingElicitation {
  fields: ElicitationField[]
  resolve: (reply: ElicitationReply | null) => void
}

/** 質問への応答を待つ。エージェントが要求を取り消したとき（`$/cancel_request`）は cancel で返す。 */
async function awaitElicitationReply(
  elicitationId: string,
  fields: ElicitationField[],
  callbacks: SessionRuntimeCallbacks,
  pending: Map<string, PendingElicitation>,
  signal: AbortSignal
): Promise<CreateElicitationResponse> {
  const reply = await new Promise<ElicitationReply | null>((resolve) => {
    pending.set(elicitationId, { fields, resolve })
    signal.addEventListener('abort', () => {
      pending.delete(elicitationId)
      resolve(null)
    })
  })

  const response = replyToResponse(reply ?? { action: 'cancel' })
  callbacks.onEvent({
    type: 'elicitationResolved',
    id: elicitationId,
    action: response.action,
    content: response.action === 'accept' ? response.content : undefined
  })
  return response
}

function initialMetaState(
  modeState: SessionModeState | null | undefined,
  options: SessionConfigOption[] | null | undefined
): MutableMetaState {
  const modes: SessionMode[] = (modeState?.availableModes ?? []).map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description ?? undefined
  }))
  return {
    modes,
    currentModeId: modeState?.currentModeId,
    configOptions: (options ?? []).map(configOptionToPayload),
    commands: []
  }
}

function configOptionToPayload(option: SessionConfigOption): ConfigOption {
  if (option.type === 'boolean') {
    return {
      configId: option.id,
      category: option.category ?? 'other',
      label: option.name,
      description: option.description ?? undefined,
      kind: 'boolean',
      currentValue: String(option.currentValue)
    }
  }
  const rawOptions = option.options as Array<
    { value: string; name: string; description?: string | null } | { group: string; name: string; options: Array<{ value: string; name: string; description?: string | null }> }
  >
  const flatOptions = rawOptions.flatMap((o) => ('group' in o ? o.options : [o]))
  return {
    configId: option.id,
    category: option.category ?? 'other',
    label: option.name,
    description: option.description ?? undefined,
    kind: 'select',
    currentValue: option.currentValue,
    options: flatOptions.map((o) => ({
      value: o.value,
      label: o.name,
      description: o.description ?? undefined
    }))
  }
}

async function raceIdleTimeout<T>(promise: Promise<T>, watchdog: IdleWatchdog, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const interval = setInterval(() => {
      if (settled) return
      if (watchdog.idleMs() > timeoutMs) {
        settled = true
        clearInterval(interval)
        reject(new Error(`接続がタイムアウトしました（${Math.round(timeoutMs / 1000)}秒間応答がありません）`))
      }
    }, 1000)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearInterval(interval)
        resolve(value)
      },
      (err) => {
        if (settled) return
        settled = true
        clearInterval(interval)
        reject(err)
      }
    )
  })
}

/**
 * `send` が返すリクエストに締切を設ける。締切を過ぎたら `send` に渡した signal を中断し
 * （SDK がエージェントへ `$/cancel_request` を送る）、エラーで終える。
 */
async function withDeadline<T>(send: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController()
  const promise = send(controller.signal)
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort()
      reject(new Error('request timed out'))
    }, timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
