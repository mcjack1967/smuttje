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

export interface UploadOptions {
  id?: string
  name: string
  parentId?: string
  mimeType: string
  body: string | Blob
}

export interface RemoteDrive {
  target(folder?: string): Promise<{ root: string; account: string }>
  listRecursive(root: string): Promise<{ files: RemoteEntry[]; folders: Map<string, string> }>
  ensureFolder(dirPath: string, folders: Map<string, string>): Promise<string>
  downloadText(id: string): Promise<string>
  downloadBlob(id: string): Promise<Blob>
  upload(opts: UploadOptions): Promise<DriveFile>
  trash(id: string): Promise<void>
}
