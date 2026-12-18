import { Capacitor } from '@capacitor/core'
import { Share } from '@capacitor/share'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { stripLinks } from '../domain/links'
import { safeFileName } from '../domain/recipe'
import type { ShareFormat } from '../storage/settings'
import type { RecipeViewSource } from './shareHtml'

/** Recipe markdown as shareable text: local image references are useless to the recipient. */
export function shareText(markdown: string): string {
  return stripLinks(markdown)
    .replace(/^---\n[\s\S]*?\n---\n/, (fm) => fm.replace(/^---\n|---\n$/g, ''))
    .replace(/^<!--\n([\s\S]*?)\n-->\n?/m, (_, meta: string) =>
      meta
        .split('\n')
        .filter((l) => !/:\s*(0|false|\[\])?\s*$/i.test(l))
        .map((l) => `${l.replace(/\[(.*)\]/, '$1')}\n`)
        .join(''),
    )
    .replace(/^```[^\n]*\n([\s\S]*?)```\n?/m, '$1')
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function recipeFile(title: string, markdown: string, format: 'html' | 'markdown', source?: RecipeViewSource) {
  const name = safeFileName(title)
  if (format !== 'markdown') {
    if (!source) throw new Error('Recipe view is unavailable')
    const { recipeHtml } = await import('./shareHtml')
    return new File([await recipeHtml(title, source)], `${name}.html`, { type: 'text/html' })
  }
  const cleaned = shareText(markdown.replace(/\r\n?/g, '\n'))
  const text = /^#\s+\S/m.test(cleaned) ? cleaned : `# ${title}\n\n${cleaned}`
  return new File([text], `${name}.md`, { type: 'text/markdown' })
}

async function nativeShare(title: string, file: File) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  const { uri } = await Filesystem.writeFile({ path: `shares/${crypto.randomUUID()}/${file.name}`,
    directory: Directory.Cache, recursive: true, data })
  await Share.share({ title, files: [uri], dialogTitle: title })
}

export async function share(title: string, markdown: string, format: ShareFormat, source?: RecipeViewSource): Promise<'shared' | 'downloaded' | 'cancelled' | 'print'> {
  try {
    let file: File
    if (format === 'pdf') {
      if (!source) throw new Error('Recipe view is unavailable')
      const [{ recipeHtml }, { printRecipe }] = await Promise.all([import('./shareHtml'), import('./sharePdf')])
      const result = await printRecipe(await recipeHtml(title, source), `${safeFileName(title)}.pdf`)
      if (typeof result === 'string') return result
      file = result
    } else file = await recipeFile(title, markdown, format, source)
    if (Capacitor.isNativePlatform()) await nativeShare(title, file)
    else if (navigator.canShare?.({ files: [file] }) && navigator.userActivation?.isActive !== false) {
      await navigator.share({ title, files: [file] })
    }
    else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = file.name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      return 'downloaded'
    }
  } catch (e) {
    // Cancelling the share sheet rejects; that's not an error for the user.
    if (!/cancel|abort/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e))) throw e
    return 'cancelled'
  }
  return 'shared'
}
