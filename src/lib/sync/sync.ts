import { db, imageData, type DocRecord, type RecipeRecord } from '../storage/db'
import { Drive, type RemoteEntry } from './drive'
import { getDefaultNetworkPathTransport, NetworkPathDrive, type NetworkPathTransport } from './networkPath'
import { getDefaultSftpTransport, SftpDrive, type SftpConfig, type SftpTransport } from './sftp'
import { mergeDoc } from './merge'
import { basename, dirname } from '../domain/paths'

export const APP_DIR = '.recipe-app'
// recipe-template is only edited in Drive; the app never marks it dirty, so it's download-only.
export const DOC_NAMES = ['mealplan', 'shopping', 'recipe-template', 'settings'] as const
export type DocName = (typeof DOC_NAMES)[number]
export type Provider = 'google' | 'sftp' | 'network'
type RemoteDrive = Pick<Drive, 'target' | 'listRecursive' | 'ensureFolder' | 'upload' | 'downloadText' | 'downloadBlob' | 'trash'>
const SCOPE_DOC = 'local-sync-target' // local only; never in DOC_NAMES
export class TargetMismatch extends Error {}

/**
 * Unbinds the local library from its previous sync target so the user can
 * explicitly switch to a new provider/folder. Local recipes and cached images
 * are preserved and marked dirty so they upload to the new target.
 */
export async function resetSyncTarget(): Promise<void> {
  const d = await db()
  await d.delete('docs', SCOPE_DOC)
  for (const rec of await d.getAll('recipes')) {
    if (rec.deleted) {
      await d.delete('recipes', rec.path)
      continue
    }
    await d.put('recipes', { ...rec, driveId: undefined, remoteModified: undefined, dirty: true })
  }
  for (const meta of await d.imageMetadata()) {
    const img = await d.get('images', meta.path)
    if (!img) continue
    const data = await imageData(img)
    if (!data) {
      await d.delete('images', meta.path)
      continue
    }
    await d.put('images', { path: img.path, mimeType: img.mimeType, data, dirty: true })
  }
  for (const name of DOC_NAMES) {
    const doc = await d.get('docs', name)
    if (!doc) continue
    await d.put('docs', { name: doc.name, data: doc.data, dirty: false })
  }
}

export type SyncTarget =
  | { provider: 'google'; token: string; folderId: string }
  | { provider: 'sftp'; config: SftpConfig; transport?: SftpTransport }
  | { provider: 'network'; folderPath: string; interactive?: boolean; transport?: NetworkPathTransport }

export function createDrive(target: SyncTarget): { drive: RemoteDrive; folder: string } {
  if (target.provider === 'sftp') {
    return { drive: new SftpDrive(target.config, target.transport ?? getDefaultSftpTransport()), folder: target.config.remotePath }
  }
  if (target.provider === 'network') {
    return {
      drive: new NetworkPathDrive(target.folderPath, target.transport ?? getDefaultNetworkPathTransport(!!target.interactive)),
      folder: target.folderPath,
    }
  }
  return { drive: new Drive(target.token), folder: target.folderId }
}

async function openTarget(target: SyncTarget) {
  const { drive, folder } = createDrive(target)
  const { root, account } = await drive.target(folder)
  const scope = JSON.stringify([target.provider, account, root])
  const binding = await (await db()).get('docs', SCOPE_DOC)
  if (binding && binding.data !== scope) throw new TargetMismatch()
  return { drive, root, scope, bound: !!binding, provider: target.provider }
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false
  return true
}

function conflictPath(path: string): string {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
  const dot = path.lastIndexOf('.')
  const slash = path.lastIndexOf('/')
  if (dot > slash + 1) return `${path.slice(0, dot)} (Konflikt ${stamp})${path.slice(dot)}`
  return `${path} (Konflikt ${stamp})`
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

export async function syncWithDrive(targetOrToken: SyncTarget | string, folderId?: string): Promise<SyncResult> {
  const target: SyncTarget = typeof targetOrToken === 'string'
    ? { provider: 'google', token: targetOrToken, folderId: folderId ?? '' }
    : targetOrToken
  const { drive, root, scope, bound, provider } = await openTarget(target)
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
      const remoteContent = await drive.downloadText(r.id)
      if (remoteContent === rec.content) {
        const latest = await d.get('recipes', rec.path)
        await d.put('recipes', {
          ...(latest ?? rec),
          driveId: r.id,
          remoteModified: r.modifiedTime,
          dirty: latest ? latest.updatedAt !== rec.updatedAt : false,
        })
        continue
      }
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
      const remoteBytes = new Uint8Array(await (await drive.downloadBlob(existing.id)).arrayBuffer())
      if (bytesEqual(new Uint8Array(data), remoteBytes)) {
        const updated = { path: img.path, mimeType: img.mimeType, data, driveId: existing.id, remoteModified: existing.modifiedTime, dirty: false }
        await d.put('images', updated)
        imageIndex.set(img.path, updated)
        continue
      }
      // Keep the remote image under the original path and upload the local version as a conflict copy.
      const copyPath = conflictPath(img.path)
      const copyParentId = await drive.ensureFolder(dirname(copyPath), folders)
      const copyFile = await drive.upload({
        name: basename(copyPath),
        parentId: copyParentId,
        mimeType: img.mimeType,
        body: new Blob([data], { type: img.mimeType }),
      })
      remote.set(copyPath, { ...copyFile, path: copyPath })
      const copyRec = { path: copyPath, mimeType: img.mimeType, data, driveId: copyFile.id, remoteModified: copyFile.modifiedTime, dirty: false }
      await d.put('images', copyRec)
      imageIndex.set(copyPath, copyRec)
      const kept = {
        path: img.path,
        mimeType: img.mimeType,
        data: remoteBytes.buffer.slice(remoteBytes.byteOffset, remoteBytes.byteOffset + remoteBytes.byteLength),
        driveId: existing.id,
        remoteModified: existing.modifiedTime,
        dirty: false,
      }
      await d.put('images', kept)
      imageIndex.set(img.path, kept)
      result.uploaded++
      result.conflicts.push(img.path)
      result.imagesChanged = true
      continue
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
export async function downloadImage(targetOrToken: SyncTarget | string, driveId: string, folder?: string): Promise<Blob> {
  const target: SyncTarget = typeof targetOrToken === 'string'
    ? { provider: 'google', token: targetOrToken, folderId: folder ?? '' }
    : targetOrToken
  const { drive, bound, root, provider } = await openTarget(target)
  if (!bound) {
    if (provider !== 'google') throw new TargetMismatch()
    const { files, folders } = await drive.listRecursive(root)
    const { images, matched } = await verifyLegacy(provider, files, folders)
    if (!images.some(img => img.driveId === driveId && matched.has(img.path))) throw new TargetMismatch()
  }
  return drive.downloadBlob(driveId)
}
