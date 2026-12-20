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
import {
  AlertTriangle,
  Gauge,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Wallet,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  formatQuota,
  formatTimestampToDate,
  getEditableQuotaStep,
  parseQuotaFromDollars,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { createQuotaAllocation, listQuotaAllocations } from '../api'
import {
  AFFILIATE_PERM,
  DEFAULT_AFFILIATE_PAGE_SIZE,
  generateIdempotencyKey,
  hasAffiliatePermission,
  parseStrictNonNegativeInt,
  QUOTA_ALLOCATION_POOL,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  CreateQuotaAllocationRequest,
  QuotaAllocationDTO,
  QuotaAllocationPool,
} from '../types'
import { AffiliatePaginationBar } from './pagination-bar'

interface AllocationsTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
  onChanged: () => void
}

export function AllocationsTab({
  overview,
  agentId,
  onChanged,
}: AllocationsTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const canWrite = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.ALLOCATIONS_WRITE
  )

  const [poolFilter, setPoolFilter] = useState<string>('all')
  const [targetUserInput, setTargetUserInput] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)
  const [dialogOpen, setDialogOpen] = useState(false)

  const parsedTargetFilter = parseStrictNonNegativeInt(targetUserInput)

  const allocationsQuery = useQuery({
    queryKey: [
      'affiliate',
      'allocations',
      agentId ?? 0,
      { poolFilter, parsedTargetFilter, page, pageSize },
    ],
    queryFn: async () => {
      const res = await listQuotaAllocations(
        {
          source_pool: poolFilter === 'all' ? undefined : poolFilter,
          target_user_id:
            parsedTargetFilter != null && parsedTargetFilter > 0
              ? parsedTargetFilter
              : undefined,
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load quota allocations'))
      }
      return res.data
    },
    retry: false,
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({
      queryKey: ['affiliate', 'allocations'],
    })
    onChanged()
  }

  const data = allocationsQuery.data
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const todayUsed = data?.today_allocated_quota ?? 0
  const dailyCap =
    data?.daily_cap ?? overview.agent?.effective_allocation_daily_cap ?? 0
  const singleCap =
    data?.single_cap ?? overview.agent?.effective_allocation_single_cap ?? 0
  const canAllocate =
    data?.can_allocate_quota ??
    Boolean(
      overview.enterprise_quota_allocation_enabled &&
        overview.agent?.can_allocate_quota
    )

  const dailyPct =
    dailyCap > 0 ? Math.min(100, Math.round((todayUsed / dailyCap) * 100)) : 0

  const columns: StaticDataTableColumn<QuotaAllocationDTO>[] = [
    {
      id: 'allocation_no',
      header: t('Allocation No'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <code className='font-mono text-xs font-semibold'>
            {row.allocation_no}
          </code>
          <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
            {formatTimestampToDate(row.created_at)}
          </div>
        </div>
      ),
    },
    {
      id: 'target',
      header: t('Target Member'),
      cell: (row) => (
        <div className='font-mono text-xs'>
          <span className='font-medium'>
            {row.target_username || `#${row.target_user_id}`}
          </span>
          {row.target_username ? (
            <span className='text-muted-foreground ml-1.5 text-[11px]'>
              #{row.target_user_id}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'operator',
      header: t('Operator'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs'>
          {row.operator_username || `#${row.operator_user_id}`}
        </span>
      ),
    },
    {
      id: 'pool',
      header: t('Source Pool'),
      cell: (row) => (
        <Badge
          variant={
            row.source_pool === QUOTA_ALLOCATION_POOL.AFF_QUOTA
              ? 'secondary'
              : 'outline'
          }
          className='rounded-[2px] font-mono text-[10px] uppercase'
        >
          {row.source_pool === QUOTA_ALLOCATION_POOL.AFF_QUOTA
            ? t('Affiliate Rewards')
            : t('Enterprise Wallet')}
        </Badge>
      ),
    },
    {
      id: 'amount',
      header: t('Allocated Quota'),
      cell: (row) => (
        <span className='font-mono text-xs font-semibold tabular-nums'>
          {formatQuota(row.quota_amount)}
        </span>
      ),
    },
    {
      id: 'remark',
      header: t('Remark'),
      cell: (row) => (
        <span className='text-muted-foreground text-xs'>
          {row.remark || '-'}
        </span>
      ),
    },
  ]

  return (
    <div className='space-y-4'>
      {!canAllocate ? (
        <Alert className='rounded-[2px]'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('Quota allocation is currently disabled')}</AlertTitle>
          <AlertDescription>
            {t(
              'Enterprise downline quota distribution is disabled for this workspace or globally by the administrator.'
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Daily Cap Usage Gauge + Summary KPIs */}
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-3'>
        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4 lg:col-span-2'>
          <div className='flex items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <Gauge className='size-4 shrink-0' aria-hidden='true' />
              <span className='lyber-eyebrow'>
                {t('Daily Allocation Cap Usage (UTC)')}
              </span>
            </div>
            <span className='font-mono text-xs font-semibold tabular-nums'>
              {dailyCap > 0
                ? `${formatQuota(todayUsed)} / ${formatQuota(dailyCap)} (${dailyPct}%)`
                : `${formatQuota(todayUsed)} / ${t('Unlimited')}`}
            </span>
          </div>
          <div
            role='progressbar'
            aria-valuenow={dailyCap > 0 ? dailyPct : 0}
            aria-valuemin={0}
            aria-valuemax={100}
            className='border-border bg-muted/40 mt-3 h-2.5 w-full overflow-hidden rounded-[2px] border'
          >
            <div
              className={cn(
                'h-full transition-all',
                dailyPct >= 90
                  ? 'bg-destructive'
                  : 'bg-[var(--lyber-accent,#ffd700)]'
              )}
              style={{ width: `${dailyCap > 0 ? dailyPct : 0}%` }}
            />
          </div>
          <div className='text-muted-foreground mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums'>
            <span>
              {t('Single Cap: {{cap}}', {
                cap: singleCap > 0 ? formatQuota(singleCap) : t('Unlimited'),
              })}
            </span>
            <span>
              {t('Total Allocated (Filtered): {{total}}', {
                total: formatQuota(data?.total_allocated_quota ?? 0),
              })}
            </span>
          </div>
        </div>

        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Available Source Pools')}</span>
            <Wallet
              className='text-muted-foreground size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='mt-2.5 space-y-1.5 font-mono text-xs tabular-nums'>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground'>
                {t('Enterprise Wallet')}:
              </span>
              <span className='font-semibold'>
                {formatQuota(overview.wallet_quota ?? 0)}
              </span>
            </div>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground'>
                {t('Affiliate Rewards')}:
              </span>
              <span className='font-semibold'>
                {formatQuota(overview.aff_quota)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <Select
            items={[
              { value: 'all', label: t('All Source Pools') },
              {
                value: QUOTA_ALLOCATION_POOL.WALLET,
                label: t('Enterprise Wallet'),
              },
              {
                value: QUOTA_ALLOCATION_POOL.AFF_QUOTA,
                label: t('Affiliate Rewards'),
              },
            ]}
            value={poolFilter}
            onValueChange={(value) => {
              if (value) {
                setPoolFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-44 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Source Pools')}</SelectItem>
                <SelectItem value={QUOTA_ALLOCATION_POOL.WALLET}>
                  {t('Enterprise Wallet')}
                </SelectItem>
                <SelectItem value={QUOTA_ALLOCATION_POOL.AFF_QUOTA}>
                  {t('Affiliate Rewards')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Input
            value={targetUserInput}
            onChange={(e) => {
              setTargetUserInput(e.target.value)
              setPage(1)
            }}
            placeholder={t('Filter Target User ID')}
            className='h-8 w-44 rounded-[2px] font-mono text-xs'
          />
        </div>

        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void allocationsQuery.refetch()}
            disabled={allocationsQuery.isFetching}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                allocationsQuery.isFetching && 'animate-spin'
              )}
              aria-hidden='true'
            />
            {t('Refresh')}
          </Button>
          {canWrite ? (
            <Button
              type='button'
              size='sm'
              disabled={!canAllocate}
              onClick={() => setDialogOpen(true)}
            >
              <Plus className='size-3.5' aria-hidden='true' />
              {t('Allocate Quota')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Audit Ledger Table */}
      {allocationsQuery.isLoading ? (
        <div className='space-y-2'>
          <Skeleton className='h-12 w-full rounded-[2px]' />
          <Skeleton className='h-12 w-full rounded-[2px]' />
        </div>
      ) : null}

      {allocationsQuery.isError ? (
        <ErrorState
          title={t('Failed to load quota allocations')}
          description={
            allocationsQuery.error instanceof Error
              ? allocationsQuery.error.message
              : undefined
          }
          onRetry={() => void allocationsQuery.refetch()}
        />
      ) : null}

      {!allocationsQuery.isLoading && !allocationsQuery.isError ? (
        <div className='space-y-3'>
          <StaticDataTable
            columns={columns}
            data={items}
            getRowKey={(row) => row.id}
            className='rounded-[2px]'
            empty={items.length === 0}
            emptyContent={
              <EmptyState
                icon={Send}
                title={t('No quota allocations yet')}
                description={t(
                  'Distribute API quota directly from your enterprise wallet or affiliate rewards to downline customers.'
                )}
              />
            }
          />
          {total > 0 ? (
            <AffiliatePaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next)
                setPage(1)
              }}
              disabled={allocationsQuery.isFetching}
            />
          ) : null}
        </div>
      ) : null}

      <AllocateQuotaDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        overview={overview}
        agentId={agentId}
        singleCap={singleCap}
        dailyCap={dailyCap}
        todayAllocated={todayUsed}
        onSuccess={refreshAll}
      />
    </div>
  )
}

export interface AllocateQuotaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  overview: AffiliateOverviewResponse
  agentId?: number
  presetTargetUserId?: number
  presetTargetLabel?: string
  singleCap?: number
  dailyCap?: number
  todayAllocated?: number
  onSuccess: () => void
}

export function AllocateQuotaDialog({
  open,
  onOpenChange,
  overview,
  agentId,
  presetTargetUserId,
  presetTargetLabel,
  singleCap,
  dailyCap,
  todayAllocated = 0,
  onSuccess,
}: AllocateQuotaDialogProps) {
  const { t } = useTranslation()
  const step = getEditableQuotaStep()

  const effectiveSingleCap =
    singleCap ?? overview.agent?.effective_allocation_single_cap ?? 0
  const effectiveDailyCap =
    dailyCap ?? overview.agent?.effective_allocation_daily_cap ?? 0

  const [targetUserId, setTargetUserId] = useState('')
  const [sourcePool, setSourcePool] = useState<QuotaAllocationPool>(
    QUOTA_ALLOCATION_POOL.WALLET
  )
  const [amountInput, setAmountInput] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [remark, setRemark] = useState('')

  useEffect(() => {
    if (open) {
      setTargetUserId(
        presetTargetUserId && presetTargetUserId > 0
          ? String(presetTargetUserId)
          : ''
      )
      setSourcePool(QUOTA_ALLOCATION_POOL.WALLET)
      setAmountInput('')
      setIdempotencyKey(generateIdempotencyKey('alloc'))
      setRemark('')
    }
  }, [open, presetTargetUserId])

  const selectedBalance =
    sourcePool === QUOTA_ALLOCATION_POOL.AFF_QUOTA
      ? overview.aff_quota
      : (overview.wallet_quota ?? 0)

  const allocateMutation = useMutation({
    mutationFn: async (payload: CreateQuotaAllocationRequest) => {
      const res = await createQuotaAllocation(payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to allocate quota'))
      }
      return res.data
    },
    onSuccess: (created) => {
      toast.success(
        t('Allocated {{amount}} to user #{{target}} ({{order}})', {
          amount: formatQuota(created.quota_amount),
          target: created.target_user_id,
          order: created.allocation_no,
        })
      )
      onOpenChange(false)
      onSuccess()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to allocate quota'))
    },
  })

  const handleSubmit = () => {
    const parsedTarget = parseStrictNonNegativeInt(targetUserId)
    if (parsedTarget == null || parsedTarget <= 0) {
      toast.error(t('Please enter a valid downline user ID'))
      return
    }
    const parsedAmount = Number(amountInput)
    if (!amountInput.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error(t('Please enter a positive quota amount'))
      return
    }
    const quotaUnits = parseQuotaFromDollars(parsedAmount)
    if (quotaUnits <= 0) {
      toast.error(t('Please enter a positive quota amount'))
      return
    }
    if (quotaUnits > selectedBalance) {
      toast.error(t('Insufficient balance in selected source pool'))
      return
    }
    if (effectiveSingleCap > 0 && quotaUnits > effectiveSingleCap) {
      toast.error(
        t('Amount exceeds single allocation cap ({{cap}})', {
          cap: formatQuota(effectiveSingleCap),
        })
      )
      return
    }
    if (
      effectiveDailyCap > 0 &&
      todayAllocated + quotaUnits > effectiveDailyCap
    ) {
      toast.error(
        t('Amount exceeds remaining daily allocation cap ({{remaining}})', {
          remaining: formatQuota(Math.max(0, effectiveDailyCap - todayAllocated)),
        })
      )
      return
    }
    if (
      sourcePool === QUOTA_ALLOCATION_POOL.AFF_QUOTA &&
      !overview.payment_compliance_confirmed
    ) {
      toast.error(
        t(
          'Payment compliance confirmation is required before distributing affiliate rewards'
        )
      )
      return
    }

    allocateMutation.mutate({
      target_user_id: parsedTarget,
      source_pool: sourcePool,
      quota_amount: quotaUnits,
      ...(idempotencyKey.trim()
        ? { idempotency_key: idempotencyKey.trim() }
        : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Allocate Quota to Downline')}
      description={
        presetTargetLabel
          ? t('Transfer API quota directly to {{member}}.', {
              member: presetTargetLabel,
            })
          : t(
              'Distribute API quota from your enterprise wallet or affiliate rewards to an active downline member.'
            )
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={allocateMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={allocateMutation.isPending}
          >
            {allocateMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Confirm Allocation')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='alloc-target-user' className='lyber-eyebrow'>
              {t('Target Downline User ID')} *
            </Label>
            <Input
              id='alloc-target-user'
              type='number'
              min={1}
              step={1}
              value={targetUserId}
              readOnly={Boolean(presetTargetUserId && presetTargetUserId > 0)}
              onChange={(e) => setTargetUserId(e.target.value)}
              placeholder={t('e.g. 42')}
              className='h-9 rounded-[2px] font-mono text-sm tabular-nums'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='alloc-source-pool' className='lyber-eyebrow'>
              {t('Source Pool')}
            </Label>
            <Select
              items={[
                {
                  value: QUOTA_ALLOCATION_POOL.WALLET,
                  label: t('Enterprise Wallet'),
                },
                {
                  value: QUOTA_ALLOCATION_POOL.AFF_QUOTA,
                  label: t('Affiliate Rewards'),
                },
              ]}
              value={sourcePool}
              onValueChange={(value) => {
                if (
                  value === QUOTA_ALLOCATION_POOL.WALLET ||
                  value === QUOTA_ALLOCATION_POOL.AFF_QUOTA
                ) {
                  setSourcePool(value)
                }
              }}
            >
              <SelectTrigger
                id='alloc-source-pool'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={QUOTA_ALLOCATION_POOL.WALLET}>
                    {t('Enterprise Wallet')}
                  </SelectItem>
                  <SelectItem
                    value={QUOTA_ALLOCATION_POOL.AFF_QUOTA}
                    disabled={!overview.payment_compliance_confirmed}
                  >
                    {t('Affiliate Rewards')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className='border-border bg-muted/30 flex items-center justify-between rounded-[2px] border p-3 font-mono text-xs'>
          <span className='text-muted-foreground uppercase'>
            {t('Selected Pool Balance')}
          </span>
          <span className='font-display text-base font-bold tabular-nums'>
            {formatQuota(selectedBalance)}
          </span>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='alloc-amount' className='lyber-eyebrow'>
            {t('Allocation Amount')} *
          </Label>
          <Input
            id='alloc-amount'
            type='number'
            min={0}
            step={step}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder='0'
            className='h-9 rounded-[2px] font-mono text-sm tabular-nums'
          />
          {effectiveSingleCap > 0 || effectiveDailyCap > 0 ? (
            <p className='text-muted-foreground font-mono text-[11px] tabular-nums'>
              {t('Single cap: {{single}} · Daily cap: {{daily}}', {
                single:
                  effectiveSingleCap > 0
                    ? formatQuota(effectiveSingleCap)
                    : t('Unlimited'),
                daily:
                  effectiveDailyCap > 0
                    ? formatQuota(effectiveDailyCap)
                    : t('Unlimited'),
              })}
            </p>
          ) : null}
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='alloc-idem-key' className='lyber-eyebrow'>
            {t('Idempotency Key')}
          </Label>
          <Input
            id='alloc-idem-key'
            value={idempotencyKey}
            onChange={(e) => setIdempotencyKey(e.target.value)}
            maxLength={64}
            className='h-9 rounded-[2px] font-mono text-xs'
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='alloc-remark' className='lyber-eyebrow'>
            {t('Remark (Optional)')}
          </Label>
          <Textarea
            id='alloc-remark'
            rows={2}
            maxLength={255}
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder={t('e.g. Monthly enterprise customer credit')}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}
