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
import { Activity, BarChart3, WalletCards } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'

import type { UserWalletData } from '../types'

interface WalletStatsCardProps {
  user: UserWalletData | null
  loading?: boolean
}

export function WalletStatsCard(props: WalletStatsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (props.loading) {
    return (
      <div className='grid grid-cols-1 gap-4 md:grid-cols-3'>
        {['balance', 'usage', 'requests'].map((key) => (
          <div
            key={key}
            className='border-border bg-card min-w-0 rounded-[2px] border p-5'
          >
            <Skeleton className='h-3.5 w-28 rounded-[2px]' />
            <Skeleton className='mt-3 h-8 w-36 rounded-[2px]' />
          </div>
        ))}
      </div>
    )
  }

  const secondaryStats = [
    {
      index: '[02]',
      label: t('Historical Consumption'),
      value: formatQuota(props.user?.used_quota ?? 0),
      icon: BarChart3,
    },
    {
      index: '[03]',
      label: t('Total Requests'),
      value: formatNumber(props.user?.request_count ?? 0, locale),
      icon: Activity,
    },
  ]

  return (
    <div className='grid grid-cols-1 gap-4 md:grid-cols-3'>
      {/* [01] Signature Electric Gold Balance KPI Card */}
      <div className='min-w-0 rounded-[2px] border border-[#0b0b0a]/25 bg-[var(--lyber-accent,#ffd700)] p-5 text-[#0b0b0a]'>
        <div className='flex items-start justify-between gap-3'>
          <div className='min-w-0 space-y-1'>
            <div className='flex items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] text-[#0b0b0a]/75 uppercase'>
              <span>[01]</span>
              <span className='truncate'>{t('Current Balance')}</span>
            </div>
          </div>
          <div
            className='flex size-8 shrink-0 items-center justify-center rounded-[2px] bg-[#0b0b0a] text-[#ffd700]'
            aria-hidden='true'
          >
            <WalletCards className='size-4' />
          </div>
        </div>

        <div className='font-display mt-3 text-3xl font-extrabold tracking-[-0.03em] break-all tabular-nums'>
          {formatQuota(props.user?.quota ?? 0)}
        </div>
      </div>

      {/* [02] & [03] Architectural KPI Cards */}
      {secondaryStats.map((item) => (
        <div
          key={item.index}
          className='border-border bg-card min-w-0 rounded-[2px] border p-5'
        >
          <div className='flex items-start justify-between gap-3'>
            <div className='text-muted-foreground flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
              <span>{item.index}</span>
              <span className='truncate'>{item.label}</span>
            </div>
            <div
              className='border-border bg-muted/50 text-foreground flex size-8 shrink-0 items-center justify-center rounded-[2px] border'
              aria-hidden='true'
            >
              <item.icon className='size-4' />
            </div>
          </div>

          <div className='font-display text-foreground mt-3 text-2xl font-bold tracking-[-0.02em] break-all tabular-nums'>
            {item.value}
          </div>
        </div>
      ))}
    </div>
  )
}
