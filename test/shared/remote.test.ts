import { describe, expect, it } from 'vitest'
import {
  isCandidateAddress,
  isExpectedHost,
  isExpectedOrigin,
  networkChanged,
  normalizeMac,
  parseArpMac,
  parseLinuxDefaultGateway,
  parseMacDefaultGateway,
  parseWindowsDefaultGateway,
  readCookie,
  titleFromPrompt
} from '@shared/remote'

describe('isCandidateAddress', () => {
  it('accepts LAN IPv4 addresses', () => {
    expect(isCandidateAddress('192.168.1.5', 'IPv4', false)).toBe(true)
    expect(isCandidateAddress('10.0.0.2', 4, false)).toBe(true)
  })
  it('rejects loopback, link-local, internal and IPv6', () => {
    expect(isCandidateAddress('127.0.0.1', 'IPv4', false)).toBe(false)
    expect(isCandidateAddress('169.254.3.4', 'IPv4', false)).toBe(false)
    expect(isCandidateAddress('192.168.1.5', 'IPv4', true)).toBe(false)
    expect(isCandidateAddress('fe80::1', 'IPv6', false)).toBe(false)
  })
})

describe('host and origin checks', () => {
  it('requires the exact listening address and port', () => {
    expect(isExpectedHost('192.168.1.5:5000', '192.168.1.5', 5000)).toBe(true)
    expect(isExpectedHost('evil.example:5000', '192.168.1.5', 5000)).toBe(false)
    expect(isExpectedHost('192.168.1.5', '192.168.1.5', 5000)).toBe(false)
    expect(isExpectedHost(undefined, '192.168.1.5', 5000)).toBe(false)
    expect(isExpectedOrigin('http://192.168.1.5:5000', '192.168.1.5', 5000)).toBe(true)
    expect(isExpectedOrigin('https://192.168.1.5:5000', '192.168.1.5', 5000)).toBe(false)
    expect(isExpectedOrigin(undefined, '192.168.1.5', 5000)).toBe(false)
  })
})

describe('readCookie', () => {
  it('finds the named cookie', () => {
    expect(readCookie('a=1; shovel_remote=abc; b=2', 'shovel_remote')).toBe('abc')
    expect(readCookie('xshovel_remote=abc', 'shovel_remote')).toBeNull()
    expect(readCookie(undefined, 'shovel_remote')).toBeNull()
  })
})

describe('networkChanged', () => {
  const start = { addressPresent: true, gatewayAddress: '192.168.1.1', gatewayMac: 'aa:bb:cc:dd:ee:ff' }
  it('stays when nothing changed or a value could not be read', () => {
    expect(networkChanged(start, start)).toBe(false)
    expect(networkChanged(start, { ...start, gatewayMac: null })).toBe(false)
    expect(networkChanged(start, { ...start, gatewayAddress: null, gatewayMac: null })).toBe(false)
  })
  it('detects a lost address, another gateway or another router', () => {
    expect(networkChanged(start, { ...start, addressPresent: false })).toBe(true)
    expect(networkChanged(start, { ...start, gatewayAddress: '192.168.0.1' })).toBe(true)
    expect(networkChanged(start, { ...start, gatewayMac: '11:22:33:44:55:66' })).toBe(true)
  })
})

describe('normalizeMac', () => {
  it('pads and lowercases', () => {
    expect(normalizeMac('A4:2B:B0:1:2:3')).toBe('a4:2b:b0:01:02:03')
    expect(normalizeMac('a4-2b-b0-01-02-03')).toBe('a4:2b:b0:01:02:03')
  })
  it('rejects broadcast and malformed values', () => {
    expect(normalizeMac('ff:ff:ff:ff:ff:ff')).toBeNull()
    expect(normalizeMac('(incomplete)')).toBeNull()
  })
})

describe('default gateway parsers', () => {
  it('reads macOS route output', () => {
    const out = '   route to: default\ndestination: default\n    gateway: 192.168.1.1\n  interface: en0\n'
    expect(parseMacDefaultGateway(out)).toBe('192.168.1.1')
    expect(parseMacDefaultGateway('route: writing to routing socket: not in table')).toBeNull()
  })
  it('reads Linux ip route output for the interface', () => {
    const out = 'default via 10.0.0.1 dev wlan0 proto dhcp metric 600\ndefault via 192.168.1.1 dev eth0 proto dhcp\n'
    expect(parseLinuxDefaultGateway(out, 'eth0')).toBe('192.168.1.1')
    expect(parseLinuxDefaultGateway(out, 'eth1')).toBeNull()
  })
  it('reads Windows route print output for the interface address', () => {
    const out = [
      'IPv4 Route Table',
      'Active Routes:',
      'Network Destination        Netmask          Gateway       Interface  Metric',
      '          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.10     25',
      '          0.0.0.0          0.0.0.0         10.0.0.1       10.0.0.20     35'
    ].join('\r\n')
    expect(parseWindowsDefaultGateway(out, '10.0.0.20')).toBe('10.0.0.1')
    expect(parseWindowsDefaultGateway(out, '192.168.1.10')).toBe('192.168.1.1')
    expect(parseWindowsDefaultGateway(out, '172.16.0.1')).toBeNull()
  })
})

describe('parseArpMac', () => {
  it('reads macOS arp -n', () => {
    expect(parseArpMac('? (192.168.1.1) at a4:2b:b0:1:2:3 on en0 ifscope [ethernet]', '192.168.1.1')).toBe(
      'a4:2b:b0:01:02:03'
    )
    expect(parseArpMac('? (192.168.1.1) at (incomplete) on en0 ifscope [ethernet]', '192.168.1.1')).toBeNull()
  })
  it('reads Windows arp -a', () => {
    const out = '\r\nInterface: 192.168.1.10 --- 0x5\r\n  Internet Address      Physical Address      Type\r\n  192.168.1.1           a4-2b-b0-01-02-03     dynamic\r\n'
    expect(parseArpMac(out, '192.168.1.1')).toBe('a4:2b:b0:01:02:03')
  })
  it('reads Linux ip neigh and does not match a longer address', () => {
    expect(parseArpMac('192.168.1.1 dev eth0 lladdr a4:2b:b0:01:02:03 REACHABLE', '192.168.1.1')).toBe(
      'a4:2b:b0:01:02:03'
    )
    expect(parseArpMac('192.168.1.10 dev eth0 lladdr a4:2b:b0:01:02:03 REACHABLE', '192.168.1.1')).toBeNull()
  })
})

describe('titleFromPrompt', () => {
  it('uses the first non-empty line, truncated', () => {
    expect(titleFromPrompt('\n  hello world\nsecond')).toBe('hello world')
    expect(titleFromPrompt('a'.repeat(50), 40)).toBe(`${'a'.repeat(40)}…`)
  })
})
