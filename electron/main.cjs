// Electron desktop shell: serves the built web app (dist/) from a privileged
// app:// origin and provides native OS keychain storage + CORS-free WebDAV,
// SFTP, and local network path sync backends.
const { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } = require('electron')
const fs = require('node:fs')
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
const WEBDAV_METHODS = new Set(['PROPFIND', 'MKCOL', 'GET', 'PUT', 'DELETE', 'HEAD'])
const KEYCHAIN_SENTINEL = '__DESKTOP_KEYCHAIN__'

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

// ---- WebDAV password storage & HTTP proxy -----------------------------------

const webdavAuthFile = () => path.join(app.getPath('userData'), 'webdav-auth.bin')

function readWebDavPassword() {
  try {
    return safeStorage.decryptString(fs.readFileSync(webdavAuthFile()))
  } catch {
    return ''
  }
}

function writeWebDavPassword(password) {
  fs.writeFileSync(webdavAuthFile(), safeStorage.encryptString(String(password)))
}

function deleteWebDavPassword() {
  fs.rmSync(webdavAuthFile(), { force: true })
}

function resolveWebDavHeaders(headers) {
  const out = { ...(headers || {}) }
  const authKey = Object.keys(out).find((k) => k.toLowerCase() === 'authorization')
  if (authKey && typeof out[authKey] === 'string' && out[authKey].startsWith('Basic ')) {
    const decoded = Buffer.from(out[authKey].slice(6), 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    if (colon >= 0 && decoded.slice(colon + 1) === KEYCHAIN_SENTINEL) {
      const user = decoded.slice(0, colon)
      out[authKey] = `Basic ${Buffer.from(`${user}:${readWebDavPassword()}`, 'utf8').toString('base64')}`
    }
  }
  return out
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
  const password = raw && raw !== KEYCHAIN_SENTINEL ? raw : readSftpPassword()
  return { ...config, password }
}

// ---- WebDAV IPC -------------------------------------------------------------

ipcMain.handle('webdav:savePassword', (event, password) => {
  assertMainWindow(event)
  writeWebDavPassword(password)
})
ipcMain.handle('webdav:hasPassword', (event) => {
  assertMainWindow(event)
  return Boolean(readWebDavPassword())
})
ipcMain.handle('webdav:clearPassword', (event) => {
  assertMainWindow(event)
  deleteWebDavPassword()
})
ipcMain.handle('webdav:request', async (event, req) => {
  assertMainWindow(event)
  const parsed = new URL(req.url)
  if (parsed.protocol !== 'https:') throw new Error('WebDAV URL must use https://')
  const method = String(req.method || 'GET').toUpperCase()
  if (!WEBDAV_METHODS.has(method)) throw new Error(`Unsupported WebDAV method: ${method}`)
  const init = {
    method,
    headers: resolveWebDavHeaders(req.headers),
  }
  if (req.body !== undefined) {
    init.body = typeof req.body === 'string' ? req.body : Buffer.from(req.body)
  }
  const res = await fetch(parsed.toString(), init)
  const headers = {}
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v
  })
  return {
    status: res.status,
    headers,
    body: new Uint8Array(await res.arrayBuffer()),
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
