import { BrowserWindow, ipcMain } from 'electron'
import {
  IpcChannel,
  type CreateExistingDirRequest,
  type CreateLocalRequest,
  type CreateFromExistingRequest,
  type CreateNewDirRequest,
  type DataDirKind
} from '@shared/ipc'
import type { TranscriptAction } from '@shared/types/transcript'
import type { AppSettings } from '@shared/types/settings'
import type { SavedTab } from '@shared/types/session'
import type { ApprovalOption } from '@shared/types/network'
import { AGENT_TABLE } from '@shared/agentTable'
import type { NewFileKind } from '@shared/fileKinds'
import {
  createFromExistingDirectory,
  createFromExistingSandbox,
  createFromNewDirectory,
  createLocalProject,
  diagnose,
  getProjectDiagnostics,
  openDataDir,
  listImportableSandboxes,
  listProjectsWithStatus,
  pickDirectory,
  recreateSandbox,
  removeProject,
  renameProject,
  setProjectSystemPrompt,
  stopProject
} from '../domain/projectService'
import { createHandoff, toHandoffSource } from '../domain/handoffService'
import { confirmRelinkRecreatedSandbox } from '../domain/recreatedSandboxService'
import { openSandboxTerminal, openSbxLoginTerminal } from '../domain/terminal'
import {
  allowNetworkHost,
  getNetworkBlocks,
  getPendingApprovals,
  respondApproval,
  setNetworkHostIgnored
} from '../domain/networkPolicyService'
import { applyPlanUsageSetting, getPlanUsageState, refreshPlanUsage } from '../domain/planUsageService'
import { applyKeepAwakeSetting, getKeepAwakeState, setManualKeepAwake } from '../domain/keepAwakeService'
import { isKeepAwakeChoice } from '@shared/keepAwake'
import {
  createRemotePairing,
  getRemoteState,
  listRemoteCandidates,
  revokeRemoteDevice,
  startRemote,
  stopRemote
} from '../remote/remoteService'
import { checkAuthStatus, openLoginTerminal, setApiKey } from '../domain/authService'
import { getCliInstallStatus, installCli, uninstallCli } from '../domain/cliInstallService'
import { openProjectWindow, refreshProjectWindowTitle } from '../windows/mainWindow'
import { openProjectManagerWindow } from '../windows/projectManagerWindow'
import { openPrintPreviewWindow } from '../windows/printPreviewWindow'
import { printHtml } from '../windows/htmlPrint'
import { installAppMenu } from '../windows/appMenu'
import { projectsStore, settingsStore, sidebarStore } from '../persistence/store'
import {
  cancelSession,
  closeTab,
  deleteHistorySession,
  dispatchTranscriptAction,
  listHistory,
  openTab,
  resumeAgentSession,
  resumeTab,
  promptSession,
  refreshTab,
  renameSession,
  setSessionConfigOption,
  setSessionMode,
  hasLiveTabs,
  reinstallAdapter
} from '../domain/sessionManager'
import {
  copyEntry,
  copyExternalEntries,
  createDirectory,
  createNewFile,
  deleteEntry,
  listDir,
  moveEntry,
  openInOS,
  readClipboardFilePaths,
  readFileForViewer,
  renameEntry,
  saveAnnotatedImage,
  searchFiles,
  writeTextFile
} from '../domain/filerService'
import {
  cancelRun,
  commandHistory,
  pinCommand,
  removeCommandHistory,
  resizeTty,
  runCommand,
  runTtyCommand,
  sendInput,
  unpinCommand
} from '../domain/commandService'
import { listLocalRecords, readLocalRecord, softDeleteBackups } from '../persistence/snapshot'
import { searchLocalRecords } from '../domain/localSearch'
import { restoreOpenTabs, saveOpenTabs } from '../domain/openTabsService'
import { listBookmarks, saveBookmarks } from '../domain/bookmarkService'
import { openExternalIfSafe } from '../windows/createSecureWindow'
import { openPageMenu, setAutoRefresh, setChatTargets } from '../windows/browserGuest'
import { isLocalPageNetworkAllowed, openLocalPageExternally, setLocalPageNetworkAllowed } from '../windows/localPageProtocol'
import { isLocalPageUrl, isWebUrl } from '@shared/browserUrl'
import { sanitizeFontFamily } from '@shared/fontFamily'
import { sanitizeOpenWithApps } from '@shared/openWith'
import { checkAppPath, listAppsFor, openWithApp, pickAppPath } from '../domain/openWithService'
import type { Bookmark } from '@shared/types/browser'
import { getAcpUpdateOffer, resolveAcpUpdate, rollbackAcpVersion } from '../domain/acpVersionService'

export function registerIpc(): void {
  ipcMain.handle(IpcChannel.AppOpenProjectManager, () => openProjectManagerWindow())
  ipcMain.handle(IpcChannel.SettingsGet, () => settingsStore.get())
  ipcMain.handle(IpcChannel.SettingsUpdate, (_event, patch: Partial<AppSettings>) => {
    if ('editorFontFamily' in patch) patch = { ...patch, editorFontFamily: sanitizeFontFamily(patch.editorFontFamily) }
    if ('previewFontFamily' in patch) patch = { ...patch, previewFontFamily: sanitizeFontFamily(patch.previewFontFamily) }
    if ('openWithApps' in patch) patch = { ...patch, openWithApps: sanitizeOpenWithApps(patch.openWithApps) }
    const next = settingsStore.set(patch)
    if ('locale' in patch) installAppMenu()
    if ('showPlanUsage' in patch) applyPlanUsageSetting()
    if ('keepAwakeDuringTurns' in patch) applyKeepAwakeSetting()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) win.webContents.send(IpcChannel.SettingsChanged, next)
    }
    return next
  })
  ipcMain.handle(IpcChannel.OpenWithCheckPath, (_event, appPath: unknown) =>
    typeof appPath === 'string' ? checkAppPath(appPath) : 'missing'
  )
  ipcMain.handle(IpcChannel.OpenWithPickPath, (event) => pickAppPath(BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle(IpcChannel.OpenWithListFor, (_event, projectId: string, relPath: string) =>
    listAppsFor(projectId, relPath)
  )
  ipcMain.handle(IpcChannel.OpenWithOpen, (_event, projectId: string, relPath: string, appId: string) =>
    openWithApp(projectId, relPath, appId)
  )
  ipcMain.handle(IpcChannel.CliStatus, () => getCliInstallStatus())
  ipcMain.handle(IpcChannel.CliInstall, () => installCli())
  ipcMain.handle(IpcChannel.CliUninstall, () => uninstallCli())
  ipcMain.handle(IpcChannel.PlanUsageGet, () => getPlanUsageState())
  ipcMain.handle(IpcChannel.PlanUsageRefresh, () => refreshPlanUsage({ force: true }))
  ipcMain.handle(IpcChannel.KeepAwakeGet, () => getKeepAwakeState())
  ipcMain.handle(IpcChannel.KeepAwakeSetManual, (_event, choice: unknown) =>
    setManualKeepAwake(isKeepAwakeChoice(choice) ? choice : null)
  )
  ipcMain.handle(IpcChannel.RemoteGet, () => getRemoteState())
  ipcMain.handle(IpcChannel.RemoteCandidates, () => listRemoteCandidates())
  ipcMain.handle(IpcChannel.RemoteStart, (_event, interfaceName: unknown, address: unknown) => {
    if (typeof interfaceName !== 'string' || typeof address !== 'string') throw new Error('invalid address')
    return startRemote(interfaceName, address)
  })
  ipcMain.handle(IpcChannel.RemoteStop, () => stopRemote(null))
  ipcMain.handle(IpcChannel.RemoteCreatePairing, () => createRemotePairing())
  ipcMain.handle(IpcChannel.RemoteRevokeDevice, () => revokeRemoteDevice())
  ipcMain.handle(IpcChannel.SidebarGetWidths, () => sidebarStore.getWidths())
  ipcMain.handle(IpcChannel.SidebarSetWidth, (_event, panel: string, width: number) =>
    sidebarStore.setWidth(panel, width)
  )
  ipcMain.handle(IpcChannel.TabsRestore, (_event, projectId: string) => restoreOpenTabs(projectId))
  ipcMain.handle(IpcChannel.TabsSave, (_event, projectId: string, tabs: SavedTab[]) => saveOpenTabs(projectId, tabs))
  ipcMain.handle(IpcChannel.BrowserOpenExternal, async (event, url: string) => {
    if (typeof url !== 'string') return
    if (isWebUrl(url)) openExternalIfSafe(url)
    else if (isLocalPageUrl(url)) await openLocalPageExternally(event.sender, url)
  })
  ipcMain.handle(IpcChannel.BrowserSetChatTargets, (event, targets: unknown) => setChatTargets(event.sender, targets))
  ipcMain.handle(IpcChannel.BrowserSetAutoRefresh, (_event, webContentsId: unknown, seconds: unknown) =>
    setAutoRefresh(webContentsId, seconds)
  )
  ipcMain.handle(IpcChannel.BrowserOpenPageMenu, (event, webContentsId: unknown, x: unknown, y: unknown) =>
    openPageMenu(event.sender, webContentsId, x, y)
  )
  ipcMain.handle(IpcChannel.BrowserGetLocalPageNetwork, (_event, projectId: unknown) =>
    typeof projectId === 'string' && isLocalPageNetworkAllowed(projectId)
  )
  ipcMain.handle(IpcChannel.BrowserSetLocalPageNetwork, (_event, projectId: unknown, allowed: unknown) =>
    setLocalPageNetworkAllowed(projectId, allowed)
  )
  ipcMain.handle(IpcChannel.BookmarksList, (_event, projectId: string) => listBookmarks(projectId))
  ipcMain.handle(IpcChannel.BookmarksSave, (_event, projectId: string, bookmarks: Bookmark[]) =>
    saveBookmarks(projectId, bookmarks)
  )

  ipcMain.handle(IpcChannel.AuthStatus, (_event, projectId: string) => checkAuthStatus(projectId))
  ipcMain.handle(IpcChannel.AuthSetApiKey, (_event, projectId: string, apiKey: string) =>
    setApiKey(projectId, apiKey)
  )
  ipcMain.handle(IpcChannel.AuthOpenLoginTerminal, (_event, projectId: string) => openLoginTerminal(projectId))
  ipcMain.handle(IpcChannel.ProjectsList, () => listProjectsWithStatus())

  ipcMain.handle(IpcChannel.ProjectsCreateNewDir, async (event, req: CreateNewDirRequest) => {
    return createFromNewDirectory(req, (progress) => event.sender.send(IpcChannel.ProjectsProgress, progress))
  })

  ipcMain.handle(IpcChannel.ProjectsCreateExistingDir, async (event, req: CreateExistingDirRequest) => {
    return createFromExistingDirectory(req, (progress) =>
      event.sender.send(IpcChannel.ProjectsProgress, progress)
    )
  })

  ipcMain.handle(IpcChannel.ProjectsCreateLocal, (_event, req: CreateLocalRequest) => createLocalProject(req))

  ipcMain.handle(IpcChannel.ProjectsListImportable, () => listImportableSandboxes())
  ipcMain.handle(IpcChannel.ProjectsCreateFromExisting, (_event, req: CreateFromExistingRequest) =>
    createFromExistingSandbox(req)
  )
  ipcMain.handle(IpcChannel.ProjectsRename, (_event, id: string, displayName: string) => {
    renameProject(id, displayName)
    refreshProjectWindowTitle(id)
  })
  ipcMain.handle(IpcChannel.ProjectsSetSystemPrompt, (_event, id: string, text: string) =>
    setProjectSystemPrompt(id, text)
  )
  ipcMain.handle(
    IpcChannel.ProjectsRelinkRecreatedSandbox,
    async (event, id: string) =>
      (await confirmRelinkRecreatedSandbox(id, BrowserWindow.fromWebContents(event.sender))) !== null
  )
  ipcMain.handle(IpcChannel.ProjectsRecreateSandbox, (event, id: string) =>
    recreateSandbox(id, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send(IpcChannel.ProjectsProgress, progress)
    })
  )
  ipcMain.handle(IpcChannel.ProjectsRemove, (_event, id: string, trashHostDir: boolean) =>
    removeProject(id, trashHostDir)
  )
  ipcMain.handle(IpcChannel.ProjectsOpen, (_event, id: string) => {
    const project = projectsStore.list().find((p) => p.id === id)
    if (!project) throw new Error(`project not found: ${id}`)
    openProjectWindow(id)
  })
  ipcMain.handle(IpcChannel.ProjectsPickBaseDirectory, () => pickDirectory())
  ipcMain.handle(IpcChannel.ProjectsDiagnose, () => diagnose())
  ipcMain.handle(IpcChannel.ProjectsDiagnostics, async (_event, id: string) => ({
    ...(await getProjectDiagnostics(id)),
    hasOpenChats: hasLiveTabs(id)
  }))
  ipcMain.handle(IpcChannel.ProjectsStop, (_event, id: string) => stopProject(id))
  ipcMain.handle(IpcChannel.ProjectsOpenDataDir, (_event, id: string, kind: DataDirKind) => openDataDir(id, kind))
  ipcMain.handle(IpcChannel.ProjectsNetworkBlocks, (_event, id: string) => getNetworkBlocks(id))
  ipcMain.handle(IpcChannel.ProjectsPendingApprovals, (_event, id: string) => getPendingApprovals(id))
  ipcMain.handle(
    IpcChannel.ProjectsRespondApproval,
    (_event, id: string, approvalId: string, option: ApprovalOption) => respondApproval(id, approvalId, option)
  )
  ipcMain.handle(IpcChannel.ProjectsAllowNetworkHost, (_event, id: string, host: string) => allowNetworkHost(id, host))
  ipcMain.handle(IpcChannel.ProjectsSetNetworkHostIgnored, (_event, id: string, host: string, ignored: boolean) =>
    setNetworkHostIgnored(id, host, ignored)
  )
  ipcMain.handle(IpcChannel.ProjectsOpenSbxLogin, () => openSbxLoginTerminal())
  ipcMain.handle(IpcChannel.ProjectsOpenTerminal, (_event, id: string) => {
    const project = projectsStore.findSandbox(id)
    if (!project) throw new Error(`sandbox project not found: ${id}`)
    openSandboxTerminal(project.sandboxName)
  })

  ipcMain.handle(IpcChannel.AgentsList, () => AGENT_TABLE)
  ipcMain.handle(IpcChannel.AgentsAcpUpdateOffer, (_event, projectId: string) => getAcpUpdateOffer(projectId))
  ipcMain.handle(IpcChannel.AgentsResolveAcpUpdate, (_event, projectId: string, update: boolean) =>
    resolveAcpUpdate(projectId, update)
  )
  ipcMain.handle(IpcChannel.AgentsRollbackAcpVersion, (_event, projectId: string) => rollbackAcpVersion(projectId))
  ipcMain.handle(IpcChannel.AgentsReinstallAdapter, (_event, projectId: string) => reinstallAdapter(projectId))

  ipcMain.handle(
    IpcChannel.SessionOpenTab,
    (event, projectId: string, requestId?: string, continuedFrom?: unknown) =>
      openTab(
        projectId,
        event.sender,
        (step, detail) => {
          if (requestId && !event.sender.isDestroyed()) {
            event.sender.send(IpcChannel.SessionOpenProgress, { requestId, step, detail })
          }
        },
        toHandoffSource(continuedFrom)
      )
  )
  ipcMain.handle(IpcChannel.SessionCreateHandoff, (_event, projectId: string, fileName: string) =>
    createHandoff(projectId, fileName)
  )
  ipcMain.handle(IpcChannel.SessionResumeTab, (event, projectId: string, snapshotSessionId: string) =>
    resumeTab(projectId, snapshotSessionId, event.sender)
  )
  ipcMain.handle(IpcChannel.SessionCloseTab, (_event, sessionId: string) => closeTab(sessionId))
  ipcMain.handle(IpcChannel.SessionRefresh, (_event, sessionId: string) => refreshTab(sessionId))
  ipcMain.handle(
    IpcChannel.SessionPrompt,
    (_event, sessionId: string, text: string, attachmentRelPaths?: string[]) =>
      promptSession(sessionId, text, attachmentRelPaths)
  )
  ipcMain.handle(IpcChannel.SessionCancel, (_event, sessionId: string) => cancelSession(sessionId))
  ipcMain.handle(IpcChannel.SessionSetMode, (_event, sessionId: string, modeId: string) =>
    setSessionMode(sessionId, modeId)
  )
  ipcMain.handle(
    IpcChannel.SessionSetConfigOption,
    (_event, sessionId: string, configId: string, value: string | boolean) =>
      setSessionConfigOption(sessionId, configId, value)
  )
  ipcMain.handle(IpcChannel.SessionAction, (_event, action: TranscriptAction) =>
    dispatchTranscriptAction(action)
  )
  ipcMain.handle(IpcChannel.SessionListHistory, (_event, projectId: string) => listHistory(projectId))
  ipcMain.handle(
    IpcChannel.SessionResumeAgentSession,
    (event, projectId: string, acpSessionId: string, title?: string) =>
      resumeAgentSession(projectId, acpSessionId, title, event.sender)
  )
  ipcMain.handle(
    IpcChannel.SessionRename,
    (_event, projectId: string, target: { snapshotId?: string; acpSessionId?: string }, title: string) =>
      renameSession(projectId, target, title)
  )
  ipcMain.handle(
    IpcChannel.SessionDeleteHistory,
    (_event, projectId: string, target: { snapshotId?: string; acpSessionId?: string }) =>
      deleteHistorySession(projectId, target)
  )
  ipcMain.handle(
    IpcChannel.SessionDeleteBackups,
    (_event, projectId: string, sessionId: string, fileNames?: string[]) =>
      softDeleteBackups(projectId, sessionId, fileNames)
  )
  ipcMain.handle(IpcChannel.SessionListLocalRecords, (_event, projectId: string) => listLocalRecords(projectId))
  ipcMain.handle(IpcChannel.SessionReadLocalRecord, (_event, projectId: string, fileName: string) =>
    readLocalRecord(projectId, fileName)
  )
  ipcMain.handle(
    IpcChannel.SessionSearchLocal,
    (event, projectId: string, query: string, includeDeleted: boolean) =>
      searchLocalRecords(event.sender.id, projectId, query, includeDeleted)
  )

  ipcMain.handle(IpcChannel.FsList, (_event, projectId: string, relPath: string) => listDir(projectId, relPath))
  ipcMain.handle(IpcChannel.FsReadClipboardFiles, () => readClipboardFilePaths())
  ipcMain.handle(
    IpcChannel.FsCopyExternal,
    (_event, projectId: string, absPaths: string[], destDirRelPath: string) =>
      copyExternalEntries(projectId, absPaths, destDirRelPath)
  )
  ipcMain.handle(IpcChannel.FsSearch, (event, projectId: string, scopeRelPath: string, query: string) =>
    searchFiles(event.sender.id, projectId, scopeRelPath, query)
  )
  ipcMain.handle(
    IpcChannel.FsSaveAnnotatedImage,
    (_event, projectId: string, sourceRelPath: string, png: Uint8Array) =>
      saveAnnotatedImage(projectId, sourceRelPath, png)
  )
  ipcMain.handle(IpcChannel.FsReadFile, (_event, projectId: string, relPath: string) =>
    readFileForViewer(projectId, relPath)
  )
  ipcMain.handle(
    IpcChannel.FsWriteTextFile,
    (_event, projectId: string, relPath: string, content: string) =>
      writeTextFile(projectId, relPath, content)
  )
  ipcMain.handle(IpcChannel.FsRename, (_event, projectId: string, relPath: string, newName: string) =>
    renameEntry(projectId, relPath, newName)
  )
  ipcMain.handle(IpcChannel.FsDelete, (_event, projectId: string, relPath: string) =>
    deleteEntry(projectId, relPath)
  )
  ipcMain.handle(
    IpcChannel.FsMove,
    (_event, projectId: string, relPath: string, destDirRelPath: string) =>
      moveEntry(projectId, relPath, destDirRelPath)
  )
  ipcMain.handle(
    IpcChannel.FsCopy,
    (_event, projectId: string, relPath: string, destDirRelPath: string) =>
      copyEntry(projectId, relPath, destDirRelPath)
  )
  ipcMain.handle(IpcChannel.FsOpenInOS, (_event, projectId: string, relPath: string) =>
    openInOS(projectId, relPath)
  )
  ipcMain.handle(IpcChannel.FsMkdir, (_event, projectId: string, parentRelPath: string) =>
    createDirectory(projectId, parentRelPath)
  )
  ipcMain.handle(IpcChannel.FsCreateFile, (_event, projectId: string, parentRelPath: string, kind: NewFileKind) =>
    createNewFile(projectId, parentRelPath, kind)
  )

  ipcMain.handle(IpcChannel.CommandRun, (event, projectId: string, command: string) => {
    const runId = runCommand(projectId, command, {
      onOutput: (stream, text) => {
        if (event.sender.isDestroyed()) return
        event.sender.send(IpcChannel.CommandOutput, { runId, stream, text })
      },
      onExit: (code) => {
        if (event.sender.isDestroyed()) return
        event.sender.send(IpcChannel.CommandExit, { runId, code })
      }
    })
    return { runId }
  })
  ipcMain.handle(IpcChannel.CommandRunTty, (event, projectId: string, command: string, cols: number, rows: number) => {
    const runId = runTtyCommand(projectId, command, { cols, rows }, {
      onData: (data) => {
        if (event.sender.isDestroyed()) return
        event.sender.send(IpcChannel.CommandTtyOutput, { runId, data })
      },
      onExit: (code, ttyUnavailable) => {
        if (event.sender.isDestroyed()) return
        event.sender.send(IpcChannel.CommandExit, { runId, code, ttyUnavailable })
      }
    })
    return { runId }
  })
  ipcMain.handle(IpcChannel.CommandResizeTty, (_event, runId: string, cols: number, rows: number) =>
    resizeTty(runId, cols, rows)
  )
  ipcMain.handle(IpcChannel.CommandSendInput, (_event, runId: string, text: string) => sendInput(runId, text))
  ipcMain.handle(IpcChannel.CommandCancel, (_event, runId: string) => cancelRun(runId))
  ipcMain.handle(IpcChannel.CommandHistory, (_event, projectId: string) => commandHistory(projectId))
  ipcMain.handle(IpcChannel.CommandRemoveHistory, (_event, projectId: string, command: string) =>
    removeCommandHistory(projectId, command)
  )
  ipcMain.handle(IpcChannel.CommandPin, (_event, projectId: string, command: string) => pinCommand(projectId, command))
  ipcMain.handle(IpcChannel.CommandUnpin, (_event, projectId: string, command: string) =>
    unpinCommand(projectId, command)
  )

  ipcMain.handle(IpcChannel.PrintOpenPreview, (_event, projectId: string, relPath: string) =>
    openPrintPreviewWindow(projectId, relPath)
  )
  // コードブロックの地の色などの背景も印刷する。
  ipcMain.handle(
    IpcChannel.PrintRun,
    (event) =>
      new Promise<void>((resolve) => {
        event.sender.print({ printBackground: true }, (success, failureReason) => {
          if (!success && failureReason !== 'cancelled') console.warn('[print] failed:', failureReason)
          resolve()
        })
      })
  )
  ipcMain.handle(IpcChannel.PrintRunHtml, (_event, html: string) => {
    if (typeof html !== 'string') throw new Error('html must be a string')
    return printHtml(html)
  })
}
