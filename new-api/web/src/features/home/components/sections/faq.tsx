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
import { ArrowUpRight } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/ui/markdown'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

interface HomeFAQProps {
  className?: string
}

interface HomeFAQItem {
  id: string
  code: string
  question: string
  answer: string
}

const BASE_FALLBACK_FAQ_INDICES = [1, 2, 3, 4, 5, 6, 7, 8] as const
const AFFILIATE_FALLBACK_FAQ_INDICES = [9, 10] as const

export function HomeFAQ(props: HomeFAQProps) {
  const { t } = useTranslation()
  const { status } = useStatus()

  const faqEnabled = status?.faq_enabled ?? true
  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true

  const items = useMemo<HomeFAQItem[]>(() => {
    const serverItems = Array.isArray(status?.faq)
      ? status.faq.filter(
          (item) =>
            item &&
            typeof item.question === 'string' &&
            item.question.trim().length > 0 &&
            typeof item.answer === 'string' &&
            item.answer.trim().length > 0
        )
      : []

    if (serverItems.length > 0) {
      return serverItems.map((item, index) => ({
        id: String(item.id ?? `srv-${index + 1}`),
        code: `Q${index + 1}`,
        question: item.question,
        answer: item.answer,
      }))
    }

    const fallbackIndices = affiliateEnabled
      ? [...BASE_FALLBACK_FAQ_INDICES, ...AFFILIATE_FALLBACK_FAQ_INDICES]
      : [...BASE_FALLBACK_FAQ_INDICES]

    return fallbackIndices.map((n) => ({
      id: `fallback-${n}`,
      code: `Q${n}`,
      question: t(`rainuo.faq.items.q${n}`),
      answer: t(`rainuo.faq.items.a${n}`),
    }))
  }, [affiliateEnabled, status?.faq, t])

  if (!faqEnabled || items.length === 0) {
    return null
  }

  return (
    <section
      id='faq'
      className={cn(
        'border-border bg-background relative z-10 border-b px-5 py-16 sm:px-8 lg:px-10 lg:py-20',
        props.className
      )}
    >
      <div className='mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end'>
        <div>
          <div className='text-muted-foreground mb-2.5 font-mono text-[11px] tracking-[0.12em] uppercase'>
            {t('rainuo.faq.eyebrow')}
          </div>
          <div className='flex flex-wrap items-center gap-2.5'>
            <h2 className='font-display text-foreground text-2xl leading-[1.08] font-extrabold tracking-[-0.03em] md:text-3xl'>
              {t('rainuo.faq.title')}
            </h2>
            <DocsLink section='overview' />
          </div>
          <p className='text-muted-foreground mt-2 max-w-2xl text-sm leading-relaxed'>
            {t('rainuo.faq.subtitle')}
          </p>
        </div>

        <Button
          render={<Link to='/docs' />}
          variant='outline'
          size='sm'
          className='w-fit shrink-0 font-mono text-xs uppercase'
        >
          <span>{t('rainuo.faq.viewDocs')}</span>
          <ArrowUpRight className='size-3.5' />
        </Button>
      </div>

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
            {`Q1 — Q${items.length} // ${t('rainuo.faq.windowLabel')}`}
          </span>
        </div>

        <Accordion
          defaultValue={items[0] ? [items[0].id] : undefined}
          className='w-full'
        >
          {items.map((item) => (
            <AccordionItem
              key={item.id}
              value={item.id}
              className='border-border border-b last:border-b-0'
            >
              <AccordionTrigger className='px-5 py-4 text-left hover:no-underline'>
                <span className='flex items-start gap-3'>
                  <span className='border-border bg-background text-muted-foreground mt-0.5 inline-flex shrink-0 items-center justify-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums'>
                    {item.code}
                  </span>
                  <span className='font-display text-foreground text-sm font-bold tracking-tight sm:text-base'>
                    {item.question}
                  </span>
                </span>
              </AccordionTrigger>
              <AccordionContent className='px-5 pt-0 pb-5 pl-[3.25rem]'>
                <Markdown className='text-muted-foreground text-xs leading-relaxed sm:text-sm'>
                  {item.answer}
                </Markdown>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  )
}
