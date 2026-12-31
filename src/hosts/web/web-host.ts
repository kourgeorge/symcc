// T-2176: the board's network, split from web-front.ts: this machine's names and addresses, the Host names let in,
// and the URL host of an address.

import { hostname, networkInterfaces } from 'node:os'

export type Network = { hostname: string; addresses: string[] }

/** The line printed under the URLs when the board can be reached from other devices. */
export const LAN_WARNING = 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.'

/** This machine's hostname and its non-loopback, non-link-local addresses, IPv4 first. */
export function machineNetwork(): Network {
  const v4: string[] = []
  const v6: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.internal) continue
      const family = String(a.family)
      if (family === 'IPv4' || family === '4') v4.push(a.address)
      else if ((family === 'IPv6' || family === '6') && !/^fe[89ab]/i.test(a.address)) v6.push(a.address)
    }
  }
  let name = ''
  try {
    name = hostname()
  } catch {}
  return { hostname: name, addresses: [...new Set([...v4, ...v6])] }
}

/** An address as it goes in a URL's host: IPv6 in brackets. */
export const urlHost = (address: string) => (address.includes(':') ? `[${address}]` : address)

/** The names a Host header may carry (lower case, no port): loopback, and with lan this machine's names and addresses. */
export function machineNames(lan: boolean, net: () => Network): Set<string> {
  const names = new Set(['127.0.0.1', 'localhost'])
  if (!lan) return names
  names.add('[::1]')
  const n = net()
  const host = n.hostname.toLowerCase()
  if (/^[a-z0-9.-]+$/.test(host) && host !== '') {
    names.add(host)
    if (host.endsWith('.local')) names.add(host.slice(0, -'.local'.length))
    else if (!host.includes('.')) names.add(`${host}.local`)
  }
  for (const a of n.addresses) names.add(urlHost(a.toLowerCase()))
  return names
}

/** A Host header split into its name and port (80 when it gives none), or undefined when it is not one. */
export function splitHost(host: string): { name: string; port: number } | undefined {
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(host.toLowerCase())
  if (!m) return undefined
  return { name: m[1]!, port: m[2] === undefined ? 80 : Number(m[2]) }
}

/** The socket addresses of this machine itself. */
export const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
