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
import { Link, useRouterState } from '@tanstack/react-router'
import { ArrowUpRight, BookOpen, Hash } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import type { DocsSectionId } from '@/components/docs-link'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { Button } from '@/components/ui/button'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import { ReferralAgentGuide } from './components/referral-agent-guide'
import {
  REFERRAL_SUBHASH_TO_TAB,
  REFERRAL_TAB_TO_HASH,
  type ReferralGuideTabId,
} from './data/referral-agent-guide'
import { DOCS_SECTION_IDS, DOCS_SECTIONS } from './data/sections'

function resolveHashTarget(
  rawHash: string | undefined,
  affiliateEnabled: boolean
): {
  sectionId: DocsSectionId
  referralTab?: ReferralGuideTabId
} | null {
  if (!rawHash) {
    return null
  }
  const clean = rawHash.replace(/^#/, '').trim()
  if (Object.hasOwn(REFERRAL_SUBHASH_TO_TAB, clean)) {
    if (!affiliateEnabled) {
      return null
    }
    return {
      sectionId: 'referral-agent',
      referralTab: REFERRAL_SUBHASH_TO_TAB[clean],
    }
  }
  const section = clean as DocsSectionId
  if (section === 'referral-agent' && !affiliateEnabled) {
    return null
  }
  return DOCS_SECTION_IDS.includes(section) ? { sectionId: section } : null
}

function scrollToSectionElement(sectionId: DocsSectionId) {
  if (typeof document === 'undefined') {
    return
  }
  const target = document.querySelector<HTMLElement>(`section#${sectionId}`)
  if (!target) {
    return
  }
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  target.scrollIntoView({
    behavior: prefersReducedMotion ? 'auto' : 'smooth',
    block: 'start',
  })
}

const REFERRAL_SUBNAV_LINKS: readonly {
  hash: string
  tab: ReferralGuideTabId
  label: string
}[] = [
  {
    hash: 'referral-quickstart',
    tab: 'overview',
    label: 'Overview & Quick Start',
  },
  {
    hash: 'referral-features',
    tab: 'features',
    label: 'Core Features',
  },
  {
    hash: 'referral-enterprise',
    tab: 'enterprise',
    label: 'Personal vs. Enterprise',
  },
  {
    hash: 'referral-faq',
    tab: 'faq',
    label: 'Referral FAQs',
  },
]

export function Docs() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true
  const visibleSections = useMemo(
    () =>
      affiliateEnabled
        ? DOCS_SECTIONS
        : DOCS_SECTIONS.filter((section) => section.id !== 'referral-agent'),
    [affiliateEnabled]
  )
  const routerHash = useRouterState({
    select: (state) => state.location.hash,
  })
  const skipNextScrollHashRef = useRef<string | null>(null)
  const [activeSection, setActiveSection] = useState<DocsSectionId>(() => {
    const initialWindowHash =
      typeof window !== 'undefined' ? window.location.hash : ''
    return (
      resolveHashTarget(routerHash, affiliateEnabled)?.sectionId ??
      resolveHashTarget(initialWindowHash, affiliateEnabled)?.sectionId ??
      'overview'
    )
  })
  const [referralTab, setReferralTab] = useState<ReferralGuideTabId>(() => {
    const initialWindowHash =
      typeof window !== 'undefined' ? window.location.hash : ''
    return (
      resolveHashTarget(routerHash, affiliateEnabled)?.referralTab ??
      resolveHashTarget(initialWindowHash, affiliateEnabled)?.referralTab ??
      'overview'
    )
  })

  const effectiveActiveSection: DocsSectionId =
    !affiliateEnabled && activeSection === 'referral-agent'
      ? 'overview'
      : activeSection

  const baseUrl = useMemo(() => {
    const configured = (status?.server_address as string | undefined)?.trim()
    if (configured) {
      return `${configured.replace(/\/+$/, '')}/v1`
    }
    if (typeof window !== 'undefined' && window.location.origin) {
      return `${window.location.origin}/v1`
    }
    return 'https://api.rainuo.ai/v1'
  }, [status?.server_address])

  const syncFromHash = useCallback(
    (rawHash: string | undefined, options?: { forceScroll?: boolean }) => {
      const target = resolveHashTarget(rawHash, affiliateEnabled)
      if (!target) {
        return
      }
      setActiveSection(target.sectionId)
      if (target.referralTab) {
        setReferralTab(target.referralTab)
      }
      const cleanHash = rawHash?.replace(/^#/, '').trim() ?? ''
      if (
        !options?.forceScroll &&
        skipNextScrollHashRef.current &&
        skipNextScrollHashRef.current === cleanHash
      ) {
        skipNextScrollHashRef.current = null
        return
      }
      skipNextScrollHashRef.current = null
      scrollToSectionElement(target.sectionId)
    },
    [affiliateEnabled]
  )

  const handleReferralTabChange = useCallback((nextTab: ReferralGuideTabId) => {
    const nextHash = REFERRAL_TAB_TO_HASH[nextTab]
    setActiveSection('referral-agent')
    setReferralTab(nextTab)
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const formattedHash = `#${nextHash}`
      if (window.location.hash !== formattedHash) {
        skipNextScrollHashRef.current = nextHash
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${window.location.search}${formattedHash}`
        )
      }
    }
  }, [])

  useEffect(() => {
    const fallbackHash =
      typeof window !== 'undefined' ? window.location.hash : ''
    const resolved = routerHash || fallbackHash
    if (resolved) {
      const frame = window.requestAnimationFrame(() => {
        syncFromHash(resolved)
      })
      return () => window.cancelAnimationFrame(frame)
    }
  }, [routerHash, syncFromHash])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }
    const handleHashChange = () => {
      syncFromHash(window.location.hash, { forceScroll: true })
    }
    window.addEventListener('hashchange', handleHashChange)
    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [syncFromHash])

  return (
    <PublicLayout showMainContainer={false}>
      <div className='bg-background text-foreground min-h-[calc(100vh-3.5rem)] pt-14'>
        {/* Documentation Header Band */}
        <header className='border-border bg-background border-b'>
          <div className='mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-16'>
            <div className='flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between'>
              <div className='max-w-2xl'>
                <p className='text-muted-foreground mb-3 inline-flex items-center gap-2 font-mono text-xs font-medium tracking-wider uppercase'>
                  <BookOpen className='size-3.5' aria-hidden='true' />
                  <span>
                    {t('docs.page.eyebrow', {
                      defaultValue: 'DOCUMENTATION · PLATFORM REFERENCE',
                    })}
                  </span>
                </p>
                <h1 className='text-foreground text-3xl leading-tight font-bold tracking-tight md:text-4xl'>
                  {t('docs.page.title', {
                    defaultValue: 'Rainuo Documentation',
                  })}
                </h1>
                <p className='text-muted-foreground mt-3 text-sm leading-relaxed md:text-base'>
                  {t('docs.page.subtitle', {
                    defaultValue:
                      'Canonical reference for gateway protocols, pricing formulas, API key scopes, usage tracing, wallet settlement, security, Playground testing, and the Referral & Dual-Mode Agent System.',
                  })}
                </p>
                {affiliateEnabled && (
                  <div className='mt-4 flex flex-wrap items-center gap-2'>
                    <Link
                      to='/docs'
                      hash='referral-agent'
                      onClick={() =>
                        syncFromHash('referral-agent', { forceScroll: true })
                      }
                      className='border-border bg-card text-foreground hover:border-foreground inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.04em] transition-colors'
                    >
                      <span
                        className='size-1.5 bg-[var(--lyber-accent,#ffd700)]'
                        aria-hidden='true'
                      />
                      <span>{t('08 · Referral & Agent Help Guide')}</span>
                    </Link>
                    <Link
                      to='/docs'
                      hash='referral-enterprise'
                      onClick={() =>
                        syncFromHash('referral-enterprise', {
                          forceScroll: true,
                        })
                      }
                      className='border-border bg-background text-muted-foreground hover:border-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 font-mono text-[11px] tracking-[0.04em] transition-colors'
                    >
                      <span>{t('Enterprise B2B Partner Guide')}</span>
                      <ArrowUpRight className='size-3' aria-hidden='true' />
                    </Link>
                  </div>
                )}
              </div>

              <div className='border-border bg-card flex w-full max-w-md items-center justify-between gap-2 rounded-md border px-3 py-2'>
                <div className='flex min-w-0 items-center gap-2 font-mono text-xs'>
                  <span className='text-muted-foreground shrink-0 text-[11px] uppercase'>
                    {t('docs.page.baseUrlLabel', { defaultValue: 'BASE URL' })}
                  </span>
                  <span className='bg-border h-3 w-px shrink-0' />
                  <code className='text-foreground truncate'>{baseUrl}</code>
                </div>
                <CopyButton
                  value={baseUrl}
                  variant='ghost'
                  size='sm'
                  aria-label={t('docs.page.copyBaseUrl', {
                    defaultValue: 'Copy Base URL',
                  })}
                  className='text-muted-foreground hover:text-foreground h-6 px-2 font-mono text-[11px]'
                  iconClassName='size-3'
                />
              </div>
            </div>
          </div>
        </header>

        {/* Main Content + TOC */}
        <div className='mx-auto max-w-6xl px-4 py-8 md:px-6 lg:grid lg:grid-cols-12 lg:gap-10 lg:py-12'>
          {/* Mobile / Tablet Compact TOC */}
          <nav
            aria-label={t('docs.toc.ariaLabel', {
              defaultValue: 'Documentation sections',
            })}
            className='border-border mb-8 border-b pb-5 lg:hidden'
          >
            <p className='text-muted-foreground mb-3 font-mono text-[11px] font-medium tracking-wider uppercase'>
              {t('docs.toc.heading', { defaultValue: 'On this page' })}
            </p>
            <div className='flex flex-wrap gap-1.5'>
              {visibleSections.map((section) => {
                const isActive = effectiveActiveSection === section.id
                return (
                  <Link
                    key={section.id}
                    to='/docs'
                    hash={section.id}
                    activeOptions={{ includeHash: true }}
                    onClick={() =>
                      syncFromHash(section.id, { forceScroll: true })
                    }
                    data-active={isActive ? 'true' : 'false'}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      isActive
                        ? 'border-foreground bg-muted/60 text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span className='font-mono text-[10px] tabular-nums'>
                      {section.number}
                    </span>
                    <span>
                      {t(section.title.key, {
                        defaultValue: section.title.defaultValue,
                      })}
                    </span>
                  </Link>
                )
              })}
            </div>
          </nav>

          {/* Desktop Left Sticky TOC */}
          <aside className='hidden lg:col-span-3 lg:block'>
            <nav
              aria-label={t('docs.toc.ariaLabel', {
                defaultValue: 'Documentation sections',
              })}
              className='sticky top-20 space-y-3'
            >
              <p className='text-muted-foreground font-mono text-[11px] font-medium tracking-wider uppercase'>
                {t('docs.toc.heading', { defaultValue: 'On this page' })}
              </p>
              <ul className='border-border space-y-1 border-l'>
                {visibleSections.map((section) => {
                  const isActive = effectiveActiveSection === section.id
                  return (
                    <li key={section.id}>
                      <Link
                        to='/docs'
                        hash={section.id}
                        activeOptions={{ includeHash: true }}
                        onClick={() =>
                          syncFromHash(section.id, { forceScroll: true })
                        }
                        data-active={isActive ? 'true' : 'false'}
                        className={cn(
                          'relative -ml-px flex items-center gap-2 border-l-2 py-1.5 pl-3 text-xs leading-snug transition-colors',
                          isActive
                            ? 'border-[var(--rainuo-accent)] font-semibold text-foreground'
                            : 'border-transparent text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span className='font-mono text-[10px] tabular-nums opacity-70'>
                          {section.number}
                        </span>
                        <span className='truncate'>
                          {t(section.title.key, {
                            defaultValue: section.title.defaultValue,
                          })}
                        </span>
                      </Link>
                      {section.id === 'referral-agent' && (
                        <ul className='mt-1 ml-4 space-y-0.5'>
                          {REFERRAL_SUBNAV_LINKS.map((sub) => {
                            const isSubActive =
                              effectiveActiveSection === 'referral-agent' &&
                              referralTab === sub.tab
                            return (
                              <li key={sub.hash}>
                                <Link
                                  to='/docs'
                                  hash={sub.hash}
                                  activeOptions={{ includeHash: true }}
                                  onClick={() =>
                                    syncFromHash(sub.hash, {
                                      forceScroll: true,
                                    })
                                  }
                                  data-active={isSubActive ? 'true' : 'false'}
                                  className={cn(
                                    'block py-1 pl-2 font-mono text-[11px] transition-colors',
                                    isSubActive
                                      ? 'font-semibold text-foreground'
                                      : 'text-muted-foreground hover:text-foreground'
                                  )}
                                >
                                  {t(sub.label)}
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            </nav>
          </aside>

          {/* Anchored Documentation Sections */}
          <main className='min-w-0 space-y-12 lg:col-span-9'>
            {visibleSections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                aria-labelledby={`docs-heading-${section.id}`}
                className='border-border scroll-mt-20 border-b pb-12 last:border-b-0 last:pb-0'
              >
                <div className='flex flex-wrap items-start justify-between gap-3'>
                  <div className='min-w-0'>
                    <div className='text-muted-foreground mb-1.5 flex items-center gap-2 font-mono text-xs'>
                      <span className='tabular-nums'>{section.number}</span>
                      <span aria-hidden='true'>·</span>
                      <Link
                        to='/docs'
                        hash={section.id}
                        onClick={() =>
                          syncFromHash(section.id, { forceScroll: true })
                        }
                        className='hover:text-foreground inline-flex items-center gap-0.5 transition-colors'
                      >
                        <Hash className='size-3' aria-hidden='true' />
                        <span>{section.id}</span>
                      </Link>
                    </div>
                    <h2
                      id={`docs-heading-${section.id}`}
                      className='text-foreground text-xl font-bold tracking-tight md:text-2xl'
                    >
                      {t(section.title.key, {
                        defaultValue: section.title.defaultValue,
                      })}
                    </h2>
                  </div>

                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 shrink-0 gap-1 px-2.5 text-xs'
                    render={<Link to={section.routePath} />}
                  >
                    <span>
                      {t(section.routeLabel.key, {
                        defaultValue: section.routeLabel.defaultValue,
                      })}
                    </span>
                    <ArrowUpRight className='size-3' aria-hidden='true' />
                  </Button>
                </div>

                <p className='text-muted-foreground mt-3 text-sm leading-relaxed'>
                  {t(section.lead.key, {
                    defaultValue: section.lead.defaultValue,
                  })}
                </p>

                {section.id === 'referral-agent' ? (
                  <ReferralAgentGuide
                    activeTab={referralTab}
                    onTabChange={handleReferralTabChange}
                  />
                ) : (
                  <div className='mt-6 space-y-4'>
                    {section.topics.map((topic) => (
                      <article
                        key={topic.id}
                        className='border-border bg-card rounded-lg border p-5'
                      >
                        <h3 className='text-foreground text-sm font-semibold tracking-tight'>
                          {t(topic.title.key, {
                            defaultValue: topic.title.defaultValue,
                          })}
                        </h3>
                        <p className='text-muted-foreground mt-1.5 text-xs leading-relaxed sm:text-sm'>
                          {t(topic.summary.key, {
                            defaultValue: topic.summary.defaultValue,
                          })}
                        </p>

                        {topic.formula && (
                          <div className='border-border bg-background mt-3 rounded-md border px-3 py-2'>
                            <code className='text-foreground font-mono text-xs break-words'>
                              {t(topic.formula.key, {
                                defaultValue: topic.formula.defaultValue,
                              })}
                            </code>
                          </div>
                        )}

                        {topic.rules && topic.rules.length > 0 && (
                          <ul className='mt-3 space-y-1.5'>
                            {topic.rules.map((rule) => (
                              <li
                                key={rule.key}
                                className='text-muted-foreground flex items-start gap-2 text-xs leading-relaxed sm:text-sm'
                              >
                                <span
                                  aria-hidden='true'
                                  className='bg-foreground/40 mt-2 size-1 shrink-0 rounded-full'
                                />
                                <span>
                                  {t(rule.key, {
                                    defaultValue: rule.defaultValue,
                                  })}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </main>
        </div>

        <Footer />
      </div>
    </PublicLayout>
  )
}
