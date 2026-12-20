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
import { Layers, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { GroupBadge, GroupMultiplierBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { useUserEntitlementQuery } from '@/features/groups/hooks'
import { toIntlLocale } from '@/i18n/languages'
import { formatEntitlementSources } from '@/lib/account-group-options'

interface AccountEntitlementCardProps {
  enabled: boolean
}

export function AccountEntitlementCard(props: AccountEntitlementCardProps) {
  const { t, i18n } = useTranslation()
  const intlLocale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { data: entitlement, isLoading } = useUserEntitlementQuery(
    props.enabled
  )

  if (!props.enabled) return null

  const formatExpiry = (ts?: number) => {
    if (!ts || ts <= 0) return ''
    return new Intl.DateTimeFormat(intlLocale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts * 1000))
  }

  let content: React.ReactNode
  if (isLoading) {
    content = (
      <div className='space-y-3'>
        <Skeleton className='h-12 w-full rounded-[2px]' />
        <Skeleton className='h-20 w-full rounded-[2px]' />
      </div>
    )
  } else if (!entitlement) {
    content = (
      <p className='text-muted-foreground text-xs'>
        {t('No entitlement information available.')}
      </p>
    )
  } else {
    content = (
      <div className='space-y-4'>
        <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
          <div className='border-border rounded-[2px] border p-2.5'>
            <div className='text-muted-foreground font-mono text-[11px] uppercase'>
              {t('User Group Tier')}
            </div>
            <div className='mt-1 flex items-center gap-1.5 font-medium'>
              <ShieldCheck className='text-primary h-3.5 w-3.5 shrink-0' />
              <span className='truncate text-sm'>
                {entitlement.user_group_name ||
                  entitlement.user_group_id ||
                  'default'}
              </span>
            </div>
          </div>
          <div className='border-border rounded-[2px] border p-2.5'>
            <div className='text-muted-foreground font-mono text-[11px] uppercase'>
              {t('Default Route')}
            </div>
            <div className='mt-1'>
              <GroupBadge
                group={entitlement.default_route_group_id || 'default'}
              />
            </div>
          </div>
          <div className='border-border rounded-[2px] border p-2.5'>
            <div className='text-muted-foreground font-mono text-[11px] uppercase'>
              {t('Topup Ratio')}
            </div>
            <div className='mt-1 font-mono text-sm font-semibold tabular-nums'>
              {entitlement.topup_ratio ?? 1}x
            </div>
          </div>
          <div className='border-border rounded-[2px] border p-2.5'>
            <div className='text-muted-foreground font-mono text-[11px] uppercase'>
              {t('Auto Routing')}
            </div>
            <div className='mt-1'>
              <StatusBadge
                label={
                  entitlement.allow_auto_route ? t('Enabled') : t('Disabled')
                }
                variant={entitlement.allow_auto_route ? 'success' : 'neutral'}
                copyable={false}
              />
            </div>
          </div>
        </div>

        <div className='space-y-2'>
          <div className='text-muted-foreground font-mono text-[11px] uppercase'>
            {t('Accessible Route Groups')} (
            {entitlement.ordered_routes?.length ?? 0})
          </div>
          {(entitlement.ordered_routes?.length ?? 0) === 0 ? (
            <p className='text-muted-foreground text-xs'>
              {t('No route groups currently authorized.')}
            </p>
          ) : (
            <div className='grid gap-2 sm:grid-cols-2'>
              {(entitlement.ordered_routes || []).map((route) => {
                const expiryText = formatExpiry(route.grant_expires_at)
                const sourceText = formatEntitlementSources(t, route.sources)
                return (
                  <div
                    key={route.route_group_id}
                    className='border-border flex items-start justify-between gap-2 rounded-[2px] border p-2.5 text-xs'
                  >
                    <div className='min-w-0 space-y-1'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <GroupBadge
                          group={route.route_group_id}
                          label={route.display_name || route.route_group_id}
                        />
                        {route.route_group_id ===
                        entitlement.default_route_group_id ? (
                          <Badge variant='secondary' className='text-[10px]'>
                            {t('Default')}
                          </Badge>
                        ) : null}
                      </div>
                      {sourceText ? (
                        <div className='text-muted-foreground text-[11px]'>
                          {t('Source')}: {sourceText}
                        </div>
                      ) : null}
                      {expiryText ? (
                        <div className='text-muted-foreground text-[11px]'>
                          {t('Expires {{date}}', { date: expiryText })}
                        </div>
                      ) : null}
                    </div>
                    <GroupMultiplierBadge
                      ratio={route.effective_ratio ?? 1}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <TitledCard
      title={t('Route & Tier Entitlements')}
      icon={<Layers className='h-4 w-4' />}
      iconTone='info'
      className='border-border rounded-[2px]'
      headerClassName='border-border'
      titleClassName='font-mono text-xs font-semibold uppercase tracking-[0.09em] sm:text-sm'
      disableHoverEffect
    >
      {content}
    </TitledCard>
  )
}
