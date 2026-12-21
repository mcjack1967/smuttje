// Electron desktop shell: serves the built web app (dist/) from a privileged
// app:// origin and handles Google sign-in, which Google blocks inside embedded
// browsers. Sign-in uses the OAuth flow for installed apps: the system browser
// redirects to a temporary loopback server (PKCE), and the refresh token is kept
// encrypted (safeStorage) so later sessions renew access silently.
const { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const networkBackend = require('./networkPath.cjs')

let sftpBackend = null
const getSftpBackend = () => (sftpBackend ??= require('./sftp.cjs'))

process.on('uncaughtException', (err) => {
  const detail = err instanceof Error ? err.stack || err.message : String(err)
  if (app.isReady()) {
    dialog.showErrorBox('Smuttje', detail)
  } else {
    console.error(detail)
  }
})

const SCHEME = 'app'
const ORIGIN = `${SCHEME}://recipes`
const DIST = path.join(__dirname, '..', 'dist')
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
const LOGIN_TIMEOUT_MS = 5 * 60_000

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
])

let win = null

// ---- Static files -----------------------------------------------------------

function serveDist() {
  protocol.handle(SCHEME, (request) => {
    const file = path.normalize(path.join(DIST, decodeURIComponent(new URL(request.url).pathname)))
    if (!file.startsWith(DIST + path.sep)) return new Response('Not found', { status: 404 })
    const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(DIST, 'index.html')
    return net.fetch(pathToFileURL(target).toString())
  })
}

// ---- Refresh token storage --------------------------------------------------

const authFile = () => path.join(app.getPath('userData'), 'google-auth.bin')

function readAuth() {
  try {
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(authFile())))
  } catch {
    return null
  }
}

function writeAuth(data) {
  fs.writeFileSync(authFile(), safeStorage.encryptString(JSON.stringify(data)))
}

function deleteAuth() {
  fs.rmSync(authFile(), { force: true })
}

// ---- SFTP password storage (encrypted via OS keychain / safeStorage) --------

const sftpAuthFile = () => path.join(app.getPath('userData'), 'sftp-auth.bin')

function readSftpPassword() {
  try {
    return safeStorage.decryptString(fs.readFileSync(sftpAuthFile()))
  } catch {
    return ''
  }
}

function writeSftpPassword(password) {
  fs.writeFileSync(sftpAuthFile(), safeStorage.encryptString(String(password)))
}

function deleteSftpPassword() {
  fs.rmSync(sftpAuthFile(), { force: true })
}

function assertMainWindow(event) {
  if (
    event.sender !== win?.webContents ||
    event.senderFrame !== win.webContents.mainFrame ||
    !event.senderFrame.url.startsWith(`${ORIGIN}/`)
  ) {
    throw new Error('Unauthorized IPC request')
  }
}

function resolveSftpConfig(config) {
  const raw = config?.password
  const password = raw && raw !== '__DESKTOP_KEYCHAIN__' ? raw : readSftpPassword()
  return { ...config, password }
}

// ---- Google OAuth (installed app, loopback + PKCE) --------------------------

const base64url = (buf) => buf.toString('base64url')

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(body.error_description || body.error || `Token request failed (${res.status})`)
    err.code = body.error
    throw err
  }
  return body
}

const resultPage = (ok) =>
  `<!doctype html><meta charset="utf-8"><title>Smuttje</title>
  <body style="font-family:-apple-system,sans-serif;text-align:center;padding-top:20vh">
  <h2>${ok ? '✓ Angemeldet / Signed in' : 'Anmeldung fehlgeschlagen / Sign-in failed'}</h2>
  <p>${ok ? 'Du kannst dieses Fenster schließen. / You can close this window.' : ''}</p></body>`

function waitForAuthCode(clientId) {
  const verifier = base64url(crypto.randomBytes(32))
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest())
  const state = base64url(crypto.randomBytes(16))
  return new Promise((resolve, reject) => {
    let redirectUri = ''
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (url.pathname !== '/') return res.writeHead(404).end()
      if (url.searchParams.get('state') !== state) return res.writeHead(400).end()
      const code = url.searchParams.get('code')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(resultPage(!!code))
      finish()
      if (win) {
        if (win.isMinimized()) win.restore()
        win.focus()
      }
      if (code) resolve({ code, verifier, redirectUri })
      else reject(new Error(url.searchParams.get('error') || 'Sign-in failed'))
    })
    const timer = setTimeout(() => {
      finish()
      reject(new Error('Sign-in timed out'))
    }, LOGIN_TIMEOUT_MS)
    const finish = () => {
      clearTimeout(timer)
      server.close()
    }
    server.on('error', (e) => {
      finish()
      reject(e)
    })
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      auth.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: DRIVE_SCOPE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
      }).toString()
      void shell.openExternal(auth.toString())
    })
  })
}

async function interactiveLogin(clientId, clientSecret) {
  const { code, verifier, redirectUri } = await waitForAuthCode(clientId)
  const tokens = await tokenRequest({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  })
  if (tokens.refresh_token) writeAuth({ clientId, refreshToken: tokens.refresh_token })
  return tokens
}

async function silentRefresh(clientId, clientSecret) {
  const stored = readAuth()
  if (!stored || stored.clientId !== clientId) return null
  try {
    const tokens = await tokenRequest({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: stored.refreshToken,
      grant_type: 'refresh_token',
    })
    if (tokens.refresh_token) writeAuth({ clientId, refreshToken: tokens.refresh_token })
    return tokens
  } catch (e) {
    // Revoked or expired refresh token: the user has to sign in again.
    if (e.code === 'invalid_grant') {
      deleteAuth()
      return null
    }
    throw e
  }
}

const pendingLogins = new Map()

ipcMain.handle('auth:getToken', async (_event, { clientId, clientSecret, interactive }) => {
  if (!clientId) return null
  const refreshed = await silentRefresh(clientId, clientSecret)
  let tokens = refreshed
  if (!tokens && interactive) {
    const key = `google:${clientId}`
    if (!pendingLogins.has(key)) pendingLogins.set(key, interactiveLogin(clientId, clientSecret).finally(() => pendingLogins.delete(key)))
    tokens = await pendingLogins.get(key)
  }
  return tokens ? { token: tokens.access_token, expiresIn: Number(tokens.expires_in) || 3600 } : null
})

ipcMain.handle('auth:signOut', async () => {
  const stored = readAuth()
  deleteAuth()
  if (stored) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(stored.refreshToken)}`, { method: 'POST' }).catch(
      () => {},
    )
  }
})

// ---- Window -----------------------------------------------------------------

ipcMain.handle('recipe:print', (event, html) => {
  assertMainWindow(event)
  if (typeof html !== 'string') throw new Error('Invalid recipe print request')
  return require('./print.cjs').printRecipe(html)
})

// ---- SFTP & Network Path NAS sync -------------------------------------------

ipcMain.handle('sftp:savePassword', (event, password) => {
  assertMainWindow(event)
  writeSftpPassword(password)
})
ipcMain.handle('sftp:hasPassword', (event) => {
  assertMainWindow(event)
  return Boolean(readSftpPassword())
})
ipcMain.handle('sftp:clearPassword', (event) => {
  assertMainWindow(event)
  deleteSftpPassword()
})
ipcMain.handle('sftp:test', (event, config) => {
  assertMainWindow(event)
  return getSftpBackend().test(resolveSftpConfig(config))
})
ipcMain.handle('sftp:list', (event, config) => {
  assertMainWindow(event)
  return getSftpBackend().list(resolveSftpConfig(config))
})
ipcMain.handle('sftp:mkdir', (event, config, relPath) => {
  assertMainWindow(event)
  return getSftpBackend().mkdir(resolveSftpConfig(config), relPath)
})
ipcMain.handle('sftp:read', (event, config, relPath) => {
  assertMainWindow(event)
  return getSftpBackend().read(resolveSftpConfig(config), relPath)
})
ipcMain.handle('sftp:write', (event, config, relPath, data) => {
  assertMainWindow(event)
  return getSftpBackend().write(resolveSftpConfig(config), relPath, data)
})
ipcMain.handle('sftp:remove', (event, config, relPath) => {
  assertMainWindow(event)
  return getSftpBackend().remove(resolveSftpConfig(config), relPath)
})

ipcMain.handle('networkPath:pickFolder', async (event) => {
  assertMainWindow(event)
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
})
ipcMain.handle('networkPath:test', (event, rootPath) => {
  assertMainWindow(event)
  return networkBackend.test(rootPath)
})
ipcMain.handle('networkPath:list', (event, rootPath) => {
  assertMainWindow(event)
  return networkBackend.list(rootPath)
})
ipcMain.handle('networkPath:mkdir', (event, rootPath, relPath) => {
  assertMainWindow(event)
  return networkBackend.mkdir(rootPath, relPath)
})
ipcMain.handle('networkPath:read', (event, rootPath, relPath) => {
  assertMainWindow(event)
  return networkBackend.read(rootPath, relPath)
})
ipcMain.handle('networkPath:write', (event, rootPath, relPath, data) => {
  assertMainWindow(event)
  return networkBackend.write(rootPath, relPath, data)
})
ipcMain.handle('networkPath:remove', (event, rootPath, relPath) => {
  assertMainWindow(event)
  return networkBackend.remove(rootPath, relPath)
})

function openExternal(url) {
  if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 360,
    minHeight: 500,
    title: 'Smuttje',
    backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN)) {
      event.preventDefault()
      openExternal(url)
    }
  })
  win.on('closed', () => (win = null))
  void win.loadURL(`${ORIGIN}/index.html`)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.whenReady().then(() => {
    serveDist()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
