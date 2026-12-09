/** ファイラーの「アプリケーションで開く ▸」に出す、利用者が登録したアプリケーション。 */
export interface OpenWithApp {
  id: string
  /** メニューに出す名前。 */
  name: string
  /** アプリケーションのパス（macOS の `.app` も可）。 */
  path: string
  /** 起動時の引数（1要素が1引数）。`$target` / `${target}` は対象の絶対パスに置き換える。 */
  args: string[]
  /** ファイルを開くアプリか。 */
  forFiles: boolean
  /** フォルダを開くアプリか。 */
  forDirs: boolean
  /** 対象にするファイル名のグロブ（`*` と `?`、大文字と小文字は区別しない）。空ならすべてのファイル。 */
  patterns: string[]
}

/** メニューに出すための、アプリの id と名前。 */
export interface OpenWithAppEntry {
  id: string
  name: string
}

/** 登録の上限。 */
export const OPEN_WITH_APP_LIMIT = 30

/** 引数の中の変数の名前。 */
const TARGET_VARIABLE = 'target'

type ArgPart = { kind: 'text'; text: string } | { kind: 'target' }

/** 引数を文字列と `$target` に分ける。`$target` 以外の変数・閉じていない `${` があれば、その部分を `unknown` に入れる。 */
function parseArg(arg: string): { parts: ArgPart[]; unknown: string[] } {
  const parts: ArgPart[] = []
  const unknown: string[] = []
  let text = ''
  const flush = (): void => {
    if (text) parts.push({ kind: 'text', text })
    text = ''
  }
  let i = 0
  while (i < arg.length) {
    const ch = arg[i]!
    if (ch !== '$') {
      text += ch
      i++
      continue
    }
    const next = arg[i + 1]
    if (next === '$') {
      text += '$'
      i += 2
      continue
    }
    if (next === '{') {
      const close = arg.indexOf('}', i + 2)
      if (close < 0) {
        unknown.push(arg.slice(i))
        text += arg.slice(i)
        break
      }
      const name = arg.slice(i + 2, close)
      if (name === TARGET_VARIABLE) {
        flush()
        parts.push({ kind: 'target' })
      } else {
        unknown.push(arg.slice(i, close + 1))
        text += arg.slice(i, close + 1)
      }
      i = close + 1
      continue
    }
    const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(arg.slice(i + 1))
    if (!match) {
      // `$` の後に名前が続かないときは `$` そのもの。
      text += '$'
      i++
      continue
    }
    if (match[0] === TARGET_VARIABLE) {
      flush()
      parts.push({ kind: 'target' })
    } else {
      unknown.push(`$${match[0]}`)
      text += `$${match[0]}`
    }
    i += 1 + match[0].length
  }
  flush()
  return { parts, unknown }
}

/** 引数に含まれる、`$target` 以外の変数（と閉じていない `${`）。 */
export function findUnknownVariables(args: readonly string[]): string[] {
  return args.flatMap((arg) => parseArg(arg).unknown)
}

/** どれかの引数に `$target` があるか。 */
export function usesTarget(args: readonly string[]): boolean {
  return args.some((arg) => parseArg(arg).parts.some((part) => part.kind === 'target'))
}

/** `$target` を `target` に、`$$` を `$` に置き換える。1要素は1引数のまま。 */
export function expandArgs(args: readonly string[], target: string): string[] {
  return args.map((arg) =>
    parseArg(arg)
      .parts.map((part) => (part.kind === 'target' ? target : part.text))
      .join('')
  )
}

/** ファイル名がグロブ（`*` と `?`）に一致するか。大文字と小文字は区別しない。 */
export function matchesNamePattern(name: string, pattern: string): boolean {
  const source = [...pattern]
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('')
  return new RegExp(`^${source}$`, 'isu').test(name)
}

/** 入力欄の文字列（1行に1つ）を、前後の空白を除いた空でない行の配列にする。 */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** 対象（名前とフォルダかどうか）に、そのアプリを出すか。 */
export function appAppliesTo(app: OpenWithApp, target: { name: string; isDir: boolean }): boolean {
  if (target.isDir) return app.forDirs
  if (!app.forFiles) return false
  if (app.patterns.length === 0) return true
  return app.patterns.some((pattern) => matchesNamePattern(target.name, pattern))
}

/** Windows のバッチファイル（`shell: false` では起動できない）か。 */
export function isBatchFile(appPath: string): boolean {
  return /\.(bat|cmd)$/i.test(appPath.trim())
}

/** macOS のアプリケーションのバンドル（`.app`）か。 */
export function isMacAppBundle(appPath: string): boolean {
  return /\.app\/?$/i.test(appPath.trim())
}

export type OpenWithAppProblem = 'nameEmpty' | 'pathEmpty' | 'noTarget' | 'unknownVariable' | 'batchFile'

/** 保存できない理由（パスが実在するかは main で確かめる）。問題が無ければ空。 */
export function validateOpenWithApp(app: OpenWithApp, platform: string): OpenWithAppProblem[] {
  const problems: OpenWithAppProblem[] = []
  if (!app.name.trim()) problems.push('nameEmpty')
  if (!app.path.trim()) problems.push('pathEmpty')
  if (!app.forFiles && !app.forDirs) problems.push('noTarget')
  if (findUnknownVariables(app.args).length > 0) problems.push('unknownVariable')
  if (platform === 'win32' && isBatchFile(app.path)) problems.push('batchFile')
  return problems
}

/** 起動するコマンドと引数。macOS の `.app` は `open -a` で起動する。 */
export function buildLaunchCommand(
  app: Pick<OpenWithApp, 'path' | 'args'>,
  target: string,
  platform: string
): { command: string; args: string[] } {
  const appPath = app.path.trim()
  const args = expandArgs(app.args, target)
  if (platform === 'darwin' && isMacAppBundle(appPath)) {
    return { command: 'open', args: ['-a', appPath.replace(/\/$/, ''), ...args] }
  }
  return { command: appPath, args }
}

/** 設定から届いた値を、型の合う登録だけに絞る（形の検証だけ。中身の問題は `validateOpenWithApp`）。 */
export function sanitizeOpenWithApps(value: unknown): OpenWithApp[] {
  if (!Array.isArray(value)) return []
  const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string')
  const seen = new Set<string>()
  const apps: OpenWithApp[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    if (
      typeof r.id !== 'string' ||
      !r.id ||
      seen.has(r.id) ||
      typeof r.name !== 'string' ||
      typeof r.path !== 'string' ||
      !isStringArray(r.args) ||
      typeof r.forFiles !== 'boolean' ||
      typeof r.forDirs !== 'boolean' ||
      !isStringArray(r.patterns)
    ) {
      continue
    }
    seen.add(r.id)
    apps.push({
      id: r.id,
      name: r.name,
      path: r.path,
      args: r.args,
      forFiles: r.forFiles,
      forDirs: r.forDirs,
      patterns: r.patterns
    })
    if (apps.length >= OPEN_WITH_APP_LIMIT) break
  }
  return apps
}

/** アプリのパスを確かめた結果。 */
export type AppPathStatus = 'ok' | 'missing' | 'notExecutable'

/** 起動できなかった理由。main の例外のメッセージに載せて renderer へ渡す。 */
export type OpenWithErrorReason = 'appNotFound' | 'notApplicable' | 'invalid' | 'missing' | 'notExecutable' | 'launchFailed'

const OPEN_WITH_ERROR_MARKER = '[shovel:openWith]'

/** 起動できなかったときの例外のメッセージ。 */
export function openWithErrorMessage(reason: OpenWithErrorReason, detail = ''): string {
  return `${OPEN_WITH_ERROR_MARKER}${reason}:${detail}`
}

/** `openWithErrorMessage` で作ったメッセージ（IPC の前置きが付いていてもよい）を読む。違えば null。 */
export function parseOpenWithError(message: string): { reason: OpenWithErrorReason; detail: string } | null {
  const start = message.indexOf(OPEN_WITH_ERROR_MARKER)
  if (start < 0) return null
  const rest = message.slice(start + OPEN_WITH_ERROR_MARKER.length)
  const colon = rest.indexOf(':')
  if (colon < 0) return null
  return { reason: rest.slice(0, colon) as OpenWithErrorReason, detail: rest.slice(colon + 1) }
}
