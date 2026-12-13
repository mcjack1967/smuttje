import { AuthError, FOLDER_MIME, type Drive, type DriveFile, type RemoteEntry } from './drive'

const API = 'https://graph.microsoft.com/v1.0/me/drive'
const item = (id: string) => `${API}/items/${encodeURIComponent(id)}`

interface Item {
  id: string
  name: string
  eTag?: string
  lastModifiedDateTime: string
  folder?: object
  file?: { mimeType?: string }
  remoteItem?: object
  parentReference?: { driveId?: string }
  '@microsoft.graph.downloadUrl'?: string
}

function file(f: Item): DriveFile {
  if (!f.id || !f.name || !(f.eTag || f.lastModifiedDateTime)) throw new Error('Incomplete OneDrive item')
  return { id: f.id, name: f.name, modifiedTime: f.eTag || f.lastModifiedDateTime,
    mimeType: f.folder ? FOLDER_MIME : f.file?.mimeType || 'application/octet-stream' }
}

export class OneDrive {
  private token: string
  private versions = new Map<string, string>()

  constructor(token: string) { this.token = token }

  private async req(url: string, init: RequestInit = {}, allowMissing = false) {
    if (!url.startsWith('https://graph.microsoft.com/v1.0/')) throw new Error('Invalid Graph URL')
    const res = await fetch(url, { ...init, redirect: 'error',
      headers: { Authorization: `Bearer ${this.token}`, ...init.headers } })
    if (res.status === 401) throw new AuthError('OneDrive sign-in expired')
    if (!res.ok && !(allowMissing && res.status === 404)) throw new Error(`OneDrive ${res.status}: ${await res.text()}`)
    return res
  }

  async target() {
    const root: Item = await (await this.req(`${API}/special/approot?$select=id,folder,parentReference`)).json()
    if (!root.id || !root.folder || !root.parentReference?.driveId) throw new Error('Could not identify OneDrive app folder')
    return { root: root.id, account: root.parentReference.driveId }
  }

  async listRecursive(root: string) {
    const files: RemoteEntry[] = []
    const folders = new Map([['', root]])
    for (const [dir, id] of folders) {
      let next: string | undefined = `${item(id)}/children`
      while (next) {
        const page: { value: Item[]; '@odata.nextLink'?: string } = await (await this.req(next)).json()
        for (const child of page.value) {
          if (child.remoteItem) continue // never traverse a shortcut outside the app folder
          const f = file(child)
          const path = dir ? `${dir}/${f.name}` : f.name
          if (child.folder) folders.set(path, f.id)
          else {
            if (child.eTag) this.versions.set(f.id, child.eTag)
            files.push({ ...f, path })
          }
        }
        next = page['@odata.nextLink']
      }
    }
    return { files, folders }
  }

  async ensureFolder(path: string, folders: Map<string, string>): Promise<string> {
    const existing = folders.get(path)
    if (existing) return existing
    const i = path.lastIndexOf('/')
    const parent = await this.ensureFolder(i < 0 ? '' : path.slice(0, i), folders)
    const created: Item = await (await this.req(`${item(parent)}/children`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: path.slice(i + 1), folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
    })).json()
    if (!created.folder || !created.id) throw new Error('Could not create OneDrive folder')
    folders.set(path, created.id)
    return created.id
  }

  private async content(id: string) {
    const f: Item = await (await this.req(`${item(id)}?$select=id,@microsoft.graph.downloadUrl`)).json()
    const url = f['@microsoft.graph.downloadUrl']
    if (!url || new URL(url).protocol !== 'https:') throw new Error('Missing OneDrive download URL')
    // Graph /content redirects cannot be followed after a browser CORS preflight.
    // This short-lived URL is preauthenticated: never send the Graph token to it.
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
    if (!res.ok) throw new Error(`OneDrive download ${res.status}`)
    return res
  }

  async downloadText(id: string) { return (await this.content(id)).text() }
  async downloadBlob(id: string) { return (await this.content(id)).blob() }

  private precondition(id?: string): Record<string, string> {
    const tag = id && this.versions.get(id)
    return tag ? { 'If-Match': tag } : {}
  }

  async upload(opts: Parameters<Drive['upload']>[0]) {
    if (!opts.id && !opts.parentId) throw new Error('Missing OneDrive parent')
    const url = opts.id ? `${item(opts.id)}/content`
      : `${item(opts.parentId!)}:/${encodeURIComponent(opts.name)}:/content?@microsoft.graph.conflictBehavior=fail`
    return file(await (await this.req(url, { method: 'PUT', body: opts.body,
      headers: { 'Content-Type': opts.mimeType, ...this.precondition(opts.id) } })).json())
  }

  async trash(id: string) {
    await this.req(item(id), { method: 'DELETE', headers: this.precondition(id) }, true)
  }
}
