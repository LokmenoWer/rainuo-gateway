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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarPlus, RotateCcw, Search, ShieldOff } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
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
import { groupsQueryKeys } from '@/features/groups/hooks'
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  extendAdminUserSubscription,
  getAdminAllUserSubscriptions,
  invalidateUserSubscription,
  resetAdminUserSubscriptionWindows,
} from '../api'
import type { AdminUserSubscriptionItem } from '../types'
import { WindowProgressList } from './window-progress-list'

const subscriptionListQueryKey = ['admin-all-user-subscriptions'] as const
const pageSize = 20

export function AdminUserSubscriptionsTab({
  routeGroupId,
}: {
  routeGroupId?: string
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const intlLocale = toIntlLocale(i18n.language)

  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState(
    routeGroupId ? 'active' : 'all'
  )
  const [page, setPage] = useState(1)

  const [extendTarget, setExtendTarget] =
    useState<AdminUserSubscriptionItem | null>(null)
  const [extendUnit, setExtendUnit] = useState('day')
  const [extendValue, setExtendValue] = useState('7')

  const [resetTarget, setResetTarget] =
    useState<AdminUserSubscriptionItem | null>(null)
  const [advanceResetTime, setAdvanceResetTime] = useState(false)

  const [invalidateTarget, setInvalidateTarget] =
    useState<AdminUserSubscriptionItem | null>(null)

  const listQuery = useQuery({
    queryKey: [
      ...subscriptionListQueryKey,
      routeGroupId,
      keyword,
      statusFilter,
      page,
    ],
    queryFn: async () =>
      requireServerSuccess(
        await getAdminAllUserSubscriptions({
          keyword: keyword.trim(),
          route_group_id: routeGroupId,
          status: statusFilter === 'all' ? '' : statusFilter,
          p: page,
          page_size: pageSize,
        })
      ),
  })

  const extendMutation = useMutation({
    mutationFn: async () => {
      if (!extendTarget) return
      return requireServerSuccess(
        await extendAdminUserSubscription(extendTarget.subscription.id, {
          duration_unit: extendUnit,
          duration_value: Math.max(1, Number(extendValue) || 1),
        })
      )
    },
    onSuccess: () => {
      toast.success(t('Subscription extended'))
      setExtendTarget(null)
      void listQuery.refetch()
    },
    onError: (err) => handleServerError(err),
  })

  const resetMutation = useMutation({
    mutationFn: async () => {
      if (!resetTarget) return
      return requireServerSuccess(
        await resetAdminUserSubscriptionWindows(resetTarget.subscription.id, {
          advance_reset_time: advanceResetTime,
        })
      )
    },
    onSuccess: () => {
      toast.success(t('Subscription windows reset'))
      setResetTarget(null)
      void listQuery.refetch()
    },
    onError: (err) => handleServerError(err),
  })

  const invalidateMutation = useMutation({
    mutationFn: async (subId: number) =>
      requireServerSuccess(await invalidateUserSubscription(subId)),
    onSuccess: () => {
      toast.success(t('Subscription invalidated'))
      setInvalidateTarget(null)
      void queryClient.invalidateQueries({ queryKey: subscriptionListQueryKey })
      void queryClient.invalidateQueries({
        queryKey: groupsQueryKeys.routeGroups(),
      })
    },
    onError: (err) => handleServerError(err),
  })

  const items = listQuery.data?.data?.items ?? []
  const total = listQuery.data?.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  if (listQuery.isSuccess && !listQuery.isFetching && page > totalPages) {
    setPage(totalPages)
  }

  const formatTime = (ts: number) =>
    ts > 0
      ? new Intl.DateTimeFormat(intlLocale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(ts * 1000))
      : '-'

  return (
    <div className='flex flex-col gap-4'>
      {routeGroupId ? (
        <div className='flex flex-wrap items-center gap-2 text-sm'>
          <span>
            {t('Route Group')}: {routeGroupId}
          </span>
          <Link
            to='/subscriptions'
            search={{ tab: 'user-subscriptions' }}
            className='text-primary underline-offset-4 hover:underline'
          >
            {t('Clear Route Group Filter')}
          </Link>
        </div>
      ) : null}
      <div className='flex flex-wrap items-center gap-3'>
        <div className='relative w-full max-w-sm'>
          <Search className='text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4' />
          <Input
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value)
              setPage(1)
            }}
            placeholder={t('Search username or email...')}
            className='pl-8'
          />
        </div>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value || 'all')
            setPage(1)
          }}
        >
          <SelectTrigger className='w-40'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>{t('All Statuses')}</SelectItem>
            <SelectItem value='active'>{t('Active')}</SelectItem>
            <SelectItem value='expired'>{t('Expired')}</SelectItem>
            <SelectItem value='cancelled'>{t('Cancelled')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {(() => {
        if (listQuery.isLoading) return <LoadingState />
        if (listQuery.error) {
          return (
            <ErrorState
              title={t('Failed to load user subscriptions')}
              onRetry={() => void listQuery.refetch()}
            />
          )
        }
        if (items.length === 0) {
          return (
            <EmptyState
              title={t('No subscriptions found')}
              description={t(
                'No user subscriptions match the current filters.'
              )}
            />
          )
        }
        return (
          <div className='overflow-hidden rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('User')}</TableHead>
                  <TableHead>{t('Plan')}</TableHead>
                  <TableHead>{t('Validity')}</TableHead>
                  <TableHead className='min-w-64'>
                    {t('Scope & Quota Progress')}
                  </TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const sub = item.subscription
                  let variant: 'success' | 'warning' | 'neutral' = 'neutral'
                  if (sub.status === 'active') {
                    variant = 'success'
                  } else if (sub.status === 'expired') {
                    variant = 'warning'
                  }
                  return (
                    <TableRow key={sub.id}>
                      <TableCell>
                        <div className='flex flex-col'>
                          <span className='font-medium'>
                            {item.username || `#${sub.user_id}`}
                          </span>
                          {item.user_email ? (
                            <span className='text-muted-foreground text-xs'>
                              {item.user_email}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col'>
                          <span className='font-medium'>
                            {item.plan_title || `#${sub.plan_id}`}
                          </span>
                          <span className='text-muted-foreground text-xs'>
                            #{sub.id} · {sub.source || 'order'}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className='text-xs'>
                        <div>{formatTime(sub.start_time)}</div>
                        <div className='text-muted-foreground'>
                          → {formatTime(sub.end_time)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <WindowProgressList
                          amountTotal={sub.amount_total}
                          amountUsed={sub.amount_used}
                          scopeType={sub.scope_type}
                          routeGroups={sub.route_groups}
                          allowedModels={sub.allowed_models}
                          exhaustedPolicy={sub.exhausted_policy}
                          windows={sub.windows}
                        />
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          variant={variant}
                          label={t(sub.status)}
                          copyable={false}
                        />
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex justify-end gap-1'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            title={t('Extend Validity')}
                            onClick={() => setExtendTarget(item)}
                          >
                            <CalendarPlus className='h-4 w-4' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            title={t('Reset Quotas')}
                            onClick={() => setResetTarget(item)}
                          >
                            <RotateCcw className='h-4 w-4' />
                          </Button>
                          {sub.status === 'active' ? (
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon-sm'
                              title={t('Invalidate')}
                              onClick={() => setInvalidateTarget(item)}
                            >
                              <ShieldOff className='text-destructive h-4 w-4' />
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )
      })()}

      {totalPages > 1 ? (
        <div className='flex items-center justify-end gap-2 text-sm'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground text-xs'>
            {page} / {totalPages}
          </span>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            {t('Next')}
          </Button>
        </div>
      ) : null}

      <Dialog
        open={Boolean(extendTarget)}
        onOpenChange={(open) => {
          if (!open) setExtendTarget(null)
        }}
        title={t('Extend Subscription')}
        description={
          extendTarget
            ? `${extendTarget.username} — ${extendTarget.plan_title}`
            : ''
        }
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setExtendTarget(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={extendMutation.isPending}
              onClick={() => extendMutation.mutate()}
            >
              {extendMutation.isPending ? t('Saving...') : t('Extend')}
            </Button>
          </>
        }
      >
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='flex flex-col gap-1.5'>
            <Label>{t('Duration Unit')}</Label>
            <Select
              value={extendUnit}
              onValueChange={(v) => setExtendUnit(v || 'day')}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='hour'>{t('Hours')}</SelectItem>
                <SelectItem value='day'>{t('Days')}</SelectItem>
                <SelectItem value='month'>{t('Months')}</SelectItem>
                <SelectItem value='year'>{t('Years')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='extend-val'>{t('Amount')}</Label>
            <Input
              id='extend-val'
              type='number'
              min='1'
              value={extendValue}
              onChange={(e) => setExtendValue(e.target.value)}
            />
          </div>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null)
        }}
        title={t('Reset Subscription Quotas')}
        description={
          resetTarget
            ? t('Reset cycle usage and all quota windows for {{user}}.', {
                user: resetTarget.username,
              })
            : ''
        }
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setResetTarget(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={resetMutation.isPending}
              onClick={() => resetMutation.mutate()}
            >
              {resetMutation.isPending ? t('Resetting...') : t('Reset Quotas')}
            </Button>
          </>
        }
      >
        <label className='flex items-center justify-between rounded-lg border p-3'>
          <div className='flex flex-col'>
            <span className='text-sm font-medium'>
              {t('Advance next scheduled reset time')}
            </span>
            <span className='text-muted-foreground text-xs'>
              {t(
                'Recompute window reset deadlines starting from now instead of keeping existing cycle boundaries.'
              )}
            </span>
          </div>
          <Switch
            checked={advanceResetTime}
            onCheckedChange={setAdvanceResetTime}
          />
        </label>
      </Dialog>

      <ConfirmDialog
        open={Boolean(invalidateTarget)}
        onOpenChange={(open) => {
          if (!open) setInvalidateTarget(null)
        }}
        destructive
        title={t('Invalidate Subscription')}
        desc={t(
          'Cancel subscription #{{id}} for {{user}}? This ends the entire subscription and removes its remaining quota and route access. Access from other sources remains available.',
          {
            id: invalidateTarget?.subscription.id ?? 0,
            user:
              invalidateTarget?.username ||
              `#${invalidateTarget?.subscription.user_id ?? ''}`,
          }
        )}
        confirmText={t('Invalidate')}
        isLoading={invalidateMutation.isPending}
        handleConfirm={() => {
          if (invalidateTarget) {
            invalidateMutation.mutate(invalidateTarget.subscription.id)
          }
        }}
      />
    </div>
  )
}
