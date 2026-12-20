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
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { Ban, FileSearch, Settings2, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { SectionPageLayout } from '@/components/layout'
import type { NavGroup } from '@/components/layout/types'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CacheStatsDialog } from '@/features/system-settings/general/channel-affinity/cache-stats-dialog'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { CONTEXT_RECORD_DETAIL_QUERY_KEY } from './api'
import { ConversationBlacklistManager } from './components/conversation-blacklist-manager'
import { UserInfoDialog } from './components/dialogs/user-info-dialog'
import { RawContextManager } from './components/raw-context-manager'
import {
  type LogsViewScope,
  UsageLogsProvider,
  useLogsViewScope,
  useUsageLogsContext,
} from './components/usage-logs-provider'
import { UsageLogsTable } from './components/usage-logs-table'
import {
  isUsageLogsSectionId,
  USAGE_LOGS_DEFAULT_SECTION,
  type UsageLogsSectionId,
} from './section-registry'

const route = getRouteApi('/_authenticated/usage-logs/$section')
const TASK_LOG_SECTIONS = ['drawing', 'task'] as const

const SECTION_META: Record<UsageLogsSectionId, { titleKey: string }> = {
  common: {
    titleKey: 'Common Logs',
  },
  context: {
    titleKey: 'Raw Context',
  },
  blacklist: {
    titleKey: 'Conversation Blacklist',
  },
  drawing: {
    titleKey: 'Drawing Logs',
  },
  task: {
    titleKey: 'Task Logs',
  },
}

function UsageLogsContent() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const params = route.useParams()
  const activeCategory: UsageLogsSectionId =
    params.section && isUsageLogsSectionId(params.section)
      ? params.section
      : USAGE_LOGS_DEFAULT_SECTION
  const {
    selectedUserId,
    userInfoDialogOpen,
    setUserInfoDialogOpen,
    affinityTarget,
    affinityDialogOpen,
    setAffinityDialogOpen,
  } = useUsageLogsContext()
  const { canManageScope, viewScope, setViewScope } = useLogsViewScope()
  const currentUserRole = useAuthStore(
    (state) => state.auth.user?.role ?? ROLE.GUEST
  )
  const isAdminUser = currentUserRole >= ROLE.ADMIN
  const isRootUser = currentUserRole === ROLE.SUPER_ADMIN

  useEffect(() => {
    if (!isAdminUser) {
      queryClient.removeQueries({ queryKey: ['usage-log-context-records'] })
      queryClient.removeQueries({
        queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY],
      })
      queryClient.removeQueries({ queryKey: ['log-raw-context'] })
      queryClient.removeQueries({ queryKey: ['conversation-blacklists'] })
      queryClient.removeQueries({ queryKey: ['conversation-blacklist'] })
      queryClient.removeQueries({
        queryKey: ['conversation-blacklist-contexts'],
      })
      if (activeCategory === 'context' || activeCategory === 'blacklist') {
        void navigate({ to: '/403', replace: true })
      }
    }
  }, [activeCategory, isAdminUser, navigate, queryClient])
  const tabNavGroups = useMemo<NavGroup[]>(
    () => [
      {
        title: 'Task Logs',
        items: TASK_LOG_SECTIONS.map((section) => ({
          title: SECTION_META[section].titleKey,
          url: `/usage-logs/${section}`,
        })),
      },
    ],
    []
  )
  const filteredTabGroups = useSidebarConfig(tabNavGroups)
  const visibleSections = useMemo(
    () =>
      (filteredTabGroups[0]?.items ?? [])
        .map((item) => {
          if (!('url' in item) || typeof item.url !== 'string') return null
          return item.url.split('/').pop() ?? null
        })
        .filter((section): section is UsageLogsSectionId =>
          Boolean(section && isUsageLogsSectionId(section))
        ),
    [filteredTabGroups]
  )

  const handleSectionChange = useCallback(
    (section: string) => {
      void navigate({
        to: '/usage-logs/$section',
        params: { section: section as UsageLogsSectionId },
      })
    },
    [navigate]
  )

  const handleViewScopeChange = useCallback(
    (scope: string) => {
      if (scope === 'all' || scope === 'self') {
        setViewScope(scope as LogsViewScope)
      }
    },
    [setViewScope]
  )

  const isStandaloneAdminOrCommon =
    activeCategory === 'common' ||
    activeCategory === 'context' ||
    activeCategory === 'blacklist'
  const pageMeta = isStandaloneAdminOrCommon
    ? SECTION_META[activeCategory]
    : SECTION_META.task
  const showTaskSwitcher =
    !isStandaloneAdminOrCommon && visibleSections.length > 1

  if (
    (activeCategory === 'context' || activeCategory === 'blacklist') &&
    !isAdminUser
  ) {
    return null
  }

  const renderHeaderActions = () => {
    if (activeCategory === 'context') {
      return (
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            onClick={() =>
              void navigate({
                to: '/usage-logs/$section',
                params: { section: 'blacklist' },
              })
            }
          >
            <Ban className='size-3.5' />
            {t('Conversation Blacklist')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            onClick={() => void navigate({ to: '/users' })}
          >
            <Users className='size-3.5' />
            {t('User & Key Policies')}
          </Button>
          {isRootUser && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='gap-1.5'
              onClick={() =>
                void navigate({
                  to: '/system-settings/operations/$section',
                  params: { section: 'logs' },
                })
              }
            >
              <Settings2 className='size-3.5' />
              {t('Recording Settings')}
            </Button>
          )}
        </div>
      )
    }

    if (activeCategory === 'blacklist') {
      return (
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            onClick={() =>
              void navigate({
                to: '/usage-logs/$section',
                params: { section: 'context' },
              })
            }
          >
            <FileSearch className='size-3.5' />
            {t('Raw Context')}
          </Button>
          {isRootUser && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='gap-1.5'
              onClick={() =>
                void navigate({
                  to: '/system-settings/request-policies/$section',
                  params: { section: 'filtering' },
                })
              }
            >
              <Settings2 className='size-3.5' />
              {t('Policy Settings')}
            </Button>
          )}
        </div>
      )
    }

    if (canManageScope) {
      return (
        <Tabs value={viewScope} onValueChange={handleViewScopeChange}>
          <TabsList>
            <TabsTrigger value='all'>{t('All')}</TabsTrigger>
            <TabsTrigger value='self'>{t('Only Mine')}</TabsTrigger>
          </TabsList>
        </Tabs>
      )
    }

    return null
  }

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>
          <span className='inline-flex items-center gap-1.5'>
            {t(pageMeta.titleKey)}
            {activeCategory !== 'context' && activeCategory !== 'blacklist' && (
              <DocsLink section='usage-logs' />
            )}
          </span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          {renderHeaderActions()}
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex h-full min-h-0 flex-col gap-4'>
            {showTaskSwitcher && (
              <Tabs value={activeCategory} onValueChange={handleSectionChange}>
                <TabsList className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'>
                  {visibleSections.map((section) => (
                    <TabsTrigger key={section} value={section}>
                      {t(SECTION_META[section].titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
            <div className='min-h-0 flex-1'>
              {activeCategory === 'context' && <RawContextManager />}
              {activeCategory === 'blacklist' && (
                <ConversationBlacklistManager
                  onOpenRecordingSettings={
                    isRootUser
                      ? () =>
                          void navigate({
                            to: '/system-settings/operations/$section',
                            params: { section: 'logs' },
                          })
                      : undefined
                  }
                />
              )}
              {activeCategory !== 'context' &&
                activeCategory !== 'blacklist' && (
                  <UsageLogsTable logCategory={activeCategory} />
                )}
            </div>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <UserInfoDialog
        userId={selectedUserId}
        open={userInfoDialogOpen}
        onOpenChange={setUserInfoDialogOpen}
      />

      <CacheStatsDialog
        open={affinityDialogOpen}
        onOpenChange={setAffinityDialogOpen}
        target={
          affinityTarget
            ? {
                rule_name: affinityTarget.rule_name || '',
                using_group:
                  affinityTarget.using_group ||
                  affinityTarget.selected_group ||
                  '',
                key_hint: affinityTarget.key_hint || '',
                key_fp: affinityTarget.key_fp || '',
              }
            : null
        }
      />
    </>
  )
}

export function UsageLogs() {
  return (
    <UsageLogsProvider>
      <UsageLogsContent />
    </UsageLogsProvider>
  )
}
