import { Check, RefreshCw, Shield, Trash2, Users, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { usersApi, type ManagedUser } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui'
import { extractApiError, formatDateVi } from '../../lib/utils'

function statusBadge(status: ManagedUser['status']) {
  if (status === 'active') return <Badge variant="success">Đang hoạt động</Badge>
  if (status === 'pending') return <Badge variant="warning">Chờ duyệt</Badge>
  return <Badge variant="destructive">Đã từ chối</Badge>
}

export function UsersPage() {
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busyAction, setBusyAction] = useState<{ id: number; action: 'approve' | 'reject' | 'delete' } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ManagedUser | null>(null)

  async function refreshUsers(silent = false) {
    if (!silent) setRefreshing(true)
    try {
      const response = await usersApi.list()
      setUsers(response.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải danh sách người dùng'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const response = await usersApi.list()
        if (active) setUsers(response.data)
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải danh sách người dùng'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  async function handleApprove(target: ManagedUser) {
    setBusyAction({ id: target.id, action: 'approve' })
    try {
      await usersApi.approve(target.id)
      toast.success(`Đã phê duyệt tài khoản ${target.email}`)
      await refreshUsers(true)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể phê duyệt tài khoản'))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleReject(target: ManagedUser) {
    setBusyAction({ id: target.id, action: 'reject' })
    try {
      await usersApi.reject(target.id)
      toast.success(`Đã từ chối yêu cầu của ${target.email}`)
      await refreshUsers(true)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể từ chối tài khoản'))
    } finally {
      setBusyAction(null)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setBusyAction({ id: deleteTarget.id, action: 'delete' })
    try {
      await usersApi.remove(deleteTarget.id)
      toast.success(`Đã xóa tài khoản ${deleteTarget.email}`)
      setDeleteTarget(null)
      await refreshUsers(true)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể xóa người dùng'))
    } finally {
      setBusyAction(null)
    }
  }

  const pendingCount = users.filter((u) => u.status === 'pending').length

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quản trị hệ thống"
        title="Quản lý người dùng"
        description="Phê duyệt tài khoản đăng ký mới và kiểm soát quyền truy cập nội bộ"
        actions={
          <Button variant="outline" loading={refreshing} onClick={() => void refreshUsers()}>
            <RefreshCw className="h-4 w-4" />
            Làm mới
          </Button>
        }
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <CardTitle>Danh sách tài khoản ({users.length})</CardTitle>
            <CardDescription>
              {pendingCount > 0 ? `Có ${pendingCount} tài khoản đang chờ phê duyệt` : 'Tất cả yêu cầu tài khoản đã được xử lý'}
            </CardDescription>
          </div>
          {pendingCount > 0 && <Badge variant="warning">{pendingCount} chờ duyệt</Badge>}
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-5">
              {[1, 2, 3].map((row) => (
                <Skeleton key={row} className="h-12 w-full" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="Chưa có người dùng nào"
                description="Khi thành viên gửi yêu cầu đăng ký tài khoản, danh sách sẽ hiển thị tại đây."
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Vai trò</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead>Ngày tạo</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((managedUser) => {
                  const isBusy = busyAction?.id === managedUser.id
                  const isApproving = isBusy && busyAction?.action === 'approve'
                  const isRejecting = isBusy && busyAction?.action === 'reject'
                  return (
                    <TableRow key={managedUser.id}>
                      <TableCell className="font-medium text-foreground">{managedUser.email}</TableCell>
                      <TableCell>
                        <Badge variant={managedUser.role === 'admin' ? 'default' : 'secondary'}>
                          {managedUser.role === 'admin' && <Shield className="h-3 w-3" />}
                          {managedUser.role === 'admin' ? 'Admin' : 'User'}
                        </Badge>
                      </TableCell>
                      <TableCell>{statusBadge(managedUser.status)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {formatDateVi(managedUser.createdAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        {managedUser.role === 'admin' ? (
                          <span className="text-xs text-muted-foreground">Quản trị viên</span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {managedUser.status === 'pending' && (
                              <>
                                <Button
                                  size="sm"
                                  loading={isApproving}
                                  disabled={isBusy}
                                  onClick={() => void handleApprove(managedUser)}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Phê duyệt
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  loading={isRejecting}
                                  disabled={isBusy}
                                  onClick={() => void handleReject(managedUser)}
                                >
                                  <X className="h-3.5 w-3.5" />
                                  Từ chối
                                </Button>
                              </>
                            )}
                            <Button
                              size="icon-sm"
                              variant="destructive-outline"
                              disabled={isBusy}
                              aria-label={`Xóa ${managedUser.email}`}
                              title="Xóa người dùng"
                              onClick={() => setDeleteTarget(managedUser)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="Xác nhận xóa người dùng"
        description={`Bạn chắc chắn muốn xóa tài khoản ${deleteTarget?.email ?? ''}? Hành động này không thể hoàn tác.`}
        confirmLabel="Xóa tài khoản"
        variant="destructive"
        loading={deleteTarget !== null && busyAction?.id === deleteTarget.id && busyAction.action === 'delete'}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
