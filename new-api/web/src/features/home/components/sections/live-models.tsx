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
import { ArrowRight } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { DocsLink } from '@/components/docs-link'
import { Button } from '@/components/ui/button'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import type { PricingModel } from '@/features/pricing/types'
import { cn } from '@/lib/utils'

interface ShowcaseModelItem {
  modelName: string
  quotaType: number
  inputUsdPerM: number
  outputUsdPerM: number
  perCallUsd: number
  cacheDiscountPct: number | null
  protocols: string[]
}

const FALLBACK_SHOWCASE_MODELS: ShowcaseModelItem[] = [
  {
    modelName: 'gpt-6.1-sol',
    quotaType: 0,
    inputUsdPerM: 2.5,
    outputUsdPerM: 10,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1', 'Claude'],
  },
  {
    modelName: 'gpt-6.1-terra',
    quotaType: 0,
    inputUsdPerM: 2.5,
    outputUsdPerM: 10,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1', 'Claude'],
  },
  {
    modelName: 'gpt-6-astra',
    quotaType: 0,
    inputUsdPerM: 2.5,
    outputUsdPerM: 10,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1', 'Claude'],
  },
  {
    modelName: 'codex-auto-review',
    quotaType: 0,
    inputUsdPerM: 2,
    outputUsdPerM: 8,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1'],
  },
  {
    modelName: 'gpt-6-sol',
    quotaType: 0,
    inputUsdPerM: 2,
    outputUsdPerM: 8,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1', 'Gemini'],
  },
  {
    modelName: 'gpt-6-luna',
    quotaType: 0,
    inputUsdPerM: 0.8,
    outputUsdPerM: 3.2,
    perCallUsd: 0,
    cacheDiscountPct: 75,
    protocols: ['Responses', 'Chat /v1'],
  },
]

function mapEndpointProtocols(types?: string[]): string[] {
  if (!types || types.length === 0) {
    return ['Chat /v1', 'Responses']
  }
  const labels: string[] = []
  if (types.includes('openai-response')) labels.push('Responses')
  if (types.includes('openai')) labels.push('Chat /v1')
  if (types.includes('anthropic')) labels.push('Claude')
  if (types.includes('gemini')) labels.push('Gemini')
  return labels.length > 0 ? labels : ['Chat /v1']
}

function toShowcaseItem(model: PricingModel): ShowcaseModelItem {
  const inputUsdPerM = Number(((model.model_ratio || 0) * 2).toFixed(2))
  const completionRatio = model.completion_ratio || 1
  const outputUsdPerM = Number((inputUsdPerM * completionRatio).toFixed(2))
  const cacheRatio = model.cache_ratio
  const cacheDiscountPct =
    typeof cacheRatio === 'number' && cacheRatio > 0 && cacheRatio < 1
      ? Math.round((1 - cacheRatio) * 100)
      : null

  return {
    modelName: model.model_name,
    quotaType: model.quota_type,
    inputUsdPerM,
    outputUsdPerM,
    perCallUsd: Number((model.model_price || 0).toFixed(4)),
    cacheDiscountPct,
    protocols: mapEndpointProtocols(model.supported_endpoint_types),
  }
}

function formatUsdRate(val: number): string {
  if (val === 0) return '$0'
  if (val < 0.01) return `$${val.toFixed(4)}`
  return `$${val.toFixed(2)}`
}

export function LiveModels(props: { className?: string }) {
  const { t } = useTranslation()
  const { models } = usePricingData()

  const featuredModels = useMemo<ShowcaseModelItem[]>(() => {
    if (!models || models.length === 0) {
      return FALLBACK_SHOWCASE_MODELS
    }
    return models.slice(0, 6).map(toShowcaseItem)
  }, [models])

  const totalOnline = models.length > 0 ? models.length : featuredModels.length

  return (
    <section
      className={cn(
        'border-border bg-background relative z-10 border-b px-5 py-16 sm:px-8 lg:px-10 lg:py-20',
        props.className
      )}
    >
      <div className='mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end'>
        <div className='min-w-0'>
          <div className='text-muted-foreground mb-2.5 flex items-center gap-2 font-mono text-[11px] tracking-[0.12em] uppercase'>
            <span className='text-foreground font-semibold'>
              [ ROUTER MATRIX ]
            </span>
            <span>·</span>
            <span className='truncate'>{t('rainuo.models.eyebrow')}</span>
          </div>
          <div className='flex flex-wrap items-center gap-2.5'>
            <h2 className='font-display text-foreground text-2xl leading-[1.08] font-extrabold tracking-[-0.03em] md:text-3xl'>
              {t('rainuo.models.title')}
            </h2>
            <DocsLink section='models' />
          </div>
        </div>

        <Button
          variant='outline'
          size='sm'
          className='border-border bg-card hover:bg-muted h-9 shrink-0 self-start rounded-none px-4 font-mono text-xs tracking-[0.06em] uppercase md:self-auto'
          render={<Link to='/pricing' />}
        >
          <span>{t('rainuo.models.viewAll')}</span>
          <ArrowRight className='ml-1.5 size-3.5' />
        </Button>
      </div>

      {/* Framed architectural router matrix */}
      <div className='border-border bg-card overflow-hidden border'>
        {/* Window header bar */}
        <div className='border-border bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5'>
          <div className='flex items-center gap-3'>
            <div
              className='flex shrink-0 items-center gap-1.5'
              aria-hidden='true'
            >
              <span className='bg-foreground/25 size-2' />
              <span className='bg-foreground/25 size-2' />
              <span className='size-2 bg-[var(--lyber-accent,#ffd700)]' />
            </div>
            <span className='text-foreground font-mono text-[11px] font-medium tracking-[0.1em] uppercase tabular-nums'>
              {t('rainuo.hero.liveModelsBadge', { count: totalOnline })}
            </span>
          </div>
          <span className='text-muted-foreground font-mono text-[11px] tracking-[0.12em] uppercase'>
            PER-1M USD // LIVE ROUTING
          </span>
        </div>

        {/* Column headers */}
        <div className='border-border bg-muted/20 text-muted-foreground hidden grid-cols-12 border-b px-4 py-2.5 font-mono text-[11px] font-medium tracking-[0.12em] uppercase md:grid'>
          <div className='col-span-5'>{t('rainuo.home.modelsColModel')}</div>
          <div className='col-span-3'>
            {t('rainuo.home.modelsColProtocols')}
          </div>
          <div className='col-span-2 text-right'>
            {t('rainuo.home.modelsColInput')}
          </div>
          <div className='col-span-2 text-right'>
            {t('rainuo.home.modelsColOutput')}
          </div>
        </div>

        {/* Rows */}
        <div className='divide-border divide-y'>
          {featuredModels.map((item) => (
            <div
              key={item.modelName}
              className='hover:bg-muted/30 grid grid-cols-1 items-center gap-2 px-4 py-3.5 transition-colors md:grid-cols-12 md:gap-4'
            >
              <div className='flex min-w-0 items-center justify-between gap-2 md:col-span-5'>
                <div className='flex min-w-0 items-center gap-2'>
                  <code className='text-foreground truncate font-mono text-sm font-semibold'>
                    {item.modelName}
                  </code>
                  {item.cacheDiscountPct != null && (
                    <span className='text-foreground shrink-0 border border-[#ffd700]/50 bg-[#ffd700]/20 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums'>
                      {t('rainuo.models.cacheOff', {
                        pct: item.cacheDiscountPct,
                      })}
                    </span>
                  )}
                </div>
                <CopyButton
                  value={item.modelName}
                  variant='ghost'
                  size='icon'
                  aria-label={item.modelName}
                  className='text-muted-foreground hover:text-foreground size-7 shrink-0 rounded-none'
                  iconClassName='size-3.5'
                />
              </div>

              <div className='flex flex-wrap items-center gap-1.5 md:col-span-3'>
                {item.protocols.map((proto) => (
                  <span
                    key={`${item.modelName}-${proto}`}
                    className='border-border bg-background text-muted-foreground border px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap'
                  >
                    {proto}
                  </span>
                ))}
              </div>

              {item.quotaType === 1 ? (
                <div className='text-foreground font-mono text-xs font-medium tabular-nums md:col-span-4 md:text-right'>
                  <span className='text-muted-foreground mr-1.5 font-sans md:hidden'>
                    {t('rainuo.models.perCall')}
                  </span>
                  {formatUsdRate(item.perCallUsd)} / {t('per request')}
                </div>
              ) : (
                <>
                  <div className='text-foreground font-mono text-xs font-medium tabular-nums md:col-span-2 md:text-right'>
                    <span className='text-muted-foreground mr-1.5 font-sans md:hidden'>
                      {t('rainuo.models.inLabel')}
                    </span>
                    {formatUsdRate(item.inputUsdPerM)}
                  </div>
                  <div className='text-foreground font-mono text-xs font-medium tabular-nums md:col-span-2 md:text-right'>
                    <span className='text-muted-foreground mr-1.5 font-sans md:hidden'>
                      {t('rainuo.models.outLabel')}
                    </span>
                    {formatUsdRate(item.outputUsdPerM)}
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
