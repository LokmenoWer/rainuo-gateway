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
import { useMutation } from '@tanstack/react-query'
import { Loader2, ShieldCheck, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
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
import {
  formatQuota,
  formatTimestampForInput,
  formatTimestampToDate,
  getEditableQuotaStep,
  parseQuotaFromDollars,
  parseTimestampFromInput,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { createAffiliateCode, updateAffiliateCode } from '../api'
import {
  buildInviteShareLink,
  CUSTOM_INVITE_CODE_REGEX,
  formatRatePercent,
  getInviteCodeStatusMeta,
  getParentRateCap,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  isSalesActorOverview,
  MAX_TOTAL_COMMISSION_RATE,
  parseRateInputsToDecimal,
  parseStrictNonNegativeInt,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  CreateInviteCodeRequest,
  EnterpriseMemberDTO,
  InviteCodeDTO,
  UpdateInviteCodeRequest,
} from '../types'

interface CreateInviteCodeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  overview: AffiliateOverviewResponse
  agentId?: number
  isAdmin: boolean
  operatorOptions?: EnterpriseMemberDTO[]
  onCreated: () => void
}

export function CreateInviteCodeDialog({
  open,
  onOpenChange,
  overview,
  agentId,
  isAdmin,
  operatorOptions = [],
  onCreated,
}: CreateInviteCodeDialogProps) {
  const { t } = useTranslation()
  const maxDepth = Math.max(1, overview.max_agent_depth || 1)
  const depths = Array.from({ length: maxDepth }, (_, idx) => idx + 1)
  const isSales = isSalesActorOverview(overview)

  const canCreateSubAgentCode = Boolean(
    !isSales &&
    overview.is_agent &&
    overview.agent?.can_create_sub_agent &&
    overview.agent.tier + 1 <= overview.agent.effective_max_sub_tier
  )
  const nextSubTier = overview.agent ? overview.agent.tier + 1 : 0
  const childCanCreateSubAgents = Boolean(
    canCreateSubAgentCode &&
    overview.agent &&
    nextSubTier < overview.agent.effective_max_sub_tier
  )

  const [codeType, setCodeType] = useState<string>(INVITE_CODE_TYPE.USER)
  const [customCode, setCustomCode] = useState('')
  const [label, setLabel] = useState('')
  const [maxUses, setMaxUses] = useState('0')
  const [expiresAtInput, setExpiresAtInput] = useState('')
  const [grantCanCreateSubAgent, setGrantCanCreateSubAgent] = useState(false)
  const [rateInputs, setRateInputs] = useState<Record<number, string>>({})
  const [inviteeGroup, setInviteeGroup] = useState('')
  const [extraQuotaInput, setExtraQuotaInput] = useState('')
  const [operatorUserId, setOperatorUserId] = useState<string>('0')

  useEffect(() => {
    if (open) {
      setCodeType(INVITE_CODE_TYPE.USER)
      setCustomCode('')
      setLabel('')
      setMaxUses('0')
      setExpiresAtInput('')
      setGrantCanCreateSubAgent(false)
      setRateInputs({})
      setInviteeGroup(overview.agent?.default_invitee_group || '')
      setExtraQuotaInput('')
      setOperatorUserId('0')
    }
  }, [open, overview.agent?.default_invitee_group])

  const createMutation = useMutation({
    mutationFn: async (payload: CreateInviteCodeRequest) => {
      const res = await createAffiliateCode(payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to create invitation code'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Invitation code created'))
      onOpenChange(false)
      onCreated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to create invitation code'))
    },
  })

  const handleSubmit = () => {
    const trimmedCode = customCode.trim()
    if (trimmedCode && !CUSTOM_INVITE_CODE_REGEX.test(trimmedCode)) {
      toast.error(
        t(
          'Invitation code must be 4-32 letters, digits, underscores, or hyphens'
        )
      )
      return
    }

    const trimmedLabel = label.trim()
    if (trimmedLabel.length > 100) {
      toast.error(t('Label must be 100 characters or fewer'))
      return
    }

    const parsedMaxUses = parseStrictNonNegativeInt(maxUses)
    if (parsedMaxUses == null) {
      toast.error(t('Max uses cannot be negative'))
      return
    }

    let expiresAt = 0
    if (expiresAtInput.trim()) {
      const parsedTs = parseTimestampFromInput(expiresAtInput)
      if (!Number.isFinite(parsedTs) || parsedTs <= Math.floor(Date.now() / 1000)) {
        toast.error(t('Expiration time must be in the future'))
        return
      }
      expiresAt = parsedTs
    }

    const payload: CreateInviteCodeRequest = {
      code_type: codeType,
      ...(trimmedCode ? { code: trimmedCode } : {}),
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      max_uses: parsedMaxUses,
      expires_at: expiresAt,
    }

    if (codeType === INVITE_CODE_TYPE.SUB_AGENT) {
      const parsedRates = parseRateInputsToDecimal(rateInputs, maxDepth)
      if (parsedRates.invalidLevel != null) {
        toast.error(
          t('Level {{level}} rate must be between 0% and 50%', {
            level: parsedRates.invalidLevel,
          })
        )
        return
      }
      if (parsedRates.total > MAX_TOTAL_COMMISSION_RATE + 1e-9) {
        toast.error(t('Total commission rate across levels cannot exceed 50%'))
        return
      }
      for (const [levelStr, rate] of Object.entries(parsedRates.rates)) {
        const parentRate = getParentRateCap(overview, Number(levelStr))
        if (rate > parentRate + 1e-9) {
          toast.error(
            t('Level {{level}} rate cannot exceed your effective rate ({{max}})', {
              level: levelStr,
              max: formatRatePercent(parentRate),
            })
          )
          return
        }
      }
      if (Object.keys(parsedRates.rates).length > 0) {
        payload.grant_commission_rates = parsedRates.rates
      }
      payload.grant_can_create_sub_agent =
        childCanCreateSubAgents && grantCanCreateSubAgent
    }

    const trimmedGroup = inviteeGroup.trim()
    if (trimmedGroup && (isAdmin || overview.agent?.default_invitee_group === trimmedGroup)) {
      payload.invitee_group = trimmedGroup
    }

    if (isAdmin && extraQuotaInput.trim() !== '') {
      const parsedExtra = Number(extraQuotaInput.trim())
      if (!Number.isFinite(parsedExtra) || parsedExtra < 0) {
        toast.error(t('Extra invitee bonus must be non-negative'))
        return
      }
      const quotaUnits = parseQuotaFromDollars(parsedExtra)
      if (quotaUnits > 0) {
        payload.extra_invitee_quota = quotaUnits
      }
    }

    const parsedOperatorId = Number.parseInt(operatorUserId, 10)
    if (Number.isFinite(parsedOperatorId) && parsedOperatorId > 0) {
      payload.operator_user_id = parsedOperatorId
    }

    createMutation.mutate(payload)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Create Invitation Code')}
      description={t(
        'Generate a trackable user invite link or sub-agent onboarding code.'
      )}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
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
            {t('Create Code')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='create-code-type' className='lyber-eyebrow'>
              {t('Code Type')}
            </Label>
            <Select
              items={[
                { value: INVITE_CODE_TYPE.USER, label: t('User Invite') },
                {
                  value: INVITE_CODE_TYPE.SUB_AGENT,
                  label: canCreateSubAgentCode
                    ? t('Sub-Agent Invite (Tier {{tier}})', {
                        tier: nextSubTier,
                      })
                    : t('Sub-Agent Invite (Unavailable)'),
                },
              ]}
              value={codeType}
              onValueChange={(value) => {
                if (value) setCodeType(value)
              }}
            >
              <SelectTrigger
                id='create-code-type'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={INVITE_CODE_TYPE.USER}>
                    {t('User Invite')}
                  </SelectItem>
                  <SelectItem
                    value={INVITE_CODE_TYPE.SUB_AGENT}
                    disabled={!canCreateSubAgentCode}
                  >
                    {canCreateSubAgentCode
                      ? t('Sub-Agent Invite (Tier {{tier}})', {
                          tier: nextSubTier,
                        })
                      : t('Sub-Agent Invite (Unavailable)')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='create-code-custom' className='lyber-eyebrow'>
              {t('Custom Code (Optional)')}
            </Label>
            <Input
              id='create-code-custom'
              value={customCode}
              onChange={(event) => setCustomCode(event.target.value)}
              placeholder={t('Leave blank to auto-generate')}
              className='h-9 rounded-[2px] font-mono text-xs'
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='create-code-label' className='lyber-eyebrow'>
              {t('Label / Campaign')}
            </Label>
            <Input
              id='create-code-label'
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('e.g. Partner Q4 Campaign')}
              maxLength={100}
              className='h-9 rounded-[2px] text-sm'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='create-code-max-uses' className='lyber-eyebrow'>
              {t('Max Uses (0 = Unlimited)')}
            </Label>
            <Input
              id='create-code-max-uses'
              type='number'
              min={0}
              step={1}
              value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)}
              className='h-9 rounded-[2px] font-mono text-sm tabular-nums'
            />
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='create-code-expires' className='lyber-eyebrow'>
            {t('Expires At (Optional)')}
          </Label>
          <div className='flex items-center gap-2'>
            <Input
              id='create-code-expires'
              type='datetime-local'
              value={expiresAtInput}
              onChange={(event) => setExpiresAtInput(event.target.value)}
              className='h-9 flex-1 rounded-[2px] font-mono text-xs'
            />
            {expiresAtInput ? (
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-9 rounded-[2px]'
                onClick={() => setExpiresAtInput('')}
                aria-label={t('Clear expiration')}
              >
                <X className='size-4' aria-hidden='true' />
              </Button>
            ) : null}
          </div>
        </div>

        {/* Sub-Agent distribution configuration */}
        {codeType === INVITE_CODE_TYPE.SUB_AGENT ? (
          <div className='border-border bg-muted/20 space-y-4 rounded-[2px] border p-3.5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex items-center gap-2'>
                <ShieldCheck className='size-4' aria-hidden='true' />
                <span className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                  {t('Sub-Agent Grant Configuration')}
                </span>
              </div>
              <span className='lyber-flag'>
                {t('Grants Tier {{tier}}', { tier: nextSubTier })}
              </span>
            </div>

            <div className='flex items-center justify-between gap-3'>
              <div className='space-y-0.5'>
                <Label
                  htmlFor='create-grant-can-create'
                  className='text-xs font-medium'
                >
                  {t('Allow recruiting lower-tier sub-agents')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {childCanCreateSubAgents
                    ? t('Permits the invited sub-agent to issue sub-agent codes.')
                    : t('Depth cap reached; this tier cannot recruit further sub-agents.')}
                </p>
              </div>
              <Switch
                id='create-grant-can-create'
                checked={childCanCreateSubAgents && grantCanCreateSubAgent}
                disabled={!childCanCreateSubAgents}
                onCheckedChange={setGrantCanCreateSubAgent}
              />
            </div>

            <div className='space-y-2'>
              <Label className='lyber-eyebrow'>
                {t('Custom Commission Rates % (Optional)')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Leave blank to inherit platform default rates. Each level must not exceed your effective rate and total cannot exceed 50%.'
                )}
              </p>
              <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-3'>
                {depths.map((level) => {
                  const parentRate = getParentRateCap(overview, level)
                  return (
                    <div key={level} className='space-y-1'>
                      <Label
                        htmlFor={`create-rate-l${level}`}
                        className='text-muted-foreground flex items-center justify-between font-mono text-[11px]'
                      >
                        <span>L{level} (%)</span>
                        <span>≤ {formatRatePercent(parentRate)}</span>
                      </Label>
                      <Input
                        id={`create-rate-l${level}`}
                        type='number'
                        min={0}
                        max={50}
                        step='0.1'
                        placeholder={String(Number((parentRate * 100).toFixed(2)))}
                        value={rateInputs[level] ?? ''}
                        onChange={(event) =>
                          setRateInputs((prev) => ({
                            ...prev,
                            [level]: event.target.value,
                          }))
                        }
                        className='h-8 rounded-[2px] font-mono text-xs tabular-nums'
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* Enterprise Operator Attribution */}
        {!isSales && operatorOptions.length > 0 ? (
          <div className='space-y-1.5'>
            <Label htmlFor='create-code-operator' className='lyber-eyebrow'>
              {t('Assign Operator (Optional)')}
            </Label>
            <Select
              items={[
                { value: '0', label: t('Owner / Unassigned') },
                ...operatorOptions.map((member) => ({
                  value: String(member.member_user_id),
                  label: `${member.display_name || member.username} (@${member.username})`,
                })),
              ]}
              value={operatorUserId}
              onValueChange={(value) => {
                if (value) setOperatorUserId(value)
              }}
            >
              <SelectTrigger
                id='create-code-operator'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value='0'>{t('Owner / Unassigned')}</SelectItem>
                  {operatorOptions.map((member) => (
                    <SelectItem
                      key={member.member_user_id}
                      value={String(member.member_user_id)}
                    >
                      {member.display_name || member.username} (@
                      {member.username})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {/* Optional group / admin extra bonus quota */}
        {(isAdmin || Boolean(overview.agent?.default_invitee_group)) && (
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='create-invitee-group' className='lyber-eyebrow'>
                {t('Invitee Group (Optional)')}
              </Label>
              <Input
                id='create-invitee-group'
                value={inviteeGroup}
                onChange={(event) => setInviteeGroup(event.target.value)}
                readOnly={!isAdmin}
                placeholder={t('Default user group')}
                className='h-9 rounded-[2px] font-mono text-xs'
              />
            </div>

            {isAdmin ? (
              <div className='space-y-1.5'>
                <Label htmlFor='create-extra-quota' className='lyber-eyebrow'>
                  {t('Extra Invitee Bonus (Admin)')}
                </Label>
                <Input
                  id='create-extra-quota'
                  type='number'
                  min={0}
                  step={getEditableQuotaStep()}
                  value={extraQuotaInput}
                  onChange={(event) => setExtraQuotaInput(event.target.value)}
                  placeholder='0'
                  className='h-9 rounded-[2px] font-mono text-xs tabular-nums'
                />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  )
}

interface EditInviteCodeDialogProps {
  code: InviteCodeDTO | null
  agentId?: number
  onOpenChange: (open: boolean) => void
  onUpdated: () => void
}

export function EditInviteCodeDialog({
  code,
  agentId,
  onOpenChange,
  onUpdated,
}: EditInviteCodeDialogProps) {
  const { t } = useTranslation()
  const [label, setLabel] = useState('')
  const [status, setStatus] = useState<string>(
    String(INVITE_CODE_STATUS.ENABLED)
  )
  const [maxUses, setMaxUses] = useState('0')
  const [expiresAtInput, setExpiresAtInput] = useState('')
  const [expiresTouched, setExpiresTouched] = useState(false)

  useEffect(() => {
    if (code) {
      setLabel(code.label || '')
      setStatus(
        String(
          code.status === INVITE_CODE_STATUS.DISABLED
            ? INVITE_CODE_STATUS.DISABLED
            : INVITE_CODE_STATUS.ENABLED
        )
      )
      setMaxUses(String(code.max_uses))
      setExpiresAtInput(
        code.expires_at > 0 ? formatTimestampForInput(code.expires_at) : ''
      )
      setExpiresTouched(false)
    }
  }, [code])

  const updateMutation = useMutation({
    mutationFn: async (vars: {
      id: number
      payload: UpdateInviteCodeRequest
    }) => {
      const res = await updateAffiliateCode(vars.id, vars.payload, agentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to update invitation code'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Invitation code updated'))
      onOpenChange(false)
      onUpdated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update invitation code'))
    },
  })

  const handleSave = () => {
    if (!code) return
    const trimmedLabel = label.trim()
    if (trimmedLabel.length > 100) {
      toast.error(t('Label must be 100 characters or fewer'))
      return
    }
    const parsedMaxUses = parseStrictNonNegativeInt(maxUses)
    if (parsedMaxUses == null) {
      toast.error(t('Max uses cannot be negative'))
      return
    }

    let expiresAt: number | undefined
    if (expiresTouched) {
      if (expiresAtInput.trim()) {
        const parsedTs = parseTimestampFromInput(expiresAtInput)
        if (
          !Number.isFinite(parsedTs) ||
          parsedTs <= Math.floor(Date.now() / 1000)
        ) {
          toast.error(t('Expiration time must be in the future'))
          return
        }
        expiresAt = parsedTs
      } else {
        expiresAt = 0
      }
    }

    const nextStatus = Number.parseInt(status, 10)
    const cannotReEnableExhausted =
      code.status === INVITE_CODE_STATUS.EXHAUSTED &&
      nextStatus === INVITE_CODE_STATUS.ENABLED &&
      parsedMaxUses > 0 &&
      parsedMaxUses <= code.used_count

    updateMutation.mutate({
      id: code.id,
      payload: {
        label: trimmedLabel,
        max_uses: parsedMaxUses,
        ...(expiresTouched ? { expires_at: expiresAt } : {}),
        ...(cannotReEnableExhausted ? {} : { status: nextStatus }),
      },
    })
  }

  return (
    <Dialog
      open={Boolean(code)}
      onOpenChange={onOpenChange}
      title={t('Edit Invitation Code')}
      description={code ? code.code : undefined}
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
            onClick={handleSave}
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
        <div className='space-y-1.5'>
          <Label htmlFor='edit-code-label' className='lyber-eyebrow'>
            {t('Label / Campaign')}
          </Label>
          <Input
            id='edit-code-label'
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={100}
            className='h-9 rounded-[2px] text-sm'
          />
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='edit-code-status' className='lyber-eyebrow'>
              {t('Status')}
            </Label>
            <Select
              items={[
                {
                  value: String(INVITE_CODE_STATUS.ENABLED),
                  label: t('Enabled'),
                },
                {
                  value: String(INVITE_CODE_STATUS.DISABLED),
                  label: t('Disabled'),
                },
              ]}
              value={status}
              onValueChange={(value) => {
                if (value) setStatus(value)
              }}
            >
              <SelectTrigger
                id='edit-code-status'
                className='h-9 w-full rounded-[2px] font-mono text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={String(INVITE_CODE_STATUS.ENABLED)}>
                    {t('Enabled')}
                  </SelectItem>
                  <SelectItem value={String(INVITE_CODE_STATUS.DISABLED)}>
                    {t('Disabled')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='edit-code-max-uses' className='lyber-eyebrow'>
              {t('Max Uses (0 = Unlimited)')}
            </Label>
            <Input
              id='edit-code-max-uses'
              type='number'
              min={0}
              step={1}
              value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)}
              className='h-9 rounded-[2px] font-mono text-sm tabular-nums'
            />
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='edit-code-expires' className='lyber-eyebrow'>
            {t('Expires At (Optional)')}
          </Label>
          <div className='flex items-center gap-2'>
            <Input
              id='edit-code-expires'
              type='datetime-local'
              value={expiresAtInput}
              onChange={(event) => {
                setExpiresAtInput(event.target.value)
                setExpiresTouched(true)
              }}
              className='h-9 flex-1 rounded-[2px] font-mono text-xs'
            />
            {expiresAtInput ? (
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-9 rounded-[2px]'
                onClick={() => {
                  setExpiresAtInput('')
                  setExpiresTouched(true)
                }}
                aria-label={t('Clear expiration')}
              >
                <X className='size-4' aria-hidden='true' />
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </Dialog>
  )
}

interface ShareInviteCodeDialogProps {
  code: InviteCodeDTO | null
  onOpenChange: (open: boolean) => void
}

export function ShareInviteCodeDialog({
  code,
  onOpenChange,
}: ShareInviteCodeDialogProps) {
  const { t } = useTranslation()
  const shareUrl = code ? buildInviteShareLink(code.code) : ''
  const statusMeta = code ? getInviteCodeStatusMeta(code.status) : null

  return (
    <Dialog
      open={Boolean(code)}
      onOpenChange={onOpenChange}
      title={t('Share Invitation Code')}
      description={code?.label || undefined}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <Button
          type='button'
          variant='outline'
          onClick={() => onOpenChange(false)}
        >
          {t('Close')}
        </Button>
      }
    >
      {code ? (
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center justify-center gap-2'>
            <span className='lyber-flag'>{code.code}</span>
            {code.code_type === INVITE_CODE_TYPE.SUB_AGENT ? (
              <StatusBadge
                label={t('Sub-Agent Tier {{tier}}', {
                  tier: code.grant_agent_tier,
                })}
                variant='info'
                copyable={false}
              />
            ) : (
              <StatusBadge
                label={t('User Invite')}
                variant='neutral'
                copyable={false}
              />
            )}
            {statusMeta ? (
              <StatusBadge
                label={t(statusMeta.labelKey)}
                variant={statusMeta.variant}
                copyable={false}
              />
            ) : null}
          </div>

          <div className='flex justify-center'>
            <div className='border-border rounded-[2px] border bg-white p-4'>
              <QRCodeSVG value={shareUrl} size={184} />
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label className='lyber-eyebrow'>{t('Registration Share URL')}</Label>
            <div className='flex items-center gap-2'>
              <Input
                value={shareUrl}
                readOnly
                className='bg-muted/30 h-9 flex-1 rounded-[2px] font-mono text-xs'
              />
              <CopyButton
                value={shareUrl}
                variant='outline'
                className='size-9 rounded-[2px]'
                iconClassName='size-4'
                tooltip={t('Copy referral link')}
                aria-label={t('Copy referral link')}
              />
            </div>
          </div>

          <div className='border-border bg-muted/20 grid grid-cols-2 gap-2 rounded-[2px] border p-3 font-mono text-xs'>
            <div>
              <div className='text-muted-foreground text-[10px] uppercase'>
                {t('Usage')}
              </div>
              <div className='mt-0.5 font-semibold tabular-nums'>
                {code.max_uses > 0
                  ? `${code.used_count} / ${code.max_uses}`
                  : `${code.used_count} / ∞`}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground text-[10px] uppercase'>
                {t('Expires')}
              </div>
              <div className='mt-0.5 font-semibold tabular-nums'>
                {code.expires_at > 0
                  ? formatTimestampToDate(code.expires_at)
                  : t('Never')}
              </div>
            </div>
            {code.extra_invitee_quota > 0 ? (
              <div className='col-span-2'>
                <div className='text-muted-foreground text-[10px] uppercase'>
                  {t('Extra Invitee Bonus')}
                </div>
                <div className='mt-0.5 font-semibold tabular-nums'>
                  {formatQuota(code.extra_invitee_quota)}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
