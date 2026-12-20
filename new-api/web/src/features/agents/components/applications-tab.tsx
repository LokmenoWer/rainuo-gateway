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
  ArrowUpCircle,
  CheckCircle2,
  Eye,
  GitBranch,
  Loader2,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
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
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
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
import {
  formatQuota,
  formatTimestampToDate,
  parseTimestampFromInput,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  approveAdminApplication,
  getAvailableUserGroups,
  listAdminApplications,
  rejectAdminApplication,
} from '../api'
import {
  getInvoiceTypeLabelKey,
  isValidHttpsUrl,
  parseCommissionPercentDraft,
  parseNonNegativeIntInput,
  ratesToPercentDraft,
  type RatePercentDraft,
} from '../lib'
import {
  AGENT_TYPE,
  APPLICATION_STATUS,
  MAX_AGENT_DEPTH_LIMIT,
  MAX_COMMISSION_PERCENT,
  MAX_ENTERPRISE_CODES_LIMIT,
  MAX_ENTERPRISE_SEATS_LIMIT,
  type AdminApproveApplicationRequest,
  type AgentApplicationDTO,
} from '../types'
import {
  AgentTypeBadge,
  ApplicationStatusBadge,
} from './agent-badges'
import { TablePagination } from './table-pagination'

interface ApplicationsTabProps {
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'
const AUTO_SENTINEL = 'auto'
const DEFAULT_GROUP_SENTINEL = '__default__'
const LEVELS = [1, 2, 3, 4, 5] as const

export function ApplicationsTab({ onInspectLineage }: ApplicationsTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [applyTypeFilter, setApplyTypeFilter] = useState(ALL_VALUE)
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)

  const [inspectTarget, setInspectTarget] =
    useState<AgentApplicationDTO | null>(null)
  const [approveTarget, setApproveTarget] =
    useState<AgentApplicationDTO | null>(null)
  const [rejectTarget, setRejectTarget] =
    useState<AgentApplicationDTO | null>(null)

  const parsedApplyType =
    applyTypeFilter === ALL_VALUE ? undefined : applyTypeFilter
  const parsedStatus = statusFilter === ALL_VALUE ? undefined : statusFilter

  const applicationsQuery = useQuery({
    queryKey: [
      'admin-agents',
      'applications',
      page,
      PAGE_SIZE,
      appliedKeyword,
      parsedApplyType,
      parsedStatus,
    ],
    queryFn: async () => {
      const res = await listAdminApplications({
        p: page,
        page_size: PAGE_SIZE,
        apply_type: parsedApplyType,
        status: parsedStatus,
        keyword: appliedKeyword || undefined,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load agent applications'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAppliedKeyword(draftKeyword.trim())
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftKeyword('')
    setAppliedKeyword('')
    setApplyTypeFilter(ALL_VALUE)
    setStatusFilter(ALL_VALUE)
    setPage(1)
  }

  const handleMutated = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
  }

  const hasFilters =
    Boolean(appliedKeyword) ||
    applyTypeFilter !== ALL_VALUE ||
    statusFilter !== ALL_VALUE

  const items = applicationsQuery.data?.items ?? []
  const total = applicationsQuery.data?.total ?? 0

  return (
    <div className='space-y-4'>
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
            'Search User ID, username, company, tax ID, or contact...'
          )}
          aria-label={t('Search applications')}
          className='h-8 min-w-[220px] flex-1 rounded-[2px] text-xs'
        />
        <Select
          value={applyTypeFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setApplyTypeFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-36 rounded-[2px] text-xs'
            aria-label={t('Filter by application type')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Types')}</SelectItem>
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
            className='h-8 w-36 rounded-[2px] text-xs'
            aria-label={t('Filter by application status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Statuses')}</SelectItem>
              <SelectItem value={APPLICATION_STATUS.PENDING}>
                {t('Pending')}
              </SelectItem>
              <SelectItem value={APPLICATION_STATUS.APPROVED}>
                {t('Approved')}
              </SelectItem>
              <SelectItem value={APPLICATION_STATUS.REJECTED}>
                {t('Rejected')}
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
      </form>

      {/* Applications Table */}
      <div className='border-border bg-card rounded-[2px] border'>
        {applicationsQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['app-1', 'app-2', 'app-3', 'app-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {applicationsQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load agent applications')}
              description={
                applicationsQuery.error instanceof Error
                  ? applicationsQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void applicationsQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!applicationsQuery.isLoading &&
        !applicationsQuery.isError &&
        items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Agent Applications')}
              description={
                hasFilters
                  ? t('No applications matched the current filters.')
                  : t(
                      'Self-service Personal onboarding and Enterprise KYB applications will appear here.'
                    )
              }
            />
          </div>
        ) : null}

        {!applicationsQuery.isLoading &&
        !applicationsQuery.isError &&
        items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('ID / Type')}</TableHead>
                  <TableHead>{t('Applicant')}</TableHead>
                  <TableHead>{t('Organization / KYB')}</TableHead>
                  <TableHead>{t('Contact / Volume')}</TableHead>
                  <TableHead>{t('Status / Review')}</TableHead>
                  <TableHead>{t('Submitted')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((app) => {
                  const isPending = app.status === APPLICATION_STATUS.PENDING
                  return (
                    <TableRow key={app.id}>
                      <TableCell>
                        <div className='flex flex-col gap-1'>
                          <span className='font-mono text-xs font-semibold'>
                            #{app.id}
                          </span>
                          <div className='flex flex-wrap items-center gap-1'>
                            <AgentTypeBadge agentType={app.apply_type} />
                            {app.is_upgrade ? (
                              <StatusBadge
                                label={t('Upgrade')}
                                variant='purple'
                                copyable={false}
                                showDot={false}
                              />
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col'>
                          <button
                            type='button'
                            className='hover:text-[var(--rainuo-accent)] text-left text-xs underline-offset-2 hover:underline'
                            onClick={() => onInspectLineage(app.user_id)}
                          >
                            <span className='font-medium'>
                              {app.username || `#${app.user_id}`}
                            </span>{' '}
                            <span className='text-muted-foreground font-mono'>
                              #{app.user_id}
                            </span>
                          </button>
                          {app.display_name &&
                          app.display_name !== app.username ? (
                            <span className='text-muted-foreground text-[11px]'>
                              {app.display_name}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[200px] flex-col gap-0.5 text-xs'>
                          {app.company_name ? (
                            <span className='font-medium'>
                              {app.company_name}
                            </span>
                          ) : (
                            <span className='text-muted-foreground'>—</span>
                          )}
                          {app.tax_id ? (
                            <span className='text-muted-foreground font-mono text-[11px]'>
                              {app.tax_id}
                            </span>
                          ) : null}
                          {app.brand_name &&
                          app.brand_name !== app.company_name ? (
                            <span className='text-info text-[11px]'>
                              {t('Brand: {{name}}', { name: app.brand_name })}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-0.5 text-xs'>
                          {app.contact_name ? (
                            <span>{app.contact_name}</span>
                          ) : null}
                          {app.contact_phone || app.contact_email ? (
                            <span className='text-muted-foreground truncate font-mono text-[11px]'>
                              {app.contact_phone || app.contact_email}
                            </span>
                          ) : null}
                          {app.expected_monthly_volume ? (
                            <span className='text-muted-foreground text-[11px]'>
                              {t('Est. Vol: {{vol}}', {
                                vol: app.expected_monthly_volume,
                              })}
                            </span>
                          ) : null}
                          {!app.contact_name &&
                          !app.contact_phone &&
                          !app.contact_email &&
                          !app.expected_monthly_volume ? (
                            <span className='text-muted-foreground'>—</span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-1'>
                          <ApplicationStatusBadge status={app.status} />
                          {app.review_note ? (
                            <LongText className='text-muted-foreground max-w-[170px] text-xs'>
                              {app.review_note}
                            </LongText>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-muted-foreground font-mono text-[11px]'>
                        {formatTimestampToDate(app.created_at)}
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex items-center justify-end gap-1'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => setInspectTarget(app)}
                          >
                            <Eye className='size-3.5' aria-hidden='true' />
                            {t('Inspect')}
                          </Button>
                          {isPending ? (
                            <>
                              <Button
                                type='button'
                                size='sm'
                                className='h-7 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] px-2 font-mono text-[11px] font-semibold text-[#0b0b0a] hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                                onClick={() => setApproveTarget(app)}
                              >
                                <CheckCircle2
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                                {t('Approve')}
                              </Button>
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='text-destructive hover:text-destructive h-7 rounded-[2px] px-2 font-mono text-[11px]'
                                onClick={() => setRejectTarget(app)}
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
              isFetching={applicationsQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>

      {/* KYB Inspection Drawer */}
      <ApplicationDetailDrawer
        application={inspectTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setInspectTarget(null)
        }}
        onInspectLineage={onInspectLineage}
        onApprove={(app) => {
          setInspectTarget(null)
          setApproveTarget(app)
        }}
        onReject={(app) => {
          setInspectTarget(null)
          setRejectTarget(app)
        }}
      />

      {/* Approve Application Dialog */}
      <ApproveApplicationDialog
        application={approveTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setApproveTarget(null)
        }}
        onSuccess={handleMutated}
      />

      {/* Reject Application Dialog */}
      <RejectApplicationDialog
        application={rejectTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRejectTarget(null)
        }}
        onSuccess={handleMutated}
      />
    </div>
  )
}

function DetailRow({
  label,
  value,
  mono = false,
}: {
  label: string
  value?: string | null
  mono?: boolean
}) {
  return (
    <div className='space-y-0.5'>
      <div className='lyber-eyebrow'>{label}</div>
      <div
        className={
          mono
            ? 'font-mono text-xs break-all'
            : 'text-xs break-words'
        }
      >
        {value?.trim() || '—'}
      </div>
    </div>
  )
}

function ApplicationDetailDrawer({
  application,
  onOpenChange,
  onInspectLineage,
  onApprove,
  onReject,
}: {
  application: AgentApplicationDTO | null
  onOpenChange: (open: boolean) => void
  onInspectLineage: (userId: number) => void
  onApprove: (app: AgentApplicationDTO) => void
  onReject: (app: AgentApplicationDTO) => void
}) {
  const { t } = useTranslation()
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null)
  const isPending = application?.status === APPLICATION_STATUS.PENDING
  const rawLogoUrl = application?.brand_logo_url?.trim() ?? ''
  const canRenderLogo =
    Boolean(rawLogoUrl) &&
    isValidHttpsUrl(rawLogoUrl) &&
    failedLogoUrl !== rawLogoUrl

  return (
    <Sheet open={Boolean(application)} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className='flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <SheetHeader className='border-border border-b px-5 py-4'>
          <div className='flex flex-wrap items-center gap-2'>
            <SheetTitle className='font-mono text-sm font-semibold tracking-[0.06em] uppercase'>
              {t('Application #{{id}} KYB Details', {
                id: application?.id ?? 0,
              })}
            </SheetTitle>
            {application ? (
              <>
                <AgentTypeBadge agentType={application.apply_type} />
                {application.is_upgrade ? (
                  <StatusBadge
                    label={t('Personal → Enterprise Upgrade')}
                    variant='purple'
                    copyable={false}
                    showDot={false}
                  />
                ) : null}
                <ApplicationStatusBadge status={application.status} />
              </>
            ) : null}
          </div>
          <SheetDescription className='text-xs'>
            {t(
              'Inspect submitted KYB, contact, co-marketing branding, and corporate settlement credentials.'
            )}
          </SheetDescription>
        </SheetHeader>

        {application ? (
          <div className='flex-1 space-y-5 overflow-y-auto px-5 py-4'>
            {/* Applicant Summary */}
            <div className='border-border bg-muted/30 flex items-center justify-between gap-2 rounded-[2px] border p-3'>
              <div className='space-y-0.5'>
                <div className='lyber-eyebrow'>{t('Applicant')}</div>
                <div className='text-sm font-semibold'>
                  {application.username || `#${application.user_id}`}{' '}
                  <span className='text-muted-foreground font-mono text-xs'>
                    #{application.user_id}
                  </span>
                </div>
                {application.display_name &&
                application.display_name !== application.username ? (
                  <div className='text-muted-foreground text-xs'>
                    {application.display_name}
                  </div>
                ) : null}
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-7 rounded-[2px] font-mono text-[11px]'
                onClick={() => onInspectLineage(application.user_id)}
              >
                <GitBranch className='size-3.5' aria-hidden='true' />
                {t('Lineage')}
              </Button>
            </div>

            {application.is_upgrade ? (
              <Alert className='rounded-[2px]'>
                <ArrowUpCircle aria-hidden='true' />
                <AlertDescription className='text-xs'>
                  {t(
                    'This is an in-place upgrade request from an active Personal agent to Enterprise Partner. Approving preserves all existing relations, invite codes, balances, and commissions.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}

            {/* Company & KYB */}
            <div className='space-y-3'>
              <h4 className='lyber-eyebrow'>{t('Company & Business Profile')}</h4>
              <div className='border-border grid gap-3 rounded-[2px] border p-3 sm:grid-cols-2'>
                <DetailRow
                  label={t('Company Name')}
                  value={application.company_name}
                />
                <DetailRow
                  label={t('Tax ID / Credit Code')}
                  value={application.tax_id}
                  mono
                />
                <DetailRow
                  label={t('Expected Monthly Volume')}
                  value={application.expected_monthly_volume}
                />
                <DetailRow
                  label={t('Invoice Type')}
                  value={t(getInvoiceTypeLabelKey(application.invoice_type))}
                />
                <div className='sm:col-span-2'>
                  <DetailRow
                    label={t('Business Scope')}
                    value={application.business_scope}
                  />
                </div>
              </div>
            </div>

            {/* Contact Details */}
            <div className='space-y-3'>
              <h4 className='lyber-eyebrow'>{t('Contact Information')}</h4>
              <div className='border-border grid gap-3 rounded-[2px] border p-3 sm:grid-cols-3'>
                <DetailRow
                  label={t('Contact Name')}
                  value={application.contact_name}
                />
                <DetailRow
                  label={t('Contact Phone')}
                  value={application.contact_phone}
                  mono
                />
                <DetailRow
                  label={t('Contact Email')}
                  value={application.contact_email}
                />
              </div>
            </div>

            {/* Co-Marketing Brand */}
            <div className='space-y-3'>
              <h4 className='lyber-eyebrow'>{t('Co-Marketing Branding')}</h4>
              <div className='border-border grid gap-3 rounded-[2px] border p-3 sm:grid-cols-2'>
                <DetailRow
                  label={t('Brand Name')}
                  value={application.brand_name}
                />
                <DetailRow
                  label={t('Support Contact')}
                  value={application.brand_support_contact}
                />
                <div className='sm:col-span-2'>
                  <DetailRow
                    label={t('Brand Welcome Text')}
                    value={application.brand_welcome_text}
                  />
                </div>
                {rawLogoUrl ? (
                  <div className='space-y-1.5 sm:col-span-2'>
                    <div className='lyber-eyebrow'>{t('Brand Logo URL')}</div>
                    <div className='flex items-center gap-3'>
                      {canRenderLogo ? (
                        <img
                          src={rawLogoUrl}
                          alt={
                            application.brand_name || application.company_name
                          }
                          referrerPolicy='no-referrer'
                          onError={() => setFailedLogoUrl(rawLogoUrl)}
                          className='border-border size-10 rounded-[2px] border object-contain p-1'
                        />
                      ) : (
                        <div
                          aria-hidden='true'
                          className='border-border bg-muted/40 text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-[2px] border font-mono text-[10px]'
                        >
                          —
                        </div>
                      )}
                      <span className='text-muted-foreground font-mono text-[11px] break-all'>
                        {rawLogoUrl}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Corporate Settlement Bank */}
            <div className='space-y-3'>
              <h4 className='lyber-eyebrow'>
                {t('Settlement Bank Credentials')}
              </h4>
              <div className='border-border grid gap-3 rounded-[2px] border p-3 sm:grid-cols-2'>
                <DetailRow
                  label={t('Bank Name')}
                  value={application.settlement_bank_name}
                />
                <DetailRow
                  label={t('Bank Branch')}
                  value={application.settlement_bank_branch}
                />
                <DetailRow
                  label={t('Account Name')}
                  value={application.settlement_account_name}
                />
                <DetailRow
                  label={t('Bank Account')}
                  value={application.settlement_bank_account}
                  mono
                />
              </div>
            </div>

            {/* Applicant Remark & Audit */}
            <div className='space-y-3'>
              <h4 className='lyber-eyebrow'>{t('Remark & Review Audit')}</h4>
              <div className='border-border space-y-3 rounded-[2px] border p-3'>
                <DetailRow
                  label={t('Applicant Remark')}
                  value={application.remark}
                />
                <Separator />
                <div className='grid gap-3 sm:grid-cols-2'>
                  <DetailRow
                    label={t('Submitted At')}
                    value={formatTimestampToDate(application.created_at)}
                    mono
                  />
                  <DetailRow
                    label={t('Reviewed At')}
                    value={
                      application.reviewed_at > 0
                        ? formatTimestampToDate(application.reviewed_at)
                        : '—'
                    }
                    mono
                  />
                  <DetailRow
                    label={t('Reviewed By')}
                    value={
                      application.reviewed_by > 0
                        ? `${application.reviewed_by_username || ''} #${application.reviewed_by}`.trim()
                        : '—'
                    }
                    mono
                  />
                  <DetailRow
                    label={t('Review Note')}
                    value={application.review_note}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {application && isPending ? (
          <div className='border-border flex items-center justify-end gap-2 border-t px-5 py-3'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='text-destructive hover:text-destructive rounded-[2px] font-mono text-xs'
              onClick={() => onReject(application)}
            >
              <XCircle className='size-3.5' aria-hidden='true' />
              {t('Reject Application')}
            </Button>
            <Button
              type='button'
              size='sm'
              className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              onClick={() => onApprove(application)}
            >
              <CheckCircle2 className='size-3.5' aria-hidden='true' />
              {t('Approve & Provision')}
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function ApproveApplicationDialog({
  application,
  onOpenChange,
  onSuccess,
}: {
  application: AgentApplicationDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const open = Boolean(application)
  const isEnterprise = application?.apply_type === AGENT_TYPE.ENTERPRISE

  const [tierValue, setTierValue] = useState(AUTO_SENTINEL)
  const [parentAgentIdInput, setParentAgentIdInput] = useState('')
  const [maxSubDepthValue, setMaxSubDepthValue] = useState(AUTO_SENTINEL)
  const [canCreateSubAgent, setCanCreateSubAgent] = useState(true)
  const [overrideCanCreate, setOverrideCanCreate] = useState(false)
  const [defaultInviteeGroup, setDefaultInviteeGroup] = useState(
    DEFAULT_GROUP_SENTINEL
  )
  const [contractCode, setContractCode] = useState('')
  const [contractExpiresInput, setContractExpiresInput] = useState('')
  const [maxInviteCodesInput, setMaxInviteCodesInput] = useState('')
  const [maxTeamSeatsInput, setMaxTeamSeatsInput] = useState('')
  const [canAllocateQuota, setCanAllocateQuota] = useState(true)
  const [allocationSingleCapInput, setAllocationSingleCapInput] = useState('')
  const [allocationDailyCapInput, setAllocationDailyCapInput] = useState('')
  const [useCustomRates, setUseCustomRates] = useState(false)
  const [rateDraft, setRateDraft] = useState<RatePercentDraft>(() =>
    ratesToPercentDraft(null, MAX_AGENT_DEPTH_LIMIT)
  )
  const [reviewNote, setReviewNote] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  const groupsQuery = useQuery({
    queryKey: ['agent-dialog-groups'],
    queryFn: async () => requireServerSuccess(await getAvailableUserGroups()),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  })

  useEffect(() => {
    if (!open || !application) return
    setTierValue(AUTO_SENTINEL)
    setParentAgentIdInput('')
    setMaxSubDepthValue(AUTO_SENTINEL)
    setOverrideCanCreate(false)
    setCanCreateSubAgent(application.apply_type === AGENT_TYPE.ENTERPRISE)
    setDefaultInviteeGroup(DEFAULT_GROUP_SENTINEL)
    setContractCode('')
    setContractExpiresInput('')
    setMaxInviteCodesInput('')
    setMaxTeamSeatsInput('')
    setCanAllocateQuota(application.apply_type === AGENT_TYPE.ENTERPRISE)
    setAllocationSingleCapInput('')
    setAllocationDailyCapInput('')
    setUseCustomRates(false)
    setRateDraft(ratesToPercentDraft(null, MAX_AGENT_DEPTH_LIMIT))
    setReviewNote('')
    setValidationError(null)
  }, [open, application])

  const parsedRates = useMemo(
    () => parseCommissionPercentDraft(rateDraft, MAX_AGENT_DEPTH_LIMIT),
    [rateDraft]
  )

  const approveMutation = useMutation({
    mutationFn: async ({
      applicationId,
      payload,
    }: {
      applicationId: number
      payload: AdminApproveApplicationRequest
    }) =>
      requireServerSuccess(await approveAdminApplication(applicationId, payload)),
    onSuccess: (res) => {
      const upgraded = res.data?.application.is_upgrade
      toast.success(
        upgraded
          ? t('Application approved and agent upgraded to Enterprise')
          : t('Application approved and agent provisioned')
      )
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to approve application'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!application) return
    setValidationError(null)

    const payload: AdminApproveApplicationRequest = {}

    if (tierValue !== AUTO_SENTINEL) {
      payload.tier = Number.parseInt(tierValue, 10)
    }

    const trimmedParent = parentAgentIdInput.trim()
    if (trimmedParent !== '') {
      const parsedParent = parseNonNegativeIntInput(trimmedParent)
      if (parsedParent === undefined) {
        setValidationError(
          t('Parent Agent User ID must be 0 (top-level) or a valid User ID')
        )
        return
      }
      payload.parent_agent_id = parsedParent
    }

    if (maxSubDepthValue !== AUTO_SENTINEL) {
      payload.max_sub_agent_depth = Number.parseInt(maxSubDepthValue, 10)
    }

    if (overrideCanCreate) {
      payload.can_create_sub_agent = canCreateSubAgent
    }

    if (defaultInviteeGroup !== DEFAULT_GROUP_SENTINEL) {
      payload.default_invitee_group = defaultInviteeGroup
    }

    if (useCustomRates) {
      if (parsedRates.errorKey) {
        setValidationError(t(parsedRates.errorKey, parsedRates.errorParams))
        return
      }
      if (Object.keys(parsedRates.rates).length > 0) {
        payload.commission_rates = parsedRates.rates
      }
    }

    if (isEnterprise) {
      if (contractCode.trim()) {
        payload.contract_code = contractCode.trim()
      }
      if (contractExpiresInput.trim()) {
        const ts = parseTimestampFromInput(contractExpiresInput.trim())
        if (!Number.isFinite(ts) || ts <= 0) {
          setValidationError(t('Invalid contract expiry date'))
          return
        }
        payload.contract_expires_at = ts
      }
      if (maxInviteCodesInput.trim() !== '') {
        const parsed = parseNonNegativeIntInput(maxInviteCodesInput)
        if (parsed === undefined || parsed > MAX_ENTERPRISE_CODES_LIMIT) {
          setValidationError(
            t('Max invite codes override must be between 0 and {{max}}', {
              max: MAX_ENTERPRISE_CODES_LIMIT,
            })
          )
          return
        }
        payload.max_invite_codes = parsed
      }
      if (maxTeamSeatsInput.trim() !== '') {
        const parsed = parseNonNegativeIntInput(maxTeamSeatsInput)
        if (parsed === undefined || parsed > MAX_ENTERPRISE_SEATS_LIMIT) {
          setValidationError(
            t('Max team seats override must be between 0 and {{max}}', {
              max: MAX_ENTERPRISE_SEATS_LIMIT,
            })
          )
          return
        }
        payload.max_team_seats = parsed
      }
      payload.can_allocate_quota = canAllocateQuota
      if (allocationSingleCapInput.trim() !== '') {
        const parsed = parseNonNegativeIntInput(allocationSingleCapInput)
        if (parsed === undefined) {
          setValidationError(
            t('Allocation single cap must be a non-negative integer')
          )
          return
        }
        payload.allocation_single_cap = parsed
      }
      if (allocationDailyCapInput.trim() !== '') {
        const parsed = parseNonNegativeIntInput(allocationDailyCapInput)
        if (parsed === undefined) {
          setValidationError(
            t('Allocation daily cap must be a non-negative integer')
          )
          return
        }
        payload.allocation_daily_cap = parsed
      }
    }

    if (reviewNote.trim()) {
      payload.review_note = reviewNote.trim()
    }

    approveMutation.mutate({ applicationId: application.id, payload })
  }

  const availableGroups = groupsQuery.data?.data ?? []
  const singleCapPreview = parseNonNegativeIntInput(allocationSingleCapInput)
  const dailyCapPreview = parseNonNegativeIntInput(allocationDailyCapInput)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Approve Agent Application #{{id}}', {
        id: application?.id ?? 0,
      })}
      description={t(
        'Configure optional overrides for tier, hierarchy, caps, contract, and commission rates before approving.'
      )}
      contentClassName='rounded-[2px] sm:max-w-2xl'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={approveMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='approve-application-form'
            disabled={approveMutation.isPending || !application}
            className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            {approveMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <CheckCircle2 className='size-3.5' aria-hidden='true' />
            )}
            {t('Confirm Approval')}
          </Button>
        </>
      }
    >
      {application ? (
        <form
          id='approve-application-form'
          onSubmit={handleSubmit}
          className='space-y-4'
        >
          {validationError ? (
            <Alert variant='destructive' className='rounded-[2px]'>
              <AlertTriangle aria-hidden='true' />
              <AlertDescription>{validationError}</AlertDescription>
            </Alert>
          ) : null}

          <div className='border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border p-3 text-xs'>
            <div className='space-y-0.5'>
              <div className='lyber-eyebrow'>{t('Applicant')}</div>
              <div className='font-medium'>
                {application.username || `#${application.user_id}`}{' '}
                <span className='text-muted-foreground font-mono'>
                  #{application.user_id}
                </span>
                {application.company_name
                  ? ` · ${application.company_name}`
                  : ''}
              </div>
            </div>
            <div className='flex items-center gap-1.5'>
              <AgentTypeBadge agentType={application.apply_type} />
              {application.is_upgrade ? (
                <StatusBadge
                  label={t('Upgrade')}
                  variant='purple'
                  copyable={false}
                  showDot={false}
                />
              ) : null}
            </div>
          </div>

          {application.is_upgrade ? (
            <Alert className='rounded-[2px]'>
              <ArrowUpCircle aria-hidden='true' />
              <AlertDescription className='text-xs'>
                {t(
                  'In-place Personal → Enterprise upgrade: existing tier, lineage, invite codes, balances, and commission history remain intact.'
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          {/* Hierarchy Overrides */}
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='approve-tier'>{t('Tier Override')}</Label>
              <Select
                value={tierValue}
                onValueChange={(value) => {
                  if (value !== null) setTierValue(value)
                }}
              >
                <SelectTrigger id='approve-tier' className='w-full rounded-[2px]'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={AUTO_SENTINEL}>
                      {t('Auto / Keep Default')}
                    </SelectItem>
                    {LEVELS.map((tier) => (
                      <SelectItem key={tier} value={String(tier)}>
                        {t('Tier {{tier}}', { tier })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='approve-parent-id'>
                {t('Parent Agent User ID (Optional)')}
              </Label>
              <Input
                id='approve-parent-id'
                type='number'
                min={0}
                value={parentAgentIdInput}
                onChange={(e) => setParentAgentIdInput(e.target.value)}
                placeholder={t('Leave blank to keep natural inviter')}
                className='rounded-[2px] font-mono text-xs'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='approve-max-depth'>
                {t('Max Sub-Agent Depth')}
              </Label>
              <Select
                value={maxSubDepthValue}
                onValueChange={(value) => {
                  if (value !== null) setMaxSubDepthValue(value)
                }}
              >
                <SelectTrigger
                  id='approve-max-depth'
                  className='w-full rounded-[2px]'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={AUTO_SENTINEL}>
                      {t('Default Policy')}
                    </SelectItem>
                    <SelectItem value='-1'>
                      {t('Inherit Platform Max Depth (-1)')}
                    </SelectItem>
                    <SelectItem value='0'>
                      {t('0 (No sub-agents allowed)')}
                    </SelectItem>
                    {LEVELS.map((depth) => (
                      <SelectItem key={depth} value={String(depth)}>
                        {t('{{depth}} levels below', { depth })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='approve-default-group'>
                {t('Default Invitee Group')}
              </Label>
              <Select
                value={defaultInviteeGroup}
                onValueChange={(value) => {
                  if (value !== null) setDefaultInviteeGroup(value)
                }}
              >
                <SelectTrigger
                  id='approve-default-group'
                  className='w-full rounded-[2px]'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={DEFAULT_GROUP_SENTINEL}>
                      {t('Platform Default')}
                    </SelectItem>
                    {availableGroups.map((group) => (
                      <SelectItem key={group} value={group}>
                        {group}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className='border-border flex flex-wrap items-center justify-between gap-3 rounded-[2px] border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <Label htmlFor='approve-can-create-sub'>
                {t('Allow Creating Sub-Agents')}
              </Label>
              <p className='text-muted-foreground text-[11px]'>
                {t(
                  'Toggle to explicitly set sub-agent recruitment authority on approval'
                )}
              </p>
            </div>
            <Switch
              id='approve-can-create-sub'
              checked={canCreateSubAgent}
              onCheckedChange={(checked) => {
                setOverrideCanCreate(true)
                setCanCreateSubAgent(checked)
              }}
            />
          </div>

          {/* Enterprise Contract & Caps */}
          {isEnterprise ? (
            <div className='border-border space-y-3 rounded-[2px] border p-3'>
              <div className='lyber-eyebrow'>
                {t('Enterprise Contract & Capabilities')}
              </div>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label htmlFor='approve-contract-code'>
                    {t('Contract Code')}
                  </Label>
                  <Input
                    id='approve-contract-code'
                    value={contractCode}
                    onChange={(e) => setContractCode(e.target.value)}
                    maxLength={64}
                    placeholder={t('e.g. ENT-2026-001')}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor='approve-contract-expires'>
                    {t('Contract Expires At')}
                  </Label>
                  <Input
                    id='approve-contract-expires'
                    type='datetime-local'
                    value={contractExpiresInput}
                    onChange={(e) => setContractExpiresInput(e.target.value)}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor='approve-max-codes'>
                    {t('Max Invite Codes (Optional)')}
                  </Label>
                  <Input
                    id='approve-max-codes'
                    type='number'
                    min={0}
                    max={MAX_ENTERPRISE_CODES_LIMIT}
                    placeholder={t('Inherit platform default')}
                    value={maxInviteCodesInput}
                    onChange={(e) => setMaxInviteCodesInput(e.target.value)}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor='approve-max-seats'>
                    {t('Max Team Seats (Optional)')}
                  </Label>
                  <Input
                    id='approve-max-seats'
                    type='number'
                    min={0}
                    max={MAX_ENTERPRISE_SEATS_LIMIT}
                    placeholder={t('Inherit platform default')}
                    value={maxTeamSeatsInput}
                    onChange={(e) => setMaxTeamSeatsInput(e.target.value)}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                </div>
              </div>

              <div className='border-border flex items-center justify-between gap-3 rounded-[2px] border px-3 py-2'>
                <div className='space-y-0.5'>
                  <Label htmlFor='approve-can-allocate'>
                    {t('Allow Downline Quota Allocation')}
                  </Label>
                  <p className='text-muted-foreground text-[11px]'>
                    {t('Enable enterprise quota distribution to downline users')}
                  </p>
                </div>
                <Switch
                  id='approve-can-allocate'
                  checked={canAllocateQuota}
                  onCheckedChange={setCanAllocateQuota}
                />
              </div>

              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label htmlFor='approve-single-cap'>
                    {t('Allocation Single Cap (Optional)')}
                  </Label>
                  <Input
                    id='approve-single-cap'
                    type='number'
                    min={0}
                    placeholder={t('Inherit platform default')}
                    value={allocationSingleCapInput}
                    onChange={(e) =>
                      setAllocationSingleCapInput(e.target.value)
                    }
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                  {singleCapPreview && singleCapPreview > 0 ? (
                    <p className='text-muted-foreground font-mono text-[10px]'>
                      {formatQuota(singleCapPreview)}
                    </p>
                  ) : null}
                </div>
                <div className='space-y-1'>
                  <Label htmlFor='approve-daily-cap'>
                    {t('Allocation Daily Cap (Optional)')}
                  </Label>
                  <Input
                    id='approve-daily-cap'
                    type='number'
                    min={0}
                    placeholder={t('Inherit platform default')}
                    value={allocationDailyCapInput}
                    onChange={(e) => setAllocationDailyCapInput(e.target.value)}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                  {dailyCapPreview && dailyCapPreview > 0 ? (
                    <p className='text-muted-foreground font-mono text-[10px]'>
                      {formatQuota(dailyCapPreview)}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Custom Commission Rates */}
          <div className='border-border space-y-3 rounded-[2px] border p-3'>
            <div className='flex items-center justify-between gap-3'>
              <div className='space-y-0.5'>
                <Label htmlFor='approve-custom-rates'>
                  {t('Custom Commission Rates Override')}
                </Label>
                <p className='text-muted-foreground text-[11px]'>
                  {t('Total across levels must not exceed {{max}}%.', {
                    max: MAX_COMMISSION_PERCENT,
                  })}
                </p>
              </div>
              <Switch
                id='approve-custom-rates'
                checked={useCustomRates}
                onCheckedChange={setUseCustomRates}
              />
            </div>

            {useCustomRates ? (
              <div className='grid grid-cols-2 gap-2 sm:grid-cols-5'>
                {LEVELS.map((level) => (
                  <div key={level} className='space-y-1'>
                    <Label
                      htmlFor={`approve-rate-l${level}`}
                      className='font-mono text-[11px]'
                    >
                      L{level} (%)
                    </Label>
                    <Input
                      id={`approve-rate-l${level}`}
                      type='number'
                      min={0}
                      max={MAX_COMMISSION_PERCENT}
                      step='0.1'
                      placeholder='—'
                      value={rateDraft[level] ?? ''}
                      onChange={(e) =>
                        setRateDraft((prev) => ({
                          ...prev,
                          [level]: e.target.value,
                        }))
                      }
                      className='h-8 rounded-[2px] font-mono text-xs'
                    />
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='approve-review-note'>{t('Review Note')}</Label>
            <Textarea
              id='approve-review-note'
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              rows={2}
              maxLength={255}
              placeholder={t('Optional approval remarks or KYB verification notes...')}
              className='rounded-[2px]'
            />
          </div>
        </form>
      ) : null}
    </Dialog>
  )
}

function RejectApplicationDialog({
  application,
  onOpenChange,
  onSuccess,
}: {
  application: AgentApplicationDTO | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const { t } = useTranslation()
  const [reviewNote, setReviewNote] = useState('')

  useEffect(() => {
    if (application) {
      setReviewNote('')
    }
  }, [application])

  const rejectMutation = useMutation({
    mutationFn: async ({
      applicationId,
      note,
    }: {
      applicationId: number
      note: string
    }) => requireServerSuccess(await rejectAdminApplication(applicationId, note)),
    onSuccess: () => {
      toast.success(t('Application rejected'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to reject application'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!application) return
    rejectMutation.mutate({
      applicationId: application.id,
      note: reviewNote.trim(),
    })
  }

  return (
    <Dialog
      open={Boolean(application)}
      onOpenChange={onOpenChange}
      title={t('Reject Application #{{id}}', { id: application?.id ?? 0 })}
      description={t(
        'Provide a clear rejection reason so the applicant knows what to correct before reapplying.'
      )}
      contentClassName='rounded-[2px] sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={rejectMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='reject-application-form'
            variant='destructive'
            disabled={rejectMutation.isPending || !application}
            className='rounded-[2px] font-mono text-xs uppercase'
          >
            {rejectMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <XCircle className='size-3.5' aria-hidden='true' />
            )}
            {t('Confirm Rejection')}
          </Button>
        </>
      }
    >
      <form
        id='reject-application-form'
        onSubmit={handleSubmit}
        className='space-y-3'
      >
        <div className='space-y-1.5'>
          <Label htmlFor='reject-app-note'>{t('Rejection Reason')}</Label>
          <Textarea
            id='reject-app-note'
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            rows={3}
            maxLength={255}
            placeholder={t(
              'e.g. Missing tax registration details or unverified business scope...'
            )}
            className='rounded-[2px]'
          />
        </div>
      </form>
    </Dialog>
  )
}
