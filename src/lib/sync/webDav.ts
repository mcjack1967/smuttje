import { AuthError, type Drive, type RemoteEntry } from './drive'
import { basename, dirname } from '../domain/paths'

const DAV = 'DAV:'
const discovery = '<propfind xmlns="DAV:"><prop><resourcetype/><getetag/><getcontenttype/></prop></propfind>'
const children = (el: Element, name: string) => Array.from(el.childNodes).filter(
  (n): n is Element => n.nodeType === 1 && (n as Element).namespaceURI === DAV && (n as Element).localName === name)

function segment(name: string) {
  if (!name || name === '.' || name === '..' || /[/\\\p{Cc}]/u.test(name)) throw new Error('Invalid WebDAV path')
  return encodeURIComponent(name)
}

function strongTag(tag: string | null | undefined) {
  if (!tag || !/^"[^"\r\n]*"$/.test(tag)) throw new Error('WebDAV server must provide strong ETags for files')
  return tag
}

export function webDavFolder(folder: string) {
  const url = new URL(folder)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS WebDAV folder URL without credentials, query or fragment')
  }
  return url.href.replace(/\/?$/, '/')
}

export class WebDav {
  private root: string
  private user: string
  private authorization: string
  private versions = new Map<string, string>()

  constructor(folder: string, user: string, password: string) {
    if (!user || user.includes(':') || !password) throw new Error('Invalid WebDAV credentials')
    this.root = webDavFolder(folder)
    this.user = user
    const bytes = new TextEncoder().encode(`${user}:${password}`)
    this.authorization = `Basic ${btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))}`
  }

  async target() { return { root: this.root, account: this.user } }

  private async request(id: string, init: RequestInit = {}) {
    const url = new URL(id)
    if (url.href !== id || !id.startsWith(this.root) || url.hash || url.search) throw new Error('Invalid WebDAV resource URL')
    for (const part of id.slice(this.root.length).replace(/\/$/, '').split('/').filter(Boolean)) segment(decodeURIComponent(part))
    const res = await fetch(id, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers: { Authorization: this.authorization, ...init.headers } })
    if (res.status === 401) throw new AuthError('WebDAV authentication failed')
    if (!res.ok || (res.status === 207 && init.method !== 'PROPFIND')) throw new Error(`WebDAV ${init.method ?? 'GET'}: HTTP ${res.status}`)
    return res
  }

  async listRecursive(root: string) {
    const files: RemoteEntry[] = []
    const folders = new Map([['', root]])
    for (const [dir, parent] of folders) {
      const res = await this.request(parent, { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: discovery })
      const xml = new DOMParser().parseFromString(await res.text(), 'application/xml').documentElement
      if (res.status !== 207 || xml.namespaceURI !== DAV || xml.localName !== 'multistatus') throw new Error('Invalid WebDAV listing')
      let foundSelf = false
      const seen = new Set<string>()
      for (const response of children(xml, 'response')) {
        const href = children(response, 'href')[0]?.textContent?.trim()
        if (!href) throw new Error('Incomplete WebDAV response')
        const url = new URL(href, parent)
        const props = children(response, 'propstat').filter(p => /^HTTP\/\S+ 200\b/.test(children(p, 'status')[0]?.textContent?.trim() ?? ''))
          .flatMap(p => children(p, 'prop'))
        const prop = (name: string) => props.flatMap(p => children(p, name))[0]
        const type = prop('resourcetype')
        if (!type) throw new Error('Incomplete WebDAV resource properties')
        const collection = children(type, 'collection').length > 0
        const base = url.href.replace(/\/$/, '')
        if (collection && `${base}/` === parent) { foundSelf = true; continue }
        if (url.search || url.hash || !base.startsWith(parent)) throw new Error('WebDAV returned an unexpected resource')
        const name = decodeURIComponent(base.slice(parent.length))
        segment(name)
        if (seen.has(name)) throw new Error('Duplicate WebDAV resource')
        seen.add(name)
        const path = dir ? `${dir}/${name}` : name
        if (collection) folders.set(path, `${base}/`)
        else {
          const tag = strongTag(prop('getetag')?.textContent?.trim())
          this.versions.set(base, tag)
          files.push({ id: base, path, name, modifiedTime: tag, mimeType: prop('getcontenttype')?.textContent || 'application/octet-stream' })
        }
      }
      if (!foundSelf) throw new Error('WebDAV listing did not identify the requested folder')
    }
    return { files, folders }
  }

  async ensureFolder(path: string, folders: Map<string, string>): Promise<string> {
    const existing = folders.get(path)
    if (existing) return existing
    const name = segment(basename(path))
    const parent = await this.ensureFolder(dirname(path), folders)
    const id = `${parent}${name}/`
    await this.request(id, { method: 'MKCOL' })
    folders.set(path, id)
    return id
  }

  private match(id: string) { return { 'If-Match': strongTag(this.versions.get(id)) } }

  async downloadText(id: string) { return (await this.request(id, { headers: this.match(id) })).text() }
  async downloadBlob(id: string) { return (await this.request(id)).blob() }

  async upload({ id, name, parentId, mimeType, body }: Parameters<Drive['upload']>[0]) {
    const dest = id ?? `${parentId}${segment(name)}`
    const res = await this.request(dest, { method: 'PUT', body, headers: {
      'Content-Type': mimeType, ...(id ? this.match(id) : { 'If-None-Match': '*' }),
    } })
    let tag = res.headers.get('ETag')
    if (!tag) {
      // Some servers omit the PUT validator. Only adopt the current version if its bytes are ours.
      const current = await this.request(dest)
      const sent = new Uint8Array(await new Blob([body]).arrayBuffer())
      const saved = new Uint8Array(await current.arrayBuffer())
      if (sent.length !== saved.length || !sent.every((b, i) => b === saved[i])) throw new Error('WebDAV file changed after upload')
      tag = current.headers.get('ETag')
    }
    const modifiedTime = strongTag(tag)
    this.versions.set(dest, modifiedTime)
    return { id: dest, name, mimeType, modifiedTime }
  }

  async trash(id: string) { await this.request(id, { method: 'DELETE', headers: this.match(id) }) }
}
