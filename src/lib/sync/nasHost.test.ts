import { describe, expect, it } from 'vitest'
import {
  isLocalNetworkHost,
  isLocalNetworkIp,
  isUnreachableError,
  NasLocalOnlyError,
  NasUnreachableError,
  normalizeRemotePath,
  validateNasHost,
} from './nasHost'

describe('nasHost', () => {
  it('accepts private LAN, VPN (CGNAT/WireGuard/Tailscale), link-local and loopback IPs', () => {
    expect(isLocalNetworkIp('192.168.178.1')).toBe(true)
    expect(isLocalNetworkIp('10.0.0.5')).toBe(true)
    expect(isLocalNetworkIp('172.16.0.1')).toBe(true)
    expect(isLocalNetworkIp('172.31.255.254')).toBe(true)
    expect(isLocalNetworkIp('100.64.0.1')).toBe(true)
    expect(isLocalNetworkIp('100.127.255.254')).toBe(true)
    expect(isLocalNetworkIp('127.0.0.1')).toBe(true)
    expect(isLocalNetworkIp('169.254.1.10')).toBe(true)
    expect(isLocalNetworkIp('::1')).toBe(true)
    expect(isLocalNetworkIp('fd00::1')).toBe(true)
    expect(isLocalNetworkIp('fe80::1')).toBe(true)
  })

  it('rejects public IP addresses', () => {
    expect(isLocalNetworkIp('8.8.8.8')).toBe(false)
    expect(isLocalNetworkIp('1.1.1.1')).toBe(false)
    expect(isLocalNetworkIp('172.32.0.1')).toBe(false)
    expect(isLocalNetworkIp('100.63.255.255')).toBe(false)
    expect(isLocalNetworkIp('192.169.1.1')).toBe(false)
    expect(isLocalNetworkIp('2001:4860:4860::8888')).toBe(false)
  })

  it('accepts Fritz!Box, local suffixes and unqualified LAN hostnames, rejecting public domains', () => {
    expect(isLocalNetworkHost('fritz.box')).toBe(true)
    expect(isLocalNetworkHost('nas.fritz.box')).toBe(true)
    expect(isLocalNetworkHost('synology.local')).toBe(true)
    expect(isLocalNetworkHost('nas.lan')).toBe(true)
    expect(isLocalNetworkHost('nas.home.arpa')).toBe(true)
    expect(isLocalNetworkHost('diskstation')).toBe(true)
    expect(isLocalNetworkHost('192.168.178.1')).toBe(true)

    expect(isLocalNetworkHost('example.com')).toBe(false)
    expect(isLocalNetworkHost('nas.my-domain.de')).toBe(false)
    expect(isLocalNetworkHost('8.8.8.8')).toBe(false)
    expect(() => validateNasHost('example.com')).toThrow(NasLocalOnlyError)
  })

  it('normalizes remote SFTP paths and rejects traversal', () => {
    expect(normalizeRemotePath('FRITZ.NAS/Rezepte/')).toBe('/FRITZ.NAS/Rezepte')
    expect(normalizeRemotePath('\\FRITZ.NAS\\Rezepte')).toBe('/FRITZ.NAS/Rezepte')
    expect(normalizeRemotePath('')).toBe('/')
    expect(() => normalizeRemotePath('/FRITZ.NAS/../etc')).toThrow('Invalid remote path')
  })

  it('detects unreachable network errors', () => {
    expect(isUnreachableError(new NasUnreachableError())).toBe(true)
    expect(isUnreachableError(new Error('NAS_UNREACHABLE: EHOSTUNREACH'))).toBe(true)
    expect(isUnreachableError(new Error('connect ETIMEDOUT 192.168.178.1:22'))).toBe(true)
    expect(isUnreachableError(new Error('AUTH_ERROR: bad password'))).toBe(false)
  })
})
