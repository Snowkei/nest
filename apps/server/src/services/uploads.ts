import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AppConfig } from '../config'

const MAX_BYTES = 8 * 1024 * 1024
const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

function sniff(buf: Buffer): string | null {
  if (buf.length < 12) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (buf.subarray(4, 12).toString('ascii').includes('ftypavif')) return 'image/avif'
  return null
}

export class UploadService {
  constructor(private config: AppConfig) {}

  private get dir(): string {
    return path.join(this.config.dataDir, 'uploads')
  }

  async saveImage(input: string): Promise<{ url: string; hash: string; bytes: number }> {
    const raw = input.includes(',') && input.startsWith('data:') ? input.slice(input.indexOf(',') + 1) : input
    let buf: Buffer
    try {
      buf = Buffer.from(raw, 'base64')
    } catch {
      throw new Error('图片数据无效')
    }
    if (!buf.length) throw new Error('图片是空的')
    if (buf.length > MAX_BYTES) throw new Error('图片不能超过 8MB')
    const mime = sniff(buf)
    if (!mime) throw new Error('只支持 PNG / JPEG / WebP / GIF / AVIF 图片')
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 32)
    const ext = EXT[mime] ?? 'png'
    const name = `${hash}.${ext}`
    await mkdir(this.dir, { recursive: true })
    await writeFile(path.join(this.dir, name), buf)
    return { url: `/api/uploads/${name}`, hash, bytes: buf.length }
  }

  async read(name: string): Promise<{ data: Buffer; mime: string } | null> {
    if (!/^[a-f0-9]{32}\.(png|jpg|webp|gif|avif)$/.test(name)) return null
    try {
      const data = await readFile(path.join(this.dir, name))
      const mime = sniff(data)
      return mime ? { data, mime } : null
    } catch {
      return null
    }
  }
}
