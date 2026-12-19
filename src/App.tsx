import { lazy, Suspense } from 'react'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { RecipeList } from './pages/RecipeList'
import { StoreProvider, useStore, type Settings } from './store'

const RecipeView = lazy(() => import('./pages/RecipeView').then((m) => ({ default: m.RecipeView })))
const RecipeEdit = lazy(() => import('./pages/RecipeEdit').then((m) => ({ default: m.RecipeEdit })))
const MealPlanPage = lazy(() => import('./pages/MealPlanPage').then((m) => ({ default: m.MealPlanPage })))
const ShoppingPage = lazy(() => import('./pages/ShoppingPage').then((m) => ({ default: m.ShoppingPage })))
const BasicItemsPage = lazy(() => import('./pages/BasicItemsPage').then((m) => ({ default: m.BasicItemsPage })))
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

function AppRoutes() {
  const { loaded, sync } = useStore()
  if (!loaded) return sync.error ? <main className="page" role="alert">{sync.error}</main> : null
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<RecipeList />} />
          <Route path="r/:path" element={<RecipeView />} />
          <Route path="edit/:path" element={<RecipeEdit />} />
          <Route path="new" element={<RecipeEdit />} />
          <Route path="plan" element={<MealPlanPage />} />
          <Route path="shopping" element={<ShoppingPage />} />
          <Route path="shopping/basic" element={<BasicItemsPage />} />
          <Route path="stats" element={<StatsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<RecipeList />} />
        </Route>
      </Routes>
    </Suspense>
  )
}

export default function App({ initialSettings }: { initialSettings: Partial<Settings> }) {
  return (
    <StoreProvider initialSettings={initialSettings}>
      {/* HashRouter works for static hosting and inside the Capacitor WebView */}
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </StoreProvider>
  )
}
