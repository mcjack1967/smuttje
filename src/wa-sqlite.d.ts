declare module 'wa-sqlite/src/examples/IDBBatchAtomicVFS.js' {
  export const IDBBatchAtomicVFS: new (
    databaseName: string, options: { durability: 'strict' },
  ) => SQLiteVFS & { name: string }
}
