import { Capacitor } from '@capacitor/core'
import { SocialLogin } from '@capgo/capacitor-social-login'
import { isDesktop } from './desktopAuth'

const authority = 'https://login.microsoftonline.com/common/oauth2/v2.0'
const scope = 'https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access'
const sessionKey = (id: string) => `recipes.onedrive.session.${id}`
const knownKey = (id: string) => `recipes.onedrive.connected.${id}`
const providerId = (id: string) => `onedrive-${id}`

function cached(id: string): string | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(sessionKey(id)) ?? 'null')
    return stored?.expiresAt > Date.now() + 60_000 ? stored.token : null
  } catch { return null }
}

export const hasOneDriveSession = (id: string) => !!localStorage.getItem(knownKey(id))

async function initialize(id: string) {
  await SocialLogin.initialize({ oauth2: { [providerId(id)]: {
    appId: id, authorizationEndpoint: `${authority}/authorize`, tokenEndpoint: `${authority}/token`,
    redirectUrl: Capacitor.isNativePlatform() ? 'de.recipes.app://oauth/onedrive'
      : new URL('index.html', window.location.href).href,
    scope, responseType: 'code', pkceEnabled: true, androidUseCustomTabs: true, prompt: 'select_account',
  } } })
}

export async function oneDriveToken(id: string, interactive: boolean): Promise<string | null> {
  if (!id) return null
  const known = hasOneDriveSession(id)
  const token = known && cached(id)
  if (token) return token
  if (!interactive && !known) return null
  let result
  if (isDesktop()) {
    result = await window.desktop!.getToken({ provider: 'onedrive', clientId: id, clientSecret: '', interactive })
  } else {
    await initialize(id)
    const options = { provider: 'oauth2' as const, providerId: providerId(id) }
    const login = interactive
      ? (await SocialLogin.login({ provider: 'oauth2', options: { providerId: options.providerId } })).result
      : await SocialLogin.refreshToken(options).catch(() => null)
    result = login?.accessToken?.token ? { token: login.accessToken.token, expiresIn: login.expiresIn ?? 3600 } : null
  }
  if (!result) return null
  sessionStorage.setItem(sessionKey(id), JSON.stringify({ token: result.token, expiresAt: Date.now() + result.expiresIn * 1000 }))
  localStorage.setItem(knownKey(id), '1')
  return result.token
}

export async function disconnectOneDrive(id: string) {
  localStorage.removeItem(knownKey(id))
  sessionStorage.removeItem(sessionKey(id))
  if (isDesktop()) return window.desktop!.signOut('onedrive')
  await initialize(id)
  await SocialLogin.logout({ provider: 'oauth2', providerId: providerId(id) })
}
