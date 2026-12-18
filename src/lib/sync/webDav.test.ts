import 'fake-indexeddb/auto'
import { DOMParser } from '@xmldom/xmldom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearAll, db } from '../storage/db'
import { downloadImage, syncWithDrive, TargetMismatch } from './sync'
import { WebDav } from './webDav'

const root = 'https://dav.example.test/files/recipes/'
const request = vi.fn<typeof fetch>()
const entry = (href: string, type = 'collection') => `<d:response><d:href>${href}</d:href>
  <d:propstat><d:prop><d:resourcetype>${type === 'collection' ? '<d:collection/>' : ''}</d:resourcetype>
  <d:getetag>"v1"</d:getetag><d:getcontenttype>${type}</d:getcontenttype></d:prop>
  <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
const listing = (...items: string[]) => new Response(`<d:multistatus xmlns:d="DAV:">${items.join('')}</d:multistatus>`, { status: 207 })
const sync = () => syncWithDrive('test-pass', root, 'webdav', 'cook')

beforeEach(async () => {
  vi.stubGlobal('DOMParser', DOMParser)
  vi.stubGlobal('fetch', request.mockReset())
  await clearAll()
})
afterEach(() => vi.unstubAllGlobals())

it('syncs nested recipes, images and app documents without uploading device settings or credentials', async () => {
  const d = await db()
  await d.put('docs', { name: 'local-device-settings', data: { webDavUser: 'cook' }, dirty: false })
  await d.put('docs', { name: 'shopping', data: { items: [] }, dirty: true })
  request.mockResolvedValueOnce(listing(entry(root), entry('Soup/')))
    .mockResolvedValueOnce(listing(entry(`${root}Soup/`), entry('Hot%20pot.md', 'text/markdown'), entry('soup.png', 'image/png')))
    .mockResolvedValueOnce(new Response('hot pot'))
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ETag: '"v2"' } }))
  expect(await sync()).toMatchObject({ uploaded: 1, downloaded: 1, imagesChanged: true })
  expect(await d.get('recipes', 'Soup/Hot pot.md')).toMatchObject({ content: 'hot pot', remoteModified: '"v1"' })
  expect(request.mock.calls.slice(-2).map(([url, opts]) => [url, opts?.method, opts?.body])).toEqual([
    [`${root}.recipe-app/`, 'MKCOL', undefined], [`${root}.recipe-app/shopping.json`, 'PUT', '{"items":[]}'],
  ])
  expect(request.mock.calls.at(-1)?.[1]?.headers).toHaveProperty('If-None-Match', '*')
  const image = (await d.get('images', 'Soup/soup.png'))!
  request.mockResolvedValueOnce(new Response('image'))
  expect(await (await downloadImage('test-pass', image.driveId!, root, 'webdav', 'cook')).text()).toBe('image')
  expect(JSON.stringify(await d.getAll('docs'))).not.toContain('test-pass')
  await expect(syncWithDrive('test-pass', root, 'webdav', 'different')).rejects.toBeInstanceOf(TargetMismatch)
  await expect(downloadImage('test-pass', image.driveId!, `${root}other/`, 'webdav', 'cook')).rejects.toBeInstanceOf(TargetMismatch)
  expect(request).toHaveBeenCalledTimes(6)
})

it.each(['outside', 'incomplete'])('rejects %s discovery without treating files as deleted', async kind => {
  const d = await db()
  await d.put('docs', { name: 'local-sync-target', data: JSON.stringify(['webdav', 'cook', root]), dirty: false })
  await d.put('recipes', { path: 'Keep.md', content: 'keep', driveId: `${root}Keep.md`, dirty: false, deleted: false, updatedAt: 1 })
  request.mockResolvedValueOnce(kind === 'outside' ? listing(entry(root), entry('https://elsewhere.test/')) : listing())
  await expect(sync()).rejects.toThrow('WebDAV')
  expect(await d.get('recipes', 'Keep.md')).toBeDefined()
  expect(request).toHaveBeenCalledTimes(1)
})

it('uses the listed ETag for updates and deletes; refuses a stale write', async () => {
  const drive = new WebDav(root, 'cook', 'test-pass')
  const id = `${root}Soup.md`
  request.mockResolvedValueOnce(listing(entry(root), entry(id, 'text/markdown')))
    .mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  await drive.listRecursive(root)
  await expect(drive.upload({ id, name: 'Soup.md', body: 'edit', mimeType: 'text/markdown' })).rejects.toThrow('412')
  await drive.trash(id)
  for (const [, init] of request.mock.calls.slice(1)) {
    expect(init).toMatchObject({ redirect: 'error', headers: { 'If-Match': '"v1"', Authorization: `Basic ${btoa('cook:test-pass')}` } })
  }
})
