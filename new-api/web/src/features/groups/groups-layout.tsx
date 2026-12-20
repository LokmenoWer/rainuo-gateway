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
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { cn } from '@/lib/utils'

type GroupsTabKey = 'routes' | 'users' | 'settings'

type GroupsLayoutProps = {
  activeTab: GroupsTabKey
  actions?: ReactNode
  children: ReactNode
}

export function GroupsLayout(props: GroupsLayoutProps) {
  const { t } = useTranslation()

  const tabs: Array<{ key: GroupsTabKey; to: string; label: string }> = [
    { key: 'routes', to: '/groups/routes', label: t('Route Groups') },
    { key: 'users', to: '/groups/users', label: t('User Groups') },
    { key: 'settings', to: '/groups/settings', label: t('Routing Settings') },
  ]

  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>
        <div>
          <div>{t('Group Management')}</div>
          <p className='text-muted-foreground mt-1 text-sm font-normal'>
            {t(
              'Manage channel route pools, user permission tiers, direct access grants, and automatic failover routing in one place.'
            )}
          </p>
        </div>
      </SectionPageLayout.Title>
      {props.actions ? (
        <SectionPageLayout.Actions>{props.actions}</SectionPageLayout.Actions>
      ) : null}
      <SectionPageLayout.Content>
        <div className='flex h-full min-h-0 flex-col gap-4'>
          <nav
            aria-label={t('Group Management')}
            className='border-border/70 flex flex-wrap gap-1 border-b pb-2'
          >
            {tabs.map((tab) => {
              const active = props.activeTab === tab.key
              return (
                <Link
                  key={tab.key}
                  to={tab.to}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {tab.label}
                </Link>
              )
            })}
          </nav>
          <div className='min-h-0 flex-1 overflow-y-auto'>{props.children}</div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
