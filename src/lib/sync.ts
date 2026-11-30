import { db, imageData, type DocRecord, type RecipeRecord } from './db'
import { Drive, type RemoteEntry } from './drive'
import { basename, dirname } from './paths'

export const APP_DIR = '.recipe-app'
// recipe-template is only edited in Drive; the app never marks it dirty, so it's download-only.
export const DOC_NAMES = ['mealplan', 'shopping', 'recipe-template', 'settings'] as const
export type DocName = (typeof DOC_NAMES)[number]

export interface SyncResult {
  uploaded: number
  downloaded: number
  removed: number
  conflicts: string[]
}

const isMarkdown = (p: string) => /\.md$/i.test(p)
const isImage = (f: RemoteEntry) => f.mimeType.startsWith('image/')

function conflictPath(path: string): string {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
  return path.replace(/\.md$/i, ` (Konflikt ${stamp}).md`)
}

export async function syncWithDrive(token: string, folderId: string): Promise<SyncResult> {
  const drive = new Drive(token)
  const d = await db()
  const result: SyncResult = { uploaded: 0, downloaded: 0, removed: 0, conflicts: [] }
  const { files, folders } = await drive.listRecursive(folderId)
  const remote = new Map(files.map((f) => [f.path, f]))

  const uploadRecipe = async (rec: RecipeRecord, path: string, id?: string) => {
    const parentId = await drive.ensureFolder(dirname(path), folders)
    const f = await drive.upload({ id, name: basename(path), parentId, mimeType: 'text/markdown', body: rec.content })
    remote.set(path, { ...f, path })
    result.uploaded++
    return f
  }

  // 1. Push local recipe changes
  for (const rec of await d.getAll('recipes')) {
    if (!rec.dirty) continue
    const r = remote.get(rec.path)
    if (rec.deleted) {
      if (rec.driveId) await drive.trash(rec.driveId)
      if (r && r.id === rec.driveId) remote.delete(rec.path)
      await d.delete('recipes', rec.path)
      result.removed++
      continue
    }
    if (r && r.modifiedTime !== rec.remoteModified) {
      // Changed on both sides: keep the remote version under the original name,
      // store the local version as a conflict copy.
      const copyPath = conflictPath(rec.path)
      const f = await uploadRecipe(rec, copyPath)
      await d.put('recipes', { ...rec, path: copyPath, driveId: f.id, remoteModified: f.modifiedTime, dirty: false })
      await d.put('recipes', { ...rec, dirty: false, remoteModified: undefined })
      result.conflicts.push(rec.path)
      continue
    }
    const f = await uploadRecipe(rec, rec.path, r?.id)
    const latest = await d.get('recipes', rec.path)
    await d.put('recipes', {
      ...(latest ?? rec),
      driveId: f.id,
      remoteModified: f.modifiedTime,
      dirty: latest ? latest.updatedAt !== rec.updatedAt : false,
    })
  }

  // 2. Pull remote recipe changes
  for (const f of [...remote.values()]) {
    if (!isMarkdown(f.path) || f.path.startsWith(`${APP_DIR}/`)) continue
    const local = await d.get('recipes', f.path)
    if (local && (local.dirty || local.remoteModified === f.modifiedTime)) continue
    const content = await drive.downloadText(f.id)
    await d.put('recipes', {
      path: f.path,
      content,
      driveId: f.id,
      remoteModified: f.modifiedTime,
      dirty: false,
      deleted: false,
      updatedAt: Date.now(),
    })
    result.downloaded++
  }

  // 3. Remove recipes deleted/moved remotely
  for (const rec of await d.getAll('recipes')) {
    if (!rec.dirty && rec.driveId && !remote.has(rec.path)) {
      await d.delete('recipes', rec.path)
      result.removed++
    }
  }

  // 4. Images: upload new local ones, register remote ones (downloaded lazily)
  for (const img of await d.getAll('images')) {
    if (!img.dirty) continue
    const data = await imageData(img)
    if (!data) continue
    const parentId = await drive.ensureFolder(dirname(img.path), folders)
    const existing = remote.get(img.path)
    const f = await drive.upload({ id: existing?.id, name: basename(img.path), parentId, mimeType: img.mimeType, body: new Blob([data], { type: img.mimeType }) })
    remote.set(img.path, { ...f, path: img.path })
    await d.put('images', { path: img.path, mimeType: img.mimeType, data, driveId: f.id, dirty: false })
    result.uploaded++
  }
  for (const f of remote.values()) {
    if (!isImage(f)) continue
    const local = await d.get('images', f.path)
    if (local?.dirty) continue
    if (!local || local.driveId !== f.id) {
      await d.put('images', { path: f.path, mimeType: f.mimeType, driveId: f.id, dirty: false })
    }
  }

  // 5. App documents (meal plan, shopping list, recipe template, settings). Local changes win;
  // a local document that was never synced is uploaded if Drive doesn't have it yet.
  for (const name of DOC_NAMES) {
    const path = `${APP_DIR}/${name}.json`
    const r = remote.get(path)
    const local = (await d.get('docs', name)) as DocRecord | undefined
    if (local && (local.dirty || (!r && !local.driveId))) {
      const parentId = await drive.ensureFolder(APP_DIR, folders)
      const sent = JSON.stringify(local.data)
      const f = await drive.upload({ id: r?.id, name: `${name}.json`, parentId, mimeType: 'application/json', body: sent })
      const latest = await d.get('docs', name)
      await d.put('docs', {
        ...(latest ?? local),
        driveId: f.id,
        remoteModified: f.modifiedTime,
        dirty: latest ? JSON.stringify(latest.data) !== sent : false,
      })
      result.uploaded++
    } else if (r && r.modifiedTime !== local?.remoteModified) {
      const data = JSON.parse(await drive.downloadText(r.id))
      await d.put('docs', { name, data, driveId: r.id, remoteModified: r.modifiedTime, dirty: false })
      result.downloaded++
    }
  }

  return result
}

/** Fetch image content on demand. */
export async function downloadImage(token: string, driveId: string): Promise<Blob> {
  return new Drive(token).downloadBlob(driveId)
}
