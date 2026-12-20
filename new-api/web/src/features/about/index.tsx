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
import {
  ArrowRight,
  BookOpen,
  Cpu,
  HelpCircle,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStatus } from '@/hooks/use-status'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAboutContent } from './api'

const ABOUT_PROTOCOL_SPECS = [
  {
    protocol: 'OpenAI Responses',
    endpoint: 'POST /v1/responses',
    auth: 'Authorization: Bearer sk-...',
    capabilityKey: 'rainuo.about.specCapResponses',
  },
  {
    protocol: 'OpenAI Chat',
    endpoint: 'POST /v1/chat/completions',
    auth: 'Authorization: Bearer sk-...',
    capabilityKey: 'rainuo.about.specCapChat',
  },
  {
    protocol: 'Anthropic Messages',
    endpoint: 'POST /v1/messages',
    auth: 'x-api-key: sk-...',
    capabilityKey: 'rainuo.about.specCapAnthropic',
  },
  {
    protocol: 'Google Gemini',
    endpoint: 'POST /v1beta/models/*',
    auth: 'x-goog-api-key: sk-...',
    capabilityKey: 'rainuo.about.specCapGemini',
  },
] as const

function RainuoAboutOverview() {
  const { t } = useTranslation()
  const { status } = useStatus()

  const modules = parseHeaderNavModulesFromStatus(
    status as Record<string, unknown> | null
  )
  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true
  const showReferralCard = modules.docs !== false && affiliateEnabled
  const rawDocsLink = status?.docs_link
  const docsHref =
    (typeof rawDocsLink === 'string' ? rawDocsLink.trim() : '') || '/docs'
  const isExternalDocs = docsHref.startsWith('http')
  const [docsPath, docsHash] = docsHref.split('#', 2)

  return (
    <div className='bg-background relative'>
      <div className='mx-auto max-w-5xl px-6 py-16 md:py-20'>
        {/* Header */}
        <div className='max-w-3xl'>
          <div className='text-muted-foreground mb-2.5 font-mono text-[11px] tracking-[0.12em] uppercase'>
            {t('rainuo.about.specEyebrow')}
          </div>
          <div className='flex items-center gap-2'>
            <h1 className='font-display text-foreground text-3xl leading-tight font-extrabold tracking-[-0.03em] md:text-4xl'>
              {t('rainuo.about.titleLine1')} {t('rainuo.about.titleLine2')}
            </h1>
            <DocsLink section='overview' />
          </div>

          <p className='text-muted-foreground mt-3 text-sm leading-relaxed md:text-base'>
            {t('rainuo.about.lead')}
          </p>

          <div className='mt-7 flex flex-wrap items-center gap-3'>
            <Button
              className='h-9 px-4 text-sm font-medium'
              render={<Link to='/pricing' />}
            >
              <Cpu className='mr-1.5 size-4' />
              <span>{t('rainuo.about.ctaModels')}</span>
              <ArrowRight className='ml-1.5 size-3.5' />
            </Button>
            <Button
              variant='outline'
              className='h-9 px-4 text-sm font-medium'
              render={<Link to='/keys' />}
            >
              {t('rainuo.about.ctaKeys')}
            </Button>
            {modules.docs !== false && (
              <Button
                variant='outline'
                className='h-9 px-4 text-sm font-medium'
                render={
                  isExternalDocs ? (
                    <a
                      href={docsHref}
                      target='_blank'
                      rel='noopener noreferrer'
                    />
                  ) : (
                    <Link to={docsPath || '/docs'} hash={docsHash} />
                  )
                }
              >
                <BookOpen className='mr-1.5 size-4' />
                <span>{t('Docs')}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Protocol Matrix Table */}
        <div className='border-border bg-card mt-12 overflow-hidden border'>
          <div className='border-border bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
            <span className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
              {t('rainuo.about.specTitle')}
            </span>
            <span className='text-muted-foreground font-mono text-[11px] tracking-[0.08em] uppercase'>
              4 PROTOCOLS // SSE PASSTHROUGH
            </span>
          </div>
          <div className='overflow-x-auto'>
            <table className='w-full border-collapse text-left text-xs'>
              <thead>
                <tr className='border-border text-muted-foreground border-b font-mono text-[11px] tracking-[0.06em] uppercase'>
                  <th className='px-4 py-2.5 font-medium'>
                    {t('rainuo.about.specColProtocol')}
                  </th>
                  <th className='px-4 py-2.5 font-medium'>
                    {t('rainuo.about.specColEndpoint')}
                  </th>
                  <th className='px-4 py-2.5 font-medium'>
                    {t('rainuo.about.specColAuth')}
                  </th>
                  <th className='px-4 py-2.5 font-medium'>
                    {t('rainuo.about.specColCapability')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {ABOUT_PROTOCOL_SPECS.map((spec) => (
                  <tr
                    key={spec.endpoint}
                    className='border-border border-b last:border-b-0'
                  >
                    <td className='text-foreground px-4 py-3 font-medium whitespace-nowrap'>
                      {spec.protocol}
                    </td>
                    <td className='px-4 py-3 font-mono whitespace-nowrap'>
                      {spec.endpoint}
                    </td>
                    <td className='text-muted-foreground px-4 py-3 font-mono whitespace-nowrap'>
                      {spec.auth}
                    </td>
                    <td className='text-muted-foreground px-4 py-3'>
                      {t(spec.capabilityKey)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Quick Links */}
        <div
          className={
            showReferralCard
              ? 'mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4'
              : 'mt-8 grid grid-cols-1 gap-4 md:grid-cols-3'
          }
        >
          {modules.docs !== false && (
            <div className='border-border bg-card flex flex-col justify-between gap-3 border p-5'>
              <div>
                <div className='text-foreground mb-1.5 flex items-center gap-2 font-mono text-xs font-semibold uppercase'>
                  <BookOpen className='size-3.5' />
                  <span>{t('rainuo.about.cardDocsTitle')}</span>
                </div>
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {t('rainuo.about.cardDocsDesc')}
                </p>
              </div>
              <Link
                to={isExternalDocs ? '/docs' : docsPath || '/docs'}
                hash={isExternalDocs ? undefined : docsHash}
                className='text-foreground inline-flex w-fit items-center gap-1 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
              >
                <span>{t('rainuo.about.cardDocsLink')}</span>
                <ArrowRight className='size-3' />
              </Link>
            </div>
          )}

          {showReferralCard && (
            <div className='border-border bg-card flex flex-col justify-between gap-3 border p-5'>
              <div>
                <div className='text-foreground mb-1.5 flex items-center gap-2 font-mono text-xs font-semibold uppercase'>
                  <Users className='size-3.5' />
                  <span>{t('rainuo.about.cardReferralTitle')}</span>
                </div>
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {t('rainuo.about.cardReferralDesc')}
                </p>
              </div>
              <div className='flex flex-wrap items-center gap-3'>
                <Link
                  to='/docs'
                  hash='referral-agent'
                  className='text-foreground inline-flex w-fit items-center gap-1 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
                >
                  <span>{t('rainuo.about.cardReferralLink')}</span>
                  <ArrowRight className='size-3' />
                </Link>
                <Link
                  to='/docs'
                  hash='referral-enterprise'
                  className='text-muted-foreground hover:text-foreground font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
                >
                  {t('rainuo.about.cardEnterpriseLink')}
                </Link>
              </div>
            </div>
          )}

          <div className='border-border bg-card flex flex-col justify-between gap-3 border p-5'>
            <div>
              <div className='text-foreground mb-1.5 flex items-center gap-2 font-mono text-xs font-semibold uppercase'>
                <HelpCircle className='size-3.5' />
                <span>{t('rainuo.about.cardFaqTitle')}</span>
              </div>
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {t('rainuo.about.cardFaqDesc')}
              </p>
            </div>
            <Link
              to='/'
              hash='faq'
              className='text-foreground inline-flex w-fit items-center gap-1 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
            >
              <span>{t('rainuo.about.cardFaqLink')}</span>
              <ArrowRight className='size-3' />
            </Link>
          </div>

          <div className='border-border bg-card flex flex-col justify-between gap-3 border p-5'>
            <div>
              <div className='text-foreground mb-1.5 flex items-center gap-2 font-mono text-xs font-semibold uppercase'>
                <ShieldCheck className='size-3.5' />
                <span>{t('rainuo.about.cardLegalTitle')}</span>
              </div>
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {t('rainuo.about.cardLegalDesc')}
              </p>
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              <Link
                to='/user-agreement'
                className='text-foreground font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
              >
                {t('rainuo.about.cardLegalUaLink')}
              </Link>
              <Link
                to='/privacy-policy'
                className='text-foreground font-mono text-[11px] font-semibold tracking-[0.06em] uppercase underline-offset-4 hover:underline'
              >
                {t('rainuo.about.cardLegalPpLink')}
              </Link>
            </div>
          </div>
        </div>

        {/* Compact Open-Source Compliance Notice (AGPLv3 Sections 7b & 13) */}
        <div className='border-border bg-card text-muted-foreground mt-10 rounded-[2px] border px-5 py-4 text-xs leading-relaxed'>
          <span>{t('rainuo.about.ossNoticePrefix')} </span>
          <a
            href='https://github.com/QuantumNous/new-api'
            target='_blank'
            rel='noopener noreferrer'
            className='text-foreground hover:text-primary font-medium underline underline-offset-4 transition-colors'
          >
            New API
          </a>
          <span> ({t('AGPL v3.0 License')}). </span>
          <span>Source code: </span>
          <a
            href='https://github.com/LokmenoWer/rainuo-gateway'
            target='_blank'
            rel='noopener noreferrer'
            className='text-foreground hover:text-primary font-medium underline underline-offset-4 transition-colors'
          >
            LokmenoWer/rainuo-gateway
          </a>
          <span>.</span>
        </div>
      </div>

      <Footer />
    </div>
  )
}

export function About() {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery({
    queryKey: ['about-content'],
    queryFn: async () => requireServerSuccess(await getAboutContent()),
  })

  const rawContent = data?.data?.trim() ?? ''
  const hasContent = rawContent.length > 0
  const isUrl = hasContent && isHttpUrl(rawContent)
  const contentIsHtml = hasContent && isLikelyHtml(rawContent)

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto flex max-w-4xl flex-col gap-4 py-12'>
          <Skeleton className='h-8 w-[45%]' />
          <Skeleton className='h-4 w-full' />
          <Skeleton className='h-4 w-[90%]' />
          <Skeleton className='h-4 w-[80%]' />
        </div>
      </PublicLayout>
    )
  }

  if (!hasContent) {
    return (
      <PublicLayout showMainContainer={false}>
        <RainuoAboutOverview />
      </PublicLayout>
    )
  }

  if (isUrl) {
    return (
      <PublicLayout showMainContainer={false}>
        <iframe
          src={rawContent}
          className='h-[calc(100vh-3.5rem)] w-full border-0'
          title={t('About')}
          sandbox='allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts'
        />
      </PublicLayout>
    )
  }

  if (contentIsHtml) {
    return (
      <PublicLayout showMainContainer={false}>
        <RichContent
          mode='html'
          htmlVariant='isolated'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </PublicLayout>
    )
  }

  return (
    <PublicLayout>
      <div className='mx-auto max-w-6xl px-4 py-8'>
        <RichContent
          mode='markdown'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </div>
    </PublicLayout>
  )
}
