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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/components/language-switcher'
import { RainuoMark } from '@/components/layout/components/rainuo-mark'
import { ThemeSwitch } from '@/components/theme-switch'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'
import { DEFAULT_SYSTEM_NAME } from '@/lib/constants'

type AuthLayoutProps = {
  children: React.ReactNode
}

export function AuthLayout(props: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()

  const rawName = systemName?.trim()
  const displayName =
    rawName && rawName !== 'New API' ? rawName : DEFAULT_SYSTEM_NAME

  return (
    <div className='bg-background flex min-h-svh flex-col'>
      {/* Minimal Top Bar */}
      <header className='border-border bg-background flex h-14 items-center justify-between border-b px-4 sm:px-6'>
        <Link
          to='/'
          className='text-foreground flex items-center gap-2.5 transition-opacity hover:opacity-80'
        >
          <div className='border-border bg-card relative size-7 shrink-0 overflow-hidden rounded-[2px] border p-0.5'>
            {loading ? (
              <Skeleton className='size-full rounded-[2px]' />
            ) : (
              <RainuoMark src={logo} alt={t('Logo')} />
            )}
          </div>
          {loading ? (
            <Skeleton className='h-5 w-20' />
          ) : (
            <span className='font-display text-sm font-extrabold tracking-[-0.03em] uppercase'>
              {displayName}
            </span>
          )}
        </Link>

        <div className='flex items-center gap-1'>
          <LanguageSwitcher />
          <ThemeSwitch />
        </div>
      </header>

      {/* Architectural Dot-Grid Backdrop + Framed Window Card */}
      <main className='lyber-dot-grid flex flex-1 items-center justify-center px-4 py-10'>
        <div className='border-border bg-card w-full max-w-[420px] overflow-hidden rounded-[2px] border'>
          <div className='border-border bg-muted/30 flex h-9 items-center justify-between gap-3 border-b px-4'>
            <div className='flex items-center gap-1.5' aria-hidden='true'>
              <span className='bg-foreground/25 size-2 rounded-[1px]' />
              <span className='bg-foreground/25 size-2 rounded-[1px]' />
              <span className='size-2 rounded-[1px] bg-[#ffd700]' />
            </div>
            <span className='text-muted-foreground truncate font-mono text-[10px] font-semibold tracking-[0.12em] uppercase'>
              {t('rainuo.auth.eyebrow', 'RAINUO UNIFIED AI GATEWAY')}
            </span>
          </div>

          <div className='p-6 sm:p-7 [&_input]:rounded-[2px] [&_label[data-slot=form-label]]:font-mono [&_label[data-slot=form-label]]:text-[11px] [&_label[data-slot=form-label]]:tracking-[0.08em] [&_label[data-slot=form-label]]:uppercase [&>*]:rounded-none [&>*]:border-0 [&>*]:bg-transparent [&>*]:p-0 [&>*]:shadow-none [&>*]:backdrop-blur-none'>
            {props.children}
          </div>
        </div>
      </main>
    </div>
  )
}
