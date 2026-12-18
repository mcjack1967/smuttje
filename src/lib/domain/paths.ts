export function dirname(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** Resolve a relative reference (as written in markdown) against a directory. */
export function resolvePath(baseDir: string, ref: string): string {
  let r = ref.trim()
  try {
    r = decodeURI(r)
  } catch {
    // keep as is
  }
  const parts = r.startsWith('/') ? [] : baseDir.split('/').filter(Boolean)
  for (const seg of r.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

/** Path of `target` relative to directory `fromDir`. */
export function relativePath(fromDir: string, target: string): string {
  const from = fromDir.split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/')
}

export function isExternalUrl(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src)
}

/** Encode a path for use inside markdown link syntax. */
export function markdownPath(path: string): string {
  return /[\s()<>]/.test(path) ? `<${path}>` : path
}
