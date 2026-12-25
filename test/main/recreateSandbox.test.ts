import { tmpdir } from 'node:os'

const hostPath = tmpdir()
const original = {
  id: 'p1',
  displayName: 'メモ',
  hostPath,
  sandboxPath: '/old',
  sandboxName: 'app',
  sandboxId: 'old-id',
  agentId: 'claude',
  createdAt: 1,
  systemPrompt: '追記'
}
let saved: Record<string, unknown>[] = []

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, dialog: {}, shell: {} }))
vi.mock('@main/log', () => ({ logAppEvent: vi.fn(), logsDir: () => '' }))
vi.mock('@main/persistence/store', () => ({
  openTabsStore: {},
  pickDirectoryStore: {},
  projectsStore: {
    list: () => saved,
    findSandbox: (id: string) => saved.find((p) => p.id === id),
    upsert: (p: Record<string, unknown>) => {
      saved = [...saved.filter((s) => s.id !== p.id), p]
    }
  }
}))

const sbxLs = vi.fn<() => Promise<unknown>>()
const sbxCreate = vi.fn<(opts: { sandboxName: string }) => Promise<void>>()
const sbxMeasureSandboxPath = vi.fn<() => Promise<string>>()
const sbxDiagnoseChecks = vi.fn<() => Promise<unknown>>()
vi.mock('@main/sbx/cli', () => ({
  sbxLs: () => sbxLs(),
  sbxCreate: (opts: { sandboxName: string }) => sbxCreate(opts),
  sbxMeasureSandboxPath: () => sbxMeasureSandboxPath(),
  sbxDiagnoseChecks: () => sbxDiagnoseChecks(),
  sbxDiagnose: vi.fn(),
  sbxRm: vi.fn(),
  sbxStop: vi.fn()
}))

const { recreateSandbox } = await import('@main/domain/projectService')

const entry = (name: string, id: string, workspace = hostPath): unknown => ({
  name,
  id,
  agent: 'claude',
  status: 'running',
  workspaces: [workspace]
})

beforeEach(() => {
  saved = [{ ...original }]
  sbxLs.mockReset()
  sbxCreate.mockReset().mockResolvedValue()
  sbxMeasureSandboxPath.mockReset().mockResolvedValue('/new')
  sbxDiagnoseChecks.mockReset().mockResolvedValue(null)
})

describe('recreateSandbox', () => {
  it('同じ名前で作り、id と設定を残して結び付ける', async () => {
    sbxLs.mockResolvedValueOnce([]).mockResolvedValue([entry('app', 'new-id')])
    await recreateSandbox('p1', () => {})
    expect(sbxCreate).toHaveBeenCalledWith(expect.objectContaining({ sandboxName: 'app', hostPath }))
    expect(saved).toEqual([{ ...original, sandboxId: 'new-id', sandboxPath: '/new' }])
  })

  it('名前が別のフォルダのサンドボックスに使われていれば、別の名前で作る', async () => {
    const other = entry('app', 'other', '/elsewhere')
    sbxLs.mockResolvedValueOnce([other]).mockResolvedValue([other, entry('app-2', 'new-id')])
    await recreateSandbox('p1', () => {})
    expect(saved[0]).toMatchObject({ sandboxName: 'app-2', sandboxId: 'new-id' })
  })

  it('登録したサンドボックスがあるとき・付け替えられるものがあるときは作らない', async () => {
    sbxLs.mockResolvedValue([entry('app', 'old-id')])
    await recreateSandbox('p1', () => {})
    sbxLs.mockResolvedValue([entry('app', 'relinkable')])
    await recreateSandbox('p1', () => {})
    expect(sbxCreate).not.toHaveBeenCalled()
    expect(saved).toEqual([original])
  })

  it('同時に呼んでも1つしか作らない', async () => {
    sbxLs.mockResolvedValueOnce([]).mockResolvedValue([entry('app', 'new-id')])
    await Promise.all([recreateSandbox('p1', () => {}), recreateSandbox('p1', () => {})])
    expect(sbxCreate).toHaveBeenCalledTimes(1)
  })

  it('作成に失敗したらプロジェクトを変えない', async () => {
    sbxLs.mockResolvedValue([])
    sbxCreate.mockRejectedValue(new Error('boom'))
    await expect(recreateSandbox('p1', () => {})).rejects.toThrow('boom')
    expect(saved).toEqual([original])
  })

  it('パスの実測に失敗しても、作ったサンドボックスには結び付いている', async () => {
    sbxLs.mockResolvedValueOnce([]).mockResolvedValue([entry('app', 'new-id')])
    sbxMeasureSandboxPath.mockRejectedValue(new Error('pwd failed'))
    await expect(recreateSandbox('p1', () => {})).rejects.toThrow('pwd failed')
    expect(saved[0]).toMatchObject({ sandboxId: 'new-id', sandboxPath: '/old' })
  })

  it('フォルダが無ければ作らない', async () => {
    saved = [{ ...original, hostPath: '/no/such/dir' }]
    await expect(recreateSandbox('p1', () => {})).rejects.toThrow('workspaceMissing')
    expect(sbxCreate).not.toHaveBeenCalled()
  })
})
