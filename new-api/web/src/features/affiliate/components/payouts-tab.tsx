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
  FileSpreadsheet,
  Lock,
  Loader2,
  Plus,
  RefreshCw,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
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
import { getCurrencyFractionDigits } from '@/lib/currency'
import {
  formatQuota,
  formatTimestampToDate,
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  cancelAffiliatePayout,
  createAffiliatePayout,
  listAffiliatePayouts,
  submitAffiliatePayoutInvoice,
} from '../api'
import {
  AFFILIATE_PERM,
  DEFAULT_AFFILIATE_PAGE_SIZE,
  getInvoiceStatusMeta,
  getInvoiceTypeLabelKey,
  getPayoutMethodLabelKey,
  getPayoutStatusMeta,
  hasAffiliatePermission,
  INVOICE_STATUS,
  INVOICE_TYPE,
  isEnterpriseAgentOverview,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  AffiliatePayoutDTO,
  CreateAffiliatePayoutRequest,
} from '../types'
import { AffiliatePaginationBar } from './pagination-bar'

interface PayoutsTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
  onChanged: () => void
}

function getAvailableMethodsForOverview(
  overview: AffiliateOverviewResponse,
  isEnterprise: boolean
): string[] {
  const configured = Array.isArray(overview.payout_methods)
    ? overview.payout_methods
    : [
        PAYOUT_METHOD.ALIPAY,
        PAYOUT_METHOD.WECHAT,
        PAYOUT_METHOD.PERSONAL_BANK,
        PAYOUT_METHOD.CORPORATE_BANK,
        PAYOUT_METHOD.USDT,
      ]
  return configured.filter(
    (method) => isEnterprise || method !== PAYOUT_METHOD.CORPORATE_BANK
  )
}

export function PayoutsTab({ overview, agentId, onChanged }: PayoutsTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const isEnterprise = isEnterpriseAgentOverview(overview)
  const canWrite = hasAffiliatePermission(overview, AFFILIATE_PERM.PAYOUTS_WRITE)
  const payoutEnabled = Boolean(overview.payout_enabled)
  const complianceConfirmed = overview.payment_compliance_confirmed
  const minPayoutQuota = Math.max(1, overview.payout_min_quota ?? 1)
  const availableMethods = getAvailableMethodsForOverview(overview, isEnterprise)

  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [methodFilter, setMethodFilter] = useState<string>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)

  const [requestOpen, setRequestOpen] = useState(false)
  const [cancellingPayout, setCancellingPayout] =
    useState<AffiliatePayoutDTO | null>(null)
  const [invoicingPayout, setInvoicingPayout] =
    useState<AffiliatePayoutDTO | null>(null)

  const payoutsQuery = useQuery({
    queryKey: [
      'affiliate',
      'payouts',
      agentId ?? 0,
      { statusFilter, methodFilter, page, pageSize },
    ],
    queryFn: async () => {
      const res = await listAffiliatePayouts(
        {
          status: statusFilter === 'all' ? undefined : statusFilter,
          payout_method: methodFilter === 'all' ? undefined : methodFilter,
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load payout requests'))
      }
      return res.data
    },
    retry: false,
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['affiliate', 'payouts'] })
    onChanged()
  }

  const cancelMutation = useMutation({
    mutationFn: async (payoutId: number) => {
      const res = await cancelAffiliatePayout(payoutId, undefined, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to cancel payout request'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(
        t('Payout request cancelled and escrowed rewards refunded')
      )
      setCancellingPayout(null)
      refreshAll()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to cancel payout request'))
    },
  })

  const data = payoutsQuery.data
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const escrowedTotal =
    data?.total_escrowed_quota ?? overview.escrowed_payout_quota ?? 0

  const canRequestPayout =
    canWrite &&
    payoutEnabled &&
    complianceConfirmed &&
    availableMethods.length > 0 &&
    overview.aff_quota >= minPayoutQuota

  const columns: StaticDataTableColumn<AffiliatePayoutDTO>[] = [
    {
      id: 'payout_no',
      header: t('Payout No'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <code className='font-mono text-xs font-semibold'>
            {row.payout_no}
          </code>
          <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
            {formatTimestampToDate(row.created_at)}
          </div>
        </div>
      ),
    },
    {
      id: 'amount',
      header: t('Amount'),
      cell: (row) => (
        <div className='font-mono text-xs tabular-nums'>
          <div className='font-semibold'>{formatQuota(row.quota_amount)}</div>
          <div className='text-muted-foreground text-[11px]'>
            {row.cash_amount.toFixed(2)} {row.currency}
          </div>
        </div>
      ),
    },
    {
      id: 'method',
      header: t('Method & Beneficiary'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5 text-xs'>
          <Badge
            variant='outline'
            className='rounded-[2px] font-mono text-[10px] uppercase'
          >
            {t(getPayoutMethodLabelKey(row.payout_method))}
          </Badge>
          <div className='truncate font-medium'>{row.account_name}</div>
          <div className='text-muted-foreground truncate font-mono text-[11px]'>
            {row.account_no}
            {row.bank_name ? ` · ${row.bank_name}` : ''}
          </div>
        </div>
      ),
    },
    {
      id: 'invoice',
      header: t('Invoice'),
      cell: (row) => {
        if (!row.invoice_type || row.invoice_type === INVOICE_TYPE.NONE) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }
        const invMeta = getInvoiceStatusMeta(row.invoice_status)
        return (
          <div className='space-y-1'>
            <div className='flex flex-wrap items-center gap-1'>
              <Badge
                variant='secondary'
                className='rounded-[2px] font-mono text-[10px]'
              >
                {t(getInvoiceTypeLabelKey(row.invoice_type))}
              </Badge>
              <StatusBadge
                label={t(invMeta.labelKey)}
                variant={invMeta.variant}
                copyable={false}
              />
            </div>
            {row.invoice_no ? (
              <div className='text-muted-foreground font-mono text-[11px]'>
                #{row.invoice_no}
              </div>
            ) : null}
          </div>
        )
      },
    },
    {
      id: 'status',
      header: t('Status'),
      cell: (row) => {
        const meta = getPayoutStatusMeta(row.status)
        return (
          <div className='space-y-1'>
            <StatusBadge
              label={t(meta.labelKey)}
              variant={meta.variant}
              copyable={false}
            />
            {row.payment_reference ? (
              <div className='text-muted-foreground font-mono text-[11px]'>
                {t('Ref: {{ref}}', { ref: row.payment_reference })}
              </div>
            ) : null}
            {row.review_note ? (
              <div className='text-muted-foreground max-w-44 truncate text-[11px]'>
                {row.review_note}
              </div>
            ) : null}
          </div>
        )
      },
    },
    {
      id: 'actions',
      header: t('Actions'),
      className: 'text-right',
      cellClassName: 'text-right',
      cell: (row) => {
        if (!canWrite) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }
        const canSubmitInvoice =
          row.invoice_type !== INVOICE_TYPE.NONE &&
          row.invoice_status !== INVOICE_STATUS.NOT_REQUIRED &&
          (row.status === PAYOUT_STATUS.PENDING ||
            row.status === PAYOUT_STATUS.APPROVED)
        const canCancel = row.status === PAYOUT_STATUS.PENDING
        if (!canSubmitInvoice && !canCancel) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }
        return (
          <div className='flex items-center justify-end gap-1.5'>
            {canSubmitInvoice ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => setInvoicingPayout(row)}
              >
                <FileSpreadsheet className='size-3' aria-hidden='true' />
                {row.invoice_no
                  ? t('Update Invoice')
                  : t('Submit Invoice No')}
              </Button>
            ) : null}
            {canCancel ? (
              <Button
                type='button'
                variant='ghost'
                size='xs'
                className='text-destructive hover:text-destructive'
                onClick={() => setCancellingPayout(row)}
              >
                <XCircle className='size-3' aria-hidden='true' />
                {t('Cancel')}
              </Button>
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <div className='space-y-4'>
      {!complianceConfirmed ? (
        <Alert className='rounded-[2px]'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('Compliance confirmation pending')}</AlertTitle>
          <AlertDescription>
            {t(
              'Payment compliance confirmation is required before requesting payouts.'
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {complianceConfirmed && !payoutEnabled ? (
        <Alert className='rounded-[2px]'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('Payouts currently disabled')}</AlertTitle>
          <AlertDescription>
            {t(
              'Cash payout requests are currently disabled by the site administrator. You can still transfer available rewards to your wallet balance.'
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* KPI Strip */}
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-3'>
        <div className='min-w-0 rounded-[2px] border border-[#0b0b0a]/25 bg-[var(--lyber-accent,#ffd700)] p-4 text-[#0b0b0a]'>
          <div className='flex items-center justify-between gap-2'>
            <span className='font-mono text-[11px] font-semibold tracking-[0.09em] text-[#0b0b0a]/75 uppercase'>
              {t('Available for Payout')}
            </span>
            <Banknote className='size-4 shrink-0' aria-hidden='true' />
          </div>
          <div className='font-display mt-2 text-2xl font-extrabold tabular-nums'>
            {formatQuota(overview.aff_quota)}
          </div>
          <div className='mt-1 font-mono text-[11px] text-[#0b0b0a]/75 tabular-nums'>
            {t('Min payout: {{amount}}', {
              amount: formatQuota(minPayoutQuota),
            })}
          </div>
        </div>

        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Escrowed in Payouts')}</span>
            <Lock
              className='text-muted-foreground size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='font-display mt-2 text-2xl font-bold tabular-nums'>
            {formatQuota(escrowedTotal)}
          </div>
          <div className='text-muted-foreground mt-1 font-mono text-[11px]'>
            {t('Reserved for pending & approved settlements')}
          </div>
        </div>

        <div className='border-border bg-card min-w-0 rounded-[2px] border p-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='lyber-eyebrow'>{t('Total Paid Out')}</span>
            <CheckCircle2
              className='text-success size-4 shrink-0'
              aria-hidden='true'
            />
          </div>
          <div className='font-display mt-2 text-2xl font-bold tabular-nums'>
            {formatQuota(data?.total_paid_quota ?? 0)}
          </div>
          <div className='text-muted-foreground mt-1 font-mono text-[11px]'>
            {isEnterprise && overview.enterprise_require_invoice
              ? t('VAT invoice required for enterprise settlements')
              : t('Completed cash settlements')}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <Select
            items={[
              { value: 'all', label: t('All Statuses') },
              { value: PAYOUT_STATUS.PENDING, label: t('Pending') },
              { value: PAYOUT_STATUS.APPROVED, label: t('Approved') },
              { value: PAYOUT_STATUS.PAID, label: t('Paid') },
              { value: PAYOUT_STATUS.REJECTED, label: t('Rejected') },
              { value: PAYOUT_STATUS.CANCELLED, label: t('Cancelled') },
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
            items={[
              { value: 'all', label: t('All Methods') },
              ...availableMethods.map((method) => ({
                value: method,
                label: t(getPayoutMethodLabelKey(method)),
              })),
            ]}
            value={methodFilter}
            onValueChange={(value) => {
              if (value) {
                setMethodFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-48 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Methods')}</SelectItem>
                {availableMethods.map((method) => (
                  <SelectItem key={method} value={method}>
                    {t(getPayoutMethodLabelKey(method))}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void payoutsQuery.refetch()}
            disabled={payoutsQuery.isFetching}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                payoutsQuery.isFetching && 'animate-spin'
              )}
              aria-hidden='true'
            />
            {t('Refresh')}
          </Button>
          {canWrite ? (
            <Button
              type='button'
              size='sm'
              disabled={!canRequestPayout}
              onClick={() => setRequestOpen(true)}
            >
              <Plus className='size-3.5' aria-hidden='true' />
              {t('Request Payout')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Payout Table */}
      {payoutsQuery.isLoading ? (
        <div className='space-y-2'>
          <Skeleton className='h-12 w-full rounded-[2px]' />
          <Skeleton className='h-12 w-full rounded-[2px]' />
        </div>
      ) : null}

      {payoutsQuery.isError ? (
        <ErrorState
          title={t('Failed to load payout requests')}
          description={
            payoutsQuery.error instanceof Error
              ? payoutsQuery.error.message
              : undefined
          }
          onRetry={() => void payoutsQuery.refetch()}
        />
      ) : null}

      {!payoutsQuery.isLoading && !payoutsQuery.isError ? (
        <div className='space-y-3'>
          <StaticDataTable
            columns={columns}
            data={items}
            getRowKey={(row) => row.id}
            className='rounded-[2px]'
            empty={items.length === 0}
            emptyContent={
              <EmptyState
                icon={Banknote}
                title={t('No payout requests yet')}
                description={t(
                  'Submit a payout request to withdraw your settled affiliate rewards.'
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
              disabled={payoutsQuery.isFetching}
            />
          ) : null}
        </div>
      ) : null}

      <RequestPayoutDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        overview={overview}
        agentId={agentId}
        isEnterprise={isEnterprise}
        availableMethods={availableMethods}
        minPayoutQuota={minPayoutQuota}
        onCreated={refreshAll}
      />

      <SubmitInvoiceDialog
        payout={invoicingPayout}
        agentId={agentId}
        onOpenChange={(open) => {
          if (!open) setInvoicingPayout(null)
        }}
        onUpdated={refreshAll}
      />

      <ConfirmDialog
        open={Boolean(cancellingPayout)}
        onOpenChange={(open) => {
          if (!open) setCancellingPayout(null)
        }}
        title={t('Cancel Payout Request')}
        desc={t(
          'Cancel payout "{{order}}"? Escrowed balance ({{amount}}) will be immediately refunded to your available rewards.',
          {
            order: cancellingPayout?.payout_no ?? '',
            amount: cancellingPayout
              ? formatQuota(cancellingPayout.quota_amount)
              : '',
          }
        )}
        confirmText={t('Confirm Cancel')}
        destructive
        isLoading={cancelMutation.isPending}
        handleConfirm={() => {
          if (cancellingPayout) {
            cancelMutation.mutate(cancellingPayout.id)
          }
        }}
      />
    </div>
  )
}

interface RequestPayoutDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  overview: AffiliateOverviewResponse
  agentId?: number
  isEnterprise: boolean
  availableMethods: string[]
  minPayoutQuota: number
  onCreated: () => void
}

function RequestPayoutDialog({
  open,
  onOpenChange,
  overview,
  agentId,
  isEnterprise,
  availableMethods,
  minPayoutQuota,
  onCreated,
}: RequestPayoutDialogProps) {
  const { t } = useTranslation()
  const step = getEditableQuotaStep()

  const minRaw = quotaUnitsToDollars(minPayoutQuota)
  const minDigits = step >= 1 ? 0 : getCurrencyFractionDigits(minRaw)
  const minFactor = 10 ** minDigits
  let minAmount = Math.ceil(minRaw * minFactor - 1e-9) / minFactor
  if (parseQuotaFromDollars(minAmount) < minPayoutQuota) {
    minAmount = Number((minAmount + 1 / minFactor).toFixed(minDigits))
  }

  const maxRaw = quotaUnitsToDollars(overview.aff_quota)
  const maxDigits = step >= 1 ? 0 : getCurrencyFractionDigits(maxRaw)
  const maxFactor = 10 ** maxDigits
  let maxAmount = Math.floor(maxRaw * maxFactor + 1e-9) / maxFactor
  if (parseQuotaFromDollars(maxAmount) > overview.aff_quota && maxAmount > 0) {
    maxAmount = Number(
      Math.max(0, maxAmount - 1 / maxFactor).toFixed(maxDigits)
    )
  }

  const defaultMethod =
    isEnterprise && availableMethods.includes(PAYOUT_METHOD.CORPORATE_BANK)
      ? PAYOUT_METHOD.CORPORATE_BANK
      : (availableMethods[0] ?? PAYOUT_METHOD.ALIPAY)

  const defaultInvoice = (() => {
    if (!isEnterprise) return INVOICE_TYPE.NONE
    const agentDefault = overview.agent?.default_invoice_type
    if (
      agentDefault &&
      agentDefault !== INVOICE_TYPE.NONE &&
      (agentDefault === INVOICE_TYPE.VAT_NORMAL ||
        agentDefault === INVOICE_TYPE.VAT_SPECIAL)
    ) {
      return agentDefault
    }
    return overview.enterprise_require_invoice
      ? INVOICE_TYPE.VAT_SPECIAL
      : INVOICE_TYPE.NONE
  })()

  const defaultAccountName = isEnterprise
    ? overview.agent?.settlement_account_name || ''
    : ''
  const defaultAccountNo = isEnterprise
    ? overview.agent?.settlement_bank_account || ''
    : ''
  const defaultBankName = isEnterprise
    ? overview.agent?.settlement_bank_name || ''
    : ''
  const defaultBankBranch = isEnterprise
    ? overview.agent?.settlement_bank_branch || ''
    : ''
  const defaultInvoiceTitle = isEnterprise
    ? overview.agent?.company_name || ''
    : ''
  const defaultInvoiceTaxId = isEnterprise ? overview.agent?.tax_id || '' : ''

  const [amountInput, setAmountInput] = useState(String(minAmount))
  const [payoutMethod, setPayoutMethod] = useState(defaultMethod)
  const [accountName, setAccountName] = useState('')
  const [accountNo, setAccountNo] = useState('')
  const [bankName, setBankName] = useState('')
  const [bankBranch, setBankBranch] = useState('')
  const [invoiceType, setInvoiceType] = useState<string>(defaultInvoice)
  const [invoiceTitle, setInvoiceTitle] = useState('')
  const [invoiceTaxId, setInvoiceTaxId] = useState('')
  const [userRemark, setUserRemark] = useState('')

  useEffect(() => {
    if (open) {
      setAmountInput(
        String(overview.aff_quota >= minPayoutQuota ? maxAmount : minAmount)
      )
      setPayoutMethod(defaultMethod)
      setAccountName(defaultAccountName)
      setAccountNo(defaultAccountNo)
      setBankName(defaultBankName)
      setBankBranch(defaultBankBranch)
      setInvoiceType(defaultInvoice)
      setInvoiceTitle(defaultInvoiceTitle)
      setInvoiceTaxId(defaultInvoiceTaxId)
      setUserRemark('')
    }
  }, [
    open,
    overview.aff_quota,
    minPayoutQuota,
    maxAmount,
    minAmount,
    defaultMethod,
    defaultAccountName,
    defaultAccountNo,
    defaultBankName,
    defaultBankBranch,
    defaultInvoice,
    defaultInvoiceTitle,
    defaultInvoiceTaxId,
  ])

  const parsedAmount = Number(amountInput)
  const quotaAmount = Number.isFinite(parsedAmount)
    ? parseQuotaFromDollars(parsedAmount)
    : 0
  const needsBank =
    payoutMethod === PAYOUT_METHOD.PERSONAL_BANK ||
    payoutMethod === PAYOUT_METHOD.CORPORATE_BANK
  const needsInvoiceFields = isEnterprise && invoiceType !== INVOICE_TYPE.NONE

  const createMutation = useMutation({
    mutationFn: async (payload: CreateAffiliatePayoutRequest) => {
      const res = await createAffiliatePayout(payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to submit payout request'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Payout request submitted; rewards escrowed'))
      onOpenChange(false)
      onCreated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to submit payout request'))
    },
  })

  const handleSubmit = () => {
    if (
      !amountInput.trim() ||
      !Number.isFinite(parsedAmount) ||
      quotaAmount < minPayoutQuota
    ) {
      toast.error(
        t('Payout amount must be at least {{amount}}', {
          amount: formatQuota(minPayoutQuota),
        })
      )
      return
    }
    if (quotaAmount > overview.aff_quota) {
      toast.error(t('Payout amount exceeds available reward balance'))
      return
    }
    if (!accountName.trim() || !accountNo.trim()) {
      toast.error(
        t('Beneficiary account name and account number are required')
      )
      return
    }
    if (needsBank && !bankName.trim()) {
      toast.error(t('Bank name is required for bank transfers'))
      return
    }
    if (isEnterprise && overview.enterprise_require_invoice) {
      if (invoiceType === INVOICE_TYPE.NONE) {
        toast.error(
          t('Corporate VAT invoice type is required for enterprise payouts')
        )
        return
      }
    }
    if (
      needsInvoiceFields &&
      (!invoiceTitle.trim() || !invoiceTaxId.trim())
    ) {
      toast.error(t('Invoice title and tax ID are required'))
      return
    }

    const payload: CreateAffiliatePayoutRequest = {
      quota_amount: quotaAmount,
      payout_method: payoutMethod,
      account_name: accountName.trim(),
      account_no: accountNo.trim(),
      ...(needsBank ? { bank_name: bankName.trim() } : {}),
      ...(needsBank && bankBranch.trim()
        ? { bank_branch: bankBranch.trim() }
        : {}),
      ...(isEnterprise
        ? {
            invoice_type: invoiceType,
            ...(needsInvoiceFields
              ? {
                  invoice_title: invoiceTitle.trim(),
                  invoice_tax_id: invoiceTaxId.trim(),
                }
              : {}),
          }
        : {}),
      ...(userRemark.trim() ? { user_remark: userRemark.trim() } : {}),
    }

    createMutation.mutate(payload)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Request Payout')}
      description={t(
        'Requested rewards are atomically escrowed until settlement is paid or cancelled.'
      )}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-4 max-h-[72vh] overflow-y-auto'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={createMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={createMutation.isPending}
          >
            {createMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Submit Payout Request')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='border-border bg-muted/30 grid grid-cols-2 gap-3 rounded-[2px] border p-3'>
          <div>
            <div className='lyber-eyebrow'>{t('Available Rewards')}</div>
            <div className='font-display mt-0.5 text-lg font-bold tabular-nums'>
              {formatQuota(overview.aff_quota)}
            </div>
          </div>
          <div>
            <div className='lyber-eyebrow'>{t('Currently Escrowed')}</div>
            <div className='font-display mt-0.5 text-lg font-bold tabular-nums'>
              {formatQuota(overview.escrowed_payout_quota ?? 0)}
            </div>
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <div className='flex items-center justify-between'>
              <Label htmlFor='payout-amount' className='lyber-eyebrow'>
                {t('Payout Amount')}
              </Label>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                onClick={() => setAmountInput(String(maxAmount))}
                className='font-mono text-[11px] uppercase'
              >
                {t('Max')}
              </Button>
            </div>
            <Input
              id='payout-amount'
              type='number'
              min={minAmount}
              max={maxAmount}
              step={step}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className='h-9 rounded-[2px] font-mono text-sm tabular-nums'
            />
            <p className='text-muted-foreground font-mono text-[11px]'>
              {t('Minimum: {{amount}}', {
                amount: formatQuota(minPayoutQuota),
              })}
            </p>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='payout-method' className='lyber-eyebrow'>
              {t('Payout Method')}
            </Label>
            <Select
              items={availableMethods.map((method) => ({
                value: method,
                label: t(getPayoutMethodLabelKey(method)),
              }))}
              value={payoutMethod}
              onValueChange={(value) => {
                if (value) setPayoutMethod(value)
              }}
            >
              <SelectTrigger
                id='payout-method'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {availableMethods.map((method) => (
                    <SelectItem key={method} value={method}>
                      {t(getPayoutMethodLabelKey(method))}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='payout-account-name' className='lyber-eyebrow'>
              {t('Account Holder / Beneficiary Name')} *
            </Label>
            <Input
              id='payout-account-name'
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              maxLength={128}
              className='h-9 rounded-[2px] text-sm'
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='payout-account-no' className='lyber-eyebrow'>
              {payoutMethod === PAYOUT_METHOD.USDT
                ? `${t('Wallet Address')} *`
                : `${t('Account Number / ID')} *`}
            </Label>
            <Input
              id='payout-account-no'
              value={accountNo}
              onChange={(e) => setAccountNo(e.target.value)}
              maxLength={128}
              className='h-9 rounded-[2px] font-mono text-xs'
            />
          </div>
        </div>

        {needsBank ? (
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='payout-bank-name' className='lyber-eyebrow'>
                {t('Bank Name')} *
              </Label>
              <Input
                id='payout-bank-name'
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                maxLength={128}
                className='h-9 rounded-[2px] text-sm'
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='payout-bank-branch' className='lyber-eyebrow'>
                {t('Bank Branch (Optional)')}
              </Label>
              <Input
                id='payout-bank-branch'
                value={bankBranch}
                onChange={(e) => setBankBranch(e.target.value)}
                maxLength={128}
                className='h-9 rounded-[2px] text-sm'
              />
            </div>
          </div>
        ) : null}

        {isEnterprise ? (
          <div className='border-border bg-muted/15 space-y-3 rounded-[2px] border p-3.5'>
            <div className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
              {t('Corporate VAT Invoicing')}
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='payout-invoice-type' className='lyber-eyebrow'>
                {t('Invoice Type')}
              </Label>
              <Select
                items={[
                  ...(!overview.enterprise_require_invoice
                    ? [{ value: INVOICE_TYPE.NONE, label: t('No Invoice') }]
                    : []),
                  {
                    value: INVOICE_TYPE.VAT_NORMAL,
                    label: t('VAT Normal Invoice'),
                  },
                  {
                    value: INVOICE_TYPE.VAT_SPECIAL,
                    label: t('VAT Special Invoice'),
                  },
                ]}
                value={invoiceType}
                onValueChange={(value) => {
                  if (value) setInvoiceType(value)
                }}
              >
                <SelectTrigger
                  id='payout-invoice-type'
                  className='h-9 w-full rounded-[2px] font-mono text-xs'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {!overview.enterprise_require_invoice ? (
                      <SelectItem value={INVOICE_TYPE.NONE}>
                        {t('No Invoice')}
                      </SelectItem>
                    ) : null}
                    <SelectItem value={INVOICE_TYPE.VAT_NORMAL}>
                      {t('VAT Normal Invoice')}
                    </SelectItem>
                    <SelectItem value={INVOICE_TYPE.VAT_SPECIAL}>
                      {t('VAT Special Invoice')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {needsInvoiceFields ? (
              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label
                    htmlFor='payout-invoice-title'
                    className='lyber-eyebrow'
                  >
                    {t('Invoice Title')} *
                  </Label>
                  <Input
                    id='payout-invoice-title'
                    value={invoiceTitle}
                    onChange={(e) => setInvoiceTitle(e.target.value)}
                    maxLength={128}
                    className='h-9 rounded-[2px] text-sm'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label
                    htmlFor='payout-invoice-tax-id'
                    className='lyber-eyebrow'
                  >
                    {t('Invoice Tax ID')} *
                  </Label>
                  <Input
                    id='payout-invoice-tax-id'
                    value={invoiceTaxId}
                    onChange={(e) => setInvoiceTaxId(e.target.value)}
                    maxLength={64}
                    className='h-9 rounded-[2px] font-mono text-xs'
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className='space-y-1.5'>
          <Label htmlFor='payout-remark' className='lyber-eyebrow'>
            {t('Remark (Optional)')}
          </Label>
          <Textarea
            id='payout-remark'
            rows={2}
            maxLength={255}
            value={userRemark}
            onChange={(e) => setUserRemark(e.target.value)}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}

interface SubmitInvoiceDialogProps {
  payout: AffiliatePayoutDTO | null
  agentId?: number
  onOpenChange: (open: boolean) => void
  onUpdated: () => void
}

function SubmitInvoiceDialog({
  payout,
  agentId,
  onOpenChange,
  onUpdated,
}: SubmitInvoiceDialogProps) {
  const { t } = useTranslation()
  const [invoiceNo, setInvoiceNo] = useState('')

  useEffect(() => {
    if (payout) {
      setInvoiceNo(payout.invoice_no || '')
    }
  }, [payout])

  const mutation = useMutation({
    mutationFn: async (vars: { payoutId: number; invoiceNo: string }) => {
      const res = await submitAffiliatePayoutInvoice(
        vars.payoutId,
        vars.invoiceNo,
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to submit invoice number'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Invoice number updated'))
      onOpenChange(false)
      onUpdated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to submit invoice number'))
    },
  })

  const handleSave = () => {
    if (!payout) return
    const trimmed = invoiceNo.trim()
    if (!trimmed) {
      toast.error(t('Invoice number is required'))
      return
    }
    mutation.mutate({ payoutId: payout.id, invoiceNo: trimmed })
  }

  return (
    <Dialog
      open={Boolean(payout)}
      onOpenChange={onOpenChange}
      title={t('Submit Invoice Number')}
      description={payout ? `${payout.payout_no} · ${payout.invoice_title}` : undefined}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleSave}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Save Invoice No')}
          </Button>
        </>
      }
    >
      <div className='space-y-2'>
        <Label htmlFor='payout-invoice-no' className='lyber-eyebrow'>
          {t('VAT Invoice Number')} *
        </Label>
        <Input
          id='payout-invoice-no'
          value={invoiceNo}
          onChange={(e) => setInvoiceNo(e.target.value)}
          maxLength={64}
          placeholder={t('Enter issued invoice number')}
          className='h-9 rounded-[2px] font-mono text-xs'
        />
      </div>
    </Dialog>
  )
}
