import { describe, expect, it, vi } from 'vitest'
import { renameEverywhere } from '@main/domain/sessionRename'

describe('renameEverywhere', () => {
  it('送れないときはローカルにだけ保存する', async () => {
    const saveLocal = vi.fn(async () => {})
    expect(await renameEverywhere('新', { saveLocal })).toBe('新')
    expect(saveLocal.mock.calls).toEqual([['新']])
  })

  it('ローカルに保存してからエージェントへ送る', async () => {
    const order: string[] = []
    const title = await renameEverywhere('新', {
      saveLocal: () => {
        order.push('local')
        return Promise.resolve()
      },
      sendToAgent: (t) => {
        order.push('agent')
        return Promise.resolve(t)
      }
    })
    expect(title).toBe('新')
    expect(order).toEqual(['local', 'agent'])
  })

  it('エージェントが整えた名前にローカルも合わせる', async () => {
    const saveLocal = vi.fn(async () => {})
    expect(await renameEverywhere('長い名前', { saveLocal, sendToAgent: () => Promise.resolve('長い') })).toBe('長い')
    expect(saveLocal.mock.calls).toEqual([['長い名前'], ['長い']])
  })

  it('エージェントが空の名前を返したら、入力した名前のままにする', async () => {
    const saveLocal = vi.fn(async () => {})
    expect(await renameEverywhere('新', { saveLocal, sendToAgent: () => Promise.resolve(' ') })).toBe('新')
    expect(saveLocal).toHaveBeenCalledTimes(1)
  })

  it('送信に失敗しても、ローカルに保存してあれば成功にする', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const sendToAgent = (): Promise<string> => Promise.reject(new Error('timeout'))
    expect(await renameEverywhere('新', { saveLocal: async () => {}, sendToAgent })).toBe('新')
  })

  it('ローカル記録が無ければ、送信の失敗をそのまま失敗にする', async () => {
    const sendToAgent = (): Promise<string> => Promise.reject(new Error('timeout'))
    await expect(renameEverywhere('新', { sendToAgent })).rejects.toThrow('timeout')
    await expect(renameEverywhere('新', {})).rejects.toThrow()
  })
})
