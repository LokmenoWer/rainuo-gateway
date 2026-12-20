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
import type { AffiliateOverviewResponse } from './types'

export const AGENT_TYPE = {
  PERSONAL: 'personal',
  ENTERPRISE: 'enterprise',
} as const

export const AGENT_STATUS = {
  DISABLED: 0,
  ACTIVE: 1,
  FROZEN: 2,
} as const

export const AGENT_APPLICATION_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const

export const AGENT_MEMBER_ROLE = {
  OWNER: 'owner',
  MANAGER: 'manager',
  SALES: 'sales',
  FINANCE: 'finance',
} as const

export const AGENT_MEMBER_STATUS = {
  ACTIVE: 1,
  DISABLED: 2,
} as const

export const QUOTA_ALLOCATION_POOL = {
  WALLET: 'wallet',
  AFF_QUOTA: 'aff_quota',
} as const

export const QUOTA_ALLOCATION_STATUS = {
  COMPLETED: 1,
} as const

export const PAYOUT_METHOD = {
  ALIPAY: 'alipay',
  WECHAT: 'wechat',
  PERSONAL_BANK: 'personal_bank',
  CORPORATE_BANK: 'corporate_bank',
  USDT: 'usdt',
} as const

export const PAYOUT_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  PAID: 'paid',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const

export const INVOICE_TYPE = {
  NONE: 'none',
  VAT_NORMAL: 'vat_normal',
  VAT_SPECIAL: 'vat_special',
} as const

export const INVOICE_STATUS = {
  NOT_REQUIRED: 'not_required',
  PENDING: 'pending',
  RECEIVED: 'received',
} as const

export const WEBHOOK_EVENT = {
  INVITE_REGISTERED: 'invite.registered',
  COMMISSION_SETTLED: 'commission.settled',
  PAYOUT_UPDATED: 'payout.updated',
  ALLOCATION_COMPLETED: 'allocation.completed',
} as const

export const ALL_WEBHOOK_EVENTS = [
  WEBHOOK_EVENT.INVITE_REGISTERED,
  WEBHOOK_EVENT.COMMISSION_SETTLED,
  WEBHOOK_EVENT.PAYOUT_UPDATED,
  WEBHOOK_EVENT.ALLOCATION_COMPLETED,
] as const

export const AFFILIATE_PERM = {
  OVERVIEW_VIEW: 'overview:view',
  CODES_READ: 'codes:read',
  CODES_WRITE: 'codes:write',
  TEAM_VIEW: 'team:view',
  TEAM_TREE: 'team:tree',
  SUB_AGENTS_MANAGE: 'sub_agents:manage',
  COMMISSIONS_READ: 'commissions:read',
  ANALYTICS_VIEW: 'analytics:view',
  PAYOUTS_READ: 'payouts:read',
  PAYOUTS_WRITE: 'payouts:write',
  ALLOCATIONS_READ: 'allocations:read',
  ALLOCATIONS_WRITE: 'allocations:write',
  STATEMENTS_READ: 'statements:read',
  MEMBERS_READ: 'members:read',
  MEMBERS_MANAGE: 'members:manage',
  ENTERPRISE_PROFILE_WRITE: 'enterprise_profile:write',
  WEBHOOK_MANAGE: 'webhook:manage',
} as const

export const INVITE_CODE_TYPE = {
  USER: 'user_invite',
  SUB_AGENT: 'sub_agent_invite',
} as const

export const INVITE_CODE_STATUS = {
  ENABLED: 1,
  DISABLED: 2,
  REVOKED: 3,
  EXHAUSTED: 4,
} as const

export const AFFILIATE_SOURCE_TYPE = {
  REGISTER_INVITER: 'register_inviter',
  REGISTER_INVITEE: 'register_invitee',
  TOPUP: 'topup',
  SUBSCRIPTION: 'subscription',
  REDEMPTION: 'redemption',
  MANUAL_TOPUP: 'manual_topup',
} as const

export const COMMISSION_STATUS = {
  SETTLED: 1,
  PENDING: 2,
  REVERSED: 3,
} as const

export const COMMISSION_MODE = {
  FIXED_BY_DEPTH: 'fixed_by_depth',
  DIFFERENTIAL: 'differential',
} as const

export const DEFAULT_AFFILIATE_PAGE_SIZE = 20
export const MAX_TOTAL_COMMISSION_RATE = 0.5
export const CUSTOM_INVITE_CODE_REGEX = /^[A-Za-z0-9_-]{4,32}$/

export type AffiliateTabId =
  | 'overview'
  | 'codes'
  | 'team'
  | 'commissions'
  | 'payouts'
  | 'allocations'
  | 'enterprise'

export const ALL_AFFILIATE_TABS: readonly AffiliateTabId[] = [
  'overview',
  'codes',
  'team',
  'commissions',
  'payouts',
  'allocations',
  'enterprise',
]

export function isAffiliateTabId(value: string): value is AffiliateTabId {
  return (ALL_AFFILIATE_TABS as readonly string[]).includes(value)
}

export function isEnterpriseAgentOverview(
  overview: AffiliateOverviewResponse | null | undefined
): boolean {
  if (!overview) return false
  const effectiveType = overview.agent_type || overview.agent?.agent_type || ''
  return overview.is_agent && effectiveType === AGENT_TYPE.ENTERPRISE
}

export function isOwnerActorOverview(
  overview: AffiliateOverviewResponse | null | undefined
): boolean {
  if (!overview) return false
  return !overview.actor_role || overview.actor_role === AGENT_MEMBER_ROLE.OWNER
}

export function isSalesActorOverview(
  overview: AffiliateOverviewResponse | null | undefined
): boolean {
  if (!overview) return false
  return overview.actor_role === AGENT_MEMBER_ROLE.SALES
}

export function hasAffiliatePermission(
  overview: AffiliateOverviewResponse | null | undefined,
  permission: string
): boolean {
  if (!overview) return false
  if (Array.isArray(overview.actor_permissions)) {
    return overview.actor_permissions.includes(permission)
  }
  return isOwnerActorOverview(overview)
}

export function getVisibleAffiliateTabs(
  overview: AffiliateOverviewResponse | null | undefined
): AffiliateTabId[] {
  if (!overview) return ['overview']
  const tabs: AffiliateTabId[] = []
  if (hasAffiliatePermission(overview, AFFILIATE_PERM.OVERVIEW_VIEW)) {
    tabs.push('overview')
  }
  if (hasAffiliatePermission(overview, AFFILIATE_PERM.CODES_READ)) {
    tabs.push('codes')
  }
  if (hasAffiliatePermission(overview, AFFILIATE_PERM.TEAM_VIEW)) {
    tabs.push('team')
  }
  if (hasAffiliatePermission(overview, AFFILIATE_PERM.COMMISSIONS_READ)) {
    tabs.push('commissions')
  }
  if (hasAffiliatePermission(overview, AFFILIATE_PERM.PAYOUTS_READ)) {
    tabs.push('payouts')
  }
  const enterprise = isEnterpriseAgentOverview(overview)
  if (
    enterprise &&
    hasAffiliatePermission(overview, AFFILIATE_PERM.ALLOCATIONS_READ)
  ) {
    tabs.push('allocations')
  }
  if (
    enterprise &&
    (hasAffiliatePermission(
      overview,
      AFFILIATE_PERM.ENTERPRISE_PROFILE_WRITE
    ) ||
      hasAffiliatePermission(overview, AFFILIATE_PERM.MEMBERS_READ) ||
      hasAffiliatePermission(overview, AFFILIATE_PERM.WEBHOOK_MANAGE))
  ) {
    tabs.push('enterprise')
  }
  return tabs.length > 0 ? tabs : ['overview']
}

export function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.length > 512 || /[\r\n\t "'<>]/.test(trimmed)) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

export function buildInviteShareLink(code: string): string {
  const trimmed = code.trim()
  if (!trimmed) return ''
  if (typeof window === 'undefined') {
    return `/sign-up?aff=${encodeURIComponent(trimmed)}`
  }
  return `${window.location.origin}/sign-up?aff=${encodeURIComponent(trimmed)}`
}

export function formatRatePercent(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '0%'
  const pct = Number((rate * 100).toFixed(2))
  return `${pct}%`
}

export function decimalToPercentInput(rate: number | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return ''
  return String(Number((rate * 100).toFixed(2)))
}

export function parseRateInputsToDecimal(
  inputs: Record<number, string>,
  maxDepth: number
): { rates: Record<number, number>; invalidLevel?: number; total: number } {
  const rates: Record<number, number> = {}
  let total = 0

  for (let level = 1; level <= maxDepth; level += 1) {
    const raw = (inputs[level] ?? '').trim()
    if (!raw) continue
    const parsedPct = Number(raw)
    if (!Number.isFinite(parsedPct) || parsedPct < 0 || parsedPct > 50) {
      return { rates: {}, invalidLevel: level, total: 0 }
    }
    const decimalRate = Number((parsedPct / 100).toFixed(4))
    rates[level] = decimalRate
    total = Number((total + decimalRate).toFixed(4))
  }

  return { rates, total }
}

export function getParentRateCap(
  overview: {
    commission_mode: string
    effective_rates?: Record<string, number> | null
  },
  level: number
): number {
  if (overview.commission_mode === COMMISSION_MODE.DIFFERENTIAL) {
    return overview.effective_rates?.['1'] ?? 0
  }
  return overview.effective_rates?.[String(level)] ?? 0
}

export function parseStrictNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return 0
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null
  return parsed
}

export function generateIdempotencyKey(prefix = 'alloc'): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`
}

export function getAgentStatusMeta(status: number): {
  labelKey: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
  switch (status) {
    case AGENT_STATUS.ACTIVE:
      return { labelKey: 'Active', variant: 'success' }
    case AGENT_STATUS.FROZEN:
      return { labelKey: 'Frozen', variant: 'warning' }
    case AGENT_STATUS.DISABLED:
      return { labelKey: 'Disabled', variant: 'danger' }
    default:
      return { labelKey: 'Unknown', variant: 'neutral' }
  }
}

export function getApplicationStatusMeta(status: string): {
  labelKey: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
  switch (status) {
    case AGENT_APPLICATION_STATUS.APPROVED:
      return { labelKey: 'Approved', variant: 'success' }
    case AGENT_APPLICATION_STATUS.PENDING:
      return { labelKey: 'Pending Review', variant: 'warning' }
    case AGENT_APPLICATION_STATUS.REJECTED:
      return { labelKey: 'Rejected', variant: 'danger' }
    default:
      return { labelKey: status || 'Unknown', variant: 'neutral' }
  }
}

export function getMemberRoleLabelKey(role: string): string {
  switch (role) {
    case AGENT_MEMBER_ROLE.OWNER:
      return 'Owner'
    case AGENT_MEMBER_ROLE.MANAGER:
      return 'Manager'
    case AGENT_MEMBER_ROLE.SALES:
      return 'Sales'
    case AGENT_MEMBER_ROLE.FINANCE:
      return 'Finance'
    default:
      return role || 'Member'
  }
}

export function getMemberStatusMeta(status: number): {
  labelKey: string
  variant: 'success' | 'neutral'
} {
  if (status === AGENT_MEMBER_STATUS.ACTIVE) {
    return { labelKey: 'Active', variant: 'success' }
  }
  return { labelKey: 'Disabled', variant: 'neutral' }
}

export function getInviteCodeStatusMeta(status: number): {
  labelKey: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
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

export function getCommissionStatusMeta(status: number): {
  labelKey: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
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
    case AFFILIATE_SOURCE_TYPE.MANUAL_TOPUP:
      return 'Manual Top-Up'
    case AFFILIATE_SOURCE_TYPE.REDEMPTION:
      return 'Redemption'
    case AFFILIATE_SOURCE_TYPE.REGISTER_INVITER:
      return 'Registration (Inviter)'
    case AFFILIATE_SOURCE_TYPE.REGISTER_INVITEE:
      return 'Registration (Invitee)'
    default:
      return sourceType || 'Other'
  }
}

export function getPayoutStatusMeta(status: string): {
  labelKey: string
  variant: 'success' | 'warning' | 'danger' | 'info' | 'neutral'
} {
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
      return { labelKey: status || 'Unknown', variant: 'neutral' }
  }
}

export function getPayoutMethodLabelKey(method: string): string {
  switch (method) {
    case PAYOUT_METHOD.ALIPAY:
      return 'Alipay'
    case PAYOUT_METHOD.WECHAT:
      return 'WeChat Pay'
    case PAYOUT_METHOD.PERSONAL_BANK:
      return 'Personal Bank Card'
    case PAYOUT_METHOD.CORPORATE_BANK:
      return 'Corporate Bank Transfer'
    case PAYOUT_METHOD.USDT:
      return 'USDT'
    default:
      return method || 'Other'
  }
}

export function getInvoiceTypeLabelKey(invoiceType: string): string {
  switch (invoiceType) {
    case INVOICE_TYPE.NONE:
      return 'No Invoice'
    case INVOICE_TYPE.VAT_NORMAL:
      return 'VAT Normal Invoice'
    case INVOICE_TYPE.VAT_SPECIAL:
      return 'VAT Special Invoice'
    default:
      return invoiceType || 'No Invoice'
  }
}

export function getInvoiceStatusMeta(invoiceStatus: string): {
  labelKey: string
  variant: 'success' | 'warning' | 'neutral'
} {
  switch (invoiceStatus) {
    case INVOICE_STATUS.RECEIVED:
      return { labelKey: 'Invoice Received', variant: 'success' }
    case INVOICE_STATUS.PENDING:
      return { labelKey: 'Invoice Pending', variant: 'warning' }
    default:
      return { labelKey: 'Not Required', variant: 'neutral' }
  }
}

export function getWebhookEventMeta(event: string): {
  labelKey: string
  descKey: string
} {
  switch (event) {
    case WEBHOOK_EVENT.INVITE_REGISTERED:
      return {
        labelKey: 'New Invited Registration',
        descKey: 'Triggered when a user registers with your invite code.',
      }
    case WEBHOOK_EVENT.COMMISSION_SETTLED:
      return {
        labelKey: 'Commission Settled',
        descKey: 'Triggered when a commission ledger reward settles.',
      }
    case WEBHOOK_EVENT.PAYOUT_UPDATED:
      return {
        labelKey: 'Payout Status Updated',
        descKey:
          'Triggered when a payout is submitted, approved, paid, rejected, or cancelled.',
      }
    case WEBHOOK_EVENT.ALLOCATION_COMPLETED:
      return {
        labelKey: 'Quota Allocation Completed',
        descKey:
          'Triggered when quota is allocated to a downline customer or sub-agent.',
      }
    default:
      return { labelKey: event, descKey: '' }
  }
}
