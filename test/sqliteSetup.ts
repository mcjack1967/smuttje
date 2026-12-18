import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { vi } from 'vitest'

// Node lacks browser storage and Web Locks. Use the same SQLite engine with an
// in-memory file for unit tests; the legacy records still use fake-indexeddb.
vi.mock('../src/lib/storage/sqlite', async () => {
  const { Factory } = await import('wa-sqlite')
  const { default: createModule } = await import('wa-sqlite/dist/wa-sqlite-async.mjs')
  return { openSQLite: async () => {
    const file = createRequire(import.meta.url).resolve('wa-sqlite/dist/wa-sqlite-async.wasm')
    const sqlite = Factory(await createModule({ wasmBinary: await readFile(file) }))
    const handle = await sqlite.open_v2(':memory:')
    let tail = Promise.resolve()
    const locked = <T>(work: () => Promise<T>) => {
      const task = tail.then(work)
      tail = task.then(() => {}, () => {})
      return task
    }
    return { sqlite, handle, locked }
  } }
})
