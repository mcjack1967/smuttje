import { beforeEach, expect, it, vi } from 'vitest'
import { disconnectOneDrive, oneDriveToken } from './oneDriveAuth'

const plugin = vi.hoisted(() => ({ initialize: vi.fn(), login: vi.fn(), refreshToken: vi.fn(), logout: vi.fn() }))
vi.mock('@capgo/capacitor-social-login', () => ({ SocialLogin: plugin }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))

function storage() {
  const values = new Map<string, string>()
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k) }
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  vi.stubGlobal('window', { location: { href: 'https://recipes.example.invalid/app/#/settings' } })
})

it('uses public-client PKCE for the deployed app path, caches and renews only the selected app session', async () => {
  plugin.login.mockResolvedValue({ result: { accessToken: { token: 'test-1' }, expiresIn: 3600 } })
  expect(await oneDriveToken('app-A', false)).toBeNull()
  expect(plugin.initialize).not.toHaveBeenCalled()
  expect(await oneDriveToken('app-A', true)).toBe('test-1')
  expect(plugin.initialize.mock.calls[0][0].oauth2['onedrive-app-A']).toMatchObject({
    appId: 'app-A', redirectUrl: 'https://recipes.example.invalid/app/index.html',
    responseType: 'code', pkceEnabled: true, scope: 'https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access',
  })
  expect(await oneDriveToken('app-A', false)).toBe('test-1')
  expect(await oneDriveToken('app-B', false)).toBeNull()
  expect(plugin.refreshToken).not.toHaveBeenCalled()
  vi.stubGlobal('sessionStorage', storage())
  plugin.refreshToken.mockResolvedValue({ accessToken: { token: 'renewed' }, expiresIn: 3600 })
  expect(await oneDriveToken('app-A', false)).toBe('renewed')
  await disconnectOneDrive('app-A')
  expect(plugin.logout).toHaveBeenCalledWith({ provider: 'oauth2', providerId: 'onedrive-app-A' })
  expect(await oneDriveToken('app-A', false)).toBeNull()
})

it('routes desktop login and sign-out through the Microsoft-specific bridge, without a secret', async () => {
  const desktop = { getToken: vi.fn().mockResolvedValue({ token: 'desktop-test', expiresIn: 3600 }), signOut: vi.fn() }
  vi.stubGlobal('window', { desktop })
  expect(await oneDriveToken('app-A', true)).toBe('desktop-test')
  expect(desktop.getToken).toHaveBeenCalledWith({ provider: 'onedrive', clientId: 'app-A', clientSecret: '', interactive: true })
  await disconnectOneDrive('app-A')
  expect(desktop.signOut).toHaveBeenCalledWith('onedrive')
  expect(plugin.login).not.toHaveBeenCalled()
})
