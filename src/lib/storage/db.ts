import { openDB, type DBSchema } from 'idb'
import { openSQLite } from './sqlite'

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
  /** Image bytes, stored as a SQLite BLOB. */
  data?: ArrayBuffer
  /** Legacy storage format, may be unreadable in Safari. */
  blob?: Blob
  mimeType: string
  driveId?: string
  dirty: boolean
  remoteModified?: string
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

function legacyDB() {
  return openDB<Schema>('recipes', 1, {
    upgrade(d) {
      d.createObjectStore('recipes', { keyPath: 'path' })
      d.createObjectStore('images', { keyPath: 'path' })
      d.createObjectStore('docs', { keyPath: 'name' })
    },
  })
}

type Records = { recipes: RecipeRecord; images: ImageRecord; docs: DocRecord }
type Bucket = keyof Records
const buckets: Bucket[] = ['recipes', 'images', 'docs']

async function openLibrary() {
  const { sqlite, handle, locked } = await openSQLite()
  const run = (sql: string, params?: SQLiteCompatibleType[]) => sqlite.run(handle, sql, params)
  const rows = async (sql: string, params?: SQLiteCompatibleType[]) => (await sqlite.execWithParams(handle, sql, params)).rows
  const atomic = async (work: () => Promise<void>) => {
    await run('BEGIN IMMEDIATE')
    try {
      await work()
      await run('COMMIT')
    } catch (error) {
      await run('ROLLBACK')
      throw error
    }
  }
  const write = async <K extends Bucket>(bucket: K, record: Records[K]) => {
    const key = 'path' in record ? record.path : record.name
    let payload: object = record
    let bytes: Uint8Array | null = null
    if ('mimeType' in record) {
      const { data, blob, ...meta } = record
      payload = meta
      const buffer = data ?? await blob?.arrayBuffer()
      if (buffer) bytes = new Uint8Array(buffer)
    }
    await run('INSERT OR REPLACE INTO records(bucket, key, payload, bytes) VALUES(?, ?, ?, ?)',
      [bucket, key, JSON.stringify(payload), bytes])
  }
  const decode = <K extends Bucket>(row: unknown[]): Records[K] => {
    if (typeof row[0] !== 'string') throw new Error('Invalid SQLite record')
    const record = JSON.parse(row[0])
    if (row[1] instanceof Uint8Array) record.data = row[1].slice().buffer
    return record
  }
  const read = async <K extends Bucket>(bucket: K, key: string): Promise<Records[K] | undefined> => {
    const [row] = await rows('SELECT payload, bytes FROM records WHERE bucket=? AND key=?', [bucket, key])
    return row && decode<K>(row)
  }

  // Serialize access across tabs as well as within a tab: async statements must
  // not accidentally join another caller's transaction on the same connection.
  try {
    await locked(() => atomic(async () => {
      const [[version]] = await rows('PRAGMA user_version')
      if (version === 1) return
      if (version !== 0) throw new Error(`Unsupported recipe database version: ${version}`)
      await run('CREATE TABLE records(bucket TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, bytes BLOB, PRIMARY KEY(bucket, key)) WITHOUT ROWID')
      const legacy = await legacyDB()
      try {
        for (const bucket of buckets) {
          for (const key of await legacy.getAllKeys(bucket)) {
            const record = await legacy.get(bucket, key)
            if (!record) throw new Error(`Legacy data changed during migration: ${bucket}/${key}`)
            await write(bucket, record)
          }
        }
      } finally {
        legacy.close()
      }
      await run('PRAGMA user_version=1')
    }))
  } catch (error) {
    await sqlite.close(handle)
    throw error
  }
  return {
    get: <K extends Bucket>(bucket: K, key: string) => locked(() => read(bucket, key)),
    getAll: <K extends Bucket>(bucket: K) => locked(async () =>
      (await rows('SELECT payload, bytes FROM records WHERE bucket=? ORDER BY key', [bucket])).map((r) => decode<K>(r))),
    getAllKeys: (bucket: Bucket): Promise<string[]> => locked(async () =>
      (await rows('SELECT key FROM records WHERE bucket=? ORDER BY key', [bucket])).map(([key]) => key)),
    imageMetadata: () => locked(async () =>
      (await rows("SELECT payload FROM records WHERE bucket='images'")).map(r => decode<'images'>(r))),
    cacheImageBytes: (record: ImageRecord, data: ArrayBuffer) => locked(() => run(
      "UPDATE records SET bytes=? WHERE bucket='images' AND key=? AND payload=? AND bytes IS NULL",
      [new Uint8Array(data), record.path, JSON.stringify(record)])),
    put: <K extends Bucket>(bucket: K, record: Records[K]) => locked(() => write(bucket, record)),
    delete: (bucket: Bucket, key: string) => locked(() => run('DELETE FROM records WHERE bucket=? AND key=?', [bucket, key])),
    updateDoc: (name: string, change: (previous?: DocRecord) => DocRecord) => locked(() => atomic(async () => {
      await write('docs', change(await read('docs', name)))
    })),
    clear: (preserveDoc?: string) => locked(async () => {
      const legacy = await legacyDB()
      try {
        const tx = legacy.transaction(buckets, 'readwrite')
        await Promise.all(buckets.map((bucket) => tx.objectStore(bucket).clear()))
        await tx.done
      } finally {
        legacy.close()
      }
      if (preserveDoc) await run("DELETE FROM records WHERE bucket <> 'docs' OR key <> ?", [preserveDoc])
      else await run('DELETE FROM records')
    }),
  }
}

let dbPromise: ReturnType<typeof openLibrary> | undefined
export function db() {
  return dbPromise ??= openLibrary().catch((error) => {
    dbPromise = undefined
    throw error
  })
}

export async function clearAll(preserveDoc?: string) {
  await (await db()).clear(preserveDoc)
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
