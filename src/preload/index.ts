import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IpcChannel, type ProjectProgress, type RendererApi, type SessionEnvelope, type SessionOpenProgress } from '@shared/ipc'
import type { CommandExit, CommandOutputChunk, CommandTtyOutput } from '@shared/types/command'
import type { AppSettings } from '@shared/types/settings'
import type { PlanUsageState } from '@shared/planUsage'
import type { KeepAwakeState } from '@shared/keepAwake'
import type { RemoteState } from '@shared/remote'
import type { DraftInsertion } from '@shared/chatDraft'

/** `contextBridge` で型付き API を renderer に公開する。 */
const api: RendererApi = {
  platform: process.platform,
  app: {
    openProjectManager: () => ipcRenderer.invoke(IpcChannel.AppOpenProjectManager)
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannel.SettingsGet),
    update: (patch) => ipcRenderer.invoke(IpcChannel.SettingsUpdate, patch),
    onChanged: (cb) => {
      const listener = (_event: unknown, settings: AppSettings): void => cb(settings)
      ipcRenderer.on(IpcChannel.SettingsChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.SettingsChanged, listener)
    }
  },
  openWith: {
    checkPath: (appPath) => ipcRenderer.invoke(IpcChannel.OpenWithCheckPath, appPath),
    pickPath: () => ipcRenderer.invoke(IpcChannel.OpenWithPickPath),
    listFor: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.OpenWithListFor, projectId, relPath),
    open: (projectId, relPath, appId) => ipcRenderer.invoke(IpcChannel.OpenWithOpen, projectId, relPath, appId)
  },
  cli: {
    status: () => ipcRenderer.invoke(IpcChannel.CliStatus),
    install: () => ipcRenderer.invoke(IpcChannel.CliInstall),
    uninstall: () => ipcRenderer.invoke(IpcChannel.CliUninstall)
  },
  planUsage: {
    get: () => ipcRenderer.invoke(IpcChannel.PlanUsageGet),
    refresh: () => ipcRenderer.invoke(IpcChannel.PlanUsageRefresh),
    onChanged: (cb) => {
      const listener = (_event: unknown, state: PlanUsageState): void => cb(state)
      ipcRenderer.on(IpcChannel.PlanUsageChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.PlanUsageChanged, listener)
    }
  },
  keepAwake: {
    get: () => ipcRenderer.invoke(IpcChannel.KeepAwakeGet),
    setManual: (choice) => ipcRenderer.invoke(IpcChannel.KeepAwakeSetManual, choice),
    onChanged: (cb) => {
      const listener = (_event: unknown, state: KeepAwakeState): void => cb(state)
      ipcRenderer.on(IpcChannel.KeepAwakeChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.KeepAwakeChanged, listener)
    }
  },
  remote: {
    get: () => ipcRenderer.invoke(IpcChannel.RemoteGet),
    candidates: () => ipcRenderer.invoke(IpcChannel.RemoteCandidates),
    start: (interfaceName, address) => ipcRenderer.invoke(IpcChannel.RemoteStart, interfaceName, address),
    stop: () => ipcRenderer.invoke(IpcChannel.RemoteStop),
    createPairing: () => ipcRenderer.invoke(IpcChannel.RemoteCreatePairing),
    revokeDevice: () => ipcRenderer.invoke(IpcChannel.RemoteRevokeDevice),
    onChanged: (cb) => {
      const listener = (_event: unknown, state: RemoteState): void => cb(state)
      ipcRenderer.on(IpcChannel.RemoteChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.RemoteChanged, listener)
    }
  },
  sidebar: {
    getWidths: () => ipcRenderer.invoke(IpcChannel.SidebarGetWidths),
    setWidth: (panel, width) => ipcRenderer.invoke(IpcChannel.SidebarSetWidth, panel, width)
  },
  tabs: {
    restore: (projectId) => ipcRenderer.invoke(IpcChannel.TabsRestore, projectId),
    save: (projectId, tabs) => ipcRenderer.invoke(IpcChannel.TabsSave, projectId, tabs)
  },
  auth: {
    status: (projectId) => ipcRenderer.invoke(IpcChannel.AuthStatus, projectId),
    setApiKey: (projectId, apiKey) => ipcRenderer.invoke(IpcChannel.AuthSetApiKey, projectId, apiKey),
    openLoginTerminal: (projectId) => ipcRenderer.invoke(IpcChannel.AuthOpenLoginTerminal, projectId)
  },
  projects: {
    list: () => ipcRenderer.invoke(IpcChannel.ProjectsList),
    createNewDir: (req) => ipcRenderer.invoke(IpcChannel.ProjectsCreateNewDir, req),
    createExistingDir: (req) => ipcRenderer.invoke(IpcChannel.ProjectsCreateExistingDir, req),
    createLocal: (req) => ipcRenderer.invoke(IpcChannel.ProjectsCreateLocal, req),
    listImportable: () => ipcRenderer.invoke(IpcChannel.ProjectsListImportable),
    createFromExisting: (req) => ipcRenderer.invoke(IpcChannel.ProjectsCreateFromExisting, req),
    rename: (id, displayName) => ipcRenderer.invoke(IpcChannel.ProjectsRename, id, displayName),
    remove: (id, trashHostDir) => ipcRenderer.invoke(IpcChannel.ProjectsRemove, id, trashHostDir),
    open: (id) => ipcRenderer.invoke(IpcChannel.ProjectsOpen, id),
    pickBaseDirectory: () => ipcRenderer.invoke(IpcChannel.ProjectsPickBaseDirectory),
    diagnose: () => ipcRenderer.invoke(IpcChannel.ProjectsDiagnose),
    diagnostics: (id) => ipcRenderer.invoke(IpcChannel.ProjectsDiagnostics, id),
    stop: (id) => ipcRenderer.invoke(IpcChannel.ProjectsStop, id),
    openTerminal: (id) => ipcRenderer.invoke(IpcChannel.ProjectsOpenTerminal, id),
    openSbxLogin: () => ipcRenderer.invoke(IpcChannel.ProjectsOpenSbxLogin),
    openDataDir: (id, kind) => ipcRenderer.invoke(IpcChannel.ProjectsOpenDataDir, id, kind),
    networkBlocks: (id) => ipcRenderer.invoke(IpcChannel.ProjectsNetworkBlocks, id),
    pendingApprovals: (id) => ipcRenderer.invoke(IpcChannel.ProjectsPendingApprovals, id),
    respondApproval: (id, approvalId, option) =>
      ipcRenderer.invoke(IpcChannel.ProjectsRespondApproval, id, approvalId, option),
    allowNetworkHost: (id, host) => ipcRenderer.invoke(IpcChannel.ProjectsAllowNetworkHost, id, host),
    setNetworkHostIgnored: (id, host, ignored) =>
      ipcRenderer.invoke(IpcChannel.ProjectsSetNetworkHostIgnored, id, host, ignored),
    setSystemPrompt: (id, text) => ipcRenderer.invoke(IpcChannel.ProjectsSetSystemPrompt, id, text),
    relinkRecreatedSandbox: (id) => ipcRenderer.invoke(IpcChannel.ProjectsRelinkRecreatedSandbox, id),
    recreateSandbox: (id) => ipcRenderer.invoke(IpcChannel.ProjectsRecreateSandbox, id),
    onProgress: (cb) => {
      const listener = (_event: unknown, payload: ProjectProgress): void => cb(payload)
      ipcRenderer.on(IpcChannel.ProjectsProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannel.ProjectsProgress, listener)
    }
  },
  agents: {
    list: () => ipcRenderer.invoke(IpcChannel.AgentsList),
    acpUpdateOffer: (projectId) => ipcRenderer.invoke(IpcChannel.AgentsAcpUpdateOffer, projectId),
    resolveAcpUpdate: (projectId, update) => ipcRenderer.invoke(IpcChannel.AgentsResolveAcpUpdate, projectId, update),
    rollbackAcpVersion: (projectId) => ipcRenderer.invoke(IpcChannel.AgentsRollbackAcpVersion, projectId),
    reinstallAdapter: (projectId) => ipcRenderer.invoke(IpcChannel.AgentsReinstallAdapter, projectId)
  },
  session: {
    openTab: (projectId, requestId, continuedFrom) =>
      ipcRenderer.invoke(IpcChannel.SessionOpenTab, projectId, requestId, continuedFrom),
    onOpenProgress: (cb) => {
      const listener = (_event: unknown, payload: SessionOpenProgress): void => cb(payload)
      ipcRenderer.on(IpcChannel.SessionOpenProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannel.SessionOpenProgress, listener)
    },
    resumeTab: (projectId, snapshotSessionId) =>
      ipcRenderer.invoke(IpcChannel.SessionResumeTab, projectId, snapshotSessionId),
    resumeAgentSession: (projectId, acpSessionId, title) =>
      ipcRenderer.invoke(IpcChannel.SessionResumeAgentSession, projectId, acpSessionId, title),
    closeTab: (sessionId) => ipcRenderer.invoke(IpcChannel.SessionCloseTab, sessionId),
    refresh: (sessionId) => ipcRenderer.invoke(IpcChannel.SessionRefresh, sessionId),
    prompt: (sessionId, text, attachmentRelPaths) =>
      ipcRenderer.invoke(IpcChannel.SessionPrompt, sessionId, text, attachmentRelPaths),
    cancel: (sessionId) => ipcRenderer.invoke(IpcChannel.SessionCancel, sessionId),
    setMode: (sessionId, modeId) => ipcRenderer.invoke(IpcChannel.SessionSetMode, sessionId, modeId),
    setConfigOption: (sessionId, configId, value) =>
      ipcRenderer.invoke(IpcChannel.SessionSetConfigOption, sessionId, configId, value),
    dispatch: (action) => ipcRenderer.invoke(IpcChannel.SessionAction, action),
    onEvent: (cb) => {
      const listener = (_event: unknown, payload: SessionEnvelope): void => cb(payload)
      ipcRenderer.on(IpcChannel.TranscriptEvent, listener)
      return () => ipcRenderer.removeListener(IpcChannel.TranscriptEvent, listener)
    },
    listHistory: (projectId) => ipcRenderer.invoke(IpcChannel.SessionListHistory, projectId),
    rename: (projectId, sessionId, title) => ipcRenderer.invoke(IpcChannel.SessionRename, projectId, sessionId, title),
    deleteHistory: (projectId, target) => ipcRenderer.invoke(IpcChannel.SessionDeleteHistory, projectId, target),
    deleteBackups: (projectId, snapshotId, fileNames) =>
      ipcRenderer.invoke(IpcChannel.SessionDeleteBackups, projectId, snapshotId, fileNames),
    createHandoff: (projectId, fileName) => ipcRenderer.invoke(IpcChannel.SessionCreateHandoff, projectId, fileName),
    listLocalRecords: (projectId) => ipcRenderer.invoke(IpcChannel.SessionListLocalRecords, projectId),
    readLocalRecord: (projectId, fileName) => ipcRenderer.invoke(IpcChannel.SessionReadLocalRecord, projectId, fileName),
    searchLocal: (projectId, query, includeDeleted) =>
      ipcRenderer.invoke(IpcChannel.SessionSearchLocal, projectId, query, includeDeleted),
    onLocalRecordsChanged: (cb) => {
      const listener = (_event: unknown, projectId: string): void => cb(projectId)
      ipcRenderer.on(IpcChannel.SessionLocalRecordsChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.SessionLocalRecordsChanged, listener)
    }
  },
  fs: {
    list: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.FsList, projectId, relPath),
    readFile: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.FsReadFile, projectId, relPath),
    writeTextFile: (projectId, relPath, content) =>
      ipcRenderer.invoke(IpcChannel.FsWriteTextFile, projectId, relPath, content),
    rename: (projectId, relPath, newName) =>
      ipcRenderer.invoke(IpcChannel.FsRename, projectId, relPath, newName),
    remove: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.FsDelete, projectId, relPath),
    move: (projectId, relPath, destDirRelPath) =>
      ipcRenderer.invoke(IpcChannel.FsMove, projectId, relPath, destDirRelPath),
    copy: (projectId, relPath, destDirRelPath) =>
      ipcRenderer.invoke(IpcChannel.FsCopy, projectId, relPath, destDirRelPath),
    openInOS: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.FsOpenInOS, projectId, relPath),
    mkdir: (projectId, parentRelPath) => ipcRenderer.invoke(IpcChannel.FsMkdir, projectId, parentRelPath),
    createFile: (projectId, parentRelPath, kind) =>
      ipcRenderer.invoke(IpcChannel.FsCreateFile, projectId, parentRelPath, kind),
    readClipboardFiles: () => ipcRenderer.invoke(IpcChannel.FsReadClipboardFiles),
    copyExternal: (projectId, absPaths, destDirRelPath) =>
      ipcRenderer.invoke(IpcChannel.FsCopyExternal, projectId, absPaths, destDirRelPath),
    pathForFile: (file) => webUtils.getPathForFile(file),
    search: (projectId, scopeRelPath, query) => ipcRenderer.invoke(IpcChannel.FsSearch, projectId, scopeRelPath, query),
    saveAnnotatedImage: (projectId, sourceRelPath, png) =>
      ipcRenderer.invoke(IpcChannel.FsSaveAnnotatedImage, projectId, sourceRelPath, png)
  },
  command: {
    run: (projectId, command) => ipcRenderer.invoke(IpcChannel.CommandRun, projectId, command),
    runTty: (projectId, command, cols, rows) =>
      ipcRenderer.invoke(IpcChannel.CommandRunTty, projectId, command, cols, rows),
    sendInput: (runId, text) => ipcRenderer.invoke(IpcChannel.CommandSendInput, runId, text),
    resizeTty: (runId, cols, rows) => ipcRenderer.invoke(IpcChannel.CommandResizeTty, runId, cols, rows),
    cancel: (runId) => ipcRenderer.invoke(IpcChannel.CommandCancel, runId),
    history: (projectId) => ipcRenderer.invoke(IpcChannel.CommandHistory, projectId),
    removeHistory: (projectId, command) => ipcRenderer.invoke(IpcChannel.CommandRemoveHistory, projectId, command),
    pin: (projectId, command) => ipcRenderer.invoke(IpcChannel.CommandPin, projectId, command),
    unpin: (projectId, command) => ipcRenderer.invoke(IpcChannel.CommandUnpin, projectId, command),
    onOutput: (cb) => {
      const listener = (_event: unknown, payload: CommandOutputChunk): void => cb(payload)
      ipcRenderer.on(IpcChannel.CommandOutput, listener)
      return () => ipcRenderer.removeListener(IpcChannel.CommandOutput, listener)
    },
    onTtyOutput: (cb) => {
      const listener = (_event: unknown, payload: CommandTtyOutput): void => cb(payload)
      ipcRenderer.on(IpcChannel.CommandTtyOutput, listener)
      return () => ipcRenderer.removeListener(IpcChannel.CommandTtyOutput, listener)
    },
    onExit: (cb) => {
      const listener = (_event: unknown, payload: CommandExit): void => cb(payload)
      ipcRenderer.on(IpcChannel.CommandExit, listener)
      return () => ipcRenderer.removeListener(IpcChannel.CommandExit, listener)
    }
  },
  print: {
    openPreview: (projectId, relPath) => ipcRenderer.invoke(IpcChannel.PrintOpenPreview, projectId, relPath),
    run: () => ipcRenderer.invoke(IpcChannel.PrintRun),
    runHtml: (html) => ipcRenderer.invoke(IpcChannel.PrintRunHtml, html)
  },
  browser: {
    openExternal: (url) => ipcRenderer.invoke(IpcChannel.BrowserOpenExternal, url),
    onOpenUrl: (cb) => {
      const listener = (_event: unknown, url: string): void => cb(url)
      ipcRenderer.on(IpcChannel.BrowserOpenUrl, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserOpenUrl, listener)
    },
    onFindRequested: (cb) => {
      const listener = (_event: unknown, webContentsId: number): void => cb(webContentsId)
      ipcRenderer.on(IpcChannel.BrowserFindRequested, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserFindRequested, listener)
    },
    onFocused: (cb) => {
      const listener = (_event: unknown, webContentsId: number): void => cb(webContentsId)
      ipcRenderer.on(IpcChannel.BrowserFocused, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserFocused, listener)
    },
    setChatTargets: (targets) => ipcRenderer.invoke(IpcChannel.BrowserSetChatTargets, targets),
    onInsertToChat: (cb) => {
      const listener = (_event: unknown, targetId: string, insertion: DraftInsertion): void => cb(targetId, insertion)
      ipcRenderer.on(IpcChannel.BrowserInsertToChat, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserInsertToChat, listener)
    },
    onAttachToChat: (cb) => {
      const listener = (_event: unknown, targetId: string, relPath: string): void => cb(targetId, relPath)
      ipcRenderer.on(IpcChannel.BrowserAttachToChat, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserAttachToChat, listener)
    },
    onAnnotateScreenshot: (cb) => {
      const listener = (_event: unknown, targetId: string, relPath: string): void => cb(targetId, relPath)
      ipcRenderer.on(IpcChannel.BrowserAnnotateScreenshot, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserAnnotateScreenshot, listener)
    },
    onScreenshotSaved: (cb) => {
      const listener = (_event: unknown, relPath: string, annotate: boolean): void => cb(relPath, annotate)
      ipcRenderer.on(IpcChannel.BrowserScreenshotSaved, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserScreenshotSaved, listener)
    },
    onPermissionDenied: (cb) => {
      const listener = (_event: unknown, webContentsId: number, permission: string, origin: string): void =>
        cb(webContentsId, permission, origin)
      ipcRenderer.on(IpcChannel.BrowserPermissionDenied, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserPermissionDenied, listener)
    },
    setAutoRefresh: (webContentsId, seconds) => ipcRenderer.invoke(IpcChannel.BrowserSetAutoRefresh, webContentsId, seconds),
    openPageMenu: (webContentsId, x, y) => ipcRenderer.invoke(IpcChannel.BrowserOpenPageMenu, webContentsId, x, y),
    onAutoRefresh: (cb) => {
      const listener = (_event: unknown, webContentsId: number, seconds: number): void => cb(webContentsId, seconds)
      ipcRenderer.on(IpcChannel.BrowserAutoRefresh, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserAutoRefresh, listener)
    },
    getLocalPageNetwork: (projectId) => ipcRenderer.invoke(IpcChannel.BrowserGetLocalPageNetwork, projectId),
    setLocalPageNetwork: (projectId, allowed) =>
      ipcRenderer.invoke(IpcChannel.BrowserSetLocalPageNetwork, projectId, allowed),
    onLocalPageNetworkChanged: (cb) => {
      const listener = (_event: unknown, projectId: string, allowed: boolean): void => cb(projectId, allowed)
      ipcRenderer.on(IpcChannel.BrowserLocalPageNetworkChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.BrowserLocalPageNetworkChanged, listener)
    }
  },
  bookmarks: {
    list: (projectId) => ipcRenderer.invoke(IpcChannel.BookmarksList, projectId),
    save: (projectId, bookmarks) => ipcRenderer.invoke(IpcChannel.BookmarksSave, projectId, bookmarks)
  }
}

contextBridge.exposeInMainWorld('shovel', api)
