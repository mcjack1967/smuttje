import { db } from './db'
import type { Settings } from '../../store'

// Not in DOC_NAMES: connection settings must never be uploaded to a cloud drive.
export const DEVICE_SETTINGS = 'local-device-settings'
const LEGACY_KEY = 'recipes.settings'

export async function readDeviceSettings(): Promise<Partial<Settings>> {
  const library = await db()
  let doc = await library.get('docs', DEVICE_SETTINGS)
  if (!doc) {
    const stored: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '{}')
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('Invalid local recipe settings')
    const data = { recipeSort: localStorage.getItem('recipes.sort') === 'name' ? 'name' : 'cooked', ...stored }
    await library.updateDoc(DEVICE_SETTINGS, (existing) => existing ?? { name: DEVICE_SETTINGS, data, dirty: false })
    doc = await library.get('docs', DEVICE_SETTINGS)
  }
  if (!doc?.data || typeof doc.data !== 'object') throw new Error('Missing local recipe settings')
  localStorage.removeItem(LEGACY_KEY)
  localStorage.removeItem('recipes.sort')
  return doc.data as Partial<Settings>
}

export async function saveDeviceSettings(data: Settings) {
  await (await db()).put('docs', { name: DEVICE_SETTINGS, data, dirty: false })
}
