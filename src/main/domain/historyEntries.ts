import type { HistoryEntry, SessionSnapshot } from '@shared/types/session'
import type { AgentSessionInfo } from '../acp/connection'

export interface HistorySources {
  /** ローカル記録。 */
  snapshots: SessionSnapshot[]
  /** `session/list` の結果。取得できていなければ null。 */
  agentSessions: AgentSessionInfo[] | null
  /** 開いているタブのスナップショット id と ACP セッション id。 */
  openSnapshotIds: ReadonlySet<string>
  openAcpIds: ReadonlySet<string>
  /** ソフトデリート済みの記録が持つ ACP セッション id。 */
  deletedAcpIds: ReadonlySet<string>
  /** 名前変更の上書き。 */
  titleOverride: (snapshotId: string) => string | undefined
}

/** ローカル記録と `session/list` の結果を突き合わせ、新しい順の履歴の行にする。 */
export function buildHistoryEntries({
  snapshots,
  agentSessions,
  openSnapshotIds,
  openAcpIds,
  deletedAcpIds,
  titleOverride
}: HistorySources): HistoryEntry[] {
  const agentById = new Map((agentSessions ?? []).map((info) => [info.acpSessionId, info]))
  const entries: HistoryEntry[] = []
  const coveredAcpIds = new Set<string>()
  for (const snapshot of snapshots) {
    if (openSnapshotIds.has(snapshot.sessionId)) continue
    const agent = snapshot.acpSessionId ? agentById.get(snapshot.acpSessionId) : undefined
    if (snapshot.acpSessionId) coveredAcpIds.add(snapshot.acpSessionId)
    entries.push({
      key: snapshot.sessionId,
      snapshotId: snapshot.sessionId,
      acpSessionId: snapshot.acpSessionId,
      // 名前変更の上書き → エージェントが付けたタイトル → ローカル記録のタイトル（最初の発言）。
      title: titleOverride(snapshot.sessionId) ?? (agent?.title || snapshot.title || ''),
      updatedAt: Math.max(snapshot.savedAt, agent?.updatedAt ?? 0),
      state: agentSessions === null ? 'unknown' : agent ? 'both' : 'localOnly',
      external: snapshot.origin === 'external'
    })
  }
  for (const info of agentSessions ?? []) {
    const id = info.acpSessionId
    if (coveredAcpIds.has(id) || openAcpIds.has(id) || deletedAcpIds.has(id)) continue
    entries.push({
      key: `acp:${id}`,
      acpSessionId: id,
      title: info.title ?? '',
      updatedAt: info.updatedAt ?? 0,
      state: 'agentOnly',
      external: true
    })
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt)
}
