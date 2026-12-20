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
import { Download, Loader2, RotateCcw, Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LongText } from '@/components/long-text'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { exportAdminStatementCSV, listAdminAllocations } from '../api'
import { parsePositiveIntInput } from '../lib'
import { ALLOCATION_SOURCE_POOL } from '../types'
import { AllocationPoolBadge } from './agent-badges'
import { TablePagination } from './table-pagination'

interface AllocationsTabProps {
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'

export function AllocationsTab({ onInspectLineage }: AllocationsTabProps) {
  const { t } = useTranslation()

  const [draftAgentId, setDraftAgentId] = useState('')
  const [appliedAgentId, setAppliedAgentId] = useState('')
  const [draftTargetId, setDraftTargetId] = useState('')
  const [appliedTargetId, setAppliedTargetId] = useState('')
  const [sourcePoolFilter, setSourcePoolFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)
  const [isExporting, setIsExporting] = useState(false)

  const parsedAgentId = parsePositiveIntInput(appliedAgentId)
  const parsedTargetId = parsePositiveIntInput(appliedTargetId)
  const parsedSourcePool =
    sourcePoolFilter === ALL_VALUE ? undefined : sourcePoolFilter

  const allocationsQuery = useQuery({
    queryKey: [
      'admin-agents',
      'allocations',
      page,
      PAGE_SIZE,
      parsedAgentId,
      parsedTargetId,
      parsedSourcePool,
    ],
    queryFn: async () => {
      const res = await listAdminAllocations({
        p: page,
        page_size: PAGE_SIZE,
        agent_user_id: parsedAgentId,
        target_user_id: parsedTargetId,
        source_pool: parsedSourcePool,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load quota allocations'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedAgent = draftAgentId.trim()
    if (trimmedAgent && parsePositiveIntInput(trimmedAgent) === undefined) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    const trimmedTarget = draftTargetId.trim()
    if (trimmedTarget && parsePositiveIntInput(trimmedTarget) === undefined) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    setAppliedAgentId(trimmedAgent)
    setAppliedTargetId(trimmedTarget)
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftAgentId('')
    setAppliedAgentId('')
    setDraftTargetId('')
    setAppliedTargetId('')
    setSourcePoolFilter(ALL_VALUE)
    setPage(1)
  }

  const handleExportCsv = async () => {
    setIsExporting(true)
    try {
      const filename = await exportAdminStatementCSV({
        type: 'allocations',
        agent_user_id: parsedAgentId,
      })
      toast.success(t('Exported {{filename}}', { filename }))
    } catch (error) {
      handleServerError(error, t('Failed to export CSV statement'))
    } finally {
      setIsExporting(false)
    }
  }

  const hasFilters =
    Boolean(appliedAgentId) ||
    Boolean(appliedTargetId) ||
    sourcePoolFilter !== ALL_VALUE

  const items = allocationsQuery.data?.items ?? []
  const total = allocationsQuery.data?.total ?? 0

  return (
    <div className='space-y-4'>
      {/* Filter Toolbar */}
      <form
        onSubmit={handleApplySearch}
        className='border-border bg-card flex flex-wrap items-center gap-2 rounded-[2px] border p-3'
      >
        <Input
          type='number'
          min={1}
          value={draftAgentId}
          onChange={(e) => setDraftAgentId(e.target.value)}
          placeholder={t('Enterprise Agent ID')}
          aria-label={t('Filter by enterprise agent ID')}
          className='h-8 w-40 rounded-[2px] font-mono text-xs'
        />
        <Input
          type='number'
          min={1}
          value={draftTargetId}
          onChange={(e) => setDraftTargetId(e.target.value)}
          placeholder={t('Target User ID')}
          aria-label={t('Filter by target user ID')}
          className='h-8 w-36 rounded-[2px] font-mono text-xs'
        />
        <Select
          value={sourcePoolFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setSourcePoolFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-44 rounded-[2px] text-xs'
            aria-label={t('Filter by source pool')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Source Pools')}</SelectItem>
              <SelectItem value={ALLOCATION_SOURCE_POOL.WALLET}>
                {t('Main Wallet')}
              </SelectItem>
              <SelectItem value={ALLOCATION_SOURCE_POOL.AFF_QUOTA}>
                {t('Affiliate Rewards')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='submit'
          variant='outline'
          size='sm'
          className='h-8 rounded-[2px] font-mono text-xs'
        >
          <Search className='size-3.5' aria-hidden='true' />
          {t('Search')}
        </Button>

        {hasFilters ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-8 rounded-[2px] font-mono text-xs'
            onClick={handleResetFilters}
          >
            <RotateCcw className='size-3.5' aria-hidden='true' />
            {t('Reset')}
          </Button>
        ) : null}

        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={isExporting}
          onClick={() => void handleExportCsv()}
          className='ml-auto h-8 rounded-[2px] font-mono text-xs'
        >
          {isExporting ? (
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
          ) : (
            <Download className='size-3.5' aria-hidden='true' />
          )}
          {t('Export CSV')}
        </Button>
      </form>

      {/* Audit Ledger Table */}
      <div className='border-border bg-card rounded-[2px] border'>
        {allocationsQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['alloc-1', 'alloc-2', 'alloc-3', 'alloc-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {allocationsQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load quota allocations')}
              description={
                allocationsQuery.error instanceof Error
                  ? allocationsQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void allocationsQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!allocationsQuery.isLoading &&
        !allocationsQuery.isError &&
        items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Quota Allocations')}
              description={
                hasFilters
                  ? t('No quota allocation records matched the current filters.')
                  : t(
                      'Enterprise partner quota distributions to downline accounts will be audited here.'
                    )
              }
            />
          </div>
        ) : null}

        {!allocationsQuery.isLoading &&
        !allocationsQuery.isError &&
        items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Allocation No / Time')}</TableHead>
                  <TableHead>{t('Enterprise Agent')}</TableHead>
                  <TableHead>{t('Operator')}</TableHead>
                  <TableHead>{t('Target User')}</TableHead>
                  <TableHead>{t('Source Pool')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Quota Amount')}
                  </TableHead>
                  <TableHead>{t('Remark / Idempotency')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className='flex flex-col gap-0.5'>
                        <span className='font-mono text-xs font-semibold'>
                          {row.allocation_no}
                        </span>
                        <span className='text-muted-foreground font-mono text-[11px]'>
                          {formatTimestampToDate(row.created_at)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col gap-0.5'>
                        <button
                          type='button'
                          className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                          onClick={() => onInspectLineage(row.agent_user_id)}
                        >
                          <span className='font-medium'>
                            {row.agent_username || `#${row.agent_user_id}`}
                          </span>{' '}
                          <span className='text-muted-foreground font-mono'>
                            #{row.agent_user_id}
                          </span>
                        </button>
                        {row.company_name ? (
                          <span className='text-info text-xs font-medium'>
                            {row.company_name}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className='text-xs font-medium'>
                        {row.operator_username || `#${row.operator_user_id}`}{' '}
                        <span className='text-muted-foreground font-mono'>
                          #{row.operator_user_id}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <button
                        type='button'
                        className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                        onClick={() => onInspectLineage(row.target_user_id)}
                      >
                        <span className='font-medium'>
                          {row.target_username || `#${row.target_user_id}`}
                        </span>{' '}
                        <span className='text-muted-foreground font-mono'>
                          #{row.target_user_id}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>
                      <AllocationPoolBadge pool={row.source_pool} />
                    </TableCell>
                    <TableCell className='text-right font-mono text-xs font-semibold tabular-nums'>
                      {formatQuota(row.quota_amount)}
                    </TableCell>
                    <TableCell>
                      <div className='flex max-w-[200px] flex-col gap-0.5'>
                        {row.remark ? (
                          <LongText className='max-w-[190px] text-xs'>
                            {row.remark}
                          </LongText>
                        ) : null}
                        <LongText className='text-muted-foreground max-w-[190px] font-mono text-[11px]'>
                          {row.idempotency_key}
                        </LongText>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              isFetching={allocationsQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}
