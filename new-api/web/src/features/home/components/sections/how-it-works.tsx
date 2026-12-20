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
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { DocsLink } from '@/components/docs-link'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

type QuickstartTabId = 'codex' | 'claude' | 'sdk' | 'cursor'

interface QuickstartTabConfig {
  id: QuickstartTabId
  label: string
  targetHint: string
  protocolTag: string
  snippet: string
}

const VALID_TABS = new Set<QuickstartTabId>([
  'codex',
  'claude',
  'sdk',
  'cursor',
])

export function HowItWorks() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { models } = usePricingData()
  const [activeTab, setActiveTab] = useState<QuickstartTabId>('codex')

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail as QuickstartTabId
      if (detail && VALID_TABS.has(detail)) {
        setActiveTab(detail)
      }
    }
    window.addEventListener('rainuo:select-quickstart-tab', handler)
    return () => {
      window.removeEventListener('rainuo:select-quickstart-tab', handler)
    }
  }, [])

  const origin = useMemo(() => {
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
  }, [status?.server_address])

  const flagshipModel = models[0]?.model_name || 'gpt-6.1-sol'

  const tabs = useMemo<QuickstartTabConfig[]>(
    () => [
      {
        id: 'codex',
        label: 'Codex CLI',
        targetHint: '~/.codex/config.toml · zsh / bash',
        protocolTag: 'POST /v1/responses',
        snippet: [
          `# 1. ${t('rainuo.quickstart.commentSetEnv')}`,
          `export OPENAI_BASE_URL="${origin}/v1"`,
          'export OPENAI_API_KEY="sk-rainuo-your-key"',
          '',
          `# 2. ${t('rainuo.quickstart.commentRunCodex')}`,
          `codex -m ${flagshipModel} "Audit git diff and generate unit tests"`,
        ].join('\n'),
      },
      {
        id: 'claude',
        label: 'Claude Code',
        targetHint: '~/.claude/settings.json · zsh / bash',
        protocolTag: 'POST /v1/messages',
        snippet: [
          `# 1. ${t('rainuo.quickstart.commentClaudeEnv')}`,
          `export ANTHROPIC_BASE_URL="${origin}"`,
          'export ANTHROPIC_AUTH_TOKEN="sk-rainuo-your-key"',
          '',
          `# 2. ${t('rainuo.quickstart.commentRunClaude')}`,
          'claude --model claude-sonnet-4-5',
        ].join('\n'),
      },
      {
        id: 'sdk',
        label: 'OpenAI / TS SDK',
        targetHint: 'agent.ts · Node.js / Bun / Deno',
        protocolTag: 'Responses & Chat SDK',
        snippet: [
          "import OpenAI from 'openai'",
          '',
          'const rainuo = new OpenAI({',
          `  baseURL: '${origin}/v1',`,
          '  apiKey: process.env.RAINUO_API_KEY, // sk-rainuo-...',
          '})',
          '',
          'const res = await rainuo.responses.create({',
          `  model: '${flagshipModel}',`,
          "  reasoning: { effort: 'high' },",
          "  input: 'Synthesize zero-downtime migration plan',",
          '})',
        ].join('\n'),
      },
      {
        id: 'cursor',
        label: 'Cursor / Cherry',
        targetHint: 'IDE Settings → Models → OpenAI Compatible',
        protocolTag: 'GUI Zero-Plugin Setup',
        snippet: [
          `# ${t('rainuo.quickstart.commentGuiClient')}`,
          `API Base URL   = ${origin}/v1`,
          'API Key        = sk-rainuo-your-key',
          `Default Model  = ${flagshipModel}`,
        ].join('\n'),
      },
    ],
    [origin, flagshipModel, t]
  )

  const currentTab = tabs.find((item) => item.id === activeTab) ?? tabs[0]

  const steps = [
    {
      num: '01',
      title: t('rainuo.quickstart.step1Title'),
      desc: t('rainuo.quickstart.step1Desc'),
      hint: '/keys',
      to: '/keys',
      accent: true,
    },
    {
      num: '02',
      title: t('rainuo.quickstart.step2Title'),
      desc: t('rainuo.quickstart.step2Desc'),
      hint: `${origin}/v1`,
      to: '/playground',
      accent: false,
    },
    {
      num: '03',
      title: t('rainuo.quickstart.step3Title'),
      desc: t('rainuo.quickstart.step3Desc'),
      hint: '/usage-logs',
      to: '/usage-logs',
      accent: false,
    },
  ]

  return (
    <section
      id='quickstart'
      className='border-border bg-background relative z-10 scroll-mt-20 border-b px-5 py-16 sm:px-8 lg:px-10 lg:py-20'
    >
      <div className='mb-8'>
        <div className='text-muted-foreground mb-2.5 font-mono text-[11px] tracking-[0.12em] uppercase'>
          {t('rainuo.quickstart.eyebrow')}
        </div>
        <div className='flex flex-wrap items-center gap-2.5'>
          <h2 className='font-display text-foreground text-2xl leading-[1.08] font-extrabold tracking-[-0.03em] md:text-3xl'>
            {t('rainuo.quickstart.title')}
          </h2>
          <DocsLink section='overview' />
        </div>
      </div>

      <div className='grid grid-cols-1 items-start gap-8 lg:grid-cols-12'>
        {/* Left: 3-step architectural workflow */}
        <div className='space-y-3 lg:col-span-5'>
          {steps.map((step) => (
            <div
              key={step.num}
              className='border-border bg-card border p-5 transition-colors'
            >
              <div className='flex items-start justify-between gap-3'>
                <div className='flex min-w-0 items-center gap-3'>
                  <span
                    className={cn(
                      'inline-flex size-7 shrink-0 items-center justify-center font-mono text-xs font-bold tabular-nums',
                      step.accent
                        ? 'bg-[var(--lyber-accent,#ffd700)] text-[var(--lyber-ink-on-accent,#0b0b0a)]'
                        : 'border-border bg-background text-foreground border'
                    )}
                  >
                    [{step.num}]
                  </span>
                  <h3 className='font-display text-foreground text-base font-bold tracking-tight'>
                    {step.title}
                  </h3>
                </div>
                <Link
                  to={step.to}
                  aria-label={step.title}
                  className='text-muted-foreground hover:text-foreground shrink-0 font-mono text-sm transition-colors'
                >
                  →
                </Link>
              </div>
              <p className='text-muted-foreground mt-2.5 text-xs leading-relaxed'>
                {step.desc}
              </p>
              <div className='mt-3'>
                <code className='border-border bg-muted/40 text-foreground inline-block max-w-full truncate border px-2 py-0.5 font-mono text-[11px]'>
                  {step.hint}
                </code>
              </div>
            </div>
          ))}
        </div>

        {/* Right: Obsidian SDK workbench window */}
        <div className='min-w-0 lg:col-span-7'>
          <div className='overflow-hidden border border-[#282824] bg-[#0b0b0a] text-[#f5f5f0]'>
            {/* Window bar & monospace tab strip */}
            <div className='flex flex-wrap items-center justify-between gap-2 border-b border-[#282824] bg-[#121210] px-4 pt-2.5'>
              <div className='flex min-w-0 flex-wrap items-center gap-3'>
                <div
                  className='flex shrink-0 items-center gap-1.5 pb-2.5'
                  aria-hidden='true'
                >
                  <span className='size-2 bg-[#f5f5f0]/25' />
                  <span className='size-2 bg-[#f5f5f0]/25' />
                  <span className='size-2 bg-[var(--lyber-accent,#ffd700)]' />
                </div>

                <div className='flex flex-wrap items-center gap-1'>
                  {tabs.map((tab) => {
                    const active = tab.id === currentTab.id
                    return (
                      <button
                        key={tab.id}
                        type='button'
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          'border-b-2 px-2.5 pt-1 pb-2.5 font-mono text-xs whitespace-nowrap transition-colors',
                          active
                            ? 'border-[var(--lyber-accent,#ffd700)] font-semibold text-[var(--lyber-accent,#ffd700)]'
                            : 'border-transparent text-[#f5f5f0]/60 hover:text-[#f5f5f0]'
                        )}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className='pb-2'>
                <CopyButton
                  value={currentTab.snippet}
                  variant='ghost'
                  size='sm'
                  aria-label={t('rainuo.quickstart.copySnippet')}
                  className='h-7 gap-1.5 rounded-none border border-[#282824] bg-[#0b0b0a] px-2.5 font-mono text-[11px] text-[#f5f5f0]/80 hover:border-[#ffd700]/60 hover:bg-[#1a1a16] hover:text-[#ffd700]'
                  iconClassName='size-3.5'
                >
                  <span>{t('rainuo.quickstart.copySnippet')}</span>
                </CopyButton>
              </div>
            </div>

            {/* Config path & protocol metadata bar */}
            <div className='flex flex-wrap items-center justify-between gap-2 border-b border-[#282824] bg-[#0f0f0d] px-4 py-2 font-mono text-[11px]'>
              <span className='truncate text-[#f5f5f0]/65'>
                {currentTab.targetHint}
              </span>
              <span className='shrink-0 border border-[#282824] bg-[#161613] px-1.5 py-0.5 text-[10px] text-[#ffd700]'>
                {currentTab.protocolTag}
              </span>
            </div>

            {/* Monospace snippet */}
            <div className='overflow-x-auto p-4 sm:p-5'>
              <pre className='font-mono text-xs leading-[1.7] text-[#f5f5f0] sm:text-[13px]'>
                <code>{currentTab.snippet}</code>
              </pre>
            </div>

            {/* Footer bar */}
            <div className='flex flex-wrap items-center justify-between gap-3 border-t border-[#282824] bg-[#121210] px-4 py-2.5 text-xs'>
              <span className='font-mono text-[11px] text-[#f5f5f0]/55'>
                {t('rainuo.quickstart.workbenchFooter')}
              </span>
              <Link
                to='/sign-up'
                className='shrink-0 font-mono text-[11.5px] font-semibold text-[var(--lyber-accent,#ffd700)] underline-offset-4 hover:underline'
              >
                {t('rainuo.quickstart.getKeyLink')} →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
