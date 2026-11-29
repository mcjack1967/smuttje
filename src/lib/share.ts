import { Capacitor } from '@capacitor/core'
import { Share } from '@capacitor/share'
import { stripLinks } from './links'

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

/** Opens the system share sheet; falls back to the clipboard. Returns 'copied' for the fallback. */
export async function share(title: string, text: string): Promise<'shared' | 'copied'> {
  try {
    if (Capacitor.isNativePlatform()) await Share.share({ title, text, dialogTitle: title })
    else if (navigator.share) await navigator.share({ title, text })
    else {
      await navigator.clipboard.writeText(text)
      return 'copied'
    }
  } catch (e) {
    // Cancelling the share sheet rejects; that's not an error for the user.
    if (!/cancel|abort/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e))) throw e
  }
  return 'shared'
}
