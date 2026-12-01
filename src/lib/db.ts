import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export interface RecipeRecord {
  path: string
  content: string
  driveId?: string
  /** Drive modifiedTime of the version this record is based on */
  remoteModified?: string
  dirty: boolean
  deleted: boolean
  updatedAt: number
}

export interface ImageRecord {
  path: string
  /** Image bytes. Stored as ArrayBuffer because Safari can invalidate Blobs kept in IndexedDB. */
  data?: ArrayBuffer
  /** Legacy storage format, may be unreadable in Safari. */
  blob?: Blob
  mimeType: string
  driveId?: string
  dirty: boolean
}

export interface DocRecord<T = unknown> {
  name: string
  data: T
  driveId?: string
  remoteModified?: string
  /** Content as of the last sync, used to merge concurrent changes */
  base?: T
  dirty: boolean
}

interface Schema extends DBSchema {
  recipes: { key: string; value: RecipeRecord }
  images: { key: string; value: ImageRecord }
  docs: { key: string; value: DocRecord }
}

let dbPromise: Promise<IDBPDatabase<Schema>> | null = null

export function db() {
  dbPromise ??= openDB<Schema>('recipes', 1, {
    upgrade(d) {
      d.createObjectStore('recipes', { keyPath: 'path' })
      d.createObjectStore('images', { keyPath: 'path' })
      d.createObjectStore('docs', { keyPath: 'name' })
    },
  })
  return dbPromise
}

export async function clearAll() {
  const d = await db()
  await Promise.all([d.clear('recipes'), d.clear('images'), d.clear('docs')])
}

/** Image bytes of a record, or undefined if missing or unreadable (e.g. a stale legacy Blob). */
export async function imageData(rec: ImageRecord): Promise<ArrayBuffer | undefined> {
  if (rec.data) return rec.data
  if (!rec.blob) return undefined
  try {
    return await rec.blob.arrayBuffer()
  } catch {
    return undefined
  }
}
