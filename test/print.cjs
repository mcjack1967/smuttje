// Run with: npx electron test/print.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, nativeTheme } = require('electron')

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'recipes-print-test-'))
app.setPath('userData', profile)
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }))
require('../electron/main.cjs')
app.whenReady().then(async () => {
  const [main] = BrowserWindow.getAllWindows()
  await new Promise(resolve => main.webContents.once('did-finish-load', resolve))
  nativeTheme.themeSource = 'dark'
  const css = fs.readFileSync(path.join(__dirname, '../src/index.css'), 'utf8')
  const img = fs.readFileSync(path.join(__dirname, '../public/icon-192.png')).toString('base64')
  const html = `<html class="recipe-export"><style>${css}</style><main class="content">
    <article class="page recipe"><h1>Soup</h1><img class="recipe-hero" src="data:image/png;base64,${img}">
    ${'<p>Stir the soup.</p>'.repeat(100)}</article></main></html>`
  const viewer = new BrowserWindow({ show: false })
  await viewer.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`)
  assert.deepEqual(await viewer.webContents.executeJavaScript(`[
    matchMedia('(prefers-color-scheme: dark)').matches,
    getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).color
  ]`), [true, 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'])
  const pdf = await main.webContents.executeJavaScript(`window.desktop.printRecipe(${JSON.stringify(html)})`)
  viewer.destroy()
  const body = Buffer.from(pdf).toString('latin1')
  assert.match(body, /^%PDF-/)
  assert.match(body, /\/Subtype \/Image/)
  assert.ok(body.match(/\/Type \/Page\b/g).length > 1)
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
