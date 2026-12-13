import { db, imageData, type DocRecord, type RecipeRecord } from './db'
import { Drive, type RemoteEntry } from './drive'
import { OneDrive } from './oneDrive'
import { WebDav } from './webDav'
import { mergeDoc } from './merge'
import { basename, dirname } from './paths'

export const APP_DIR = '.recipe-app'
// recipe-template is only edited in Drive; the app never marks it dirty, so it's download-only.
export const DOC_NAMES = ['mealplan', 'shopping', 'recipe-template', 'settings'] as const
export type DocName = (typeof DOC_NAMES)[number]
export type Provider = 'google' | 'onedrive' | 'webdav'
type RemoteDrive = Pick<Drive, 'listRecursive' | 'ensureFolder' | 'upload' | 'downloadText' | 'downloadBlob' | 'trash'>
const SCOPE_DOC = 'local-sync-target' // local only; never in DOC_NAMES
export class TargetMismatch extends Error {}

async function openTarget(token: string, folder: string, provider: Provider, user: string) {
  const drive = provider === 'webdav' ? new WebDav(folder, user, token) : provider === 'onedrive' ? new OneDrive(token) : new Drive(token)
  const { root, account } = await drive.target(folder)
  const scope = JSON.stringify([provider, account, root])
  const binding = await (await db()).get('docs', SCOPE_DOC)
  if (binding && binding.data !== scope) throw new TargetMismatch()
  return { drive, root, scope, bound: !!binding }
}

export interface SyncResult {
  uploaded: number
  downloaded: number
  removed: number
  conflicts: string[]
  imagesChanged: boolean
}

const isMarkdown = (p: string) => /\.md$/i.test(p)
const isImage = (f: RemoteEntry) => f.mimeType.startsWith('image/')

function conflictPath(path: string): string {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
  return path.replace(/\.md$/i, ` (Konflikt ${stamp}).md`)
}

async function downloadJson(drive: RemoteDrive, id: string, path: string): Promise<unknown> {
  const text = await drive.downloadText(id)
  try {
    return JSON.parse(text)
  } catch (e) {
    if (e instanceof SyntaxError) throw new Error(`Invalid JSON in Drive document ${path}; sync stopped to protect its contents`)
    throw e
  }
}

// Legacy records have no account/folder binding. A surviving path + ID proves
// continuity; an absent path is normal after offline deletions/renames. Any
// conflicting ID at a known path (including duplicate Drive names) vetoes it.
async function verifyLegacy(provider: Provider, files: RemoteEntry[], folders: Map<string, string>) {
  const d = await db()
  const [recipes, images, docs] = await Promise.all([d.getAll('recipes'), d.getAll('images'), d.getAll('docs')])
  const known = new Map<string, string>()
  for (const r of [...recipes, ...images, ...docs.map(doc => ({ ...doc, path: `${APP_DIR}/${doc.name}.json` }))]) {
    if (!r.driveId) continue
    if (provider !== 'google' || folders.has(r.path) || (known.has(r.path) && known.get(r.path) !== r.driveId)) {
      throw new TargetMismatch()
    }
    known.set(r.path, r.driveId)
  }
  const matched = new Set<string>()
  for (const f of files) {
    if (!known.has(f.path)) continue
    if (known.get(f.path) !== f.id) throw new TargetMismatch()
    matched.add(f.path)
  }
  if (known.size && !matched.size) throw new TargetMismatch()
  return { images, matched }
}

export async function syncWithDrive(token: string, folderId: string, provider: Provider = 'google', user = ''): Promise<SyncResult> {
  const { drive, root, scope, bound } = await openTarget(token, folderId, provider, user)
  const d = await db()
  const result: SyncResult = { uploaded: 0, downloaded: 0, removed: 0, conflicts: [], imagesChanged: false }
  const { files, folders } = await drive.listRecursive(root)
  const remote = new Map(files.map((f) => [f.path, f]))

  if (!bound) {
    const { images, matched } = await verifyLegacy(provider, files, folders)
    for (const img of images) {
      // An absent legacy image may have moved outside the folder. Keep local
      // bytes, but don't allow a later lazy fetch by its now-unverified ID.
      if (img.driveId && !matched.has(img.path)) await d.put('images', { ...img, driveId: undefined })
    }
    await d.updateDoc(SCOPE_DOC, existing => {
      if (existing && existing.data !== scope) throw new TargetMismatch()
      return { name: SCOPE_DOC, data: scope, dirty: false }
    })
  }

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
      if (r && r.id === rec.driveId && r.modifiedTime === rec.remoteModified) {
        await drive.trash(r.id)
        remote.delete(rec.path)
      }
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
  const imageIndex = new Map((await d.imageMetadata()).map(img => [img.path, img]))
  for (const meta of imageIndex.values()) {
    if (!meta.dirty) continue
    const img = await d.get('images', meta.path)
    if (!img?.dirty) continue
    const data = await imageData(img)
    if (!data) continue
    const existing = remote.get(img.path)
    if (provider !== 'google' && existing && (img.driveId !== existing.id ||
      !('remoteModified' in img) || img.remoteModified !== existing.modifiedTime)) {
      throw new Error(`Image conflict: ${img.path}. Both versions were kept. Rename the remote file before retrying.`)
    }
    const parentId = await drive.ensureFolder(dirname(img.path), folders)
    const f = await drive.upload({ id: existing?.id, name: basename(img.path), parentId, mimeType: img.mimeType, body: new Blob([data], { type: img.mimeType }) })
    remote.set(img.path, { ...f, path: img.path })
    const updated = { path: img.path, mimeType: img.mimeType, data, driveId: f.id, remoteModified: f.modifiedTime, dirty: false }
    await d.put('images', updated)
    imageIndex.set(img.path, updated)
    result.uploaded++
  }
  for (const f of remote.values()) {
    if (!isImage(f)) continue
    const local = imageIndex.get(f.path)
    if (local?.dirty) continue
    if (!local || local.driveId !== f.id || (provider !== 'google' &&
      (!('remoteModified' in local) || local.remoteModified !== f.modifiedTime))) {
      const updated = { path: f.path, mimeType: f.mimeType, driveId: f.id, remoteModified: f.modifiedTime, dirty: false }
      await d.put('images', updated)
      result.imagesChanged = true
    }
  }

  // 5. App documents (meal plan, shopping list, recipe template, settings). Local changes are
  // merged with changes made on other devices since the last sync; a local document that was
  // never synced is uploaded if Drive doesn't have it yet.
  for (const name of DOC_NAMES) {
    const path = `${APP_DIR}/${name}.json`
    const r = remote.get(path)
    const local = (await d.get('docs', name)) as DocRecord | undefined
    if (local && (local.dirty || (!r && !local.driveId))) {
      let data = local.data
      if (local.dirty && r && r.modifiedTime !== local.remoteModified) {
        const remoteData = await downloadJson(drive, r.id, path)
        data = mergeDoc(name, local.base, local.data, remoteData)
      }
      const parentId = await drive.ensureFolder(APP_DIR, folders)
      const sent = JSON.stringify(data)
      const f = await drive.upload({ id: r?.id, name: `${name}.json`, parentId, mimeType: 'application/json', body: sent })
      await d.updateDoc(name, (latest) => {
        // Changes made while syncing stay dirty and are merged onto the uploaded version.
        const changed = !!latest && JSON.stringify(latest.data) !== JSON.stringify(local.data)
        return { name, data: changed ? mergeDoc(name, local.data, latest.data, data) : data,
          base: data, driveId: f.id, remoteModified: f.modifiedTime, dirty: changed }
      })
      result.uploaded++
    } else if (r && r.modifiedTime !== local?.remoteModified) {
      const data = await downloadJson(drive, r.id, path)
      await d.updateDoc(name, (latest) => ({
        name, data: latest?.dirty ? mergeDoc(name, latest.base, latest.data, data) : data,
        base: data, driveId: r.id, remoteModified: r.modifiedTime, dirty: !!latest?.dirty,
      }))
      result.downloaded++
    }
  }

  return result
}

/** Fetch image content on demand. */
export async function downloadImage(token: string, driveId: string, folder: string, provider: Provider, user = ''): Promise<Blob> {
  const { drive, bound, root } = await openTarget(token, folder, provider, user)
  if (!bound) {
    if (provider !== 'google') throw new TargetMismatch()
    const { files, folders } = await drive.listRecursive(root)
    const { images, matched } = await verifyLegacy(provider, files, folders)
    if (!images.some(img => img.driveId === driveId && matched.has(img.path))) throw new TargetMismatch()
  }
  return drive.downloadBlob(driveId)
}
