import { useState } from 'react'
import { hasValidToken } from '../../lib/sync/auth'
import { isDesktop } from '../../lib/sync/desktopAuth'
import { Drive, parseFolderId, type DriveFile } from '../../lib/sync/drive'
import { NasLocalOnlyError } from '../../lib/sync/nasHost'
import { isNetworkPathSupported } from '../../lib/sync/networkPath'
import { isSftpSupported } from '../../lib/sync/sftp'
import type { Provider } from '../../lib/sync/sync'
import { useStore } from '../../store'

interface CloudSyncPanelProps {
  onMessage: (message: string) => void
}

export function CloudSyncPanel({ onMessage }: CloudSyncPanelProps) {
  const store = useStore()
  const { t, settings, updateSettings, sync, pending, connect, disconnect, syncNow, getAccessToken } = store
  const [clientId, setClientId] = useState(settings.clientId)
  const [sftpHost, setSftpHost] = useState(settings.sftpHost)
  const [sftpPort, setSftpPort] = useState(String(settings.sftpPort || 22))
  const [sftpUser, setSftpUser] = useState(settings.sftpUser)
  const [sftpPath, setSftpPath] = useState(settings.sftpPath)
  const [sftpPassword, setSftpPassword] = useState('')
  const [networkPathInput, setNetworkPathInput] = useState(settings.networkPath)
  const [clientSecret, setClientSecret] = useState(settings.clientSecret)
  const [folderInput, setFolderInput] = useState('')
  const [folders, setFolders] = useState<DriveFile[] | null>(null)
  const [busy, setBusy] = useState(false)

  const desktop = isDesktop()
  const isGoogle = settings.provider === 'google'
  const isSftp = settings.provider === 'sftp'
  const isNetwork = settings.provider === 'network'
  const sftpAvailable = isSftpSupported()
  const networkAvailable = isNetworkPathSupported()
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
      case 'unreachable':
        return sync.error || t('nasUnreachable')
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

  const canSyncNow = isSftp
    ? store.hasSftpPassword && Boolean(settings.sftpHost && settings.sftpUser && settings.sftpPath)
    : isNetwork
      ? Boolean(settings.networkPath)
      : Boolean(settings.folderId)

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
            setSftpPassword('')
            const next = e.target.value as Provider
            updateSettings({ provider: next === 'sftp' || next === 'network' ? next : 'google' })
          }}
        >
          <option value="google">Google Drive</option>
          <option value="sftp">{t('providerSftp')}</option>
          <option value="network">{t('providerNetwork')}</option>
        </select>
        <small className="muted">{t('switchHint')}</small>
      </label>

      {isSftp && (
        sftpAvailable ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              onMessage('')
              try {
                await store.connectSftp(sftpHost, Number.parseInt(sftpPort || '22', 10), sftpUser, sftpPassword, sftpPath)
                setSftpPassword('')
              } catch (error) {
                onMessage(error instanceof NasLocalOnlyError ? t('nasLocalOnly') : error instanceof Error ? error.message : String(error))
              }
            }}
          >
            <label className="field">
              {t('sftpHost')}
              <input
                required
                placeholder="fritz.box"
                disabled={working || store.hasSftpPassword}
                value={sftpHost}
                onChange={(e) => setSftpHost(e.target.value)}
              />
              <small className="muted">{t('sftpHostHint')}</small>
            </label>
            <label className="field">
              {t('sftpPort')}
              <input
                type="number"
                min={1}
                max={65535}
                required
                disabled={working || store.hasSftpPassword}
                value={sftpPort}
                onChange={(e) => setSftpPort(e.target.value)}
              />
            </label>
            <label className="field">
              {t('sftpPath')}
              <input
                required
                placeholder="/FRITZ.NAS/Rezepte"
                disabled={working || store.hasSftpPassword}
                value={sftpPath}
                onChange={(e) => setSftpPath(e.target.value)}
              />
            </label>
            <label className="field">
              {t('sftpUser')}
              <input
                required
                autoComplete="username"
                disabled={working || store.hasSftpPassword}
                value={sftpUser}
                onChange={(e) => setSftpUser(e.target.value)}
              />
            </label>
            {store.hasSftpPassword ? (
              <button className="btn ghost" type="button" disabled={working} onClick={() => void disconnect()}>
                {t('disconnect')}
              </button>
            ) : (
              <>
                <label className="field">
                  {t('sftpPassword')}
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    disabled={working}
                    value={sftpPassword}
                    onChange={(e) => setSftpPassword(e.target.value)}
                  />
                  <small className="muted">{desktop ? t('sftpDesktopHint') : t('sftpSessionHint')}</small>
                </label>
                <button className="btn primary" disabled={working}>{t('connectSftp')}</button>
              </>
            )}
          </form>
        ) : (
          <p className="muted">{t('sftpUnsupported')}</p>
        )
      )}

      {isNetwork && (
        networkAvailable ? (
          <div className="field">
            {desktop ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  onMessage('')
                  try {
                    store.connectNetworkPath(networkPathInput)
                  } catch (error) {
                    onMessage(error instanceof Error ? error.message : String(error))
                  }
                }}
              >
                <label className="field">
                  {t('networkPathLabel')}
                  <div className="add-row">
                    <input
                      required
                      placeholder="/Volumes/FRITZ.NAS/Rezepte"
                      disabled={working}
                      value={networkPathInput}
                      onChange={(e) => setNetworkPathInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      disabled={working}
                      onClick={() =>
                        void store
                          .pickNetworkPath()
                          .then((picked) => {
                            if (picked) setNetworkPathInput(picked)
                          })
                          .catch((e) => onMessage(e instanceof Error ? e.message : String(e)))
                      }
                    >
                      {t('browseFolder')}
                    </button>
                  </div>
                  <small className="muted">{t('networkPathHint')}</small>
                </label>
                <div className="toolbar">
                  <button className="btn primary" disabled={working}>{t('connectNetwork')}</button>
                  {settings.networkPath && (
                    <button className="btn ghost" type="button" disabled={working} onClick={() => {
                      setNetworkPathInput('')
                      void disconnect()
                    }}>
                      {t('disconnect')}
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <>
                <small className="muted">
                  {settings.networkPath ? t('currentFolder', { name: settings.networkPath }) : t('noFolder')}
                </small>
                <small className="muted">{t('networkPathHint')}</small>
                <div className="toolbar">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={working}
                    onClick={() =>
                      void store
                        .pickNetworkPath()
                        .then((picked) => {
                          if (picked) setNetworkPathInput(picked)
                        })
                        .catch((e) => onMessage(e instanceof Error ? e.message : String(e)))
                    }
                  >
                    {t('browseFolder')}
                  </button>
                  {settings.networkPath && (
                    <button className="btn ghost" type="button" disabled={working} onClick={() => {
                      setNetworkPathInput('')
                      void disconnect()
                    }}>
                      {t('disconnect')}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="muted">{t('networkUnsupported')}</p>
        )
      )}

      {isGoogle && (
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

      {isGoogle && desktop && (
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

      {isGoogle && configured && (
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

      {isGoogle && settings.clientId && (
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
      <div className="toolbar">
        {canSyncNow && (
          <button className="btn" disabled={working} onClick={() => void syncNow()}>
            ⟳ {t('syncNow')}
          </button>
        )}
        {sync.targetMismatch && canSyncNow && (
          <button
            className="btn primary"
            disabled={working}
            onClick={() => {
              if (!confirm(t('switchSyncTargetConfirm'))) return
              onMessage('')
              void store.switchSyncTarget()
            }}
          >
            {t('switchSyncTarget')}
          </button>
        )}
      </div>
    </section>
  )
}
