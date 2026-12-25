import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  PRUNE_ADAPTERS_SCRIPT,
  REINSTALL_BUSY_EXIT_CODE,
  REMOVE_ADAPTERS_SCRIPT,
  adapterBrokenMessage,
  isAdapterBrokenError,
  parseAdapterBrokenMessage,
  parseFreeDiskMb
} from '@shared/acpCache'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/** 実際に動いているアダプタとぶつからない、テスト専用のパッケージ名。 */
const PKG = '@shovel-test/fake-adapter'
const onLinux = process.platform === 'linux'

let home: string
const children: ChildProcess[] = []

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'shovel-acp-cache-'))
})
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL')
  rmSync(home, { recursive: true, force: true })
})

/** `_npx/<name>` を作る。`minutesAgo` は最後に更新した時刻。 */
function addPackage(name: string, dependencies: Record<string, string>, minutesAgo = 60): string {
  const dir = path.join(home, '.npm/_npx', name)
  for (const dep of Object.keys(dependencies)) mkdirSync(path.join(dir, 'node_modules', dep), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies }, null, 2))
  const time = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(dir, time, time)
  return dir
}

function run(script: string, ...args: string[]): { code: number | null; stdout: string } {
  const env = { PATH: process.env['PATH'], HOME: home }
  const result = spawnSync('sh', ['-c', script, 'sh', PKG, ...args], { env, encoding: 'utf8' })
  return { code: result.status, stdout: result.stdout }
}

/** コマンドラインに `arg` を含むプロセスを動かしておく。 */
async function runProcessWith(arg: string): Promise<void> {
  const child = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => {}, 60000)', arg])
  children.push(child)
  await new Promise((resolve) => child.stdout.once('data', resolve))
}

const remaining = (): string[] => readdirSync(path.join(home, '.npm/_npx')).sort()

describe('PRUNE_ADAPTERS_SCRIPT', () => {
  it('removes only the adapter versions that are not kept', () => {
    addPackage('old', { [PKG]: '^0.1.0' })
    addPackage('similar', { [PKG]: '^0.11.0' })
    addPackage('previous', { [PKG]: '^0.2.0' })
    addPackage('current', { [PKG]: '0.3.0' })
    addPackage('other', { prettier: '^3.0.0' })
    const result = run(PRUNE_ADAPTERS_SCRIPT, '0.3.0', '0.2.0')
    expect(result.code).toBe(0)
    expect(result.stdout.trim().split('\n').sort()).toEqual(['0.1.0', '0.11.0'])
    expect(remaining()).toEqual(['current', 'other', 'previous'])
    expect(readdirSync(path.join(home, '.npm'))).toEqual(['_npx'])
  })

  it('keeps recent directories, and everything when no version is given', () => {
    addPackage('recent', { [PKG]: '^0.1.0' }, 1)
    addPackage('old', { [PKG]: '^0.1.1' })
    run(PRUNE_ADAPTERS_SCRIPT)
    expect(remaining()).toEqual(['old', 'recent'])
    run(PRUNE_ADAPTERS_SCRIPT, '0.3.0')
    expect(remaining()).toEqual(['recent'])
  })

  it('succeeds without an npx cache', () => {
    expect(run(PRUNE_ADAPTERS_SCRIPT, '0.3.0')).toEqual({ code: 0, stdout: '' })
  })

  it.skipIf(!onLinux)('keeps versions that are running or starting', async () => {
    const running = addPackage('running', { [PKG]: '^0.1.0' })
    addPackage('starting', { [PKG]: '^0.1.1' })
    addPackage('old', { [PKG]: '^0.1.2' })
    await runProcessWith(`${running}/node_modules/.bin/fake-adapter`)
    await runProcessWith(`${PKG}@0.1.1`)
    run(PRUNE_ADAPTERS_SCRIPT, '0.3.0')
    expect(remaining()).toEqual(['running', 'starting'])
  })
})

describe('REMOVE_ADAPTERS_SCRIPT', () => {
  it('removes every adapter version and the download cache, but not other packages', () => {
    addPackage('current', { [PKG]: '^0.3.0' }, 1)
    addPackage('old', { [PKG]: '^0.1.0' })
    addPackage('other', { prettier: '^3.0.0' })
    mkdirSync(path.join(home, '.npm/_cacache/tmp'), { recursive: true })
    expect(run(REMOVE_ADAPTERS_SCRIPT).code).toBe(0)
    expect(remaining()).toEqual(['other'])
    expect(readdirSync(path.join(home, '.npm'))).toEqual(['_npx'])
  })

  it.skipIf(!onLinux)(
    'removes nothing while an adapter is running',
    async () => {
      const dir = addPackage('current', { [PKG]: '^0.3.0' })
      addPackage('old', { [PKG]: '^0.1.0' })
      await runProcessWith(`${dir}/node_modules/.bin/fake-adapter`)
      expect(run(REMOVE_ADAPTERS_SCRIPT).code).toBe(REINSTALL_BUSY_EXIT_CODE)
      expect(existsSync(dir)).toBe(true)
      expect(remaining()).toEqual(['current', 'old'])
    },
    20_000
  )
})

describe('adapter errors', () => {
  it('finds the missing binary in the data of an ACP error', () => {
    const err = Object.assign(new Error('Internal error'), {
      data: { details: 'Claude native binary not found for linux-arm64. Reinstall …' }
    })
    expect(isAdapterBrokenError(err)).toBe(true)
    expect(isAdapterBrokenError(new Error('Internal error'))).toBe(false)
  })

  it('round-trips the free space through an IPC-wrapped message', () => {
    const wrap = (message: string): string => `Error invoking remote method 'session:openTab': Error: ${message}`
    expect(parseAdapterBrokenMessage(wrap(adapterBrokenMessage(725)))).toEqual({ freeMb: 725 })
    expect(parseAdapterBrokenMessage(wrap(adapterBrokenMessage(null)))).toEqual({ freeMb: null })
    expect(parseAdapterBrokenMessage('something else')).toBeNull()
  })

  it('reads the output of df', () => {
    expect(parseFreeDiskMb('742400\n')).toBe(725)
    expect(parseFreeDiskMb('')).toBeNull()
  })
})
