import { lookup } from 'node:dns/promises'
import net from 'node:net'

const BLOCKED_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0
}

function inV4(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask)
}

export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '')
  if (net.isIPv4(ip)) return BLOCKED_V4.some(([base, bits]) => inV4(ip, base, bits))
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') return true
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true
    if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7))
    return false
  }
  return true
}

export async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('不允许访问内网地址')
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('不允许访问内网地址')
    return
  }
  let addresses: { address: string }[]
  try {
    addresses = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new Error(`域名解析失败：${host}`)
  }
  if (!addresses.length) throw new Error(`域名解析失败：${host}`)
  for (const entry of addresses) {
    if (isPrivateAddress(entry.address)) throw new Error('不允许访问内网地址')
  }
}

export interface SafeFetchOptions {
  timeoutMs?: number
  maxBytes?: number
  headers?: Record<string, string>
  redirects?: number
  accept?: string
}

export interface SafeFetchResult {
  status: number
  headers: Headers
  body: Buffer
  finalUrl: string
  contentType: string
}

export async function safeFetch(url: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 8000
  const maxBytes = options.maxBytes ?? 1024 * 1024
  const maxRedirects = options.redirects ?? 3
  let current = url

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(current)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('只支持 http/https')
    await assertPublicHost(parsed.hostname)

    const signal = AbortSignal.timeout(timeoutMs)
    const res = await fetch(current, {
      redirect: 'manual',
      signal,
      headers: {
        'user-agent':
          'Mozilla/5.0 (compatible; NestBot/0.1; +https://github.com/Snowkei/nest) AppleWebKit/537.36 Chrome/126 Safari/537.36',
        accept: options.accept ?? 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...options.headers,
      },
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new Error(`重定向缺少 location（${res.status}）`)
      current = new URL(location, current).toString()
      try {
        await res.body?.cancel()
      } catch {
        /* ignore */
      }
      continue
    }

    const chunks: Buffer[] = []
    let size = 0
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        const buf = Buffer.from(chunk)
        size += buf.length
        if (size > maxBytes) throw new Error('响应体过大')
        chunks.push(buf)
      }
    }
    return {
      status: res.status,
      headers: res.headers,
      body: Buffer.concat(chunks),
      finalUrl: current,
      contentType: res.headers.get('content-type')?.toLowerCase() ?? '',
    }
  }
  throw new Error('重定向次数过多')
}
