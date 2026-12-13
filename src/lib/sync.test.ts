import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAll, db } from './db'
import type { DriveFile, RemoteEntry } from './drive'
import { downloadImage, syncWithDrive, TargetMismatch } from './sync'

// In-memory stand-in for Google Drive, keyed by path relative to the root folder.
const remote = new Map<string, { id: string; content: string | Blob; mimeType: string; modifiedTime: string }>()
let counter = 0
const stamp = () => `2026-01-01T00:00:${String(counter++).padStart(2, '0')}Z`
const trashed: string[] = []

function putRemote(path: string, content: string, mimeType = 'text/markdown') {
  const existing = remote.get(path)
  const entry = { id: existing?.id ?? `id-${path}`, content, mimeType, modifiedTime: stamp() }
  remote.set(path, entry)
  return entry
}

vi.mock('./drive', () => ({
  Drive: class {
    async target(root: string) { return { account: 'google-test', root } }
    async listRecursive() {
      const files: RemoteEntry[] = [...remote.entries()].map(([path, f]) => ({ path, name: path, ...f }))
      return { files, folders: new Map([['', 'root']]) }
    }
    async ensureFolder(dir: string) {
      return `folder-${dir}`
    }
    async downloadText(id: string) {
      return [...remote.values()].find((f) => f.id === id)!.content as string
    }
    async downloadBlob(id: string) {
      return new Blob([[...remote.values()].find(f => f.id === id)!.content])
    }
    async upload(opts: { id?: string; name: string; parentId?: string; mimeType: string; body: string | Blob }): Promise<DriveFile> {
      const dir = opts.parentId?.replace(/^folder-/, '') ?? ''
      const path = opts.id
        ? [...remote.entries()].find(([, f]) => f.id === opts.id)![0]
        : dir
          ? `${dir}/${opts.name}`
          : opts.name
      const e = { id: opts.id ?? `id-${path}`, content: opts.body, mimeType: opts.mimeType, modifiedTime: stamp() }
      remote.set(path, e)
      return { id: e.id, name: opts.name, mimeType: e.mimeType, modifiedTime: e.modifiedTime }
    }
    async trash(id: string) {
      trashed.push(id)
      for (const [p, f] of remote) if (f.id === id) remote.delete(p)
    }
  },
}))

const putLocal = async (path: string, content: string, extra: object = {}) =>
  (await db()).put('recipes', { path, content, dirty: true, deleted: false, updatedAt: Date.now(), ...extra })

beforeEach(async () => {
  remote.clear()
  trashed.length = 0
  await clearAll()
})

describe('syncWithDrive', () => {
  it('accepts a legacy folder with a surviving ID and offline deletions; detaches only missing image IDs', async () => {
    const d = await db()
    const img = putRemote('a.jpg', 'image', 'image/jpeg')
    await d.put('images', { path: 'a.jpg', driveId: img.id, mimeType: 'image/jpeg', dirty: false })
    await d.put('images', { path: 'old.jpg', driveId: 'stale', data: Uint8Array.of(7).buffer, mimeType: 'image/jpeg', dirty: false })
    await putLocal('Gone.md', 'removed remotely', { driveId: 'gone', dirty: false })
    // Lazy reads can race startup sync. Only fetch the proven ID, without
    // claiming the target or replaying pending changes just for an image.
    expect(await (await downloadImage('t', img.id, 'root', 'google')).text()).toBe('image')
    await expect(downloadImage('t', 'stale', 'root', 'google')).rejects.toBeInstanceOf(TargetMismatch)
    expect(await d.getAllKeys('docs')).toEqual([])
    await syncWithDrive('t', 'root')
    expect(await d.get('recipes', 'Gone.md')).toBeUndefined()
    const old = await d.get('images', 'old.jpg')
    expect(old?.driveId).toBeUndefined()
    expect(new Uint8Array(old!.data!)).toEqual(Uint8Array.of(7))
  })

  it('refuses zero legacy proof or a conflicting same-path ID even with a matching image', async () => {
    const d = await db()
    await putLocal('R.md', 'offline edit', { driveId: 'old-recipe-id' })
    await expect(syncWithDrive('t', 'root')).rejects.toBeInstanceOf(TargetMismatch)
    const img = putRemote('a.jpg', 'image', 'image/jpeg')
    await d.put('images', { path: 'a.jpg', driveId: img.id, mimeType: 'image/jpeg', dirty: false })
    putRemote('R.md', 'different remote file')
    await expect(syncWithDrive('t', 'root')).rejects.toBeInstanceOf(TargetMismatch)
    await expect(downloadImage('t', img.id, 'root', 'google')).rejects.toBeInstanceOf(TargetMismatch)
    expect(remote.get('R.md')?.content).toBe('different remote file')
    expect(await d.get('recipes', 'R.md')).toMatchObject({ content: 'offline edit', dirty: true })
    expect(await d.getAllKeys('docs')).toEqual([])
  })

  it('refuses another folder or provider before replaying a Google deletion', async () => {
    putRemote('A.md', 'a')
    await syncWithDrive('t', 'original')
    const d = await db()
    const rec = (await d.get('recipes', 'A.md'))!
    await d.put('recipes', { ...rec, deleted: true, dirty: true })
    await expect(syncWithDrive('t', 'other')).rejects.toBeInstanceOf(TargetMismatch)
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'original', folder: {}, parentReference: { driveId: 'google-test' } }))
    vi.stubGlobal('fetch', fetch)
    try {
      await expect(syncWithDrive('t', 'original', 'onedrive')).rejects.toBeInstanceOf(TargetMismatch)
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally { vi.unstubAllGlobals() }
    expect(trashed).toEqual([])
    expect(await d.get('recipes', 'A.md')).toMatchObject({ deleted: true, dirty: true })
  })

  it('downloads remote recipes, registers images and pulls app docs', async () => {
    putRemote('Asia/Ramen.md', '## Zutaten\n- 6 Eier\n')
    putRemote('Asia/bilder/egg.jpg', 'x', 'image/jpeg')
    putRemote('.recipe-app/mealplan.json', JSON.stringify({ entries: [{ id: '1' }] }), 'application/json')
    const res = await syncWithDrive('t', 'root')
    const d = await db()
    expect(res.downloaded).toBe(2)
    expect((await d.get('recipes', 'Asia/Ramen.md'))?.dirty).toBe(false)
    expect((await d.get('images', 'Asia/bilder/egg.jpg'))?.driveId).toBe('id-Asia/bilder/egg.jpg')
    expect((await d.get('docs', 'mealplan'))?.data).toEqual({ entries: [{ id: '1' }] })
    expect(await d.get('recipes', '.recipe-app/mealplan.json')).toBeUndefined()
  })

  it('uploads new and edited local recipes and docs', async () => {
    await putLocal('Neu.md', 'neu')
    await (await db()).put('docs', { name: 'shopping', data: { items: [] }, dirty: true })
    await syncWithDrive('t', 'root')
    expect(remote.get('Neu.md')?.content).toBe('neu')
    expect(remote.get('.recipe-app/shopping.json')?.content).toBe('{"items":[]}')
    const rec = await (await db()).get('recipes', 'Neu.md')
    expect(rec).toMatchObject({ dirty: false, driveId: 'id-Neu.md', remoteModified: remote.get('Neu.md')!.modifiedTime })

    // A second sync without changes transfers nothing
    const again = await syncWithDrive('t', 'root')
    expect(again).toMatchObject({ uploaded: 0, downloaded: 0, removed: 0 })
  })

  it('uploads local images and keeps their bytes as ArrayBuffer', async () => {
    const data = new TextEncoder().encode('jpg-bytes').buffer
    await (await db()).put('images', { path: 'bilder/a.jpg', data, mimeType: 'image/jpeg', dirty: true })
    await syncWithDrive('t', 'root')
    const uploaded = remote.get('bilder/a.jpg')!.content as Blob
    expect(await uploaded.text()).toBe('jpg-bytes')
    const rec = await (await db()).get('images', 'bilder/a.jpg')
    expect(rec).toMatchObject({ driveId: 'id-bilder/a.jpg', dirty: false })
    expect(rec?.blob).toBeUndefined()
    expect(new TextDecoder().decode(rec!.data)).toBe('jpg-bytes')
  })

  it('keeps both versions when a recipe changed locally and remotely', async () => {
    putRemote('R.md', 'v1')
    await syncWithDrive('t', 'root')
    putRemote('R.md', 'remote v2')
    const base = (await (await db()).get('recipes', 'R.md'))!
    await putLocal('R.md', 'local v2', { driveId: base.driveId, remoteModified: base.remoteModified })

    const res = await syncWithDrive('t', 'root')
    expect(res.conflicts).toEqual(['R.md'])
    const all = await (await db()).getAll('recipes')
    expect(all.find((r) => r.path === 'R.md')?.content).toBe('remote v2')
    const copy = all.find((r) => r.path.startsWith('R (Konflikt'))
    expect(copy?.content).toBe('local v2')
    expect(remote.has(copy!.path)).toBe(true)
  })

  it('propagates deletions in both directions', async () => {
    putRemote('A.md', 'a')
    putRemote('B.md', 'b')
    await syncWithDrive('t', 'root')
    const d = await db()
    const a = (await d.get('recipes', 'A.md'))!
    await d.put('recipes', { ...a, deleted: true, dirty: true })
    remote.delete('B.md')

    await syncWithDrive('t', 'root')
    expect(trashed).toEqual(['id-A.md'])
    expect(await d.getAllKeys('recipes')).toEqual([])
  })

  it('uploads never-synced settings, but lets existing Drive settings win', async () => {
    const d = await db()
    await d.put('docs', { name: 'settings', data: { pageSize: 50 }, dirty: false })
    await syncWithDrive('t', 'root')
    expect(JSON.parse(remote.get('.recipe-app/settings.json')!.content as string)).toEqual({ pageSize: 50 })

    await clearAll()
    await d.put('docs', { name: 'settings', data: { pageSize: 10 }, dirty: false })
    await syncWithDrive('t', 'root')
    expect((await d.get('docs', 'settings'))?.data).toEqual({ pageSize: 50 })
  })

  it('merges meal plan changes made on two devices', async () => {
    const d = await db()
    putRemote('.recipe-app/mealplan.json', JSON.stringify({ entries: [{ id: 'a' }, { id: 'b' }] }), 'application/json')
    await syncWithDrive('t', 'root')
    // Another device removes "a" and adds "c"; this device removes "b" and adds "d".
    putRemote('.recipe-app/mealplan.json', JSON.stringify({ entries: [{ id: 'b' }, { id: 'c' }] }), 'application/json')
    const local = (await d.get('docs', 'mealplan'))!
    await d.put('docs', { ...local, data: { entries: [{ id: 'a' }, { id: 'd' }] }, dirty: true })

    await syncWithDrive('t', 'root')
    const merged = { entries: [{ id: 'd' }, { id: 'c' }] }
    expect(JSON.parse(remote.get('.recipe-app/mealplan.json')!.content as string)).toEqual(merged)
    expect(await d.get('docs', 'mealplan')).toMatchObject({ data: merged, base: merged, dirty: false })
  })

  it('reports invalid JSON without overwriting the remote or dirty local document', async () => {
    const d = await db()
    putRemote('.recipe-app/shopping.json', '{broken', 'application/json')
    await d.put('docs', { name: 'shopping', data: { items: [] }, dirty: true })
    putRemote('A.md', 'a')
    await expect(syncWithDrive('t', 'root')).rejects.toThrow('Invalid JSON')
    expect(remote.get('.recipe-app/shopping.json')?.content).toBe('{broken')
    expect(await d.get('docs', 'shopping')).toMatchObject({ data: { items: [] }, dirty: true })
    expect(await d.get('recipes', 'A.md')).toBeDefined()
  })

  it('preserves both versions when the same shopping item changes on two devices', async () => {
    const d = await db()
    const path = '.recipe-app/shopping.json'
    const item = { id: 'egg', name: 'Egg', checked: false, quantity: 2, sources: [{ entryId: 'a', quantity: 2 }] }
    putRemote(path, JSON.stringify({ items: [item] }), 'application/json')
    await syncWithDrive('t', 'root')
    const local = (await d.get('docs', 'shopping'))!
    const localData = { items: [{ ...item, checked: true }] }
    await d.put('docs', { ...local, data: localData, dirty: true })
    const remoteData = { items: [{ ...item, quantity: 5, sources: [...item.sources, { entryId: 'b', quantity: 3 }] }] }
    putRemote(path, JSON.stringify(remoteData), 'application/json')

    await expect(syncWithDrive('t', 'root')).rejects.toThrow('Shopping list conflict')
    expect(JSON.parse(remote.get(path)!.content as string)).toEqual(remoteData)
    expect(await d.get('docs', 'shopping')).toMatchObject({ data: localData, dirty: true })
  })
})
