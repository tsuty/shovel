import { delimiter } from 'node:path'

/** shovel（Electron）自身の動作のための変数。他のアプリに渡すと、そのアプリが Node として動くなど挙動が変わる。 */
const ELECTRON_VARIABLES = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'ELECTRON_NO_ASAR', 'ELECTRON_ENABLE_LOGGING']

/** AppImage のランタイムが設定する変数。 */
const APPIMAGE_VARIABLES = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']

/** AppImage の中を指すエントリを取り除く、パスの並びの変数。 */
const PATH_LIST_VARIABLES = ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PYTHONPATH', 'PERLLIB', 'QT_PLUGIN_PATH']

/**
 * 登録したアプリを起動するときの環境変数。shovel 自身のための変数を除き、AppImage で動いているときは
 * AppImage の中を指すパスを除く（残すと、起動したアプリが AppImage 同梱のライブラリを読んで壊れることがある）。
 */
export function externalAppEnv(env: NodeJS.ProcessEnv, sep: string = delimiter): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env }
  for (const name of ELECTRON_VARIABLES) delete next[name]
  const appDir = env.APPIMAGE ? env.APPDIR : undefined
  if (!appDir) return next
  for (const name of APPIMAGE_VARIABLES) delete next[name]
  const prefix = appDir.endsWith('/') ? appDir : `${appDir}/`
  for (const name of PATH_LIST_VARIABLES) {
    const value = next[name]
    if (value === undefined) continue
    const kept = value.split(sep).filter((entry) => entry.length > 0 && entry !== appDir && !entry.startsWith(prefix))
    if (kept.length > 0) next[name] = kept.join(sep)
    else delete next[name]
  }
  return next
}
