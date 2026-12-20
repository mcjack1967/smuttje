export class NasUnreachableError extends Error {
  constructor(message = 'NAS unreachable') {
    super(message)
    this.name = 'NasUnreachableError'
  }
}

export class NasLocalOnlyError extends Error {
  constructor(message = 'Only local network or VPN addresses are allowed') {
    super(message)
    this.name = 'NasLocalOnlyError'
  }
}

const MIME_BY_EXT: Record<string, string> = {
  md: 'text/markdown',
  json: 'application/json',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
}

export function mimeTypeForPath(filePath: string): string {
  const dot = filePath.lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return MIME_BY_EXT[filePath.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream'
}

/** Returns true if an IPv4 or IPv6 literal belongs to a private LAN, VPN (CGNAT/WireGuard/Tailscale), link-local, or loopback range. */
export function isLocalNetworkIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, '').toLowerCase()
  const ipv4 = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ipv4)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    if (a > 255 || b > 255 || c > 255 || d > 255) return false
    if (a === 10) return true // 10.0.0.0/8 (RFC 1918)
    if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 (RFC 1918)
    if (a === 192 && b === 168) return true // 192.168.0.0/16 (RFC 1918)
    if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (VPN / Tailscale / CGNAT)
    if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local)
    if (a === 127) return true // 127.0.0.0/8 (loopback)
    return false
  }

  if (cleaned.includes(':')) {
    if (cleaned === '::1') return true
    if (/^f[cd][0-9a-f]{2}:/.test(cleaned)) return true // fc00::/7 (IPv6 ULA)
    if (/^fe[89ab][0-9a-f]:/.test(cleaned)) return true // fe80::/10 (IPv6 link-local)
    return false
  }

  return false
}

const LOCAL_HOST_SUFFIXES = ['.local', '.lan', '.home', '.home.arpa', '.internal', '.fritz.box']

/**
 * Validates that a NAS host targets the local network or a VPN:
 * - Private/VPN/link-local IP addresses (e.g. 192.168.178.1, 10.x.x.x, 100.64.x.x)
 * - Fritz!Box and local mDNS/DNS suffixes (fritz.box, *.fritz.box, *.local, *.lan, *.home, *.home.arpa, *.internal)
 * - Unqualified single-label LAN hostnames (e.g. fritzbox, nas, synology, diskstation)
 */
export function isLocalNetworkHost(rawHost: string): boolean {
  const host = rawHost.trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || /[\s/\\:@?#"']/.test(host)) return false
  if (host === 'localhost' || host === 'fritz.box') return true
  if (/^\d+(\.\d+){3}$/.test(host) || host.includes(':')) return isLocalNetworkIp(host)
  if (LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)) return true
  // Single-label LAN hostname without dots (e.g. "nas", "diskstation")
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return true
  return false
}

export function validateNasHost(rawHost: string): string {
  const host = rawHost.trim()
  if (!host) throw new Error('NAS host is required')
  if (!isLocalNetworkHost(host)) throw new NasLocalOnlyError()
  return host
}

export function normalizeRemotePath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/')
  if (!trimmed) return '/'
  const collapsed = trimmed.replace(/\/+/g, '/').replace(/\/$/, '')
  const normalized = collapsed.startsWith('/') ? collapsed : `/${collapsed}`
  for (const part of normalized.split('/').filter(Boolean)) {
    if (part === '.' || part === '..' || /[\p{Cc}]/u.test(part)) throw new Error('Invalid remote path')
  }
  return normalized || '/'
}

export function validateRelativeSegment(name: string): string {
  if (!name || name === '.' || name === '..' || /[/\\\p{Cc}]/u.test(name)) {
    throw new Error(`Invalid file name: ${name}`)
  }
  return name
}

const UNREACHABLE_MARKERS = [
  'NAS_UNREACHABLE',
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
  'ESTALE',
  'EIO',
  'Timed out while waiting for handshake',
  'Connection lost before handshake',
  'No route to host',
  'Network is unreachable',
  'ConnectException',
  'UnknownHostException',
  'SocketTimeoutException',
  'NoRouteToHostException',
]

export function isUnreachableError(error: unknown): boolean {
  if (error instanceof NasUnreachableError) return true
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return UNREACHABLE_MARKERS.some((marker) => msg.includes(marker))
}
