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
import { useRouter } from '@tanstack/react-router'
import { ArrowUpRight, Share2 } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { DocsLink } from '@/components/docs-link'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore, type SelfAgentSummary } from '@/stores/auth-store'

import type { UserWalletData } from '../types'

type AffiliateRewardsUser = UserWalletData & {
  agent?: SelfAgentSummary | null
}

interface AffiliateRewardsCardProps {
  user: AffiliateRewardsUser | null
  affiliateLink: string
  onTransfer: () => void
  complianceConfirmed?: boolean
  loading?: boolean
}

export function AffiliateRewardsCard(props: AffiliateRewardsCardProps) {
  const { t } = useTranslation()
  const authUser = useAuthStore((state) => state.auth.user)
  const router = useRouter({ warn: false }) as
    | { navigate?: (options: { to: string }) => Promise<void> }
    | undefined
  const complianceConfirmed = props.complianceConfirmed ?? true

  if (props.loading) {
    return (
      <Card
        data-card-hover='false'
        className='border-border bg-card rounded-[2px] py-0'
      >
        <CardContent className='grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(180px,0.75fr)_minmax(180px,0.7fr)_minmax(280px,1fr)] lg:items-center'>
          <div>
            <Skeleton className='h-5 w-32 rounded-[2px]' />
          </div>
          <Skeleton className='h-14 rounded-[2px]' />
          <Skeleton className='h-10 rounded-[2px]' />
        </CardContent>
      </Card>
    )
  }

  const hasRewards = (props.user?.aff_quota ?? 0) > 0
  const agentSummary = props.user?.agent ?? authUser?.agent ?? null
  const isAgent = Boolean(agentSummary?.is_agent)
  const isEnterprise = isAgent && agentSummary?.agent_type === 'enterprise'
  const enterpriseSeats = agentSummary?.enterprise_seats ?? 0
  const hasAgentPortalAccess = isAgent || enterpriseSeats > 0

  const handleOpenCenter = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      router?.navigate &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0
    ) {
      event.preventDefault()
      void router.navigate({ to: '/affiliate' })
    }
  }

  return (
    <Card
      data-card-hover='false'
      className='border-border bg-card rounded-[2px] py-0'
    >
      <CardContent className='grid gap-3 p-4 sm:gap-4 sm:p-5 lg:grid-cols-[minmax(200px,0.8fr)_minmax(180px,0.7fr)_minmax(300px,1.1fr)] lg:items-center'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <IconBadge tone='chart-3' className='rounded-[2px]'>
            <Share2 />
          </IconBadge>
          <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
            <h3 className='truncate font-mono text-xs font-semibold tracking-[0.09em] uppercase sm:text-sm'>
              {t('Referral Program')}
            </h3>
            {isAgent && agentSummary ? (
              <>
                <span className='border-border bg-muted/60 text-foreground inline-flex shrink-0 items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] uppercase'>
                  {isEnterprise ? t('Enterprise Partner') : t('Personal Agent')}
                </span>
                {agentSummary.agent_tier > 0 ? (
                  <span className='inline-flex shrink-0 items-center rounded-[2px] bg-[#0b0b0a] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'>
                    {t('Tier {{tier}} Agent', {
                      tier: agentSummary.agent_tier,
                    })}
                  </span>
                ) : null}
              </>
            ) : null}
            {!isAgent && enterpriseSeats > 0 ? (
              <span className='border-border bg-muted/60 text-foreground inline-flex shrink-0 items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] uppercase'>
                {t('Enterprise Partner')}
              </span>
            ) : null}
            <DocsLink section='wallet' />
          </div>
        </div>

        <div className='border-border divide-border grid grid-cols-3 divide-x rounded-[2px] border text-center'>
          {[
            [t('Pending'), formatQuota(props.user?.aff_quota ?? 0)],
            [
              t('Total Earned'),
              formatQuota(props.user?.aff_history_quota ?? 0),
            ],
            [t('Invites'), String(props.user?.aff_count ?? 0)],
          ].map(([label, value]) => (
            <div key={label} className='min-w-0 px-2 py-2'>
              <div className='text-muted-foreground truncate font-mono text-[10px] font-semibold tracking-[0.09em] uppercase'>
                {label}
              </div>
              <div className='font-display mt-0.5 truncate text-sm font-bold tabular-nums'>
                {value}
              </div>
            </div>
          ))}
        </div>

        <div className='flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap'>
          <Input
            value={props.affiliateLink}
            readOnly
            className='border-border bg-muted/30 h-9 min-w-0 flex-1 rounded-[2px] font-mono text-xs'
          />
          <CopyButton
            value={props.affiliateLink}
            variant='outline'
            className='bg-background border-border size-9 shrink-0 rounded-[2px]'
            iconClassName='size-4'
            tooltip={t('Copy referral link')}
            aria-label={t('Copy referral link')}
          />
          {hasRewards && (
            <Button
              type='button'
              onClick={props.onTransfer}
              disabled={!complianceConfirmed}
              className='h-9 shrink-0 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] px-3 font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              size='sm'
            >
              {t('Transfer to Balance')}
            </Button>
          )}
          <a
            href='/affiliate'
            onClick={handleOpenCenter}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'h-9 shrink-0 gap-1 rounded-[2px] px-3 font-mono text-xs tracking-[0.05em] uppercase'
            )}
          >
            <span>
              {hasAgentPortalAccess ? t('Agent Center') : t('Referral Center')}
            </span>
            <ArrowUpRight className='size-3.5' aria-hidden='true' />
          </a>
        </div>
        {!complianceConfirmed ? (
          <p className='text-muted-foreground text-xs lg:col-span-3'>
            {t(
              'Referral reward transfer is disabled until the administrator confirms compliance terms.'
            )}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
