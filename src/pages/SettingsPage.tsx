import { useRef, useState } from 'react'
import type { Language } from '../i18n'
import { hasValidToken } from '../lib/auth'
import { isDesktop } from '../lib/desktopAuth'
import { Drive, parseFolderId, type DriveFile } from '../lib/drive'
import { uid } from '../lib/plan'
import { isWeekday, WEEKDAYS } from '../lib/settings'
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
  const [clientSecret, setClientSecret] = useState(settings.clientSecret)
  const desktop = isDesktop()
  const [folderInput, setFolderInput] = useState('')
  const [folders, setFolders] = useState<DriveFile[] | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  const signedIn = hasValidToken() && sync.status !== 'signedOut'

  const withDrive = async (fn: (d: Drive) => Promise<void>) => {
    setMessage('')
    try {
      const token = await getAccessToken(true)
      if (!token) return
      setBusy(true)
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
        <h2>{t('googleDrive')}</h2>
        <label className="field">
          {desktop ? t('clientIdDesktop') : t('clientId')}
          <input
            value={clientId}
            placeholder="1234-abc.apps.googleusercontent.com"
            onChange={(e) => setClientId(e.target.value)}
            onBlur={() => clientId !== settings.clientId && updateSettings({ clientId: clientId.trim() })}
          />
          <small className="muted">{desktop ? t('clientIdDesktopHint') : t('clientIdHint')}</small>
        </label>
        {desktop && (
          <label className="field">
            {t('clientSecret')}
            <input
              type="password"
              value={clientSecret}
              autoComplete="off"
              onChange={(e) => setClientSecret(e.target.value)}
              onBlur={() => clientSecret !== settings.clientSecret && updateSettings({ clientSecret: clientSecret.trim() })}
            />
          </label>
        )}

        {settings.clientId && (
          <div className="toolbar">
            {signedIn ? (
              <>
                <span className="ok">✓ {t('connected')}</span>
                <button className="btn ghost" onClick={disconnect}>
                  {t('disconnect')}
                </button>
              </>
            ) : (
              <button className="btn primary" onClick={() => void (settings.folderId ? connect() : getAccessToken(true).then(() => setMessage('')))}>
                {t('connect')}
              </button>
            )}
          </div>
        )}

        {settings.clientId && (
          <div className="field">
            {t('folder')}
            <small className="muted">
              {settings.folderId ? t('currentFolder', { name: settings.folderName || settings.folderId }) : t('noFolder')}
            </small>
            <div className="add-row">
              <input value={folderInput} placeholder={t('folderHint')} onChange={(e) => setFolderInput(e.target.value)} />
              <button className="btn" disabled={busy} onClick={() => void findFolder()}>
                {t('searchFolder')}
              </button>
            </div>
            {folders && (
              <ul className="pick-list">
                {folders.map((f) => (
                  <li key={f.id}>
                    <button onClick={() => chooseFolder(f)}>
                      <strong>📁 {f.name}</strong>
                      <small>{f.id}</small>
                    </button>
                  </li>
                ))}
                <li>
                  <button onClick={() => void withDrive(async (d) => chooseFolder(await d.createFolder('Rezepte')))}>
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
        {settings.folderId && (
          <button className="btn" disabled={sync.status === 'syncing'} onClick={() => void syncNow()}>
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
          <button className="btn danger" onClick={() => confirm(t('confirmReset')) && void resetLocal()}>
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
