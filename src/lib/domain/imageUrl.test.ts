import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { clearAll, db } from '../storage/db'
import { loadImageUrl } from './imageUrl'

afterEach(async () => { vi.unstubAllGlobals(); await clearAll() })

it('loads cached image bytes without waiting for the cloud lock or doing network I/O', async () => {
  const request = vi.fn(() => { throw new Error('Cloud sync is busy') })
  vi.stubGlobal('navigator', { locks: { request } })
  await (await db()).put('images', { path: 'Images/a.jpg', data: Uint8Array.of(42).buffer, mimeType: 'image/jpeg', dirty: false })
  const download = vi.fn()
  const url = await loadImageUrl('Recipes/a.jpg', download)
  expect(await (await fetch(url!)).bytes()).toEqual(Uint8Array.of(42))
  URL.revokeObjectURL(url!)
  expect(request).not.toHaveBeenCalled()
  expect(download).not.toHaveBeenCalled()
})

it('protects lazy downloads with a shared lock and caches the bytes without changing image metadata', async () => {
  const request = vi.fn((_name, _options, work) => work())
  vi.stubGlobal('navigator', { locks: { request } })
  const image = { path: 'a.jpg', driveId: 'remote', remoteModified: 'v1', mimeType: 'image/jpeg', dirty: false }
  const d = await db()
  await d.put('images', image)
  const url = await loadImageUrl(image.path, async () => new Blob(['image']))
  URL.revokeObjectURL(url!)
  expect(request).toHaveBeenCalledWith('recipes-cloud-sync', { mode: 'shared' }, expect.any(Function))
  expect(await d.imageMetadata()).toEqual([image])
  expect((await d.get('images', image.path))?.data?.byteLength).toBe(5)
})
