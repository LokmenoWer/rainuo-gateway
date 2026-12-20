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
import { Menu, X } from 'lucide-react'
import type * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { DEFAULT_SYSTEM_NAME } from '@/lib/constants'

import type { TopNavLink } from '../types'
import { NavLinkList } from './nav-link-item'
import { RainuoMark } from './rainuo-mark'

export interface MobileDrawerProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  isOpen?: boolean
  onClose?: () => void
  homeUrl?: string
  displayLogo?: React.ReactNode
  displaySiteName?: string
  loading?: boolean
  links?: TopNavLink[]
  mobileLinksList?: TopNavLink[]
  showAuthButtons?: boolean
  isAuthenticated?: boolean
  onLinkClick?: (
    event: React.MouseEvent<HTMLAnchorElement>,
    link: TopNavLink
  ) => void
}

/**
 * Minimal slide-over mobile navigation drawer built on the shared Sheet primitive.
 */
export function MobileDrawer(props: MobileDrawerProps) {
  const { t } = useTranslation()
  const [internalOpen, setInternalOpen] = useState(false)
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const controlledOpen = props.open ?? props.isOpen
  const isOpen = controlledOpen ?? internalOpen

  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) {
      setInternalOpen(nextOpen)
    }
    props.onOpenChange?.(nextOpen)
    if (!nextOpen) {
      props.onClose?.()
    }
  }

  const closeDrawer = () => setOpen(false)
  const homeUrl = props.homeUrl ?? '/'
  const siteName = props.displaySiteName ?? DEFAULT_SYSTEM_NAME
  const links = props.links ?? props.mobileLinksList ?? []
  const showAuthButtons = props.showAuthButtons ?? true
  const isAuthenticated = props.isAuthenticated ?? false

  const handleNavClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    link: TopNavLink
  ) => {
    props.onLinkClick?.(event, link)
    closeDrawer()
  }

  const primaryHref = isAuthenticated ? '/dashboard' : '/sign-in'
  const primaryLabel = isAuthenticated ? t('Console') : t('Sign in')

  return (
    <Sheet open={isOpen} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-8'
            aria-label={t('Toggle navigation menu')}
            aria-expanded={isOpen}
          />
        }
      >
        <Menu className='size-4' aria-hidden='true' />
      </SheetTrigger>

      <SheetContent
        side='right'
        showCloseButton={false}
        className='bg-background border-border flex w-full max-w-xs flex-col justify-between gap-0 border-l p-0 shadow-none'
      >
        <SheetHeader className='border-border flex flex-row items-center justify-between border-b px-4 py-3'>
          <Link
            to={homeUrl}
            onClick={closeDrawer}
            className='text-foreground flex min-w-0 items-center gap-2'
          >
            <span className='size-5 shrink-0'>
              {props.displayLogo ?? <RainuoMark alt={siteName} />}
            </span>
            <span className='font-display truncate text-sm font-extrabold tracking-[-0.03em] uppercase'>
              {siteName}
            </span>
          </Link>
          <SheetTitle className='sr-only'>{siteName}</SheetTitle>
          <SheetDescription className='sr-only'>
            {t('Header navigation')}
          </SheetDescription>
          <Button
            type='button'
            variant='ghost'
            size='icon-sm'
            onClick={closeDrawer}
            aria-label={t('Close menu')}
          >
            <X className='size-4' aria-hidden='true' />
          </Button>
        </SheetHeader>

        <nav
          aria-label={t('Header navigation')}
          className='flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4'
        >
          {props.loading ? (
            <div className='flex flex-col gap-2'>
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className='h-8 w-full rounded-[2px]' />
              ))}
            </div>
          ) : (
            <NavLinkList
              links={links}
              activePathname={pathname}
              variant='vertical'
              onLinkClick={handleNavClick}
              itemClassName='flex items-center rounded-[2px] px-3 py-2.5 font-mono text-xs tracking-[0.08em] uppercase'
            />
          )}
        </nav>

        {showAuthButtons && (
          <div className='border-border border-t p-4'>
            <Button
              className='w-full rounded-[2px] text-xs tracking-[0.06em] uppercase'
              render={<Link to={primaryHref} onClick={closeDrawer} />}
            >
              {primaryLabel}
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
