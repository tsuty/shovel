/** プランの使用率（Claude Code の `/usage` の出力）の型と、その出力のパース。 */

/** 使用率の1項目（`Current session` / `Current week (…)` の1行）。 */
export interface PlanUsageMeter {
  kind: 'session' | 'week'
  /** `Current week (all models)` の `all models` など、括弧の中。session では null。 */
  label: string | null
  /** 使用率（%）。 */
  percent: number
  /** リセット日時（epoch ms）。出力に無いか、読めなければ null。 */
  resetsAt: number | null
}

export interface PlanUsage {
  meters: PlanUsageMeter[]
}

/**
 * 直近の取得の失敗理由。
 * - `noRunningSandbox`: 使用率を取得できるエージェントの、実行中のサンドボックスが無い
 * - `unreadable`: コマンドは動いたが、出力から使用率を読めなかった（API キー利用・出力形式の変更など）
 * - `failed`: コマンドが失敗した・時間切れになった
 */
export type PlanUsageError = 'noRunningSandbox' | 'unreadable' | 'failed'

/** main が全ウィンドウへ配る、プランの使用率の状態。 */
export interface PlanUsageState {
  /** 取得中か。 */
  loading: boolean
  /** 最後に取得できた値。 */
  usage: PlanUsage | null
  /** `usage` を取得した時刻（epoch ms）。 */
  fetchedAt: number | null
  /** 直近の取得の失敗理由。成功したら null。 */
  error: PlanUsageError | null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** 年を補ったリセット日時が、この日数より過去なら翌年とみなす。 */
const PAST_TOLERANCE_MS = 30 * 24 * 60 * 60 * 1000

/** 色付けなどの ANSI エスケープシーケンス（CSI・OSC）。 */
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g
/** `Current session: N% used` の後ろは区切り文字を問わず、`resets …` だけを拾う。 */
const SESSION_LINE = /^\s*Current session\s*:\s*(\d+(?:\.\d+)?)\s*%\s*used\b(.*)$/i
const WEEK_LINE = /^\s*Current week\s*\(([^)]+)\)\s*:\s*(\d+(?:\.\d+)?)\s*%\s*used\b(.*)$/i
/** `used` より後ろの `resets …`。 */
const RESETS_PART = /\bresets\s+(.+)$/i
/**
 * `Nov 22, 7pm (UTC)` / `Oct 29, 7:30pm (UTC)` / `Dec 15 at 9:29am (UTC)` / 日付なしの `9:29am (UTC)`。
 * 後ろに続く文字は無視する。
 */
const RESETS =
  /^(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b\s*(?:\(([^)]+)\))?/i

const DAY_MS = 24 * 60 * 60 * 1000

/** `/usage` の出力から使用率を読む。1行も読めなければ null。 */
export function parsePlanUsage(text: string, now: number = Date.now()): PlanUsage | null {
  const meters: PlanUsageMeter[] = []
  for (const line of text.replace(ANSI, '').split(/\r\n|\n|\r/)) {
    const session = SESSION_LINE.exec(line)
    if (session) {
      meters.push({ kind: 'session', label: null, percent: Number(session[1]), resetsAt: resetsOf(session[2]!, now) })
      continue
    }
    const week = WEEK_LINE.exec(line)
    if (week) {
      meters.push({
        kind: 'week',
        label: week[1]!.trim(),
        percent: Number(week[2]),
        resetsAt: resetsOf(week[3]!, now)
      })
    }
  }
  return meters.length > 0 ? { meters } : null
}

/** `used` より後ろの文字列からリセット日時を読む。無いか読めなければ null。 */
function resetsOf(rest: string, now: number): number | null {
  const m = RESETS_PART.exec(rest)
  return m ? parseResets(m[1]!, now) : null
}

/**
 * リセット日時の文字列を epoch ms にする。読めなければ null。
 * 日付があれば年を `now` から補い、日付が無ければ `now` 以降で最も近いその時刻にする。
 */
export function parseResets(text: string, now: number): number | null {
  const m = RESETS.exec(text.trim())
  if (!m) return null
  let hour = Number(m[3]) % 12
  if (m[5]!.toLowerCase() === 'pm') hour += 12
  const minute = m[4] ? Number(m[4]) : 0
  const timeZone = m[6]?.trim() ?? 'UTC'
  if (m[1] === undefined) return nextTimeOfDay(hour, minute, timeZone, now)
  const month = MONTHS.indexOf(m[1].toLowerCase())
  if (month < 0) return null
  const day = Number(m[2])
  const year = new Date(now).getUTCFullYear()
  for (const y of [year, year + 1]) {
    const at = zonedTimeToEpoch(y, month, day, hour, minute, timeZone)
    if (at === null) return null
    if (at >= now - PAST_TOLERANCE_MS) return at
  }
  return null
}

/** タイムゾーン `timeZone` で、`now` 以降で最も近い `hour:minute`。知らないタイムゾーンなら null。 */
function nextTimeOfDay(hour: number, minute: number, timeZone: string, now: number): number | null {
  const today = zonedDateOf(now, timeZone)
  if (!today) return null
  for (let offset = -1; offset <= 1; offset++) {
    const date = new Date(Date.UTC(today.year, today.month, today.day) + offset * DAY_MS)
    const at = zonedTimeToEpoch(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute, timeZone)
    if (at === null) return null
    if (at >= now) return at
  }
  return null
}

/** `epoch` の、タイムゾーン `timeZone` での日付（月は 0 始まり）。知らないタイムゾーンなら null。 */
function zonedDateOf(epoch: number, timeZone: string): { year: number; month: number; day: number } | null {
  if (/^(utc|gmt|z)$/i.test(timeZone)) {
    const d = new Date(epoch)
    return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() }
  }
  try {
    const shifted = new Date(epoch + offsetOf(epoch, timeZone))
    return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate() }
  } catch {
    return null
  }
}

/** タイムゾーン `timeZone` での壁時計の時刻を epoch ms にする。知らないタイムゾーンなら null。 */
function zonedTimeToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number | null {
  const wall = Date.UTC(year, month, day, hour, minute)
  if (/^(utc|gmt|z)$/i.test(timeZone)) return wall
  try {
    const first = wall - offsetOf(wall, timeZone)
    return wall - offsetOf(first, timeZone)
  } catch {
    return null
  }
}

/** その時刻での、タイムゾーンの UTC からのずれ（ms）。 */
function offsetOf(epoch: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric'
  }).formatToParts(new Date(epoch))
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return asUtc - Math.floor(epoch / 60000) * 60000
}

/** 項目のうち、最も高い使用率。項目が無ければ null。 */
export function highestPercent(usage: PlanUsage): number | null {
  if (usage.meters.length === 0) return null
  return Math.max(...usage.meters.map((m) => m.percent))
}
