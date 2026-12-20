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
import type { StatusVariant } from '@/components/status-badge'

import {
  AFFILIATE_SOURCE_TYPE,
  AGENT_STATUS,
  AGENT_TYPE,
  ALLOCATION_SOURCE_POOL,
  APPLICATION_STATUS,
  COMMISSION_STATUS,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  INVOICE_STATUS,
  INVOICE_TYPE,
  MAX_AGENT_DEPTH_LIMIT,
  MAX_COMMISSION_PERCENT,
  MAX_COMMISSION_RATE,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
} from './types'

export interface BadgeMeta {
  labelKey: string
  variant: StatusVariant
}

export function getAgentTypeMeta(agentType?: string | null): BadgeMeta {
  if (agentType === AGENT_TYPE.ENTERPRISE) {
    return { labelKey: 'Enterprise', variant: 'info' }
  }
  return { labelKey: 'Personal', variant: 'neutral' }
}

export function getAgentStatusMeta(status: number): BadgeMeta {
  switch (status) {
    case AGENT_STATUS.ACTIVE:
      return { labelKey: 'Active', variant: 'success' }
    case AGENT_STATUS.FROZEN:
      return { labelKey: 'Frozen', variant: 'warning' }
    case AGENT_STATUS.DISABLED:
      return { labelKey: 'Disabled', variant: 'neutral' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getApplicationStatusMeta(status: string): BadgeMeta {
  switch (status) {
    case APPLICATION_STATUS.PENDING:
      return { labelKey: 'Pending', variant: 'warning' }
    case APPLICATION_STATUS.APPROVED:
      return { labelKey: 'Approved', variant: 'success' }
    case APPLICATION_STATUS.REJECTED:
      return { labelKey: 'Rejected', variant: 'danger' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getPayoutStatusMeta(status: string): BadgeMeta {
  switch (status) {
    case PAYOUT_STATUS.PENDING:
      return { labelKey: 'Pending', variant: 'warning' }
    case PAYOUT_STATUS.APPROVED:
      return { labelKey: 'Approved', variant: 'info' }
    case PAYOUT_STATUS.PAID:
      return { labelKey: 'Paid', variant: 'success' }
    case PAYOUT_STATUS.REJECTED:
      return { labelKey: 'Rejected', variant: 'danger' }
    case PAYOUT_STATUS.CANCELLED:
      return { labelKey: 'Cancelled', variant: 'neutral' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getPayoutMethodLabelKey(method: string): string {
  switch (method) {
    case PAYOUT_METHOD.ALIPAY:
      return 'Alipay'
    case PAYOUT_METHOD.WECHAT:
      return 'WeChat Pay'
    case PAYOUT_METHOD.PERSONAL_BANK:
      return 'Personal Bank'
    case PAYOUT_METHOD.CORPORATE_BANK:
      return 'Corporate Bank'
    case PAYOUT_METHOD.USDT:
      return 'USDT'
    default:
      return method || '-'
  }
}

export function getInvoiceTypeLabelKey(invoiceType: string): string {
  switch (invoiceType) {
    case INVOICE_TYPE.VAT_NORMAL:
      return 'VAT Normal Invoice'
    case INVOICE_TYPE.VAT_SPECIAL:
      return 'VAT Special Invoice'
    case INVOICE_TYPE.NONE:
    case '':
      return 'No Invoice'
    default:
      return invoiceType
  }
}

export function getInvoiceStatusMeta(status: string): BadgeMeta {
  switch (status) {
    case INVOICE_STATUS.RECEIVED:
      return { labelKey: 'Invoice Received', variant: 'success' }
    case INVOICE_STATUS.PENDING:
      return { labelKey: 'Invoice Pending', variant: 'warning' }
    case INVOICE_STATUS.NOT_REQUIRED:
      return { labelKey: 'Not Required', variant: 'neutral' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getAllocationPoolMeta(pool: string): BadgeMeta {
  if (pool === ALLOCATION_SOURCE_POOL.AFF_QUOTA) {
    return { labelKey: 'Affiliate Rewards', variant: 'warning' }
  }
  return { labelKey: 'Main Wallet', variant: 'info' }
}

export function getInviteCodeStatusMeta(status: number): BadgeMeta {
  switch (status) {
    case INVITE_CODE_STATUS.ENABLED:
      return { labelKey: 'Enabled', variant: 'success' }
    case INVITE_CODE_STATUS.DISABLED:
      return { labelKey: 'Disabled', variant: 'neutral' }
    case INVITE_CODE_STATUS.REVOKED:
      return { labelKey: 'Revoked', variant: 'danger' }
    case INVITE_CODE_STATUS.EXHAUSTED:
      return { labelKey: 'Exhausted', variant: 'warning' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getInviteCodeTypeMeta(codeType: string): BadgeMeta {
  if (codeType === INVITE_CODE_TYPE.SUB_AGENT) {
    return { labelKey: 'Sub-Agent Invite', variant: 'info' }
  }
  return { labelKey: 'User Invite', variant: 'neutral' }
}

export function getCommissionStatusMeta(status: number): BadgeMeta {
  switch (status) {
    case COMMISSION_STATUS.SETTLED:
      return { labelKey: 'Settled', variant: 'success' }
    case COMMISSION_STATUS.PENDING:
      return { labelKey: 'Pending', variant: 'warning' }
    case COMMISSION_STATUS.REVERSED:
      return { labelKey: 'Reversed', variant: 'danger' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getCommissionSourceLabelKey(sourceType: string): string {
  switch (sourceType) {
    case AFFILIATE_SOURCE_TYPE.TOPUP:
      return 'Online Top-Up'
    case AFFILIATE_SOURCE_TYPE.SUBSCRIPTION:
      return 'Subscription'
    case AFFILIATE_SOURCE_TYPE.REDEMPTION:
      return 'Redemption'
    case AFFILIATE_SOURCE_TYPE.MANUAL_TOPUP:
      return 'Manual Top-Up'
    case AFFILIATE_SOURCE_TYPE.REGISTER_INVITER:
      return 'Register (Inviter)'
    case AFFILIATE_SOURCE_TYPE.REGISTER_INVITEE:
      return 'Register (Invitee)'
    default:
      return sourceType || '-'
  }
}

/** Format a payout cash snapshot (e.g. 10.5, "USD" -> "USD 10.50"). */
export function formatCashSnapshot(
  amount: number | null | undefined,
  currency?: string
): string {
  if (amount == null || !Number.isFinite(amount)) return '-'
  const formatted = amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })
  const code = currency?.trim() || 'USD'
  return `${code} ${formatted}`
}

/** Validate an optional HTTPS brand logo URL matching backend ValidateBrandLogoURL. */
export function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return true
  if (trimmed.length > 512 || /[\r\n\t "'<>]/.test(trimmed)) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol === 'https:' &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

/** Format a decimal rate (e.g. 0.1 -> "10%", 0.025 -> "2.5%"). */
export function formatCommissionRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '-'
  const percent = Number((rate * 100).toFixed(4))
  return `${percent}%`
}

/** Format a per-level rate map into compact chips like "L1 10% · L2 5%". */
export function formatCommissionRateMap(
  rates: Record<number, number> | Record<string, number> | undefined | null
): string {
  if (!rates) return ''
  const entries = Object.entries(rates)
    .map(([level, value]) => [Number(level), Number(value)] as const)
    .filter(
      ([level, value]) =>
        Number.isInteger(level) &&
        level >= 1 &&
        Number.isFinite(value) &&
        value >= 0
    )
    .sort((a, b) => a[0] - b[0])
  return entries
    .map(([level, value]) => `L${level} ${formatCommissionRate(value)}`)
    .join(' · ')
}

export interface RatePercentDraft {
  [level: number]: string
}

export function ratesToPercentDraft(
  rates: Record<number, number> | Record<string, number> | undefined | null,
  maxDepth = MAX_AGENT_DEPTH_LIMIT
): RatePercentDraft {
  const draft: RatePercentDraft = {}
  const rateRecord = rates as Record<string, number> | undefined | null
  for (let level = 1; level <= maxDepth; level += 1) {
    const raw = rateRecord?.[String(level)]
    if (raw !== undefined && Number.isFinite(raw)) {
      draft[level] = String(Number((raw * 100).toFixed(4)))
    } else {
      draft[level] = ''
    }
  }
  return draft
}

export interface ParsedCommissionRatesResult {
  rates: Record<number, number>
  totalPercent: number
  errorKey?: string
  errorParams?: Record<string, unknown>
}

const RATE_EPSILON = 1e-6

/**
 * Parse percentage string inputs (0..50) into decimal commission rates (0..0.5),
 * validating each level <= 50% and total <= 50%.
 */
export function parseCommissionPercentDraft(
  draft: RatePercentDraft,
  maxDepth = MAX_AGENT_DEPTH_LIMIT
): ParsedCommissionRatesResult {
  const rates: Record<number, number> = {}
  let totalPercent = 0

  for (let level = 1; level <= maxDepth; level += 1) {
    const raw = (draft[level] ?? '').trim()
    if (raw === '') continue
    const percent = Number(raw)
    if (!Number.isFinite(percent)) {
      return {
        rates: {},
        totalPercent: 0,
        errorKey: 'Commission rate for L{{level}} must be a valid number',
        errorParams: { level },
      }
    }
    if (percent < 0 || percent > MAX_COMMISSION_PERCENT + RATE_EPSILON) {
      return {
        rates: {},
        totalPercent: 0,
        errorKey: 'Each commission rate must be between 0% and {{max}}%',
        errorParams: { max: MAX_COMMISSION_PERCENT },
      }
    }
    const decimalRate = Number((percent / 100).toFixed(6))
    if (decimalRate > MAX_COMMISSION_RATE + 1e-9) {
      return {
        rates: {},
        totalPercent: 0,
        errorKey: 'Each commission rate must be between 0% and {{max}}%',
        errorParams: { max: MAX_COMMISSION_PERCENT },
      }
    }
    rates[level] = decimalRate
    totalPercent += percent
  }

  const roundedTotal = Number(totalPercent.toFixed(4))
  if (totalPercent > MAX_COMMISSION_PERCENT + RATE_EPSILON) {
    return {
      rates: {},
      totalPercent: roundedTotal,
      errorKey: 'Total commission rate cannot exceed {{max}}%',
      errorParams: { max: MAX_COMMISSION_PERCENT },
    }
  }

  return {
    rates,
    totalPercent: roundedTotal,
  }
}

export function parsePositiveIntInput(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return undefined
  }
  return parsed
}

export function parseNonNegativeIntInput(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return undefined
  }
  return parsed
}

export function getSortedTierCounts(
  agentsByTier: Record<string, number> | undefined | null
): Array<{ tier: number; count: number }> {
  if (!agentsByTier) return []
  return Object.entries(agentsByTier)
    .map(([tier, count]) => ({ tier: Number(tier), count: Number(count) }))
    .filter(
      (entry) =>
        Number.isInteger(entry.tier) &&
        entry.tier > 0 &&
        Number.isFinite(entry.count)
    )
    .sort((a, b) => a.tier - b.tier)
}
