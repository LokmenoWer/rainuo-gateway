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
import { api, getFreshAuthHeaders, type ApiRequestConfig } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

import {
  contextRecordConversationSchema,
  contextRecordFullSchema,
  contextRecordRawSchema,
  contextRecordSchema,
  conversationBlacklistContextRecordSchema,
  conversationBlacklistSchema,
  type ContextRecord,
  type ContextRecordDetailView,
  type UsageLog,
} from './data/schema'
import { buildQueryParams } from './lib/query-params'
import { parseTaskArtifactsResponse } from './lib/task-artifacts'
import type {
  BatchRevokeConversationBlacklistsResponse,
  BlacklistContextRecordPayload,
  BlacklistContextRecordResponse,
  ContextRecordRequestOptions,
  CreateConversationBlacklistPayload,
  CreateConversationBlacklistResponse,
  DeleteContextRecordsResponse,
  DeleteConversationBlacklistResponse,
  GetContextRecordConversationResponse,
  GetContextRecordRawResponse,
  GetContextRecordResponse,
  GetContextRecordsParams,
  GetContextRecordsResponse,
  GetConversationBlacklistContextsParams,
  GetConversationBlacklistContextsResponse,
  GetConversationBlacklistResponse,
  GetConversationBlacklistsParams,
  GetConversationBlacklistsResponse,
  GetLogsParams,
  GetLogsResponse,
  GetLogStatsParams,
  GetLogStatsResponse,
  GetMidjourneyLogsParams,
  GetTaskLogsParams,
  ReviewContextRecordPayload,
  ReviewContextRecordResponse,
  TaskArtifactsResponse,
  UpdateConversationBlacklistPayload,
  UpdateConversationBlacklistResponse,
  UserInfo,
} from './types'

// ============================================================================
// Generic API Helpers
// ============================================================================

function buildApiPath(endpoint: string, isAdmin: boolean): string {
  return isAdmin ? endpoint : `${endpoint}/self`
}

async function fetchLogs<T>(
  endpoint: string,
  params: T,
  isAdmin: boolean
): Promise<GetLogsResponse> {
  const paramRecord = params as unknown as Record<string, unknown>
  const queryParams = buildQueryParams({
    p: paramRecord.p || 1,
    page_size: paramRecord.page_size || 20,
    ...params,
  })
  const path = buildApiPath(endpoint, isAdmin)
  const res = await api.get(`${path}?${queryParams}`)
  return res.data
}

async function fetchLogStats<T>(
  endpoint: string,
  params: T,
  isAdmin: boolean
): Promise<GetLogStatsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const path = buildApiPath(endpoint, isAdmin)
  const res = await api.get(`${path}/stat?${queryParams}`)
  return res.data
}

// ============================================================================
// Common Log APIs
// ============================================================================

export const getAllLogs = (params: GetLogsParams = {}) =>
  fetchLogs('/api/log', params, true)

export const getUserLogs = (
  params: Omit<GetLogsParams, 'username' | 'channel'> = {}
) => fetchLogs('/api/log', params, false)

export const getLogStats = (params: GetLogStatsParams = {}) =>
  fetchLogStats('/api/log', params, true)

export const getUserLogStats = (
  params: Omit<GetLogStatsParams, 'username' | 'channel'> = {}
) => fetchLogStats('/api/log', params, false)

/**
 * Fetch raw context snapshots for compliance review: the request body the
 * gateway received and the exact response bytes it wrote, newest first.
 * Strictly restricted to administrators (`/api/log/context`).
 */
export async function getContextRecords(
  params: GetContextRecordsParams & { nocache?: 1 } = {}
): Promise<GetContextRecordsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const suffix = queryParams ? `?${queryParams}` : ''
  const res = await api.get(`/api/log/context${suffix}`)
  const body = res.data as GetContextRecordsResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  const items = Array.isArray(body.data.items) ? body.data.items : []
  return {
    ...body,
    data: {
      ...body.data,
      items: items.map((item) => contextRecordSchema.parse(item)),
    },
  }
}

export const CONTEXT_RECORD_DETAIL_QUERY_KEY =
  'usage-log-context-record-detail' as const

export const CONTEXT_CONVERSATION_STALE_TIME_MS = 45_000
export const CONTEXT_RAW_STALE_TIME_MS = 30_000
export const CONTEXT_RAW_GC_TIME_MS = 60_000

export function getContextRecordDetailQueryKey(
  recordId: number,
  view: ContextRecordDetailView
) {
  return [CONTEXT_RECORD_DETAIL_QUERY_KEY, recordId, view] as const
}

function buildAbortableGetConfig(
  options?: ContextRecordRequestOptions
): ApiRequestConfig | undefined {
  if (!options?.signal) return undefined
  return {
    signal: options.signal,
    disableDuplicate: true,
  }
}

export async function getContextRecord(
  id: number,
  options?: ContextRecordRequestOptions
): Promise<GetContextRecordResponse> {
  const config = buildAbortableGetConfig(options)
  const res = config
    ? await api.get(`/api/log/context/${id}`, config)
    : await api.get(`/api/log/context/${id}`)
  const body = res.data as GetContextRecordResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: contextRecordFullSchema.parse(body.data),
  }
}

export async function getContextRecordConversation(
  id: number,
  options?: ContextRecordRequestOptions
): Promise<GetContextRecordConversationResponse> {
  const config = buildAbortableGetConfig(options)
  const url = `/api/log/context/${id}?view=conversation`
  const res = config ? await api.get(url, config) : await api.get(url)
  const body = res.data as GetContextRecordConversationResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: contextRecordConversationSchema.parse(body.data),
  }
}

export async function getContextRecordRaw(
  id: number,
  options?: ContextRecordRequestOptions
): Promise<GetContextRecordRawResponse> {
  const config = buildAbortableGetConfig(options)
  const url = `/api/log/context/${id}?view=raw`
  const res = config ? await api.get(url, config) : await api.get(url)
  const body = res.data as GetContextRecordRawResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: contextRecordRawSchema.parse(body.data),
  }
}

export async function reviewContextRecord(
  id: number,
  payload: ReviewContextRecordPayload
): Promise<ReviewContextRecordResponse> {
  const res = await api.patch(`/api/log/context/${id}/review`, payload)
  const body = res.data as ReviewContextRecordResponse
  if (!body?.success) {
    return body ?? { success: false }
  }
  return {
    ...body,
    blacklist_entry: body.blacklist_entry
      ? conversationBlacklistSchema.parse(body.blacklist_entry)
      : undefined,
  }
}

export async function exportContextRecords(
  params: Omit<GetContextRecordsParams, 'p' | 'page_size'>,
  options: { signal: AbortSignal; onRecord: (record: ContextRecord) => void }
): Promise<number> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const suffix = queryParams.toString() ? `?${queryParams}` : ''
  const response = await fetch(`/api/log/context/export${suffix}`, {
    credentials: 'include',
    headers: await getFreshAuthHeaders(),
    signal: options.signal,
  })
  if (!response.ok || !response.body) {
    const body: unknown = await response.json().catch(() => null)
    throw createServerError(body ?? { status: response.status })
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: { success?: unknown; data?: { count?: number } } | null = null
  for (;;) {
    const { done, value } = await reader.read()
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : (lines.pop() ?? '')
    for (const line of lines) {
      if (!line.trim()) continue
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        throw createServerError(null)
      }
      if (typeof parsed.success === 'boolean') result = parsed
      else options.onRecord(contextRecordSchema.parse(parsed))
    }
    if (done) break
  }
  if (result?.success !== true) {
    throw createServerError(result)
  }
  return result.data?.count ?? 0
}

export async function deleteContextRecord(
  id: number
): Promise<DeleteContextRecordsResponse> {
  const res = await api.delete(`/api/log/context/${id}`)
  return res.data as DeleteContextRecordsResponse
}

export async function deleteContextRecords(
  params: Omit<GetContextRecordsParams, 'p' | 'page_size'> = {}
): Promise<DeleteContextRecordsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const suffix = queryParams ? `?${queryParams}` : ''
  const res = await api.delete(`/api/log/context${suffix}`)
  return res.data as DeleteContextRecordsResponse
}

/**
 * Stream the logs matching params, newest first. The server sends one JSON
 * log per line and ends with an API response object; a stream that ends
 * without a successful one is a failed export. Resolves with the log count.
 */
export async function exportLogs(
  params: GetLogsParams,
  isAdmin: boolean,
  options: { signal: AbortSignal; onLog: (log: UsageLog) => void }
): Promise<number> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const response = await fetch(
    `${buildApiPath('/api/log', isAdmin)}/export?${queryParams}`,
    {
      credentials: 'include',
      headers: await getFreshAuthHeaders(),
      signal: options.signal,
    }
  )
  if (!response.ok || !response.body) {
    const body: unknown = await response.json().catch(() => null)
    throw createServerError(body ?? { status: response.status })
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: { success?: unknown; data?: { count?: number } } | null = null
  for (;;) {
    const { done, value } = await reader.read()
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : (lines.pop() ?? '')
    for (const line of lines) {
      if (!line.trim()) continue
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        throw createServerError(null)
      }
      if (typeof parsed.success === 'boolean') result = parsed
      else options.onLog(parsed as UsageLog)
    }
    if (done) break
  }
  if (result?.success !== true) {
    throw createServerError(result)
  }
  return result.data?.count ?? 0
}

export async function getUserInfo(
  userId: number
): Promise<{ success: boolean; message?: string; data?: UserInfo }> {
  const res = await api.get(`/api/user/${userId}`)
  return res.data
}

// ============================================================================
// MjProxy (Drawing) Logs API
// ============================================================================

export const getAllMidjourneyLogs = (params: GetMidjourneyLogsParams) =>
  fetchLogs('/api/mj', params, true)

export const getUserMidjourneyLogs = (params: GetMidjourneyLogsParams) =>
  fetchLogs('/api/mj', params, false)

// ============================================================================
// Task Logs API
// ============================================================================

export const getAllTaskLogs = (params: GetTaskLogsParams) =>
  fetchLogs('/api/task', params, true)

export const getUserTaskLogs = (params: GetTaskLogsParams) =>
  fetchLogs('/api/task', params, false)

const taskArtifactRequestConfig = {
  skipBusinessError: true,
  skipErrorHandler: true,
} satisfies ApiRequestConfig

export async function getTaskArtifacts(taskId: string) {
  const response = await api.get<TaskArtifactsResponse>(
    `/api/task/${encodeURIComponent(taskId)}/artifacts`,
    taskArtifactRequestConfig
  )
  return parseTaskArtifactsResponse(response.data)
}

// ============================================================================
// Conversation Blacklist APIs (Admin only)
// ============================================================================

export async function getConversationBlacklists(
  params: GetConversationBlacklistsParams = {}
): Promise<GetConversationBlacklistsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const suffix = queryParams.toString() ? `?${queryParams}` : ''
  const res = await api.get(`/api/conversation-blacklist${suffix}`)
  const body = res.data as GetConversationBlacklistsResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  const items = Array.isArray(body.data.items) ? body.data.items : []
  return {
    ...body,
    data: {
      ...body.data,
      items: items.map((item) => conversationBlacklistSchema.parse(item)),
    },
  }
}

export async function getConversationBlacklist(
  id: number
): Promise<GetConversationBlacklistResponse> {
  const res = await api.get(`/api/conversation-blacklist/${id}`)
  const body = res.data as GetConversationBlacklistResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: conversationBlacklistSchema.parse(body.data),
  }
}

export async function getConversationBlacklistContexts(
  id: number,
  params: GetConversationBlacklistContextsParams = {},
  options?: ContextRecordRequestOptions
): Promise<GetConversationBlacklistContextsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const suffix = queryParams.toString() ? `?${queryParams}` : ''
  const url = `/api/conversation-blacklist/${id}/contexts${suffix}`
  const config = buildAbortableGetConfig(options)
  const res = config ? await api.get(url, config) : await api.get(url)
  const body = res.data as GetConversationBlacklistContextsResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  const items = Array.isArray(body.data.items) ? body.data.items : []
  const matchStrategies = Array.isArray(body.data.match_strategies)
    ? body.data.match_strategies.filter(
        (strategy): strategy is string => typeof strategy === 'string'
      )
    : []
  return {
    ...body,
    data: {
      ...body.data,
      items: items.map((item) =>
        conversationBlacklistContextRecordSchema.parse(item)
      ),
      total:
        typeof body.data.total === 'number' ? body.data.total : items.length,
      page: typeof body.data.page === 'number' ? body.data.page : 1,
      page_size:
        typeof body.data.page_size === 'number'
          ? body.data.page_size
          : items.length || 20,
      preferred_context_record_id:
        typeof body.data.preferred_context_record_id === 'number'
          ? body.data.preferred_context_record_id
          : 0,
      match_strategies: matchStrategies,
      raw_context_enabled: Boolean(body.data.raw_context_enabled),
      raw_context_mode:
        typeof body.data.raw_context_mode === 'string'
          ? body.data.raw_context_mode
          : '',
    },
  }
}

export async function createConversationBlacklist(
  payload: CreateConversationBlacklistPayload
): Promise<CreateConversationBlacklistResponse> {
  const res = await api.post('/api/conversation-blacklist', payload)
  const body = res.data as CreateConversationBlacklistResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: conversationBlacklistSchema.parse(body.data),
  }
}

export async function blacklistContextRecord(
  id: number,
  payload: BlacklistContextRecordPayload
): Promise<BlacklistContextRecordResponse> {
  const res = await api.post(`/api/log/context/${id}/blacklist`, payload)
  const body = res.data as BlacklistContextRecordResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: {
      entry: conversationBlacklistSchema.parse(body.data.entry),
      already_existed: Boolean(body.data.already_existed),
      context_record: body.data.context_record
        ? contextRecordSchema.parse(body.data.context_record)
        : undefined,
    },
  }
}

export async function updateConversationBlacklist(
  id: number,
  payload: UpdateConversationBlacklistPayload
): Promise<UpdateConversationBlacklistResponse> {
  const res = await api.patch(`/api/conversation-blacklist/${id}`, payload)
  const body = res.data as UpdateConversationBlacklistResponse
  if (!body?.success || !body.data) {
    return body ?? { success: false }
  }
  return {
    ...body,
    data: conversationBlacklistSchema.parse(body.data),
  }
}

export async function deleteConversationBlacklist(
  id: number
): Promise<DeleteConversationBlacklistResponse> {
  const res = await api.delete(`/api/conversation-blacklist/${id}`)
  return res.data as DeleteConversationBlacklistResponse
}

export async function batchRevokeConversationBlacklists(
  ids: number[]
): Promise<BatchRevokeConversationBlacklistsResponse> {
  const res = await api.post('/api/conversation-blacklist/batch-revoke', {
    ids,
  })
  return res.data as BatchRevokeConversationBlacklistsResponse
}
