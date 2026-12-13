import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, it, vi } from 'vitest'
import { clearAll, db } from './db'
import { DEVICE_SETTINGS, readDeviceSettings } from './deviceSettings'

it('imports legacy records including binary images, pending deletes and sync merge bases', async () => {
  const legacy = await openDB('recipes', 1, { upgrade(d) {
    for (const [name, keyPath] of [['recipes', 'path'], ['images', 'path'], ['docs', 'name']]) {
      d.createObjectStore(name, { keyPath })
    }
  } })
  const recipe = { path: "old's.md", content: '# Old', dirty: true, deleted: true, driveId: 'remote', updatedAt: 123 }
  const doc = { name: 'mealplan', data: { entries: [1, 2] }, base: { entries: [1] }, dirty: true }
  const bytes = new Uint8Array([0, 255, 18]).buffer
  await legacy.put('recipes', recipe)
  await legacy.put('docs', doc)
  await legacy.put('images', { path: 'image.png', blob: new Blob([bytes]), mimeType: 'image/png', dirty: true })
  const library = await db()
  expect(await library.get('recipes', recipe.path)).toEqual(recipe)
  expect(await library.get('docs', doc.name)).toEqual(doc)
  expect((await library.get('images', 'image.png'))?.data).toEqual(bytes)
  expect(await legacy.get('recipes', recipe.path)).toEqual(recipe)
  legacy.close()
})

it('migrates device-only preferences once and retains them when resetting the library', async () => {
  const legacy = new Map([['recipes.settings', '{"folderId":"old-folder","weekStartsOn":4}'], ['recipes.sort', 'name']])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => legacy.get(key) ?? null,
    removeItem: (key: string) => legacy.delete(key),
  })
  try {
    const prefs = await readDeviceSettings()
    expect(prefs).toMatchObject({ weekStartsOn: 4, recipeSort: 'name', folderId: 'old-folder' })
    expect(legacy.size).toBe(0)
    await clearAll(DEVICE_SETTINGS)
    expect(await readDeviceSettings()).toEqual(prefs)
  } finally {
    vi.unstubAllGlobals()
  }
})
