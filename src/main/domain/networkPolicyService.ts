import type { SandboxProject } from '@shared/types/project'
import type { ApprovalOption, NetworkBlocks, PendingApprovals } from '@shared/types/network'
import {
  sbxPolicyAllowNetwork,
  sbxPolicyApprovalLs,
  sbxPolicyApprovalRespond,
  sbxPolicyLog,
  sbxPolicyLs
} from '../sbx/cli'
import { SbxCommandError } from '../sbx/types'
import { APPROVAL_NOT_PENDING_MARKER } from '@shared/sbxErrors'
import { projectsStore } from '../persistence/store'
import {
  isAllowableResource,
  readBlockedEntries,
  readPendingApprovals,
  readPolicyRules,
  summarizeBlocked
} from './networkPolicy'

function findProject(id: string): SandboxProject {
  const project = projectsStore.findSandbox(id)
  if (!project) throw new Error(`project not found: ${id}`)
  return project
}

async function readApprovals(project: SandboxProject): Promise<PendingApprovals> {
  const json = await sbxPolicyApprovalLs()
  if (json === null) return { supported: false, approvals: [] }
  return {
    supported: true,
    approvals: readPendingApprovals(json, project.sandboxName, project.ignoredNetworkHosts ?? [])
  }
}

/** プロジェクトのサンドボックスの承認待ち。 */
export async function getPendingApprovals(id: string): Promise<PendingApprovals> {
  return readApprovals(findProject(id))
}

/**
 * プロジェクトの詳細の「ネットワーク」欄に出す内容。
 * 承認待ちが使えるなら、拒否ログからは許可ルールを足しても通らないものだけを出す。
 */
export async function getNetworkBlocks(id: string): Promise<NetworkBlocks> {
  const project = findProject(id)
  const [approvals, log, rules] = await Promise.all([
    readApprovals(project),
    sbxPolicyLog(project.sandboxName),
    sbxPolicyLs()
  ])
  const entries = summarizeBlocked(
    readBlockedEntries(log, project.sandboxName),
    readPolicyRules(rules),
    project.sandboxName,
    project.ignoredNetworkHosts ?? []
  )
  return {
    approvals,
    entries: approvals.supported ? entries.filter((e) => !e.allowable) : entries,
    ignoredHosts: project.ignoredNetworkHosts ?? []
  }
}

/** このプロジェクトのサンドボックスの承認待ちに答える。承認待ちでなくなっていれば例外。 */
export async function respondApproval(id: string, approvalId: string, option: ApprovalOption): Promise<void> {
  const project = findProject(id)
  const { approvals } = await readApprovals(project)
  const approval = approvals.find((a) => a.id === approvalId)
  if (!approval) throw new Error(APPROVAL_NOT_PENDING_MARKER)
  if (!approval.options.includes(option)) throw new Error(`option not offered: ${option}`)
  try {
    await sbxPolicyApprovalRespond(approval.id, option)
  } catch (err) {
    if (err instanceof SbxCommandError && /is not pending/i.test(err.result.stderr + err.result.stdout)) {
      throw new Error(APPROVAL_NOT_PENDING_MARKER, { cause: err })
    }
    throw err
  }
}

/** 宛先 `host:port` への通信を、このプロジェクトのサンドボックスだけに許可する。 */
export async function allowNetworkHost(id: string, host: string): Promise<void> {
  const project = findProject(id)
  if (!isAllowableResource(host)) throw new Error(`invalid host: ${host}`)
  await sbxPolicyAllowNetwork(project.sandboxName, host)
}

/** 宛先を無視リストに入れる／外す。 */
export function setNetworkHostIgnored(id: string, host: string, ignored: boolean): void {
  const project = findProject(id)
  const rest = (project.ignoredNetworkHosts ?? []).filter((h) => h !== host)
  projectsStore.upsert({ ...project, ignoredNetworkHosts: ignored ? [...rest, host] : rest })
}
