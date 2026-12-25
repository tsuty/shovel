import { useEffect, useReducer, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SessionMeta } from '@shared/types/session'
import type { DiffLayout } from '@shared/types/settings'
import type { AttachmentChip } from '@shared/types/transcript'
import type { DraftInsertion } from '@shared/chatDraft'
import type { HandoffSource } from '@shared/types/session'
import { HandoffSourceLink } from './HandoffSourceLink'
import { isAuthRequiredMessage } from '@shared/authMarker'
import { initialTranscriptState, transcriptReducer } from '@shared/transcriptState'
import { flushAllEditors } from '../editorRegistry'
import { notifyTurnEnd } from '../turnEnd'
import { registerAttachHandler, registerFocusHandler, registerInsertHandler } from '../attachmentRegistry'
import { subscribeSessionEvents } from '../sessionEvents'
import { LiveThoughtArea, Transcript } from './Transcript'
import { Composer } from './Composer'
import { TAB_TOOLBAR_CLASS } from '../tabToolbar'

function chipFromRelPath(relPath: string): AttachmentChip {
  return { key: relPath, label: relPath.split('/').pop() ?? relPath, path: relPath }
}

export function SessionView({
  sessionId,
  initialMeta,
  initialAttachments = [],
  initialDraft,
  continuedFrom,
  onOpenHandoffSource,
  onOpenFile,
  onStatusChange,
  onRefreshed,
  onTitleChange,
  onAuthRequired,
  sendKey,
  diffLayout
}: {
  sendKey?: 'enter' | 'modEnter'
  diffLayout?: DiffLayout
  sessionId: string
  initialMeta: SessionMeta
  initialAttachments?: string[]
  /** 入力欄に最初から入れておく文章。 */
  initialDraft?: string
  /** 別の記録を引き継いで始めたチャットなら、その記録。 */
  continuedFrom?: HandoffSource
  onOpenHandoffSource?: (source: HandoffSource) => void
  onOpenFile: (relPath: string) => void
  /** 背景タブの通知状態。TabBar が非アクティブなタブに反映する。 */
  onStatusChange?: (status: { sending: boolean; awaitingUser: boolean }) => void
  /** ↻ の完了。新しい会話の書き込み先スナップショット id を渡す。 */
  onRefreshed?: (snapshotId: string) => void
  /** エージェントがセッションにタイトルを付けた。 */
  onTitleChange?: (title: string) => void
  /** ターンがエージェントの認証エラーで失敗した。認証画面を出す。 */
  onAuthRequired?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [state, dispatch] = useReducer(transcriptReducer, initialTranscriptState)
  const [meta, setMeta] = useState(initialMeta)
  const [sending, setSending] = useState(false)
  /** ターンの外でエージェントが作業している。 */
  const [workingAfterTurn, setWorkingAfterTurn] = useState(false)
  /** main でターンが動いている（スマートフォンから送ったターンも含む）。 */
  const [turnRunning, setTurnRunning] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [attachments, setAttachments] = useState<AttachmentChip[]>(() => initialAttachments.map(chipFromRelPath))

  // 購読し直さずに最新のコールバックを呼ぶ。
  const onTitleChangeRef = useRef(onTitleChange)
  onTitleChangeRef.current = onTitleChange

  useEffect(() => {
    return subscribeSessionEvents(sessionId, (event) => {
      if (event.type === 'sessionMeta') {
        const { modes, currentModeId, configOptions, usage, commands } = event
        setMeta((prev) => ({ ...prev, modes, currentModeId, configOptions, usage, commands }))
        return
      }
      if (event.type === 'title') {
        onTitleChangeRef.current?.(event.title)
        return
      }
      if (event.type === 'turnRunning') {
        setTurnRunning(event.running)
        // スマートフォンから送ったターンでも、書かれたファイルを読み直させる。
        if (!event.running) notifyTurnEnd()
        return
      }
      if (event.type === 'afterTurn') {
        setWorkingAfterTurn(event.active)
        // ターン後の作業で書かれたファイルを読み直させる。
        if (!event.active) notifyTurnEnd()
        return
      }
      dispatch(event)
    })
  }, [sessionId])

  // ファイラーの「コンテキストに追加」やブラウザのスクリーンショットを、このセッションの添付チップへ反映する。
  useEffect(() => {
    return registerAttachHandler(sessionId, (relPath) => {
      setAttachments((prev) => (prev.some((c) => c.path === relPath) ? prev : [...prev, chipFromRelPath(relPath)]))
    })
  }, [sessionId])

  /** 最初の下書きと、ブラウザの右クリックから入力欄へ足す文字。`nonce` で同じ文字の繰り返しも区別する。 */
  const [insertRequest, setInsertRequest] = useState<{ insertion: DraftInsertion; nonce: number } | null>(() =>
    initialDraft ? { insertion: { text: initialDraft, mode: 'block' }, nonce: 1 } : null
  )
  useEffect(() => {
    return registerInsertHandler(sessionId, (insertion) =>
      setInsertRequest((prev) => ({ insertion, nonce: (prev?.nonce ?? 0) + 1 }))
    )
  }, [sessionId])

  /** 入力欄にフォーカスを移す要求。値が変わるたびに移す。 */
  const [focusRequest, setFocusRequest] = useState(0)
  useEffect(() => registerFocusHandler(sessionId, () => setFocusRequest((n) => n + 1)), [sessionId])

  /** 承認カードか質問に答えるのを待っているか。 */
  const awaitingUser =
    Object.values(state.permissions).some((p) => p.status === 'pending') ||
    Object.values(state.elicitations).some((e) => e.status === 'pending')
  const busy = sending || turnRunning
  const working = busy || workingAfterTurn
  // 作業中か・回答待ちかの変化を親（TabBar）へ伝える。
  useEffect(() => {
    onStatusChange?.({ sending: working, awaitingUser })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, awaitingUser])

  async function send(text: string): Promise<void> {
    // 未保存の Markdown 編集をディスクへ書き出してから送信する。
    setSending(true)
    try {
      await flushAllEditors()
      await window.shovel.session.prompt(
        sessionId,
        text,
        attachments.map((c) => c.path)
      )
      setAttachments([])
    } catch (err) {
      // 失敗の理由はトランスクリプトに1行で出る。認証エラーなら認証画面も出す。
      const message = err instanceof Error ? err.message : String(err)
      if (isAuthRequiredMessage(message)) onAuthRequired?.()
      else console.error(err)
    } finally {
      setSending(false)
      // 中断・失敗でも途中までの編集は残りうるので、成否に関わらず読み直させる。
      notifyTurnEnd()
    }
  }

  async function stop(): Promise<void> {
    await window.shovel.session.cancel(sessionId)
  }

  async function refresh(): Promise<void> {
    setRefreshing(true)
    try {
      onRefreshed?.(await window.shovel.session.refresh(sessionId))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className={TAB_TOOLBAR_CLASS}>
        <button
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
          title={t('mainWindow.refreshTab')}
          disabled={busy || refreshing}
          onClick={() => void refresh()}
        >
          <RotateCw size={13} className={refreshing ? 'animate-spin' : undefined} />
        </button>
        {continuedFrom && <HandoffSourceLink source={continuedFrom} onOpen={onOpenHandoffSource} />}
      </div>
      <Transcript
        state={state}
        onPermission={(permissionId, optionId) =>
          void window.shovel.session.dispatch({ type: 'permission', sessionId, id: permissionId, optionId })
        }
        onElicitation={(elicitationId, reply) =>
          void window.shovel.session.dispatch({ type: 'elicitation', sessionId, id: elicitationId, reply })
        }
        onOpenFile={onOpenFile}
        diffLayout={diffLayout}
      />
      {state.liveThought && <LiveThoughtArea markdown={state.liveThought.markdown} />}
      <Composer
        sendKey={sendKey}
        meta={meta}
        sending={busy}
        attachments={attachments}
        insertRequest={insertRequest}
        focusRequest={focusRequest}
        onRemoveAttachment={(key) => setAttachments((prev) => prev.filter((c) => c.key !== key))}
        onSend={(text) => void send(text)}
        onStop={() => void stop()}
        onSetMode={(modeId) => void window.shovel.session.setMode(sessionId, modeId)}
        onSetConfigOption={(configId, value) =>
          void window.shovel.session.setConfigOption(sessionId, configId, value)
        }
        onOpenFile={onOpenFile}
      />
    </div>
  )
}
