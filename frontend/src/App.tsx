import { Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { ProtectedRoute } from './components/ProtectedRoute'
import { ThemeProvider, useAuth, useTheme } from './context'
import { LoginScreen, RegisterScreen } from './features/auth'
import { UsersPage } from './features/users'
import { ProfilePage } from './features/profile'
import { AppLayout } from './components/AppLayout'
import { AutomationIntegrationsPage, AutomationPage } from './features/automation'
import { SeoDashboardPage } from './features/seo'
import { SkillsPage } from './features/skills'
import { WriterPage } from './features/writer'
import { ProductsPage } from './features/products'
import { PricingPage } from './features/pricing'

function AppToaster() {
  const { theme } = useTheme()
  return (
    <Toaster
      theme={theme}
      richColors
      position="top-right"
      closeButton
      duration={4000}
    />
  )
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, sessionLoading } = useAuth()

  if (sessionLoading) {
    return (
      <main className="flex min-h-svh w-full items-center justify-center bg-background text-sm text-muted-foreground">
        Đang tải…
      </main>
    )
  }

  return user ? <Navigate to="/" replace /> : children
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  return user?.role === 'admin' ? children : <Navigate to="/" replace />
}

function App() {
  return (
    <ThemeProvider>
      <AppToaster />
      <Routes>
        <Route
          path="/login"
          element={<PublicOnlyRoute><LoginScreen /></PublicOnlyRoute>}
        />
        <Route
          path="/register"
          element={<PublicOnlyRoute><RegisterScreen /></PublicOnlyRoute>}
        />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/" element={<AutomationPage />} />
            <Route path="/writer" element={<WriterPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="/seo" element={<SeoDashboardPage />} />
            <Route path="/skills" element={<SkillsPage />} />
            <Route path="/automation/jobs" element={<Navigate to="/" replace />} />
            <Route path="/configuration" element={<AutomationIntegrationsPage />} />
            <Route path="/automation/integrations" element={<Navigate to="/configuration" replace />} />
            <Route
              path="/users"
              element={<AdminRoute><UsersPage /></AdminRoute>}
            />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/automation" element={<Navigate to="/" replace />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ThemeProvider>
  )
}

export default App
