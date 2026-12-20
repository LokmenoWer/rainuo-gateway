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
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuota } from '@/lib/format'

import type { UserSubscriptionWindow } from '../types'

type WindowProgressListProps = {
  amountTotal: number
  amountUsed: number
  scopeType?: string
  routeGroups?: string[]
  allowedModels?: string[]
  exhaustedPolicy?: string
  windows?: UserSubscriptionWindow[]
  compact?: boolean
}

export function WindowProgressList(props: WindowProgressListProps) {
  const { t, i18n } = useTranslation()
  const intlLocale = toIntlLocale(i18n.language)

  const formatResetAt = (ts: number) => {
    if (!ts || ts <= 0) return t('Starts on first use')
    return new Intl.DateTimeFormat(intlLocale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts * 1000))
  }

  const cyclePercent =
    props.amountTotal > 0
      ? Math.min(100, Math.round((props.amountUsed / props.amountTotal) * 100))
      : 0

  const routeGroups = props.routeGroups ?? []
  const allowedModels = props.allowedModels ?? []
  const windows = props.windows ?? []

  let policyLabel: string | null = null
  if (props.exhaustedPolicy === 'block') {
    policyLabel = t('Hard Limit')
  } else if (props.exhaustedPolicy === 'fallback_subscription_only') {
    policyLabel = t('Sub Fallback')
  }

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex flex-wrap items-center gap-1'>
        {props.scopeType === 'route_groups' && routeGroups.length > 0 ? (
          routeGroups.map((rg) => <GroupBadge key={rg} group={rg} />)
        ) : (
          <Badge variant='secondary' className='text-xs'>
            {t('All Authorized Routes')}
          </Badge>
        )}
        {allowedModels.length > 0 ? (
          <Badge variant='outline' className='text-xs'>
            {allowedModels.length <= 2
              ? allowedModels.join(', ')
              : t('{{count}} models', { count: allowedModels.length })}
          </Badge>
        ) : (
          <Badge variant='outline' className='text-xs'>
            {t('All Models')}
          </Badge>
        )}
        {policyLabel ? (
          <Badge variant='outline' className='text-xs'>
            {policyLabel}
          </Badge>
        ) : null}
      </div>

      {props.amountTotal > 0 ? (
        <div className='flex flex-col gap-1'>
          <div className='flex items-center justify-between text-xs'>
            <span className='text-muted-foreground'>{t('Cycle Total')}</span>
            <span className='font-medium tabular-nums'>
              {formatQuota(props.amountUsed)} / {formatQuota(props.amountTotal)}
            </span>
          </div>
          <Progress value={cyclePercent} className='h-1.5' />
        </div>
      ) : (
        <div className='text-muted-foreground text-xs'>
          {t('Cycle Total')}: {t('Unlimited')}
        </div>
      )}

      {windows.map((win) => {
        const limit = Number(win.quota_limit || 0)
        const used = Number(win.quota_used || 0)
        const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
        return (
          <div key={win.window_key} className='flex flex-col gap-1'>
            <div className='flex items-center justify-between gap-2 text-xs'>
              <span className='truncate font-medium'>
                {win.label || win.window_key}
              </span>
              <span className='text-muted-foreground shrink-0 tabular-nums'>
                {limit > 0
                  ? `${formatQuota(used)} / ${formatQuota(limit)}`
                  : t('Unlimited')}
                {!props.compact ? ` · ${formatResetAt(win.window_reset_at)}` : ''}
              </span>
            </div>
            {limit > 0 ? <Progress value={pct} className='h-1.5' /> : null}
          </div>
        )
      })}
    </div>
  )
}
