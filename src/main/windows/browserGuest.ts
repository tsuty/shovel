import { app, BrowserWindow, clipboard, Menu, session, webContents, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { IpcChannel } from '@shared/ipc'
import { BLANK_PAGE, isBrowsableUrl, isLocalPageUrl, isWebUrl } from '@shared/browserUrl'
import { quoteSelection, type ChatTarget, type DraftInsertion } from '@shared/chatDraft'
import { resolveLocale } from '../locale'
import { saveScreenshot } from '../domain/filerService'
import { editMenuTemplate } from './editContextMenu'
import { openExternalIfSafe } from './createSecureWindow'
import { projectIdOfWindow } from './registry'
import { projectsStore } from '../persistence/store'
import { isSandboxProject } from '@shared/types/project'
import { installLocalPageProtocol, isSameLocalPage } from './localPageProtocol'

/** ブラウザのタブの保存領域（Cookie・ログイン状態）。全プロジェクトで共通にし、再起動しても残す。 */
export const BROWSER_PARTITION = 'persist:shovel-browser'

const labels = {
  en: {
    back: 'Back',
    forward: 'Forward',
    reload: 'Reload',
    openInNewTab: 'Open link in new tab',
    copyLink: 'Copy link',
    openExternal: 'Open link in external browser',
    copy: 'Copy',
    quoteToChat: 'Quote selection in chat',
    linkToChat: 'Paste link into chat',
    pageUrlToChat: 'Paste page URL into chat',
    screenshotToChat: 'Attach screenshot to chat',
    annotatedScreenshotToChat: 'Annotate screenshot and attach to chat',
    saveScreenshot: 'Save screenshot',
    annotateScreenshot: 'Annotate screenshot and save',
    visibleChat: (title: string) => `${title} (visible)`,
    noChats: 'No open chats',
    devTools: 'Open developer tools',
    autoRefresh: 'Auto refresh',
    autoRefreshOff: 'Off',
    seconds: (n: number) => `Every ${n}s`
  },
  ja: {
    back: '戻る',
    forward: '進む',
    reload: '再読み込み',
    openInNewTab: 'リンクを新しいタブで開く',
    copyLink: 'リンクをコピー',
    openExternal: 'リンクを外部のブラウザで開く',
    copy: 'コピー',
    quoteToChat: '選択した文字をチャットに引用',
    linkToChat: 'リンクをチャットに貼る',
    pageUrlToChat: 'ページの URL をチャットに貼る',
    screenshotToChat: 'スクリーンショットをチャットに添付',
    annotatedScreenshotToChat: 'スクリーンショットに注釈を付けてチャットに添付',
    saveScreenshot: 'スクリーンショットを保存',
    annotateScreenshot: 'スクリーンショットに注釈を付けて保存',
    visibleChat: (title: string) => `${title}（表示中）`,
    noChats: '開いているチャットはありません',
    devTools: '開発者ツールを開く',
    autoRefresh: '自動再読み込み',
    autoRefreshOff: 'オフ',
    seconds: (n: number) => `${n}秒ごと`
  }
} as const

/** ホストのウィンドウ（`webContents.id`）ごとの、渡す先に選べるチャットの一覧。renderer から `setChatTargets` で知らされる。 */
const chatTargetsByHost = new Map<number, ChatTarget[]>()

/** ホストのウィンドウで開いている、渡す先に選べるチャットの一覧を記録する。 */
export function setChatTargets(host: WebContents, targets: unknown): void {
  const valid = Array.isArray(targets)
    ? targets.filter(
        (t): t is ChatTarget =>
          typeof t === 'object' &&
          t !== null &&
          typeof (t as ChatTarget).id === 'string' &&
          typeof (t as ChatTarget).title === 'string' &&
          typeof (t as ChatTarget).visible === 'boolean'
      )
    : []
  if (!chatTargetsByHost.has(host.id)) host.once('destroyed', () => chatTargetsByHost.delete(host.id))
  chatTargetsByHost.set(host.id, valid)
}

/** ホストのウィンドウで開いているチャットの一覧（ペインの左から、タブの並び順）。 */
export function chatTargetsOf(host: WebContents): ChatTarget[] {
  return chatTargetsByHost.get(host.id) ?? []
}

/**
 * ブラウザのタブ（`<webview>`）の中身の設定を強制する。renderer が何を指定しても、preload なし・Node なし・
 * sandbox・専用の保存領域にし、`http:` / `https:` 以外のページは開かない。権限の要求はすべて断り、
 * 断った権限の名前と求めたページの origin をホストのウィンドウへ知らせる。
 */
export function installBrowserGuestPolicy(): void {
  const browserSession = session.fromPartition(BROWSER_PARTITION)
  browserSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(false)
    if (webContents.getType() !== 'webview') return
    webContents.hostWebContents?.send(
      IpcChannel.BrowserPermissionDenied,
      webContents.id,
      permission,
      originOf(details.requestingUrl)
    )
  })
  browserSession.setPermissionCheckHandler(() => false)
  installLocalPageProtocol(browserSession)

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.nodeIntegrationInSubFrames = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.webSecurity = true
      webPreferences.allowRunningInsecureContent = false
      webPreferences.partition = BROWSER_PARTITION
      if (params.src && params.src !== BLANK_PAGE && !isBrowsableUrl(params.src)) event.preventDefault()
    })
    if (contents.getType() === 'webview') setupGuest(contents)
  })
}

/** URL の origin。読めなければ空文字。 */
function originOf(url: string | undefined): string {
  try {
    return url ? new URL(url).origin : ''
  } catch {
    return ''
  }
}

/** 自動再読み込みの間隔の選択肢（秒）。 */
const AUTO_REFRESH_SECONDS = [1, 3, 5, 10, 30, 60]

/** ブラウザのタブ（ページの `webContents.id`）ごとの自動再読み込みの間隔（秒）。右クリックメニューの選択表示に使う。 */
const autoRefreshByGuest = new Map<number, number>()

/** ページの自動再読み込みの間隔を記録する（0 で止める）。renderer の `setAutoRefresh` からも呼ばれる。 */
export function setAutoRefresh(guestId: unknown, seconds: unknown): void {
  if (typeof guestId !== 'number' || typeof seconds !== 'number') return
  if (seconds > 0) autoRefreshByGuest.set(guestId, seconds)
  else autoRefreshByGuest.delete(guestId)
}

/** 右クリックメニューの「自動再読み込み ▸」。選んだ間隔をホストのウィンドウへ知らせる。 */
function autoRefreshMenuItem(contents: WebContents, t: (typeof labels)[keyof typeof labels]): MenuItemConstructorOptions {
  const current = autoRefreshByGuest.get(contents.id) ?? 0
  const choose = (seconds: number): void => {
    setAutoRefresh(contents.id, seconds)
    contents.hostWebContents?.send(IpcChannel.BrowserAutoRefresh, contents.id, seconds)
  }
  return {
    label: t.autoRefresh,
    submenu: [
      { label: t.autoRefreshOff, type: 'radio', checked: current === 0, click: () => choose(0) },
      { type: 'separator' },
      ...AUTO_REFRESH_SECONDS.map(
        (seconds): MenuItemConstructorOptions => ({
          label: t.seconds(seconds),
          type: 'radio',
          checked: current === seconds,
          click: () => choose(seconds)
        })
      )
    ]
  }
}

/** 右クリックメニューの「開発者ツールを開く」。ページのタブとは別のウィンドウに開く。 */
function devToolsMenuItems(contents: WebContents, t: (typeof labels)[keyof typeof labels]): MenuItemConstructorOptions[] {
  return [{ type: 'separator' }, { label: t.devTools, click: () => contents.openDevTools({ mode: 'detach' }) }]
}

function setupGuest(contents: WebContents): void {
  contents.once('destroyed', () => autoRefreshByGuest.delete(contents.id))

  /** プロジェクト内のファイルのページへ移れるのは、同じプロジェクトのページからだけ。 */
  const canOpen = (url: string): boolean => isWebUrl(url) || isSameLocalPage(contents.getURL(), url)

  /** ページから新しいタブで開く URL を、そのタブのあるウィンドウへ渡す。`mailto:` などは OS へ。 */
  const openInNewTab = (url: string): void => {
    if (canOpen(url)) contents.hostWebContents?.send(IpcChannel.BrowserOpenUrl, url)
    else if (!isLocalPageUrl(url)) openExternalIfSafe(url)
  }

  contents.setWindowOpenHandler(({ url }) => {
    openInNewTab(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (canOpen(url)) return
    event.preventDefault()
    if (!isLocalPageUrl(url)) openExternalIfSafe(url)
  })
  contents.on('will-redirect', (event, url) => {
    if (!isWebUrl(url)) event.preventDefault()
  })

  // ページを押してもホストのウィンドウにはイベントが来ないので、押したこと・フォーカスが移ったことを知らせる
  // （OS のウィンドウにフォーカスが無いときは `focus` が来ないので、押したことも拾う）。
  const notifyFocused = (): void => contents.hostWebContents?.send(IpcChannel.BrowserFocused, contents.id)
  contents.on('focus', notifyFocused)
  contents.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type === 'mouseDown') notifyFocused()
  })

  // ページにフォーカスがあるときのキーはホストのウィンドウに届かないので、Cmd/Ctrl+F だけ拾って渡す。
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const modifier = process.platform === 'darwin' ? input.meta : input.control
    if (!modifier || input.alt || input.shift || input.key.toLowerCase() !== 'f') return
    event.preventDefault()
    contents.hostWebContents?.send(IpcChannel.BrowserFindRequested, contents.id)
  })

  contents.on('context-menu', (_event, params) => {
    const host = contents.hostWebContents
    const window = host ? BrowserWindow.fromWebContents(host) ?? undefined : undefined
    const t = labels[resolveLocale()]
    if (params.isEditable) {
      Menu.buildFromTemplate([...editMenuTemplate(contents, params), ...devToolsMenuItems(contents, t)]).popup({ window })
      return
    }
    const history = contents.navigationHistory
    const template: MenuItemConstructorOptions[] = [
      { label: t.back, enabled: history.canGoBack(), click: () => history.goBack() },
      { label: t.forward, enabled: history.canGoForward(), click: () => history.goForward() },
      { label: t.reload, click: () => contents.reload() },
      autoRefreshMenuItem(contents, t)
    ]
    if (params.linkURL && canOpen(params.linkURL)) {
      const link = params.linkURL
      template.push(
        { type: 'separator' },
        { label: t.openInNewTab, click: () => openInNewTab(link) },
        { label: t.copyLink, click: () => void clipboard.writeText(link) },
        ...(isWebUrl(link) ? [{ label: t.openExternal, click: () => openExternalIfSafe(link) }] : [])
      )
    }
    if (params.selectionText) {
      template.push({ type: 'separator' }, { label: t.copy, click: () => contents.copy() })
    }
    template.push({ type: 'separator' }, ...chatMenuItems(contents, params, window, t), ...devToolsMenuItems(contents, t))
    Menu.buildFromTemplate(template).popup({ window })
  })
}

/**
 * ツールバーの「その他」メニュー。右クリックのメニューのうち、ページ全体に対する項目（自動再読み込み・チャットへ渡す項目・
 * 開発者ツール）を出す。`guestId` のページが `host` のウィンドウのものでなければ何もしない。`x`・`y` はホストのウィンドウ内の位置。
 */
export function openPageMenu(host: WebContents, guestId: unknown, x: unknown, y: unknown): void {
  if (typeof guestId !== 'number' || typeof x !== 'number' || typeof y !== 'number') return
  const contents = webContents.fromId(guestId)
  if (!contents || contents.isDestroyed() || contents.getType() !== 'webview' || contents.hostWebContents?.id !== host.id) return
  const window = BrowserWindow.fromWebContents(host) ?? undefined
  const t = labels[resolveLocale()]
  const template: MenuItemConstructorOptions[] = [
    autoRefreshMenuItem(contents, t),
    { type: 'separator' },
    ...chatMenuItems(contents, { selectionText: '', linkURL: '' }, window, t),
    ...devToolsMenuItems(contents, t)
  ]
  Menu.buildFromTemplate(template).popup({ window, x: Math.round(x), y: Math.round(y) })
}

/**
 * ページの右クリック（とツールバーの「その他」メニュー）の「チャットへ渡す項目」。どれも開いているチャットの一覧を
 * サブメニューに出し、押したチャットへ渡す。チャットが無ければ押せない説明の行だけを出す。
 */
function chatMenuItems(
  contents: WebContents,
  params: Pick<Electron.ContextMenuParams, 'selectionText' | 'linkURL'>,
  window: BrowserWindow | undefined,
  t: (typeof labels)[keyof typeof labels]
): MenuItemConstructorOptions[] {
  const host = contents.hostWebContents
  const projectId = window ? projectIdOfWindow(window) : undefined
  const project = projectId ? projectsStore.find(projectId) : undefined
  // サンドボックス無しのプロジェクトにはチャットが無いので、スクリーンショットの保存だけを出す。
  if (projectId && project && !isSandboxProject(project)) {
    return [
      { label: t.saveScreenshot, click: () => void saveScreenshotForLocal(contents, projectId, false) },
      { label: t.annotateScreenshot, click: () => void saveScreenshotForLocal(contents, projectId, true) }
    ]
  }
  const targets = (host && chatTargetsByHost.get(host.id)) ?? []
  const targetMenu = (onPick: (targetId: string) => void): MenuItemConstructorOptions[] =>
    targets.length === 0
      ? [{ label: t.noChats, enabled: false }]
      : targets.map((target) => ({
          label: target.visible ? t.visibleChat(target.title) : target.title,
          click: () => onPick(target.id)
        }))
  const insert = (targetId: string, insertion: DraftInsertion): void =>
    host?.send(IpcChannel.BrowserInsertToChat, targetId, insertion)
  const pageUrl = contents.getURL()
  const items: MenuItemConstructorOptions[] = []
  if (params.selectionText.trim()) {
    const selection = params.selectionText
    const url = isWebUrl(pageUrl) ? pageUrl : ''
    items.push({
      label: t.quoteToChat,
      submenu: targetMenu((id) => insert(id, { text: quoteSelection(selection, url), mode: 'block' }))
    })
  }
  if (params.linkURL && isWebUrl(params.linkURL)) {
    const link = params.linkURL
    items.push({ label: t.linkToChat, submenu: targetMenu((id) => insert(id, { text: link, mode: 'inline' })) })
  } else if (isWebUrl(pageUrl)) {
    items.push({ label: t.pageUrlToChat, submenu: targetMenu((id) => insert(id, { text: pageUrl, mode: 'inline' })) })
  }
  if (projectId) {
    items.push({
      label: t.screenshotToChat,
      submenu: targetMenu((id) => void attachScreenshot(contents, projectId, id, false))
    })
    items.push({
      label: t.annotatedScreenshotToChat,
      submenu: targetMenu((id) => void attachScreenshot(contents, projectId, id, true))
    })
  }
  return items
}

/** ページの見えている範囲を撮ってプロジェクトに保存し、開く（`annotate` なら注釈を付ける画面を開く）よう renderer へ伝える。 */
async function saveScreenshotForLocal(contents: WebContents, projectId: string, annotate: boolean): Promise<void> {
  try {
    const image = await contents.capturePage()
    if (image.isEmpty()) throw new Error('captured image is empty')
    const relPath = await saveScreenshot(projectId, image.toPNG())
    contents.hostWebContents?.send(IpcChannel.BrowserScreenshotSaved, relPath, annotate)
  } catch (err) {
    console.warn('[browser] screenshot failed:', err)
  }
}

/**
 * ページの見えている範囲を撮ってプロジェクトに保存し、`targetId` のチャットに添付するよう renderer へ伝える。
 * `annotate` なら、添付する前に注釈を付ける画面を開くよう伝える（撮った元の画像は保存したまま残る）。
 */
async function attachScreenshot(
  contents: WebContents,
  projectId: string,
  targetId: string,
  annotate: boolean
): Promise<void> {
  try {
    const image = await contents.capturePage()
    if (image.isEmpty()) throw new Error('captured image is empty')
    const relPath = await saveScreenshot(projectId, image.toPNG())
    const channel = annotate ? IpcChannel.BrowserAnnotateScreenshot : IpcChannel.BrowserAttachToChat
    contents.hostWebContents?.send(channel, targetId, relPath)
  } catch (err) {
    console.warn('[browser] screenshot failed:', err)
  }
}
