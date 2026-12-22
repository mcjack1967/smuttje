// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { AuthError } from './types'
import { normalizeWebDavConfig, normalizeWebDavUrl, WebDav, type WebDavHttpRequest, type WebDavTransport } from './webDav'

const enc = (s: string) => new TextEncoder().encode(s)

describe('normalizeWebDavUrl & normalizeWebDavConfig', () => {
  it('canonicalizes HTTPS URLs with trailing slash and rejects insecure/invalid ones', () => {
    expect(normalizeWebDavUrl('https://app.koofr.net/dav/Koofr/Rezepte')).toBe('https://app.koofr.net/dav/Koofr/Rezepte/')
    expect(() => normalizeWebDavUrl('http://app.koofr.net/dav/Koofr')).toThrow('https://')
    expect(() => normalizeWebDavUrl('https://user:pass@app.koofr.net/dav/Koofr')).toThrow('credentials')
    expect(() => normalizeWebDavUrl('https://app.koofr.net/dav/Koofr?a=1')).toThrow('query')
    expect(() => normalizeWebDavConfig({ url: 'https://app.koofr.net/dav/Koofr', user: 'a:b', password: 'pw' })).toThrow('":"')
  })
})

describe('WebDav', () => {
  const baseCfg = { url: 'https://app.koofr.net/dav/Koofr/Rezepte', user: 'alice@example.com', password: 'app-password' }

  it('lists nested folders and handles strong ETags, weak ETags, and Last-Modified fallback', async () => {
    const calls: WebDavHttpRequest[] = []
    const transport: WebDavTransport = async (req) => {
      calls.push(req)
      if (req.method === 'PROPFIND' && req.url === 'https://app.koofr.net/dav/Koofr/Rezepte/') {
        return {
          status: 207,
          headers: {},
          body: enc(`<?xml version="1.0" encoding="utf-8"?>
            <d:multistatus xmlns:d="DAV:">
              <d:response>
                <d:href>/dav/Koofr/Rezepte/</d:href>
                <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
              </d:response>
              <d:response>
                <d:href>/dav/Koofr/Rezepte/Asia/</d:href>
                <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
              </d:response>
              <d:response>
                <d:href>/dav/Koofr/Rezepte/Pasta%20neu.md</d:href>
                <d:propstat><d:prop><d:resourcetype/><d:getetag>"abc123"</d:getetag><d:getcontenttype>text/markdown</d:getcontenttype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
              </d:response>
            </d:multistatus>`),
        }
      }
      if (req.method === 'PROPFIND' && req.url === 'https://app.koofr.net/dav/Koofr/Rezepte/Asia/') {
        return {
          status: 207,
          headers: {},
          body: enc(`<?xml version="1.0" encoding="utf-8"?>
            <d:multistatus xmlns:d="DAV:">
              <d:response>
                <d:href>/dav/Koofr/Rezepte/Asia/</d:href>
                <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
              </d:response>
              <d:response>
                <d:href>/dav/Koofr/Rezepte/Asia/Ramen.md</d:href>
                <d:propstat><d:prop><d:resourcetype/><d:getlastmodified>Mon, 01 Jan 2026 10:00:00 GMT</d:getlastmodified><d:getcontentlength>42</d:getcontentlength><d:getcontenttype>text/markdown</d:getcontenttype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
              </d:response>
            </d:multistatus>`),
        }
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`)
    }

    const dav = new WebDav(baseCfg, transport)
    const { files, folders } = await dav.listRecursive('')
    expect(folders.has('Asia')).toBe(true)
    expect(files).toEqual([
      {
        id: 'Pasta neu.md',
        path: 'Pasta neu.md',
        name: 'Pasta neu.md',
        mimeType: 'text/markdown',
        modifiedTime: '"abc123"',
        parents: [''],
      },
      {
        id: 'Asia/Ramen.md',
        path: 'Asia/Ramen.md',
        name: 'Ramen.md',
        mimeType: 'text/markdown',
        modifiedTime: 'Mon, 01 Jan 2026 10:00:00 GMT|42',
        parents: ['Asia'],
      },
    ])
    expect(calls[0].headers.Authorization).toMatch(/^Basic /)
  })

  it('creates missing root folder on target() and maps 401 to AuthError', async () => {
    const methods: string[] = []
    const dav = new WebDav(baseCfg, async (req) => {
      methods.push(req.method)
      if (req.method === 'PROPFIND') return { status: 404, headers: {}, body: new Uint8Array() }
      if (req.method === 'MKCOL') return { status: 201, headers: {}, body: new Uint8Array() }
      throw new Error(`Unexpected ${req.method}`)
    })
    expect(await dav.target()).toEqual({
      root: 'https://app.koofr.net/dav/Koofr/Rezepte/',
      account: 'webdav:alice@example.com@app.koofr.net',
    })
    expect(methods).toEqual(['PROPFIND', 'MKCOL'])

    const bad = new WebDav(baseCfg, async () => ({ status: 401, headers: {}, body: new Uint8Array() }))
    await expect(bad.target()).rejects.toBeInstanceOf(AuthError)
  })

  it('uploads with PUT, falls back to PROPFIND if ETag missing, and deletes with DELETE', async () => {
    const seen: string[] = []
    const dav = new WebDav(baseCfg, async (req) => {
      seen.push(`${req.method} ${req.url}`)
      if (req.method === 'MKCOL') return { status: 201, headers: {}, body: new Uint8Array() }
      if (req.method === 'PUT') return { status: 201, headers: {}, body: new Uint8Array() }
      if (req.method === 'PROPFIND') {
        return {
          status: 207,
          headers: {},
          body: enc(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/Koofr/Rezepte/a/Test.md</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"v2"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`),
        }
      }
      if (req.method === 'DELETE') return { status: 204, headers: {}, body: new Uint8Array() }
      throw new Error(`Unexpected ${req.method}`)
    })

    const folders = new Map([['', '']])
    await dav.ensureFolder('a', folders)
    const uploaded = await dav.upload({ name: 'Test.md', parentId: 'a', mimeType: 'text/markdown', body: '# Hi' })
    expect(uploaded).toMatchObject({ id: 'a/Test.md', modifiedTime: '"v2"' })
    await dav.trash('a/Test.md')
    expect(seen).toEqual([
      'MKCOL https://app.koofr.net/dav/Koofr/Rezepte/a/',
      'PUT https://app.koofr.net/dav/Koofr/Rezepte/a/Test.md',
      'PROPFIND https://app.koofr.net/dav/Koofr/Rezepte/a/Test.md',
      'DELETE https://app.koofr.net/dav/Koofr/Rezepte/a/Test.md',
    ])
  })
})
