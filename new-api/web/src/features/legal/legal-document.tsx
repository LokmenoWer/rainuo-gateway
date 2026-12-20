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
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, ArrowUpRight, FileText, FileWarning } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { RichContent } from '@/components/rich-content'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { cn } from '@/lib/utils'

import type { LegalDocumentResponse } from './types'

type LegalDocumentProps = {
  title: string
  queryKey: string
  fetchDocument: () => Promise<LegalDocumentResponse>
  emptyMessage: string
  activeSlug?: 'user-agreement' | 'privacy-policy'
  eyebrow?: string
  subtitle?: string
}

function LegalHeader(props: {
  title: string
  activeSlug?: 'user-agreement' | 'privacy-policy'
  eyebrow?: string
  subtitle?: string
}) {
  const { t } = useTranslation()

  return (
    <div className='border-border mb-8 border-b pb-6'>
      <div className='mb-5 flex flex-wrap items-center justify-between gap-3'>
        <Link
          to='/'
          className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 font-mono text-xs tracking-[0.06em] uppercase transition-colors'
        >
          <ArrowLeft className='size-3.5' />
          <span>{t('rainuo.legal.backHome')}</span>
        </Link>

        <nav
          aria-label={t('rainuo.legal.switcherLabel')}
          className='flex flex-wrap items-center gap-2'
        >
          <Link
            to='/user-agreement'
            className={cn(
              'border-border rounded-[2px] border px-2.5 py-1 font-mono text-[11px] tracking-[0.06em] uppercase transition-colors',
              props.activeSlug === 'user-agreement'
                ? 'bg-[var(--lyber-accent,#ffd700)] font-semibold text-[var(--lyber-ink-on-accent,#0b0b0a)]'
                : 'bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {t('User Agreement')}
          </Link>
          <Link
            to='/privacy-policy'
            className={cn(
              'border-border rounded-[2px] border px-2.5 py-1 font-mono text-[11px] tracking-[0.06em] uppercase transition-colors',
              props.activeSlug === 'privacy-policy'
                ? 'bg-[var(--lyber-accent,#ffd700)] font-semibold text-[var(--lyber-ink-on-accent,#0b0b0a)]'
                : 'bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {t('Privacy Policy')}
          </Link>
          <Link
            to='/docs'
            className='border-border bg-card text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-[2px] border px-2.5 py-1 font-mono text-[11px] tracking-[0.06em] uppercase transition-colors'
          >
            <span>{t('rainuo.legal.readDocs')}</span>
            <ArrowUpRight className='size-3' />
          </Link>
        </nav>
      </div>

      <div className='text-muted-foreground mb-2 font-mono text-[11px] tracking-[0.12em] uppercase'>
        {props.eyebrow || t('rainuo.legal.eyebrow')}
      </div>
      <h1 className='font-display text-foreground text-3xl leading-tight font-extrabold tracking-[-0.03em] md:text-4xl'>
        {props.title}
      </h1>
      {props.subtitle && (
        <p className='text-muted-foreground mt-2 max-w-3xl text-sm leading-relaxed'>
          {props.subtitle}
        </p>
      )}
    </div>
  )
}

export function LegalDocument(props: LegalDocumentProps) {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery({
    queryKey: [props.queryKey],
    queryFn: props.fetchDocument,
    staleTime: 10 * 60 * 1000,
  })

  const rawContent = data?.data?.trim() ?? ''
  const hasContent = rawContent.length > 0
  const isUrl = hasContent && isHttpUrl(rawContent)
  const contentIsHtml = hasContent && isLikelyHtml(rawContent)
  const success = data?.success ?? false

  if (isLoading) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className='mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16'>
          <LegalHeader
            title={props.title}
            activeSlug={props.activeSlug}
            eyebrow={props.eyebrow}
            subtitle={props.subtitle}
          />
          <div className='border-border bg-card flex flex-col gap-4 border p-6 md:p-10'>
            <Skeleton className='h-8 w-[45%]' />
            <Skeleton className='h-4 w-full' />
            <Skeleton className='h-4 w-[90%]' />
            <Skeleton className='h-4 w-[80%]' />
          </div>
        </div>
        <Footer />
      </PublicLayout>
    )
  }

  if (!success || !hasContent) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className='mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16'>
          <LegalHeader
            title={props.title}
            activeSlug={props.activeSlug}
            eyebrow={props.eyebrow}
            subtitle={props.subtitle}
          />
          <Card className='border-dashed'>
            <CardHeader className='flex flex-row items-center gap-4'>
              <div className='bg-muted rounded-[2px] p-2'>
                <FileWarning className='text-muted-foreground h-5 w-5' />
              </div>
              <div className='space-y-1'>
                <CardTitle className='text-lg font-semibold'>
                  {props.title}
                </CardTitle>
                <p className='text-muted-foreground text-sm'>
                  {data?.message || props.emptyMessage}
                </p>
              </div>
            </CardHeader>
          </Card>
        </div>
        <Footer />
      </PublicLayout>
    )
  }

  if (isUrl) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className='mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16'>
          <LegalHeader
            title={props.title}
            activeSlug={props.activeSlug}
            eyebrow={props.eyebrow}
            subtitle={props.subtitle}
          />
          <Card>
            <CardHeader>
              <CardTitle>{props.title}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-4'>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'The administrator configured an external link for this document.'
                )}
              </p>
              <a
                href={rawContent}
                target='_blank'
                rel='noopener noreferrer'
                className={buttonVariants()}
              >
                {t('View document')}
              </a>
            </CardContent>
          </Card>
        </div>
        <Footer />
      </PublicLayout>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      {contentIsHtml ? (
        <div className='mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16'>
          <LegalHeader
            title={props.title}
            activeSlug={props.activeSlug}
            eyebrow={props.eyebrow}
            subtitle={props.subtitle}
          />
          <RichContent
            mode='html'
            htmlVariant='isolated'
            content={rawContent}
          />
        </div>
      ) : (
        <div className='mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16'>
          <LegalHeader
            title={props.title}
            activeSlug={props.activeSlug}
            eyebrow={props.eyebrow}
            subtitle={props.subtitle}
          />

          <article className='border-border bg-card overflow-hidden border'>
            <div className='border-border bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
              <div
                className='flex shrink-0 items-center gap-1.5'
                aria-hidden='true'
              >
                <span className='bg-foreground/25 size-2' />
                <span className='bg-foreground/25 size-2' />
                <span className='size-2 bg-[var(--lyber-accent,#ffd700)]' />
              </div>
              <span className='text-muted-foreground inline-flex items-center gap-1.5 font-mono text-[11px] tracking-[0.1em] uppercase'>
                <FileText className='size-3.5' />
                <span>{props.queryKey.toUpperCase()} // MARKDOWN</span>
              </span>
            </div>

            <div className='p-6 md:p-10'>
              <RichContent
                mode='markdown'
                content={rawContent}
                className='prose-neutral dark:prose-invert max-w-none'
              />
            </div>
          </article>
        </div>
      )}
      <Footer />
    </PublicLayout>
  )
}
