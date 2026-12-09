import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, SquarePen, Trash2 } from 'lucide-react'
import { OPEN_WITH_APP_LIMIT, type OpenWithApp } from '@shared/openWith'
import { Button } from './ui/button'
import { OpenWithAppEditor } from './OpenWithAppEditor'

function newApp(): OpenWithApp {
  return { id: crypto.randomUUID(), name: '', path: '', args: ['$target'], forFiles: true, forDirs: false, patterns: [] }
}

/**
 * 設定ダイアログの「アプリケーション」の分類。ファイラーの「アプリケーションで開く ▸」に出すアプリを登録する。
 * 編集中は一覧の代わりに編集欄を出す。
 */
export function OpenWithAppsSection({
  apps,
  onChange,
  onEditingChange
}: {
  apps: OpenWithApp[]
  onChange: (apps: OpenWithApp[]) => void
  /** 編集欄を出しているか（設定ダイアログは、その間は外を押しても閉じない）。 */
  onEditingChange: (editing: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<OpenWithApp | null>(null)

  useEffect(() => {
    onEditingChange(editing !== null)
  }, [editing, onEditingChange])

  function save(app: OpenWithApp): void {
    const exists = apps.some((a) => a.id === app.id)
    onChange(exists ? apps.map((a) => (a.id === app.id ? app : a)) : [...apps, app])
    setEditing(null)
  }

  function move(index: number, delta: number): void {
    const next = [...apps]
    const [item] = next.splice(index, 1)
    if (!item) return
    next.splice(index + delta, 0, item)
    onChange(next)
  }

  function targetsLabel(app: OpenWithApp): string {
    const kinds: string[] = []
    if (app.forFiles) {
      kinds.push(
        app.patterns.length > 0
          ? t('settings.openWith.filesMatching', { patterns: app.patterns.join(', ') })
          : t('settings.openWith.files')
      )
    }
    if (app.forDirs) kinds.push(t('settings.openWith.folders'))
    return kinds.join(' / ')
  }

  if (editing) {
    return (
      <OpenWithAppEditor
        key={editing.id}
        app={editing}
        isNew={!apps.some((a) => a.id === editing.id)}
        onCancel={() => setEditing(null)}
        onSave={save}
      />
    )
  }

  return (
    <div className="flex flex-col gap-1">
      {apps.length === 0 ? (
        <span className="text-xs text-muted-foreground">{t('settings.openWith.empty')}</span>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {apps.map((app, index) => (
            <li key={app.id} className="flex items-center gap-1 px-2 py-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{app.name}</span>
                <span className="truncate text-xs text-muted-foreground">{targetsLabel(app)}</span>
              </div>
              <IconButton title={t('settings.openWith.moveUp')} disabled={index === 0} onClick={() => move(index, -1)}>
                <ArrowUp size={13} />
              </IconButton>
              <IconButton
                title={t('settings.openWith.moveDown')}
                disabled={index === apps.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown size={13} />
              </IconButton>
              <IconButton title={t('settings.openWith.edit')} onClick={() => setEditing(app)}>
                <SquarePen size={13} />
              </IconButton>
              <IconButton
                title={t('common.delete')}
                onClick={() => onChange(apps.filter((a) => a.id !== app.id))}
              >
                <Trash2 size={13} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1">
        <Button
          size="sm"
          variant="outline"
          disabled={apps.length >= OPEN_WITH_APP_LIMIT}
          onClick={() => setEditing(newApp())}
        >
          {t('settings.openWith.add')}
        </Button>
      </div>
    </div>
  )
}

function IconButton({
  title,
  disabled,
  onClick,
  children
}: {
  title: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
