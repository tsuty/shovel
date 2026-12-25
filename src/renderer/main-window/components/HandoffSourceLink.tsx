import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import type { HandoffSource } from '@shared/types/session'

/** 引き継ぎ元の記録を開くリンク。 */
export function HandoffSourceLink({
  source,
  onOpen
}: {
  source: HandoffSource
  onOpen?: (source: HandoffSource) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const title = source.title || t('history.untitled')
  return (
    <button
      className="flex min-w-0 items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
      title={t('handoff.sourceTip', { title })}
      onClick={() => onOpen?.(source)}
    >
      <History size={12} className="shrink-0" />
      <span className="truncate">{t('handoff.source', { title })}</span>
    </button>
  )
}
