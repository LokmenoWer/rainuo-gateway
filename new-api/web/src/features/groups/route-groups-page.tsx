/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Archive,
  ArchiveRestore,
  Edit3,
  KeyRound,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import {
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { GroupBadge, GroupMultiplierBadge } from '@/components/group-badge'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  createRouteGroup,
  deleteRouteGroup,
  extractConflictData,
  fetchRouteGroupGrants,
  fetchRouteGroupReferences,
  revokeRouteGroupGrant,
  updateRouteGroup,
  updateRouteGroupStatus,
  upsertRouteGroupGrant,
} from './api'
import { GroupsLayout } from './groups-layout'
import {
  groupsQueryKeys,
  useInvalidateGroupsQueries,
  useRouteGroupsQuery,
} from './hooks'
import type {
  RouteGroupItem,
  RouteGroupReferenceReport,
  RouteGroupVisibility,
  UserRouteGrantDetail,
} from './types'

type RouteFormState = {
  id: string
  display_name: string
  description: string
  base_ratio: string
  visibility: RouteGroupVisibility
  auto_enabled: boolean
  rate_limit_max: string
  rate_limit_success: string
  sort_order: string
}

const emptyRouteForm: RouteFormState = {
  id: '',
  display_name: '',
  description: '',
  base_ratio: '1',
  visibility: 'public',
  auto_enabled: false,
  rate_limit_max: '0',
  rate_limit_success: '0',
  sort_order: '0',
}

function toDatetimeLocalValue(ts: number): string {
  if (!ts || ts <= 0) return ''
  const date = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function parseDatetimeLocalValue(val: string): number {
  const trimmed = val.trim()
  if (!trimmed) return 0
  const parsed = Date.parse(trimmed)
  if (Number.isNaN(parsed)) return 0
  return Math.floor(parsed / 1000)
}

function RouteGrantsDrawer(props: {
  routeGroup: RouteGroupItem | null
  canEdit: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const invalidateGroups = useInvalidateGroupsQueries()
  const [keyword, setKeyword] = useState('')
  const [grantedOnly, setGrantedOnly] = useState(false)
  const [editingUser, setEditingUser] = useState<UserRouteGrantDetail | null>(
    null
  )
  const [expiresInput, setExpiresInput] = useState('')
  const [noteInput, setNoteInput] = useState('')

  const grantsQuery = useQuery({
    queryKey: [
      ...groupsQueryKeys.routeGroupGrants(props.routeGroup?.id ?? ''),
      keyword,
      grantedOnly,
    ],
    queryFn: () =>
      fetchRouteGroupGrants({
        routeGroupId: props.routeGroup?.id ?? '',
        keyword,
        grantedOnly,
        page: 1,
        pageSize: 50,
      }),
    enabled: Boolean(props.routeGroup?.id),
  })

  const saveGrantMutation = useMutation({
    mutationFn: upsertRouteGroupGrant,
    onSuccess: () => {
      toast.success(t('Route grant saved'))
      setEditingUser(null)
      void grantsQuery.refetch()
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const revokeGrantMutation = useMutation({
    mutationFn: revokeRouteGroupGrant,
    onSuccess: () => {
      toast.success(t('Route grant revoked'))
      void grantsQuery.refetch()
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const intlLocale = toIntlLocale(i18n.language)

  const openGrantEditor = (row: UserRouteGrantDetail) => {
    setEditingUser(row)
    setExpiresInput(toDatetimeLocalValue(row.expires_at))
    setNoteInput(row.note || '')
  }

  return (
    <Sheet
      open={Boolean(props.routeGroup)}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-2xl')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {t('Direct Route Grants')} — {props.routeGroup?.display_name || props.routeGroup?.id}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Grant any user or administrator temporary or permanent access to this private route group.'
            )}
          </SheetDescription>
        </SheetHeader>

        <div className={sideDrawerFormClassName('gap-4')}>
          <div className='flex flex-wrap items-center gap-3'>
            <div className='relative min-w-48 flex-1'>
              <Search className='text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4' />
              <Input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={t('Search username or email...')}
                className='pl-8'
              />
            </div>
            <label className='flex items-center gap-2 text-sm'>
              <Switch
                checked={grantedOnly}
                onCheckedChange={setGrantedOnly}
              />
              <span>{t('Granted only')}</span>
            </label>
          </div>

          {editingUser ? (
            <div className='bg-muted/40 flex flex-col gap-3 rounded-lg border p-3'>
              <div className='flex items-center justify-between'>
                <span className='text-sm font-medium'>
                  {t('Edit grant for {{user}}', { user: editingUser.username })}
                </span>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={() => setEditingUser(null)}
                >
                  {t('Cancel')}
                </Button>
              </div>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='flex flex-col gap-1.5'>
                  <Label htmlFor='route-grant-expires'>
                    {t('Expires at (optional)')}
                  </Label>
                  <Input
                    id='route-grant-expires'
                    type='datetime-local'
                    value={expiresInput}
                    onChange={(e) => setExpiresInput(e.target.value)}
                  />
                </div>
                <div className='flex flex-col gap-1.5'>
                  <Label htmlFor='route-grant-note'>{t('Note')}</Label>
                  <Input
                    id='route-grant-note'
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder={t('Optional reason or ticket reference')}
                  />
                </div>
              </div>
              <div className='flex justify-end gap-2'>
                <Button
                  type='button'
                  size='sm'
                  disabled={saveGrantMutation.isPending || !props.routeGroup}
                  onClick={() => {
                    if (!props.routeGroup) return
                    saveGrantMutation.mutate({
                      routeGroupId: props.routeGroup.id,
                      userId: editingUser.user_id,
                      expires_at: parseDatetimeLocalValue(expiresInput),
                      note: noteInput.trim(),
                    })
                  }}
                >
                  {t('Save Grant')}
                </Button>
              </div>
            </div>
          ) : null}

          {(() => {
            if (grantsQuery.isLoading) return <LoadingState />
            if (grantsQuery.error) {
              return (
                <ErrorState
                  title={t('Failed to load direct grants')}
                  onRetry={() => void grantsQuery.refetch()}
                />
              )
            }
            if ((grantsQuery.data?.items ?? []).length === 0) {
              return (
                <EmptyState
                  title={t('No matching users')}
                  description={t(
                    'Try clearing the filter or searching by username.'
                  )}
                />
              )
            }
            return (
              <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('User')}</TableHead>
                  <TableHead>{t('Grant Status')}</TableHead>
                  <TableHead>{t('Expiration')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(grantsQuery.data?.items ?? []).map((item) => (
                  <TableRow key={item.user_id}>
                    <TableCell>
                      <div className='flex flex-col'>
                        <span className='font-medium'>{item.username}</span>
                        <span className='text-muted-foreground text-xs'>
                          #{item.user_id}
                          {item.display_name ? ` · ${item.display_name}` : ''}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {item.granted ? (
                        <StatusBadge
                          variant='success'
                          label={t('Granted')}
                          copyable={false}
                        />
                      ) : (
                        <StatusBadge
                          variant='neutral'
                          label={t('Not granted')}
                          copyable={false}
                        />
                      )}
                    </TableCell>
                    <TableCell className='text-xs'>
                      {(() => {
                        if (!item.granted) return '-'
                        return item.expires_at > 0
                          ? new Intl.DateTimeFormat(intlLocale, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }).format(new Date(item.expires_at * 1000))
                          : t('Permanent')
                      })()}
                      {item.note ? (
                        <div className='text-muted-foreground truncate'>
                          {item.note}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className='text-right'>
                      {props.canEdit ? (
                        <div className='flex justify-end gap-1.5'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => openGrantEditor(item)}
                          >
                            {item.granted ? t('Edit') : t('Grant')}
                          </Button>
                          {item.granted ? (
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              disabled={revokeGrantMutation.isPending}
                              onClick={() => {
                                if (!props.routeGroup) return
                                revokeGrantMutation.mutate({
                                  routeGroupId: props.routeGroup.id,
                                  userId: item.user_id,
                                })
                              }}
                            >
                              {t('Revoke')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            )
          })()}
        </div>

        <div className={sideDrawerFooterClassName()}>
          <Button type='button' variant='outline' onClick={props.onClose}>
            {t('Close')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function RouteGroupsPage() {
  const { t } = useTranslation()
  const authUser = useAuthStore((s) => s.auth.user)
  const isRoot = (authUser?.role ?? 0) >= ROLE.SUPER_ADMIN
  const invalidateGroups = useInvalidateGroupsQueries()

  const { data, isLoading, error, refetch } = useRouteGroupsQuery()

  const [search, setSearch] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<RouteGroupItem | null>(null)
  const [formState, setFormState] = useState<RouteFormState>(emptyRouteForm)

  const [deleteTarget, setDeleteTarget] = useState<RouteGroupItem | null>(null)
  const [deleteRefs, setDeleteRefs] =
    useState<RouteGroupReferenceReport | null>(null)
  const [grantsTarget, setGrantsTarget] = useState<RouteGroupItem | null>(null)

  const saveMutation = useMutation({
    mutationFn: async (params: {
      isEdit: boolean
      id: string
      state: RouteFormState
    }) => {
      const payload = {
        id: params.state.id.trim(),
        display_name: params.state.display_name.trim(),
        description: params.state.description.trim(),
        base_ratio: Number(params.state.base_ratio),
        visibility: params.state.visibility,
        auto_enabled: params.state.auto_enabled,
        rate_limit_max: Number(params.state.rate_limit_max || 0),
        rate_limit_success: Number(params.state.rate_limit_success || 0),
        sort_order: Number(params.state.sort_order || 0),
      }
      if (params.isEdit) {
        return updateRouteGroup(params.id, payload)
      }
      return createRouteGroup(payload)
    },
    onSuccess: () => {
      toast.success(
        editingItem ? t('Route group updated') : t('Route group created')
      )
      setFormOpen(false)
      setEditingItem(null)
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'archived' }) =>
      updateRouteGroupStatus(id, status),
    onSuccess: () => {
      toast.success(t('Route group status updated'))
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRouteGroup(id),
    onSuccess: () => {
      toast.success(t('Route group deleted'))
      setDeleteTarget(null)
      setDeleteRefs(null)
      invalidateGroups()
    },
    onError: (err) => {
      const refs = extractConflictData<RouteGroupReferenceReport>(err)
      if (refs) setDeleteRefs(refs)
      handleServerError(err)
    },
  })

  const filteredRoutes = useMemo(() => {
    const items = data?.route_groups ?? []
    const q = search.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.display_name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    )
  }, [data?.route_groups, search])

  const openCreate = () => {
    setEditingItem(null)
    setFormState(emptyRouteForm)
    setFormOpen(true)
  }

  const openEdit = (item: RouteGroupItem) => {
    setEditingItem(item)
    setFormState({
      id: item.id,
      display_name: item.display_name,
      description: item.description,
      base_ratio: String(item.base_ratio ?? 1),
      visibility: item.visibility,
      auto_enabled: item.auto_enabled,
      rate_limit_max: String(item.rate_limit_max ?? 0),
      rate_limit_success: String(item.rate_limit_success ?? 0),
      sort_order: String(item.sort_order ?? 0),
    })
    setFormOpen(true)
  }

  const openDelete = async (item: RouteGroupItem) => {
    setDeleteTarget(item)
    setDeleteRefs(null)
    try {
      const refs = await fetchRouteGroupReferences(item.id)
      setDeleteRefs(refs)
    } catch {
      // Deletion endpoint still validates references authoritatively.
    }
  }

  const submitForm = () => {
    const ratioNum = Number(formState.base_ratio)
    if (!formState.id.trim()) {
      toast.error(t('Route group ID is required'))
      return
    }
    if (Number.isNaN(ratioNum) || ratioNum < 0) {
      toast.error(t('Base ratio must be 0 or greater'))
      return
    }
    saveMutation.mutate({
      isEdit: Boolean(editingItem),
      id: editingItem?.id ?? formState.id.trim(),
      state: formState,
    })
  }

  const activeRefTotal = deleteRefs
    ? (deleteRefs.user_groups ?? 0) +
      (deleteRefs.channels ?? 0) +
      (deleteRefs.tokens ?? 0) +
      (deleteRefs.plans ?? 0) +
      (deleteRefs.active_subscriptions ?? 0) +
      (deleteRefs.grants ?? 0)
    : 0

  return (
    <GroupsLayout
      activeTab='routes'
      actions={
        isRoot ? (
          <Button type='button' onClick={openCreate}>
            <Plus className='mr-1.5 h-4 w-4' />
            {t('New Route Group')}
          </Button>
        ) : null
      }
    >
      <div className='flex flex-col gap-4'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div className='relative w-full max-w-sm'>
            <Search className='text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4' />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search route groups...')}
              className='pl-8'
            />
          </div>
          {!isRoot ? (
            <Badge variant='outline'>
              {t('Read-only view (Root role required to edit)')}
            </Badge>
          ) : null}
        </div>

        {(() => {
          if (isLoading) return <LoadingState />
          if (error) {
            return (
              <ErrorState
                title={t('Failed to load route groups')}
                onRetry={() => void refetch()}
              />
            )
          }
          if (filteredRoutes.length === 0) {
            return (
              <EmptyState
                title={t('No route groups found')}
                description={t(
                  'Create a route group to organize channel pools and billing multipliers.'
                )}
              />
            )
          }
          return (
            <div className='rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Route Group')}</TableHead>
                  <TableHead>{t('Base Ratio')}</TableHead>
                  <TableHead>{t('Visibility')}</TableHead>
                  <TableHead>{t('Auto Pool')}</TableHead>
                  <TableHead>{t('Rate Limit')}</TableHead>
                  <TableHead>{t('Usage')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRoutes.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className='flex flex-col gap-1'>
                        <div className='flex items-center gap-2'>
                          <GroupBadge
                            group={item.id}
                            label={item.display_name || item.id}
                          />
                          {item.display_name && item.display_name !== item.id ? (
                            <span className='text-muted-foreground font-mono text-xs'>
                              {item.id}
                            </span>
                          ) : null}
                        </div>
                        {item.description ? (
                          <span className='text-muted-foreground text-xs'>
                            {item.description}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <GroupMultiplierBadge ratio={item.base_ratio ?? 1} />
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.visibility === 'public' ? 'secondary' : 'outline'
                        }
                      >
                        {item.visibility === 'public'
                          ? t('Public')
                          : t('Private')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {item.auto_enabled ? (
                        <StatusBadge
                          variant='success'
                          label={t('Enabled')}
                          copyable={false}
                        />
                      ) : (
                        <span className='text-muted-foreground text-xs'>—</span>
                      )}
                    </TableCell>
                    <TableCell className='text-xs'>
                      {item.rate_limit_max > 0
                        ? `${item.rate_limit_max} / ${item.rate_limit_success || 1}`
                        : t('Global default')}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      <div>
                        {t('{{channels}} ch · {{models}} models', {
                          channels: item.channel_count,
                          models: item.model_count,
                        })}
                      </div>
                      <div>
                        {t('{{grants}} grants · {{subs}} subs', {
                          grants: item.grant_count,
                          subs: item.subscription_count,
                        })}
                        <Link
                          to='/subscriptions'
                          search={{
                            tab: 'user-subscriptions',
                            route_group_id: item.id,
                          }}
                          className='text-primary ml-2 underline-offset-4 hover:underline'
                          aria-label={`${t('View Subscriptions')} (${item.display_name || item.id})`}
                        >
                          {t('View Subscriptions')}
                        </Link>
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        variant={
                          item.status === 'archived' ? 'warning' : 'success'
                        }
                        label={
                          item.status === 'archived'
                            ? t('Archived')
                            : t('Active')
                        }
                        copyable={false}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-1'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          title={t('Direct Grants')}
                          onClick={() => setGrantsTarget(item)}
                        >
                          <KeyRound className='mr-1 h-3.5 w-3.5' />
                          {t('Grants')}
                        </Button>
                        {isRoot ? (
                          <>
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon-sm'
                              title={t('Edit')}
                              onClick={() => openEdit(item)}
                            >
                              <Edit3 className='h-4 w-4' />
                            </Button>
                            {item.id !== 'default' ? (
                              <>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  title={
                                    item.status === 'archived'
                                      ? t('Restore')
                                      : t('Archive')
                                  }
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      id: item.id,
                                      status:
                                        item.status === 'archived'
                                          ? 'active'
                                          : 'archived',
                                    })
                                  }
                                >
                                  {item.status === 'archived' ? (
                                    <ArchiveRestore className='h-4 w-4' />
                                  ) : (
                                    <Archive className='h-4 w-4' />
                                  )}
                                </Button>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  title={t('Delete')}
                                  onClick={() => void openDelete(item)}
                                >
                                  <Trash2 className='text-destructive h-4 w-4' />
                                </Button>
                              </>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                </TableBody>
              </Table>
            </div>
          )
        })()}
      </div>

      <Dialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={
          editingItem
            ? t('Edit Route Group: {{id}}', { id: editingItem.id })
            : t('Create Route Group')
        }
        description={t(
          'Route groups correspond directly to channel pools and token route targets.'
        )}
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setFormOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={saveMutation.isPending}
              onClick={submitForm}
            >
              {saveMutation.isPending ? t('Saving...') : t('Save')}
            </Button>
          </>
        }
      >
        <div className='grid gap-4'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-id'>{t('Route Group ID')}</Label>
              <Input
                id='rg-id'
                value={formState.id}
                disabled={Boolean(editingItem)}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, id: e.target.value }))
                }
                placeholder='codex'
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-name'>{t('Display Name')}</Label>
              <Input
                id='rg-name'
                value={formState.display_name}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, display_name: e.target.value }))
                }
                placeholder='Codex Route'
              />
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='rg-desc'>{t('Description')}</Label>
            <Input
              id='rg-desc'
              value={formState.description}
              onChange={(e) =>
                setFormState((s) => ({ ...s, description: e.target.value }))
              }
              placeholder={t('Optional short description for users')}
            />
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-ratio'>{t('Base Ratio (0 allowed)')}</Label>
              <Input
                id='rg-ratio'
                type='number'
                min='0'
                step='0.01'
                value={formState.base_ratio}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, base_ratio: e.target.value }))
                }
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label>{t('Visibility')}</Label>
              <Select
                value={formState.visibility}
                onValueChange={(value) =>
                  setFormState((s) => ({
                    ...s,
                    visibility:
                      value === 'private' ? 'private' : ('public' as const),
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='public'>
                    {t('Public (available by default unless whitelisted)')}
                  </SelectItem>
                  <SelectItem value='private'>
                    {t(
                      'Private (requires User Group, Grant, or Subscription)'
                    )}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className='grid gap-3 sm:grid-cols-3'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-rl-max'>{t('Max Requests / Window')}</Label>
              <Input
                id='rg-rl-max'
                type='number'
                min='0'
                value={formState.rate_limit_max}
                onChange={(e) =>
                  setFormState((s) => ({
                    ...s,
                    rate_limit_max: e.target.value,
                  }))
                }
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-rl-success'>{t('Success Threshold')}</Label>
              <Input
                id='rg-rl-success'
                type='number'
                min='0'
                value={formState.rate_limit_success}
                onChange={(e) =>
                  setFormState((s) => ({
                    ...s,
                    rate_limit_success: e.target.value,
                  }))
                }
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='rg-sort'>{t('Sort Order')}</Label>
              <Input
                id='rg-sort'
                type='number'
                value={formState.sort_order}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, sort_order: e.target.value }))
                }
              />
            </div>
          </div>

          <label className='flex items-center justify-between rounded-lg border p-3'>
            <div className='flex flex-col'>
              <span className='text-sm font-medium'>
                {t('Include in Auto Routing Pool')}
              </span>
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Allow Auto tokens to select this route group according to priority order.'
                )}
              </span>
            </div>
            <Switch
              checked={formState.auto_enabled}
              onCheckedChange={(checked) =>
                setFormState((s) => ({ ...s, auto_enabled: checked }))
              }
            />
          </label>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null)
            setDeleteRefs(null)
          }
        }}
        destructive
        title={t('Delete Route Group: {{id}}', { id: deleteTarget?.id ?? '' })}
        desc={
          activeRefTotal > 0
            ? t(
                'Cannot delete while active references exist (User Groups: {{ug}}, Channels: {{ch}}, Keys: {{tk}}, Plans: {{pl}}, Active Subscriptions: {{sub}}, Direct Grants: {{gr}}). Archive it instead or remove those bindings first.',
                {
                  ug: deleteRefs?.user_groups ?? 0,
                  ch: deleteRefs?.channels ?? 0,
                  tk: deleteRefs?.tokens ?? 0,
                  pl: deleteRefs?.plans ?? 0,
                  sub: deleteRefs?.active_subscriptions ?? 0,
                  gr: deleteRefs?.grants ?? 0,
                }
              )
            : t(
                'Are you sure you want to permanently delete this route group?'
              )
        }
        confirmText={t('Delete')}
        disabled={activeRefTotal > 0}
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />

      <RouteGrantsDrawer
        routeGroup={grantsTarget}
        canEdit={isRoot}
        onClose={() => setGrantsTarget(null)}
      />
    </GroupsLayout>
  )
}
