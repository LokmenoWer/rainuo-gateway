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
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  ReceiptText,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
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
import { TitledCard } from '@/components/ui/titled-card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  exportAffiliateStatementCSV,
  getAffiliateStatement,
  listAffiliateCommissions,
  triggerBlobDownload,
} from '../api'
import {
  AFFILIATE_PERM,
  AFFILIATE_SOURCE_TYPE,
  COMMISSION_STATUS,
  DEFAULT_AFFILIATE_PAGE_SIZE,
  formatRatePercent,
  getCommissionSourceLabelKey,
  getCommissionStatusMeta,
  hasAffiliatePermission,
  isEnterpriseAgentOverview,
} from '../constants'
import type {
  AffiliateCommissionDTO,
  AffiliateCSVExportType,
  AffiliateOverviewResponse,
  AffiliateStatementParams,
} from '../types'
import { AffiliatePaginationBar } from './pagination-bar'

interface CommissionsTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
}

function getCurrentMonthInput(): string {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

function dateInputToUtcStartSeconds(dateStr: string): number | undefined {
  if (!dateStr) return undefined
  const ms = Date.parse(`${dateStr}T00:00:00Z`)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined
}

function dateInputToUtcEndSeconds(dateStr: string): number | undefined {
  if (!dateStr) return undefined
  const ms = Date.parse(`${dateStr}T23:59:59Z`)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined
}

export function CommissionsTab({ overview, agentId }: CommissionsTabProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const isEnterprise = isEnterpriseAgentOverview(overview)
  const canReadStatements = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.STATEMENTS_READ
  )
  const canReadPayouts = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.PAYOUTS_READ
  )
  const canReadAllocations =
    isEnterprise &&
    hasAffiliatePermission(overview, AFFILIATE_PERM.ALLOCATIONS_READ)

  const [sourceTypeFilter, setSourceTypeFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [levelFilter, setLevelFilter] = useState<string>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)

  // Reconciliation statement & CSV export state
  const [periodMode, setPeriodMode] = useState<'month' | 'range'>('month')
  const [statementMonth, setStatementMonth] = useState<string>(
    getCurrentMonthInput
  )
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [exportType, setExportType] =
    useState<AffiliateCSVExportType>('commissions')

  const allowedExportTypes: AffiliateCSVExportType[] = [
    'commissions',
    ...(canReadPayouts ? (['payouts'] as const) : []),
    ...(canReadAllocations ? (['allocations'] as const) : []),
    'summary',
  ]
  const effectiveExportType: AffiliateCSVExportType =
    allowedExportTypes.includes(exportType) ? exportType : 'commissions'

  const maxDepth = Math.max(1, overview.max_agent_depth || 1)
  const depths = Array.from({ length: maxDepth }, (_, idx) => idx + 1)

  const statementParams: AffiliateStatementParams =
    periodMode === 'month'
      ? { month: statementMonth || undefined }
      : {
          start_timestamp: dateInputToUtcStartSeconds(startDate),
          end_timestamp: dateInputToUtcEndSeconds(endDate),
        }

  const statementQuery = useQuery({
    queryKey: [
      'affiliate',
      'statements',
      agentId ?? 0,
      periodMode,
      statementMonth,
      startDate,
      endDate,
    ],
    queryFn: async () => {
      const res = await getAffiliateStatement(statementParams, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load reconciliation statement'))
      }
      return res.data
    },
    enabled: canReadStatements,
    retry: false,
  })

  const exportMutation = useMutation({
    mutationFn: async () => {
      const result = await exportAffiliateStatementCSV(
        {
          type: effectiveExportType,
          ...statementParams,
        },
        agentId
      )
      triggerBlobDownload(result.blob, result.filename)
      return result.filename
    },
    onSuccess: (filename) => {
      toast.success(t('Exported {{filename}}', { filename }))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to export CSV statement'))
    },
  })

  const commissionsQuery = useQuery({
    queryKey: [
      'affiliate',
      'commissions',
      agentId ?? 0,
      { sourceTypeFilter, statusFilter, levelFilter, page, pageSize },
    ],
    queryFn: async () => {
      const res = await listAffiliateCommissions(
        {
          source_type: sourceTypeFilter === 'all' ? undefined : sourceTypeFilter,
          status:
            statusFilter === 'all'
              ? undefined
              : Number.parseInt(statusFilter, 10),
          level:
            levelFilter === 'all' ? undefined : Number.parseInt(levelFilter, 10),
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load commission ledger'))
      }
      return res.data
    },
    retry: false,
  })

  const data = commissionsQuery.data
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const statement = statementQuery.data
  const hasStatementData = Boolean(
    statement && typeof statement.net_commission_quota === 'number'
  )

  const columns: StaticDataTableColumn<AffiliateCommissionDTO>[] = [
    {
      id: 'created_at',
      header: t('Time'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {formatTimestampToDate(row.created_at)}
        </span>
      ),
    },
    {
      id: 'source_user',
      header: t('Source Member'),
      cell: (row) => (
        <div className='font-mono text-xs'>
          <span className='font-medium'>
            {row.source_username || `#${row.source_user_id}`}
          </span>
          {row.source_username ? (
            <span className='text-muted-foreground ml-1.5 text-[11px]'>
              #{row.source_user_id}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'level',
      header: t('Level'),
      cell: (row) =>
        row.level > 0 ? (
          <Badge
            variant='outline'
            className='rounded-[2px] font-mono text-[10px] tabular-nums'
          >
            L{row.level}
          </Badge>
        ) : (
          <span className='text-muted-foreground font-mono text-xs'>-</span>
        ),
    },
    {
      id: 'source_type',
      header: t('Source'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <Badge
            variant='secondary'
            className='rounded-[2px] font-mono text-[10px]'
          >
            {t(getCommissionSourceLabelKey(row.source_type))}
          </Badge>
          {row.source_ref ? (
            <div className='text-muted-foreground truncate font-mono text-[11px]'>
              {row.source_ref}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'base_quota',
      header: t('Base Amount'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {row.base_quota > 0 ? formatQuota(row.base_quota) : '-'}
        </span>
      ),
    },
    {
      id: 'rate',
      header: t('Rate'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {row.rate > 0 ? formatRatePercent(row.rate) : t('Fixed')}
        </span>
      ),
    },
    {
      id: 'commission_quota',
      header: t('Commission'),
      cell: (row) => {
        const isReversed = row.status === COMMISSION_STATUS.REVERSED
        return (
          <span
            className={cn(
              'font-mono text-xs font-semibold tabular-nums',
              isReversed
                ? 'text-destructive line-through'
                : 'text-success'
            )}
          >
            {isReversed ? '-' : '+'}
            {formatQuota(row.commission_quota)}
          </span>
        )
      },
    },
    {
      id: 'status',
      header: t('Status'),
      cell: (row) => {
        const meta = getCommissionStatusMeta(row.status)
        return (
          <StatusBadge
            label={t(meta.labelKey)}
            variant={meta.variant}
            copyable={false}
          />
        )
      },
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
    <div className='space-y-5'>
      {/* Reconciliation Statements & One-Click CSV Export */}
      {canReadStatements ? (
        <TitledCard
          title={t('Reconciliation Statements & CSV Export')}
          description={t(
            'Inspect period commission totals, payouts, allocations, and export accounting-ready CSV reports.'
          )}
          icon={<FileSpreadsheet className='size-4' />}
          accentColor='gold'
          disableHoverEffect
        >
          <div className='space-y-4'>
            {/* Period & Export Controls */}
            <div className='flex flex-wrap items-end justify-between gap-3'>
              <div className='flex flex-wrap items-end gap-2'>
                <div className='border-border bg-muted/40 inline-flex rounded-[2px] border p-0.5'>
                  <Button
                    type='button'
                    size='xs'
                    variant={periodMode === 'month' ? 'default' : 'ghost'}
                    onClick={() => setPeriodMode('month')}
                    className='rounded-[2px]'
                  >
                    {t('Monthly')}
                  </Button>
                  <Button
                    type='button'
                    size='xs'
                    variant={periodMode === 'range' ? 'default' : 'ghost'}
                    onClick={() => setPeriodMode('range')}
                    className='rounded-[2px]'
                  >
                    {t('Custom Range')}
                  </Button>
                </div>

                {periodMode === 'month' ? (
                  <div className='space-y-1'>
                    <Label
                      htmlFor='statement-month'
                      className='sr-only'
                    >
                      {t('Statement Month')}
                    </Label>
                    <Input
                      id='statement-month'
                      type='month'
                      value={statementMonth}
                      onChange={(e) => setStatementMonth(e.target.value)}
                      className='h-8 w-40 rounded-[2px] font-mono text-xs'
                    />
                  </div>
                ) : (
                  <div className='flex flex-wrap items-center gap-2'>
                    <Input
                      aria-label={t('Start Date')}
                      type='date'
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className='h-8 w-36 rounded-[2px] font-mono text-xs'
                    />
                    <span className='text-muted-foreground font-mono text-xs'>
                      →
                    </span>
                    <Input
                      aria-label={t('End Date')}
                      type='date'
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className='h-8 w-36 rounded-[2px] font-mono text-xs'
                    />
                  </div>
                )}
              </div>

              <div className='flex flex-wrap items-center gap-2'>
                <Select
                  items={[
                    { value: 'commissions', label: t('Commissions CSV') },
                    ...(canReadPayouts
                      ? [{ value: 'payouts', label: t('Payouts CSV') }]
                      : []),
                    ...(canReadAllocations
                      ? [{ value: 'allocations', label: t('Allocations CSV') }]
                      : []),
                    { value: 'summary', label: t('Statement Summary CSV') },
                  ]}
                  value={effectiveExportType}
                  onValueChange={(value) => {
                    if (
                      value === 'commissions' ||
                      value === 'payouts' ||
                      value === 'allocations' ||
                      value === 'summary'
                    ) {
                      setExportType(value)
                    }
                  }}
                >
                  <SelectTrigger
                    aria-label={t('CSV export type')}
                    className='h-8 w-48 rounded-[2px] font-mono text-xs'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value='commissions'>
                        {t('Commissions CSV')}
                      </SelectItem>
                      {canReadPayouts ? (
                        <SelectItem value='payouts'>
                          {t('Payouts CSV')}
                        </SelectItem>
                      ) : null}
                      {canReadAllocations ? (
                        <SelectItem value='allocations'>
                          {t('Allocations CSV')}
                        </SelectItem>
                      ) : null}
                      <SelectItem value='summary'>
                        {t('Statement Summary CSV')}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>

                <Button
                  type='button'
                  size='sm'
                  onClick={() => exportMutation.mutate()}
                  disabled={exportMutation.isPending}
                >
                  {exportMutation.isPending ? (
                    <Loader2
                      className='size-3.5 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <Download className='size-3.5' aria-hidden='true' />
                  )}
                  {t('Export CSV')}
                </Button>
              </div>
            </div>

            {statementQuery.isLoading ? (
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                <Skeleton className='h-16 rounded-[2px]' />
                <Skeleton className='h-16 rounded-[2px]' />
                <Skeleton className='h-16 rounded-[2px]' />
                <Skeleton className='h-16 rounded-[2px]' />
              </div>
            ) : null}

            {hasStatementData && statement ? (
              <div className='space-y-3'>
                <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                  <div className='border-border bg-background rounded-[2px] border p-3'>
                    <div className='lyber-eyebrow'>{t('Net Commission')}</div>
                    <div className='font-display mt-1 text-lg font-bold tabular-nums'>
                      {formatQuota(statement.net_commission_quota)}
                    </div>
                    <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                      {t('{{settled}} settled · {{reversed}} reversed', {
                        settled: formatNumber(
                          statement.commission_settled_count,
                          locale
                        ),
                        reversed: formatNumber(
                          statement.commission_reversed_count,
                          locale
                        ),
                      })}
                    </div>
                  </div>

                  {canReadPayouts ? (
                    <div className='border-border bg-background rounded-[2px] border p-3'>
                      <div className='lyber-eyebrow'>{t('Payouts Paid')}</div>
                      <div className='font-display mt-1 text-lg font-bold tabular-nums'>
                        {formatQuota(statement.payout_paid_quota)}
                      </div>
                      <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {t('Escrowed: {{amount}}', {
                          amount: formatQuota(statement.payout_escrowed_quota),
                        })}
                      </div>
                    </div>
                  ) : null}

                  {canReadAllocations ? (
                    <div className='border-border bg-background rounded-[2px] border p-3'>
                      <div className='lyber-eyebrow'>
                        {t('Quota Allocations Out')}
                      </div>
                      <div className='font-display mt-1 text-lg font-bold tabular-nums'>
                        {formatQuota(statement.allocation_out_quota)}
                      </div>
                      <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {t('{{count}} transfers', {
                          count: formatNumber(
                            statement.allocation_out_count,
                            locale
                          ),
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className='border-border bg-background rounded-[2px] border p-3'>
                    <div className='lyber-eyebrow'>
                      {t('Current Balance Snapshot')}
                    </div>
                    <div className='font-display mt-1 text-lg font-bold tabular-nums'>
                      {formatQuota(statement.current_aff_quota)}
                    </div>
                    {canReadPayouts ? (
                      <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {t('Escrowed: {{amount}}', {
                          amount: formatQuota(statement.current_escrowed_quota),
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>

                {Array.isArray(statement.by_source_type) &&
                statement.by_source_type.length > 0 ? (
                  <div className='flex flex-wrap items-center gap-2 pt-1'>
                    <span className='lyber-eyebrow'>{t('By Source')}:</span>
                    {statement.by_source_type.map((src) => (
                      <Badge
                        key={src.source_type}
                        variant='outline'
                        className='rounded-[2px] font-mono text-[11px] tabular-nums'
                      >
                        {t(getCommissionSourceLabelKey(src.source_type))}:{' '}
                        {formatQuota(src.commission_quota)} ({src.count})
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </TitledCard>
      ) : null}

      {/* Settled / Reversed KPI Strip */}
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-3'>
        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Settled Commissions')}</span>
            <CheckCircle2
              className='text-success size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='font-display mt-2 text-2xl font-bold tabular-nums'>
            {formatQuota(data?.total_settled_quota ?? 0)}
          </div>
        </div>

        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Reversed / Clawback')}</span>
            <RotateCcw
              className='text-destructive size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='font-display mt-2 text-2xl font-bold tabular-nums'>
            {formatQuota(data?.total_reversed_quota ?? 0)}
          </div>
        </div>

        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Ledger Entries')}</span>
            <ReceiptText
              className='text-muted-foreground size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='font-display mt-2 text-2xl font-bold tabular-nums'>
            {formatNumber(total, locale)}
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <Select
            items={[
              { value: 'all', label: t('All Sources') },
              {
                value: AFFILIATE_SOURCE_TYPE.TOPUP,
                label: t('Online Top-Up'),
              },
              {
                value: AFFILIATE_SOURCE_TYPE.SUBSCRIPTION,
                label: t('Subscription'),
              },
              {
                value: AFFILIATE_SOURCE_TYPE.MANUAL_TOPUP,
                label: t('Manual Top-Up'),
              },
              {
                value: AFFILIATE_SOURCE_TYPE.REDEMPTION,
                label: t('Redemption'),
              },
              {
                value: AFFILIATE_SOURCE_TYPE.REGISTER_INVITER,
                label: t('Registration (Inviter)'),
              },
              {
                value: AFFILIATE_SOURCE_TYPE.REGISTER_INVITEE,
                label: t('Registration (Invitee)'),
              },
            ]}
            value={sourceTypeFilter}
            onValueChange={(value) => {
              if (value) {
                setSourceTypeFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-48 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Sources')}</SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.TOPUP}>
                  {t('Online Top-Up')}
                </SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.SUBSCRIPTION}>
                  {t('Subscription')}
                </SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.MANUAL_TOPUP}>
                  {t('Manual Top-Up')}
                </SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.REDEMPTION}>
                  {t('Redemption')}
                </SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.REGISTER_INVITER}>
                  {t('Registration (Inviter)')}
                </SelectItem>
                <SelectItem value={AFFILIATE_SOURCE_TYPE.REGISTER_INVITEE}>
                  {t('Registration (Invitee)')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            items={[
              { value: 'all', label: t('All Statuses') },
              {
                value: String(COMMISSION_STATUS.SETTLED),
                label: t('Settled'),
              },
              {
                value: String(COMMISSION_STATUS.PENDING),
                label: t('Pending'),
              },
              {
                value: String(COMMISSION_STATUS.REVERSED),
                label: t('Reversed'),
              },
            ]}
            value={statusFilter}
            onValueChange={(value) => {
              if (value) {
                setStatusFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-36 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Statuses')}</SelectItem>
                <SelectItem value={String(COMMISSION_STATUS.SETTLED)}>
                  {t('Settled')}
                </SelectItem>
                <SelectItem value={String(COMMISSION_STATUS.PENDING)}>
                  {t('Pending')}
                </SelectItem>
                <SelectItem value={String(COMMISSION_STATUS.REVERSED)}>
                  {t('Reversed')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            items={[
              { value: 'all', label: t('All Levels') },
              ...depths.map((level) => ({
                value: String(level),
                label: t('Level {{level}}', { level }),
              })),
            ]}
            value={levelFilter}
            onValueChange={(value) => {
              if (value) {
                setLevelFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-32 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Levels')}</SelectItem>
                {depths.map((level) => (
                  <SelectItem key={level} value={String(level)}>
                    {t('Level {{level}}', { level })}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void commissionsQuery.refetch()}
          disabled={commissionsQuery.isFetching}
        >
          <RefreshCw
            className={cn(
              'size-3.5',
              commissionsQuery.isFetching && 'animate-spin'
            )}
            aria-hidden='true'
          />
          {t('Refresh')}
        </Button>
      </div>

      {/* Ledger Table */}
      {commissionsQuery.isLoading ? (
        <div className='space-y-2'>
          {['comm-1', 'comm-2', 'comm-3', 'comm-4'].map((key) => (
            <Skeleton key={key} className='h-12 w-full rounded-[2px]' />
          ))}
        </div>
      ) : null}

      {commissionsQuery.isError ? (
        <ErrorState
          title={t('Failed to load commission ledger')}
          description={
            commissionsQuery.error instanceof Error
              ? commissionsQuery.error.message
              : undefined
          }
          onRetry={() => void commissionsQuery.refetch()}
        />
      ) : null}

      {!commissionsQuery.isLoading && !commissionsQuery.isError ? (
        <div className='space-y-3'>
          <StaticDataTable
            columns={columns}
            data={items}
            getRowKey={(row) => row.id}
            className='rounded-[2px]'
            empty={items.length === 0}
            emptyContent={
              <EmptyState
                icon={ReceiptText}
                title={t('No commission records yet')}
                description={t(
                  'Settled registration bonuses and downline top-up commissions will appear here.'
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
              disabled={commissionsQuery.isFetching}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
