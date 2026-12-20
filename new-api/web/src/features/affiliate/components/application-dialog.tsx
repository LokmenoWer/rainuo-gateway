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
  Building2,
  Clock,
  FileText,
  Loader2,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { getSelf } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import { listMyAgentApplications, submitAgentApplication } from '../api'
import {
  AGENT_APPLICATION_STATUS,
  AGENT_TYPE,
  getApplicationStatusMeta,
  INVOICE_TYPE,
  isValidHttpsUrl,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  AgentApplicationDTO,
  AgentType,
  SubmitAgentApplicationRequest,
} from '../types'

interface AgentApplicationDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  overview: AffiliateOverviewResponse
  initialView?: 'apply' | 'history'
  defaultApplyType?: AgentType
  onSubmitted: () => void
}

export function AgentApplicationDialog({
  open,
  onOpenChange,
  overview,
  initialView = 'apply',
  defaultApplyType,
  onSubmitted,
}: AgentApplicationDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const isUpgradeMode = Boolean(
    overview.is_agent &&
    overview.agent &&
    overview.agent_type !== AGENT_TYPE.ENTERPRISE &&
    overview.agent.agent_type !== AGENT_TYPE.ENTERPRISE
  )
  const personalEnabled = Boolean(overview.personal_apply_enabled)
  const enterpriseEnabled = Boolean(overview.enterprise_apply_enabled)
  const hasPendingApp =
    overview.latest_application?.status === AGENT_APPLICATION_STATUS.PENDING

  const initialApplyType: AgentType = (() => {
    if (isUpgradeMode) return AGENT_TYPE.ENTERPRISE
    if (defaultApplyType === AGENT_TYPE.ENTERPRISE && enterpriseEnabled) {
      return AGENT_TYPE.ENTERPRISE
    }
    if (defaultApplyType === AGENT_TYPE.PERSONAL && personalEnabled) {
      return AGENT_TYPE.PERSONAL
    }
    if (personalEnabled) return AGENT_TYPE.PERSONAL
    return AGENT_TYPE.ENTERPRISE
  })()

  const defaultContactName = overview.agent?.contact_name || ''
  const defaultContactPhone = overview.agent?.contact_phone || ''
  const defaultContactEmail = overview.agent?.contact_email || ''
  const defaultInvoice = overview.enterprise_require_invoice
    ? INVOICE_TYPE.VAT_SPECIAL
    : INVOICE_TYPE.NONE

  const [view, setView] = useState<'apply' | 'history'>(initialView)
  const [applyType, setApplyType] = useState<AgentType>(initialApplyType)
  const [companyName, setCompanyName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [businessScope, setBusinessScope] = useState('')
  const [expectedMonthlyVolume, setExpectedMonthlyVolume] = useState('')
  const [brandName, setBrandName] = useState('')
  const [brandLogoUrl, setBrandLogoUrl] = useState('')
  const [brandWelcomeText, setBrandWelcomeText] = useState('')
  const [brandSupportContact, setBrandSupportContact] = useState('')
  const [bankName, setBankName] = useState('')
  const [bankBranch, setBankBranch] = useState('')
  const [bankAccount, setBankAccount] = useState('')
  const [accountName, setAccountName] = useState('')
  const [invoiceType, setInvoiceType] = useState<string>(defaultInvoice)
  const [remark, setRemark] = useState('')

  useEffect(() => {
    if (open) {
      setView(hasPendingApp ? 'history' : initialView)
      setApplyType(initialApplyType)
      setCompanyName('')
      setTaxId('')
      setContactName(defaultContactName)
      setContactPhone(defaultContactPhone)
      setContactEmail(defaultContactEmail)
      setBusinessScope('')
      setExpectedMonthlyVolume('')
      setBrandName('')
      setBrandLogoUrl('')
      setBrandWelcomeText('')
      setBrandSupportContact('')
      setBankName('')
      setBankBranch('')
      setBankAccount('')
      setAccountName('')
      setInvoiceType(defaultInvoice)
      setRemark('')
    }
  }, [
    open,
    initialView,
    initialApplyType,
    hasPendingApp,
    defaultContactName,
    defaultContactPhone,
    defaultContactEmail,
    defaultInvoice,
  ])

  const historyQuery = useQuery({
    queryKey: ['affiliate', 'applications'],
    queryFn: async () => {
      const res = await listMyAgentApplications()
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load applications'))
      }
      return res.data
    },
    enabled: open && view === 'history',
    retry: false,
  })

  const submitMutation = useMutation({
    mutationFn: async (payload: SubmitAgentApplicationRequest) => {
      const res = await submitAgentApplication(payload)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to submit application'))
      }
      return res.data
    },
    onSuccess: (created: AgentApplicationDTO) => {
      if (created.status === AGENT_APPLICATION_STATUS.APPROVED) {
        toast.success(
          t('Your agent account has been approved and activated immediately!')
        )
        void getSelf()
          .then((selfRes) => {
            if (selfRes?.success && selfRes.data) {
              useAuthStore.getState().auth.setUser(selfRes.data as AuthUser)
            }
          })
          .catch(() => {})
      } else {
        toast.success(t('Agent application submitted for review'))
      }
      void queryClient.invalidateQueries({
        queryKey: ['affiliate', 'applications'],
      })
      onOpenChange(false)
      onSubmitted()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to submit application'))
    },
  })

  const handleSubmit = () => {
    if (applyType === AGENT_TYPE.ENTERPRISE) {
      if (!companyName.trim()) {
        toast.error(t('Company or organization name is required'))
        return
      }
      if (!taxId.trim()) {
        toast.error(t('Unified social credit code or tax ID is required'))
        return
      }
      if (
        !contactName.trim() ||
        (!contactPhone.trim() && !contactEmail.trim())
      ) {
        toast.error(t('Contact name and phone or email are required'))
        return
      }
      if (brandLogoUrl.trim() && !isValidHttpsUrl(brandLogoUrl)) {
        toast.error(t('Brand logo URL must use HTTPS'))
        return
      }
    }

    const payload: SubmitAgentApplicationRequest = {
      apply_type: applyType,
      ...(contactName.trim() ? { contact_name: contactName.trim() } : {}),
      ...(contactPhone.trim() ? { contact_phone: contactPhone.trim() } : {}),
      ...(contactEmail.trim() ? { contact_email: contactEmail.trim() } : {}),
      ...(businessScope.trim() ? { business_scope: businessScope.trim() } : {}),
      ...(expectedMonthlyVolume.trim()
        ? { expected_monthly_volume: expectedMonthlyVolume.trim() }
        : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
    }

    if (applyType === AGENT_TYPE.ENTERPRISE) {
      payload.company_name = companyName.trim()
      payload.tax_id = taxId.trim()
      if (brandName.trim()) payload.brand_name = brandName.trim()
      if (brandLogoUrl.trim()) payload.brand_logo_url = brandLogoUrl.trim()
      if (brandWelcomeText.trim()) {
        payload.brand_welcome_text = brandWelcomeText.trim()
      }
      if (brandSupportContact.trim()) {
        payload.brand_support_contact = brandSupportContact.trim()
      }
      if (bankName.trim()) payload.settlement_bank_name = bankName.trim()
      if (bankBranch.trim()) payload.settlement_bank_branch = bankBranch.trim()
      if (bankAccount.trim()) {
        payload.settlement_bank_account = bankAccount.trim()
      }
      if (accountName.trim()) {
        payload.settlement_account_name = accountName.trim()
      }
      payload.invoice_type = invoiceType
    }

    submitMutation.mutate(payload)
  }

  let dialogTitle = t('Apply as Agent')
  if (view === 'history') {
    dialogTitle = t('Application History')
  } else if (isUpgradeMode) {
    dialogTitle = t('Upgrade to Enterprise Partner')
  }

  const canSubmitNew =
    !hasPendingApp &&
    ((isUpgradeMode && enterpriseEnabled) ||
      (!isUpgradeMode && (personalEnabled || enterpriseEnabled)))

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={dialogTitle}
      description={
        isUpgradeMode
          ? t(
              'Upgrade your personal agent account in place. Existing team lineage, invite codes, and reward balances are preserved.'
            )
          : t(
              'Apply for a Personal Agent or verified Enterprise Partner workspace.'
            )
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-2xl'
      contentHeight='auto'
      bodyClassName='space-y-4 max-h-[72vh] overflow-y-auto'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={submitMutation.isPending}
          >
            {view === 'history' ? t('Close') : t('Cancel')}
          </Button>
          {view === 'apply' && canSubmitNew ? (
            <Button
              type='button'
              onClick={handleSubmit}
              disabled={submitMutation.isPending}
            >
              {submitMutation.isPending ? (
                <Loader2 className='size-4 animate-spin' aria-hidden='true' />
              ) : null}
              {isUpgradeMode
                ? t('Submit Upgrade Application')
                : t('Submit Application')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className='space-y-4'>
        {/* Mode Switcher: New Application vs History */}
        <div className='border-border bg-muted/40 inline-flex rounded-[2px] border p-0.5'>
          <Button
            type='button'
            size='xs'
            variant={view === 'apply' ? 'default' : 'ghost'}
            disabled={!canSubmitNew}
            onClick={() => setView('apply')}
            className='rounded-[2px]'
          >
            <Sparkles className='size-3.5' aria-hidden='true' />
            {isUpgradeMode ? t('Enterprise Upgrade') : t('New Application')}
          </Button>
          <Button
            type='button'
            size='xs'
            variant={view === 'history' ? 'default' : 'ghost'}
            onClick={() => setView('history')}
            className='rounded-[2px]'
          >
            <Clock className='size-3.5' aria-hidden='true' />
            {t('My Applications')}
          </Button>
        </div>

        {view === 'apply' ? (
          <div className='space-y-4'>
            {!isUpgradeMode && personalEnabled && enterpriseEnabled ? (
              <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                <button
                  type='button'
                  onClick={() => setApplyType(AGENT_TYPE.PERSONAL)}
                  className={
                    applyType === AGENT_TYPE.PERSONAL
                      ? 'border-foreground bg-muted/40 flex items-start gap-3 rounded-[2px] border-2 p-3 text-left transition-colors'
                      : 'border-border bg-background hover:bg-muted/20 flex items-start gap-3 rounded-[2px] border p-3 text-left transition-colors'
                  }
                >
                  <UserCheck
                    className='mt-0.5 size-4 shrink-0'
                    aria-hidden='true'
                  />
                  <div className='space-y-0.5'>
                    <div className='font-mono text-xs font-semibold uppercase'>
                      {t('Personal Agent')}
                    </div>
                    <p className='text-muted-foreground text-xs'>
                      {overview.personal_auto_approve
                        ? t(
                            'Instant activation for personal campaign links, analytics, and payouts.'
                          )
                        : t(
                            'Campaign invite codes, analytics, and personal payouts.'
                          )}
                    </p>
                  </div>
                </button>
                <button
                  type='button'
                  onClick={() => setApplyType(AGENT_TYPE.ENTERPRISE)}
                  className={
                    applyType === AGENT_TYPE.ENTERPRISE
                      ? 'border-foreground bg-muted/40 flex items-start gap-3 rounded-[2px] border-2 p-3 text-left transition-colors'
                      : 'border-border bg-background hover:bg-muted/20 flex items-start gap-3 rounded-[2px] border p-3 text-left transition-colors'
                  }
                >
                  <Building2
                    className='mt-0.5 size-4 shrink-0'
                    aria-hidden='true'
                  />
                  <div className='space-y-0.5'>
                    <div className='font-mono text-xs font-semibold uppercase'>
                      {t('Enterprise Partner')}
                    </div>
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'Co-branded sign-up, team seats, quota allocation, corporate bank & VAT invoicing, and webhooks.'
                      )}
                    </p>
                  </div>
                </button>
              </div>
            ) : null}

            {applyType === AGENT_TYPE.PERSONAL &&
            overview.personal_auto_approve ? (
              <Alert className='rounded-[2px]'>
                <Sparkles className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t(
                    'Personal agent applications are auto-approved immediately upon submission.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}

            {/* Enterprise KYB Fields */}
            {applyType === AGENT_TYPE.ENTERPRISE ? (
              <div className='border-border bg-muted/15 space-y-3 rounded-[2px] border p-3.5'>
                <div className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                  {t('Enterprise KYB Verification')}
                </div>
                <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                  <div className='space-y-1.5'>
                    <Label htmlFor='app-company-name' className='lyber-eyebrow'>
                      {t('Company / Organization Name')} *
                    </Label>
                    <Input
                      id='app-company-name'
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      maxLength={128}
                      placeholder={t('Legal entity name')}
                      className='h-9 rounded-[2px] text-sm'
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='app-tax-id' className='lyber-eyebrow'>
                      {t('Tax ID / Unified Credit Code')} *
                    </Label>
                    <Input
                      id='app-tax-id'
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      maxLength={64}
                      placeholder={t('Company tax registration ID')}
                      className='h-9 rounded-[2px] font-mono text-xs'
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Contact & Business Info */}
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
              <div className='space-y-1.5'>
                <Label htmlFor='app-contact-name' className='lyber-eyebrow'>
                  {applyType === AGENT_TYPE.ENTERPRISE
                    ? `${t('Contact Name')} *`
                    : t('Contact Name')}
                </Label>
                <Input
                  id='app-contact-name'
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  maxLength={64}
                  className='h-9 rounded-[2px] text-sm'
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='app-contact-phone' className='lyber-eyebrow'>
                  {t('Contact Phone')}
                </Label>
                <Input
                  id='app-contact-phone'
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  maxLength={32}
                  className='h-9 rounded-[2px] font-mono text-xs'
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='app-contact-email' className='lyber-eyebrow'>
                  {t('Contact Email')}
                </Label>
                <Input
                  id='app-contact-email'
                  type='email'
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  maxLength={128}
                  className='h-9 rounded-[2px] text-sm'
                />
              </div>
            </div>

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='app-business-scope' className='lyber-eyebrow'>
                  {t('Business Scope / Channel')}
                </Label>
                <Input
                  id='app-business-scope'
                  value={businessScope}
                  onChange={(e) => setBusinessScope(e.target.value)}
                  maxLength={255}
                  placeholder={t('e.g. SaaS reseller, AI developer community')}
                  className='h-9 rounded-[2px] text-sm'
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='app-monthly-volume' className='lyber-eyebrow'>
                  {t('Expected Monthly Volume')}
                </Label>
                <Input
                  id='app-monthly-volume'
                  value={expectedMonthlyVolume}
                  onChange={(e) => setExpectedMonthlyVolume(e.target.value)}
                  maxLength={64}
                  placeholder={t('e.g. $5,000 - $20,000 / mo')}
                  className='h-9 rounded-[2px] text-sm'
                />
              </div>
            </div>

            {/* Enterprise Co-Marketing & Settlement Defaults */}
            {applyType === AGENT_TYPE.ENTERPRISE ? (
              <>
                <div className='border-border bg-muted/15 space-y-3 rounded-[2px] border p-3.5'>
                  <div className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                    {t('Co-Marketing Branding (Optional)')}
                  </div>
                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='app-brand-name' className='lyber-eyebrow'>
                        {t('Brand Display Name')}
                      </Label>
                      <Input
                        id='app-brand-name'
                        value={brandName}
                        onChange={(e) => setBrandName(e.target.value)}
                        maxLength={100}
                        placeholder={t('Defaults to company name')}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='app-brand-logo' className='lyber-eyebrow'>
                        {t('Brand Logo URL (HTTPS)')}
                      </Label>
                      <Input
                        id='app-brand-logo'
                        value={brandLogoUrl}
                        onChange={(e) => setBrandLogoUrl(e.target.value)}
                        maxLength={512}
                        placeholder='https://example.com/logo.png'
                        className='h-9 rounded-[2px] font-mono text-xs'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='app-brand-welcome'
                        className='lyber-eyebrow'
                      >
                        {t('Sign-Up Welcome Text')}
                      </Label>
                      <Input
                        id='app-brand-welcome'
                        value={brandWelcomeText}
                        onChange={(e) => setBrandWelcomeText(e.target.value)}
                        maxLength={255}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='app-brand-support'
                        className='lyber-eyebrow'
                      >
                        {t('Partner Support Contact')}
                      </Label>
                      <Input
                        id='app-brand-support'
                        value={brandSupportContact}
                        onChange={(e) => setBrandSupportContact(e.target.value)}
                        maxLength={128}
                        placeholder={t('Support email, phone, or URL')}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                  </div>
                </div>

                <div className='border-border bg-muted/15 space-y-3 rounded-[2px] border p-3.5'>
                  <div className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                    {t('Corporate Settlement & Invoice Defaults (Optional)')}
                  </div>
                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='app-bank-name' className='lyber-eyebrow'>
                        {t('Bank Name')}
                      </Label>
                      <Input
                        id='app-bank-name'
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        maxLength={128}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='app-bank-branch'
                        className='lyber-eyebrow'
                      >
                        {t('Bank Branch')}
                      </Label>
                      <Input
                        id='app-bank-branch'
                        value={bankBranch}
                        onChange={(e) => setBankBranch(e.target.value)}
                        maxLength={128}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='app-account-name'
                        className='lyber-eyebrow'
                      >
                        {t('Corporate Account Name')}
                      </Label>
                      <Input
                        id='app-account-name'
                        value={accountName}
                        onChange={(e) => setAccountName(e.target.value)}
                        maxLength={128}
                        className='h-9 rounded-[2px] text-sm'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='app-bank-account'
                        className='lyber-eyebrow'
                      >
                        {t('Corporate Bank Account')}
                      </Label>
                      <Input
                        id='app-bank-account'
                        value={bankAccount}
                        onChange={(e) => setBankAccount(e.target.value)}
                        maxLength={128}
                        className='h-9 rounded-[2px] font-mono text-xs'
                      />
                    </div>
                    <div className='space-y-1.5 sm:col-span-2'>
                      <Label
                        htmlFor='app-invoice-type'
                        className='lyber-eyebrow'
                      >
                        {t('Default VAT Invoice Type')}
                      </Label>
                      <Select
                        items={[
                          { value: INVOICE_TYPE.NONE, label: t('No Invoice') },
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
                          id='app-invoice-type'
                          className='h-9 w-full rounded-[2px] font-mono text-xs'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            <SelectItem value={INVOICE_TYPE.NONE}>
                              {t('No Invoice')}
                            </SelectItem>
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
                  </div>
                </div>
              </>
            ) : null}

            <div className='space-y-1.5'>
              <Label htmlFor='app-remark' className='lyber-eyebrow'>
                {t('Additional Notes')}
              </Label>
              <Textarea
                id='app-remark'
                rows={2}
                maxLength={500}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder={t('Optional details for the review team')}
                className='rounded-[2px] text-sm'
              />
            </div>
          </div>
        ) : (
          <div className='space-y-3'>
            {historyQuery.isLoading ? (
              <div className='space-y-2'>
                <Skeleton className='h-16 w-full rounded-[2px]' />
                <Skeleton className='h-16 w-full rounded-[2px]' />
              </div>
            ) : null}

            {!historyQuery.isLoading &&
            (historyQuery.data?.length ?? 0) === 0 ? (
              <div className='border-border bg-muted/20 flex flex-col items-center gap-2 rounded-[2px] border p-6 text-center'>
                <FileText
                  className='text-muted-foreground size-6'
                  aria-hidden='true'
                />
                <p className='text-muted-foreground text-xs'>
                  {t('No agent applications submitted yet.')}
                </p>
              </div>
            ) : null}

            {historyQuery.data?.map((app) => {
              const meta = getApplicationStatusMeta(app.status)
              return (
                <div
                  key={app.id}
                  className='border-border bg-background space-y-2 rounded-[2px] border p-3.5'
                >
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <Badge
                        variant='outline'
                        className='rounded-[2px] font-mono text-[10px] uppercase'
                      >
                        {app.apply_type === AGENT_TYPE.ENTERPRISE
                          ? t('Enterprise Partner')
                          : t('Personal Agent')}
                      </Badge>
                      {app.is_upgrade ? (
                        <Badge
                          variant='secondary'
                          className='rounded-[2px] font-mono text-[10px] uppercase'
                        >
                          {t('Upgrade')}
                        </Badge>
                      ) : null}
                      <StatusBadge
                        label={t(meta.labelKey)}
                        variant={meta.variant}
                        copyable={false}
                      />
                    </div>
                    <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                      {formatTimestampToDate(app.created_at)}
                    </span>
                  </div>

                  {app.company_name ? (
                    <div className='font-mono text-xs'>
                      <span className='font-semibold'>{app.company_name}</span>
                      {app.tax_id ? (
                        <span className='text-muted-foreground ml-2'>
                          ({app.tax_id})
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {app.review_note ? (
                    <div className='border-border bg-muted/30 rounded-[2px] border px-2.5 py-1.5 text-xs'>
                      <span className='text-muted-foreground font-mono text-[11px] uppercase'>
                        {t('Review Note')}:{' '}
                      </span>
                      <span>{app.review_note}</span>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Dialog>
  )
}
