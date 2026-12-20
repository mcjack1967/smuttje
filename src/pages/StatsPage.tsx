import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { computeRecipeStats } from '../lib/domain/stats'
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

  const cookedPct = stats.totalRecipes > 0 ? Math.round((stats.cookedRecipes.length / stats.totalRecipes) * 100) : 0
  const maxMostCooked = stats.mostCooked[0]?.cookCount ?? 1
  const maxOldestDays = Math.max(1, stats.oldestCooked[0]?.daysSinceLastCooked ?? 1)
  const maxMonth = Math.max(1, ...stats.monthlyActivity.map((m) => m.count))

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
          <span className="stat-value">
            {stats.cookedRecipes.length} / {stats.totalRecipes}
          </span>
          <span className="stat-label">
            {t('statsAlreadyCooked')} ({cookedPct}%)
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.plannedRecipes.length}</span>
          <span className="stat-label">{t('statsAlreadyPlanned')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.cookedLast6Months}</span>
          <span className="stat-label">{t('statsCookedLast6Months')}</span>
        </div>
      </section>

      <section className="panel">
        <h2>{t('statsCookedLast6MonthsTitle', { n: stats.cookedLast6Months })}</h2>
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
          <h2>{t('statsTopMostCooked')}</h2>
          {stats.mostCooked.length === 0 ? (
            <p className="muted">{t('statsNoCookedYet')}</p>
          ) : (
            <ul className="stats-bars">
              {stats.mostCooked.map((item) => (
                <li key={item.path} className="stats-bar-item">
                  <div className="stats-bar-row">
                    <Link to={recipeUrl(item.path)}>{item.title}</Link>
                    <span className="stats-bar-meta">
                      {item.cookCount}×
                      <small className="muted"> · {formatDate(item.lastCooked, lang)}</small>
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
          <h2>{t('statsTopOldestCooked')}</h2>
          {stats.oldestCooked.length === 0 ? (
            <p className="muted">{t('statsNoCookedYet')}</p>
          ) : (
            <ul className="stats-bars">
              {stats.oldestCooked.map((item) => (
                <li key={item.path} className="stats-bar-item">
                  <div className="stats-bar-row">
                    <Link to={recipeUrl(item.path)}>{item.title}</Link>
                    <span className="stats-bar-meta">
                      {t('statsDaysAgo', { n: item.daysSinceLastCooked })}
                      <small className="muted"> · {formatDate(item.lastCooked, lang)}</small>
                    </span>
                  </div>
                  <div className="stats-bar-track">
                    <div
                      className="stats-bar-fill"
                      style={{ width: `${Math.round((item.daysSinceLastCooked / maxOldestDays) * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="stats-grid">
        <section className="panel">
          <h2>{t('statsAlreadyCookedList', { n: stats.cookedRecipes.length })}</h2>
          {stats.cookedRecipes.length === 0 ? (
            <p className="muted">{t('statsNoCookedYet')}</p>
          ) : (
            <ul className="stats-list stats-scroll">
              {stats.cookedRecipes.map((item) => (
                <li key={item.path}>
                  <Link to={recipeUrl(item.path)}>{item.title}</Link>
                  <span className="muted">
                    {item.cookCount}× · {formatDate(item.lastCooked, lang)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>{t('statsAlreadyPlannedList', { n: stats.plannedRecipes.length })}</h2>
          {stats.plannedRecipes.length === 0 ? (
            <p className="muted">{t('statsNoPlannedYet')}</p>
          ) : (
            <ul className="stats-list stats-scroll">
              {stats.plannedRecipes.map((item) => (
                <li key={item.path}>
                  <Link to={recipeUrl(item.path)}>{item.title}</Link>
                  <span className="muted">
                    {formatDate(item.nextDate, lang)}
                    {item.plannedCount > 1 ? ` · ${item.plannedCount}×` : ''}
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
