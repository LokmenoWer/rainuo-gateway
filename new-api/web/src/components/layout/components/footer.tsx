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
import { Fragment, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { DEFAULT_SYSTEM_NAME } from '@/lib/constants'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { cn } from '@/lib/utils'

import { RainuoMark } from './rainuo-mark'

interface FooterLink {
  text: string
  href: string
}

interface FooterColumnProps {
  title: string
  links: FooterLink[]
}

interface FooterProps {
  logo?: string
  name?: string
  columns?: FooterColumnProps[]
  copyright?: string
  className?: string
}

const NEW_API_FOOTER_ATTRIBUTION_KEY = [
  'footer',
  'new' + 'api',
  'projectAttributionSuffix',
].join('.')

const PROTOCOL_CHIPS = [
  '/v1/responses',
  '/v1/chat/completions',
  '/v1/messages',
  '/v1beta',
]

function FooterLinkItem(props: { link: FooterLink }) {
  const { t } = useTranslation()
  const isExternal = props.link.href.startsWith('http')
  const label = t(props.link.text)

  if (isExternal) {
    return (
      <a
        href={props.link.href}
        target='_blank'
        rel='noopener noreferrer'
        className='text-muted-foreground hover:text-foreground inline-block font-mono text-xs tracking-[0.04em] transition-colors'
      >
        {label}
      </a>
    )
  }

  const [toPath, hash] = props.link.href.split('#', 2)

  return (
    <Link
      to={toPath || '/'}
      hash={hash}
      className='text-muted-foreground hover:text-foreground inline-block font-mono text-xs tracking-[0.04em] transition-colors'
    >
      {label}
    </Link>
  )
}

function LegalLinks(props: { leadingSeparator?: boolean }) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const items: { key: string; label: string; href: string }[] = []
  if (status?.user_agreement_enabled) {
    items.push({
      key: 'user-agreement',
      label: t('User Agreement'),
      href: '/user-agreement',
    })
  }
  if (status?.privacy_policy_enabled) {
    items.push({
      key: 'privacy-policy',
      label: t('Privacy Policy'),
      href: '/privacy-policy',
    })
  }
  if (items.length === 0) {
    return null
  }
  return (
    <>
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {(props.leadingSeparator || index > 0) && (
            <span aria-hidden='true' className='text-muted-foreground'>
              ·
            </span>
          )}
          <Link
            to={item.href}
            className='text-muted-foreground hover:text-foreground transition-colors'
          >
            {item.label}
          </Link>
        </Fragment>
      ))}
    </>
  )
}

function ProjectAttribution(props: { currentYear: number; inline?: boolean }) {
  const { t } = useTranslation()
  const content = (
    <span className='text-muted-foreground text-xs'>
      &copy; {props.currentYear}{' '}
      <a
        href='https://github.com/QuantumNous/new-api'
        target='_blank'
        rel='noopener noreferrer'
        className='text-foreground font-medium underline-offset-4 transition-colors hover:underline'
      >
        {t('New API')}
      </a>
      . {t(NEW_API_FOOTER_ATTRIBUTION_KEY)}
    </span>
  )
  if (props.inline) {
    return content
  }
  return <div className='text-muted-foreground text-xs'>{content}</div>
}

export function Footer(props: FooterProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { systemName, logo: systemLogo, footerHtml } = useSystemConfig()

  const displayLogo = systemLogo || props.logo || '/logo.png'
  const rawSystemName = systemName?.trim()
  const normalizedSystemName =
    rawSystemName && rawSystemName !== 'New API' ? rawSystemName : undefined
  const displayName = normalizedSystemName || props.name || DEFAULT_SYSTEM_NAME
  const currentYear = new Date().getFullYear()

  const modules = useMemo(
    () =>
      parseHeaderNavModulesFromStatus(status as Record<string, unknown> | null),
    [status]
  )
  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true
  const rawDocsLink = status?.docs_link
  const docsHref =
    (typeof rawDocsLink === 'string' ? rawDocsLink.trim() : '') || '/docs'

  const defaultColumns = useMemo<FooterColumnProps[]>(() => {
    const productLinks: FooterLink[] = []
    if (modules.pricing?.enabled !== false) {
      productLinks.push({ text: 'Model Square', href: '/pricing' })
    }
    if (modules.rankings?.enabled !== false) {
      productLinks.push({ text: 'Rankings', href: '/rankings' })
    }
    productLinks.push({ text: 'Playground', href: '/playground' })
    if (modules.console !== false) {
      productLinks.push({ text: 'Console', href: '/dashboard' })
    }

    const developerLinks: FooterLink[] = []
    if (modules.docs !== false) {
      developerLinks.push({ text: 'Docs', href: docsHref })
      developerLinks.push({
        text: 'footer.rainuo.protocolsLink',
        href: '/docs#protocols',
      })
      if (affiliateEnabled) {
        developerLinks.push({
          text: 'footer.rainuo.referralGuideLink',
          href: '/docs#referral-agent',
        })
        developerLinks.push({
          text: 'footer.rainuo.enterprisePartnerLink',
          href: '/docs#referral-enterprise',
        })
      }
    }
    developerLinks.push({ text: 'footer.rainuo.faqLink', href: '/#faq' })
    if (modules.about !== false) {
      developerLinks.push({ text: 'About', href: '/about' })
    }

    const legalLinks: FooterLink[] = []
    if (status?.user_agreement_enabled) {
      legalLinks.push({ text: 'User Agreement', href: '/user-agreement' })
    }
    if (status?.privacy_policy_enabled) {
      legalLinks.push({ text: 'Privacy Policy', href: '/privacy-policy' })
    }
    if (modules.docs !== false) {
      legalLinks.push({
        text: 'footer.rainuo.billingSpecLink',
        href: '/docs#billing',
      })
      legalLinks.push({
        text: 'footer.rainuo.securitySpecLink',
        href: '/docs#security',
      })
    }

    return [
      { title: 'footer.rainuo.colProduct', links: productLinks },
      { title: 'footer.rainuo.colDevelopers', links: developerLinks },
      { title: 'footer.rainuo.colLegal', links: legalLinks },
    ].filter((col) => col.links.length > 0)
  }, [
    affiliateEnabled,
    docsHref,
    modules,
    status?.privacy_policy_enabled,
    status?.user_agreement_enabled,
  ])

  const columns =
    props.columns && props.columns.length > 0 ? props.columns : defaultColumns

  if (footerHtml) {
    return (
      <footer
        className={cn(
          'border-border bg-background relative z-10 border-t py-5',
          props.className
        )}
      >
        <div className='mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 md:px-6'>
          <div
            className='custom-footer text-muted-foreground min-w-0 font-mono text-xs'
            // oxlint-disable-next-line react/no-danger
            dangerouslySetInnerHTML={{ __html: footerHtml }}
          />
          <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs'>
            <LegalLinks />
            <ProjectAttribution currentYear={currentYear} inline />
          </div>
        </div>
      </footer>
    )
  }

  return (
    <footer
      className={cn(
        'border-border bg-background relative z-10 border-t',
        props.className
      )}
    >
      <div className='mx-auto max-w-7xl px-4 md:px-6'>
        <div className='grid grid-cols-1 gap-10 py-10 lg:grid-cols-12 lg:gap-12'>
          <div className='flex flex-col gap-4 lg:col-span-5'>
            <Link
              to='/'
              className='text-foreground inline-flex w-fit items-center gap-2.5'
            >
              <span className='border-border bg-card flex size-6 shrink-0 items-center justify-center rounded-[2px] border p-0.5'>
                <RainuoMark src={displayLogo} alt={displayName} />
              </span>
              <span className='font-display text-base font-extrabold tracking-[-0.03em] uppercase'>
                {displayName}
              </span>
            </Link>

            <p className='text-muted-foreground max-w-md text-xs leading-relaxed'>
              {t('footer.rainuo.tagline')}
            </p>

            <div className='flex flex-wrap gap-1.5'>
              {PROTOCOL_CHIPS.map((endpoint) => (
                <span
                  key={endpoint}
                  className='border-border bg-muted/40 text-muted-foreground rounded-[2px] border px-2 py-0.5 font-mono text-[10px] tracking-[0.04em]'
                >
                  {endpoint}
                </span>
              ))}
            </div>

            <div className='border-border bg-card inline-flex w-fit items-center gap-2 rounded-[2px] border px-2.5 py-1'>
              <span
                aria-hidden='true'
                className='size-1.5 rounded-full bg-emerald-500'
              />
              <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
                {t('footer.rainuo.statusLabel')}
              </span>
            </div>
          </div>

          <nav
            aria-label={t('Footer navigation')}
            className='grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7'
          >
            {columns.map((column) => (
              <div key={column.title} className='flex flex-col gap-3'>
                <h2 className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
                  {t(column.title)}
                </h2>
                <ul className='flex flex-col gap-2.5'>
                  {column.links.map((link) => (
                    <li key={`${link.text}:${link.href}`}>
                      <FooterLinkItem link={link} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className='border-border text-muted-foreground flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t py-4 font-mono text-xs'>
          <p className='text-muted-foreground font-mono text-[11px] tracking-[0.06em] uppercase'>
            &copy; {currentYear} {displayName}.{' '}
            {props.copyright ?? t('footer.defaultCopyright')}
          </p>
          <ProjectAttribution currentYear={currentYear} inline />
        </div>
      </div>
    </footer>
  )
}
