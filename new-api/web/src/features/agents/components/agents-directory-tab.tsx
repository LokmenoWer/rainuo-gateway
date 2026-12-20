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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  GitBranch,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Snowflake,
  Unlock,
} from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { GroupBadge } from '@/components/group-badge'
import { LongText } from '@/components/long-text'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { listAdminAgents, updateAdminAgent } from '../api'
import { formatCommissionRateMap, parseNonNegativeIntInput } from '../lib'
import { AGENT_STATUS, AGENT_TYPE, type AgentProfileDTO } from '../types'
import {
  AgentStatusBadge,
  AgentTierBadge,
  AgentTypeBadge,
} from './agent-badges'
import { TablePagination } from './table-pagination'

interface AgentsDirectoryTabProps {
  onCreateAgent: () => void
  onEditAgent: (agent: AgentProfileDTO) => void
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'
const TIERS = [1, 2, 3, 4, 5] as const

export function AgentsDirectoryTab({
  onCreateAgent,
  onEditAgent,
  onInspectLineage,
}: AgentsDirectoryTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [draftParentId, setDraftParentId] = useState('')
  const [appliedParentId, setAppliedParentId] = useState('')
  const [agentTypeFilter, setAgentTypeFilter] = useState(ALL_VALUE)
  const [tierFilter, setTierFilter] = useState(ALL_VALUE)
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)

  const [statusToggleTarget, setStatusToggleTarget] =
    useState<AgentProfileDTO | null>(null)

  const parsedAgentType =
    agentTypeFilter === ALL_VALUE ? undefined : agentTypeFilter
  const parsedTier =
    tierFilter === ALL_VALUE ? undefined : Number.parseInt(tierFilter, 10)
  const parsedStatus =
    statusFilter === ALL_VALUE ? undefined : Number.parseInt(statusFilter, 10)
  const parsedParentId = parseNonNegativeIntInput(appliedParentId)

  const agentsQuery = useQuery({
    queryKey: [
      'admin-agents',
      'list',
      page,
      PAGE_SIZE,
      appliedKeyword,
      parsedAgentType,
      parsedTier,
      parsedStatus,
      parsedParentId,
    ],
    queryFn: async () => {
      const res = await listAdminAgents({
        p: page,
        page_size: PAGE_SIZE,
        keyword: appliedKeyword || undefined,
        agent_type: parsedAgentType,
        tier: parsedTier,
        status: parsedStatus,
        parent_agent_id: parsedParentId,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load agents'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const toggleStatusMutation = useMutation({
    mutationFn: async ({
      userId,
      nextStatus,
    }: {
      userId: number
      nextStatus: number
    }) =>
      requireServerSuccess(
        await updateAdminAgent(userId, { status: nextStatus })
      ),
    onSuccess: (_res, variables) => {
      toast.success(
        variables.nextStatus === AGENT_STATUS.FROZEN
          ? t('Agent frozen successfully')
          : t('Agent activated successfully')
      )
      setStatusToggleTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to update agent status'))
      setStatusToggleTarget(null)
    },
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedParent = draftParentId.trim()
    if (trimmedParent && parseNonNegativeIntInput(trimmedParent) === undefined) {
      toast.error(
        t('Parent Agent User ID must be 0 (top-level) or a valid User ID')
      )
      return
    }
    setAppliedKeyword(draftKeyword.trim())
    setAppliedParentId(trimmedParent)
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftKeyword('')
    setAppliedKeyword('')
    setDraftParentId('')
    setAppliedParentId('')
    setAgentTypeFilter(ALL_VALUE)
    setTierFilter(ALL_VALUE)
    setStatusFilter(ALL_VALUE)
    setPage(1)
  }

  const hasFilters =
    Boolean(appliedKeyword) ||
    Boolean(appliedParentId) ||
    agentTypeFilter !== ALL_VALUE ||
    tierFilter !== ALL_VALUE ||
    statusFilter !== ALL_VALUE

  const items = agentsQuery.data?.items ?? []
  const total = agentsQuery.data?.total ?? 0

  return (
    <div className='space-y-4'>
      {/* Filter Toolbar */}
      <form
        onSubmit={handleApplySearch}
        className='border-border bg-card flex flex-wrap items-center gap-2 rounded-[2px] border p-3'
      >
        <Input
          type='text'
          value={draftKeyword}
          onChange={(e) => setDraftKeyword(e.target.value)}
          placeholder={t('Search User ID, username, company, or remark...')}
          aria-label={t('Search agents')}
          className='h-8 min-w-[200px] flex-1 rounded-[2px] text-xs'
        />
        <Input
          type='number'
          min={0}
          value={draftParentId}
          onChange={(e) => setDraftParentId(e.target.value)}
          placeholder={t('Parent Agent ID')}
          aria-label={t('Filter by parent agent ID')}
          className='h-8 w-36 rounded-[2px] font-mono text-xs'
        />
        <Select
          value={agentTypeFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setAgentTypeFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-36 rounded-[2px] text-xs'
            aria-label={t('Filter by agent mode')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Modes')}</SelectItem>
              <SelectItem value={AGENT_TYPE.PERSONAL}>
                {t('Personal')}
              </SelectItem>
              <SelectItem value={AGENT_TYPE.ENTERPRISE}>
                {t('Enterprise')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={tierFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setTierFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-32 rounded-[2px] text-xs'
            aria-label={t('Filter by tier')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Tiers')}</SelectItem>
              {TIERS.map((tier) => (
                <SelectItem key={tier} value={String(tier)}>
                  {t('Tier {{tier}}', { tier })}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setStatusFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-32 rounded-[2px] text-xs'
            aria-label={t('Filter by status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Statuses')}</SelectItem>
              <SelectItem value={String(AGENT_STATUS.ACTIVE)}>
                {t('Active')}
              </SelectItem>
              <SelectItem value={String(AGENT_STATUS.FROZEN)}>
                {t('Frozen')}
              </SelectItem>
              <SelectItem value={String(AGENT_STATUS.DISABLED)}>
                {t('Disabled')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='submit'
          variant='outline'
          size='sm'
          className='h-8 rounded-[2px] font-mono text-xs'
        >
          <Search className='size-3.5' aria-hidden='true' />
          {t('Search')}
        </Button>

        {hasFilters ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-8 rounded-[2px] font-mono text-xs'
            onClick={handleResetFilters}
          >
            <RotateCcw className='size-3.5' aria-hidden='true' />
            {t('Reset')}
          </Button>
        ) : null}

        <Button
          type='button'
          size='sm'
          onClick={onCreateAgent}
          className='ml-auto h-8 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
        >
          <Plus className='size-3.5' aria-hidden='true' />
          {t('Authorize Agent')}
        </Button>
      </form>

      {/* Table Surface */}
      <div className='border-border bg-card rounded-[2px] border'>
        {agentsQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['row-1', 'row-2', 'row-3', 'row-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {agentsQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load agents')}
              description={
                agentsQuery.error instanceof Error
                  ? agentsQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void agentsQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!agentsQuery.isLoading && !agentsQuery.isError && items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Agents Found')}
              description={
                hasFilters
                  ? t('No agents matched the current filters.')
                  : t(
                      'Authorize your first agent to start multi-level distribution.'
                    )
              }
            />
          </div>
        ) : null}

        {!agentsQuery.isLoading && !agentsQuery.isError && items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Agent')}</TableHead>
                  <TableHead>{t('Mode / Tier / Status')}</TableHead>
                  <TableHead>{t('Parent Agent')}</TableHead>
                  <TableHead>{t('Authority & Caps')}</TableHead>
                  <TableHead>{t('Commission Rates')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Team / Commission')}
                  </TableHead>
                  <TableHead>{t('Group / Remark')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((agent) => {
                  const rateText = formatCommissionRateMap(
                    agent.commission_rates
                  )
                  const isFrozenOrDisabled =
                    agent.status !== AGENT_STATUS.ACTIVE
                  const isEnterprise =
                    agent.agent_type === AGENT_TYPE.ENTERPRISE
                  const companyLabel =
                    agent.company_name?.trim() || agent.brand_name?.trim() || ''

                  return (
                    <TableRow key={agent.user_id}>
                      <TableCell>
                        <div className='flex flex-col gap-0.5'>
                          <div className='flex items-center gap-1.5'>
                            <span className='font-medium'>
                              {agent.username || `#${agent.user_id}`}
                            </span>
                            <span className='text-muted-foreground font-mono text-xs'>
                              #{agent.user_id}
                            </span>
                          </div>
                          {companyLabel ? (
                            <span className='text-info text-xs font-medium'>
                              {companyLabel}
                            </span>
                          ) : null}
                          {agent.display_name &&
                          agent.display_name !== agent.username ? (
                            <span className='text-muted-foreground text-xs'>
                              {agent.display_name}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <AgentTypeBadge agentType={agent.agent_type} />
                          <AgentTierBadge
                            tier={agent.tier}
                            status={agent.status}
                          />
                          <AgentStatusBadge status={agent.status} />
                        </div>
                      </TableCell>
                      <TableCell>
                        {agent.parent_agent_id > 0 ? (
                          <button
                            type='button'
                            className='text-foreground hover:text-[var(--rainuo-accent)] inline-flex items-center gap-1 font-mono text-xs underline-offset-2 hover:underline'
                            onClick={() =>
                              onInspectLineage(agent.parent_agent_id)
                            }
                          >
                            {agent.parent_agent_name
                              ? `${agent.parent_agent_name} #${agent.parent_agent_id}`
                              : `#${agent.parent_agent_id}`}
                          </button>
                        ) : (
                          <span className='text-muted-foreground font-mono text-xs'>
                            {t('Top-Level')}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col gap-0.5 text-xs'>
                          <span>
                            {agent.can_create_sub_agent
                              ? t('Can Recruit Sub-Agents')
                              : t('Direct Users Only')}
                          </span>
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            {t('Max Sub Tier: L{{tier}}', {
                              tier: agent.effective_max_sub_tier,
                            })}
                          </span>
                          {isEnterprise ? (
                            <span className='text-muted-foreground font-mono text-[11px]'>
                              {t('Codes: {{codes}} · Seats: {{seats}}', {
                                codes: agent.effective_max_codes ?? 0,
                                seats: agent.effective_max_seats ?? 0,
                              })}
                              {agent.can_allocate_quota
                                ? ` · ${t('Quota Alloc')}`
                                : ''}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        {rateText ? (
                          <span className='font-mono text-xs'>{rateText}</span>
                        ) : (
                          <span className='text-muted-foreground text-xs'>
                            {t('Platform Default')}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex flex-col items-end gap-0.5 font-mono text-xs tabular-nums'>
                          <span className='font-semibold'>
                            {formatQuota(agent.total_commission_quota)}
                          </span>
                          <span className='text-muted-foreground text-[11px]'>
                            {t('{{sub}} sub · {{team}} team', {
                              sub: agent.total_sub_agents,
                              team: agent.total_team_users,
                            })}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex max-w-[180px] flex-col gap-1'>
                          {agent.default_invitee_group ? (
                            <GroupBadge
                              group={agent.default_invitee_group}
                              className='w-fit font-normal'
                            />
                          ) : null}
                          {agent.remark ? (
                            <LongText className='text-muted-foreground max-w-[160px] text-xs'>
                              {agent.remark}
                            </LongText>
                          ) : null}
                          {!agent.default_invitee_group && !agent.remark ? (
                            <span className='text-muted-foreground text-xs'>
                              —
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex items-center justify-end gap-1'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => onInspectLineage(agent.user_id)}
                          >
                            <GitBranch
                              className='size-3.5'
                              aria-hidden='true'
                            />
                            {t('Lineage')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => onEditAgent(agent)}
                          >
                            <Pencil className='size-3.5' aria-hidden='true' />
                            {t('Edit')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => setStatusToggleTarget(agent)}
                          >
                            {isFrozenOrDisabled ? (
                              <>
                                <Unlock
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                                {t('Activate')}
                              </>
                            ) : (
                              <>
                                <Snowflake
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                                {t('Freeze')}
                              </>
                            )}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <TablePagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              isFetching={agentsQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(statusToggleTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setStatusToggleTarget(null)
        }}
        destructive={statusToggleTarget?.status === AGENT_STATUS.ACTIVE}
        title={
          statusToggleTarget?.status === AGENT_STATUS.ACTIVE
            ? t('Freeze Agent')
            : t('Activate Agent')
        }
        desc={
          statusToggleTarget?.status === AGENT_STATUS.ACTIVE
            ? t(
                'Freeze agent {{username}} (#{{id}})? Their active sub-agent invite codes will be revoked immediately and future commission payouts will follow the inactive ancestor policy.',
                {
                  username: statusToggleTarget?.username ?? '',
                  id: statusToggleTarget?.user_id ?? 0,
                }
              )
            : t('Restore agent {{username}} (#{{id}}) to Active status?', {
                username: statusToggleTarget?.username ?? '',
                id: statusToggleTarget?.user_id ?? 0,
              })
        }
        confirmText={
          statusToggleTarget?.status === AGENT_STATUS.ACTIVE
            ? t('Freeze Agent')
            : t('Activate Agent')
        }
        isLoading={toggleStatusMutation.isPending}
        handleConfirm={() => {
          if (!statusToggleTarget) return
          const nextStatus =
            statusToggleTarget.status === AGENT_STATUS.ACTIVE
              ? AGENT_STATUS.FROZEN
              : AGENT_STATUS.ACTIVE
          toggleStatusMutation.mutate({
            userId: statusToggleTarget.user_id,
            nextStatus,
          })
        }}
      />
    </div>
  )
}
