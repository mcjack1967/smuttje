import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'
import { AuthError, type DriveFile, type RemoteDrive, type RemoteEntry, type UploadOptions } from './types'

const DAV_NS = 'DAV:'
const FOLDER_MIME = 'application/vnd.smuttje.folder'
const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  '<d:resourcetype/><d:getetag/><d:getlastmodified/><d:getcontenttype/><d:getcontentlength/>' +
  '</d:prop></d:propfind>'

/** Sentinel passed by the desktop renderer when the real password is in the OS keychain. */
export const WEBDAV_KEYCHAIN_SENTINEL = '__DESKTOP_KEYCHAIN__'

export interface WebDavConfig {
  url: string
  user: string
  password: string
}

export interface WebDavHttpRequest {
  url: string
  method: string
  headers: Record<string, string>
  body?: string | Uint8Array
}

export interface WebDavHttpResponse {
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

export type WebDavTransport = (req: WebDavHttpRequest) => Promise<WebDavHttpResponse>

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function basicAuth(user: string, password: string): string {
  return `Basic ${bytesToBase64(new TextEncoder().encode(`${user}:${password}`))}`
}

function lowerHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = v
  return out
}

const fetchTransport: WebDavTransport = async (req) => {
  const init: RequestInit = {
    method: req.method,
    headers: req.headers,
  }
  if (req.body !== undefined) {
    init.body = typeof req.body === 'string' ? req.body : new Uint8Array(req.body)
  }
  const res = await fetch(req.url, init)
  const headers: Record<string, string> = {}
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v
  })
  return {
    status: res.status,
    headers,
    body: new Uint8Array(await res.arrayBuffer()),
  }
}

const capacitorTransport: WebDavTransport = async (req) => {
  const isBinary = req.body instanceof Uint8Array
  const res = await CapacitorHttp.request({
    url: req.url,
    method: req.method,
    headers: req.headers,
    data: req.body === undefined ? undefined : isBinary ? bytesToBase64(req.body as Uint8Array) : req.body,
    dataType: isBinary ? 'file' : undefined,
    responseType: 'arraybuffer',
  })
  let body: Uint8Array
  if (typeof res.data === 'string') {
    body = res.data ? base64ToBytes(res.data) : new Uint8Array()
  } else if (res.data instanceof ArrayBuffer) {
    body = new Uint8Array(res.data)
  } else {
    body = new Uint8Array()
  }
  return {
    status: res.status,
    headers: lowerHeaders(res.headers ?? {}),
    body,
  }
}

interface NativeWebDavPlugin {
  savePassword(options: { password: string }): Promise<void>
  hasPassword(): Promise<{ hasPassword: boolean }>
  clearPassword(): Promise<void>
  request(options: {
    url: string
    method: string
    headers: Record<string, string>
    body?: string
    bodyIsBase64?: boolean
  }): Promise<{ status: number; headers: Record<string, string>; body: string }>
}

const NativeWebDav = registerPlugin<NativeWebDavPlugin>('WebDav')

export function hasSecureWebDavStorage(): boolean {
  if (typeof window !== 'undefined' && Boolean(window.desktop?.webdav)) return true
  return Capacitor.getPlatform() === 'android'
}

export async function saveWebDavPassword(password: string): Promise<boolean> {
  if (typeof window !== 'undefined' && window.desktop?.webdav) {
    await window.desktop.webdav.savePassword(password)
    return true
  }
  if (Capacitor.getPlatform() === 'android') {
    await NativeWebDav.savePassword({ password })
    return true
  }
  return false
}

export async function hasStoredWebDavPassword(): Promise<boolean> {
  if (typeof window !== 'undefined' && window.desktop?.webdav) {
    return window.desktop.webdav.hasPassword().catch(() => false)
  }
  if (Capacitor.getPlatform() === 'android') {
    return NativeWebDav.hasPassword().then((res) => Boolean(res.hasPassword)).catch(() => false)
  }
  return false
}

export async function clearWebDavPassword(): Promise<void> {
  if (typeof window !== 'undefined' && window.desktop?.webdav) {
    await window.desktop.webdav.clearPassword().catch(() => {})
    return
  }
  if (Capacitor.getPlatform() === 'android') {
    await NativeWebDav.clearPassword().catch(() => {})
  }
}

const androidWebDavTransport: WebDavTransport = async (req) => {
  const isBinary = req.body instanceof Uint8Array
  const body =
    req.body === undefined
      ? undefined
      : req.body instanceof Uint8Array
        ? bytesToBase64(req.body)
        : req.body
  const res = await NativeWebDav.request({
    url: req.url,
    method: req.method,
    headers: req.headers,
    body,
    bodyIsBase64: isBinary,
  })
  return {
    status: res.status,
    headers: lowerHeaders(res.headers ?? {}),
    body: res.body ? base64ToBytes(res.body) : new Uint8Array(),
  }
}

function resolveTransport(transport?: WebDavTransport): WebDavTransport {
  if (transport) return transport
  if (typeof window !== 'undefined' && window.desktop?.webdav) {
    const bridge = window.desktop.webdav
    return async (req) => {
      const res = await bridge.request(req)
      return {
        status: res.status,
        headers: lowerHeaders(res.headers),
        body: res.body instanceof Uint8Array ? res.body : new Uint8Array(res.body),
      }
    }
  }
  if (Capacitor.getPlatform() === 'android') return androidWebDavTransport
  if (Capacitor.isNativePlatform()) return capacitorTransport
  return fetchTransport
}

/** Validates and canonicalizes a WebDAV folder URL (HTTPS only, trailing slash). */
export function normalizeWebDavUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('WebDAV URL is required')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error('Invalid WebDAV URL')
  }
  if (url.protocol !== 'https:') throw new Error('WebDAV URL must use https://')
  if (url.username || url.password) throw new Error('WebDAV URL must not contain credentials')
  if (url.search || url.hash) throw new Error('WebDAV URL must not contain query or fragment')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.toString()
}

export function normalizeWebDavConfig(config: WebDavConfig): WebDavConfig {
  const url = normalizeWebDavUrl(config.url)
  const user = config.user.trim()
  if (!user) throw new Error('WebDAV username is required')
  if (user.includes(':')) throw new Error('WebDAV username must not contain ":"')
  if (!config.password) throw new Error('WebDAV password is required')
  return { url, user, password: config.password }
}

function isStrongEtag(value: string): boolean {
  return /^"[^"\r\n]*"$/.test(value)
}

function normalizeVersion(etag: string, lastModified: string, contentLength: string): string {
  const cleanEtag = etag.trim()
  if (cleanEtag) return cleanEtag
  const cleanMod = lastModified.trim()
  if (cleanMod) return contentLength.trim() ? `${cleanMod}|${contentLength.trim()}` : cleanMod
  return ''
}

function encodePath(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (segment === '.' || segment === '..') throw new Error(`Invalid WebDAV path: ${relPath}`)
      return encodeURIComponent(segment)
    })
    .join('/')
}

function decodePathname(pathname: string): string {
  return pathname
    .split('/')
    .map((s) => decodeURIComponent(s))
    .join('/')
}

function relativeToRoot(rootPathname: string, hrefPathname: string): string | null {
  const root = decodePathname(rootPathname).replace(/\/+$/, '') + '/'
  const href = decodePathname(hrefPathname)
  if (href === root || href + '/' === root) return ''
  if (!href.startsWith(root)) return null
  return href.slice(root.length).replace(/\/+$/, '')
}

function parsePropfind(
  xml: string,
  baseUrl: string,
  rootPathname: string,
): Array<{ path: string; isFolder: boolean; etag: string; mimeType: string }> {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Invalid WebDAV XML response')
  }
  const responses = Array.from(doc.getElementsByTagNameNS(DAV_NS, 'response'))
  const out: Array<{ path: string; isFolder: boolean; etag: string; mimeType: string }> = []
  for (const r of responses) {
    const hrefText = r.getElementsByTagNameNS(DAV_NS, 'href')[0]?.textContent?.trim()
    if (!hrefText) continue
    let hrefUrl: URL
    try {
      hrefUrl = new URL(hrefText, baseUrl)
    } catch {
      continue
    }
    const rel = relativeToRoot(rootPathname, hrefUrl.pathname)
    if (rel === null) continue
    const propstats = Array.from(r.getElementsByTagNameNS(DAV_NS, 'propstat'))
    const okProp = propstats.find((ps) =>
      /\s200\b/.test(ps.getElementsByTagNameNS(DAV_NS, 'status')[0]?.textContent ?? ''),
    )
    const prop = okProp?.getElementsByTagNameNS(DAV_NS, 'prop')[0]
    if (!prop) continue
    const resourceType = prop.getElementsByTagNameNS(DAV_NS, 'resourcetype')[0]
    const isFolder =
      (resourceType?.getElementsByTagNameNS(DAV_NS, 'collection').length ?? 0) > 0 ||
      hrefUrl.pathname.endsWith('/')
    const etag = prop.getElementsByTagNameNS(DAV_NS, 'getetag')[0]?.textContent ?? ''
    const lastModified = prop.getElementsByTagNameNS(DAV_NS, 'getlastmodified')[0]?.textContent ?? ''
    const contentLength = prop.getElementsByTagNameNS(DAV_NS, 'getcontentlength')[0]?.textContent ?? ''
    const mimeType =
      prop.getElementsByTagNameNS(DAV_NS, 'getcontenttype')[0]?.textContent?.trim() ||
      (isFolder ? FOLDER_MIME : 'application/octet-stream')
    out.push({
      path: rel,
      isFolder,
      etag: normalizeVersion(etag, lastModified, contentLength),
      mimeType,
    })
  }
  return out
}

export class WebDav implements RemoteDrive {
  private readonly cfg: WebDavConfig
  private readonly rootPathname: string
  private readonly authHeader: string
  private readonly transport: WebDavTransport
  private readonly versions = new Map<string, string>()

  constructor(config: WebDavConfig, transport?: WebDavTransport) {
    this.cfg = normalizeWebDavConfig(config)
    this.rootPathname = new URL(this.cfg.url).pathname
    this.authHeader = basicAuth(this.cfg.user, this.cfg.password)
    this.transport = resolveTransport(transport)
  }

  private urlFor(relPath: string, asFolder = false): string {
    if (!relPath) return this.cfg.url
    return `${this.cfg.url}${encodePath(relPath)}${asFolder ? '/' : ''}`
  }

  private async request(
    method: string,
    url: string,
    opts?: { headers?: Record<string, string>; body?: string | Uint8Array; allowStatus?: number[] },
  ): Promise<WebDavHttpResponse> {
    const res = await this.transport({
      url,
      method,
      headers: {
        Authorization: this.authHeader,
        ...opts?.headers,
      },
      body: opts?.body,
    })
    if (res.status === 401 || res.status === 403) {
      throw new AuthError(`WebDAV authentication failed (${res.status})`)
    }
    const ok = (res.status >= 200 && res.status < 300) || (opts?.allowStatus?.includes(res.status) ?? false)
    if (!ok) {
      const msg = new TextDecoder().decode(res.body).slice(0, 200).trim()
      throw new Error(`WebDAV ${method} failed (${res.status})${msg ? `: ${msg}` : ''}`)
    }
    return res
  }

  async target(): Promise<{ root: string; account: string }> {
    // Verify the configured URL & credentials against the server.
    const res = await this.request('PROPFIND', this.cfg.url, {
      headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
      allowStatus: [207, 404],
    })
    if (res.status === 404) {
      // Create the root recipe folder if it does not exist yet.
      await this.request('MKCOL', this.cfg.url, { allowStatus: [201, 405] })
    }
    const host = new URL(this.cfg.url).host
    return { root: this.cfg.url, account: `webdav:${this.cfg.user}@${host}` }
  }

  private async listFolder(relDir: string): Promise<Array<{ path: string; isFolder: boolean; etag: string; mimeType: string }>> {
    const url = this.urlFor(relDir, true)
    const res = await this.request('PROPFIND', url, {
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
      allowStatus: [207],
    })
    const xml = new TextDecoder().decode(res.body)
    return parsePropfind(xml, url, this.rootPathname)
  }

  async listRecursive(_root: string): Promise<{ files: RemoteEntry[]; folders: Map<string, string> }> {
    const files: RemoteEntry[] = []
    const folders = new Map<string, string>([['', '']])
    const queue = ['']
    this.versions.clear()

    while (queue.length > 0) {
      const dir = queue.shift()!
      const items = await this.listFolder(dir)
      for (const item of items) {
        if (!item.path || item.path === dir) continue
        if (item.isFolder) {
          if (!folders.has(item.path)) {
            folders.set(item.path, item.path)
            queue.push(item.path)
          }
        } else {
          const name = item.path.split('/').pop() ?? item.path
          const parent = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : ''
          if (item.etag) this.versions.set(item.path, item.etag)
          files.push({
            id: item.path,
            path: item.path,
            name,
            mimeType: item.mimeType,
            modifiedTime: item.etag,
            parents: [parent],
          })
        }
      }
    }
    return { files, folders }
  }

  async ensureFolder(dirPath: string, folders: Map<string, string>): Promise<string> {
    if (!dirPath) return ''
    if (folders.has(dirPath)) return folders.get(dirPath)!
    let cur = ''
    for (const part of dirPath.split('/').filter(Boolean)) {
      cur = cur ? `${cur}/${part}` : part
      if (!folders.has(cur)) {
        await this.request('MKCOL', this.urlFor(cur, true), { allowStatus: [201, 405] })
        folders.set(cur, cur)
      }
    }
    return cur
  }

  async downloadText(id: string): Promise<string> {
    const res = await this.request('GET', this.urlFor(id))
    const etag = normalizeVersion(res.headers.etag ?? '', res.headers['last-modified'] ?? '', res.headers['content-length'] ?? '')
    if (etag) this.versions.set(id, etag)
    return new TextDecoder().decode(res.body)
  }

  async downloadBlob(id: string): Promise<Blob> {
    const res = await this.request('GET', this.urlFor(id))
    const etag = normalizeVersion(res.headers.etag ?? '', res.headers['last-modified'] ?? '', res.headers['content-length'] ?? '')
    if (etag) this.versions.set(id, etag)
    const mime = res.headers['content-type'] ?? 'application/octet-stream'
    return new Blob([new Uint8Array(res.body)], { type: mime })
  }

  async upload(opts: UploadOptions): Promise<DriveFile> {
    const path = opts.id || (opts.parentId ? `${opts.parentId}/${opts.name}` : opts.name)
    const url = this.urlFor(path)
    const headers: Record<string, string> = { 'Content-Type': opts.mimeType }
    const knownVersion = this.versions.get(path)
    if (opts.id && knownVersion && isStrongEtag(knownVersion)) {
      headers['If-Match'] = knownVersion
    }
    const body = typeof opts.body === 'string' ? opts.body : new Uint8Array(await opts.body.arrayBuffer())
    const res = await this.request('PUT', url, { headers, body })

    let version = normalizeVersion(
      res.headers.etag ?? '',
      res.headers['last-modified'] ?? '',
      res.headers['content-length'] ?? '',
    )
    if (!version) {
      // Some WebDAV servers omit ETag on PUT responses; fetch metadata via PROPFIND Depth: 0.
      const meta = await this.request('PROPFIND', url, {
        headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
        body: PROPFIND_BODY,
        allowStatus: [207],
      })
      const entries = parsePropfind(new TextDecoder().decode(meta.body), url, this.rootPathname)
      version = entries[0]?.etag || new Date().toISOString()
    }
    this.versions.set(path, version)
    return {
      id: path,
      name: opts.name,
      mimeType: opts.mimeType,
      modifiedTime: version,
    }
  }

  async trash(id: string): Promise<void> {
    await this.request('DELETE', this.urlFor(id), { allowStatus: [200, 204, 404] })
    this.versions.delete(id)
  }
}
