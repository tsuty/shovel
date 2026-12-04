import { useCallback, useEffect, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { onTurnEnd } from '../turnEnd'

/** ウィンドウにフォーカスがある間、承認待ちを取り直す間隔。 */
const POLL_INTERVAL_MS = 15 * 1000

/**
 * バッジで数える承認待ちの件数（無視した宛先と DNS の問い合わせは数えない）。
 * 取り直すきっかけは、表示したとき・ウィンドウのフォーカス・ターン終了・フォーカス中の定期取得・`reload` の呼び出し。
 * `sbx policy approval` の無い sbx だと分かったら取り直さない。
 */
export function usePendingApprovalCount(projectId: string | null): { count: number; reload: () => void } {
  const [count, setCount] = useState(0)
  const unsupportedRef = useRef(false)
  const inFlightRef = useRef(false)

  const reload = useCallback(() => {
    if (!projectId || unsupportedRef.current || inFlightRef.current) return
    inFlightRef.current = true
    window.shovel.projects
      .pendingApprovals(projectId)
      .then((result) => {
        if (!result.supported) unsupportedRef.current = true
        setCount(result.approvals.filter((a) => !a.ignored && !a.dnsLookup).length)
      })
      .catch((err: unknown) => console.warn('[network] pendingApprovals failed', err))
      .finally(() => {
        inFlightRef.current = false
      })
  }, [projectId])

  useEffect(() => {
    unsupportedRef.current = false
    setCount(0)
    reload()
    const onFocus = (): void => reload()
    window.addEventListener('focus', onFocus)
    const offTurnEnd = onTurnEnd(reload)
    const timer = setInterval(() => {
      if (document.hasFocus()) reload()
    }, POLL_INTERVAL_MS)
    return () => {
      window.removeEventListener('focus', onFocus)
      offTurnEnd()
      clearInterval(timer)
    }
  }, [reload])

  return { count, reload }
}

/** Header に置く、承認待ちの通信の件数バッジ。0 件なら何も出さない。 */
export function NetworkApprovalBadge({ count, onClick }: { count: number; onClick: () => void }): React.JSX.Element | null {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <button
      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-amber-600 hover:bg-accent dark:text-amber-400"
      onClick={onClick}
      title={t('header.pendingApprovals', { count })}
    >
      <ShieldAlert size={14} />
      {count}
    </button>
  )
}
