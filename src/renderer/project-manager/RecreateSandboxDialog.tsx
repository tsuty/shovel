import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectProgress } from '@shared/ipc'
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
import { friendlyErrorMessage } from '../shared/friendlyError'

/** 無くなったサンドボックスを作り直す確認と進捗。作っている間は閉じられない。失敗したら最後の出力も残す。 */
export function RecreateSandboxDialog({
  project,
  onClose
}: {
  project: ProjectWithStatus
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<ProjectProgress | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => window.shovel.projects.onProgress(setProgress), [])

  async function run(): Promise<void> {
    setBusy(true)
    setError(null)
    setProgress(null)
    try {
      await window.shovel.projects.recreateSandbox(project.id)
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
          <DialogTitle>{t('projectManager.recreate.title')}</DialogTitle>
          <DialogDescription>{t('projectManager.recreate.description', { name: project.displayName })}</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{t('projectManager.recreate.kept')}</li>
          <li>{t('projectManager.recreate.lost')}</li>
        </ul>
        {progress && <p className="mt-3 break-words text-xs text-muted-foreground">{progress.message}</p>}
        {error && <p className="mt-3 select-text whitespace-pre-wrap break-words text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy} onClick={() => void run()}>
            {t(busy ? 'projectManager.recreate.running' : 'projectManager.recreate.run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
