import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { useStore } from '../store'

const scrollPositions = new Map<string, number>()

/** New pages start at the top; going back restores where you were. */
function useScrollRestoration() {
  const { key } = useLocation()
  const navigationType = useNavigationType()
  const currentKey = useRef(key)
  useEffect(() => {
    history.scrollRestoration = 'manual'
    const onScroll = () => scrollPositions.set(currentKey.current, window.scrollY)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useLayoutEffect(() => {
    currentKey.current = key
    window.scrollTo(0, navigationType === 'POP' ? (scrollPositions.get(key) ?? 0) : 0)
  }, [key, navigationType])
}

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
    case 'unreachable':
      return (
        <button className="sync-badge warn" title={sync.error} onClick={() => void syncNow()}>
          {t('nasUnreachableShort')}
        </button>
      )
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
            <NavLink to="/stats" onClick={() => setOpen(false)}>
              {t('navStats')}
            </NavLink>
          </nav>
        </>
      )}
    </div>
  )
}

export function Layout() {
  const { t } = useStore()
  useScrollRestoration()
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand" aria-label={t('appName')}>
          <picture>
            <source srcSet="./logo-dark.png" media="(prefers-color-scheme: dark)" />
            <img src="./logo.png" alt={t('appName')} className="brand-logo" />
          </picture>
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
