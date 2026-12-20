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
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  Banknote,
  Building2,
  ClipboardCheck,
  Coins,
  GitBranch,
  KeyRound,
  RotateCcw,
  Send,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatQuota } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'

import { getAdminAffiliateOverview } from '../api'
import type { AgentsConsoleTab } from '../index'
import { getSortedTierCounts } from '../lib'
import {
  AgentStatusBadge,
  AgentTierBadge,
  AgentTypeBadge,
} from './agent-badges'

interface OverviewTabProps {
  onInspectLineage: (userId: number) => void
  onNavigateTab?: (tab: AgentsConsoleTab) => void
}

export function OverviewTab({
  onInspectLineage,
  onNavigateTab,
}: OverviewTabProps) {
  const { t } = useTranslation()

  const overviewQuery = useQuery({
    queryKey: ['admin-agents', 'overview'],
    queryFn: async () => {
      const res = await getAdminAffiliateOverview()
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load agent overview'))
      }
      return res.data
    },
  })

  if (overviewQuery.isLoading) {
    return (
      <div className='space-y-4'>
        <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
          {[
            'kpi-1',
            'kpi-2',
            'kpi-3',
            'kpi-4',
            'kpi-5',
            'kpi-6',
            'kpi-7',
            'kpi-8',
          ].map((key) => (
            <Skeleton key={key} className='h-28 rounded-[2px]' />
          ))}
        </div>
        <Skeleton className='h-72 rounded-[2px]' />
      </div>
    )
  }

  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <ErrorState
        title={t('Failed to load agent overview')}
        description={
          overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : undefined
        }
        onRetry={() => {
          void overviewQuery.refetch()
        }}
      />
    )
  }

  const data = overviewQuery.data
  const tierCounts = getSortedTierCounts(data.agents_by_tier)
  const leaderboard = data.leaderboard ?? []
  const personalAgents = data.personal_agents ?? 0
  const enterpriseAgents = data.enterprise_agents ?? 0
  const pendingApplications = data.pending_applications ?? 0
  const pendingPayoutsCount = data.pending_payouts_count ?? 0
  const pendingPayoutsQuota = data.pending_payouts_quota ?? 0
  const totalPaidPayoutQuota = data.total_paid_payout_quota ?? 0
  const totalAllocatedQuota = data.total_allocated_quota ?? 0

  return (
    <div className='space-y-5'>
      {/* Platform KPI Grid — Row 1: Network & Commissions */}
      <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-2.5 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Active / Total Agents')}</span>
              <IconBadge tone='chart-1' className='rounded-[2px]'>
                <ShieldCheck />
              </IconBadge>
            </div>
            <div className='flex items-baseline gap-2'>
              <span className='font-display text-2xl font-extrabold tabular-nums'>
                {data.active_agents.toLocaleString()}
              </span>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                / {data.total_agents.toLocaleString()}
              </span>
            </div>
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums'>
              <span>
                {t('Personal: {{count}}', {
                  count: personalAgents.toLocaleString(),
                })}
              </span>
              <span>·</span>
              <span className='text-info inline-flex items-center gap-1 font-medium'>
                <Building2 className='size-3' aria-hidden='true' />
                {t('Enterprise: {{count}}', {
                  count: enterpriseAgents.toLocaleString(),
                })}
              </span>
            </div>
            {tierCounts.length > 0 ? (
              <div className='flex flex-wrap gap-1.5'>
                {tierCounts.map(({ tier, count }) => (
                  <span
                    key={tier}
                    className='border-border bg-muted/40 inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] tabular-nums'
                  >
                    <span className='text-muted-foreground'>L{tier}</span>
                    <span className='font-semibold'>{count}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className='text-muted-foreground font-mono text-[11px]'>
                {t('No tier distribution yet')}
              </p>
            )}
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-3 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Invited Users & Codes')}</span>
              <IconBadge tone='chart-2' className='rounded-[2px]'>
                <Users />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {data.total_invited_users.toLocaleString()}
            </div>
            <div className='text-muted-foreground flex items-center gap-1.5 font-mono text-xs tabular-nums'>
              <KeyRound className='size-3.5 shrink-0' aria-hidden='true' />
              <span>
                {t('{{count}} active invite codes', {
                  count: data.total_active_codes,
                })}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-3 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Settled Commissions')}</span>
              <IconBadge tone='chart-1' className='rounded-[2px]'>
                <Coins />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {formatQuota(data.total_settled_quota)}
            </div>
            <div className='text-muted-foreground flex items-center gap-1.5 font-mono text-xs tabular-nums'>
              <RotateCcw className='size-3.5 shrink-0' aria-hidden='true' />
              <span>
                {t('Reversed: {{quota}}', {
                  quota: formatQuota(data.total_reversed_quota),
                })}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-3 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Pending Liability')}</span>
              <IconBadge tone='chart-3' className='rounded-[2px]'>
                <Wallet />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {formatQuota(data.total_pending_liability)}
            </div>
            <p className='text-muted-foreground font-mono text-[11px]'>
              {t('Unclaimed referral reward quota across users')}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Platform KPI Grid — Row 2: Applications, Payouts & Enterprise Allocations */}
      <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-2.5 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Pending Applications')}</span>
              <IconBadge tone='chart-4' className='rounded-[2px]'>
                <ClipboardCheck />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {pendingApplications.toLocaleString()}
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground font-mono text-[11px]'>
                {t('Awaiting KYB / onboarding review')}
              </span>
              {onNavigateTab ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-6 rounded-[2px] px-1.5 font-mono text-[11px]'
                  onClick={() => onNavigateTab('applications')}
                >
                  {t('Review')}
                  <ArrowRight className='size-3' aria-hidden='true' />
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-2.5 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>
                {t('Pending Payouts & Escrow')}
              </span>
              <IconBadge tone='chart-3' className='rounded-[2px]'>
                <Banknote />
              </IconBadge>
            </div>
            <div className='flex items-baseline gap-2'>
              <span className='font-display text-2xl font-extrabold tabular-nums'>
                {formatQuota(pendingPayoutsQuota)}
              </span>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                ({t('{{count}} requests', { count: pendingPayoutsCount })})
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground font-mono text-[11px]'>
                {t('Escrowed in pending & approved payouts')}
              </span>
              {onNavigateTab ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-6 rounded-[2px] px-1.5 font-mono text-[11px]'
                  onClick={() => onNavigateTab('payouts')}
                >
                  {t('Manage')}
                  <ArrowRight className='size-3' aria-hidden='true' />
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-2.5 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>{t('Total Paid Payouts')}</span>
              <IconBadge tone='chart-1' className='rounded-[2px]'>
                <ArrowUpRight />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {formatQuota(totalPaidPayoutQuota)}
            </div>
            <p className='text-muted-foreground font-mono text-[11px]'>
              {t('Completed personal & corporate disbursements')}
            </p>
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          className='border-border bg-card rounded-[2px] py-0'
        >
          <CardContent className='space-y-2.5 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='lyber-eyebrow'>
                {t('Quota Allocations Volume')}
              </span>
              <IconBadge tone='chart-2' className='rounded-[2px]'>
                <Send />
              </IconBadge>
            </div>
            <div className='font-display text-2xl font-extrabold tabular-nums'>
              {formatQuota(totalAllocatedQuota)}
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground font-mono text-[11px]'>
                {t('Enterprise quota distributed to downline')}
              </span>
              {onNavigateTab ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-6 rounded-[2px] px-1.5 font-mono text-[11px]'
                  onClick={() => onNavigateTab('allocations')}
                >
                  {t('Audit')}
                  <ArrowRight className='size-3' aria-hidden='true' />
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Top Agents Leaderboard */}
      <Card
        data-card-hover='false'
        className='border-border bg-card gap-0 rounded-[2px] py-0'
      >
        <CardHeader className='border-border flex flex-row items-center justify-between border-b px-4 py-3'>
          <div className='flex items-center gap-2'>
            <Award
              className='size-4 text-[var(--rainuo-accent)]'
              aria-hidden='true'
            />
            <CardTitle className='font-mono text-xs font-semibold tracking-[0.09em] uppercase'>
              {t('Top Agents Leaderboard')}
            </CardTitle>
          </div>
          <span className='text-muted-foreground font-mono text-[11px] uppercase'>
            {t('Ranked by Settled Commission')}
          </span>
        </CardHeader>
        <CardContent className='p-0'>
          {leaderboard.length === 0 ? (
            <div className='p-6'>
              <EmptyState
                title={t('No Agents Yet')}
                description={t(
                  'Authorize users as agents to track hierarchy growth and commission performance.'
                )}
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='w-14'>{t('Rank')}</TableHead>
                  <TableHead>{t('Agent')}</TableHead>
                  <TableHead>{t('Mode / Tier')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>{t('Sub-Agents')}</TableHead>
                  <TableHead className='text-right'>{t('Team Users')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Total Commission')}
                  </TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leaderboard.map((item, idx) => (
                  <TableRow key={item.user_id}>
                    <TableCell className='font-mono text-xs font-semibold'>
                      #{idx + 1}
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col'>
                        <div className='flex items-center gap-1.5'>
                          <span className='font-medium'>{item.username}</span>
                          <span className='text-muted-foreground font-mono text-xs'>
                            #{item.user_id}
                          </span>
                        </div>
                        {item.company_name ? (
                          <span className='text-info text-xs font-medium'>
                            {item.company_name}
                          </span>
                        ) : null}
                        {item.display_name &&
                        item.display_name !== item.username ? (
                          <span className='text-muted-foreground text-xs'>
                            {item.display_name}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <AgentTypeBadge agentType={item.agent_type} />
                        <AgentTierBadge tier={item.tier} status={item.status} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <AgentStatusBadge status={item.status} />
                    </TableCell>
                    <TableCell className='text-right font-mono tabular-nums'>
                      {item.total_sub_agents.toLocaleString()}
                    </TableCell>
                    <TableCell className='text-right font-mono tabular-nums'>
                      {item.total_team_users.toLocaleString()}
                    </TableCell>
                    <TableCell className='text-right font-mono font-semibold tabular-nums'>
                      {formatQuota(item.total_commission_quota)}
                    </TableCell>
                    <TableCell className='text-right'>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='h-7 rounded-[2px] font-mono text-[11px]'
                        onClick={() => onInspectLineage(item.user_id)}
                      >
                        <GitBranch className='size-3.5' aria-hidden='true' />
                        {t('Lineage')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
