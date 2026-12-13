import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAll, db } from './db'
import { AuthError } from './drive'
import { OneDrive } from './oneDrive'
import { downloadImage, syncWithDrive, TargetMismatch } from './sync'

const api = 'https://graph.microsoft.com/v1.0/me/drive'
const request = vi.fn<typeof fetch>()
const json = (body: unknown, status = 200) => Response.json(body, { status })
const entry = (id: string, name: string, extra: object = {}) => ({ id, name, eTag: `"${id}.1"`, ...extra })
const root = (account = 'drive-A') => entry('root', 'Recipes', { parentReference: { driveId: account }, folder: {} })
const graph = new OneDrive('mock-access-token')

beforeEach(async () => {
  vi.stubGlobal('fetch', request.mockReset())
  await clearAll()
})
afterEach(() => vi.unstubAllGlobals())

describe('OneDrive Graph adapter', () => {
  it('walks every children page and nested folder; skips shortcuts', async () => {
    const next = `${api}/items/root/children?$skiptoken=second`
    request.mockResolvedValueOnce(json({ value: [entry('dir', 'Soup', { folder: {} })], '@odata.nextLink': next }))
      .mockResolvedValueOnce(json({ value: [entry('link', 'Shared', { remoteItem: {} })] }))
      .mockResolvedValueOnce(json({ value: [entry('one', 'Ramen.md', { file: { mimeType: 'text/plain' } })] }))
    const { files, folders } = await graph.listRecursive('root')
    expect(files).toEqual([{ id: 'one', name: 'Ramen.md', path: 'Soup/Ramen.md', mimeType: 'text/plain', modifiedTime: '"one.1"' }])
    expect(folders.get('Soup')).toBe('dir')
    expect(request.mock.calls.map(([url]) => url)).toEqual([`${api}/items/root/children`, next, `${api}/items/dir/children`])
  })

  it('rejects unauthorized and untrusted paging links without leaking the token', async () => {
    request.mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ value: [], '@odata.nextLink': 'https://elsewhere.invalid/list' }))
    await expect(graph.target()).rejects.toBeInstanceOf(AuthError)
    await expect(graph.listRecursive('root')).rejects.toThrow('Invalid Graph URL')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('downloads text and bytes from the preauthenticated URL without an Authorization header', async () => {
    const url = 'https://download.example.invalid/item'
    for (const kind of ['downloadText', 'downloadBlob'] as const) {
      request.mockResolvedValueOnce(json({ '@microsoft.graph.downloadUrl': url })).mockResolvedValueOnce(new Response('bytes'))
      const body = await graph[kind]('image')
      expect(typeof body === 'string' ? body : await body.text()).toBe('bytes')
      const [metadata, raw] = request.mock.calls.slice(-2)
      expect(metadata[1]?.headers).toHaveProperty('Authorization', 'Bearer mock-access-token')
      expect(raw[0]).toBe(url)
      expect(raw[1]?.headers).toBeUndefined()
    }
  })

  it('creates nested directories and encoded files without replacing a name collision', async () => {
    request.mockResolvedValueOnce(json(entry('a', 'Asian', { folder: {} })))
      .mockResolvedValueOnce(json(entry('b', 'Soup', { folder: {} })))
      .mockResolvedValueOnce(json({}, 409))
    const folders = new Map([['', 'root']])
    const parentId = await graph.ensureFolder('Asian/Soup', folders)
    await expect(graph.upload({ parentId, name: 'Miso soup.md', mimeType: 'text/markdown', body: 'recipe' })).rejects.toThrow('409')
    expect(request.mock.calls[1][0]).toBe(`${api}/items/a/children`)
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({ '@microsoft.graph.conflictBehavior': 'fail' })
    expect(request.mock.calls[2][0]).toBe(`${api}/items/b:/Miso%20soup.md:/content?@microsoft.graph.conflictBehavior=fail`)
  })

  it('updates and deletes by listed item ID and version; surfaces concurrent writes', async () => {
    request.mockResolvedValueOnce(json({ value: [entry('r', 'Soup.md', { file: {} })] }))
      .mockResolvedValueOnce(json({}, 412)).mockResolvedValueOnce(new Response(null, { status: 204 }))
    await graph.listRecursive('root')
    await expect(graph.upload({ id: 'r', name: 'Soup.md', body: 'new', mimeType: 'text/markdown' })).rejects.toThrow('412')
    await graph.trash('r')
    for (const [, init] of request.mock.calls.slice(1)) expect(init?.headers).toHaveProperty('If-Match', '"r.1"')
    expect(request.mock.calls[2][1]?.method).toBe('DELETE')
  })
})

describe('sync target isolation', () => {
  it('uploads local recipes and shared settings but never the local target binding', async () => {
    const d = await db()
    await d.put('recipes', { path: 'Soup.md', content: 'soup', dirty: true, deleted: false, updatedAt: 1 })
    await d.put('docs', { name: 'settings', data: { language: 'de' }, dirty: false })
    request.mockResolvedValueOnce(json(root())).mockResolvedValueOnce(json({ value: [] }))
      .mockResolvedValueOnce(json(entry('r', 'Soup.md', { file: {} })))
      .mockResolvedValueOnce(json(entry('app', '.recipe-app', { folder: {} })))
      .mockResolvedValueOnce(json(entry('s', 'settings.json', { file: {} })))
    expect(await syncWithDrive('a', '', 'onedrive')).toMatchObject({ uploaded: 2 })
    expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => init?.body))
      .toEqual(['soup', '{"language":"de"}'])
    expect(await d.get('recipes', 'Soup.md')).toMatchObject({ dirty: false, driveId: 'r' })
  })

  it('invalidates cached image bytes if the OneDrive item changes without changing its ID', async () => {
    const d = await db()
    const img = entry('i', 'soup.jpg', { file: { mimeType: 'image/jpeg' } })
    request.mockResolvedValueOnce(json(root())).mockResolvedValueOnce(json({ value: [img] }))
    await syncWithDrive('a', '', 'onedrive')
    const registered = (await d.get('images', 'soup.jpg'))!
    await d.put('images', { ...registered, data: Uint8Array.of(1).buffer })
    request.mockResolvedValueOnce(json(root())).mockResolvedValueOnce(json({ value: [{ ...img, eTag: '"i.2"' }] }))
    expect((await syncWithDrive('a', '', 'onedrive')).imagesChanged).toBe(true)
    expect((await d.get('images', 'soup.jpg'))?.data).toBeUndefined()
  })

  it('binds after discovery; an account change cannot consume pending deletions or image IDs', async () => {
    request.mockResolvedValueOnce(json(root())).mockResolvedValueOnce(json({ value: [entry('r', 'R.md', { file: {} })] }))
      .mockResolvedValueOnce(json({ '@microsoft.graph.downloadUrl': 'https://download.example.invalid/r' }))
      .mockResolvedValueOnce(new Response('ramen'))
    await syncWithDrive('a', '', 'onedrive')
    const d = await db()
    const rec = (await d.get('recipes', 'R.md'))!
    await d.put('recipes', { ...rec, deleted: true, dirty: true })
    request.mockReset().mockImplementation(async () => json(root('drive-B')))
    await expect(syncWithDrive('b', '', 'onedrive')).rejects.toBeInstanceOf(TargetMismatch)
    await expect(downloadImage('b', 'old-id', '', 'onedrive')).rejects.toBeInstanceOf(TargetMismatch)
    expect(request.mock.calls).toHaveLength(2)
    expect(request.mock.calls.every(([url]) => String(url).startsWith(`${api}/special/approot?`))).toBe(true)
    expect(await d.get('recipes', 'R.md')).toMatchObject({ content: 'ramen', dirty: true, deleted: true })
  })

  it('does not adopt unbound legacy Google records, even with coincident remote IDs', async () => {
    const d = await db()
    await d.put('images', { path: 'egg.jpg', mimeType: 'image/jpeg', driveId: 'old', dirty: false })
    request.mockResolvedValueOnce(json(root())).mockResolvedValueOnce(json({ value: [entry('old', 'egg.jpg', { file: {} })] }))
    await expect(syncWithDrive('t', '', 'onedrive')).rejects.toBeInstanceOf(TargetMismatch)
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true)
    expect(await d.getAllKeys('docs')).toEqual([])
  })
})
