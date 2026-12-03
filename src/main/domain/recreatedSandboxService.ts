import { realpath } from 'node:fs/promises'
import { type BrowserWindow, dialog } from 'electron'
import { getAgentEntry } from '@shared/agentTable'
import { findRecreatedSandbox } from '@shared/recreatedSandbox'
import { isSandboxProject, type SandboxProject } from '@shared/types/project'
import type { SbxLsEntry } from '@shared/types/sbx'
import { sbxLs } from '../sbx/cli'
import { projectsStore } from '../persistence/store'
import { resolveLocale } from '../locale'
import { logAppEvent } from '../log'
import { hostPathsEqual } from './pathTranslate'

const labels = {
  en: {
    title: 'shovel',
    message: (name: string) => `The sandbox "${name}" seems to have been recreated.`,
    detail: (name: string, hostPath: string, oldId: string, newId: string) =>
      [
        `A sandbox with the same name, workspace and agent exists, but its ID has changed (for example after sbx kit add).`,
        `Switch this project to it?`,
        '',
        `Sandbox: ${name}`,
        `Workspace: ${hostPath}`,
        `Old ID: ${oldId}`,
        `New ID: ${newId}`
      ].join('\n'),
    relink: 'Switch',
    cancel: 'Cancel'
  },
  ja: {
    title: 'shovel',
    message: (name: string) => `サンドボックス「${name}」が作り直されたようです。`,
    detail: (name: string, hostPath: string, oldId: string, newId: string) =>
      [
        '名前・ワークスペース・エージェントが同じサンドボックスがありますが、ID が変わっています（sbx kit add などで作り直されたとき）。',
        'このプロジェクトをそのサンドボックスに付け替えますか？',
        '',
        `サンドボックス: ${name}`,
        `ワークスペース: ${hostPath}`,
        `元の ID: ${oldId}`,
        `新しい ID: ${newId}`
      ].join('\n'),
    relink: '付け替える',
    cancel: 'キャンセル'
  }
} as const

async function canonical(p: string): Promise<string> {
  return realpath(p).catch(() => p)
}

/** プロジェクトのサンドボックスが作り直されたものとみなせる `sbx ls` のエントリ。無ければ null。 */
export async function findRecreatedSandboxFor(
  project: SandboxProject,
  sandboxes: readonly SbxLsEntry[]
): Promise<SbxLsEntry | null> {
  const agent = getAgentEntry(project.agentId)
  if (!agent) return null
  const projectReal = await canonical(project.hostPath)
  const sameWorkspace = new Set<string>()
  for (const s of sandboxes) {
    if (s.name !== project.sandboxName) continue
    const workspace = s.workspaces[0]
    if (!workspace) continue
    if (hostPathsEqual(workspace, project.hostPath) || hostPathsEqual(await canonical(workspace), projectReal)) {
      sameWorkspace.add(workspace)
    }
  }
  return findRecreatedSandbox(project, sandboxes, {
    sbxAgent: agent.sbxAgent,
    sameWorkspace: (workspace) => sameWorkspace.has(workspace),
    registeredSandboxIds: new Set(projectsStore.list().filter(isSandboxProject).map((p) => p.sandboxId))
  })
}

/** 同じプロジェクトについて同時に尋ねない（復元で複数のタブが一度に接続するとき）。 */
const pending = new Map<string, Promise<SbxLsEntry | null>>()

/**
 * 作り直されたサンドボックスがあれば、付け替えてよいか尋ね、選ばれたら `sandboxId` を書き換える。
 * 付け替えたらそのエントリを、候補が無いか断られたら null を返す。`sandboxes` を省くと `sbx ls` を取り直す。
 */
export function confirmRelinkRecreatedSandbox(
  projectId: string,
  parent: BrowserWindow | null,
  sandboxes?: readonly SbxLsEntry[]
): Promise<SbxLsEntry | null> {
  const running = pending.get(projectId)
  if (running) return running
  const task = relink(projectId, parent, sandboxes).finally(() => pending.delete(projectId))
  pending.set(projectId, task)
  return task
}

async function relink(
  projectId: string,
  parent: BrowserWindow | null,
  sandboxes?: readonly SbxLsEntry[]
): Promise<SbxLsEntry | null> {
  const project = projectsStore.findSandbox(projectId)
  if (!project) return null
  const list = sandboxes ?? (await sbxLs())
  // 先に付け替え済み（別のタブが尋ねた後）なら尋ねない。
  const current = list.find((s) => s.id === project.sandboxId)
  if (current) return current
  const candidate = await findRecreatedSandboxFor(project, list)
  if (!candidate) return null

  const t = labels[resolveLocale()]
  const options = {
    type: 'question' as const,
    title: t.title,
    message: t.message(candidate.name),
    detail: t.detail(candidate.name, project.hostPath, project.sandboxId, candidate.id),
    buttons: [t.relink, t.cancel],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  if (response !== 0) return null

  const latest = projectsStore.findSandbox(projectId)
  if (!latest) return null
  projectsStore.upsert({ ...latest, sandboxId: candidate.id })
  logAppEvent(`relinked project ${projectId} from sandbox ${latest.sandboxId} to ${candidate.id} (${candidate.name})`)
  return candidate
}
