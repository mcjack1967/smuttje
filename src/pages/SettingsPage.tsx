import { useRef, useState } from 'react'
import type { Language } from '../i18n'
import { hasValidToken } from '../lib/auth'
import { hasOneDriveSession } from '../lib/oneDriveAuth'
import { isDesktop } from '../lib/desktopAuth'
import { Drive, parseFolderId, type DriveFile } from '../lib/drive'
import { uid } from '../lib/plan'
import { isShareFormat, isWeekday, WEEKDAYS } from '../lib/settings'
import type { TagCluster } from '../lib/tags'
import { PAGE_SIZES, useStore, type PageSize, type RecipeSort } from '../store'

function TagClusters() {
  const { t, settings, updateSettings, allTags } = useStore()
  const clusters = settings.tagClusters
  const save = (next: TagCluster[]) => updateSettings({ tagClusters: next })
  const update = (id: string, patch: Partial<TagCluster>) => save(clusters.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  const toggle = (cluster: TagCluster, tag: string) =>
    update(cluster.id, { tags: cluster.tags.includes(tag) ? cluster.tags.filter((x) => x !== tag) : [...cluster.tags, tag] })

  return (
    <section className="panel">
      <h2>{t('tagClusters')}</h2>
      <p className="muted">{t('tagClustersHint')}</p>
      {clusters.map((cluster) => {
        // A tag belongs to at most one group, so hide tags already taken by others.
        const taken = new Set(clusters.filter((c) => c.id !== cluster.id).flatMap((c) => c.tags))
        const available = allTags.filter((tag) => !taken.has(tag))
        return (
          <div key={cluster.id} className="cluster">
            <div className="add-row">
              <input
                value={cluster.name}
                placeholder={t('clusterName')}
                aria-label={t('clusterName')}
                onChange={(e) => update(cluster.id, { name: e.target.value })}
              />
              <button className="btn danger" onClick={() => save(clusters.filter((c) => c.id !== cluster.id))}>
                {t('delete')}
              </button>
            </div>
            <div className="chips">
              {available.map((tag) => (
                <button key={tag} className={`chip ${cluster.tags.includes(tag) ? 'active' : ''}`} onClick={() => toggle(cluster, tag)}>
                  {tag}
                </button>
              ))}
              {available.length === 0 && <small className="muted">{t('noTagsYet')}</small>}
            </div>
          </div>
        )
      })}
      <button className="btn" onClick={() => save([...clusters, { id: uid(), name: '', tags: [] }])}>
        + {t('addCluster')}
      </button>
    </section>
  )
}

export function SettingsPage() {
  const store = useStore()
  const { t, settings, updateSettings, sync, pending, connect, disconnect, syncNow, getAccessToken, importFiles, resetLocal } =
    store
  const [clientId, setClientId] = useState(settings.clientId)
  const [microsoftId, setMicrosoftId] = useState(settings.microsoftClientId)
  const [davUrl, setDavUrl] = useState(settings.webDavUrl)
  const [davUser, setDavUser] = useState(settings.webDavUser)
  const [davPassword, setDavPassword] = useState('')
  const [clientSecret, setClientSecret] = useState(settings.clientSecret)
  const desktop = isDesktop()
  const [folderInput, setFolderInput] = useState('')
  const [folders, setFolders] = useState<DriveFile[] | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  const microsoft = settings.provider === 'onedrive'
  const dav = settings.provider === 'webdav'
  const configured = microsoft ? settings.microsoftClientId : settings.clientId
  const working = busy || sync.status === 'syncing'
  const signedIn = (microsoft ? hasOneDriveSession(settings.microsoftClientId) : hasValidToken()) && sync.status !== 'signedOut'

  const withDrive = async (fn: (d: Drive) => Promise<void>) => {
    setMessage('')
    try {
      setBusy(true)
      const token = await getAccessToken(true)
      if (!token) return
      await fn(new Drive(token))
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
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

  const onImport = async (files: FileList | null) => {
    if (!files?.length) return
    const n = await importFiles(Array.from(files))
    setMessage(t('imported', { n }))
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
    <div className="page settings">
      <section className="panel">
        <label className="field">
          {t('language')}
          <select value={settings.language} onChange={(e) => updateSettings({ language: e.target.value as Language })}>
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </label>
        <label className="field">
          {t('shareFormat')}
          <select value={settings.shareFormat} onChange={e => {
            if (isShareFormat(e.target.value)) updateSettings({ shareFormat: e.target.value })
          }}>
            <option value="markdown">Markdown (.md)</option>
            <option value="html">HTML (.html)</option>
            <option value="pdf">PDF (.pdf)</option>
          </select>
        </label>
        <label className="field">
          {t('weekStartsOn')}
          <select value={settings.weekStartsOn} onChange={(e) => {
            const day = Number(e.target.value)
            if (isWeekday(day)) updateSettings({ weekStartsOn: day })
          }}>
            {WEEKDAYS.map((day) => <option key={day} value={day}>
              {new Date(2023, 0, 1 + day).toLocaleDateString(settings.language, { weekday: 'long' })}
            </option>)}
          </select>
        </label>
        <label className="field">
          {t('pageSize')}
          <select value={settings.pageSize} onChange={(e) => updateSettings({ pageSize: Number(e.target.value) as PageSize })}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          {t('sortBy')}
          <select value={settings.recipeSort} onChange={(e) => updateSettings({ recipeSort: e.target.value as RecipeSort })}>
            <option value="cooked">{t('sortCooked')}</option>
            <option value="name">{t('sortName')}</option>
          </select>
        </label>
      </section>

      <TagClusters />

      <section className="panel">
        <h2>{t('cloudSync')}</h2>
        <label className="field">
          {t('cloudProvider')}
          <select disabled={working} value={settings.provider} onChange={e => {
            setFolders(null)
            setMessage('')
            setDavPassword('')
            updateSettings({ provider: e.target.value === 'webdav' ? 'webdav' : e.target.value === 'onedrive' ? 'onedrive' : 'google' })
          }}>
            <option value="google">Google Drive</option>
            <option value="onedrive">Microsoft OneDrive</option>
            <option value="webdav">WebDAV</option>
          </select>
          <small className="muted">{t('switchHint')}</small>
        </label>
        {dav ? <form onSubmit={e => {
          e.preventDefault()
          setMessage('')
          try {
            store.connectWebDav(davUrl, davUser, davPassword)
            setDavPassword('')
          } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error))
          }
        }}>
          <label className="field">{t('davUrl')}
            <input type="url" required disabled={working || store.hasWebDavPassword} value={davUrl} onChange={e => setDavUrl(e.target.value)} />
          </label>
          <label className="field">{t('davUser')}
            <input required autoComplete="username" disabled={working || store.hasWebDavPassword} value={davUser} onChange={e => setDavUser(e.target.value)} />
          </label>
          {store.hasWebDavPassword
            ? <button className="btn ghost" type="button" disabled={working} onClick={() => void disconnect()}>{t('disconnect')}</button>
            : <>
              <label className="field">{t('davPassword')}
                <input type="password" autoComplete="current-password" required disabled={working} value={davPassword} onChange={e => setDavPassword(e.target.value)} />
                <small className="muted">{t('davHint')}</small>
              </label>
              <button className="btn primary" disabled={working}>{t('connectDav')}</button>
            </>}
        </form> : microsoft ? <label className="field">
          {t('microsoftClientId')}
          <input value={microsoftId} disabled={working} onChange={e => setMicrosoftId(e.target.value)}
            onBlur={() => microsoftId !== settings.microsoftClientId && updateSettings({ microsoftClientId: microsoftId.trim() })} />
          <small className="muted">{t('oneDriveHint')}</small>
        </label> :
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
        </label>}
        {!dav && !microsoft && desktop && (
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
                <button className="btn ghost" disabled={working} onClick={() => void disconnect().catch(e => setMessage(String(e)))}>
                  {t('disconnect')}
                </button>
              </>
            ) : (
              <button className="btn primary" disabled={working} onClick={() => void (microsoft || settings.folderId ? connect() : withDrive(async () => {}))}>
                {t(microsoft ? 'connectMicrosoft' : 'connect')}
              </button>
            )}
          </div>
        )}

        {!dav && !microsoft && settings.clientId && (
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
        {(dav ? store.hasWebDavPassword : microsoft ? configured : settings.folderId) && (
          <button className="btn" disabled={working} onClick={() => void syncNow()}>
            ⟳ {t('syncNow')}
          </button>
        )}
      </section>

      <section className="panel">
        <h2>{t('data')}</h2>
        <p className="muted">{t('importHint')}</p>
        <div className="toolbar">
          <button className="btn" onClick={() => filesRef.current?.click()}>
            {t('importFiles')}
          </button>
          <button className="btn" onClick={() => dirRef.current?.click()}>
            {t('importFolder')}
          </button>
          <button className="btn danger" disabled={working} onClick={() => confirm(t('confirmReset')) && void resetLocal()}>
            {t('resetLocal')}
          </button>
        </div>
        <input ref={filesRef} type="file" multiple accept=".md,text/markdown,image/*" hidden onChange={(e) => void onImport(e.target.files)} />
        <input
          ref={(el) => {
            dirRef.current = el
            el?.setAttribute('webkitdirectory', '')
          }}
          type="file"
          multiple
          hidden
          onChange={(e) => void onImport(e.target.files)}
        />
      </section>

      {message && <p className="notice">{message}</p>}

      <p className="muted app-version">{t('version', { version: __APP_VERSION__ })}</p>
    </div>
  )
}
