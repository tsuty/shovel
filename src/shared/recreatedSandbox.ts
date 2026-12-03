import type { SbxLsEntry } from './types/sbx'

/** 照合に使うプロジェクトの項目。 */
export interface RecreatedSandboxTarget {
  sandboxId: string
  sandboxName: string
  hostPath: string
}

/**
 * 登録した ID のサンドボックスが `sbx ls` に無いとき、同じものが作り直された（ID だけが変わった）とみなせるサンドボックス。
 * 名前・最初のワークスペース・エージェントがすべて一致し、ほかのプロジェクトに登録されていないものに限る。
 * 登録した ID がまだ一覧にあれば null。
 */
export function findRecreatedSandbox(
  project: RecreatedSandboxTarget,
  sandboxes: readonly SbxLsEntry[],
  opts: {
    /** `sbx create` に渡したエージェント名（`AgentEntry.sbxAgent`）。 */
    sbxAgent: string
    /** ワークスペースがプロジェクトのフォルダと同じ場所か。 */
    sameWorkspace: (workspace: string) => boolean
    /** 登録済みのすべてのプロジェクトの `sandboxId`。 */
    registeredSandboxIds: ReadonlySet<string>
  }
): SbxLsEntry | null {
  if (sandboxes.some((s) => s.id === project.sandboxId)) return null
  return (
    sandboxes.find((s) => {
      if (s.name !== project.sandboxName || s.agent !== opts.sbxAgent) return false
      if (opts.registeredSandboxIds.has(s.id)) return false
      const workspace = s.workspaces[0]
      return workspace !== undefined && opts.sameWorkspace(workspace)
    }) ?? null
  )
}
