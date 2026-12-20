const fs = require('node:fs/promises')
const path = require('node:path')

const UNREACHABLE_CODES = new Set([
  'ENOENT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTCONN',
  'EIO',
  'ESTALE',
  'EBUSY',
])

function resolveSafe(rootPath, relPath = '') {
  const root = path.resolve(String(rootPath || '').trim())
  if (!root) throw new Error('Network path is required')
  if (!relPath) return root
  const normalized = String(relPath).replace(/\\/g, '/').replace(/^\/+/, '')
  const target = path.resolve(root, ...normalized.split('/').filter(Boolean))
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('Invalid network path traversal')
  }
  return target
}

function wrapFsError(err, rootMissingIsUnreachable = false) {
  if (err && (UNREACHABLE_CODES.has(err.code) && (rootMissingIsUnreachable || err.code !== 'ENOENT'))) {
    return new Error(`NAS_UNREACHABLE: ${err.code || err.message}`)
  }
  return err instanceof Error ? err : new Error(String(err))
}

const versionOf = (stat) => `${Math.floor(stat.mtimeMs)}:${stat.size}`

async function test(rootPath) {
  try {
    const root = resolveSafe(rootPath)
    const st = await fs.stat(root)
    if (!st.isDirectory()) throw new Error(`Network path is not a directory: ${root}`)
  } catch (err) {
    throw wrapFsError(err, true)
  }
}

async function list(rootPath) {
  try {
    const root = resolveSafe(rootPath)
    const entries = []
    const walk = async (dirPath, prefix) => {
      const items = await fs.readdir(dirPath, { withFileTypes: true })
      for (const item of items) {
        const name = item.name
        if (name.startsWith('.') && name !== '.recipe-app') continue
        const relPath = prefix ? `${prefix}/${name}` : name
        const fullPath = path.join(dirPath, name)
        if (item.isDirectory()) {
          entries.push({ path: relPath, name, isDirectory: true, modifiedTime: '' })
          await walk(fullPath, relPath)
        } else if (item.isFile()) {
          const st = await fs.stat(fullPath)
          entries.push({ path: relPath, name, isDirectory: false, modifiedTime: versionOf(st) })
        }
      }
    }
    await walk(root, '')
    return entries
  } catch (err) {
    throw wrapFsError(err, true)
  }
}

async function mkdir(rootPath, relPath) {
  try {
    const target = resolveSafe(rootPath, relPath)
    await fs.mkdir(target, { recursive: true })
  } catch (err) {
    throw wrapFsError(err, false)
  }
}

async function read(rootPath, relPath) {
  try {
    const target = resolveSafe(rootPath, relPath)
    const buf = await fs.readFile(target)
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  } catch (err) {
    throw wrapFsError(err, false)
  }
}

async function write(rootPath, relPath, data) {
  const target = resolveSafe(rootPath, relPath)
  const tmp = path.join(path.dirname(target), `.smuttje-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  try {
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(tmp, Buffer.from(data))
    await fs.rename(tmp, target)
    const st = await fs.stat(target)
    return { modifiedTime: versionOf(st) }
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw wrapFsError(err, false)
  }
}

async function remove(rootPath, relPath) {
  try {
    const target = resolveSafe(rootPath, relPath)
    await fs.rm(target, { force: true })
  } catch (err) {
    throw wrapFsError(err, false)
  }
}

module.exports = { test, list, mkdir, read, write, remove }
