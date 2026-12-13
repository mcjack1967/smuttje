import { Capacitor } from '@capacitor/core'

async function printInBrowser(html: string) {
  document.querySelector('iframe[data-recipe-print]')?.remove()
  const frame = document.createElement('iframe')
  frame.dataset.recipePrint = ''
  frame.title = 'Recipe print preview'
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0'
  const loaded = new Promise<void>((resolve, reject) => {
    frame.onload = () => resolve()
    frame.onerror = () => reject(new Error('Cannot open recipe print preview'))
  })
  frame.srcdoc = html
  document.body.append(frame)
  try {
    await loaded
    const preview = frame.contentWindow
    if (!preview) throw new Error('Recipe print preview is unavailable')
    await Promise.all([preview.document.fonts.ready, ...Array.from(preview.document.images, image => image.decode())])
    preview.addEventListener('afterprint', () => frame.remove(), { once: true })
    preview.focus()
    preview.print()
  } catch (e) {
    frame.remove()
    throw e
  }
}

export async function printRecipe(html: string, name: string) {
  if (Capacitor.isNativePlatform()) {
    const { PdfGenerator } = await import('@capgo/capacitor-pdf-generator')
    await PdfGenerator.fromData({ data: html, documentSize: 'A4', type: 'share', fileName: name })
    return 'shared'
  }
  if (window.desktop) {
    const bytes = await window.desktop.printRecipe(html)
    return new File([new Uint8Array(bytes)], name, { type: 'application/pdf' })
  }
  await printInBrowser(html)
  return 'print'
}
