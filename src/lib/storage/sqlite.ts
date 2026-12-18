import { Factory } from 'wa-sqlite'
import SQLiteModule from 'wa-sqlite/dist/wa-sqlite-async.mjs'
import wasmUrl from 'wa-sqlite/dist/wa-sqlite-async.wasm?url'
import { IDBBatchAtomicVFS } from 'wa-sqlite/src/examples/IDBBatchAtomicVFS.js'

export async function openSQLite() {
  if (!navigator.locks) throw new Error('SQLite requires Web Locks. Open the app over HTTPS or localhost in a supported browser.')
  const sqlite = Factory(await SQLiteModule({ locateFile: () => wasmUrl }))
  const vfs = new IDBBatchAtomicVFS('recipes-sqlite-pages', { durability: 'strict' })
  sqlite.vfs_register(vfs, false)
  const handle = await sqlite.open_v2('recipes.sqlite3', undefined, vfs.name)
  const locked = <T>(work: () => Promise<T>) => navigator.locks.request('recipes-sqlite-library', work)
  return { sqlite, handle, locked }
}
