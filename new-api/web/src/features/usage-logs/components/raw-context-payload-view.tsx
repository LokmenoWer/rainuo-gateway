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
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  ListTree,
  Search,
  Terminal,
  X,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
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
  formatBytes,
  getUtf8ByteLength,
  looksLikeJsonPayload,
  looksLikeSseOrNdjson,
  type ParsedSseFrame,
  parseSseFrames,
  type RawPayloadLoadState,
} from '../lib/raw-context-parser'

export interface RawContextPayloadViewProps {
  recordId?: number | string
  request?: string
  response?: string
  requestBytes?: number
  responseBytes?: number
  rawLoadState?: RawPayloadLoadState
  rawError?: string | null
  onRequestRawPayload?: () => void
  onEnsureRawPayload?: () => Promise<{
    request: string
    response: string
  } | null>
  active?: boolean
  prettyJson: boolean
  onPrettyJsonChange?: (value: boolean) => void
  compact?: boolean
}

type ResponseStreamViewMode = 'raw' | 'events'

interface PayloadCardViewState {
  scopeKey: string
  codeView: boolean
  streamMode: ResponseStreamViewMode
  eventFilter: string
}

function downloadPayloadText(content: string, filename: string): void {
  if (typeof window === 'undefined' || !content) return
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function getEventBadgeVariant(frame: ParsedSseFrame): StatusVariant {
  if (frame.isDone) return 'success'
  if (frame.eventType === 'error') return 'danger'
  if (
    frame.eventType.includes('reasoning') ||
    frame.eventType.includes('thinking')
  ) {
    return 'purple'
  }
  if (
    frame.eventType.includes('function') ||
    frame.eventType.includes('tool')
  ) {
    return 'warning'
  }
  return 'info'
}

const SseFrameItem = memo(function SseFrameItem(props: {
  frame: ParsedSseFrame
}) {
  const [open, setOpen] = useState(false)
  const formattedJson = useMemo(() => {
    if (!open) return ''
    if (!props.frame.parsedJson) return props.frame.rawData
    return JSON.stringify(props.frame.parsedJson, null, 2)
  }, [open, props.frame])

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className='bg-background/80 rounded border'>
        <CollapsibleTrigger
          render={
            <button
              type='button'
              className='hover:bg-muted/40 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors'
            />
          }
        >
          {open ? (
            <ChevronDown className='size-3.5 shrink-0' aria-hidden='true' />
          ) : (
            <ChevronRight className='size-3.5 shrink-0' aria-hidden='true' />
          )}
          <span className='text-muted-foreground shrink-0 font-mono text-[11px]'>
            #{props.frame.index + 1}
          </span>
          <StatusBadge
            label={props.frame.eventType}
            variant={getEventBadgeVariant(props.frame)}
            size='sm'
            copyable={false}
          />
          {props.frame.event && props.frame.event !== props.frame.eventType && (
            <Badge variant='outline' className='font-mono text-[10px]'>
              {props.frame.event}
            </Badge>
          )}
          <span className='text-muted-foreground min-w-0 flex-1 truncate font-mono text-[11px]'>
            {props.frame.summary}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {open ? (
            <div className='border-t p-2'>
              <pre className='bg-muted/20 max-h-64 overflow-auto rounded border p-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap sm:wrap-break-word'>
                {formattedJson}
              </pre>
            </div>
          ) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
})

const PayloadCard = memo(function PayloadCard(props: {
  scopeKey: string
  sectionKey: 'request' | 'response'
  label: string
  raw: string
  recordedBytes?: number
  prettyJson: boolean
  compact?: boolean
  allowSseEvents?: boolean
}) {
  const { t } = useTranslation()
  const [viewState, setViewState] = useState<PayloadCardViewState>({
    scopeKey: props.scopeKey,
    codeView: false,
    streamMode: 'raw',
    eventFilter: '',
  })

  const codeView =
    viewState.scopeKey === props.scopeKey ? viewState.codeView : false
  const streamMode: ResponseStreamViewMode =
    viewState.scopeKey === props.scopeKey ? viewState.streamMode : 'raw'
  const eventFilter =
    viewState.scopeKey === props.scopeKey ? viewState.eventFilter : ''

  const updateViewState = (
    updater: (prev: PayloadCardViewState) => PayloadCardViewState
  ) => {
    setViewState((prev) => {
      const base: PayloadCardViewState =
        prev.scopeKey === props.scopeKey
          ? prev
          : {
              scopeKey: props.scopeKey,
              codeView: false,
              streamMode: 'raw',
              eventFilter: '',
            }
      return updater(base)
    })
  }

  const canViewSseEvents = useMemo(
    () => (props.allowSseEvents ? looksLikeSseOrNdjson(props.raw) : false),
    [props.allowSseEvents, props.raw]
  )
  const isEventsMode = canViewSseEvents && streamMode === 'events'

  // Parse SSE frames strictly on demand when the user selects Events view.
  const sseFrames = useMemo(() => {
    if (!isEventsMode) return null
    return parseSseFrames(props.raw)
  }, [isEventsMode, props.raw])

  // Parse and pretty-format JSON at most once per (raw, prettyJson, codeView)
  // and skip JSON parsing altogether when neither pretty-formatting nor code
  // view is active (or while inspecting SSE events).
  const payloadDisplay = useMemo(() => {
    if (!props.raw || isEventsMode) {
      return { text: props.raw, isJson: false }
    }
    if (!props.prettyJson && !codeView) {
      return { text: props.raw, isJson: looksLikeJsonPayload(props.raw) }
    }
    if (!looksLikeJsonPayload(props.raw)) {
      return { text: props.raw, isJson: false }
    }
    try {
      const parsed: unknown = JSON.parse(props.raw.trim())
      return {
        text: props.prettyJson ? JSON.stringify(parsed, null, 2) : props.raw,
        isJson: true,
      }
    } catch {
      return { text: props.raw, isJson: false }
    }
  }, [props.raw, props.prettyJson, codeView, isEventsMode])

  const byteCount = useMemo(
    () => props.recordedBytes || getUtf8ByteLength(props.raw),
    [props.recordedBytes, props.raw]
  )

  const filteredFrames = useMemo(() => {
    if (!sseFrames) return []
    const needle = eventFilter.trim().toLowerCase()
    if (!needle) return sseFrames
    return sseFrames.filter((frame) => {
      return (
        frame.eventType.toLowerCase().includes(needle) ||
        (frame.event?.toLowerCase().includes(needle) ?? false) ||
        frame.summary.toLowerCase().includes(needle) ||
        frame.rawData.toLowerCase().includes(needle)
      )
    })
  }, [sseFrames, eventFilter])

  const fileExtension = payloadDisplay.isJson ? 'json' : 'txt'
  const filename = `${props.sectionKey}-payload.${fileExtension}`

  const renderBody = () => {
    if (isEventsMode) {
      return (
        <div className='space-y-2'>
          <div className='relative'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              type='text'
              value={eventFilter}
              onChange={(e) =>
                updateViewState((prev) => ({
                  ...prev,
                  eventFilter: e.target.value,
                }))
              }
              placeholder={t('Filter events...')}
              aria-label={t('Filter events...')}
              className='bg-background h-7 pr-7 pl-7 text-xs'
            />
            {eventFilter && (
              <Button
                type='button'
                variant='ghost'
                size='icon-xs'
                className='text-muted-foreground absolute top-1/2 right-1 h-5 w-5 -translate-y-1/2 p-0'
                aria-label={t('Clear')}
                onClick={() =>
                  updateViewState((prev) => ({ ...prev, eventFilter: '' }))
                }
              >
                <X className='size-3' aria-hidden='true' />
              </Button>
            )}
          </div>
          <div
            className={cn(
              'space-y-1 overflow-y-auto pr-0.5',
              props.compact ? 'max-h-72' : 'max-h-96'
            )}
          >
            {filteredFrames.length > 0 ? (
              filteredFrames.map((frame) => (
                <SseFrameItem key={`frame-${frame.index}`} frame={frame} />
              ))
            ) : (
              <div className='text-muted-foreground rounded border px-2.5 py-4 text-center text-xs'>
                {t('(Empty)')}
              </div>
            )}
          </div>
        </div>
      )
    }

    if (codeView && props.raw) {
      return (
        <CodeBlock
          code={payloadDisplay.text}
          language={payloadDisplay.isJson ? 'json' : 'plaintext'}
          collapsedLines={props.compact ? 14 : 20}
          defaultCollapsed={false}
          showLineNumbers
          showToolbar
          title={payloadDisplay.isJson ? 'json' : 'text'}
          className='my-0'
        >
          <CodeBlockCopyButton />
        </CodeBlock>
      )
    }

    return (
      <pre
        className={cn(
          'bg-background/80 min-w-0 overflow-auto rounded border p-2.5 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap sm:wrap-break-word',
          props.compact ? 'max-h-72' : 'max-h-96'
        )}
      >
        {payloadDisplay.text || t('(Empty)')}
      </pre>
    )
  }

  return (
    <div className='bg-muted/20 flex min-w-0 flex-col gap-2 rounded-md border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-xs font-semibold'>
          {props.label}{' '}
          <span className='text-muted-foreground font-mono font-normal'>
            ({formatBytes(byteCount)})
          </span>
        </span>
        <div className='flex flex-wrap items-center gap-1'>
          {canViewSseEvents && (
            <div role='group' className='inline-flex items-center gap-1'>
              <Button
                type='button'
                size='xs'
                variant={streamMode === 'raw' ? 'default' : 'outline'}
                aria-pressed={streamMode === 'raw'}
                className='h-6 gap-1 px-2 text-[11px]'
                onClick={() =>
                  updateViewState((prev) => ({ ...prev, streamMode: 'raw' }))
                }
              >
                <Terminal className='size-3' aria-hidden='true' />
                {t('Raw Stream')}
              </Button>
              <Button
                type='button'
                size='xs'
                variant={streamMode === 'events' ? 'default' : 'outline'}
                aria-pressed={streamMode === 'events'}
                className='h-6 gap-1 px-2 text-[11px]'
                onClick={() =>
                  updateViewState((prev) => ({ ...prev, streamMode: 'events' }))
                }
              >
                <ListTree className='size-3' aria-hidden='true' />
                {sseFrames !== null
                  ? t('SSE Events ({{count}})', { count: sseFrames.length })
                  : t('SSE Events')}
              </Button>
            </div>
          )}
          {props.raw && !isEventsMode && (
            <Button
              type='button'
              size='xs'
              variant={codeView ? 'default' : 'outline'}
              aria-pressed={codeView}
              className='h-6 gap-1 px-2 text-[11px]'
              onClick={() =>
                updateViewState((prev) => ({
                  ...prev,
                  codeView: !prev.codeView,
                }))
              }
            >
              <Code2 className='size-3' aria-hidden='true' />
              {t('Code View')}
            </Button>
          )}
          {props.raw && (
            <>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                className='h-6 gap-1 px-2 text-xs'
                aria-label={`${t('Download')} ${props.label}`}
                onClick={() =>
                  downloadPayloadText(
                    payloadDisplay.text || props.raw,
                    filename
                  )
                }
              >
                <Download className='size-3' aria-hidden='true' />
                {t('Download')}
              </Button>
              <CopyButton
                value={props.raw}
                variant='ghost'
                size='sm'
                className='h-6 gap-1 px-2 text-xs'
                iconClassName='size-3'
                aria-label={`${t('Copy to clipboard')} ${props.label}`}
              >
                {t('Copy')}
              </CopyButton>
            </>
          )}
        </div>
      </div>

      {renderBody()}
    </div>
  )
})

export function RawContextPayloadView(props: RawContextPayloadViewProps) {
  const { t } = useTranslation()
  const isActive = props.active ?? true
  const effectiveLoadState: RawPayloadLoadState =
    props.rawLoadState ??
    (props.request !== undefined || props.response !== undefined
      ? 'loaded'
      : 'idle')
  const scopeKey = String(props.recordId ?? 'record')
  const autoRequestedScopeRef = useRef<string | null>(null)
  const onRequestRawPayload = props.onRequestRawPayload
  const onEnsureRawPayload = props.onEnsureRawPayload

  useEffect(() => {
    if (!isActive || effectiveLoadState !== 'idle') {
      if (effectiveLoadState !== 'idle') {
        autoRequestedScopeRef.current = null
      }
      return
    }
    if (!onRequestRawPayload && !onEnsureRawPayload) return
    if (autoRequestedScopeRef.current === scopeKey) return
    autoRequestedScopeRef.current = scopeKey
    if (onRequestRawPayload) {
      onRequestRawPayload()
    } else if (onEnsureRawPayload) {
      void onEnsureRawPayload()
    }
  }, [
    effectiveLoadState,
    isActive,
    onEnsureRawPayload,
    onRequestRawPayload,
    scopeKey,
  ])

  let handleLoadOrRetry: (() => void) | undefined
  if (onRequestRawPayload) {
    handleLoadOrRetry = () => onRequestRawPayload()
  } else if (onEnsureRawPayload) {
    handleLoadOrRetry = () => {
      void onEnsureRawPayload()
    }
  }

  if (effectiveLoadState === 'loading') {
    return (
      <LoadingState
        className={props.compact ? 'min-h-[140px]' : 'min-h-[200px]'}
        message={t('Loading raw payload...')}
      />
    )
  }

  if (effectiveLoadState === 'error') {
    return (
      <ErrorState
        className={props.compact ? 'min-h-[180px]' : 'min-h-[240px]'}
        title={t('Failed to load raw payload')}
        description={props.rawError ?? undefined}
        onRetry={handleLoadOrRetry}
      />
    )
  }

  if (effectiveLoadState === 'idle') {
    const hasRecordedSizes =
      (props.requestBytes ?? 0) > 0 || (props.responseBytes ?? 0) > 0
    return (
      <div className='bg-muted/20 flex flex-col items-center justify-center gap-3 rounded-md border border-dashed px-6 py-10 text-center'>
        <div className='space-y-1'>
          <p className='text-muted-foreground text-xs'>
            {t('Raw payload has not been loaded yet.')}
          </p>
          {hasRecordedSizes && (
            <p className='text-muted-foreground font-mono text-[11px]'>
              {t('Request body')}: {formatBytes(props.requestBytes ?? 0)} ·{' '}
              {t('Response body')}: {formatBytes(props.responseBytes ?? 0)}
            </p>
          )}
        </div>
        {handleLoadOrRetry && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={handleLoadOrRetry}
          >
            {t('Load Raw Payload')}
          </Button>
        )}
      </div>
    )
  }

  const requestRaw = props.request ?? ''
  const responseRaw = props.response ?? ''

  return (
    <div className='space-y-3'>
      <PayloadCard
        scopeKey={scopeKey}
        sectionKey='request'
        label={t('Request body')}
        raw={requestRaw}
        recordedBytes={props.requestBytes}
        prettyJson={props.prettyJson}
        compact={props.compact}
      />
      <PayloadCard
        scopeKey={scopeKey}
        sectionKey='response'
        label={t('Response body')}
        raw={responseRaw}
        recordedBytes={props.responseBytes}
        prettyJson={props.prettyJson}
        compact={props.compact}
        allowSseEvents
      />
    </div>
  )
}
