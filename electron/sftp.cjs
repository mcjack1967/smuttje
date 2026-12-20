const dns = require('node:dns').promises
const path = require('node:path')
const { Client } = require('ssh2')

const CONNECT_TIMEOUT_MS = 8_000
const UNREACHABLE_CODES = new Set([
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_NONAME',
  'EPIPE',
])

function isLocalNetworkIp(ip) {
  const cleaned = String(ip).trim().replace(/^\[|\]$/g, '').toLowerCase()
  const ipv4 = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ipv4)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    if (a > 255 || b > 255 || c > 255 || d > 255) return false
    if (a === 10) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 169 && b === 254) return true
    if (a === 127) return true
    return false
  }
  if (cleaned.includes(':')) {
    if (cleaned === '::1') return true
    if (/^f[cd][0-9a-f]{2}:/.test(cleaned)) return true
    if (/^fe[89ab][0-9a-f]:/.test(cleaned)) return true
    return false
  }
  return false
}

async function resolveLocalHost(host) {
  const cleaned = String(host || '').trim().replace(/^\[|\]$/g, '')
  if (!cleaned) throw new Error('SFTP host is required')
  if (/^\d+(\.\d+){3}$/.test(cleaned) || cleaned.includes(':')) {
    if (!isLocalNetworkIp(cleaned)) throw new Error('NAS_LOCAL_ONLY: Only local network or VPN addresses are allowed')
    return cleaned
  }
  let records
  try {
    records = await dns.lookup(cleaned, { all: true })
  } catch (err) {
    throw new Error(`NAS_UNREACHABLE: ${err.code || err.message}`)
  }
  if (!records.length) throw new Error('NAS_UNREACHABLE: Host could not be resolved')
  for (const rec of records) {
    if (!isLocalNetworkIp(rec.address)) {
      throw new Error(`NAS_LOCAL_ONLY: Host ${cleaned} resolved to non-local address ${rec.address}`)
    }
  }
  return records[0].address
}

function normalizeRoot(remotePath) {
  const norm = path.posix.normalize(String(remotePath || '/').replace(/\\/g, '/'))
  const rooted = norm.startsWith('/') ? norm : `/${norm}`
  return rooted === '/' ? '/' : rooted.replace(/\/+$/, '')
}

function joinRemote(root, relPath) {
  const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const resolved = path.posix.normalize(path.posix.join(root, cleanRel))
  if (root !== '/' && resolved !== root && !resolved.startsWith(`${root}/`)) {
    throw new Error('Invalid SFTP path traversal')
  }
  return resolved
}

function wrapError(err) {
  if (err && typeof err.message === 'string' && (err.message.startsWith('NAS_UNREACHABLE') || err.message.startsWith('NAS_LOCAL_ONLY') || err.message.startsWith('AUTH_ERROR'))) {
    return err
  }
  if (err && (err.level === 'client-authentication' || /authentication methods failed/i.test(err.message || ''))) {
    return new Error(`AUTH_ERROR: ${err.message || 'Authentication failed'}`)
  }
  if (err && (UNREACHABLE_CODES.has(err.code) || /Timed out|handshake|unreachable|refused|reset/i.test(err.message || ''))) {
    return new Error(`NAS_UNREACHABLE: ${err.code || err.message}`)
  }
  return err instanceof Error ? err : new Error(String(err))
}

async function withSftp(config, work) {
  const address = await resolveLocalHost(config.host)
  const root = normalizeRoot(config.remotePath)
  return new Promise((resolve, reject) => {
    const conn = new Client()
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      try { conn.end() } catch { /* ignore */ }
      reject(wrapError(err))
    }
    conn.on('error', fail)
    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) return fail(err)
        Promise.resolve(work(sftp, root))
          .then((res) => {
            if (settled) return
            settled = true
            conn.end()
            resolve(res)
          })
          .catch(fail)
      })
    })
    conn.connect({
      host: address,
      port: Number(config.port) || 22,
      username: config.user,
      password: config.password,
      readyTimeout: CONNECT_TIMEOUT_MS,
      tryKeyboard: true,
    })
    conn.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
      finish(prompts.map(() => config.password))
    })
  })
}

const sftpStat = (sftp, p) => new Promise((res, rej) => sftp.stat(p, (e, s) => (e ? rej(e) : res(s))))
const sftpReaddir = (sftp, p) => new Promise((res, rej) => sftp.readdir(p, (e, list) => (e ? rej(e) : res(list))))
const sftpMkdir = (sftp, p) => new Promise((res, rej) => sftp.mkdir(p, (e) => (e ? rej(e) : res())))
const sftpUnlink = (sftp, p) => new Promise((res, rej) => sftp.unlink(p, (e) => (e ? rej(e) : res())))

function sftpReadFile(sftp, p) {
  return new Promise((resolve, reject) => {
    const chunks = []
    const stream = sftp.createReadStream(p)
    stream.on('data', (chunk) => chunks.push(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))))
  })
}

function sftpWriteFile(sftp, p, data) {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(p)
    stream.on('error', reject)
    stream.on('close', () => resolve())
    stream.end(Buffer.from(data))
  })
}

const mtimeVersion = (attrs) => `${Number(attrs.mtime || 0) * 1000}:${Number(attrs.size || 0)}`

async function test(config) {
  await withSftp(config, async (sftp, root) => {
    const st = await sftpStat(sftp, root)
    if (!st.isDirectory()) throw new Error(`Remote SFTP path is not a directory: ${root}`)
  })
}

async function list(config) {
  return withSftp(config, async (sftp, root) => {
    const entries = []
    const walk = async (dirPath, prefix) => {
      const items = await sftpReaddir(sftp, dirPath)
      for (const item of items) {
        const name = item.filename
        if (name === '.' || name === '..') continue
        if (name.startsWith('.') && name !== '.recipe-app') continue
        const relPath = prefix ? `${prefix}/${name}` : name
        const fullPath = joinRemote(root, relPath)
        const isDirectory = item.attrs.isDirectory()
        entries.push({
          path: relPath,
          name,
          isDirectory,
          modifiedTime: isDirectory ? '' : mtimeVersion(item.attrs),
        })
        if (isDirectory) await walk(fullPath, relPath)
      }
    }
    await walk(root, '')
    return entries
  })
}

async function mkdir(config, relPath) {
  await withSftp(config, async (sftp, root) => {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean)
    let current = root
    for (const part of parts) {
      current = joinRemote(current, part)
      try {
        const st = await sftpStat(sftp, current)
        if (!st.isDirectory()) throw new Error(`Path exists and is not a directory: ${current}`)
      } catch (err) {
        if (err && err.code === 2) {
          await sftpMkdir(sftp, current)
        } else {
          throw err
        }
      }
    }
  })
}

async function read(config, relPath) {
  return withSftp(config, (sftp, root) => sftpReadFile(sftp, joinRemote(root, relPath)))
}

async function write(config, relPath, data) {
  return withSftp(config, async (sftp, root) => {
    const fullPath = joinRemote(root, relPath)
    await sftpWriteFile(sftp, fullPath, data)
    const st = await sftpStat(sftp, fullPath)
    return { modifiedTime: mtimeVersion(st) }
  })
}

async function remove(config, relPath) {
  await withSftp(config, async (sftp, root) => {
    try {
      await sftpUnlink(sftp, joinRemote(root, relPath))
    } catch (err) {
      if (!(err && err.code === 2)) throw err
    }
  })
}

module.exports = { test, list, mkdir, read, write, remove }
