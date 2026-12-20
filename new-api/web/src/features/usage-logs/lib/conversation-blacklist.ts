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

import type {
  ConversationBlacklist,
  ConversationBlacklistMatchType,
  ConversationBlacklistScope,
  ConversationBlacklistSource,
} from '../data/schema'

export const BLACKLIST_STATUS = {
  ACTIVE: 1,
  REVOKED: 2,
} as const

export const BLACKLIST_TTL_PRESETS = [
  { key: 'permanent', labelKey: 'Permanent', seconds: 0 },
  { key: '1h', labelKey: '1h', seconds: 3600 },
  { key: '24h', labelKey: '24h', seconds: 86400 },
  { key: '7d', labelKey: '7d', seconds: 604800 },
  { key: '30d', labelKey: '30d', seconds: 2592000 },
] as const

export const MAX_BLACKLIST_TTL_SECONDS = 31_536_000

export function getBlacklistEffectiveStatus(
  entry: Pick<ConversationBlacklist, 'status' | 'expires_at'>,
  nowSeconds = Math.floor(Date.now() / 1000)
): 'active' | 'revoked' | 'expired' {
  if (entry.status === BLACKLIST_STATUS.REVOKED) {
    return 'revoked'
  }
  if (entry.expires_at > 0 && entry.expires_at <= nowSeconds) {
    return 'expired'
  }
  return 'active'
}

export function getBlacklistStatusBadgeConfig(
  entry: Pick<ConversationBlacklist, 'status' | 'expires_at'>,
  nowSeconds = Math.floor(Date.now() / 1000)
): { labelKey: string; variant: StatusVariant } {
  const effective = getBlacklistEffectiveStatus(entry, nowSeconds)
  switch (effective) {
    case 'revoked':
      return { labelKey: 'Revoked', variant: 'neutral' }
    case 'expired':
      return { labelKey: 'Expired', variant: 'warning' }
    default:
      return { labelKey: 'Active', variant: 'success' }
  }
}

export function getBlacklistScopeBadgeConfig(
  scope: ConversationBlacklistScope
): { labelKey: string; variant: StatusVariant } {
  switch (scope) {
    case 'global':
      return { labelKey: 'Global', variant: 'danger' }
    case 'token':
      return { labelKey: 'API Key', variant: 'purple' }
    default:
      return { labelKey: 'User', variant: 'info' }
  }
}

export function getBlacklistSourceBadgeConfig(
  source: ConversationBlacklistSource
): { labelKey: string; variant: StatusVariant } {
  switch (source) {
    case 'context_record':
      return { labelKey: 'Context Record', variant: 'purple' }
    case 'auto_request_filter':
      return { labelKey: 'Auto (Request Filter)', variant: 'danger' }
    case 'auto_upstream_cyber':
      return { labelKey: 'Upstream Cyber', variant: 'danger' }
    case 'auto_violation':
      return { labelKey: 'Auto Violation', variant: 'warning' }
    default:
      return { labelKey: 'Manual', variant: 'info' }
  }
}

export function getBlacklistMatchTypeBadgeConfig(
  matchType: ConversationBlacklistMatchType
): { labelKey: string; variant: StatusVariant } {
  switch (matchType) {
    case 'dual':
      return { labelKey: 'Dual', variant: 'indigo' }
    case 'fingerprint':
      return { labelKey: 'Fingerprint', variant: 'cyan' }
    default:
      return { labelKey: 'Exact Session', variant: 'blue' }
  }
}

export function getBlacklistMatchReasonBadgeConfig(reason: string): {
  labelKey: string
  variant: StatusVariant
} {
  switch (reason) {
    case 'source_record':
      return { labelKey: 'Source Record', variant: 'purple' }
    case 'source_request':
      return { labelKey: 'Source Request', variant: 'indigo' }
    case 'session':
      return { labelKey: 'Session Match', variant: 'blue' }
    case 'blacklist_hit':
      return { labelKey: 'Blocked Hit', variant: 'danger' }
    default:
      return { labelKey: reason, variant: 'neutral' }
  }
}

export function formatBlacklistUserDisplay(
  entry: Pick<ConversationBlacklist, 'user_id' | 'username'>
): string {
  if (entry.username) {
    return entry.user_id > 0
      ? `${entry.username} (#${entry.user_id})`
      : entry.username
  }
  return entry.user_id > 0 ? `#${entry.user_id}` : '-'
}

export function formatBlacklistTokenDisplay(
  entry: Pick<ConversationBlacklist, 'token_id' | 'token_name'>
): string {
  if (entry.token_name) {
    return entry.token_id > 0
      ? `${entry.token_name} (#${entry.token_id})`
      : entry.token_name
  }
  return entry.token_id > 0 ? `#${entry.token_id}` : '-'
}

export function getBlacklistContextCount(
  entry: Pick<ConversationBlacklist, 'context_count' | 'has_context'>
): number {
  const count = entry.context_count ?? 0
  if (count > 0) return count
  return entry.has_context ? 1 : 0
}

export function truncateIdentifier(value: string, maxLen = 18): string {
  if (!value) return '-'
  if (value.length <= maxLen) return value
  return `${value.slice(0, maxLen)}…`
}
