import { describe, expect, it } from 'vitest'
import type { SessionSnapshot } from '../../src/shared/types/session'
import { buildHistoryEntries, type HistorySources } from '../../src/main/domain/historyEntries'

function snapshot(id: string, extra: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    schemaVersion: 1,
    sessionId: id,
    acpSessionId: `acp-${id}`,
    projectId: 'p',
    title: id,
    savedAt: 1,
    entries: [],
    ...extra
  }
}

function build(sources: Partial<HistorySources>): ReturnType<typeof buildHistoryEntries> {
  return buildHistoryEntries({
    snapshots: [],
    agentSessions: [],
    openSnapshotIds: new Set(),
    openAcpIds: new Set(),
    deletedAcpIds: new Set(),
    titleOverride: () => undefined,
    ...sources
  })
}

describe('buildHistoryEntries', () => {
  it('origin の無いローカル記録は external にしない', () => {
    const [entry] = build({ snapshots: [snapshot('a')], agentSessions: [{ acpSessionId: 'acp-a' }] })
    expect(entry).toMatchObject({ state: 'both', external: false })
  })

  it('origin が external の記録は、session/list の取得結果によらず external', () => {
    const snapshots = [snapshot('a', { origin: 'external' })]
    expect(build({ snapshots, agentSessions: [{ acpSessionId: 'acp-a' }] })).toMatchObject([
      { state: 'both', external: true }
    ])
    expect(build({ snapshots, agentSessions: [] })).toMatchObject([{ state: 'localOnly', external: true }])
    expect(build({ snapshots, agentSessions: null })).toMatchObject([{ state: 'unknown', external: true }])
  })

  it('ローカル記録の無いセッションは external', () => {
    expect(build({ agentSessions: [{ acpSessionId: 'x', title: 'X', updatedAt: 5 }] })).toEqual([
      { key: 'acp:x', acpSessionId: 'x', title: 'X', updatedAt: 5, state: 'agentOnly', external: true }
    ])
  })

  it('開いているセッションと削除済みのセッションは出さない', () => {
    const entries = build({
      snapshots: [snapshot('open')],
      agentSessions: [{ acpSessionId: 'acp-open' }, { acpSessionId: 'deleted' }, { acpSessionId: 'other' }],
      openSnapshotIds: new Set(['open']),
      openAcpIds: new Set(['acp-open']),
      deletedAcpIds: new Set(['deleted'])
    })
    expect(entries.map((entry) => entry.key)).toEqual(['acp:other'])
  })

  it('名前変更を優先し、新しい順に並べる', () => {
    const entries = build({
      snapshots: [snapshot('old'), snapshot('new', { savedAt: 9 })],
      titleOverride: (id) => (id === 'old' ? '変更後' : undefined)
    })
    expect(entries.map((entry) => entry.title)).toEqual(['new', '変更後'])
  })
})
