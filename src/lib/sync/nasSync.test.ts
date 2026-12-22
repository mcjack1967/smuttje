import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearAll, db } from '../storage/db'
import { AuthError } from './types'
import { NasLocalOnlyError, NasUnreachableError } from './nasHost'
import { NetworkPathDrive, type NetworkPathTransport } from './networkPath'
import { SftpDrive, type SftpConfig, type SftpTransport } from './sftp'
import { downloadImage, resetSyncTarget, syncWithDrive, TargetMismatch } from './sync'

function createMemorySftpTransport() {
  const files = new Map<string, { data: Uint8Array; modifiedTime: string }>()
  const dirs = new Set<string>()
  let tick = 1
  const nextVersion = (len: number) => `${1700000000000 + tick++ * 1000}:${len}`

  const transport: SftpTransport = {
    async test() {},
    async list() {
      const out = [
        ...[...dirs].map((p) => ({ path: p, name: p.split('/').pop()!, isDirectory: true, modifiedTime: '' })),
        ...[...files.entries()].map(([p, f]) => ({
          path: p,
          name: p.split('/').pop()!,
          isDirectory: false,
          modifiedTime: f.modifiedTime,
        })),
      ]
      return out
    },
    async mkdir(_config, relPath) {
      dirs.add(relPath)
    },
    async read(_config, relPath) {
      const f = files.get(relPath)
      if (!f) throw new Error('ENOENT')
      return f.data
    },
    async write(_config, relPath, data) {
      const modifiedTime = nextVersion(data.length)
      files.set(relPath, { data: new Uint8Array(data), modifiedTime })
      return { modifiedTime }
    },
    async remove(_config, relPath) {
      files.delete(relPath)
    },
  }

  return { files, dirs, transport, nextVersion }
}

const sftpConfig: SftpConfig = {
  host: 'fritz.box',
  port: 22,
  user: 'ftpuser',
  password: 'secret',
  remotePath: '/FRITZ.NAS/Rezepte',
}

beforeEach(async () => {
  await clearAll()
})

describe('SftpDrive & syncWithDrive (sftp)', () => {
  it('syncs recipes, images, and docs bi-directionally with Fritz!Box SFTP', async () => {
    const { files, transport, nextVersion } = createMemorySftpTransport()
    const enc = new TextEncoder()
    files.set('Suppe.md', { data: enc.encode('# Suppe\n'), modifiedTime: nextVersion(8) })
    files.set('bilder/suppe.jpg', { data: enc.encode('jpg-data'), modifiedTime: nextVersion(8) })

    const d = await db()
    await d.put('recipes', { path: 'Pasta.md', content: '# Pasta\n', dirty: true, deleted: false, updatedAt: Date.now() })

    const res = await syncWithDrive({ provider: 'sftp', config: sftpConfig, transport })
    expect(res.uploaded).toBe(1)
    expect(res.downloaded).toBe(1)
    expect(res.imagesChanged).toBe(true)

    expect(new TextDecoder().decode(files.get('Pasta.md')!.data)).toBe('# Pasta\n')
    expect((await d.get('recipes', 'Suppe.md'))?.content).toBe('# Suppe\n')

    const imgBlob = await downloadImage({ provider: 'sftp', config: sftpConfig, transport }, 'bilder/suppe.jpg')
    expect(await imgBlob.text()).toBe('jpg-data')
  })

  it('maps unreachable errors to NasUnreachableError and auth errors to AuthError', async () => {
    const unreachableTransport: SftpTransport = {
      async test() { throw new Error('NAS_UNREACHABLE: EHOSTUNREACH') },
      async list() { return [] },
      async mkdir() {},
      async read() { return new Uint8Array() },
      async write() { return { modifiedTime: '0:0' } },
      async remove() {},
    }
    await expect(syncWithDrive({ provider: 'sftp', config: sftpConfig, transport: unreachableTransport }))
      .rejects.toBeInstanceOf(NasUnreachableError)

    const authFailTransport: SftpTransport = {
      ...unreachableTransport,
      async test() { throw new Error('AUTH_ERROR: All configured authentication methods failed') },
    }
    await expect(syncWithDrive({ provider: 'sftp', config: sftpConfig, transport: authFailTransport }))
      .rejects.toBeInstanceOf(AuthError)
  })

  it('rejects public internet hosts with NasLocalOnlyError', () => {
    const { transport } = createMemorySftpTransport()
    expect(() => new SftpDrive({ ...sftpConfig, host: 'example.com' }, transport)).toThrow(NasLocalOnlyError)
  })
})

describe('NetworkPathDrive & syncWithDrive (network)', () => {
  it('syncs recipes and reports NasUnreachableError when the NAS share is unmounted', async () => {
    const files = new Map<string, { data: Uint8Array; modifiedTime: string }>()
    const dirs = new Set<string>()
    let tick = 1
    const nextVersion = (len: number) => `${1700000000000 + tick++ * 1000}:${len}`
    let mounted = true

    const ensureMounted = () => {
      if (!mounted) throw new Error('NAS_UNREACHABLE: ENOENT')
    }

    const transport: NetworkPathTransport = {
      async test() { ensureMounted() },
      async list() {
        ensureMounted()
        return [
          ...[...dirs].map((p) => ({ path: p, name: p.split('/').pop()!, isDirectory: true, modifiedTime: '' })),
          ...[...files.entries()].map(([p, f]) => ({
            path: p,
            name: p.split('/').pop()!,
            isDirectory: false,
            modifiedTime: f.modifiedTime,
          })),
        ]
      },
      async mkdir(_root, relPath) { ensureMounted(); dirs.add(relPath) },
      async read(_root, relPath) {
        ensureMounted()
        const f = files.get(relPath)
        if (!f) throw new Error('ENOENT')
        return f.data
      },
      async write(_root, relPath, data) {
        ensureMounted()
        const modifiedTime = nextVersion(data.length)
        files.set(relPath, { data: new Uint8Array(data), modifiedTime })
        return { modifiedTime }
      },
      async remove(_root, relPath) { ensureMounted(); files.delete(relPath) },
    }

    const enc = new TextEncoder()
    files.set('Remote.md', { data: enc.encode('# Remote\n'), modifiedTime: nextVersion(9) })
    const d = await db()
    await d.put('recipes', { path: 'Sub/Local.md', content: '# Local\n', dirty: true, deleted: false, updatedAt: Date.now() })

    const res = await syncWithDrive({ provider: 'network', folderPath: '/Volumes/FRITZ.NAS/Rezepte', transport })
    expect(res.uploaded).toBe(1)
    expect(res.downloaded).toBe(1)
    expect(new TextDecoder().decode(files.get('Sub/Local.md')!.data)).toBe('# Local\n')
    expect((await d.get('recipes', 'Remote.md'))?.content).toBe('# Remote\n')

    // Unmounted NAS share throws NasUnreachableError
    mounted = false
    const unmountedDrive = new NetworkPathDrive('/Volumes/FRITZ.NAS/Rezepte', transport)
    await expect(unmountedDrive.target()).rejects.toBeInstanceOf(NasUnreachableError)

    // Switching to another target throws TargetMismatch until resetSyncTarget() is called
    mounted = true
    const newFiles = new Map<string, { data: Uint8Array; modifiedTime: string }>()
    const newTransport: NetworkPathTransport = {
      ...transport,
      async list() {
        return [...newFiles.entries()].map(([p, f]) => ({
          path: p,
          name: p.split('/').pop()!,
          isDirectory: false,
          modifiedTime: f.modifiedTime,
        }))
      },
      async read(_root, relPath) {
        const f = newFiles.get(relPath)
        if (!f) throw new Error('ENOENT')
        return f.data
      },
      async write(_root, relPath, data) {
        const modifiedTime = nextVersion(data.length)
        newFiles.set(relPath, { data: new Uint8Array(data), modifiedTime })
        return { modifiedTime }
      },
      async remove(_root, relPath) { newFiles.delete(relPath) },
    }

    await expect(
      syncWithDrive({ provider: 'network', folderPath: '/Volumes/FRITZ.NAS/Rezepte2', transport: newTransport }),
    ).rejects.toBeInstanceOf(TargetMismatch)

    await resetSyncTarget()
    // Pre-populate identical recipe and image in target 2 to verify no false conflict is raised
    newFiles.set('Remote.md', { data: enc.encode('# Remote\n'), modifiedTime: nextVersion(9) })
    const imgBytes = enc.encode('same-image-bytes')
    newFiles.set('bilder/ramen.jpg', { data: imgBytes, modifiedTime: nextVersion(imgBytes.length) })
    await d.put('images', { path: 'bilder/ramen.jpg', mimeType: 'image/jpeg', data: imgBytes.buffer.slice(0), dirty: true })

    const switched = await syncWithDrive({ provider: 'network', folderPath: '/Volumes/FRITZ.NAS/Rezepte2', transport: newTransport })
    expect(switched.conflicts).toEqual([])
    expect(switched.uploaded).toBe(1)
    expect(new TextDecoder().decode(newFiles.get('Remote.md')!.data)).toBe('# Remote\n')
    expect(new TextDecoder().decode(newFiles.get('Sub/Local.md')!.data)).toBe('# Local\n')
    expect((await d.get('images', 'bilder/ramen.jpg'))?.dirty).toBe(false)

    // Differing image bytes create a conflict copy instead of aborting sync
    const localOther = enc.encode('local-v2-bytes')
    const remoteOther = enc.encode('remote-v2-bytes')
    newFiles.set('bilder/cake.jpg', { data: remoteOther, modifiedTime: nextVersion(remoteOther.length) })
    await d.put('images', { path: 'bilder/cake.jpg', mimeType: 'image/jpeg', data: localOther.buffer.slice(0), dirty: true })
    const conflicted = await syncWithDrive({ provider: 'network', folderPath: '/Volumes/FRITZ.NAS/Rezepte2', transport: newTransport })
    expect(conflicted.conflicts).toEqual(['bilder/cake.jpg'])
    expect([...newFiles.keys()].some((k) => k.startsWith('bilder/cake (Konflikt') && k.endsWith('.jpg'))).toBe(true)
    expect((await d.get('images', 'bilder/cake.jpg'))?.dirty).toBe(false)
  })
})
