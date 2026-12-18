import { useState } from 'react'
import { hasValidToken } from '../../lib/sync/auth'
import { isDesktop } from '../../lib/sync/desktopAuth'
import { Drive, parseFolderId, type DriveFile } from '../../lib/sync/drive'
import { useStore } from '../../store'

interface CloudSyncPanelProps {
  onMessage: (message: string) => void
}

export function CloudSyncPanel({ onMessage }: CloudSyncPanelProps) {
  const store = useStore()
  const { t, settings, updateSettings, sync, pending, connect, disconnect, syncNow, getAccessToken } = store
  const [clientId, setClientId] = useState(settings.clientId)
  const [davUrl, setDavUrl] = useState(settings.webDavUrl)
  const [davUser, setDavUser] = useState(settings.webDavUser)
  const [davPassword, setDavPassword] = useState('')
  const [clientSecret, setClientSecret] = useState(settings.clientSecret)
  const [folderInput, setFolderInput] = useState('')
  const [folders, setFolders] = useState<DriveFile[] | null>(null)
  const [busy, setBusy] = useState(false)

  const desktop = isDesktop()
  const dav = settings.provider === 'webdav'
  const configured = settings.clientId
  const working = busy || sync.status === 'syncing'
  const signedIn = hasValidToken() && sync.status !== 'signedOut'

  const withDrive = async (fn: (d: Drive) => Promise<void>) => {
    onMessage('')
    try {
      setBusy(true)
      const token = await getAccessToken(true)
      if (!token) return
      await fn(new Drive(token))
    } catch (e) {
      onMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const findFolder = () =>
    withDrive(async (drive) => {
      const input = folderInput.trim()
      const looksLikeId = /folders\/|^[\w-]{20,}$/.test(input)
      if (looksLikeId) {
        const f = await drive.get(parseFolderId(input))
        setFolders([f])
      } else {
        setFolders(await drive.findFolders(input || 'Rezepte'))
      }
    })

  const chooseFolder = (f: DriveFile) => {
    updateSettings({ folderId: f.id, folderName: f.name })
    setFolders(null)
  }

  const statusText = () => {
    switch (sync.status) {
      case 'syncing':
        return t('syncing')
      case 'error':
        return t('syncError', { msg: sync.error ?? '' })
      case 'idle':
        return sync.lastSync ? t('synced', { time: new Date(sync.lastSync).toLocaleString(settings.language) }) : t('connected')
      case 'offline':
        return t('offline')
      case 'signedOut':
        return t('notConnected')
      default:
        return t('localOnly')
    }
  }

  return (
    <section className="panel">
      <h2>{t('cloudSync')}</h2>
      <label className="field">
        {t('cloudProvider')}
        <select
          disabled={working}
          value={settings.provider}
          onChange={(e) => {
            setFolders(null)
            onMessage('')
            setDavPassword('')
            updateSettings({ provider: e.target.value === 'webdav' ? 'webdav' : 'google' })
          }}
        >
          <option value="google">Google Drive</option>
          <option value="webdav">WebDAV</option>
        </select>
        <small className="muted">{t('switchHint')}</small>
      </label>

      {dav ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onMessage('')
            try {
              store.connectWebDav(davUrl, davUser, davPassword)
              setDavPassword('')
            } catch (error) {
              onMessage(error instanceof Error ? error.message : String(error))
            }
          }}
        >
          <label className="field">
            {t('davUrl')}
            <input type="url" required disabled={working || store.hasWebDavPassword} value={davUrl} onChange={(e) => setDavUrl(e.target.value)} />
          </label>
          <label className="field">
            {t('davUser')}
            <input required autoComplete="username" disabled={working || store.hasWebDavPassword} value={davUser} onChange={(e) => setDavUser(e.target.value)} />
          </label>
          {store.hasWebDavPassword ? (
            <button className="btn ghost" type="button" disabled={working} onClick={() => void disconnect()}>
              {t('disconnect')}
            </button>
          ) : (
            <>
              <label className="field">
                {t('davPassword')}
                <input type="password" autoComplete="current-password" required disabled={working} value={davPassword} onChange={(e) => setDavPassword(e.target.value)} />
                <small className="muted">{t('davHint')}</small>
              </label>
              <button className="btn primary" disabled={working}>{t('connectDav')}</button>
            </>
          )}
        </form>
      ) : (
        <label className="field">
          {desktop ? t('clientIdDesktop') : t('clientId')}
          <input
            value={clientId}
            disabled={working}
            placeholder="1234-abc.apps.googleusercontent.com"
            onChange={(e) => setClientId(e.target.value)}
            onBlur={() => clientId !== settings.clientId && updateSettings({ clientId: clientId.trim() })}
          />
          <small className="muted">{desktop ? t('clientIdDesktopHint') : t('clientIdHint')}</small>
        </label>
      )}

      {!dav && desktop && (
        <label className="field">
          {t('clientSecret')}
          <input
            type="password"
            value={clientSecret}
            disabled={working}
            autoComplete="off"
            onChange={(e) => setClientSecret(e.target.value)}
            onBlur={() => clientSecret !== settings.clientSecret && updateSettings({ clientSecret: clientSecret.trim() })}
          />
        </label>
      )}

      {!dav && configured && (
        <div className="toolbar">
          {signedIn ? (
            <>
              <span className="ok">✓ {t('connected')}</span>
              <button className="btn ghost" disabled={working} onClick={() => void disconnect().catch((e) => onMessage(String(e)))}>
                {t('disconnect')}
              </button>
            </>
          ) : (
            <button className="btn primary" disabled={working} onClick={() => void (settings.folderId ? connect() : withDrive(async () => {}))}>
              {t('connect')}
            </button>
          )}
        </div>
      )}

      {!dav && settings.clientId && (
        <div className="field">
          {t('folder')}
          <small className="muted">
            {settings.folderId ? t('currentFolder', { name: settings.folderName || settings.folderId }) : t('noFolder')}
          </small>
          <div className="add-row">
            <input value={folderInput} placeholder={t('folderHint')} onChange={(e) => setFolderInput(e.target.value)} />
            <button className="btn" disabled={working} onClick={() => void findFolder()}>
              {t('searchFolder')}
            </button>
          </div>
          {folders && (
            <ul className="pick-list">
              {folders.map((f) => (
                <li key={f.id}>
                  <button disabled={working} onClick={() => chooseFolder(f)}>
                    <strong>📁 {f.name}</strong>
                    <small>{f.id}</small>
                  </button>
                </li>
              ))}
              <li>
                <button disabled={working} onClick={() => void withDrive(async (d) => chooseFolder(await d.createFolder('Rezepte')))}>
                  <strong>➕ {t('createFolder')}</strong>
                </button>
              </li>
            </ul>
          )}
        </div>
      )}

      <p className="muted">
        {statusText()}
        {pending > 0 && ` · ${t('pendingChanges', { n: pending })}`}
      </p>
      {sync.conflicts.length > 0 && <p className="error">{t('conflicts', { list: sync.conflicts.join(', ') })}</p>}
      {(dav ? store.hasWebDavPassword : settings.folderId) && (
        <button className="btn" disabled={working} onClick={() => void syncNow()}>
          ⟳ {t('syncNow')}
        </button>
      )}
    </section>
  )
}
