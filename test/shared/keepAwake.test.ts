import { describe, expect, it } from 'vitest'
import { isKeepAwakeChoice, isLaterDay, keepAwakeUntil } from '../../src/shared/keepAwake'

describe('keepAwakeUntil', () => {
  it('分を足した時刻を返す', () => {
    const now = new Date(2026, 11, 15, 10, 0).getTime()
    expect(keepAwakeUntil(30, now)).toBe(new Date(2026, 11, 15, 10, 30).getTime())
    expect(keepAwakeUntil(360, now)).toBe(new Date(2026, 11, 15, 16, 0).getTime())
  })

  it('OFF にするまでは null', () => {
    expect(keepAwakeUntil('untilOff', Date.now())).toBeNull()
  })
})

describe('isLaterDay', () => {
  it('同じ日なら false', () => {
    expect(isLaterDay(new Date(2026, 11, 15, 23, 59).getTime(), new Date(2026, 11, 15, 18, 0).getTime())).toBe(false)
  })

  it('日付をまたげば true（月末・年末も）', () => {
    expect(isLaterDay(new Date(2026, 11, 16, 0, 30).getTime(), new Date(2026, 11, 15, 22, 0).getTime())).toBe(true)
    expect(isLaterDay(new Date(2026, 11, 1, 2, 0).getTime(), new Date(2026, 10, 30, 23, 0).getTime())).toBe(true)
    expect(isLaterDay(new Date(2027, 0, 1, 2, 0).getTime(), new Date(2026, 11, 31, 23, 0).getTime())).toBe(true)
  })
})

describe('isKeepAwakeChoice', () => {
  it('選択肢だけを受け付ける', () => {
    expect(isKeepAwakeChoice(30)).toBe(true)
    expect(isKeepAwakeChoice('untilOff')).toBe(true)
    expect(isKeepAwakeChoice(45)).toBe(false)
    expect(isKeepAwakeChoice('30')).toBe(false)
    expect(isKeepAwakeChoice(null)).toBe(false)
  })
})
