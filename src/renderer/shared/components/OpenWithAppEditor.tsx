import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildLaunchCommand,
  findUnknownVariables,
  isMacAppBundle,
  splitLines,
  usesTarget,
  validateOpenWithApp,
  type AppPathStatus,
  type OpenWithApp
} from '@shared/openWith'
import { Button } from './ui/button'
import { Checkbox, Input, Textarea } from './ui/input'
import { InfoTip } from './InfoTip'

/** プレビューの例に使う対象のパス。 */
function samplePath(isDir: boolean): string {
  if (window.shovel.platform === 'win32')
    return isDir ? 'C:\\Users\\me\\project\\docs' : 'C:\\Users\\me\\project\\report.xlsx'
  const home = window.shovel.platform === 'darwin' ? '/Users/me' : '/home/me'
  return isDir ? `${home}/project/docs` : `${home}/project/report.xlsx`
}

/** プレビュー用に、空白や引用符を含む引数を `"…"` で囲んで並べる。 */
function formatCommandLine(command: string, args: string[]): string {
  return [command, ...args]
    .map((part) => (part === '' || /[\s"'\\$]/.test(part) ? JSON.stringify(part) : part))
    .join(' ')
}

/** 登録したアプリの追加・編集の欄。設定ダイアログの中で、一覧と入れ替えて出す。 */
export function OpenWithAppEditor({
  app,
  isNew,
  onCancel,
  onSave
}: {
  /** 編集する登録。新規なら id だけ新しい空の登録。 */
  app: OpenWithApp
  /** 追加か（見出しの文言だけが変わる）。 */
  isNew: boolean
  onCancel: () => void
  onSave: (app: OpenWithApp) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [appPath, setAppPath] = useState('')
  const [argsText, setArgsText] = useState('')
  const [forFiles, setForFiles] = useState(true)
  const [forDirs, setForDirs] = useState(false)
  const [patternsText, setPatternsText] = useState('')
  const [pathStatus, setPathStatus] = useState<AppPathStatus | null>(null)

  useEffect(() => {
    setName(app.name)
    setAppPath(app.path)
    setArgsText(app.args.join('\n'))
    setForFiles(app.forFiles)
    setForDirs(app.forDirs)
    setPatternsText(app.patterns.join('\n'))
  }, [app])

  useEffect(() => {
    setPathStatus(null)
    if (!appPath.trim()) return
    let alive = true
    const timer = window.setTimeout(() => {
      void window.shovel.openWith.checkPath(appPath).then((status) => alive && setPathStatus(status))
    }, 300)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [appPath])

  const draft = useMemo<OpenWithApp>(
    () => ({
      id: app.id,
      name: name.trim(),
      path: appPath.trim(),
      // 引数は空白も意味を持つので、前後の空白は残し、空行だけ除く。
      args: argsText.split(/\r?\n/).filter((line) => line.length > 0),
      forFiles,
      forDirs,
      patterns: forFiles ? splitLines(patternsText) : []
    }),
    [app, name, appPath, argsText, forFiles, forDirs, patternsText]
  )

  const problems = validateOpenWithApp(draft, window.shovel.platform)
  const unknownVariables = findUnknownVariables(draft.args)
  const canSave = problems.length === 0 && pathStatus === 'ok'
  const preview = draft.path
    ? buildLaunchCommand(draft, samplePath(!draft.forFiles && draft.forDirs), window.shovel.platform)
    : null

  async function pick(): Promise<void> {
    const picked = await window.shovel.openWith.pickPath()
    if (!picked) return
    setAppPath(picked)
    if (!name.trim()) setName(appNameFromPath(picked))
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <span className="font-medium">{t(isNew ? 'settings.openWith.addTitle' : 'settings.openWith.editTitle')}</span>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">{t('settings.openWith.name')}</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{t('settings.openWith.path')}</span>
        <div className="flex gap-2">
          <Input
            className="font-mono text-xs"
            value={appPath}
            spellCheck={false}
            onChange={(e) => setAppPath(e.target.value)}
          />
          <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => void pick()}>
            {t('settings.openWith.pick')}
          </Button>
        </div>
        {pathStatus === 'missing' && (
          <span className="text-xs text-destructive">{t('settings.openWith.pathMissing')}</span>
        )}
        {pathStatus === 'notExecutable' && (
          <span className="text-xs text-destructive">{t('settings.openWith.pathNotExecutable')}</span>
        )}
        {problems.includes('batchFile') && (
          <span className="text-xs text-destructive">{t('settings.openWith.batchFile')}</span>
        )}
      </div>
      <label className="flex flex-col gap-1">
        <span className="flex items-center gap-1 text-muted-foreground">
          {t('settings.openWith.args')}
          <InfoTip text={t('settings.openWith.argsHint')} />
        </span>
        <Textarea
          className="font-mono text-xs"
          rows={3}
          value={argsText}
          spellCheck={false}
          placeholder="$target"
          onChange={(e) => setArgsText(e.target.value)}
        />
        {unknownVariables.length > 0 && (
          <span className="break-all text-xs text-destructive">
            {t('settings.openWith.unknownVariable', {
              names: unknownVariables.join(', ')
            })}
          </span>
        )}
        {!usesTarget(draft.args) && (
          <span className="text-xs text-amber-600 dark:text-amber-400">{t('settings.openWith.noTarget')}</span>
        )}
        {window.shovel.platform === 'darwin' && isMacAppBundle(appPath) && (
          <span className="text-xs text-muted-foreground">{t('settings.openWith.macArgs')}</span>
        )}
      </label>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{t('settings.openWith.targets')}</span>
        <div className="flex gap-4">
          <label className="flex items-center gap-2">
            <Checkbox checked={forFiles} onChange={(e) => setForFiles(e.target.checked)} />
            {t('settings.openWith.files')}
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={forDirs} onChange={(e) => setForDirs(e.target.checked)} />
            {t('settings.openWith.folders')}
          </label>
        </div>
        {problems.includes('noTarget') && (
          <span className="text-xs text-destructive">{t('settings.openWith.noTargetKind')}</span>
        )}
      </div>
      {forFiles && (
        <label className="flex flex-col gap-1">
          <span className="flex items-center gap-1 text-muted-foreground">
            {t('settings.openWith.patterns')}
            <InfoTip text={t('settings.openWith.patternsHint')} />
          </span>
          <Textarea
            className="font-mono text-xs"
            rows={3}
            value={patternsText}
            spellCheck={false}
            placeholder="*.xls*"
            onChange={(e) => setPatternsText(e.target.value)}
          />
        </label>
      )}
      {preview && (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">{t('settings.openWith.preview')}</span>
          <code className="break-all rounded-md bg-muted px-2 py-1.5 font-mono text-xs">
            {formatCommandLine(preview.command, preview.args)}
          </code>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={!canSave} onClick={() => onSave(draft)}>
          {t('common.save')}
        </Button>
      </div>
    </div>
  )
}

/** 選んだパスから、表示名の初期値を作る（`.app` / `.exe` は外す）。 */
function appNameFromPath(appPath: string): string {
  const base =
    appPath
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? ''
  return base.replace(/\.(app|exe)$/i, '')
}
