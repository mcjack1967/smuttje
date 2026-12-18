import { db, imageData } from '../storage/db'
import { basename } from './paths'

export async function loadImageUrl(path: string, download: (id: string) => Promise<Blob | null>) {
  const d = await db()
  let rec = await d.get('images', path)
  if (!rec) {
    const name = basename(path).toLowerCase()
    const key = (await d.getAllKeys('images')).find(k => basename(k).toLowerCase() === name)
    if (key) rec = await d.get('images', key)
  }
  if (!rec) return null
  const local = await imageData(rec)
  if (local) return URL.createObjectURL(new Blob([local], { type: rec.mimeType }))
  if (!rec.driveId) return null
  const key = rec.path
  // Only network reads need target isolation. Different images may download
  // together; sync and library reset still have exclusive access.
  return navigator.locks.request('recipes-cloud-sync', { mode: 'shared' }, async () => {
    const current = await d.get('images', key)
    if (!current) return null
    const bytes = await imageData(current)
    if (bytes) return URL.createObjectURL(new Blob([bytes], { type: current.mimeType }))
    if (!current.driveId) return null
    const blob = await download(current.driveId)
    if (!blob) return null
    await d.cacheImageBytes(current, await blob.arrayBuffer())
    return URL.createObjectURL(blob)
  })
}
