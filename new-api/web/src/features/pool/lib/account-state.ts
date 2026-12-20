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
  PoolAccount,
  PoolAccountModel,
  PoolChannel,
  PoolChannelSettings,
} from '../types'

export type PoolAccountState = {
  /** i18n key */
  labelKey: string
  variant: StatusVariant
  /** When the account becomes schedulable again, if Sub2API reports it. */
  until: string | null
}

function isFuture(value: string | null, now: number): value is string {
  return value != null && new Date(value).getTime() > now
}

/**
 * Collapses Sub2API's account flags into the one state an operator acts on.
 * A hard error outranks a manual pause, which outranks temporary cooldowns.
 */
export function getPoolAccountState(
  account: PoolAccount,
  now: number
): PoolAccountState {
  if (account.status !== 'active') {
    return { labelKey: 'Error', variant: 'danger', until: null }
  }
  if (!account.schedulable) {
    return { labelKey: 'Paused', variant: 'neutral', until: null }
  }
  if (isFuture(account.rate_limit_reset_at, now)) {
    return {
      labelKey: 'Rate limited',
      variant: 'warning',
      until: account.rate_limit_reset_at,
    }
  }
  if (isFuture(account.overload_until, now)) {
    return {
      labelKey: 'Overloaded',
      variant: 'warning',
      until: account.overload_until,
    }
  }
  if (isFuture(account.temp_unschedulable_until, now)) {
    return {
      labelKey: 'Cooling down',
      variant: 'warning',
      until: account.temp_unschedulable_until,
    }
  }
  return { labelKey: 'Available', variant: 'success', until: null }
}

export function formatDurationCompact(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m'
  const totalMinutes = Math.max(1, Math.round(seconds / 60))
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const mins = totalMinutes % 60
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  }
  return `${mins}m`
}

/**
 * The channel fields that differ from the pool channel settings. Sticky
 * session headers are forwarded by the Sub2API adaptor by default, so custom
 * header_override rules are only surfaced as warnings and never overwritten.
 */
export function getPoolChannelFixes(
  channel: PoolChannel,
  recommended: PoolChannelSettings
): Partial<PoolChannelSettings> {
  const fixes: Partial<PoolChannelSettings> = {}
  if (channel.priority <= 0) {
    fixes.priority = recommended.priority
  }
  if (channel.auto_ban) {
    fixes.auto_ban = recommended.auto_ban
  }
  return fixes
}

function isLikelyNonTextModel(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase()
  return (
    lower.startsWith('gpt-image-') ||
    lower.startsWith('grok-imagine') ||
    lower.startsWith('grok-video') ||
    (lower.startsWith('gemini-') && lower.includes('image'))
  )
}

/**
 * Picks a sensible default model ID when opening the pool account test modal:
 * skip image/video-generation models when text models are available, and
 * prefer a Sonnet model on Anthropic/Antigravity accounts.
 */
export function pickDefaultPoolTestModel(
  models: readonly PoolAccountModel[],
  platform?: string
): string {
  const nonEmpty = models.filter((m) => m.id.trim() !== '')
  if (nonEmpty.length === 0) return ''

  const textModels = nonEmpty.filter((m) => !isLikelyNonTextModel(m.id))
  const candidates = textModels.length > 0 ? textModels : nonEmpty

  const normPlatform = (platform ?? '').toLowerCase()
  if (
    normPlatform === 'anthropic' ||
    normPlatform === 'antigravity' ||
    candidates[0].id.toLowerCase().startsWith('claude-')
  ) {
    const sonnet = candidates.find((m) => m.id.toLowerCase().includes('sonnet'))
    if (sonnet) return sonnet.id
  }
  return candidates[0].id
}
