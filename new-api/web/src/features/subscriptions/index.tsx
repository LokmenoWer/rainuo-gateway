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
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { AdminUserSubscriptionsTab } from './components/admin-user-subscriptions-tab'
import { SubscriptionsDialogs } from './components/subscriptions-dialogs'
import { SubscriptionsPrimaryButtons } from './components/subscriptions-primary-buttons'
import {
  SubscriptionsProvider,
  useSubscriptions,
} from './components/subscriptions-provider'
import { SubscriptionsTable } from './components/subscriptions-table'

type SubscriptionsProps = {
  activeTab: 'plans' | 'user-subscriptions'
  routeGroupId?: string
  onTabChange: (tab: 'plans' | 'user-subscriptions') => void
}

function SubscriptionsContent({
  activeTab,
  routeGroupId,
  onTabChange,
}: SubscriptionsProps) {
  const { t } = useTranslation()
  const { complianceConfirmed } = useSubscriptions()

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>
          {t('Subscription Management')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <div className='flex items-center gap-2'>
            <Alert variant='default' className='hidden px-3 py-2 sm:flex'>
              <Info className='h-4 w-4' />
              <AlertDescription className='text-xs'>
                {t(
                  'Stripe/Creem requires creating products on the third-party platform and entering the ID'
                )}
              </AlertDescription>
            </Alert>
            {activeTab === 'plans' ? <SubscriptionsPrimaryButtons /> : null}
          </div>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex h-full min-h-0 flex-col gap-4'>
            {!complianceConfirmed ? (
              <Alert variant='destructive' className='shrink-0'>
                <AlertDescription>
                  {t(
                    'Subscription plan creation and changes are locked until the administrator confirms compliance terms in Payment Gateway settings.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}
            <Tabs
              value={activeTab}
              onValueChange={(val) =>
                onTabChange(
                  val === 'user-subscriptions' ? 'user-subscriptions' : 'plans'
                )
              }
              className='flex min-h-0 flex-1 flex-col gap-3'
            >
              <TabsList className='w-fit shrink-0'>
                <TabsTrigger value='plans'>
                  {t('Subscription Plans')}
                </TabsTrigger>
                <TabsTrigger value='user-subscriptions'>
                  {t('User Subscriptions')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value='plans' className='min-h-0 flex-1'>
                <SubscriptionsTable />
              </TabsContent>
              <TabsContent
                value='user-subscriptions'
                className='min-h-0 min-w-0 flex-1 overflow-y-auto'
              >
                <AdminUserSubscriptionsTab
                  key={routeGroupId ?? ''}
                  routeGroupId={routeGroupId}
                />
              </TabsContent>
            </Tabs>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <SubscriptionsDialogs />
    </>
  )
}

export function Subscriptions(props: SubscriptionsProps) {
  return (
    <SubscriptionsProvider>
      <SubscriptionsContent {...props} />
    </SubscriptionsProvider>
  )
}
