// Native Google sign-in for the Android app (Capacitor), since Google blocks
// the browser OAuth flow inside WebViews.
import { SocialLogin } from '@capgo/capacitor-social-login'
import { DRIVE_SCOPE, readCachedToken, setTokenProvider, storeToken } from './auth'

const SIGNED_IN_KEY = 'recipes.nativeSignedIn'
// Google access tokens live one hour; the plugin doesn't report the expiry.
const TOKEN_LIFETIME_S = 3600

let initializedFor: string | null = null

async function ensureInitialized(clientId: string) {
  if (initializedFor === clientId) return
  await SocialLogin.initialize({ google: { webClientId: clientId } })
  initializedFor = clientId
}

async function login(clientId: string, interactive: boolean): Promise<string | null> {
  await ensureInitialized(clientId)
  const res = await SocialLogin.login({
    provider: 'google',
    options: interactive
      ? { scopes: [DRIVE_SCOPE] }
      : { scopes: [DRIVE_SCOPE], style: 'bottom', filterByAuthorizedAccounts: true, autoSelectEnabled: true },
  })
  const token = res.result.responseType === 'online' ? res.result.accessToken?.token : undefined
  if (!token) throw new Error('Google did not return an access token')
  storeToken(token, TOKEN_LIFETIME_S)
  localStorage.setItem(SIGNED_IN_KEY, '1')
  return token
}

export function installNativeAuth() {
  setTokenProvider(
    async ({ clientId }, interactive) => {
      const cached = readCachedToken()
      if (cached) return cached
      if (interactive) return login(clientId, true)
      // Silently renew the expired token for a previously signed-in account.
      if (!localStorage.getItem(SIGNED_IN_KEY)) return null
      try {
        return await login(clientId, false)
      } catch {
        return null
      }
    },
    () => {
      localStorage.removeItem(SIGNED_IN_KEY)
      if (initializedFor) SocialLogin.logout({ provider: 'google' }).catch(() => {})
    },
  )
}
