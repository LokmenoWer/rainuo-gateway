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
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DateTimePicker } from '@/components/datetime-picker'
import { StatusBadge } from '@/components/status-badge'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import dayjs from '@/lib/dayjs'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  CONTEXT_RECORD_DETAIL_QUERY_KEY,
  deleteContextRecord,
  deleteContextRecords,
  exportContextRecords,
  getContextRecords,
} from '../api'
import type { ContextRecord } from '../data/schema'
import { formatPreviewSnippet } from '../lib/raw-context-parser'
import type { GetContextRecordsParams } from '../types'
import { ConversationBlacklistDialog } from './conversation-blacklist-dialog'
import {
  formatBytes,
  getHttpStatusVariant,
  getReviewStatusBadgeConfig,
  getRiskLevelBadgeConfig,
  getUtf8ByteLength,
  RawContextDetailDialog,
} from './raw-context-detail-dialog'
import { useUsageLogsContext } from './usage-logs-provider'

interface ContextFilterDraft {
  keyword: string
  username: string
  token_name: string
  model_name: string
  request_id: string
  risk_level: string
  review_status: string
  startTime: Date | undefined
  endTime: Date | undefined
}

const EMPTY_FILTERS: ContextFilterDraft = {
  keyword: '',
  username: '',
  token_name: '',
  model_name: '',
  request_id: '',
  risk_level: 'all',
  review_status: 'all',
  startTime: undefined,
  endTime: undefined,
}

const PAGE_SIZE_OPTIONS = ['10', '20', '50', '100'] as const

const RAW_CONTEXT_SEARCH_STATE_STORAGE_KEY =
  'rainuo.raw-context.search-state.v1'

interface StoredContextSearchState {
  page?: number
  pageSize?: number
  filters?: {
    keyword?: string
    username?: string
    token_name?: string
    model_name?: string
    request_id?: string
    risk_level?: string
    review_status?: string
    startTime?: string | null
    endTime?: string | null
  }
}

function parseStoredDate(raw: unknown): Date | undefined {
  if (typeof raw !== 'string' || !raw) return undefined
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

function loadStoredContextSearchState(): {
  filters: ContextFilterDraft
  page: number
  pageSize: number
} {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return { filters: EMPTY_FILTERS, page: 1, pageSize: 20 }
    }
    const raw = window.sessionStorage.getItem(
      RAW_CONTEXT_SEARCH_STATE_STORAGE_KEY
    )
    if (!raw) {
      return { filters: EMPTY_FILTERS, page: 1, pageSize: 20 }
    }
    const parsed = JSON.parse(raw) as StoredContextSearchState
    const page =
      typeof parsed.page === 'number' &&
      Number.isSafeInteger(parsed.page) &&
      parsed.page >= 1
        ? parsed.page
        : 1
    const pageSize =
      typeof parsed.pageSize === 'number' &&
      PAGE_SIZE_OPTIONS.includes(
        String(parsed.pageSize) as (typeof PAGE_SIZE_OPTIONS)[number]
      )
        ? parsed.pageSize
        : 20
    const f = parsed.filters ?? {}
    return {
      page,
      pageSize,
      filters: {
        keyword: typeof f.keyword === 'string' ? f.keyword : '',
        username: typeof f.username === 'string' ? f.username : '',
        token_name: typeof f.token_name === 'string' ? f.token_name : '',
        model_name: typeof f.model_name === 'string' ? f.model_name : '',
        request_id: typeof f.request_id === 'string' ? f.request_id : '',
        risk_level: typeof f.risk_level === 'string' ? f.risk_level : 'all',
        review_status:
          typeof f.review_status === 'string' ? f.review_status : 'all',
        startTime: parseStoredDate(f.startTime),
        endTime: parseStoredDate(f.endTime),
      },
    }
  } catch {
    return { filters: EMPTY_FILTERS, page: 1, pageSize: 20 }
  }
}

function saveStoredContextSearchState(
  filters: ContextFilterDraft,
  page: number,
  pageSize: number
): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return
    const payload: StoredContextSearchState = {
      page,
      pageSize,
      filters: {
        keyword: filters.keyword,
        username: filters.username,
        token_name: filters.token_name,
        model_name: filters.model_name,
        request_id: filters.request_id,
        risk_level: filters.risk_level,
        review_status: filters.review_status,
        startTime: filters.startTime ? filters.startTime.toISOString() : null,
        endTime: filters.endTime ? filters.endTime.toISOString() : null,
      },
    }
    window.sessionStorage.setItem(
      RAW_CONTEXT_SEARCH_STATE_STORAGE_KEY,
      JSON.stringify(payload)
    )
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

const RISK_LEVEL_OPTIONS = [
  { value: 'all', labelKey: 'All Risk Levels' },
  { value: 'flagged', labelKey: 'Flagged' },
  { value: 'blocked', labelKey: 'Blocked' },
  { value: 'high', labelKey: 'High' },
  { value: 'medium', labelKey: 'Medium' },
  { value: 'low', labelKey: 'Low' },
  { value: 'clean', labelKey: 'Clean' },
] as const

const REVIEW_STATUS_OPTIONS = [
  { value: 'all', labelKey: 'All Review Statuses' },
  { value: 'pending', labelKey: 'Pending' },
  { value: 'approved', labelKey: 'Approved' },
  { value: 'violation', labelKey: 'Violation' },
] as const

const QUICK_TRIAGE_PRESETS = [
  {
    id: 'all',
    labelKey: 'All Records',
    riskLevel: 'all',
    reviewStatus: 'all',
  },
  {
    id: 'needs_review',
    labelKey: 'Needs Review',
    riskLevel: 'all',
    reviewStatus: 'pending',
  },
  {
    id: 'flagged',
    labelKey: 'Flagged Only',
    riskLevel: 'flagged',
    reviewStatus: 'all',
  },
  {
    id: 'violation',
    labelKey: 'Confirmed Violations',
    riskLevel: 'all',
    reviewStatus: 'violation',
  },
] as const

function isSameContextRecord(a: ContextRecord, b: ContextRecord): boolean {
  if (a.id > 0 && b.id > 0) {
    return a.id === b.id
  }
  return a.request_id === b.request_id && a.created_at === b.created_at
}

function renderPreviewCell(previewText?: string) {
  const previewParts = formatPreviewSnippet(previewText ?? '')
  if (previewParts.singleSnippet) {
    return (
      <span className='text-muted-foreground line-clamp-2 max-w-64 text-xs break-all'>
        {previewParts.singleSnippet}
      </span>
    )
  }
  if (previewParts.userSnippet || previewParts.replySnippet) {
    return (
      <div className='max-w-64 space-y-0.5 text-xs'>
        {previewParts.userSnippet && (
          <p className='text-foreground line-clamp-1 break-all'>
            <span className='text-muted-foreground mr-1 font-mono text-[10px]'>
              U:
            </span>
            {previewParts.userSnippet}
          </p>
        )}
        {previewParts.replySnippet && (
          <p className='text-muted-foreground line-clamp-1 break-all'>
            <span className='mr-1 font-mono text-[10px]'>A:</span>
            {previewParts.replySnippet}
          </p>
        )}
      </div>
    )
  }
  return <span className='text-muted-foreground text-xs'>-</span>
}

function parseEntityFilterInput(raw: string): { id?: number; name?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  const match = /^(?:#|id:)\s*(\d+)$/i.exec(trimmed)
  if (match) {
    const parsed = Number.parseInt(match[1], 10)
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return { id: parsed }
    }
  }
  return { name: trimmed }
}

export function RawContextManager() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { setSelectedUserId, setUserInfoDialogOpen } = useUsageLogsContext()

  const [initialSearchState] = useState(loadStoredContextSearchState)
  const [draftFilters, setDraftFilters] = useState<ContextFilterDraft>(
    initialSearchState.filters
  )
  const [appliedFilters, setAppliedFilters] = useState<ContextFilterDraft>(
    initialSearchState.filters
  )
  const [page, setPage] = useState(initialSearchState.page)
  const [pageSize, setPageSize] = useState(initialSearchState.pageSize)
  const nocacheRef = useRef(false)
  const [selectedRecord, setSelectedRecord] = useState<ContextRecord | null>(
    null
  )
  const [recordToDelete, setRecordToDelete] = useState<ContextRecord | null>(
    null
  )
  const [recordToBlacklist, setRecordToBlacklist] =
    useState<ContextRecord | null>(null)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const exportAbortRef = useRef<AbortController | null>(null)

  useEffect(
    () => () => {
      exportAbortRef.current?.abort()
    },
    []
  )

  const effectiveFilterParams = useMemo<
    Omit<GetContextRecordsParams, 'p' | 'page_size' | 'omit_body'>
  >(() => {
    const params: Omit<
      GetContextRecordsParams,
      'p' | 'page_size' | 'omit_body'
    > = {}
    if (appliedFilters.keyword.trim()) {
      params.keyword = appliedFilters.keyword.trim()
    }
    if (appliedFilters.username.trim()) {
      const userFilter = parseEntityFilterInput(appliedFilters.username)
      if (userFilter.id !== undefined) {
        params.user_id = userFilter.id
      } else if (userFilter.name) {
        params.username = userFilter.name
      }
    }
    if (appliedFilters.token_name.trim()) {
      const tokenFilter = parseEntityFilterInput(appliedFilters.token_name)
      if (tokenFilter.id !== undefined) {
        params.token_id = tokenFilter.id
      } else if (tokenFilter.name) {
        params.token_name = tokenFilter.name
      }
    }
    if (appliedFilters.model_name.trim()) {
      params.model_name = appliedFilters.model_name.trim()
    }
    if (appliedFilters.request_id.trim()) {
      params.request_id = appliedFilters.request_id.trim()
    }
    if (appliedFilters.risk_level && appliedFilters.risk_level !== 'all') {
      params.risk_level = appliedFilters.risk_level
    }
    if (
      appliedFilters.review_status &&
      appliedFilters.review_status !== 'all'
    ) {
      params.review_status = appliedFilters.review_status
    }
    if (appliedFilters.startTime) {
      params.start_timestamp = Math.floor(
        appliedFilters.startTime.getTime() / 1000
      )
    }
    if (appliedFilters.endTime) {
      params.end_timestamp = Math.floor(appliedFilters.endTime.getTime() / 1000)
    }
    return params
  }, [appliedFilters])

  const hasActiveFilters = useMemo(
    () => Object.keys(effectiveFilterParams).length > 0,
    [effectiveFilterParams]
  )

  const hasDraftFilters = useMemo(
    () =>
      hasActiveFilters ||
      Boolean(
        draftFilters.keyword ||
        draftFilters.username ||
        draftFilters.token_name ||
        draftFilters.model_name ||
        draftFilters.request_id ||
        draftFilters.risk_level !== 'all' ||
        draftFilters.review_status !== 'all' ||
        draftFilters.startTime ||
        draftFilters.endTime
      ),
    [draftFilters, hasActiveFilters]
  )

  useEffect(() => {
    saveStoredContextSearchState(appliedFilters, page, pageSize)
  }, [appliedFilters, page, pageSize])

  const { data, error, isError, isLoading, isFetching, refetch } = useQuery({
    queryKey: [
      'usage-log-context-records',
      page,
      pageSize,
      effectiveFilterParams,
    ],
    queryFn: async () => {
      const nocache = nocacheRef.current
      nocacheRef.current = false
      const res = await getContextRecords({
        p: page,
        page_size: pageSize,
        omit_body: 1,
        ...effectiveFilterParams,
        ...(nocache ? { nocache: 1 as const } : {}),
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to load logs'))
      }
      return res
    },
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  })

  const items = data?.data?.items ?? []
  const total = data?.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const invalidateContextQueries = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['usage-log-context-records'],
      }),
      queryClient.invalidateQueries({
        queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY],
      }),
      queryClient.invalidateQueries({
        queryKey: ['log-raw-context'],
      }),
    ])
  }, [queryClient])

  const singleDeleteMutation = useMutation({
    mutationFn: async (recordId: number) => {
      const res = await deleteContextRecord(recordId)
      if (!res.success) {
        throw createServerError(res, t('Failed to delete context record'))
      }
      return res
    },
    onSuccess: async (_res, deletedId) => {
      toast.success(t('Context record deleted'))
      setRecordToDelete(null)
      setSelectedRecord((prev) => (prev?.id === deletedId ? null : prev))
      if (items.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1))
      }
      queryClient.removeQueries({
        queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY, deletedId],
      })
      await invalidateContextQueries()
    },
    onError: (err) => {
      handleServerError(err, t('Failed to delete context record'))
    },
  })

  const bulkDeleteMutation = useMutation({
    mutationFn: async () => {
      const res = await deleteContextRecords(effectiveFilterParams)
      if (!res.success) {
        throw createServerError(res, t('Failed to delete context records'))
      }
      return res
    },
    onSuccess: async (res) => {
      const deletedCount = res.data?.deleted ?? 0
      toast.success(
        t('Deleted {{count}} context records', { count: deletedCount })
      )
      setBulkDeleteOpen(false)
      setSelectedRecord(null)
      setPage(1)
      queryClient.removeQueries({
        queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY],
      })
      await invalidateContextQueries()
    },
    onError: (err) => {
      handleServerError(err, t('Failed to delete context records'))
    },
  })

  const handleExportNdjson = useCallback(async () => {
    if (isExporting) return
    const controller = new AbortController()
    exportAbortRef.current = controller
    setIsExporting(true)
    const lines: string[] = []
    try {
      const count = await exportContextRecords(effectiveFilterParams, {
        signal: controller.signal,
        onRecord: (record) => {
          lines.push(JSON.stringify(record))
        },
      })
      const payload = lines.length > 0 ? `${lines.join('\n')}\n` : ''
      const blob = new Blob([payload], {
        type: 'application/x-ndjson;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `raw-context-${dayjs().format('YYYYMMDD-HHmmss')}.ndjson`
      anchor.click()
      URL.revokeObjectURL(url)
      toast.success(t('Exported {{count}} context records', { count }))
    } catch (err) {
      handleServerError(err, t('Failed to export context records'))
    } finally {
      exportAbortRef.current = null
      setIsExporting(false)
    }
  }, [effectiveFilterParams, isExporting, t])

  const handleApplyFilters = useCallback(() => {
    setAppliedFilters({
      ...draftFilters,
      keyword: draftFilters.keyword.trim(),
      username: draftFilters.username.trim(),
      token_name: draftFilters.token_name.trim(),
      model_name: draftFilters.model_name.trim(),
      request_id: draftFilters.request_id.trim(),
    })
    setPage(1)
  }, [draftFilters])

  const handleResetFilters = useCallback(() => {
    setDraftFilters(EMPTY_FILTERS)
    setAppliedFilters(EMPTY_FILTERS)
    setPage(1)
  }, [])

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

  const pageSizeItems = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: size,
        label: `${size} / ${t('Page')}`,
      })),
    [t]
  )

  const riskLevelItems = useMemo(
    () =>
      RISK_LEVEL_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const reviewStatusItems = useMemo(
    () =>
      REVIEW_STATUS_OPTIONS.map((item) => ({
        value: item.value,
        label: t(item.labelKey),
      })),
    [t]
  )

  const activeTriageId = useMemo(() => {
    const matched = QUICK_TRIAGE_PRESETS.find(
      (preset) =>
        preset.riskLevel === appliedFilters.risk_level &&
        preset.reviewStatus === appliedFilters.review_status
    )
    return matched?.id ?? null
  }, [appliedFilters.review_status, appliedFilters.risk_level])

  const handleQuickTriageSelect = useCallback(
    (riskLevel: string, reviewStatus: string) => {
      setDraftFilters((prev) => ({
        ...prev,
        risk_level: riskLevel,
        review_status: reviewStatus,
      }))
      setAppliedFilters((prev) => ({
        ...prev,
        risk_level: riskLevel,
        review_status: reviewStatus,
      }))
      setPage(1)
    },
    []
  )

  return (
    <div className='flex h-full min-h-0 flex-col gap-3'>
      {/* Quick Triage Pills */}
      <div
        role='group'
        aria-label={t('Quick Triage')}
        className='flex flex-wrap items-center gap-1.5'
      >
        <span className='text-muted-foreground mr-1 text-xs font-medium'>
          {t('Quick Triage')}:
        </span>
        {QUICK_TRIAGE_PRESETS.map((preset) => {
          const isActive = activeTriageId === preset.id
          return (
            <Button
              key={preset.id}
              type='button'
              size='xs'
              variant={isActive ? 'default' : 'outline'}
              aria-pressed={isActive}
              className='h-7 rounded-full px-3 text-xs'
              onClick={() =>
                handleQuickTriageSelect(preset.riskLevel, preset.reviewStatus)
              }
            >
              {t(preset.labelKey)}
            </Button>
          )
        })}
      </div>

      {/* Filter & Action Toolbar */}
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          value={draftFilters.keyword}
          onChange={(e) =>
            setDraftFilters((prev) => ({
              ...prev,
              keyword: e.target.value,
            }))
          }
          onKeyDown={handleFilterKeyDown}
          placeholder={t('Keyword')}
          aria-label={t('Keyword')}
          className='h-8 w-40 text-xs sm:w-48'
        />
        <Input
          value={draftFilters.username}
          onChange={(e) =>
            setDraftFilters((prev) => ({
              ...prev,
              username: e.target.value,
            }))
          }
          onKeyDown={handleFilterKeyDown}
          placeholder={t('Username')}
          aria-label={t('Username')}
          className='h-8 w-32 text-xs sm:w-36'
        />
        <Input
          value={draftFilters.token_name}
          onChange={(e) =>
            setDraftFilters((prev) => ({
              ...prev,
              token_name: e.target.value,
            }))
          }
          onKeyDown={handleFilterKeyDown}
          placeholder={t('Token Name')}
          aria-label={t('Token Name')}
          className='h-8 w-32 text-xs sm:w-40'
        />
        <Input
          value={draftFilters.model_name}
          onChange={(e) =>
            setDraftFilters((prev) => ({
              ...prev,
              model_name: e.target.value,
            }))
          }
          onKeyDown={handleFilterKeyDown}
          placeholder={t('Model Name')}
          aria-label={t('Model Name')}
          className='h-8 w-32 text-xs sm:w-40'
        />
        <Input
          value={draftFilters.request_id}
          onChange={(e) =>
            setDraftFilters((prev) => ({
              ...prev,
              request_id: e.target.value,
            }))
          }
          onKeyDown={handleFilterKeyDown}
          placeholder={t('Request ID')}
          aria-label={t('Request ID')}
          className='h-8 w-40 font-mono text-xs sm:w-48'
        />

        <Select
          items={riskLevelItems}
          value={draftFilters.risk_level}
          onValueChange={(value) => {
            if (value !== null) {
              setDraftFilters((prev) => ({ ...prev, risk_level: value }))
              setAppliedFilters((prev) => ({ ...prev, risk_level: value }))
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            aria-label={t('Risk Level')}
            className='h-8 w-36 text-xs'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {riskLevelItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={reviewStatusItems}
          value={draftFilters.review_status}
          onValueChange={(value) => {
            if (value !== null) {
              setDraftFilters((prev) => ({ ...prev, review_status: value }))
              setAppliedFilters((prev) => ({ ...prev, review_status: value }))
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            aria-label={t('Review Status')}
            className='h-8 w-40 text-xs'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {reviewStatusItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <DateTimePicker
          value={draftFilters.startTime}
          onChange={(date) => {
            setDraftFilters((prev) => ({ ...prev, startTime: date }))
            setAppliedFilters((prev) => ({ ...prev, startTime: date }))
            setPage(1)
          }}
          placeholder={t('Start Time')}
          className='w-auto'
        />
        <DateTimePicker
          value={draftFilters.endTime}
          onChange={(date) => {
            setDraftFilters((prev) => ({ ...prev, endTime: date }))
            setAppliedFilters((prev) => ({ ...prev, endTime: date }))
            setPage(1)
          }}
          placeholder={t('End Time')}
          className='w-auto'
        />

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
          <Button
            type='button'
            size='sm'
            variant='outline'
            className='h-8 gap-1.5'
            disabled={total === 0 || isExporting}
            onClick={() => void handleExportNdjson()}
          >
            {isExporting ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Download className='size-3.5' />
            )}
            {t('Export NDJSON')}
          </Button>

          <Button
            type='button'
            size='sm'
            variant='outline'
            className='h-8 gap-1.5'
            onClick={() => {
              nocacheRef.current = true
              void refetch()
            }}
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
            variant='destructive'
            className='h-8 gap-1.5'
            disabled={total === 0 || bulkDeleteMutation.isPending}
            onClick={() => setBulkDeleteOpen(true)}
          >
            <Trash2 className='size-3.5' />
            {hasActiveFilters ? t('Clear Matching') : t('Clear All')}
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className='bg-card min-h-0 flex-1 overflow-auto rounded-lg border'>
        <Table withContainer={false}>
          <TableHeader className='bg-muted/40 sticky top-0 z-10 backdrop-blur-xs'>
            <TableRow>
              <TableHead className='w-40'>{t('Time')}</TableHead>
              <TableHead className='w-28'>{t('User')}</TableHead>
              <TableHead className='w-44'>{t('Token / Model')}</TableHead>
              <TableHead className='w-44'>{t('Risk & Review')}</TableHead>
              <TableHead className='min-w-48'>{t('Preview')}</TableHead>
              <TableHead className='w-40'>{t('Status')}</TableHead>
              <TableHead className='w-44'>{t('Request ID')}</TableHead>
              <TableHead className='w-36'>{t('Payload Size')}</TableHead>
              <TableHead className='w-24 text-end'>{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className='[&>tr]:h-12'>
            {isLoading && (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className='text-muted-foreground h-32 text-center text-xs'
                >
                  {t('Loading...')}
                </TableCell>
              </TableRow>
            )}
            {!isLoading && isError && (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className='text-destructive h-32 text-center text-xs'
                >
                  {getServerErrorMessage(error, t('Failed to load logs'))}
                </TableCell>
              </TableRow>
            )}
            {!isLoading && !isError && items.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className='text-muted-foreground h-32 text-center text-xs'
                >
                  {t('No raw context records found.')}
                </TableCell>
              </TableRow>
            )}
            {!isLoading &&
              !isError &&
              items.length > 0 &&
              items.map((record) => {
                const reqBytes =
                  record.request_bytes || getUtf8ByteLength(record.request)
                const respBytes =
                  record.response_bytes || getUtf8ByteLength(record.response)
                const userLabel =
                  record.username ||
                  (record.user_id > 0 ? `#${record.user_id}` : '-')
                const tokenLabel =
                  record.token_name ||
                  (record.token_id && record.token_id > 0
                    ? `#${record.token_id}`
                    : '-')
                const riskConfig = getRiskLevelBadgeConfig(record.risk_level)
                const reviewConfig = getReviewStatusBadgeConfig(
                  record.review_status
                )
                const riskTags = record.risk_tags
                  ? record.risk_tags
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean)
                  : []
                const hasBlacklistHitTag = riskTags.includes(
                  'blacklist:conversation'
                )
                const hasUpstreamCyberTag = riskTags.includes(
                  'upstream:cyber_policy'
                )

                const rowKey =
                  record.id > 0
                    ? String(record.id)
                    : `${record.created_at}-${record.request_id}`
                const isSelected =
                  selectedRecord !== null &&
                  isSameContextRecord(record, selectedRecord)

                return (
                  <TableRow
                    key={rowKey}
                    data-state={isSelected ? 'selected' : undefined}
                    className={cn(
                      'cursor-pointer',
                      isSelected && 'bg-primary/5'
                    )}
                    onClick={() => setSelectedRecord(record)}
                  >
                    <TableCell className='font-mono text-xs'>
                      {formatTimestampToDate(record.created_at)}
                    </TableCell>

                    <TableCell
                      onClick={(e) => {
                        if (record.user_id > 0) {
                          e.stopPropagation()
                          handleUserClick(record.user_id)
                        }
                      }}
                    >
                      {record.user_id > 0 ? (
                        <button
                          type='button'
                          className='text-primary max-w-28 truncate text-xs hover:underline'
                        >
                          {userLabel}
                        </button>
                      ) : (
                        <span className='text-muted-foreground text-xs'>
                          {userLabel}
                        </span>
                      )}
                    </TableCell>

                    <TableCell>
                      <div className='flex flex-col items-start gap-1'>
                        <span className='inline-block max-w-40 truncate text-xs'>
                          {tokenLabel}
                        </span>
                        {record.model_name ? (
                          <StatusBadge
                            label={record.model_name}
                            autoColor={record.model_name}
                            size='sm'
                            copyable
                          />
                        ) : (
                          <span className='text-muted-foreground text-xs'>
                            -
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className='flex flex-wrap items-center gap-1'>
                        <StatusBadge
                          label={t(riskConfig.labelKey)}
                          variant={riskConfig.variant}
                          size='sm'
                          copyable={false}
                        />
                        {reviewConfig && (
                          <StatusBadge
                            label={t(reviewConfig.labelKey)}
                            variant={reviewConfig.variant}
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {record.encrypted && (
                          <StatusBadge
                            icon={Lock}
                            label={t('Encrypted')}
                            variant='purple'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {record.media_stripped > 0 && (
                          <StatusBadge
                            label={t('{{count}} media stripped', {
                              count: record.media_stripped,
                            })}
                            variant='info'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {hasBlacklistHitTag && (
                          <StatusBadge
                            icon={Ban}
                            label={t('Conversation Blacklist')}
                            variant='danger'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {hasUpstreamCyberTag && (
                          <StatusBadge
                            icon={ShieldAlert}
                            label={t('Upstream Cyber Policy')}
                            variant='danger'
                            size='sm'
                            copyable={false}
                          />
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      {renderPreviewCell(record.preview_text)}
                    </TableCell>

                    <TableCell>
                      <div className='flex flex-wrap items-center gap-1'>
                        <StatusBadge
                          label={String(record.status || '-')}
                          variant={getHttpStatusVariant(record.status)}
                          size='sm'
                          copyable={false}
                        />
                        <StatusBadge
                          label={record.is_stream ? t('Stream') : t('Sync')}
                          variant={record.is_stream ? 'blue' : 'neutral'}
                          size='sm'
                          copyable={false}
                        />
                        {record.truncated && (
                          <StatusBadge
                            label={t('Truncated')}
                            variant='warning'
                            size='sm'
                            copyable={false}
                          />
                        )}
                      </div>
                    </TableCell>

                    <TableCell
                      onClick={(e) => {
                        e.stopPropagation()
                      }}
                    >
                      {record.request_id ? (
                        <StatusBadge
                          label={record.request_id}
                          variant='neutral'
                          size='sm'
                          copyable
                          className='max-w-44 font-mono'
                        />
                      ) : (
                        <span className='text-muted-foreground text-xs'>-</span>
                      )}
                    </TableCell>

                    <TableCell className='text-muted-foreground font-mono text-xs'>
                      {`${formatBytes(reqBytes)} / ${formatBytes(respBytes)}`}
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
                          title={t('View Details')}
                          aria-label={t('View Details')}
                          onClick={() => setSelectedRecord(record)}
                        >
                          <Eye className='size-3.5' />
                        </Button>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-warning hover:text-warning h-7 w-7 p-0'
                          title={t('Blacklist Conversation')}
                          aria-label={t('Blacklist Conversation')}
                          disabled={record.id <= 0}
                          onClick={() => setRecordToBlacklist(record)}
                        >
                          <Ban className='size-3.5' />
                        </Button>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-destructive hover:text-destructive h-7 w-7 p-0'
                          title={t('Delete')}
                          aria-label={t('Delete')}
                          disabled={record.id <= 0}
                          onClick={() => setRecordToDelete(record)}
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

      {/* Pagination Footer */}
      <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
        <span className='text-muted-foreground'>
          {t('Total {{total}} records', { total })}
        </span>

        <div className='flex items-center gap-2'>
          <Select
            items={pageSizeItems}
            value={String(pageSize)}
            onValueChange={(value) => {
              if (value !== null) {
                setPageSize(Number(value))
                setPage(1)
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
            onClick={() => setPage((p) => Math.max(1, p - 1))}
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
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label={t('Next page')}
          >
            <ChevronRight className='size-4' />
          </Button>
        </div>
      </div>

      {/* Full Raw Context Detail Dialog */}
      <RawContextDetailDialog
        record={selectedRecord}
        open={selectedRecord !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedRecord(null)
        }}
        onRequestDelete={setRecordToDelete}
        onRequestBlacklist={setRecordToBlacklist}
        onManageUser={handleUserClick}
        records={items}
        onSelectRecord={setSelectedRecord}
      />

      {/* One-click Blacklist from Context Dialog */}
      <ConversationBlacklistDialog
        open={recordToBlacklist !== null}
        onOpenChange={(open) => {
          if (!open) setRecordToBlacklist(null)
        }}
        mode='from-context'
        contextRecord={recordToBlacklist}
      />

      {/* Single Delete Confirmation */}
      <ConfirmDialog
        open={recordToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setRecordToDelete(null)
        }}
        title={t('Delete Raw Context Record')}
        desc={t(
          'Are you sure you want to permanently delete this raw context record? This action cannot be undone.'
        )}
        destructive
        confirmText={t('Delete')}
        isLoading={singleDeleteMutation.isPending}
        handleConfirm={() => {
          if (recordToDelete) {
            singleDeleteMutation.mutate(recordToDelete.id)
          }
        }}
      />

      {/* Bulk Delete Confirmation */}
      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={
          hasActiveFilters
            ? t('Clear Matching Raw Context Records')
            : t('Clear All Raw Context Records')
        }
        desc={
          hasActiveFilters
            ? t(
                'Are you sure you want to permanently delete all {{total}} raw context records matching the current filters? This action cannot be undone.',
                { total }
              )
            : t(
                'Are you sure you want to permanently delete all {{total}} raw context records in the current view? This action cannot be undone.',
                { total }
              )
        }
        destructive
        confirmText={t('Delete')}
        isLoading={bulkDeleteMutation.isPending}
        handleConfirm={() => {
          bulkDeleteMutation.mutate()
        }}
      />
    </div>
  )
}
