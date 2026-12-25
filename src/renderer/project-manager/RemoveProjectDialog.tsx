import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectWithStatus } from '@shared/types/project'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../shared/components/ui/dialog'
import { Button } from '../shared/components/ui/button'
import { Checkbox } from '../shared/components/ui/input'
import { friendlyErrorMessage } from '../shared/friendlyError'

/** プロジェクトの削除の確認。フォルダをゴミ箱へ移すかは、既定でオフのチェックボックスで選ぶ。 */
export function RemoveProjectDialog({
  project,
  onClose
}: {
  project: ProjectWithStatus
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [trash, setTrash] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await window.shovel.projects.remove(project.id, trash)
      onClose()
    } catch (err) {
      setError(friendlyErrorMessage(err instanceof Error ? err.message : String(err), t))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('projectManager.remove.title')}</DialogTitle>
          <DialogDescription>{t('projectManager.remove.description', { name: project.displayName })}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">{t(project.kind === 'local' ? 'projectManager.remove.local' : 'projectManager.remove.sandbox')}</p>
        {project.status === 'missing' && !project.recreatedSandboxName && (
          <p className="mt-2 text-sm">{t('projectManager.remove.recreateHint')}</p>
        )}
        <label className="mt-4 flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5 shrink-0"
            checked={trash}
            disabled={busy}
            onChange={(e) => setTrash(e.target.checked)}
          />
          <span className="min-w-0">
            {t('projectManager.remove.trash')}
            <span className="block break-all text-xs text-muted-foreground">{project.hostPath}</span>
          </span>
        </label>
        {error && <p className="mt-3 select-text whitespace-pre-wrap break-words text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void run()}>
            {t(busy ? 'projectManager.remove.running' : 'projectManager.remove.run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
