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
import { Link, useRouter } from '@tanstack/react-router'
import { ArrowUpRight, ChevronDown, WalletCards } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatCompactNumber, formatQuota } from '@/lib/format'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

// ============================================================================
// Profile Header Component
// ============================================================================

interface ProfileHeaderProps {
  profile: UserProfile | null
  loading: boolean
}

export function ProfileHeader(props: ProfileHeaderProps) {
  const { t } = useTranslation()
  const router = useRouter({ warn: false }) as object | undefined
  const [detailsOpen, setDetailsOpen] = useState(false)

  if (props.loading) {
    return (
      <Card
        data-card-hover='false'
        className='border-border bg-card gap-0 overflow-hidden rounded-[2px] border py-0'
      >
        <div className='border-border bg-muted/30 flex h-8 items-center justify-between border-b px-4'>
          <Skeleton className='h-3 w-32 rounded-[2px]' />
          <Skeleton className='h-4 w-16 rounded-[2px]' />
        </div>
        <CardContent className='grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-center'>
          <div className='flex items-center gap-4'>
            <Skeleton className='h-14 w-14 rounded-[2px] sm:h-16 sm:w-16' />
            <div className='space-y-2'>
              <Skeleton className='h-7 w-44 rounded-[2px]' />
              <Skeleton className='h-4 w-32 rounded-[2px]' />
            </div>
          </div>
          <Skeleton className='h-24 w-full rounded-[2px]' />
        </CardContent>
      </Card>
    )
  }

  if (!props.profile) return null

  const displayName = getDisplayName(props.profile)
  const avatarName = props.profile.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarFallbackStyle = getUserAvatarStyle(avatarName)
  const roleLabel = getRoleLabel(props.profile.role)

  const oauthBindings = [
    { key: 'github_id', label: 'GitHub', value: props.profile.github_id },
    { key: 'wechat_id', label: 'WeChat', value: props.profile.wechat_id },
    { key: 'discord_id', label: 'Discord', value: props.profile.discord_id },
    { key: 'oidc_id', label: 'OIDC', value: props.profile.oidc_id },
    { key: 'telegram_id', label: 'Telegram', value: props.profile.telegram_id },
    { key: 'linux_do_id', label: 'LinuxDO', value: props.profile.linux_do_id },
  ].filter((item) => Boolean(item.value))

  const topUpClassName = buttonVariants({
    size: 'sm',
    className:
      'rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]',
  })

  return (
    <Card
      data-card-hover='false'
      className='border-border bg-card gap-0 overflow-hidden rounded-[2px] border py-0'
    >
      {/* Top Dossier Window Bar */}
      <div className='border-border bg-muted/30 flex h-8 items-center justify-between gap-2 border-b px-4'>
        <div className='flex items-center gap-3'>
          <div className='flex items-center gap-1.5' aria-hidden='true'>
            <span className='bg-foreground/25 size-2 rounded-[1px]' />
            <span className='bg-foreground/45 size-2 rounded-[1px]' />
            <span className='size-2 rounded-[1px] bg-[var(--lyber-accent,#ffd700)]' />
          </div>
          <span className='text-muted-foreground font-mono text-[11px] font-medium tracking-[0.09em] uppercase'>
            ID // #{props.profile.id}
          </span>
        </div>

        <div className='flex items-center gap-2'>
          <StatusBadge
            label={roleLabel}
            variant='neutral'
            copyable={false}
            className='rounded-[2px] font-mono text-[10px] tracking-[0.08em] uppercase'
          />
          {props.profile.group && (
            <span className='border-border bg-background text-muted-foreground hidden rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] uppercase sm:inline-flex'>
              {props.profile.group}
            </span>
          )}
        </div>
      </div>

      {/* Main Dossier Content */}
      <CardContent className='grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] lg:items-center'>
        {/* Identity Block */}
        <div className='flex min-w-0 flex-wrap items-center justify-between gap-4'>
          <div className='flex min-w-0 items-center gap-3.5 sm:gap-4'>
            <Avatar className='border-border h-14 w-14 shrink-0 rounded-[2px] border text-base sm:h-16 sm:w-16 sm:text-lg'>
              <AvatarFallback
                className='rounded-[2px] font-mono font-bold text-white'
                style={avatarFallbackStyle}
              >
                {avatarFallback}
              </AvatarFallback>
            </Avatar>

            <div className='min-w-0 space-y-1'>
              <h2 className='font-display truncate text-xl font-bold tracking-[-0.02em] sm:text-2xl'>
                {displayName}
              </h2>
              <div className='text-muted-foreground flex flex-wrap items-center gap-2 font-mono text-xs'>
                <span className='truncate'>@{props.profile.username}</span>
                {props.profile.group && (
                  <span className='border-border bg-muted/40 rounded-[2px] border px-1.5 py-0.5 text-[10px] tracking-[0.08em] uppercase sm:hidden'>
                    {props.profile.group}
                  </span>
                )}
              </div>
            </div>
          </div>

          {router ? (
            <Link to='/wallet' className={topUpClassName}>
              {t('Top Up')}
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Link>
          ) : (
            <a href='/wallet' className={topUpClassName}>
              {t('Top Up')}
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </a>
          )}
        </div>

        {/* Primary Balance Electric Gold KPI Block */}
        <div className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] p-4 text-[#0b0b0a]'>
          <div className='flex items-start justify-between gap-3'>
            <div className='min-w-0'>
              <div className='font-mono text-[11px] font-semibold tracking-[0.09em] text-[#0b0b0a]/75 uppercase'>
                {t('Current Balance')}
              </div>
              <div className='font-display mt-1.5 truncate text-2xl font-extrabold tracking-[-0.03em] tabular-nums sm:text-3xl'>
                {formatQuota(props.profile.quota)}
              </div>
            </div>
            <div
              className='flex size-8 shrink-0 items-center justify-center rounded-[2px] bg-[#0b0b0a] text-[#ffd700]'
              aria-hidden='true'
            >
              <WalletCards className='size-4' />
            </div>
          </div>
        </div>
      </CardContent>

      {/* Collapsible Account Details Row */}
      <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
        <div className='border-border border-t'>
          <CollapsibleTrigger
            render={
              <button
                type='button'
                className='text-muted-foreground hover:text-foreground hover:bg-muted/40 flex h-9 w-full items-center justify-between px-4 font-mono text-[11px] font-medium tracking-[0.09em] uppercase transition-colors outline-none'
              />
            }
          >
            <span>{t('Details')}</span>
            <ChevronDown className='size-3.5 transition-transform duration-150 [[data-panel-open]>&]:rotate-180' />
          </CollapsibleTrigger>
        </div>

        <CollapsibleContent>
          <div className='border-border divide-border divide-y border-t font-mono text-xs'>
            <div className='grid grid-cols-1 divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
              <div className='flex items-center justify-between gap-2 px-4 py-2.5 sm:block'>
                <div className='text-muted-foreground text-[10px] tracking-[0.09em] uppercase'>
                  {t('Historical Consumption')}
                </div>
                <div className='text-foreground font-semibold tabular-nums sm:mt-1'>
                  {formatQuota(props.profile.used_quota)}
                </div>
              </div>
              <div className='flex items-center justify-between gap-2 px-4 py-2.5 sm:block'>
                <div className='text-muted-foreground text-[10px] tracking-[0.09em] uppercase'>
                  {t('Total Requests')}
                </div>
                <div className='text-foreground font-semibold tabular-nums sm:mt-1'>
                  {formatCompactNumber(props.profile.request_count)}
                </div>
              </div>
              <div className='flex items-center justify-between gap-2 px-4 py-2.5 sm:block'>
                <div className='text-muted-foreground text-[10px] tracking-[0.09em] uppercase'>
                  {t('Email')}
                </div>
                <div className='text-foreground truncate font-medium sm:mt-1'>
                  {props.profile.email || '—'}
                </div>
              </div>
            </div>

            {oauthBindings.length > 0 && (
              <div className='flex flex-wrap items-center gap-2 px-4 py-2.5'>
                <span className='text-muted-foreground text-[10px] tracking-[0.09em] uppercase'>
                  {t('Account Bindings')}:
                </span>
                {oauthBindings.map((binding) => (
                  <span
                    key={binding.key}
                    className='border-border bg-muted/40 text-foreground inline-flex items-center rounded-[2px] border px-2 py-0.5 text-[11px]'
                  >
                    {binding.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
