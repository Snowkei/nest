import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { RemoteEntry, RemoteFile, RemoteStore, WriteOptions } from './types'
import { RemoteError } from './types'

/** 本地/挂载目录适配器，也用于 NAS 上直接同步到某个共享文件夹。 */
export class FolderStore implements RemoteStore {
  readonly kind = 'folder' as const
  private base: string

  constructor(baseDir: string) {
    if (!baseDir || !path.isAbsolute(baseDir)) throw new RemoteError('目录必须是绝对路径', 'config')
    this.base = path.resolve(baseDir)
  }

  private resolve(key: string): string {
    const target = path.resolve(this.base, key)
    if (target !== this.base && !target.startsWith(this.base + path.sep)) {
      throw new RemoteError('非法的同步路径', 'config')
    }
    return target
  }

  async test(): Promise<void> {
    try {
      mkdirSync(this.base, { recursive: true })
      const probe = path.join(this.base, '.nest-write-test')
      writeFileSync(probe, 'ok')
      unlinkSync(probe)
    } catch (err) {
      throw new RemoteError(`目录不可写：${err instanceof Error ? err.message : err}`, 'config')
    }
  }

  async read(key: string): Promise<RemoteFile | null> {
    const file = this.resolve(key)
    try {
      const data = readFileSync(file)
      const st = statSync(file)
      return { data, etag: `${st.mtimeMs}-${st.size}`, modifiedAt: st.mtime.toISOString() }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new RemoteError(`读取失败：${(err as Error).message}`, 'network')
    }
  }

  async write(key: string, data: Buffer, opts: WriteOptions = {}): Promise<{ etag?: string }> {
    const file = this.resolve(key)
    mkdirSync(path.dirname(file), { recursive: true })
    let current: RemoteFile | null = null
    try {
      current = await this.read(key)
    } catch {
      current = null
    }
    if (opts.ifNoneMatch && current) throw new RemoteError('文件已存在', 'conflict')
    if (opts.ifMatch && current?.etag && current.etag !== opts.ifMatch) {
      throw new RemoteError('远端文件已被其他设备修改', 'conflict')
    }
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, data)
    renameSync(tmp, file)
    const st = statSync(file)
    return { etag: `${st.mtimeMs}-${st.size}` }
  }

  async remove(key: string): Promise<void> {
    try {
      unlinkSync(this.resolve(key))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new RemoteError('删除失败', 'network')
    }
  }

  async list(prefix: string): Promise<RemoteEntry[]> {
    const { readdirSync } = await import('node:fs')
    const dir = this.resolve(path.dirname(prefix) === '.' ? '' : path.dirname(prefix))
    const base = path.basename(prefix)
    try {
      return readdirSync(dir)
        .filter((name) => name.startsWith(base))
        .map((name) => {
          const st = statSync(path.join(dir, name))
          return { key: path.posix.join(prefix.slice(0, prefix.length - base.length), name), modifiedAt: st.mtime.toISOString() }
        })
    } catch {
      return []
    }
  }
}
