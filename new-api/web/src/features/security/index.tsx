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
import { Link2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { useProfile } from '@/features/profile/hooks/use-profile'

import { AccessTokensCard } from './components/access-tokens-card'
import { AccountActionCard } from './components/account-action-card'
import { AccountBindings } from './components/account-bindings'
import { LoginSessionsCard } from './components/login-sessions-card'
import { PasskeyCard } from './components/passkey-card'
import { PrivacyCard } from './components/privacy-card'
import { TwoFACard } from './components/two-fa-card'

export function Security() {
  const { t } = useTranslation()
  const { profile, loading, refreshProfile, fetchProfile } = useProfile()

  let content: ReactNode
  if (loading) {
    content = (
      <div role='status' aria-label={t('Loading...')} className='space-y-4'>
        <Skeleton className='h-28 w-full' />
        <Skeleton className='h-52 w-full' />
        <Skeleton className='h-52 w-full' />
      </div>
    )
  } else if (!profile) {
    content = (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('Failed to load profile')}</EmptyTitle>
          <EmptyDescription>
            {t('Refresh the list and try again.')}
          </EmptyDescription>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => void fetchProfile()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else {
    content = (
      <div className='grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.46fr)] xl:items-start'>
        <div className='min-w-0 space-y-5 sm:space-y-6'>
          <section
            aria-labelledby='security-authentication'
            className='space-y-3'
          >
            <div className='border-border flex items-center gap-2 border-b pb-2'>
              <span
                aria-hidden='true'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] text-[#b88900] dark:text-[#ffd700]'
              >
                [01]
              </span>
              <h3
                id='security-authentication'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] uppercase'
              >
                {t('Login & Authentication')}
              </h3>
            </div>
            <AccountActionCard
              action='password'
              username={profile.username}
              hasPassword={profile.has_password}
              onUpdate={refreshProfile}
            />
            <TitledCard
              title={
                <span className='inline-flex items-center gap-1.5'>
                  <span>{t('Account Bindings')}</span>
                  <DocsLink section='account-security' />
                </span>
              }
              icon={<Link2 className='size-4' />}
              className='border-border rounded-[2px]'
              headerClassName='border-border px-3 py-2.5 !pb-2.5 sm:px-4 sm:py-2.5 sm:!pb-2.5'
              contentClassName='p-3 sm:p-3'
              titleClassName='font-mono text-xs font-semibold uppercase tracking-[0.08em] sm:text-xs'
              iconClassName='size-7 rounded-[2px] sm:size-7'
              disableHoverEffect
            >
              <AccountBindings profile={profile} onUpdate={refreshProfile} />
            </TitledCard>
          </section>
          <section aria-labelledby='security-access' className='space-y-4'>
            <div className='border-border flex items-center gap-2 border-b pb-2'>
              <span
                aria-hidden='true'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] text-[#b88900] dark:text-[#ffd700]'
              >
                [02]
              </span>
              <h3
                id='security-access'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] uppercase'
              >
                {t('Sessions & Access')}
              </h3>
            </div>
            <LoginSessionsCard />
            <AccessTokensCard />
          </section>
          <section aria-labelledby='security-account' className='space-y-4'>
            <div className='border-destructive/40 flex items-center gap-2 border-b pb-2'>
              <span
                aria-hidden='true'
                className='text-destructive font-mono text-[11px] font-semibold tracking-[0.12em]'
              >
                [03]
              </span>
              <h3
                id='security-account'
                className='text-destructive font-mono text-[11px] font-semibold tracking-[0.12em] uppercase'
              >
                {t('Account Actions')}
              </h3>
            </div>
            <AccountActionCard action='delete' username={profile.username} />
          </section>
        </div>
        <aside
          aria-labelledby='security-verification'
          className='min-w-0 space-y-5 sm:space-y-6 xl:sticky xl:top-0'
        >
          <div className='space-y-3'>
            <div className='border-border flex items-center gap-2 border-b pb-2'>
              <span
                aria-hidden='true'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] text-[#b88900] dark:text-[#ffd700]'
              >
                [04]
              </span>
              <h3
                id='security-verification'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] uppercase'
              >
                {t('Security verification')}
              </h3>
            </div>
            <PasskeyCard loading={loading} />
            <TwoFACard loading={loading} />
          </div>
          <section aria-labelledby='security-privacy' className='space-y-4'>
            <div className='border-border flex items-center gap-2 border-b pb-2'>
              <span
                aria-hidden='true'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] text-[#b88900] dark:text-[#ffd700]'
              >
                [05]
              </span>
              <h3
                id='security-privacy'
                className='font-mono text-[11px] font-semibold tracking-[0.12em] uppercase'
              >
                {t('Privacy')}
              </h3>
            </div>
            <PrivacyCard profile={profile} onUpdate={refreshProfile} />
          </section>
        </aside>
      </div>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='font-display font-bold tracking-[-0.03em]'>
          {t('Security & Access')}
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto w-full max-w-7xl'>{content}</div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
