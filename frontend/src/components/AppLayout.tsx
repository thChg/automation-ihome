import {
  BookOpen,
  LayoutDashboard,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Plug,
  Scale,
  ShoppingBag,
  Sun,
  TrendingUp,
  UserCircle,
  Users,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth, useTheme } from '../context'
import { cn } from '../lib/utils'
import { NotificationBell } from './NotificationBell'
import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui'

interface NavItem {
  to: string
  label: string
  icon: ReactNode
  end?: boolean
  adminOnly?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Tổng quan', icon: <LayoutDashboard className="h-4 w-4 shrink-0" />, end: true },
  { to: '/writer', label: 'Viết bài SEO', icon: <PenSquare className="h-4 w-4 shrink-0" /> },
  { to: '/products', label: 'Sản phẩm Woo', icon: <ShoppingBag className="h-4 w-4 shrink-0" /> },
  { to: '/pricing', label: 'Quản lý giá', icon: <Scale className="h-4 w-4 shrink-0" /> },
  { to: '/seo', label: 'SEO & GSC', icon: <TrendingUp className="h-4 w-4 shrink-0" /> },
  { to: '/skills', label: 'Thư viện Skill', icon: <BookOpen className="h-4 w-4 shrink-0" /> },
  { to: '/configuration', label: 'Tích hợp', icon: <Plug className="h-4 w-4 shrink-0" /> },
  { to: '/users', label: 'Người dùng', icon: <Users className="h-4 w-4 shrink-0" />, adminOnly: true },
]

export function AppLayout() {
  const { user } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === 'true')
  const [mobileOpen, setMobileOpen] = useState(false)

  function toggleSidebar() {
    setCollapsed((current) => {
      const next = !current
      localStorage.setItem('sidebar-collapsed', String(next))
      return next
    })
  }

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user?.role === 'admin')
  const userInitial = (user?.email?.[0] || 'U').toUpperCase()

  function renderNavLinks(isCompact: boolean, onSelect?: () => void) {
    return (
      <nav className="flex flex-col gap-1" aria-label="Điều hướng chính">
        {visibleItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onSelect}
            title={isCompact ? item.label : undefined}
            className={({ isActive }) =>
              cn(
                'flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                isCompact && 'justify-center px-0',
                isActive
                  ? 'bg-primary/12 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )
            }
          >
            {item.icon}
            {!isCompact && <span className="truncate">{item.label}</span>}
          </NavLink>
        ))}
      </nav>
    )
  }

  return (
    <div className="flex min-h-svh w-full bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden md:flex md:flex-col sticky top-0 h-svh shrink-0 border-r border-border bg-card transition-[width] duration-200',
          collapsed ? 'w-[72px]' : 'w-64',
        )}
      >
        <div className={cn('flex h-16 items-center border-b border-border px-4', collapsed && 'justify-center px-2')}>
          <NavLink to="/" className="flex items-center gap-2.5 overflow-hidden">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground shadow-2xs">
              iH
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold leading-tight text-foreground">iHome Automation</p>
                <p className="truncate text-[11px] text-muted-foreground">Vận hành &amp; SEO</p>
              </div>
            )}
          </NavLink>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4">{renderNavLinks(collapsed)}</div>

        <div className="flex flex-col gap-2 border-t border-border p-3">
          <NotificationBell compact={collapsed} />
          <div className={cn('flex items-center gap-1.5', collapsed ? 'flex-col' : 'justify-between')}>
            <Button
              variant="ghost"
              size={collapsed ? 'icon' : 'sm'}
              className={cn(!collapsed && 'flex-1 justify-start text-muted-foreground')}
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              title={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              {!collapsed && <span>{theme === 'dark' ? 'Giao diện Sáng' : 'Giao diện Tối'}</span>}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              onClick={toggleSidebar}
              aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>
          </div>

          <NavLink
            to="/profile"
            title={user?.email}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 p-2 text-sm transition-colors hover:bg-muted',
                collapsed && 'justify-center p-1.5',
                isActive && 'border-primary/60 bg-primary/10',
              )
            }
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
              {userInitial}
            </span>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-foreground">{user?.email}</p>
                <p className="truncate text-[11px] capitalize text-muted-foreground">{user?.role}</p>
              </div>
            )}
          </NavLink>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-card px-4 md:hidden">
          <div className="flex items-center gap-2.5">
            <Button variant="ghost" size="icon-sm" aria-label="Mở menu" onClick={() => setMobileOpen(true)}>
              <Menu className="h-5 w-5" />
            </Button>
            <NavLink to="/" className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                iH
              </span>
              <span className="text-sm font-bold text-foreground">iHome Automation</span>
            </NavLink>
          </div>
          <div className="flex items-center gap-1">
            <NotificationBell compact />
            <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label="Đổi giao diện Sáng/Tối">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <NavLink
              to="/profile"
              aria-label="Hồ sơ"
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <UserCircle className="h-5 w-5" />
            </NavLink>
          </div>
        </header>

        {/* Mobile Drawer */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="p-0">
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                  iH
                </span>
                <span>iHome Automation</span>
              </SheetTitle>
              <SheetDescription className="sr-only">Menu điều hướng chính</SheetDescription>
            </SheetHeader>
            <div className="flex-1 p-4">{renderNavLinks(false, () => setMobileOpen(false))}</div>
          </SheetContent>
        </Sheet>

        {/* Unified Page Canvas */}
        <main className="flex-1 min-w-0">
          <div className="mx-auto w-full max-w-[1240px] px-4 py-6 sm:px-6 lg:px-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
