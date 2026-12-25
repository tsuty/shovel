import { canHandOff, findHandoffSource, handoffFileStem, handoffMarkdown } from '@shared/handoff'
import type { LocalRecordSummary, SessionSnapshot, SnapshotEntry } from '@shared/types/session'
import type { ToolCallPayload } from '@shared/types/transcript'

const tool = (patch: Partial<ToolCallPayload>): ToolCallPayload => ({
  id: 't',
  groupId: 'g',
  kind: 'read',
  title: 'Read a.ts',
  status: 'completed',
  locations: [],
  diffs: [],
  ...patch
})
const snapshot = (entries: SnapshotEntry[]): SessionSnapshot => ({
  schemaVersion: 1,
  sessionId: 's',
  projectId: 'p',
  title: '題名',
  savedAt: 0,
  entries
})

describe('handoffMarkdown', () => {
  it('発言と圧縮の要約は全文を残し、思考は省く', () => {
    const md = handoffMarkdown(
      snapshot([
        { id: '1', role: 'USER', markdown: '依頼\n\n2行目', chips: [{ key: 'a', label: 'a.md', path: 'docs/a.md' }] },
        { id: '2', role: 'THOUGHT', markdown: '秘密の思考' },
        { id: '3', role: 'AGENT', markdown: '返答', images: [{ mimeType: 'image/png' }] },
        { id: '4', role: 'COMPACTION', markdown: '要約の本文' }
      ]),
      'ja'
    )
    expect(md).toContain('## 1. ユーザー\n\n依頼\n\n2行目\n\n添付: docs/a.md')
    expect(md).toContain('## 2. エージェント\n\n返答\n\n（画像 1 件は含まれていません）')
    expect(md).toContain('## 3. それまでの会話の要約（コンテキストの圧縮）\n\n要約の本文')
    expect(md).toContain('- 発言の数: 3')
    expect(md).not.toContain('秘密の思考')
  })

  it('ツールコールは1行にし、出力と差分の中身は省く', () => {
    const md = handoffMarkdown(
      snapshot([
        {
          id: 'g',
          role: 'TOOL_GROUP',
          markdown: '',
          toolCalls: [
            tool({ kind: 'execute', title: 'npm test \\\n  --run', status: 'failed', content: 'TOKEN=abc' }),
            tool({
              kind: 'edit',
              title: 'Edit',
              locations: [{ path: '/w/a.ts' }],
              diffs: [{ path: '/w/a.ts', oldText: 'old', newText: 'new', added: 1, removed: 1 }]
            }),
            tool({ title: 'x'.repeat(300) })
          ]
        }
      ]),
      'en'
    )
    expect(md).toContain('- [failed] execute: npm test \\ --run\n- [completed] edit: Edit (/w/a.ts)\n')
    expect(md).toContain(`${'x'.repeat(200)}…`)
    expect(md).not.toMatch(/TOKEN|oldText|new\b/)
  })

  it('質問は選択肢と答えを残す', () => {
    const ask = [{ question: 'どちら?', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }]
    const md = handoffMarkdown(
      snapshot([{ id: 'g', role: 'TOOL_GROUP', markdown: '', toolCalls: [tool({ kind: 'other', ask, content: '答えは B' })] }]),
      'ja'
    )
    expect(md).toContain('  - Q: どちら? [A / B]\n  - A: 答えは B')
  })

  it('プランは最後のものだけを末尾に置く', () => {
    const md = handoffMarkdown(
      snapshot([
        { id: '1', role: 'PLAN', markdown: '- [ ] 古い' },
        { id: '2', role: 'PLAN', markdown: '- [x] 新しい' },
        { id: '3', role: 'AGENT', markdown: '返答' }
      ]),
      'ja'
    )
    expect(md.endsWith('## 最後のプラン\n\n- [x] 新しい\n')).toBe(true)
    expect(md).not.toContain('古い')
  })
})

describe('handoffFileStem', () => {
  it('日本語は残し、使えない文字と空白は1つの - にまとめる', () => {
    expect(handoffFileStem('S', '仕様の相談')).toBe('S-仕様の相談')
    expect(handoffFileStem('S', ' a/b\\c: "d" [e](f) #1 100%\n次 ')).toBe('S-a-b-c-d-e-f-1-100-次')
  })
  it('40文字で切り、末尾の - と . を落とす', () => {
    expect(handoffFileStem('S', 'あ'.repeat(60))).toBe(`S-${'あ'.repeat(40)}`)
    expect(handoffFileStem('S', `${'a'.repeat(39)} b`)).toBe(`S-${'a'.repeat(39)}`)
    expect(handoffFileStem('S', '😀'.repeat(41))).toBe(`S-${'😀'.repeat(40)}`)
    expect(handoffFileStem('S', '調査中...')).toBe('S-調査中')
  })
  it('使える文字が残らなければ時刻だけにする', () => {
    expect(handoffFileStem('S', '???')).toBe('S')
    expect(handoffFileStem('S', '')).toBe('S')
  })
})

describe('canHandOff', () => {
  it('発言か要約があるときだけ引き継げる', () => {
    expect(canHandOff([])).toBe(false)
    expect(canHandOff([{ id: '1', role: 'THOUGHT', markdown: 'x' }])).toBe(false)
    expect(canHandOff([{ id: '1', role: 'USER', markdown: 'x' }])).toBe(true)
  })
})

describe('findHandoffSource', () => {
  const record = (fileName: string, kind: LocalRecordSummary['kind'], timestamp: number): LocalRecordSummary => ({
    fileName,
    kind,
    sessionId: fileName.split('.json')[0]!,
    title: '',
    timestamp,
    sizeBytes: 0
  })
  const deletedBackup = record('s.json.5.deleted-backup', 'deletedBackup', 5)
  const older = record('s.json.7.deleted', 'deleted', 7)
  const newer = record('s.json.9.deleted', 'deleted', 9)
  const other = record('x.json', 'current', 1)

  it('同じファイル名があればそれを返す', () => {
    const current = record('s.json', 'current', 3)
    expect(findHandoffSource([older, current], { fileName: 's.json', title: '' })).toBe(current)
  })
  it('削除されていれば、最も新しい削除済みの記録を返す', () => {
    expect(findHandoffSource([deletedBackup, older, newer, other], { fileName: 's.json', title: '' })).toBe(newer)
  })
  it('バックアップは同じ時刻のものだけを返す', () => {
    expect(findHandoffSource([newer, deletedBackup], { fileName: 's.json.5.backup', title: '' })).toBe(deletedBackup)
    expect(findHandoffSource([newer], { fileName: 's.json.5.backup', title: '' })).toBeNull()
  })
})
