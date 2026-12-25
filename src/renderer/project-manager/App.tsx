import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderPlus, Settings, AlertTriangle } from 'lucide-react'
import type { ProjectStatus, ProjectWithStatus, SbxProblem } from '@shared/types/project'
import { Button } from '../shared/components/ui/button'
import { Badge } from '../shared/components/ui/badge'
import { CreateProjectDialog } from './CreateProjectDialog'
import { RecreateSandboxDialog } from './RecreateSandboxDialog'
import { RemoveProjectDialog } from './RemoveProjectDialog'
import { ProjectDetailDialog } from '../shared/components/ProjectDetailDialog'
import { useSettings } from '../shared/useSettings'
import { SettingsDialog } from '../shared/components/SettingsDialog'
import { AppLogo } from '../shared/components/AppLogo'
import { RemoteIndicator } from '../shared/components/RemoteIndicator'
import { cn } from '../shared/lib/utils'

export function App(): React.JSX.Element {
  const { t } = useTranslation()
  const [projects, setProjects] = useState<ProjectWithStatus[] | null>(null)
  const [sbxProblem, setSbxProblem] = useState<SbxProblem | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [recreateTarget, setRecreateTarget] = useState<ProjectWithStatus | null>(null)
  const [removeTarget, setRemoveTarget] = useState<ProjectWithStatus | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const { settings, update: updateSettings } = useSettings()

  const refresh = useCallback(() => {
    void window.shovel.projects.list().then((result) => {
      setProjects(result.projects)
      setSbxProblem(result.sbxProblem)
    })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // ほかのウィンドウやターミナルでの変化（サインイン、サンドボックスの削除など）を、戻ってきたときに取り込む。
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  async function open(id: string): Promise<void> {
    await window.shovel.projects.open(id)
  }

  async function relink(id: string): Promise<void> {
    if (await window.shovel.projects.relinkRecreatedSandbox(id)) refresh()
  }

  async function commitRename(id: string): Promise<void> {
    if (renameValue.trim()) {
      await window.shovel.projects.rename(id, renameValue.trim())
    }
    setRenamingId(null)
    refresh()
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-border bg-card px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <AppLogo />
          <h1 className="text-base font-semibold tracking-tight">{t('projectManager.title')}</h1>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={() => setCreateOpen(true)}>
            <FolderPlus size={16} />
            {t('projectManager.newProject')}
          </Button>
          <RemoteIndicator />
          <button
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setSettingsOpen(true)}
            title={t('settings.title')}
          >
            <Settings size={18} />
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-6">
        {sbxProblem && (
          <SbxProblemBanner
            problem={sbxProblem}
            onSignIn={() => void window.shovel.projects.openSbxLogin()}
            onRecheck={refresh}
          />
        )}
        {projects === null && <p className="text-sm text-muted-foreground">{t('common.loading')}</p>}
        {projects?.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted">
              <FolderPlus size={28} className="text-muted-foreground" />
            </div>
            <p className="text-muted-foreground">{t('projectManager.empty')}</p>
            <Button size="lg" onClick={() => setCreateOpen(true)}>
              <FolderPlus size={16} />
              {t('projectManager.newProject')}
            </Button>
          </div>
        )}
        <ul className="mx-auto flex max-w-3xl flex-col gap-2">
          {projects?.map((project) => (
            <li
              key={project.id}
              className="group flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3.5 shadow-xs transition-colors hover:border-primary/30 hover:bg-accent/60"
            >
              <StatusDot status={project.status} />
              <button
                className="min-w-0 flex-1 text-left"
                onDoubleClick={() => void open(project.id)}
                onClick={() => void open(project.id)}
              >
                {renamingId === project.id ? (
                  <input
                    autoFocus
                    className="w-full rounded border border-input bg-transparent px-1 text-sm"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      // IME 変換中の Enter / Escape は無視する。
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') void commitRename(project.id)
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                    onBlur={() => void commitRename(project.id)}
                  />
                ) : (
                  <>
                    <div className="truncate text-sm font-medium">{project.displayName}</div>
                    {/* rtl にすると、はみ出したときに先頭側が「…」になる。中身は bdi で左から右のまま並べる。 */}
                    <div
                      className="truncate text-left text-xs text-muted-foreground [direction:rtl]"
                      title={project.hostPath}
                    >
                      <bdi>{project.hostPath}</bdi>
                    </div>
                  </>
                )}
              </button>
              <StatusBadge status={project.status} />
              {project.recreatedSandboxName && (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  title={t('projectManager.relinkRecreatedTip', { name: project.recreatedSandboxName })}
                  onClick={(e) => {
                    e.stopPropagation()
                    void relink(project.id)
                  }}
                >
                  {t('projectManager.relinkRecreated')}
                </Button>
              )}
              {project.status === 'missing' && !project.recreatedSandboxName && (
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => setRecreateTarget(project)}>
                  {t('projectManager.recreate.button')}
                </Button>
              )}
              <div className="hidden shrink-0 gap-1 group-hover:flex">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation()
                    setRenamingId(project.id)
                    setRenameValue(project.displayName)
                  }}
                >
                  {t('common.rename')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoveTarget(project)}>
                  {t('common.delete')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation()
                    setDetailId(project.id)
                  }}
                >
                  {t('detail.title')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </main>

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => {
          setCreateOpen(false)
          refresh()
        }}
      />
      {recreateTarget && (
        <RecreateSandboxDialog
          project={recreateTarget}
          onClose={() => {
            setRecreateTarget(null)
            refresh()
          }}
        />
      )}
      {removeTarget && (
        <RemoveProjectDialog
          project={removeTarget}
          onClose={() => {
            setRemoveTarget(null)
            refresh()
          }}
        />
      )}
      {settings && (
        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={settings}
          onUpdate={(patch) => void updateSettings(patch)}
        />
      )}
      <ProjectDetailDialog
        project={projects?.find((p) => p.id === detailId) ?? null}
        open={detailId !== null}
        onOpenChange={(open) => !open && setDetailId(null)}
      />
    </div>
  )
}

// Tailwind が拾えるよう、完全なクラス名のルックアップテーブルにする。
const STATUS_DOT_CLASSES: Record<ProjectStatus, string> = {
  local: 'bg-sky-500 ring-sky-500/15',
  running: 'bg-green-500 ring-green-500/15',
  stopped: 'bg-muted-foreground ring-muted-foreground/15',
  missing: 'bg-destructive ring-destructive/15',
  workspace_missing: 'bg-destructive ring-destructive/15',
  unknown: 'bg-amber-500 ring-amber-500/15'
}

function StatusDot({ status }: { status: ProjectStatus }): React.JSX.Element {
  return <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full ring-4', STATUS_DOT_CLASSES[status])} />
}

function StatusBadge({ status }: { status: ProjectStatus }): React.JSX.Element | null {
  const { t } = useTranslation()
  if (status === 'running' || status === 'stopped' || status === 'unknown' || status === 'local') {
    return <Badge variant="secondary" className="shrink-0 whitespace-nowrap">{t(`projectManager.status.${status}`)}</Badge>
  }
  return <Badge variant="destructive" className="shrink-0 whitespace-nowrap">{t(`projectManager.status.${status}`)}</Badge>
}

/** `sbx` 自体の問題で状態を確かめられないときの案内（未サインインならサインインへ誘導する）。 */
function SbxProblemBanner({
  problem,
  onSignIn,
  onRecheck
}: {
  problem: SbxProblem
  onSignIn: () => void
  onRecheck: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="mx-auto mb-4 flex max-w-3xl items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
      <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <p className="flex-1 select-text">{t(`projectManager.sbxProblem.${problem}`)}</p>
      <div className="flex shrink-0 gap-2">
        {problem === 'notSignedIn' && (
          <Button size="sm" onClick={onSignIn}>
            {t('projectManager.sbxProblem.signIn')}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onRecheck}>
          {t('projectManager.sbxProblem.recheck')}
        </Button>
      </div>
    </div>
  )
}
