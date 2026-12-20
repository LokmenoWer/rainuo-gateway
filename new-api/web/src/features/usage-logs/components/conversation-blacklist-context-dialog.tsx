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
  AlertTriangle,
  ArrowDownUp,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  FileSearch,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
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
  CONTEXT_RECORD_DETAIL_QUERY_KEY,
  getConversationBlacklistContexts,
  reviewContextRecord,
} from '../api'
import type {
  ConversationBlacklist,
  ConversationBlacklistContextRecord,
} from '../data/schema'
import {
  BLACKLIST_STATUS,
  formatBlacklistTokenDisplay,
  formatBlacklistUserDisplay,
  getBlacklistEffectiveStatus,
  getBlacklistMatchReasonBadgeConfig,
  getBlacklistMatchTypeBadgeConfig,
  getBlacklistScopeBadgeConfig,
  getBlacklistSourceBadgeConfig,
  getBlacklistStatusBadgeConfig,
  truncateIdentifier,
} from '../lib/conversation-blacklist'
import {
  extractRiskKeywords,
  formatPreviewSnippet,
} from '../lib/raw-context-parser'
import type {
  ContextRiskHit,
  ConversationBlacklistContextOrder,
  ReviewContextRecordPayload,
} from '../types'
import { DetailRow, DetailSection } from './dialogs/log-detail-layout'
import {
  ContextRecordReaderPane,
  getHttpStatusVariant,
  getReviewStatusBadgeConfig,
  getRiskLevelBadgeConfig,
  markContextPerf,
  parseContextRiskHits,
  useContextRecordDetailViews,
} from './raw-context-detail-dialog'

const CONTEXT_PAGE_SIZE = 20
const EMPTY_CONTEXT_ITEMS: readonly ConversationBlacklistContextRecord[] = []

function buildKeyedItems<T>(
  items: readonly T[],
  getBaseKey: (item: T) => string
): Array<{ item: T; key: string }> {
  const counts = new Map<string, number>()
  return items.map((item) => {
    const base = getBaseKey(item)
    const count = (counts.get(base) ?? 0) + 1
    counts.set(base, count)
    return { item, key: `${base}#${count}` }
  })
}

function getHitSearchKeyword(hit: ContextRiskHit): string {
  const keywords = extractRiskKeywords([hit])
  if (keywords.length > 0) {
    return keywords[0]
  }
  if (hit.rule) return hit.rule
  return hit.detail ?? ''
}

function formatSnippetOneLine(previewText: string): string {
  const parts = formatPreviewSnippet(previewText)
  if (parts.singleSnippet) return parts.singleSnippet
  const segments: string[] = []
  if (parts.userSnippet) segments.push(`U: ${parts.userSnippet}`)
  if (parts.replySnippet) segments.push(`A: ${parts.replySnippet}`)
  return segments.join(' | ') || ''
}

function selectEffectiveBlacklistRecordId(params: {
  manualRecordId: number | null
  initialCandidateRecordId: number
  contextsResolved: boolean
  contextPage: number
  preferredRecordId: number
  contextItems: readonly ConversationBlacklistContextRecord[]
  notFoundIds: ReadonlySet<number>
}): number {
  if (params.manualRecordId !== null) {
    return params.manualRecordId
  }

  if (params.contextsResolved) {
    if (
      params.contextPage === 1 &&
      params.preferredRecordId > 0 &&
      !params.notFoundIds.has(params.preferredRecordId)
    ) {
      return params.preferredRecordId
    }
    for (const item of params.contextItems) {
      if (item.id > 0 && !params.notFoundIds.has(item.id)) {
        return item.id
      }
    }
    return 0
  }

  if (
    params.contextPage === 1 &&
    params.initialCandidateRecordId > 0 &&
    !params.notFoundIds.has(params.initialCandidateRecordId)
  ) {
    return params.initialCandidateRecordId
  }

  return 0
}

export interface ConversationBlacklistContextDialogProps {
  entry: ConversationBlacklist | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onRequestEdit?: (entry: ConversationBlacklist) => void
  onRequestDelete?: (entry: ConversationBlacklist) => void
  onToggleStatus?: (entry: ConversationBlacklist, nextStatus: 1 | 2) => void
  isTogglingStatus?: boolean
  onManageUser?: (userId: number) => void
  onOpenRecordingSettings?: () => void
}

export function ConversationBlacklistContextDialog(
  props: ConversationBlacklistContextDialogProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const [prettyJson, setPrettyJson] = useState(true)
  const [wideView, setWideView] = useState(false)
  const [timelineCollapsed, setTimelineCollapsed] = useState(false)
  const [timelineState, setTimelineState] = useState<{
    entryId: number
    page: number
    order: ConversationBlacklistContextOrder
    selectedRecordId: number | null
  }>({
    entryId: 0,
    page: 1,
    order: 'desc',
    selectedRecordId: null,
  })
  const [notFoundState, setNotFoundState] = useState<{
    entryId: number
    ids: number[]
  }>({
    entryId: 0,
    ids: [],
  })
  const [prevOpen, setPrevOpen] = useState(props.open)
  const [viewModeOverride, setViewModeOverride] = useState<{
    key: string
    mode: 'conversation' | 'raw'
  } | null>(null)
  const [noteDraft, setNoteDraft] = useState<{
    key: string
    value: string
  } | null>(null)
  const [searchState, setSearchState] = useState<{
    key: string
    value: string
  } | null>(null)

  if (prevOpen !== props.open) {
    setPrevOpen(props.open)
    if (!props.open) {
      setTimelineState({
        entryId: 0,
        page: 1,
        order: 'desc',
        selectedRecordId: null,
      })
      setNotFoundState({ entryId: 0, ids: [] })
      setViewModeOverride(null)
    }
  }

  const entry = props.entry
  const entryId = entry?.id ?? 0
  const activeEntryId = props.open && entryId > 0 ? entryId : 0

  const activeEntryIdRef = useRef(activeEntryId)
  useEffect(() => {
    activeEntryIdRef.current = activeEntryId
  }, [activeEntryId])

  const contextPage =
    timelineState.entryId === activeEntryId ? timelineState.page : 1
  const contextOrder: ConversationBlacklistContextOrder =
    timelineState.entryId === activeEntryId ? timelineState.order : 'desc'
  const manualRecordId =
    timelineState.entryId === activeEntryId
      ? timelineState.selectedRecordId
      : null

  const notFoundIds = useMemo(
    () =>
      new Set(notFoundState.entryId === activeEntryId ? notFoundState.ids : []),
    [activeEntryId, notFoundState]
  )

  const initialCandidateRecordId = useMemo(() => {
    if (!entry) return 0
    if (entry.source_context_record_id > 0) {
      return entry.source_context_record_id
    }
    if ((entry.latest_context_record_id ?? 0) > 0) {
      return entry.latest_context_record_id ?? 0
    }
    return 0
  }, [entry])

  const updateTimelineState = useCallback(
    (
      updater: (prev: {
        page: number
        order: ConversationBlacklistContextOrder
        selectedRecordId: number | null
      }) => {
        page: number
        order: ConversationBlacklistContextOrder
        selectedRecordId: number | null
      }
    ) => {
      setTimelineState((prev) => {
        const base =
          prev.entryId === activeEntryId
            ? {
                page: prev.page,
                order: prev.order,
                selectedRecordId: prev.selectedRecordId,
              }
            : {
                page: 1,
                order: 'desc' as ConversationBlacklistContextOrder,
                selectedRecordId: null,
              }
        return {
          entryId: activeEntryId,
          ...updater(base),
        }
      })
    },
    [activeEntryId]
  )

  const contextsQuery = useQuery({
    queryKey: [
      'conversation-blacklist-contexts',
      activeEntryId,
      contextPage,
      contextOrder,
    ],
    queryFn: async ({ signal }) => {
      markContextPerf('raw-context:blacklist:contexts-request', {
        entryId: activeEntryId,
        page: contextPage,
      })
      const res = await getConversationBlacklistContexts(
        activeEntryId,
        {
          p: contextPage,
          page_size: CONTEXT_PAGE_SIZE,
          omit_body: 1,
          order: contextOrder,
        },
        { signal }
      )
      if (!res.success) {
        throw createServerError(
          res,
          t('Failed to load conversation context records')
        )
      }
      markContextPerf('raw-context:blacklist:contexts-response', {
        entryId: activeEntryId,
        total: res.data?.total ?? 0,
        preferredRecordId: res.data?.preferred_context_record_id ?? 0,
      })
      return res
    },
    enabled: activeEntryId > 0,
    retry: false,
    meta: { errorToast: false },
  })

  const contextsData = activeEntryId > 0 ? contextsQuery.data?.data : undefined
  const contextsResolved = activeEntryId > 0 && contextsQuery.isSuccess
  const contextItems = contextsData?.items ?? EMPTY_CONTEXT_ITEMS
  const totalContexts = contextsData?.total ?? 0
  const effectivePageSize =
    contextsData?.page_size && contextsData.page_size > 0
      ? contextsData.page_size
      : CONTEXT_PAGE_SIZE
  const totalContextPages = Math.max(
    1,
    Math.ceil(totalContexts / effectivePageSize)
  )
  const preferredRecordId = contextsData?.preferred_context_record_id ?? 0
  const rawContextEnabled = contextsData?.raw_context_enabled ?? true
  const rawContextMode = contextsData?.raw_context_mode ?? ''

  const effectiveRecordId = useMemo(
    () =>
      selectEffectiveBlacklistRecordId({
        manualRecordId,
        initialCandidateRecordId,
        contextsResolved,
        contextPage,
        preferredRecordId,
        contextItems,
        notFoundIds,
      }),
    [
      contextItems,
      contextPage,
      contextsResolved,
      initialCandidateRecordId,
      manualRecordId,
      notFoundIds,
      preferredRecordId,
    ]
  )

  const selectedListRecord = useMemo(
    () => contextItems.find((item) => item.id === effectiveRecordId) ?? null,
    [contextItems, effectiveRecordId]
  )

  const currentIndex = useMemo(() => {
    if (effectiveRecordId <= 0 || contextItems.length === 0) return -1
    return contextItems.findIndex((item) => item.id === effectiveRecordId)
  }, [contextItems, effectiveRecordId])

  const prevRecord =
    currentIndex > 0 ? contextItems[currentIndex - 1] : undefined
  let nextRecord: ConversationBlacklistContextRecord | undefined
  if (currentIndex >= 0 && currentIndex < contextItems.length - 1) {
    nextRecord = contextItems[currentIndex + 1]
  } else if (currentIndex === -1 && contextItems.length > 0) {
    nextRecord = contextItems[0]
  }

  const recordKey = `${activeEntryId}:${effectiveRecordId}`

  const handleRecordNotFound = useCallback(
    (notFoundRecordId: number) => {
      if (
        activeEntryId <= 0 ||
        activeEntryIdRef.current !== activeEntryId ||
        notFoundRecordId <= 0
      ) {
        return
      }
      setNotFoundState((prev) => {
        const baseIds = prev.entryId === activeEntryId ? prev.ids : []
        if (baseIds.includes(notFoundRecordId)) {
          return prev
        }
        return {
          entryId: activeEntryId,
          ids: [...baseIds, notFoundRecordId],
        }
      })
    },
    [activeEntryId]
  )

  const detail = useContextRecordDetailViews({
    open: props.open && activeEntryId > 0,
    recordId: effectiveRecordId,
    recordKey,
    fallbackMetadata: selectedListRecord,
    viewModeOverride,
    perfScope: 'blacklist',
    onNotFound: handleRecordNotFound,
    isKnownNotFound:
      effectiveRecordId > 0 && notFoundIds.has(effectiveRecordId),
  })

  const detailRecord = detail.detailMetadata
  const conversation = detail.conversation
  const effectiveViewMode = detail.effectiveViewMode

  const riskHits = useMemo(
    () => (detailRecord ? parseContextRiskHits(detailRecord.risk_summary) : []),
    [detailRecord]
  )
  const keyedRiskHits = buildKeyedItems(
    riskHits,
    (hit) => `${hit.source}:${hit.severity}:${hit.rule}:${hit.detail ?? ''}`
  )
  const riskTags = detailRecord?.risk_tags
    ? detailRecord.risk_tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
    : []
  const riskKeywords = useMemo(
    () => extractRiskKeywords(riskHits, detailRecord?.risk_tags),
    [riskHits, detailRecord?.risk_tags]
  )

  const reviewNote =
    noteDraft?.key === recordKey
      ? noteDraft.value
      : (detailRecord?.review_note ?? '')

  const conversationSearch =
    searchState?.key === recordKey ? searchState.value : ''

  const handleConversationSearchChange = useCallback(
    (value: string) => {
      setSearchState({ key: recordKey, value })
    },
    [recordKey]
  )

  const handleSelectRecordId = useCallback(
    (recordId: number) => {
      updateTimelineState((prev) => ({
        ...prev,
        selectedRecordId: recordId,
      }))
    },
    [updateTimelineState]
  )

  useEffect(() => {
    if (!props.open || contextItems.length <= 1) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return
      }
      const target = event.target
      if (target instanceof HTMLElement) {
        if (
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable
        ) {
          return
        }
      }
      if (event.key === 'ArrowLeft' && prevRecord) {
        event.preventDefault()
        handleSelectRecordId(prevRecord.id)
      } else if (event.key === 'ArrowRight' && nextRecord) {
        event.preventDefault()
        handleSelectRecordId(nextRecord.id)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    contextItems.length,
    handleSelectRecordId,
    nextRecord,
    prevRecord,
    props.open,
  ])

  const reviewMutation = useMutation({
    mutationFn: async (payload: ReviewContextRecordPayload) => {
      if (!detailRecord || detailRecord.id <= 0) {
        throw new Error('Invalid record id')
      }
      const res = await reviewContextRecord(detailRecord.id, payload)
      if (!res.success) {
        throw createServerError(res, t('Failed to update review status'))
      }
      return res
    },
    onSuccess: async (res) => {
      toast.success(t('Review status updated'))
      if (res.data?.review_note !== undefined) {
        setNoteDraft({ key: recordKey, value: res.data.review_note })
      }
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
        queryClient.invalidateQueries({
          queryKey: ['conversation-blacklist-contexts'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['conversation-blacklists'],
        }),
      ])
    },
    onError: (err) => {
      handleServerError(err, t('Failed to update review status'))
    },
  })

  const handleJumpToHitKeyword = (keyword: string) => {
    const trimmed = keyword.trim()
    if (!trimmed) return
    setSearchState({ key: recordKey, value: trimmed })
    if (conversation) {
      setViewModeOverride({ key: recordKey, mode: 'conversation' })
    }
  }

  const entryStatusBadge = entry ? getBlacklistStatusBadgeConfig(entry) : null
  const entryEffectiveStatus = entry
    ? getBlacklistEffectiveStatus(entry)
    : 'active'
  const entryScopeBadge = entry
    ? getBlacklistScopeBadgeConfig(entry.scope)
    : null
  const entrySourceBadge = entry
    ? getBlacklistSourceBadgeConfig(entry.source)
    : null
  const entryMatchBadge = entry
    ? getBlacklistMatchTypeBadgeConfig(entry.match_type)
    : null
  const isRevoked = entry?.status === BLACKLIST_STATUS.REVOKED

  const riskConfig = detailRecord
    ? getRiskLevelBadgeConfig(detailRecord.risk_level)
    : null
  const reviewConfig = detailRecord
    ? getReviewStatusBadgeConfig(detailRecord.review_status)
    : null

  const rulePreviewParts = useMemo(
    () => (entry ? formatPreviewSnippet(entry.preview_text) : {}),
    [entry]
  )

  const headerDescription = useMemo(() => {
    if (!entry) return undefined
    const parts: string[] = [`#${entry.id}`]
    if (entry.session_id) {
      parts.push(
        `${t('Session ID')}: ${truncateIdentifier(entry.session_id, 36)}`
      )
    } else if (entry.transcript_fingerprint) {
      parts.push(
        `${t('Fingerprint')}: ${truncateIdentifier(entry.transcript_fingerprint, 20)}`
      )
    }
    if (entry.model_name) {
      parts.push(entry.model_name)
    }
    return parts.join(' · ')
  }, [entry, t])

  const getEmptyStateMessage = () => {
    if (!rawContextEnabled) {
      return t(
        'Raw context recording is currently disabled, so no request or response transcripts were saved for this conversation.'
      )
    }
    if (rawContextMode === 'selective') {
      return t(
        'Raw context recording is in selective mode. This user or API key may not have recording enabled, or previous records may have expired.'
      )
    }
    if (entry?.source === 'manual') {
      return t(
        'This rule was created manually. Context records will appear here if matching session traffic or blocked hits are captured.'
      )
    }
    return t(
      'No matching raw context records remain for this conversation. They may have been deleted, pruned by retention limits, or were not captured.'
    )
  }

  const showingOffPagePreferred =
    preferredRecordId > 0 &&
    effectiveRecordId === preferredRecordId &&
    currentIndex === -1
  const globalRecordPosition =
    currentIndex >= 0
      ? (contextPage - 1) * effectivePageSize + currentIndex + 1
      : 0

  let toggleStatusIcon = <Ban className='size-3.5' />
  if (props.isTogglingStatus) {
    toggleStatusIcon = <Loader2 className='size-3.5 animate-spin' />
  } else if (isRevoked) {
    toggleStatusIcon = <RotateCcw className='size-3.5' />
  }

  return (
    <Dialog
      open={props.open && entry !== null}
      onOpenChange={props.onOpenChange}
      title={
        entry ? (
          <div className='flex flex-wrap items-center gap-2'>
            <span>{t('Conversation Context')}</span>
            {entryStatusBadge && (
              <StatusBadge
                label={t(entryStatusBadge.labelKey)}
                variant={entryStatusBadge.variant}
                size='sm'
                copyable={false}
              />
            )}
            {entrySourceBadge && (
              <StatusBadge
                label={t(entrySourceBadge.labelKey)}
                variant={entrySourceBadge.variant}
                size='sm'
                copyable={false}
              />
            )}
          </div>
        ) : (
          t('Conversation Context')
        )
      }
      description={headerDescription}
      contentClassName={
        wideView
          ? 'sm:max-w-[96vw] max-h-[92vh]'
          : 'sm:max-w-5xl lg:max-w-6xl max-h-[92vh]'
      }
      footer={
        entry ? (
          <div className='flex w-full flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              {props.onRequestEdit && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='gap-1.5'
                  onClick={() => props.onRequestEdit?.(entry)}
                >
                  <Pencil className='size-3.5' />
                  {t('Edit Rule')}
                </Button>
              )}
              {props.onToggleStatus && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className={cn(
                    'gap-1.5',
                    !isRevoked && 'text-warning hover:text-warning'
                  )}
                  disabled={props.isTogglingStatus}
                  onClick={() =>
                    props.onToggleStatus?.(
                      entry,
                      isRevoked
                        ? BLACKLIST_STATUS.ACTIVE
                        : BLACKLIST_STATUS.REVOKED
                    )
                  }
                >
                  {toggleStatusIcon}
                  {isRevoked ? t('Reactivate') : t('Revoke')}
                </Button>
              )}
              {props.onRequestDelete && (
                <Button
                  type='button'
                  variant='destructive'
                  size='sm'
                  className='gap-1.5'
                  onClick={() => props.onRequestDelete?.(entry)}
                >
                  <Trash2 className='size-3.5' />
                  {t('Delete')}
                </Button>
              )}
            </div>
            <div className='flex items-center gap-2'>
              {detailRecord &&
                effectiveViewMode === 'raw' &&
                detail.rawLoadState === 'loaded' && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='gap-1.5'
                    onClick={() => setPrettyJson((prev) => !prev)}
                  >
                    <Code2 className='size-3.5' />
                    {prettyJson ? t('Raw Text') : t('Format JSON')}
                  </Button>
                )}
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='gap-1.5'
                disabled={contextsQuery.isFetching}
                onClick={() => {
                  setNotFoundState({ entryId: activeEntryId, ids: [] })
                  void contextsQuery.refetch()
                  detail.refetchActiveViews()
                }}
              >
                <RefreshCw
                  className={cn(
                    'size-3.5',
                    (contextsQuery.isFetching || detail.isFetchingDetail) &&
                      'animate-spin'
                  )}
                />
                {t('Refresh')}
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      {entry && (
        <div className='space-y-4'>
          {/* Top Workbench Navigation & Layout Controls */}
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2.5'>
            <div className='flex flex-wrap items-center gap-1.5'>
              {totalContexts === 1 && (
                <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                  1 / 1
                </span>
              )}
              {totalContexts > 1 && (
                <>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    className='h-7 gap-1 px-2 text-xs'
                    disabled={!prevRecord}
                    aria-label={t('Previous record')}
                    onClick={() => {
                      if (prevRecord) handleSelectRecordId(prevRecord.id)
                    }}
                  >
                    <ChevronLeft className='size-3.5' aria-hidden='true' />
                    <span className='hidden sm:inline'>
                      {t('Previous record')}
                    </span>
                  </Button>
                  <span className='text-muted-foreground px-1 font-mono text-xs tabular-nums'>
                    {showingOffPagePreferred
                      ? `#${preferredRecordId} / ${totalContexts}`
                      : `${globalRecordPosition} / ${totalContexts}`}
                  </span>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    className='h-7 gap-1 px-2 text-xs'
                    disabled={!nextRecord}
                    aria-label={t('Next record')}
                    onClick={() => {
                      if (nextRecord) handleSelectRecordId(nextRecord.id)
                    }}
                  >
                    <span className='hidden sm:inline'>{t('Next record')}</span>
                    <ChevronRight className='size-3.5' aria-hidden='true' />
                  </Button>

                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    className='h-7 gap-1 px-2 text-xs'
                    onClick={() =>
                      updateTimelineState((prev) => ({
                        page: 1,
                        order: prev.order === 'desc' ? 'asc' : 'desc',
                        selectedRecordId: null,
                      }))
                    }
                  >
                    <ArrowDownUp className='size-3' aria-hidden='true' />
                    {contextOrder === 'desc'
                      ? t('Newest First')
                      : t('Chronological')}
                  </Button>

                  {preferredRecordId > 0 &&
                    effectiveRecordId !== preferredRecordId && (
                      <Button
                        type='button'
                        variant='outline'
                        size='xs'
                        className='h-7 gap-1 px-2 text-xs'
                        onClick={() => handleSelectRecordId(preferredRecordId)}
                      >
                        <Sparkles className='size-3' aria-hidden='true' />
                        {t('Triggering Turn')}
                      </Button>
                    )}
                </>
              )}
            </div>

            <div className='flex flex-wrap items-center gap-1.5'>
              {riskConfig && (
                <StatusBadge
                  label={t(riskConfig.labelKey)}
                  variant={riskConfig.variant}
                  size='sm'
                  copyable={false}
                />
              )}
              {reviewConfig && (
                <StatusBadge
                  label={t(reviewConfig.labelKey)}
                  variant={reviewConfig.variant}
                  size='sm'
                  copyable={false}
                />
              )}
              <Button
                type='button'
                variant='outline'
                size='xs'
                className='h-7 gap-1 px-2 text-xs'
                aria-pressed={wideView}
                onClick={() => setWideView((prev) => !prev)}
              >
                {wideView ? (
                  <>
                    <Minimize2 className='size-3' aria-hidden='true' />
                    {t('Standard View')}
                  </>
                ) : (
                  <>
                    <Maximize2 className='size-3' aria-hidden='true' />
                    {t('Wide View')}
                  </>
                )}
              </Button>
            </div>
          </div>

          {/* Two-Pane Workbench */}
          <div className='grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]'>
            {/* LEFT PANE: Timeline + Conversation / Raw Payload Reader */}
            <div className='min-w-0 space-y-3'>
              {contextsQuery.isLoading && effectiveRecordId === 0 && (
                <LoadingState
                  className='bg-muted/20 min-h-48 rounded-lg border'
                  message={t('Loading conversation context...')}
                />
              )}

              {contextsQuery.isLoading && effectiveRecordId > 0 && (
                <div className='bg-muted/20 flex items-center gap-2 rounded-md border px-3 py-1.5'>
                  <LoadingState
                    inline
                    size='sm'
                    message={t('Loading related records...')}
                  />
                </div>
              )}

              {!contextsQuery.isLoading && contextsQuery.isError && (
                <div className='border-destructive/40 bg-destructive/5 flex flex-col items-center justify-center gap-2.5 rounded-lg border p-6 text-center'>
                  <AlertTriangle className='text-destructive size-5' />
                  <p className='text-destructive text-xs font-medium'>
                    {getServerErrorMessage(
                      contextsQuery.error,
                      t('Failed to load conversation context records')
                    )}
                  </p>
                  <Button
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => void contextsQuery.refetch()}
                  >
                    <RefreshCw className='mr-1 size-3' />
                    {t('Retry')}
                  </Button>
                </div>
              )}

              {contextsResolved && totalContexts === 0 && (
                <div className='space-y-3'>
                  <div className='bg-muted/20 flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-6 py-10 text-center'>
                    <FileSearch className='text-muted-foreground size-8 opacity-70' />
                    <div className='space-y-1'>
                      <h3 className='text-sm font-semibold'>
                        {t('No Captured Context Found')}
                      </h3>
                      <p className='text-muted-foreground max-w-md text-xs leading-relaxed'>
                        {getEmptyStateMessage()}
                      </p>
                    </div>
                    {!rawContextEnabled && props.onOpenRecordingSettings && (
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='mt-1 gap-1.5'
                        onClick={() => {
                          props.onOpenChange(false)
                          props.onOpenRecordingSettings?.()
                        }}
                      >
                        <Settings2 className='size-3.5' />
                        {t('Recording Settings')}
                      </Button>
                    )}
                  </div>

                  {/* Fallback Rule Snapshot */}
                  {(entry.preview_text ||
                    entry.reason ||
                    entry.custom_message) && (
                    <div className='bg-muted/20 space-y-2.5 rounded-lg border p-3.5 text-xs'>
                      <div className='flex items-center justify-between gap-2'>
                        <span className='font-semibold'>
                          {t('Saved Rule Snapshot')}
                        </span>
                        {entry.preview_text && (
                          <CopyButton
                            value={entry.preview_text}
                            variant='ghost'
                            size='sm'
                            className='h-6 gap-1 px-2 text-xs'
                            iconClassName='size-3'
                            aria-label={`${t('Copy to clipboard')} ${t('Preview')}`}
                          >
                            {t('Copy')}
                          </CopyButton>
                        )}
                      </div>
                      {entry.preview_text && (
                        <div className='bg-background/80 space-y-1 rounded border p-2.5'>
                          {rulePreviewParts.singleSnippet ? (
                            <p className='text-foreground break-all whitespace-pre-wrap'>
                              {rulePreviewParts.singleSnippet}
                            </p>
                          ) : (
                            <>
                              {rulePreviewParts.userSnippet && (
                                <p className='text-foreground break-all'>
                                  <span className='text-muted-foreground mr-1.5 font-mono text-[10px]'>
                                    U:
                                  </span>
                                  {rulePreviewParts.userSnippet}
                                </p>
                              )}
                              {rulePreviewParts.replySnippet && (
                                <p className='text-muted-foreground break-all'>
                                  <span className='mr-1.5 font-mono text-[10px]'>
                                    A:
                                  </span>
                                  {rulePreviewParts.replySnippet}
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      )}
                      {entry.reason && (
                        <div>
                          <span className='text-muted-foreground'>
                            {t('Reason')}:{' '}
                          </span>
                          <span className='break-all'>{entry.reason}</span>
                        </div>
                      )}
                      {entry.custom_message && (
                        <div>
                          <span className='text-muted-foreground'>
                            {t('Custom Cyber Abuse Message')}:{' '}
                          </span>
                          <span className='break-all'>
                            {entry.custom_message}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {contextsResolved && totalContexts > 0 && (
                <>
                  {/* Multi-record Context Timeline Selector */}
                  {(totalContexts > 1 ||
                    contextItems.length > 1 ||
                    totalContextPages > 1) && (
                    <div className='bg-muted/20 rounded-lg border'>
                      <div className='flex flex-wrap items-center justify-between gap-2 px-3 py-2'>
                        <button
                          type='button'
                          className='flex items-center gap-1.5 text-xs font-semibold'
                          aria-expanded={!timelineCollapsed}
                          onClick={() => setTimelineCollapsed((prev) => !prev)}
                        >
                          {timelineCollapsed ? (
                            <ChevronDown
                              className='size-3.5'
                              aria-hidden='true'
                            />
                          ) : (
                            <ChevronUp
                              className='size-3.5'
                              aria-hidden='true'
                            />
                          )}
                          <span>
                            {t('Captured Contexts ({{count}})', {
                              count: totalContexts,
                            })}
                          </span>
                        </button>

                        {totalContextPages > 1 && (
                          <div className='flex items-center gap-1.5 text-xs'>
                            <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                              {contextPage} / {totalContextPages}
                            </span>
                            <Button
                              type='button'
                              variant='outline'
                              size='xs'
                              className='h-6 w-6 p-0'
                              disabled={
                                contextPage <= 1 || contextsQuery.isFetching
                              }
                              aria-label={t('Previous page')}
                              onClick={() =>
                                updateTimelineState((prev) => ({
                                  ...prev,
                                  page: Math.max(1, prev.page - 1),
                                  selectedRecordId: null,
                                }))
                              }
                            >
                              <ChevronLeft className='size-3.5' />
                            </Button>
                            <Button
                              type='button'
                              variant='outline'
                              size='xs'
                              className='h-6 w-6 p-0'
                              disabled={
                                contextPage >= totalContextPages ||
                                contextsQuery.isFetching
                              }
                              aria-label={t('Next page')}
                              onClick={() =>
                                updateTimelineState((prev) => ({
                                  ...prev,
                                  page: Math.min(
                                    totalContextPages,
                                    prev.page + 1
                                  ),
                                  selectedRecordId: null,
                                }))
                              }
                            >
                              <ChevronRight className='size-3.5' />
                            </Button>
                          </div>
                        )}
                      </div>

                      {!timelineCollapsed && (
                        <div className='max-h-44 space-y-1 overflow-y-auto border-t p-2'>
                          {contextItems.map((item) => {
                            const isActive = item.id === effectiveRecordId
                            const itemRisk = getRiskLevelBadgeConfig(
                              item.risk_level
                            )
                            const itemReview = getReviewStatusBadgeConfig(
                              item.review_status
                            )
                            const snippet = formatSnippetOneLine(
                              item.preview_text
                            )
                            const extraReasons = item.match_reasons.filter(
                              (reason) =>
                                !(
                                  item.is_blacklist_hit &&
                                  reason === 'blacklist_hit'
                                ) &&
                                !(item.is_source && reason === 'source_record')
                            )

                            return (
                              <button
                                key={item.id}
                                type='button'
                                aria-current={isActive ? 'true' : undefined}
                                className={cn(
                                  'flex w-full flex-col gap-1 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors',
                                  isActive
                                    ? 'border-primary/60 bg-primary/8 ring-primary/20 ring-1'
                                    : 'bg-background/70 hover:bg-muted/50 border-transparent'
                                )}
                                onClick={() => handleSelectRecordId(item.id)}
                              >
                                <div className='flex flex-wrap items-center justify-between gap-1.5'>
                                  <div className='flex flex-wrap items-center gap-1'>
                                    <span className='font-mono text-[11px] font-medium'>
                                      {formatTimestampToDate(item.created_at)}
                                    </span>
                                    {item.is_source && (
                                      <StatusBadge
                                        label={t('Triggering Turn')}
                                        variant='purple'
                                        size='sm'
                                        copyable={false}
                                      />
                                    )}
                                    {item.is_blacklist_hit && (
                                      <StatusBadge
                                        label={t('Blocked Hit')}
                                        variant='danger'
                                        size='sm'
                                        copyable={false}
                                      />
                                    )}
                                    <StatusBadge
                                      label={String(item.status || '-')}
                                      variant={getHttpStatusVariant(
                                        item.status
                                      )}
                                      size='sm'
                                      copyable={false}
                                    />
                                    <StatusBadge
                                      label={t(itemRisk.labelKey)}
                                      variant={itemRisk.variant}
                                      size='sm'
                                      copyable={false}
                                    />
                                    {itemReview && (
                                      <StatusBadge
                                        label={t(itemReview.labelKey)}
                                        variant={itemReview.variant}
                                        size='sm'
                                        copyable={false}
                                      />
                                    )}
                                  </div>
                                  <div className='flex flex-wrap items-center gap-1'>
                                    {extraReasons.map((reason) => {
                                      const cfg =
                                        getBlacklistMatchReasonBadgeConfig(
                                          reason
                                        )
                                      return (
                                        <StatusBadge
                                          key={reason}
                                          label={t(cfg.labelKey)}
                                          variant={cfg.variant}
                                          size='sm'
                                          copyable={false}
                                        />
                                      )
                                    })}
                                    <span className='text-muted-foreground font-mono text-[10px]'>
                                      #{item.id}
                                    </span>
                                  </div>
                                </div>
                                {snippet && (
                                  <p className='text-muted-foreground line-clamp-1 text-[11px] break-all'>
                                    {snippet}
                                  </p>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Single-record match reason badges strip */}
                  {totalContexts === 1 &&
                    contextItems.length === 1 &&
                    selectedListRecord && (
                      <div className='bg-muted/20 flex flex-wrap items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs'>
                        <span className='text-muted-foreground text-[11px] font-medium'>
                          {t('Matched By')}:
                        </span>
                        {selectedListRecord.is_source && (
                          <StatusBadge
                            label={t('Triggering Turn')}
                            variant='purple'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {selectedListRecord.is_blacklist_hit && (
                          <StatusBadge
                            label={t('Blocked Hit')}
                            variant='danger'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {selectedListRecord.match_reasons
                          .filter(
                            (reason) =>
                              !(
                                selectedListRecord.is_blacklist_hit &&
                                reason === 'blacklist_hit'
                              ) &&
                              !(
                                selectedListRecord.is_source &&
                                reason === 'source_record'
                              )
                          )
                          .map((reason) => {
                            const cfg =
                              getBlacklistMatchReasonBadgeConfig(reason)
                            return (
                              <StatusBadge
                                key={reason}
                                label={t(cfg.labelKey)}
                                variant={cfg.variant}
                                size='sm'
                                copyable={false}
                              />
                            )
                          })}
                        <span className='text-muted-foreground ms-auto font-mono text-[11px]'>
                          #{selectedListRecord.id} ·{' '}
                          {formatTimestampToDate(selectedListRecord.created_at)}
                        </span>
                      </div>
                    )}

                  {effectiveRecordId === 0 && notFoundIds.size > 0 && (
                    <EmptyState
                      icon={FileSearch}
                      bordered
                      className='bg-muted/20 min-h-48 rounded-lg'
                      title={t('Context Record Unavailable')}
                      description={t(
                        'This context record is no longer available. It may have been deleted or pruned.'
                      )}
                    />
                  )}
                </>
              )}

              {/* Parallel-loaded or Selected Conversation / Raw Payload Reader */}
              {effectiveRecordId > 0 &&
                !(contextsResolved && totalContexts === 0) && (
                  <ContextRecordReaderPane
                    recordId={effectiveRecordId}
                    detail={detail}
                    prettyJson={prettyJson}
                    onPrettyJsonChange={setPrettyJson}
                    onSelectViewMode={(mode) =>
                      setViewModeOverride({ key: recordKey, mode })
                    }
                    riskKeywords={riskKeywords}
                    conversationSearch={conversationSearch}
                    onConversationSearchChange={handleConversationSearchChange}
                  />
                )}
            </div>

            {/* RIGHT PANE: Sticky Rule Summary, Compliance Review, Risk Hits & Relay Trace */}
            <aside className='min-w-0 space-y-4 lg:sticky lg:top-0 lg:self-start'>
              {/* 1. Blacklist Rule Summary */}
              <DetailSection
                icon={<Ban className='size-3.5' aria-hidden='true' />}
                iconTone={
                  entryEffectiveStatus === 'active' ? 'destructive' : undefined
                }
                label={t('Blacklist Rule')}
              >
                <div className='flex flex-wrap items-center gap-1.5 pb-1'>
                  {entryStatusBadge && (
                    <StatusBadge
                      label={t(entryStatusBadge.labelKey)}
                      variant={entryStatusBadge.variant}
                      size='sm'
                      copyable={false}
                    />
                  )}
                  {entryScopeBadge && (
                    <StatusBadge
                      label={t(entryScopeBadge.labelKey)}
                      variant={entryScopeBadge.variant}
                      size='sm'
                      copyable={false}
                    />
                  )}
                  {entryMatchBadge && (
                    <StatusBadge
                      label={t(entryMatchBadge.labelKey)}
                      variant={entryMatchBadge.variant}
                      size='sm'
                      copyable={false}
                    />
                  )}
                  {entrySourceBadge && (
                    <StatusBadge
                      label={t(entrySourceBadge.labelKey)}
                      variant={entrySourceBadge.variant}
                      size='sm'
                      copyable={false}
                    />
                  )}
                </div>

                {(entry.user_id > 0 || entry.username) && (
                  <DetailRow
                    label={t('User')}
                    value={
                      <div className='flex flex-wrap items-center gap-2'>
                        <span>{formatBlacklistUserDisplay(entry)}</span>
                        {entry.user_id > 0 && props.onManageUser && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-6 gap-1 px-2 text-xs'
                            onClick={() => props.onManageUser?.(entry.user_id)}
                          >
                            <UserCog className='size-3' />
                            {t('Manage User')}
                          </Button>
                        )}
                      </div>
                    }
                    mono
                  />
                )}

                {(entry.token_id > 0 || entry.token_name) && (
                  <DetailRow
                    label={t('Token')}
                    value={formatBlacklistTokenDisplay(entry)}
                    mono
                  />
                )}

                {entry.model_name && (
                  <DetailRow label={t('Model')} value={entry.model_name} mono />
                )}

                {entry.relay_format && (
                  <DetailRow
                    label={t('Relay Format')}
                    value={entry.relay_format}
                    mono
                  />
                )}

                {entry.session_id && (
                  <DetailRow
                    label={t('Session ID')}
                    value={
                      <div className='flex items-center gap-1.5'>
                        <span className='break-all'>{entry.session_id}</span>
                        <CopyButton
                          value={entry.session_id}
                          variant='ghost'
                          size='sm'
                          className='h-5 w-5 shrink-0 p-0'
                          iconClassName='size-3'
                          aria-label={`${t('Copy to clipboard')} ${t('Session ID')}`}
                        />
                      </div>
                    }
                    mono
                  />
                )}

                {entry.session_key_hash && (
                  <DetailRow
                    label={t('Session Hash')}
                    value={
                      <div className='flex items-center gap-1.5'>
                        <span className='break-all'>
                          {truncateIdentifier(entry.session_key_hash, 24)}
                        </span>
                        <CopyButton
                          value={entry.session_key_hash}
                          variant='ghost'
                          size='sm'
                          className='h-5 w-5 shrink-0 p-0'
                          iconClassName='size-3'
                          aria-label={`${t('Copy to clipboard')} ${t('Session Hash')}`}
                        />
                      </div>
                    }
                    mono
                  />
                )}

                {entry.transcript_fingerprint && (
                  <DetailRow
                    label={t('Fingerprint')}
                    value={
                      <div className='flex items-center gap-1.5'>
                        <span className='break-all'>
                          {truncateIdentifier(entry.transcript_fingerprint, 24)}
                          {entry.transcript_prefix_len > 0
                            ? ` (${entry.transcript_prefix_len})`
                            : ''}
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
                    }
                    mono
                  />
                )}

                <DetailRow
                  label={t('Hits')}
                  value={
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <span className='font-semibold tabular-nums'>
                        {formatNumber(entry.hit_count, locale)}
                      </span>
                      {entry.last_hit_at > 0 && (
                        <span
                          className='text-muted-foreground text-[11px]'
                          title={formatTimestampToDate(entry.last_hit_at)}
                        >
                          ({t('Last hit')}:{' '}
                          {formatTimestampRelative(
                            entry.last_hit_at,
                            'seconds',
                            locale
                          )}
                          )
                        </span>
                      )}
                    </div>
                  }
                  mono
                />

                <DetailRow
                  label={t('Expiration')}
                  value={
                    entry.expires_at > 0 ? (
                      <span title={formatTimestampToDate(entry.expires_at)}>
                        {formatTimestampToDate(entry.expires_at)}{' '}
                        <span className='text-muted-foreground text-[11px]'>
                          (
                          {formatTimestampRelative(
                            entry.expires_at,
                            'seconds',
                            locale
                          )}
                          )
                        </span>
                      </span>
                    ) : (
                      t('Permanent')
                    )
                  }
                  mono
                />

                {entry.reason && (
                  <DetailRow label={t('Reason')} value={entry.reason} />
                )}

                {entry.custom_message && (
                  <DetailRow
                    label={t('Custom Message')}
                    value={entry.custom_message}
                  />
                )}

                {entry.source_request_id && (
                  <DetailRow
                    label={t('Source Request ID')}
                    value={
                      <div className='flex items-center gap-1.5'>
                        <span className='break-all'>
                          {entry.source_request_id}
                        </span>
                        <CopyButton
                          value={entry.source_request_id}
                          variant='ghost'
                          size='sm'
                          className='h-5 w-5 shrink-0 p-0'
                          iconClassName='size-3'
                          aria-label={`${t('Copy to clipboard')} ${t('Source Request ID')}`}
                        />
                      </div>
                    }
                    mono
                  />
                )}

                <DetailRow
                  label={t('Created')}
                  value={
                    <span>
                      {formatTimestampToDate(entry.created_at)}
                      {entry.created_by ? ` · ${entry.created_by}` : ''}
                    </span>
                  }
                  mono
                />

                {entry.revoked_at > 0 && (
                  <DetailRow
                    label={t('Revoked')}
                    value={
                      <span>
                        {formatTimestampToDate(entry.revoked_at)}
                        {entry.revoked_by ? ` · ${entry.revoked_by}` : ''}
                      </span>
                    }
                    mono
                  />
                )}
              </DetailSection>

              {/* 2. Compliance Review for Selected Context Record */}
              {detailRecord && detailRecord.id > 0 && (
                <DetailSection
                  icon={<ShieldCheck className='size-3.5' aria-hidden='true' />}
                  label={t('Compliance Review')}
                >
                  {(detailRecord.reviewed_by ||
                    detailRecord.reviewed_at > 0) && (
                    <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
                      {detailRecord.reviewed_by ? (
                        <span>
                          {t('Reviewed by')}: {detailRecord.reviewed_by}
                        </span>
                      ) : null}
                      {detailRecord.reviewed_at > 0 ? (
                        <span className='font-mono'>
                          ({formatTimestampToDate(detailRecord.reviewed_at)})
                        </span>
                      ) : null}
                    </div>
                  )}
                  <Textarea
                    value={reviewNote}
                    onChange={(e) =>
                      setNoteDraft({ key: recordKey, value: e.target.value })
                    }
                    placeholder={t('Add a compliance review note...')}
                    aria-label={t('Review Note')}
                    maxLength={512}
                    rows={2}
                    className='bg-background min-h-14 text-xs'
                  />
                  <div className='flex flex-wrap items-center justify-end gap-2 pt-1'>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='gap-1.5'
                      disabled={reviewMutation.isPending}
                      onClick={() =>
                        reviewMutation.mutate({
                          review_status: 'approved',
                          review_note: reviewNote.trim(),
                        })
                      }
                    >
                      <CheckCircle2 className='text-success size-3.5' />
                      {t('Mark Approved')}
                    </Button>
                    <Button
                      type='button'
                      variant='destructive'
                      size='sm'
                      className='gap-1.5'
                      disabled={reviewMutation.isPending}
                      onClick={() =>
                        reviewMutation.mutate({
                          review_status: 'violation',
                          review_note: reviewNote.trim(),
                        })
                      }
                    >
                      <AlertTriangle className='size-3.5' />
                      {t('Mark Violation')}
                    </Button>
                  </div>
                </DetailSection>
              )}

              {/* 3. Risk Hits */}
              {detailRecord && (riskTags.length > 0 || riskHits.length > 0) && (
                <DetailSection
                  icon={<ShieldAlert className='size-3.5' aria-hidden='true' />}
                  iconTone={
                    detailRecord.risk_level === 'high' ||
                    detailRecord.risk_level === 'blocked'
                      ? 'destructive'
                      : 'warning'
                  }
                  label={t('Risk Hits')}
                >
                  {riskTags.length > 0 && (
                    <div className='flex flex-wrap gap-1.5 pb-1'>
                      {riskTags.map((tag) => {
                        if (tag === 'blacklist:conversation') {
                          return (
                            <StatusBadge
                              key={tag}
                              icon={Ban}
                              label={t('Conversation Blacklist')}
                              variant='danger'
                              size='sm'
                              copyable={false}
                            />
                          )
                        }
                        if (tag === 'upstream:cyber_policy') {
                          return (
                            <StatusBadge
                              key={tag}
                              icon={ShieldAlert}
                              label={t('Upstream Cyber Policy')}
                              variant='danger'
                              size='sm'
                              copyable={false}
                            />
                          )
                        }
                        const tagKeyword =
                          extractRiskKeywords([], tag)[0] ?? tag
                        return (
                          <button
                            key={tag}
                            type='button'
                            className='rounded transition-opacity hover:opacity-80'
                            onClick={() => handleJumpToHitKeyword(tagKeyword)}
                          >
                            <StatusBadge
                              label={tag}
                              variant='neutral'
                              size='sm'
                              copyable={false}
                            />
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {keyedRiskHits.map(({ item: hit, key: hitKey }) => {
                    const hitConfig = getRiskLevelBadgeConfig(hit.severity)
                    const hitKeyword = getHitSearchKeyword(hit)
                    return (
                      <button
                        key={hitKey}
                        type='button'
                        className='bg-background/70 hover:border-primary/50 hover:bg-muted/40 flex w-full flex-col gap-1 rounded border p-2 text-left text-xs transition-colors'
                        onClick={() => handleJumpToHitKeyword(hitKeyword)}
                      >
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <StatusBadge
                            label={t(hitConfig.labelKey)}
                            variant={hitConfig.variant}
                            size='sm'
                            copyable={false}
                          />
                          {hit.source && (
                            <StatusBadge
                              label={hit.source}
                              variant='neutral'
                              size='sm'
                              copyable={false}
                            />
                          )}
                          {hit.rule && (
                            <span className='font-mono font-medium'>
                              {hit.rule}
                            </span>
                          )}
                        </div>
                        {hit.detail ? (
                          <p className='text-muted-foreground break-all'>
                            {hit.detail}
                          </p>
                        ) : null}
                      </button>
                    )
                  })}
                </DetailSection>
              )}

              {/* 4. Selected Record Relay Trace */}
              {detailRecord && (
                <DetailSection label={t('Metadata & Relay Trace')}>
                  <DetailRow
                    label={t('Time')}
                    value={formatTimestampToDate(detailRecord.created_at)}
                    mono
                  />
                  <DetailRow
                    label={t('Channel ID')}
                    value={
                      detailRecord.channel_id > 0
                        ? `#${detailRecord.channel_id}`
                        : '-'
                    }
                    mono
                  />
                  <DetailRow
                    label={t('Client IP')}
                    value={detailRecord.ip || '-'}
                    mono
                  />
                  <DetailRow
                    label={t('Request ID')}
                    value={
                      detailRecord.request_id ? (
                        <div className='flex items-center gap-1.5'>
                          <span className='break-all'>
                            {detailRecord.request_id}
                          </span>
                          <CopyButton
                            value={detailRecord.request_id}
                            variant='ghost'
                            size='sm'
                            className='h-5 w-5 shrink-0 p-0'
                            iconClassName='size-3'
                            aria-label={`${t('Copy to clipboard')} ${t('Request ID')}`}
                          />
                        </div>
                      ) : (
                        '-'
                      )
                    }
                    mono
                  />
                  <DetailRow
                    label={t('Upstream Request ID')}
                    value={
                      detailRecord.upstream_request_id ? (
                        <div className='flex items-center gap-1.5'>
                          <span className='break-all'>
                            {detailRecord.upstream_request_id}
                          </span>
                          <CopyButton
                            value={detailRecord.upstream_request_id}
                            variant='ghost'
                            size='sm'
                            className='h-5 w-5 shrink-0 p-0'
                            iconClassName='size-3'
                            aria-label={`${t('Copy to clipboard')} ${t('Upstream Request ID')}`}
                          />
                        </div>
                      ) : (
                        '-'
                      )
                    }
                    mono
                  />
                  <DetailRow
                    label={t('Status')}
                    value={
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <StatusBadge
                          label={String(detailRecord.status || '-')}
                          variant={getHttpStatusVariant(detailRecord.status)}
                          size='sm'
                          copyable={false}
                        />
                        <StatusBadge
                          label={
                            detailRecord.is_stream ? t('Stream') : t('Sync')
                          }
                          variant={detailRecord.is_stream ? 'blue' : 'neutral'}
                          size='sm'
                          copyable={false}
                        />
                        <StatusBadge
                          label={
                            detailRecord.truncated
                              ? t('Truncated')
                              : t('Complete')
                          }
                          variant={
                            detailRecord.truncated ? 'warning' : 'success'
                          }
                          size='sm'
                          copyable={false}
                        />
                        {detailRecord.encrypted && (
                          <StatusBadge
                            icon={Lock}
                            label={t('Encrypted')}
                            variant='purple'
                            size='sm'
                            copyable={false}
                          />
                        )}
                        {detailRecord.media_stripped > 0 && (
                          <StatusBadge
                            label={t('{{count}} media stripped', {
                              count: detailRecord.media_stripped,
                            })}
                            variant='info'
                            size='sm'
                            copyable={false}
                          />
                        )}
                      </div>
                    }
                  />
                </DetailSection>
              )}
            </aside>
          </div>
        </div>
      )}
    </Dialog>
  )
}
