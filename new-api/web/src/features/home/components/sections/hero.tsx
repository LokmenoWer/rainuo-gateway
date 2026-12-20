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
import { ArrowRight, BookOpen } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { useStatus } from '@/hooks/use-status'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { cn } from '@/lib/utils'

import { HeroTerminalDemo } from '../hero-terminal-demo'
import { LyberHalftoneArt } from '../lyber-halftone-art'

interface HeroProps {
  className?: string
  isAuthenticated?: boolean
}

const PROTOCOL_ENDPOINTS = [
  'POST /v1/responses',
  'POST /v1/chat/completions',
  'POST /v1/messages',
  'POST /v1beta/models',
]

export function Hero(props: HeroProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { models } = usePricingData()

  const modules = parseHeaderNavModulesFromStatus(
    status as Record<string, unknown> | null
  )
  const configuredDocsUrl = (status?.docs_link as string | undefined)?.trim()
  const docsHref = configuredDocsUrl || '/docs'
  const liveModelCount = models.length > 0 ? models.length : 6
  const flagshipModel = models[0]?.model_name || 'gpt-6.1-sol'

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

  const baseUrl = `${origin}/v1`

  const renderDocsLink = () => {
    if (modules.docs === false) {
      return null
    }
    if (docsHref.startsWith('http')) {
      return (
        <Button
          variant='ghost'
          size='lg'
          className='text-foreground hover:bg-muted h-10 rounded-none border border-transparent px-3.5 font-mono text-xs tracking-[0.06em] uppercase'
          render={
            <a href={docsHref} target='_blank' rel='noopener noreferrer' />
          }
        >
          <BookOpen className='mr-1.5 size-3.5' />
          <span>{t('rainuo.hero.ctaDocs')}</span>
        </Button>
      )
    }
    const [toPath, hash] = docsHref.split('#', 2)
    return (
      <Button
        variant='ghost'
        size='lg'
        className='text-foreground hover:bg-muted h-10 rounded-none border border-transparent px-3.5 font-mono text-xs tracking-[0.06em] uppercase'
        render={<Link to={toPath || '/docs'} hash={hash} />}
      >
        <BookOpen className='mr-1.5 size-3.5' />
        <span>{t('rainuo.hero.ctaDocs')}</span>
      </Button>
    )
  }

  return (
    <section
      className={cn(
        'border-border bg-background relative z-10 border-b',
        props.className
      )}
    >
      {/* Top architectural status ticker strip */}
      <div className='border-border bg-card/60 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 sm:px-8 lg:px-10'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <span
            aria-hidden='true'
            className='size-2 shrink-0 bg-[var(--lyber-accent,#ffd700)]'
          />
          <span className='text-muted-foreground truncate font-mono text-[11px] tracking-[0.12em] uppercase'>
            {t('rainuo.hero.eyebrow')}
          </span>
        </div>

        <div className='flex shrink-0 items-center gap-3 font-mono text-[11px] tracking-[0.1em] uppercase'>
          <Link
            to='/pricing'
            className='border-border bg-background text-foreground hover:border-foreground/40 inline-flex items-center gap-1.5 border px-2 py-0.5 tabular-nums transition-colors'
          >
            <span
              aria-hidden='true'
              className='size-1.5 bg-[var(--lyber-accent,#ffd700)]'
            />
            <span>
              {t('rainuo.hero.liveModelsBadge', { count: liveModelCount })}
            </span>
          </Link>
          <span className='text-muted-foreground hidden sm:inline'>
            OPENAI · RESPONSES · CLAUDE · GEMINI
          </span>
        </div>
      </div>

      {/* Asymmetric 12-column architectural grid */}
      <div className='divide-border grid grid-cols-1 divide-y lg:grid-cols-12 lg:divide-x lg:divide-y-0'>
        {/* Left Column */}
        <div className='relative flex min-w-0 flex-col justify-between overflow-hidden px-5 py-10 sm:px-8 sm:py-12 lg:col-span-7 lg:px-10 lg:py-14'>
          <LyberHalftoneArt
            variant='hero'
            className='text-foreground/20 dark:text-foreground/15 absolute -top-2 -right-2 h-40 w-64'
          />

          <div className='relative z-10'>
            <h1 className='font-display text-foreground text-4xl leading-[1.03] font-extrabold tracking-[-0.035em] sm:text-5xl lg:text-[3.65rem]'>
              <span className='block'>{t('rainuo.hero.titleLine1')}</span>
              <span
                data-lyber-flag='true'
                className='mt-2 inline-block bg-[var(--lyber-flag-bg,#0b0b0a)] px-2.5 py-0.5 text-[var(--lyber-flag-fg,#ffd700)]'
              >
                {t('rainuo.hero.titleLine2')}
              </span>
            </h1>

            <p className='text-muted-foreground mt-5 max-w-xl text-[15px] leading-relaxed sm:text-base'>
              {t('rainuo.hero.clientDesc')}
            </p>

            {/* Primary & Secondary CTAs */}
            <div className='mt-7 flex flex-wrap items-center gap-3'>
              {props.isAuthenticated ? (
                <Button
                  className='h-10 rounded-none border border-transparent bg-[var(--lyber-accent,#ffd700)] px-5 font-mono text-xs font-semibold tracking-[0.08em] text-[var(--lyber-ink-on-accent,#0b0b0a)] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                  render={<Link to='/dashboard' />}
                >
                  <span>{t('rainuo.hero.ctaConsole')}</span>
                  <ArrowRight className='ml-1.5 size-3.5' />
                </Button>
              ) : (
                <Button
                  className='h-10 rounded-none border border-transparent bg-[var(--lyber-accent,#ffd700)] px-5 font-mono text-xs font-semibold tracking-[0.08em] text-[var(--lyber-ink-on-accent,#0b0b0a)] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                  render={<Link to='/sign-up' />}
                >
                  <span>{t('rainuo.hero.ctaSignUp')}</span>
                  <ArrowRight className='ml-1.5 size-3.5' />
                </Button>
              )}

              <Button
                variant='outline'
                className='border-border bg-background text-foreground hover:bg-muted h-10 rounded-none px-5 font-mono text-xs font-medium tracking-[0.08em] uppercase'
                render={<Link to='/pricing' />}
              >
                <span>{t('rainuo.hero.ctaPricing')}</span>
              </Button>

              {renderDocsLink()}
            </div>
          </div>

          {/* Monospace BASE_URL & Protocol Matrix */}
          <div className='border-border relative z-10 mt-9 border-t pt-5'>
            <div className='border-border bg-card flex items-center justify-between gap-2 border px-3.5 py-2'>
              <div className='flex min-w-0 items-center gap-2.5 font-mono text-xs'>
                <span className='text-muted-foreground shrink-0 text-[11px] tracking-[0.12em] uppercase'>
                  [ {t('rainuo.hero.baseUrlLabel')} ]
                </span>
                <code className='text-foreground truncate font-medium'>
                  {baseUrl}
                </code>
              </div>
              <CopyButton
                value={baseUrl}
                variant='ghost'
                size='sm'
                aria-label={t('rainuo.hero.copyBaseUrl')}
                className='text-muted-foreground hover:text-foreground h-7 rounded-none px-2 font-mono text-[11px]'
                iconClassName='size-3.5'
              />
            </div>

            <div className='mt-3 grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-2'>
              {PROTOCOL_ENDPOINTS.map((endpoint) => (
                <div
                  key={endpoint}
                  className='border-border bg-muted/30 text-muted-foreground flex items-center gap-2 border px-2.5 py-1.5'
                >
                  <span
                    aria-hidden='true'
                    className='size-1.5 shrink-0 bg-[var(--lyber-accent,#ffd700)]'
                  />
                  <span className='truncate'>{endpoint}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Obsidian Developer cURL Window */}
        <div className='bg-muted/20 flex min-w-0 flex-col justify-center px-5 py-10 sm:px-8 lg:col-span-5 lg:px-8 lg:py-12'>
          <HeroTerminalDemo origin={origin} defaultModel={flagshipModel} />
        </div>
      </div>
    </section>
  )
}
