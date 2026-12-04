import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { SbxExecResult, SbxLsEntry } from './types'
import { SbxCommandError } from './types'
import { SBX_NOT_FOUND_MARKER } from '@shared/sbxErrors'

/** `spawn` の 'error' を、renderer で案内文言に差し替えられるマーカー付きの Error へ変換する。 */
function toFriendlyError(err: NodeJS.ErrnoException): Error {
  if (err.code === 'ENOENT') return new Error(SBX_NOT_FOUND_MARKER)
  return err
}

/** `sbx` CLI の呼び出し。引数ベクタを直接渡し（shell: false）、stdout と stderr を分離する。 */

const SBX_BIN = 'sbx'

interface RunOptions {
  input?: string
  cwd?: string
  /** これを過ぎたら子プロセスを kill する（ms）。kill した場合 `code` は null。 */
  timeoutMs?: number
}

function run(args: string[], opts: RunOptions = {}): Promise<SbxExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(SBX_BIN, args, { shell: false, cwd: opts.cwd })
    let stdout = ''
    let stderr = ''
    const timer = opts.timeoutMs === undefined ? undefined : setTimeout(() => child.kill(), opts.timeoutMs)
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')))
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')))
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(toFriendlyError(err))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
    if (opts.input !== undefined) {
      child.stdin.end(opts.input)
    }
  })
}

async function runOk(args: string[], opts: { input?: string; cwd?: string } = {}): Promise<SbxExecResult> {
  const result = await run(args, opts)
  if (result.code !== 0) {
    throw new SbxCommandError(`sbx ${args.join(' ')} failed with code ${String(result.code)}`, result)
  }
  return result
}

export async function sbxLs(): Promise<SbxLsEntry[]> {
  const result = await runOk(['ls', '--json'])
  // 新しい sbx はトップレベル配列、旧い sbx は `{ sandboxes: [...] }` を返す。
  const parsed = JSON.parse(result.stdout) as SbxLsEntry[] | { sandboxes?: SbxLsEntry[] } | null
  if (Array.isArray(parsed)) return parsed
  return parsed?.sandboxes ?? []
}

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_PATTERN = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g

/** `sbx diagnose` の出力から ANSI エスケープシーケンスを除く。 */
function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, '')
}

export async function sbxDiagnose(): Promise<string> {
  // 終了コードに関わらず出力テキストを返す。
  const result = await run(['diagnose'])
  const parts = [stripAnsi(result.stdout.trim())]
  if (result.stderr.trim()) parts.push('--- stderr ---', stripAnsi(result.stderr.trim()))
  return parts.join('\n')
}

/** `sbx diagnose --json` の各チェック項目（使うものだけ）。 */
export interface SbxDiagnoseCheck {
  name: string
  /** `pass` / `warn` / `fail` / `skip`。 */
  status: string
  message?: string
  hint?: string
}

/** `sbx diagnose --json` のチェック項目。JSON として読めなければ null。 */
export async function sbxDiagnoseChecks(): Promise<SbxDiagnoseCheck[] | null> {
  // 失敗するチェックがあると非0で終わるので、終了コードは見ない。
  const result = await run(['diagnose', '--json'])
  try {
    const parsed = JSON.parse(result.stdout) as { checks?: SbxDiagnoseCheck[] }
    return Array.isArray(parsed.checks) ? parsed.checks : null
  } catch {
    return null
  }
}

export interface SbxCreateOptions {
  sbxAgent: string
  hostPath: string
  sandboxName: string
  onOutput?: (line: string, stream: 'stdout' | 'stderr') => void
}

/** `sbx create` の進捗を行単位で流す。 */
export function sbxCreate(opts: SbxCreateOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ['create', '--name', opts.sandboxName, opts.sbxAgent, opts.hostPath]
    const child = spawn(SBX_BIN, args, { shell: false })
    let stderr = ''
    const forwardLines = (stream: 'stdout' | 'stderr') => (data: Buffer) => {
      const text = data.toString('utf8')
      if (stream === 'stderr') stderr += text
      if (!opts.onOutput) return
      for (const line of text.split(/\r\n|\n/)) {
        if (line.length > 0) opts.onOutput(line, stream)
      }
    }
    child.stdout.on('data', forwardLines('stdout'))
    child.stderr.on('data', forwardLines('stderr'))
    child.on('error', (err) => reject(toFriendlyError(err)))
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new SbxCommandError(`sbx create failed with code ${String(code)}`, { code, stdout: '', stderr }))
    })
  })
}

export async function sbxRm(sandboxName: string): Promise<void> {
  await runOk(['rm', '--force', sandboxName])
}

export async function sbxStop(sandboxName: string): Promise<void> {
  await runOk(['stop', sandboxName])
}

/** 非対話でコマンドを実行し、完了を待つ。 */
export async function sbxExecCapture(
  sandboxName: string,
  command: string[],
  opts: { cwd?: string; timeoutMs?: number } = {}
): Promise<SbxExecResult> {
  const args = ['exec']
  if (opts.cwd) args.push('-w', opts.cwd)
  args.push(sandboxName, ...command)
  return run(args, { timeoutMs: opts.timeoutMs })
}

/** 生存確認。終了コードのみで判定する。 */
export async function sbxLivenessCheck(sandboxName: string): Promise<boolean> {
  const result = await sbxExecCapture(sandboxName, ['echo', 'shovel-liveness-check'])
  return result.code === 0
}

/** サンドボックス内のワークスペースパスを実測する。 */
export async function sbxMeasureSandboxPath(sandboxName: string): Promise<string> {
  const result = await sbxExecCapture(sandboxName, ['pwd'])
  if (result.code !== 0) {
    throw new SbxCommandError(`sbx exec ${sandboxName} pwd failed`, result)
  }
  return result.stdout.trim()
}

/** `-i` 付きの対話的な子プロセスを起動する（`-t` は付けない）。 */
export function sbxSpawnInteractive(
  sandboxName: string,
  command: string[],
  opts: { cwd?: string } = {}
): ChildProcessWithoutNullStreams {
  const args = ['exec', '-i']
  if (opts.cwd) args.push('-w', opts.cwd)
  args.push(sandboxName, ...command)
  const child = spawn(SBX_BIN, args, { shell: false })
  // 'error' で main プロセスが落ちないよう、リスナーを付けておく。
  child.on('error', (err) => {
    console.error(`[sbx] failed to spawn "sbx ${args.join(' ')}":`, err)
  })
  return child
}

/** `sbx policy log <sandbox> --json` の出力（JSON をそのまま）。 */
export async function sbxPolicyLog(sandboxName: string): Promise<unknown> {
  const result = await runOk(['policy', 'log', sandboxName, '--type', 'network', '--json'])
  return JSON.parse(result.stdout) as unknown
}

/** `sbx policy ls --json` の出力（JSON をそのまま）。 */
export async function sbxPolicyLs(): Promise<unknown> {
  const result = await runOk(['policy', 'ls', '--json'])
  return JSON.parse(result.stdout) as unknown
}

/** 指定したサンドボックスだけに効く、ネットワークの許可ルールを足す。 */
export async function sbxPolicyAllowNetwork(sandboxName: string, resource: string): Promise<void> {
  await runOk(['policy', 'allow', 'network', '--sandbox', sandboxName, resource])
}

/**
 * `sbx policy approval ls --json` の出力（JSON をそのまま）。
 * `approval` サブコマンドの無い sbx（未知のコマンドで失敗する、またはヘルプが出て JSON にならない）では null。
 */
export async function sbxPolicyApprovalLs(): Promise<unknown> {
  const result = await run(['policy', 'approval', 'ls', '--json'])
  if (result.code !== 0) {
    if (/unknown (command|flag)/i.test(result.stderr + result.stdout)) return null
    throw new SbxCommandError(`sbx policy approval ls --json failed with code ${String(result.code)}`, result)
  }
  try {
    return JSON.parse(result.stdout) as unknown
  } catch {
    return null
  }
}

/** 承認待ちに選択肢を選んで答える。 */
export async function sbxPolicyApprovalRespond(approvalId: string, option: string): Promise<void> {
  await runOk(['policy', 'approval', 'respond', approvalId, '--option', option])
}

export async function sbxSecretSet(service: string, value: string): Promise<void> {
  await runOk(['secret', 'set', service], { input: value })
}
