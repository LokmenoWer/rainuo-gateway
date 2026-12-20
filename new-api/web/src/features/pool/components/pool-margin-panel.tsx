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
import {
  AlertTriangle,
  CheckCircle2,
  DollarSign,
  RefreshCw,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TitledCard } from '@/components/ui/titled-card'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getPoolReconcile } from '../api'
import type { PoolMarginRow, PoolReconcileReport } from '../types'

type MarginDimension = 'channel' | 'model' | 'account'

function formatUSD(val: number): string {
  return `$${val.toFixed(6)}`
}

function formatMarginPct(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return '-'
  return `${rate.toFixed(1)}%`
}

function getDimensionRows(
  report: PoolReconcileReport,
  dimension: MarginDimension
): PoolMarginRow[] {
  if (dimension === 'channel') return report.by_channel
  if (dimension === 'model') return report.by_model
  return report.by_account
}

function getDimensionColumnHeader(
  dimension: MarginDimension,
  t: (key: string) => string
): string {
  if (dimension === 'channel') return t('Channel')
  if (dimension === 'model') return t('Model')
  return t('Account')
}

function getMarginRowLabel(
  dimension: MarginDimension,
  row: PoolMarginRow
): string {
  if (dimension === 'channel') {
    return row.channel_name || `#${row.channel_id ?? 0}`
  }
  if (dimension === 'model') {
    return row.model || '-'
  }
  if (row.account_name) {
    return `${row.account_name} (#${row.account_id ?? 0})`
  }
  return `#${row.account_id ?? 0}`
}

function getMarginRowKey(
  dimension: MarginDimension,
  row: PoolMarginRow
): string {
  if (dimension === 'channel') {
    return `channel-${row.channel_id ?? row.channel_name ?? 'unknown'}`
  }
  if (dimension === 'model') {
    return `model-${row.model ?? 'unknown'}`
  }
  return `account-${row.instance_key ?? 'default'}-${row.account_id ?? 0}`
}

export function PoolMarginPanel() {
  const { t } = useTranslation()
  const [hours, setHours] = useState<number>(24)
  const [edgeSeconds, setEdgeSeconds] = useState<number>(300)
  const [dimension, setDimension] = useState<MarginDimension>('channel')

  const reconcileQuery = useQuery({
    queryKey: ['pool', 'reconcile', hours, edgeSeconds],
    queryFn: async () => {
      const res = await getPoolReconcile({
        hours,
        edgeSeconds,
        refresh: true,
      })
      if (!res.success || res.data == null) {
        throw createServerError(
          res,
          t('We could not load pool cost reconciliation.')
        )
      }
      return res.data
    },
    retry: false,
  })

  if (reconcileQuery.isLoading) {
    return (
      <div className='space-y-4'>
        <Skeleton className='h-28 w-full rounded-lg' />
        <Skeleton className='h-64 w-full rounded-lg' />
      </div>
    )
  }

  if (reconcileQuery.isError) {
    return (
      <ErrorState
        title={t('We could not load pool cost reconciliation.')}
        description={
          reconcileQuery.error instanceof Error
            ? reconcileQuery.error.message
            : undefined
        }
        onRetry={() => {
          void reconcileQuery.refetch()
        }}
      />
    )
  }

  const report = reconcileQuery.data
  if (report == null) return null

  const rows = getDimensionRows(report, dimension)

  const unmatchedGw = report.unmatched_gateway_logs ?? []
  const unmatchedPool = report.unmatched_pool_usages ?? []
  const hasUnmatched = unmatchedGw.length > 0 || unmatchedPool.length > 0

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='inline-flex items-center rounded-md border p-0.5'>
            {[
              { label: '1h', value: 1 },
              { label: '24h', value: 24 },
              { label: '7d', value: 168 },
            ].map((opt) => (
              <Button
                key={opt.value}
                type='button'
                size='sm'
                variant={hours === opt.value ? 'secondary' : 'ghost'}
                className='h-7 px-2.5 text-xs'
                onClick={() => setHours(opt.value)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
          <div className='inline-flex items-center rounded-md border p-0.5'>
            {[
              { label: t('Edge 300s'), value: 300 },
              { label: t('Edge 0s'), value: 0 },
            ].map((opt) => (
              <Button
                key={opt.value}
                type='button'
                size='sm'
                variant={edgeSeconds === opt.value ? 'secondary' : 'ghost'}
                className='h-7 px-2.5 text-xs'
                onClick={() => setEdgeSeconds(opt.value)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => {
            void reconcileQuery.refetch()
          }}
          disabled={reconcileQuery.isFetching}
        >
          <RefreshCw
            className={cn(
              'size-3.5',
              reconcileQuery.isFetching && 'animate-spin'
            )}
            aria-hidden='true'
          />
          {t('Reconcile Now')}
        </Button>
      </div>

      {report.pool_error && (
        <Alert variant='destructive'>
          <AlertTriangle aria-hidden='true' />
          <AlertTitle>
            {t('Live Sub2API usage query degraded; showing persisted records')}
          </AlertTitle>
          <AlertDescription>{report.pool_error}</AlertDescription>
        </Alert>
      )}

      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        <div className='bg-card rounded-lg border p-4'>
          <div className='text-muted-foreground text-xs'>
            {t('Matched Requests')}
          </div>
          <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
            {report.totals.requests}
          </div>
        </div>
        <div className='bg-card rounded-lg border p-4'>
          <div className='text-muted-foreground text-xs'>
            {t('Gateway Revenue')}
          </div>
          <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
            {formatUSD(report.totals.revenue_usd)}
          </div>
        </div>
        <div className='bg-card rounded-lg border p-4'>
          <div className='text-muted-foreground text-xs'>{t('Pool Cost')}</div>
          <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
            {formatUSD(report.totals.cost_usd)}
          </div>
        </div>
        <div className='bg-card rounded-lg border p-4'>
          <div className='text-muted-foreground flex items-center justify-between text-xs'>
            <span>{t('Gross Margin')}</span>
            <Badge
              variant={
                report.totals.margin_usd < 0 ? 'destructive' : 'secondary'
              }
              className='font-mono text-[11px]'
            >
              {formatMarginPct(report.totals.margin_rate)}
            </Badge>
          </div>
          <div
            className={cn(
              'mt-1 font-mono text-xl font-semibold tabular-nums',
              report.totals.margin_usd < 0 && 'text-destructive'
            )}
          >
            {formatUSD(report.totals.margin_usd)}
          </div>
        </div>
      </div>

      <TitledCard
        title={t('Gross Margin Breakdown')}
        description={t(
          'Reconciled revenue vs Sub2API upstream list-price cost by channel, model, or upstream account.'
        )}
        icon={<DollarSign className='size-4' aria-hidden='true' />}
        disableHoverEffect
        action={
          <div className='inline-flex items-center rounded-md border p-0.5'>
            {(
              [
                { key: 'channel', label: t('By Channel') },
                { key: 'model', label: t('By Model') },
                { key: 'account', label: t('By Account') },
              ] as const
            ).map((tab) => (
              <Button
                key={tab.key}
                type='button'
                size='sm'
                variant={dimension === tab.key ? 'secondary' : 'ghost'}
                className='h-7 px-2.5 text-xs'
                onClick={() => setDimension(tab.key)}
              >
                {tab.label}
              </Button>
            ))}
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState title={t('No reconciled requests in this window')} />
        ) : (
          <div className='overflow-x-auto p-4 sm:p-5'>
            <Table className='min-w-[680px]'>
              <TableHeader>
                <TableRow className='bg-muted/40 hover:bg-muted/40'>
                  <TableHead className='h-9 px-4 text-xs'>
                    {getDimensionColumnHeader(dimension, t)}
                  </TableHead>
                  <TableHead className='h-9 text-right text-xs'>
                    {t('Requests')}
                  </TableHead>
                  <TableHead className='h-9 text-right text-xs'>
                    {t('Gateway Revenue')}
                  </TableHead>
                  <TableHead className='h-9 text-right text-xs'>
                    {t('Pool Cost')}
                  </TableHead>
                  <TableHead className='h-9 text-right text-xs'>
                    {t('Gross Margin')}
                  </TableHead>
                  <TableHead className='h-9 px-4 text-right text-xs'>
                    {t('Margin %')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const rowLabel = getMarginRowLabel(dimension, row)
                  return (
                    <TableRow
                      key={getMarginRowKey(dimension, row)}
                      className='hover:bg-muted/30'
                    >
                      <TableCell className='px-4 py-2.5 text-sm font-medium'>
                        {rowLabel}
                      </TableCell>
                      <TableCell className='py-2.5 text-right font-mono text-xs tabular-nums'>
                        {row.requests}
                      </TableCell>
                      <TableCell className='py-2.5 text-right font-mono text-xs tabular-nums'>
                        {formatUSD(row.revenue_usd)}
                      </TableCell>
                      <TableCell className='py-2.5 text-right font-mono text-xs tabular-nums'>
                        {formatUSD(row.cost_usd)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'py-2.5 text-right font-mono text-xs tabular-nums',
                          row.margin_usd < 0 && 'text-destructive font-medium'
                        )}
                      >
                        {formatUSD(row.margin_usd)}
                      </TableCell>
                      <TableCell className='px-4 py-2.5 text-right font-mono text-xs tabular-nums'>
                        {formatMarginPct(row.margin_rate)}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </TitledCard>

      <TitledCard
        title={t('Unmatched Requests')}
        description={t(
          'Discrepancies between New API consume logs and Sub2API pool usage records.'
        )}
        icon={
          hasUnmatched ? (
            <AlertTriangle
              className='text-destructive size-4'
              aria-hidden='true'
            />
          ) : (
            <CheckCircle2
              className='size-4 text-emerald-600 dark:text-emerald-400'
              aria-hidden='true'
            />
          )
        }
        disableHoverEffect
      >
        {!hasUnmatched ? (
          <div className='text-muted-foreground flex items-center gap-2 p-5 text-sm'>
            <CheckCircle2
              className='size-4 text-emerald-600 dark:text-emerald-400'
              aria-hidden='true'
            />
            <span>{t('All requests reconciled with zero discrepancies.')}</span>
          </div>
        ) : (
          <div className='space-y-5 p-4 sm:p-5'>
            {unmatchedGw.length > 0 && (
              <div className='space-y-2'>
                <div className='text-sm font-medium'>
                  {t('Gateway logs with no pool usage')} ({unmatchedGw.length})
                </div>
                <div className='overflow-x-auto rounded-md border'>
                  <Table className='min-w-[640px]'>
                    <TableHeader>
                      <TableRow className='bg-muted/40 hover:bg-muted/40'>
                        <TableHead className='h-8 px-3 text-xs'>ID</TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Channel')}
                        </TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Model')}
                        </TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Upstream Request ID')}
                        </TableHead>
                        <TableHead className='h-8 px-3 text-right text-xs'>
                          {t('Gateway Revenue')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {unmatchedGw.map((item) => (
                        <TableRow key={item.id}>
                          <TableCell className='px-3 py-2 font-mono text-xs'>
                            #{item.id}
                          </TableCell>
                          <TableCell className='py-2 text-xs'>
                            {item.channel_name}
                          </TableCell>
                          <TableCell className='py-2 font-mono text-xs'>
                            {item.model_name}
                          </TableCell>
                          <TableCell className='py-2 font-mono text-xs'>
                            {item.request_id}
                          </TableCell>
                          <TableCell className='px-3 py-2 text-right font-mono text-xs tabular-nums'>
                            {formatUSD(item.revenue_usd)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            {unmatchedPool.length > 0 && (
              <div className='space-y-2'>
                <div className='text-destructive text-sm font-medium'>
                  {t('Pool usages with no gateway log (bypassed or unbilled)')}{' '}
                  ({unmatchedPool.length})
                </div>
                <div className='overflow-x-auto rounded-md border'>
                  <Table className='min-w-[640px]'>
                    <TableHeader>
                      <TableRow className='bg-muted/40 hover:bg-muted/40'>
                        <TableHead className='h-8 px-3 text-xs'>ID</TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Account')}
                        </TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Model')}
                        </TableHead>
                        <TableHead className='h-8 text-xs'>
                          {t('Upstream Request ID')}
                        </TableHead>
                        <TableHead className='h-8 px-3 text-right text-xs'>
                          {t('Pool Cost')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {unmatchedPool.map((item) => (
                        <TableRow key={item.id}>
                          <TableCell className='px-3 py-2 font-mono text-xs'>
                            #{item.id}
                          </TableCell>
                          <TableCell className='py-2 text-xs'>
                            {item.account_name
                              ? `${item.account_name} (#${item.account_id ?? 0})`
                              : `#${item.account_id ?? 0}`}
                          </TableCell>
                          <TableCell className='py-2 font-mono text-xs'>
                            {item.model}
                          </TableCell>
                          <TableCell className='py-2 font-mono text-xs'>
                            {item.request_id}
                          </TableCell>
                          <TableCell className='px-3 py-2 text-right font-mono text-xs tabular-nums'>
                            {formatUSD(item.cost_usd)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        )}
      </TitledCard>
    </div>
  )
}
