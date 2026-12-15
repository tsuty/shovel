/** スリープ防止の状態の型と、手動 ON の期限・表示の計算。 */

/** 手動 ON で選べる時間（分）。 */
export const KEEP_AWAKE_DURATIONS_MIN = [30, 60, 180, 360] as const

export type KeepAwakeDuration = (typeof KEEP_AWAKE_DURATIONS_MIN)[number]

/** 手動 ON の選び方。数値は分、`untilOff` は OFF にするまで。 */
export type KeepAwakeChoice = KeepAwakeDuration | 'untilOff'

/** main が全ウィンドウへ配る、スリープ防止の状態。 */
export interface KeepAwakeState {
  /** いまスリープを防いでいるか（手動・自動のどちらか）。 */
  active: boolean
  /** 手動 ON の状態。`null`: 手動 OFF。`until` が `null` なら OFF にするまで、数値なら期限（epoch ms）。 */
  manual: { until: number | null } | null
  /** チャットのターン（と後から再開した作業）のために防いでいるか。 */
  auto: boolean
}

export const KEEP_AWAKE_INITIAL_STATE: KeepAwakeState = { active: false, manual: null, auto: false }

export function isKeepAwakeChoice(value: unknown): value is KeepAwakeChoice {
  return value === 'untilOff' || (KEEP_AWAKE_DURATIONS_MIN as readonly unknown[]).includes(value)
}

/** 選んだ時間から、手動 ON の期限（epoch ms）。`untilOff` は `null`。 */
export function keepAwakeUntil(choice: KeepAwakeChoice, now: number): number | null {
  return choice === 'untilOff' ? null : now + choice * 60 * 1000
}

/** 期限がローカル時刻で `now` の翌日以降か（「明日 2:30 まで」と出すため）。 */
export function isLaterDay(until: number, now: number): boolean {
  const a = new Date(now)
  const b = new Date(until)
  return (
    b.getFullYear() > a.getFullYear() ||
    (b.getFullYear() === a.getFullYear() &&
      (b.getMonth() > a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() > a.getDate())))
  )
}
