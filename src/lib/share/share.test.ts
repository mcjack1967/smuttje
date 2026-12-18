import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipeFile, share, shareText } from './share'
import { parseSyncedSettings } from '../storage/settings'

describe('shareText', () => {
  it('unwraps the meta block and drops image references', () => {
    const md = '# Eier\n```\nPortionen: 2\n```\n![](bilder/foto.jpg)\n\n\n## Zutaten\n- 6 Eier ![[x.png]]\n'
    expect(shareText(md)).toBe('# Eier\nPortionen: 2\n\n## Zutaten\n- 6 Eier')
  })

  afterEach(() => vi.unstubAllGlobals())

  it('exports portable Markdown with a filename-derived title and no local image paths', async () => {
    const file = await recipeFile('Soup: red', '## Zutaten\n- Paprika\n![[local.png]]', 'markdown')
    expect(file.name).toBe('Soup red.md')
    expect(await file.text()).toBe('# Soup: red\n\n## Zutaten\n- Paprika')
  })

  it('passes the chosen file to the share sheet and treats dismissal as cancellation', async () => {
    const sheet = vi.fn().mockRejectedValue(new DOMException('Dismissed', 'AbortError'))
    vi.stubGlobal('navigator', { canShare: () => true, share: sheet })
    expect(await share('Stew', '# Stew', 'markdown')).toBe('cancelled')
    expect(sheet.mock.calls[0][0].files[0].name).toBe('Stew.md')
  })

  it('accepts supported share preferences, leaving old or invalid settings alone', () => {
    expect(parseSyncedSettings({ shareFormat: 'pdf' })).toEqual({ shareFormat: 'pdf' })
    expect(parseSyncedSettings({ shareFormat: 'docx' })).toEqual({})
  })
})
