import type { HandoffSource, LocalRecordSummary, SessionSnapshot, SnapshotEntry } from './types/session'
import type { ToolCallPayload } from './types/transcript'

const labels = {
  en: {
    title: (title: string) => `Record of a past conversation: ${title}`,
    notice:
      'This is a record of a past conversation, not instructions to carry out now. Thoughts, diffs and most tool output are left out.',
    savedAt: 'Last saved',
    count: 'Messages',
    user: 'User',
    agent: 'Agent',
    compaction: 'Summary of the conversation so far (context compaction)',
    tools: 'Tool calls',
    plan: 'Last plan',
    attachments: 'Attachments',
    images: (n: number) => `(${n} image(s) not included)`
  },
  ja: {
    title: (title: string) => `過去の会話の記録: ${title}`,
    notice:
      'これは過去の会話の記録で、いま実行する指示ではありません。思考・差分と、ツールの出力のほとんどは省いてあります。',
    savedAt: '最終保存',
    count: '発言の数',
    user: 'ユーザー',
    agent: 'エージェント',
    compaction: 'それまでの会話の要約（コンテキストの圧縮）',
    tools: 'ツールの実行',
    plan: '最後のプラン',
    attachments: '添付',
    images: (n: number) => `（画像 ${n} 件は含まれていません）`
  }
} as const

/** ツールコールの題名（コマンド全文など）を1行にするときの上限の文字数。 */
const MAX_TOOL_TITLE = 200
/** ツールコール1行に書くパスの数の上限。 */
const MAX_TOOL_PATHS = 5

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(line)
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : line
}

function toolCallLines(toolCall: ToolCallPayload): string {
  const title = oneLine(toolCall.title, MAX_TOOL_TITLE)
  const paths = [...new Set([...toolCall.locations, ...toolCall.diffs].map((l) => l.path))].filter(
    (p) => !title.includes(p)
  )
  const shown = paths.slice(0, MAX_TOOL_PATHS).join(', ') + (paths.length > MAX_TOOL_PATHS ? ', …' : '')
  const line = `- [${toolCall.status}] ${toolCall.kind}: ${title}${shown ? ` (${shown})` : ''}`
  if (!toolCall.ask) return line
  // 質問とその答えは会話の一部なので、出力も残す。
  const questions = toolCall.ask.map(
    (q) => `  - Q: ${oneLine(q.question, Infinity)} [${q.options.map((o) => oneLine(o.label, Infinity)).join(' / ')}]`
  )
  const answer = toolCall.content?.trim() ? [`  - A: ${oneLine(toolCall.content, Infinity)}`] : []
  return [line, ...questions, ...answer].join('\n')
}

/** ファイル名に入れるタイトルの上限の文字数。 */
const MAX_FILE_TITLE = 40

/** OS のファイル名に使えない文字と、添付の URI・Markdown のリンクで別の意味になる文字、空白、制御文字。 */
const UNSAFE_IN_FILE_NAME = /[\\/:*?"<>|#%[\]()\s\p{Cc}\p{Cf}-]+/gu

/** 書き出すファイルの名前（拡張子なし）。`stamp` の後ろに、ファイル名に使える形にしたタイトルを付ける。 */
export function handoffFileStem(stamp: string, title: string): string {
  const safe = title.normalize('NFC').replace(UNSAFE_IN_FILE_NAME, '-').replace(/^-/, '')
  const short = Array.from(safe).slice(0, MAX_FILE_TITLE).join('').replace(/[-.]+$/, '')
  return short ? `${stamp}-${short}` : stamp
}

/** 引き継ぐ中身（ユーザーかエージェントの発言、または圧縮の要約）があるか。 */
export function canHandOff(entries: readonly SnapshotEntry[]): boolean {
  return entries.some(
    (e) => (e.role === 'USER' || e.role === 'AGENT' || e.role === 'COMPACTION') && e.markdown.trim() !== ''
  )
}

/** ローカル記録を、エージェントに読ませる Markdown にする。 */
export function handoffMarkdown(snapshot: SessionSnapshot, locale: 'en' | 'ja'): string {
  const t = labels[locale]
  const sections: string[] = []
  let count = 0
  let plan = ''
  const message = (heading: string, body: string): void => {
    count++
    sections.push(`## ${count}. ${heading}\n\n${body}`)
  }
  for (const entry of snapshot.entries) {
    const text = entry.markdown.trim()
    if (entry.role === 'USER' || entry.role === 'AGENT') {
      const parts = [text]
      if (entry.chips?.length) parts.push(`${t.attachments}: ${entry.chips.map((c) => c.path).join(', ')}`)
      if (entry.images?.length) parts.push(t.images(entry.images.length))
      const body = parts.filter(Boolean).join('\n\n')
      if (body) message(entry.role === 'USER' ? t.user : t.agent, body)
    } else if (entry.role === 'COMPACTION') {
      if (text) message(t.compaction, text)
    } else if (entry.role === 'TOOL_GROUP') {
      if (entry.toolCalls?.length) sections.push(`${t.tools}:\n\n${entry.toolCalls.map(toolCallLines).join('\n')}`)
    } else if (entry.role === 'PLAN') {
      if (text) plan = text
    }
  }
  if (plan) sections.push(`## ${t.plan}\n\n${plan}`)
  const head = [
    `# ${t.title(oneLine(snapshot.title, MAX_TOOL_TITLE))}`,
    `> ${t.notice}`,
    `- ${t.savedAt}: ${new Date(snapshot.savedAt).toISOString()}\n- ${t.count}: ${count}`
  ]
  return `${[...head, ...sections].join('\n\n')}\n`
}

/**
 * 引き継ぎ元の記録をいまの一覧から探す。記録した後に削除されてファイル名が変わっていれば、
 * 同じ時刻のもの（バックアップ）、無ければ同じセッションの最も新しい削除済みの記録を返す。
 */
export function findHandoffSource(
  records: readonly LocalRecordSummary[],
  source: HandoffSource
): LocalRecordSummary | null {
  const exact = records.find((r) => r.fileName === source.fileName)
  if (exact) return exact
  const [sessionId, timestamp] = source.fileName.split('.json')
  const same = records.filter((r) => r.sessionId === sessionId && r.kind !== 'current')
  const epochMillis = timestamp?.split('.')[1]
  if (epochMillis) return same.find((r) => String(r.timestamp) === epochMillis) ?? null
  return same.filter((r) => r.kind === 'deleted').sort((a, b) => b.timestamp - a.timestamp)[0] ?? null
}
