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
  Banknote,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LongText } from '@/components/long-text'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  approveAdminPayout,
  exportAdminStatementCSV,
  listAdminPayouts,
  payAdminPayout,
  rejectAdminPayout,
  updateAdminPayoutInvoice,
} from '../api'
import {
  formatCashSnapshot,
  getInvoiceTypeLabelKey,
  getPayoutMethodLabelKey,
  parsePositiveIntInput,
} from '../lib'
import {
  AGENT_TYPE,
  INVOICE_STATUS,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
  type AdminPayoutActionRequest,
  type AdminPayoutInvoiceRequest,
  type AffiliatePayoutDTO,
} from '../types'
import {
  AgentTypeBadge,
  InvoiceStatusBadge,
  PayoutStatusBadge,
} from './agent-badges'
import { TablePagination } from './table-pagination'

interface PayoutsTabProps {
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'

export function PayoutsTab({ onInspectLineage }: PayoutsTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [draftUserId, setDraftUserId] = useState('')
  const [appliedUserId, setAppliedUserId] = useState('')
  const [agentTypeFilter, setAgentTypeFilter] = useState(ALL_VALUE)
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE)
  const [methodFilter, setMethodFilter] = useState(ALL_VALUE)
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)
  const [isExporting, setIsExporting] = useState(false)

  const [approveTarget, setApproveTarget] =
    useState<AffiliatePayoutDTO | null>(null)
  const [invoiceTarget, setInvoiceTarget] =
    useState<AffiliatePayoutDTO | null>(null)
  const [payTarget, setPayTarget] = useState<AffiliatePayoutDTO | null>(null)
  const [rejectTarget, setRejectTarget] =
    useState<AffiliatePayoutDTO | null>(null)

  const parsedUserId = parsePositiveIntInput(appliedUserId)
  const parsedAgentType =
    agentTypeFilter === ALL_VALUE ? undefined : agentTypeFilter
  const parsedStatus = statusFilter === ALL_VALUE ? undefined : statusFilter
  const parsedMethod = methodFilter === ALL_VALUE ? undefined : methodFilter
  const parsedInvoiceStatus =
    invoiceStatusFilter === ALL_VALUE ? undefined : invoiceStatusFilter

  const payoutsQuery = useQuery({
    queryKey: [
      'admin-agents',
      'payouts',
      page,
      PAGE_SIZE,
      appliedKeyword,
      parsedUserId,
      parsedAgentType,
      parsedStatus,
      parsedMethod,
      parsedInvoiceStatus,
    ],
    queryFn: async () => {
      const res = await listAdminPayouts({
        p: page,
        page_size: PAGE_SIZE,
        user_id: parsedUserId,
        agent_type: parsedAgentType,
        status: parsedStatus,
        payout_method: parsedMethod,
        invoice_status: parsedInvoiceStatus,
        keyword: appliedKeyword || undefined,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load payout requests'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedUser = draftUserId.trim()
    if (trimmedUser && parsePositiveIntInput(trimmedUser) === undefined) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    setAppliedKeyword(draftKeyword.trim())
    setAppliedUserId(trimmedUser)
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftKeyword('')
    setAppliedKeyword('')
    setDraftUserId('')
    setAppliedUserId('')
    setAgentTypeFilter(ALL_VALUE)
    setStatusFilter(ALL_VALUE)
    setMethodFilter(ALL_VALUE)
    setInvoiceStatusFilter(ALL_VALUE)
    setPage(1)
  }

  const handleExportCsv = async () => {
    setIsExporting(true)
    try {
      const filename = await exportAdminStatementCSV({
        type: 'payouts',
        agent_user_id: parsedUserId,
      })
      toast.success(t('Exported {{filename}}', { filename }))
    } catch (error) {
      handleServerError(error, t('Failed to export CSV statement'))
    } finally {
      setIsExporting(false)
    }
  }

  const handleMutated = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
  }

  const hasFilters =
    Boolean(appliedKeyword) ||
    Boolean(appliedUserId) ||
    agentTypeFilter !== ALL_VALUE ||
    statusFilter !== ALL_VALUE ||
    methodFilter !== ALL_VALUE ||
    invoiceStatusFilter !== ALL_VALUE

  const items = payoutsQuery.data?.items ?? []
  const total = payoutsQuery.data?.total ?? 0
  const totalEscrowed = payoutsQuery.data?.total_escrowed_quota ?? 0
  const totalPaid = payoutsQuery.data?.total_paid_quota ?? 0

  return (
    <div className='space-y-4'>
      {/* Summary KPI Strip */}
      <div className='border-border bg-card divide-border grid grid-cols-1 divide-y rounded-[2px] border sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Matched Payout Requests')}</div>
          <div className='font-display mt-1 text-lg font-bold tabular-nums'>
            {total.toLocaleString()}
          </div>
        </div>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Filtered Escrowed Quota')}</div>
          <div className='font-display text-warning mt-1 text-lg font-bold tabular-nums'>
            {formatQuota(totalEscrowed)}
          </div>
        </div>
        <div className='px-4 py-3'>
          <div className='lyber-eyebrow'>{t('Filtered Paid Quota')}</div>
          <div className='font-display text-success mt-1 text-lg font-bold tabular-nums'>
            {formatQuota(totalPaid)}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <form
        onSubmit={handleApplySearch}
        className='border-border bg-card flex flex-wrap items-center gap-2 rounded-[2px] border p-3'
      >
        <Input
          type='text'
          value={draftKeyword}
          onChange={(e) => setDraftKeyword(e.target.value)}
          placeholder={t(
            'Search payout no, username, account, or invoice title...'
          )}
          aria-label={t('Search payouts')}
          className='h-8 min-w-[200px] flex-1 rounded-[2px] text-xs'
        />
        <Input
          type='number'
          min={1}
          value={draftUserId}
          onChange={(e) => setDraftUserId(e.target.value)}
          placeholder={t('Agent User ID')}
          aria-label={t('Filter by user ID')}
          className='h-8 w-32 rounded-[2px] font-mono text-xs'
        />
        <Select
          value={agentTypeFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setAgentTypeFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-32 rounded-[2px] text-xs'
            aria-label={t('Filter by agent mode')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Modes')}</SelectItem>
              <SelectItem value={AGENT_TYPE.PERSONAL}>
                {t('Personal')}
              </SelectItem>
              <SelectItem value={AGENT_TYPE.ENTERPRISE}>
                {t('Enterprise')}
              </SelectItem>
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
            aria-label={t('Filter by payout status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Statuses')}</SelectItem>
              <SelectItem value={PAYOUT_STATUS.PENDING}>
                {t('Pending')}
              </SelectItem>
              <SelectItem value={PAYOUT_STATUS.APPROVED}>
                {t('Approved')}
              </SelectItem>
              <SelectItem value={PAYOUT_STATUS.PAID}>{t('Paid')}</SelectItem>
              <SelectItem value={PAYOUT_STATUS.REJECTED}>
                {t('Rejected')}
              </SelectItem>
              <SelectItem value={PAYOUT_STATUS.CANCELLED}>
                {t('Cancelled')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={methodFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setMethodFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-36 rounded-[2px] text-xs'
            aria-label={t('Filter by payout method')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Methods')}</SelectItem>
              <SelectItem value={PAYOUT_METHOD.ALIPAY}>
                {t('Alipay')}
              </SelectItem>
              <SelectItem value={PAYOUT_METHOD.WECHAT}>
                {t('WeChat Pay')}
              </SelectItem>
              <SelectItem value={PAYOUT_METHOD.PERSONAL_BANK}>
                {t('Personal Bank')}
              </SelectItem>
              <SelectItem value={PAYOUT_METHOD.CORPORATE_BANK}>
                {t('Corporate Bank')}
              </SelectItem>
              <SelectItem value={PAYOUT_METHOD.USDT}>{t('USDT')}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={invoiceStatusFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setInvoiceStatusFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-40 rounded-[2px] text-xs'
            aria-label={t('Filter by invoice status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Invoices')}</SelectItem>
              <SelectItem value={INVOICE_STATUS.NOT_REQUIRED}>
                {t('Not Required')}
              </SelectItem>
              <SelectItem value={INVOICE_STATUS.PENDING}>
                {t('Invoice Pending')}
              </SelectItem>
              <SelectItem value={INVOICE_STATUS.RECEIVED}>
                {t('Invoice Received')}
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

      {/* Table Surface */}
      <div className='border-border bg-card rounded-[2px] border'>
        {payoutsQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['po-1', 'po-2', 'po-3', 'po-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {payoutsQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load payout requests')}
              description={
                payoutsQuery.error instanceof Error
                  ? payoutsQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void payoutsQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!payoutsQuery.isLoading &&
        !payoutsQuery.isError &&
        items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Payout Requests')}
              description={
                hasFilters
                  ? t('No payout requests matched the current filters.')
                  : t(
                      'Personal and Enterprise settlement payout requests will appear here.'
                    )
              }
            />
          </div>
        ) : null}

        {!payoutsQuery.isLoading && !payoutsQuery.isError && items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Payout No / Time')}</TableHead>
                  <TableHead>{t('Agent')}</TableHead>
                  <TableHead className='text-right'>{t('Amount')}</TableHead>
                  <TableHead>{t('Method & Account')}</TableHead>
                  <TableHead>{t('Invoicing')}</TableHead>
                  <TableHead>{t('Status / Reference')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((po) => {
                  const isPending = po.status === PAYOUT_STATUS.PENDING
                  const isApproved = po.status === PAYOUT_STATUS.APPROVED
                  const canPayOrReject = isPending || isApproved
                  const canUpdateInvoice =
                    po.status !== PAYOUT_STATUS.REJECTED &&
                    po.status !== PAYOUT_STATUS.CANCELLED

                  return (
                    <TableRow key={po.id}>
                      <TableCell>
                        <div className='flex flex-col gap-0.5'>
                          <span className='font-mono text-xs font-semibold'>
                            {po.payout_no}
                          </span>
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            {formatTimestampToDate(po.created_at)}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col gap-0.5'>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            <button
                              type='button'
                              className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                              onClick={() => onInspectLineage(po.user_id)}
                            >
                              <span className='font-medium'>
                                {po.username || `#${po.user_id}`}
                              </span>{' '}
                              <span className='text-muted-foreground font-mono'>
                                #{po.user_id}
                              </span>
                            </button>
                            <AgentTypeBadge agentType={po.agent_type} />
                          </div>
                          {po.company_name ? (
                            <span className='text-info text-xs font-medium'>
                              {po.company_name}
                            </span>
                          ) : null}
                          {po.submitted_by_user_id > 0 &&
                          po.submitted_by_user_id !== po.user_id ? (
                            <span className='text-muted-foreground font-mono text-[11px]'>
                              {t('Submitted by: {{user}}', {
                                user:
                                  po.submitted_by_username ||
                                  `#${po.submitted_by_user_id}`,
                              })}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex flex-col items-end font-mono text-xs tabular-nums'>
                          <span className='font-semibold'>
                            {formatQuota(po.quota_amount)}
                          </span>
                          <span className='text-muted-foreground text-[11px]'>
                            {formatCashSnapshot(po.cash_amount, po.currency)}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[200px] flex-col gap-0.5 text-xs'>
                          <span className='font-medium'>
                            {t(getPayoutMethodLabelKey(po.payout_method))}
                          </span>
                          <LongText className='text-muted-foreground max-w-[190px] text-[11px]'>
                            {`${po.account_name} · ${po.account_no}`}
                          </LongText>
                          {po.bank_name ? (
                            <LongText className='text-muted-foreground max-w-[190px] text-[11px]'>
                              {po.bank_branch
                                ? `${po.bank_name} (${po.bank_branch})`
                                : po.bank_name}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-1 text-xs'>
                          <InvoiceStatusBadge status={po.invoice_status} />
                          <span className='text-muted-foreground text-[11px]'>
                            {t(getInvoiceTypeLabelKey(po.invoice_type))}
                          </span>
                          {po.invoice_no ? (
                            <span className='font-mono text-[11px]'>
                              {t('No: {{no}}', { no: po.invoice_no })}
                            </span>
                          ) : null}
                          {po.invoice_title ? (
                            <LongText className='text-muted-foreground max-w-[170px] text-[11px]'>
                              {po.invoice_title}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-1'>
                          <PayoutStatusBadge status={po.status} />
                          {po.payment_reference ? (
                            <LongText className='text-muted-foreground max-w-[170px] font-mono text-[11px]'>
                              {t('Ref: {{ref}}', { ref: po.payment_reference })}
                            </LongText>
                          ) : null}
                          {po.review_note ? (
                            <LongText className='text-muted-foreground max-w-[170px] text-xs'>
                              {po.review_note}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex flex-wrap items-center justify-end gap-1'>
                          {isPending ? (
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                              onClick={() => setApproveTarget(po)}
                            >
                              <CheckCircle2
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              {t('Approve')}
                            </Button>
                          ) : null}
                          {canUpdateInvoice ? (
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                              onClick={() => setInvoiceTarget(po)}
                            >
                              <FileText
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              {t('Invoice')}
                            </Button>
                          ) : null}
                          {canPayOrReject ? (
                            <>
                              <Button
                                type='button'
                                size='sm'
                                className='h-7 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] px-2 font-mono text-[11px] font-semibold text-[#0b0b0a] hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                                onClick={() => setPayTarget(po)}
                              >
                                <Banknote
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                                {t('Mark Paid')}
                              </Button>
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='text-destructive hover:text-destructive h-7 rounded-[2px] px-2 font-mono text-[11px]'
                                onClick={() => setRejectTarget(po)}
                              >
                                <XCircle
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                                {t('Reject')}
                              </Button>
                            </>
                          ) : null}
                        </div>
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
              isFetching={payoutsQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>

      {/* Approve Dialog */}
      <ApprovePayoutDialog
        payout={approveTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setApproveTarget(null)
        }}
        onSuccess={handleMutated}
      />

      {/* Invoice Update Dialog */}
      <UpdateInvoiceDialog
        payout={invoiceTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setInvoiceTarget(null)
        }}
        onSuccess={handleMutated}
      />

      {/* Mark Paid Dialog */}
      <MarkPaidDialog
        payout={payTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPayTarget(null)
        }}
        onSuccess={handleMutated}
      />

      {/* Reject & Refund Dialog */}
      <RejectPayoutDialog
        payout={rejectTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRejectTarget(null)
        }}
        onSuccess={handleMutated}
      />
    </div>
  )
}

function ApprovePayoutDialog({
  payout,
  onOpenChange,
  onSuccess,
}: {
  payout: AffiliatePayoutDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const [reviewNote, setReviewNote] = useState('')
  const [invoiceStatus, setInvoiceStatus] = useState('')
  const [invoiceNo, setInvoiceNo] = useState('')

  useEffect(() => {
    if (payout) {
      setReviewNote(payout.review_note ?? '')
      setInvoiceStatus(payout.invoice_status || INVOICE_STATUS.NOT_REQUIRED)
      setInvoiceNo(payout.invoice_no ?? '')
    }
  }, [payout])

  const mutation = useMutation({
    mutationFn: async ({
      payoutId,
      payload,
    }: {
      payoutId: number
      payload: AdminPayoutActionRequest
    }) => requireServerSuccess(await approveAdminPayout(payoutId, payload)),
    onSuccess: () => {
      toast.success(t('Payout approved for disbursement'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to approve payout'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!payout) return
    mutation.mutate({
      payoutId: payout.id,
      payload: {
        review_note: reviewNote.trim(),
        invoice_status: invoiceStatus || undefined,
        invoice_no: invoiceNo.trim() || undefined,
      },
    })
  }

  return (
    <Dialog
      open={Boolean(payout)}
      onOpenChange={onOpenChange}
      title={t('Approve Payout {{no}}', { no: payout?.payout_no ?? '' })}
      description={t(
        'Move this payout from Pending to Approved while quota stays safely escrowed until marked paid.'
      )}
      contentClassName='rounded-[2px] sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='approve-payout-form'
            disabled={mutation.isPending || !payout}
            className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Approve Payout')}
          </Button>
        </>
      }
    >
      <form
        id='approve-payout-form'
        onSubmit={handleSubmit}
        className='space-y-3'
      >
        <div className='space-y-1.5'>
          <Label htmlFor='approve-payout-inv-status'>{t('Invoice Status')}</Label>
          <Select
            value={invoiceStatus}
            onValueChange={(value) => {
              if (value !== null) setInvoiceStatus(value)
            }}
          >
            <SelectTrigger
              id='approve-payout-inv-status'
              className='w-full rounded-[2px]'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={INVOICE_STATUS.NOT_REQUIRED}>
                  {t('Not Required')}
                </SelectItem>
                <SelectItem value={INVOICE_STATUS.PENDING}>
                  {t('Invoice Pending')}
                </SelectItem>
                <SelectItem value={INVOICE_STATUS.RECEIVED}>
                  {t('Invoice Received')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='approve-payout-inv-no'>
            {t('Invoice Number (Optional)')}
          </Label>
          <Input
            id='approve-payout-inv-no'
            value={invoiceNo}
            onChange={(e) => setInvoiceNo(e.target.value)}
            maxLength={64}
            className='rounded-[2px] font-mono text-xs'
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='approve-payout-note'>{t('Review Note')}</Label>
          <Textarea
            id='approve-payout-note'
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            rows={2}
            maxLength={255}
            className='rounded-[2px]'
          />
        </div>
      </form>
    </Dialog>
  )
}

function UpdateInvoiceDialog({
  payout,
  onOpenChange,
  onSuccess,
}: {
  payout: AffiliatePayoutDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const [invoiceStatus, setInvoiceStatus] = useState<string>(
    INVOICE_STATUS.PENDING
  )
  const [invoiceNo, setInvoiceNo] = useState('')

  useEffect(() => {
    if (payout) {
      setInvoiceStatus(payout.invoice_status || INVOICE_STATUS.NOT_REQUIRED)
      setInvoiceNo(payout.invoice_no ?? '')
    }
  }, [payout])

  const mutation = useMutation({
    mutationFn: async ({
      payoutId,
      payload,
    }: {
      payoutId: number
      payload: AdminPayoutInvoiceRequest
    }) =>
      requireServerSuccess(await updateAdminPayoutInvoice(payoutId, payload)),
    onSuccess: () => {
      toast.success(t('Payout invoice status updated'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to update invoice status'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!payout) return
    mutation.mutate({
      payoutId: payout.id,
      payload: {
        invoice_status: invoiceStatus,
        invoice_no: invoiceNo.trim(),
      },
    })
  }

  return (
    <Dialog
      open={Boolean(payout)}
      onOpenChange={onOpenChange}
      title={t('Update Invoice Status — {{no}}', {
        no: payout?.payout_no ?? '',
      })}
      description={t(
        'Track VAT invoice receipt and record the verified invoice number for accounting reconciliation.'
      )}
      contentClassName='rounded-[2px] sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='update-payout-invoice-form'
            disabled={mutation.isPending || !payout}
            className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Save Invoice')}
          </Button>
        </>
      }
    >
      <form
        id='update-payout-invoice-form'
        onSubmit={handleSubmit}
        className='space-y-3'
      >
        {payout && (payout.invoice_title || payout.invoice_tax_id) ? (
          <div className='border-border bg-muted/30 grid grid-cols-2 gap-2 rounded-[2px] border p-2.5 text-xs'>
            <div>
              <div className='lyber-eyebrow'>{t('Invoice Title')}</div>
              <div className='mt-0.5 font-medium'>
                {payout.invoice_title || '—'}
              </div>
            </div>
            <div>
              <div className='lyber-eyebrow'>{t('Invoice Tax ID')}</div>
              <div className='mt-0.5 font-mono'>
                {payout.invoice_tax_id || '—'}
              </div>
            </div>
          </div>
        ) : null}

        <div className='space-y-1.5'>
          <Label htmlFor='update-invoice-status'>{t('Invoice Status')}</Label>
          <Select
            value={invoiceStatus}
            onValueChange={(value) => {
              if (value !== null) setInvoiceStatus(value)
            }}
          >
            <SelectTrigger
              id='update-invoice-status'
              className='w-full rounded-[2px]'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={INVOICE_STATUS.NOT_REQUIRED}>
                  {t('Not Required')}
                </SelectItem>
                <SelectItem value={INVOICE_STATUS.PENDING}>
                  {t('Invoice Pending')}
                </SelectItem>
                <SelectItem value={INVOICE_STATUS.RECEIVED}>
                  {t('Invoice Received')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='update-invoice-no'>{t('Invoice Number')}</Label>
          <Input
            id='update-invoice-no'
            value={invoiceNo}
            onChange={(e) => setInvoiceNo(e.target.value)}
            maxLength={64}
            placeholder={t('e.g. INV-2026-0001')}
            className='rounded-[2px] font-mono text-xs'
          />
        </div>
      </form>
    </Dialog>
  )
}

function MarkPaidDialog({
  payout,
  onOpenChange,
  onSuccess,
}: {
  payout: AffiliatePayoutDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const [paymentReference, setPaymentReference] = useState('')
  const [invoiceNo, setInvoiceNo] = useState('')
  const [confirmInvoiceReceived, setConfirmInvoiceReceived] = useState(false)
  const [reviewNote, setReviewNote] = useState('')

  useEffect(() => {
    if (payout) {
      setPaymentReference(payout.payment_reference ?? '')
      setInvoiceNo(payout.invoice_no ?? '')
      setConfirmInvoiceReceived(
        payout.invoice_status === INVOICE_STATUS.RECEIVED
      )
      setReviewNote(payout.review_note ?? '')
    }
  }, [payout])

  const mutation = useMutation({
    mutationFn: async ({
      payoutId,
      payload,
    }: {
      payoutId: number
      payload: AdminPayoutActionRequest
    }) => requireServerSuccess(await payAdminPayout(payoutId, payload)),
    onSuccess: () => {
      toast.success(t('Payout marked as paid'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to mark payout as paid'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!payout) return
    mutation.mutate({
      payoutId: payout.id,
      payload: {
        payment_reference: paymentReference.trim(),
        invoice_no: invoiceNo.trim() || undefined,
        confirm_invoice_received: confirmInvoiceReceived,
        review_note: reviewNote.trim() || undefined,
      },
    })
  }

  return (
    <Dialog
      open={Boolean(payout)}
      onOpenChange={onOpenChange}
      title={t('Mark Payout Paid — {{no}}', { no: payout?.payout_no ?? '' })}
      description={t(
        'Record the settlement transfer reference and finalize this disbursement.'
      )}
      contentClassName='rounded-[2px] sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='mark-paid-form'
            disabled={mutation.isPending || !payout}
            className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <Banknote className='size-3.5' aria-hidden='true' />
            )}
            {t('Confirm Paid')}
          </Button>
        </>
      }
    >
      {payout ? (
        <form id='mark-paid-form' onSubmit={handleSubmit} className='space-y-3'>
          <div className='border-border bg-muted/30 grid grid-cols-2 gap-2 rounded-[2px] border p-2.5 text-xs'>
            <div>
              <div className='lyber-eyebrow'>{t('Quota Amount')}</div>
              <div className='mt-0.5 font-mono font-semibold'>
                {formatQuota(payout.quota_amount)}
              </div>
            </div>
            <div>
              <div className='lyber-eyebrow'>{t('Cash Snapshot')}</div>
              <div className='mt-0.5 font-mono font-semibold'>
                {formatCashSnapshot(payout.cash_amount, payout.currency)}
              </div>
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='pay-reference'>{t('Payment Reference')}</Label>
            <Input
              id='pay-reference'
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              maxLength={128}
              placeholder={t('Bank wire ID, Alipay txn ID, or TxHash...')}
              className='rounded-[2px] font-mono text-xs'
            />
          </div>

          {payout.agent_type === AGENT_TYPE.ENTERPRISE ? (
            <>
              <div className='space-y-1.5'>
                <Label htmlFor='pay-invoice-no'>
                  {t('Invoice Number (Optional)')}
                </Label>
                <Input
                  id='pay-invoice-no'
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                  maxLength={64}
                  className='rounded-[2px] font-mono text-xs'
                />
              </div>

              <div className='border-border flex items-center justify-between gap-3 rounded-[2px] border p-2.5'>
                <div className='space-y-0.5'>
                  <Label htmlFor='pay-confirm-invoice'>
                    {t('Confirm Corporate Invoice Received')}
                  </Label>
                  <p className='text-muted-foreground text-[11px]'>
                    {t(
                      'Required before marking Enterprise payouts paid when corporate invoicing is enforced.'
                    )}
                  </p>
                </div>
                <Switch
                  id='pay-confirm-invoice'
                  checked={confirmInvoiceReceived}
                  onCheckedChange={setConfirmInvoiceReceived}
                />
              </div>
            </>
          ) : null}

          <div className='space-y-1.5'>
            <Label htmlFor='pay-review-note'>{t('Settlement Note')}</Label>
            <Textarea
              id='pay-review-note'
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              rows={2}
              maxLength={255}
              className='rounded-[2px]'
            />
          </div>
        </form>
      ) : null}
    </Dialog>
  )
}

function RejectPayoutDialog({
  payout,
  onOpenChange,
  onSuccess,
}: {
  payout: AffiliatePayoutDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const [reviewNote, setReviewNote] = useState('')

  useEffect(() => {
    if (payout) {
      setReviewNote('')
    }
  }, [payout])

  const mutation = useMutation({
    mutationFn: async ({
      payoutId,
      payload,
    }: {
      payoutId: number
      payload: AdminPayoutActionRequest
    }) => requireServerSuccess(await rejectAdminPayout(payoutId, payload)),
    onSuccess: () => {
      toast.success(
        t('Payout rejected and escrowed quota refunded to affiliate rewards')
      )
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to reject payout'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!payout) return
    mutation.mutate({
      payoutId: payout.id,
      payload: {
        review_note: reviewNote.trim(),
      },
    })
  }

  return (
    <Dialog
      open={Boolean(payout)}
      onOpenChange={onOpenChange}
      title={t('Reject Payout {{no}}', { no: payout?.payout_no ?? '' })}
      description={t(
        'Rejecting this payout cancels disbursement and atomically refunds the escrowed quota.'
      )}
      contentClassName='rounded-[2px] sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='reject-payout-form'
            variant='destructive'
            disabled={mutation.isPending || !payout}
            className='rounded-[2px] font-mono text-xs uppercase'
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <XCircle className='size-3.5' aria-hidden='true' />
            )}
            {t('Reject & Refund')}
          </Button>
        </>
      }
    >
      {payout ? (
        <form
          id='reject-payout-form'
          onSubmit={handleSubmit}
          className='space-y-3'
        >
          <Alert variant='destructive' className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'Escrowed amount {{quota}} will be atomically refunded back to user #{{userId}} affiliate reward balance (aff_quota).',
                {
                  quota: formatQuota(payout.quota_amount),
                  userId: payout.user_id,
                }
              )}
            </AlertDescription>
          </Alert>

          <div className='space-y-1.5'>
            <Label htmlFor='reject-payout-note'>{t('Rejection Reason')}</Label>
            <Textarea
              id='reject-payout-note'
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              rows={3}
              maxLength={255}
              placeholder={t(
                'e.g. Invalid bank account details or invoice mismatch...'
              )}
              className='rounded-[2px]'
            />
          </div>
        </form>
      ) : null}
    </Dialog>
  )
}
