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
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  CONTEXT_RECORD_DETAIL_QUERY_KEY,
  getContextRecord,
  getContextRecordConversation,
  getContextRecordDetailQueryKey,
  getContextRecordRaw,
  getConversationBlacklistContexts,
} from '../api'
import {
  contextRecordConversationSchema,
  contextRecordFullSchema,
  contextRecordRawSchema,
} from '../data/schema'

const BASE_METADATA = {
  id: 14730,
  request_id: 'req-14730',
  upstream_request_id: 'up-14730',
  session_id: 'sess-14730',
  channel_id: 5,
  ip: '198.51.100.10',
  relay_format: 'openai',
  user_id: 12,
  username: 'alice',
  token_id: 34,
  token_name: 'prod-key',
  model_name: 'gpt-5.4',
  created_at: 1762900000,
  preview_text: 'U: hello | A: world',
  request_bytes: 491176,
  response_bytes: 184,
  media_stripped: 0,
  encrypted: false,
  truncated: false,
  status: 200,
  is_stream: true,
  risk_level: 'clean',
  risk_tags: '',
  risk_summary: '[]',
  review_status: 'none',
  reviewed_by: '',
  reviewed_at: 0,
  review_note: '',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('context record view schemas', () => {
  test('parses conversation view without exposing unloaded request/response fields', () => {
    const parsed = contextRecordConversationSchema.parse({
      ...BASE_METADATA,
      view: 'conversation',
      conversation_state: 'available',
      conversation_json: '{"turns":[{"role":"user","text":"hello"}]}',
    })

    expect(parsed.view).toBe('conversation')
    expect(parsed.conversation_state).toBe('available')
    expect(parsed.conversation_json).toContain('hello')
    expect(parsed.request_bytes).toBe(491176)
    expect(parsed.response_bytes).toBe(184)
    expect('request' in parsed).toBe(false)
    expect('response' in parsed).toBe(false)
  })

  test('accepts missing and invalid conversation_state values and rejects unknown state', () => {
    expect(
      contextRecordConversationSchema.parse({
        ...BASE_METADATA,
        view: 'conversation',
        conversation_state: 'missing',
        conversation_json: '',
      }).conversation_state
    ).toBe('missing')

    expect(
      contextRecordConversationSchema.parse({
        ...BASE_METADATA,
        view: 'conversation',
        conversation_state: 'invalid',
        conversation_json: '{bad json',
      }).conversation_state
    ).toBe('invalid')

    expect(() =>
      contextRecordConversationSchema.parse({
        ...BASE_METADATA,
        view: 'conversation',
        conversation_state: 'unknown',
        conversation_json: '',
      })
    ).toThrow()
  })

  test('distinguishes genuinely empty raw payload from unloaded/omitted raw payload', () => {
    // Genuinely empty raw payload from ?view=raw is valid and explicit.
    const emptyRaw = contextRecordRawSchema.parse({
      ...BASE_METADATA,
      view: 'raw',
      request: '',
      response: '',
    })
    expect(emptyRaw.request).toBe('')
    expect(emptyRaw.response).toBe('')
    expect('conversation_json' in emptyRaw).toBe(false)

    // Unloaded/omitted request or response MUST fail validation instead of
    // silently defaulting to ''.
    expect(() =>
      contextRecordRawSchema.parse({
        ...BASE_METADATA,
        view: 'raw',
      })
    ).toThrow()

    expect(() =>
      contextRecordRawSchema.parse({
        ...BASE_METADATA,
        view: 'raw',
        request: '{"messages":[]}',
      })
    ).toThrow()

    // Sparse conversation payload must never parse as raw view.
    expect(() =>
      contextRecordRawSchema.parse({
        ...BASE_METADATA,
        view: 'conversation',
        conversation_state: 'available',
        conversation_json: '{}',
      })
    ).toThrow()
  })

  test('legacy full schema requires explicit request, response, and conversation_json strings', () => {
    const parsed = contextRecordFullSchema.parse({
      ...BASE_METADATA,
      request: '{"messages":[]}',
      response: '{"ok":true}',
      conversation_json: '{"turns":[]}',
    })
    expect(parsed.request).toBe('{"messages":[]}')
    expect(parsed.response).toBe('{"ok":true}')
    expect(parsed.conversation_json).toBe('{"turns":[]}')

    expect(() =>
      contextRecordFullSchema.parse({
        ...BASE_METADATA,
        conversation_json: '{}',
      })
    ).toThrow()
  })
})

describe('context record view API functions and query keys', () => {
  test('builds separate conversation and raw query keys under shared prefix', () => {
    expect(getContextRecordDetailQueryKey(42, 'conversation')).toEqual([
      CONTEXT_RECORD_DETAIL_QUERY_KEY,
      42,
      'conversation',
    ])
    expect(getContextRecordDetailQueryKey(42, 'raw')).toEqual([
      CONTEXT_RECORD_DETAIL_QUERY_KEY,
      42,
      'raw',
    ])
  })

  test('fetches conversation view with AbortSignal and parses strictly', async () => {
    const controller = new AbortController()
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...BASE_METADATA,
          view: 'conversation',
          conversation_state: 'available',
          conversation_json: '{"turns":[{"role":"user","text":"hi"}]}',
        },
      },
    })

    const res = await getContextRecordConversation(14730, {
      signal: controller.signal,
    })

    expect(getSpy).toHaveBeenCalledWith(
      '/api/log/context/14730?view=conversation',
      {
        signal: controller.signal,
        disableDuplicate: true,
      }
    )
    expect(res.success).toBe(true)
    expect(res.data?.view).toBe('conversation')
    expect(res.data?.conversation_state).toBe('available')
  })

  test('fetches raw view with AbortSignal and rejects sparse payloads', async () => {
    const controller = new AbortController()
    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            ...BASE_METADATA,
            view: 'raw',
            request: '{"prompt":"full"}',
            response: '{"reply":"ok"}',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            ...BASE_METADATA,
            view: 'conversation',
            conversation_state: 'available',
            conversation_json: '{}',
          },
        },
      })

    const rawRes = await getContextRecordRaw(14730, {
      signal: controller.signal,
    })
    expect(getSpy).toHaveBeenNthCalledWith(
      1,
      '/api/log/context/14730?view=raw',
      {
        signal: controller.signal,
        disableDuplicate: true,
      }
    )
    expect(rawRes.data?.request).toBe('{"prompt":"full"}')
    expect(rawRes.data?.response).toBe('{"reply":"ok"}')

    await expect(getContextRecordRaw(14730)).rejects.toThrow()
  })

  test('forwards AbortSignal for legacy full detail and blacklist contexts requests', async () => {
    const controller = new AbortController()
    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            ...BASE_METADATA,
            request: '{}',
            response: '{}',
            conversation_json: '{}',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            items: [],
            total: 0,
            page: 1,
            page_size: 20,
            preferred_context_record_id: 0,
            match_strategies: [],
            raw_context_enabled: true,
            raw_context_mode: 'all',
          },
        },
      })

    await getContextRecord(14730, { signal: controller.signal })
    await getConversationBlacklistContexts(
      101,
      { p: 1, page_size: 20, omit_body: 1, order: 'desc' },
      { signal: controller.signal }
    )

    expect(getSpy).toHaveBeenNthCalledWith(1, '/api/log/context/14730', {
      signal: controller.signal,
      disableDuplicate: true,
    })
    expect(getSpy).toHaveBeenNthCalledWith(
      2,
      '/api/conversation-blacklist/101/contexts?p=1&page_size=20&omit_body=1&order=desc',
      {
        signal: controller.signal,
        disableDuplicate: true,
      }
    )
  })
})
