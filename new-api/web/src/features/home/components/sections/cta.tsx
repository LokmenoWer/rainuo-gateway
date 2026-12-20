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
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { LyberHalftoneArt } from '../lyber-halftone-art'

interface CTAProps {
  className?: string
  isAuthenticated?: boolean
}

export function CTA(props: CTAProps) {
  const { t } = useTranslation()

  const titleLine1 = props.isAuthenticated
    ? t('rainuo.cta.authTitleLine1')
    : t('rainuo.cta.titleLine1')
  const titleLine2 = props.isAuthenticated
    ? t('rainuo.cta.authTitleLine2')
    : t('rainuo.cta.titleLine2')
  const description = props.isAuthenticated
    ? t('rainuo.cta.authDesc')
    : t('rainuo.cta.desc')
  const primaryTo = props.isAuthenticated ? '/keys' : '/sign-up'
  const primaryLabel = props.isAuthenticated
    ? t('rainuo.cta.authPrimaryBtn')
    : t('rainuo.cta.primaryBtn')
  const secondaryTo = props.isAuthenticated ? '/playground' : '/pricing'
  const secondaryLabel = props.isAuthenticated
    ? t('rainuo.cta.authSecondaryBtn')
    : t('rainuo.cta.secondaryBtn')

  return (
    <section
      className={cn(
        'bg-background relative z-10 px-5 py-14 sm:px-8 lg:px-10 lg:py-16',
        props.className
      )}
    >
      <div className='relative overflow-hidden border border-[#282824] bg-[#0b0b0a] px-6 py-10 text-[#f5f5f0] sm:px-10 sm:py-12 dark:border-[#ffd700]/40 dark:bg-[#141412]'>
        <LyberHalftoneArt
          variant='cta'
          className='absolute right-0 bottom-0 h-36 w-72 text-[#f5f5f0]/20'
        />

        <div className='relative z-10 flex flex-col justify-between gap-8 lg:flex-row lg:items-end'>
          <div className='max-w-2xl'>
            <div className='mb-3 flex items-center gap-2 font-mono text-[11px] tracking-[0.12em] text-[#ffd700] uppercase'>
              <span aria-hidden='true' className='size-2 bg-[#ffd700]' />
              <span>{t('rainuo.cta.eyebrow')}</span>
            </div>
            <h2 className='font-display text-2xl leading-[1.06] font-extrabold tracking-[-0.03em] text-[#f5f5f0] sm:text-3xl lg:text-4xl'>
              {titleLine1} {titleLine2}
            </h2>
            <p className='mt-4 max-w-xl text-sm leading-relaxed text-[#f5f5f0]/75 sm:text-[15px]'>
              {description}
            </p>
          </div>

          <div className='flex shrink-0 flex-wrap items-center gap-3'>
            <Button
              className='h-10 rounded-none border border-transparent bg-[var(--lyber-accent,#ffd700)] px-5 font-mono text-xs font-semibold tracking-[0.08em] text-[var(--lyber-ink-on-accent,#0b0b0a)] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
              render={<Link to={primaryTo} />}
            >
              <span>{primaryLabel}</span>
              <ArrowRight className='ml-1.5 size-3.5' />
            </Button>
            <Button
              variant='outline'
              className='h-10 rounded-none border-[#f5f5f0]/30 bg-transparent px-5 font-mono text-xs font-medium tracking-[0.08em] text-[#f5f5f0] uppercase hover:bg-[#f5f5f0]/10 hover:text-[#f5f5f0] dark:border-[#f5f5f0]/30 dark:bg-transparent dark:hover:bg-[#f5f5f0]/10'
              render={<Link to={secondaryTo} />}
            >
              <span>{secondaryLabel}</span>
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
