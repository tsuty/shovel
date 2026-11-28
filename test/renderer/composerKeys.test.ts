import { describe, expect, it } from 'vitest'
import { isSendKey, type ComposerKey } from '../../src/renderer/main-window/composerKeys'

function key(k: string, mods: Partial<Omit<ComposerKey, 'key'>> = {}): ComposerKey {
  return { key: k, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...mods }
}

describe('isSendKey', () => {
  it('enter 設定: Enter で送り、Shift+Enter・修飾キー+Enter では送らない', () => {
    expect(isSendKey(key('Enter'), 'enter', false)).toBe(true)
    expect(isSendKey(key('Enter', { shiftKey: true }), 'enter', false)).toBe(false)
    expect(isSendKey(key('Enter', { ctrlKey: true }), 'enter', false)).toBe(false)
  })
  it('modEnter 設定: 修飾キー+Enter だけで送る', () => {
    expect(isSendKey(key('Enter'), 'modEnter', true)).toBe(false)
    expect(isSendKey(key('Enter', { metaKey: true }), 'modEnter', true)).toBe(true)
    expect(isSendKey(key('Enter', { ctrlKey: true }), 'modEnter', true)).toBe(false)
  })
  it('Enter 以外では送らない', () => {
    expect(isSendKey(key('a'), 'enter', false)).toBe(false)
  })
})
