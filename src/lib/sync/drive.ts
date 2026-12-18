// Minimal Google Drive v3 REST client.

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
export const FOLDER_MIME = 'application/vnd.google-apps.folder'

export class AuthError extends Error {}

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  modifiedTime: string
  parents?: string[]
}

export interface RemoteEntry extends DriveFile {
  path: string
}

export class Drive {
  private token: string

  constructor(token: string) {
    this.token = token
  }

  private async req(url: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, ...(init.headers ?? {}) },
    })
    if (res.status === 401) throw new AuthError('Google-Anmeldung abgelaufen')
    if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`)
    return res
  }

  async list(q: string): Promise<DriveFile[]> {
    const out: DriveFile[] = []
    let pageToken = ''
    do {
      const params = new URLSearchParams({
        q,
        fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,parents)',
        pageSize: '1000',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      })
      if (pageToken) params.set('pageToken', pageToken)
      const json = await (await this.req(`${API}/files?${params}`)).json()
      out.push(...json.files)
      pageToken = json.nextPageToken ?? ''
    } while (pageToken)
    return out
  }

  async get(id: string): Promise<DriveFile> {
    const res = await this.req(`${API}/files/${id}?fields=id,name,mimeType,modifiedTime,parents&supportsAllDrives=true`)
    return res.json()
  }

  async target(folderId: string) {
    const [root, about] = await Promise.all([
      this.get(encodeURIComponent(folderId)),
      this.req(`${API}/about?fields=user(permissionId)`).then(r => r.json()),
    ])
    if (root.mimeType !== FOLDER_MIME || !root.id || !about.user?.permissionId) {
      throw new Error('Could not identify Google Drive account and recipe folder')
    }
    return { root: root.id, account: String(about.user.permissionId) }
  }

  /** Lists all files below a folder with their relative paths. Also returns folder ids by path. */
  async listRecursive(rootId: string): Promise<{ files: RemoteEntry[]; folders: Map<string, string> }> {
    const files: RemoteEntry[] = []
    const folders = new Map<string, string>([['', rootId]])
    let queue: [string, string][] = [['', rootId]]
    while (queue.length) {
      // Query several folders at once to reduce round trips.
      const batch = queue.splice(0, 20)
      const byId = new Map(batch.map(([p, id]) => [id, p]))
      const q = `(${batch.map(([, id]) => `'${id}' in parents`).join(' or ')}) and trashed = false`
      const next: [string, string][] = []
      for (const f of await this.list(q)) {
        const parentPath = byId.get(f.parents?.find((p) => byId.has(p)) ?? '') ?? ''
        const path = parentPath ? `${parentPath}/${f.name}` : f.name
        if (f.mimeType === FOLDER_MIME) {
          folders.set(path, f.id)
          next.push([path, f.id])
        } else files.push({ ...f, path })
      }
      queue = queue.concat(next)
    }
    return { files, folders }
  }

  async findFolders(name: string): Promise<DriveFile[]> {
    const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    return this.list(`mimeType = '${FOLDER_MIME}' and name contains '${escaped}' and trashed = false`)
  }

  async createFolder(name: string, parentId?: string): Promise<DriveFile> {
    const res = await this.req(`${API}/files?fields=id,name,mimeType,modifiedTime,parents&supportsAllDrives=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parentId ? [parentId] : undefined }),
    })
    return res.json()
  }

  /** Ensures that a folder path below the root exists, returns its id. */
  async ensureFolder(dirPath: string, folders: Map<string, string>): Promise<string> {
    if (folders.has(dirPath)) return folders.get(dirPath)!
    const i = dirPath.lastIndexOf('/')
    const parentPath = i < 0 ? '' : dirPath.slice(0, i)
    const parentId = await this.ensureFolder(parentPath, folders)
    const created = await this.createFolder(dirPath.slice(i + 1), parentId)
    folders.set(dirPath, created.id)
    return created.id
  }

  async downloadText(id: string): Promise<string> {
    return (await this.req(`${API}/files/${id}?alt=media&supportsAllDrives=true`)).text()
  }

  async downloadBlob(id: string): Promise<Blob> {
    return (await this.req(`${API}/files/${id}?alt=media&supportsAllDrives=true`)).blob()
  }

  /** Creates (no id) or updates (id) a file's content. */
  async upload(opts: { id?: string; name: string; parentId?: string; mimeType: string; body: Blob | string }): Promise<DriveFile> {
    const boundary = `----recipes${Math.random().toString(36).slice(2)}`
    const meta: Record<string, unknown> = { name: opts.name, mimeType: opts.mimeType }
    if (!opts.id && opts.parentId) meta.parents = [opts.parentId]
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${boundary}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`,
      opts.body,
      `\r\n--${boundary}--`,
    ])
    const url = opts.id
      ? `${UPLOAD}/files/${opts.id}?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,parents`
      : `${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,parents`
    const res = await this.req(url, {
      method: opts.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    })
    return res.json()
  }

  async trash(id: string): Promise<void> {
    try {
      await this.req(`${API}/files/${id}?supportsAllDrives=true`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      })
    } catch (e) {
      if (!(e instanceof Error && /Drive 404/.test(e.message))) throw e
    }
  }
}

/** Accepts a folder id or a Drive folder URL. */
export function parseFolderId(input: string): string {
  const m = input.match(/folders\/([\w-]+)/) ?? input.match(/[?&]id=([\w-]+)/)
  return (m ? m[1] : input).trim()
}
