import { describe, expect, it } from 'vitest'
import { highestPercent, parsePlanUsage, parseResets } from '../../src/shared/planUsage'

const NOW = Date.UTC(2026, 10, 17, 3, 0)

describe('parsePlanUsage', () => {
  it('0% のとき session にリセット日時が無い', () => {
    const text = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      'Current session: 0% used',
      'Current week (all models): 0% used · resets Nov 22, 7pm (UTC)'
    ].join('\n')
    expect(parsePlanUsage(text, NOW)).toEqual({
      meters: [
        { kind: 'session', label: null, percent: 0, resetsAt: null },
        { kind: 'week', label: 'all models', percent: 0, resetsAt: Date.UTC(2026, 10, 22, 19, 0) }
      ]
    })
  })

  it('Team プランのモデル別の週の行も読む', () => {
    const text = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      'Current session: 2% used · resets Nov 17, 6:59am (UTC)',
      'Current week (all models): 0% used · resets Nov 22, 6:59pm (UTC)',
      'Current week (Fable): 0% used · resets Nov 22, 7pm (UTC)'
    ].join('\r\n')
    const usage = parsePlanUsage(text, NOW)
    expect(usage?.meters).toEqual([
      { kind: 'session', label: null, percent: 2, resetsAt: Date.UTC(2026, 10, 17, 6, 59) },
      { kind: 'week', label: 'all models', percent: 0, resetsAt: Date.UTC(2026, 10, 22, 18, 59) },
      { kind: 'week', label: 'Fable', percent: 0, resetsAt: Date.UTC(2026, 10, 22, 19, 0) }
    ])
  })

  it('知らない行は無視し、1行も読めなければ null', () => {
    expect(parsePlanUsage('You are using an API key\nsomething else', NOW)).toBeNull()
    expect(parsePlanUsage('', NOW)).toBeNull()
  })

  it('ユーザーの環境で得た出力（12月）', () => {
    const text = [
      'Current session: 2% used · resets Dec 15, 9:29am (UTC)',
      'Current week (all models): 2% used · resets Dec 20, 6:59pm (UTC)',
      'Current week (Fable): 0% used · resets Dec 20, 7pm (UTC)'
    ].join('\n')
    expect(parsePlanUsage(text, Date.UTC(2026, 11, 15, 3, 0))?.meters).toEqual([
      { kind: 'session', label: null, percent: 2, resetsAt: Date.UTC(2026, 11, 15, 9, 29) },
      { kind: 'week', label: 'all models', percent: 2, resetsAt: Date.UTC(2026, 11, 20, 18, 59) },
      { kind: 'week', label: 'Fable', percent: 0, resetsAt: Date.UTC(2026, 11, 20, 19, 0) }
    ])
  })

  it('後ろに続く使用量の内訳（% を含む行）は読まない', () => {
    const text = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      'Current session: 5% used · resets Dec 15, 10:30am (UTC)',
      'Current week (all models): 0% used · resets Dec 21, 10am (UTC)',
      '',
      "What's contributing to your limits usage?",
      'Approximate, based on local sessions on this machine — does not include other devices or claude.ai. Behaviors are independent characteristics, not a breakdown.',
      '',
      'Last 7d · 189 requests · 4 sessions',
      '  58% of your usage was at >150k context',
      '  Top skills: /release 3%'
    ].join('\n')
    expect(parsePlanUsage(text, Date.UTC(2026, 11, 15, 5, 40))?.meters).toEqual([
      { kind: 'session', label: null, percent: 5, resetsAt: Date.UTC(2026, 11, 15, 10, 30) },
      { kind: 'week', label: 'all models', percent: 0, resetsAt: Date.UTC(2026, 11, 21, 10, 0) }
    ])
  })

  it('ANSI エスケープシーケンスを取り除いて読む', () => {
    const text = [
      '\x1b[1mCurrent session\x1b[22m: \x1b[33m2%\x1b[39m used · resets Nov 17, 6:59am (UTC)\x1b[0m',
      '\x1b]8;;https://example.com\x07Current week (all models)\x1b]8;;\x07: 5% used'
    ].join('\r')
    expect(parsePlanUsage(text, NOW)?.meters).toEqual([
      { kind: 'session', label: null, percent: 2, resetsAt: Date.UTC(2026, 10, 17, 6, 59) },
      { kind: 'week', label: 'all models', percent: 5, resetsAt: null }
    ])
  })

  it('区切り文字・後ろに続く文言・空白の揺れを許す', () => {
    const text = [
      'Current session : 12.5 % used - resets Nov 17 at 6:59am (UTC) (in 3h)',
      'Current week (Sonnet only): 40% used • resets Nov 22, 7pm (UTC).',
      'Current week (all models): 3% used (resets Nov 22, 7pm)'
    ].join('\n')
    expect(parsePlanUsage(text, NOW)?.meters).toEqual([
      { kind: 'session', label: null, percent: 12.5, resetsAt: Date.UTC(2026, 10, 17, 6, 59) },
      { kind: 'week', label: 'Sonnet only', percent: 40, resetsAt: Date.UTC(2026, 10, 22, 19, 0) },
      { kind: 'week', label: 'all models', percent: 3, resetsAt: Date.UTC(2026, 10, 22, 19, 0) }
    ])
  })

  it('最も高い使用率', () => {
    const usage = parsePlanUsage('Current session: 61% used · resets Oct 29, 7:30pm (UTC)\nCurrent week (all models): 4% used', NOW)
    expect(highestPercent(usage!)).toBe(61)
  })
})

describe('parseResets', () => {
  it('12時台の am/pm', () => {
    expect(parseResets('Nov 22, 12am (UTC)', NOW)).toBe(Date.UTC(2026, 10, 22, 0, 0))
    expect(parseResets('Nov 22, 12:30pm (UTC)', NOW)).toBe(Date.UTC(2026, 10, 22, 12, 30))
  })

  it('年をまたぐときは翌年にする', () => {
    const dec = Date.UTC(2026, 11, 30, 0, 0)
    expect(parseResets('Jan 3, 10am (UTC)', dec)).toBe(Date.UTC(2027, 0, 3, 10, 0))
  })

  it('少し過去のリセット日時はその年のまま', () => {
    expect(parseResets('Nov 16, 10am (UTC)', NOW)).toBe(Date.UTC(2026, 10, 16, 10, 0))
  })

  it('IANA のタイムゾーンを読む', () => {
    expect(parseResets('Nov 22, 7pm (Asia/Tokyo)', NOW)).toBe(Date.UTC(2026, 10, 22, 10, 0))
  })

  it('日付が無ければ now 以降で最も近いその時刻', () => {
    expect(parseResets('9:29am (UTC)', NOW)).toBe(Date.UTC(2026, 10, 17, 9, 29))
    expect(parseResets('2am (UTC)', NOW)).toBe(Date.UTC(2026, 10, 18, 2, 0))
    expect(parseResets('9am (Asia/Tokyo)', NOW)).toBe(Date.UTC(2026, 10, 18, 0, 0))
    expect(parseResets('11pm (Asia/Tokyo)', NOW)).toBe(Date.UTC(2026, 10, 17, 14, 0))
  })

  it('読めない形式・知らないタイムゾーンは null', () => {
    expect(parseResets('next week', NOW)).toBeNull()
    expect(parseResets('Nov 22, 7pm (Nowhere/Land)', NOW)).toBeNull()
  })
})
