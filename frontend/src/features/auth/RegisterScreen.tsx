import { CheckCircle2, Eye, EyeOff, Moon, Sun } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { authApi } from '../../api'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '../../components/ui'
import { useTheme } from '../../context'
import { extractApiError } from '../../lib/utils'

export function RegisterScreen() {
  const { theme, toggleTheme } = useTheme()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setSuccess('')

    try {
      await authApi.register({ email, password })
      const okMsg = 'Đã gửi yêu cầu. Tài khoản đang chờ quản trị viên phê duyệt.'
      setSuccess(okMsg)
      toast.success(okMsg)
      setPassword('')
    } catch (registerError) {
      const msg = extractApiError(registerError, 'Không thể gửi yêu cầu tài khoản')
      setError(msg)
      toast.error(msg)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="relative flex min-h-svh w-full items-center justify-center bg-background p-4">
      <Button
        variant="ghost"
        size="icon"
        onClick={toggleTheme}
        aria-label="Đổi giao diện Sáng/Tối"
        className="absolute right-4 top-4 text-muted-foreground"
      >
        {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </Button>

      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-base font-bold text-primary-foreground shadow-sm">
            iH
          </span>
          <div>
            <p className="text-base font-bold leading-tight text-foreground">iHome Automation</p>
            <p className="text-xs text-muted-foreground">Trung tâm Tự động hóa &amp; SEO</p>
          </div>
        </div>

        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="text-xl">Yêu cầu tài khoản mới</CardTitle>
            <CardDescription>Tài khoản mới cần được quản trị viên phê duyệt trước khi đăng nhập</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="register-email">Email</Label>
                <Input
                  id="register-email"
                  type="email"
                  autoComplete="username"
                  placeholder="nhanvien@ihomestore.vn"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="register-password">Mật khẩu (tối thiểu 8 ký tự)</Label>
                <div className="relative">
                  <Input
                    id="register-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Ít nhất 8 ký tự"
                    className="pr-10"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    minLength={8}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              {success && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{success}</span>
                </div>
              )}

              <Button type="submit" className="w-full" size="lg" loading={submitting}>
                {submitting ? 'Đang gửi yêu cầu…' : 'Gửi yêu cầu'}
              </Button>

              <p className="pt-1 text-center text-xs text-muted-foreground">
                Đã có tài khoản?{' '}
                <Link to="/login" className="font-medium text-primary hover:underline">
                  Quay lại đăng nhập
                </Link>
              </p>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
