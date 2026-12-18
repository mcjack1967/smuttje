// Google OAuth via Google Identity Services (browser token flow).
//
// Google blocks OAuth inside embedded browsers, so the Android app (nativeAuth.ts)
// and the desktop app (desktopAuth.ts) replace this provider via `setTokenProvider`.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    google?: any
  }
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
const TOKEN_KEY = 'recipes.googleToken'

interface StoredToken {
  token: string
  expiresAt: number
}

export interface OAuthClient {
  clientId: string
  /** Only used by the desktop app's OAuth client */
  clientSecret: string
}

export type TokenProvider = (client: OAuthClient, interactive: boolean) => Promise<string | null>

let scriptPromise: Promise<void> | null = null

export function preloadGoogleScript(): Promise<void> {
  scriptPromise ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      scriptPromise = null
      reject(new Error('Google Identity Services konnte nicht geladen werden'))
    }
    document.head.appendChild(s)
  })
  return scriptPromise
}

function readToken(): StoredToken | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as StoredToken | null
    return t && t.expiresAt - 60_000 > Date.now() ? t : null
  } catch {
    return null
  }
}

export function storeToken(token: string, expiresInSeconds: number) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt: Date.now() + expiresInSeconds * 1000 }))
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

export function hasValidToken(): boolean {
  return readToken() !== null
}

const gisTokenProvider: TokenProvider = async ({ clientId }, interactive) => {
  const cached = readToken()
  if (cached) return cached.token
  if (!interactive) return null
  // Must stay synchronous until requestAccessToken when possible, otherwise
  // browsers block the popup because the user gesture is lost.
  if (!window.google?.accounts?.oauth2) await preloadGoogleScript()
  return new Promise<string>((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error))
        storeToken(resp.access_token, Number(resp.expires_in) || 3600)
        resolve(resp.access_token)
      },
      error_callback: (err: any) => reject(new Error(err?.message || err?.type || 'OAuth error')),
    })
    client.requestAccessToken({ prompt: '' })
  })
}

export function readCachedToken(): string | null {
  return readToken()?.token ?? null
}

let provider: TokenProvider = gisTokenProvider
let onRevoke: (() => void) | null = null

export function setTokenProvider(p: TokenProvider, revokeHandler?: () => void) {
  provider = p
  onRevoke = revokeHandler ?? null
}

export function getToken(client: OAuthClient, interactive: boolean) {
  return provider(client, interactive)
}

export function revoke() {
  const t = readToken()
  clearToken()
  if (onRevoke) return onRevoke()
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.token, () => {})
}
