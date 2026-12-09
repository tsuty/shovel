import { spawn } from 'node:child_process'
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import {
  appAppliesTo,
  buildLaunchCommand,
  isMacAppBundle,
  openWithErrorMessage,
  validateOpenWithApp,
  type AppPathStatus,
  type OpenWithApp,
  type OpenWithAppEntry
} from '@shared/openWith'
import { settingsStore } from '../persistence/store'
import { requireProject, resolveAbsolute } from './filerService'
import { externalAppEnv } from './externalAppEnv'

/** 区切り文字を含まない、コマンドの名前だけの指定か。 */
function isBareCommand(appPath: string): boolean {
  return !appPath.includes('/') && !(process.platform === 'win32' && appPath.includes('\\'))
}

/** コマンドの名前を PATH から探す。Windows は `.exe` / `.com` も試す（`spawn` が探すのと同じ）。 */
async function findInPath(command: string): Promise<string | null> {
  const exts = process.platform === 'win32' && !path.extname(command) ? ['.exe', '.com'] : ['']
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext)
      if ((await checkExecutable(candidate)) === 'ok') return candidate
    }
  }
  return null
}

async function checkExecutable(absPath: string): Promise<AppPathStatus> {
  const info = await stat(absPath).catch(() => null)
  if (!info) return 'missing'
  if (process.platform === 'darwin' && isMacAppBundle(absPath)) return info.isDirectory() ? 'ok' : 'notExecutable'
  if (!info.isFile()) return 'notExecutable'
  if (process.platform === 'win32') return 'ok'
  return (await access(absPath, constants.X_OK).then(() => true, () => false)) ? 'ok' : 'notExecutable'
}

/** 登録するアプリのパスを確かめる。名前だけなら PATH から探す。 */
export async function checkAppPath(appPath: string): Promise<AppPathStatus> {
  const trimmed = appPath.trim()
  if (!trimmed) return 'missing'
  if (isBareCommand(trimmed)) return (await findInPath(trimmed)) ? 'ok' : 'missing'
  if (!path.isAbsolute(trimmed)) return 'missing'
  return checkExecutable(trimmed)
}

/** アプリのパスを選ぶダイアログ。キャンセルなら null。 */
export async function pickAppPath(win: BrowserWindow | null): Promise<string | null> {
  const defaultPath =
    process.platform === 'darwin' ? '/Applications' : process.platform === 'win32' ? process.env.ProgramFiles : '/usr/bin'
  const options: Electron.OpenDialogOptions = { defaultPath, properties: ['openFile'] }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

async function targetOf(projectId: string, relPath: string): Promise<{ absPath: string; name: string; isDir: boolean }> {
  const project = requireProject(projectId)
  const absPath = resolveAbsolute(project, relPath)
  const info = await stat(absPath)
  return { absPath, name: path.basename(absPath), isDir: info.isDirectory() }
}

/** ファイラーで右クリックした対象に出すアプリ（登録順）。 */
export async function listAppsFor(projectId: string, relPath: string): Promise<OpenWithAppEntry[]> {
  const target = await targetOf(projectId, relPath)
  return settingsStore
    .get()
    .openWithApps.filter((app) => appAppliesTo(app, target))
    .map(({ id, name }) => ({ id, name }))
}

/** 起動して、起動できたか（`spawn` / `error` のどちらが先に来たか）を待つ。 */
function launch(command: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      shell: false,
      stdio: 'ignore',
      windowsHide: false,
      env: externalAppEnv(process.env)
    })
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
    child.once('error', (err) => reject(new Error(openWithErrorMessage('launchFailed', err.message))))
  })
}

/** 登録したアプリで、プロジェクト内のファイル・フォルダを開く。 */
export async function openWithApp(projectId: string, relPath: string, appId: string): Promise<void> {
  const app: OpenWithApp | undefined = settingsStore.get().openWithApps.find((a) => a.id === appId)
  if (!app) throw new Error(openWithErrorMessage('appNotFound'))
  const target = await targetOf(projectId, relPath)
  if (!appAppliesTo(app, target)) throw new Error(openWithErrorMessage('notApplicable', app.name))
  if (validateOpenWithApp(app, process.platform).length > 0) throw new Error(openWithErrorMessage('invalid', app.name))
  const status = await checkAppPath(app.path)
  if (status !== 'ok') throw new Error(openWithErrorMessage(status, app.path.trim()))
  const { command, args } = buildLaunchCommand(app, target.absPath, process.platform)
  await launch(command, args, target.isDir ? target.absPath : path.dirname(target.absPath))
}
