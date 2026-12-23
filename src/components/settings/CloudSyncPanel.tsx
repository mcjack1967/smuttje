import { useState } from 'react'
import { isDesktop } from '../../lib/sync/desktop'
import { NasLocalOnlyError } from '../../lib/sync/nasHost'
import { isNetworkPathSupported } from '../../lib/sync/networkPath'
import { isSftpSupported } from '../../lib/sync/sftp'
import type { Provider } from '../../lib/sync/sync'
import { hasSecureWebDavStorage } from '../../lib/sync/webDav'
import { useStore } from '../../store'

interface CloudSyncPanelProps {
  onMessage: (message: string) => void
}

export function CloudSyncPanel({ onMessage }: CloudSyncPanelProps) {
  const store = useStore()
  const { t, settings, updateSettings, sync, pending, disconnect, syncNow } = store
  const [webdavUrl, setWebdavUrl] = useState(settings.webdavUrl)
  const [webdavUser, setWebdavUser] = useState(settings.webdavUser)
  const [webdavPassword, setWebdavPassword] = useState('')
  const [sftpHost, setSftpHost] = useState(settings.sftpHost)
  const [sftpPort, setSftpPort] = useState(String(settings.sftpPort || 22))
  const [sftpUser, setSftpUser] = useState(settings.sftpUser)
  const [sftpPath, setSftpPath] = useState(settings.sftpPath)
  const [sftpPassword, setSftpPassword] = useState('')
  const [networkPathInput, setNetworkPathInput] = useState(settings.networkPath)

  const desktop = isDesktop()
  const isWebDav = settings.provider === 'webdav'
  const isSftp = settings.provider === 'sftp'
  const isNetwork = settings.provider === 'network'
  const sftpAvailable = isSftpSupported()
  const networkAvailable = isNetworkPathSupported()
  const working = sync.status === 'syncing'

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
      : store.hasWebDavPassword && Boolean(settings.webdavUrl && settings.webdavUser)

  return (
    <section className="panel">
      <h2>{t('cloudSync')}</h2>
      <label className="field">
        {t('cloudProvider')}
        <select
          disabled={working}
          value={settings.provider}
          onChange={(e) => {
            onMessage('')
            setWebdavPassword('')
            setSftpPassword('')
            const next = e.target.value as Provider
            updateSettings({ provider: next === 'sftp' || next === 'network' ? next : 'webdav' })
          }}
        >
          <option value="webdav">{t('providerWebdav')}</option>
          <option value="sftp">{t('providerSftp')}</option>
          <option value="network">{t('providerNetwork')}</option>
        </select>
        <small className="muted">{t('switchHint')}</small>
      </label>

      {isWebDav && (
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            onMessage('')
            try {
              await store.connectWebDav(webdavUrl, webdavUser, webdavPassword)
              setWebdavPassword('')
            } catch (error) {
              onMessage(error instanceof Error ? error.message : String(error))
            }
          }}
        >
          <label className="field">
            {t('webdavUrl')}
            <input
              type="url"
              required
              placeholder="https://app.koofr.net/dav/Koofr/Rezepte"
              disabled={working || store.hasWebDavPassword}
              value={webdavUrl}
              onChange={(e) => setWebdavUrl(e.target.value)}
            />
            <small className="muted">{t('webdavUrlHint')}</small>
          </label>
          <label className="field">
            {t('webdavUser')}
            <input
              required
              autoComplete="username"
              disabled={working || store.hasWebDavPassword}
              value={webdavUser}
              onChange={(e) => setWebdavUser(e.target.value)}
            />
          </label>
          {store.hasWebDavPassword ? (
            <button className="btn ghost" type="button" disabled={working} onClick={() => void disconnect()}>
              {t('disconnect')}
            </button>
          ) : (
            <>
              <label className="field">
                {t('webdavPassword')}
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  disabled={working}
                  value={webdavPassword}
                  onChange={(e) => setWebdavPassword(e.target.value)}
                />
                <small className="muted">{hasSecureWebDavStorage() ? t('webdavDesktopHint') : t('webdavSessionHint')}</small>
              </label>
              <button className="btn primary" disabled={working}>{t('connectWebdav')}</button>
            </>
          )}
        </form>
      )}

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
