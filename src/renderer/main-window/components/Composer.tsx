import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SessionCommand, SessionMeta, SessionUsage } from '@shared/types/session'
import type { AttachmentChip } from '@shared/types/transcript'
import { appendToDraft, type DraftInsertion } from '@shared/chatDraft'
import type { EditorView } from '@codemirror/view'
import { Eye, Pencil } from 'lucide-react'
import { Button } from '../../shared/components/ui/button'
import { Markdown } from '../../shared/components/Markdown'
import { isSendKey } from '../composerKeys'
import { createPromptEditor, focusPromptAtEnd, PROMPT_EDITOR_CLASS, setPromptText } from '../promptEditor'
import { cn } from '../../shared/lib/utils'

/** 入力欄の高さの上限（ウィンドウの高さに対する割合）。 */
const MAX_INPUT_HEIGHT_RATIO = 0.5
/** 入力欄の幅がこれより狭いと、プレビューの切り替えボタンをアイコンだけにする（エディタのツールバーと同じ）。 */
const COMPACT_WIDTH = 640

const compactNumberFormat =new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

/** トークン使用量の表示。usage_update を受け取ったときだけ表示する。 */
function formatUsage(usage: SessionUsage): string {
  const tokens = `${compactNumberFormat.format(usage.used)} / ${compactNumberFormat.format(usage.size)}`
  if (usage.costAmount === undefined) return tokens
  const cost = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: usage.costCurrency ?? 'USD',
    maximumFractionDigits: 2
  }).format(usage.costAmount)
  return `${tokens} · ${cost}`
}

export function Composer({
  meta,
  sending,
  attachments,
  insertRequest,
  focusRequest = 0,
  onRemoveAttachment,
  onSend,
  onStop,
  onSetMode,
  onSetConfigOption,
  onOpenFile,
  sendKey = 'enter'
}: {
  /** 送信キーの設定。`modEnter` は Cmd/Ctrl+Enter で送信し、Enter は改行。 */
  sendKey?: 'enter' | 'modEnter'
  meta: SessionMeta
  sending: boolean
  attachments: AttachmentChip[]
  /** 入力欄の今の内容の後ろに足す文字。`nonce` が変わるたびに足す。 */
  insertRequest?: { insertion: DraftInsertion; nonce: number } | null
  /** 入力欄にフォーカスを移す要求。値が変わるたびに、末尾にキャレットを置いてフォーカスする。 */
  focusRequest?: number
  onRemoveAttachment: (key: string) => void
  onSend: (text: string) => void
  onStop: () => void
  onSetMode: (modeId: string) => void
  onSetConfigOption: (configId: string, value: string | boolean) => void
  /** プレビューの中のプロジェクト内リンクを開く。 */
  onOpenFile: (relPath: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const isMac = window.shovel.platform === 'darwin'
  const [text, setText] = useState('')
  /** 入力欄（CodeMirror）の外枠。高さを持ち、プレビューも同じ高さで出す。 */
  const boxRef = useRef<HTMLDivElement>(null)
  const editorParentRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const [previewing, setPreviewing] = useState(false)
  /** ドラッグで決めた入力欄の高さ（px）。`null` は既定の 3 行。 */
  const [inputHeight, setInputHeight] = useState<number | null>(null)
  /** 既定（3 行）のときの入力欄の高さ。最初のドラッグ開始時に測り、下限に使う。 */
  const minInputHeightRef = useRef(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const [rootWidth, setRootWidth] = useState(0)
  const compact = rootWidth > 0 && rootWidth < COMPACT_WIDTH

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const observer = new ResizeObserver(() => setRootWidth(root.clientWidth))
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // テキスト全体が「/」+ 空白を含まない語のとき、スラッシュコマンドの候補を出す。
  const slashMatch = /^\/(\S*)$/.exec(text)
  const [dismissed, setDismissed] = useState(false)
  const [commandIndex, setCommandIndex] = useState(0)
  const filteredCommands =
    slashMatch && !dismissed && !previewing
      ? meta.commands.filter((c) => c.name.toLowerCase().startsWith(slashMatch[1]!.toLowerCase()))
      : []
  const showCommands = filteredCommands.length > 0

  useEffect(() => {
    setDismissed(false)
    setCommandIndex(0)
  }, [text])

  /** エディタのキー処理。エディタは一度しか作らないので、最新の状態を見るよう毎回差し替える。 */
  const editorKeyDownRef = useRef<(e: KeyboardEvent) => boolean>(() => false)
  editorKeyDownRef.current = (e) => {
    if (showCommands) {
      if (e.key === 'ArrowDown') {
        setCommandIndex((i) => Math.min(i + 1, filteredCommands.length - 1))
        return true
      }
      if (e.key === 'ArrowUp') {
        setCommandIndex((i) => Math.max(i - 1, 0))
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        applyCommand(filteredCommands[commandIndex]!)
        return true
      }
      if (e.key === 'Escape') {
        setDismissed(true)
        return true
      }
    }
    if (isSendKey(e, sendKey, isMac)) {
      submit()
      return true
    }
    return false
  }

  useEffect(() => {
    const parent = editorParentRef.current
    if (!parent) return
    const view = createPromptEditor({
      parent,
      placeholder: t('composer.placeholder'),
      onChange: setText,
      onKeyDown: (e) => editorKeyDownRef.current(e)
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // 文言は作るときの言語で固定する（入力中の内容を保つため、言語の切り替えでは作り直さない）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 編集に戻し、次の描画の後に入力欄の末尾へキャレットを置いてフォーカスする。 */
  function focusAtEnd(): void {
    setPreviewing(false)
    requestAnimationFrame(() => {
      const view = viewRef.current
      if (view) focusPromptAtEnd(view)
    })
  }

  function togglePreview(): void {
    if (previewing) {
      focusAtEnd()
      return
    }
    setPreviewing(true)
    requestAnimationFrame(() => previewRef.current?.focus())
  }

  useEffect(() => {
    if (!insertRequest) return
    const view = viewRef.current
    if (view) setPromptText(view, appendToDraft(view.state.doc.toString(), insertRequest.insertion))
    focusAtEnd()
  }, [insertRequest])

  useEffect(() => {
    if (focusRequest > 0) focusAtEnd()
  }, [focusRequest])

  function applyCommand(cmd: SessionCommand): void {
    const view = viewRef.current
    if (!view) return
    setPromptText(view, `/${cmd.name} `)
    setDismissed(false)
    view.focus()
  }

  function submit(): void {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    onSend(trimmed)
    const view = viewRef.current
    if (view) setPromptText(view, '')
    if (previewing) focusAtEnd()
  }

  // 上端のつまみを上へ引くと入力欄が高くなる。
  function startResize(e: React.PointerEvent): void {
    const box = boxRef.current
    if (!box) return
    e.preventDefault()
    if (inputHeight === null) minInputHeightRef.current = box.offsetHeight
    const startY = e.clientY
    const startHeight = box.offsetHeight

    function onMove(moveEvent: PointerEvent): void {
      const maxHeight = Math.max(minInputHeightRef.current, window.innerHeight * MAX_INPUT_HEIGHT_RATIO)
      const next = startHeight + (startY - moveEvent.clientY)
      setInputHeight(Math.min(maxHeight, Math.max(minInputHeightRef.current, next)))
    }
    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div ref={rootRef} className="relative border-t border-border p-3">
      <div
        className="absolute -top-1 left-0 z-10 h-2 w-full cursor-row-resize"
        title={t('composer.resizeHandle')}
        onPointerDown={startResize}
        onDoubleClick={() => setInputHeight(null)}
      />
      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {attachments.map((chip) => (
            <span
              key={chip.key}
              className="flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground"
              title={chip.path}
            >
              {chip.label}
              <button
                className="hover:text-foreground"
                onClick={() => onRemoveAttachment(chip.key)}
                aria-label={t('composer.removeAttachment')}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        {showCommands && (
          <div className="absolute bottom-full left-0 z-10 mb-1 max-h-48 w-full overflow-y-auto rounded-md border border-border bg-popover shadow-md">
            {filteredCommands.map((cmd, i) => (
              <button
                key={cmd.name}
                type="button"
                className={cn(
                  'flex w-full flex-col items-start px-2 py-1.5 text-left',
                  i === commandIndex && 'bg-accent'
                )}
                onMouseEnter={() => setCommandIndex(i)}
                // エディタからフォーカスを奪わない。
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyCommand(cmd)}
              >
                <span className="text-xs font-medium">
                  /{cmd.name}
                  {cmd.inputHint && <span className="ml-1 font-normal text-muted-foreground">{cmd.inputHint}</span>}
                </span>
                {cmd.description && <span className="text-xs text-muted-foreground">{cmd.description}</span>}
              </button>
            ))}
          </div>
        )}
        <div
          ref={boxRef}
          // 既定の高さは 3 行（text-sm の行の高さ × 3 ＋ 上下の余白 ＋ 枠線）。
          className="h-[calc(3.75rem+1rem+2px)] w-full rounded-md border border-input text-sm shadow-xs transition-colors focus-within:ring-1 focus-within:ring-ring"
          style={
            inputHeight === null ? undefined : { height: inputHeight, maxHeight: `${MAX_INPUT_HEIGHT_RATIO * 100}vh` }
          }
        >
          <div ref={editorParentRef} className={cn(PROMPT_EDITOR_CLASS, 'h-full', previewing && 'hidden')} />
          {previewing && (
            <div
              ref={previewRef}
              tabIndex={0}
              role="region"
              aria-label={t('composer.previewLabel')}
              className="h-full overflow-y-auto px-3 py-2 outline-hidden"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  focusAtEnd()
                  return
                }
                if (isSendKey(e, sendKey, isMac)) {
                  e.preventDefault()
                  submit()
                }
              }}
            >
              {text.trim() ? (
                <Markdown className="text-transcript" text={text} onOpenFileLink={onOpenFile} collapseCodeBlocks />
              ) : (
                <p className="text-muted-foreground">{t('composer.previewEmpty')}</p>
              )}
            </div>
          )}
        </div>
      </div>
      {/* 幅が狭いときは折り返し、長いラベルのセレクタは省略表示にする。 */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {/* configOptions に category "mode" があればそちらを使い、`modes` は出さない。 */}
        {meta.modes.length > 0 && !meta.configOptions.some((opt) => opt.category === 'mode') && (
          <select
            className="h-8 min-w-0 max-w-48 truncate rounded-md border border-input bg-transparent px-2 text-xs"
            value={meta.currentModeId ?? ''}
            onChange={(e) => onSetMode(e.target.value)}
          >
            {meta.modes.map((mode) => (
              <option key={mode.id} value={mode.id}>
                {mode.name}
              </option>
            ))}
          </select>
        )}
        {meta.configOptions.map((opt) =>
          opt.kind === 'select' ? (
            <select
              key={opt.configId}
              className="h-8 min-w-0 max-w-48 truncate rounded-md border border-input bg-transparent px-2 text-xs"
              value={opt.currentValue}
              onChange={(e) => onSetConfigOption(opt.configId, e.target.value)}
              title={opt.label}
            >
              {(opt.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <label key={opt.configId} className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={opt.currentValue === 'true'}
                onChange={(e) => onSetConfigOption(opt.configId, e.target.checked)}
              />
              {opt.label}
            </label>
          )
        )}
        {meta.usage && (
          <span
            className="text-xs text-muted-foreground"
            title={t('composer.usageTitle', { used: meta.usage.used, size: meta.usage.size })}
          >
            {formatUsage(meta.usage)}
          </span>
        )}
        <button
          type="button"
          className={cn(
            'ml-auto flex h-8 items-center gap-1 rounded-md border border-input px-2 text-xs',
            previewing ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
          )}
          aria-pressed={previewing}
          aria-label={t(previewing ? 'composer.edit' : 'composer.preview')}
          title={t(previewing ? 'composer.previewOff' : 'composer.previewOn')}
          // 押したときにエディタ・プレビューからフォーカスを奪わない（切り替え先へは togglePreview が移す）。
          onMouseDown={(e) => e.preventDefault()}
          onClick={togglePreview}
        >
          {previewing ? <Pencil size={12} /> : <Eye size={12} />}
          {!compact && t(previewing ? 'composer.edit' : 'composer.preview')}
        </button>
        {/* 無効化したボタンにもツールチップが出るよう、title は外側に付ける。 */}
        <div
          title={
            sending
              ? undefined
              : sendKey === 'enter'
                ? t('composer.sendHintEnter')
                : t('composer.sendHintModEnter', { mod: window.shovel.platform === 'darwin' ? '⌘' : 'Ctrl' })
          }
        >
          {sending ? (
            <Button variant="destructive" size="sm" onClick={onStop}>
              {t('composer.stop')}
            </Button>
          ) : (
            <Button size="sm" disabled={!text.trim()} onClick={submit}>
              {t('composer.send')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
