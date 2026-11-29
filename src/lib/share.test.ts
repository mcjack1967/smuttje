import { describe, expect, it } from 'vitest'
import { shareText } from './share'

describe('shareText', () => {
  it('unwraps the meta block and drops image references', () => {
    const md = '# Eier\n```\nPortionen: 2\n```\n![](bilder/foto.jpg)\n\n\n## Zutaten\n- 6 Eier ![[x.png]]\n'
    expect(shareText(md)).toBe('# Eier\nPortionen: 2\n\n## Zutaten\n- 6 Eier')
  })
})
