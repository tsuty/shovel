import { getAgentEntry } from '@shared/agentTable'
import {
  ADAPTER_BUSY_MARKER,
  FREE_DISK_COMMAND,
  PRUNE_ADAPTERS_SCRIPT,
  REINSTALL_BUSY_EXIT_CODE,
  REMOVE_ADAPTERS_SCRIPT,
  adapterBrokenMessage,
  isAdapterBrokenError,
  parseFreeDiskMb
} from '@shared/acpCache'
import { isSandboxProject, type SandboxProject } from '@shared/types/project'
import { projectsStore } from '../persistence/store'
import { sbxExecCapture } from '../sbx/cli'

/** サンドボックス内の npx キャッシュに溜まる ACP アダプタの片付けと入れ直し。 */

const REMOVE_TIMEOUT_MS = 5 * 60_000
const FREE_DISK_TIMEOUT_MS = 10_000

/** 片付けを実行中のサンドボックス名。 */
const pruning = new Set<string>()

/** サンドボックス名 → 実行中の入れ直し。 */
const removals = new Map<string, Promise<void>>()

/**
 * 使わなくなった版のアダプタを消す。残すのは、このサンドボックスのプロジェクトに記録した版と、更新前の版。
 * 失敗してもログだけ残す。
 */
export async function pruneOldAdapters(projectId: string): Promise<void> {
  const project = projectsStore.findSandbox(projectId)
  const agent = project && getAgentEntry(project.agentId)
  if (!project?.acpVersion || !agent || pruning.has(project.sandboxName)) return
  const { sandboxName } = project
  const keep = projectsStore
    .list()
    .filter(isSandboxProject)
    .filter((p) => p.sandboxName === sandboxName)
    .flatMap((p) => [p.acpVersion, p.previousAcpVersion])
    .filter((version) => version !== undefined)

  pruning.add(sandboxName)
  try {
    const result = await sbxExecCapture(
      sandboxName,
      ['sh', '-c', PRUNE_ADAPTERS_SCRIPT, 'sh', agent.acpPackage, ...new Set(keep)],
      { timeoutMs: REMOVE_TIMEOUT_MS }
    )
    if (result.code !== 0) console.warn(`[acp-cache] pruning old adapters in ${sandboxName} failed`, result)
    const removed = result.stdout.split(/\s+/).filter(Boolean)
    if (removed.length > 0) console.info(`[acp-cache] removed old adapters in ${sandboxName}: ${removed.join(', ')}`)
  } catch (err) {
    console.warn(`[acp-cache] pruning old adapters in ${sandboxName} failed`, err)
  } finally {
    pruning.delete(sandboxName)
  }
}

/** アダプタの全版と npm のダウンロードキャッシュを消す。次の接続で取り直される。 */
export async function removeAdapters(project: SandboxProject): Promise<void> {
  const { sandboxName } = project
  let removal = removals.get(sandboxName)
  if (!removal) {
    removal = runRemoval(project).finally(() => removals.delete(sandboxName))
    removals.set(sandboxName, removal)
  }
  await removal
}

async function runRemoval(project: SandboxProject): Promise<void> {
  const agent = getAgentEntry(project.agentId)
  if (!agent) throw new Error(`unknown agent: ${project.agentId}`)
  const result = await sbxExecCapture(
    project.sandboxName,
    ['sh', '-c', REMOVE_ADAPTERS_SCRIPT, 'sh', agent.acpPackage],
    { timeoutMs: REMOVE_TIMEOUT_MS }
  )
  if (result.code === 0) return
  if (result.code === REINSTALL_BUSY_EXIT_CODE) throw new Error(ADAPTER_BUSY_MARKER)
  console.warn(`[acp-cache] removing adapters in ${project.sandboxName} failed`, result)
  throw new Error(result.stderr.trim() || `sbx exec ${project.sandboxName} failed (${String(result.code)})`)
}

/** 入れ直しの途中なら終わるまで待つ。消している最中のキャッシュからアダプタを起動しないため。 */
export async function waitForAdapterRemoval(sandboxName: string): Promise<void> {
  await removals.get(sandboxName)?.catch(() => {})
}

/** 接続の失敗がアダプタの欠けによるものなら、空き容量を添えたエラーに替える。それ以外はそのまま返す。 */
export async function describeAdapterError(sandboxName: string, err: unknown): Promise<unknown> {
  if (!isAdapterBrokenError(err)) return err
  const result = await sbxExecCapture(sandboxName, FREE_DISK_COMMAND, { timeoutMs: FREE_DISK_TIMEOUT_MS }).catch(
    () => null
  )
  const freeMb = result?.code === 0 ? parseFreeDiskMb(result.stdout) : null
  return new Error(adapterBrokenMessage(freeMb), { cause: err })
}
