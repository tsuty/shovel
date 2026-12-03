import type { SbxLsEntry } from '@shared/types/sbx'
import { findRecreatedSandbox } from '@shared/recreatedSandbox'

const project = { sandboxId: 'old-id', sandboxName: 'demo', hostPath: '/work/demo' }

function entry(overrides: Partial<SbxLsEntry>): SbxLsEntry {
  return { name: 'demo', id: 'new-id', agent: 'claude', status: 'running', workspaces: ['/work/demo'], ...overrides }
}

const opts = {
  sbxAgent: 'claude',
  sameWorkspace: (workspace: string) => workspace === '/work/demo',
  registeredSandboxIds: new Set(['old-id'])
}

describe('findRecreatedSandbox', () => {
  it('名前・ワークスペース・エージェントが一致し ID だけが違えば、それを返す', () => {
    const sandbox = entry({})
    expect(findRecreatedSandbox(project, [entry({ name: 'other', id: 'x' }), sandbox], opts)).toBe(sandbox)
  })

  it('登録した ID がまだあれば null', () => {
    expect(findRecreatedSandbox(project, [entry({ id: 'old-id' }), entry({})], opts)).toBeNull()
  })

  it('名前が違えば null', () => {
    expect(findRecreatedSandbox(project, [entry({ name: 'demo-2' })], opts)).toBeNull()
  })

  it('ワークスペースが違う・無ければ null', () => {
    expect(findRecreatedSandbox(project, [entry({ workspaces: ['/work/other'] })], opts)).toBeNull()
    expect(findRecreatedSandbox(project, [entry({ workspaces: [] })], opts)).toBeNull()
  })

  it('エージェントが違えば null', () => {
    expect(findRecreatedSandbox(project, [entry({ agent: 'codex' })], opts)).toBeNull()
  })

  it('ほかのプロジェクトに登録済みなら null', () => {
    const registered = { ...opts, registeredSandboxIds: new Set(['old-id', 'new-id']) }
    expect(findRecreatedSandbox(project, [entry({})], registered)).toBeNull()
  })
})
