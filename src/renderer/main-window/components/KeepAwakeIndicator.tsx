import { useEffect, useState } from 'react'
import { Check, Coffee } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  isLaterDay,
  KEEP_AWAKE_DURATIONS_MIN,
  KEEP_AWAKE_INITIAL_STATE,
  type KeepAwakeChoice,
  type KeepAwakeState
} from '@shared/keepAwake'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../shared/components/ui/dropdown-menu'
import { InfoTip } from '../../shared/components/InfoTip'

function useKeepAwakeState(): KeepAwakeState {
  const [state, setState] = useState<KeepAwakeState>(KEEP_AWAKE_INITIAL_STATE)
  useEffect(() => {
    window.shovel.keepAwake
      .get()
      .then(setState)
      .catch((err: unknown) => console.warn('[keepAwake] get failed', err))
    return window.shovel.keepAwake.onChanged(setState)
  }, [])
  return state
}

function choiceLabel(choice: KeepAwakeChoice, t: TFunction): string {
  if (choice === 'untilOff') return t('keepAwake.untilOff')
  return choice < 60 ? t('keepAwake.minutes', { count: choice }) : t('keepAwake.hours', { count: choice / 60 })
}

/** Header に置く、スリープ防止のアイコン。クリックで手動 ON の時間を選ぶメニューを出す。 */
export function KeepAwakeIndicator(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const state = useKeepAwakeState()
  const [now, setNow] = useState(() => Date.now())
  const until = state.manual?.until ?? null

  // 「明日」の表示を日付の変わり目に合わせて切り替えるため、期限があるときだけ時刻を進める。
  useEffect(() => {
    if (until === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60 * 1000)
    return () => clearInterval(timer)
  }, [until])

  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' })
  const tomorrow = until !== null && isLaterDay(until, now)
  const at = until === null ? '' : time.format(until)
  const untilText = until === null ? null : t(tomorrow ? 'keepAwake.untilTomorrow' : 'keepAwake.until', { at })

  const status = state.manual
    ? until === null
      ? t('keepAwake.statusUntilOff')
      : t(tomorrow ? 'keepAwake.statusUntilTomorrow' : 'keepAwake.statusUntil', { at })
    : state.auto
      ? t('keepAwake.statusAuto')
      : t('keepAwake.statusOff')
  const badge = state.manual ? (untilText ?? t('keepAwake.badgeUntilOff')) : null

  const choices: KeepAwakeChoice[] = [...KEEP_AWAKE_DURATIONS_MIN, 'untilOff']

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className={`flex items-center gap-1 rounded px-1 py-0.5 text-xs tabular-nums hover:bg-accent ${
            state.active ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
          }`}
          title={`${t('keepAwake.title')}: ${status}`}
          aria-label={t('keepAwake.title')}
        >
          <Coffee size={14} />
          {badge && <span>{badge}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-1.5">
          {t('keepAwake.title')}
          <InfoTip text={t('keepAwake.note')} />
        </DropdownMenuLabel>
        <div className="px-2 pb-1.5 text-xs text-muted-foreground">{status}</div>
        <DropdownMenuSeparator />
        {choices.map((choice) => (
          <DropdownMenuItem key={choice} onClick={() => void window.shovel.keepAwake.setManual(choice)}>
            <span className="mr-2 w-3.5 shrink-0">
              {choice === 'untilOff' && state.manual?.until === null && <Check size={14} />}
            </span>
            {choiceLabel(choice, t)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!state.manual}
          onClick={() => void window.shovel.keepAwake.setManual(null)}
        >
          <span className="mr-2 w-3.5 shrink-0" />
          {t('keepAwake.turnOff')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
