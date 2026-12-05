import { Loader2 } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context'

export function ProtectedRoute() {
  const { user, sessionLoading } = useAuth()
  const location = useLocation()

  if (sessionLoading) {
    return (
      <main className="flex min-h-svh w-full items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span>Đang kiểm tra phiên đăng nhập…</span>
        </div>
      </main>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  return <Outlet />
}
