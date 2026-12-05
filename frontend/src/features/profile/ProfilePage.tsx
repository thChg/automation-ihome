import { LogOut, Moon, Shield, Sun } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  PageHeader,
  Switch,
} from '../../components/ui'
import { useAuth, useTheme } from '../../context'
import { extractApiError } from '../../lib/utils'

export function ProfilePage() {
  const { user, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const [loggingOut, setLoggingOut] = useState(false)

  if (!user) return null

  const initial = (user.email[0] || 'U').toUpperCase()

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await logout()
      toast.success('Đã đăng xuất khỏi hệ thống')
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể đăng xuất'))
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Tài khoản"
        title="Hồ sơ cá nhân"
        description="Quản lý thông tin phiên đăng nhập và tùy chọn hiển thị"
      />

      <div className="grid max-w-2xl gap-5">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 text-xl font-bold text-primary">
                {initial}
              </div>
              <div className="min-w-0 space-y-1">
                <CardTitle className="truncate text-lg">{user.email}</CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant={user.role === 'admin' ? 'default' : 'secondary'}>
                    <Shield className="h-3 w-3" />
                    {user.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}
                  </Badge>
                  <Badge variant="success">Đang hoạt động</Badge>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="flex items-center gap-3">
                {theme === 'dark' ? (
                  <Moon className="h-4 w-4 text-primary" />
                ) : (
                  <Sun className="h-4 w-4 text-primary" />
                )}
                <div>
                  <p className="text-sm font-medium text-foreground">Giao diện tối (Dark Mode)</p>
                  <p className="text-xs text-muted-foreground">
                    Tự động lưu tùy chọn hiển thị trên trình duyệt này
                  </p>
                </div>
              </div>
              <Switch checked={theme === 'dark'} onCheckedChange={toggleTheme} aria-label="Bật giao diện tối" />
            </div>
          </CardContent>
          <CardFooter className="justify-between">
            <CardDescription>Đăng xuất sẽ hủy cookie phiên làm việc hiện tại.</CardDescription>
            <Button variant="destructive-outline" loading={loggingOut} onClick={() => void handleLogout()}>
              <LogOut className="h-4 w-4" />
              Đăng xuất
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  )
}
