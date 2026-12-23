import { useCallback, useEffect, useReducer, useState } from 'react'
import { ChevronLeft, Loader2, MessageCircleQuestion } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { RemoteProjectEntry, RemoteTabEntry } from '@shared/remote'
import type { ElicitationReply, TranscriptEvent } from '@shared/types/transcript'
import { initialTranscriptState, transcriptReducer, type TranscriptState } from '@shared/transcriptState'
import { LiveThoughtArea, Transcript } from '../main-window/components/Transcript'
import { Button } from '../shared/components/ui/button'
import { cn } from '../shared/lib/utils'

/** API の失敗。`status` が 0 なら届かなかった。 */
class ApiError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`)
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store'
    })
  } catch {
    throw new ApiError(0)
  }
  if (!res.ok) throw new ApiError(res.status)
  return (await res.json()) as T
}

type Screen =
  | { kind: 'loading' }
  | { kind: 'pairing' }
  | { kind: 'pairFailed' }
  | { kind: 'unpaired' }
  | { kind: 'disconnected' }
  | { kind: 'projects' }
  | { kind: 'project'; project: RemoteProjectEntry }

function Message({
  text,
  action,
  inline = false
}: {
  text: string
  action?: React.ReactNode
  /** 画面の一部に出す（全体ではなく、残りの高さを埋める）。 */
  inline?: boolean
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-4 p-6 text-center text-sm text-muted-foreground',
        inline ? 'flex-1' : 'h-dvh'
      )}
    >
      <p>{text}</p>
      {action}
    </div>
  )
}

export function App(): React.JSX.Element {
  const { t } = useTranslation()
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })

  /** 401 なら未ペアリング、届かなければ切断として画面を切り替える。 */
  const fail = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) setScreen({ kind: 'unpaired' })
    else setScreen({ kind: 'disconnected' })
  }, [])

  useEffect(() => {
    const token = location.pathname === '/pair' ? location.hash.slice(1) : ''
    if (token) {
      // トークンを履歴やアドレスバーに残さない。
      history.replaceState(null, '', '/')
      setScreen({ kind: 'pairing' })
      api('/api/pair', { token })
        .then(() => setScreen({ kind: 'projects' }))
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.status !== 0) setScreen({ kind: 'pairFailed' })
          else setScreen({ kind: 'disconnected' })
        })
      return
    }
    api('/api/session')
      .then(() => setScreen({ kind: 'projects' }))
      .catch(fail)
  }, [fail])

  const reload = <Button onClick={() => location.replace('/')}>{t('remoteUi.reload')}</Button>

  switch (screen.kind) {
    case 'loading':
      return <Message text="" />
    case 'pairing':
      return <Message text={t('remoteUi.pairing')} />
    case 'pairFailed':
      return <Message text={t('remoteUi.pairFailed')} />
    case 'unpaired':
      return <Message text={t('remoteUi.unpaired')} />
    case 'disconnected':
      return <Message text={t('remoteUi.disconnected')} action={reload} />
    case 'projects':
      return <ProjectList onOpen={(project) => setScreen({ kind: 'project', project })} onError={fail} />
    case 'project':
      return (
        <ProjectView project={screen.project} onBack={() => setScreen({ kind: 'projects' })} onError={fail} />
      )
  }
}

function ProjectList({
  onOpen,
  onError
}: {
  onOpen: (project: RemoteProjectEntry) => void
  onError: (err: unknown) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [projects, setProjects] = useState<RemoteProjectEntry[] | null>(null)

  useEffect(() => {
    api<RemoteProjectEntry[]>('/api/projects').then(setProjects).catch(onError)
  }, [onError])

  return (
    <div className="flex h-dvh flex-col">
      <header className="border-b border-border bg-card px-4 py-3 text-base font-semibold">
        {t('remoteUi.projects')}
      </header>
      <ul className="flex-1 overflow-y-auto">
        {(projects ?? []).map((project) => (
          <li key={project.id} className="border-b border-border">
            <button
              className="w-full px-4 py-3 text-left disabled:opacity-50"
              disabled={!project.openable}
              onClick={() => onOpen(project)}
            >
              <div className="truncate text-sm font-medium">{project.name}</div>
              {!project.openable && (
                <div className="text-xs text-muted-foreground">{t('remoteUi.notOpenable')}</div>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const TABS_POLL_MS = 5000

function ProjectView({
  project,
  onBack,
  onError
}: {
  project: RemoteProjectEntry
  onBack: () => void
  onError: (err: unknown) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [tabs, setTabs] = useState<RemoteTabEntry[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const loadTabs = useCallback(() => {
    api<RemoteTabEntry[]>(`/api/projects/${encodeURIComponent(project.id)}/tabs`)
      .then((list) => {
        setTabs(list)
        setSelected((prev) => (prev && list.some((tab) => tab.sessionId === prev) ? prev : (list[0]?.sessionId ?? null)))
      })
      .catch(onError)
  }, [project.id, onError])

  useEffect(() => {
    loadTabs()
    const timer = setInterval(loadTabs, TABS_POLL_MS)
    return () => clearInterval(timer)
  }, [loadTabs])

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-card px-2 py-2">
        <button className="flex items-center text-sm text-muted-foreground" onClick={onBack} aria-label={t('remoteUi.back')}>
          <ChevronLeft size={20} />
        </button>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold">{project.name}</div>
      </header>
      {tabs && tabs.length > 0 && (
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2 py-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.sessionId}
              className={cn(
                'flex max-w-[12rem] shrink-0 items-center gap-1 rounded px-2 py-1 text-xs',
                tab.sessionId === selected ? 'bg-accent text-foreground' : 'text-muted-foreground'
              )}
              onClick={() => setSelected(tab.sessionId)}
            >
              {tab.working && <Loader2 size={12} className="shrink-0 animate-spin" />}
              {tab.awaitingUser && <MessageCircleQuestion size={12} className="shrink-0 text-amber-500" />}
              <span className="truncate">{tab.title || t('remoteUi.untitled')}</span>
            </button>
          ))}
        </nav>
      )}
      {tabs && tabs.length === 0 && <Message inline text={t('remoteUi.noTabs')} />}
      {selected && <ChatView key={selected} sessionId={selected} onClosed={loadTabs} onError={onError} />}
    </div>
  )
}

type ChatAction = { type: 'init'; transcript: TranscriptState } | { type: 'event'; event: TranscriptEvent }

function chatReducer(state: TranscriptState, action: ChatAction): TranscriptState {
  return action.type === 'init' ? action.transcript : transcriptReducer(state, action.event)
}

const RECONNECT_MS = 2000

/** スマートフォンではファイルを開かない。描画のたびに作り直さないよう、同じ関数を渡し続ける。 */
const ignoreOpenFile = (): void => {}

function ChatView({
  sessionId,
  onClosed,
  onError
}: {
  sessionId: string
  onClosed: () => void
  onError: (err: unknown) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [state, dispatch] = useReducer(chatReducer, initialTranscriptState)
  const [running, setRunning] = useState(false)
  const [closed, setClosed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [connection, setConnection] = useState(0)
  const base = `/api/tabs/${encodeURIComponent(sessionId)}`

  // 切れたら、サーバーがまだ受け付けるか確かめてからつなぎ直す（ペアリングが切れていれば未ペアリングの画面へ）。
  useEffect(() => {
    let disposed = false
    const source = new EventSource(`${base}/events`)
    source.addEventListener('init', (e) => {
      const data = JSON.parse((e as MessageEvent<string>).data) as {
        tab: RemoteTabEntry
        transcript: TranscriptState
        running: boolean
      }
      dispatch({ type: 'init', transcript: data.transcript })
      setRunning(data.running)
    })
    source.addEventListener('transcript', (e) => {
      const event = JSON.parse((e as MessageEvent<string>).data) as TranscriptEvent
      if (event.type === 'turnRunning') setRunning(event.running)
      dispatch({ type: 'event', event })
    })
    source.addEventListener('closed', () => {
      source.close()
      setClosed(true)
      onClosed()
    })
    source.onerror = () => {
      source.close()
      if (disposed) return
      api('/api/session')
        .then(() => {
          if (!disposed) setTimeout(() => setConnection((n) => n + 1), RECONNECT_MS)
        })
        .catch(onError)
    }
    return () => {
      disposed = true
      source.close()
    }
  }, [base, connection, onClosed, onError])

  async function post(path: string, body: unknown): Promise<boolean> {
    try {
      await api(`${base}/${path}`, body)
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setNotice(t('remoteUi.busy'))
      else if (err instanceof ApiError && (err.status === 401 || err.status === 0)) onError(err)
      else setNotice(t('remoteUi.sendFailed'))
      return false
    }
  }

  async function send(prompt: string): Promise<void> {
    if (!prompt.trim()) return
    setNotice(null)
    if (await post('prompt', { text: prompt })) setText('')
  }

  if (closed) return <Message inline text={t('remoteUi.tabClosed')} />

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col">
        <Transcript
          state={state}
          onPermission={(id, optionId) => void post('permission', { id, optionId })}
          onElicitation={(id, reply: ElicitationReply) => void post('elicitation', { id, reply })}
          onOpenFile={ignoreOpenFile}
          diffLayout="unified"
        />
      </div>
      {state.liveThought && <LiveThoughtArea markdown={state.liveThought.markdown} />}
      <div className="shrink-0 border-t border-border bg-card p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {notice && <p className="mb-1 text-xs text-destructive">{notice}</p>}
        <div className="flex items-end gap-2">
          <textarea
            className="max-h-40 min-h-[2.5rem] flex-1 resize-none rounded border border-input bg-background px-2 py-2 text-base"
            rows={2}
            value={text}
            placeholder={t('remoteUi.placeholder')}
            onChange={(e) => setText(e.target.value)}
          />
          {running ? (
            <Button variant="outline" onClick={() => void post('cancel', {})}>
              {t('remoteUi.stopTurn')}
            </Button>
          ) : (
            <Button disabled={!text.trim()} onClick={() => void send(text)}>
              {t('remoteUi.send')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
