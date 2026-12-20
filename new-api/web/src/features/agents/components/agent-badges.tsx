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
import { Building2, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { cn } from '@/lib/utils'

import {
  getAgentStatusMeta,
  getAgentTypeMeta,
  getAllocationPoolMeta,
  getApplicationStatusMeta,
  getCommissionSourceLabelKey,
  getCommissionStatusMeta,
  getInviteCodeStatusMeta,
  getInviteCodeTypeMeta,
  getInvoiceStatusMeta,
  getPayoutStatusMeta,
} from '../lib'
import { AGENT_STATUS, AGENT_TYPE } from '../types'

interface AgentTierBadgeProps {
  tier: number
  status?: number
  className?: string
}

export function AgentTierBadge({
  tier,
  status = AGENT_STATUS.ACTIVE,
  className,
}: AgentTierBadgeProps) {
  const { t } = useTranslation()
  if (tier <= 0) return null
  const isActive = status === AGENT_STATUS.ACTIVE
  const isFrozen = status === AGENT_STATUS.FROZEN

  let styleClass = 'border-border bg-muted/60 text-muted-foreground'
  if (isActive) {
    styleClass =
      'border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] text-[#0b0b0a]'
  } else if (isFrozen) {
    styleClass = 'border-warning/40 bg-warning/10 text-warning'
  }

  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-[2px] border px-1.5 font-mono text-[10px] font-semibold tracking-[0.08em] uppercase tabular-nums',
        styleClass,
        className
      )}
    >
      {t('Tier {{tier}}', { tier })}
    </span>
  )
}

export function AgentTypeBadge({
  agentType,
  className,
}: {
  agentType?: string | null
  className?: string
}) {
  const { t } = useTranslation()
  const isEnterprise = agentType === AGENT_TYPE.ENTERPRISE
  const meta = getAgentTypeMeta(agentType)
  const Icon = isEnterprise ? Building2 : User

  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-[2px] border px-1.5 font-mono text-[10px] font-semibold tracking-[0.07em] uppercase',
        isEnterprise
          ? 'border-info/40 bg-info/10 text-info'
          : 'border-border bg-muted/50 text-muted-foreground',
        className
      )}
    >
      <Icon className='size-3 shrink-0' aria-hidden='true' />
      {t(meta.labelKey)}
    </span>
  )
}

export function AgentStatusBadge({
  status,
  className,
}: {
  status: number
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getAgentStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function ApplicationStatusBadge({
  status,
  className,
}: {
  status: string
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getApplicationStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function PayoutStatusBadge({
  status,
  className,
}: {
  status: string
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getPayoutStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function InvoiceStatusBadge({
  status,
  className,
}: {
  status: string
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getInvoiceStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function AllocationPoolBadge({
  pool,
  className,
}: {
  pool: string
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getAllocationPoolMeta(pool)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      showDot={false}
      className={className}
    />
  )
}

export function InviteCodeStatusBadge({
  status,
  className,
}: {
  status: number
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getInviteCodeStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function InviteCodeTypeBadge({
  codeType,
  className,
}: {
  codeType: string
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getInviteCodeTypeMeta(codeType)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      showDot={false}
      className={className}
    />
  )
}

export function CommissionStatusBadge({
  status,
  className,
}: {
  status: number
  className?: string
}) {
  const { t } = useTranslation()
  const meta = getCommissionStatusMeta(status)
  return (
    <StatusBadge
      label={t(meta.labelKey)}
      variant={meta.variant}
      copyable={false}
      className={className}
    />
  )
}

export function CommissionSourceBadge({
  sourceType,
  className,
}: {
  sourceType: string
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <StatusBadge
      label={t(getCommissionSourceLabelKey(sourceType))}
      variant='neutral'
      copyable={false}
      showDot={false}
      className={className}
    />
  )
}
