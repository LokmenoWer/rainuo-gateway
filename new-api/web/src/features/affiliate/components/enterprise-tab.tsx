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
  BadgeCheck,
  Building2,
  CheckCircle2,
  Edit3,
  Headphones,
  KeyRound,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  Webhook,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { TitledCard } from '@/components/ui/titled-card'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  addEnterpriseMember,
  getEnterpriseWebhookConfig,
  listEnterpriseMembers,
  removeEnterpriseMember,
  testEnterpriseWebhook,
  updateEnterpriseMember,
  updateEnterpriseProfile,
  updateEnterpriseWebhookConfig,
} from '../api'
import {
  AFFILIATE_PERM,
  AGENT_MEMBER_ROLE,
  AGENT_MEMBER_STATUS,
  ALL_WEBHOOK_EVENTS,
  getMemberRoleLabelKey,
  getMemberStatusMeta,
  getWebhookEventMeta,
  hasAffiliatePermission,
  INVOICE_TYPE,
  isValidHttpsUrl,
  parseStrictNonNegativeInt,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  DelegatedMemberRole,
  EnterpriseMemberDTO,
  EnterpriseWebhookTestResult,
  UpdateEnterpriseProfileRequest,
} from '../types'

type EnterpriseSubPanel = 'branding' | 'members' | 'webhooks'

interface EnterpriseTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
  onChanged: () => void
}

export function EnterpriseTab({
  overview,
  agentId,
  onChanged,
}: EnterpriseTabProps) {
  const { t } = useTranslation()

  const canEditProfile = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.ENTERPRISE_PROFILE_WRITE
  )
  const canReadMembers = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.MEMBERS_READ
  )
  const canManageMembers = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.MEMBERS_MANAGE
  )
  const canManageWebhook = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.WEBHOOK_MANAGE
  )

  const availablePanels: EnterpriseSubPanel[] = []
  if (canEditProfile) availablePanels.push('branding')
  if (canReadMembers) availablePanels.push('members')
  if (canManageWebhook) availablePanels.push('webhooks')

  const [subPanel, setSubPanel] = useState<EnterpriseSubPanel>(
    availablePanels[0] ?? 'members'
  )

  const effectivePanel: EnterpriseSubPanel = availablePanels.includes(subPanel)
    ? subPanel
    : (availablePanels[0] ?? 'members')

  return (
    <div className='space-y-4'>
      {/* Sub-panel selector */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3'>
        <div className='border-border bg-muted/40 inline-flex flex-wrap rounded-[2px] border p-0.5'>
          {canEditProfile ? (
            <Button
              type='button'
              size='xs'
              variant={effectivePanel === 'branding' ? 'default' : 'ghost'}
              onClick={() => setSubPanel('branding')}
              className='rounded-[2px]'
            >
              <Palette className='size-3.5' aria-hidden='true' />
              {t('Brand & Profile')}
            </Button>
          ) : null}
          {canReadMembers ? (
            <Button
              type='button'
              size='xs'
              variant={effectivePanel === 'members' ? 'default' : 'ghost'}
              onClick={() => setSubPanel('members')}
              className='rounded-[2px]'
            >
              <Users className='size-3.5' aria-hidden='true' />
              {t('Team Seats')}
            </Button>
          ) : null}
          {canManageWebhook ? (
            <Button
              type='button'
              size='xs'
              variant={effectivePanel === 'webhooks' ? 'default' : 'ghost'}
              onClick={() => setSubPanel('webhooks')}
              className='rounded-[2px]'
            >
              <Webhook className='size-3.5' aria-hidden='true' />
              {t('Webhooks')}
            </Button>
          ) : null}
        </div>

        {overview.agent?.company_name ? (
          <div className='text-muted-foreground flex items-center gap-1.5 font-mono text-xs'>
            <Building2 className='size-3.5' aria-hidden='true' />
            <span className='font-semibold'>{overview.agent.company_name}</span>
          </div>
        ) : null}
      </div>

      {effectivePanel === 'branding' && canEditProfile ? (
        <EnterpriseBrandingPanel
          overview={overview}
          agentId={agentId}
          onSaved={onChanged}
        />
      ) : null}

      {effectivePanel === 'members' && canReadMembers ? (
        <EnterpriseMembersPanel
          agentId={agentId}
          canManage={canManageMembers}
          onChanged={onChanged}
        />
      ) : null}

      {effectivePanel === 'webhooks' && canManageWebhook ? (
        <EnterpriseWebhookPanel agentId={agentId} />
      ) : null}
    </div>
  )
}

// ============================================================================
// Sub-Panel 1: Brand & Co-Marketing Profile + Live /sign-up Preview
// ============================================================================

function getPreviewMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0)
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 1)}${parts[1].slice(0, 1)}`.toUpperCase()
  }
  return name.trim().slice(0, 2).toUpperCase()
}

function EnterpriseBrandingPanel({
  overview,
  agentId,
  onSaved,
}: {
  overview: AffiliateOverviewResponse
  agentId?: number
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const agent = overview.agent

  const [brandName, setBrandName] = useState(agent?.brand_name || '')
  const [brandLogoUrl, setBrandLogoUrl] = useState(agent?.brand_logo_url || '')
  const [brandWelcomeText, setBrandWelcomeText] = useState(
    agent?.brand_welcome_text || ''
  )
  const [brandSupportContact, setBrandSupportContact] = useState(
    agent?.brand_support_contact || ''
  )
  const [contactName, setContactName] = useState(agent?.contact_name || '')
  const [contactPhone, setContactPhone] = useState(agent?.contact_phone || '')
  const [contactEmail, setContactEmail] = useState(agent?.contact_email || '')
  const [bankName, setBankName] = useState(agent?.settlement_bank_name || '')
  const [bankBranch, setBankBranch] = useState(
    agent?.settlement_bank_branch || ''
  )
  const [bankAccount, setBankAccount] = useState(
    agent?.settlement_bank_account || ''
  )
  const [accountName, setAccountName] = useState(
    agent?.settlement_account_name || ''
  )
  const [defaultInvoiceType, setDefaultInvoiceType] = useState(
    agent?.default_invoice_type || INVOICE_TYPE.NONE
  )
  const [previewImgError, setPreviewImgError] = useState(false)

  useEffect(() => {
    setBrandName(agent?.brand_name || '')
    setBrandLogoUrl(agent?.brand_logo_url || '')
    setBrandWelcomeText(agent?.brand_welcome_text || '')
    setBrandSupportContact(agent?.brand_support_contact || '')
    setContactName(agent?.contact_name || '')
    setContactPhone(agent?.contact_phone || '')
    setContactEmail(agent?.contact_email || '')
    setBankName(agent?.settlement_bank_name || '')
    setBankBranch(agent?.settlement_bank_branch || '')
    setBankAccount(agent?.settlement_bank_account || '')
    setAccountName(agent?.settlement_account_name || '')
    setDefaultInvoiceType(agent?.default_invoice_type || INVOICE_TYPE.NONE)
  }, [agent])

  useEffect(() => {
    setPreviewImgError(false)
  }, [brandLogoUrl])

  const saveMutation = useMutation({
    mutationFn: async (payload: UpdateEnterpriseProfileRequest) => {
      const res = await updateEnterpriseProfile(payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to update enterprise profile'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Enterprise profile saved'))
      onSaved()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update enterprise profile'))
    },
  })

  const logoTrimmed = brandLogoUrl.trim()
  const logoInvalid = logoTrimmed !== '' && !isValidHttpsUrl(logoTrimmed)

  const handleSave = () => {
    if (logoInvalid) {
      toast.error(t('Brand logo URL must use HTTPS'))
      return
    }
    saveMutation.mutate({
      brand_name: brandName.trim(),
      brand_logo_url: logoTrimmed,
      brand_welcome_text: brandWelcomeText.trim(),
      brand_support_contact: brandSupportContact.trim(),
      contact_name: contactName.trim(),
      contact_phone: contactPhone.trim(),
      contact_email: contactEmail.trim(),
      settlement_bank_name: bankName.trim(),
      settlement_bank_branch: bankBranch.trim(),
      settlement_bank_account: bankAccount.trim(),
      settlement_account_name: accountName.trim(),
      default_invoice_type: defaultInvoiceType,
    })
  }

  const previewName =
    brandName.trim() || agent?.company_name || t('Your Enterprise Brand')
  const showPreviewLogo =
    logoTrimmed !== '' && isValidHttpsUrl(logoTrimmed) && !previewImgError

  return (
    <div className='space-y-4'>
      {/* Read-only Verified KYB & Contract Summary */}
      <TitledCard
        title={t('Verified KYB & Enterprise Quotas')}
        description={t(
          'Legal entity details and enterprise caps are managed by platform administrators.'
        )}
        icon={<ShieldCheck className='size-4' />}
        accentColor='gold'
        disableHoverEffect
      >
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
          <div className='border-border bg-background rounded-[2px] border p-3'>
            <div className='lyber-eyebrow'>{t('Company Name')}</div>
            <div className='mt-1 truncate text-sm font-semibold'>
              {agent?.company_name || '-'}
            </div>
          </div>
          <div className='border-border bg-background rounded-[2px] border p-3'>
            <div className='lyber-eyebrow'>{t('Tax ID')}</div>
            <div className='mt-1 truncate font-mono text-xs font-semibold'>
              {agent?.tax_id || '-'}
            </div>
          </div>
          <div className='border-border bg-background rounded-[2px] border p-3'>
            <div className='lyber-eyebrow'>{t('Contract')}</div>
            <div className='mt-1 font-mono text-xs font-semibold'>
              {agent?.contract_code || '-'}
              {agent?.contract_expires_at ? (
                <div className='text-muted-foreground mt-0.5 text-[10px]'>
                  {t('Expires {{date}}', {
                    date: formatTimestampToDate(agent.contract_expires_at),
                  })}
                </div>
              ) : null}
            </div>
          </div>
          <div className='border-border bg-background rounded-[2px] border p-3'>
            <div className='lyber-eyebrow'>{t('Effective Caps')}</div>
            <div className='mt-1 space-y-0.5 font-mono text-[11px] tabular-nums'>
              <div>
                {t('Codes: {{max}} · Seats: {{seats}}', {
                  max: agent?.effective_max_codes ?? overview.max_codes_per_agent,
                  seats:
                    agent?.effective_max_seats ??
                    overview.effective_max_seats ??
                    0,
                })}
              </div>
              <div className='text-muted-foreground'>
                {t('Alloc Daily: {{cap}}', {
                  cap:
                    (agent?.effective_allocation_daily_cap ?? 0) > 0
                      ? formatQuota(agent?.effective_allocation_daily_cap ?? 0)
                      : t('Unlimited'),
                })}
              </div>
            </div>
          </div>
        </div>
      </TitledCard>

      {/* Branding Form + Live /sign-up Partner Card Preview */}
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]'>
        <TitledCard
          title={t('Brand & Co-Marketing Settings')}
          description={t(
            'Customize how your verified partner card appears on the /sign-up registration page.'
          )}
          icon={<Palette className='size-4' />}
          accentColor='ink'
          disableHoverEffect
        >
          <div className='space-y-4'>
            {!overview.enterprise_branded_signup_enabled ? (
              <Alert className='rounded-[2px]'>
                <AlertTriangle className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t(
                    'Co-branded sign-up cards are currently disabled globally by the administrator.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='ent-brand-name' className='lyber-eyebrow'>
                  {t('Brand Display Name')}
                </Label>
                <Input
                  id='ent-brand-name'
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  maxLength={100}
                  placeholder={agent?.company_name || t('Partner Brand Name')}
                  className='h-9 rounded-[2px] text-sm'
                />
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='ent-brand-logo' className='lyber-eyebrow'>
                  {t('Brand Logo URL (HTTPS)')}
                </Label>
                <Input
                  id='ent-brand-logo'
                  value={brandLogoUrl}
                  onChange={(e) => setBrandLogoUrl(e.target.value)}
                  maxLength={512}
                  aria-invalid={logoInvalid}
                  placeholder='https://cdn.example.com/logo.png'
                  className='h-9 rounded-[2px] font-mono text-xs'
                />
                {logoInvalid ? (
                  <p className='text-destructive text-xs'>
                    {t('Brand logo URL must use HTTPS')}
                  </p>
                ) : null}
              </div>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='ent-brand-welcome' className='lyber-eyebrow'>
                {t('Sign-Up Welcome Text')}
              </Label>
              <Input
                id='ent-brand-welcome'
                value={brandWelcomeText}
                onChange={(e) => setBrandWelcomeText(e.target.value)}
                maxLength={255}
                placeholder={t(
                  'Welcome to our official enterprise AI gateway partner portal.'
                )}
                className='h-9 rounded-[2px] text-sm'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='ent-brand-support' className='lyber-eyebrow'>
                {t('Partner Support Contact')}
              </Label>
              <Input
                id='ent-brand-support'
                value={brandSupportContact}
                onChange={(e) => setBrandSupportContact(e.target.value)}
                maxLength={128}
                placeholder={t('support@partner.com / +86 ...')}
                className='h-9 rounded-[2px] text-sm'
              />
            </div>

            {/* Contact & Settlement Defaults */}
            <div className='border-border space-y-3 border-t pt-4'>
              <div className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                {t('Contact & Settlement Defaults')}
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-contact-name' className='lyber-eyebrow'>
                    {t('Contact Name')}
                  </Label>
                  <Input
                    id='ent-contact-name'
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    maxLength={64}
                    className='h-9 rounded-[2px] text-sm'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-contact-phone' className='lyber-eyebrow'>
                    {t('Contact Phone')}
                  </Label>
                  <Input
                    id='ent-contact-phone'
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    maxLength={32}
                    className='h-9 rounded-[2px] font-mono text-xs'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-contact-email' className='lyber-eyebrow'>
                    {t('Contact Email')}
                  </Label>
                  <Input
                    id='ent-contact-email'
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
                  <Label htmlFor='ent-bank-name' className='lyber-eyebrow'>
                    {t('Settlement Bank Name')}
                  </Label>
                  <Input
                    id='ent-bank-name'
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    maxLength={128}
                    className='h-9 rounded-[2px] text-sm'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-bank-branch' className='lyber-eyebrow'>
                    {t('Settlement Bank Branch')}
                  </Label>
                  <Input
                    id='ent-bank-branch'
                    value={bankBranch}
                    onChange={(e) => setBankBranch(e.target.value)}
                    maxLength={128}
                    className='h-9 rounded-[2px] text-sm'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-account-name' className='lyber-eyebrow'>
                    {t('Corporate Account Name')}
                  </Label>
                  <Input
                    id='ent-account-name'
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    maxLength={128}
                    className='h-9 rounded-[2px] text-sm'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='ent-bank-account' className='lyber-eyebrow'>
                    {t('Corporate Bank Account')}
                  </Label>
                  <Input
                    id='ent-bank-account'
                    value={bankAccount}
                    onChange={(e) => setBankAccount(e.target.value)}
                    maxLength={128}
                    className='h-9 rounded-[2px] font-mono text-xs'
                  />
                </div>
                <div className='space-y-1.5 sm:col-span-2'>
                  <Label
                    htmlFor='ent-default-invoice'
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
                    value={defaultInvoiceType}
                    onValueChange={(value) => {
                      if (value) setDefaultInvoiceType(value)
                    }}
                  >
                    <SelectTrigger
                      id='ent-default-invoice'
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

            <div className='flex justify-end pt-2'>
              <Button
                type='button'
                onClick={handleSave}
                disabled={saveMutation.isPending || logoInvalid}
              >
                {saveMutation.isPending ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : null}
                {t('Save Enterprise Profile')}
              </Button>
            </div>
          </div>
        </TitledCard>

        {/* Live /sign-up Partner Card Preview */}
        <TitledCard
          title={t('Live /sign-up Partner Card Preview')}
          description={t(
            'Preview how new invitees see your verified enterprise branding during registration.'
          )}
          icon={<Building2 className='size-4' />}
          accentColor='gold'
          disableHoverEffect
        >
          <div className='space-y-4'>
            <div
              data-testid='enterprise-branding-preview'
              className='border-border bg-card relative overflow-hidden rounded-[2px] border p-4 shadow-[3px_3px_0_0_rgba(11,11,10,0.08)] dark:shadow-[3px_3px_0_0_rgba(255,215,0,0.12)]'
            >
              <div className='bg-[var(--lyber-accent,#ffd700)] absolute inset-y-0 left-0 w-1' />
              <div className='flex items-start gap-3 pl-1.5'>
                {showPreviewLogo ? (
                  <img
                    src={logoTrimmed}
                    alt={previewName}
                    referrerPolicy='no-referrer'
                    onError={() => setPreviewImgError(true)}
                    className='border-border size-11 shrink-0 rounded-[2px] border bg-white object-contain p-1'
                  />
                ) : (
                  <div
                    aria-hidden='true'
                    className='flex size-11 shrink-0 items-center justify-center rounded-[2px] border border-[#0b0b0a]/20 bg-[#0b0b0a] font-mono text-sm font-bold tracking-[0.06em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'
                  >
                    {getPreviewMonogram(previewName) || (
                      <Building2 className='size-5' />
                    )}
                  </div>
                )}

                <div className='min-w-0 flex-1 space-y-1.5'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <span className='font-display truncate text-sm font-bold tracking-[-0.02em]'>
                      {previewName}
                    </span>
                    <span className='inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-[#0b0b0a] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.06em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'>
                      <BadgeCheck className='size-3' aria-hidden='true' />
                      {t('Verified Enterprise Partner')}
                    </span>
                  </div>
                  {brandWelcomeText.trim() ? (
                    <p className='text-muted-foreground text-xs leading-relaxed'>
                      {brandWelcomeText.trim()}
                    </p>
                  ) : (
                    <p className='text-muted-foreground/60 text-xs italic'>
                      {t('Add welcome text to greet invitees on sign-up.')}
                    </p>
                  )}
                  {brandSupportContact.trim() ? (
                    <div className='text-muted-foreground flex items-center gap-1.5 font-mono text-[11px]'>
                      <Headphones
                        className='size-3 shrink-0'
                        aria-hidden='true'
                      />
                      <span className='truncate'>
                        {t('Partner Support: {{contact}}', {
                          contact: brandSupportContact.trim(),
                        })}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className='border-border bg-muted/20 space-y-1 rounded-[2px] border p-3 font-mono text-[11px]'>
              <div className='text-muted-foreground uppercase'>
                {t('Active Invite URL Pattern')}
              </div>
              <div className='truncate'>
                /sign-up?aff={overview.aff_code || 'YOUR_CODE'}
              </div>
            </div>
          </div>
        </TitledCard>
      </div>
    </div>
  )
}

// ============================================================================
// Sub-Panel 2: Multi-Seat Team Members RBAC
// ============================================================================

function EnterpriseMembersPanel({
  agentId,
  canManage,
  onChanged,
}: {
  agentId?: number
  canManage: boolean
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [addOpen, setAddOpen] = useState(false)
  const [editingMember, setEditingMember] =
    useState<EnterpriseMemberDTO | null>(null)
  const [removingMember, setRemovingMember] =
    useState<EnterpriseMemberDTO | null>(null)

  const membersQuery = useQuery({
    queryKey: ['affiliate', 'enterprise', 'members', agentId ?? 0],
    queryFn: async () => {
      const res = await listEnterpriseMembers(agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load team members'))
      }
      return res.data
    },
    retry: false,
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({
      queryKey: ['affiliate', 'enterprise', 'members'],
    })
    onChanged()
  }

  const removeMutation = useMutation({
    mutationFn: async (memberUserId: number) => {
      const res = await removeEnterpriseMember(memberUserId, agentId)
      if (!res.success) {
        throw createServerError(res, t('Failed to remove team member'))
      }
    },
    onSuccess: () => {
      toast.success(t('Team seat removed'))
      setRemovingMember(null)
      refreshAll()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to remove team member'))
    },
  })

  const data = membersQuery.data
  const items = data?.items ?? []
  const usedSeats = data?.used_seats ?? 0
  const maxSeats = data?.max_seats ?? 0

  const columns: StaticDataTableColumn<EnterpriseMemberDTO>[] = [
    {
      id: 'member',
      header: t('Operator'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <div className='flex items-center gap-1.5'>
            <span className='truncate text-sm font-medium'>
              {row.display_name || row.username}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              #{row.member_user_id}
            </span>
          </div>
          <div className='text-muted-foreground font-mono text-[11px]'>
            @{row.username}
          </div>
        </div>
      ),
    },
    {
      id: 'role',
      header: t('Role'),
      cell: (row) => (
        <span className='lyber-flag'>
          {t(getMemberRoleLabelKey(row.role))}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('Status'),
      cell: (row) => {
        const meta = getMemberStatusMeta(row.status)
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
      id: 'permissions',
      header: t('Permissions'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {t('{{count}} scopes', { count: row.permissions?.length ?? 0 })}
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
    {
      id: 'created_at',
      header: t('Added'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {formatTimestampToDate(row.created_at)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: t('Actions'),
      className: 'text-right',
      cellClassName: 'text-right',
      cell: (row) => {
        if (!canManage) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }
        return (
          <div className='flex items-center justify-end gap-1'>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-7 rounded-[2px]'
              onClick={() => setEditingMember(row)}
              aria-label={t('Edit member')}
              title={t('Edit member')}
            >
              <Edit3 className='size-3.5' aria-hidden='true' />
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='text-destructive hover:text-destructive size-7 rounded-[2px]'
              onClick={() => setRemovingMember(row)}
              aria-label={t('Remove member')}
              title={t('Remove member')}
            >
              <Trash2 className='size-3.5' aria-hidden='true' />
            </Button>
          </div>
        )
      },
    },
  ]

  return (
    <TitledCard
      title={t('Enterprise Multi-Seat Operators')}
      description={t(
        'Delegate workspace access to managers, sales reps, and finance staff with granular RBAC.'
      )}
      icon={<Users className='size-4' />}
      accentColor='ink'
      disableHoverEffect
      action={
        <div className='flex items-center gap-2'>
          <Badge
            variant='outline'
            className='rounded-[2px] font-mono text-[11px] tabular-nums'
          >
            {t('Seats: {{used}} / {{max}}', {
              used: usedSeats,
              max: maxSeats,
            })}
          </Badge>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void membersQuery.refetch()}
            disabled={membersQuery.isFetching}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                membersQuery.isFetching && 'animate-spin'
              )}
              aria-hidden='true'
            />
            {t('Refresh')}
          </Button>
          {canManage ? (
            <Button
              type='button'
              size='sm'
              disabled={maxSeats > 0 && usedSeats >= maxSeats}
              onClick={() => setAddOpen(true)}
            >
              <Plus className='size-3.5' aria-hidden='true' />
              {t('Add Member')}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className='space-y-4'>
        {/* Role Capability Legend */}
        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
          <div className='border-border bg-muted/20 rounded-[2px] border p-2.5 text-xs'>
            <div className='font-mono font-semibold uppercase'>
              {t('Manager')}
            </div>
            <p className='text-muted-foreground mt-0.5 text-[11px]'>
              {t(
                'Manages all invite codes, team tree, sub-agents, statements, and quota allocations.'
              )}
            </p>
          </div>
          <div className='border-border bg-muted/20 rounded-[2px] border p-2.5 text-xs'>
            <div className='font-mono font-semibold uppercase'>
              {t('Sales')}
            </div>
            <p className='text-muted-foreground mt-0.5 text-[11px]'>
              {t(
                'Creates and tracks own user invite codes, attributed customers, and commissions.'
              )}
            </p>
          </div>
          <div className='border-border bg-muted/20 rounded-[2px] border p-2.5 text-xs'>
            <div className='font-mono font-semibold uppercase'>
              {t('Finance')}
            </div>
            <p className='text-muted-foreground mt-0.5 text-[11px]'>
              {t(
                'Views statements, exports CSVs, submits & cancels payouts, and uploads VAT invoice numbers.'
              )}
            </p>
          </div>
        </div>

        {membersQuery.isLoading ? (
          <div className='space-y-2'>
            <Skeleton className='h-12 w-full rounded-[2px]' />
            <Skeleton className='h-12 w-full rounded-[2px]' />
          </div>
        ) : null}

        {membersQuery.isError ? (
          <ErrorState
            title={t('Failed to load team members')}
            description={
              membersQuery.error instanceof Error
                ? membersQuery.error.message
                : undefined
            }
            onRetry={() => void membersQuery.refetch()}
          />
        ) : null}

        {!membersQuery.isLoading && !membersQuery.isError ? (
          <StaticDataTable
            columns={columns}
            data={items}
            getRowKey={(row) => row.member_user_id}
            className='rounded-[2px]'
            empty={items.length === 0}
            emptyContent={
              <EmptyState
                icon={Users}
                title={t('No delegated seats yet')}
                description={t(
                  'Add team members to collaborate across sales campaigns, customer allocations, and corporate settlements.'
                )}
              />
            }
          />
        ) : null}
      </div>

      <AddMemberDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        agentId={agentId}
        onAdded={refreshAll}
      />

      <EditMemberDialog
        member={editingMember}
        agentId={agentId}
        onOpenChange={(open) => {
          if (!open) setEditingMember(null)
        }}
        onUpdated={refreshAll}
      />

      <ConfirmDialog
        open={Boolean(removingMember)}
        onOpenChange={(open) => {
          if (!open) setRemovingMember(null)
        }}
        title={t('Remove Enterprise Seat')}
        desc={t(
          'Remove @{{username}} from this enterprise workspace? They will immediately lose delegated access.',
          { username: removingMember?.username ?? '' }
        )}
        confirmText={t('Remove')}
        destructive
        isLoading={removeMutation.isPending}
        handleConfirm={() => {
          if (removingMember) {
            removeMutation.mutate(removingMember.member_user_id)
          }
        }}
      />
    </TitledCard>
  )
}

function AddMemberDialog({
  open,
  onOpenChange,
  agentId,
  onAdded,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  agentId?: number
  onAdded: () => void
}) {
  const { t } = useTranslation()
  const [identifier, setIdentifier] = useState('')
  const [role, setRole] = useState<DelegatedMemberRole>(AGENT_MEMBER_ROLE.SALES)
  const [remark, setRemark] = useState('')

  useEffect(() => {
    if (open) {
      setIdentifier('')
      setRole(AGENT_MEMBER_ROLE.SALES)
      setRemark('')
    }
  }, [open])

  const addMutation = useMutation({
    mutationFn: async () => {
      const trimmed = identifier.trim()
      const asInt = parseStrictNonNegativeInt(trimmed)
      const payload =
        asInt != null && asInt > 0
          ? {
              member_user_id: asInt,
              role,
              ...(remark.trim() ? { remark: remark.trim() } : {}),
            }
          : {
              username: trimmed,
              role,
              ...(remark.trim() ? { remark: remark.trim() } : {}),
            }
      const res = await addEnterpriseMember(payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to add team member'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Team member added'))
      onOpenChange(false)
      onAdded()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to add team member'))
    },
  })

  const handleSubmit = () => {
    if (!identifier.trim()) {
      toast.error(t('Please enter a user ID or exact username'))
      return
    }
    addMutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Add Enterprise Team Member')}
      description={t(
        'Assign an existing platform account as a delegated operator seat.'
      )}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={addMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={addMutation.isPending}
          >
            {addMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Add Member')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='space-y-1.5'>
          <Label htmlFor='add-member-identifier' className='lyber-eyebrow'>
            {t('User ID or Exact Username')} *
          </Label>
          <Input
            id='add-member-identifier'
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={t('e.g. 42 or alice_sales')}
            className='h-9 rounded-[2px] font-mono text-xs'
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='add-member-role' className='lyber-eyebrow'>
            {t('Operator Role')}
          </Label>
          <Select
            items={[
              { value: AGENT_MEMBER_ROLE.MANAGER, label: t('Manager') },
              { value: AGENT_MEMBER_ROLE.SALES, label: t('Sales') },
              { value: AGENT_MEMBER_ROLE.FINANCE, label: t('Finance') },
            ]}
            value={role}
            onValueChange={(value) => {
              if (
                value === AGENT_MEMBER_ROLE.MANAGER ||
                value === AGENT_MEMBER_ROLE.SALES ||
                value === AGENT_MEMBER_ROLE.FINANCE
              ) {
                setRole(value)
              }
            }}
          >
            <SelectTrigger
              id='add-member-role'
              className='h-9 w-full rounded-[2px] font-mono text-xs'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value={AGENT_MEMBER_ROLE.MANAGER}>
                  {t('Manager')}
                </SelectItem>
                <SelectItem value={AGENT_MEMBER_ROLE.SALES}>
                  {t('Sales')}
                </SelectItem>
                <SelectItem value={AGENT_MEMBER_ROLE.FINANCE}>
                  {t('Finance')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='add-member-remark' className='lyber-eyebrow'>
            {t('Remark (Optional)')}
          </Label>
          <Textarea
            id='add-member-remark'
            rows={2}
            maxLength={255}
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}

function EditMemberDialog({
  member,
  agentId,
  onOpenChange,
  onUpdated,
}: {
  member: EnterpriseMemberDTO | null
  agentId?: number
  onOpenChange: (open: boolean) => void
  onUpdated: () => void
}) {
  const { t } = useTranslation()
  const [role, setRole] = useState<DelegatedMemberRole>(AGENT_MEMBER_ROLE.SALES)
  const [status, setStatus] = useState(String(AGENT_MEMBER_STATUS.ACTIVE))
  const [remark, setRemark] = useState('')

  useEffect(() => {
    if (member) {
      if (
        member.role === AGENT_MEMBER_ROLE.MANAGER ||
        member.role === AGENT_MEMBER_ROLE.SALES ||
        member.role === AGENT_MEMBER_ROLE.FINANCE
      ) {
        setRole(member.role)
      }
      setStatus(String(member.status))
      setRemark(member.remark || '')
    }
  }, [member])

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!member) return null
      const res = await updateEnterpriseMember(
        member.member_user_id,
        {
          role,
          status: Number.parseInt(status, 10),
          remark: remark.trim(),
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to update team member'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Team member updated'))
      onOpenChange(false)
      onUpdated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update team member'))
    },
  })

  return (
    <Dialog
      open={Boolean(member)}
      onOpenChange={onOpenChange}
      title={t('Edit Team Member')}
      description={
        member ? `${member.display_name || member.username} (@${member.username})` : undefined
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={updateMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => updateMutation.mutate()}
            disabled={updateMutation.isPending}
          >
            {updateMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Save Changes')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='edit-member-role' className='lyber-eyebrow'>
              {t('Operator Role')}
            </Label>
            <Select
              items={[
                { value: AGENT_MEMBER_ROLE.MANAGER, label: t('Manager') },
                { value: AGENT_MEMBER_ROLE.SALES, label: t('Sales') },
                { value: AGENT_MEMBER_ROLE.FINANCE, label: t('Finance') },
              ]}
              value={role}
              onValueChange={(value) => {
                if (
                  value === AGENT_MEMBER_ROLE.MANAGER ||
                  value === AGENT_MEMBER_ROLE.SALES ||
                  value === AGENT_MEMBER_ROLE.FINANCE
                ) {
                  setRole(value)
                }
              }}
            >
              <SelectTrigger
                id='edit-member-role'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={AGENT_MEMBER_ROLE.MANAGER}>
                    {t('Manager')}
                  </SelectItem>
                  <SelectItem value={AGENT_MEMBER_ROLE.SALES}>
                    {t('Sales')}
                  </SelectItem>
                  <SelectItem value={AGENT_MEMBER_ROLE.FINANCE}>
                    {t('Finance')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='edit-member-status' className='lyber-eyebrow'>
              {t('Status')}
            </Label>
            <Select
              items={[
                { value: String(AGENT_MEMBER_STATUS.ACTIVE), label: t('Active') },
                {
                  value: String(AGENT_MEMBER_STATUS.DISABLED),
                  label: t('Disabled'),
                },
              ]}
              value={status}
              onValueChange={(value) => {
                if (value) setStatus(value)
              }}
            >
              <SelectTrigger
                id='edit-member-status'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={String(AGENT_MEMBER_STATUS.ACTIVE)}>
                    {t('Active')}
                  </SelectItem>
                  <SelectItem value={String(AGENT_MEMBER_STATUS.DISABLED)}>
                    {t('Disabled')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='edit-member-remark' className='lyber-eyebrow'>
            {t('Remark')}
          </Label>
          <Textarea
            id='edit-member-remark'
            rows={2}
            maxLength={255}
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}

// ============================================================================
// Sub-Panel 3: Outbound Webhooks + Secret Rotation + Test Ping
// ============================================================================

function EnterpriseWebhookPanel({ agentId }: { agentId?: number }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const webhookQuery = useQuery({
    queryKey: ['affiliate', 'enterprise', 'webhook', agentId ?? 0],
    queryFn: async () => {
      const res = await getEnterpriseWebhookConfig(agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load webhook configuration'))
      }
      return res.data
    },
    retry: false,
  })

  const config = webhookQuery.data

  const [webhookEnabled, setWebhookEnabled] = useState(false)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [customSecret, setCustomSecret] = useState('')
  const [selectedEvents, setSelectedEvents] = useState<string[]>([])
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null)
  const [lastPingResult, setLastPingResult] =
    useState<EnterpriseWebhookTestResult | null>(null)

  useEffect(() => {
    if (config) {
      setWebhookEnabled(Boolean(config.webhook_enabled))
      setWebhookUrl(config.webhook_url || '')
      setSelectedEvents(Array.isArray(config.events) ? config.events : [])
    }
  }, [config])

  const saveMutation = useMutation({
    mutationFn: async (rotateSecret: boolean) => {
      const trimmedUrl = webhookUrl.trim()
      if (webhookEnabled && !trimmedUrl) {
        throw new Error(t('Webhook URL is required before enabling webhooks'))
      }
      if (trimmedUrl && !isValidHttpsUrl(trimmedUrl)) {
        throw new Error(t('Webhook URL must use HTTPS'))
      }
      const trimmedSecret = customSecret.trim()
      if (
        !rotateSecret &&
        trimmedSecret &&
        (trimmedSecret.length < 12 || trimmedSecret.length > 128)
      ) {
        throw new Error(
          t('Webhook secret must be between 12 and 128 characters')
        )
      }
      const res = await updateEnterpriseWebhookConfig(
        {
          webhook_enabled: webhookEnabled,
          webhook_url: trimmedUrl,
          events: selectedEvents,
          ...(rotateSecret ? { rotate_secret: true } : {}),
          ...(!rotateSecret && trimmedSecret
            ? { webhook_secret: trimmedSecret }
            : {}),
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to update webhook settings'))
      }
      return res.data
    },
    onSuccess: (updated) => {
      toast.success(t('Webhook settings saved'))
      setCustomSecret('')
      if (updated.new_secret) {
        setRevealedSecret(updated.new_secret)
      }
      void queryClient.invalidateQueries({
        queryKey: ['affiliate', 'enterprise', 'webhook'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update webhook settings'))
    },
  })

  const pingMutation = useMutation({
    mutationFn: async () => {
      const res = await testEnterpriseWebhook(agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Webhook test failed'))
      }
      return res.data
    },
    onSuccess: (result) => {
      setLastPingResult(result)
      if (result.delivered) {
        toast.success(
          t('Test ping delivered (HTTP {{code}})', { code: result.status_code })
        )
      } else {
        toast.error(result.error || t('Webhook test delivery failed'))
      }
      void queryClient.invalidateQueries({
        queryKey: ['affiliate', 'enterprise', 'webhook'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Webhook test failed'))
    },
  })

  const toggleEvent = (eventKey: string) => {
    setSelectedEvents((prev) =>
      prev.includes(eventKey)
        ? prev.filter((item) => item !== eventKey)
        : [...prev, eventKey]
    )
  }

  if (webhookQuery.isLoading) {
    return <Skeleton className='h-64 w-full rounded-[2px]' />
  }

  if (webhookQuery.isError) {
    return (
      <ErrorState
        title={t('Failed to load webhook configuration')}
        description={
          webhookQuery.error instanceof Error
            ? webhookQuery.error.message
            : undefined
        }
        onRetry={() => void webhookQuery.refetch()}
      />
    )
  }

  const globalEnabled = Boolean(config?.enabled)
  const urlInvalid =
    webhookUrl.trim() !== '' && !isValidHttpsUrl(webhookUrl.trim())

  return (
    <div className='space-y-4'>
      {!globalEnabled ? (
        <Alert className='rounded-[2px]'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('Enterprise webhooks are disabled')}</AlertTitle>
          <AlertDescription>
            {t(
              'Outbound enterprise webhooks are currently disabled by the site administrator.'
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {revealedSecret ? (
        <Alert className='border-[#0b0b0a]/30 bg-[var(--lyber-accent,#ffd700)]/15 rounded-[2px]'>
          <KeyRound className='size-4' aria-hidden='true' />
          <AlertTitle>{t('New Webhook Signing Secret')}</AlertTitle>
          <AlertDescription className='mt-2 space-y-2'>
            <p className='text-xs'>
              {t(
                'Copy this HMAC-SHA256 signing secret now. For security, it will not be displayed again.'
              )}
            </p>
            <div className='flex items-center gap-2'>
              <code className='border-border bg-background flex h-9 min-w-0 flex-1 items-center truncate rounded-[2px] border px-2.5 font-mono text-xs font-semibold'>
                {revealedSecret}
              </code>
              <CopyButton
                value={revealedSecret}
                variant='outline'
                className='size-9 rounded-[2px]'
                iconClassName='size-4'
                tooltip={t('Copy signing secret')}
                aria-label={t('Copy signing secret')}
              />
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className='grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]'>
        <TitledCard
          title={t('Outbound Webhook Configuration')}
          description={t(
            'Receive signed HTTPS event notifications with X-Rainuo-Signature (HMAC-SHA256).'
          )}
          icon={<Webhook className='size-4' />}
          accentColor='ink'
          disableHoverEffect
        >
          <div className='space-y-4'>
            <div className='border-border bg-muted/20 flex items-center justify-between gap-3 rounded-[2px] border p-3'>
              <div className='space-y-0.5'>
                <Label
                  htmlFor='webhook-enabled-switch'
                  className='text-xs font-semibold'
                >
                  {t('Enable Outbound Webhooks')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Deliver real-time affiliate lifecycle events to your HTTPS endpoint.'
                  )}
                </p>
              </div>
              <Switch
                id='webhook-enabled-switch'
                checked={webhookEnabled}
                disabled={!globalEnabled}
                onCheckedChange={setWebhookEnabled}
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='webhook-url' className='lyber-eyebrow'>
                {t('Endpoint URL (HTTPS)')}
              </Label>
              <Input
                id='webhook-url'
                value={webhookUrl}
                disabled={!globalEnabled}
                onChange={(e) => setWebhookUrl(e.target.value)}
                aria-invalid={urlInvalid}
                placeholder='https://api.partner.com/webhooks/affiliate'
                className='h-9 rounded-[2px] font-mono text-xs'
              />
              {urlInvalid ? (
                <p className='text-destructive text-xs'>
                  {t('Webhook URL must use HTTPS')}
                </p>
              ) : null}
            </div>

            {/* Event Toggles */}
            <div className='space-y-2'>
              <Label className='lyber-eyebrow'>{t('Subscribed Events')}</Label>
              <div className='space-y-2'>
                {ALL_WEBHOOK_EVENTS.map((evt) => {
                  const meta = getWebhookEventMeta(evt)
                  const checked = selectedEvents.includes(evt)
                  return (
                    <div
                      key={evt}
                      className='border-border bg-background flex items-center justify-between gap-3 rounded-[2px] border p-2.5'
                    >
                      <div className='min-w-0 space-y-0.5'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <span className='text-xs font-medium'>
                            {t(meta.labelKey)}
                          </span>
                          <code className='text-muted-foreground font-mono text-[10px]'>
                            {evt}
                          </code>
                        </div>
                        <p className='text-muted-foreground text-[11px]'>
                          {t(meta.descKey)}
                        </p>
                      </div>
                      <Switch
                        id={`webhook-evt-${evt}`}
                        checked={checked}
                        disabled={!globalEnabled}
                        onCheckedChange={() => toggleEvent(evt)}
                      />
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Signing Secret */}
            <div className='border-border space-y-2.5 border-t pt-4'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <Label className='lyber-eyebrow'>{t('Signing Secret')}</Label>
                <StatusBadge
                  label={
                    config?.secret_configured
                      ? t('Configured')
                      : t('Not Configured')
                  }
                  variant={config?.secret_configured ? 'success' : 'neutral'}
                  copyable={false}
                />
              </div>
              {config?.secret_configured ? (
                <div className='border-border bg-muted/30 flex items-center justify-between gap-2 rounded-[2px] border px-3 py-2 font-mono text-xs'>
                  <span>whsec_••••••••••••••••••••••••</span>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    disabled={!globalEnabled || saveMutation.isPending}
                    onClick={() => saveMutation.mutate(true)}
                  >
                    <RefreshCw className='size-3' aria-hidden='true' />
                    {t('Rotate Secret')}
                  </Button>
                </div>
              ) : null}
              <div className='space-y-1'>
                <Label htmlFor='webhook-custom-secret' className='text-xs'>
                  {t('Set Custom Secret (Optional, 12-128 chars)')}
                </Label>
                <Input
                  id='webhook-custom-secret'
                  type='password'
                  value={customSecret}
                  disabled={!globalEnabled}
                  onChange={(e) => setCustomSecret(e.target.value)}
                  placeholder={t('Leave blank to keep or auto-generate')}
                  className='h-9 rounded-[2px] font-mono text-xs'
                />
              </div>
            </div>

            <div className='flex justify-end gap-2 pt-2'>
              <Button
                type='button'
                onClick={() => saveMutation.mutate(false)}
                disabled={
                  !globalEnabled || saveMutation.isPending || urlInvalid
                }
              >
                {saveMutation.isPending ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : null}
                {t('Save Webhook Settings')}
              </Button>
            </div>
          </div>
        </TitledCard>

        {/* Delivery Status & Test Ping */}
        <TitledCard
          title={t('Delivery Status & Diagnostics')}
          description={t(
            'Inspect your latest delivery outcome or send a signed webhook.ping test.'
          )}
          icon={<Send className='size-4' />}
          accentColor='gold'
          disableHoverEffect
        >
          <div className='space-y-4'>
            <div className='border-border bg-background space-y-2.5 rounded-[2px] border p-3.5 font-mono text-xs'>
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground uppercase'>
                  {t('Last HTTP Status')}
                </span>
                {config && config.last_status > 0 ? (
                  <StatusBadge
                    label={`HTTP ${config.last_status}`}
                    variant={
                      config.last_status >= 200 && config.last_status < 300
                        ? 'success'
                        : 'danger'
                    }
                    copyable={false}
                  />
                ) : (
                  <span className='text-muted-foreground'>-</span>
                )}
              </div>

              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground uppercase'>
                  {t('Last Sent At')}
                </span>
                <span className='tabular-nums'>
                  {config && config.last_sent_at > 0
                    ? formatTimestampToDate(config.last_sent_at)
                    : '-'}
                </span>
              </div>

              {config?.last_error ? (
                <div className='border-destructive/30 bg-destructive/10 text-destructive rounded-[2px] border p-2 text-[11px] break-all'>
                  {config.last_error}
                </div>
              ) : null}
            </div>

            <Button
              type='button'
              variant='outline'
              className='w-full'
              disabled={
                !globalEnabled ||
                !config?.webhook_url ||
                pingMutation.isPending
              }
              onClick={() => pingMutation.mutate()}
            >
              {pingMutation.isPending ? (
                <Loader2 className='size-4 animate-spin' aria-hidden='true' />
              ) : (
                <Send className='size-4' aria-hidden='true' />
              )}
              {t('Send Test Ping')}
            </Button>

            {lastPingResult ? (
              <div
                data-testid='webhook-ping-result'
                className={cn(
                  'rounded-[2px] border p-3 text-xs',
                  lastPingResult.delivered
                    ? 'border-success/30 bg-success/10'
                    : 'border-destructive/30 bg-destructive/10'
                )}
              >
                <div className='flex items-center gap-1.5 font-mono font-semibold'>
                  {lastPingResult.delivered ? (
                    <CheckCircle2
                      className='text-success size-4'
                      aria-hidden='true'
                    />
                  ) : (
                    <XCircle
                      className='text-destructive size-4'
                      aria-hidden='true'
                    />
                  )}
                  <span>
                    {lastPingResult.delivered
                      ? t('Delivered (HTTP {{code}})', {
                          code: lastPingResult.status_code,
                        })
                      : t('Delivery Failed')}
                  </span>
                </div>
                <div className='text-muted-foreground mt-1 font-mono text-[11px]'>
                  {t('Delivery ID: {{id}}', { id: lastPingResult.delivery_id })}
                </div>
                {lastPingResult.error ? (
                  <div className='text-destructive mt-1 break-all'>
                    {lastPingResult.error}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </TitledCard>
      </div>
    </div>
  )
}
