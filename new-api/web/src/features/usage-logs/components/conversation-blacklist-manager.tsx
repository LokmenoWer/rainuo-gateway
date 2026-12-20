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
  Ban,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useMemo, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useMediaQuery } from '@/hooks'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatNumber,
  formatTimestampRelative,
  formatTimestampToDate,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  batchRevokeConversationBlacklists,
  deleteConversationBlacklist,
  getConversationBlacklists,
  updateConversationBlacklist,
} from '../api'
import type {
  ConversationBlacklist,
  ConversationBlacklistMatchType,
  ConversationBlacklistScope,
  ConversationBlacklistSource,
} from '../data/schema'
import {
  BLACKLIST_STATUS,
  formatBlacklistTokenDisplay,
  formatBlacklistUserDisplay,
  getBlacklistContextCount,
  getBlacklistEffectiveStatus,
  getBlacklistMatchTypeBadgeConfig,
  getBlacklistScopeBadgeConfig,
  getBlacklistSourceBadgeConfig,
  getBlacklistStatusBadgeConfig,
  truncateIdentifier,
} from '../lib/conversation-blacklist'
import { formatPreviewSnippet } from '../lib/raw-context-parser'
import type {
  ConversationBlacklistSort,
  GetConversationBlacklistsParams,
} from '../types'
import { ConversationBlacklistContextDialog } from './conversation-blacklist-context-dialog'
import {
  ConversationBlacklistDialog,
  type ConversationBlacklistDialogMode,
} from './conversation-blacklist-dialog'
import { useUsageLogsContext } from './usage-logs-provider'

interface BlacklistFilterDraft {
  keyword: string
  status: 'all' | 'active' | 'revoked' | 'expired'
  scope: 'all' | ConversationBlacklistScope
  source: 'all' | ConversationBlacklistSource
  match_type: 'all' | ConversationBlacklistMatchType
  sort: ConversationBlacklistSort
}

const EMPTY_FILTERS: BlacklistFilterDraft = {
  keyword: '',
  status: 'all',
  scope: 'all',
  source: 'all',
  match_type: 'all',
  sort: 'created_at_desc',
}

const PAGE_SIZE_OPTIONS = ['10', '20', '50', '100'] as const

const STATUS_PILLS = [
  { value: 'all', labelKey: 'All' },
  { value: 'active', labelKey: 'Active' },
  { value: 'revoked', labelKey: 'Revoked' },
  { value: 'expired', labelKey: 'Expired' },
] as const

const SCOPE_OPTIONS = [
  { value: 'all', labelKey: 'All Scopes' },
  { value: 'global', labelKey: 'Global' },
  { value: 'user', labelKey: 'User' },
  { value: 'token', labelKey: 'API Key' },
] as const

const SOURCE_OPTIONS = [
  { value: 'all', labelKey: 'All Sources' },
  { value: 'manual', labelKey: 'Manual' },
  { value: 'context_record', labelKey: 'Context Record' },
  { value: 'auto_request_filter', labelKey: 'Auto (Request Filter)' },
  { value: 'auto_upstream_cyber', labelKey: 'Upstream Cyber' },
  { value: 'auto_violation', labelKey: 'Auto Violation' },
] as const

const MATCH_TYPE_OPTIONS = [
  { value: 'all', labelKey: 'All Match Types' },
  { value: 'dual', labelKey: 'Dual' },
  { value: 'exact', labelKey: 'Exact Session' },
  { value: 'fingerprint', labelKey: 'Fingerprint' },
] as const

const SORT_OPTIONS = [
  { value: 'created_at_desc', labelKey: 'Newest First' },
  { value: 'created_at_asc', labelKey: 'Oldest First' },
  { value: 'hit_count_desc', labelKey: 'Most Hits' },
  { value: 'last_hit_at_desc', labelKey: 'Recently Hit' },
  { value: 'expires_at_asc', labelKey: 'Expiring Soon' },
] as const

function renderFormattedPreview(previewText?: string) {
  const parts = formatPreviewSnippet(previewText ?? '')
  if (parts.singleSnippet) {
    return (
      <p className='text-muted-foreground line-clamp-2 max-w-72 text-xs break-all'>
        {parts.singleSnippet}
      </p>
    )
  }
  if (parts.userSnippet || parts.replySnippet) {
    return (
      <div className='max-w-72 space-y-0.5 text-xs'>
        {parts.userSnippet && (
          <p className='text-foreground line-clamp-1 break-all'>
            <span className='text-muted-foreground mr-1 font-mono text-[10px]'>
              U:
            </span>
            {parts.userSnippet}
          </p>
        )}
        {parts.replySnippet && (
          <p className='text-muted-foreground line-clamp-1 break-all'>
            <span className='mr-1 font-mono text-[10px]'>A:</span>
            {parts.replySnippet}
          </p>
        )}
      </div>
    )
  }
  return null
}

export interface ConversationBlacklistManagerProps {
  onOpenRecordingSettings?: () => void
}

export function ConversationBlacklistManager(
  props: ConversationBlacklistManagerProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const isMobile = useMediaQuery('(max-width: 767px)')
  const { setSelectedUserId, setUserInfoDialogOpen } = useUsageLogsContext()

  const [draftFilters, setDraftFilters] =
    useState<BlacklistFilterDraft>(EMPTY_FILTERS)
  const [appliedFilters, setAppliedFilters] =
    useState<BlacklistFilterDraft>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [selectedIds, setSelectedIds] = useState<number[]>([])

  const [inspectingEntry, setInspectingEntry] =
    useState<ConversationBlacklist | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] =
    useState<ConversationBlacklistDialogMode>('create')
  const [editingEntry, setEditingEntry] =
    useState<ConversationBlacklist | null>(null)
  const [entryToDelete, setEntryToDelete] =
    useState<ConversationBlacklist | null>(null)
  const [batchRevokeOpen, setBatchRevokeOpen] = useState(false)

  const effectiveFilterParams = useMemo<
    Omit<GetConversationBlacklistsParams, 'p' | 'page_size'>
  >(() => {
    const params: Omit<GetConversationBlacklistsParams, 'p' | 'page_size'> = {}
    if (appliedFilters.keyword.trim()) {
      params.keyword = appliedFilters.keyword.trim()
    }
    if (appliedFilters.status !== 'all') {
      params.status = appliedFilters.status
    }
    if (appliedFilters.scope !== 'all') {
      params.scope = appliedFilters.scope
    }
    if (appliedFilters.source !== 'all') {
      params.source = appliedFilters.source
    }
    if (appliedFilters.match_type !== 'all') {
      params.match_type = appliedFilters.match_type
    }
    if (appliedFilters.sort !== 'created_at_desc') {
      params.sort = appliedFilters.sort
    }
    return params
  }, [appliedFilters])

  const hasDraftFilters = useMemo(
    () =>
      Boolean(
        draftFilters.keyword.trim() ||
        draftFilters.status !== 'all' ||
        draftFilters.scope !== 'all' ||
        draftFilters.source !== 'all' ||
        draftFilters.match_type !== 'all' ||
        draftFilters.sort !== 'created_at_desc' ||
        Object.keys(effectiveFilterParams).length > 0
      ),
    [draftFilters, effectiveFilterParams]
  )

  const { data, error, isError, isLoading, isFetching, refetch } = useQuery({
    queryKey: [
      'conversation-blacklists',
      page,
      pageSize,
      effectiveFilterParams,
    ],
    queryFn: async () => {
      const res = await getConversationBlacklists({
        p: page,
        page_size: pageSize,
        ...effectiveFilterParams,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to load conversation blacklist'))
      }
      return res
    },
  })

  const items = useMemo(() => data?.data?.items ?? [], [data?.data?.items])
  const total = data?.data?.total ?? 0
  const stats = data?.data?.stats ?? {
    active_count: 0,
    total_hits: 0,
    auto_blocked_count: 0,
  }
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const activeInspectingEntry = useMemo(() => {
    if (!inspectingEntry) return null
    return (
      items.find((item) => item.id === inspectingEntry.id) ?? inspectingEntry
    )
  }, [inspectingEntry, items])

  const visibleSelectedIds = useMemo(() => {
    const visibleIdSet = new Set(items.map((item) => item.id))
    return selectedIds.filter((id) => visibleIdSet.has(id))
  }, [items, selectedIds])

  const allCurrentSelected =
    items.length > 0 && visibleSelectedIds.length === items.length

  const invalidateBlacklistQueries = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['conversation-blacklists'] }),
      queryClient.invalidateQueries({ queryKey: ['conversation-blacklist'] }),
      queryClient.invalidateQueries({
        queryKey: ['conversation-blacklist-contexts'],
      }),
    ])
  }, [queryClient])

  const toggleStatusMutation = useMutation({
    mutationFn: async (vars: { id: number; nextStatus: 1 | 2 }) => {
      const res = await updateConversationBlacklist(vars.id, {
        status: vars.nextStatus,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to update blacklist rule'))
      }
      return res
    },
    onSuccess: async (res, vars) => {
      toast.success(
        vars.nextStatus === BLACKLIST_STATUS.REVOKED
          ? t('Blacklist rule revoked')
          : t('Blacklist rule reactivated')
      )
      if (res.data) {
        const updated = res.data
        setInspectingEntry((prev) =>
          prev?.id === updated.id ? { ...prev, ...updated } : prev
        )
      }
      await invalidateBlacklistQueries()
    },
    onError: (err) => {
      handleServerError(err, t('Failed to update blacklist rule'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await deleteConversationBlacklist(id)
      if (!res.success) {
        throw createServerError(res, t('Failed to delete blacklist rule'))
      }
      return res
    },
    onSuccess: async (_res, deletedId) => {
      toast.success(t('Blacklist rule deleted'))
      setEntryToDelete(null)
      setInspectingEntry((prev) => (prev?.id === deletedId ? null : prev))
      setSelectedIds((prev) => prev.filter((id) => id !== deletedId))
      if (items.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1))
      }
      await invalidateBlacklistQueries()
    },
    onError: (err) => {
      handleServerError(err, t('Failed to delete blacklist rule'))
    },
  })

  const batchRevokeMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      const res = await batchRevokeConversationBlacklists(ids)
      if (!res.success) {
        throw createServerError(res, t('Failed to revoke blacklist rules'))
      }
      return res
    },
    onSuccess: async (res) => {
      const revokedCount = res.data?.revoked ?? 0
      toast.success(
        t('Revoked {{count}} blacklist rules', { count: revokedCount })
      )
      setBatchRevokeOpen(false)
      setSelectedIds([])
      await invalidateBlacklistQueries()
    },
    onError: (err) => {
      handleServerError(err, t('Failed to revoke blacklist rules'))
    },
  })

  const applyImmediateFilter = useCallback(
    (patch: Partial<BlacklistFilterDraft>) => {
      setDraftFilters((prev) => ({ ...prev, ...patch }))
      setAppliedFilters((prev) => ({ ...prev, ...patch }))
      setPage(1)
      setSelectedIds([])
    },
    []
  )

  const handleApplyFilters = useCallback(() => {
    setAppliedFilters({
      ...draftFilters,
      keyword: draftFilters.keyword.trim(),
    })
    setPage(1)
    setSelectedIds([])
  }, [draftFilters])

  const handleResetFilters = useCallback(() => {
    setDraftFilters(EMPTY_FILTERS)
    setAppliedFilters(EMPTY_FILTERS)
    setPage(1)
    setSelectedIds([])
  }, [])

  const handleClearKeyword = useCallback(() => {
    setDraftFilters((prev) => ({ ...prev, keyword: '' }))
    if (appliedFilters.keyword) {
      setAppliedFilters((prev) => ({ ...prev, keyword: '' }))
      setPage(1)
      setSelectedIds([])
    }
  }, [appliedFilters.keyword])

  const handleFilterKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        handleApplyFilters()
      }
    },
    [handleApplyFilters]
  )

  const handleUserClick = useCallback(
    (userId: number) => {
      if (userId <= 0) return
      setSelectedUserId(userId)
      setUserInfoDialogOpen(true)
    },
    [setSelectedUserId, setUserInfoDialogOpen]
  )

  const handleToggleSelectAll = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedIds(items.map((item) => item.id))
      } else {
        setSelectedIds([])
      }
    },
    [items]
  )

  const handleToggleSelectRow = useCallback((id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) {
        return prev.includes(id) ? prev : [...prev, id]
      }
      return prev.filter((item) => item !== id)
    })
  }, [])

  const openCreateDialog = useCallback(() => {
    setEditingEntry(null)
    setDialogMode('create')
    setDialogOpen(true)
  }, [])

  const openEditDialog = useCallback((entry: ConversationBlacklist) => {
    setEditingEntry(entry)
    setDialogMode('edit')
    setDialogOpen(true)
  }, [])

  const scopeItems = useMemo(
    () =>
      SCOPE_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const sourceItems = useMemo(
    () =>
      SOURCE_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const matchTypeItems = useMemo(
    () =>
      MATCH_TYPE_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const sortItems = useMemo(
    () =>
      SORT_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const pageSizeItems = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: size,
        label: `${size} / ${t('Page')}`,
      })),
    [t]
  )

  const getStatusPillCount = (
    statusValue: 'all' | 'active' | 'revoked' | 'expired'
  ): number | undefined => {
    switch (statusValue) {
      case 'all':
        return stats.total_count
      case 'active':
        return stats.active_count
      case 'revoked':
        return stats.revoked_count
      case 'expired':
        return stats.expired_count
      default:
        return undefined
    }
  }

  const togglingEntryId = toggleStatusMutation.isPending
    ? toggleStatusMutation.variables?.id
    : null

  return (
    <div className='flex h-full min-h-0 flex-col gap-3'>
      {/* Interactive Summary Metric Cards */}
      <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
        <button
          type='button'
          aria-pressed={appliedFilters.status === 'active'}
          className='text-left focus-visible:outline-none'
          onClick={() =>
            applyImmediateFilter({
              status: appliedFilters.status === 'active' ? 'all' : 'active',
            })
          }
        >
          <Card
            className={cn(
              'hover:border-primary/40 py-3 shadow-none transition-colors',
              appliedFilters.status === 'active' &&
                'border-primary/60 ring-primary/20 ring-1'
            )}
          >
            <CardContent className='flex items-center justify-between px-4 py-0'>
              <div className='space-y-0.5'>
                <p className='text-muted-foreground text-xs'>
                  {t('Active Blocks')}
                </p>
                <p className='font-mono text-xl font-semibold tabular-nums'>
                  {formatNumber(stats.active_count, locale)}
                </p>
              </div>
              <Ban className='text-destructive size-5 shrink-0 opacity-80' />
            </CardContent>
          </Card>
        </button>

        <button
          type='button'
          aria-pressed={appliedFilters.sort === 'hit_count_desc'}
          className='text-left focus-visible:outline-none'
          onClick={() =>
            applyImmediateFilter({
              sort:
                appliedFilters.sort === 'hit_count_desc'
                  ? 'created_at_desc'
                  : 'hit_count_desc',
            })
          }
        >
          <Card
            className={cn(
              'hover:border-primary/40 py-3 shadow-none transition-colors',
              appliedFilters.sort === 'hit_count_desc' &&
                'border-primary/60 ring-primary/20 ring-1'
            )}
          >
            <CardContent className='flex items-center justify-between px-4 py-0'>
              <div className='space-y-0.5'>
                <p className='text-muted-foreground text-xs'>
                  {t('Total Blocked Hits')}
                </p>
                <p className='font-mono text-xl font-semibold tabular-nums'>
                  {formatNumber(stats.total_hits, locale)}
                </p>
              </div>
              <ShieldCheck className='text-primary size-5 shrink-0 opacity-80' />
            </CardContent>
          </Card>
        </button>

        <Card className='py-3 shadow-none'>
          <CardContent className='flex items-center justify-between px-4 py-0'>
            <div className='space-y-0.5'>
              <p className='text-muted-foreground text-xs'>
                {t('Auto-Blocked')}
              </p>
              <p className='font-mono text-xl font-semibold tabular-nums'>
                {formatNumber(stats.auto_blocked_count, locale)}
              </p>
            </div>
            <ShieldAlert className='text-warning size-5 shrink-0 opacity-80' />
          </CardContent>
        </Card>
      </div>

      {/* Quick Status Filter Pills */}
      <div
        role='group'
        aria-label={t('Status')}
        className='flex flex-wrap items-center gap-1.5'
      >
        <span className='text-muted-foreground mr-1 text-xs font-medium'>
          {t('Status')}:
        </span>
        {STATUS_PILLS.map((pill) => {
          const isActive = appliedFilters.status === pill.value
          const count = getStatusPillCount(pill.value)
          return (
            <Button
              key={pill.value}
              type='button'
              size='xs'
              variant={isActive ? 'default' : 'outline'}
              aria-pressed={isActive}
              className='h-7 gap-1 rounded-full px-3 text-xs'
              onClick={() => applyImmediateFilter({ status: pill.value })}
            >
              <span>{t(pill.labelKey)}</span>
              {count !== undefined && (
                <>
                  {' '}
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums',
                      isActive
                        ? 'text-primary-foreground/85'
                        : 'text-muted-foreground'
                    )}
                  >
                    ({formatNumber(count, locale)})
                  </span>
                </>
              )}
            </Button>
          )
        })}
      </div>

      {/* Filter & Action Toolbar */}
      <div className='flex flex-wrap items-center gap-2'>
        <div className='relative w-52 sm:w-64'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            value={draftFilters.keyword}
            onChange={(e) =>
              setDraftFilters((prev) => ({
                ...prev,
                keyword: e.target.value,
              }))
            }
            onKeyDown={handleFilterKeyDown}
            placeholder={t('Search session ID, user, preview, reason...')}
            aria-label={t('Keyword')}
            className='h-8 pr-7 pl-8 text-xs'
          />
          {draftFilters.keyword && (
            <Button
              type='button'
              variant='ghost'
              size='icon-xs'
              className='text-muted-foreground absolute top-1/2 right-1 h-6 w-6 -translate-y-1/2 p-0'
              aria-label={t('Clear')}
              onClick={handleClearKeyword}
            >
              <X className='size-3' aria-hidden='true' />
            </Button>
          )}
        </div>

        <Select
          items={scopeItems}
          value={draftFilters.scope}
          onValueChange={(value) => {
            if (
              value === 'all' ||
              value === 'global' ||
              value === 'user' ||
              value === 'token'
            ) {
              applyImmediateFilter({ scope: value })
            }
          }}
        >
          <SelectTrigger aria-label={t('Scope')} className='h-8 w-32 text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {scopeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={sourceItems}
          value={draftFilters.source}
          onValueChange={(value) => {
            if (
              value === 'all' ||
              value === 'manual' ||
              value === 'context_record' ||
              value === 'auto_request_filter' ||
              value === 'auto_upstream_cyber' ||
              value === 'auto_violation'
            ) {
              applyImmediateFilter({ source: value })
            }
          }}
        >
          <SelectTrigger aria-label={t('Source')} className='h-8 w-40 text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {sourceItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={matchTypeItems}
          value={draftFilters.match_type}
          onValueChange={(value) => {
            if (
              value === 'all' ||
              value === 'dual' ||
              value === 'exact' ||
              value === 'fingerprint'
            ) {
              applyImmediateFilter({ match_type: value })
            }
          }}
        >
          <SelectTrigger
            aria-label={t('Match Type')}
            className='h-8 w-36 text-xs'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {matchTypeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={sortItems}
          value={draftFilters.sort}
          onValueChange={(value) => {
            if (
              value === 'created_at_desc' ||
              value === 'created_at_asc' ||
              value === 'hit_count_desc' ||
              value === 'last_hit_at_desc' ||
              value === 'expires_at_asc'
            ) {
              applyImmediateFilter({ sort: value })
            }
          }}
        >
          <SelectTrigger aria-label={t('Sort')} className='h-8 w-36 text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {sortItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='button'
          size='sm'
          variant='default'
          className='h-8 gap-1.5'
          onClick={handleApplyFilters}
        >
          <Search className='size-3.5' />
          {t('Search')}
        </Button>

        {hasDraftFilters && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            className='h-8 gap-1.5'
            onClick={handleResetFilters}
          >
            <RotateCcw className='size-3.5' />
            {t('Reset')}
          </Button>
        )}

        <div className='ms-auto flex flex-wrap items-center gap-2'>
          {visibleSelectedIds.length > 0 && (
            <Button
              type='button'
              size='sm'
              variant='destructive'
              className='h-8 gap-1.5'
              disabled={batchRevokeMutation.isPending}
              onClick={() => setBatchRevokeOpen(true)}
            >
              <Ban className='size-3.5' />
              {t('Batch Revoke ({{count}})', {
                count: visibleSelectedIds.length,
              })}
            </Button>
          )}

          <Button
            type='button'
            size='sm'
            variant='outline'
            className='h-8 gap-1.5'
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw
              className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`}
            />
            {t('Refresh')}
          </Button>

          <Button
            type='button'
            size='sm'
            variant='default'
            className='h-8 gap-1.5'
            onClick={openCreateDialog}
          >
            <Plus className='size-3.5' />
            {t('Add Blacklist Rule')}
          </Button>
        </div>
      </div>

      {/* Desktop Table OR Mobile Card List */}
      {isMobile ? (
        <div className='min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5'>
          {isLoading && (
            <div className='bg-card text-muted-foreground flex h-32 items-center justify-center rounded-lg border text-xs'>
              {t('Loading...')}
            </div>
          )}
          {!isLoading && isError && (
            <div className='bg-card text-destructive flex h-32 items-center justify-center rounded-lg border px-4 text-center text-xs'>
              {getServerErrorMessage(
                error,
                t('Failed to load conversation blacklist')
              )}
            </div>
          )}
          {!isLoading && !isError && items.length === 0 && (
            <div className='bg-card text-muted-foreground flex h-32 items-center justify-center rounded-lg border text-xs'>
              {t('No conversation blacklist rules found.')}
            </div>
          )}
          {!isLoading &&
            !isError &&
            items.length > 0 &&
            items.map((entry) => {
              const effectiveStatus = getBlacklistEffectiveStatus(entry)
              const statusBadge = getBlacklistStatusBadgeConfig(entry)
              const scopeBadge = getBlacklistScopeBadgeConfig(entry.scope)
              const sourceBadge = getBlacklistSourceBadgeConfig(entry.source)
              const matchBadge = getBlacklistMatchTypeBadgeConfig(
                entry.match_type
              )
              const contextCount = getBlacklistContextCount(entry)
              const isChecked = visibleSelectedIds.includes(entry.id)
              const isRevoked = entry.status === BLACKLIST_STATUS.REVOKED
              const isInspecting = activeInspectingEntry?.id === entry.id
              const isRowToggling = togglingEntryId === entry.id

              return (
                <div
                  key={entry.id}
                  role='button'
                  tabIndex={0}
                  onClick={() => setInspectingEntry(entry)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setInspectingEntry(entry)
                    }
                  }}
                  className={cn(
                    'bg-card hover:border-primary/40 cursor-pointer space-y-2.5 rounded-lg border p-3 text-xs transition-colors',
                    isInspecting && 'border-primary/60 bg-primary/5',
                    effectiveStatus !== 'active' && 'opacity-75'
                  )}
                >
                  <div className='flex items-start justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <div
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={isChecked}
                          onCheckedChange={(checked) =>
                            handleToggleSelectRow(entry.id, Boolean(checked))
                          }
                          aria-label={t('Select rule {{id}}', { id: entry.id })}
                        />
                      </div>
                      <StatusBadge
                        label={t(statusBadge.labelKey)}
                        variant={statusBadge.variant}
                        size='sm'
                        copyable={false}
                      />
                      <StatusBadge
                        label={t(sourceBadge.labelKey)}
                        variant={sourceBadge.variant}
                        size='sm'
                        copyable={false}
                      />
                      <StatusBadge
                        label={t(scopeBadge.labelKey)}
                        variant={scopeBadge.variant}
                        size='sm'
                        copyable={false}
                      />
                      <StatusBadge
                        label={t(matchBadge.labelKey)}
                        variant={matchBadge.variant}
                        size='sm'
                        copyable={false}
                      />
                    </div>
                    {entry.model_name && (
                      <StatusBadge
                        label={entry.model_name}
                        autoColor={entry.model_name}
                        size='sm'
                        copyable={false}
                      />
                    )}
                  </div>

                  <div className='space-y-1'>
                    {entry.session_id && (
                      <div
                        className='flex items-center gap-1 font-mono text-xs'
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className='text-muted-foreground'>SID:</span>
                        <span className='truncate'>{entry.session_id}</span>
                        <CopyButton
                          value={entry.session_id}
                          variant='ghost'
                          size='sm'
                          className='h-5 w-5 shrink-0 p-0'
                          iconClassName='size-3'
                          aria-label={`${t('Copy to clipboard')} ${t('Session ID')}`}
                        />
                      </div>
                    )}
                    {!entry.session_id && entry.transcript_fingerprint && (
                      <div
                        className='flex items-center gap-1 font-mono text-xs'
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className='text-muted-foreground'>FP:</span>
                        <span>
                          {truncateIdentifier(entry.transcript_fingerprint, 18)}
                        </span>
                        <CopyButton
                          value={entry.transcript_fingerprint}
                          variant='ghost'
                          size='sm'
                          className='h-5 w-5 shrink-0 p-0'
                          iconClassName='size-3'
                          aria-label={`${t('Copy to clipboard')} ${t('Fingerprint')}`}
                        />
                      </div>
                    )}
                    {renderFormattedPreview(entry.preview_text)}
                    {entry.reason && (
                      <p className='text-muted-foreground line-clamp-2 break-all'>
                        {entry.reason}
                      </p>
                    )}
                  </div>

                  <div className='text-muted-foreground grid grid-cols-2 gap-1.5 border-t pt-2 text-[11px]'>
                    <div>
                      <span>{t('User')}: </span>
                      {entry.user_id > 0 ? (
                        <button
                          type='button'
                          className='text-primary hover:underline'
                          onClick={(e) => {
                            e.stopPropagation()
                            handleUserClick(entry.user_id)
                          }}
                        >
                          {formatBlacklistUserDisplay(entry)}
                        </button>
                      ) : (
                        <span>{formatBlacklistUserDisplay(entry)}</span>
                      )}
                    </div>
                    <div className='font-mono'>
                      <span>{t('Hits')}: </span>
                      <span className='text-foreground font-semibold'>
                        {formatNumber(entry.hit_count, locale)}
                      </span>
                    </div>
                    <div className='font-mono'>
                      <span>{t('Expires')}: </span>
                      <span>
                        {entry.expires_at > 0
                          ? formatTimestampToDate(entry.expires_at)
                          : t('Permanent')}
                      </span>
                    </div>
                    <div className='font-mono'>
                      <span>{t('Created')}: </span>
                      <span>{formatTimestampToDate(entry.created_at)}</span>
                    </div>
                  </div>

                  <div
                    className='flex flex-wrap items-center justify-between gap-1.5 border-t pt-2'
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Button
                      type='button'
                      size='xs'
                      variant={contextCount > 0 ? 'secondary' : 'outline'}
                      className='h-7 gap-1 px-2 text-xs'
                      onClick={() => setInspectingEntry(entry)}
                    >
                      <MessageSquareText className='size-3' />
                      {contextCount > 0
                        ? t('View Context ({{count}})', {
                            count: contextCount,
                          })
                        : t('View Context')}
                    </Button>
                    <div className='flex items-center gap-1'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 w-7 p-0'
                        title={t('Edit')}
                        aria-label={t('Edit')}
                        onClick={() => openEditDialog(entry)}
                      >
                        <Pencil className='size-3.5' />
                      </Button>
                      {isRevoked ? (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-7 w-7 p-0'
                          title={t('Reactivate')}
                          aria-label={t('Reactivate')}
                          disabled={isRowToggling}
                          onClick={() =>
                            toggleStatusMutation.mutate({
                              id: entry.id,
                              nextStatus: BLACKLIST_STATUS.ACTIVE,
                            })
                          }
                        >
                          {isRowToggling ? (
                            <Loader2 className='size-3.5 animate-spin' />
                          ) : (
                            <RotateCcw className='size-3.5' />
                          )}
                        </Button>
                      ) : (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-warning hover:text-warning h-7 w-7 p-0'
                          title={t('Revoke')}
                          aria-label={t('Revoke')}
                          disabled={isRowToggling}
                          onClick={() =>
                            toggleStatusMutation.mutate({
                              id: entry.id,
                              nextStatus: BLACKLIST_STATUS.REVOKED,
                            })
                          }
                        >
                          {isRowToggling ? (
                            <Loader2 className='size-3.5 animate-spin' />
                          ) : (
                            <Ban className='size-3.5' />
                          )}
                        </Button>
                      )}
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='text-destructive hover:text-destructive h-7 w-7 p-0'
                        title={t('Delete')}
                        aria-label={t('Delete')}
                        onClick={() => setEntryToDelete(entry)}
                      >
                        <Trash2 className='size-3.5' />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
        </div>
      ) : (
        <div className='bg-card min-h-0 flex-1 overflow-auto rounded-lg border'>
          <Table withContainer={false}>
            <TableHeader className='bg-muted/40 sticky top-0 z-10 backdrop-blur-xs'>
              <TableRow>
                <TableHead className='w-10'>
                  <Checkbox
                    checked={allCurrentSelected}
                    onCheckedChange={(checked) =>
                      handleToggleSelectAll(Boolean(checked))
                    }
                    aria-label={t('Select all rules')}
                    disabled={items.length === 0}
                  />
                </TableHead>
                <TableHead className='min-w-64'>
                  {t('Session / Fingerprint')}
                </TableHead>
                <TableHead className='w-44'>{t('Scope')}</TableHead>
                <TableHead className='w-48'>{t('Status & Source')}</TableHead>
                <TableHead className='w-36'>{t('Context')}</TableHead>
                <TableHead className='w-32'>{t('Hits')}</TableHead>
                <TableHead className='w-44'>{t('Expiration')}</TableHead>
                <TableHead className='w-32 text-end'>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className='[&>tr]:h-12'>
              {isLoading && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className='text-muted-foreground h-32 text-center text-xs'
                  >
                    {t('Loading...')}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && isError && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className='text-destructive h-32 text-center text-xs'
                  >
                    {getServerErrorMessage(
                      error,
                      t('Failed to load conversation blacklist')
                    )}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && !isError && items.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className='text-muted-foreground h-32 text-center text-xs'
                  >
                    {t('No conversation blacklist rules found.')}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                !isError &&
                items.length > 0 &&
                items.map((entry) => {
                  const effectiveStatus = getBlacklistEffectiveStatus(entry)
                  const statusBadge = getBlacklistStatusBadgeConfig(entry)
                  const scopeBadge = getBlacklistScopeBadgeConfig(entry.scope)
                  const sourceBadge = getBlacklistSourceBadgeConfig(
                    entry.source
                  )
                  const matchBadge = getBlacklistMatchTypeBadgeConfig(
                    entry.match_type
                  )
                  const contextCount = getBlacklistContextCount(entry)
                  const isChecked = visibleSelectedIds.includes(entry.id)
                  const isRevoked = entry.status === BLACKLIST_STATUS.REVOKED
                  const isInspecting = activeInspectingEntry?.id === entry.id
                  const isRowToggling = togglingEntryId === entry.id

                  return (
                    <TableRow
                      key={entry.id}
                      data-state={
                        isChecked || isInspecting ? 'selected' : undefined
                      }
                      className={cn(
                        'cursor-pointer',
                        isInspecting && 'bg-primary/5',
                        effectiveStatus !== 'active' && 'opacity-75'
                      )}
                      onClick={() => setInspectingEntry(entry)}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isChecked}
                          onCheckedChange={(checked) =>
                            handleToggleSelectRow(entry.id, Boolean(checked))
                          }
                          aria-label={t('Select rule {{id}}', { id: entry.id })}
                        />
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col gap-1 py-1'>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            <StatusBadge
                              label={t(matchBadge.labelKey)}
                              variant={matchBadge.variant}
                              size='sm'
                              copyable={false}
                            />
                            {entry.model_name && (
                              <StatusBadge
                                label={entry.model_name}
                                autoColor={entry.model_name}
                                size='sm'
                                copyable={false}
                              />
                            )}
                            {entry.relay_format && (
                              <StatusBadge
                                label={entry.relay_format}
                                variant='neutral'
                                size='sm'
                                copyable={false}
                              />
                            )}
                          </div>
                          {entry.session_id && (
                            <div className='flex items-center gap-1 font-mono text-xs'>
                              <span className='text-muted-foreground'>
                                SID:
                              </span>
                              <span
                                className='max-w-52 truncate'
                                title={entry.session_id}
                              >
                                {entry.session_id}
                              </span>
                              <span onClick={(e) => e.stopPropagation()}>
                                <CopyButton
                                  value={entry.session_id}
                                  variant='ghost'
                                  size='sm'
                                  className='h-5 w-5 p-0'
                                  iconClassName='size-3'
                                  aria-label={`${t('Copy to clipboard')} ${t('Session ID')}`}
                                />
                              </span>
                            </div>
                          )}
                          {!entry.session_id && entry.session_key_hash && (
                            <div className='flex items-center gap-1 font-mono text-xs'>
                              <span className='text-muted-foreground'>
                                Hash:
                              </span>
                              <span>
                                {truncateIdentifier(entry.session_key_hash, 16)}
                              </span>
                              <span onClick={(e) => e.stopPropagation()}>
                                <CopyButton
                                  value={entry.session_key_hash}
                                  variant='ghost'
                                  size='sm'
                                  className='h-5 w-5 p-0'
                                  iconClassName='size-3'
                                  aria-label={`${t('Copy to clipboard')} ${t('Session Hash')}`}
                                />
                              </span>
                            </div>
                          )}
                          {entry.transcript_fingerprint && (
                            <div className='flex items-center gap-1 font-mono text-xs'>
                              <span className='text-muted-foreground'>FP:</span>
                              <span>
                                {truncateIdentifier(
                                  entry.transcript_fingerprint,
                                  16
                                )}
                              </span>
                              <span onClick={(e) => e.stopPropagation()}>
                                <CopyButton
                                  value={entry.transcript_fingerprint}
                                  variant='ghost'
                                  size='sm'
                                  className='h-5 w-5 p-0'
                                  iconClassName='size-3'
                                  aria-label={`${t('Copy to clipboard')} ${t('Fingerprint')}`}
                                />
                              </span>
                              {entry.transcript_prefix_len > 0 && (
                                <span className='text-muted-foreground text-[11px]'>
                                  ({entry.transcript_prefix_len})
                                </span>
                              )}
                            </div>
                          )}
                          {renderFormattedPreview(entry.preview_text)}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col items-start gap-1 text-xs'>
                          <StatusBadge
                            label={t(scopeBadge.labelKey)}
                            variant={scopeBadge.variant}
                            size='sm'
                            copyable={false}
                          />
                          {(entry.user_id > 0 || entry.username) && (
                            <div onClick={(e) => e.stopPropagation()}>
                              {entry.user_id > 0 ? (
                                <button
                                  type='button'
                                  className='text-primary hover:underline'
                                  onClick={() => handleUserClick(entry.user_id)}
                                >
                                  {formatBlacklistUserDisplay(entry)}
                                </button>
                              ) : (
                                <span>{formatBlacklistUserDisplay(entry)}</span>
                              )}
                            </div>
                          )}
                          {(entry.token_id > 0 || entry.token_name) && (
                            <span className='text-muted-foreground font-mono'>
                              {formatBlacklistTokenDisplay(entry)}
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col items-start gap-1 text-xs'>
                          <div className='flex flex-wrap items-center gap-1'>
                            <StatusBadge
                              label={t(statusBadge.labelKey)}
                              variant={statusBadge.variant}
                              size='sm'
                              copyable={false}
                            />
                            <StatusBadge
                              label={t(sourceBadge.labelKey)}
                              variant={sourceBadge.variant}
                              size='sm'
                              copyable={false}
                            />
                          </div>
                          {entry.reason && (
                            <p
                              className='text-muted-foreground line-clamp-2 max-w-48 break-all'
                              title={entry.reason}
                            >
                              {entry.reason}
                            </p>
                          )}
                        </div>
                      </TableCell>

                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <div className='flex flex-col items-start gap-0.5 text-xs'>
                          <Button
                            type='button'
                            variant={contextCount > 0 ? 'outline' : 'ghost'}
                            size='xs'
                            className={cn(
                              'h-6 gap-1 px-2 text-xs',
                              contextCount > 0
                                ? 'border-primary/30 text-primary hover:bg-primary/10'
                                : 'text-muted-foreground'
                            )}
                            onClick={() => setInspectingEntry(entry)}
                          >
                            <MessageSquareText
                              className='size-3'
                              aria-hidden='true'
                            />
                            {contextCount > 0
                              ? t('{{count}} records', { count: contextCount })
                              : t('No context')}
                          </Button>
                          {entry.latest_context_at > 0 && (
                            <span
                              className='text-muted-foreground pl-1 font-mono text-[11px]'
                              title={formatTimestampToDate(
                                entry.latest_context_at
                              )}
                            >
                              {formatTimestampRelative(
                                entry.latest_context_at,
                                'seconds',
                                locale
                              )}
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col gap-0.5 text-xs'>
                          <span
                            className={cn(
                              'font-mono font-medium tabular-nums',
                              entry.hit_count > 0 &&
                                effectiveStatus === 'active' &&
                                'text-destructive font-semibold'
                            )}
                          >
                            {formatNumber(entry.hit_count, locale)}
                          </span>
                          <span
                            className='text-muted-foreground font-mono text-[11px]'
                            title={
                              entry.last_hit_at > 0
                                ? formatTimestampToDate(entry.last_hit_at)
                                : undefined
                            }
                          >
                            {entry.last_hit_at > 0
                              ? `${t('Last hit')}: ${formatTimestampRelative(
                                  entry.last_hit_at,
                                  'seconds',
                                  locale
                                )}`
                              : '-'}
                          </span>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col gap-0.5 text-xs'>
                          <span
                            className='font-mono'
                            title={
                              entry.expires_at > 0
                                ? formatTimestampToDate(entry.expires_at)
                                : undefined
                            }
                          >
                            <span className='text-muted-foreground mr-1 font-sans text-[11px]'>
                              {t('Expires')}:
                            </span>
                            {entry.expires_at > 0
                              ? formatTimestampRelative(
                                  entry.expires_at,
                                  'seconds',
                                  locale
                                )
                              : t('Permanent')}
                          </span>
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            <span className='mr-1 font-sans'>
                              {t('Created')}:
                            </span>
                            {formatTimestampToDate(entry.created_at)}
                          </span>
                        </div>
                      </TableCell>

                      <TableCell
                        className='text-end'
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className='inline-flex items-center justify-end gap-1'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='h-7 w-7 p-0'
                            title={t('View Context')}
                            aria-label={t('View Context')}
                            onClick={() => setInspectingEntry(entry)}
                          >
                            <Eye className='size-3.5' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='h-7 w-7 p-0'
                            title={t('Edit')}
                            aria-label={t('Edit')}
                            onClick={() => openEditDialog(entry)}
                          >
                            <Pencil className='size-3.5' />
                          </Button>
                          {isRevoked ? (
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className='h-7 w-7 p-0'
                              title={t('Reactivate')}
                              aria-label={t('Reactivate')}
                              disabled={isRowToggling}
                              onClick={() =>
                                toggleStatusMutation.mutate({
                                  id: entry.id,
                                  nextStatus: BLACKLIST_STATUS.ACTIVE,
                                })
                              }
                            >
                              {isRowToggling ? (
                                <Loader2 className='size-3.5 animate-spin' />
                              ) : (
                                <RotateCcw className='size-3.5' />
                              )}
                            </Button>
                          ) : (
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className='text-warning hover:text-warning h-7 w-7 p-0'
                              title={t('Revoke')}
                              aria-label={t('Revoke')}
                              disabled={isRowToggling}
                              onClick={() =>
                                toggleStatusMutation.mutate({
                                  id: entry.id,
                                  nextStatus: BLACKLIST_STATUS.REVOKED,
                                })
                              }
                            >
                              {isRowToggling ? (
                                <Loader2 className='size-3.5 animate-spin' />
                              ) : (
                                <Ban className='size-3.5' />
                              )}
                            </Button>
                          )}
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='text-destructive hover:text-destructive h-7 w-7 p-0'
                            title={t('Delete')}
                            aria-label={t('Delete')}
                            onClick={() => setEntryToDelete(entry)}
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Pagination Footer */}
      <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
        <span className='text-muted-foreground'>
          {t('Total {{total}} rules', { total })}
        </span>

        <div className='flex items-center gap-2'>
          <Select
            items={pageSizeItems}
            value={String(pageSize)}
            onValueChange={(value) => {
              if (value !== null) {
                setPageSize(Number(value))
                setPage(1)
                setSelectedIds([])
              }
            }}
          >
            <SelectTrigger className='h-8 w-28 text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {pageSizeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <span className='text-muted-foreground tabular-nums'>
            {page} / {totalPages}
          </span>

          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 w-8 p-0'
            disabled={page <= 1 || isFetching}
            onClick={() => {
              setPage((p) => Math.max(1, p - 1))
              setSelectedIds([])
            }}
            aria-label={t('Previous page')}
          >
            <ChevronLeft className='size-4' />
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 w-8 p-0'
            disabled={page >= totalPages || isFetching}
            onClick={() => {
              setPage((p) => Math.min(totalPages, p + 1))
              setSelectedIds([])
            }}
            aria-label={t('Next page')}
          >
            <ChevronRight className='size-4' />
          </Button>
        </div>
      </div>

      {/* Direct Conversation Context Workbench Dialog */}
      <ConversationBlacklistContextDialog
        entry={activeInspectingEntry}
        open={activeInspectingEntry !== null}
        onOpenChange={(open) => {
          if (!open) setInspectingEntry(null)
        }}
        onRequestEdit={openEditDialog}
        onRequestDelete={setEntryToDelete}
        onToggleStatus={(entry, nextStatus) =>
          toggleStatusMutation.mutate({ id: entry.id, nextStatus })
        }
        isTogglingStatus={
          activeInspectingEntry !== null &&
          togglingEntryId === activeInspectingEntry.id
        }
        onManageUser={handleUserClick}
        onOpenRecordingSettings={props.onOpenRecordingSettings}
      />

      {/* Create / Edit Dialog */}
      <ConversationBlacklistDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={dialogMode}
        entry={editingEntry}
        onSuccess={(updated) => {
          if (updated) {
            setInspectingEntry((prev) =>
              prev?.id === updated.id ? { ...prev, ...updated } : prev
            )
          }
        }}
        onViewContext={(entry) => {
          setDialogOpen(false)
          setInspectingEntry(entry)
        }}
      />

      {/* Single Delete Confirmation */}
      <ConfirmDialog
        open={entryToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setEntryToDelete(null)
        }}
        title={t('Delete Blacklist Rule')}
        desc={t(
          'Are you sure you want to permanently delete this conversation blacklist rule? This action cannot be undone.'
        )}
        destructive
        confirmText={t('Delete')}
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (entryToDelete) {
            deleteMutation.mutate(entryToDelete.id)
          }
        }}
      />

      {/* Batch Revoke Confirmation */}
      <ConfirmDialog
        open={batchRevokeOpen}
        onOpenChange={setBatchRevokeOpen}
        title={t('Batch Revoke Blacklist Rules')}
        desc={t(
          'Are you sure you want to revoke the {{count}} selected conversation blacklist rules?',
          { count: visibleSelectedIds.length }
        )}
        destructive
        confirmText={t('Revoke')}
        isLoading={batchRevokeMutation.isPending}
        handleConfirm={() => {
          if (visibleSelectedIds.length > 0) {
            batchRevokeMutation.mutate(visibleSelectedIds)
          }
        }}
      />
    </div>
  )
}
