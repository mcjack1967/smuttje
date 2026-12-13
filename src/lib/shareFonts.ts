import light from '@fontsource/source-serif-pro/files/source-serif-pro-latin-300-normal.woff?inline'
import regular from '@fontsource/source-serif-pro/files/source-serif-pro-latin-400-normal.woff?inline'
import bold from '@fontsource/source-serif-pro/files/source-serif-pro-latin-600-normal.woff?inline'
import italic from '@fontsource/source-serif-pro/files/source-serif-pro-latin-400-italic.woff?inline'
import mono from '@fontsource/source-code-pro/files/source-code-pro-latin-400-normal.woff?inline'
import license from '@fontsource/source-serif-pro/LICENSE?raw'

export const fonts = { light, regular, bold, italic, mono }
export const fontCss = `/* ${license} */\n` + Object.entries(fonts).map(([key, url]) => `@font-face {
  font-family: '${key === 'mono' ? 'Source Code Pro' : 'Source Serif Pro'}';
  font-style: ${key === 'italic' ? 'italic' : 'normal'};
  font-weight: ${key === 'light' ? 300 : key === 'bold' ? 600 : 400};
  src: url("${url}") format("woff");
}`).join('\n')
