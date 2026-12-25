/**
 * main ⇔ renderer の IPC チャンネル定義。
 * トランスクリプトのイベントは `{ sessionId, event }` の封筒でラップして送り、
 * renderer 側で sessionId によってタブへ振り分ける。
 */

import type { TranscriptAction, TranscriptEvent } from './types/transcript'
import type { AcpUpdateOffer, AgentEntry, Project, ProjectListResult, SandboxProject } from './types/project'
import type {
  Handoff,
  HandoffSource,
  HistoryListing,
  LocalRecordSummary,
  LocalSearchResult,
  RestoredTab,
  SavedTab,
  SessionMeta,
  SessionSnapshot
} from './types/session'
import type { FileReadResult, FileSearchResults, FsEntry, WriteTextResult } from './types/filer'
import type { CommandExit, CommandHistory, CommandOutputChunk, CommandTtyOutput } from './types/command'
import type { AppSettings } from './types/settings'
import type { CliInstallResult, CliInstallStatus } from './types/cli'
import type { PlanUsageState } from './planUsage'
import type { KeepAwakeChoice, KeepAwakeState } from './keepAwake'
import type { RemoteAddressCandidate, RemotePairing, RemoteState } from './remote'
import type { SbxLsEntry } from './types/sbx'
import type { ApprovalOption, NetworkBlocks, PendingApprovals } from './types/network'
import type { NewFileKind } from './fileKinds'
import type { AppPathStatus, OpenWithAppEntry } from './openWith'
import type { Bookmark } from './types/browser'
import type { ChatTarget, DraftInsertion } from './chatDraft'

export const IpcChannel = {
  // renderer -> main (invoke/handle)
  ProjectsList: 'projects:list',
  ProjectsCreateNewDir: 'projects:createNewDir',
  ProjectsCreateExistingDir: 'projects:createExistingDir',
  ProjectsCreateLocal: 'projects:createLocal',
  ProjectsListImportable: 'projects:listImportable',
  ProjectsCreateFromExisting: 'projects:createFromExisting',
  ProjectsRename: 'projects:rename',
  ProjectsRemove: 'projects:remove',
  ProjectsOpen: 'projects:open',
  ProjectsPickBaseDirectory: 'projects:pickBaseDirectory',
  ProjectsDiagnose: 'projects:diagnose',
  ProjectsDiagnostics: 'projects:diagnostics',
  ProjectsStop: 'projects:stop',
  ProjectsOpenTerminal: 'projects:openTerminal',
  ProjectsOpenSbxLogin: 'projects:openSbxLogin',
  ProjectsOpenDataDir: 'projects:openDataDir',
  ProjectsNetworkBlocks: 'projects:networkBlocks',
  ProjectsAllowNetworkHost: 'projects:allowNetworkHost',
  ProjectsSetNetworkHostIgnored: 'projects:setNetworkHostIgnored',
  ProjectsPendingApprovals: 'projects:pendingApprovals',
  ProjectsRespondApproval: 'projects:respondApproval',
  ProjectsSetSystemPrompt: 'projects:setSystemPrompt',
  ProjectsRelinkRecreatedSandbox: 'projects:relinkRecreatedSandbox',
  ProjectsRecreateSandbox: 'projects:recreateSandbox',
  AppOpenProjectManager: 'app:openProjectManager',
  SettingsGet: 'settings:get',
  SettingsUpdate: 'settings:update',
  SettingsChanged: 'settings:changed',
  CliStatus: 'cli:status',
  CliInstall: 'cli:install',
  CliUninstall: 'cli:uninstall',
  OpenWithCheckPath: 'openWith:checkPath',
  OpenWithPickPath: 'openWith:pickPath',
  OpenWithListFor: 'openWith:listFor',
  OpenWithOpen: 'openWith:open',
  PlanUsageGet: 'planUsage:get',
  PlanUsageRefresh: 'planUsage:refresh',
  PlanUsageChanged: 'planUsage:changed',
  KeepAwakeGet: 'keepAwake:get',
  KeepAwakeSetManual: 'keepAwake:setManual',
  KeepAwakeChanged: 'keepAwake:changed',
  RemoteGet: 'remote:get',
  RemoteCandidates: 'remote:candidates',
  RemoteStart: 'remote:start',
  RemoteStop: 'remote:stop',
  RemoteCreatePairing: 'remote:createPairing',
  RemoteRevokeDevice: 'remote:revokeDevice',
  RemoteChanged: 'remote:changed',
  SidebarGetWidths: 'sidebar:getWidths',
  SidebarSetWidth: 'sidebar:setWidth',
  TabsRestore: 'tabs:restore',
  TabsSave: 'tabs:save',
  AuthStatus: 'auth:status',
  AuthSetApiKey: 'auth:setApiKey',
  AuthOpenLoginTerminal: 'auth:openLoginTerminal',
  AgentsList: 'agents:list',
  AgentsAcpUpdateOffer: 'agents:acpUpdateOffer',
  AgentsResolveAcpUpdate: 'agents:resolveAcpUpdate',
  AgentsRollbackAcpVersion: 'agents:rollbackAcpVersion',
  AgentsReinstallAdapter: 'agents:reinstallAdapter',

  SessionOpenTab: 'session:openTab',
  SessionResumeTab: 'session:resumeTab',
  SessionResumeAgentSession: 'session:resumeAgentSession',
  SessionCloseTab: 'session:closeTab',
  SessionRefresh: 'session:refresh',
  SessionPrompt: 'session:prompt',
  SessionCancel: 'session:cancel',
  SessionSetMode: 'session:setMode',
  SessionSetConfigOption: 'session:setConfigOption',
  SessionAction: 'session:action', // TranscriptAction (openFile / copyText / permission 等)
  SessionListHistory: 'session:listHistory',
  SessionRename: 'session:rename',
  SessionDeleteHistory: 'session:deleteHistory',
  SessionDeleteBackups: 'session:deleteBackups',
  SessionListLocalRecords: 'session:listLocalRecords',
  SessionReadLocalRecord: 'session:readLocalRecord',
  SessionCreateHandoff: 'session:createHandoff',
  SessionSearchLocal: 'session:searchLocal',

  FsList: 'fs:list',
  FsReadFile: 'fs:readFile',
  FsWriteTextFile: 'fs:writeTextFile',
  FsRename: 'fs:rename',
  FsDelete: 'fs:delete',
  FsMove: 'fs:move',
  FsCopy: 'fs:copy',
  FsOpenInOS: 'fs:openInOS',
  FsMkdir: 'fs:mkdir',
  FsCreateFile: 'fs:createFile',
  FsReadClipboardFiles: 'fs:readClipboardFiles',
  FsCopyExternal: 'fs:copyExternal',
  FsSearch: 'fs:search',
  FsSaveAnnotatedImage: 'fs:saveAnnotatedImage',

  CommandRun: 'command:run',
  CommandRunTty: 'command:runTty',
  CommandSendInput: 'command:sendInput',
  CommandResizeTty: 'command:resizeTty',
  CommandCancel: 'command:cancel',
  CommandHistory: 'command:history',
  CommandRemoveHistory: 'command:removeHistory',
  CommandPin: 'command:pin',
  CommandUnpin: 'command:unpin',

  PrintOpenPreview: 'print:openPreview',
  PrintRun: 'print:run',
  PrintRunHtml: 'print:runHtml',

  BrowserOpenExternal: 'browser:openExternal',
  BrowserSetChatTargets: 'browser:setChatTargets',
  BrowserSetAutoRefresh: 'browser:setAutoRefresh',
  BrowserOpenPageMenu: 'browser:openPageMenu',
  BrowserGetLocalPageNetwork: 'browser:getLocalPageNetwork',
  BrowserSetLocalPageNetwork: 'browser:setLocalPageNetwork',
  BookmarksList: 'bookmarks:list',
  BookmarksSave: 'bookmarks:save',

  // main -> renderer (send)
  TranscriptEvent: 'transcript:event',
  ProjectsProgress: 'projects:progress',
  SandboxStatusChanged: 'sandbox:statusChanged',
  CommandOutput: 'command:output',
  CommandTtyOutput: 'command:ttyOutput',
  CommandExit: 'command:exit',
  SessionLocalRecordsChanged: 'session:localRecordsChanged',
  SessionOpenProgress: 'session:openProgress',
  BrowserOpenUrl: 'browser:openUrl',
  BrowserFindRequested: 'browser:findRequested',
  BrowserFocused: 'browser:focused',
  BrowserInsertToChat: 'browser:insertToChat',
  BrowserAttachToChat: 'browser:attachToChat',
  BrowserAnnotateScreenshot: 'browser:annotateScreenshot',
  BrowserScreenshotSaved: 'browser:screenshotSaved',
  BrowserPermissionDenied: 'browser:permissionDenied',
  BrowserAutoRefresh: 'browser:autoRefresh',
  BrowserLocalPageNetworkChanged: 'browser:localPageNetworkChanged'
} as const

export interface CreateNewDirRequest {
  agentId: string
  displayName: string
  baseDir: string
  dirName: string
  sandboxName: string
}

export interface CreateExistingDirRequest {
  agentId: string
  hostPath: string
  displayName: string
}

/** サンドボックス無しのプロジェクトの作成。フォルダは新しく作るか、既存のものを使う。 */
export interface CreateLocalRequest {
  displayName: string
  directory: { kind: 'new'; baseDir: string; dirName: string } | { kind: 'existing'; hostPath: string }
}

export interface ImportableSandbox {
  sandboxName: string
  sandboxId: string
  agentId: string | null
  sbxAgentRaw: string
  hostPath: string
  status: 'running' | 'stopped'
  /** ワークスペースのフォルダがすでにプロジェクトとして登録されていれば、その名前。取り込めない。 */
  registeredProjectName: string | null
}

export interface CreateFromExistingRequest {
  sandboxName: string
  displayName: string
}

export interface ProjectProgress {
  step: string
  message: string
}

/**
 * 新しいタブを開くまでの段階。
 *   - docker: Docker へのサインインとサンドボックスの有無の確認（`sbx ls --json`）
 *   - auth: エージェントの認証状態の確認（`sbx exec <name> <statusCommand>`）
 *   - sandbox: サンドボックスの生存確認（`sbx exec <name> echo`。auth のコマンドが非0で終わったときだけ）
 *   - nodeCheck: サンドボックスの `npx` の有無の確認
 *   - nodeInstall: サンドボックスへの Node.js と npm のインストール（`npx` が無かったときだけ）
 *   - adapter: ACP アダプタの起動と `initialize`（`npx` によるパッケージ取得を含む）
 *   - session: `session/new`（復元時は `session/load` / `session/resume`）
 */
export type SessionOpenStep = 'docker' | 'auth' | 'sandbox' | 'nodeCheck' | 'nodeInstall' | 'adapter' | 'session'

/** `openTab` の途中経過。`requestId` は renderer が `openTab` に渡した id。 */
export interface SessionOpenProgress {
  requestId: string
  step: SessionOpenStep
  /** 実行しているコマンドやメソッド（表示用）。 */
  detail?: string
}

export interface SessionEnvelope {
  sessionId: string
  event: TranscriptEvent
}

/** プロジェクトの詳細の診断情報。 */
export interface ProjectDiagnostics {
  project: SandboxProject
  /** エージェントの表示名（ACP レジストリの `name`。例: `Claude Agent`）。 */
  agentName: string
  /** 接続中のチャットがあるか（どのウィンドウかは問わない）。 */
  hasOpenChats: boolean
  diagnoseOutput: string
  sbxLsEntry: SbxLsEntry | null
  /**
   * 最後に開いたセッションのログファイルから抜き出した ACP トラフィック（`IN`/`OUT` 行）と
   * エージェントの `stderr`（`STDERR` 行）。末尾側を `RECENT_LOG_LINES` 行に切り詰める。
   * 一度もセッションを開いていなければ `null`。
   */
  acpTrafficLog: string | null
  stderrLog: string | null
  /** ログ／セッションキャッシュ（スナップショット）の置き場。 */
  logsDir: string
  snapshotsDir: string
}

/** プロジェクト詳細から OS のファイルマネージャーで開けるディレクトリ。 */
export type DataDirKind = 'logs' | 'snapshots'

export interface RendererApi {
  /** タブ切り替えショートカットの修飾キーを出し分けるための OS 種別。 */
  platform: NodeJS.Platform
  app: {
    openProjectManager(): Promise<void>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: Partial<AppSettings>): Promise<AppSettings>
    /** 変更は開いている全ウィンドウに反映する。 */
    onChanged(cb: (settings: AppSettings) => void): () => void
  }
  /** コマンドラインツール `shovel`（設定ダイアログから入れ外しする）。 */
  /** 登録したアプリケーションで開く。登録そのものは `settings.openWithApps`。 */
  openWith: {
    /** アプリのパスが実在して起動できるか。名前だけなら PATH から探す。 */
    checkPath(appPath: string): Promise<AppPathStatus>
    /** アプリを選ぶダイアログ。キャンセルなら null。 */
    pickPath(): Promise<string | null>
    /** ファイラーで右クリックした対象に出すアプリ。 */
    listFor(projectId: string, relPath: string): Promise<OpenWithAppEntry[]>
    /** 起動に失敗したら、`parseOpenWithError` で読めるメッセージで reject する。 */
    open(projectId: string, relPath: string, appId: string): Promise<void>
  }
  cli: {
    status(): Promise<CliInstallStatus>
    install(): Promise<CliInstallResult>
    uninstall(): Promise<CliInstallResult>
  }
  planUsage: {
    get(): Promise<PlanUsageState>
    /** 前回の取得からの経過時間に関わらず取り直す。 */
    refresh(): Promise<void>
    /** 状態の変化は開いている全ウィンドウに届く。 */
    onChanged(cb: (state: PlanUsageState) => void): () => void
  }
  keepAwake: {
    get(): Promise<KeepAwakeState>
    /** 手動 ON（すでに ON なら期限を置き換える）。`null` で手動 OFF。 */
    setManual(choice: KeepAwakeChoice | null): Promise<void>
    /** 状態の変化は開いている全ウィンドウに届く。 */
    onChanged(cb: (state: KeepAwakeState) => void): () => void
  }
  /** スマートフォンからの操作（アプリ全体で1つのサーバー）。 */
  remote: {
    get(): Promise<RemoteState>
    /** 待ち受けに選べるアドレス。 */
    candidates(): Promise<RemoteAddressCandidate[]>
    start(interfaceName: string, address: string): Promise<void>
    stop(): Promise<void>
    /** ペアリング用の URL を作り直す。前の URL は使えなくなる。 */
    createPairing(): Promise<RemotePairing>
    revokeDevice(): Promise<void>
    /** 状態の変化は開いている全ウィンドウに届く。 */
    onChanged(cb: (state: RemoteState) => void): () => void
  }
  sidebar: {
    /** パネル id(tabs/filer) ごとの幅(px)。 */
    getWidths(): Promise<Record<string, number>>
    setWidth(panel: string, width: number): Promise<void>
  }
  tabs: {
    /** 前回ウィンドウで開いていたタブ（表示順）。消えたファイル・記録は除いてある。 */
    restore(projectId: string): Promise<RestoredTab[]>
    save(projectId: string, tabs: SavedTab[]): Promise<void>
  }
  auth: {
    status(projectId: string): Promise<{ loggedIn: boolean; checkFailed: boolean }>
    setApiKey(projectId: string, apiKey: string): Promise<void>
    openLoginTerminal(projectId: string): Promise<void>
  }
  projects: {
    list(): Promise<ProjectListResult>
    createNewDir(req: CreateNewDirRequest): Promise<Project>
    createExistingDir(req: CreateExistingDirRequest): Promise<Project>
    createLocal(req: CreateLocalRequest): Promise<Project>
    listImportable(): Promise<ImportableSandbox[]>
    createFromExisting(req: CreateFromExistingRequest): Promise<Project>
    rename(id: string, displayName: string): Promise<void>
    remove(id: string, trashHostDir: boolean): Promise<void>
    open(id: string): Promise<void>
    pickBaseDirectory(): Promise<string | null>
    diagnose(): Promise<string>
    diagnostics(id: string): Promise<ProjectDiagnostics>
    stop(id: string): Promise<void>
    openTerminal(id: string): Promise<void>
    /** OS のターミナルで `sbx login`（Docker へのサインイン）を開く。 */
    openSbxLogin(): Promise<void>
    /**
     * ログ／セッションキャッシュのディレクトリを OS のファイルマネージャーで開く。
     * このプロジェクトの最新のログファイルがあれば、それを選択した状態で開く。
     */
    openDataDir(id: string, kind: DataDirKind): Promise<void>
    /** 承認待ち（`sbx policy approval ls`）と、`sbx policy log` で拒否された通信のうち、いまのルールでもまだ通らないもの。 */
    networkBlocks(id: string): Promise<NetworkBlocks>
    /** このプロジェクトのサンドボックスの承認待ち。 */
    pendingApprovals(id: string): Promise<PendingApprovals>
    /** 承認待ちに答える（`sbx policy approval respond`）。もう承認待ちでなければ `APPROVAL_NOT_PENDING_MARKER` の例外。 */
    respondApproval(id: string, approvalId: string, option: ApprovalOption): Promise<void>
    /** 宛先 `host:port` への通信を、このプロジェクトのサンドボックスだけに許可する（`sbx policy allow network --sandbox`）。 */
    allowNetworkHost(id: string, host: string): Promise<void>
    /** 宛先をプロジェクトの無視リストに入れる／外す。 */
    setNetworkHostIgnored(id: string, host: string, ignored: boolean): Promise<void>
    /** システムプロンプトの追記を保存する（前後の空白は除き、空なら消す）。 */
    setSystemPrompt(id: string, text: string): Promise<void>
    /** 作り直されたサンドボックスへ付け替えるか尋ね、付け替えたら true。 */
    relinkRecreatedSandbox(id: string): Promise<boolean>
    /** 無くなったサンドボックスを、プロジェクトの設定と履歴を残したまま作り直す。進捗は `onProgress` に届く。 */
    recreateSandbox(id: string): Promise<void>
    onProgress(cb: (p: ProjectProgress) => void): () => void
  }
  agents: {
    list(): Promise<AgentEntry[]>
    /** ACP アダプタの更新を尋ねるべきなら、その内容。 */
    acpUpdateOffer(projectId: string): Promise<AcpUpdateOffer | null>
    /** 更新の確認への答え（true: 最新版にする、false: 今の版のまま）。 */
    resolveAcpUpdate(projectId: string, update: boolean): Promise<void>
    /** 記録する版を更新前の版（`previousAcpVersion`）に戻す。開いているタブには効かない。 */
    rollbackAcpVersion(projectId: string): Promise<void>
    /** サンドボックス内の ACP アダプタを消す（次の接続で取り直す）。動作中なら `ADAPTER_BUSY_MARKER` の例外。 */
    reinstallAdapter(projectId: string): Promise<void>
  }
  session: {
    /** `sessionId` はタブ id、`snapshotId` はそのタブがいま書き込んでいるスナップショットの id。 */
    openTab(
      projectId: string,
      requestId?: string,
      /** 別の記録を引き継いで始めるとき、その記録。新しい記録に残す。 */
      continuedFrom?: HandoffSource
    ): Promise<{ sessionId: string; snapshotId: string; meta: SessionMeta }>
    /** `openTab` の途中経過（`requestId` を渡したときだけ届く）。 */
    onOpenProgress(cb: (progress: SessionOpenProgress) => void): () => void
    /** 過去のセッションを session/load か session/resume で再開する。 */
    resumeTab(
      projectId: string,
      snapshotSessionId: string
    ): Promise<{ sessionId: string; snapshotId: string; meta: SessionMeta }>
    /** 「エージェントのみ」の行（ローカル記録が無い）を再開する。 */
    resumeAgentSession(
      projectId: string,
      acpSessionId: string,
      title?: string
    ): Promise<{ sessionId: string; snapshotId: string; meta: SessionMeta }>
    closeTab(sessionId: string): Promise<void>
    /** ↻。新しい会話のスナップショット id を返す。 */
    refresh(sessionId: string): Promise<string>
    prompt(sessionId: string, text: string, attachmentRelPaths?: string[]): Promise<void>
    cancel(sessionId: string): Promise<void>
    setMode(sessionId: string, modeId: string): Promise<void>
    setConfigOption(sessionId: string, configId: string, value: string | boolean): Promise<void>
    dispatch(action: TranscriptAction): Promise<void>
    onEvent(cb: (envelope: SessionEnvelope) => void): () => void
    /** 履歴一覧（`session/list` とローカル記録の和集合）。 */
    listHistory(projectId: string): Promise<HistoryListing>
    /**
     * セッションの名前を変え、実際に付いた名前を返す。`snapshotId` はスナップショット id
     * （開いているタブならその `snapshotId`）、`acpSessionId` はローカル記録の無いセッションの指定に使う。
     */
    rename(
      projectId: string,
      target: { snapshotId?: string; acpSessionId?: string },
      title: string
    ): Promise<string>
    /** ソフトデリート（`.deleted` へ退避。バックアップも一緒に）。 */
    deleteHistory(projectId: string, target: { snapshotId?: string; acpSessionId?: string }): Promise<void>
    /**
     * バックアップのソフトデリート（`.deleted-backup` へ退避）。`fileNames` を省略すると
     * そのスナップショット id のバックアップすべて。退避した元のファイル名を返す。
     */
    deleteBackups(projectId: string, snapshotId: string, fileNames?: string[]): Promise<string[]>
    /** 現在・バックアップ・削除済み・削除したバックアップを含む、このプロジェクトの全ローカル記録の要約。 */
    listLocalRecords(projectId: string): Promise<LocalRecordSummary[]>
    /** ファイル名で指定したローカル記録（バックアップ・削除済みを含む）を読む。 */
    readLocalRecord(projectId: string, fileName: string): Promise<SessionSnapshot | null>
    /** ローカル記録を、別のセッションへ引き継ぐための Markdown としてプロジェクトの中に書き出す。 */
    createHandoff(projectId: string, fileName: string): Promise<Handoff>
    /** ローカルセッション検索。新しい検索に追い越されたときは null。 */
    searchLocal(projectId: string, query: string, includeDeleted: boolean): Promise<LocalSearchResult[] | null>
    /** 履歴一覧を取り直すべきときの通知（引数は projectId）。 */
    onLocalRecordsChanged(cb: (projectId: string) => void): () => void
  }
  fs: {
    list(projectId: string, relPath: string): Promise<FsEntry[]>
    readFile(projectId: string, relPath: string): Promise<FileReadResult>
    writeTextFile(projectId: string, relPath: string, content: string): Promise<WriteTextResult>
    rename(projectId: string, relPath: string, newName: string): Promise<void>
    remove(projectId: string, relPath: string): Promise<void>
    move(projectId: string, relPath: string, destDirRelPath: string): Promise<void>
    copy(projectId: string, relPath: string, destDirRelPath: string): Promise<string>
    openInOS(projectId: string, relPath: string): Promise<void>
    mkdir(projectId: string, parentRelPath: string): Promise<string>
    /** 「新規ファイル」。作ったファイルの相対パスを返す。 */
    createFile(projectId: string, parentRelPath: string, kind: NewFileKind): Promise<string>
    /** OS のクリップボードにある「コピーされたファイル」の絶対パス（無ければ空）。 */
    readClipboardFiles(): Promise<string[]>
    /** アプリ外のファイル・フォルダをプロジェクト内へコピーする（移動はしない）。 */
    copyExternal(projectId: string, absPaths: string[], destDirRelPath: string): Promise<string[]>
    /** ドロップされた `File` のホスト上の絶対パス（Electron の `webUtils.getPathForFile`）。 */
    pathForFile(file: File): string
    /** ファイル名とコンテンツの検索（`scopeRelPath` が空ならプロジェクト全体）。新しい検索に追い越されたときは null。 */
    search(projectId: string, scopeRelPath: string, query: string): Promise<FileSearchResults | null>
    /** 注釈を付けた画像（PNG）を元の画像の隣に別のファイルとして保存し、その相対パスを返す。 */
    saveAnnotatedImage(projectId: string, sourceRelPath: string, png: Uint8Array): Promise<string>
  }
  command: {
    run(projectId: string, command: string): Promise<{ runId: string }>
    /** TTY モードで実行する（サンドボックス内に PTY を作る）。`cols`/`rows` は端末の初期サイズ。 */
    runTty(projectId: string, command: string, cols: number, rows: number): Promise<{ runId: string }>
    sendInput(runId: string, text: string): Promise<void>
    resizeTty(runId: string, cols: number, rows: number): Promise<void>
    cancel(runId: string): Promise<void>
    history(projectId: string): Promise<CommandHistory>
    removeHistory(projectId: string, command: string): Promise<CommandHistory>
    pin(projectId: string, command: string): Promise<CommandHistory>
    unpin(projectId: string, command: string): Promise<CommandHistory>
    onOutput(cb: (chunk: CommandOutputChunk) => void): () => void
    onTtyOutput(cb: (chunk: CommandTtyOutput) => void): () => void
    onExit(cb: (exit: CommandExit) => void): () => void
  }
  print: {
    /** Markdown / HTML ファイルの印刷用表示を別ウィンドウで開く。 */
    openPreview(projectId: string, relPath: string): Promise<void>
    /** 呼び出したウィンドウを OS の印刷ダイアログで印刷する。キャンセルされても resolve する。 */
    run(): Promise<void>
    /** HTML をそのページだけで（JavaScript を無効にして）OS の印刷ダイアログで印刷する。キャンセルされても resolve する。 */
    runHtml(html: string): Promise<void>
  }
  browser: {
    /** `http:` / `https:` の URL を外部のブラウザで開く。プロジェクト内のファイルのページ（`shovel-file:`）は確認してから開く。それ以外は何もしない。 */
    openExternal(url: string): Promise<void>
    /** ブラウザのタブのページが新しいウィンドウを開こうとした（`target="_blank"`・`window.open`・右クリック）。 */
    onOpenUrl(cb: (url: string) => void): () => void
    /** ページにフォーカスがあるときに Cmd/Ctrl+F が押された。`webContentsId` はそのページ。 */
    onFindRequested(cb: (webContentsId: number) => void): () => void
    /** ブラウザのタブのページにフォーカスが移った。ページを押してもホストのウィンドウにはイベントが来ないため。 */
    onFocused(cb: (webContentsId: number) => void): () => void
    /** ページの右クリックの「チャットへ渡す項目」のサブメニューに出すチャットの一覧を main に伝える。 */
    setChatTargets(targets: ChatTarget[]): Promise<void>
    /** ページの右クリックから、`targetId` のチャットの入力欄へ文字を足すよう求められた。 */
    onInsertToChat(cb: (targetId: string, insertion: DraftInsertion) => void): () => void
    /** ページの右クリックから、プロジェクトに保存したファイル（スクリーンショット）を `targetId` のチャットに添付するよう求められた。 */
    onAttachToChat(cb: (targetId: string, relPath: string) => void): () => void
    /** ページの右クリックから、保存したスクリーンショットに注釈を付けて `targetId` のチャットに添付するよう求められた。 */
    onAnnotateScreenshot(cb: (targetId: string, relPath: string) => void): () => void
    /** サンドボックス無しのプロジェクトでスクリーンショットを保存した。`annotate` なら注釈を付ける画面を開く。 */
    onScreenshotSaved(cb: (relPath: string, annotate: boolean) => void): () => void
    /** ブラウザのタブのページが権限（`permission` は Electron の名前）を求め、断った。`origin` は求めたページ（読めなければ空文字）。 */
    onPermissionDenied(cb: (webContentsId: number, permission: string, origin: string) => void): () => void
    /** ページの自動再読み込みの間隔（秒、0 で止める）を main に伝える（右クリックメニューの選択表示に使う）。 */
    setAutoRefresh(webContentsId: number, seconds: number): Promise<void>
    /** ツールバーの「その他」メニューを、ホストのウィンドウ内の位置（`x`, `y`）に開くよう main に頼む。 */
    openPageMenu(webContentsId: number, x: number, y: number): Promise<void>
    /** ページの右クリックで自動再読み込みの間隔（秒、0 で止める）が選ばれた。 */
    onAutoRefresh(cb: (webContentsId: number, seconds: number) => void): () => void
    /** プロジェクト内のファイルのページ（`shovel-file:`）から外部への接続を許しているか。 */
    getLocalPageNetwork(projectId: string): Promise<boolean>
    /** プロジェクト内のファイルのページから外部への接続を許すかを切り替える。アプリを終えると遮断に戻る。 */
    setLocalPageNetwork(projectId: string, allowed: boolean): Promise<void>
    /** プロジェクト内のファイルのページから外部への接続を許すかが変わった（どのウィンドウで変えても届く）。 */
    onLocalPageNetworkChanged(cb: (projectId: string, allowed: boolean) => void): () => void
  }
  bookmarks: {
    list(projectId: string): Promise<Bookmark[]>
    /** 一覧をまるごと置き換え、保存した一覧を返す。 */
    save(projectId: string, bookmarks: Bookmark[]): Promise<Bookmark[]>
  }
}
