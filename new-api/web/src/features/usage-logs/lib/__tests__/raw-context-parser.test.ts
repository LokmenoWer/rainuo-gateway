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

import {
  clearConversationEnrichmentCache,
  conversationNeedsToolEnrichment,
  enrichConversationWithRawPayload,
  extractRiskKeywords,
  formatBytes,
  formatPayloadForDisplay,
  formatPreviewSnippet,
  getUtf8ByteLength,
  looksLikeJsonPayload,
  looksLikeSseOrNdjson,
  parseCompactedMediaSegments,
  parseContextConversation,
  parseSseFrames,
  resolveRecordConversation,
  toolDetailNeedsEnrichment,
  tryFormatStructuredJson,
} from '../raw-context-parser'

afterEach(() => {
  clearConversationEnrichmentCache()
  vi.restoreAllMocks()
})

describe('raw-context-parser utilities', () => {
  test('formats byte lengths and measures UTF-8 byte sizes accurately', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB')

    expect(getUtf8ByteLength('')).toBe(0)
    expect(getUtf8ByteLength('hello')).toBe(5)
    expect(getUtf8ByteLength('你好')).toBe(6)
  })

  test('pretty-prints structured JSON payloads and leaves plain text unchanged', () => {
    expect(tryFormatStructuredJson('{"a":1}')).toEqual({
      formatted: '{\n  "a": 1\n}',
      isJson: true,
    })
    expect(tryFormatStructuredJson('[1,2]')).toEqual({
      formatted: '[\n  1,\n  2\n]',
      isJson: true,
    })
    expect(tryFormatStructuredJson('plain text')).toEqual({
      formatted: 'plain text',
      isJson: false,
    })
    expect(tryFormatStructuredJson('{"broken":')).toEqual({
      formatted: '{"broken":',
      isJson: false,
    })
    expect(formatPayloadForDisplay('{"a":1}', true)).toBe('{\n  "a": 1\n}')
    expect(formatPayloadForDisplay('{"a":1}', false)).toBe('{"a":1}')
  })

  test('parses compacted media markers into text and media segments', () => {
    const input =
      'Before [media:image/png bytes=2048 sha256=abcdef123456] middle [media:audio/mpeg bytes=4096 sha256=998877665544] after'
    const segments = parseCompactedMediaSegments(input)

    expect(segments).toEqual([
      { kind: 'text', text: 'Before ' },
      {
        kind: 'media',
        media: {
          raw: '[media:image/png bytes=2048 sha256=abcdef123456]',
          mime: 'image/png',
          bytes: 2048,
          sha256: 'abcdef123456',
        },
      },
      { kind: 'text', text: ' middle ' },
      {
        kind: 'media',
        media: {
          raw: '[media:audio/mpeg bytes=4096 sha256=998877665544]',
          mime: 'audio/mpeg',
          bytes: 4096,
          sha256: '998877665544',
        },
      },
      { kind: 'text', text: ' after' },
    ])
    expect(parseCompactedMediaSegments('')).toEqual([])
  })
})

describe('parseContextConversation and resolveRecordConversation', () => {
  test('parses legacy conversation_json with tool_calls signatures and preserves raw_label', () => {
    const raw = JSON.stringify({
      system: 'Be helpful.',
      turns: [
        { role: 'user', text: 'Check policy', media_count: 1 },
        {
          role: 'assistant',
          tool_calls: ['lookup_policy({"topic":"safety"})'],
        },
      ],
      reasoning: 'Thinking...',
      tool_calls: ['lookup_policy({"topic":"safety"})'],
      reply: 'All good.',
    })

    const parsed = parseContextConversation(raw)
    expect(parsed).not.toBeNull()
    expect(parsed?.turns?.[1].tool_details).toEqual([
      {
        name: 'lookup_policy',
        arguments: '{"topic":"safety"}',
        raw_label: 'lookup_policy({"topic":"safety"})',
      },
    ])
    expect(parsed?.tool_details).toEqual([
      {
        name: 'lookup_policy',
        arguments: '{"topic":"safety"}',
        raw_label: 'lookup_policy({"topic":"safety"})',
      },
    ])
  })

  test('parses new backend fields including reasoning, tool_details, tool_call_id, tool_name, and is_error', () => {
    const raw = JSON.stringify({
      turns: [
        {
          role: 'assistant',
          reasoning: 'Need weather tool',
          tool_details: [
            {
              id: 'call_123',
              name: 'get_weather',
              arguments: '{"city":"Tokyo"}',
            },
          ],
        },
        {
          role: 'tool',
          tool_call_id: 'call_123',
          tool_name: 'get_weather',
          is_error: true,
          text: 'Timeout',
        },
      ],
    })

    const parsed = parseContextConversation(raw)
    expect(parsed?.turns?.[0].reasoning).toBe('Need weather tool')
    expect(parsed?.turns?.[0].tool_details?.[0]).toEqual({
      id: 'call_123',
      name: 'get_weather',
      arguments: '{"city":"Tokyo"}',
      output: undefined,
      is_error: undefined,
      raw_label: undefined,
    })
    expect(parsed?.turns?.[1]).toMatchObject({
      role: 'tool',
      tool_call_id: 'call_123',
      tool_name: 'get_weather',
      is_error: true,
      text: 'Timeout',
    })
  })

  test('returns null for empty or invalid conversation_json', () => {
    expect(parseContextConversation('')).toBeNull()
    expect(parseContextConversation('[]')).toBeNull()
    expect(parseContextConversation('not json')).toBeNull()
    expect(parseContextConversation(JSON.stringify({ turns: [] }))).toBeNull()
  })

  test('enriches older stored conversation tool details from request/response payloads while keeping hasStoredConversation true', () => {
    const conversationJson = JSON.stringify({
      turns: [
        { role: 'user', text: 'Weather in Paris?' },
        { role: 'assistant', tool_calls: ['get_weather'] },
      ],
      tool_calls: ['get_weather'],
      reply: 'Sunny.',
    })
    const requestRaw = JSON.stringify({
      messages: [
        { role: 'user', content: 'Weather in Paris?' },
        {
          role: 'assistant',
          tool_calls: [
            {
              id: 'call_paris',
              type: 'function',
              function: {
                name: 'get_weather',
                arguments: '{"city":"Paris"}',
              },
            },
          ],
        },
      ],
    })
    const responseRaw = JSON.stringify({
      choices: [
        {
          message: {
            content: 'Sunny.',
            tool_calls: [
              {
                id: 'call_paris_resp',
                function: {
                  name: 'get_weather',
                  arguments: '{"city":"Paris"}',
                },
              },
            ],
          },
        },
      ],
    })

    const resolved = resolveRecordConversation(
      conversationJson,
      requestRaw,
      responseRaw
    )
    expect(resolved.hasStoredConversation).toBe(true)
    expect(resolved.conversation?.turns?.[1].tool_details?.[0]).toMatchObject({
      id: 'call_paris',
      name: 'get_weather',
      arguments: '{"city":"Paris"}',
    })
    expect(resolved.conversation?.tool_details?.[0]).toMatchObject({
      id: 'call_paris_resp',
      name: 'get_weather',
      arguments: '{"city":"Paris"}',
    })
  })

  test('sets hasStoredConversation false and performs client-side fallback extraction for OpenAI SSE, Claude, Responses, and Gemini', () => {
    // OpenAI Chat SSE
    const openAiResolved = resolveRecordConversation(
      '',
      JSON.stringify({
        messages: [
          { role: 'system', content: 'Sys' },
          { role: 'user', content: 'Hi' },
        ],
      }),
      [
        'data: {"choices":[{"index":0,"delta":{"reasoning_content":"Think ","tool_calls":[{"index":0,"id":"call_1","function":{"name":"fn","arguments":"{\\"a\\":"}}]}}]}',
        'data: {"choices":[{"index":0,"delta":{"content":"Hello","tool_calls":[{"index":0,"function":{"arguments":"1}"}}]}}]}',
        'data: [DONE]',
      ].join('\n\n')
    )
    expect(openAiResolved.hasStoredConversation).toBe(false)
    expect(openAiResolved.conversation).toMatchObject({
      system: 'Sys',
      turns: [{ role: 'user', text: 'Hi' }],
      reasoning: 'Think ',
      reply: 'Hello',
      tool_calls: ['fn'],
      tool_details: [{ id: 'call_1', name: 'fn', arguments: '{"a":1}' }],
    })

    // Claude tool_result normalization & SSE
    const claudeResolved = resolveRecordConversation(
      undefined,
      JSON.stringify({
        system: 'Claude sys',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_1',
                is_error: true,
                content: 'Access denied',
              },
            ],
          },
        ],
      }),
      [
        'event: content_block_start',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_2","name":"read_file","input":{}}}',
        '',
        'event: content_block_delta',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"/etc\\"}"}}',
        '',
        'event: content_block_delta',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Blocked"}}',
      ].join('\n')
    )
    expect(claudeResolved.hasStoredConversation).toBe(false)
    expect(claudeResolved.conversation?.turns?.[0]).toMatchObject({
      role: 'tool',
      tool_call_id: 'toolu_1',
      is_error: true,
      text: 'Access denied',
    })
    expect(claudeResolved.conversation?.tool_details?.[0]).toMatchObject({
      id: 'toolu_2',
      name: 'read_file',
      arguments: '{"path":"/etc"}',
    })
    expect(claudeResolved.conversation?.reply).toBe('Blocked')

    // OpenAI Responses API
    const responsesResolved = resolveRecordConversation(
      '',
      JSON.stringify({
        instructions: 'Resp sys',
        input: [
          { type: 'reasoning', summary: [{ type: 'text', text: 'Plan' }] },
          {
            type: 'function_call',
            call_id: 'fc_1',
            name: 'search',
            arguments: '{"q":"news"}',
          },
          {
            type: 'function_call_output',
            call_id: 'fc_1',
            output: [{ type: 'output_text', text: 'Result 1' }],
          },
        ],
      }),
      JSON.stringify({
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: 'Summary done' }],
          },
        ],
      })
    )
    expect(responsesResolved.hasStoredConversation).toBe(false)
    expect(responsesResolved.conversation?.system).toBe('Resp sys')
    expect(responsesResolved.conversation?.turns).toHaveLength(3)
    expect(responsesResolved.conversation?.turns?.[0]).toMatchObject({
      role: 'assistant',
      reasoning: 'Plan',
    })
    expect(responsesResolved.conversation?.turns?.[2]).toMatchObject({
      role: 'tool',
      tool_call_id: 'fc_1',
      text: 'Result 1',
    })
    expect(responsesResolved.conversation?.reply).toBe('Summary done')

    // Gemini
    const geminiResolved = resolveRecordConversation(
      '',
      JSON.stringify({
        systemInstruction: { parts: [{ text: 'Gem sys' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Calculate 1+1' }] },
          {
            role: 'model',
            parts: [
              { thought: true, text: 'Simple math' },
              { functionCall: { name: 'calc', args: { expr: '1+1' } } },
            ],
          },
          {
            role: 'user',
            parts: [
              { functionResponse: { name: 'calc', response: { result: 2 } } },
            ],
          },
        ],
      }),
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: 'The answer is 2.' }],
            },
          },
        ],
      })
    )
    expect(geminiResolved.hasStoredConversation).toBe(false)
    expect(geminiResolved.conversation?.system).toBe('Gem sys')
    expect(geminiResolved.conversation?.turns?.[1]).toMatchObject({
      role: 'assistant',
      reasoning: 'Simple math',
      tool_calls: ['calc'],
    })
    expect(geminiResolved.conversation?.turns?.[2]).toMatchObject({
      role: 'tool',
      tool_name: 'calc',
    })
    expect(geminiResolved.conversation?.reply).toBe('The answer is 2.')
  })
})

describe('parseSseFrames, extractRiskKeywords, and formatPreviewSnippet', () => {
  test('parses SSE and NDJSON streams while returning empty for single JSON payloads', () => {
    expect(parseSseFrames('{"id":"chatcmpl-1"}')).toEqual([])
    expect(parseSseFrames('{\n  "id": "chatcmpl-1"\n}')).toEqual([])

    const sse = [
      'event: message_start',
      'data: {"type":"message_start","message":{"id":"msg_1"}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}',
      '',
      'data: [DONE]',
    ].join('\n')

    const frames = parseSseFrames(sse)
    expect(frames).toHaveLength(3)
    expect(frames[0]).toMatchObject({
      index: 0,
      event: 'message_start',
      eventType: 'message_start',
      isDone: false,
    })
    expect(frames[1]).toMatchObject({
      index: 1,
      eventType: 'content_block_delta',
      summary: 'text: Hello',
    })
    expect(frames[2]).toMatchObject({
      index: 2,
      isDone: true,
      eventType: 'done',
      summary: '[DONE]',
    })

    const ndjson =
      '{"type":"response.output_text.delta","delta":"Hi"}\n{"type":"response.completed"}'
    const ndFrames = parseSseFrames(ndjson)
    expect(ndFrames).toHaveLength(2)
    expect(ndFrames[0].summary).toBe('text: Hi')
  })

  test('extracts deduplicated risk keywords from hits and tags', () => {
    const keywords = extractRiskKeywords(
      [
        {
          rule: 'rule:keyword:jailbreak',
          detail: 'Matched keyword jailbreak and "bypass"',
        },
        {
          rule: 'rule:pii:ssn',
          detail: "Detected '123-45-6789'",
        },
      ],
      'keyword:jailbreak, policy:secret_leak'
    )
    expect(keywords).toEqual([
      'jailbreak',
      'secret_leak',
      'bypass',
      'ssn',
      '123-45-6789',
    ])
  })

  test('splits preview snippets on pipe separator and preserves single-part previews verbatim', () => {
    expect(formatPreviewSnippet('Leak check: [SECRET]')).toEqual({
      singleSnippet: 'Leak check: [SECRET]',
    })

    expect(
      formatPreviewSnippet(
        '## **User** `question` | Here is [a link](https://example.com) and ```ts\ncode\n```'
      )
    ).toEqual({
      userSnippet: 'User question',
      replySnippet: 'Here is a link and code',
    })
  })

  test('detects JSON and SSE/NDJSON structures without parsing full payloads', () => {
    const parseSpy = vi.spyOn(JSON, 'parse')

    expect(looksLikeJsonPayload('{"a":1}')).toBe(true)
    expect(looksLikeJsonPayload('  [1, 2, 3]  ')).toBe(true)
    expect(looksLikeJsonPayload('plain text')).toBe(false)

    expect(looksLikeSseOrNdjson('{"id":"chatcmpl-1"}')).toBe(false)
    expect(looksLikeSseOrNdjson('{\n  "id": "chatcmpl-1"\n}')).toBe(false)
    expect(looksLikeSseOrNdjson('data: {"choices":[]}\n\ndata: [DONE]')).toBe(
      true
    )
    expect(
      looksLikeSseOrNdjson('event: message_start\ndata: {"type":"start"}')
    ).toBe(true)
    expect(looksLikeSseOrNdjson('{"a":1}\n{"b":2}')).toBe(true)
    expect(looksLikeSseOrNdjson('just plain\nmultiline text')).toBe(false)

    expect(parseSpy).not.toHaveBeenCalled()
  })
})

describe('split-view conversation resolution and enrichment rules', () => {
  test('does not trigger raw payload enrichment when turns simply lack reasoning', () => {
    const conversationJson = JSON.stringify({
      system: 'Be concise.',
      turns: [
        { role: 'user', text: 'Hello' },
        { role: 'assistant', text: 'Hi there' },
      ],
      reply: 'Done.',
    })
    const requestRaw = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello' },
        {
          role: 'assistant',
          reasoning_content: 'Should NOT be parsed when reasoning is absent',
          content: 'Hi there',
        },
      ],
    })
    const responseRaw = JSON.stringify({
      choices: [{ message: { content: 'Done.' } }],
    })

    const parseSpy = vi.spyOn(JSON, 'parse')
    const resolved = resolveRecordConversation(
      conversationJson,
      requestRaw,
      responseRaw,
      { recordId: 401 }
    )

    expect(resolved.hasStoredConversation).toBe(true)
    expect(resolved.needsToolEnrichment).toBe(false)
    expect(resolved.enrichedFromRaw).toBe(false)
    // Only conversation_json was parsed; raw request/response were never parsed
    expect(parseSpy).toHaveBeenCalledTimes(1)
    expect(resolved.conversation?.turns?.[1].reasoning).toBeUndefined()
  })

  test('displays valid conversation_json directly without requiring request or response', () => {
    const conversationJson = JSON.stringify({
      turns: [{ role: 'user', text: 'Only conversation view loaded' }],
      reply: 'Immediate reply',
    })

    const resolved = resolveRecordConversation(
      conversationJson,
      undefined,
      undefined,
      { recordId: 402 }
    )

    expect(resolved.hasStoredConversation).toBe(true)
    expect(resolved.needsToolEnrichment).toBe(false)
    expect(resolved.enrichedFromRaw).toBe(false)
    expect(resolved.conversation?.reply).toBe('Immediate reply')
  })

  test('falls back to raw payload only when conversation_json is missing or invalid and raw is loaded', () => {
    const requestRaw = JSON.stringify({
      messages: [{ role: 'user', content: 'Fallback question' }],
    })
    const responseRaw = JSON.stringify({
      choices: [{ message: { content: 'Fallback reply' } }],
    })

    // Missing conversation with unloaded raw -> null
    const unloaded = resolveRecordConversation('', undefined, undefined, {
      recordId: 403,
    })
    expect(unloaded.hasStoredConversation).toBe(false)
    expect(unloaded.conversation).toBeNull()

    // Invalid conversation_json with loaded raw -> falls back cleanly
    const invalidFallback = resolveRecordConversation(
      '{not-valid-json',
      requestRaw,
      responseRaw,
      { recordId: 404 }
    )
    expect(invalidFallback.hasStoredConversation).toBe(false)
    expect(invalidFallback.conversation?.turns?.[0].text).toBe(
      'Fallback question'
    )
    expect(invalidFallback.conversation?.reply).toBe('Fallback reply')
  })

  test('supports multi-provider tool completeness without forcing raw enrichment across OpenAI, Claude, and Gemini', () => {
    // Gemini functionCall/functionResponse without IDs
    const geminiConv = parseContextConversation(
      JSON.stringify({
        turns: [
          {
            role: 'assistant',
            tool_calls: ['calc'],
            tool_details: [{ name: 'calc', arguments: '{"expr":"1+1"}' }],
          },
          {
            role: 'tool',
            tool_name: 'calc',
            tool_details: [{ name: 'calc', output: '{"result":2}' }],
          },
        ],
      })
    )
    expect(conversationNeedsToolEnrichment(geminiConv)).toBe(false)

    // Claude tool_result with id + output (no arguments)
    const claudeConv = parseContextConversation(
      JSON.stringify({
        turns: [
          {
            role: 'tool',
            tool_details: [{ id: 'toolu_1', output: 'file contents' }],
          },
        ],
      })
    )
    expect(conversationNeedsToolEnrichment(claudeConv)).toBe(false)

    // OpenAI zero-arg structured tool call carrying id + name
    const openAiZeroArg = parseContextConversation(
      JSON.stringify({
        turns: [
          {
            role: 'assistant',
            tool_calls: ['get_time'],
            tool_details: [{ id: 'call_zero', name: 'get_time' }],
          },
        ],
      })
    )
    expect(conversationNeedsToolEnrichment(openAiZeroArg)).toBe(false)

    // Legacy tool_calls without inline arguments requires on-demand enrichment
    const legacyConv = parseContextConversation(
      JSON.stringify({
        turns: [{ role: 'assistant', tool_calls: ['get_weather'] }],
      })
    )
    expect(conversationNeedsToolEnrichment(legacyConv)).toBe(true)
    expect(
      toolDetailNeedsEnrichment({
        name: 'get_weather',
        raw_label: 'get_weather',
      })
    ).toBe(true)
    expect(
      toolDetailNeedsEnrichment({
        name: 'get_weather',
        arguments: '{"city":"Paris"}',
      })
    ).toBe(false)
  })

  test('caches enriched results per record and avoids re-parsing across view switches', () => {
    const conversationJson = JSON.stringify({
      turns: [
        { role: 'user', text: 'Check weather' },
        { role: 'assistant', tool_calls: ['get_weather'] },
      ],
    })
    const requestRaw = JSON.stringify({
      messages: [
        { role: 'user', content: 'Check weather' },
        {
          role: 'assistant',
          tool_calls: [
            {
              id: 'call_cached',
              function: { name: 'get_weather', arguments: '{"city":"Osaka"}' },
            },
          ],
        },
      ],
    })

    // First call before raw is loaded: marks needsToolEnrichment true
    const beforeRaw = resolveRecordConversation(
      conversationJson,
      undefined,
      undefined,
      { recordId: 505 }
    )
    expect(beforeRaw.needsToolEnrichment).toBe(true)
    expect(beforeRaw.enrichedFromRaw).toBe(false)

    // Once raw loads, enriches once
    const parseSpy = vi.spyOn(JSON, 'parse')
    const enrichedFirst = resolveRecordConversation(
      conversationJson,
      requestRaw,
      '',
      { recordId: 505 }
    )
    expect(enrichedFirst.enrichedFromRaw).toBe(true)
    expect(
      enrichedFirst.conversation?.turns?.[1].tool_details?.[0]
    ).toMatchObject({
      id: 'call_cached',
      arguments: '{"city":"Osaka"}',
    })
    expect(
      enrichedFirst.conversation?.turns?.[1].tool_details?.[0].raw_label
    ).toBeUndefined()
    const firstCallParseCount = parseSpy.mock.calls.length
    expect(firstCallParseCount).toBeGreaterThan(0)

    // Subsequent call for the same record (e.g. toggling Conversation <-> Raw)
    // hits the cache with zero additional JSON.parse calls
    parseSpy.mockClear()
    const enrichedSecond = resolveRecordConversation(
      conversationJson,
      requestRaw,
      '',
      { recordId: 505 }
    )
    expect(enrichedSecond).toBe(enrichedFirst)
    expect(parseSpy).not.toHaveBeenCalled()

    // Direct helper enrichConversationWithRawPayload also caches by recordId
    const stored = parseContextConversation(conversationJson)
    if (!stored) throw new Error('Expected stored conversation')
    const directFirst = enrichConversationWithRawPayload(
      stored,
      requestRaw,
      '',
      506
    )
    parseSpy.mockClear()
    const directSecond = enrichConversationWithRawPayload(
      stored,
      requestRaw,
      '',
      506
    )
    expect(directSecond).toBe(directFirst)
    expect(parseSpy).not.toHaveBeenCalled()

    // clearConversationEnrichmentCache(recordId) clears both id:<id> and enrich:id:<id>
    clearConversationEnrichmentCache(505)
    parseSpy.mockClear()
    const afterClearResolve = resolveRecordConversation(
      conversationJson,
      requestRaw,
      '',
      { recordId: 505 }
    )
    expect(afterClearResolve).not.toBe(enrichedFirst)
    expect(parseSpy).toHaveBeenCalled()

    clearConversationEnrichmentCache(506)
    parseSpy.mockClear()
    const afterClearDirect = enrichConversationWithRawPayload(
      stored,
      requestRaw,
      '',
      506
    )
    expect(afterClearDirect).not.toBe(directFirst)
    expect(parseSpy).toHaveBeenCalled()
  })

  test('bounds module cache by entry count and skips oversized conversations to prevent heap pinning', () => {
    const makeConvJson = (id: number) =>
      JSON.stringify({
        turns: [{ role: 'user', text: `record-${id}` }],
      })

    // Fill 10 distinct records (> max 8 entries) and verify oldest (#1) was evicted
    const first = resolveRecordConversation(
      makeConvJson(1),
      undefined,
      undefined,
      { recordId: 601 }
    )
    for (let i = 2; i <= 10; i += 1) {
      resolveRecordConversation(makeConvJson(i), undefined, undefined, {
        recordId: 600 + i,
      })
    }
    const parseSpy = vi.spyOn(JSON, 'parse')
    const refetchedFirst = resolveRecordConversation(
      makeConvJson(1),
      undefined,
      undefined,
      { recordId: 601 }
    )
    expect(refetchedFirst).not.toBe(first)
    expect(parseSpy).toHaveBeenCalled()

    // Oversized parsed conversation (> 4 MiB estimated UTF-16 heap) is not pinned in cache
    const hugeText = 'x'.repeat(2_200_000)
    const hugeJson = JSON.stringify({
      turns: [{ role: 'user', text: hugeText }],
    })
    const hugeFirst = resolveRecordConversation(
      hugeJson,
      undefined,
      undefined,
      { recordId: 700 }
    )
    parseSpy.mockClear()
    const hugeSecond = resolveRecordConversation(
      hugeJson,
      undefined,
      undefined,
      { recordId: 700 }
    )
    expect(hugeSecond).not.toBe(hugeFirst)
    expect(parseSpy).toHaveBeenCalled()
  })
})
