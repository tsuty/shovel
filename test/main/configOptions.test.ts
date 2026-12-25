import { describe, expect, it } from 'vitest'
import { carriedConfigOptions, mergeConfigOptions } from '@main/acp/configOptions'
import type { ConfigOption } from '@shared/types/session'

function select(configId: string, currentValue: string): ConfigOption {
  return { configId, category: configId, label: configId, kind: 'select', currentValue, options: [] }
}

describe('mergeConfigOptions', () => {
  it('replaces options with the same configId and keeps the rest in order', () => {
    const current = [select('mode', 'default'), select('model', 'opus'), select('effort', 'high')]
    const merged = mergeConfigOptions(current, [select('mode', 'plan')])
    expect(merged.map((o) => [o.configId, o.currentValue])).toEqual([
      ['mode', 'plan'],
      ['model', 'opus'],
      ['effort', 'high']
    ])
  })

  it('appends options that were not in the cache', () => {
    const merged = mergeConfigOptions([select('mode', 'default')], [select('model', 'sonnet')])
    expect(merged.map((o) => o.configId)).toEqual(['mode', 'model'])
  })
})

describe('carriedConfigOptions', () => {
  it('carries only the model, by category rather than by id', () => {
    const model: ConfigOption = { ...select('llm', 'opus'), category: 'model' }
    const speed: ConfigOption = { configId: 'fast', category: 'speed', label: 'fast', kind: 'boolean', currentValue: 'true' }
    expect(carriedConfigOptions([select('mode', 'bypass'), model, select('thought_level', 'high'), speed])).toEqual([
      { configId: 'llm', value: 'opus' }
    ])
  })

  it('carries nothing when there is no model option', () => {
    expect(carriedConfigOptions([select('mode', 'plan')])).toEqual([])
  })
})
