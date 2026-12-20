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
import { useQuery } from '@tanstack/react-query'
import { BarChart3, RefreshCw, Search, Users } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getAffiliateChannelAnalytics } from '../api'
import {
  DEFAULT_AFFILIATE_PAGE_SIZE,
  formatRatePercent,
  INVITE_CODE_TYPE,
} from '../constants'
import type {
  ChannelCodeMetricsDTO,
  ChannelOperatorMetricsDTO,
  EnterpriseMemberDTO,
} from '../types'
import { AffiliatePaginationBar } from './pagination-bar'

interface ChannelAnalyticsPanelProps {
  agentId?: number
  operatorOptions?: EnterpriseMemberDTO[]
  showOperatorFilter?: boolean
}

export function ChannelAnalyticsPanel({
  agentId,
  operatorOptions = [],
  showOperatorFilter = false,
}: ChannelAnalyticsPanelProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebounce(keyword.trim(), 300)
  const [codeTypeFilter, setCodeTypeFilter] = useState<string>('all')
  const [operatorFilter, setOperatorFilter] = useState<string>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)

  const analyticsQuery = useQuery({
    queryKey: [
      'affiliate',
      'analytics',
      'channels',
      agentId ?? 0,
      { debouncedKeyword, codeTypeFilter, operatorFilter, page, pageSize },
    ],
    queryFn: async () => {
      const res = await getAffiliateChannelAnalytics(
        {
          keyword: debouncedKeyword || undefined,
          code_type: codeTypeFilter === 'all' ? undefined : codeTypeFilter,
          operator_user_id:
            operatorFilter === 'all'
              ? undefined
              : Number.parseInt(operatorFilter, 10),
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load channel analytics'))
      }
      return res.data
    },
    retry: false,
  })

  const data = analyticsQuery.data
  const items = Array.isArray(data?.items) ? data.items : []
  const byOperator = Array.isArray(data?.by_operator) ? data.by_operator : []
  const total = data?.total ?? 0
  const legacySummary = data?.legacy_code_summary

  const codeColumns: StaticDataTableColumn<ChannelCodeMetricsDTO>[] = [
    {
      id: 'code',
      header: t('Code & Campaign'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <code className='font-mono text-xs font-semibold'>{row.code}</code>
          {row.label ? (
            <div className='text-muted-foreground truncate text-xs'>
              {row.label}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'operator',
      header: t('Operator'),
      cell: (row) => (
        <span className='font-mono text-xs'>
          {row.operator_username ||
            (row.operator_user_id > 0 ? `#${row.operator_user_id}` : '-')}
        </span>
      ),
    },
    {
      id: 'registrations',
      header: t('Registrations'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatNumber(row.registrations, locale)}
          {row.sub_agents_recruited > 0 ? (
            <span className='text-muted-foreground ml-1 text-[11px]'>
              ({t('{{count}} sub', { count: row.sub_agents_recruited })})
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'paying',
      header: t('Paying Users'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatNumber(row.active_paying_users, locale)}
        </span>
      ),
    },
    {
      id: 'conversion',
      header: t('Conversion'),
      cell: (row) => (
        <Badge
          variant='outline'
          className='rounded-[2px] font-mono text-[10px] tabular-nums'
        >
          {formatRatePercent(row.conversion_rate)}
        </Badge>
      ),
    },
    {
      id: 'recharged',
      header: t('Recharge Volume'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatQuota(row.total_recharged_quota)}
        </span>
      ),
    },
    {
      id: 'commission',
      header: t('Commissions'),
      cell: (row) => (
        <span className='text-success font-mono text-xs font-semibold tabular-nums'>
          {formatQuota(row.total_commission_quota)}
        </span>
      ),
    },
  ]

  const operatorColumns: StaticDataTableColumn<ChannelOperatorMetricsDTO>[] = [
    {
      id: 'operator',
      header: t('Operator'),
      cell: (row) => (
        <span className='font-mono text-xs font-medium'>
          {row.operator_username || `#${row.operator_user_id}`}
        </span>
      ),
    },
    {
      id: 'codes',
      header: t('Codes'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatNumber(row.code_count, locale)}
        </span>
      ),
    },
    {
      id: 'registrations',
      header: t('Registrations'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatNumber(row.registrations, locale)}
        </span>
      ),
    },
    {
      id: 'paying',
      header: t('Paying Users'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatNumber(row.active_paying_users, locale)}
        </span>
      ),
    },
    {
      id: 'volume',
      header: t('Recharge Volume'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {formatQuota(row.total_recharged_quota)}
        </span>
      ),
    },
    {
      id: 'commission',
      header: t('Commissions'),
      cell: (row) => (
        <span className='text-success font-mono text-xs font-semibold tabular-nums'>
          {formatQuota(row.total_commission_quota)}
        </span>
      ),
    },
  ]

  return (
    <TitledCard
      title={t('Channel & Campaign Analytics')}
      description={t(
        'Track registrations, paying conversions, recharge volume, and settled commissions by invite code and operator.'
      )}
      icon={<BarChart3 className='size-4' />}
      accentColor='ink'
      disableHoverEffect
      action={
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void analyticsQuery.refetch()}
          disabled={analyticsQuery.isFetching}
        >
          <RefreshCw
            className={cn(
              'size-3.5',
              analyticsQuery.isFetching && 'animate-spin'
            )}
            aria-hidden='true'
          />
          {t('Refresh')}
        </Button>
      }
    >
      <div className='space-y-4'>
        {/* Filter controls */}
        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative w-56'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder={t('Filter code or campaign...')}
              className='h-8 rounded-[2px] pl-8 font-mono text-xs'
            />
          </div>

          <Select
            items={[
              { value: 'all', label: t('All Code Types') },
              { value: INVITE_CODE_TYPE.USER, label: t('User Invites') },
              {
                value: INVITE_CODE_TYPE.SUB_AGENT,
                label: t('Sub-Agent Invites'),
              },
            ]}
            value={codeTypeFilter}
            onValueChange={(value) => {
              if (value) {
                setCodeTypeFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-44 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Code Types')}</SelectItem>
                <SelectItem value={INVITE_CODE_TYPE.USER}>
                  {t('User Invites')}
                </SelectItem>
                <SelectItem value={INVITE_CODE_TYPE.SUB_AGENT}>
                  {t('Sub-Agent Invites')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {showOperatorFilter && operatorOptions.length > 0 ? (
            <Select
              items={[
                { value: 'all', label: t('All Operators') },
                ...operatorOptions.map((member) => ({
                  value: String(member.member_user_id),
                  label: member.display_name || member.username,
                })),
              ]}
              value={operatorFilter}
              onValueChange={(value) => {
                if (value) {
                  setOperatorFilter(value)
                  setPage(1)
                }
              }}
            >
              <SelectTrigger className='h-8 w-44 rounded-[2px] font-mono text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value='all'>{t('All Operators')}</SelectItem>
                  {operatorOptions.map((member) => (
                    <SelectItem
                      key={member.member_user_id}
                      value={String(member.member_user_id)}
                    >
                      {member.display_name || member.username}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : null}
        </div>

        {/* Default referral link highlight */}
        {legacySummary ? (
          <div className='border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border px-3.5 py-2.5'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge
                variant='secondary'
                className='rounded-[2px] font-mono text-[10px] uppercase'
              >
                {t('Default Referral Link')}
              </Badge>
              <code className='font-mono text-xs font-semibold'>
                {legacySummary.code || '-'}
              </code>
            </div>
            <div className='flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums'>
              <span>
                {t('Registrations')}:{' '}
                <strong>
                  {formatNumber(legacySummary.registrations, locale)}
                </strong>
              </span>
              <span>
                {t('Paying Users')}:{' '}
                <strong>
                  {formatNumber(legacySummary.active_paying_users, locale)}
                </strong>
              </span>
              <span>
                {t('Recharge Volume')}:{' '}
                <strong>
                  {formatQuota(legacySummary.total_recharged_quota)}
                </strong>
              </span>
              <span>
                {t('Commissions')}:{' '}
                <strong className='text-success'>
                  {formatQuota(legacySummary.total_commission_quota)}
                </strong>
              </span>
            </div>
          </div>
        ) : null}

        {analyticsQuery.isLoading ? (
          <div className='space-y-2'>
            <Skeleton className='h-12 w-full rounded-[2px]' />
            <Skeleton className='h-12 w-full rounded-[2px]' />
          </div>
        ) : null}

        {analyticsQuery.isError ? (
          <ErrorState
            title={t('Failed to load channel analytics')}
            description={
              analyticsQuery.error instanceof Error
                ? analyticsQuery.error.message
                : undefined
            }
            onRetry={() => void analyticsQuery.refetch()}
          />
        ) : null}

        {!analyticsQuery.isLoading && !analyticsQuery.isError ? (
          <div className='space-y-4'>
            <StaticDataTable
              columns={codeColumns}
              data={items}
              getRowKey={(row) => row.invite_code_id}
              className='rounded-[2px]'
              empty={items.length === 0}
              emptyContent={
                <EmptyState
                  icon={BarChart3}
                  title={t('No channel analytics data yet')}
                  description={t(
                    'Create invite codes and share them to track conversion performance here.'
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
                disabled={analyticsQuery.isFetching}
              />
            ) : null}

            {byOperator.length > 0 ? (
              <div className='space-y-2 pt-2'>
                <div className='flex items-center gap-2 font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                  <Users className='size-3.5' aria-hidden='true' />
                  <span>{t('Performance by Operator')}</span>
                </div>
                <StaticDataTable
                  columns={operatorColumns}
                  data={byOperator}
                  getRowKey={(row) => row.operator_user_id}
                  className='rounded-[2px]'
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </TitledCard>
  )
}
