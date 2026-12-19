import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { computeRecipeStats, formatDuration } from '../lib/domain/stats'
import { recipeUrl } from '../routes'
import { useStore } from '../store'

function formatMonth(ym: string, lang: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(lang, { month: 'short' })
}

function formatDate(iso: string, lang: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(lang, { day: '2-digit', month: 'short', year: 'numeric' })
}

export function StatsPage() {
  const { recipes, mealPlan, settings, t } = useStore()
  const stats = useMemo(() => computeRecipeStats(recipes, mealPlan), [recipes, mealPlan])
  const lang = settings.language

  const triedPct = stats.totalRecipes > 0 ? Math.round((stats.uniqueCooked / stats.totalRecipes) * 100) : 0
  const maxMostCooked = stats.mostCooked[0]?.cookCount ?? 1
  const maxMonth = Math.max(1, ...stats.monthlyActivity.map((m) => m.count))
  const maxTag = stats.topTags[0]?.recipeCount ?? 1

  return (
    <div className="page stats">
      <div className="stats-header">
        <h1>{t('statsTitle')}</h1>
      </div>

      <section className="stats-kpis">
        <div className="stat-card">
          <span className="stat-value">{stats.totalRecipes}</span>
          <span className="stat-label">{t('statsTotalRecipes')}</span>
          {stats.draftCount > 0 && <small className="muted">{t('statsDrafts', { n: stats.draftCount })}</small>}
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.totalPlanned}</span>
          <span className="stat-label">{t('statsTotalCooked')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">
            {stats.uniqueCooked} / {stats.totalRecipes}
          </span>
          <span className="stat-label">
            {t('statsRecipesTried')} ({triedPct}%)
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-value">
            {stats.avgTotalMinutes !== undefined ? formatDuration(stats.avgTotalMinutes) : '—'}
          </span>
          <span className="stat-label">{t('statsAvgTime')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">
            {stats.avgServings !== undefined ? stats.avgServings.toFixed(1).replace(/\.0$/, '') : '—'}
          </span>
          <span className="stat-label">{t('statsAvgServings')}</span>
        </div>
      </section>

      <section className="panel">
        <h2>{t('statsMonthlyActivity')}</h2>
        <div className="stats-month-chart">
          {stats.monthlyActivity.map((m) => (
            <div key={m.month} className="stats-month-col">
              <span className="stats-month-count">{m.count || ''}</span>
              <div className="stats-month-track">
                <div className="stats-month-bar" style={{ height: `${Math.round((m.count / maxMonth) * 100)}%` }} />
              </div>
              <span className="stats-month-label">{formatMonth(m.month, lang)}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="stats-grid">
        <section className="panel">
          <h2>{t('statsMostCooked')}</h2>
          {stats.mostCooked.length === 0 ? (
            <p className="muted">{t('statsNoCookData')}</p>
          ) : (
            <ul className="stats-bars">
              {stats.mostCooked.map((item) => (
                <li key={item.path} className="stats-bar-item">
                  <div className="stats-bar-row">
                    <Link to={recipeUrl(item.path)}>{item.title}</Link>
                    <span className="stats-bar-meta">
                      {item.cookCount}×
                      {item.lastCooked && <small className="muted"> · {formatDate(item.lastCooked, lang)}</small>}
                    </span>
                  </div>
                  <div className="stats-bar-track">
                    <div className="stats-bar-fill" style={{ width: `${Math.round((item.cookCount / maxMostCooked) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>{t('statsRecentlyCooked')}</h2>
          {stats.recentlyCooked.length === 0 ? (
            <p className="muted">{t('statsNoCookData')}</p>
          ) : (
            <ul className="stats-list">
              {stats.recentlyCooked.map((entry) => (
                <li key={entry.id}>
                  <Link to={recipeUrl(entry.path)}>{entry.title}</Link>
                  <span className="muted">
                    {formatDate(entry.date, lang)} · {t('servingsShort', { n: entry.servings })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>{t('statsTimeOverview')}</h2>
        <div className="stats-sub-kpis">
          <div>
            <span className="muted">{t('statsAvgPrep')}</span>
            <strong>{stats.avgPrepMinutes !== undefined ? formatDuration(stats.avgPrepMinutes) : '—'}</strong>
          </div>
          <div>
            <span className="muted">{t('statsAvgCook')}</span>
            <strong>{stats.avgCookMinutes !== undefined ? formatDuration(stats.avgCookMinutes) : '—'}</strong>
          </div>
          <div>
            <span className="muted">{t('statsAvgWait')}</span>
            <strong>{stats.avgWaitMinutes !== undefined ? formatDuration(stats.avgWaitMinutes) : '—'}</strong>
          </div>
          <div>
            <span className="muted">{t('statsAvgServings')}</span>
            <strong>
              {stats.avgServings !== undefined ? stats.avgServings.toFixed(1).replace(/\.0$/, '') : '—'}
            </strong>
          </div>
        </div>
        {(stats.fastestRecipes.length > 0 || stats.longestRecipes.length > 0) && (
          <div className="stats-grid stats-sub-grid">
            <div>
              <h3>{t('statsFastest')}</h3>
              <ul className="stats-list">
                {stats.fastestRecipes.map((r) => (
                  <li key={r.path}>
                    <Link to={recipeUrl(r.path)}>{r.title}</Link>
                    <span className="muted">{r.totalMinutes !== undefined ? formatDuration(r.totalMinutes) : '—'}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3>{t('statsLongest')}</h3>
              <ul className="stats-list">
                {stats.longestRecipes.map((r) => (
                  <li key={r.path}>
                    <Link to={recipeUrl(r.path)}>{r.title}</Link>
                    <span className="muted">{r.totalMinutes !== undefined ? formatDuration(r.totalMinutes) : '—'}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      <div className="stats-grid">
        <section className="panel">
          <h2>{t('statsTopTags')}</h2>
          {stats.topTags.length === 0 ? (
            <p className="muted">{t('noTagsYet')}</p>
          ) : (
            <ul className="stats-bars">
              {stats.topTags.map((tag) => (
                <li key={tag.tag} className="stats-bar-item">
                  <div className="stats-bar-row">
                    <span>{tag.tag}</span>
                    <span className="stats-bar-meta">
                      {t('statsRecipeCount', { n: tag.recipeCount })}
                      {tag.cookCount > 0 && <small className="muted"> · {tag.cookCount}×</small>}
                    </span>
                  </div>
                  <div className="stats-bar-track">
                    <div className="stats-bar-fill" style={{ width: `${Math.round((tag.recipeCount / maxTag) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>{t('statsNeverCooked', { n: stats.neverCooked.length })}</h2>
          {stats.neverCooked.length === 0 ? (
            <p className="muted">{t('statsEmpty')}</p>
          ) : (
            <ul className="stats-list stats-scroll">
              {stats.neverCooked.map((item) => (
                <li key={item.path}>
                  <Link to={recipeUrl(item.path)}>{item.title}</Link>
                  <span className="muted">
                    {item.totalMinutes !== undefined ? formatDuration(item.totalMinutes) : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
