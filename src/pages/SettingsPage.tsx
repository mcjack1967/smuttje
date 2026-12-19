import { useState } from 'react'
import { CloudSyncPanel } from '../components/settings/CloudSyncPanel'
import { LocalDataPanel } from '../components/settings/LocalDataPanel'
import type { Language } from '../i18n'
import { uid } from '../lib/domain/plan'
import type { TagCluster } from '../lib/domain/tags'
import { isEditorMode, isShareFormat, isWeekday, WEEKDAYS } from '../lib/storage/settings'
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
  const { t, settings, updateSettings, sync } = useStore()
  const [tab, setTab] = useState<'app' | 'backend'>('app')
  const [message, setMessage] = useState('')

  return (
    <div className="page settings">
      <div className="settings-tabs" role="tablist" aria-label={t('navSettings')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'app'}
          className={`settings-tab ${tab === 'app' ? 'active' : ''}`}
          onClick={() => setTab('app')}
        >
          {t('settingsTabApp')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'backend'}
          className={`settings-tab ${tab === 'backend' ? 'active' : ''}`}
          onClick={() => setTab('backend')}
        >
          {t('settingsTabBackend')}
          {(sync.status === 'error' || sync.conflicts.length > 0) && <span className="tab-dot" aria-hidden="true" />}
        </button>
      </div>

      {tab === 'app' && (
        <>
          <section className="panel">
            <h2>{t('settingsGeneral')}</h2>
            <label className="field">
              {t('language')}
              <select value={settings.language} onChange={(e) => updateSettings({ language: e.target.value as Language })}>
                <option value="de">Deutsch</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="field">
              {t('editorMode')}
              <select value={settings.editorMode} onChange={(e) => {
                if (isEditorMode(e.target.value)) updateSettings({ editorMode: e.target.value })
              }}>
                <option value="markdown">{t('editorMarkdown')}</option>
                <option value="form">{t('editorForm')}</option>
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
        </>
      )}

      {tab === 'backend' && (
        <>
          <CloudSyncPanel onMessage={setMessage} />
          <LocalDataPanel onMessage={setMessage} />
        </>
      )}

      {message && <p className="notice">{message}</p>}

      <p className="muted app-version">{t('version', { version: __APP_VERSION__ })}</p>
    </div>
  )
}
