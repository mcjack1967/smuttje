import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useStore } from '../store'

function SyncBadge() {
  const { sync, pending, t, connect, syncNow, settings } = useStore()
  const time = sync.lastSync
    ? new Date(sync.lastSync).toLocaleTimeString(settings.language, { hour: '2-digit', minute: '2-digit' })
    : ''
  switch (sync.status) {
    case 'local':
      return <span className="sync-badge muted">{t('localOnly')}</span>
    case 'offline':
      return <span className="sync-badge muted">{t('offline')}</span>
    case 'signedOut':
      return (
        <button className="sync-badge warn" onClick={() => void connect()}>
          {t('signInNeeded')}
        </button>
      )
    case 'syncing':
      return <span className="sync-badge">⟳ {t('syncing')}</span>
    case 'error':
      return (
        <button className="sync-badge error" title={sync.error} onClick={() => void syncNow()}>
          ⚠ {t('syncErrorShort')}
        </button>
      )
    default:
      return (
        <button className="sync-badge ok" onClick={() => void syncNow()} title={pending ? t('pendingChanges', { n: pending }) : ''}>
          ✓ {time}
        </button>
      )
  }
}

function BurgerMenu() {
  const { t } = useStore()
  const [open, setOpen] = useState(false)
  return (
    <div className="burger">
      <button className="icon-btn burger-btn" onClick={() => setOpen((o) => !o)} aria-label={t('menu')} aria-expanded={open}>
        ☰
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <nav className="menu">
            <NavLink to="/settings" onClick={() => setOpen(false)}>
              {t('navSettings')}
            </NavLink>
          </nav>
        </>
      )}
    </div>
  )
}

export function Layout() {
  const { t } = useStore()
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">
          {t('appName')}
        </NavLink>
        <div className="spacer" />
        <SyncBadge />
        <BurgerMenu />
      </header>
      <main className="content">
        <Outlet />
      </main>
      <nav className="bottom-nav">
        <NavLink to="/" end>
          {t('navRecipes')}
        </NavLink>
        <NavLink to="/plan">
          {t('navPlan')}
        </NavLink>
        <NavLink to="/shopping">
          {t('navShopping')}
        </NavLink>
      </nav>
    </div>
  )
}
