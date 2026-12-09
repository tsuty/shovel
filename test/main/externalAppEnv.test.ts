import { externalAppEnv } from '@main/domain/externalAppEnv'

describe('externalAppEnv', () => {
  it('removes Electron-only variables', () => {
    expect(externalAppEnv({ ELECTRON_RUN_AS_NODE: '1', HOME: '/h', PATH: '/usr/bin' }, ':')).toEqual({
      HOME: '/h',
      PATH: '/usr/bin'
    })
  })

  it('strips AppImage paths when running from an AppImage', () => {
    const env = externalAppEnv(
      {
        APPIMAGE: '/h/shovel.AppImage',
        APPDIR: '/tmp/.mount_x',
        ARGV0: 'shovel',
        PATH: '/tmp/.mount_x/usr/bin:/usr/bin',
        LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib',
        XDG_DATA_DIRS: '/tmp/.mount_x/usr/share:/usr/share'
      },
      ':'
    )
    expect(env).toEqual({ PATH: '/usr/bin', XDG_DATA_DIRS: '/usr/share' })
  })

  it('leaves paths alone outside an AppImage', () => {
    expect(externalAppEnv({ APPDIR: '/x', PATH: '/x/bin' }, ':')).toEqual({ APPDIR: '/x', PATH: '/x/bin' })
  })
})
