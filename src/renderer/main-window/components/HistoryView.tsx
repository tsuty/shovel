import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { canHandOff } from '@shared/handoff'
import type { HandoffSource, ReadOnlyRecordKind, SessionSnapshot } from '@shared/types/session'
import type { DiffLayout } from '@shared/types/settings'
import { isRestoreUnsupportedMessage } from '@shared/restoreMarker'
import { snapshotEntriesToEvents } from '@shared/snapshotEvents'
import { Button } from '../../shared/components/ui/button'
import { isAuthRequiredMessage } from '@shared/authMarker'
import { friendlyErrorMessage, needsAdapterReinstall, needsSbxLogin } from '../../shared/friendlyError'
import { initialTranscriptState, transcriptReducer } from '@shared/transcriptState'
import { Transcript } from './Transcript'
import { HandoffSourceLink } from './HandoffSourceLink'
import { TAB_TOOLBAR_CLASS } from '../tabToolbar'
import { cn } from '../../shared/lib/utils'

export type ReadOnlyKind = ReadOnlyRecordKind

const BAR_LABEL_KEY: Record<ReadOnlyKind, string> = {
  backup: 'history.backupBar',
  deleted: 'history.deletedBar',
  deletedBackup: 'history.deletedBackupBar'
}

/**
 * 過去セッションのスナップショットを表示する。「再開」でライブのタブに切り替えられる。
 *
 * `readOnlyKind` を渡すと、バックアップ／削除済み／削除したバックアップの記録を開く Read Only タブになる。
 * 「再開」「新規開始」を隠し、上部バーの文言を種別に応じて切り替える。
 */
export function HistoryView({
  snapshot,
  readOnlyKind,
  recordTimestamp,
  agentOnly,
  onResume,
  onAuthRequired,
  onStartNew,
  onHandOff,
  onOpenHandoffSource,
  onOpenFile,
  diffLayout
}: {
  snapshot: SessionSnapshot
  readOnlyKind?: ReadOnlyKind
  /** `readOnlyKind` のとき上部バーに出す日時（退避・削除した時刻。削除したバックアップは退避した時刻）。 */
  recordTimestamp?: number
  /** ローカル記録が無く `session/list` にだけある行。中身の代わりに説明を出す。 */
  agentOnly?: boolean
  onResume: () => Promise<void>
  /** 再開の前の確認で未ログインと分かったとき。認証画面でログインを確かめられたら `retry` を呼ぶ。 */
  onAuthRequired: (retry: () => void) => void
  onStartNew: () => void
  /** この記録を引き継いで新しいチャットを始める。 */
  onHandOff: () => Promise<void>
  onOpenHandoffSource: (source: HandoffSource) => void
  onOpenFile: (relPath: string) => void
  diffLayout?: DiffLayout
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  // ライブのタブと同じ Transcript で描く。
  const state = useMemo(
    () =>
      snapshotEntriesToEvents(snapshot.entries).reduce(
        transcriptReducer,
        initialTranscriptState
      ),
    [snapshot.entries]
  )
  const [resuming, setResuming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSbxLogin, setShowSbxLogin] = useState(false)
  const [showReinstall, setShowReinstall] = useState(false)
  const [resumeFailed, setResumeFailed] = useState(false)
  const [reinstalling, setReinstalling] = useState(false)

  async function resume(): Promise<void> {
    setResuming(true)
    setError(null)
    setResumeFailed(false)
    setShowSbxLogin(false)
    setShowReinstall(false)
    try {
      await onResume()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isAuthRequiredMessage(message)) {
        onAuthRequired(() => void resume())
        return
      }
      setResumeFailed(true)
      setShowSbxLogin(needsSbxLogin(message))
      setShowReinstall(needsAdapterReinstall(message))
      setError(isRestoreUnsupportedMessage(message) ? t('history.resumeUnsupported') : friendlyErrorMessage(message, t))
    } finally {
      setResuming(false)
    }
  }

  const [handingOff, setHandingOff] = useState(false)
  async function handOff(): Promise<void> {
    setHandingOff(true)
    setError(null)
    setShowSbxLogin(false)
    setShowReinstall(false)
    setResumeFailed(false)
    try {
      await onHandOff()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setHandingOff(false)
    }
  }

  const source = snapshot.continuedFrom
  const sourceLink = source && <HandoffSourceLink source={source} onOpen={onOpenHandoffSource} />
  const handOffButton = !agentOnly && canHandOff(snapshot.entries) && (
    <Button
      size="sm"
      variant="outline"
      className="min-w-0 shrink"
      disabled={handingOff || resuming || reinstalling}
      title={t('handoff.startTip')}
      onClick={() => void handOff()}
    >
      <span className="truncate">{t('handoff.start')}</span>
    </Button>
  )

  /** ACP アダプタを消してから、再開をやり直す。 */
  async function reinstallAndResume(): Promise<void> {
    setReinstalling(true)
    try {
      await window.shovel.agents.reinstallAdapter(snapshot.projectId)
    } catch (err) {
      setError(friendlyErrorMessage(err instanceof Error ? err.message : String(err), t))
      return
    } finally {
      setReinstalling(false)
    }
    await resume()
  }

  return (
    <div className="flex h-full flex-col">
      {readOnlyKind ? (
        <div className={cn(TAB_TOOLBAR_CLASS, 'justify-between gap-2 bg-muted/30 px-3 text-xs text-muted-foreground')}>
          <div className="flex min-w-0 shrink-[100] items-center gap-2">
            <span className="truncate">
              {t(BAR_LABEL_KEY[readOnlyKind], {
                date: new Date(recordTimestamp ?? snapshot.savedAt).toLocaleString(i18n.language)
              })}
            </span>
            {sourceLink}
          </div>
          <div className="flex min-w-0 gap-2">{handOffButton}</div>
        </div>
      ) : (
        <div className={cn(TAB_TOOLBAR_CLASS, 'justify-between gap-2 bg-muted/30 px-3 text-xs text-muted-foreground')}>
          <div className="flex min-w-0 shrink-[100] items-center gap-2">
            <span className="truncate">{t(agentOnly ? 'history.agentOnlyNotice' : 'history.readOnlyNotice')}</span>
            {sourceLink}
          </div>
          <div className="flex min-w-0 gap-2">
            <Button
              size="sm"
              className="min-w-0 shrink"
              disabled={resuming || reinstalling || !snapshot.acpSessionId}
              title={t('history.resume')}
              onClick={() => void resume()}
            >
              <span className="truncate">{resuming ? t('history.resuming') : t('history.resume')}</span>
            </Button>
            {handOffButton}
            <Button
              size="sm"
              variant="outline"
              className="min-w-0 shrink"
              title={t('history.startNew')}
              onClick={onStartNew}
            >
              <span className="truncate">{t('history.startNew')}</span>
            </Button>
          </div>
        </div>
      )}
      {error && (
        <div className="border-b border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <div className="whitespace-pre-wrap break-words">{error}</div>
          {resumeFailed && handOffButton && <div className="mt-1">{t('handoff.afterResumeFailed')}</div>}
          {showSbxLogin && (
            <button
              className="mt-2 font-medium hover:underline"
              onClick={() => void window.shovel.projects.openSbxLogin()}
            >
              {t('errors.sandboxUnreachable.signIn')}
            </button>
          )}
          {showReinstall && (
            <button
              className="mt-2 font-medium hover:underline disabled:opacity-50"
              disabled={reinstalling}
              onClick={() => void reinstallAndResume()}
            >
              {t(reinstalling ? 'errors.adapter.reinstalling' : 'errors.adapter.reinstall')}
            </button>
          )}
        </div>
      )}
      {snapshot.entries.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {t(agentOnly ? 'history.agentOnlyEmpty' : 'history.empty')}
        </p>
      ) : (
        <Transcript
          state={state}
          onPermission={() => {}}
          onElicitation={() => {}}
          onOpenFile={onOpenFile}
          diffLayout={diffLayout}
        />
      )}
    </div>
  )
}
