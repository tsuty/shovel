import { EditorSelection, EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { shikiHighlight } from './shikiHighlight'

/** プロンプト入力欄の外枠に付けるクラス。ページ内検索（FindBar）がファイルのエディタと区別するのに使う。 */
export const PROMPT_EDITOR_CLASS = 'prompt-editor'

/** 余白・文字の大きさは以前の textarea（`Textarea` の `px-3 py-2 text-sm`）と揃える。 */
const theme = EditorView.theme({
  '&': { height: '100%', color: 'hsl(var(--foreground))', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit', overflow: 'auto' },
  '.cm-content': { padding: '0.5rem 0', caretColor: 'hsl(var(--foreground))' },
  '.cm-line': { padding: '0 0.75rem' },
  '.cm-placeholder': { color: 'hsl(var(--muted-foreground))' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'hsl(var(--foreground))' }
})

export interface PromptEditorOptions {
  parent: HTMLElement
  placeholder: string
  /** 利用者の編集・`setPromptText` のどちらでも、中身が変わったとき。 */
  onChange: (text: string) => void
  /** キーが押されたとき（IME で変換中のキーは渡さない）。true を返すと既定の動作を止める。 */
  onKeyDown: (event: KeyboardEvent) => boolean
}

/**
 * プロンプト入力欄の CodeMirror。Markdown として shiki で色を付け、折り返す。
 * 行番号・検索パネル・折りたたみは付けない。
 */
export function createPromptEditor(options: PromptEditorOptions): EditorView {
  const view: EditorView = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        history(),
        EditorView.lineWrapping,
        placeholder(options.placeholder),
        shikiHighlight('markdown'),
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event) => {
              if (view.composing || event.isComposing || event.keyCode === 229) return false
              if (!options.onKeyDown(event)) return false
              event.preventDefault()
              return true
            }
          })
        ),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.contentAttributes.of({ spellcheck: 'true' }),
        theme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.onChange(update.state.doc.toString())
        })
      ]
    })
  })
  return view
}

/** 中身を `text` に置き換え、カーソルを末尾に置く（元に戻すの履歴に積む）。 */
export function setPromptText(view: EditorView, text: string): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: EditorSelection.cursor(text.length),
    scrollIntoView: true
  })
}

/** フォーカスし、カーソルを末尾に置いて見える位置までスクロールする。 */
export function focusPromptAtEnd(view: EditorView): void {
  view.focus()
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true })
}
