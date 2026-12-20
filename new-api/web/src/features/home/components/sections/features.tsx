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
  Cpu,
  Layers,
  Lock,
  Network,
  ReceiptText,
  ShieldCheck,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { cn } from '@/lib/utils'

interface FeaturesProps {
  className?: string
}

export function Features(props: FeaturesProps) {
  const { t } = useTranslation()

  const items = [
    {
      id: 'failover',
      num: '01',
      tag: 'ROUTING // FAILOVER',
      title: t('rainuo.features.b1Title'),
      desc: t('rainuo.about.card1Desc'),
      icon: <Network className='size-4' />,
      accent: true,
    },
    {
      id: 'fidelity',
      num: '02',
      tag: 'FIDELITY // CACHE',
      title: t('rainuo.features.b2Title'),
      desc: t('rainuo.features.b2Desc'),
      icon: <Cpu className='size-4' />,
      accent: false,
    },
    {
      id: 'guardrails',
      num: '03',
      tag: `GUARDRAILS // ${t('rainuo.features.b3BadgeRight')}`,
      title: t('rainuo.features.b3Title'),
      desc: t('rainuo.features.b3Desc'),
      icon: <ShieldCheck className='size-4' />,
      accent: false,
    },
    {
      id: 'protocols',
      num: '04',
      tag: 'PROTOCOLS // UNIFIED',
      title: t('rainuo.features.b4Title'),
      desc: t('rainuo.features.b4Desc'),
      icon: <Layers className='size-4' />,
      accent: false,
    },
    {
      id: 'privacy',
      num: '05',
      tag: 'PRIVACY // ZERO-LOG',
      title: t('rainuo.features.p1Title'),
      desc: t('rainuo.features.p1Desc'),
      icon: <Lock className='size-4' />,
      accent: false,
    },
    {
      id: 'ledger',
      num: '06',
      tag: 'LEDGER // $0.000001',
      title: t('rainuo.features.p4Title'),
      desc: t('rainuo.features.p4Desc'),
      icon: <ReceiptText className='size-4' />,
      accent: false,
    },
  ]

  return (
    <section
      className={cn(
        'border-border bg-background relative z-10 border-b px-5 py-16 sm:px-8 lg:px-10 lg:py-20',
        props.className
      )}
    >
      <div className='mb-8'>
        <div className='text-muted-foreground mb-2.5 font-mono text-[11px] tracking-[0.12em] uppercase'>
          {t('rainuo.features.eyebrow')}
        </div>
        <div className='flex flex-wrap items-center gap-2.5'>
          <h2 className='font-display text-foreground text-2xl leading-[1.08] font-extrabold tracking-[-0.03em] md:text-3xl'>
            {t('rainuo.features.titleLine1')} {t('rainuo.features.titleLine2')}
          </h2>
          <DocsLink section='overview' />
        </div>
      </div>

      {/* Outer architectural window frame */}
      <div className='border-border bg-card overflow-hidden border'>
        <div className='border-border bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
          <div
            className='flex shrink-0 items-center gap-1.5'
            aria-hidden='true'
          >
            <span className='bg-foreground/25 size-2' />
            <span className='bg-foreground/25 size-2' />
            <span className='size-2 bg-[var(--lyber-accent,#ffd700)]' />
          </div>
          <span className='text-muted-foreground font-mono text-[11px] tracking-[0.12em] uppercase tabular-nums'>
            01 — 06 // ARCHITECTURE
          </span>
        </div>

        {/* 1px-divided blueprint matrix */}
        <div className='border-border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'>
          {items.map((item) => (
            <div
              key={item.id}
              className='border-border bg-card flex flex-col justify-between gap-4 border-b p-6 last:border-b-0 sm:odd:border-r lg:border-r lg:[&:nth-child(3n)]:border-r-0 sm:[&:nth-last-child(-n+2)]:border-b-0 lg:[&:nth-last-child(-n+3)]:border-b-0'
            >
              <div>
                <div className='mb-4 flex items-center justify-between gap-2'>
                  <span
                    className={cn(
                      'inline-flex size-7 shrink-0 items-center justify-center font-mono text-xs font-bold tabular-nums',
                      item.accent
                        ? 'bg-[var(--lyber-accent,#ffd700)] text-[var(--lyber-ink-on-accent,#0b0b0a)]'
                        : 'border-border bg-background text-foreground border'
                    )}
                  >
                    {item.num}
                  </span>
                  <span className='text-muted-foreground truncate font-mono text-[10.5px] tracking-[0.1em] uppercase'>
                    {item.tag}
                  </span>
                </div>

                <h3 className='font-display text-foreground text-base leading-snug font-bold tracking-tight'>
                  {item.title}
                </h3>
                <p className='text-muted-foreground mt-2 text-xs leading-relaxed'>
                  {item.desc}
                </p>
              </div>

              <div className='text-muted-foreground flex items-center justify-end'>
                {item.icon}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
