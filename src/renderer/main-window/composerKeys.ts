/** 判定に使うキーイベントの項目。 */
export interface ComposerKey {
  key: string
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
}

function modPressed(e: ComposerKey, isMac: boolean): boolean {
  return isMac ? e.metaKey : e.ctrlKey
}

/** 送信キーの設定に照らして、このキーで送信するか。 */
export function isSendKey(e: ComposerKey, sendKey: 'enter' | 'modEnter', isMac: boolean): boolean {
  if (e.key !== 'Enter') return false
  const mod = modPressed(e, isMac)
  return sendKey === 'enter' ? !e.shiftKey && !mod : mod
}
