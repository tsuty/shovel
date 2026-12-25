import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

let root = ''
vi.mock('electron', () => ({
  app: { getPath: () => path.join(root, 'ud'), getLocale: () => 'ja' },
  clipboard: {},
  dialog: {},
  shell: {}
}))
vi.mock('@main/locale', () => ({ resolveLocale: () => 'ja' }))
vi.mock('@main/persistence/store', () => ({
  projectsStore: { list: () => [{ id: 'p1', hostPath: path.join(root, 'proj') }] }
}))

const { createHandoff, toHandoffSource } = await import('@main/domain/handoffService')
const { saveSnapshot } = await import('@main/persistence/snapshot')

const now = new Date(2026, 11, 25, 9, 8, 7)
const dir = (): string => path.join(root, 'proj/.shovel/handoff')
const save = (markdown: string): Promise<void> =>
  saveSnapshot({
    schemaVersion: 1,
    sessionId: 's1',
    projectId: 'p1',
    title: '題名',
    savedAt: 0,
    entries: markdown ? [{ id: '1', role: 'USER', markdown }] : []
  })

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'shovel-handoff-'))
  await mkdir(path.join(root, 'proj'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('createHandoff', () => {
  it('記録を書き出し、git に載せない .gitignore を置く', async () => {
    await save('依頼')
    const result = await createHandoff('p1', 's1.json', now)
    expect(result).toEqual({
      relPath: '.shovel/handoff/20261225-090807-題名.md',
      source: { fileName: 's1.json', title: '題名' }
    })
    expect(await readFile(path.join(root, 'proj', result.relPath), 'utf8')).toContain('依頼')
    expect(await readFile(path.join(dir(), '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('既にあるファイルは上書きしない', async () => {
    await save('依頼')
    await mkdir(dir(), { recursive: true })
    await writeFile(path.join(dir(), '.gitignore'), 'mine')
    const first = await createHandoff('p1', 's1.json', now)
    const second = await createHandoff('p1', 's1.json', now)
    expect(second.relPath).not.toBe(first.relPath)
    expect(await readFile(path.join(dir(), '.gitignore'), 'utf8')).toBe('mine')
  })

  it('記録が無い・中身が無いなら失敗し、何も書かない', async () => {
    await save('')
    await expect(createHandoff('p1', 's1.json')).rejects.toThrow()
    await expect(createHandoff('p1', 'none.json')).rejects.toThrow()
    await expect(createHandoff('p1', '../s1.json')).rejects.toThrow()
    await expect(readFile(path.join(dir(), '.gitignore'))).rejects.toThrow()
  })
})

describe('toHandoffSource', () => {
  it('記録のファイル名の形のものだけを通す', () => {
    expect(toHandoffSource({ fileName: 's1.json', title: 't', extra: 1 })).toEqual({ fileName: 's1.json', title: 't' })
    expect(toHandoffSource({ fileName: '../s1.json', title: 't' })).toBeUndefined()
    expect(toHandoffSource({ fileName: 'a.txt', title: 't' })).toBeUndefined()
    expect(toHandoffSource(undefined)).toBeUndefined()
  })
})
