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
export interface ParsedContextToolDetail {
  id?: string
  name?: string
  arguments?: string
  output?: string
  is_error?: boolean
  raw_label?: string
}

export interface ParsedContextTurn {
  role: string
  text?: string
  reasoning?: string
  tool_calls?: string[]
  tool_details?: ParsedContextToolDetail[]
  tool_call_id?: string
  tool_name?: string
  is_error?: boolean
  media_count?: number
}

export interface ParsedContextConversation {
  system?: string
  turns?: ParsedContextTurn[]
  reply?: string
  reasoning?: string
  tool_calls?: string[]
  tool_details?: ParsedContextToolDetail[]
  error_message?: string
}

export interface CompactedMediaToken {
  raw: string
  mime: string
  bytes: number
  sha256: string
}

export type CompactedMediaSegment =
  | { kind: 'text'; text: string }
  | { kind: 'media'; media: CompactedMediaToken }

export interface ParsedSseFrame {
  index: number
  event?: string
  rawData: string
  isDone: boolean
  parsedJson: Record<string, unknown> | null
  summary: string
  eventType: string
}

export interface FormattedPreviewParts {
  userSnippet?: string
  replySnippet?: string
  singleSnippet?: string
}

export type ContextConversationState = 'available' | 'missing' | 'invalid'

export type RawPayloadLoadState = 'idle' | 'loading' | 'loaded' | 'error'

export interface ResolveRecordConversationOptions {
  recordId?: number | string
  allowRawEnrichment?: boolean
}

export interface ResolvedRecordConversation {
  conversation: ParsedContextConversation | null
  hasStoredConversation: boolean
  needsToolEnrichment: boolean
  enrichedFromRaw: boolean
}

const utf8Encoder = new TextEncoder()
const COMPACTED_MEDIA_PATTERN =
  /\[media:([^\s\]]+)\s+bytes=(\d+)\s+sha256=([A-Za-z0-9_-]+)\]/g
const TOOL_CALL_SIGNATURE_PATTERN = /^([A-Za-z0-9_.:-]+)\(([\s\S]*)\)$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.length > 0 ? value : undefined
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === 'string')
  return items.length > 0 ? items : undefined
}

function stringifyStructuredValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

export function formatBytes(byteLength: number): string {
  if (byteLength <= 0) return '0 B'
  if (byteLength < 1024) return `${byteLength} B`
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`
}

export function getUtf8ByteLength(value: string): number {
  if (!value) return 0
  return utf8Encoder.encode(value).byteLength
}

export function looksLikeJsonPayload(raw: string): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  )
}

export function looksLikeSseOrNdjson(raw: string): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (!trimmed) return false

  // Fast path for standard SSE directives without splitting or parsing JSON.
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('event:') ||
    trimmed.includes('\ndata:') ||
    trimmed.includes('\nevent:') ||
    trimmed.includes('\r\ndata:') ||
    trimmed.includes('\r\nevent:')
  ) {
    return true
  }

  // Scan leading lines without allocating a full split array for large payloads
  // to catch indented SSE directives or multi-line NDJSON objects.
  let offset = 0
  let linesChecked = 0
  let jsonLineCount = 0
  const maxLinesToScan = 64
  while (offset < trimmed.length && linesChecked < maxLinesToScan) {
    const nextNewline = trimmed.indexOf('\n', offset)
    const lineEnd = nextNewline === -1 ? trimmed.length : nextNewline
    const line = trimmed.slice(offset, lineEnd).replace(/\r$/, '').trim()
    offset = nextNewline === -1 ? trimmed.length : nextNewline + 1
    if (!line) continue
    linesChecked += 1
    if (line.startsWith('data:') || line.startsWith('event:')) {
      return true
    }
    if (line.startsWith('{') && line.endsWith('}')) {
      jsonLineCount += 1
      if (jsonLineCount >= 2) {
        return true
      }
    }
  }

  return false
}

export function tryFormatStructuredJson(raw: string): {
  formatted: string
  isJson: boolean
} {
  if (!raw || !looksLikeJsonPayload(raw)) {
    return { formatted: raw, isJson: false }
  }
  const trimmed = raw.trim()
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return { formatted: JSON.stringify(parsed, null, 2), isJson: true }
  } catch {
    return { formatted: raw, isJson: false }
  }
}

export function formatPayloadForDisplay(
  raw: string,
  prettyJson: boolean
): string {
  if (!raw || !prettyJson) return raw
  return tryFormatStructuredJson(raw).formatted
}

export function parseCompactedMediaSegments(
  text: string
): CompactedMediaSegment[] {
  if (!text) return []
  COMPACTED_MEDIA_PATTERN.lastIndex = 0
  const segments: CompactedMediaSegment[] = []
  let lastIndex = 0
  let match = COMPACTED_MEDIA_PATTERN.exec(text)

  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({
        kind: 'text',
        text: text.slice(lastIndex, match.index),
      })
    }
    const bytesValue = Number.parseInt(match[2], 10)
    segments.push({
      kind: 'media',
      media: {
        raw: match[0],
        mime: match[1],
        bytes: Number.isFinite(bytesValue) ? bytesValue : 0,
        sha256: match[3],
      },
    })
    lastIndex = match.index + match[0].length
    match = COMPACTED_MEDIA_PATTERN.exec(text)
  }

  if (lastIndex < text.length) {
    segments.push({
      kind: 'text',
      text: text.slice(lastIndex),
    })
  }
  return segments
}

export function parseToolCallLabel(label: string): ParsedContextToolDetail {
  const trimmed = label.trim()
  const match = TOOL_CALL_SIGNATURE_PATTERN.exec(trimmed)
  if (!match) {
    return {
      name: trimmed || undefined,
      raw_label: label,
    }
  }
  const extractedArgs = match[2].trim()
  return {
    name: match[1],
    arguments: extractedArgs || undefined,
    raw_label: label,
  }
}

function parseRawToolDetail(item: unknown): ParsedContextToolDetail | null {
  if (!isPlainRecord(item)) return null
  const id = asNonEmptyString(item.id)
  const name = asNonEmptyString(item.name)
  const args = asNonEmptyString(item.arguments)
  const output = asNonEmptyString(item.output)
  const rawLabel = asNonEmptyString(item.raw_label)
  const isError = typeof item.is_error === 'boolean' ? item.is_error : undefined

  if (!id && !name && !args && !output && !rawLabel) {
    return null
  }
  return {
    id,
    name,
    arguments: args,
    output,
    is_error: isError,
    raw_label: rawLabel,
  }
}

function parseRawToolDetails(
  value: unknown
): ParsedContextToolDetail[] | undefined {
  if (!Array.isArray(value)) return undefined
  const details: ParsedContextToolDetail[] = []
  for (const item of value) {
    const parsed = parseRawToolDetail(item)
    if (parsed) {
      details.push(parsed)
    }
  }
  return details.length > 0 ? details : undefined
}

export function normalizeToolDetails(
  toolDetails?: readonly ParsedContextToolDetail[],
  toolCalls?: readonly string[]
): ParsedContextToolDetail[] {
  if (toolDetails && toolDetails.length > 0) {
    return toolDetails.map((detail) => ({ ...detail }))
  }
  if (toolCalls && toolCalls.length > 0) {
    return toolCalls.map((call) => parseToolCallLabel(call))
  }
  return []
}

function parseRawTurn(item: unknown): ParsedContextTurn | null {
  if (!isPlainRecord(item)) return null
  if (typeof item.role !== 'string') return null

  const text = typeof item.text === 'string' ? item.text : undefined
  const reasoning =
    typeof item.reasoning === 'string' ? item.reasoning : undefined
  const toolCalls = asStringArray(item.tool_calls)
  const parsedDetails = parseRawToolDetails(item.tool_details)
  const toolDetails =
    parsedDetails ??
    (toolCalls ? toolCalls.map((call) => parseToolCallLabel(call)) : undefined)
  const toolCallId = asNonEmptyString(item.tool_call_id)
  const toolName = asNonEmptyString(item.tool_name)
  const isError = typeof item.is_error === 'boolean' ? item.is_error : undefined
  const mediaCount =
    typeof item.media_count === 'number' && Number.isFinite(item.media_count)
      ? item.media_count
      : undefined

  return {
    role: item.role,
    text,
    reasoning,
    tool_calls: toolCalls,
    tool_details: toolDetails,
    tool_call_id: toolCallId,
    tool_name: toolName,
    is_error: isError,
    media_count: mediaCount,
  }
}

function isConversationEmpty(conv: ParsedContextConversation): boolean {
  const hasSystem = Boolean(conv.system && conv.system.trim())
  const hasTurns = Boolean(conv.turns && conv.turns.length > 0)
  const hasReply = Boolean(conv.reply && conv.reply.trim())
  const hasReasoning = Boolean(conv.reasoning && conv.reasoning.trim())
  const hasToolCalls = Boolean(conv.tool_calls && conv.tool_calls.length > 0)
  const hasToolDetails = Boolean(
    conv.tool_details && conv.tool_details.length > 0
  )
  const hasError = Boolean(conv.error_message && conv.error_message.trim())
  return !(
    hasSystem ||
    hasTurns ||
    hasReply ||
    hasReasoning ||
    hasToolCalls ||
    hasToolDetails ||
    hasError
  )
}

export function parseContextConversation(
  raw: string
): ParsedContextConversation | null {
  if (!raw || !raw.trim()) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainRecord(parsed)) {
      return null
    }

    const system = typeof parsed.system === 'string' ? parsed.system : undefined
    let turns: ParsedContextTurn[] | undefined
    if (Array.isArray(parsed.turns)) {
      const parsedTurns: ParsedContextTurn[] = []
      for (const item of parsed.turns) {
        const turn = parseRawTurn(item)
        if (turn) {
          parsedTurns.push(turn)
        }
      }
      if (parsedTurns.length > 0) {
        turns = parsedTurns
      }
    }

    const reply = typeof parsed.reply === 'string' ? parsed.reply : undefined
    const reasoning =
      typeof parsed.reasoning === 'string' ? parsed.reasoning : undefined
    const toolCalls = asStringArray(parsed.tool_calls)
    const parsedToolDetails = parseRawToolDetails(parsed.tool_details)
    const toolDetails =
      parsedToolDetails ??
      (toolCalls
        ? toolCalls.map((call) => parseToolCallLabel(call))
        : undefined)
    const errorMessage =
      typeof parsed.error_message === 'string'
        ? parsed.error_message
        : undefined

    const conv: ParsedContextConversation = {
      system,
      turns,
      reply,
      reasoning,
      tool_calls: toolCalls,
      tool_details: toolDetails,
      error_message: errorMessage,
    }
    return isConversationEmpty(conv) ? null : conv
  } catch {
    return null
  }
}

function appendUniqueString(list: string[], value: string): void {
  const trimmed = value.trim()
  if (!trimmed || list.includes(trimmed)) return
  list.push(trimmed)
}

interface ContentExtractionResult {
  text: string
  reasoning: string
  toolCalls: string[]
  toolDetails: ParsedContextToolDetail[]
  mediaCount: number
  toolResults: Array<{
    toolCallId?: string
    isError?: boolean
    text: string
  }>
  hasNonToolResultContent: boolean
}

function extractFromContentValue(raw: unknown): ContentExtractionResult {
  const result: ContentExtractionResult = {
    text: '',
    reasoning: '',
    toolCalls: [],
    toolDetails: [],
    mediaCount: 0,
    toolResults: [],
    hasNonToolResultContent: false,
  }

  if (typeof raw === 'string') {
    result.text = raw
    if (raw.trim()) {
      result.hasNonToolResultContent = true
    }
    return result
  }

  if (!Array.isArray(raw)) {
    return result
  }

  const textParts: string[] = []
  const reasoningParts: string[] = []

  for (const item of raw) {
    if (typeof item === 'string') {
      if (item) {
        textParts.push(item)
        result.hasNonToolResultContent = true
      }
      continue
    }
    if (!isPlainRecord(item)) continue

    const partType = typeof item.type === 'string' ? item.type : ''
    if (
      partType === 'text' ||
      partType === 'input_text' ||
      partType === 'output_text'
    ) {
      if (typeof item.text === 'string' && item.text) {
        textParts.push(item.text)
        result.hasNonToolResultContent = true
      }
      continue
    }

    if (partType === 'thinking') {
      if (typeof item.thinking === 'string' && item.thinking) {
        reasoningParts.push(item.thinking)
        result.hasNonToolResultContent = true
      }
      continue
    }

    if (
      partType === 'image_url' ||
      partType === 'input_image' ||
      partType === 'image' ||
      partType === 'input_audio' ||
      partType === 'input_file' ||
      partType === 'document' ||
      partType === 'file'
    ) {
      result.mediaCount += 1
      result.hasNonToolResultContent = true
      continue
    }

    if (partType === 'tool_use') {
      const id = asNonEmptyString(item.id)
      const name = asNonEmptyString(item.name)
      const args = stringifyStructuredValue(item.input)
      if (name) {
        appendUniqueString(result.toolCalls, name)
      }
      if (id || name || args) {
        result.toolDetails.push({
          id,
          name,
          arguments: args || undefined,
        })
      }
      result.hasNonToolResultContent = true
      continue
    }

    if (partType === 'tool_result') {
      const sub = extractFromContentValue(item.content)
      const toolUseId = asNonEmptyString(item.tool_use_id)
      const isError =
        typeof item.is_error === 'boolean' ? item.is_error : undefined
      const outputText =
        sub.text || stringifyStructuredValue(item.content) || ''
      result.toolResults.push({
        toolCallId: toolUseId,
        isError,
        text: outputText,
      })
      if (outputText) {
        textParts.push(outputText)
      }
      for (const tc of sub.toolCalls) {
        appendUniqueString(result.toolCalls, tc)
      }
      result.mediaCount += sub.mediaCount
      continue
    }

    // Gemini or generic part object
    const isThought = item.thought === true
    if (typeof item.text === 'string' && item.text) {
      if (isThought) {
        reasoningParts.push(item.text)
      } else {
        textParts.push(item.text)
      }
      result.hasNonToolResultContent = true
    }
    if (
      'inlineData' in item ||
      'inline_data' in item ||
      'fileData' in item ||
      'file_data' in item
    ) {
      result.mediaCount += 1
      result.hasNonToolResultContent = true
    }
    if (isPlainRecord(item.functionCall)) {
      const fc = item.functionCall
      const name = asNonEmptyString(fc.name)
      const args = stringifyStructuredValue(fc.args)
      if (name) {
        appendUniqueString(result.toolCalls, name)
      }
      if (name || args) {
        result.toolDetails.push({
          id: asNonEmptyString(fc.id),
          name,
          arguments: args || undefined,
        })
      }
      result.hasNonToolResultContent = true
    }
    if (isPlainRecord(item.functionResponse)) {
      const fr = item.functionResponse
      const name = asNonEmptyString(fr.name)
      const responseText = stringifyStructuredValue(fr.response)
      result.toolResults.push({
        toolCallId: asNonEmptyString(fr.id),
        text: responseText,
      })
      if (name) {
        result.toolDetails.push({
          id: asNonEmptyString(fr.id),
          name,
          output: responseText || undefined,
        })
      }
      if (responseText) {
        textParts.push(responseText)
      }
    }
  }

  result.text = textParts.join('\n')
  result.reasoning = reasoningParts.join('\n')
  return result
}

function extractOpenAiMessageToolCalls(
  rawToolCalls: unknown,
  toolCalls: string[],
  toolDetails: ParsedContextToolDetail[]
): void {
  if (!Array.isArray(rawToolCalls)) return
  for (const item of rawToolCalls) {
    if (!isPlainRecord(item)) continue
    const id = asNonEmptyString(item.id)
    if (isPlainRecord(item.function)) {
      const name = asNonEmptyString(item.function.name)
      const args = stringifyStructuredValue(item.function.arguments)
      if (name) appendUniqueString(toolCalls, name)
      if (id || name || args) {
        toolDetails.push({ id, name, arguments: args || undefined })
      }
    } else {
      const name = asNonEmptyString(item.name)
      const args = stringifyStructuredValue(item.arguments)
      if (name) appendUniqueString(toolCalls, name)
      if (id || name || args) {
        toolDetails.push({ id, name, arguments: args || undefined })
      }
    }
  }
}

function extractFallbackRequestConversation(
  requestRaw: string | undefined,
  conv: ParsedContextConversation
): void {
  if (!requestRaw || !requestRaw.trim()) return
  let root: unknown
  try {
    root = JSON.parse(requestRaw)
  } catch {
    return
  }
  if (!isPlainRecord(root)) return

  const sysParts: string[] = []
  const turns: ParsedContextTurn[] = []

  if (typeof root.instructions === 'string' && root.instructions.trim()) {
    sysParts.push(root.instructions.trim())
  }
  if (root.system !== undefined && root.system !== null) {
    const sysRes = extractFromContentValue(root.system)
    if (sysRes.text.trim()) {
      sysParts.push(sysRes.text.trim())
    }
  }
  for (const key of ['systemInstruction', 'system_instruction']) {
    const sysObj = root[key]
    if (isPlainRecord(sysObj)) {
      const sysRes = extractFromContentValue(sysObj.parts)
      if (sysRes.text.trim()) {
        sysParts.push(sysRes.text.trim())
      }
    }
  }

  // OpenAI Chat & Claude messages
  if (Array.isArray(root.messages)) {
    for (const item of root.messages) {
      if (!isPlainRecord(item)) continue
      let role =
        typeof item.role === 'string' ? item.role.trim().toLowerCase() : ''
      const extracted = extractFromContentValue(item.content)
      const reasoningParts: string[] = []
      if (extracted.reasoning) reasoningParts.push(extracted.reasoning)
      for (const rKey of ['reasoning_content', 'reasoning']) {
        if (typeof item[rKey] === 'string' && item[rKey].trim()) {
          reasoningParts.push(item[rKey].trim())
        }
      }

      const toolCalls = [...extracted.toolCalls]
      const toolDetails = [...extracted.toolDetails]
      extractOpenAiMessageToolCalls(item.tool_calls, toolCalls, toolDetails)

      if (role === 'system' || role === 'developer') {
        if (extracted.text.trim()) sysParts.push(extracted.text.trim())
        continue
      }

      if (role === 'function') {
        role = 'tool'
      }

      if (
        role === 'user' &&
        !extracted.hasNonToolResultContent &&
        extracted.toolResults.length > 0
      ) {
        role = 'tool'
        if (extracted.toolResults.length === 1) {
          const single = extracted.toolResults[0]
          turns.push({
            role: 'tool',
            text: single.text || undefined,
            tool_call_id: single.toolCallId,
            is_error: single.isError,
          })
          continue
        }
        turns.push({
          role: 'tool',
          text: extracted.text || undefined,
          tool_details: extracted.toolResults.map((tr) => ({
            id: tr.toolCallId,
            output: tr.text || undefined,
            is_error: tr.isError,
          })),
        })
        continue
      }

      if (!role) role = 'user'
      const reasoning = reasoningParts.join('\n')
      const toolCallId = asNonEmptyString(item.tool_call_id)
      const toolName = asNonEmptyString(item.name)

      if (
        extracted.text ||
        reasoning ||
        toolCalls.length > 0 ||
        toolDetails.length > 0 ||
        extracted.mediaCount > 0 ||
        toolCallId
      ) {
        turns.push({
          role,
          text: extracted.text || undefined,
          reasoning: reasoning || undefined,
          tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
          tool_details: toolDetails.length > 0 ? toolDetails : undefined,
          tool_call_id: toolCallId,
          tool_name: toolName,
          media_count:
            extracted.mediaCount > 0 ? extracted.mediaCount : undefined,
        })
      }
    }
  }

  // OpenAI Responses input
  if (turns.length === 0 && root.input != null) {
    if (typeof root.input === 'string' && root.input.trim()) {
      turns.push({ role: 'user', text: root.input })
    } else if (Array.isArray(root.input)) {
      for (const item of root.input) {
        if (!isPlainRecord(item)) continue
        const itemType = typeof item.type === 'string' ? item.type : ''
        if (itemType === 'function_call') {
          const name = asNonEmptyString(item.name)
          const callId =
            asNonEmptyString(item.call_id) ?? asNonEmptyString(item.id)
          const args = stringifyStructuredValue(item.arguments)
          if (name || callId || args) {
            turns.push({
              role: 'assistant',
              tool_calls: name ? [name] : undefined,
              tool_details: [
                {
                  id: callId,
                  name,
                  arguments: args || undefined,
                },
              ],
            })
          }
          continue
        }
        if (itemType === 'function_call_output') {
          const extractedOut = extractFromContentValue(item.output)
          const outText =
            extractedOut.text.trim() || stringifyStructuredValue(item.output)
          const callId = asNonEmptyString(item.call_id)
          if (outText || callId) {
            turns.push({
              role: 'tool',
              text: outText || undefined,
              tool_call_id: callId,
            })
          }
          continue
        }
        if (itemType === 'reasoning') {
          const sumRes = extractFromContentValue(item.summary)
          const contRes = extractFromContentValue(item.content)
          const combined = [sumRes.text, contRes.text]
            .filter((part) => part.trim().length > 0)
            .join('\n')
          if (combined) {
            turns.push({ role: 'assistant', reasoning: combined })
          }
          continue
        }

        let role =
          typeof item.role === 'string' ? item.role.trim().toLowerCase() : ''
        const extracted = extractFromContentValue(item.content)
        if (role === 'system' || role === 'developer') {
          if (extracted.text.trim()) sysParts.push(extracted.text.trim())
          continue
        }
        if (!role) role = 'user'
        if (
          extracted.text ||
          extracted.reasoning ||
          extracted.toolCalls.length > 0 ||
          extracted.toolDetails.length > 0 ||
          extracted.mediaCount > 0
        ) {
          turns.push({
            role,
            text: extracted.text || undefined,
            reasoning: extracted.reasoning || undefined,
            tool_calls:
              extracted.toolCalls.length > 0 ? extracted.toolCalls : undefined,
            tool_details:
              extracted.toolDetails.length > 0
                ? extracted.toolDetails
                : undefined,
            media_count:
              extracted.mediaCount > 0 ? extracted.mediaCount : undefined,
          })
        }
      }
    }
  }

  // Gemini contents
  if (turns.length === 0 && Array.isArray(root.contents)) {
    for (const item of root.contents) {
      if (!isPlainRecord(item)) continue
      let role =
        typeof item.role === 'string' ? item.role.trim().toLowerCase() : ''
      if (role === 'model') {
        role = 'assistant'
      } else if (!role) {
        role = 'user'
      }
      const extracted = extractFromContentValue(item.parts)
      if (
        !extracted.hasNonToolResultContent &&
        extracted.toolResults.length > 0
      ) {
        role = 'tool'
        const firstDetail = extracted.toolDetails[0]
        turns.push({
          role: 'tool',
          text: extracted.text || undefined,
          tool_name: firstDetail?.name,
          tool_call_id: firstDetail?.id,
          tool_details:
            extracted.toolDetails.length > 0
              ? extracted.toolDetails
              : undefined,
        })
        continue
      }
      if (
        extracted.text ||
        extracted.reasoning ||
        extracted.toolCalls.length > 0 ||
        extracted.toolDetails.length > 0 ||
        extracted.mediaCount > 0
      ) {
        turns.push({
          role,
          text: extracted.text || undefined,
          reasoning: extracted.reasoning || undefined,
          tool_calls:
            extracted.toolCalls.length > 0 ? extracted.toolCalls : undefined,
          tool_details:
            extracted.toolDetails.length > 0
              ? extracted.toolDetails
              : undefined,
          media_count:
            extracted.mediaCount > 0 ? extracted.mediaCount : undefined,
        })
      }
    }
  }

  // Legacy prompt fallback
  if (turns.length === 0) {
    if (typeof root.prompt === 'string' && root.prompt.trim()) {
      turns.push({ role: 'user', text: root.prompt })
    } else if (Array.isArray(root.prompt)) {
      const lines = root.prompt.filter(
        (p): p is string => typeof p === 'string' && p.length > 0
      )
      if (lines.length > 0) {
        turns.push({ role: 'user', text: lines.join('\n') })
      }
    }
  }

  if (sysParts.length > 0) {
    conv.system = sysParts.join('\n')
  }
  if (turns.length > 0) {
    conv.turns = turns
  }
}

interface ResponseAccumulator {
  replyParts: string[]
  reasoningParts: string[]
  toolCalls: string[]
  toolDetailsMap: Map<string, ParsedContextToolDetail>
  toolOrder: string[]
  errorMessage: string
}

function createResponseAccumulator(): ResponseAccumulator {
  return {
    replyParts: [],
    reasoningParts: [],
    toolCalls: [],
    toolDetailsMap: new Map(),
    toolOrder: [],
    errorMessage: '',
  }
}

function upsertToolDelta(
  acc: ResponseAccumulator,
  key: string,
  patch: { id?: string; name?: string; argsChunk?: string; fullArgs?: string }
): void {
  let entry = acc.toolDetailsMap.get(key)
  if (!entry) {
    entry = {}
    acc.toolDetailsMap.set(key, entry)
    acc.toolOrder.push(key)
  }
  if (patch.id && !entry.id) {
    entry.id = patch.id
  }
  if (patch.name) {
    entry.name = patch.name
    appendUniqueString(acc.toolCalls, patch.name)
  }
  if (patch.fullArgs !== undefined && patch.fullArgs.length > 0) {
    entry.arguments = patch.fullArgs
  } else if (patch.argsChunk) {
    entry.arguments = (entry.arguments ?? '') + patch.argsChunk
  }
}

function extractErrorTextFromObj(obj: Record<string, unknown>): string {
  const errVal = obj.error
  if (typeof errVal === 'string') return errVal.trim()
  if (isPlainRecord(errVal)) {
    if (typeof errVal.message === 'string' && errVal.message.trim()) {
      return errVal.message.trim()
    }
    if (typeof errVal.code === 'string' && errVal.code.trim()) {
      return errVal.code.trim()
    }
  }
  return ''
}

function consumeResponsesOutputIntoAcc(
  obj: Record<string, unknown>,
  acc: ResponseAccumulator
): void {
  if (!Array.isArray(obj.output)) return
  for (const outItem of obj.output) {
    if (!isPlainRecord(outItem)) continue
    const itemType = typeof outItem.type === 'string' ? outItem.type : ''
    if (itemType === 'message') {
      const extracted = extractFromContentValue(outItem.content)
      if (extracted.text) acc.replyParts.push(extracted.text)
      for (const tc of extracted.toolCalls) {
        appendUniqueString(acc.toolCalls, tc)
      }
    } else if (itemType === 'reasoning') {
      const sumRes = extractFromContentValue(outItem.summary)
      const contRes = extractFromContentValue(outItem.content)
      if (sumRes.text) acc.reasoningParts.push(sumRes.text)
      if (contRes.text) acc.reasoningParts.push(contRes.text)
    } else if (itemType === 'function_call') {
      const callId =
        asNonEmptyString(outItem.call_id) ?? asNonEmptyString(outItem.id)
      const name = asNonEmptyString(outItem.name)
      const args = stringifyStructuredValue(outItem.arguments)
      const key = callId ?? `resp-fn-${acc.toolOrder.length}`
      upsertToolDelta(acc, key, { id: callId, name, fullArgs: args })
    }
  }
}

function consumeResponseJsonObject(
  obj: Record<string, unknown>,
  acc: ResponseAccumulator
): void {
  if (!acc.errorMessage) {
    const errText = extractErrorTextFromObj(obj)
    if (errText) acc.errorMessage = errText
  }

  const eventType = typeof obj.type === 'string' ? obj.type : ''
  if (eventType) {
    if (eventType === 'response.output_text.delta') {
      if (typeof obj.delta === 'string') acc.replyParts.push(obj.delta)
      return
    }
    if (
      eventType === 'response.reasoning_summary_text.delta' ||
      eventType === 'response.reasoning_text.delta'
    ) {
      if (typeof obj.delta === 'string') acc.reasoningParts.push(obj.delta)
      return
    }
    if (eventType === 'response.output_item.added') {
      if (isPlainRecord(obj.item) && obj.item.type === 'function_call') {
        const itemId = asNonEmptyString(obj.item.id)
        const callId = asNonEmptyString(obj.item.call_id)
        const key = itemId ?? callId ?? `resp-item-${acc.toolOrder.length}`
        upsertToolDelta(acc, key, {
          id: callId ?? itemId,
          name: asNonEmptyString(obj.item.name),
          fullArgs: stringifyStructuredValue(obj.item.arguments),
        })
      }
      return
    }
    if (eventType === 'response.function_call_arguments.delta') {
      const itemId = asNonEmptyString(obj.item_id)
      const callId = asNonEmptyString(obj.call_id)
      const key = itemId ?? callId ?? `resp-item-0`
      const delta = typeof obj.delta === 'string' ? obj.delta : ''
      if (delta) {
        upsertToolDelta(acc, key, { id: callId ?? itemId, argsChunk: delta })
      }
      return
    }
    if (eventType === 'response.output_item.done') {
      if (isPlainRecord(obj.item) && obj.item.type === 'function_call') {
        const itemId = asNonEmptyString(obj.item.id)
        const callId = asNonEmptyString(obj.item.call_id)
        const key =
          (itemId && acc.toolDetailsMap.has(itemId) ? itemId : undefined) ??
          callId ??
          itemId ??
          `resp-item-${acc.toolOrder.length}`
        upsertToolDelta(acc, key, {
          id: callId ?? itemId,
          name: asNonEmptyString(obj.item.name),
          fullArgs: stringifyStructuredValue(obj.item.arguments),
        })
      }
      return
    }
    if (eventType === 'response.completed' || eventType === 'response.done') {
      if (isPlainRecord(obj.response)) {
        if (!acc.errorMessage) {
          const errText = extractErrorTextFromObj(obj.response)
          if (errText) acc.errorMessage = errText
        }
        if (acc.replyParts.length === 0) {
          consumeResponsesOutputIntoAcc(obj.response, acc)
        }
      }
      return
    }
    if (eventType === 'response.failed') {
      if (isPlainRecord(obj.response)) {
        const errText = extractErrorTextFromObj(obj.response)
        if (errText) acc.errorMessage = errText
      }
      return
    }
    if (eventType === 'content_block_start') {
      if (isPlainRecord(obj.content_block)) {
        const cb = obj.content_block
        if (cb.type === 'tool_use') {
          const idx = typeof obj.index === 'number' ? obj.index : 0
          const key = `claude-block-${idx}`
          const inputStr =
            isPlainRecord(cb.input) && Object.keys(cb.input).length > 0
              ? JSON.stringify(cb.input)
              : ''
          upsertToolDelta(acc, key, {
            id: asNonEmptyString(cb.id),
            name: asNonEmptyString(cb.name),
            fullArgs: inputStr || undefined,
          })
        }
      }
      return
    }
    if (eventType === 'content_block_delta') {
      if (isPlainRecord(obj.delta)) {
        const deltaType =
          typeof obj.delta.type === 'string' ? obj.delta.type : ''
        if (deltaType === 'text_delta' && typeof obj.delta.text === 'string') {
          acc.replyParts.push(obj.delta.text)
        } else if (
          deltaType === 'thinking_delta' &&
          typeof obj.delta.thinking === 'string'
        ) {
          acc.reasoningParts.push(obj.delta.thinking)
        } else if (
          deltaType === 'input_json_delta' &&
          typeof obj.delta.partial_json === 'string'
        ) {
          const idx = typeof obj.index === 'number' ? obj.index : 0
          upsertToolDelta(acc, `claude-block-${idx}`, {
            argsChunk: obj.delta.partial_json,
          })
        }
      }
      return
    }
    if (eventType === 'error') {
      if (
        !acc.errorMessage &&
        typeof obj.message === 'string' &&
        obj.message.trim()
      ) {
        acc.errorMessage = obj.message.trim()
      }
      return
    }
  }

  // OpenAI Chat choices
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    for (let choicePos = 0; choicePos < obj.choices.length; choicePos += 1) {
      const choice = obj.choices[choicePos]
      if (!isPlainRecord(choice)) continue
      const choiceIndex =
        typeof choice.index === 'number' ? choice.index : choicePos
      for (const msgKey of ['delta', 'message']) {
        const part = choice[msgKey]
        if (!isPlainRecord(part)) continue
        if (typeof part.content === 'string') {
          acc.replyParts.push(part.content)
        } else if (part.content != null) {
          const extracted = extractFromContentValue(part.content)
          if (extracted.text) acc.replyParts.push(extracted.text)
          for (const tc of extracted.toolCalls) {
            appendUniqueString(acc.toolCalls, tc)
          }
        }
        for (const rKey of ['reasoning_content', 'reasoning']) {
          if (typeof part[rKey] === 'string' && part[rKey]) {
            acc.reasoningParts.push(part[rKey])
          }
        }
        if (Array.isArray(part.tool_calls)) {
          for (let tcPos = 0; tcPos < part.tool_calls.length; tcPos += 1) {
            const rtc = part.tool_calls[tcPos]
            if (!isPlainRecord(rtc)) continue
            const tcIndex = typeof rtc.index === 'number' ? rtc.index : tcPos
            const key = `openai-${choiceIndex}-${tcIndex}`
            const id = asNonEmptyString(rtc.id)
            if (isPlainRecord(rtc.function)) {
              const name = asNonEmptyString(rtc.function.name)
              const argsPiece =
                typeof rtc.function.arguments === 'string'
                  ? rtc.function.arguments
                  : ''
              upsertToolDelta(acc, key, {
                id,
                name,
                argsChunk: msgKey === 'delta' ? argsPiece : undefined,
                fullArgs: msgKey === 'message' ? argsPiece : undefined,
              })
            } else {
              const name = asNonEmptyString(rtc.name)
              const argsPiece = stringifyStructuredValue(rtc.arguments)
              upsertToolDelta(acc, key, {
                id,
                name,
                argsChunk: msgKey === 'delta' ? argsPiece : undefined,
                fullArgs: msgKey === 'message' ? argsPiece : undefined,
              })
            }
          }
        }
      }
      if (typeof choice.text === 'string' && choice.text) {
        acc.replyParts.push(choice.text)
      }
    }
    return
  }

  // OpenAI Responses non-streaming object
  if ('output' in obj) {
    consumeResponsesOutputIntoAcc(obj, acc)
    return
  }
  if (typeof obj.output_text === 'string' && obj.output_text) {
    acc.replyParts.push(obj.output_text)
    return
  }

  // Claude non-streaming message
  if (Array.isArray(obj.content)) {
    const extracted = extractFromContentValue(obj.content)
    if (extracted.text) acc.replyParts.push(extracted.text)
    if (extracted.reasoning) acc.reasoningParts.push(extracted.reasoning)
    for (const tc of extracted.toolCalls) {
      appendUniqueString(acc.toolCalls, tc)
    }
    for (let i = 0; i < extracted.toolDetails.length; i += 1) {
      const detail = extracted.toolDetails[i]
      upsertToolDelta(acc, detail.id ?? `claude-msg-${i}`, {
        id: detail.id,
        name: detail.name,
        fullArgs: detail.arguments,
      })
    }
    return
  }

  // Gemini candidates
  if (Array.isArray(obj.candidates)) {
    for (const cand of obj.candidates) {
      if (!isPlainRecord(cand) || !isPlainRecord(cand.content)) continue
      const extracted = extractFromContentValue(cand.content.parts)
      if (extracted.text) acc.replyParts.push(extracted.text)
      if (extracted.reasoning) acc.reasoningParts.push(extracted.reasoning)
      for (const tc of extracted.toolCalls) {
        appendUniqueString(acc.toolCalls, tc)
      }
      for (let i = 0; i < extracted.toolDetails.length; i += 1) {
        const detail = extracted.toolDetails[i]
        upsertToolDelta(acc, detail.id ?? `gemini-${acc.toolOrder.length}`, {
          id: detail.id,
          name: detail.name,
          fullArgs: detail.arguments,
        })
      }
    }
  }
}

function extractFallbackResponseConversation(
  responseRaw: string | undefined,
  conv: ParsedContextConversation
): void {
  if (!responseRaw || !responseRaw.trim()) return
  const trimmed = responseRaw.trim()
  const acc = createResponseAccumulator()

  let parsedSingle = false
  if (trimmed.startsWith('{') && !trimmed.includes('\n')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isPlainRecord(parsed)) {
        consumeResponseJsonObject(parsed, acc)
        parsedSingle = true
      }
    } catch {
      parsedSingle = false
    }
  }

  if (!parsedSingle) {
    let parsedAnyLine = false
    for (const rawLine of trimmed.split('\n')) {
      let line = rawLine.replace(/\r$/, '').trim()
      if (!line || line.startsWith(':') || line.startsWith('event:')) {
        continue
      }
      if (line.startsWith('data:')) {
        line = line.slice('data:'.length).trim()
      }
      if (!line || line === '[DONE]' || !line.startsWith('{')) {
        continue
      }
      try {
        const parsed: unknown = JSON.parse(line)
        if (isPlainRecord(parsed)) {
          parsedAnyLine = true
          consumeResponseJsonObject(parsed, acc)
        }
      } catch {
        // Skip invalid frame line
      }
    }

    if (!parsedAnyLine && trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (isPlainRecord(parsed)) {
          consumeResponseJsonObject(parsed, acc)
        }
      } catch {
        // Ignore unparseable response
      }
    }
  }

  const reply = acc.replyParts.join('')
  const reasoning = acc.reasoningParts.join('')
  const toolDetails: ParsedContextToolDetail[] = []
  for (const key of acc.toolOrder) {
    const entry = acc.toolDetailsMap.get(key)
    if (entry && (entry.id || entry.name || entry.arguments)) {
      toolDetails.push(entry)
    }
  }

  if (reply) conv.reply = reply
  if (reasoning) conv.reasoning = reasoning
  if (acc.toolCalls.length > 0) conv.tool_calls = acc.toolCalls
  if (toolDetails.length > 0) conv.tool_details = toolDetails
  if (acc.errorMessage) conv.error_message = acc.errorMessage
}

function extractFallbackConversation(
  requestRaw?: string,
  responseRaw?: string
): ParsedContextConversation | null {
  const conv: ParsedContextConversation = {}
  extractFallbackRequestConversation(requestRaw, conv)
  extractFallbackResponseConversation(responseRaw, conv)
  return isConversationEmpty(conv) ? null : conv
}

export function toolDetailNeedsEnrichment(
  detail: ParsedContextToolDetail
): boolean {
  if (detail.arguments || detail.output) {
    return false
  }
  // Legacy tool_calls strings without inline arguments synthesize raw_label
  // without structured payload. Bare entries with neither payload nor id can
  // also be enriched from raw request/response, while structured zero-arg calls
  // carrying an explicit id (OpenAI/Claude) are treated as already complete.
  return Boolean(detail.raw_label) || !detail.id
}

function mergeToolDetailsWithFallback(
  existingDetails: ParsedContextToolDetail[] | undefined,
  fallbackDetails: ParsedContextToolDetail[] | undefined
): ParsedContextToolDetail[] | undefined {
  if (!fallbackDetails || fallbackDetails.length === 0) {
    return existingDetails
  }
  if (!existingDetails || existingDetails.length === 0) {
    return fallbackDetails
  }

  return existingDetails.map((existing, index) => {
    if (!toolDetailNeedsEnrichment(existing)) return existing

    const byId = existing.id
      ? fallbackDetails.find((fb) => fb.id === existing.id)
      : undefined
    const byName =
      !byId && existing.name
        ? (fallbackDetails.find(
            (fb, fbIdx) => fb.name === existing.name && fbIdx >= index
          ) ?? fallbackDetails.find((fb) => fb.name === existing.name))
        : undefined
    const candidate = byId ?? byName ?? fallbackDetails[index]
    if (!candidate) return existing

    const enrichedArguments = existing.arguments ?? candidate.arguments
    const enrichedOutput = existing.output ?? candidate.output
    const clearedStaleRawLabel =
      !existing.arguments &&
      !existing.output &&
      Boolean(enrichedArguments || enrichedOutput)

    return {
      ...existing,
      id: existing.id ?? candidate.id,
      name: existing.name ?? candidate.name,
      arguments: enrichedArguments,
      output: enrichedOutput,
      is_error: existing.is_error ?? candidate.is_error,
      raw_label: clearedStaleRawLabel ? undefined : existing.raw_label,
    }
  })
}

function needsTurnEnrichment(turn: ParsedContextTurn): boolean {
  if (turn.tool_details && turn.tool_details.length > 0) {
    if (turn.tool_details.some(toolDetailNeedsEnrichment)) {
      return true
    }
  } else if (turn.tool_calls && turn.tool_calls.length > 0) {
    return true
  }
  // Tool-role turns without any identifier or structured tool details (across
  // OpenAI tool_call_id, legacy function name, Claude tool_use_id, or Gemini
  // functionResponse name/details) can be enriched from raw request payloads.
  return (
    turn.role.toLowerCase() === 'tool' &&
    !turn.tool_call_id &&
    !turn.tool_name &&
    (!turn.tool_details || turn.tool_details.length === 0)
  )
}

export function conversationNeedsToolEnrichment(
  conversation: ParsedContextConversation | null
): boolean {
  if (!conversation) return false
  if (conversation.tool_details && conversation.tool_details.length > 0) {
    if (conversation.tool_details.some(toolDetailNeedsEnrichment)) {
      return true
    }
  } else if (conversation.tool_calls && conversation.tool_calls.length > 0) {
    return true
  }
  return Boolean(conversation.turns?.some(needsTurnEnrichment))
}

interface ResolvedConversationCacheEntry {
  cacheKey: string
  conversationFingerprint: string
  storedRef: ParsedContextConversation | undefined
  requestFingerprint: string
  responseFingerprint: string
  allowRawEnrichment: boolean
  estimatedBytes: number
  result: ResolvedRecordConversation
}

const MAX_RESOLVED_CONVERSATION_CACHE_ENTRIES = 8
const MAX_RESOLVED_CONVERSATION_CACHE_BYTES = 8 * 1024 * 1024
const MAX_SINGLE_CACHED_CONVERSATION_BYTES = 4 * 1024 * 1024
const resolvedConversationCache = new Map<
  string,
  ResolvedConversationCacheEntry
>()
let resolvedConversationCacheBytes = 0
let anonymousCacheCounter = 0

function fingerprintRawText(value: string | undefined): string {
  if (value === undefined) return 'u'
  const len = value.length
  if (len === 0) return '0'
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b1
  const step = len > 65_536 ? Math.floor(len / 8192) : 1
  const headEnd = Math.min(len, 1024)
  for (let i = 0; i < headEnd; i += 1) {
    const code = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193)
    h2 = Math.imul(h2 ^ code, 0x85ebca6b)
  }
  const tailStart = Math.max(headEnd, len - 1024)
  for (let i = headEnd; i < tailStart; i += step) {
    const code = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193)
    h2 = Math.imul(h2 ^ code, 0x85ebca6b)
  }
  for (let i = tailStart; i < len; i += 1) {
    const code = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193)
    h2 = Math.imul(h2 ^ code, 0x85ebca6b)
  }
  return `${len}:${h1 >>> 0}:${h2 >>> 0}`
}

function estimateToolDetailBytes(detail: ParsedContextToolDetail): number {
  return (
    ((detail.id?.length ?? 0) +
      (detail.name?.length ?? 0) +
      (detail.arguments?.length ?? 0) +
      (detail.output?.length ?? 0) +
      (detail.raw_label?.length ?? 0)) *
      2 +
    64
  )
}

function estimateParsedConversationBytes(
  conv: ParsedContextConversation | null
): number {
  if (!conv) return 64
  let bytes =
    ((conv.system?.length ?? 0) +
      (conv.reply?.length ?? 0) +
      (conv.reasoning?.length ?? 0) +
      (conv.error_message?.length ?? 0)) *
      2 +
    128
  if (conv.tool_calls) {
    for (const tc of conv.tool_calls) {
      bytes += tc.length * 2 + 16
    }
  }
  if (conv.tool_details) {
    for (const td of conv.tool_details) {
      bytes += estimateToolDetailBytes(td)
    }
  }
  if (conv.turns) {
    for (const turn of conv.turns) {
      bytes +=
        (turn.role.length +
          (turn.text?.length ?? 0) +
          (turn.reasoning?.length ?? 0) +
          (turn.tool_call_id?.length ?? 0) +
          (turn.tool_name?.length ?? 0)) *
          2 +
        96
      if (turn.tool_calls) {
        for (const tc of turn.tool_calls) {
          bytes += tc.length * 2 + 16
        }
      }
      if (turn.tool_details) {
        for (const td of turn.tool_details) {
          bytes += estimateToolDetailBytes(td)
        }
      }
    }
  }
  return bytes
}

function normalizeCacheRecordId(recordId?: number | string): string | null {
  if (recordId === undefined || recordId === null) return null
  if (typeof recordId === 'number') {
    return recordId > 0 ? `id:${recordId}` : null
  }
  const trimmed = recordId.trim()
  return trimmed.length > 0 ? `id:${trimmed}` : null
}

function deleteCacheKey(key: string): void {
  const existing = resolvedConversationCache.get(key)
  if (!existing) return
  resolvedConversationCache.delete(key)
  resolvedConversationCacheBytes = Math.max(
    0,
    resolvedConversationCacheBytes - existing.estimatedBytes
  )
}

function touchCacheEntry(
  key: string,
  entry: ResolvedConversationCacheEntry
): void {
  resolvedConversationCache.delete(key)
  resolvedConversationCache.set(key, entry)
}

function writeCacheEntry(entry: ResolvedConversationCacheEntry): void {
  deleteCacheKey(entry.cacheKey)
  if (entry.estimatedBytes > MAX_SINGLE_CACHED_CONVERSATION_BYTES) {
    return
  }
  resolvedConversationCache.set(entry.cacheKey, entry)
  resolvedConversationCacheBytes += entry.estimatedBytes
  while (
    resolvedConversationCache.size > MAX_RESOLVED_CONVERSATION_CACHE_ENTRIES ||
    resolvedConversationCacheBytes > MAX_RESOLVED_CONVERSATION_CACHE_BYTES
  ) {
    const oldestKey = resolvedConversationCache.keys().next().value
    if (oldestKey === undefined) break
    deleteCacheKey(oldestKey)
  }
}

export function clearConversationEnrichmentCache(
  recordId?: number | string
): void {
  if (recordId === undefined) {
    resolvedConversationCache.clear()
    resolvedConversationCacheBytes = 0
    return
  }
  const normalized = normalizeCacheRecordId(recordId)
  if (normalized) {
    deleteCacheKey(normalized)
    deleteCacheKey(`enrich:${normalized}`)
  }
}

function enrichStoredConversation(
  stored: ParsedContextConversation,
  requestRaw?: string,
  responseRaw?: string
): { conversation: ParsedContextConversation; enriched: boolean } {
  if (!requestRaw?.trim() && !responseRaw?.trim()) {
    return { conversation: stored, enriched: false }
  }

  if (!conversationNeedsToolEnrichment(stored)) {
    return { conversation: stored, enriched: false }
  }

  const fallback = extractFallbackConversation(requestRaw, responseRaw)
  if (!fallback) {
    return { conversation: stored, enriched: false }
  }

  let enrichedTurns = stored.turns
  if (stored.turns && fallback.turns) {
    enrichedTurns = stored.turns.map((turn, idx) => {
      const fbTurn = fallback.turns?.[idx]
      if (!fbTurn || fbTurn.role.toLowerCase() !== turn.role.toLowerCase()) {
        return turn
      }
      return {
        ...turn,
        reasoning: turn.reasoning ?? fbTurn.reasoning,
        tool_call_id: turn.tool_call_id ?? fbTurn.tool_call_id,
        tool_name: turn.tool_name ?? fbTurn.tool_name,
        is_error: turn.is_error ?? fbTurn.is_error,
        tool_details: mergeToolDetailsWithFallback(
          turn.tool_details,
          fbTurn.tool_details
        ),
      }
    })
  }

  const enrichedTopDetails = mergeToolDetailsWithFallback(
    stored.tool_details,
    fallback.tool_details
  )

  return {
    conversation: {
      ...stored,
      turns: enrichedTurns,
      tool_details: enrichedTopDetails,
    },
    enriched: true,
  }
}

export function enrichConversationWithRawPayload(
  stored: ParsedContextConversation,
  requestRaw?: string,
  responseRaw?: string,
  recordId?: number | string
): ParsedContextConversation {
  const requestFingerprint = fingerprintRawText(requestRaw)
  const responseFingerprint = fingerprintRawText(responseRaw)
  const normalizedKey = normalizeCacheRecordId(recordId)

  if (normalizedKey) {
    const key = `enrich:${normalizedKey}`
    const cached = resolvedConversationCache.get(key)
    if (
      cached &&
      cached.storedRef === stored &&
      cached.requestFingerprint === requestFingerprint &&
      cached.responseFingerprint === responseFingerprint &&
      cached.result.conversation
    ) {
      touchCacheEntry(key, cached)
      return cached.result.conversation
    }
  } else {
    for (const [key, entry] of resolvedConversationCache) {
      if (
        entry.storedRef === stored &&
        entry.requestFingerprint === requestFingerprint &&
        entry.responseFingerprint === responseFingerprint &&
        entry.result.conversation
      ) {
        touchCacheEntry(key, entry)
        return entry.result.conversation
      }
    }
  }

  const { conversation, enriched } = enrichStoredConversation(
    stored,
    requestRaw,
    responseRaw
  )
  const cacheKey = normalizedKey
    ? `enrich:${normalizedKey}`
    : `enrich:anon:${(anonymousCacheCounter += 1)}`
  const storedBytes =
    conversation === stored ? 0 : estimateParsedConversationBytes(stored)
  writeCacheEntry({
    cacheKey,
    conversationFingerprint: 's',
    storedRef: stored,
    requestFingerprint,
    responseFingerprint,
    allowRawEnrichment: true,
    estimatedBytes: estimateParsedConversationBytes(conversation) + storedBytes,
    result: {
      conversation,
      hasStoredConversation: true,
      needsToolEnrichment: conversationNeedsToolEnrichment(conversation),
      enrichedFromRaw: enriched,
    },
  })
  return conversation
}

export function resolveRecordConversation(
  conversationJson?: string,
  requestRaw?: string,
  responseRaw?: string,
  options?: ResolveRecordConversationOptions
): ResolvedRecordConversation {
  const allowRawEnrichment = options?.allowRawEnrichment ?? true
  const conversationFingerprint = fingerprintRawText(conversationJson)
  const requestFingerprint = fingerprintRawText(requestRaw)
  const responseFingerprint = fingerprintRawText(responseRaw)
  const normalizedKey = normalizeCacheRecordId(options?.recordId)

  if (normalizedKey) {
    const cached = resolvedConversationCache.get(normalizedKey)
    if (
      cached &&
      cached.storedRef === undefined &&
      cached.conversationFingerprint === conversationFingerprint &&
      cached.requestFingerprint === requestFingerprint &&
      cached.responseFingerprint === responseFingerprint &&
      cached.allowRawEnrichment === allowRawEnrichment
    ) {
      touchCacheEntry(normalizedKey, cached)
      return cached.result
    }
  } else {
    for (const [key, entry] of resolvedConversationCache) {
      if (
        entry.storedRef === undefined &&
        entry.conversationFingerprint === conversationFingerprint &&
        entry.requestFingerprint === requestFingerprint &&
        entry.responseFingerprint === responseFingerprint &&
        entry.allowRawEnrichment === allowRawEnrichment
      ) {
        touchCacheEntry(key, entry)
        return entry.result
      }
    }
  }

  const stored = parseContextConversation(conversationJson ?? '')
  const hasStoredConversation = stored !== null
  let result: ResolvedRecordConversation

  if (hasStoredConversation && stored !== null) {
    const initialNeedsEnrichment = conversationNeedsToolEnrichment(stored)
    if (allowRawEnrichment && initialNeedsEnrichment) {
      const { conversation, enriched } = enrichStoredConversation(
        stored,
        requestRaw,
        responseRaw
      )
      result = {
        conversation,
        hasStoredConversation: true,
        needsToolEnrichment: conversationNeedsToolEnrichment(conversation),
        enrichedFromRaw: enriched,
      }
    } else {
      result = {
        conversation: stored,
        hasStoredConversation: true,
        needsToolEnrichment: initialNeedsEnrichment,
        enrichedFromRaw: false,
      }
    }
  } else {
    const fallback = extractFallbackConversation(requestRaw, responseRaw)
    result = {
      conversation: fallback,
      hasStoredConversation: false,
      needsToolEnrichment: false,
      enrichedFromRaw: false,
    }
  }

  const cacheKey = normalizedKey ?? `anon:${(anonymousCacheCounter += 1)}`
  writeCacheEntry({
    cacheKey,
    conversationFingerprint,
    storedRef: undefined,
    requestFingerprint,
    responseFingerprint,
    allowRawEnrichment,
    estimatedBytes: estimateParsedConversationBytes(result.conversation),
    result,
  })
  return result
}

function summarizeSseFrame(
  rawData: string,
  isDone: boolean,
  parsedJson: Record<string, unknown> | null,
  eventName?: string
): { eventType: string; summary: string } {
  if (isDone) {
    return { eventType: 'done', summary: '[DONE]' }
  }
  if (!parsedJson) {
    const compact = rawData.replaceAll(/\s+/g, ' ').trim()
    return {
      eventType: eventName ?? 'data',
      summary: compact.length > 120 ? `${compact.slice(0, 117)}...` : compact,
    }
  }

  const explicitType =
    typeof parsedJson.type === 'string' && parsedJson.type
      ? parsedJson.type
      : undefined
  let eventType = explicitType ?? eventName ?? 'data'

  // Extract human-readable summary
  if (
    explicitType === 'response.output_text.delta' &&
    typeof parsedJson.delta === 'string'
  ) {
    return { eventType, summary: `text: ${parsedJson.delta}` }
  }
  if (
    (explicitType === 'response.reasoning_summary_text.delta' ||
      explicitType === 'response.reasoning_text.delta') &&
    typeof parsedJson.delta === 'string'
  ) {
    return { eventType, summary: `reasoning: ${parsedJson.delta}` }
  }
  if (
    explicitType === 'response.function_call_arguments.delta' &&
    typeof parsedJson.delta === 'string'
  ) {
    return { eventType, summary: `args: ${parsedJson.delta}` }
  }
  if (
    explicitType === 'content_block_delta' &&
    isPlainRecord(parsedJson.delta)
  ) {
    const delta = parsedJson.delta
    if (typeof delta.text === 'string') {
      return { eventType, summary: `text: ${delta.text}` }
    }
    if (typeof delta.thinking === 'string') {
      return { eventType, summary: `thinking: ${delta.thinking}` }
    }
    if (typeof delta.partial_json === 'string') {
      return { eventType, summary: `json: ${delta.partial_json}` }
    }
  }
  if (
    explicitType === 'content_block_start' &&
    isPlainRecord(parsedJson.content_block)
  ) {
    const cb = parsedJson.content_block
    const cbType = typeof cb.type === 'string' ? cb.type : 'block'
    const cbName = typeof cb.name === 'string' ? ` (${cb.name})` : ''
    return { eventType, summary: `${cbType}${cbName}` }
  }

  if (Array.isArray(parsedJson.choices) && parsedJson.choices.length > 0) {
    const firstChoice = parsedJson.choices[0]
    if (isPlainRecord(firstChoice)) {
      const hasDelta = isPlainRecord(firstChoice.delta)
      if (!explicitType && !eventName) {
        eventType = hasDelta ? 'chat.completion.chunk' : 'chat.completion'
      }
      let part: Record<string, unknown> | null = null
      if (isPlainRecord(firstChoice.delta)) {
        part = firstChoice.delta
      } else if (isPlainRecord(firstChoice.message)) {
        part = firstChoice.message
      }
      if (part) {
        if (typeof part.content === 'string' && part.content) {
          return { eventType, summary: `content: ${part.content}` }
        }
        if (
          typeof part.reasoning_content === 'string' &&
          part.reasoning_content
        ) {
          return { eventType, summary: `reasoning: ${part.reasoning_content}` }
        }
        if (Array.isArray(part.tool_calls) && part.tool_calls.length > 0) {
          const tc = part.tool_calls[0]
          if (isPlainRecord(tc) && isPlainRecord(tc.function)) {
            const fnName =
              typeof tc.function.name === 'string' ? tc.function.name : ''
            const fnArgs =
              typeof tc.function.arguments === 'string'
                ? tc.function.arguments
                : ''
            return { eventType, summary: `tool: ${fnName} ${fnArgs}`.trim() }
          }
        }
      }
      if (
        typeof firstChoice.finish_reason === 'string' &&
        firstChoice.finish_reason
      ) {
        return {
          eventType,
          summary: `finish_reason: ${firstChoice.finish_reason}`,
        }
      }
    }
  }

  if (Array.isArray(parsedJson.candidates)) {
    if (!explicitType && !eventName) {
      eventType = 'gemini.candidate'
    }
    const acc = createResponseAccumulator()
    consumeResponseJsonObject(parsedJson, acc)
    const text = acc.replyParts.join('') || acc.reasoningParts.join('')
    if (text) {
      return { eventType, summary: text }
    }
  }

  const errText = extractErrorTextFromObj(parsedJson)
  if (errText) {
    if (!explicitType && !eventName) eventType = 'error'
    return { eventType, summary: `error: ${errText}` }
  }

  const compactJson = JSON.stringify(parsedJson)
  return {
    eventType,
    summary:
      compactJson.length > 120
        ? `${compactJson.slice(0, 117)}...`
        : compactJson,
  }
}

function buildSseFrame(
  index: number,
  rawData: string,
  event?: string
): ParsedSseFrame {
  const trimmedData = rawData.trim()
  const isDone = trimmedData === '[DONE]'
  let parsedJson: Record<string, unknown> | null = null
  if (!isDone && trimmedData.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmedData)
      if (isPlainRecord(parsed)) {
        parsedJson = parsed
      }
    } catch {
      parsedJson = null
    }
  }
  const { eventType, summary } = summarizeSseFrame(
    trimmedData,
    isDone,
    parsedJson,
    event
  )
  return {
    index,
    event,
    rawData: trimmedData,
    isDone,
    parsedJson,
    summary,
    eventType,
  }
}

export function parseSseFrames(raw: string): ParsedSseFrame[] {
  if (!raw || !raw.trim()) return []
  const trimmed = raw.trim()

  // Single valid JSON object or array is NOT SSE or NDJSON
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed)
      return []
    } catch {
      // May be NDJSON where line 1 starts with { and last line ends with }
    }
  }

  const lines = trimmed.split('\n')
  const hasSseDirectives = lines.some((line) => {
    const cleaned = line.replace(/\r$/, '').trimStart()
    return cleaned.startsWith('data:') || cleaned.startsWith('event:')
  })

  if (hasSseDirectives) {
    const frames: ParsedSseFrame[] = []
    let currentEvent: string | undefined
    let dataLines: string[] = []

    const flushFrame = () => {
      if (dataLines.length === 0) {
        currentEvent = undefined
        return
      }
      const joined = dataLines.join('\n').trim()
      if (joined) {
        frames.push(buildSseFrame(frames.length, joined, currentEvent))
      }
      currentEvent = undefined
      dataLines = []
    }

    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '')
      const trimmedLine = line.trim()
      if (!trimmedLine) {
        flushFrame()
        continue
      }
      if (trimmedLine.startsWith(':')) {
        continue
      }
      if (trimmedLine.startsWith('event:')) {
        if (dataLines.length > 0) {
          flushFrame()
        }
        const ev = trimmedLine.slice('event:'.length).trim()
        currentEvent = ev || undefined
        continue
      }
      if (trimmedLine.startsWith('data:')) {
        const payload = trimmedLine.slice('data:'.length).trim()
        // Handle compact SSE streams that omit blank lines between JSON/[DONE] events
        if (
          dataLines.length > 0 &&
          (payload === '[DONE]' ||
            (payload.startsWith('{') &&
              dataLines.join('\n').trim().startsWith('{')))
        ) {
          const prev = dataLines.join('\n').trim()
          if (prev === '[DONE]') {
            flushFrame()
          } else {
            try {
              JSON.parse(prev)
              flushFrame()
            } catch {
              // Keep accumulating multi-line data
            }
          }
        }
        dataLines.push(payload)
      }
    }
    flushFrame()
    return frames
  }

  // Fallback: NDJSON lines (at least 1 valid JSON object line when multi-line non-single-JSON)
  const ndjsonFrames: ParsedSseFrame[] = []
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '').trim()
    if (!line || !line.startsWith('{')) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (isPlainRecord(parsed)) {
        ndjsonFrames.push(buildSseFrame(ndjsonFrames.length, line))
      }
    } catch {
      // Ignore non-JSON lines
    }
  }
  return ndjsonFrames.length > 0 ? ndjsonFrames : []
}

function pushUniqueKeyword(
  seenLower: Set<string>,
  target: string[],
  candidate: string
): void {
  const cleaned = candidate.trim()
  if (cleaned.length < 2) return
  const lower = cleaned.toLowerCase()
  if (seenLower.has(lower)) return
  seenLower.add(lower)
  target.push(cleaned)
}

const NON_KEYWORD_RISK_TAGS = new Set([
  'blacklist:conversation',
  'upstream:cyber_policy',
])

export function extractRiskKeywords(
  hits: ReadonlyArray<{ rule: string; detail?: string }>,
  riskTags?: string
): string[] {
  const seenLower = new Set<string>()
  const keywords: string[] = []

  if (riskTags) {
    for (const rawTag of riskTags.split(',')) {
      const tag = rawTag.trim()
      if (!tag || NON_KEYWORD_RISK_TAGS.has(tag)) continue
      const colonIdx = tag.lastIndexOf(':')
      if (colonIdx !== -1 && colonIdx < tag.length - 1) {
        pushUniqueKeyword(seenLower, keywords, tag.slice(colonIdx + 1))
      } else {
        pushUniqueKeyword(seenLower, keywords, tag)
      }
    }
  }

  for (const hit of hits) {
    if (hit.rule) {
      const colonIdx = hit.rule.lastIndexOf(':')
      if (colonIdx !== -1 && colonIdx < hit.rule.length - 1) {
        pushUniqueKeyword(seenLower, keywords, hit.rule.slice(colonIdx + 1))
      }
    }
    if (hit.detail) {
      const quotedPattern = /["'`]([^"'`]{2,64})["'`]/g
      let qMatch = quotedPattern.exec(hit.detail)
      while (qMatch !== null) {
        pushUniqueKeyword(seenLower, keywords, qMatch[1])
        qMatch = quotedPattern.exec(hit.detail)
      }
      const matchedKeywordPrefix =
        /(?:matched\s+keyword|keyword|matched|关键词|命中)[:：\s]+([^\s,;，；]+)/i.exec(
          hit.detail
        )
      if (matchedKeywordPrefix?.[1]) {
        pushUniqueKeyword(seenLower, keywords, matchedKeywordPrefix[1])
      }
    }
  }

  return keywords
}

function stripMarkdownNoise(text: string): string {
  let cleaned = text
  // Strip fenced code markers while preserving inner text
  cleaned = cleaned.replaceAll(/```[a-zA-Z0-9_-]*\s*/g, '')
  cleaned = cleaned.replaceAll('```', '')
  // Strip inline code backticks
  cleaned = cleaned.replaceAll(/`([^`]+)`/g, '$1')
  // Strip markdown images and links
  cleaned = cleaned.replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  cleaned = cleaned.replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  // Strip heading and blockquote prefixes
  cleaned = cleaned.replaceAll(/(^|\s)#{1,6}\s+/g, '$1')
  cleaned = cleaned.replaceAll(/(^|\s)>\s+/g, '$1')
  // Strip emphasis and strikethrough markers
  cleaned = cleaned.replaceAll(/(\*\*|__|~~|\*|_)/g, '')
  return cleaned.replaceAll(/\s+/g, ' ').trim()
}

export function formatPreviewSnippet(
  previewText: string
): FormattedPreviewParts {
  if (!previewText) {
    return { singleSnippet: '' }
  }
  const sepIndex = previewText.indexOf(' | ')
  if (sepIndex === -1) {
    return { singleSnippet: previewText }
  }
  const rawUser = previewText.slice(0, sepIndex)
  const rawReply = previewText.slice(sepIndex + 3)
  const userSnippet = stripMarkdownNoise(rawUser)
  const replySnippet = stripMarkdownNoise(rawReply)

  if (!userSnippet && !replySnippet) {
    return { singleSnippet: previewText }
  }
  return {
    userSnippet: userSnippet || undefined,
    replySnippet: replySnippet || undefined,
  }
}
