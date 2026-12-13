const { BrowserWindow, session } = require('electron')
const { randomUUID } = require('node:crypto')

const documents = new Map()
let printSession

async function printRecipe(html) {
  if (!printSession) {
    printSession = session.fromPartition('recipe-print')
    printSession.protocol.handle('https', request => {
      const body = documents.get(request.url)
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; frame-src 'none'; base-uri 'none'" },
      })
    })
  }
  const url = `https://print.invalid/${randomUUID()}`
  const preview = new BrowserWindow({ show: false, webPreferences: {
    session: printSession, sandbox: true, javascript: false, nodeIntegration: false,
  } })
  documents.set(url, html)
  try {
    preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    preview.webContents.on('will-navigate', e => e.preventDefault())
    await preview.loadURL(url)
    await preview.webContents.executeJavaScriptInIsolatedWorld(1, [{ code: 'Promise.all([document.fonts.ready, ...Array.from(document.images, i => i.decode())]).then(() => true)' }])
    return await preview.webContents.printToPDF({ pageSize: 'A4', printBackground: true, displayHeaderFooter: false })
  } finally {
    documents.delete(url)
    preview.destroy()
  }
}

module.exports = { printRecipe }
