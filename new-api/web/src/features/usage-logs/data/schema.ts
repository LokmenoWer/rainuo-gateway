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
/**
 * Zod schemas for common logs
 * This file should only contain Zod schemas and types inferred from them
 */
import { z } from 'zod'

// Usage log schema
export const usageLogSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  created_at: z.number(),
  type: z.number(),
  content: z.string(),
  username: z.string().default(''),
  token_name: z.string().default(''),
  model_name: z.string().default(''),
  quota: z.number().default(0),
  prompt_tokens: z.number().default(0),
  completion_tokens: z.number().default(0),
  use_time: z.number().default(0),
  is_stream: z.boolean().default(false),
  channel: z.number().default(0),
  channel_name: z.string().nullish().default(''),
  token_id: z.number().default(0),
  group: z.string().default(''),
  ip: z.string().default(''),
  other: z.string().default(''),
  request_id: z.string().default(''),
  upstream_request_id: z.string().default(''),
})

export type UsageLog = z.infer<typeof usageLogSchema>

export const contextRecordDetailViewSchema = z.enum(['conversation', 'raw'])

export type ContextRecordDetailView = z.infer<
  typeof contextRecordDetailViewSchema
>

export const contextConversationStateSchema = z.enum([
  'available',
  'missing',
  'invalid',
])

export type ContextConversationState = z.infer<
  typeof contextConversationStateSchema
>

// Shared non-blob metadata returned by list, conversation, raw, and legacy full
// context record endpoints.
export const contextRecordMetadataSchema = z.object({
  id: z.number(),
  request_id: z.string().default(''),
  upstream_request_id: z.string().default(''),
  session_id: z.string().optional().default(''),
  channel_id: z.number().default(0),
  ip: z.string().default(''),
  relay_format: z.string().default(''),
  user_id: z.number().default(0),
  username: z.string().default(''),
  token_id: z.number().default(0),
  token_name: z.string().default(''),
  model_name: z.string().default(''),
  created_at: z.number().default(0),
  preview_text: z.string().default(''),
  request_bytes: z.number().default(0),
  response_bytes: z.number().default(0),
  media_stripped: z.number().default(0),
  encrypted: z.boolean().default(false),
  truncated: z.boolean().default(false),
  status: z.number().default(0),
  is_stream: z.boolean().default(false),
  risk_level: z.string().default('clean'),
  risk_tags: z.string().default(''),
  risk_summary: z.string().default(''),
  review_status: z.string().default('none'),
  reviewed_by: z.string().default(''),
  reviewed_at: z.number().default(0),
  review_note: z.string().default(''),
  payload_storage: z.string().default('db'),
  payload_object_key: z.string().default(''),
  payload_encoding: z.string().default(''),
})

export type ContextRecordMetadata = z.infer<typeof contextRecordMetadataSchema>

// GET /api/log/context/:id?view=conversation — metadata + structured
// conversation JSON only. Intentionally excludes `request` and `response` so
// unloaded raw payloads are never masked as empty strings.
export const contextRecordConversationSchema =
  contextRecordMetadataSchema.extend({
    view: z.literal('conversation'),
    conversation_state: contextConversationStateSchema,
    conversation_json: z.string(),
  })

export type ContextRecordConversation = z.infer<
  typeof contextRecordConversationSchema
>

// GET /api/log/context/:id?view=raw — metadata + raw request/response blobs.
// `request` and `response` are strictly required strings (no `.default('')`)
// so sparse/unloaded payloads fail validation instead of mimicking empty bodies.
export const contextRecordRawSchema = contextRecordMetadataSchema.extend({
  view: z.literal('raw'),
  request: z.string(),
  response: z.string(),
})

export type ContextRecordRaw = z.infer<typeof contextRecordRawSchema>

// Legacy GET /api/log/context/:id (no view param) — full record response.
// Requires explicit `request`, `response`, and `conversation_json` strings.
export const contextRecordFullSchema = contextRecordMetadataSchema.extend({
  request: z.string(),
  response: z.string(),
  conversation_json: z.string(),
})

export type ContextRecordFull = z.infer<typeof contextRecordFullSchema>

// List/export context record snapshot (`omit_body=1` list items or NDJSON export).
// Detail dialogs must use `contextRecordConversationSchema` and
// `contextRecordRawSchema` instead of treating omitted list bodies as loaded raw payloads.
export const contextRecordSchema = contextRecordMetadataSchema.extend({
  request: z.string().default(''),
  response: z.string().default(''),
  conversation_json: z.string().default(''),
})

export type ContextRecord = z.infer<typeof contextRecordSchema>

export const conversationBlacklistContextRecordSchema =
  contextRecordSchema.extend({
    is_source: z.boolean().optional().default(false),
    is_blacklist_hit: z.boolean().optional().default(false),
    match_reasons: z.array(z.string()).optional().default([]),
  })

export type ConversationBlacklistContextRecord = z.infer<
  typeof conversationBlacklistContextRecordSchema
>

export const conversationBlacklistScopeSchema = z.enum([
  'global',
  'user',
  'token',
])

export type ConversationBlacklistScope = z.infer<
  typeof conversationBlacklistScopeSchema
>

export const conversationBlacklistMatchTypeSchema = z.enum([
  'dual',
  'exact',
  'fingerprint',
])

export type ConversationBlacklistMatchType = z.infer<
  typeof conversationBlacklistMatchTypeSchema
>

export const conversationBlacklistSourceSchema = z.enum([
  'manual',
  'context_record',
  'auto_request_filter',
  'auto_upstream_cyber',
  'auto_violation',
])

export type ConversationBlacklistSource = z.infer<
  typeof conversationBlacklistSourceSchema
>

export const conversationBlacklistSchema = z.object({
  id: z.number(),
  scope: conversationBlacklistScopeSchema.default('user'),
  scope_key: z.string().default(''),
  user_id: z.number().default(0),
  username: z.string().default(''),
  token_id: z.number().default(0),
  token_name: z.string().default(''),
  match_type: conversationBlacklistMatchTypeSchema.default('exact'),
  session_id: z.string().default(''),
  session_key_hash: z.string().default(''),
  transcript_fingerprint: z.string().default(''),
  transcript_prefix_len: z.number().default(0),
  relay_format: z.string().default(''),
  model_name: z.string().default(''),
  source: conversationBlacklistSourceSchema.default('manual'),
  source_context_record_id: z.number().default(0),
  source_request_id: z.string().default(''),
  preview_text: z.string().default(''),
  reason: z.string().default(''),
  custom_message: z.string().default(''),
  status: z.number().default(1),
  expires_at: z.number().default(0),
  hit_count: z.number().default(0),
  last_hit_at: z.number().default(0),
  created_by: z.string().default(''),
  created_at: z.number().default(0),
  updated_at: z.number().default(0),
  revoked_by: z.string().default(''),
  revoked_at: z.number().default(0),
  context_count: z.number().optional().default(0),
  has_context: z.boolean().optional().default(false),
  latest_context_record_id: z.number().optional().default(0),
  latest_context_at: z.number().optional().default(0),
})

export type ConversationBlacklist = z.infer<typeof conversationBlacklistSchema>
