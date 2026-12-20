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
/* eslint-disable react-refresh/only-export-components */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  FileSearch,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Trash2,
  UserCog,
} from 'lucide-react'
import {
  type ComponentType,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerErrorMessage,
  getServerErrorSources,
  getServerErrorStatus,
} from '@/lib/server-error-message'

import {
  CONTEXT_CONVERSATION_STALE_TIME_MS,
  CONTEXT_RAW_GC_TIME_MS,
  CONTEXT_RAW_STALE_TIME_MS,
  CONTEXT_RECORD_DETAIL_QUERY_KEY,
  getContextRecordConversation,
  getContextRecordDetailQueryKey,
  getContextRecordRaw,
  reviewContextRecord,
} from '../api'
import type {
  ContextConversationState,
  ContextRecord,
  ContextRecordConversation,
  ContextRecordMetadata,
  ContextRecordRaw,
} from '../data/schema'
import {
  extractRiskKeywords,
  formatBytes,
  formatPayloadForDisplay,
  getUtf8ByteLength,
  parseContextConversation,
  type ParsedContextConversation,
  resolveRecordConversation,
} from '../lib/raw-context-parser'
import type {
  ContextRiskHit,
  GetContextRecordConversationResponse,
  GetContextRecordRawResponse,
  RawPayloadLoadState,
  ReviewContextRecordPayload,
} from '../types'
import { DetailRow, DetailSection } from './dialogs/log-detail-layout'
import {
  ConversationView,
  type ConversationViewProps,
} from './raw-context-conversation-view'
import {
  RawContextPayloadView,
  type RawContextPayloadViewProps,
} from './raw-context-payload-view'

export {
  ConversationView,
  formatBytes,
  formatPayloadForDisplay,
  getUtf8ByteLength,
  parseContextConversation,
}

export function getHttpStatusVariant(status: number): StatusVariant {
  if (status >= 200 && status < 300) return 'success'
  if (status >= 400 && status < 500) return 'warning'
  if (status >= 500 || status <= 0) return 'danger'
  return 'info'
}

export function getRiskLevelBadgeConfig(riskLevel: string): {
  labelKey: string
  variant: StatusVariant
} {
  switch (riskLevel.toLowerCase()) {
    case 'blocked':
      return { labelKey: 'Blocked', variant: 'danger' }
    case 'high':
      return { labelKey: 'High', variant: 'danger' }
    case 'medium':
      return { labelKey: 'Medium', variant: 'warning' }
    case 'low':
      return { labelKey: 'Low', variant: 'info' }
    default:
      return { labelKey: 'Clean', variant: 'success' }
  }
}

export function getPayloadStorageBadgeConfig(payloadStorage: string): {
  labelKey: string
  variant: StatusVariant
} {
  switch (payloadStorage.toLowerCase()) {
    case 's3':
      return { labelKey: 'S3 / R2', variant: 'blue' }
    case 'local':
      return { labelKey: 'Local Disk', variant: 'info' }
    case 'failed':
      return { labelKey: 'Failed', variant: 'danger' }
    case 'db':
    case '':
      return { labelKey: 'Database', variant: 'neutral' }
    default:
      return { labelKey: payloadStorage, variant: 'neutral' }
  }
}

export function getReviewStatusBadgeConfig(reviewStatus: string): {
  labelKey: string
  variant: StatusVariant
} | null {
  switch (reviewStatus.toLowerCase()) {
    case 'pending':
      return { labelKey: 'Pending', variant: 'warning' }
    case 'approved':
      return { labelKey: 'Approved', variant: 'success' }
    case 'violation':
      return { labelKey: 'Violation', variant: 'danger' }
    default:
      return null
  }
}

export function formatTokenSummary(record: ContextRecordMetadata): string {
  if (record.token_name) {
    return record.token_id
      ? `${record.token_name} (#${record.token_id})`
      : record.token_name
  }
  if (record.token_id && record.token_id > 0) {
    return `#${record.token_id}`
  }
  return '-'
}

export function parseContextRiskHits(raw: string): ContextRiskHit[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const hits: ContextRiskHit[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const source = typeof obj.source === 'string' ? obj.source : ''
      const severity = typeof obj.severity === 'string' ? obj.severity : 'low'
      const rule = typeof obj.rule === 'string' ? obj.rule : ''
      const detail = typeof obj.detail === 'string' ? obj.detail : undefined
      if (source || rule) {
        hits.push({ source, severity, rule, detail })
      }
    }
    return hits
  } catch {
    return []
  }
}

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

function isSameContextRecord(a: ContextRecord, b: ContextRecord): boolean {
  if (a.id > 0 && b.id > 0) {
    return a.id === b.id
  }
  return a.request_id === b.request_id && a.created_at === b.created_at
}

function getHitSearchKeyword(hit: ContextRiskHit): string {
  const keywords = extractRiskKeywords([hit])
  if (keywords.length > 0) {
    return keywords[0]
  }
  if (hit.rule) return hit.rule
  return hit.detail ?? ''
}

const EMPTY_RECORDS: readonly ContextRecord[] = []

type ConversationViewWithLazyProps = ConversationViewProps & {
  recordId?: number | string
  conversationState?: ContextConversationState
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
}

type RawContextPayloadViewWithLazyProps = Omit<
  RawContextPayloadViewProps,
  'request' | 'response'
> & {
  request?: string
  response?: string
  recordId?: number | string
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
  onEnsureRawPayload?: () => Promise<{
    request: string
    response: string
  } | null>
  active?: boolean
}

type ResolveRecordConversationWithOptions = (
  conversationJson?: string,
  requestRaw?: string,
  responseRaw?: string,
  options?: {
    recordId?: number | string
    allowRawEnrichment?: boolean
  }
) => ReturnType<typeof resolveRecordConversation>

const LazyConversationView =
  ConversationView as ComponentType<ConversationViewWithLazyProps>
const LazyRawContextPayloadView =
  RawContextPayloadView as ComponentType<RawContextPayloadViewWithLazyProps>
const resolveRecordConversationWithOptions =
  resolveRecordConversation as ResolveRecordConversationWithOptions

export function isContextRecordNotFoundError(error: unknown): boolean {
  if (getServerErrorStatus(error) === 404) return true
  return getServerErrorSources(error).some(
    (source) => source.message_key === 'Raw context record not found'
  )
}

export function markContextPerf(
  name: string,
  detail?: Record<string, string | number | boolean>
): void {
  if (
    typeof performance === 'undefined' ||
    typeof performance.mark !== 'function'
  ) {
    return
  }
  try {
    performance.mark(name, detail ? { detail } : undefined)
  } catch {
    // Ignore environments that reject performance.mark options
  }
}

export interface UseContextRecordDetailViewsOptions {
  open: boolean
  recordId: number
  recordKey: string
  fallbackMetadata: ContextRecordMetadata | null
  inlineLegacyRecord?: ContextRecord | null
  viewModeOverride: { key: string; mode: 'conversation' | 'raw' } | null
  perfScope: 'detail' | 'blacklist'
  onNotFound?: (recordId: number) => void
  isKnownNotFound?: boolean
}

export interface UseContextRecordDetailViewsResult {
  conversationQuery: UseQueryResult<GetContextRecordConversationResponse, Error>
  rawQuery: UseQueryResult<GetContextRecordRawResponse, Error>
  conversationRecord: ContextRecordConversation | null
  rawRecord: ContextRecordRaw | null
  detailMetadata: ContextRecordMetadata | null
  conversationState: ContextConversationState | undefined
  conversation: ParsedContextConversation | null
  hasStoredConversation: boolean
  isConversationLoading: boolean
  isConversationNotFound: boolean
  needsConversationFallback: boolean
  rawLoadState: RawPayloadLoadState
  rawError: string | null
  rawRequest: string | undefined
  rawResponse: string | undefined
  effectiveViewMode: 'conversation' | 'raw'
  isFetchingDetail: boolean
  requestRawPayload: () => void
  ensureRawPayload: () => Promise<{ request: string; response: string } | null>
  refetchActiveViews: () => void
}

export function useContextRecordDetailViews(
  options: UseContextRecordDetailViewsOptions
): UseContextRecordDetailViewsResult {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [rawRequestedKey, setRawRequestedKey] = useState<string | null>(null)
  const [trackedState, setTrackedState] = useState({
    open: options.open,
    recordKey: options.recordKey,
  })

  if (
    trackedState.open !== options.open ||
    trackedState.recordKey !== options.recordKey
  ) {
    setTrackedState({ open: options.open, recordKey: options.recordKey })
    if (rawRequestedKey !== null) {
      setRawRequestedKey(null)
    }
  }

  const activeRecordId =
    options.open && options.recordId > 0 && !options.isKnownNotFound
      ? options.recordId
      : 0
  const isInlineLegacy =
    options.open && options.recordId <= 0 && Boolean(options.inlineLegacyRecord)

  useEffect(() => {
    if (!options.open || activeRecordId <= 0) return
    markContextPerf(`raw-context:${options.perfScope}:open`, {
      recordId: activeRecordId,
    })
  }, [activeRecordId, options.open, options.perfScope])

  const onNotFound = options.onNotFound
  const conversationQuery = useQuery({
    queryKey: getContextRecordDetailQueryKey(activeRecordId, 'conversation'),
    queryFn: async ({ signal }) => {
      markContextPerf(`raw-context:${options.perfScope}:conversation-request`, {
        recordId: activeRecordId,
      })
      try {
        const res = await getContextRecordConversation(activeRecordId, {
          signal,
        })
        if (!res.success || !res.data) {
          throw createServerError(
            res,
            t('Failed to load context record details')
          )
        }
        markContextPerf(
          `raw-context:${options.perfScope}:conversation-response`,
          {
            recordId: activeRecordId,
            conversationState: res.data.conversation_state,
            requestBytes: res.data.request_bytes,
            responseBytes: res.data.response_bytes,
          }
        )
        return res
      } catch (err) {
        if (isContextRecordNotFoundError(err)) {
          onNotFound?.(activeRecordId)
        }
        throw err
      }
    },
    enabled: activeRecordId > 0,
    staleTime: CONTEXT_CONVERSATION_STALE_TIME_MS,
    retry: false,
    meta: { errorToast: false },
  })

  const conversationRecord =
    activeRecordId > 0 &&
    conversationQuery.data?.success &&
    conversationQuery.data.data?.id === activeRecordId
      ? conversationQuery.data.data
      : null

  const isConversationNotFound =
    Boolean(options.isKnownNotFound) ||
    (activeRecordId > 0 &&
      conversationQuery.isError &&
      isContextRecordNotFoundError(conversationQuery.error))

  const conversationState = conversationRecord?.conversation_state
  const conversationJson = isInlineLegacy
    ? options.inlineLegacyRecord?.conversation_json
    : conversationRecord?.conversation_json

  const storedResolution = useMemo(() => {
    if (isInlineLegacy || !conversationRecord) {
      return { conversation: null, hasStoredConversation: false }
    }
    if (conversationState !== 'available') {
      return { conversation: null, hasStoredConversation: false }
    }
    const result = resolveRecordConversationWithOptions(
      conversationJson,
      undefined,
      undefined,
      {
        recordId: activeRecordId > 0 ? activeRecordId : undefined,
        allowRawEnrichment: false,
      }
    )
    if (result.conversation) {
      markContextPerf(`raw-context:${options.perfScope}:conversation-parsed`, {
        recordId: activeRecordId,
        turnCount: result.conversation.turns?.length ?? 0,
        hasStoredConversation: result.hasStoredConversation,
      })
    }
    return result
  }, [
    activeRecordId,
    conversationJson,
    conversationRecord,
    conversationState,
    isInlineLegacy,
    options.perfScope,
  ])

  const isRawTabSelected =
    options.viewModeOverride?.key === options.recordKey &&
    options.viewModeOverride.mode === 'raw'
  const isRawExplicitlyRequested = rawRequestedKey === options.recordKey
  const needsConversationFallback =
    conversationRecord !== null &&
    (conversationState === 'missing' ||
      conversationState === 'invalid' ||
      !storedResolution.hasStoredConversation)

  const shouldEnableRawQuery =
    activeRecordId > 0 &&
    !isConversationNotFound &&
    (isRawTabSelected || isRawExplicitlyRequested || needsConversationFallback)

  const rawQuery = useQuery({
    queryKey: getContextRecordDetailQueryKey(activeRecordId, 'raw'),
    queryFn: async ({ signal }) => {
      markContextPerf(`raw-context:${options.perfScope}:raw-request`, {
        recordId: activeRecordId,
      })
      const res = await getContextRecordRaw(activeRecordId, { signal })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load raw payload'))
      }
      markContextPerf(`raw-context:${options.perfScope}:raw-response`, {
        recordId: activeRecordId,
        requestBytes: res.data.request_bytes,
        responseBytes: res.data.response_bytes,
      })
      return res
    },
    enabled: shouldEnableRawQuery,
    staleTime: CONTEXT_RAW_STALE_TIME_MS,
    gcTime: CONTEXT_RAW_GC_TIME_MS,
    retry: false,
    meta: { errorToast: false },
  })

  const rawRecord =
    activeRecordId > 0 &&
    rawQuery.data?.success &&
    rawQuery.data.data?.id === activeRecordId
      ? rawQuery.data.data
      : null

  let rawLoadState: RawPayloadLoadState = 'idle'
  if (isInlineLegacy) {
    rawLoadState = 'loaded'
  } else if (rawRecord !== null) {
    rawLoadState = 'loaded'
  } else if (rawQuery.isFetching) {
    rawLoadState = 'loading'
  } else if (shouldEnableRawQuery && rawQuery.isError) {
    rawLoadState = 'error'
  } else if (shouldEnableRawQuery) {
    rawLoadState = 'loading'
  }

  const rawError =
    rawLoadState === 'error'
      ? getServerErrorMessage(rawQuery.error, t('Failed to load raw payload'))
      : null

  const rawRequest =
    rawLoadState === 'loaded'
      ? (rawRecord?.request ?? options.inlineLegacyRecord?.request)
      : undefined
  const rawResponse =
    rawLoadState === 'loaded'
      ? (rawRecord?.response ?? options.inlineLegacyRecord?.response)
      : undefined

  const resolvedConversation = useMemo(() => {
    if (rawLoadState !== 'loaded') {
      return storedResolution
    }
    const result = resolveRecordConversationWithOptions(
      conversationJson,
      rawRequest,
      rawResponse,
      {
        recordId: activeRecordId > 0 ? activeRecordId : undefined,
        allowRawEnrichment: true,
      }
    )
    if (result.conversation && !storedResolution.hasStoredConversation) {
      markContextPerf(`raw-context:${options.perfScope}:conversation-parsed`, {
        recordId: activeRecordId,
        turnCount: result.conversation.turns?.length ?? 0,
        hasStoredConversation: result.hasStoredConversation,
      })
    }
    return result
  }, [
    activeRecordId,
    conversationJson,
    options.perfScope,
    rawLoadState,
    rawRequest,
    rawResponse,
    storedResolution,
  ])

  const conversation = resolvedConversation.conversation
  const hasStoredConversation = resolvedConversation.hasStoredConversation
  const isConversationLoading =
    activeRecordId > 0 && conversationQuery.isPending && !conversationRecord

  useEffect(() => {
    if (
      !options.open ||
      activeRecordId <= 0 ||
      !conversation ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return
    }
    let innerRaf = 0
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        markContextPerf(
          `raw-context:${options.perfScope}:conversation-painted`,
          {
            recordId: activeRecordId,
            turnCount: conversation.turns?.length ?? 0,
          }
        )
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRaf)
      if (innerRaf) window.cancelAnimationFrame(innerRaf)
    }
  }, [activeRecordId, conversation, options.open, options.perfScope])

  let effectiveViewMode: 'conversation' | 'raw'
  if (options.viewModeOverride?.key === options.recordKey) {
    if (options.viewModeOverride.mode === 'raw' || conversation !== null) {
      effectiveViewMode = options.viewModeOverride.mode
    } else {
      effectiveViewMode = 'raw'
    }
  } else if (
    conversation !== null ||
    isConversationLoading ||
    (conversationQuery.isError && !isConversationNotFound)
  ) {
    effectiveViewMode = 'conversation'
  } else if (needsConversationFallback && rawLoadState === 'loading') {
    effectiveViewMode = 'conversation'
  } else {
    effectiveViewMode = 'raw'
  }

  const requestRawPayload = useCallback(() => {
    if (activeRecordId <= 0 || isConversationNotFound) return
    setRawRequestedKey(options.recordKey)
    if (shouldEnableRawQuery && !rawQuery.isFetching) {
      void rawQuery.refetch()
    }
  }, [
    activeRecordId,
    isConversationNotFound,
    options.recordKey,
    rawQuery,
    shouldEnableRawQuery,
  ])

  const ensureRawPayload = useCallback(async (): Promise<{
    request: string
    response: string
  } | null> => {
    if (
      rawLoadState === 'loaded' &&
      rawRequest !== undefined &&
      rawResponse !== undefined
    ) {
      return { request: rawRequest, response: rawResponse }
    }
    if (activeRecordId <= 0 || isConversationNotFound) {
      return null
    }
    setRawRequestedKey(options.recordKey)
    try {
      const res = await queryClient.fetchQuery({
        queryKey: getContextRecordDetailQueryKey(activeRecordId, 'raw'),
        queryFn: async ({ signal }) => {
          const result = await getContextRecordRaw(activeRecordId, { signal })
          if (!result.success || !result.data) {
            throw createServerError(result, t('Failed to load raw payload'))
          }
          return result
        },
        staleTime: CONTEXT_RAW_STALE_TIME_MS,
        gcTime: CONTEXT_RAW_GC_TIME_MS,
      })
      if (!res.success || !res.data) return null
      return { request: res.data.request, response: res.data.response }
    } catch (err) {
      handleServerError(err, t('Failed to load raw payload'))
      return null
    }
  }, [
    activeRecordId,
    isConversationNotFound,
    options.recordKey,
    queryClient,
    rawLoadState,
    rawRequest,
    rawResponse,
    t,
  ])

  const refetchActiveViews = useCallback(() => {
    if (activeRecordId <= 0) return
    void conversationQuery.refetch()
    if (shouldEnableRawQuery) {
      void rawQuery.refetch()
    }
  }, [activeRecordId, conversationQuery, rawQuery, shouldEnableRawQuery])

  const detailMetadata: ContextRecordMetadata | null =
    conversationRecord ?? rawRecord ?? options.fallbackMetadata

  const isFetchingDetail = conversationQuery.isFetching || rawQuery.isFetching

  return {
    conversationQuery,
    rawQuery,
    conversationRecord,
    rawRecord,
    detailMetadata,
    conversationState,
    conversation,
    hasStoredConversation,
    isConversationLoading,
    isConversationNotFound,
    needsConversationFallback,
    rawLoadState,
    rawError,
    rawRequest,
    rawResponse,
    effectiveViewMode,
    isFetchingDetail,
    requestRawPayload,
    ensureRawPayload,
    refetchActiveViews,
  }
}

export interface ContextRecordReaderPaneProps {
  recordId: number
  detail: UseContextRecordDetailViewsResult
  prettyJson: boolean
  onPrettyJsonChange: (value: boolean) => void
  onSelectViewMode: (mode: 'conversation' | 'raw') => void
  riskKeywords: readonly string[]
  conversationSearch: string
  onConversationSearchChange: (value: string) => void
}

export function ContextRecordReaderPane(props: ContextRecordReaderPaneProps) {
  const { t } = useTranslation()
  const detail = props.detail

  if (detail.isConversationNotFound) {
    return (
      <EmptyState
        icon={FileSearch}
        bordered
        className='bg-muted/20 min-h-48 rounded-lg'
        title={t('Context Record Unavailable')}
        description={t(
          'This context record is no longer available. It may have been deleted or pruned.'
        )}
      />
    )
  }

  const isStorageFailed =
    detail.detailMetadata?.payload_storage?.toLowerCase() === 'failed'
  const hasEmptyPayloads =
    !detail.conversation &&
    !(detail.rawRequest ?? '').trim() &&
    !(detail.rawResponse ?? '').trim()
  const showStorageFailedNotice =
    isStorageFailed &&
    hasEmptyPayloads &&
    !detail.isConversationLoading &&
    !detail.conversationQuery.isError &&
    detail.rawLoadState !== 'loading' &&
    detail.rawLoadState !== 'error'

  const renderViewBody = () => {
    if (showStorageFailedNotice) {
      return (
        <EmptyState
          icon={AlertTriangle}
          bordered
          className='border-destructive/40 bg-destructive/5 min-h-48 rounded-lg'
          title={t('Payload unavailable')}
          description={t(
            'Remote object storage upload failed. Only metadata was saved for this record.'
          )}
        />
      )
    }

    if (detail.effectiveViewMode === 'conversation') {
      if (detail.conversation) {
        return (
          <LazyConversationView
            recordId={props.recordId > 0 ? props.recordId : undefined}
            conversation={detail.conversation}
            conversationState={detail.conversationState}
            rawLoadState={detail.rawLoadState}
            rawError={detail.rawError}
            onRequestRawPayload={detail.requestRawPayload}
            riskKeywords={props.riskKeywords}
            searchQuery={props.conversationSearch}
            onSearchQueryChange={props.onConversationSearchChange}
          />
        )
      }
      if (
        detail.isConversationLoading ||
        (detail.needsConversationFallback && detail.rawLoadState === 'loading')
      ) {
        return (
          <LoadingState
            className='bg-muted/20 min-h-48 rounded-lg border'
            message={
              detail.needsConversationFallback
                ? t('Loading raw payload...')
                : t('Loading conversation context...')
            }
          />
        )
      }
      if (detail.conversationQuery.isError && !detail.isConversationNotFound) {
        return (
          <ErrorState
            className='border-destructive/40 bg-destructive/5 min-h-48 rounded-lg border'
            title={t('Failed to load context record details')}
            description={getServerErrorMessage(
              detail.conversationQuery.error,
              t('Failed to load context record details')
            )}
            onRetry={() => void detail.conversationQuery.refetch()}
          />
        )
      }
    }

    if (detail.rawLoadState === 'loading') {
      return (
        <LoadingState
          className='bg-muted/20 min-h-48 rounded-lg border'
          message={t('Loading raw payload...')}
        />
      )
    }

    if (detail.rawLoadState === 'error') {
      return (
        <ErrorState
          className='border-destructive/40 bg-destructive/5 min-h-48 rounded-lg border'
          title={t('Failed to load raw payload')}
          description={detail.rawError ?? undefined}
          onRetry={detail.requestRawPayload}
        />
      )
    }

    if (detail.rawLoadState === 'idle') {
      return (
        <EmptyState
          icon={Code2}
          bordered
          className='bg-muted/20 min-h-48 rounded-lg'
          title={t('Raw payload has not been loaded yet.')}
          action={
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={detail.requestRawPayload}
            >
              {t('Load Raw Payload')}
            </Button>
          }
        />
      )
    }

    return (
      <LazyRawContextPayloadView
        recordId={props.recordId > 0 ? props.recordId : undefined}
        request={detail.rawRequest}
        response={detail.rawResponse}
        rawLoadState={detail.rawLoadState}
        rawError={detail.rawError}
        onRequestRawPayload={detail.requestRawPayload}
        onEnsureRawPayload={detail.ensureRawPayload}
        active={detail.effectiveViewMode === 'raw'}
        requestBytes={detail.detailMetadata?.request_bytes}
        responseBytes={detail.detailMetadata?.response_bytes}
        prettyJson={props.prettyJson}
        onPrettyJsonChange={props.onPrettyJsonChange}
      />
    )
  }

  return (
    <div
      className='space-y-3'
      data-context-record-id={props.recordId > 0 ? props.recordId : undefined}
      data-context-view-mode={detail.effectiveViewMode}
      data-raw-load-state={detail.rawLoadState}
      data-conversation-state={detail.conversationState}
    >
      {detail.conversationQuery.isError &&
        !detail.isConversationNotFound &&
        (detail.effectiveViewMode !== 'conversation' ||
          detail.conversation !== null) && (
          <div className='border-destructive/40 bg-destructive/5 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs'>
            <span className='text-destructive'>
              {getServerErrorMessage(
                detail.conversationQuery.error,
                t('Failed to load context record details')
              )}
            </span>
            <Button
              type='button'
              size='xs'
              variant='outline'
              onClick={() => void detail.conversationQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        )}

      <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2'>
        <div
          role='group'
          aria-label={t('View Mode')}
          className='inline-flex items-center gap-1'
        >
          <Button
            type='button'
            size='sm'
            variant={
              detail.effectiveViewMode === 'conversation'
                ? 'default'
                : 'outline'
            }
            className='h-7 gap-1.5 text-xs'
            disabled={!detail.conversation}
            onClick={() => props.onSelectViewMode('conversation')}
          >
            <MessageSquare className='size-3.5' />
            {t('Conversation View')}
          </Button>
          <Button
            type='button'
            size='sm'
            variant={detail.effectiveViewMode === 'raw' ? 'default' : 'outline'}
            className='h-7 gap-1.5 text-xs'
            onClick={() => props.onSelectViewMode('raw')}
          >
            <Code2 className='size-3.5' />
            {t('Raw Payload')}
          </Button>
        </div>
        {detail.isFetchingDetail && (
          <span className='text-muted-foreground inline-flex items-center gap-1 text-xs'>
            <Loader2 className='size-3.5 animate-spin' />
            {t('Loading...')}
          </span>
        )}
      </div>

      {renderViewBody()}
    </div>
  )
}

export interface RawContextDetailDialogProps {
  record: ContextRecord | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onRequestDelete?: (record: ContextRecord) => void
  onRequestBlacklist?: (record: ContextRecord) => void
  onManageUser?: (userId: number) => void
  records?: readonly ContextRecord[]
  onSelectRecord?: (record: ContextRecord) => void
}

export function RawContextDetailDialog(props: RawContextDetailDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [prettyJson, setPrettyJson] = useState(true)
  const [wideView, setWideView] = useState(false)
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
      setViewModeOverride(null)
    }
  }

  const recordId = props.record?.id ?? 0
  let recordKey = ''
  if (props.record) {
    recordKey =
      recordId > 0
        ? String(recordId)
        : `inline:${props.record.request_id}:${props.record.created_at}`
  }

  const detail = useContextRecordDetailViews({
    open: props.open,
    recordId,
    recordKey,
    fallbackMetadata: props.record,
    inlineLegacyRecord: recordId <= 0 ? props.record : null,
    viewModeOverride,
    perfScope: 'detail',
  })

  const detailRecord = detail.detailMetadata
  const conversation = detail.conversation
  const effectiveViewMode = detail.effectiveViewMode
  const actionRecord = useMemo(() => {
    if (!props.record) return null
    if (!detailRecord) return props.record
    return { ...props.record, ...detailRecord }
  }, [detailRecord, props.record])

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

  const recordsList = props.records ?? EMPTY_RECORDS
  const activeRecord = props.record
  const currentIndex = useMemo(() => {
    if (!activeRecord || recordsList.length === 0) return -1
    return recordsList.findIndex((item) =>
      isSameContextRecord(item, activeRecord)
    )
  }, [activeRecord, recordsList])

  const prevRecord =
    currentIndex > 0 ? recordsList[currentIndex - 1] : undefined
  const nextRecord =
    currentIndex >= 0 && currentIndex < recordsList.length - 1
      ? recordsList[currentIndex + 1]
      : undefined

  const nextPendingRecord = useMemo(() => {
    if (recordsList.length === 0) return undefined
    const startOffset = currentIndex >= 0 ? 1 : 0
    for (let offset = startOffset; offset < recordsList.length; offset += 1) {
      const idx =
        currentIndex >= 0
          ? (currentIndex + offset) % recordsList.length
          : offset
      const candidate = recordsList[idx]
      if (candidate.review_status?.toLowerCase() === 'pending') {
        if (!activeRecord || !isSameContextRecord(candidate, activeRecord)) {
          return candidate
        }
      }
    }
    return undefined
  }, [activeRecord, currentIndex, recordsList])

  const selectRecord = props.onSelectRecord
  useEffect(() => {
    if (!props.open || !selectRecord || recordsList.length === 0) return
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
        selectRecord(prevRecord)
      } else if (event.key === 'ArrowRight' && nextRecord) {
        event.preventDefault()
        selectRecord(nextRecord)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [nextRecord, prevRecord, props.open, recordsList.length, selectRecord])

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
      ])
    },
    onError: (err) => {
      handleServerError(err, t('Failed to update review status'))
    },
  })

  const riskConfig = detailRecord
    ? getRiskLevelBadgeConfig(detailRecord.risk_level)
    : null
  const reviewConfig = detailRecord
    ? getReviewStatusBadgeConfig(detailRecord.review_status)
    : null
  const payloadStorageConfig = detailRecord
    ? getPayloadStorageBadgeConfig(detailRecord.payload_storage)
    : null

  const handleJumpToHitKeyword = (keyword: string) => {
    const trimmed = keyword.trim()
    if (!trimmed) return
    setSearchState({ key: recordKey, value: trimmed })
    if (conversation) {
      setViewModeOverride({ key: recordKey, mode: 'conversation' })
    }
  }

  return (
    <Dialog
      open={props.open && detailRecord !== null}
      onOpenChange={props.onOpenChange}
      title={t('Raw Context Details')}
      description={
        detailRecord?.request_id
          ? `${t('Request ID')}: ${detailRecord.request_id}`
          : undefined
      }
      contentClassName={
        wideView
          ? 'sm:max-w-[96vw] max-h-[92vh]'
          : 'sm:max-w-5xl lg:max-w-6xl max-h-[92vh]'
      }
      footer={
        detailRecord ? (
          <div className='flex w-full items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='destructive'
                size='sm'
                className='gap-1.5'
                disabled={detailRecord.id <= 0 || !actionRecord}
                onClick={() => {
                  if (actionRecord) props.onRequestDelete?.(actionRecord)
                }}
              >
                <Trash2 className='size-3.5' />
                {t('Delete')}
              </Button>
              {props.onRequestBlacklist && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='text-destructive hover:text-destructive gap-1.5'
                  disabled={detailRecord.id <= 0 || !actionRecord}
                  onClick={() => {
                    if (actionRecord) props.onRequestBlacklist?.(actionRecord)
                  }}
                >
                  <Ban className='size-3.5' />
                  {t('Blacklist Conversation')}
                </Button>
              )}
            </div>
            <div className='flex items-center gap-2'>
              {effectiveViewMode === 'raw' &&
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
            </div>
          </div>
        ) : null
      }
    >
      {detailRecord && (
        <div className='space-y-4'>
          {/* Top Workbench Navigation & Layout Controls */}
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2.5'>
            <div className='flex flex-wrap items-center gap-2'>
              {recordsList.length > 0 && (
                <div className='flex flex-wrap items-center gap-1.5'>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    className='h-7 gap-1 px-2 text-xs'
                    disabled={!prevRecord || !props.onSelectRecord}
                    aria-label={t('Previous record')}
                    onClick={() => {
                      if (prevRecord) props.onSelectRecord?.(prevRecord)
                    }}
                  >
                    <ChevronLeft className='size-3.5' aria-hidden='true' />
                    <span className='hidden sm:inline'>
                      {t('Previous record')}
                    </span>
                  </Button>
                  <span className='text-muted-foreground px-1 font-mono text-xs tabular-nums'>
                    {currentIndex >= 0 ? currentIndex + 1 : 0} /{' '}
                    {recordsList.length}
                  </span>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    className='h-7 gap-1 px-2 text-xs'
                    disabled={!nextRecord || !props.onSelectRecord}
                    aria-label={t('Next record')}
                    onClick={() => {
                      if (nextRecord) props.onSelectRecord?.(nextRecord)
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
                    disabled={!nextPendingRecord || !props.onSelectRecord}
                    onClick={() => {
                      if (nextPendingRecord) {
                        props.onSelectRecord?.(nextPendingRecord)
                      }
                    }}
                  >
                    <SkipForward className='size-3' aria-hidden='true' />
                    {t('Next Pending')}
                  </Button>
                </div>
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

          {/* Two-Pane Review Workbench */}
          <div className='grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]'>
            {/* LEFT PANE: Primary Conversation / Payload Reading Area */}
            <div className='min-w-0 space-y-3'>
              <ContextRecordReaderPane
                recordId={recordId}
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
            </div>

            {/* RIGHT PANE: Sticky Review Action, Risk Hits & Metadata Sidebar */}
            <aside className='min-w-0 space-y-4 lg:sticky lg:top-0 lg:self-start'>
              {/* 1. Compliance Review at TOP */}
              <DetailSection
                icon={<ShieldCheck className='size-3.5' aria-hidden='true' />}
                label={t('Compliance Review')}
              >
                {(detailRecord.reviewed_by || detailRecord.reviewed_at > 0) && (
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
                    disabled={recordId <= 0 || reviewMutation.isPending}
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
                    disabled={recordId <= 0 || reviewMutation.isPending}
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

              {/* 2. Risk Hits in MIDDLE */}
              {(riskTags.length > 0 || riskHits.length > 0) && (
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

              {/* 3. Metadata & Relay Trace at BOTTOM */}
              <DetailSection label={t('Metadata & Relay Trace')}>
                <DetailRow
                  label={t('Time')}
                  value={formatTimestampToDate(detailRecord.created_at)}
                  mono
                />
                <DetailRow
                  label={t('User')}
                  value={
                    <div className='flex flex-wrap items-center gap-2'>
                      <span>
                        {detailRecord.username
                          ? `${detailRecord.username} (#${detailRecord.user_id})`
                          : `#${detailRecord.user_id}`}
                      </span>
                      {detailRecord.user_id > 0 && props.onManageUser ? (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='h-6 gap-1 px-2 text-xs'
                          onClick={() =>
                            props.onManageUser?.(detailRecord.user_id)
                          }
                        >
                          <UserCog className='size-3' />
                          {t('Manage User')}
                        </Button>
                      ) : null}
                    </div>
                  }
                  mono
                />
                <DetailRow
                  label={t('Token')}
                  value={formatTokenSummary(detailRecord)}
                  mono
                />
                <DetailRow
                  label={t('Model')}
                  value={detailRecord.model_name || '-'}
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
                {detailRecord.session_id ? (
                  <DetailRow
                    label={t('Session ID')}
                    value={
                      <div className='flex items-center gap-1.5'>
                        <span className='break-all'>
                          {detailRecord.session_id}
                        </span>
                        <CopyButton
                          value={detailRecord.session_id}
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
                ) : null}
                {detailRecord.relay_format ? (
                  <DetailRow
                    label={t('Relay Format')}
                    value={detailRecord.relay_format}
                    mono
                  />
                ) : null}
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
                        label={detailRecord.is_stream ? t('Stream') : t('Sync')}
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
                        variant={detailRecord.truncated ? 'warning' : 'success'}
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
                      {payloadStorageConfig && (
                        <StatusBadge
                          label={t(payloadStorageConfig.labelKey)}
                          variant={payloadStorageConfig.variant}
                          size='sm'
                          copyable={false}
                        />
                      )}
                      {detailRecord.payload_encoding && (
                        <StatusBadge
                          label={t('Encoding: {{encoding}}', {
                            encoding: detailRecord.payload_encoding,
                          })}
                          variant='neutral'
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
                    </div>
                  }
                />
              </DetailSection>
            </aside>
          </div>
        </div>
      )}
    </Dialog>
  )
}
