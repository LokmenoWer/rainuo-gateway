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
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { promoteDirectSubAgent, updateDirectSubAgent } from '../api'
import {
  AGENT_STATUS,
  formatRatePercent,
  getParentRateCap,
  MAX_TOTAL_COMMISSION_RATE,
  parseRateInputsToDecimal,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  AffiliateTeamMemberDTO,
  PromoteSubAgentRequest,
  UpdateSubAgentRequest,
} from '../types'

interface PromoteSubAgentDialogProps {
  member: AffiliateTeamMemberDTO | null
  overview: AffiliateOverviewResponse
  agentId?: number
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}

export function PromoteSubAgentDialog({
  member,
  overview,
  agentId,
  onOpenChange,
  onSuccess,
}: PromoteSubAgentDialogProps) {
  const { t } = useTranslation()
  const maxDepth = Math.max(1, overview.max_agent_depth || 1)
  const depths = Array.from({ length: maxDepth }, (_, idx) => idx + 1)

  const nextTier = overview.agent ? overview.agent.tier + 1 : 0
  const childCanCreate = Boolean(
    overview.agent &&
    overview.agent.can_create_sub_agent &&
    nextTier < overview.agent.effective_max_sub_tier
  )

  const [canCreateSubAgent, setCanCreateSubAgent] = useState(false)
  const [rateInputs, setRateInputs] = useState<Record<number, string>>({})
  const [remark, setRemark] = useState('')

  useEffect(() => {
    if (member) {
      setCanCreateSubAgent(false)
      setRateInputs({})
      setRemark('')
    }
  }, [member])

  const promoteMutation = useMutation({
    mutationFn: async (vars: {
      userId: number
      payload: PromoteSubAgentRequest
    }) => {
      const res = await promoteDirectSubAgent(
        vars.userId,
        vars.payload,
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to promote sub-agent'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Member promoted to sub-agent'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to promote sub-agent'))
    },
  })

  const handleSubmit = () => {
    if (!member) return
    const trimmedRemark = remark.trim()
    if (trimmedRemark.length > 255) {
      toast.error(t('Remark must be 255 characters or fewer'))
      return
    }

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

    const payload: PromoteSubAgentRequest = {
      can_create_sub_agent: childCanCreate && canCreateSubAgent,
      ...(Object.keys(parsedRates.rates).length > 0
        ? { commission_rates: parsedRates.rates }
        : {}),
      ...(trimmedRemark ? { remark: trimmedRemark } : {}),
    }

    promoteMutation.mutate({ userId: member.user_id, payload })
  }

  return (
    <Dialog
      open={Boolean(member)}
      onOpenChange={onOpenChange}
      title={t('Promote to Sub-Agent')}
      description={
        member
          ? t('Grant Tier {{tier}} agent privileges to {{name}} (@{{username}}).', {
              tier: nextTier,
              name: member.display_name || member.username,
              username: member.username,
            })
          : undefined
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={promoteMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={promoteMutation.isPending}
          >
            {promoteMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Confirm Promotion')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='border-border bg-muted/20 flex items-center justify-between gap-3 rounded-[2px] border p-3'>
          <div className='space-y-0.5'>
            <Label
              htmlFor='promote-can-create-sub'
              className='text-xs font-medium'
            >
              {t('Allow creating sub-agents')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {childCanCreate
                ? t('Allows this sub-agent to recruit lower-tier sub-agents.')
                : t('Depth cap reached; lower-tier sub-agents cannot be created.')}
            </p>
          </div>
          <Switch
            id='promote-can-create-sub'
            checked={childCanCreate && canCreateSubAgent}
            disabled={!childCanCreate}
            onCheckedChange={setCanCreateSubAgent}
          />
        </div>

        <div className='space-y-2'>
          <Label className='lyber-eyebrow'>
            {t('Custom Commission Rates % (Optional)')}
          </Label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Leave blank to use default rates. Each level cannot exceed your effective rate.'
            )}
          </p>
          <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-3'>
            {depths.map((level) => {
              const parentRate = getParentRateCap(overview, level)
              return (
                <div key={level} className='space-y-1'>
                  <Label
                    htmlFor={`promote-rate-l${level}`}
                    className='text-muted-foreground flex items-center justify-between font-mono text-[11px]'
                  >
                    <span>L{level} (%)</span>
                    <span>≤ {formatRatePercent(parentRate)}</span>
                  </Label>
                  <Input
                    id={`promote-rate-l${level}`}
                    type='number'
                    min={0}
                    max={50}
                    step='0.1'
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

        <div className='space-y-1.5'>
          <Label htmlFor='promote-remark' className='lyber-eyebrow'>
            {t('Remark (Optional)')}
          </Label>
          <Textarea
            id='promote-remark'
            rows={2}
            maxLength={255}
            value={remark}
            onChange={(event) => setRemark(event.target.value)}
            placeholder={t('Internal note about this sub-agent')}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}

type RateMode = 'keep' | 'custom' | 'reset'

interface EditSubAgentDialogProps {
  member: AffiliateTeamMemberDTO | null
  overview: AffiliateOverviewResponse
  agentId?: number
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}

export function EditSubAgentDialog({
  member,
  overview,
  agentId,
  onOpenChange,
  onSuccess,
}: EditSubAgentDialogProps) {
  const { t } = useTranslation()
  const maxDepth = Math.max(1, overview.max_agent_depth || 1)
  const depths = Array.from({ length: maxDepth }, (_, idx) => idx + 1)

  const canEnableSubCreation = Boolean(
    member &&
    overview.agent &&
    overview.agent.can_create_sub_agent &&
    member.agent_tier < overview.agent.effective_max_sub_tier
  )

  const [status, setStatus] = useState<string>(String(AGENT_STATUS.ACTIVE))
  const [canCreateSubAgent, setCanCreateSubAgent] = useState(false)
  const [canCreateTouched, setCanCreateTouched] = useState(false)
  const [rateMode, setRateMode] = useState<RateMode>('keep')
  const [rateInputs, setRateInputs] = useState<Record<number, string>>({})
  const [remark, setRemark] = useState('')
  const [remarkTouched, setRemarkTouched] = useState(false)

  useEffect(() => {
    if (member) {
      setStatus(String(member.agent_status))
      setCanCreateSubAgent(member.can_create_sub_agent)
      setCanCreateTouched(false)
      setRateMode('keep')
      setRateInputs({})
      setRemark('')
      setRemarkTouched(false)
    }
  }, [member])

  const updateMutation = useMutation({
    mutationFn: async (vars: {
      userId: number
      payload: UpdateSubAgentRequest
    }) => {
      const res = await updateDirectSubAgent(
        vars.userId,
        vars.payload,
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to update sub-agent'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Sub-agent settings updated'))
      onOpenChange(false)
      onSuccess()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update sub-agent'))
    },
  })

  const parsedStatus = Number.parseInt(status, 10)
  const willDisableAssets =
    member != null &&
    member.agent_status === AGENT_STATUS.ACTIVE &&
    parsedStatus !== AGENT_STATUS.ACTIVE

  const handleSave = () => {
    if (!member) return
    const trimmedRemark = remark.trim()
    if (trimmedRemark.length > 255) {
      toast.error(t('Remark must be 255 characters or fewer'))
      return
    }

    const payload: UpdateSubAgentRequest = {
      status: parsedStatus,
      ...(canCreateTouched
        ? { can_create_sub_agent: canEnableSubCreation && canCreateSubAgent }
        : {}),
    }

    if (rateMode === 'reset') {
      payload.clear_rates = true
    } else if (rateMode === 'custom') {
      const parsedRates = parseRateInputsToDecimal(rateInputs, maxDepth)
      if (parsedRates.invalidLevel != null) {
        toast.error(
          t('Level {{level}} rate must be between 0% and 50%', {
            level: parsedRates.invalidLevel,
          })
        )
        return
      }
      if (Object.keys(parsedRates.rates).length === 0) {
        toast.error(t('Enter at least one level rate or select another rate mode'))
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
      payload.commission_rates = parsedRates.rates
    }

    if (remarkTouched) {
      payload.remark = trimmedRemark
    }

    updateMutation.mutate({ userId: member.user_id, payload })
  }

  return (
    <Dialog
      open={Boolean(member)}
      onOpenChange={onOpenChange}
      title={t('Manage Sub-Agent')}
      description={
        member
          ? t('{{name}} (@{{username}}) · Tier {{tier}}', {
              name: member.display_name || member.username,
              username: member.username,
              tier: member.agent_tier,
            })
          : undefined
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-lg'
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
          <Label htmlFor='edit-sub-agent-status' className='lyber-eyebrow'>
            {t('Agent Status')}
          </Label>
          <Select
            items={[
              { value: String(AGENT_STATUS.ACTIVE), label: t('Active') },
              { value: String(AGENT_STATUS.FROZEN), label: t('Frozen') },
              { value: String(AGENT_STATUS.DISABLED), label: t('Disabled') },
            ]}
            value={status}
            onValueChange={(value) => {
              if (value) setStatus(value)
            }}
          >
            <SelectTrigger
              id='edit-sub-agent-status'
              className='h-9 w-full rounded-[2px] font-mono text-xs'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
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

        {willDisableAssets ? (
          <Alert className='rounded-[2px]'>
            <AlertTriangle className='size-4' aria-hidden='true' />
            <AlertDescription>
              {t(
                'Freezing or disabling this sub-agent will immediately disable their active invitation codes.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}

        <div className='border-border bg-muted/20 flex items-center justify-between gap-3 rounded-[2px] border p-3'>
          <div className='space-y-0.5'>
            <Label
              htmlFor='edit-sub-can-create'
              className='text-xs font-medium'
            >
              {t('Allow creating sub-agents')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {canEnableSubCreation
                ? t('Controls whether this sub-agent can recruit lower-tier agents.')
                : t('Cannot be enabled at the current depth limit.')}
            </p>
          </div>
          <Switch
            id='edit-sub-can-create'
            checked={canEnableSubCreation && canCreateSubAgent}
            disabled={!canEnableSubCreation}
            onCheckedChange={(checked) => {
              setCanCreateSubAgent(checked)
              setCanCreateTouched(true)
            }}
          />
        </div>

        <div className='space-y-2'>
          <Label htmlFor='edit-sub-rate-mode' className='lyber-eyebrow'>
            {t('Commission Rate Override')}
          </Label>
          <Select
            items={[
              { value: 'keep', label: t('Keep Current Rates') },
              { value: 'custom', label: t('Set Custom Rates (%)') },
              { value: 'reset', label: t('Reset to Default Rates') },
            ]}
            value={rateMode}
            onValueChange={(value) => {
              if (value === 'keep' || value === 'custom' || value === 'reset') {
                setRateMode(value)
              }
            }}
          >
            <SelectTrigger
              id='edit-sub-rate-mode'
              className='h-9 w-full rounded-[2px] font-mono text-xs'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='keep'>{t('Keep Current Rates')}</SelectItem>
                <SelectItem value='custom'>
                  {t('Set Custom Rates (%)')}
                </SelectItem>
                <SelectItem value='reset'>
                  {t('Reset to Default Rates')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {rateMode === 'custom' ? (
            <div className='grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-3'>
              {depths.map((level) => {
                const parentRate = getParentRateCap(overview, level)
                return (
                  <div key={level} className='space-y-1'>
                    <Label
                      htmlFor={`edit-sub-rate-l${level}`}
                      className='text-muted-foreground flex items-center justify-between font-mono text-[11px]'
                    >
                      <span>L{level} (%)</span>
                      <span>≤ {formatRatePercent(parentRate)}</span>
                    </Label>
                    <Input
                      id={`edit-sub-rate-l${level}`}
                      type='number'
                      min={0}
                      max={50}
                      step='0.1'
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
          ) : null}
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='edit-sub-remark' className='lyber-eyebrow'>
            {t('Update Remark (Optional)')}
          </Label>
          <Textarea
            id='edit-sub-remark'
            rows={2}
            maxLength={255}
            value={remark}
            onChange={(event) => {
              setRemark(event.target.value)
              setRemarkTouched(true)
            }}
            placeholder={t('Leave untouched to keep existing remark')}
            className='rounded-[2px] text-sm'
          />
        </div>
      </div>
    </Dialog>
  )
}
