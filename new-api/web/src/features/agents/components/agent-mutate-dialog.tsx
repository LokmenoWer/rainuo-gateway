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
import { AlertTriangle, Building2, Loader2, Search, User } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  formatQuota,
  formatTimestampForInput,
  parseTimestampFromInput,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  createAdminAgent,
  getAvailableUserGroups,
  searchAgentUserCandidates,
  updateAdminAgent,
} from '../api'
import {
  isValidHttpsUrl,
  parseCommissionPercentDraft,
  parseNonNegativeIntInput,
  parsePositiveIntInput,
  ratesToPercentDraft,
  type RatePercentDraft,
} from '../lib'
import {
  AGENT_STATUS,
  AGENT_TYPE,
  INVOICE_TYPE,
  MAX_AGENT_DEPTH_LIMIT,
  MAX_COMMISSION_PERCENT,
  MAX_ENTERPRISE_CODES_LIMIT,
  MAX_ENTERPRISE_SEATS_LIMIT,
  type AdminCreateAgentRequest,
  type AdminUpdateAgentRequest,
  type AgentProfileDTO,
  type AgentUserCandidate,
} from '../types'

interface AgentMutateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  agent?: AgentProfileDTO | null
  initialUserId?: number
  initialUserLabel?: string
  onSuccess?: () => void
}

const DEFAULT_GROUP_SENTINEL = '__default__'
const AUTO_TIER_SENTINEL = 'auto'
const LEVELS = [1, 2, 3, 4, 5] as const

export function AgentMutateDialog({
  open,
  onOpenChange,
  agent,
  initialUserId,
  initialUserLabel,
  onSuccess,
}: AgentMutateDialogProps) {
  const { t } = useTranslation()
  const isEdit = Boolean(agent)

  const [userIdInput, setUserIdInput] = useState('')
  const [userSearchInput, setUserSearchInput] = useState('')
  const [userCandidates, setUserCandidates] = useState<AgentUserCandidate[]>([])
  const [isSearchingUsers, setIsSearchingUsers] = useState(false)

  const [agentType, setAgentType] = useState<string>(AGENT_TYPE.PERSONAL)
  const [tierValue, setTierValue] = useState<string>(AUTO_TIER_SENTINEL)
  const [parentAgentIdInput, setParentAgentIdInput] = useState('0')
  const [statusValue, setStatusValue] = useState<string>(
    String(AGENT_STATUS.ACTIVE)
  )
  const [maxSubDepthValue, setMaxSubDepthValue] = useState<string>('-1')
  const [canCreateSubAgent, setCanCreateSubAgent] = useState(true)
  const [defaultInviteeGroup, setDefaultInviteeGroup] = useState(
    DEFAULT_GROUP_SENTINEL
  )

  // Contact, KYB, Contract & Branding
  const [companyName, setCompanyName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contractCode, setContractCode] = useState('')
  const [contractExpiresInput, setContractExpiresInput] = useState('')
  const [brandName, setBrandName] = useState('')
  const [brandLogoUrl, setBrandLogoUrl] = useState('')
  const [brandWelcomeText, setBrandWelcomeText] = useState('')
  const [brandSupportContact, setBrandSupportContact] = useState('')

  // Settlement & Invoice Defaults
  const [settlementBankName, setSettlementBankName] = useState('')
  const [settlementBankBranch, setSettlementBankBranch] = useState('')
  const [settlementBankAccount, setSettlementBankAccount] = useState('')
  const [settlementAccountName, setSettlementAccountName] = useState('')
  const [defaultInvoiceType, setDefaultInvoiceType] = useState<string>(
    INVOICE_TYPE.NONE
  )

  // Caps & Quota Allocation
  const [maxInviteCodesInput, setMaxInviteCodesInput] = useState('0')
  const [maxTeamSeatsInput, setMaxTeamSeatsInput] = useState('0')
  const [canAllocateQuota, setCanAllocateQuota] = useState(false)
  const [allocationSingleCapInput, setAllocationSingleCapInput] = useState('0')
  const [allocationDailyCapInput, setAllocationDailyCapInput] = useState('0')

  // Custom Commission Rates
  const [useCustomRates, setUseCustomRates] = useState(false)
  const [rateDraft, setRateDraft] = useState<RatePercentDraft>(() =>
    ratesToPercentDraft(null, MAX_AGENT_DEPTH_LIMIT)
  )
  const [remark, setRemark] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  const groupsQuery = useQuery({
    queryKey: ['agent-dialog-groups'],
    queryFn: async () => requireServerSuccess(await getAvailableUserGroups()),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  })

  useEffect(() => {
    if (!open) return
    setValidationError(null)
    setUserSearchInput('')
    setUserCandidates([])

    if (agent) {
      const normalizedType =
        agent.agent_type === AGENT_TYPE.ENTERPRISE
          ? AGENT_TYPE.ENTERPRISE
          : AGENT_TYPE.PERSONAL
      setUserIdInput(String(agent.user_id))
      setAgentType(normalizedType)
      setTierValue(String(agent.tier || 1))
      setParentAgentIdInput(String(agent.parent_agent_id ?? 0))
      setStatusValue(String(agent.status))
      setMaxSubDepthValue(String(agent.max_sub_agent_depth ?? -1))
      setCanCreateSubAgent(agent.can_create_sub_agent)
      setDefaultInviteeGroup(
        agent.default_invitee_group || DEFAULT_GROUP_SENTINEL
      )
      setCompanyName(agent.company_name ?? '')
      setTaxId(agent.tax_id ?? '')
      setContactName(agent.contact_name ?? '')
      setContactPhone(agent.contact_phone ?? '')
      setContactEmail(agent.contact_email ?? '')
      setContractCode(agent.contract_code ?? '')
      setContractExpiresInput(
        agent.contract_expires_at && agent.contract_expires_at > 0
          ? formatTimestampForInput(agent.contract_expires_at)
          : ''
      )
      setBrandName(agent.brand_name ?? '')
      setBrandLogoUrl(agent.brand_logo_url ?? '')
      setBrandWelcomeText(agent.brand_welcome_text ?? '')
      setBrandSupportContact(agent.brand_support_contact ?? '')
      setSettlementBankName(agent.settlement_bank_name ?? '')
      setSettlementBankBranch(agent.settlement_bank_branch ?? '')
      setSettlementBankAccount(agent.settlement_bank_account ?? '')
      setSettlementAccountName(agent.settlement_account_name ?? '')
      setDefaultInvoiceType(agent.default_invoice_type || INVOICE_TYPE.NONE)
      setMaxInviteCodesInput(String(agent.max_invite_codes ?? 0))
      setMaxTeamSeatsInput(String(agent.max_team_seats ?? 0))
      setCanAllocateQuota(Boolean(agent.can_allocate_quota))
      setAllocationSingleCapInput(String(agent.allocation_single_cap ?? 0))
      setAllocationDailyCapInput(String(agent.allocation_daily_cap ?? 0))

      const hasRates =
        Boolean(agent.commission_rates_json?.trim()) ||
        Object.keys(agent.commission_rates ?? {}).length > 0
      setUseCustomRates(hasRates)
      setRateDraft(
        ratesToPercentDraft(agent.commission_rates, MAX_AGENT_DEPTH_LIMIT)
      )
      setRemark(agent.remark ?? '')
    } else {
      setUserIdInput(initialUserId ? String(initialUserId) : '')
      setAgentType(AGENT_TYPE.PERSONAL)
      setTierValue(AUTO_TIER_SENTINEL)
      setParentAgentIdInput('0')
      setStatusValue(String(AGENT_STATUS.ACTIVE))
      setMaxSubDepthValue('-1')
      setCanCreateSubAgent(true)
      setDefaultInviteeGroup(DEFAULT_GROUP_SENTINEL)
      setCompanyName('')
      setTaxId('')
      setContactName('')
      setContactPhone('')
      setContactEmail('')
      setContractCode('')
      setContractExpiresInput('')
      setBrandName('')
      setBrandLogoUrl('')
      setBrandWelcomeText('')
      setBrandSupportContact('')
      setSettlementBankName('')
      setSettlementBankBranch('')
      setSettlementBankAccount('')
      setSettlementAccountName('')
      setDefaultInvoiceType(INVOICE_TYPE.NONE)
      setMaxInviteCodesInput('0')
      setMaxTeamSeatsInput('0')
      setCanAllocateQuota(false)
      setAllocationSingleCapInput('0')
      setAllocationDailyCapInput('0')
      setUseCustomRates(false)
      setRateDraft(ratesToPercentDraft(null, MAX_AGENT_DEPTH_LIMIT))
      setRemark('')
    }
  }, [open, agent, initialUserId])

  const parsedRates = useMemo(
    () => parseCommissionPercentDraft(rateDraft, MAX_AGENT_DEPTH_LIMIT),
    [rateDraft]
  )

  const createMutation = useMutation({
    mutationFn: async (payload: AdminCreateAgentRequest) =>
      requireServerSuccess(await createAdminAgent(payload)),
    onSuccess: () => {
      toast.success(t('Agent authorized successfully'))
      onOpenChange(false)
      onSuccess?.()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to authorize agent'))
    },
  })

  const updateMutation = useMutation({
    mutationFn: async ({
      userId,
      payload,
    }: {
      userId: number
      payload: AdminUpdateAgentRequest
    }) => requireServerSuccess(await updateAdminAgent(userId, payload)),
    onSuccess: () => {
      toast.success(t('Agent updated successfully'))
      onOpenChange(false)
      onSuccess?.()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to update agent'))
    },
  })

  const isPending = createMutation.isPending || updateMutation.isPending
  const isEnterprise = agentType === AGENT_TYPE.ENTERPRISE

  const handleSearchUsers = async () => {
    const keyword = userSearchInput.trim()
    if (!keyword) return
    setIsSearchingUsers(true)
    try {
      const res = await searchAgentUserCandidates(keyword)
      if (res.success && res.data?.items) {
        setUserCandidates(res.data.items)
      } else {
        setUserCandidates([])
      }
    } catch (error) {
      handleServerError(error, t('Failed to search users'))
    } finally {
      setIsSearchingUsers(false)
    }
  }

  const handleAgentTypeChange = (nextType: string) => {
    setAgentType(nextType)
    if (nextType === AGENT_TYPE.ENTERPRISE && !isEdit) {
      setCanAllocateQuota(true)
    }
    if (nextType === AGENT_TYPE.PERSONAL) {
      setCanAllocateQuota(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setValidationError(null)

    const userId = parsePositiveIntInput(userIdInput)
    if (userId === undefined) {
      setValidationError(t('Please enter a valid positive User ID'))
      return
    }

    const parentIdRaw = parentAgentIdInput.trim()
    const parentAgentId =
      parentIdRaw === '' ? 0 : parseNonNegativeIntInput(parentIdRaw)
    if (parentAgentId === undefined) {
      setValidationError(
        t('Parent Agent User ID must be 0 (top-level) or a valid User ID')
      )
      return
    }
    if (parentAgentId === userId) {
      setValidationError(t('An agent cannot be their own parent'))
      return
    }

    const maxCodesRaw = maxInviteCodesInput.trim()
    const maxInviteCodes =
      maxCodesRaw === '' ? 0 : parseNonNegativeIntInput(maxCodesRaw)
    if (
      maxInviteCodes === undefined ||
      maxInviteCodes > MAX_ENTERPRISE_CODES_LIMIT
    ) {
      setValidationError(
        t('Max invite codes override must be between 0 and {{max}}', {
          max: MAX_ENTERPRISE_CODES_LIMIT,
        })
      )
      return
    }

    let maxTeamSeats = 0
    let allocationSingleCap = 0
    let allocationDailyCap = 0
    let contractExpiresAt = 0

    if (isEnterprise) {
      const maxSeatsRaw = maxTeamSeatsInput.trim()
      const parsedMaxTeamSeats =
        maxSeatsRaw === '' ? 0 : parseNonNegativeIntInput(maxSeatsRaw)
      if (
        parsedMaxTeamSeats === undefined ||
        parsedMaxTeamSeats > MAX_ENTERPRISE_SEATS_LIMIT
      ) {
        setValidationError(
          t('Max team seats override must be between 0 and {{max}}', {
            max: MAX_ENTERPRISE_SEATS_LIMIT,
          })
        )
        return
      }
      maxTeamSeats = parsedMaxTeamSeats

      const singleCapRaw = allocationSingleCapInput.trim()
      const parsedSingleCap =
        singleCapRaw === '' ? 0 : parseNonNegativeIntInput(singleCapRaw)
      if (parsedSingleCap === undefined) {
        setValidationError(
          t('Allocation single cap must be a non-negative integer')
        )
        return
      }
      allocationSingleCap = parsedSingleCap

      const dailyCapRaw = allocationDailyCapInput.trim()
      const parsedDailyCap =
        dailyCapRaw === '' ? 0 : parseNonNegativeIntInput(dailyCapRaw)
      if (parsedDailyCap === undefined) {
        setValidationError(
          t('Allocation daily cap must be a non-negative integer')
        )
        return
      }
      allocationDailyCap = parsedDailyCap

      if (brandLogoUrl.trim() && !isValidHttpsUrl(brandLogoUrl)) {
        setValidationError(t('Brand logo URL must be a valid HTTPS URL'))
        return
      }

      if (contractExpiresInput.trim()) {
        const parsedTs = parseTimestampFromInput(contractExpiresInput.trim())
        if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
          setValidationError(t('Invalid contract expiry date'))
          return
        }
        contractExpiresAt = parsedTs
      }
    }

    const maxSubDepth = Number.parseInt(maxSubDepthValue, 10)
    const status = Number.parseInt(statusValue, 10)
    const inviteeGroup =
      defaultInviteeGroup === DEFAULT_GROUP_SENTINEL ? '' : defaultInviteeGroup
    const trimmedRemark = remark.trim()
    if (trimmedRemark.length > 255) {
      setValidationError(t('Remark cannot exceed 255 characters'))
      return
    }

    let commissionRates: Record<number, number> | undefined
    if (useCustomRates) {
      if (parsedRates.errorKey) {
        setValidationError(t(parsedRates.errorKey, parsedRates.errorParams))
        return
      }
      if (Object.keys(parsedRates.rates).length > 0) {
        commissionRates = parsedRates.rates
      }
    }

    const commonMetaFields = {
      agent_type: agentType,
      contact_name: contactName.trim(),
      contact_phone: contactPhone.trim(),
      contact_email: contactEmail.trim(),
      max_invite_codes: maxInviteCodes,
      can_allocate_quota: isEnterprise ? canAllocateQuota : false,
    }

    const enterpriseMetaFields = isEnterprise
      ? {
          company_name: companyName.trim(),
          tax_id: taxId.trim(),
          contract_code: contractCode.trim(),
          contract_expires_at: contractExpiresAt,
          brand_name: brandName.trim(),
          brand_logo_url: brandLogoUrl.trim(),
          brand_welcome_text: brandWelcomeText.trim(),
          brand_support_contact: brandSupportContact.trim(),
          settlement_bank_name: settlementBankName.trim(),
          settlement_bank_branch: settlementBankBranch.trim(),
          settlement_bank_account: settlementBankAccount.trim(),
          settlement_account_name: settlementAccountName.trim(),
          default_invoice_type: defaultInvoiceType,
          max_team_seats: maxTeamSeats,
          allocation_single_cap: allocationSingleCap,
          allocation_daily_cap: allocationDailyCap,
        }
      : {}

    const sharedMetaFields = {
      ...commonMetaFields,
      ...enterpriseMetaFields,
    }

    if (isEdit && agent) {
      const payload: AdminUpdateAgentRequest = {
        ...sharedMetaFields,
        status,
        parent_agent_id: parentAgentId,
        max_sub_agent_depth: maxSubDepth,
        can_create_sub_agent: canCreateSubAgent,
        default_invitee_group: inviteeGroup,
        remark: trimmedRemark,
      }
      if (tierValue !== AUTO_TIER_SENTINEL) {
        const parsedTier = Number.parseInt(tierValue, 10)
        // Omit unchanged tier so atomic re-parenting can recalculate the agent's tier cleanly.
        if (parsedTier !== agent.tier) {
          payload.tier = parsedTier
        }
      }
      if (!useCustomRates || !commissionRates) {
        payload.clear_rates = true
      } else {
        payload.commission_rates = commissionRates
      }
      updateMutation.mutate({ userId: agent.user_id, payload })
    } else {
      const payload: AdminCreateAgentRequest = {
        ...sharedMetaFields,
        user_id: userId,
        parent_agent_id: parentAgentId,
        status,
        max_sub_agent_depth: maxSubDepth,
        can_create_sub_agent: canCreateSubAgent,
        default_invitee_group: inviteeGroup,
        remark: trimmedRemark,
      }
      if (tierValue !== AUTO_TIER_SENTINEL) {
        payload.tier = Number.parseInt(tierValue, 10)
      }
      if (commissionRates) {
        payload.commission_rates = commissionRates
      }
      createMutation.mutate(payload)
    }
  }

  const availableGroups = groupsQuery.data?.data ?? []
  const parsedParentPreview =
    parentAgentIdInput.trim() === ''
      ? 0
      : parseNonNegativeIntInput(parentAgentIdInput)
  const parentChanged =
    isEdit &&
    agent != null &&
    parsedParentPreview !== undefined &&
    parsedParentPreview !== agent.parent_agent_id

  const statusChangedToInactive =
    isEdit &&
    agent != null &&
    agent.status === AGENT_STATUS.ACTIVE &&
    Number.parseInt(statusValue, 10) !== AGENT_STATUS.ACTIVE

  const originalAgentType =
    agent?.agent_type === AGENT_TYPE.ENTERPRISE
      ? AGENT_TYPE.ENTERPRISE
      : AGENT_TYPE.PERSONAL
  const convertingToEnterprise =
    isEdit &&
    originalAgentType === AGENT_TYPE.PERSONAL &&
    agentType === AGENT_TYPE.ENTERPRISE
  const convertingToPersonal =
    isEdit &&
    originalAgentType === AGENT_TYPE.ENTERPRISE &&
    agentType === AGENT_TYPE.PERSONAL

  const parsedSingleCapPreview = parseNonNegativeIntInput(
    allocationSingleCapInput
  )
  const parsedDailyCapPreview = parseNonNegativeIntInput(
    allocationDailyCapInput
  )

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        isEdit
          ? t('Edit Agent #{{id}}', { id: agent?.user_id })
          : t('Authorize New Agent')
      }
      description={
        isEdit
          ? t(
              'Update agent mode, KYB profile, caps, hierarchy assignment, status, and custom commission rates.'
            )
          : t(
              'Grant Personal or Enterprise agent distribution privileges to an existing platform user.'
            )
      }
      contentClassName='rounded-[2px] sm:max-w-2xl'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='agent-mutate-form'
            disabled={isPending}
            className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            {isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {isEdit ? t('Save Changes') : t('Authorize Agent')}
          </Button>
        </>
      }
    >
      <form
        id='agent-mutate-form'
        onSubmit={handleSubmit}
        className='space-y-4'
      >
        {validationError ? (
          <Alert variant='destructive' className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription>{validationError}</AlertDescription>
          </Alert>
        ) : null}

        {/* Target User */}
        {isEdit && agent ? (
          <div className='border-border bg-muted/30 flex items-center justify-between rounded-[2px] border px-3 py-2 text-xs'>
            <div>
              <div className='lyber-eyebrow'>{t('Target User')}</div>
              <div className='mt-0.5 font-medium'>
                {agent.username || `#${agent.user_id}`}{' '}
                <span className='text-muted-foreground font-mono'>
                  #{agent.user_id}
                </span>
              </div>
            </div>
            {agent.display_name && agent.display_name !== agent.username ? (
              <span className='text-muted-foreground'>
                {agent.display_name}
              </span>
            ) : null}
          </div>
        ) : (
          <div className='space-y-2'>
            <Label htmlFor='agent-user-id'>{t('User ID')}</Label>
            <div className='grid gap-2 sm:grid-cols-[140px_1fr]'>
              <Input
                id='agent-user-id'
                type='number'
                min={1}
                placeholder={t('e.g. 42')}
                value={userIdInput}
                onChange={(e) => setUserIdInput(e.target.value)}
                className='rounded-[2px] font-mono'
                required
              />
              <div className='flex gap-1.5'>
                <Input
                  type='text'
                  value={userSearchInput}
                  onChange={(e) => setUserSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleSearchUsers()
                    }
                  }}
                  placeholder={t('Search username to pick User ID...')}
                  className='rounded-[2px]'
                  aria-label={t('Search user')}
                />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-9 shrink-0 rounded-[2px]'
                  onClick={() => void handleSearchUsers()}
                  disabled={isSearchingUsers || !userSearchInput.trim()}
                >
                  {isSearchingUsers ? (
                    <Loader2
                      className='size-3.5 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <Search className='size-3.5' aria-hidden='true' />
                  )}
                  {t('Find')}
                </Button>
              </div>
            </div>
            {initialUserLabel && initialUserId ? (
              <p className='text-muted-foreground text-xs'>
                {t('Selected user: {{label}} (#{{id}})', {
                  label: initialUserLabel,
                  id: initialUserId,
                })}
              </p>
            ) : null}
            {userCandidates.length > 0 ? (
              <div className='border-border bg-muted/20 flex flex-wrap gap-1.5 rounded-[2px] border p-2'>
                {userCandidates.map((candidate) => (
                  <Button
                    key={candidate.id}
                    type='button'
                    variant={
                      userIdInput === String(candidate.id)
                        ? 'default'
                        : 'outline'
                    }
                    size='sm'
                    className='h-7 rounded-[2px] font-mono text-xs'
                    onClick={() => setUserIdInput(String(candidate.id))}
                  >
                    #{candidate.id} {candidate.username}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {/* Dual-Mode Selector */}
        <div className='space-y-1.5'>
          <Label htmlFor='agent-mode'>{t('Agent Mode')}</Label>
          <Select
            value={agentType}
            onValueChange={(value) => {
              if (value !== null) handleAgentTypeChange(value)
            }}
          >
            <SelectTrigger id='agent-mode' className='w-full rounded-[2px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={AGENT_TYPE.PERSONAL}>
                  <span className='inline-flex items-center gap-1.5'>
                    <User className='size-3.5' aria-hidden='true' />
                    {t('Personal Agent')}
                  </span>
                </SelectItem>
                <SelectItem value={AGENT_TYPE.ENTERPRISE}>
                  <span className='inline-flex items-center gap-1.5'>
                    <Building2 className='size-3.5' aria-hidden='true' />
                    {t('Enterprise Partner')}
                  </span>
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {convertingToEnterprise ? (
          <Alert className='rounded-[2px]'>
            <Building2 aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'Upgrading this Personal agent to Enterprise preserves their existing hierarchy, invite codes, balances, and commission history in place.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}

        {convertingToPersonal ? (
          <Alert variant='destructive' className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'Downgrading an Enterprise partner to Personal immediately disables delegated multi-seat operators, quota allocation, and outbound webhooks.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Tier, Status, Parent Agent, Max Depth */}
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='agent-status'>{t('Agent Status')}</Label>
            <Select
              value={statusValue}
              onValueChange={(value) => {
                if (value !== null) setStatusValue(value)
              }}
            >
              <SelectTrigger id='agent-status' className='w-full rounded-[2px]'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={String(AGENT_STATUS.ACTIVE)}>
                    {t('Active')}
                  </SelectItem>
                  <SelectItem value={String(AGENT_STATUS.FROZEN)}>
                    {t('Frozen')}
                  </SelectItem>
                  <SelectItem value={String(AGENT_STATUS.DISABLED)}>
                    {t('Disabled')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='agent-tier'>{t('Agent Tier')}</Label>
            <Select
              value={tierValue}
              onValueChange={(value) => {
                if (value !== null) setTierValue(value)
              }}
            >
              <SelectTrigger id='agent-tier' className='w-full rounded-[2px]'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {!isEdit ? (
                    <SelectItem value={AUTO_TIER_SENTINEL}>
                      {t('Auto (Tier 1 or Parent + 1)')}
                    </SelectItem>
                  ) : null}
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
            <Label htmlFor='agent-parent-id'>{t('Parent Agent User ID')}</Label>
            <Input
              id='agent-parent-id'
              type='number'
              min={0}
              value={parentAgentIdInput}
              onChange={(e) => setParentAgentIdInput(e.target.value)}
              className='rounded-[2px] font-mono'
              placeholder='0'
            />
            <p className='text-muted-foreground text-[11px]'>
              {t('Enter 0 for a top-level agent without a parent.')}
            </p>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='agent-max-sub-depth'>
              {t('Max Sub-Agent Depth')}
            </Label>
            <Select
              value={maxSubDepthValue}
              onValueChange={(value) => {
                if (value !== null) setMaxSubDepthValue(value)
              }}
            >
              <SelectTrigger
                id='agent-max-sub-depth'
                className='w-full rounded-[2px]'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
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
        </div>

        {parentChanged ? (
          <Alert className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'Changing the parent agent atomically rebuilds the closure table for this user and their entire downline subtree.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}

        {statusChangedToInactive ? (
          <Alert variant='destructive' className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'Freezing or disabling an agent immediately revokes their active sub-agent invite codes and halts future commissions according to inactive ancestor policy.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Can Create Sub-Agent + Default Invitee Group */}
        <div className='grid gap-3 sm:grid-cols-2 sm:items-center'>
          <div className='border-border flex items-center justify-between gap-3 rounded-[2px] border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <Label htmlFor='agent-can-create-sub'>
                {t('Allow Creating Sub-Agents')}
              </Label>
              <p className='text-muted-foreground text-[11px]'>
                {t('Can issue sub-agent codes and promote L1 invitees')}
              </p>
            </div>
            <Switch
              id='agent-can-create-sub'
              checked={canCreateSubAgent}
              onCheckedChange={setCanCreateSubAgent}
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='agent-default-group'>
              {t('Default Invitee Group')}
            </Label>
            <Select
              value={defaultInviteeGroup}
              onValueChange={(value) => {
                if (value !== null) setDefaultInviteeGroup(value)
              }}
            >
              <SelectTrigger
                id='agent-default-group'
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

        {/* Contact & Enterprise KYB / Contract / Branding */}
        <div className='border-border space-y-3 rounded-[2px] border p-3'>
          <div className='lyber-eyebrow'>
            {isEnterprise
              ? t('Enterprise KYB, Contract & Co-Branding')
              : t('Contact Information')}
          </div>

          {isEnterprise ? (
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1'>
                <Label htmlFor='agent-company-name'>{t('Company Name')}</Label>
                <Input
                  id='agent-company-name'
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  maxLength={128}
                  placeholder={t('Legal entity / organization name')}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-tax-id'>{t('Tax ID / Credit Code')}</Label>
                <Input
                  id='agent-tax-id'
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  maxLength={64}
                  placeholder={t('Unified Social Credit Code / Tax ID')}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-contract-code'>
                  {t('Contract Code')}
                </Label>
                <Input
                  id='agent-contract-code'
                  value={contractCode}
                  onChange={(e) => setContractCode(e.target.value)}
                  maxLength={64}
                  placeholder={t('e.g. ENT-2026-001')}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-contract-expires'>
                  {t('Contract Expires At')}
                </Label>
                <Input
                  id='agent-contract-expires'
                  type='datetime-local'
                  value={contractExpiresInput}
                  onChange={(e) => setContractExpiresInput(e.target.value)}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
            </div>
          ) : null}

          <div className='grid gap-3 sm:grid-cols-3'>
            <div className='space-y-1'>
              <Label htmlFor='agent-contact-name'>{t('Contact Name')}</Label>
              <Input
                id='agent-contact-name'
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={64}
                className='h-8 rounded-[2px] text-xs'
              />
            </div>
            <div className='space-y-1'>
              <Label htmlFor='agent-contact-phone'>{t('Contact Phone')}</Label>
              <Input
                id='agent-contact-phone'
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                maxLength={32}
                className='h-8 rounded-[2px] font-mono text-xs'
              />
            </div>
            <div className='space-y-1'>
              <Label htmlFor='agent-contact-email'>{t('Contact Email')}</Label>
              <Input
                id='agent-contact-email'
                type='email'
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={128}
                className='h-8 rounded-[2px] text-xs'
              />
            </div>
          </div>

          {isEnterprise ? (
            <div className='grid gap-3 pt-1 sm:grid-cols-2'>
              <div className='space-y-1'>
                <Label htmlFor='agent-brand-name'>{t('Brand Name')}</Label>
                <Input
                  id='agent-brand-name'
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  maxLength={100}
                  placeholder={t('Shown on co-branded sign-up page')}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-brand-logo'>
                  {t('Brand Logo URL (HTTPS)')}
                </Label>
                <Input
                  id='agent-brand-logo'
                  type='url'
                  value={brandLogoUrl}
                  onChange={(e) => setBrandLogoUrl(e.target.value)}
                  maxLength={512}
                  placeholder='https://...'
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-brand-welcome'>
                  {t('Brand Welcome Text')}
                </Label>
                <Input
                  id='agent-brand-welcome'
                  value={brandWelcomeText}
                  onChange={(e) => setBrandWelcomeText(e.target.value)}
                  maxLength={255}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-brand-support'>
                  {t('Brand Support Contact')}
                </Label>
                <Input
                  id='agent-brand-support'
                  value={brandSupportContact}
                  onChange={(e) => setBrandSupportContact(e.target.value)}
                  maxLength={128}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* Settlement Defaults (Enterprise) */}
        {isEnterprise ? (
          <div className='border-border space-y-3 rounded-[2px] border p-3'>
            <div className='lyber-eyebrow'>
              {t('Corporate Settlement & Invoice Defaults')}
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1'>
                <Label htmlFor='agent-bank-name'>
                  {t('Settlement Bank Name')}
                </Label>
                <Input
                  id='agent-bank-name'
                  value={settlementBankName}
                  onChange={(e) => setSettlementBankName(e.target.value)}
                  maxLength={128}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-bank-branch'>
                  {t('Settlement Bank Branch')}
                </Label>
                <Input
                  id='agent-bank-branch'
                  value={settlementBankBranch}
                  onChange={(e) => setSettlementBankBranch(e.target.value)}
                  maxLength={128}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-account-name'>
                  {t('Settlement Account Name')}
                </Label>
                <Input
                  id='agent-account-name'
                  value={settlementAccountName}
                  onChange={(e) => setSettlementAccountName(e.target.value)}
                  maxLength={128}
                  className='h-8 rounded-[2px] text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='agent-bank-account'>
                  {t('Settlement Bank Account')}
                </Label>
                <Input
                  id='agent-bank-account'
                  value={settlementBankAccount}
                  onChange={(e) => setSettlementBankAccount(e.target.value)}
                  maxLength={128}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
              <div className='space-y-1 sm:col-span-2'>
                <Label htmlFor='agent-default-invoice'>
                  {t('Default Invoice Type')}
                </Label>
                <Select
                  value={defaultInvoiceType}
                  onValueChange={(value) => {
                    if (value !== null) setDefaultInvoiceType(value)
                  }}
                >
                  <SelectTrigger
                    id='agent-default-invoice'
                    className='h-8 w-full rounded-[2px] text-xs'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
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
        ) : null}

        {/* Caps & Enterprise Quota Allocation */}
        <div className='border-border space-y-3 rounded-[2px] border p-3'>
          <div className='lyber-eyebrow'>
            {isEnterprise
              ? t('Enterprise Caps & Quota Allocation')
              : t('Invite Code Cap Override')}
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <Label htmlFor='agent-max-codes'>
                {t('Max Invite Codes (0 = Inherit)')}
              </Label>
              <Input
                id='agent-max-codes'
                type='number'
                min={0}
                max={MAX_ENTERPRISE_CODES_LIMIT}
                value={maxInviteCodesInput}
                onChange={(e) => setMaxInviteCodesInput(e.target.value)}
                className='h-8 rounded-[2px] font-mono text-xs'
              />
            </div>
            {isEnterprise ? (
              <div className='space-y-1'>
                <Label htmlFor='agent-max-seats'>
                  {t('Max Team Seats (0 = Inherit)')}
                </Label>
                <Input
                  id='agent-max-seats'
                  type='number'
                  min={0}
                  max={MAX_ENTERPRISE_SEATS_LIMIT}
                  value={maxTeamSeatsInput}
                  onChange={(e) => setMaxTeamSeatsInput(e.target.value)}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
            ) : null}
          </div>

          {isEnterprise ? (
            <>
              <div className='border-border flex items-center justify-between gap-3 rounded-[2px] border px-3 py-2'>
                <div className='space-y-0.5'>
                  <Label htmlFor='agent-can-allocate'>
                    {t('Allow Downline Quota Allocation')}
                  </Label>
                  <p className='text-muted-foreground text-[11px]'>
                    {t(
                      'Permits distributing wallet or affiliate reward quota directly to downline users'
                    )}
                  </p>
                </div>
                <Switch
                  id='agent-can-allocate'
                  checked={canAllocateQuota}
                  onCheckedChange={setCanAllocateQuota}
                />
              </div>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label htmlFor='agent-alloc-single-cap'>
                    {t('Allocation Single Cap (0 = Inherit)')}
                  </Label>
                  <Input
                    id='agent-alloc-single-cap'
                    type='number'
                    min={0}
                    step={1}
                    value={allocationSingleCapInput}
                    onChange={(e) =>
                      setAllocationSingleCapInput(e.target.value)
                    }
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                  <p className='text-muted-foreground font-mono text-[10px] tabular-nums'>
                    {parsedSingleCapPreview && parsedSingleCapPreview > 0
                      ? formatQuota(parsedSingleCapPreview)
                      : t('Inherit platform limit')}
                  </p>
                </div>
                <div className='space-y-1'>
                  <Label htmlFor='agent-alloc-daily-cap'>
                    {t('Allocation Daily Cap (0 = Inherit)')}
                  </Label>
                  <Input
                    id='agent-alloc-daily-cap'
                    type='number'
                    min={0}
                    step={1}
                    value={allocationDailyCapInput}
                    onChange={(e) => setAllocationDailyCapInput(e.target.value)}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                  <p className='text-muted-foreground font-mono text-[10px] tabular-nums'>
                    {parsedDailyCapPreview && parsedDailyCapPreview > 0
                      ? formatQuota(parsedDailyCapPreview)
                      : t('Inherit platform limit')}
                  </p>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Custom Commission Rates */}
        <div className='border-border space-y-3 rounded-[2px] border p-3'>
          <div className='flex items-center justify-between gap-3'>
            <div className='space-y-0.5'>
              <Label htmlFor='agent-custom-rates-switch'>
                {t('Custom Commission Rates Override')}
              </Label>
              <p className='text-muted-foreground text-[11px]'>
                {t(
                  'Leave off to inherit platform top-up commission rates. Total across levels must not exceed {{max}}%.',
                  { max: MAX_COMMISSION_PERCENT }
                )}
              </p>
            </div>
            <Switch
              id='agent-custom-rates-switch'
              checked={useCustomRates}
              onCheckedChange={setUseCustomRates}
            />
          </div>

          {useCustomRates ? (
            <div className='space-y-2 pt-1'>
              <div className='grid grid-cols-2 gap-2 sm:grid-cols-5'>
                {LEVELS.map((level) => (
                  <div key={level} className='space-y-1'>
                    <Label
                      htmlFor={`agent-rate-l${level}`}
                      className='font-mono text-[11px]'
                    >
                      L{level} (%)
                    </Label>
                    <Input
                      id={`agent-rate-l${level}`}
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
              <div className='flex items-center justify-between font-mono text-[11px]'>
                <span className='text-muted-foreground'>
                  {t('Leave unused levels blank')}
                </span>
                <span
                  className={
                    parsedRates.errorKey
                      ? 'text-destructive font-semibold'
                      : 'text-muted-foreground'
                  }
                >
                  {t('Total: {{total}}% / {{max}}%', {
                    total: parsedRates.totalPercent,
                    max: MAX_COMMISSION_PERCENT,
                  })}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Remark */}
        <div className='space-y-1.5'>
          <Label htmlFor='agent-remark'>{t('Remark')}</Label>
          <Textarea
            id='agent-remark'
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            maxLength={255}
            rows={2}
            placeholder={t('Optional internal notes about this agent...')}
            className='rounded-[2px]'
          />
        </div>
      </form>
    </Dialog>
  )
}
