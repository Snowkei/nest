export class RemoteError extends Error {
  code: 'auth' | 'not_found' | 'conflict' | 'network' | 'config' | 'unknown'
  constructor(message: string, code: RemoteError['code'] = 'unknown') {
    super(message)
    this.code = code
  }
}

export interface RemoteFile {
  data: Buffer
  etag?: string
  modifiedAt?: string
}

export interface WriteOptions {
  ifMatch?: string
  ifNoneMatch?: boolean
}

export interface RemoteEntry {
  key: string
  modifiedAt?: string
}

export interface RemoteStore {
  readonly kind: 'folder' | 'webdav' | 's3' | 'github'
  test(): Promise<void>
  read(key: string): Promise<RemoteFile | null>
  write(key: string, data: Buffer, opts?: WriteOptions): Promise<{ etag?: string }>
  remove(key: string): Promise<void>
  list(prefix: string): Promise<RemoteEntry[]>
}
