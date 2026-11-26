import { HashRouter, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { MealPlanPage } from './pages/MealPlanPage'
import { RecipeEdit } from './pages/RecipeEdit'
import { RecipeList } from './pages/RecipeList'
import { RecipeView } from './pages/RecipeView'
import { SettingsPage } from './pages/SettingsPage'
import { ShoppingPage } from './pages/ShoppingPage'
import { StoreProvider, useStore } from './store'

function AppRoutes() {
  const { loaded } = useStore()
  if (!loaded) return null
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<RecipeList />} />
        <Route path="r/:path" element={<RecipeView />} />
        <Route path="edit/:path" element={<RecipeEdit />} />
        <Route path="new" element={<RecipeEdit />} />
        <Route path="plan" element={<MealPlanPage />} />
        <Route path="shopping" element={<ShoppingPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<RecipeList />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <StoreProvider>
      {/* HashRouter works for static hosting and inside the Capacitor WebView */}
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </StoreProvider>
  )
}
