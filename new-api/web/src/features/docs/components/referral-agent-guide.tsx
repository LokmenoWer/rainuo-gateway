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
import {
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  HelpCircle,
  KeyRound,
  Layers,
  Network,
  ReceiptText,
  Rocket,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Users,
  Webhook,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import {
  ENTERPRISE_PILLARS,
  isReferralGuideTabId,
  REFERRAL_COMPARISON_ROWS,
  REFERRAL_CORE_FEATURES,
  REFERRAL_FAQ_ITEMS,
  REFERRAL_IDENTITY_CARDS,
  REFERRAL_QUICKSTART_STEPS,
  type ReferralGuideTabId,
} from '../data/referral-agent-guide'

interface ReferralAgentGuideProps {
  activeTab: ReferralGuideTabId
  onTabChange: (tab: ReferralGuideTabId) => void
}

function getFeatureIcon(featureId: string) {
  switch (featureId) {
    case 'overview-sharing':
      return Share2
    case 'multi-invite-attribution':
      return KeyRound
    case 'team-org-tree':
      return Network
    case 'ledger-statements':
      return ReceiptText
    default:
      return Banknote
  }
}

function getEnterprisePillarIcon(pillarId: string) {
  switch (pillarId) {
    case 'co-branding':
      return Sparkles
    case 'multi-seat-rbac':
      return Users
    case 'quota-allocation':
      return Send
    default:
      return Webhook
  }
}

export function ReferralAgentGuide({
  activeTab,
  onTabChange,
}: ReferralAgentGuideProps) {
  const { t } = useTranslation()

  return (
    <div
      data-testid='referral-agent-guide'
      className='mt-6 space-y-6'
    >
      {/* Top Neo-Brutalist Summary & CTA Banner */}
      <div className='border-border bg-card overflow-hidden rounded-[2px] border'>
        <div className='border-border bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2'>
          <div className='flex items-center gap-2'>
            <span
              className='size-2 bg-[var(--lyber-accent,#ffd700)]'
              aria-hidden='true'
            />
            <span className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
              {t('DUAL-MODE DISTRIBUTION // PERSONAL + ENTERPRISE B2B')}
            </span>
          </div>
          <span className='lyber-flag'>
            {t('PUBLIC PARTNER GUIDE')}
          </span>
        </div>

        <div className='flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between'>
          <div className='max-w-2xl space-y-1.5'>
            <h3 className='font-display text-foreground text-base font-extrabold tracking-[-0.03em] md:text-lg'>
              {t(
                'Grow from one-click referrals to a multi-seat B2B AI distribution business'
              )}
            </h3>
            <p className='text-muted-foreground text-xs leading-relaxed sm:text-sm'>
              {t(
                'One unified Referral Center serves everyday users, Personal Agents, and Enterprise Partners—with transparent attribution, auditable ledgers, atomic-escrow payouts, and seamless in-place upgrades.'
              )}
            </p>
          </div>

          <div className='flex shrink-0 flex-wrap items-center gap-2'>
            <Button
              size='sm'
              render={<Link to='/affiliate' />}
              className='rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.05em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
            >
              <span>{t('Open Referral Center')}</span>
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Button>
            <Button
              variant='outline'
              size='sm'
              render={<Link to='/sign-up' />}
              className='rounded-[2px] font-mono text-xs uppercase'
            >
              <span>{t('Sign Up with Invite')}</span>
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Button>
          </div>
        </div>
      </div>

      {/* Interactive Guide Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (isReferralGuideTabId(value)) {
            onTabChange(value)
          }
        }}
        className='space-y-5'
      >
        <TabsList className='w-full justify-start overflow-x-auto'>
          <TabsTrigger
            value='overview'
            className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
          >
            <Rocket className='size-3.5' aria-hidden='true' />
            {t('Overview & Quick Start')}
          </TabsTrigger>
          <TabsTrigger
            value='features'
            className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
          >
            <Layers className='size-3.5' aria-hidden='true' />
            {t('Core Features')}
          </TabsTrigger>
          <TabsTrigger
            value='enterprise'
            className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
          >
            <Building2 className='size-3.5' aria-hidden='true' />
            {t('Personal vs. Enterprise')}
          </TabsTrigger>
          <TabsTrigger
            value='faq'
            className='flex-none font-mono text-xs tracking-[0.06em] uppercase'
          >
            <HelpCircle className='size-3.5' aria-hidden='true' />
            {t('Referral FAQs')}
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Overview & 3-Step Quick Start */}
        <TabsContent value='overview' className='space-y-6'>
          {/* 3-Identity Overview Grid */}
          <div className='space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='lyber-eyebrow'>
                {t('WHO IT IS FOR // THREE IDENTITY TIERS')}
              </p>
              <span className='text-muted-foreground font-mono text-[11px]'>
                {t('01 USER · 02 PERSONAL AGENT · 03 ENTERPRISE PARTNER')}
              </span>
            </div>

            <div className='grid grid-cols-1 gap-4 md:grid-cols-3'>
              {REFERRAL_IDENTITY_CARDS.map((card) => (
                <article
                  key={card.id}
                  className={cn(
                    'border-border bg-card flex flex-col justify-between gap-4 rounded-[2px] border p-5',
                    card.highlighted &&
                      'border-[var(--rainuo-accent)] ring-1 ring-[var(--rainuo-accent)]/25'
                  )}
                >
                  <div className='space-y-3'>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground font-mono text-xs font-semibold tabular-nums'>
                        {card.index}
                      </span>
                      <Badge
                        variant={card.highlighted ? 'default' : 'outline'}
                        className={cn(
                          'rounded-[2px] font-mono text-[10px] tracking-[0.06em] uppercase',
                          card.highlighted &&
                            'border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] text-[#0b0b0a]'
                        )}
                      >
                        {t(card.badge)}
                      </Badge>
                    </div>

                    <div>
                      <h4 className='font-display text-foreground text-base font-extrabold tracking-[-0.03em]'>
                        {t(card.title)}
                      </h4>
                      <p className='text-muted-foreground mt-1.5 text-xs leading-relaxed'>
                        {t(card.summary)}
                      </p>
                    </div>

                    <ul className='border-border space-y-2 border-t pt-3'>
                      {card.highlights.map((highlight) => (
                        <li
                          key={highlight}
                          className='text-muted-foreground flex items-start gap-2 text-xs leading-relaxed'
                        >
                          <CheckCircle2
                            className='text-foreground mt-0.5 size-3.5 shrink-0'
                            aria-hidden='true'
                          />
                          <span>{t(highlight)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ))}
            </div>
          </div>

          {/* 3-Step Quick Start */}
          <div className='border-border bg-card overflow-hidden rounded-[2px] border'>
            <div className='border-border bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
              <span className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
                {t('3-STEP QUICK START')}
              </span>
              <span className='text-muted-foreground font-mono text-[11px] uppercase'>
                {t('LIVE IN MINUTES')}
              </span>
            </div>

            <div className='divide-border grid grid-cols-1 divide-y md:grid-cols-3 md:divide-x md:divide-y-0'>
              {REFERRAL_QUICKSTART_STEPS.map((item) => (
                <div key={item.id} className='space-y-2 p-5'>
                  <span className='lyber-flag'>{t(item.step)}</span>
                  <h4 className='font-display text-foreground pt-1 text-sm font-extrabold tracking-[-0.02em]'>
                    {t(item.title)}
                  </h4>
                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t(item.description)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </TabsContent>

        {/* TAB 2: Core Features Walkthrough */}
        <TabsContent value='features' className='space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <p className='lyber-eyebrow'>
              {t('CORE CAPABILITIES // END-TO-END WORKFLOW')}
            </p>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {t('F1 — F5 · SHARED BY PERSONAL & ENTERPRISE')}
            </span>
          </div>

          <div className='space-y-4'>
            {REFERRAL_CORE_FEATURES.map((feature) => {
              const Icon = getFeatureIcon(feature.id)
              return (
                <article
                  key={feature.id}
                  className='border-border bg-card rounded-[2px] border p-5'
                >
                  <div className='flex flex-wrap items-start justify-between gap-3'>
                    <div className='flex items-start gap-3'>
                      <span className='border-border bg-muted/50 text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-[2px] border font-mono text-xs font-semibold'>
                        {feature.code}
                      </span>
                      <div>
                        <div className='flex items-center gap-2'>
                          <Icon
                            className='text-muted-foreground size-4 shrink-0'
                            aria-hidden='true'
                          />
                          <h4 className='font-display text-foreground text-sm font-extrabold tracking-[-0.02em] sm:text-base'>
                            {t(feature.title)}
                          </h4>
                        </div>
                        <p className='text-muted-foreground mt-1 text-xs leading-relaxed sm:text-sm'>
                          {t(feature.summary)}
                        </p>
                      </div>
                    </div>

                    <code className='border-border bg-background text-muted-foreground rounded-[2px] border px-2 py-1 font-mono text-[11px]'>
                      {t(feature.specChip)}
                    </code>
                  </div>

                  <ul className='border-border mt-4 space-y-2 border-t pt-3.5'>
                    {feature.bullets.map((bullet) => (
                      <li
                        key={bullet}
                        className='text-muted-foreground flex items-start gap-2 text-xs leading-relaxed sm:text-sm'
                      >
                        <span
                          aria-hidden='true'
                          className='mt-2 size-1.5 shrink-0 bg-[var(--rainuo-accent)]'
                        />
                        <span>{t(bullet)}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              )
            })}
          </div>
        </TabsContent>

        {/* TAB 3: Personal vs. Enterprise B2B Partner Guide */}
        <TabsContent value='enterprise' className='space-y-6'>
          {/* Seamless In-Place Upgrade Callout */}
          <div className='border-border bg-card overflow-hidden rounded-[2px] border'>
            <div className='flex flex-col gap-3 border-l-4 border-l-[var(--lyber-accent,#ffd700)] p-5 sm:flex-row sm:items-center sm:justify-between'>
              <div className='space-y-1'>
                <div className='flex items-center gap-2'>
                  <ShieldCheck
                    className='text-foreground size-4 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                    {t('Seamless Personal → Enterprise In-Place Upgrade')}
                  </span>
                </div>
                <p className='text-muted-foreground text-xs leading-relaxed sm:text-sm'>
                  {t(
                    'Start fast as a Personal Agent and upgrade in-place to Enterprise Partner anytime from /affiliate. Your multi-level referral lineage, active invite codes, available and escrowed balances, and full commission history stay 100% intact with zero migration downtime.'
                  )}
                </p>
              </div>
              <Button
                size='sm'
                render={<Link to='/affiliate' />}
                className='w-fit shrink-0 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.05em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              >
                <span>{t('Apply / Upgrade')}</span>
                <ArrowUpRight className='size-3.5' aria-hidden='true' />
              </Button>
            </div>
          </div>

          {/* Identity Comparison Table */}
          <div className='border-border bg-card overflow-hidden rounded-[2px] border'>
            <div className='border-border bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5'>
              <span className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
                {t('IDENTITY TIERS & CAPABILITY MATRIX')}
              </span>
              <span className='text-muted-foreground font-mono text-[11px] uppercase'>
                {t('USER VS. PERSONAL VS. ENTERPRISE')}
              </span>
            </div>

            <div className='overflow-x-auto'>
              <table className='w-full border-collapse text-left text-xs'>
                <thead>
                  <tr className='border-border text-muted-foreground border-b font-mono text-[11px] tracking-[0.06em] uppercase'>
                    <th className='px-4 py-2.5 font-semibold'>
                      {t('Capability')}
                    </th>
                    <th className='px-4 py-2.5 font-semibold'>
                      {t('Ordinary User')}
                    </th>
                    <th className='px-4 py-2.5 font-semibold'>
                      {t('Personal Agent')}
                    </th>
                    <th className='bg-[var(--rainuo-accent-muted)] px-4 py-2.5 font-semibold text-foreground'>
                      {t('Enterprise Partner')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {REFERRAL_COMPARISON_ROWS.map((row) => (
                    <tr
                      key={row.id}
                      className='border-border border-b last:border-b-0'
                    >
                      <td className='text-foreground px-4 py-3 font-medium'>
                        {t(row.capability)}
                      </td>
                      <td className='text-muted-foreground px-4 py-3'>
                        {t(row.ordinaryUser)}
                      </td>
                      <td className='text-muted-foreground px-4 py-3'>
                        {t(row.personalAgent)}
                      </td>
                      <td className='bg-[var(--rainuo-accent-muted)]/40 text-foreground px-4 py-3 font-medium'>
                        {t(row.enterprisePartner)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 4 Enterprise B2B Pillars */}
          <div className='space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='lyber-eyebrow'>
                {t('FOUR ENTERPRISE B2B PARTNER PILLARS')}
              </p>
              <span className='text-muted-foreground font-mono text-[11px]'>
                {t('E1 BRANDING · E2 RBAC · E3 ALLOCATION · E4 WEBHOOKS')}
              </span>
            </div>

            <div className='grid grid-cols-1 gap-4 md:grid-cols-2'>
              {ENTERPRISE_PILLARS.map((pillar) => {
                const Icon = getEnterprisePillarIcon(pillar.id)
                return (
                  <article
                    key={pillar.id}
                    className='border-border bg-card flex flex-col justify-between gap-3 rounded-[2px] border p-5'
                  >
                    <div className='space-y-2.5'>
                      <div className='flex items-center justify-between gap-2'>
                        <span className='lyber-flag'>{pillar.code}</span>
                        <Icon
                          className='text-muted-foreground size-4 shrink-0'
                          aria-hidden='true'
                        />
                      </div>
                      <h4 className='font-display text-foreground text-sm font-extrabold tracking-[-0.02em] sm:text-base'>
                        {t(pillar.title)}
                      </h4>
                      <div className='border-border bg-background rounded-[2px] border px-2.5 py-1.5'>
                        <code className='text-foreground font-mono text-[11px] break-all'>
                          {pillar.spec}
                        </code>
                      </div>
                      <p className='text-muted-foreground text-xs leading-relaxed'>
                        {t(pillar.description)}
                      </p>
                      <ul className='border-border space-y-1.5 border-t pt-2.5'>
                        {pillar.details.map((detail) => (
                          <li
                            key={detail}
                            className='text-muted-foreground flex items-start gap-2 text-xs leading-relaxed'
                          >
                            <span
                              aria-hidden='true'
                              className='mt-1.5 size-1.5 shrink-0 bg-[var(--rainuo-accent)]'
                            />
                            <span>{t(detail)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        </TabsContent>

        {/* TAB 4: Referral & Agent FAQs */}
        <TabsContent value='faq' className='space-y-4'>
          <div className='border-border bg-card overflow-hidden rounded-[2px] border'>
            <div className='border-border bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
              <span className='text-foreground font-mono text-[11px] font-semibold tracking-[0.1em] uppercase'>
                {t('REFERRAL & AGENT FREQUENTLY ASKED QUESTIONS')}
              </span>
              <span className='text-muted-foreground font-mono text-[11px] tabular-nums uppercase'>
                {`Q1 — Q${REFERRAL_FAQ_ITEMS.length}`}
              </span>
            </div>

            <Accordion
              defaultValue={[REFERRAL_FAQ_ITEMS[0].id]}
              className='w-full'
            >
              {REFERRAL_FAQ_ITEMS.map((item) => (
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
                      <span className='font-display text-foreground text-sm font-bold tracking-tight'>
                        {t(item.question)}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className='px-5 pt-0 pb-4 pl-[3.25rem]'>
                    <p className='text-muted-foreground text-xs leading-relaxed sm:text-sm'>
                      {t(item.answer)}
                    </p>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
