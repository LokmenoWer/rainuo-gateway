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
import { useMutation } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  Edit3,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { GroupBadge, GroupMultiplierBadge } from '@/components/group-badge'
import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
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
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  createUserGroup,
  deleteUserGroup,
  extractConflictData,
  fetchUserGroupReferences,
  updateUserGroup,
  updateUserGroupStatus,
} from './api'
import { GroupsLayout } from './groups-layout'
import {
  useInvalidateGroupsQueries,
  useRouteGroupOptions,
  useUserGroupsQuery,
} from './hooks'
import type {
  UserGroupItem,
  UserGroupReferenceReport,
  UserGroupRoutePolicy,
} from './types'

let overrideRowSeq = 0
function nextOverrideRowId(): string {
  overrideRowSeq += 1
  return `override-row-${overrideRowSeq}`
}

type OverrideRow = {
  rowId: string
  routeGroupId: string
  ratio: string
}

type UserGroupFormState = {
  id: string
  display_name: string
  description: string
  default_route_group_id: string
  route_policy: UserGroupRoutePolicy
  allowed_route_groups: string[]
  overrides: OverrideRow[]
  topup_ratio: string
  allow_auto_route: boolean
  sort_order: string
}

const emptyUserGroupForm: UserGroupFormState = {
  id: '',
  display_name: '',
  description: '',
  default_route_group_id: 'default',
  route_policy: 'public_plus_extra',
  allowed_route_groups: [],
  overrides: [],
  topup_ratio: '1',
  allow_auto_route: true,
  sort_order: '0',
}

export function UserGroupsPage() {
  const { t } = useTranslation()
  const authUser = useAuthStore((s) => s.auth.user)
  const isRoot = (authUser?.role ?? 0) >= ROLE.SUPER_ADMIN
  const invalidateGroups = useInvalidateGroupsQueries()

  const { data, isLoading, error, refetch } = useUserGroupsQuery()
  const { options: routeGroupOptions } = useRouteGroupOptions({
    includeArchived: false,
  })

  const [search, setSearch] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<UserGroupItem | null>(null)
  const [formState, setFormState] =
    useState<UserGroupFormState>(emptyUserGroupForm)

  const [deleteTarget, setDeleteTarget] = useState<UserGroupItem | null>(null)
  const [deleteRefs, setDeleteRefs] = useState<UserGroupReferenceReport | null>(
    null
  )

  const saveMutation = useMutation({
    mutationFn: async (params: {
      isEdit: boolean
      id: string
      state: UserGroupFormState
    }) => {
      const overrideMap: Record<string, number> = {}
      for (const row of params.state.overrides) {
        const rg = row.routeGroupId.trim()
        if (!rg) continue
        const ratio = Number(row.ratio)
        if (!Number.isNaN(ratio) && ratio >= 0) {
          overrideMap[rg] = ratio
        }
      }
      const payload = {
        id: params.state.id.trim(),
        display_name: params.state.display_name.trim(),
        description: params.state.description.trim(),
        default_route_group_id: params.state.default_route_group_id.trim(),
        route_policy: params.state.route_policy,
        allowed_route_groups: params.state.allowed_route_groups,
        route_ratio_overrides: overrideMap,
        topup_ratio: Number(params.state.topup_ratio ?? 1),
        allow_auto_route: params.state.allow_auto_route,
        sort_order: Number(params.state.sort_order || 0),
      }
      if (params.isEdit) {
        return updateUserGroup(params.id, payload)
      }
      return createUserGroup(payload)
    },
    onSuccess: () => {
      toast.success(
        editingItem ? t('User group updated') : t('User group created')
      )
      setFormOpen(false)
      setEditingItem(null)
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'archived' }) =>
      updateUserGroupStatus(id, status),
    onSuccess: () => {
      toast.success(t('User group status updated'))
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteUserGroup(id),
    onSuccess: () => {
      toast.success(t('User group deleted'))
      setDeleteTarget(null)
      setDeleteRefs(null)
      invalidateGroups()
    },
    onError: (err) => {
      const refs = extractConflictData<UserGroupReferenceReport>(err)
      if (refs) setDeleteRefs(refs)
      handleServerError(err)
    },
  })

  const filteredItems = useMemo(() => {
    const list = data ?? []
    const q = search.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.display_name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    )
  }, [data, search])

  const openCreate = () => {
    setEditingItem(null)
    setFormState(emptyUserGroupForm)
    setFormOpen(true)
  }

  const openEdit = (item: UserGroupItem) => {
    setEditingItem(item)
    const overrides: OverrideRow[] = Object.entries(
      item.route_ratio_overrides ?? {}
    ).map(([routeGroupId, ratio]) => ({
      rowId: nextOverrideRowId(),
      routeGroupId,
      ratio: String(ratio),
    }))
    setFormState({
      id: item.id,
      display_name: item.display_name,
      description: item.description,
      default_route_group_id: item.default_route_group_id || 'default',
      route_policy: item.route_policy || 'public_plus_extra',
      allowed_route_groups: item.allowed_route_groups ?? [],
      overrides,
      topup_ratio: String(item.topup_ratio ?? 1),
      allow_auto_route: item.allow_auto_route,
      sort_order: String(item.sort_order ?? 0),
    })
    setFormOpen(true)
  }

  const openDelete = async (item: UserGroupItem) => {
    setDeleteTarget(item)
    setDeleteRefs(null)
    try {
      const refs = await fetchUserGroupReferences(item.id)
      setDeleteRefs(refs)
    } catch {
      // Backend delete handler still validates references.
    }
  }

  const submitForm = () => {
    if (!formState.id.trim()) {
      toast.error(t('User group ID is required'))
      return
    }
    if (!formState.default_route_group_id.trim()) {
      toast.error(t('Default route group is required'))
      return
    }
    const topupNum = Number(formState.topup_ratio)
    if (Number.isNaN(topupNum) || topupNum < 0) {
      toast.error(t('Topup ratio must be 0 or greater'))
      return
    }
    saveMutation.mutate({
      isEdit: Boolean(editingItem),
      id: editingItem?.id ?? formState.id.trim(),
      state: formState,
    })
  }

  const multiSelectOptions = useMemo(
    () =>
      routeGroupOptions.map((o) => {
        let hint: string | undefined
        if (o.visibility === 'private') {
          hint = t('Private')
        } else if (o.visibility === 'public') {
          hint = t('Public')
        }
        return {
          value: o.value,
          label: o.label,
          hint,
        }
      }),
    [routeGroupOptions, t]
  )

  const refCount = deleteRefs
    ? deleteRefs.users + deleteRefs.invite_codes + deleteRefs.agent_profiles
    : 0

  return (
    <GroupsLayout
      activeTab='users'
      actions={
        isRoot ? (
          <Button type='button' onClick={openCreate}>
            <Plus className='mr-1.5 h-4 w-4' />
            {t('New User Group')}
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
              placeholder={t('Search user groups...')}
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
                title={t('Failed to load user groups')}
                onRetry={() => void refetch()}
              />
            )
          }
          if (filteredItems.length === 0) {
            return (
              <EmptyState
                title={t('No user groups found')}
                description={t(
                  'Create a user group tier to control default routing, allowed route pools, and ratio overrides.'
                )}
              />
            )
          }
          return (
            <div className='rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('User Group')}</TableHead>
                  <TableHead>{t('Default Route')}</TableHead>
                  <TableHead>{t('Route Policy')}</TableHead>
                  <TableHead>{t('Topup Ratio')}</TableHead>
                  <TableHead>{t('Auto Routing')}</TableHead>
                  <TableHead>{t('Bindings')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className='flex flex-col gap-1'>
                        <div className='flex items-center gap-2'>
                          <span className='font-medium'>
                            {item.display_name || item.id}
                          </span>
                          <span className='text-muted-foreground font-mono text-xs'>
                            {item.id}
                          </span>
                        </div>
                        {item.description ? (
                          <span className='text-muted-foreground text-xs'>
                            {item.description}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <GroupBadge group={item.default_route_group_id} />
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col gap-1'>
                        <Badge variant='outline' className='w-fit'>
                          {item.route_policy === 'whitelist_only'
                            ? t('Whitelist Only')
                            : t('All Public + Extra')}
                        </Badge>
                        {item.allowed_route_groups.length > 0 ? (
                          <span className='text-muted-foreground text-xs'>
                            +{item.allowed_route_groups.join(', ')}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <GroupMultiplierBadge ratio={item.topup_ratio ?? 1} />
                    </TableCell>
                    <TableCell>
                      {item.allow_auto_route ? (
                        <StatusBadge
                          variant='success'
                          label={t('Allowed')}
                          copyable={false}
                        />
                      ) : (
                        <StatusBadge
                          variant='neutral'
                          label={t('Disabled')}
                          copyable={false}
                        />
                      )}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {t(
                        '{{users}} users · {{invites}} invites · {{agents}} agents',
                        {
                          users: item.user_count,
                          invites: item.invite_code_count,
                          agents: item.agent_default_count,
                        }
                      )}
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
                      {isRoot ? (
                        <div className='flex justify-end gap-1'>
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
                        </div>
                      ) : null}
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
        contentClassName='sm:max-w-2xl'
        title={
          editingItem
            ? t('Edit User Group: {{id}}', { id: editingItem.id })
            : t('Create User Group')
        }
        description={t(
          'Define a user account tier, its default route, route access policy, and optional per-route billing ratio overrides.'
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
              <Label htmlFor='ug-id'>{t('User Group ID')}</Label>
              <Input
                id='ug-id'
                value={formState.id}
                disabled={Boolean(editingItem)}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, id: e.target.value }))
                }
                placeholder='vip-tier'
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='ug-name'>{t('Display Name')}</Label>
              <Input
                id='ug-name'
                value={formState.display_name}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, display_name: e.target.value }))
                }
                placeholder='VIP Tier'
              />
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='ug-desc'>{t('Description')}</Label>
            <Input
              id='ug-desc'
              value={formState.description}
              onChange={(e) =>
                setFormState((s) => ({ ...s, description: e.target.value }))
              }
            />
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <Label>{t('Default Route Group')}</Label>
              <Select
                value={formState.default_route_group_id}
                onValueChange={(value) => {
                  if (value) {
                    setFormState((s) => ({
                      ...s,
                      default_route_group_id: value,
                    }))
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {routeGroupOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label>{t('Route Access Policy')}</Label>
              <Select
                value={formState.route_policy}
                onValueChange={(value) =>
                  setFormState((s) => ({
                    ...s,
                    route_policy:
                      value === 'whitelist_only'
                        ? 'whitelist_only'
                        : 'public_plus_extra',
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='public_plus_extra'>
                    {t('All Public Routes + Extra Allowed')}
                  </SelectItem>
                  <SelectItem value='whitelist_only'>
                    {t('Whitelist Only (Default + Selected)')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label>
              {formState.route_policy === 'whitelist_only'
                ? t('Allowed Route Groups')
                : t('Extra Private Route Groups')}
            </Label>
            <MultiSelect
              options={multiSelectOptions}
              selected={formState.allowed_route_groups}
              onChange={(vals) =>
                setFormState((s) => ({ ...s, allowed_route_groups: vals }))
              }
              placeholder={t('Select route groups...')}
            />
          </div>

          <div className='flex flex-col gap-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between'>
              <Label>{t('Per-Route Ratio Overrides (Optional)')}</Label>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() =>
                  setFormState((s) => ({
                    ...s,
                    overrides: [
                      ...s.overrides,
                      {
                        rowId: nextOverrideRowId(),
                        routeGroupId: routeGroupOptions[0]?.value ?? 'default',
                        ratio: '1',
                      },
                    ],
                  }))
                }
              >
                <Plus className='mr-1 h-3.5 w-3.5' />
                {t('Add Override')}
              </Button>
            </div>
            {formState.overrides.length === 0 ? (
              <span className='text-muted-foreground text-xs'>
                {t(
                  'No overrides configured. Base ratios from each Route Group apply.'
                )}
              </span>
            ) : (
              <div className='flex flex-col gap-2'>
                {formState.overrides.map((ov) => (
                  <div key={ov.rowId} className='flex items-center gap-2'>
                    <Select
                      value={ov.routeGroupId}
                      onValueChange={(value) => {
                        if (!value) return
                        setFormState((s) => ({
                          ...s,
                          overrides: s.overrides.map((row) =>
                            row.rowId === ov.rowId
                              ? { ...row, routeGroupId: value }
                              : row
                          ),
                        }))
                      }}
                    >
                      <SelectTrigger className='flex-1'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {routeGroupOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      type='number'
                      min='0'
                      step='0.01'
                      className='w-28'
                      value={ov.ratio}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          overrides: s.overrides.map((row) =>
                            row.rowId === ov.rowId
                              ? { ...row, ratio: e.target.value }
                              : row
                          ),
                        }))
                      }
                    />
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      onClick={() =>
                        setFormState((s) => ({
                          ...s,
                          overrides: s.overrides.filter(
                            (row) => row.rowId !== ov.rowId
                          ),
                        }))
                      }
                    >
                      <X className='h-4 w-4' />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='ug-topup'>{t('Topup Ratio')}</Label>
              <Input
                id='ug-topup'
                type='number'
                min='0'
                step='0.01'
                value={formState.topup_ratio}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, topup_ratio: e.target.value }))
                }
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='ug-sort'>{t('Sort Order')}</Label>
              <Input
                id='ug-sort'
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
                {t('Allow Auto Routing')}
              </span>
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Permit API keys created by users in this tier to use the Auto routing group.'
                )}
              </span>
            </div>
            <Switch
              checked={formState.allow_auto_route}
              onCheckedChange={(checked) =>
                setFormState((s) => ({ ...s, allow_auto_route: checked }))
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
        title={t('Delete User Group: {{id}}', { id: deleteTarget?.id ?? '' })}
        desc={
          refCount > 0
            ? t(
                'Cannot delete while active references exist (Users: {{users}}, Invite Codes: {{invites}}, Agent Profiles: {{agents}}). Transfer members away first or archive it.',
                {
                  users: deleteRefs?.users ?? 0,
                  invites: deleteRefs?.invite_codes ?? 0,
                  agents: deleteRefs?.agent_profiles ?? 0,
                }
              )
            : t('Are you sure you want to permanently delete this user group?')
        }
        confirmText={t('Delete')}
        disabled={refCount > 0}
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </GroupsLayout>
  )
}
