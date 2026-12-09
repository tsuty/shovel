import {
  appAppliesTo,
  buildLaunchCommand,
  expandArgs,
  findUnknownVariables,
  matchesNamePattern,
  parseOpenWithError,
  openWithErrorMessage,
  sanitizeOpenWithApps,
  splitLines,
  usesTarget,
  validateOpenWithApp,
  type OpenWithApp
} from '@shared/openWith'

function app(patch: Partial<OpenWithApp> = {}): OpenWithApp {
  return {
    id: 'a',
    name: 'Excel',
    path: '/Applications/Microsoft Excel.app',
    args: ['$target'],
    forFiles: true,
    forDirs: false,
    patterns: [],
    ...patch
  }
}

describe('expandArgs', () => {
  it('replaces $target and ${target}, keeping each element one argument', () => {
    expect(expandArgs(['$target', '--file=${target}x', '-n'], '/a b/"c".xls')).toEqual([
      '/a b/"c".xls',
      '--file=/a b/"c".xlsx',
      '-n'
    ])
  })

  it('treats $$ as a literal $ and a lone $ as itself', () => {
    expect(expandArgs(['$$target', 'cost $', '$1'], '/t')).toEqual(['$target', 'cost $', '$1'])
  })

  it('does not treat $targetX as $target', () => {
    expect(findUnknownVariables(['$targetX'])).toEqual(['$targetX'])
  })
})

describe('findUnknownVariables', () => {
  it('reports other variables and unclosed braces', () => {
    expect(findUnknownVariables(['$HOME/x', '${dir}', '${target', '$target'])).toEqual(['$HOME', '${dir}', '${target'])
  })
})

describe('usesTarget', () => {
  it('detects $target in any argument', () => {
    expect(usesTarget(['-a', '${target}'])).toBe(true)
    expect(usesTarget(['$$target'])).toBe(false)
    expect(usesTarget([])).toBe(false)
  })
})

describe('matchesNamePattern', () => {
  it('matches the whole name with * and ?, case-insensitively', () => {
    expect(matchesNamePattern('report.XLSX', '*.xls*')).toBe(true)
    expect(matchesNamePattern('report.xls', '*.xls*')).toBe(true)
    expect(matchesNamePattern('report.csv', '*.xls*')).toBe(false)
    expect(matchesNamePattern('a.tar.gz', '*.tar.gz')).toBe(true)
    expect(matchesNamePattern('Makefile', 'makefile')).toBe(true)
    expect(matchesNamePattern('a1.txt', 'a?.txt')).toBe(true)
    expect(matchesNamePattern('a12.txt', 'a?.txt')).toBe(false)
  })

  it('treats regex characters literally', () => {
    expect(matchesNamePattern('a+b(1).md', 'a+b(1).md')).toBe(true)
    expect(matchesNamePattern('aXmd', 'a.md')).toBe(false)
  })
})

describe('appAppliesTo', () => {
  it('uses patterns for files and ignores them for folders', () => {
    const excel = app({ patterns: ['*.xls*'], forDirs: false })
    expect(appAppliesTo(excel, { name: 'a.xlsx', isDir: false })).toBe(true)
    expect(appAppliesTo(excel, { name: 'a.md', isDir: false })).toBe(false)
    expect(appAppliesTo(excel, { name: 'docs', isDir: true })).toBe(false)
    const editor = app({ forDirs: true })
    expect(appAppliesTo(editor, { name: 'a.md', isDir: false })).toBe(true)
    expect(appAppliesTo(editor, { name: 'docs.xlsx', isDir: true })).toBe(true)
    expect(appAppliesTo(app({ forFiles: false, forDirs: true }), { name: 'a.md', isDir: false })).toBe(false)
  })
})

describe('splitLines', () => {
  it('drops blank lines and trims', () => {
    expect(splitLines(' *.md \r\n\n*.txt\n')).toEqual(['*.md', '*.txt'])
  })
})

describe('validateOpenWithApp', () => {
  it('reports each problem', () => {
    expect(validateOpenWithApp(app(), 'darwin')).toEqual([])
    expect(validateOpenWithApp(app({ name: ' ', path: '', forFiles: false, args: ['$dir'] }), 'linux')).toEqual([
      'nameEmpty',
      'pathEmpty',
      'noTarget',
      'unknownVariable'
    ])
    expect(validateOpenWithApp(app({ path: 'C:\\tools\\run.CMD' }), 'win32')).toEqual(['batchFile'])
    expect(validateOpenWithApp(app({ path: '/x/run.cmd' }), 'linux')).toEqual([])
  })
})

describe('buildLaunchCommand', () => {
  it('uses open -a for a macOS app bundle', () => {
    expect(buildLaunchCommand(app({ path: '/Applications/Microsoft Excel.app/' }), '/p/a.xls', 'darwin')).toEqual({
      command: 'open',
      args: ['-a', '/Applications/Microsoft Excel.app', '/p/a.xls']
    })
  })

  it('runs other paths directly', () => {
    expect(buildLaunchCommand(app({ path: '/usr/bin/code', args: ['-n', '$target'] }), '/p', 'linux')).toEqual({
      command: '/usr/bin/code',
      args: ['-n', '/p']
    })
    expect(buildLaunchCommand(app({ path: '/x/Foo.app', args: [] }), '/p', 'linux')).toEqual({
      command: '/x/Foo.app',
      args: []
    })
  })
})

describe('sanitizeOpenWithApps', () => {
  it('keeps well-formed entries only, without duplicate ids', () => {
    const good = app()
    expect(sanitizeOpenWithApps([good, { ...good }, { id: 'b' }, null, { ...good, id: 'c', args: [1] }])).toEqual([good])
    expect(sanitizeOpenWithApps('x')).toEqual([])
  })
})

describe('openWithErrorMessage', () => {
  it('round-trips through an IPC error prefix', () => {
    const message = `Error invoking remote method 'openWith:open': Error: ${openWithErrorMessage('missing', '/a:b')}`
    expect(parseOpenWithError(message)).toEqual({ reason: 'missing', detail: '/a:b' })
    expect(parseOpenWithError('other')).toBeNull()
  })
})
