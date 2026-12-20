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
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw, Server } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getPoolStatus } from './api'
import { PoolAccountsPanel } from './components/pool-accounts-panel'
import { PoolChannelsPanel } from './components/pool-channels-panel'
import { PoolMarginPanel } from './components/pool-margin-panel'

const POOL_POLL_INTERVAL_MS = 30_000

export function Pool() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<'overview' | 'margin'>('overview')
  const statusQuery = useQuery({
    queryKey: ['pool', 'status'],
    queryFn: async () => {
      const res = await getPoolStatus()
      if (!res.success || res.data == null) {
        throw createServerError(res, t('We could not load the account pool.'))
      }
      return res.data
    },
    retry: false,
    refetchInterval: activeTab === 'overview' ? POOL_POLL_INTERVAL_MS : false,
  })
  const status = statusQuery.data

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='inline-flex min-w-0 items-center gap-2'>
          <span className='truncate'>{t('Account Pool')}</span>
          <Badge variant='outline' className='shrink-0'>
            Root
          </Badge>
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {activeTab === 'overview' && (
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => {
              void statusQuery.refetch()
            }}
            disabled={statusQuery.isFetching}
          >
            <RefreshCw
              className={cn('size-4', statusQuery.isFetching && 'animate-spin')}
              aria-hidden='true'
            />
            {t('Refresh')}
          </Button>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            setActiveTab(value === 'margin' ? 'margin' : 'overview')
          }}
          className='space-y-4'
        >
          <TabsList>
            <TabsTrigger value='overview'>{t('Pool Overview')}</TabsTrigger>
            <TabsTrigger value='margin'>{t('Cost & Margin')}</TabsTrigger>
          </TabsList>

          <TabsContent value='overview' className='space-y-4'>
            {statusQuery.isLoading && (
              <div className='space-y-4'>
                <Skeleton className='h-40 w-full rounded-lg' />
                <Skeleton className='h-64 w-full rounded-lg' />
              </div>
            )}
            {statusQuery.isError && (
              <ErrorState
                title={t('We could not load the account pool.')}
                description={
                  statusQuery.error instanceof Error
                    ? statusQuery.error.message
                    : undefined
                }
                onRetry={() => {
                  void statusQuery.refetch()
                }}
              />
            )}
            {status != null && (
              <div className='space-y-6'>
                {status.instances != null && status.instances.length > 1 ? (
                  status.instances.map((inst, index) => (
                    <div
                      key={inst.instance_key || String(index)}
                      className='space-y-4 rounded-xl border p-4'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex items-center gap-2'>
                          <Server
                            className='text-muted-foreground size-4'
                            aria-hidden='true'
                          />
                          <span className='font-mono text-sm font-semibold'>
                            {inst.admin_url ||
                              inst.gateway_url ||
                              inst.instance_key}
                          </span>
                        </div>
                        <Badge variant='outline'>
                          {t('{{count}} channels', {
                            count: inst.channels.length,
                          })}
                        </Badge>
                      </div>

                      <PoolChannelsPanel
                        channels={inst.channels}
                        recommended={status.recommended_channel_settings}
                        groups={inst.groups}
                        onChanged={() => {
                          void statusQuery.refetch()
                        }}
                      />

                      {!inst.configured && (
                        <Alert>
                          <AlertTriangle aria-hidden='true' />
                          <AlertTitle>
                            {t('Sub2API admin access is not set up')}
                          </AlertTitle>
                          <AlertDescription>
                            {t(
                              'Configure a per-channel Sub2API Admin URL & API Key or set SUB2API_ADMIN_URL and SUB2API_ADMIN_API_KEY.'
                            )}
                          </AlertDescription>
                        </Alert>
                      )}

                      {inst.pool_error !== '' && (
                        <Alert variant='destructive'>
                          <AlertTriangle aria-hidden='true' />
                          <AlertTitle>
                            {t('Sub2API could not be reached')}
                          </AlertTitle>
                          <AlertDescription>{inst.pool_error}</AlertDescription>
                        </Alert>
                      )}

                      {inst.configured && inst.pool_error === '' && (
                        <PoolAccountsPanel
                          accounts={inst.accounts}
                          groups={inst.groups}
                          channels={inst.channels}
                          instances={status.instances}
                          instanceKey={inst.instance_key}
                          onChanged={() => {
                            void statusQuery.refetch()
                          }}
                        />
                      )}
                    </div>
                  ))
                ) : (
                  <div className='space-y-4'>
                    <PoolChannelsPanel
                      channels={status.channels}
                      recommended={status.recommended_channel_settings}
                      groups={status.groups}
                      onChanged={() => {
                        void statusQuery.refetch()
                      }}
                    />
                    {!status.configured && (
                      <Alert>
                        <AlertTriangle aria-hidden='true' />
                        <AlertTitle>
                          {t('Sub2API admin access is not set up')}
                        </AlertTitle>
                        <AlertDescription>
                          {t(
                            'Set SUB2API_ADMIN_URL and SUB2API_ADMIN_API_KEY for the gateway to list pool accounts here.'
                          )}
                        </AlertDescription>
                      </Alert>
                    )}
                    {status.pool_error !== '' && (
                      <Alert variant='destructive'>
                        <AlertTriangle aria-hidden='true' />
                        <AlertTitle>
                          {t('Sub2API could not be reached')}
                        </AlertTitle>
                        <AlertDescription>{status.pool_error}</AlertDescription>
                      </Alert>
                    )}
                    {status.configured && status.pool_error === '' && (
                      <PoolAccountsPanel
                        accounts={status.accounts}
                        groups={status.groups}
                        channels={status.channels}
                        instances={status.instances}
                        instanceKey={status.instances?.[0]?.instance_key}
                        onChanged={() => {
                          void statusQuery.refetch()
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value='margin'>
            {activeTab === 'margin' && <PoolMarginPanel />}
          </TabsContent>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
