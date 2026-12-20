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
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ThemedToken } from 'shiki/bundle/web'

import { CopyButton } from '@/components/copy-button'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

interface HeroTerminalDemoProps {
  className?: string
  defaultModel?: string
  origin?: string
}

interface HighlightedLine {
  key: string
  tokens: ThemedToken[]
}

interface HighlightedSnapshot {
  code: string
  lines: HighlightedLine[]
}

function buildCurlSnippet(origin: string, model: string): string {
  return [
    `curl -X POST ${origin}/v1/chat/completions \\`,
    '  -H "Content-Type: application/json" \\',
    '  -H "Authorization: Bearer $RAINUO_API_KEY" \\',
    "  -d '{",
    `    "model": "${model}",`,
    '    "stream": true,',
    '    "messages": [',
    '      { "role": "user", "content": "Review git diff and summarize risks" }',
    '    ]',
    "  }'",
  ].join('\n')
}

export function HeroTerminalDemo(props: HeroTerminalDemoProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const [highlighted, setHighlighted] = useState<HighlightedSnapshot | null>(
    null
  )

  const origin = useMemo(() => {
    const propOrigin = props.origin?.trim()
    if (propOrigin) {
      return propOrigin.replace(/\/+$/, '')
    }
    const configuredServerAddress = (
      status?.server_address as string | undefined
    )?.trim()
    if (configuredServerAddress) {
      return configuredServerAddress.replace(/\/+$/, '')
    }
    if (typeof window !== 'undefined' && window.location.origin) {
      return window.location.origin
    }
    return 'https://api.rainuo.ai'
  }, [props.origin, status?.server_address])

  const flagshipModel = props.defaultModel?.trim() || 'gpt-6.1-sol'
  const curlSnippet = useMemo(
    () => buildCurlSnippet(origin, flagshipModel),
    [origin, flagshipModel]
  )

  useEffect(() => {
    let cancelled = false

    async function highlightCurl() {
      try {
        const { codeToTokens } = await import('shiki/bundle/web')
        const result = await codeToTokens(curlSnippet, {
          lang: 'bash',
          theme: 'github-dark',
        })
        if (cancelled) {
          return
        }
        let lineCounter = 0
        const lines: HighlightedLine[] = result.tokens.map((lineTokens) => {
          lineCounter += 1
          return {
            key: `line-${lineCounter}`,
            tokens: lineTokens,
          }
        })
        setHighlighted({ code: curlSnippet, lines })
      } catch {
        // Keep synchronous plain <pre><code> fallback if shiki fails to load.
      }
    }

    void highlightCurl()

    return () => {
      cancelled = true
    }
  }, [curlSnippet])

  const activeLines =
    highlighted?.code === curlSnippet ? highlighted.lines : null

  return (
    <div className={cn('w-full', props.className)}>
      <div className='overflow-hidden border border-[#282824] bg-[#0b0b0a] text-[#f5f5f0]'>
        {/* Obsidian window bar */}
        <div className='flex items-center justify-between gap-3 border-b border-[#282824] bg-[#121210] px-4 py-2.5'>
          <div className='flex min-w-0 items-center gap-3'>
            <div
              className='flex shrink-0 items-center gap-1.5'
              aria-hidden='true'
            >
              <span className='size-2 bg-[#f5f5f0]/25' />
              <span className='size-2 bg-[#f5f5f0]/25' />
              <span className='size-2 bg-[var(--lyber-accent,#ffd700)]' />
            </div>
            <div className='flex min-w-0 items-center gap-2 font-mono text-[11px]'>
              <span className='shrink-0 bg-[var(--lyber-accent,#ffd700)] px-1.5 py-0.5 text-[10px] font-bold tracking-[0.08em] text-[var(--lyber-ink-on-accent,#0b0b0a)] uppercase'>
                POST
              </span>
              <span className='truncate text-[#f5f5f0]/75'>
                {origin}/v1/chat/completions
              </span>
            </div>
          </div>

          <CopyButton
            value={curlSnippet}
            variant='ghost'
            size='sm'
            aria-label={t('rainuo.terminal.copyCurl')}
            className='h-7 gap-1.5 rounded-none border border-[#282824] bg-[#0b0b0a] px-2.5 font-mono text-[11px] text-[#f5f5f0]/80 hover:border-[#ffd700]/60 hover:bg-[#1a1a16] hover:text-[#ffd700]'
            iconClassName='size-3.5'
          >
            <span>{t('rainuo.terminal.copyCurl')}</span>
          </CopyButton>
        </div>

        {/* Highlighted cURL snippet with immediate synchronous fallback */}
        <div className='overflow-x-auto p-4 sm:p-5'>
          <pre className='shiki font-mono text-[12.5px] leading-[1.65] text-[#f5f5f0]'>
            <code>
              {activeLines
                ? activeLines.map((line) => (
                    <span key={line.key} className='block'>
                      {line.tokens.length === 0
                        ? '\n'
                        : line.tokens.map((token) => (
                            <span
                              key={`${line.key}-${token.offset}`}
                              style={
                                token.color ? { color: token.color } : undefined
                              }
                            >
                              {token.content}
                            </span>
                          ))}
                    </span>
                  ))
                : curlSnippet}
            </code>
          </pre>
        </div>

        {/* Gold-accented SSE stream telemetry readout */}
        <div className='flex flex-wrap items-center justify-between gap-2 border-t border-[#282824] bg-[#121210] px-4 py-2.5 font-mono text-[11px]'>
          <div className='flex min-w-0 items-center gap-2'>
            <span className='shrink-0 border border-[#ffd700]/45 bg-[#ffd700]/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.08em] text-[#ffd700] tabular-nums'>
              [200 OK]
            </span>
            <span className='truncate text-[#f5f5f0]/70'>
              {t('rainuo.terminal.routeLabel')}
            </span>
          </div>
          <span className='shrink-0 text-[#f5f5f0]/55'>
            SSE · /v1/responses · /v1/messages
          </span>
        </div>
      </div>
    </div>
  )
}
