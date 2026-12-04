import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BlockedHost, NetworkBlocks, PendingApproval } from '@shared/types/network'
import { isApprovalNotPendingMessage } from '@shared/sbxErrors'
import { friendlyErrorMessage } from '../friendlyError'
import { Button } from './ui/button'
import { InfoTip } from './InfoTip'

/**
 * プロジェクトの詳細の「ネットワーク」欄。サンドボックスの承認待ち（`sbx policy approval`）を並べ、
 * 宛先ごとに「許可」（このサンドボックスだけ）か「無視」を選ばせる。DNS の問い合わせの承認待ちは折りたたむ。
 * 許可ルールを足しても通らない拒否（`sbx policy log`）は折りたたんで理由だけを出す。
 * `sbx policy approval` の無い sbx では、拒否ログから許可する従来の一覧を出す。
 */
export function NetworkBlocksSection({
  projectId,
  sandboxName,
  onChanged
}: {
  projectId: string
  sandboxName: string
  /** 承認待ちに答えた・無視リストを変えたあとに呼ぶ。 */
  onChanged?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [data, setData] = useState<NetworkBlocks | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [showIgnored, setShowIgnored] = useState(false)
  const [showDns, setShowDns] = useState(false)
  const [showBlocked, setShowBlocked] = useState(false)

  const toMessage = useCallback(
    (err: unknown) => {
      const raw = err instanceof Error ? err.message : String(err)
      if (isApprovalNotPendingMessage(raw)) return t('network.notPending')
      return friendlyErrorMessage(raw, t)
    },
    [t]
  )

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setData(await window.shovel.projects.networkBlocks(projectId))
    } catch (err) {
      setError(toMessage(err))
    } finally {
      setLoading(false)
    }
  }, [projectId, toMessage])

  useEffect(() => {
    setData(null)
    setNotice(null)
    void load()
  }, [load])

  async function act(key: string, action: () => Promise<void>): Promise<void> {
    setBusyKey(key)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setError(toMessage(err))
    } finally {
      setBusyKey(null)
      await load()
      onChanged?.()
    }
  }

  function allowHost(host: string): void {
    if (!confirm(t('network.confirmAllow', { host, sandbox: sandboxName }))) return
    void act(`host:${host}`, () => window.shovel.projects.allowNetworkHost(projectId, host))
  }

  function allowApproval(approval: PendingApproval): void {
    if (!confirm(t('network.confirmAllow', { host: approval.host, sandbox: sandboxName }))) return
    void act(`approval:${approval.id}`, async () => {
      await window.shovel.projects.respondApproval(projectId, approval.id, 'allow')
      setNotice(t('network.allowedRetry', { host: approval.host }))
    })
  }

  function ignoreApproval(approval: PendingApproval): void {
    void act(`approval:${approval.id}`, async () => {
      await window.shovel.projects.setNetworkHostIgnored(projectId, approval.host, true)
      if (!approval.options.includes('dismiss')) return
      try {
        await window.shovel.projects.respondApproval(projectId, approval.id, 'dismiss')
      } catch (err) {
        if (!isApprovalNotPendingMessage(err instanceof Error ? err.message : String(err))) throw err
      }
    })
  }

  function setHostIgnored(host: string, ignored: boolean): void {
    void act(`ignore:${host}`, () => window.shovel.projects.setNetworkHostIgnored(projectId, host, ignored))
  }

  const approvalsMode = data?.approvals.supported ?? false
  const approvals = data?.approvals.approvals ?? []
  const entries = data?.entries ?? []
  const pending = approvals.filter((a) => !a.ignored && !a.dnsLookup)
  const dnsPending = approvals.filter((a) => !a.ignored && a.dnsLookup)
  const blocked = entries.filter((e) => !e.ignored)
  const ignoredHosts = approvalsMode ? (data?.ignoredHosts ?? []) : entries.filter((e) => e.ignored).map((e) => e.host)
  const busy = busyKey !== null

  const approvalButtons = (a: PendingApproval): React.JSX.Element => (
    <>
      {a.options.includes('allow') && (
        <Button size="sm" variant="outline" className="h-6 px-2" disabled={busy} onClick={() => allowApproval(a)}>
          {busyKey === `approval:${a.id}` ? t('network.allowing') : t('network.allow')}
        </Button>
      )}
      <Button size="sm" variant="ghost" className="h-6 px-2" disabled={busy} onClick={() => ignoreApproval(a)}>
        {t('network.ignore')}
      </Button>
    </>
  )

  return (
    <div>
      <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <span>{t('network.title')}</span>
        <InfoTip text={approvalsMode ? t('network.infoApproval') : t('network.info')} />
        <button
          className="ml-auto text-primary hover:underline disabled:opacity-50"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? t('common.loading') : t('network.refresh')}
        </button>
      </div>
      {error && <p className="mb-1 text-xs text-destructive">{error}</p>}
      {notice && <p className="mb-1 text-xs text-muted-foreground">{notice}</p>}
      {data === null ? (
        !error && <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
      ) : (
        <div className="flex flex-col gap-1">
          {approvalsMode ? (
            <>
              {pending.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('network.emptyApproval')}</p>
              ) : (
                <ul className="flex max-h-48 flex-col gap-1 overflow-auto">
                  {pending.map((a) => (
                    <ApprovalRow key={a.id} approval={a}>
                      {approvalButtons(a)}
                    </ApprovalRow>
                  ))}
                </ul>
              )}
              {dnsPending.length > 0 && (
                <Folded
                  label={t('network.dnsList', { count: dnsPending.length })}
                  hint={t('network.dnsInfo')}
                  open={showDns}
                  onToggle={() => setShowDns((v) => !v)}
                >
                  {dnsPending.map((a) => (
                    <ApprovalRow key={a.id} approval={a}>
                      {approvalButtons(a)}
                    </ApprovalRow>
                  ))}
                </Folded>
              )}
              {blocked.length > 0 && (
                <Folded
                  label={t('network.blockedList', { count: blocked.length })}
                  open={showBlocked}
                  onToggle={() => setShowBlocked((v) => !v)}
                >
                  {blocked.map((e) => (
                    <BlockedHostRow key={e.host} entry={e}>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2"
                        disabled={busy}
                        onClick={() => setHostIgnored(e.host, true)}
                      >
                        {t('network.ignore')}
                      </Button>
                    </BlockedHostRow>
                  ))}
                </Folded>
              )}
            </>
          ) : blocked.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('network.empty')}</p>
          ) : (
            <ul className="flex max-h-48 flex-col gap-1 overflow-auto">
              {blocked.map((e) => (
                <BlockedHostRow key={e.host} entry={e}>
                  {e.allowable && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2"
                      disabled={busy}
                      onClick={() => allowHost(e.host)}
                    >
                      {busyKey === `host:${e.host}` ? t('network.allowing') : t('network.allow')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2"
                    disabled={busy}
                    onClick={() => setHostIgnored(e.host, true)}
                  >
                    {t('network.ignore')}
                  </Button>
                </BlockedHostRow>
              ))}
            </ul>
          )}
          {ignoredHosts.length > 0 && (
            <Folded
              label={t('network.ignoredList', { count: ignoredHosts.length })}
              open={showIgnored}
              onToggle={() => setShowIgnored((v) => !v)}
            >
              {ignoredHosts.map((host) => (
                <li key={host} className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs">
                  <div className="min-w-0 flex-1 truncate font-mono" title={host}>
                    {host}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-2"
                    disabled={busy}
                    onClick={() => setHostIgnored(host, false)}
                  >
                    {t('network.unignore')}
                  </Button>
                </li>
              ))}
            </Folded>
          )}
        </div>
      )}
    </div>
  )
}

/** 折りたたみの見出しと中身の一覧。 */
function Folded({
  label,
  hint,
  open,
  onToggle,
  children
}: {
  label: string
  hint?: string
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div>
      <div className="flex items-center gap-1">
        <button className="text-xs text-muted-foreground hover:underline" onClick={onToggle}>
          {open ? '▾' : '▸'} {label}
        </button>
        {hint && <InfoTip text={hint} />}
      </div>
      {open && <ul className="mt-1 flex max-h-32 flex-col gap-1 overflow-auto">{children}</ul>}
    </div>
  )
}

/** 承認待ち1行。宛先・できた時刻・理由を出す。 */
function ApprovalRow({ approval, children }: { approval: PendingApproval; children: React.ReactNode }): React.JSX.Element {
  const { t } = useTranslation()
  const createdAt = approval.createdAt ? new Date(approval.createdAt).toLocaleString() : null
  return (
    <li className="flex items-start gap-2 rounded-md bg-muted px-2 py-1 text-xs">
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono" title={approval.host}>
          {approval.host}
        </div>
        <div className="truncate text-muted-foreground" title={approval.reason}>
          {createdAt && t('network.requestedAt', { time: createdAt })}
          {createdAt && approval.reason && ' · '}
          {approval.reason}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">{children}</div>
    </li>
  )
}

/** 拒否された宛先1行。回数・最終時刻と、許可できない拒否ならその理由を出す。 */
function BlockedHostRow({ entry, children }: { entry: BlockedHost; children: React.ReactNode }): React.JSX.Element {
  const { t } = useTranslation()
  const lastSeen = entry.lastSeen ? new Date(entry.lastSeen).toLocaleString() : null
  return (
    <li className="flex items-start gap-2 rounded-md bg-muted px-2 py-1 text-xs">
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono" title={entry.host}>
          {entry.host}
        </div>
        <div className="text-muted-foreground">
          {t('network.count', { count: entry.count })}
          {lastSeen && ` · ${t('network.lastSeen', { time: lastSeen })}`}
        </div>
        {!entry.allowable && (
          <div className="text-muted-foreground">{t('network.notAllowable', { reason: entry.reason ?? entry.rule ?? '' })}</div>
        )}
      </div>
      <div className="flex shrink-0 gap-1">{children}</div>
    </li>
  )
}
