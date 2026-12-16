import { useEffect, useMemo, useState } from 'react'
import { Smartphone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { renderSVG } from 'uqr'
import {
  REMOTE_INITIAL_STATE,
  type RemoteAddressCandidate,
  type RemotePairing,
  type RemoteState
} from '@shared/remote'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'

function useRemoteState(): RemoteState {
  const [state, setState] = useState<RemoteState>(REMOTE_INITIAL_STATE)
  useEffect(() => {
    window.shovel.remote
      .get()
      .then(setState)
      .catch((err: unknown) => console.warn('[remote] get failed', err))
    return window.shovel.remote.onChanged(setState)
  }, [])
  return state
}

function candidateKey(c: RemoteAddressCandidate): string {
  return `${c.interfaceName}\u0000${c.address}`
}

function PairingQr({ pairing }: { pairing: RemotePairing }): React.JSX.Element {
  const svg = useMemo(() => renderSVG(pairing.url, { border: 2 }), [pairing.url])
  return (
    <div
      className="mx-auto h-48 w-48 rounded bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
      // 自前で組み立てた SVG（入力は main が作った URL だけ）。
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

function StartSection({ state }: { state: RemoteState }): React.JSX.Element {
  const { t } = useTranslation()
  const [candidates, setCandidates] = useState<RemoteAddressCandidate[] | null>(null)
  const [selected, setSelected] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    void window.shovel.remote.candidates().then((list) => {
      setCandidates(list)
      setSelected((prev) => (prev && list.some((c) => candidateKey(c) === prev) ? prev : list[0] ? candidateKey(list[0]) : ''))
    })
  }, [])

  async function start(): Promise<void> {
    const target = candidates?.find((c) => candidateKey(c) === selected)
    if (!target) return
    setStarting(true)
    setError(null)
    try {
      await window.shovel.remote.start(target.interfaceName, target.address)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="space-y-4">
      {state.stopReason && (
        <p className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {t(`remote.stopped.${state.stopReason}`)}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t('remote.startNote')}</p>
      {candidates && candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('remote.noAddress')}</p>
      ) : (
        <label className="flex items-center gap-3 text-sm">
          <span className="shrink-0">{t('remote.address')}</span>
          <select
            className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={!candidates}
          >
            {(candidates ?? []).map((c) => (
              <option key={candidateKey(c)} value={candidateKey(c)}>
                {c.address} ({c.interfaceName})
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={!selected || starting} onClick={() => void start()}>
          {t('remote.start')}
        </Button>
      </div>
    </div>
  )
}

function RunningSection({ state }: { state: RemoteState }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [pairing, setPairing] = useState<RemotePairing | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const paired = state.device !== null

  async function newPairing(): Promise<void> {
    setPairing(await window.shovel.remote.createPairing())
  }

  // 端末が無いときは、開いたらすぐ QR コードを出す。ペアリングできたら隠す。
  useEffect(() => {
    if (paired) setPairing(null)
    else void newPairing()
  }, [paired])

  useEffect(() => {
    if (!pairing) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [pairing])

  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' })
  const expired = pairing !== null && now > pairing.expiresAt

  return (
    <div className="space-y-4">
      {state.listen && (
        <p className="text-sm">
          {t('remote.listening')}{' '}
          <span className="font-mono">
            {state.listen.address}:{state.listen.port}
          </span>{' '}
          <span className="text-muted-foreground">({state.listen.interfaceName})</span>
        </p>
      )}
      {state.device && (
        <div className="flex items-center gap-3 rounded border border-border px-3 py-2">
          <Smartphone size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs" title={state.device.userAgent}>
              {state.device.userAgent || t('remote.unknownDevice')}
            </div>
            <div className="text-xs text-muted-foreground">
              {t('remote.pairedAt', { at: time.format(state.device.pairedAt) })}
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => void window.shovel.remote.revokeDevice()}>
            {t('remote.revoke')}
          </Button>
        </div>
      )}
      {pairing ? (
        <div className="space-y-2 text-center">
          <p className="text-xs text-muted-foreground">{t(paired ? 'remote.scanReplace' : 'remote.scan')}</p>
          {expired ? (
            <p className="py-8 text-sm text-muted-foreground">{t('remote.expired')}</p>
          ) : (
            <PairingQr pairing={pairing} />
          )}
          <div className="flex items-center justify-center gap-3 text-xs text-muted-foreground">
            {!expired && <span>{t('remote.expiresAt', { at: time.format(pairing.expiresAt) })}</span>}
            <button className="underline hover:text-foreground" onClick={() => void newPairing()}>
              {t('remote.renew')}
            </button>
          </div>
        </div>
      ) : (
        paired && (
          <button className="text-xs text-muted-foreground underline hover:text-foreground" onClick={() => void newPairing()}>
            {t('remote.pairAnother')}
          </button>
        )
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => void window.shovel.remote.stop()}>
          {t('remote.stop')}
        </Button>
      </div>
    </div>
  )
}

/** Header に置く、スマートフォンからの操作のアイコン。クリックで開始・停止・ペアリングのダイアログを出す。 */
export function RemoteIndicator(): React.JSX.Element {
  const { t } = useTranslation()
  const state = useRemoteState()
  const [open, setOpen] = useState(false)
  const status = state.running
    ? state.device
      ? t('remote.statusPaired')
      : t('remote.statusRunning')
    : t('remote.statusOff')

  return (
    <>
      <button
        className={`flex items-center rounded px-1 py-0.5 hover:bg-accent ${
          state.running ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'
        }`}
        title={`${t('remote.title')}: ${status}`}
        aria-label={t('remote.title')}
        onClick={() => setOpen(true)}
      >
        <Smartphone size={14} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('remote.title')}</DialogTitle>
            <DialogDescription>{status}</DialogDescription>
          </DialogHeader>
          {open && (state.running ? <RunningSection state={state} /> : <StartSection state={state} />)}
        </DialogContent>
      </Dialog>
    </>
  )
}
