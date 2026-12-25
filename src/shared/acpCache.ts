/** サンドボックス内の npx キャッシュにある ACP アダプタの片付け・入れ直しに使うスクリプトと、失敗を renderer へ伝える目印。 */

/** スクリプト自身のプロセスを、動作中のプロセスの一覧から除くための目印。 */
const SCRIPT_MARKER = '__shovel_acp_cache__'

/** 入れ直しのスクリプトが、アダプタが動作中のために何も消さなかったときの終了コード。 */
export const REINSTALL_BUSY_EXIT_CODE = 6

/**
 * 2つのスクリプトに共通の前半。`$1` はアダプタのパッケージ名。
 * - `scan`: 動作中の全プロセスのコマンドラインを `procs` に入れる
 * - `is_adapter <dir>`: npx がアダプタのために作ったディレクトリか
 * - `version_of <dir>`: そのディレクトリに入れた版。分からなければ空
 * - `discard <path>`: 途中で止まっても壊れたキャッシュが残らないよう、名前を変えてから消す
 */
const COMMON = [
  `: ${SCRIPT_MARKER}`,
  'pkg=$1; shift',
  'npm_dir="${npm_config_cache:-$HOME/.npm}"',
  'root="$npm_dir/_npx"',
  'scan() {',
  `  procs="$(for f in /proc/[0-9]*/cmdline; do tr '\\0\\n' '  ' <"$f"; echo; done 2>/dev/null | grep -v ${SCRIPT_MARKER}) "`,
  '}',
  'is_adapter() { grep -qF "\\"$pkg\\":" "$1/package.json" 2>/dev/null || [ -d "$1/node_modules/$pkg" ]; }',
  'version_of() { sed -n "s|.*\\"$pkg\\": *\\"[^0-9]*\\([^\\"]*\\)\\".*|\\1|p" "$1/package.json" 2>/dev/null | head -n 1; }',
  'discard() {',
  '  trash="$npm_dir/.shovel-trash-$$"',
  '  mkdir -p "$trash" && mv "$1" "$trash/" && rm -rf "$trash"',
  '}',
  'rm -rf "$npm_dir"/.shovel-trash-*'
]

/**
 * アダプタの古い版を npx キャッシュから消す sh スクリプト。引数はパッケージ名と、残す版（1つ以上）。
 * 次のものは残す: 残す版、動作中・起動中の版、版が分からないもの、作られて10分以内のもの。
 * 消した版を1行ずつ stdout に出す。
 */
export const PRUNE_ADAPTERS_SCRIPT = [
  ...COMMON,
  '[ "$#" -gt 0 ] || exit 0',
  'scan',
  'for dir in "$root"/*/; do',
  '  dir=${dir%/}',
  '  [ -d "$dir" ] && is_adapter "$dir" || continue',
  '  version=$(version_of "$dir")',
  '  [ -n "$version" ] || continue',
  '  case " $* " in *" $version "*) continue ;; esac',
  '  case "$procs" in *"$dir/"* | *"$pkg@$version "*) continue ;; esac',
  '  [ -z "$(find "$dir" -maxdepth 0 -mmin -10)" ] || continue',
  '  discard "$dir" && echo "$version"',
  'done',
  'exit 0'
].join('\n')

/**
 * アダプタの全版と npm のダウンロードキャッシュを消す sh スクリプト。引数はパッケージ名。
 * アダプタが動作中・起動中なら終わるのを10秒ほど待ち、終わらなければ何も消さずに `REINSTALL_BUSY_EXIT_CODE` で終わる。
 */
export const REMOVE_ADAPTERS_SCRIPT = [
  ...COMMON,
  'busy() {',
  '  scan',
  '  case "$procs" in *"$pkg@"*) return 0 ;; esac',
  '  for dir in "$root"/*/; do',
  '    is_adapter "${dir%/}" || continue',
  '    case "$procs" in *"$dir"*) return 0 ;; esac',
  '  done',
  '  return 1',
  '}',
  'n=0',
  `while busy; do n=$((n+1)); [ "$n" -ge 10 ] && exit ${REINSTALL_BUSY_EXIT_CODE}; sleep 1; done`,
  'for dir in "$root"/*/; do',
  '  dir=${dir%/}',
  '  if [ -d "$dir" ] && is_adapter "$dir"; then discard "$dir" || exit 1; fi',
  'done',
  'if [ -d "$npm_dir/_cacache" ]; then discard "$npm_dir/_cacache" || exit 1; fi',
  'exit 0'
].join('\n')

/** ホームディレクトリのあるディスクの空き容量（KB）を出すコマンド。 */
export const FREE_DISK_COMMAND = ['sh', '-c', `df -Pk "$HOME" | awk 'NR==2 {print $4}'`]

/** アダプタを1版入れるのに足りないとみなす空き容量（MB）。展開後の約 700MB に、ダウンロードの分を足した目安。 */
export const LOW_DISK_MB = 1536

/** アダプタの中のエージェント本体が欠けていることを伝える Error の message に使う目印。 */
export const ADAPTER_BROKEN_MARKER = 'ACP_ADAPTER_BROKEN'

/** アダプタが動作中で入れ直せないことを伝える Error の message に使う目印。 */
export const ADAPTER_BUSY_MARKER = 'ACP_ADAPTER_BUSY'

/** 接続の失敗が、エージェント本体（OS 別のバイナリ）が入っていないためか。ACP のエラーは詳細を `data` に持つ。 */
export function isAdapterBrokenError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  const data = typeof err === 'object' && err !== null && 'data' in err ? JSON.stringify(err.data) : ''
  return /native binary not found/i.test(`${message}\n${data}`)
}

/** `FREE_DISK_COMMAND` の出力を MB にする。読めなければ null。 */
export function parseFreeDiskMb(stdout: string): number | null {
  const text = stdout.trim()
  return /^\d+$/.test(text) ? Math.floor(Number(text) / 1024) : null
}

/** `freeMb` はサンドボックスの空き容量。調べられなければ null。 */
export function adapterBrokenMessage(freeMb: number | null): string {
  return `${ADAPTER_BROKEN_MARKER}:${freeMb ?? 'unknown'}`
}

/** IPC で包まれた Error の message から空き容量を取り出す。目印が無ければ null。 */
export function parseAdapterBrokenMessage(message: string): { freeMb: number | null } | null {
  const match = new RegExp(`${ADAPTER_BROKEN_MARKER}:(\\d+|unknown)`).exec(message)
  if (!match) return null
  return { freeMb: match[1] === 'unknown' ? null : Number(match[1]) }
}
