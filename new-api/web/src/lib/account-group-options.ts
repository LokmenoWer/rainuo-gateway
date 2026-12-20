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
import type { TFunction } from 'i18next'

import type { UserEntitlementPayload } from '@/features/groups/types'
import type { GroupAccessInfo, GroupAccessSource } from '@/lib/api'
import { translateServerText } from '@/lib/server-error-message'

const sourceLabels: Record<GroupAccessSource, string> = {
  root: 'Root',
  grant: 'Individual grant',
  subscription: 'Subscription',
  membership: 'User group',
  public: 'Public group',
  rule: 'Group rule',
}

export function groupAccessLabel(t: TFunction, source?: GroupAccessSource) {
  return source ? t(sourceLabels[source]) : ''
}

export function formatEntitlementSources(
  t: TFunction,
  sources?: string[]
): string {
  if (!sources || sources.length === 0) return ''
  return sources
    .map((source) => {
      if (source in sourceLabels) {
        return t(sourceLabels[source as GroupAccessSource])
      }
      if (source === 'user_group') return t('User group')
      return source
    })
    .join(', ')
}

export function accountGroupOption(
  t: TFunction,
  id: string,
  info: GroupAccessInfo
): AccountGroupOption & { ratio: GroupAccessInfo['ratio'] } {
  const label = info.name || id
  const desc =
    info.desc && info.desc !== id ? translateServerText(t, info.desc) : ''
  return {
    value: id,
    label,
    desc: [
      label !== id && id,
      groupAccessLabel(t, info.source),
      desc,
      info.archived && t('Archived'),
    ]
      .filter(Boolean)
      .join(' · '),
    ratio: info.ratio,
    archived: info.archived,
  }
}

export function entitlementToGroupOptions(
  t: TFunction,
  entitlement: UserEntitlementPayload,
  locale?: string,
  options?: { includeSmartDefault?: boolean }
): AccountGroupOption[] {
  const result: AccountGroupOption[] = []

  if (options?.includeSmartDefault) {
    result.push({
      value: '',
      label: t('Smart Default'),
      desc: t('Follows default route ({{route}})', {
        route: entitlement.default_route_group_id || 'default',
      }),
    })
  }

  if (entitlement.allow_auto_route) {
    result.push({
      value: 'auto',
      label: 'auto',
      desc: entitlement.auto_description
        ? translateServerText(t, entitlement.auto_description)
        : t('Automatic routing'),
      ratio: 'auto',
    })
  }

  for (const route of entitlement.ordered_routes || []) {
    const label = route.display_name || route.route_group_id
    const desc =
      route.description && route.description !== route.route_group_id
        ? translateServerText(t, route.description)
        : ''
    const expiryLabel =
      route.grant_expires_at && route.grant_expires_at > 0
        ? t('Expires {{date}}', {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: 'short',
              timeStyle: 'short',
            }).format(new Date(route.grant_expires_at * 1000)),
          })
        : ''
    const isArchived = route.status === 'archived'
    result.push({
      value: route.route_group_id,
      label,
      desc: [
        label !== route.route_group_id && route.route_group_id,
        formatEntitlementSources(t, route.sources),
        desc,
        expiryLabel,
        isArchived && t('Archived'),
      ]
        .filter(Boolean)
        .join(' · '),
      ratio: route.effective_ratio ?? 1,
      archived: isArchived,
    })
  }

  return result
}

export type AccountGroupOption = {
  value: string
  label: string
  desc?: string
  ratio?: number | string
  archived?: boolean
  unavailable?: boolean
}
