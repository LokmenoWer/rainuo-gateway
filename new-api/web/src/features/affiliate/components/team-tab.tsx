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
import {
  ChevronDown,
  ChevronRight,
  GitFork,
  List,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Settings2,
  UserPlus,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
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
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getAffiliateTeamTree, listAffiliateTeam } from '../api'
import {
  AFFILIATE_PERM,
  AGENT_TYPE,
  DEFAULT_AFFILIATE_PAGE_SIZE,
  getAgentStatusMeta,
  hasAffiliatePermission,
  isEnterpriseAgentOverview,
} from '../constants'
import type {
  AffiliateOverviewResponse,
  AffiliateTeamMemberDTO,
} from '../types'
import { AllocateQuotaDialog } from './allocations-tab'
import { AffiliatePaginationBar } from './pagination-bar'
import { EditSubAgentDialog, PromoteSubAgentDialog } from './sub-agent-dialogs'

interface TreeBranchState {
  items: AffiliateTeamMemberDTO[]
  total: number
  page: number
  loading: boolean
  error?: string
}

interface TeamTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
  onChanged: () => void
}

const TREE_PAGE_SIZE = 20
const USER_STATUS_ENABLED = 1

export function TeamTab({ overview, agentId, onChanged }: TeamTabProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const canViewTree = hasAffiliatePermission(overview, AFFILIATE_PERM.TEAM_TREE)
  const canManageSubAgents = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.SUB_AGENTS_MANAGE
  )
  const isEnterprise = isEnterpriseAgentOverview(overview)
  const canQuickAllocate = Boolean(
    isEnterprise &&
    hasAffiliatePermission(overview, AFFILIATE_PERM.ALLOCATIONS_WRITE) &&
    overview.enterprise_quota_allocation_enabled &&
    overview.agent?.can_allocate_quota
  )

  const [viewMode, setViewMode] = useState<'list' | 'tree'>('list')
  const [levelFilter, setLevelFilter] = useState<string>('all')
  const [roleFilter, setRoleFilter] = useState<'all' | 'agent' | 'user'>('all')
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebounce(keyword.trim(), 300)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)

  const [promotingMember, setPromotingMember] =
    useState<AffiliateTeamMemberDTO | null>(null)
  const [editingMember, setEditingMember] =
    useState<AffiliateTeamMemberDTO | null>(null)
  const [allocatingMember, setAllocatingMember] =
    useState<AffiliateTeamMemberDTO | null>(null)

  const effectiveViewMode = canViewTree ? viewMode : 'list'

  // Lazy-loaded org tree state keyed by parent_id
  const [branches, setBranches] = useState<Record<number, TreeBranchState>>({})
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set())
  const [treeRevision, setTreeRevision] = useState(0)
  const treeRevisionRef = useRef(0)

  const maxDepth = Math.max(1, overview.max_agent_depth || 1)
  const depths = Array.from({ length: maxDepth }, (_, idx) => idx + 1)

  const canPromoteDirect = Boolean(
    canManageSubAgents &&
    overview.is_agent &&
    overview.agent?.can_create_sub_agent &&
    overview.agent.tier + 1 <= overview.agent.effective_max_sub_tier
  )

  const teamQuery = useQuery({
    queryKey: [
      'affiliate',
      'team',
      agentId ?? 0,
      { levelFilter, roleFilter, debouncedKeyword, page, pageSize },
    ],
    queryFn: async () => {
      const res = await listAffiliateTeam(
        {
          level:
            levelFilter === 'all'
              ? undefined
              : Number.parseInt(levelFilter, 10),
          role: roleFilter === 'all' ? undefined : roleFilter,
          keyword: debouncedKeyword || undefined,
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load team members'))
      }
      return res.data
    },
    enabled: effectiveViewMode === 'list',
    retry: false,
  })

  const loadTreeChildren = useCallback(
    async (parentId: number, targetPage: number, append: boolean) => {
      const requestRevision = treeRevisionRef.current
      setBranches((prev) => ({
        ...prev,
        [parentId]: {
          items: append ? (prev[parentId]?.items ?? []) : [],
          total: prev[parentId]?.total ?? 0,
          page: append ? (prev[parentId]?.page ?? 0) : 0,
          loading: true,
          error: undefined,
        },
      }))

      try {
        const res = await getAffiliateTeamTree(
          {
            parent_id: parentId,
            p: targetPage,
            page_size: TREE_PAGE_SIZE,
          },
          agentId
        )
        if (treeRevisionRef.current !== requestRevision) return
        if (!res.success || !res.data) {
          throw createServerError(res, t('Failed to load downline branch'))
        }
        const payload = res.data
        setBranches((prev) => {
          if (treeRevisionRef.current !== requestRevision) return prev
          const existing = append ? (prev[parentId]?.items ?? []) : []
          const seenIds = new Set(existing.map((item) => item.user_id))
          const merged = [
            ...existing,
            ...payload.items.filter((item) => !seenIds.has(item.user_id)),
          ]
          return {
            ...prev,
            [parentId]: {
              items: merged,
              total: payload.total,
              page: payload.page,
              loading: false,
              error: undefined,
            },
          }
        })
      } catch (error) {
        if (treeRevisionRef.current !== requestRevision) return
        const message =
          error instanceof Error
            ? error.message
            : t('Failed to load downline branch')
        setBranches((prev) => {
          if (treeRevisionRef.current !== requestRevision) return prev
          return {
            ...prev,
            [parentId]: {
              items: prev[parentId]?.items ?? [],
              total: prev[parentId]?.total ?? 0,
              page: prev[parentId]?.page ?? 0,
              loading: false,
              error: message,
            },
          }
        })
      }
    },
    [agentId, t]
  )

  useEffect(() => {
    if (effectiveViewMode === 'tree' && overview.user_id > 0) {
      void loadTreeChildren(overview.user_id, 1, false)
    }
  }, [effectiveViewMode, overview.user_id, treeRevision, loadTreeChildren])

  const handleToggleTreeNode = useCallback(
    (node: AffiliateTeamMemberDTO) => {
      const willExpand = !expandedIds.has(node.user_id)
      setExpandedIds((prev) => {
        const next = new Set(prev)
        if (next.has(node.user_id)) {
          next.delete(node.user_id)
        } else {
          next.add(node.user_id)
        }
        return next
      })
      const existingBranch = branches[node.user_id]
      if (
        willExpand &&
        (!existingBranch ||
          (Boolean(existingBranch.error) && existingBranch.items.length === 0))
      ) {
        void loadTreeChildren(node.user_id, 1, false)
      }
    },
    [branches, expandedIds, loadTreeChildren]
  )

  const handleLoadMoreTree = useCallback(
    (parentId: number) => {
      const current = branches[parentId]
      if (!current || current.loading) return
      void loadTreeChildren(parentId, (current.page || 0) + 1, true)
    },
    [branches, loadTreeChildren]
  )

  const handleRetryBranch = useCallback(
    (parentId: number) => {
      const current = branches[parentId]
      if (current?.loading) return
      const hasLoadedItems = (current?.items.length ?? 0) > 0
      const nextPage = hasLoadedItems ? (current?.page || 0) + 1 : 1
      void loadTreeChildren(parentId, nextPage, hasLoadedItems)
    },
    [branches, loadTreeChildren]
  )

  const handleRefresh = () => {
    if (effectiveViewMode === 'list') {
      void teamQuery.refetch()
    } else {
      treeRevisionRef.current += 1
      setBranches({})
      setExpandedIds(new Set())
      setTreeRevision((rev) => rev + 1)
    }
  }

  const handleSubAgentMutated = () => {
    void queryClient.invalidateQueries({ queryKey: ['affiliate', 'team'] })
    treeRevisionRef.current += 1
    setBranches({})
    setExpandedIds(new Set())
    setTreeRevision((rev) => rev + 1)
    onChanged()
  }

  const handleAllocated = () => {
    void queryClient.invalidateQueries({
      queryKey: ['affiliate', 'allocations'],
    })
    onChanged()
  }

  const columns: StaticDataTableColumn<AffiliateTeamMemberDTO>[] = [
    {
      id: 'member',
      header: t('Member'),
      cell: (row) => (
        <div className='min-w-0 space-y-0.5'>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='truncate text-sm font-medium'>
              {row.display_name || row.username}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              #{row.user_id}
            </span>
            {row.company_name ? (
              <Badge
                variant='outline'
                className='rounded-[2px] font-mono text-[10px]'
              >
                {row.company_name}
              </Badge>
            ) : null}
          </div>
          <div className='text-muted-foreground flex flex-wrap items-center gap-2 font-mono text-[11px]'>
            <span>@{row.username}</span>
            {row.email_masked ? <span>{row.email_masked}</span> : null}
          </div>
        </div>
      ),
    },
    {
      id: 'depth',
      header: t('Depth'),
      cell: (row) => (
        <Badge
          variant='outline'
          className='rounded-[2px] font-mono text-[11px] tabular-nums'
        >
          L{row.depth}
        </Badge>
      ),
    },
    {
      id: 'role',
      header: t('Role & Tier'),
      cell: (row) => {
        if (row.agent_tier > 0) {
          const statusMeta = getAgentStatusMeta(row.agent_status)
          return (
            <div className='flex flex-wrap items-center gap-1'>
              {row.agent_type === AGENT_TYPE.ENTERPRISE ? (
                <Badge
                  variant='default'
                  className='rounded-[2px] font-mono text-[10px] uppercase'
                >
                  {t('Enterprise')}
                </Badge>
              ) : null}
              <span className='lyber-flag'>
                {t('Tier {{tier}}', { tier: row.agent_tier })}
              </span>
              <StatusBadge
                label={t(statusMeta.labelKey)}
                variant={statusMeta.variant}
                copyable={false}
              />
            </div>
          )
        }
        return (
          <Badge
            variant='secondary'
            className='rounded-[2px] font-mono text-[10px] uppercase'
          >
            {t('Member')}
          </Badge>
        )
      },
    },
    {
      id: 'network',
      header: t('Network'),
      cell: (row) => (
        <div className='font-mono text-xs tabular-nums'>
          <span>
            {t('Direct {{count}}', {
              count: formatNumber(row.direct_invite_count, locale),
            })}
          </span>
          {row.team_user_count > 0 || row.sub_agent_count > 0 ? (
            <div className='text-muted-foreground text-[11px]'>
              {t('Team {{team}} · Sub {{sub}}', {
                team: formatNumber(row.team_user_count, locale),
                sub: formatNumber(row.sub_agent_count, locale),
              })}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'commission',
      header: t('Commission Contributed'),
      cell: (row) => (
        <span className='font-mono text-xs font-semibold tabular-nums'>
          {formatQuota(row.commission_contributed)}
        </span>
      ),
    },
    {
      id: 'joined',
      header: t('Joined'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {formatTimestampToDate(row.created_at)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: t('Actions'),
      className: 'text-right',
      cellClassName: 'text-right',
      cell: (row) => {
        const showEditSub =
          canManageSubAgents &&
          row.depth === 1 &&
          overview.is_agent &&
          row.agent_tier > 0
        const showPromote =
          row.depth === 1 &&
          overview.is_agent &&
          row.agent_tier === 0 &&
          canPromoteDirect
        const showAllocate =
          canQuickAllocate && row.status === USER_STATUS_ENABLED

        if (!showEditSub && !showPromote && !showAllocate) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }

        return (
          <div className='flex items-center justify-end gap-1.5'>
            {showAllocate ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => setAllocatingMember(row)}
              >
                <Send className='size-3' aria-hidden='true' />
                {t('Allocate')}
              </Button>
            ) : null}
            {showEditSub ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => setEditingMember(row)}
              >
                <Settings2 className='size-3' aria-hidden='true' />
                {t('Edit Sub-Agent')}
              </Button>
            ) : null}
            {showPromote ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                disabled={row.status !== USER_STATUS_ENABLED}
                onClick={() => setPromotingMember(row)}
              >
                <UserPlus className='size-3' aria-hidden='true' />
                {t('Promote')}
              </Button>
            ) : null}
          </div>
        )
      },
    },
  ]

  const listItems = teamQuery.data?.items ?? []
  const listTotal = teamQuery.data?.total ?? 0
  const rootBranch = branches[overview.user_id]

  return (
    <div className='space-y-4'>
      {/* Toolbar */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3.5'>
        <div className='flex flex-wrap items-center gap-2'>
          {/* View mode switcher */}
          <div className='border-border bg-muted/40 inline-flex rounded-[2px] border p-0.5'>
            <Button
              type='button'
              size='xs'
              variant={effectiveViewMode === 'list' ? 'default' : 'ghost'}
              onClick={() => setViewMode('list')}
              className='rounded-[2px]'
            >
              <List className='size-3.5' aria-hidden='true' />
              {t('List View')}
            </Button>
            {canViewTree ? (
              <Button
                type='button'
                size='xs'
                variant={effectiveViewMode === 'tree' ? 'default' : 'ghost'}
                onClick={() => setViewMode('tree')}
                className='rounded-[2px]'
              >
                <GitFork className='size-3.5' aria-hidden='true' />
                {t('Org Tree')}
              </Button>
            ) : null}
          </div>

          {effectiveViewMode === 'list' ? (
            <>
              <Select
                items={[
                  { value: 'all', label: t('All Levels') },
                  ...depths.map((level) => ({
                    value: String(level),
                    label: t('Level {{level}}', { level }),
                  })),
                ]}
                value={levelFilter}
                onValueChange={(value) => {
                  if (value) {
                    setLevelFilter(value)
                    setPage(1)
                  }
                }}
              >
                <SelectTrigger className='h-8 w-32 rounded-[2px] font-mono text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='all'>{t('All Levels')}</SelectItem>
                    {depths.map((level) => (
                      <SelectItem key={level} value={String(level)}>
                        {t('Level {{level}}', { level })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                items={[
                  { value: 'all', label: t('All Roles') },
                  { value: 'agent', label: t('Agents Only') },
                  { value: 'user', label: t('Standard Users') },
                ]}
                value={roleFilter}
                onValueChange={(value) => {
                  if (value === 'all' || value === 'agent' || value === 'user') {
                    setRoleFilter(value)
                    setPage(1)
                  }
                }}
              >
                <SelectTrigger className='h-8 w-36 rounded-[2px] font-mono text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='all'>{t('All Roles')}</SelectItem>
                    <SelectItem value='agent'>{t('Agents Only')}</SelectItem>
                    <SelectItem value='user'>{t('Standard Users')}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <div className='relative w-56'>
                <Search
                  className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
                  aria-hidden='true'
                />
                <Input
                  value={keyword}
                  onChange={(event) => {
                    setKeyword(event.target.value)
                    setPage(1)
                  }}
                  placeholder={t('Search username or ID...')}
                  className='h-8 rounded-[2px] pl-8 font-mono text-xs'
                />
              </div>
            </>
          ) : null}
        </div>

        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={handleRefresh}
          disabled={
            effectiveViewMode === 'list'
              ? teamQuery.isFetching
              : Boolean(rootBranch?.loading)
          }
        >
          <RefreshCw
            className={cn(
              'size-3.5',
              ((effectiveViewMode === 'list' && teamQuery.isFetching) ||
                (effectiveViewMode === 'tree' && rootBranch?.loading)) &&
                'animate-spin'
            )}
            aria-hidden='true'
          />
          {t('Refresh')}
        </Button>
      </div>

      {/* Flat List View */}
      {effectiveViewMode === 'list' ? (
        <>
          {teamQuery.isLoading ? (
            <div className='space-y-2'>
              {['team-1', 'team-2', 'team-3', 'team-4'].map((key) => (
                <Skeleton key={key} className='h-12 w-full rounded-[2px]' />
              ))}
            </div>
          ) : null}

          {teamQuery.isError ? (
            <ErrorState
              title={t('Failed to load team members')}
              description={
                teamQuery.error instanceof Error
                  ? teamQuery.error.message
                  : undefined
              }
              onRetry={() => void teamQuery.refetch()}
            />
          ) : null}

          {!teamQuery.isLoading && !teamQuery.isError ? (
            <div className='space-y-3'>
              <StaticDataTable
                columns={columns}
                data={listItems}
                getRowKey={(row) => row.user_id}
                className='rounded-[2px]'
                empty={listItems.length === 0}
                emptyContent={
                  <EmptyState
                    icon={Users}
                    title={t('No team members found')}
                    description={t(
                      'Invite users or adjust filters to see your downline network.'
                    )}
                  />
                }
              />
              {listTotal > 0 ? (
                <AffiliatePaginationBar
                  page={page}
                  pageSize={pageSize}
                  total={listTotal}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next)
                    setPage(1)
                  }}
                  disabled={teamQuery.isFetching}
                />
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Interactive Org Tree View */}
      {effectiveViewMode === 'tree' ? (
        <div className='border-border bg-card rounded-[2px] border p-4'>
          <div className='border-border bg-muted/20 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border px-3 py-2.5'>
            <div className='flex items-center gap-2'>
              <span className='lyber-flag'>
                {overview.is_agent && overview.agent
                  ? t('You · Tier {{tier}} Agent', {
                      tier: overview.agent.tier,
                    })
                  : t('You · Root Referrer')}
              </span>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {t('Total team: {{total}} · Direct: {{direct}}', {
                  total: formatNumber(overview.team_total_users, locale),
                  direct: formatNumber(overview.aff_count, locale),
                })}
              </span>
            </div>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {t('Max depth: L{{depth}}', { depth: maxDepth })}
            </span>
          </div>

          {rootBranch?.loading && rootBranch.items.length === 0 ? (
            <div className='space-y-2'>
              {['tree-1', 'tree-2', 'tree-3'].map((key) => (
                <Skeleton key={key} className='h-12 w-full rounded-[2px]' />
              ))}
            </div>
          ) : null}

          {rootBranch?.error && rootBranch.items.length === 0 ? (
            <ErrorState
              title={t('Failed to load organization tree')}
              description={rootBranch.error}
              onRetry={() => void loadTreeChildren(overview.user_id, 1, false)}
            />
          ) : null}

          {!rootBranch?.loading &&
          !rootBranch?.error &&
          (rootBranch?.items.length ?? 0) === 0 ? (
            <EmptyState
              icon={GitFork}
              title={t('No direct downline members yet')}
              description={t(
                'Share an invite code to start building your multi-level network.'
              )}
            />
          ) : null}

          {rootBranch && rootBranch.items.length > 0 ? (
            <div className='space-y-2'>
              {rootBranch.items.map((node) => (
                <TreeBranchNode
                  key={node.user_id}
                  node={node}
                  branches={branches}
                  expandedIds={expandedIds}
                  isCurrentUserAgent={overview.is_agent}
                  canManageSubAgents={canManageSubAgents}
                  canPromoteDirect={canPromoteDirect}
                  canQuickAllocate={canQuickAllocate}
                  locale={locale}
                  onToggle={handleToggleTreeNode}
                  onLoadMore={handleLoadMoreTree}
                  onRetryBranch={handleRetryBranch}
                  onPromote={setPromotingMember}
                  onEditSubAgent={setEditingMember}
                  onAllocate={setAllocatingMember}
                />
              ))}

              {rootBranch.error ? (
                <div className='border-destructive/30 bg-destructive/10 text-destructive flex items-center justify-between rounded-[2px] border px-3 py-2 text-xs'>
                  <span>{rootBranch.error}</span>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={() => handleRetryBranch(overview.user_id)}
                  >
                    {t('Retry')}
                  </Button>
                </div>
              ) : null}

              {rootBranch.items.length < rootBranch.total ? (
                <div className='pt-2'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    disabled={rootBranch.loading}
                    onClick={() => handleLoadMoreTree(overview.user_id)}
                  >
                    {rootBranch.loading ? (
                      <Loader2
                        className='size-3.5 animate-spin'
                        aria-hidden='true'
                      />
                    ) : null}
                    {t('Load more ({{loaded}} / {{total}})', {
                      loaded: rootBranch.items.length,
                      total: rootBranch.total,
                    })}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <PromoteSubAgentDialog
        member={promotingMember}
        overview={overview}
        agentId={agentId}
        onOpenChange={(open) => {
          if (!open) setPromotingMember(null)
        }}
        onSuccess={handleSubAgentMutated}
      />

      <EditSubAgentDialog
        member={editingMember}
        overview={overview}
        agentId={agentId}
        onOpenChange={(open) => {
          if (!open) setEditingMember(null)
        }}
        onSuccess={handleSubAgentMutated}
      />

      <AllocateQuotaDialog
        open={Boolean(allocatingMember)}
        onOpenChange={(open) => {
          if (!open) setAllocatingMember(null)
        }}
        overview={overview}
        agentId={agentId}
        presetTargetUserId={allocatingMember?.user_id}
        presetTargetLabel={
          allocatingMember
            ? `${allocatingMember.display_name || allocatingMember.username} (@${allocatingMember.username})`
            : undefined
        }
        onSuccess={handleAllocated}
      />
    </div>
  )
}

interface TreeBranchNodeProps {
  node: AffiliateTeamMemberDTO
  branches: Record<number, TreeBranchState>
  expandedIds: Set<number>
  isCurrentUserAgent: boolean
  canManageSubAgents: boolean
  canPromoteDirect: boolean
  canQuickAllocate: boolean
  locale: Intl.LocalesArgument
  onToggle: (node: AffiliateTeamMemberDTO) => void
  onLoadMore: (parentId: number) => void
  onRetryBranch: (parentId: number) => void
  onPromote: (node: AffiliateTeamMemberDTO) => void
  onEditSubAgent: (node: AffiliateTeamMemberDTO) => void
  onAllocate: (node: AffiliateTeamMemberDTO) => void
}

function TreeBranchNode({
  node,
  branches,
  expandedIds,
  isCurrentUserAgent,
  canManageSubAgents,
  canPromoteDirect,
  canQuickAllocate,
  locale,
  onToggle,
  onLoadMore,
  onRetryBranch,
  onPromote,
  onEditSubAgent,
  onAllocate,
}: TreeBranchNodeProps) {
  const { t } = useTranslation()
  const isExpanded = expandedIds.has(node.user_id)
  const childBranch = branches[node.user_id]
  const agentStatusMeta =
    node.agent_tier > 0 ? getAgentStatusMeta(node.agent_status) : null

  return (
    <div className='space-y-1.5'>
      <div className='border-border bg-background hover:bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border px-3 py-2.5 transition-colors'>
        <div className='flex min-w-0 items-center gap-2'>
          {node.has_children ? (
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-6 rounded-[2px]'
              onClick={() => onToggle(node)}
              aria-expanded={isExpanded}
              aria-label={
                isExpanded
                  ? t('Collapse {{username}}', { username: node.username })
                  : t('Expand {{username}}', { username: node.username })
              }
            >
              {isExpanded ? (
                <ChevronDown className='size-3.5' aria-hidden='true' />
              ) : (
                <ChevronRight className='size-3.5' aria-hidden='true' />
              )}
            </Button>
          ) : (
            <span className='inline-block size-6 shrink-0' aria-hidden='true' />
          )}

          <Badge
            variant='outline'
            className='shrink-0 rounded-[2px] font-mono text-[10px]'
          >
            L{node.depth}
          </Badge>

          <div className='min-w-0'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <span className='truncate text-sm font-medium'>
                {node.display_name || node.username}
              </span>
              <span className='text-muted-foreground font-mono text-xs'>
                @{node.username}
              </span>
              {node.agent_tier > 0 && agentStatusMeta ? (
                <>
                  {node.agent_type === AGENT_TYPE.ENTERPRISE ? (
                    <Badge
                      variant='default'
                      className='rounded-[2px] font-mono text-[10px] uppercase'
                    >
                      {t('Enterprise')}
                    </Badge>
                  ) : null}
                  <span className='lyber-flag'>
                    {t('Tier {{tier}}', { tier: node.agent_tier })}
                  </span>
                  <StatusBadge
                    label={t(agentStatusMeta.labelKey)}
                    variant={agentStatusMeta.variant}
                    copyable={false}
                  />
                </>
              ) : null}
            </div>
            {node.email_masked ? (
              <div className='text-muted-foreground font-mono text-[11px]'>
                {node.email_masked}
              </div>
            ) : null}
          </div>
        </div>

        <div className='flex flex-wrap items-center gap-3'>
          <div className='text-muted-foreground flex items-center gap-3 font-mono text-xs tabular-nums'>
            <span>
              {t('Direct: {{count}}', {
                count: formatNumber(node.direct_invite_count, locale),
              })}
            </span>
            <span>
              {t('Commission: {{amount}}', {
                amount: formatQuota(node.commission_contributed),
              })}
            </span>
          </div>

          <div className='flex items-center gap-1.5'>
            {canQuickAllocate && node.status === USER_STATUS_ENABLED ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => onAllocate(node)}
              >
                <Send className='size-3' aria-hidden='true' />
                {t('Allocate')}
              </Button>
            ) : null}
            {node.depth === 1 &&
            isCurrentUserAgent &&
            canManageSubAgents &&
            node.agent_tier > 0 ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => onEditSubAgent(node)}
              >
                <Settings2 className='size-3' aria-hidden='true' />
                {t('Edit Sub-Agent')}
              </Button>
            ) : null}
            {node.depth === 1 &&
            isCurrentUserAgent &&
            node.agent_tier === 0 &&
            canPromoteDirect ? (
              <Button
                type='button'
                variant='outline'
                size='xs'
                disabled={node.status !== USER_STATUS_ENABLED}
                onClick={() => onPromote(node)}
              >
                <UserPlus className='size-3' aria-hidden='true' />
                {t('Promote')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {isExpanded ? (
        <div className='border-border ml-4 space-y-1.5 border-l-2 pl-4 sm:ml-6 sm:pl-5'>
          {childBranch?.loading && childBranch.items.length === 0 ? (
            <div className='text-muted-foreground flex items-center gap-2 py-2 font-mono text-xs'>
              <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              <span>{t('Loading downline...')}</span>
            </div>
          ) : null}

          {childBranch?.error ? (
            <div className='border-destructive/30 bg-destructive/10 text-destructive flex items-center justify-between rounded-[2px] border px-3 py-2 text-xs'>
              <span>{childBranch.error}</span>
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => onRetryBranch(node.user_id)}
              >
                {t('Retry')}
              </Button>
            </div>
          ) : null}

          {childBranch?.items.map((child) => (
            <TreeBranchNode
              key={child.user_id}
              node={child}
              branches={branches}
              expandedIds={expandedIds}
              isCurrentUserAgent={isCurrentUserAgent}
              canManageSubAgents={canManageSubAgents}
              canPromoteDirect={canPromoteDirect}
              canQuickAllocate={canQuickAllocate}
              locale={locale}
              onToggle={onToggle}
              onLoadMore={onLoadMore}
              onRetryBranch={onRetryBranch}
              onPromote={onPromote}
              onEditSubAgent={onEditSubAgent}
              onAllocate={onAllocate}
            />
          ))}

          {childBranch && childBranch.items.length < childBranch.total ? (
            <Button
              type='button'
              variant='ghost'
              size='xs'
              disabled={childBranch.loading}
              onClick={() => onLoadMore(node.user_id)}
              className='font-mono text-xs'
            >
              {childBranch.loading ? (
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
              ) : null}
              {t('Load more ({{loaded}} / {{total}})', {
                loaded: childBranch.items.length,
                total: childBranch.total,
              })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
