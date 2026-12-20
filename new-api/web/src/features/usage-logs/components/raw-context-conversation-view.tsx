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
  measureElement as defaultMeasureElement,
  observeElementRect,
  useVirtualizer,
} from '@tanstack/react-virtual'
import {
  AlertTriangle,
  ArrowDownToLine,
  Bot,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Code2,
  FileAudio,
  FileText,
  Image as ImageIcon,
  Search,
  Sparkles,
  Terminal,
  User,
  Wrench,
  X,
} from 'lucide-react'
import {
  Fragment,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Response } from '@/components/ai-elements/response'
import { CopyButton } from '@/components/copy-button'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import {
  type CompactedMediaSegment,
  type CompactedMediaToken,
  type ContextConversationState,
  formatBytes,
  getUtf8ByteLength,
  looksLikeJsonPayload,
  normalizeToolDetails,
  parseCompactedMediaSegments,
  type ParsedContextConversation,
  type ParsedContextToolDetail,
  type ParsedContextTurn,
  type RawPayloadLoadState,
  toolDetailNeedsEnrichment,
  tryFormatStructuredJson,
} from '../lib/raw-context-parser'

export type ConversationContentMode = 'rendered' | 'plain'

export interface ConversationViewProps {
  conversation: ParsedContextConversation
  recordId?: number | string
  conversationState?: ContextConversationState
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
  compact?: boolean
  showToolbar?: boolean
  riskKeywords?: readonly string[]
  searchQuery?: string
  onSearchQueryChange?: (value: string) => void
  defaultContentMode?: ConversationContentMode
}

const LONG_MESSAGE_LINE_LIMIT = 24
const DEFAULT_VISIBLE_TURN_COUNT = 20
const LOAD_EARLIER_TURN_STEP = 20
const LARGE_STRUCTURED_BLOCK_CHARS = 512
const LARGE_STRUCTURED_BLOCK_LINES = 12
const SHORT_TOOL_RAW_LABEL_MAX_CHARS = 160
const VIRTUAL_OVERSCAN = 4
const VIRTUAL_ITEM_GAP = 8
const FALLBACK_VIEWPORT_WIDTH = 800
const FALLBACK_VIEWPORT_HEIGHT = 640
const EMPTY_TURNS: readonly ParsedContextTurn[] = []

interface KeyedToolDetail {
  key: string
  detail: ParsedContextToolDetail
}

interface KeyedSegment {
  key: string
  segment: CompactedMediaSegment
}

interface SearchMatchTarget {
  key: string
  kind: 'system' | 'turn' | 'reasoning' | 'top-tools' | 'reply' | 'error'
  turnIndex?: number
  matchCount: number
  matchedInReasoning?: boolean
  matchedToolKeys?: readonly string[]
}

interface PendingScrollTarget {
  scopeKey: string
  key: string
  align: 'start' | 'center' | 'end' | 'auto'
  nonce: number
}

interface ConversationRecordUiState {
  scopeKey: string
  visibleTurnCount: number
  sourceOverrides: Record<string, ConversationContentMode>
  expandedCards: Record<string, boolean>
  expandedTools: Record<string, boolean>
  expandedStructuredBlocks: Record<string, boolean>
  expandedTurnReasonings: Record<string, boolean>
  systemOpen: boolean
  reasoningOpen: boolean
  activeMatchIndex: number
  activeMatchQuery: string
}

type VirtualConversationItem =
  | { key: string; kind: 'system' }
  | { key: string; kind: 'fold-banner'; hiddenEarlierCount: number }
  | {
      key: string
      kind: 'turn'
      turn: ParsedContextTurn
      originalIndex: number
    }
  | { key: string; kind: 'reasoning' }
  | { key: string; kind: 'top-tools'; tools: readonly KeyedToolDetail[] }
  | { key: string; kind: 'reply' }
  | { key: string; kind: 'error' }

function createDefaultRecordUiState(
  scopeKey: string
): ConversationRecordUiState {
  return {
    scopeKey,
    visibleTurnCount: DEFAULT_VISIBLE_TURN_COUNT,
    sourceOverrides: {},
    expandedCards: {},
    expandedTools: {},
    expandedStructuredBlocks: {},
    expandedTurnReasonings: {},
    systemOpen: false,
    reasoningOpen: false,
    activeMatchIndex: -1,
    activeMatchQuery: '',
  }
}

function getTurnRoleVariant(role: string): StatusVariant {
  switch (role.toLowerCase()) {
    case 'user':
      return 'blue'
    case 'assistant':
      return 'green'
    case 'tool':
      return 'purple'
    default:
      return 'neutral'
  }
}

function getTurnRoleIcon(role: string) {
  switch (role.toLowerCase()) {
    case 'user':
      return User
    case 'assistant':
      return Bot
    case 'tool':
      return Wrench
    default:
      return Terminal
  }
}

function getMediaIcon(mime: string) {
  const lower = mime.toLowerCase()
  if (lower.startsWith('image/')) return ImageIcon
  if (lower.startsWith('audio/')) return FileAudio
  return FileText
}

function buildKeyedTools(
  ownerKey: string,
  details: readonly ParsedContextToolDetail[]
): KeyedToolDetail[] {
  return details.map((detail, index) => ({
    key: `${ownerKey}:tool:${index}`,
    detail,
  }))
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countOccurrences(haystack: string, needle: string): number {
  if (!haystack || !needle) return 0
  const lowerHaystack = haystack.toLowerCase()
  const lowerNeedle = needle.toLowerCase()
  let count = 0
  let index = lowerHaystack.indexOf(lowerNeedle)
  while (index !== -1) {
    count += 1
    index = lowerHaystack.indexOf(lowerNeedle, index + lowerNeedle.length)
  }
  return count
}

function matchesAnyKeyword(
  haystack: string | undefined,
  keywords?: readonly string[]
): boolean {
  if (!haystack || !keywords || keywords.length === 0) return false
  const lower = haystack.toLowerCase()
  return keywords.some((kw) => {
    const cleaned = kw.trim().toLowerCase()
    return cleaned.length > 0 && lower.includes(cleaned)
  })
}

function collectSingleToolDetailText(detail: ParsedContextToolDetail): string {
  return [
    detail.id,
    detail.name,
    detail.arguments,
    detail.output,
    detail.raw_label,
  ]
    .filter(Boolean)
    .join(' ')
}

function collectToolDetailText(
  details: readonly ParsedContextToolDetail[]
): string {
  return details.map(collectSingleToolDetailText).join('\n')
}

function isShortSingleLineRawLabel(rawLabel: string | undefined): boolean {
  if (!rawLabel) return false
  return (
    rawLabel.length <= SHORT_TOOL_RAW_LABEL_MAX_CHARS &&
    !rawLabel.includes('\n')
  )
}

function buildOneLinePreview(text: string, maxChars = 120): string {
  const compact = text.replaceAll(/\s+/g, ' ').trim()
  if (compact.length <= maxChars) return compact
  return `${compact.slice(0, maxChars - 3)}...`
}

function countTextLines(text: string): number {
  if (!text) return 0
  let count = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1
  }
  return count
}

function isLargeStructuredCandidate(trimmed: string): boolean {
  return (
    trimmed.length > LARGE_STRUCTURED_BLOCK_CHARS ||
    countTextLines(trimmed) > LARGE_STRUCTURED_BLOCK_LINES
  )
}

function buildConversationSearchIndex(
  conversation: ParsedContextConversation,
  query: string,
  recordScopeKey: string
): { totalMatches: number; targets: SearchMatchTarget[] } {
  const cleaned = query.trim()
  if (!cleaned) {
    return { totalMatches: 0, targets: [] }
  }

  let totalMatches = 0
  const targets: SearchMatchTarget[] = []

  if (conversation.system) {
    const count = countOccurrences(conversation.system, cleaned)
    if (count > 0) {
      totalMatches += count
      targets.push({
        key: `${recordScopeKey}:system`,
        kind: 'system',
        matchCount: count,
      })
    }
  }

  const turns = conversation.turns ?? EMPTY_TURNS
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i]
    const turnKey = `${recordScopeKey}:turn:${i}`
    let turnCount = 0
    if (turn.text) turnCount += countOccurrences(turn.text, cleaned)
    let matchedInReasoning = false
    if (turn.reasoning) {
      const rCount = countOccurrences(turn.reasoning, cleaned)
      if (rCount > 0) {
        turnCount += rCount
        matchedInReasoning = true
      }
    }
    if (turn.tool_call_id) {
      turnCount += countOccurrences(turn.tool_call_id, cleaned)
    }
    if (turn.tool_name) {
      turnCount += countOccurrences(turn.tool_name, cleaned)
    }
    const turnDetails = normalizeToolDetails(turn.tool_details, turn.tool_calls)
    const matchedToolKeys: string[] = []
    if (turnDetails.length > 0) {
      const keyed = buildKeyedTools(turnKey, turnDetails)
      for (const entry of keyed) {
        const tCount = countOccurrences(
          collectSingleToolDetailText(entry.detail),
          cleaned
        )
        if (tCount > 0) {
          turnCount += tCount
          matchedToolKeys.push(entry.key)
        }
      }
    }
    if (turnCount > 0) {
      totalMatches += turnCount
      targets.push({
        key: turnKey,
        kind: 'turn',
        turnIndex: i,
        matchCount: turnCount,
        matchedInReasoning,
        matchedToolKeys,
      })
    }
  }

  if (conversation.reasoning) {
    const count = countOccurrences(conversation.reasoning, cleaned)
    if (count > 0) {
      totalMatches += count
      targets.push({
        key: `${recordScopeKey}:reasoning`,
        kind: 'reasoning',
        matchCount: count,
      })
    }
  }

  const topDetails = normalizeToolDetails(
    conversation.tool_details,
    conversation.tool_calls
  )
  if (topDetails.length > 0) {
    const keyedTop = buildKeyedTools(`${recordScopeKey}:top`, topDetails)
    let topCount = 0
    const matchedToolKeys: string[] = []
    for (const entry of keyedTop) {
      const c = countOccurrences(
        collectSingleToolDetailText(entry.detail),
        cleaned
      )
      if (c > 0) {
        topCount += c
        matchedToolKeys.push(entry.key)
      }
    }
    if (topCount > 0) {
      totalMatches += topCount
      targets.push({
        key: `${recordScopeKey}:top-tools`,
        kind: 'top-tools',
        matchCount: topCount,
        matchedToolKeys,
      })
    }
  }

  if (conversation.reply) {
    const count = countOccurrences(conversation.reply, cleaned)
    if (count > 0) {
      totalMatches += count
      targets.push({
        key: `${recordScopeKey}:reply`,
        kind: 'reply',
        matchCount: count,
      })
    }
  }

  if (conversation.error_message) {
    const count = countOccurrences(conversation.error_message, cleaned)
    if (count > 0) {
      totalMatches += count
      targets.push({
        key: `${recordScopeKey}:error`,
        kind: 'error',
        matchCount: count,
      })
    }
  }

  return { totalMatches, targets }
}

function renderHighlightedPlainText(
  text: string,
  highlightTerms: readonly string[]
): ReactNode {
  const uniqueTerms: string[] = []
  const seen = new Set<string>()
  for (const rawTerm of highlightTerms) {
    const trimmed = rawTerm.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    uniqueTerms.push(trimmed)
  }
  if (uniqueTerms.length === 0) {
    return text
  }
  uniqueTerms.sort((a, b) => b.length - a.length)
  const regex = new RegExp(`(${uniqueTerms.map(escapeRegExp).join('|')})`, 'gi')
  const parts = text.split(regex)
  let offset = 0
  return parts.map((part) => {
    const startOffset = offset
    offset += part.length
    if (!part) return null
    const isMatch = uniqueTerms.some(
      (term) => term.toLowerCase() === part.toLowerCase()
    )
    if (isMatch) {
      return (
        <mark
          key={`hl-${startOffset}`}
          className='bg-warning/35 text-foreground rounded-xs px-0.5'
        >
          {part}
        </mark>
      )
    }
    return <Fragment key={`txt-${startOffset}`}>{part}</Fragment>
  })
}

function MediaAttachmentBadge(props: { media: CompactedMediaToken }) {
  const Icon = getMediaIcon(props.media.mime)
  return (
    <span className='border-border bg-muted/50 text-foreground inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px]'>
      <Icon
        className='text-muted-foreground size-3 shrink-0'
        aria-hidden='true'
      />
      <span className='truncate font-medium'>{props.media.mime}</span>
      <span className='text-muted-foreground shrink-0'>
        {formatBytes(props.media.bytes)}
      </span>
      <span className='text-muted-foreground/80 shrink-0'>
        #{props.media.sha256.slice(0, 8)}
      </span>
    </span>
  )
}

function LazyStructuredJsonBlock(props: {
  blockKey: string
  raw: string
  compact?: boolean
  expanded: boolean
  onToggleExpand: (blockKey: string) => void
  className?: string
}) {
  const { t } = useTranslation()
  const isLarge = isLargeStructuredCandidate(props.raw)
  const shouldParseNow = !isLarge || props.expanded

  const structured = useMemo(() => {
    if (!shouldParseNow) return null
    return tryFormatStructuredJson(props.raw)
  }, [props.raw, shouldParseNow])

  // Keep small structured JSON inline; lazy-mount large structured JSON blocks
  // so CodeBlock/CodeMirror only initializes when expanded.
  if (
    !isLarge &&
    structured?.isJson &&
    countTextLines(structured.formatted) <= LARGE_STRUCTURED_BLOCK_LINES
  ) {
    return (
      <CodeBlock
        code={structured.formatted}
        language='json'
        collapsedLines={props.compact ? 8 : 14}
        defaultCollapsed={false}
        showToolbar
        title='json'
        className='my-1'
      >
        <CodeBlockCopyButton />
      </CodeBlock>
    )
  }

  if (structured && !structured.isJson) {
    return (
      <Response
        final
        className={cn('text-xs leading-relaxed', props.className)}
      >
        {props.raw}
      </Response>
    )
  }

  const byteSize = formatBytes(getUtf8ByteLength(props.raw))
  const preview = buildOneLinePreview(props.raw)

  return (
    <div className='bg-background/80 my-1 rounded-md border'>
      <div className='flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5'>
        <button
          type='button'
          className='flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs'
          aria-expanded={props.expanded}
          onClick={() => props.onToggleExpand(props.blockKey)}
        >
          {props.expanded ? (
            <ChevronDown className='size-3.5 shrink-0' aria-hidden='true' />
          ) : (
            <ChevronRight className='size-3.5 shrink-0' aria-hidden='true' />
          )}
          <span className='shrink-0 font-semibold'>{t('Structured JSON')}</span>
          <Badge variant='outline' className='shrink-0 font-mono text-[10px]'>
            {byteSize}
          </Badge>
          {!props.expanded && (
            <span className='text-muted-foreground min-w-0 truncate font-mono text-[11px]'>
              {preview}
            </span>
          )}
        </button>
        <div className='flex shrink-0 items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='xs'
            className='text-muted-foreground h-6 px-1.5 text-[11px]'
            aria-expanded={props.expanded}
            onClick={() => props.onToggleExpand(props.blockKey)}
          >
            {props.expanded ? t('Hide details') : t('Show details')}
          </Button>
          <CopyButton
            value={props.raw}
            variant='ghost'
            size='sm'
            className='h-5 w-5 p-0'
            iconClassName='size-3'
            aria-label={`${t('Copy to clipboard')} ${t('Structured JSON')}`}
          />
        </div>
      </div>
      {props.expanded && structured?.isJson ? (
        <div className='border-t p-2'>
          <CodeBlock
            code={structured.formatted}
            language='json'
            collapsedLines={props.compact ? 8 : 14}
            defaultCollapsed={false}
            showToolbar
            title='json'
            className='my-0'
          >
            <CodeBlockCopyButton />
          </CodeBlock>
        </div>
      ) : null}
    </div>
  )
}

function ContentTextBody(props: {
  blockKey: string
  text: string
  mode: ConversationContentMode
  highlightTerms: readonly string[]
  compact?: boolean
  expanded: boolean
  onToggleExpand: () => void
  expandedStructuredBlocks: Record<string, boolean>
  onToggleStructuredBlock: (blockKey: string) => void
  className?: string
}) {
  const { t } = useTranslation()
  const lines = useMemo(() => props.text.split('\n'), [props.text])
  const isLong = lines.length > LONG_MESSAGE_LINE_LIMIT
  const hasSearchMatchInTail = useMemo(() => {
    if (!isLong || props.highlightTerms.length === 0) return false
    const tailText = lines
      .slice(LONG_MESSAGE_LINE_LIMIT)
      .join('\n')
      .toLowerCase()
    return props.highlightTerms.some((term) => {
      const cleaned = term.trim().toLowerCase()
      return cleaned.length > 0 && tailText.includes(cleaned)
    })
  }, [isLong, lines, props.highlightTerms])

  const showFull = !isLong || props.expanded || hasSearchMatchInTail
  const displayText = showFull
    ? props.text
    : lines.slice(0, LONG_MESSAGE_LINE_LIMIT).join('\n')

  const keyedSegments = useMemo<KeyedSegment[]>(() => {
    if (props.mode === 'plain') return []
    const segments = parseCompactedMediaSegments(displayText)
    return segments.map((segment, index) => ({
      key:
        segment.kind === 'media'
          ? `${props.blockKey}:seg:${index}:media:${segment.media.sha256}`
          : `${props.blockKey}:seg:${index}:text`,
      segment,
    }))
  }, [displayText, props.blockKey, props.mode])

  if (props.mode === 'plain') {
    return (
      <div className='space-y-1.5'>
        <pre
          className={cn(
            'font-mono text-xs leading-relaxed break-all whitespace-pre-wrap sm:wrap-break-word',
            props.className
          )}
        >
          {renderHighlightedPlainText(displayText, props.highlightTerms)}
        </pre>
        {isLong && !hasSearchMatchInTail && (
          <Button
            type='button'
            variant='ghost'
            size='xs'
            className='text-muted-foreground h-6 gap-1 px-1.5 text-[11px]'
            onClick={props.onToggleExpand}
          >
            {props.expanded ? t('Collapse content') : t('Show full content')}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className='space-y-2'>
      {keyedSegments.map(({ segment, key: segmentKey }) => {
        if (segment.kind === 'media') {
          return (
            <div key={segmentKey} className='py-0.5'>
              <MediaAttachmentBadge media={segment.media} />
            </div>
          )
        }
        const trimmed = segment.text.trim()
        if (!trimmed) return null
        if (looksLikeJsonPayload(trimmed)) {
          return (
            <LazyStructuredJsonBlock
              key={segmentKey}
              blockKey={segmentKey}
              raw={trimmed}
              compact={props.compact}
              expanded={Boolean(props.expandedStructuredBlocks[segmentKey])}
              onToggleExpand={props.onToggleStructuredBlock}
              className={props.className}
            />
          )
        }
        return (
          <Response
            key={segmentKey}
            final
            className={cn('text-xs leading-relaxed', props.className)}
          >
            {segment.text}
          </Response>
        )
      })}
      {isLong && !hasSearchMatchInTail && (
        <Button
          type='button'
          variant='ghost'
          size='xs'
          className='text-muted-foreground h-6 gap-1 px-1.5 text-[11px]'
          onClick={props.onToggleExpand}
        >
          {props.expanded ? t('Collapse content') : t('Show full content')}
        </Button>
      )}
    </div>
  )
}

const ToolDetailCard = memo(function ToolDetailCard(props: {
  toolKey: string
  detail: ParsedContextToolDetail
  mode: ConversationContentMode
  expanded: boolean
  onToggleExpand: (toolKey: string) => void
  highlightTerms: readonly string[]
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
}) {
  const { t } = useTranslation()
  const titleName = props.detail.name || t('Tool Calls')
  const copyValue =
    props.detail.raw_label ??
    props.detail.arguments ??
    props.detail.output ??
    titleName
  const shortInlineRawLabel = isShortSingleLineRawLabel(props.detail.raw_label)
  const showStructuredArgs =
    Boolean(props.detail.arguments) && !props.detail.raw_label
  const hasOutput = Boolean(props.detail.output)
  const hasLongRawLabel =
    Boolean(props.detail.raw_label) && !shortInlineRawLabel
  const needsEnrichment = toolDetailNeedsEnrichment(props.detail)
  const hasExpandableBody =
    showStructuredArgs || hasOutput || hasLongRawLabel || needsEnrichment

  // Format structured JSON only after the user expands this tool card.
  const formattedArgs = useMemo(() => {
    if (!props.expanded || !showStructuredArgs || !props.detail.arguments) {
      return null
    }
    return tryFormatStructuredJson(props.detail.arguments)
  }, [props.expanded, showStructuredArgs, props.detail.arguments])

  const formattedOutput = useMemo(() => {
    if (!props.expanded || !props.detail.output) {
      return null
    }
    return tryFormatStructuredJson(props.detail.output)
  }, [props.expanded, props.detail.output])

  const argsByteLabel = useMemo(() => {
    if (!showStructuredArgs || !props.detail.arguments) return null
    return formatBytes(getUtf8ByteLength(props.detail.arguments))
  }, [showStructuredArgs, props.detail.arguments])

  const outputByteLabel = useMemo(() => {
    if (!props.detail.output) return null
    return formatBytes(getUtf8ByteLength(props.detail.output))
  }, [props.detail.output])

  const handleToggle = () => {
    const nextExpanded = !props.expanded
    props.onToggleExpand(props.toolKey)
    if (
      nextExpanded &&
      needsEnrichment &&
      props.rawLoadState !== 'loaded' &&
      props.rawLoadState !== 'loading' &&
      props.onRequestRawPayload
    ) {
      props.onRequestRawPayload()
    }
  }

  return (
    <div
      data-tool-card={props.toolKey}
      className='bg-background/80 space-y-1.5 rounded-md border p-2'
    >
      <div className='flex flex-wrap items-center justify-between gap-1.5'>
        <div className='flex min-w-0 flex-1 flex-wrap items-center gap-1.5'>
          {hasExpandableBody ? (
            <button
              type='button'
              className='flex min-w-0 items-center gap-1.5 text-left'
              aria-expanded={props.expanded}
              onClick={handleToggle}
            >
              {props.expanded ? (
                <ChevronDown
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-hidden='true'
                />
              ) : (
                <ChevronRight
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-hidden='true'
                />
              )}
              <Wrench
                className='text-muted-foreground size-3.5 shrink-0'
                aria-hidden='true'
              />
              <span className='font-mono text-xs font-semibold'>
                {titleName}
              </span>
            </button>
          ) : (
            <div className='flex min-w-0 items-center gap-1.5'>
              <Wrench
                className='text-muted-foreground size-3.5 shrink-0'
                aria-hidden='true'
              />
              <span className='font-mono text-xs font-semibold'>
                {titleName}
              </span>
            </div>
          )}
          {props.detail.id && (
            <Badge variant='outline' className='font-mono text-[10px]'>
              {props.detail.id}
            </Badge>
          )}
          {props.detail.is_error && (
            <StatusBadge
              label={t('Error')}
              variant='danger'
              size='sm'
              copyable={false}
            />
          )}
          {argsByteLabel && (
            <Badge variant='secondary' className='font-mono text-[10px]'>
              {t('Parameters')} · {argsByteLabel}
            </Badge>
          )}
          {outputByteLabel && (
            <Badge variant='secondary' className='font-mono text-[10px]'>
              {t('Output')} · {outputByteLabel}
            </Badge>
          )}
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          {hasExpandableBody && (
            <Button
              type='button'
              variant='ghost'
              size='xs'
              className='text-muted-foreground h-5 px-1.5 text-[11px]'
              aria-expanded={props.expanded}
              onClick={handleToggle}
            >
              {props.expanded ? t('Hide details') : t('Show details')}
            </Button>
          )}
          <CopyButton
            value={copyValue}
            variant='ghost'
            size='sm'
            className='h-5 w-5 p-0'
            iconClassName='size-3'
            aria-label={`${t('Copy to clipboard')} ${titleName}`}
          />
        </div>
      </div>

      {shortInlineRawLabel && props.detail.raw_label && (
        <pre className='bg-muted/30 rounded border px-2 py-1 font-mono text-[11px] break-all whitespace-pre-wrap sm:wrap-break-word'>
          {renderHighlightedPlainText(
            props.detail.raw_label,
            props.highlightTerms
          )}
        </pre>
      )}

      {!props.expanded && hasLongRawLabel && props.detail.raw_label && (
        <div className='text-muted-foreground truncate font-mono text-[11px]'>
          {buildOneLinePreview(props.detail.raw_label)}
        </div>
      )}

      {props.expanded ? (
        <div className='space-y-2 border-t pt-2'>
          {hasLongRawLabel && props.detail.raw_label && (
            <pre className='bg-muted/30 rounded border px-2 py-1 font-mono text-[11px] break-all whitespace-pre-wrap sm:wrap-break-word'>
              {renderHighlightedPlainText(
                props.detail.raw_label,
                props.highlightTerms
              )}
            </pre>
          )}

          {showStructuredArgs && formattedArgs && (
            <div className='space-y-1'>
              <div className='text-muted-foreground text-[10px] font-medium uppercase'>
                {t('Parameters')}
              </div>
              {props.mode === 'rendered' && formattedArgs.isJson ? (
                <CodeBlock
                  code={formattedArgs.formatted}
                  language='json'
                  collapsedLines={10}
                  defaultCollapsed={false}
                  showToolbar={false}
                  className='my-0'
                >
                  <CodeBlockCopyButton />
                </CodeBlock>
              ) : (
                <pre className='bg-muted/30 rounded border px-2 py-1 font-mono text-[11px] break-all whitespace-pre-wrap sm:wrap-break-word'>
                  {renderHighlightedPlainText(
                    formattedArgs.formatted,
                    props.highlightTerms
                  )}
                </pre>
              )}
            </div>
          )}

          {formattedOutput && (
            <div className='space-y-1'>
              <div className='text-muted-foreground text-[10px] font-medium uppercase'>
                {t('Output')}
              </div>
              {props.mode === 'rendered' && formattedOutput.isJson ? (
                <CodeBlock
                  code={formattedOutput.formatted}
                  language='json'
                  collapsedLines={10}
                  defaultCollapsed={false}
                  showToolbar={false}
                  className='my-0'
                >
                  <CodeBlockCopyButton />
                </CodeBlock>
              ) : (
                <pre className='bg-muted/30 rounded border px-2 py-1 font-mono text-[11px] break-all whitespace-pre-wrap sm:wrap-break-word'>
                  {renderHighlightedPlainText(
                    formattedOutput.formatted,
                    props.highlightTerms
                  )}
                </pre>
              )}
            </div>
          )}

          {needsEnrichment && !showStructuredArgs && !formattedOutput && (
            <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
              {props.rawLoadState === 'loading' ? (
                <LoadingState
                  inline
                  size='sm'
                  message={t('Loading tool details...')}
                />
              ) : null}
              {props.rawLoadState === 'error' ? (
                <>
                  <span className='text-destructive text-[11px]'>
                    {props.rawError || t('Failed to load tool details')}
                  </span>
                  {props.onRequestRawPayload && (
                    <Button
                      type='button'
                      size='xs'
                      variant='outline'
                      className='h-6 px-2 text-[11px]'
                      onClick={() => props.onRequestRawPayload?.()}
                    >
                      {t('Retry')}
                    </Button>
                  )}
                </>
              ) : null}
              {props.rawLoadState === 'loaded' ? (
                <span className='text-muted-foreground text-[11px]'>
                  {t('No additional tool details available')}
                </span>
              ) : null}
              {(!props.rawLoadState || props.rawLoadState === 'idle') && (
                <>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('No additional tool details available')}
                  </span>
                  {props.onRequestRawPayload && (
                    <Button
                      type='button'
                      size='xs'
                      variant='outline'
                      className='h-6 px-2 text-[11px]'
                      onClick={() => props.onRequestRawPayload?.()}
                    >
                      {t('Load Raw Payload')}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
})

const TurnItemCard = memo(function TurnItemCard(props: {
  turn: ParsedContextTurn
  turnKey: string
  originalIndex: number
  isLatestUser: boolean
  isActiveSearchMatch: boolean
  compact?: boolean
  mode: ConversationContentMode
  onToggleMode: (cardId: string) => void
  expanded: boolean
  onToggleExpand: (cardId: string) => void
  reasoningOpen: boolean
  onToggleReasoning: (turnKey: string, open: boolean) => void
  expandedTools: Record<string, boolean>
  onToggleTool: (toolKey: string) => void
  expandedStructuredBlocks: Record<string, boolean>
  onToggleStructuredBlock: (blockKey: string) => void
  highlightTerms: readonly string[]
  riskKeywords?: readonly string[]
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
}) {
  const { t } = useTranslation()
  const RoleIcon = getTurnRoleIcon(props.turn.role)
  const mediaCount = props.turn.media_count ?? 0
  const turnToolDetails = useMemo(
    () => normalizeToolDetails(props.turn.tool_details, props.turn.tool_calls),
    [props.turn.tool_details, props.turn.tool_calls]
  )
  const keyedTurnTools = useMemo(
    () => buildKeyedTools(props.turnKey, turnToolDetails),
    [props.turnKey, turnToolDetails]
  )
  const combinedTurnText = useMemo(
    () =>
      [
        props.turn.text,
        props.turn.reasoning,
        collectToolDetailText(turnToolDetails),
      ]
        .filter(Boolean)
        .join('\n'),
    [props.turn.text, props.turn.reasoning, turnToolDetails]
  )
  const hasRiskMatch = useMemo(
    () => matchesAnyKeyword(combinedTurnText, props.riskKeywords),
    [combinedTurnText, props.riskKeywords]
  )
  const copyableText =
    props.turn.text ||
    props.turn.reasoning ||
    (turnToolDetails.length > 0 ? collectToolDetailText(turnToolDetails) : '')

  const handleToggleTurnMode = () => props.onToggleMode(props.turnKey)
  const handleToggleTurnExpand = () => props.onToggleExpand(props.turnKey)
  const handleReasoningOpenChange = (open: boolean) =>
    props.onToggleReasoning(props.turnKey, open)

  return (
    <div
      data-turn-index={props.originalIndex}
      data-latest-user={props.isLatestUser ? 'true' : undefined}
      data-search-active={props.isActiveSearchMatch ? 'true' : undefined}
      className={cn(
        'rounded-md border p-2.5 transition-colors',
        props.isLatestUser
          ? 'border-primary/50 bg-primary/5 ring-primary/20 ring-1'
          : 'bg-muted/20',
        props.isActiveSearchMatch && 'ring-warning/70 ring-2'
      )}
    >
      <div className='mb-1.5 flex flex-wrap items-center justify-between gap-1.5'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <StatusBadge
            icon={RoleIcon}
            label={props.turn.role}
            variant={getTurnRoleVariant(props.turn.role)}
            size='sm'
            copyable={false}
          />
          {props.isLatestUser && (
            <StatusBadge
              label={t('Latest User Input')}
              variant='blue'
              size='sm'
              copyable={false}
            />
          )}
          {props.turn.tool_name && (
            <Badge variant='outline' className='font-mono text-[10px]'>
              {props.turn.tool_name}
            </Badge>
          )}
          {props.turn.tool_call_id && (
            <Badge variant='outline' className='font-mono text-[10px]'>
              {props.turn.tool_call_id}
            </Badge>
          )}
          {props.turn.is_error && (
            <StatusBadge
              label={t('Error')}
              variant='danger'
              size='sm'
              copyable={false}
            />
          )}
          {mediaCount > 0 && (
            <StatusBadge
              label={t('{{count}} media stripped', {
                count: mediaCount,
              })}
              variant='info'
              size='sm'
              copyable={false}
            />
          )}
          {hasRiskMatch && (
            <StatusBadge
              label={t('Risk Match')}
              variant='danger'
              size='sm'
              copyable={false}
            />
          )}
        </div>
        <div className='flex items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='icon-xs'
            className={cn(
              'text-muted-foreground h-5 w-5 p-0',
              props.mode === 'plain' && 'bg-muted text-foreground'
            )}
            aria-label={t('Toggle message source')}
            aria-pressed={props.mode === 'plain'}
            onClick={handleToggleTurnMode}
          >
            <Code2 className='size-3' aria-hidden='true' />
          </Button>
          {copyableText ? (
            <CopyButton
              value={copyableText}
              variant='ghost'
              size='sm'
              className='h-5 w-5 p-0'
              iconClassName='size-3'
              aria-label={`${t('Copy to clipboard')} ${props.turn.role}`}
            />
          ) : null}
        </div>
      </div>

      {props.turn.reasoning ? (
        <Collapsible
          open={props.reasoningOpen}
          onOpenChange={handleReasoningOpenChange}
          className='mb-2'
        >
          <div className='bg-background/60 rounded border'>
            <div className='flex items-center justify-between gap-2 px-2.5 py-1.5'>
              <CollapsibleTrigger
                render={
                  <button
                    type='button'
                    className='flex flex-1 items-center gap-1.5 text-left text-xs font-semibold'
                  />
                }
              >
                {props.reasoningOpen ? (
                  <ChevronDown
                    className='size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                ) : (
                  <ChevronRight
                    className='size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                )}
                <span>{t('Reasoning')}</span>
              </CollapsibleTrigger>
              <span className='text-muted-foreground font-mono text-[10px]'>
                {formatBytes(getUtf8ByteLength(props.turn.reasoning))}
              </span>
            </div>
            <CollapsibleContent>
              {props.reasoningOpen ? (
                <div className='border-t p-2'>
                  <ContentTextBody
                    blockKey={`${props.turnKey}:reasoning`}
                    text={props.turn.reasoning}
                    mode={props.mode}
                    highlightTerms={props.highlightTerms}
                    compact={props.compact}
                    expanded
                    onToggleExpand={() => undefined}
                    expandedStructuredBlocks={props.expandedStructuredBlocks}
                    onToggleStructuredBlock={props.onToggleStructuredBlock}
                    className='text-muted-foreground'
                  />
                </div>
              ) : null}
            </CollapsibleContent>
          </div>
        </Collapsible>
      ) : null}

      {props.turn.text ? (
        <ContentTextBody
          blockKey={`${props.turnKey}:text`}
          text={props.turn.text}
          mode={props.mode}
          highlightTerms={props.highlightTerms}
          compact={props.compact}
          expanded={props.expanded}
          onToggleExpand={handleToggleTurnExpand}
          expandedStructuredBlocks={props.expandedStructuredBlocks}
          onToggleStructuredBlock={props.onToggleStructuredBlock}
        />
      ) : null}

      {keyedTurnTools.length > 0 ? (
        <div className='mt-2 space-y-1.5'>
          <div className='text-muted-foreground text-[11px] font-medium'>
            {t('Tool Calls')}
          </div>
          {keyedTurnTools.map(({ detail, key: detailKey }) => (
            <ToolDetailCard
              key={detailKey}
              toolKey={detailKey}
              detail={detail}
              mode={props.mode}
              expanded={Boolean(props.expandedTools[detailKey])}
              onToggleExpand={props.onToggleTool}
              highlightTerms={props.highlightTerms}
              rawLoadState={props.rawLoadState}
              rawError={props.rawError}
              onRequestRawPayload={props.onRequestRawPayload}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
})

export function ConversationView(props: ConversationViewProps) {
  const { t } = useTranslation()
  const recordScopeKey = String(props.recordId ?? 'record')

  const [contentMode, setContentMode] = useState<ConversationContentMode>(
    props.defaultContentMode ?? 'rendered'
  )
  const [recordUiState, setRecordUiState] = useState<ConversationRecordUiState>(
    () => createDefaultRecordUiState(recordScopeKey)
  )
  const [internalSearchQuery, setInternalSearchQuery] = useState('')
  const [pendingScrollTarget, setPendingScrollTarget] =
    useState<PendingScrollTarget | null>(null)
  const scrollNonceRef = useRef(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const prevRecordScopeKeyRef = useRef(recordScopeKey)
  const prevContentModeRef = useRef(contentMode)

  const currentUiState =
    recordUiState.scopeKey === recordScopeKey
      ? recordUiState
      : createDefaultRecordUiState(recordScopeKey)

  const updateRecordUiState = useCallback(
    (
      updater: (prev: ConversationRecordUiState) => ConversationRecordUiState
    ) => {
      setRecordUiState((prev) => {
        const base =
          prev.scopeKey === recordScopeKey
            ? prev
            : createDefaultRecordUiState(recordScopeKey)
        return updater(base)
      })
    },
    [recordScopeKey]
  )

  const searchQuery = props.searchQuery ?? internalSearchQuery
  const updateSearchQuery = (nextValue: string) => {
    updateRecordUiState((prev) => ({
      ...prev,
      activeMatchIndex: -1,
      activeMatchQuery: '',
    }))
    if (props.onSearchQueryChange) {
      props.onSearchQueryChange(nextValue)
    } else {
      setInternalSearchQuery(nextValue)
    }
  }

  const turns = props.conversation.turns ?? EMPTY_TURNS
  const latestUserTurnIndex = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role.toLowerCase() === 'user') {
        return i
      }
    }
    return -1
  }, [turns])

  const topToolDetails = useMemo(
    () =>
      normalizeToolDetails(
        props.conversation.tool_details,
        props.conversation.tool_calls
      ),
    [props.conversation.tool_details, props.conversation.tool_calls]
  )
  const keyedTopTools = useMemo(
    () => buildKeyedTools(`${recordScopeKey}:top`, topToolDetails),
    [recordScopeKey, topToolDetails]
  )

  const canFoldTurns = turns.length > DEFAULT_VISIBLE_TURN_COUNT
  const effectiveVisibleTurnCount = canFoldTurns
    ? Math.min(
        turns.length,
        Math.max(DEFAULT_VISIBLE_TURN_COUNT, currentUiState.visibleTurnCount)
      )
    : turns.length
  const hiddenEarlierCount = Math.max(
    0,
    turns.length - effectiveVisibleTurnCount
  )
  const visibleTurnStartIndex = hiddenEarlierCount

  const searchIndex = useMemo(
    () =>
      buildConversationSearchIndex(
        props.conversation,
        searchQuery,
        recordScopeKey
      ),
    [props.conversation, searchQuery, recordScopeKey]
  )

  const effectiveActiveMatchIndex =
    currentUiState.activeMatchQuery === searchQuery
      ? currentUiState.activeMatchIndex
      : -1

  const activeSearchTargetKey =
    effectiveActiveMatchIndex >= 0 &&
    effectiveActiveMatchIndex < searchIndex.targets.length
      ? searchIndex.targets[effectiveActiveMatchIndex].key
      : null

  const highlightTerms = useMemo(() => {
    const terms: string[] = []
    if (searchQuery.trim()) {
      terms.push(searchQuery.trim())
    }
    if (props.riskKeywords) {
      for (const kw of props.riskKeywords) {
        if (kw.trim()) terms.push(kw.trim())
      }
    }
    return terms
  }, [searchQuery, props.riskKeywords])

  const virtualItems = useMemo<VirtualConversationItem[]>(() => {
    const items: VirtualConversationItem[] = []
    if (props.conversation.system) {
      items.push({ key: `${recordScopeKey}:system`, kind: 'system' })
    }
    if (hiddenEarlierCount > 0) {
      items.push({
        key: `${recordScopeKey}:fold-banner`,
        kind: 'fold-banner',
        hiddenEarlierCount,
      })
    }
    for (let i = visibleTurnStartIndex; i < turns.length; i += 1) {
      items.push({
        key: `${recordScopeKey}:turn:${i}`,
        kind: 'turn',
        turn: turns[i],
        originalIndex: i,
      })
    }
    if (props.conversation.reasoning) {
      items.push({ key: `${recordScopeKey}:reasoning`, kind: 'reasoning' })
    }
    if (keyedTopTools.length > 0) {
      items.push({
        key: `${recordScopeKey}:top-tools`,
        kind: 'top-tools',
        tools: keyedTopTools,
      })
    }
    if (props.conversation.reply) {
      items.push({ key: `${recordScopeKey}:reply`, kind: 'reply' })
    }
    if (props.conversation.error_message) {
      items.push({ key: `${recordScopeKey}:error`, kind: 'error' })
    }
    return items
  }, [
    hiddenEarlierCount,
    keyedTopTools,
    props.conversation.error_message,
    props.conversation.reasoning,
    props.conversation.reply,
    props.conversation.system,
    recordScopeKey,
    turns,
    visibleTurnStartIndex,
  ])

  const virtualizer = useVirtualizer({
    count: virtualItems.length,
    getScrollElement: () => scrollContainerRef.current,
    getItemKey: (index) =>
      virtualItems[index]?.key ?? `${recordScopeKey}:${index}`,
    useFlushSync: false,
    estimateSize: (index) => {
      const item = virtualItems[index]
      if (!item) return 120
      switch (item.kind) {
        case 'fold-banner':
          return 48
        case 'system':
        case 'reasoning':
          return 48
        case 'top-tools':
          return 96
        case 'error':
          return 112
        case 'reply':
          return 140
        case 'turn': {
          const textLen = item.turn.text?.length ?? 0
          const toolCount =
            item.turn.tool_details?.length ?? item.turn.tool_calls?.length ?? 0
          return Math.min(
            360,
            88 + Math.min(180, Math.ceil(textLen / 120) * 20) + toolCount * 42
          )
        }
      }
    },
    overscan: VIRTUAL_OVERSCAN,
    gap: VIRTUAL_ITEM_GAP,
    initialRect: {
      width: FALLBACK_VIEWPORT_WIDTH,
      height: FALLBACK_VIEWPORT_HEIGHT,
    },
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => {
        if (rect.height > 0 || rect.width > 0) {
          cb(rect)
        } else {
          cb({
            width: FALLBACK_VIEWPORT_WIDTH,
            height: FALLBACK_VIEWPORT_HEIGHT,
          })
        }
      }),
    measureElement: (element, entry, instance) => {
      const measured = defaultMeasureElement(element, entry, instance)
      if (measured > 0) {
        return measured
      }
      const index = instance.indexFromElement(element)
      return instance.options.estimateSize(index)
    },
    scrollToFn: (offset, options, instance) => {
      const el = instance.scrollElement
      if (!el) return
      const targetTop = Math.max(0, offset + (options.adjustments ?? 0))
      if (typeof el.scrollTo === 'function' && options.behavior === 'smooth') {
        el.scrollTo({ top: targetTop, behavior: 'smooth' })
        return
      }
      el.scrollTop = targetTop
      el.dispatchEvent(new Event('scroll'))
    },
  })

  // Reset scroll position when switching to a different record; never reset
  // when toggling display mode or expanding sections within the same record.
  useEffect(() => {
    if (prevRecordScopeKeyRef.current === recordScopeKey) {
      return
    }
    prevRecordScopeKeyRef.current = recordScopeKey
    virtualizer.measure()
    virtualizer.scrollToOffset(0)
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }, [recordScopeKey, virtualizer])

  // Re-measure heights after global Rendered <-> Plain Text mode changes while
  // keeping the current scroll offset intact.
  useEffect(() => {
    if (prevContentModeRef.current === contentMode) {
      return
    }
    prevContentModeRef.current = contentMode
    virtualizer.measure()
  }, [contentMode, virtualizer])

  // Fulfill virtualizer-first scroll targets (Jump to Latest / Jump to Search Hit)
  // after any required history expansion has been rendered; drop stale targets
  // from a previous record so they never fire after recordScopeKey changes.
  useEffect(() => {
    if (!pendingScrollTarget) return
    if (pendingScrollTarget.scopeKey !== recordScopeKey) {
      setPendingScrollTarget(null)
      return
    }
    const targetIndex = virtualItems.findIndex(
      (item) => item.key === pendingScrollTarget.key
    )
    if (targetIndex === -1) return
    virtualizer.scrollToIndex(targetIndex, { align: pendingScrollTarget.align })
    setPendingScrollTarget(null)
  }, [pendingScrollTarget, recordScopeKey, virtualItems, virtualizer])

  const getEffectiveMode = (cardId: string): ConversationContentMode => {
    return currentUiState.sourceOverrides[cardId] ?? contentMode
  }

  const toggleCardMode = useCallback(
    (cardId: string) => {
      updateRecordUiState((prev) => {
        const current = prev.sourceOverrides[cardId] ?? contentMode
        const next: ConversationContentMode =
          current === 'rendered' ? 'plain' : 'rendered'
        return {
          ...prev,
          sourceOverrides: { ...prev.sourceOverrides, [cardId]: next },
        }
      })
    },
    [contentMode, updateRecordUiState]
  )

  const toggleCardExpanded = useCallback(
    (cardId: string) => {
      updateRecordUiState((prev) => ({
        ...prev,
        expandedCards: {
          ...prev.expandedCards,
          [cardId]: !prev.expandedCards[cardId],
        },
      }))
    },
    [updateRecordUiState]
  )

  const toggleToolExpanded = useCallback(
    (toolKey: string) => {
      updateRecordUiState((prev) => ({
        ...prev,
        expandedTools: {
          ...prev.expandedTools,
          [toolKey]: !prev.expandedTools[toolKey],
        },
      }))
    },
    [updateRecordUiState]
  )

  const toggleStructuredBlock = useCallback(
    (blockKey: string) => {
      updateRecordUiState((prev) => ({
        ...prev,
        expandedStructuredBlocks: {
          ...prev.expandedStructuredBlocks,
          [blockKey]: !prev.expandedStructuredBlocks[blockKey],
        },
      }))
    },
    [updateRecordUiState]
  )

  const toggleTurnReasoning = useCallback(
    (turnKey: string, open: boolean) => {
      updateRecordUiState((prev) => ({
        ...prev,
        expandedTurnReasonings: {
          ...prev.expandedTurnReasonings,
          [turnKey]: open,
        },
      }))
    },
    [updateRecordUiState]
  )

  const handleGlobalModeChange = (nextMode: ConversationContentMode) => {
    setContentMode(nextMode)
    updateRecordUiState((prev) => ({ ...prev, sourceOverrides: {} }))
  }

  const handleLoadEarlierBatch = () => {
    updateRecordUiState((prev) => ({
      ...prev,
      visibleTurnCount: Math.min(
        turns.length,
        prev.visibleTurnCount + LOAD_EARLIER_TURN_STEP
      ),
    }))
  }

  const handleShowAllTurns = () => {
    updateRecordUiState((prev) => ({
      ...prev,
      visibleTurnCount: turns.length,
    }))
  }

  const handleFoldEarlierTurns = () => {
    updateRecordUiState((prev) => ({
      ...prev,
      visibleTurnCount: DEFAULT_VISIBLE_TURN_COUNT,
    }))
  }

  const jumpToSearchTarget = (targetIndex: number) => {
    if (searchIndex.targets.length === 0) return
    const wrappedIndex =
      ((targetIndex % searchIndex.targets.length) +
        searchIndex.targets.length) %
      searchIndex.targets.length
    const target = searchIndex.targets[wrappedIndex]
    if (!target) return

    updateRecordUiState((prev) => {
      let nextVisibleTurnCount = prev.visibleTurnCount
      if (target.kind === 'turn' && target.turnIndex !== undefined) {
        const requiredVisible = turns.length - target.turnIndex
        if (requiredVisible > nextVisibleTurnCount) {
          nextVisibleTurnCount = Math.min(turns.length, requiredVisible)
        }
      }

      let nextExpandedTools = prev.expandedTools
      if (target.matchedToolKeys && target.matchedToolKeys.length > 0) {
        nextExpandedTools = { ...prev.expandedTools }
        for (const toolKey of target.matchedToolKeys) {
          nextExpandedTools[toolKey] = true
        }
      }

      let nextTurnReasonings = prev.expandedTurnReasonings
      if (target.kind === 'turn' && target.matchedInReasoning) {
        nextTurnReasonings = {
          ...prev.expandedTurnReasonings,
          [target.key]: true,
        }
      }

      return {
        ...prev,
        visibleTurnCount: nextVisibleTurnCount,
        systemOpen: target.kind === 'system' ? true : prev.systemOpen,
        reasoningOpen: target.kind === 'reasoning' ? true : prev.reasoningOpen,
        expandedTools: nextExpandedTools,
        expandedTurnReasonings: nextTurnReasonings,
        activeMatchIndex: wrappedIndex,
        activeMatchQuery: searchQuery,
      }
    })

    scrollNonceRef.current += 1
    setPendingScrollTarget({
      scopeKey: recordScopeKey,
      key: target.key,
      align: 'center',
      nonce: scrollNonceRef.current,
    })
  }

  const handleNextMatch = () => {
    if (searchIndex.targets.length === 0) return
    const nextIdx =
      effectiveActiveMatchIndex < 0 ? 0 : effectiveActiveMatchIndex + 1
    jumpToSearchTarget(nextIdx)
  }

  const handlePrevMatch = () => {
    if (searchIndex.targets.length === 0) return
    const prevIdx =
      effectiveActiveMatchIndex < 0
        ? searchIndex.targets.length - 1
        : effectiveActiveMatchIndex - 1
    jumpToSearchTarget(prevIdx)
  }

  const handleJumpToLatest = () => {
    if (virtualItems.length === 0) return
    virtualizer.scrollToIndex(virtualItems.length - 1, { align: 'end' })
  }

  const showToolbar = props.showToolbar ?? !props.compact
  const systemMode = getEffectiveMode('system')
  const reasoningMode = getEffectiveMode('reasoning')
  const replyMode = getEffectiveMode('reply')
  const errorMode = getEffectiveMode('error')

  const systemHasRisk = useMemo(
    () => matchesAnyKeyword(props.conversation.system, props.riskKeywords),
    [props.conversation.system, props.riskKeywords]
  )
  const reasoningHasRisk = useMemo(
    () => matchesAnyKeyword(props.conversation.reasoning, props.riskKeywords),
    [props.conversation.reasoning, props.riskKeywords]
  )
  const replyHasRisk = useMemo(
    () => matchesAnyKeyword(props.conversation.reply, props.riskKeywords),
    [props.conversation.reply, props.riskKeywords]
  )
  const errorHasRisk = useMemo(
    () =>
      matchesAnyKeyword(props.conversation.error_message, props.riskKeywords),
    [props.conversation.error_message, props.riskKeywords]
  )

  const virtualRows = virtualizer.getVirtualItems()
  const totalVirtualSize = virtualizer.getTotalSize()
  const foldableEarlierCount = Math.max(
    0,
    turns.length - DEFAULT_VISIBLE_TURN_COUNT
  )

  const renderVirtualItem = (item: VirtualConversationItem) => {
    const isActiveMatch = activeSearchTargetKey === item.key

    switch (item.kind) {
      case 'system': {
        const systemText = props.conversation.system ?? ''
        return (
          <Collapsible
            open={currentUiState.systemOpen}
            onOpenChange={(open) =>
              updateRecordUiState((prev) => ({ ...prev, systemOpen: open }))
            }
          >
            <div
              data-search-active={isActiveMatch ? 'true' : undefined}
              className={cn(
                'bg-muted/20 rounded-md border',
                isActiveMatch && 'ring-warning/70 ring-2'
              )}
            >
              <div className='flex items-center justify-between gap-2 px-3 py-2'>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='flex flex-1 items-center gap-1.5 text-left text-xs font-semibold'
                    />
                  }
                >
                  {currentUiState.systemOpen ? (
                    <ChevronDown
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                  ) : (
                    <ChevronRight
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                  )}
                  <span>{t('System Prompt')}</span>
                </CollapsibleTrigger>
                <div className='flex items-center gap-1.5'>
                  {systemHasRisk && (
                    <StatusBadge
                      label={t('Risk Match')}
                      variant='danger'
                      size='sm'
                      copyable={false}
                    />
                  )}
                  <Badge variant='outline' className='font-mono text-[10px]'>
                    {formatBytes(getUtf8ByteLength(systemText))}
                  </Badge>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-xs'
                    className={cn(
                      'text-muted-foreground h-6 w-6 p-0',
                      systemMode === 'plain' && 'bg-muted text-foreground'
                    )}
                    aria-label={t('Toggle message source')}
                    aria-pressed={systemMode === 'plain'}
                    onClick={() => toggleCardMode('system')}
                  >
                    <Code2 className='size-3' aria-hidden='true' />
                  </Button>
                  <CopyButton
                    value={systemText}
                    variant='ghost'
                    size='sm'
                    className='h-6 w-6 p-0'
                    iconClassName='size-3'
                    aria-label={`${t('Copy to clipboard')} ${t('System Prompt')}`}
                  />
                </div>
              </div>
              <CollapsibleContent>
                {currentUiState.systemOpen ? (
                  <div className='bg-background/80 border-t p-2.5'>
                    <ContentTextBody
                      blockKey={`${recordScopeKey}:system`}
                      text={systemText}
                      mode={systemMode}
                      highlightTerms={highlightTerms}
                      compact={props.compact}
                      expanded={Boolean(currentUiState.expandedCards['system'])}
                      onToggleExpand={() => toggleCardExpanded('system')}
                      expandedStructuredBlocks={
                        currentUiState.expandedStructuredBlocks
                      }
                      onToggleStructuredBlock={toggleStructuredBlock}
                    />
                  </div>
                ) : null}
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      }

      case 'fold-banner': {
        const nextBatchCount = Math.min(
          LOAD_EARLIER_TURN_STEP,
          item.hiddenEarlierCount
        )
        return (
          <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2 text-xs'>
            <span className='text-muted-foreground'>
              {t('{{count}} earlier messages hidden', {
                count: item.hiddenEarlierCount,
              })}
            </span>
            <div className='flex flex-wrap items-center gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='xs'
                className='h-6 gap-1 px-2 text-[11px]'
                onClick={handleLoadEarlierBatch}
              >
                <ChevronsUpDown className='size-3' aria-hidden='true' />
                {t('Load {{count}} earlier', { count: nextBatchCount })}
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                className='h-6 px-2 text-[11px]'
                onClick={handleShowAllTurns}
              >
                {t('Show all turns ({{count}})', { count: turns.length })}
              </Button>
            </div>
          </div>
        )
      }

      case 'turn':
        return (
          <TurnItemCard
            turn={item.turn}
            turnKey={item.key}
            originalIndex={item.originalIndex}
            isLatestUser={item.originalIndex === latestUserTurnIndex}
            isActiveSearchMatch={isActiveMatch}
            compact={props.compact}
            mode={getEffectiveMode(item.key)}
            onToggleMode={toggleCardMode}
            expanded={Boolean(currentUiState.expandedCards[item.key])}
            onToggleExpand={toggleCardExpanded}
            reasoningOpen={Boolean(
              currentUiState.expandedTurnReasonings[item.key]
            )}
            onToggleReasoning={toggleTurnReasoning}
            expandedTools={currentUiState.expandedTools}
            onToggleTool={toggleToolExpanded}
            expandedStructuredBlocks={currentUiState.expandedStructuredBlocks}
            onToggleStructuredBlock={toggleStructuredBlock}
            highlightTerms={highlightTerms}
            riskKeywords={props.riskKeywords}
            rawLoadState={props.rawLoadState}
            rawError={props.rawError}
            onRequestRawPayload={props.onRequestRawPayload}
          />
        )

      case 'reasoning': {
        const reasoningText = props.conversation.reasoning ?? ''
        return (
          <Collapsible
            open={currentUiState.reasoningOpen}
            onOpenChange={(open) =>
              updateRecordUiState((prev) => ({ ...prev, reasoningOpen: open }))
            }
          >
            <div
              data-search-active={isActiveMatch ? 'true' : undefined}
              className={cn(
                'bg-muted/20 rounded-md border',
                isActiveMatch && 'ring-warning/70 ring-2'
              )}
            >
              <div className='flex items-center justify-between gap-2 px-3 py-2'>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='flex flex-1 items-center gap-1.5 text-left text-xs font-semibold'
                    />
                  }
                >
                  {currentUiState.reasoningOpen ? (
                    <ChevronDown
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                  ) : (
                    <ChevronRight
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                  )}
                  <span>{t('Reasoning')}</span>
                </CollapsibleTrigger>
                <div className='flex items-center gap-1.5'>
                  {reasoningHasRisk && (
                    <StatusBadge
                      label={t('Risk Match')}
                      variant='danger'
                      size='sm'
                      copyable={false}
                    />
                  )}
                  <Badge variant='outline' className='font-mono text-[10px]'>
                    {formatBytes(getUtf8ByteLength(reasoningText))}
                  </Badge>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-xs'
                    className={cn(
                      'text-muted-foreground h-6 w-6 p-0',
                      reasoningMode === 'plain' && 'bg-muted text-foreground'
                    )}
                    aria-label={t('Toggle message source')}
                    aria-pressed={reasoningMode === 'plain'}
                    onClick={() => toggleCardMode('reasoning')}
                  >
                    <Code2 className='size-3' aria-hidden='true' />
                  </Button>
                  <CopyButton
                    value={reasoningText}
                    variant='ghost'
                    size='sm'
                    className='h-6 w-6 p-0'
                    iconClassName='size-3'
                    aria-label={`${t('Copy to clipboard')} ${t('Reasoning')}`}
                  />
                </div>
              </div>
              <CollapsibleContent>
                {currentUiState.reasoningOpen ? (
                  <div className='bg-background/80 border-t p-2.5'>
                    <ContentTextBody
                      blockKey={`${recordScopeKey}:reasoning`}
                      text={reasoningText}
                      mode={reasoningMode}
                      highlightTerms={highlightTerms}
                      compact={props.compact}
                      expanded={Boolean(
                        currentUiState.expandedCards['reasoning']
                      )}
                      onToggleExpand={() => toggleCardExpanded('reasoning')}
                      expandedStructuredBlocks={
                        currentUiState.expandedStructuredBlocks
                      }
                      onToggleStructuredBlock={toggleStructuredBlock}
                      className='text-muted-foreground'
                    />
                  </div>
                ) : null}
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      }

      case 'top-tools':
        return (
          <div
            data-search-active={isActiveMatch ? 'true' : undefined}
            className={cn(
              'bg-muted/20 space-y-1.5 rounded-md border p-2.5',
              isActiveMatch && 'ring-warning/70 ring-2'
            )}
          >
            <div className='text-xs font-semibold'>{t('Tool Calls')}</div>
            {item.tools.map(({ detail, key: detailKey }) => (
              <ToolDetailCard
                key={detailKey}
                toolKey={detailKey}
                detail={detail}
                mode={contentMode}
                expanded={Boolean(currentUiState.expandedTools[detailKey])}
                onToggleExpand={toggleToolExpanded}
                highlightTerms={highlightTerms}
                rawLoadState={props.rawLoadState}
                rawError={props.rawError}
                onRequestRawPayload={props.onRequestRawPayload}
              />
            ))}
          </div>
        )

      case 'reply': {
        const replyText = props.conversation.reply ?? ''
        return (
          <div
            data-search-active={isActiveMatch ? 'true' : undefined}
            className={cn(
              'bg-muted/20 rounded-md border p-2.5',
              isActiveMatch && 'ring-warning/70 ring-2'
            )}
          >
            <div className='mb-1.5 flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-1.5'>
                <StatusBadge
                  icon={Bot}
                  label={t('Assistant Reply')}
                  variant='green'
                  size='sm'
                  copyable={false}
                />
                {replyHasRisk && (
                  <StatusBadge
                    label={t('Risk Match')}
                    variant='danger'
                    size='sm'
                    copyable={false}
                  />
                )}
              </div>
              <div className='flex items-center gap-1'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-xs'
                  className={cn(
                    'text-muted-foreground h-5 w-5 p-0',
                    replyMode === 'plain' && 'bg-muted text-foreground'
                  )}
                  aria-label={t('Toggle message source')}
                  aria-pressed={replyMode === 'plain'}
                  onClick={() => toggleCardMode('reply')}
                >
                  <Code2 className='size-3' aria-hidden='true' />
                </Button>
                <CopyButton
                  value={replyText}
                  variant='ghost'
                  size='sm'
                  className='h-5 w-5 p-0'
                  iconClassName='size-3'
                  aria-label={`${t('Copy to clipboard')} ${t('Assistant Reply')}`}
                />
              </div>
            </div>
            <ContentTextBody
              blockKey={`${recordScopeKey}:reply`}
              text={replyText}
              mode={replyMode}
              highlightTerms={highlightTerms}
              compact={props.compact}
              expanded={Boolean(currentUiState.expandedCards['reply'])}
              onToggleExpand={() => toggleCardExpanded('reply')}
              expandedStructuredBlocks={currentUiState.expandedStructuredBlocks}
              onToggleStructuredBlock={toggleStructuredBlock}
            />
          </div>
        )
      }

      case 'error': {
        const errorText = props.conversation.error_message ?? ''
        const errorBlockKey = `${recordScopeKey}:error:json`
        return (
          <div
            data-search-active={isActiveMatch ? 'true' : undefined}
            className={cn(
              'border-destructive/30 bg-destructive/8 rounded-md border p-2.5',
              isActiveMatch && 'ring-warning/70 ring-2'
            )}
          >
            <div className='mb-1.5 flex flex-wrap items-center justify-between gap-2'>
              <div className='text-destructive flex items-center gap-1.5 text-xs font-semibold'>
                <AlertTriangle className='size-3.5' aria-hidden='true' />
                <span>{t('Error Message')}</span>
                {errorHasRisk && (
                  <StatusBadge
                    label={t('Risk Match')}
                    variant='danger'
                    size='sm'
                    copyable={false}
                  />
                )}
              </div>
              <div className='flex items-center gap-1'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-xs'
                  className={cn(
                    'text-muted-foreground h-5 w-5 p-0',
                    errorMode === 'plain' && 'bg-muted text-foreground'
                  )}
                  aria-label={t('Toggle message source')}
                  aria-pressed={errorMode === 'plain'}
                  onClick={() => toggleCardMode('error')}
                >
                  <Code2 className='size-3' aria-hidden='true' />
                </Button>
                <CopyButton
                  value={errorText}
                  variant='ghost'
                  size='sm'
                  className='h-5 w-5 p-0'
                  iconClassName='size-3'
                  aria-label={`${t('Copy to clipboard')} ${t('Error Message')}`}
                />
              </div>
            </div>
            {errorMode === 'rendered' && looksLikeJsonPayload(errorText) ? (
              <LazyStructuredJsonBlock
                blockKey={errorBlockKey}
                raw={errorText.trim()}
                compact={props.compact}
                expanded={Boolean(
                  currentUiState.expandedStructuredBlocks[errorBlockKey]
                )}
                onToggleExpand={toggleStructuredBlock}
                className='text-destructive'
              />
            ) : (
              <ContentTextBody
                blockKey={`${recordScopeKey}:error`}
                text={errorText}
                mode={errorMode}
                highlightTerms={highlightTerms}
                compact={props.compact}
                expanded={Boolean(currentUiState.expandedCards['error'])}
                onToggleExpand={() => toggleCardExpanded('error')}
                expandedStructuredBlocks={
                  currentUiState.expandedStructuredBlocks
                }
                onToggleStructuredBlock={toggleStructuredBlock}
                className='text-destructive'
              />
            )}
          </div>
        )
      }
    }
  }

  return (
    <div
      data-conversation-state={props.conversationState}
      className={cn('space-y-3', props.compact && 'space-y-2')}
    >
      {showToolbar && (
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div
            role='group'
            aria-label={t('Content Render Mode')}
            className='inline-flex items-center gap-1'
          >
            <Button
              type='button'
              size='xs'
              variant={contentMode === 'rendered' ? 'default' : 'outline'}
              aria-pressed={contentMode === 'rendered'}
              className='h-7 gap-1 px-2 text-xs'
              onClick={() => handleGlobalModeChange('rendered')}
            >
              <Sparkles className='size-3' aria-hidden='true' />
              {t('Rendered')}
            </Button>
            <Button
              type='button'
              size='xs'
              variant={contentMode === 'plain' ? 'default' : 'outline'}
              aria-pressed={contentMode === 'plain'}
              className='h-7 gap-1 px-2 text-xs'
              onClick={() => handleGlobalModeChange('plain')}
            >
              <Code2 className='size-3' aria-hidden='true' />
              {t('Plain Text')}
            </Button>
          </div>

          {!props.compact && (
            <div className='flex flex-1 flex-wrap items-center justify-end gap-1.5'>
              <div className='relative min-w-44 flex-1 sm:max-w-64'>
                <Search
                  className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2'
                  aria-hidden='true'
                />
                <Input
                  type='text'
                  value={searchQuery}
                  onChange={(e) => updateSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchIndex.targets.length > 0) {
                      e.preventDefault()
                      if (e.shiftKey) {
                        handlePrevMatch()
                      } else {
                        handleNextMatch()
                      }
                    }
                  }}
                  placeholder={t('Search in conversation...')}
                  aria-label={t('Search in conversation')}
                  className='h-7 pr-7 pl-7 text-xs'
                />
                {searchQuery && (
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-xs'
                    className='text-muted-foreground absolute top-1/2 right-1 h-5 w-5 -translate-y-1/2 p-0'
                    aria-label={t('Clear')}
                    onClick={() => updateSearchQuery('')}
                  >
                    <X className='size-3' aria-hidden='true' />
                  </Button>
                )}
              </div>
              {searchQuery.trim() && (
                <div className='inline-flex items-center gap-1'>
                  <Badge variant='secondary' className='font-mono text-[11px]'>
                    {t('{{count}} matches', {
                      count: searchIndex.totalMatches,
                    })}
                  </Badge>
                  {searchIndex.targets.length > 0 && (
                    <>
                      <Button
                        type='button'
                        variant='outline'
                        size='icon-xs'
                        className='h-7 w-7 p-0'
                        aria-label={t('Previous match')}
                        onClick={handlePrevMatch}
                      >
                        <ChevronUp className='size-3.5' aria-hidden='true' />
                      </Button>
                      <Button
                        type='button'
                        variant='outline'
                        size='icon-xs'
                        className='h-7 w-7 p-0'
                        aria-label={t('Next match')}
                        onClick={handleNextMatch}
                      >
                        <ChevronDown className='size-3.5' aria-hidden='true' />
                      </Button>
                    </>
                  )}
                </div>
              )}
              {canFoldTurns && (
                <Button
                  type='button'
                  variant='outline'
                  size='xs'
                  className='h-7 gap-1 text-xs'
                  onClick={
                    hiddenEarlierCount > 0
                      ? handleShowAllTurns
                      : handleFoldEarlierTurns
                  }
                >
                  {hiddenEarlierCount > 0 ? (
                    <>
                      <ChevronsUpDown className='size-3' aria-hidden='true' />
                      {t('Show all turns ({{count}})', { count: turns.length })}
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp className='size-3' aria-hidden='true' />
                      {t('Fold earlier turns ({{count}})', {
                        count: foldableEarlierCount,
                      })}
                    </>
                  )}
                </Button>
              )}
              {(turns.length > 0 || props.conversation.reply) && (
                <Button
                  type='button'
                  variant='outline'
                  size='xs'
                  className='h-7 gap-1 text-xs'
                  onClick={handleJumpToLatest}
                >
                  <ArrowDownToLine className='size-3' aria-hidden='true' />
                  {t('Jump to Latest')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {virtualItems.length > 0 ? (
        <div
          ref={scrollContainerRef}
          data-conversation-scroll-container='true'
          className={cn(
            'min-h-0 overflow-y-auto overscroll-auto pr-0.5',
            props.compact ? 'max-h-96' : 'max-h-[min(65vh,720px)]'
          )}
        >
          <div
            style={{
              height: `${totalVirtualSize}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualRows.map((virtualRow) => {
              const item = virtualItems[virtualRow.index]
              if (!item) return null
              return (
                <div
                  key={item.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {renderVirtualItem(item)}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}
