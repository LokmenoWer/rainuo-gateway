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
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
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
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { fetchUserDirectRouteGrants, replaceUserDirectRouteGrants } from './api'
import {
  groupsQueryKeys,
  useInvalidateGroupsQueries,
  useRouteGroupOptions,
} from './hooks'

let grantRowSeq = 0
function nextGrantRowId(): string {
  grantRowSeq += 1
  return `grant-row-${grantRowSeq}`
}

type GrantDraftRow = {
  rowId: string
  route_group_id: string
  expiresLocal: string
  note: string
}

function toLocalDatetime(ts: number): string {
  if (!ts || ts <= 0) return ''
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function parseLocalDatetime(val: string): number {
  if (!val.trim()) return 0
  const parsed = Date.parse(val)
  return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000)
}

type UserRouteGrantsDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: { id: number; username: string } | null
}

export function UserRouteGrantsDrawer(props: UserRouteGrantsDrawerProps) {
  const { t } = useTranslation()
  const authUser = useAuthStore((s) => s.auth.user)
  const isRoot = (authUser?.role ?? 0) >= ROLE.SUPER_ADMIN
  const invalidateGroups = useInvalidateGroupsQueries()

  const userId = props.user?.id ?? 0
  const { options: routeOptions } = useRouteGroupOptions({
    includeArchived: false,
    enabled: props.open,
  })

  const grantsQuery = useQuery({
    queryKey: groupsQueryKeys.userDirectGrants(userId),
    queryFn: () => fetchUserDirectRouteGrants(userId),
    enabled: props.open && userId > 0,
  })

  const [rows, setRows] = useState<GrantDraftRow[]>([])

  useEffect(() => {
    if (!grantsQuery.data) return
    setRows(
      grantsQuery.data.map((item) => ({
        rowId: nextGrantRowId(),
        route_group_id: item.route_group_id,
        expiresLocal: toLocalDatetime(item.expires_at),
        note: item.note || '',
      }))
    )
  }, [grantsQuery.data])

  const saveMutation = useMutation({
    mutationFn: () =>
      replaceUserDirectRouteGrants({
        userId,
        grants: rows
          .filter((r) => r.route_group_id.trim())
          .map((r) => ({
            route_group_id: r.route_group_id.trim(),
            expires_at: parseLocalDatetime(r.expiresLocal),
            note: r.note.trim(),
          })),
      }),
    onSuccess: () => {
      toast.success(t('Direct route grants updated'))
      invalidateGroups()
      props.onOpenChange(false)
    },
    onError: (err) => handleServerError(err),
  })

  const addGrantRow = () => {
    const used = new Set(rows.map((r) => r.route_group_id))
    const nextRoute =
      routeOptions.find((o) => !used.has(o.value))?.value ??
      routeOptions[0]?.value ??
      ''
    if (!nextRoute) return
    setRows((prev) => [
      ...prev,
      {
        rowId: nextGrantRowId(),
        route_group_id: nextRoute,
        expiresLocal: '',
        note: '',
      },
    ])
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-xl')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {t('Direct Route Grants')} — {props.user?.username ?? ''}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Direct grants override route visibility independently of user group or subscriptions.'
            )}
          </SheetDescription>
        </SheetHeader>

        <div className={sideDrawerFormClassName('gap-4')}>
          <div className='flex items-center justify-between'>
            <Label>{t('Granted Route Groups')}</Label>
            {isRoot ? (
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={addGrantRow}
              >
                <Plus className='mr-1 h-3.5 w-3.5' />
                {t('Add Grant')}
              </Button>
            ) : null}
          </div>

          {(() => {
            if (grantsQuery.isLoading) return <LoadingState />
            if (grantsQuery.error) {
              return (
                <ErrorState
                  title={t('Failed to load user route grants')}
                  onRetry={() => void grantsQuery.refetch()}
                />
              )
            }
            if (rows.length === 0) {
              return (
                <EmptyState
                  title={t('No direct route grants')}
                  description={t(
                    'This account currently relies only on User Group and active Subscriptions.'
                  )}
                />
              )
            }
            return (
              <div className='flex flex-col gap-3'>
                {rows.map((row) => (
                  <div
                    key={row.rowId}
                    className='flex flex-col gap-2 rounded-lg border p-3'
                  >
                    <div className='flex items-center gap-2'>
                      <Select
                        value={row.route_group_id}
                        disabled={!isRoot}
                        onValueChange={(value) => {
                          if (!value) return
                          setRows((prev) =>
                            prev.map((item) =>
                              item.rowId === row.rowId
                                ? { ...item, route_group_id: value }
                                : item
                            )
                          )
                        }}
                      >
                        <SelectTrigger className='flex-1'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {routeOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {isRoot ? (
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          onClick={() =>
                            setRows((prev) =>
                              prev.filter((item) => item.rowId !== row.rowId)
                            )
                          }
                        >
                          <Trash2 className='text-destructive h-4 w-4' />
                        </Button>
                      ) : null}
                    </div>
                    <div className='grid gap-2 sm:grid-cols-2'>
                      <div className='flex flex-col gap-1'>
                        <Label className='text-xs'>
                          {t('Expires at (empty = permanent)')}
                        </Label>
                        <Input
                          type='datetime-local'
                          disabled={!isRoot}
                          value={row.expiresLocal}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((item) =>
                                item.rowId === row.rowId
                                  ? { ...item, expiresLocal: e.target.value }
                                  : item
                              )
                            )
                          }
                        />
                      </div>
                      <div className='flex flex-col gap-1'>
                        <Label className='text-xs'>{t('Note')}</Label>
                        <Input
                          disabled={!isRoot}
                          value={row.note}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((item) =>
                                item.rowId === row.rowId
                                  ? { ...item, note: e.target.value }
                                  : item
                              )
                            )
                          }
                          placeholder={t('Optional note')}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          })()}
        </div>

        <div className={sideDrawerFooterClassName()}>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          {isRoot ? (
            <Button
              type='button'
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? t('Saving...') : t('Save Grants')}
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}
