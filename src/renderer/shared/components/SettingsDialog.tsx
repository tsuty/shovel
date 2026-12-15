import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppWindow, MessageSquare, Settings2, SquareTerminal, Type } from 'lucide-react'
import type { AppSettings } from '@shared/types/settings'
import { cn } from '../lib/utils'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { Checkbox } from './ui/input'
import { FontFamilySelect } from './FontFamilySelect'
import { InfoTip } from './InfoTip'
import { CliInstallSection } from './CliInstallSection'
import { OpenWithAppsSection } from './OpenWithAppsSection'

/** 設定ダイアログの分類。 */
export type SettingsSection = 'general' | 'display' | 'chat' | 'apps' | 'cli'

/** コマンドラインツールを入れられる OS。それ以外では分類ごと出さない。 */
const CLI_PLATFORMS = ['darwin', 'linux', 'win32']

const SECTION_ICONS: Record<SettingsSection, React.ComponentType<{ size?: number }>> = {
  general: Settings2,
  display: Type,
  chat: MessageSquare,
  apps: AppWindow,
  cli: SquareTerminal
}

const SELECT_CLASS = 'h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm'

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onUpdate,
  initialSection = 'general'
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: AppSettings
  onUpdate: (patch: Partial<AppSettings>) => void
  /** 開いたときに出す分類。 */
  initialSection?: SettingsSection
}): React.JSX.Element {
  const { t } = useTranslation()
  const [section, setSection] = useState<SettingsSection>(initialSection)
  /** アプリの編集欄を出しているか。その間は外を押しても Esc でも閉じない。 */
  const [editingApp, setEditingApp] = useState(false)
  const onEditingChange = useCallback((editing: boolean) => setEditingApp(editing), [])

  useEffect(() => {
    if (open) setSection(initialSection)
  }, [open, initialSection])

  const sections: SettingsSection[] = ['general', 'display', 'chat', 'apps']
  if (CLI_PLATFORMS.includes(window.shovel.platform)) sections.push('cli')

  const hint = section === 'apps' ? t('settings.openWith.hint') : section === 'cli' ? t('settings.cli.hint') : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(640px,85vh)] max-w-3xl flex-col overflow-hidden p-0"
        onPointerDownOutside={(e) => editingApp && e.preventDefault()}
        onEscapeKeyDown={(e) => editingApp && e.preventDefault()}
      >
        <DialogTitle className="border-b px-6 py-4">{t('settings.title')}</DialogTitle>
        <div className="flex min-h-0 flex-1">
          <nav className="flex w-48 shrink-0 flex-col gap-0.5 border-r p-2 text-sm">
            {sections.map((id) => {
              const Icon = SECTION_ICONS[id]
              return (
                <button
                  key={id}
                  type="button"
                  className={cn(
                    'flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent disabled:pointer-events-none disabled:opacity-40',
                    section === id && 'bg-accent font-medium'
                  )}
                  disabled={editingApp && id !== section}
                  onClick={() => setSection(id)}
                >
                  <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
                    <Icon size={14} />
                  </span>
                  {t(`settings.sections.${id}`)}
                </button>
              )
            })}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto px-6 py-4 text-sm">
            <h3 className="mb-4 flex items-center gap-1 font-medium">
              {t(`settings.sections.${section}`)}
              {hint && <InfoTip text={hint} />}
            </h3>
            {section === 'general' && (
              <Rows>
                <Row label={t('settings.language')}>
                  <select
                    className={SELECT_CLASS}
                    value={settings.locale ?? 'system'}
                    onChange={(e) =>
                      onUpdate({ locale: e.target.value === 'system' ? null : (e.target.value as 'en' | 'ja') })
                    }
                  >
                    <option value="system">{t('settings.systemDefault')}</option>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                  </select>
                </Row>
                <Row label={t('settings.theme')}>
                  <select
                    className={SELECT_CLASS}
                    value={settings.theme}
                    onChange={(e) => onUpdate({ theme: e.target.value as AppSettings['theme'] })}
                  >
                    <option value="system">{t('settings.systemDefault')}</option>
                    <option value="light">{t('settings.light')}</option>
                    <option value="dark">{t('settings.dark')}</option>
                  </select>
                </Row>
              </Rows>
            )}
            {section === 'display' && (
              <Rows>
                <Row label={t('settings.transcriptFontSize')}>
                  <FontSizeSlider
                    value={settings.transcriptFontSize}
                    onChange={(transcriptFontSize) => onUpdate({ transcriptFontSize })}
                  />
                </Row>
                <Row label={t('settings.editorFontSize')}>
                  <FontSizeSlider
                    value={settings.editorFontSize}
                    onChange={(editorFontSize) => onUpdate({ editorFontSize })}
                  />
                </Row>
                <Row label={t('settings.editorFontFamily')} hint={t('settings.editorFontFamilyHint')}>
                  <FontFamilySelect
                    kind="editor"
                    value={settings.editorFontFamily}
                    onChange={(editorFontFamily) => onUpdate({ editorFontFamily })}
                  />
                </Row>
                <Row label={t('settings.previewFontFamily')} hint={t('settings.previewFontFamilyHint')}>
                  <FontFamilySelect
                    kind="preview"
                    value={settings.previewFontFamily}
                    onChange={(previewFontFamily) => onUpdate({ previewFontFamily })}
                  />
                </Row>
                <Row label={t('settings.diffLayout')}>
                  <select
                    className={SELECT_CLASS}
                    value={settings.diffLayout}
                    onChange={(e) => onUpdate({ diffLayout: e.target.value as AppSettings['diffLayout'] })}
                  >
                    <option value="split">{t('settings.diffLayoutSplit')}</option>
                    <option value="unified">{t('settings.diffLayoutUnified')}</option>
                  </select>
                </Row>
              </Rows>
            )}
            {section === 'chat' && (
              <Rows>
                <Row label={t('settings.sendKey')}>
                  <select
                    className={SELECT_CLASS}
                    value={settings.sendKey}
                    onChange={(e) => onUpdate({ sendKey: e.target.value as AppSettings['sendKey'] })}
                  >
                    <option value="enter">{t('settings.sendKeyEnter')}</option>
                    <option value="modEnter">
                      {t('settings.sendKeyModEnter', { mod: window.shovel.platform === 'darwin' ? '⌘' : 'Ctrl' })}
                    </option>
                  </select>
                </Row>
                <Row label={t('settings.autoAttachActiveFile')}>
                  <Checkbox
                    className="mt-2.5"
                    checked={settings.autoAttachActiveFile}
                    onChange={(e) => onUpdate({ autoAttachActiveFile: e.target.checked })}
                  />
                </Row>
                <Row label={t('settings.showPlanUsage')} hint={t('settings.showPlanUsageHint')}>
                  <Checkbox
                    className="mt-2.5"
                    checked={settings.showPlanUsage}
                    onChange={(e) => onUpdate({ showPlanUsage: e.target.checked })}
                  />
                </Row>
                <Row label={t('settings.keepAwakeDuringTurns')} hint={t('settings.keepAwakeDuringTurnsHint')}>
                  <Checkbox
                    className="mt-2.5"
                    checked={settings.keepAwakeDuringTurns}
                    onChange={(e) => onUpdate({ keepAwakeDuringTurns: e.target.checked })}
                  />
                </Row>
              </Rows>
            )}
            {section === 'apps' && (
              <OpenWithAppsSection
                apps={settings.openWithApps}
                onChange={(openWithApps) => onUpdate({ openWithApps })}
                onEditingChange={onEditingChange}
              />
            )}
            {section === 'cli' && <CliInstallSection />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Rows({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] gap-x-6 gap-y-4">{children}</div>
}

/** ラベルを左、入力欄を右に置く1行。 */
function Row({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <span className="flex items-start gap-1 pt-2 text-muted-foreground">
        <span>{label}</span>
        {hint && (
          <span className="pt-0.5">
            <InfoTip text={hint} />
          </span>
        )}
      </span>
      <div className="min-w-0">{children}</div>
    </>
  )
}

function FontSizeSlider({ value, onChange }: { value: number; onChange: (value: number) => void }): React.JSX.Element {
  return (
    <div className="flex h-9 items-center gap-2">
      <input
        type="range"
        className="flex-1"
        min={11}
        max={20}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-10 text-right text-xs text-muted-foreground">{value}px</span>
    </div>
  )
}
