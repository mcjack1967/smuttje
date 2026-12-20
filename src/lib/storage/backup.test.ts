import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearAll, db } from './db'
import {
  backupsToPrune,
  buildLibraryZip,
  formatBackupFilename,
  formatExportFilename,
  isBackupDue,
  saveBackupToSync,
} from './backup'
import { crc32, createZip } from './zip'
import type { NetworkPathTransport } from '../sync/networkPath'

beforeEach(async () => {
  await clearAll()
})

describe('zip', () => {
  it('computes standard IEEE CRC-32 and creates a valid PKZIP archive', () => {
    const enc = new TextEncoder()
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926)

    const zip = createZip([
      { path: 'Pasta.md', data: enc.encode('# Pasta\n') },
      { path: 'bilder/käse.jpg', data: new Uint8Array([1, 2, 3, 4]) },
    ])
    const view = new DataView(zip.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50) // local file header
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50) // EOCD
    expect(view.getUint16(zip.length - 12, true)).toBe(2) // entry count
  })
})

describe('backup scheduling, naming & retention', () => {
  it('formats backup and export filenames with YYYYMMDD timestamp', () => {
    const d = new Date(2026, 11, 20, 9, 5, 3)
    expect(formatBackupFilename(d)).toBe('20261220_backup_smuttje.zip')
    expect(formatBackupFilename(d, ['20261220_backup_smuttje.zip'])).toBe('20261220_090503_backup_smuttje.zip')
    expect(formatExportFilename(d)).toBe('20261220_recipes_smuttje.zip')
  })

  it('evaluates daily, weekly, and monthly backup schedules', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0)
    const day = 24 * 60 * 60 * 1000
    expect(isBackupDue('off', undefined, now)).toBe(false)
    expect(isBackupDue('daily', undefined, now)).toBe(true)
    expect(isBackupDue('daily', now - day + 1000, now)).toBe(false)
    expect(isBackupDue('daily', now - day, now)).toBe(true)
    expect(isBackupDue('weekly', now - 6 * day, now)).toBe(false)
    expect(isBackupDue('weekly', now - 7 * day, now)).toBe(true)
    expect(isBackupDue('monthly', now - 29 * day, now)).toBe(false)
    expect(isBackupDue('monthly', now - 30 * day, now)).toBe(true)
  })

  it('prunes oldest backups beyond configured retention while ignoring unrelated files', () => {
    const names = [
      '20261215_backup_smuttje.zip',
      '20261218_backup_smuttje.zip',
      '20261219_backup_smuttje.zip',
      '20261220_backup_smuttje.zip',
      'notes.zip',
    ]
    expect(backupsToPrune(names, 2)).toEqual([
      '20261218_backup_smuttje.zip',
      '20261215_backup_smuttje.zip',
    ])
  })

  it('builds a library ZIP and saves & prunes backups in the sync folder', async () => {
    const d = await db()
    await d.put('recipes', { path: 'Suppe.md', content: '# Suppe\n', dirty: false, deleted: false, updatedAt: Date.now() })
    await d.put('recipes', { path: 'Deleted.md', content: '# Gone\n', dirty: true, deleted: true, updatedAt: Date.now() })
    await d.put('docs', { name: 'mealplan', data: { entries: [] }, dirty: false })

    const exportZip = await buildLibraryZip(false)
    expect(exportZip.recipeCount).toBe(1)
    expect(new TextDecoder().decode(exportZip.bytes)).toContain('Suppe.md')
    expect(new TextDecoder().decode(exportZip.bytes)).not.toContain('Deleted.md')
    expect(new TextDecoder().decode(exportZip.bytes)).not.toContain('.recipe-app/mealplan.json')

    const backupZip = await buildLibraryZip(true)
    expect(new TextDecoder().decode(backupZip.bytes)).toContain('.recipe-app/mealplan.json')

    const files = new Map<string, Uint8Array>([
      ['backups/20261217_backup_smuttje.zip', new Uint8Array([1])],
      ['backups/20261218_backup_smuttje.zip', new Uint8Array([2])],
      ['backups/20261219_backup_smuttje.zip', new Uint8Array([3])],
    ])
    const dirs = new Set<string>(['backups'])
    const transport: NetworkPathTransport = {
      async test() {},
      async list() {
        return [
          ...[...dirs].map((p) => ({ path: p, name: p.split('/').pop()!, isDirectory: true, modifiedTime: '' })),
          ...[...files.entries()].map(([p, data]) => ({ path: p, name: p.split('/').pop()!, isDirectory: false, modifiedTime: `1:${data.length}` })),
        ]
      },
      async mkdir(_r, p) { dirs.add(p) },
      async read(_r, p) { return files.get(p)! },
      async write(_r, p, data) { files.set(p, new Uint8Array(data)); return { modifiedTime: `2:${data.length}` } },
      async remove(_r, p) { files.delete(p) },
    }

    const res = await saveBackupToSync(
      { provider: 'network', folderPath: '/tmp/nas', transport },
      2,
      new Date(2026, 11, 20, 8, 0, 0),
    )
    expect(res.filename).toBe('20261220_backup_smuttje.zip')
    expect(res.pruned).toBe(2)
    expect([...files.keys()].sort()).toEqual([
      'backups/20261219_backup_smuttje.zip',
      'backups/20261220_backup_smuttje.zip',
    ])
  })
})
