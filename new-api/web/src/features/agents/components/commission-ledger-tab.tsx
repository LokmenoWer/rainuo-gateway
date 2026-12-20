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
import { useQuery, useQueryClient } from '@tanstack/react-query'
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

import { exportAdminStatementCSV, listAdminCommissions } from '../api'
import { formatCommissionRate, parsePositiveIntInput } from '../lib'
import {
  AFFILIATE_SOURCE_TYPE,
  COMMISSION_STATUS,
  type AffiliateCommissionDTO,
} from '../types'
import { CommissionSourceBadge, CommissionStatusBadge } from './agent-badges'
import { CommissionReverseDialog } from './commission-reverse-dialog'
import { TablePagination } from './table-pagination'

interface CommissionLedgerTabProps {
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'
const LEVELS = [1, 2, 3, 4, 5] as const

export function CommissionLedgerTab({
  onInspectLineage,
}: CommissionLedgerTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [draftBeneficiaryId, setDraftBeneficiaryId] = useState('')
  const [appliedBeneficiaryId, setAppliedBeneficiaryId] = useState('')
  const [draftSourceUserId, setDraftSourceUserId] = useState('')
  const [appliedSourceUserId, setAppliedSourceUserId] = useState('')
  const [sourceTypeFilter, setSourceTypeFilter] = useState(ALL_VALUE)
  const [levelFilter, setLevelFilter] = useState(ALL_VALUE)
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)

  const [reverseTarget, setReverseTarget] =
    useState<AffiliateCommissionDTO | null>(null)
  const [isExporting, setIsExporting] = useState(false)

  const parsedBeneficiaryId = parsePositiveIntInput(appliedBeneficiaryId)
  const parsedSourceUserId = parsePositiveIntInput(appliedSourceUserId)
  const parsedSourceType =
    sourceTypeFilter === ALL_VALUE ? undefined : sourceTypeFilter
  const parsedLevel =
    levelFilter === ALL_VALUE ? undefined : Number.parseInt(levelFilter, 10)
  const parsedStatus =
    statusFilter === ALL_VALUE ? undefined : Number.parseInt(statusFilter, 10)

  const commissionsQuery = useQuery({
    queryKey: [
      'admin-agents',
      'commissions',
      page,
      PAGE_SIZE,
      parsedBeneficiaryId,
      parsedSourceUserId,
      parsedSourceType,
      parsedLevel,
      parsedStatus,
    ],
    queryFn: async () => {
      const res = await listAdminCommissions({
        p: page,
        page_size: PAGE_SIZE,
        beneficiary_user_id: parsedBeneficiaryId,
        source_user_id: parsedSourceUserId,
        source_type: parsedSourceType,
        level: parsedLevel,
        status: parsedStatus,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load commission ledger'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedBeneficiary = draftBeneficiaryId.trim()
    if (
      trimmedBeneficiary &&
      parsePositiveIntInput(trimmedBeneficiary) === undefined
    ) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    const trimmedSource = draftSourceUserId.trim()
    if (trimmedSource && parsePositiveIntInput(trimmedSource) === undefined) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    setAppliedBeneficiaryId(trimmedBeneficiary)
    setAppliedSourceUserId(trimmedSource)
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftBeneficiaryId('')
    setAppliedBeneficiaryId('')
    setDraftSourceUserId('')
    setAppliedSourceUserId('')
    setSourceTypeFilter(ALL_VALUE)
    setLevelFilter(ALL_VALUE)
    setStatusFilter(ALL_VALUE)
    setPage(1)
  }

  const handleExportCsv = async () => {
    setIsExporting(true)
    try {
      const filename = await exportAdminStatementCSV({
        type: 'commissions',
        agent_user_id: parsedBeneficiaryId,
      })
      toast.success(t('Exported {{filename}}', { filename }))
    } catch (error) {
      handleServerError(error, t('Failed to export CSV statement'))
    } finally {
      setIsExporting(false)
    }
  }

  const hasFilters =
    Boolean(appliedBeneficiaryId) ||
    Boolean(appliedSourceUserId) ||
    sourceTypeFilter !== ALL_VALUE ||
    levelFilter !== ALL_VALUE ||
    statusFilter !== ALL_VALUE

  const items = commissionsQuery.data?.items ?? []
  const total = commissionsQuery.data?.total ?? 0
  const totalSettled = commissionsQuery.data?.total_settled_quota ?? 0
  const totalReversed = commissionsQuery.data?.total_reversed_quota ?? 0

  return (
    <div className='space-y-4'>
      {/* Filtered Summary Strip */}
      <div className='border-border bg-card divide-border grid grid-cols-1 divide-y rounded-[2px] border sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Matched Records')}</div>
          <div className='font-display mt-1 text-lg font-bold tabular-nums'>
            {total.toLocaleString()}
          </div>
        </div>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Filtered Settled Quota')}</div>
          <div className='font-display mt-1 text-lg font-bold tabular-nums'>
            {formatQuota(totalSettled)}
          </div>
        </div>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Filtered Reversed Quota')}</div>
          <div className='font-display text-destructive mt-1 text-lg font-bold tabular-nums'>
            {formatQuota(totalReversed)}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <form
        onSubmit={handleApplySearch}
        className='border-border bg-card flex flex-wrap items-center gap-2 rounded-[2px] border p-3'
      >
        <Input
          type='number'
          min={1}
          value={draftBeneficiaryId}
          onChange={(e) => setDraftBeneficiaryId(e.target.value)}
          placeholder={t('Beneficiary User ID')}
          aria-label={t('Filter by beneficiary user ID')}
          className='h-8 w-40 rounded-[2px] font-mono text-xs'
        />
        <Input
          type='number'
          min={1}
          value={draftSourceUserId}
          onChange={(e) => setDraftSourceUserId(e.target.value)}
          placeholder={t('Source User ID')}
          aria-label={t('Filter by source user ID')}
          className='h-8 w-36 rounded-[2px] font-mono text-xs'
        />
        <Select
          value={sourceTypeFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setSourceTypeFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-44 rounded-[2px] text-xs'
            aria-label={t('Filter by source type')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Sources')}</SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.TOPUP}>
                {t('Online Top-Up')}
              </SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.SUBSCRIPTION}>
                {t('Subscription')}
              </SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.REDEMPTION}>
                {t('Redemption')}
              </SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.MANUAL_TOPUP}>
                {t('Manual Top-Up')}
              </SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.REGISTER_INVITER}>
                {t('Register (Inviter)')}
              </SelectItem>
              <SelectItem value={AFFILIATE_SOURCE_TYPE.REGISTER_INVITEE}>
                {t('Register (Invitee)')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={levelFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setLevelFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-28 rounded-[2px] text-xs'
            aria-label={t('Filter by level')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Levels')}</SelectItem>
              {LEVELS.map((level) => (
                <SelectItem key={level} value={String(level)}>
                  L{level}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setStatusFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-32 rounded-[2px] text-xs'
            aria-label={t('Filter by status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Statuses')}</SelectItem>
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

      {/* Ledger Table */}
      <div className='border-border bg-card rounded-[2px] border'>
        {commissionsQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['comm-1', 'comm-2', 'comm-3', 'comm-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {commissionsQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load commission ledger')}
              description={
                commissionsQuery.error instanceof Error
                  ? commissionsQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void commissionsQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!commissionsQuery.isLoading &&
        !commissionsQuery.isError &&
        items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Commission Records')}
              description={
                hasFilters
                  ? t('No commission entries matched the current filters.')
                  : t('Settled and reversed commission payouts will appear here.')
              }
            />
          </div>
        ) : null}

        {!commissionsQuery.isLoading &&
        !commissionsQuery.isError &&
        items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('ID / Event')}</TableHead>
                  <TableHead>{t('Beneficiary')}</TableHead>
                  <TableHead>{t('Source User')}</TableHead>
                  <TableHead>{t('Source / Ref')}</TableHead>
                  <TableHead>{t('Level / Rate')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Base / Commission')}
                  </TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Time / Remark')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => {
                  const canReverse = row.status === COMMISSION_STATUS.SETTLED
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <div className='flex flex-col'>
                          <span className='font-mono text-xs font-semibold'>
                            #{row.id}
                          </span>
                          <LongText className='text-muted-foreground max-w-[140px] font-mono text-[11px]'>
                            {row.event_key}
                          </LongText>
                        </div>
                      </TableCell>
                      <TableCell>
                        <button
                          type='button'
                          className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                          onClick={() =>
                            onInspectLineage(row.beneficiary_user_id)
                          }
                        >
                          <span className='font-medium'>
                            {row.beneficiary_username ||
                              `#${row.beneficiary_user_id}`}
                          </span>{' '}
                          <span className='text-muted-foreground font-mono'>
                            #{row.beneficiary_user_id}
                          </span>
                        </button>
                      </TableCell>
                      <TableCell>
                        <button
                          type='button'
                          className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                          onClick={() => onInspectLineage(row.source_user_id)}
                        >
                          <span className='font-medium'>
                            {row.source_username || `#${row.source_user_id}`}
                          </span>{' '}
                          <span className='text-muted-foreground font-mono'>
                            #{row.source_user_id}
                          </span>
                        </button>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col gap-0.5'>
                          <CommissionSourceBadge sourceType={row.source_type} />
                          {row.source_ref ? (
                            <LongText className='text-muted-foreground max-w-[140px] font-mono text-[11px]'>
                              {row.source_ref}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='font-mono text-xs tabular-nums'>
                        L{row.level} · {formatCommissionRate(row.rate)}
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex flex-col items-end font-mono text-xs tabular-nums'>
                          <span className='font-semibold'>
                            {formatQuota(row.commission_quota)}
                          </span>
                          <span className='text-muted-foreground text-[11px]'>
                            {t('Base: {{quota}}', {
                              quota: formatQuota(row.base_quota),
                            })}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <CommissionStatusBadge status={row.status} />
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-0.5'>
                          <span className='font-mono text-[11px]'>
                            {formatTimestampToDate(
                              row.settled_at || row.created_at
                            )}
                          </span>
                          {row.remark ? (
                            <LongText className='text-muted-foreground max-w-[160px] text-xs'>
                              {row.remark}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-right'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          disabled={!canReverse}
                          className='text-destructive hover:text-destructive h-7 rounded-[2px] px-2 font-mono text-[11px]'
                          onClick={() => setReverseTarget(row)}
                        >
                          <RotateCcw className='size-3.5' aria-hidden='true' />
                          {t('Reverse')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <TablePagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              isFetching={commissionsQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>

      <CommissionReverseDialog
        open={Boolean(reverseTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setReverseTarget(null)
        }}
        commission={reverseTarget}
        onSuccess={() => {
          void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
        }}
      />
    </div>
  )
}
