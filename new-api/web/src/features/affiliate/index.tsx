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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Banknote,
  BookOpen,
  Building2,
  Clock,
  KeyRound,
  LayoutDashboard,
  ReceiptText,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useStatus } from '@/hooks/use-status'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getAffiliateOverview, listAffiliateWorkspaces } from './api'
import { AllocationsTab } from './components/allocations-tab'
import { AgentApplicationDialog } from './components/application-dialog'
import { CommissionsTab } from './components/commissions-tab'
import { EnterpriseTab } from './components/enterprise-tab'
import { InviteCodesTab } from './components/invite-codes-tab'
import { AffiliateOverviewTab } from './components/overview-tab'
import { PayoutsTab } from './components/payouts-tab'
import { TeamTab } from './components/team-tab'
import {
  AGENT_APPLICATION_STATUS,
  AGENT_TYPE,
  getMemberRoleLabelKey,
  getVisibleAffiliateTabs,
  isAffiliateTabId,
  isEnterpriseAgentOverview,
  isOwnerActorOverview,
  type AffiliateTabId,
} from './constants'
import type { AgentType } from './types'

interface AffiliateCenterProps {
  initialTab?: AffiliateTabId
  initialAgentId?: number
}

export function AffiliateCenter({
  initialTab = 'overview',
  initialAgentId,
}: AffiliateCenterProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const queryClient = useQueryClient()
  const selfUserId = useAuthStore((state) => state.auth.user?.id ?? 0)

  const [activeTab, setActiveTab] = useState<AffiliateTabId>(initialTab)
  const [selectedAgentId, setSelectedAgentId] = useState<number | undefined>(
    initialAgentId && initialAgentId > 0 ? initialAgentId : undefined
  )
  const [appDialogOpen, setAppDialogOpen] = useState(false)
  const [appDialogView, setAppDialogView] = useState<'apply' | 'history'>(
    'apply'
  )
  const [appDefaultType, setAppDefaultType] = useState<AgentType | undefined>(
    undefined
  )

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (initialAgentId && initialAgentId > 0) {
      setSelectedAgentId(initialAgentId)
    }
  }, [initialAgentId])

  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true
  const docsModuleEnabled =
    parseHeaderNavModulesFromStatus(status as Record<string, unknown> | null)
      .docs !== false

  const workspacesQuery = useQuery({
    queryKey: ['affiliate', 'workspaces'],
    queryFn: async () => {
      const res = await listAffiliateWorkspaces()
      if (!res.success || !Array.isArray(res.data)) {
        return []
      }
      return res.data
    },
    enabled: affiliateEnabled,
    retry: false,
  })

  const workspaces = workspacesQuery.data ?? []
  const effectiveAgentId =
    selectedAgentId && selectedAgentId > 0 && selectedAgentId !== selfUserId
      ? selectedAgentId
      : undefined

  const overviewQuery = useQuery({
    queryKey: ['affiliate', 'overview', effectiveAgentId ?? 0],
    queryFn: async () => {
      const res = await getAffiliateOverview(effectiveAgentId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load referral overview'))
      }
      return res.data
    },
    enabled: affiliateEnabled,
    retry: false,
  })

  const overview = overviewQuery.data
  const visibleTabs = getVisibleAffiliateTabs(overview)
  const resolvedTab: AffiliateTabId = visibleTabs.includes(activeTab)
    ? activeTab
    : (visibleTabs[0] ?? 'overview')

  const isEnterprise = isEnterpriseAgentOverview(overview)
  const isOwner = isOwnerActorOverview(overview)
  const latestApp = overview?.latest_application ?? null
  const hasPendingApp = latestApp?.status === AGENT_APPLICATION_STATUS.PENDING

  const canShowApplyButton = Boolean(
    overview &&
    isOwner &&
    !overview.is_agent &&
    !overview.agent &&
    (overview.personal_apply_enabled || overview.enterprise_apply_enabled)
  )
  const canShowUpgradeButton = Boolean(
    overview &&
    isOwner &&
    overview.is_agent &&
    !isEnterprise &&
    overview.enterprise_apply_enabled
  )

  const handleRefreshOverview = () => {
    void queryClient.invalidateQueries({ queryKey: ['affiliate', 'overview'] })
    void queryClient.invalidateQueries({
      queryKey: ['affiliate', 'workspaces'],
    })
  }

  const handleOpenApplication = (
    view: 'apply' | 'history',
    defaultType?: AgentType
  ) => {
    setAppDialogView(view)
    setAppDefaultType(defaultType)
    setAppDialogOpen(true)
  }

  const currentWorkspaceValue = String(
    effectiveAgentId ??
      workspaces.find((ws) => ws.is_self)?.agent_user_id ??
      selfUserId
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='inline-flex min-w-0 flex-wrap items-center gap-2'>
          <span className='font-display truncate font-bold tracking-[-0.03em]'>
            {t('Agent & Referral Center')}
          </span>
          {overview?.is_agent && overview.agent ? (
            <>
              <Badge
                variant={isEnterprise ? 'default' : 'secondary'}
                className={cn(
                  'shrink-0 rounded-[2px] font-mono text-[10px] tracking-[0.06em] uppercase',
                  isEnterprise &&
                    'border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] text-[#0b0b0a]'
                )}
              >
                {isEnterprise ? t('Enterprise Partner') : t('Personal Agent')}
              </Badge>
              <span className='lyber-flag shrink-0'>
                {t('Tier {{tier}} Agent', { tier: overview.agent.tier })}
              </span>
            </>
          ) : null}
          {overview && !isOwner && overview.actor_role ? (
            <Badge
              variant='outline'
              className='shrink-0 rounded-[2px] font-mono text-[10px] tracking-[0.06em] uppercase'
            >
              {t('Role: {{role}}', {
                role: t(getMemberRoleLabelKey(overview.actor_role)),
              })}
            </Badge>
          ) : null}
        </span>
      </SectionPageLayout.Title>

      <SectionPageLayout.Actions>
        {affiliateEnabled ? (
          <div className='flex flex-wrap items-center gap-2'>
            {workspaces.length > 1 ? (
              <Select
                items={workspaces.map((ws) => ({
                  value: String(ws.agent_user_id),
                  label: ws.is_self
                    ? `${ws.label} (${t('My Workspace')})`
                    : `${ws.label} (${t(getMemberRoleLabelKey(ws.role))})`,
                }))}
                value={currentWorkspaceValue}
                onValueChange={(value) => {
                  if (!value) return
                  const nextId = Number.parseInt(value, 10)
                  if (!Number.isFinite(nextId)) return
                  const target = workspaces.find(
                    (ws) => ws.agent_user_id === nextId
                  )
                  setSelectedAgentId(target?.is_self ? undefined : nextId)
                  setActiveTab('overview')
                }}
              >
                <SelectTrigger
                  aria-label={t('Switch workspace')}
                  className='h-8 w-56 rounded-[2px] font-mono text-xs'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {workspaces.map((ws) => (
                      <SelectItem
                        key={ws.agent_user_id}
                        value={String(ws.agent_user_id)}
                      >
                        {ws.is_self
                          ? `${ws.label} (${t('My Workspace')})`
                          : `${ws.label} (${t(getMemberRoleLabelKey(ws.role))})`}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : null}

            {canShowApplyButton ? (
              <Button
                type='button'
                size='sm'
                disabled={hasPendingApp}
                onClick={() => handleOpenApplication('apply')}
                className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.05em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              >
                <Sparkles className='size-3.5' aria-hidden='true' />
                {t('Apply as Agent')}
              </Button>
            ) : null}

            {canShowUpgradeButton ? (
              <Button
                type='button'
                size='sm'
                disabled={hasPendingApp}
                onClick={() =>
                  handleOpenApplication('apply', AGENT_TYPE.ENTERPRISE)
                }
                className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.05em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              >
                <Building2 className='size-3.5' aria-hidden='true' />
                {t('Upgrade to Enterprise')}
              </Button>
            ) : null}

            {docsModuleEnabled ? (
              <Button
                variant='outline'
                size='sm'
                render={<Link to='/docs' hash='referral-agent' />}
                className='rounded-[2px] font-mono text-xs'
              >
                <BookOpen className='size-3.5' aria-hidden='true' />
                {t('Help Guide')}
              </Button>
            ) : null}

            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void overviewQuery.refetch()}
              disabled={overviewQuery.isFetching}
            >
              <RefreshCw
                className={cn(
                  'size-3.5',
                  overviewQuery.isFetching && 'animate-spin'
                )}
                aria-hidden='true'
              />
              {t('Refresh')}
            </Button>
          </div>
        ) : null}
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-7xl flex-col gap-4 sm:gap-5'>
          {!affiliateEnabled ? (
            <div className='border-border bg-card rounded-[2px] border p-8'>
              <EmptyState
                icon={AlertTriangle}
                title={t('Referral program is currently disabled')}
                description={t(
                  'Contact the site administrator to enable the referral and agent distribution system.'
                )}
              />
            </div>
          ) : null}

          {affiliateEnabled && overviewQuery.isLoading ? (
            <div className='space-y-4'>
              <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
                {['kpi-1', 'kpi-2', 'kpi-3', 'kpi-4'].map((key) => (
                  <Skeleton key={key} className='h-32 w-full rounded-[2px]' />
                ))}
              </div>
              <Skeleton className='h-64 w-full rounded-[2px]' />
            </div>
          ) : null}

          {affiliateEnabled && overviewQuery.isError ? (
            <ErrorState
              title={t('Failed to load referral overview')}
              description={
                overviewQuery.error instanceof Error
                  ? overviewQuery.error.message
                  : undefined
              }
              onRetry={() => void overviewQuery.refetch()}
            />
          ) : null}

          {/* Application Status Banner (owner workspace only) */}
          {affiliateEnabled && overview && isOwner && latestApp ? (
            <>
              {latestApp.status === AGENT_APPLICATION_STATUS.PENDING ? (
                <Alert className='rounded-[2px]'>
                  <Clock className='size-4' aria-hidden='true' />
                  <AlertTitle>
                    {latestApp.apply_type === AGENT_TYPE.ENTERPRISE
                      ? t('Enterprise partner application pending review')
                      : t('Personal agent application pending review')}
                  </AlertTitle>
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                    <span>
                      {t(
                        'Our team is reviewing your submission. You will be notified once a decision is made.'
                      )}
                    </span>
                    <Button
                      type='button'
                      variant='outline'
                      size='xs'
                      onClick={() => handleOpenApplication('history')}
                    >
                      {t('View Applications')}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}

              {latestApp.status === AGENT_APPLICATION_STATUS.REJECTED &&
              !isEnterprise ? (
                <Alert variant='destructive' className='rounded-[2px]'>
                  <XCircle className='size-4' aria-hidden='true' />
                  <AlertTitle>
                    {t('Previous agent application was rejected')}
                  </AlertTitle>
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                    <span>
                      {latestApp.review_note ||
                        t(
                          'Please review your information and submit a new application if eligible.'
                        )}
                    </span>
                    <Button
                      type='button'
                      variant='outline'
                      size='xs'
                      onClick={() => handleOpenApplication('history')}
                    >
                      {t('View History')}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}
            </>
          ) : null}

          {affiliateEnabled && overview ? (
            <Tabs
              key={effectiveAgentId ?? 0}
              value={resolvedTab}
              onValueChange={(value) => {
                if (isAffiliateTabId(value) && visibleTabs.includes(value)) {
                  setActiveTab(value)
                }
              }}
              className='space-y-4'
            >
              <TabsList className='w-full justify-start overflow-x-auto'>
                {visibleTabs.includes('overview') ? (
                  <TabsTrigger
                    value='overview'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <LayoutDashboard className='size-3.5' aria-hidden='true' />
                    {t('Overview')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('codes') ? (
                  <TabsTrigger
                    value='codes'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <KeyRound className='size-3.5' aria-hidden='true' />
                    {t('Invite Codes')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('team') ? (
                  <TabsTrigger
                    value='team'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <Users className='size-3.5' aria-hidden='true' />
                    {t('Team & Tree')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('commissions') ? (
                  <TabsTrigger
                    value='commissions'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <ReceiptText className='size-3.5' aria-hidden='true' />
                    {t('Commission Ledger')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('payouts') ? (
                  <TabsTrigger
                    value='payouts'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <Banknote className='size-3.5' aria-hidden='true' />
                    {t('Payouts')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('allocations') ? (
                  <TabsTrigger
                    value='allocations'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <Send className='size-3.5' aria-hidden='true' />
                    {t('Allocations')}
                  </TabsTrigger>
                ) : null}
                {visibleTabs.includes('enterprise') ? (
                  <TabsTrigger
                    value='enterprise'
                    className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
                  >
                    <Building2 className='size-3.5' aria-hidden='true' />
                    {t('Enterprise')}
                  </TabsTrigger>
                ) : null}
              </TabsList>

              <TabsContent value='overview'>
                <AffiliateOverviewTab
                  overview={overview}
                  onTransferred={handleRefreshOverview}
                  onNavigateTab={(tab) => {
                    if (visibleTabs.includes(tab)) {
                      setActiveTab(tab)
                    }
                  }}
                  onOpenUpgrade={
                    canShowUpgradeButton && !hasPendingApp
                      ? () =>
                          handleOpenApplication('apply', AGENT_TYPE.ENTERPRISE)
                      : undefined
                  }
                />
              </TabsContent>

              <TabsContent value='codes'>
                {resolvedTab === 'codes' ? (
                  <InviteCodesTab
                    overview={overview}
                    agentId={effectiveAgentId}
                    onChanged={handleRefreshOverview}
                  />
                ) : null}
              </TabsContent>

              <TabsContent value='team'>
                {resolvedTab === 'team' ? (
                  <TeamTab
                    overview={overview}
                    agentId={effectiveAgentId}
                    onChanged={handleRefreshOverview}
                  />
                ) : null}
              </TabsContent>

              <TabsContent value='commissions'>
                {resolvedTab === 'commissions' ? (
                  <CommissionsTab
                    overview={overview}
                    agentId={effectiveAgentId}
                  />
                ) : null}
              </TabsContent>

              <TabsContent value='payouts'>
                {resolvedTab === 'payouts' ? (
                  <PayoutsTab
                    overview={overview}
                    agentId={effectiveAgentId}
                    onChanged={handleRefreshOverview}
                  />
                ) : null}
              </TabsContent>

              <TabsContent value='allocations'>
                {resolvedTab === 'allocations' ? (
                  <AllocationsTab
                    overview={overview}
                    agentId={effectiveAgentId}
                    onChanged={handleRefreshOverview}
                  />
                ) : null}
              </TabsContent>

              <TabsContent value='enterprise'>
                {resolvedTab === 'enterprise' ? (
                  <EnterpriseTab
                    overview={overview}
                    agentId={effectiveAgentId}
                    onChanged={handleRefreshOverview}
                  />
                ) : null}
              </TabsContent>
            </Tabs>
          ) : null}

          {overview && isOwner ? (
            <AgentApplicationDialog
              open={appDialogOpen}
              onOpenChange={setAppDialogOpen}
              overview={overview}
              initialView={appDialogView}
              defaultApplyType={appDefaultType}
              onSubmitted={handleRefreshOverview}
            />
          ) : null}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
