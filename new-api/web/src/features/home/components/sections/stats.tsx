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
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

interface CounterProps {
  end: number
  suffix?: string
  prefix?: string
  duration?: number
  decimals?: number
  locale?: string
}

function Counter(props: CounterProps) {
  const duration = props.duration ?? 1400
  const decimals = props.decimals ?? 0
  const prefix = props.prefix ?? ''
  const suffix = props.suffix ?? ''
  const ref = useRef<HTMLSpanElement>(null)
  const startedRef = useRef(false)

  const formatValue = useCallback(
    (v: number) =>
      decimals > 0
        ? v.toFixed(decimals)
        : formatNumber(Math.round(v), props.locale),
    [decimals, props.locale]
  )

  const animate = useCallback(() => {
    const el = ref.current
    if (!el) return
    const start = performance.now()
    const step = (now: number) => {
      const progress = Math.min((now - start) / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      el.textContent = `${prefix}${formatValue(eased * props.end)}${suffix}`
      if (progress < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, [props.end, duration, prefix, suffix, formatValue])

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (mq.matches) {
      el.textContent = `${prefix}${formatValue(props.end)}${suffix}`
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !startedRef.current) {
          startedRef.current = true
          animate()
          observer.unobserve(el)
        }
      },
      { threshold: 0.4 }
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [animate, props.end, prefix, suffix, formatValue])

  return (
    <span ref={ref} className='tabular-nums'>
      {prefix}
      {formatValue(props.end)}
      {suffix}
    </span>
  )
}

interface StatsProps {
  className?: string
}

interface StatItem {
  id: string
  index: string
  prefix?: string
  end: number
  suffix: string
  decimals?: number
  title: string
  desc: string
  accent?: boolean
}

export function Stats(props: StatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const stats: StatItem[] = [
    {
      id: 'protocols',
      index: '[01]',
      end: 4,
      suffix: '',
      title: t('rainuo.stats.s1Title'),
      desc: t('rainuo.auth.pillar1Desc'),
      accent: true,
    },
    {
      id: 'overhead',
      index: '[02]',
      prefix: '<',
      end: 45,
      suffix: 'ms',
      title: t('rainuo.stats.s2Title'),
      desc: t('rainuo.stats.s2Desc'),
    },
    {
      id: 'availability',
      index: '[03]',
      end: 99.95,
      decimals: 2,
      suffix: '%',
      title: t('rainuo.stats.s3Title'),
      desc: t('rainuo.stats.s3Desc'),
    },
    {
      id: 'cache',
      index: '[04]',
      end: 75,
      suffix: '%',
      title: t('rainuo.stats.s4Title'),
      desc: t('rainuo.stats.s4Desc'),
    },
  ]

  return (
    <section
      className={cn(
        'border-border bg-background relative z-10 border-b',
        props.className
      )}
    >
      <div className='divide-border grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4'>
        {stats.map((s) => (
          <div
            key={s.id}
            className={cn(
              'border-border flex flex-col justify-between gap-4 px-5 py-7 sm:px-7 sm:odd:border-r lg:border-r lg:last:border-r-0 sm:[&:nth-child(-n+2)]:border-b lg:[&:nth-child(-n+2)]:border-b-0',
              s.accent
                ? 'bg-[var(--lyber-accent,#ffd700)] text-[var(--lyber-ink-on-accent,#0b0b0a)]'
                : 'bg-card text-foreground'
            )}
          >
            <div className='flex items-center justify-between gap-2 font-mono text-[11px] tracking-[0.12em] uppercase'>
              <span
                className={cn(
                  'font-semibold tabular-nums',
                  s.accent ? 'text-[#0b0b0a]/75' : 'text-muted-foreground'
                )}
              >
                {s.index}
              </span>
              <span
                className={cn(
                  'truncate text-right',
                  s.accent ? 'text-[#0b0b0a]/85' : 'text-muted-foreground'
                )}
              >
                {s.title}
              </span>
            </div>

            <div className='font-display text-4xl leading-[1.03] font-extrabold tracking-[-0.035em] tabular-nums sm:text-5xl'>
              <Counter
                prefix={s.prefix}
                end={s.end}
                suffix={s.suffix}
                decimals={s.decimals}
                locale={locale}
              />
            </div>

            <p
              className={cn(
                'font-mono text-[11px] leading-relaxed',
                s.accent ? 'text-[#0b0b0a]/80' : 'text-muted-foreground'
              )}
            >
              {s.desc}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}
