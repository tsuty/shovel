import type { OpenWithApp } from '../openWith'

/** テーマ・文字サイズ・言語・自動添付などの設定。 */
export interface AppSettings {
  locale: 'en' | 'ja' | null
  theme: 'light' | 'dark' | 'system'
  autoAttachActiveFile: boolean
  transcriptFontSize: number
  /** ファイルのビューア・Markdown エディタ（ソース/プレビュー）・差分表示の文字サイズ（px）。 */
  editorFontSize: number
  /**
   * エディタ側（CodeMirror・「表示」・ビューア・CSV の表・差分表示）の書体。等幅のフォント名だけ。
   * `null` は既定の書体。
   */
  editorFontFamily: string | null
  /** Markdown のプレビューと印刷用表示の書体（コードブロックも含む）。`null` は既定の書体。 */
  previewFontFamily: string | null
  /**
   * プロンプト入力欄の送信キー。`enter`: Enter で送信・Shift+Enter で改行（既定）。
   * `modEnter`: Cmd/Ctrl+Enter で送信・Enter で改行。対象はプロンプトだけ。
   */
  sendKey: 'enter' | 'modEnter'
  /**
   * Diff ビューの既定の表示。`split`: 左右2列（Side by Side、既定）。`unified`: 1列。
   * Diff ビュー内のトグルでは、そのとき開いている間だけ切り替わる。
   */
  diffLayout: DiffLayout
  /** Header にプランの使用率（Claude のサブスクリプション）を表示するか。 */
  showPlanUsage: boolean
  /** チャットのターン中（許可・質問への返事待ちと、ターンの後に再開した作業を含む）は OS をスリープさせないか。 */
  keepAwakeDuringTurns: boolean
  /** ファイラーの「アプリケーションで開く ▸」に出すアプリ（登録順）。 */
  openWithApps: OpenWithApp[]
}

export type DiffLayout = 'split' | 'unified'
