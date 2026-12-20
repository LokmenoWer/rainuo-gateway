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
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { LanguageSwitcher } from '@/components/language-switcher'
import { ThemeSwitch } from '@/components/theme-switch'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { defaultTopNavLinks } from '../config/top-nav.config'
import type { TopNavLink } from '../types'
import { HeaderLogo } from './header-logo'
import { MobileDrawer } from './mobile-drawer'
import { PublicNavigation } from './public-navigation'

const AUTH_PROMPT_SECONDS = 5

type AuthPromptTarget = {
  title: string
  href: string
}

export interface PublicHeaderProps {
  navLinks?: TopNavLink[]
  mobileLinks?: TopNavLink[]
  navContent?: React.ReactNode
  showThemeSwitch?: boolean
  showLanguageSwitcher?: boolean
  logo?: React.ReactNode
  siteName?: string
  homeUrl?: string
  leftContent?: React.ReactNode
  rightContent?: React.ReactNode
  showNavigation?: boolean
  showAuthButtons?: boolean
  showNotifications?: boolean
  className?: string
}

export function PublicHeader(props: PublicHeaderProps) {
  const navLinks = props.navLinks ?? defaultTopNavLinks
  const showThemeSwitch = props.showThemeSwitch ?? true
  const showLanguageSwitcher = props.showLanguageSwitcher ?? true
  const showNavigation = props.showNavigation ?? true
  const showAuthButtons = props.showAuthButtons ?? true
  const homeUrl = props.homeUrl ?? '/'

  const { t } = useTranslation()
  const navigate = useNavigate()
  const [authPromptTarget, setAuthPromptTarget] =
    useState<AuthPromptTarget | null>(null)
  const [authPromptSecondsLeft, setAuthPromptSecondsLeft] =
    useState(AUTH_PROMPT_SECONDS)

  const { auth } = useAuthStore()
  const {
    systemName,
    logo: systemLogo,
    loading,
    logoLoaded,
  } = useSystemConfig()
  const dynamicLinks = useTopNavLinks()

  const isAuthenticated = Boolean(auth.user)
  const normalizedSystemName =
    systemName && systemName !== 'New API' ? systemName : 'Rainuo'
  const displaySiteName = props.siteName || normalizedSystemName
  const links = dynamicLinks.length > 0 ? dynamicLinks : navLinks
  const mobileLinks = props.mobileLinks ?? links

  let logoContent: ReactNode = (
    <HeaderLogo
      src={systemLogo}
      alt={displaySiteName}
      loading={loading}
      logoLoaded={logoLoaded}
      className='size-6'
    />
  )
  if (props.logo) {
    logoContent = props.logo
  }
  if (loading) {
    logoContent = <Skeleton className='size-6 rounded-md' />
  }

  useEffect(() => {
    if (!authPromptTarget) return

    const intervalId = window.setInterval(() => {
      setAuthPromptSecondsLeft((seconds) => Math.max(seconds - 1, 0))
    }, 1000)

    const timeoutId = window.setTimeout(() => {
      const redirect = authPromptTarget.href
      setAuthPromptTarget(null)
      navigate({ to: '/sign-in', search: { redirect } })
    }, AUTH_PROMPT_SECONDS * 1000)

    return () => {
      window.clearInterval(intervalId)
      window.clearTimeout(timeoutId)
    }
  }, [authPromptTarget, navigate])

  const closeAuthPrompt = useCallback(() => {
    setAuthPromptTarget(null)
    setAuthPromptSecondsLeft(AUTH_PROMPT_SECONDS)
  }, [])

  const navigateToSignIn = useCallback(() => {
    const redirect = authPromptTarget?.href || '/'
    setAuthPromptTarget(null)
    navigate({ to: '/sign-in', search: { redirect } })
  }, [authPromptTarget?.href, navigate])

  const handleNavLinkClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>, link: TopNavLink) => {
      if (link.disabled) {
        event.preventDefault()
        return
      }

      if (link.requiresAuth) {
        event.preventDefault()
        setAuthPromptSecondsLeft(AUTH_PROMPT_SECONDS)
        setAuthPromptTarget({
          title: t(link.title),
          href: link.href,
        })
      }
    },
    [t]
  )

  const renderPrimaryAction = () => {
    if (!showAuthButtons) return null
    if (loading) {
      return <Skeleton className='h-8 w-20 rounded-[2px]' />
    }
    const target = isAuthenticated ? '/dashboard' : '/sign-in'
    const label = isAuthenticated ? t('Console') : t('Sign in')
    return (
      <Button
        size='sm'
        className='rounded-[2px] px-3.5 text-xs tracking-[0.06em] uppercase'
        render={<Link to={target} />}
      >
        {label}
      </Button>
    )
  }

  return (
    <>
      <header
        className={cn(
          'bg-background border-border fixed inset-x-0 top-0 z-50 h-14 w-full border-b',
          props.className
        )}
      >
        <div className='mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 md:px-6'>
          <div className='flex min-w-0 items-center gap-6'>
            <Link
              to={homeUrl}
              className='text-foreground flex min-w-0 items-center gap-2.5'
            >
              <div className='flex size-6 shrink-0 items-center justify-center'>
                {logoContent}
              </div>
              <span
                className='font-display max-w-44 truncate text-sm font-extrabold tracking-[-0.03em] uppercase'
                title={displaySiteName}
              >
                {loading ? <Skeleton className='h-4 w-16' /> : displaySiteName}
              </span>
            </Link>

            {props.leftContent}
            {showNavigation &&
              (props.navContent ?? (
                <PublicNavigation
                  links={links}
                  onLinkClick={handleNavLinkClick}
                />
              ))}
          </div>

          {props.rightContent ?? (
            <div className='flex shrink-0 items-center gap-1.5'>
              {showLanguageSwitcher && <LanguageSwitcher />}
              {showThemeSwitch && <ThemeSwitch />}
              <div className='hidden lg:flex'>{renderPrimaryAction()}</div>
              <div className='flex items-center lg:hidden'>
                <MobileDrawer
                  homeUrl={homeUrl}
                  displayLogo={logoContent}
                  displaySiteName={displaySiteName}
                  loading={loading}
                  links={mobileLinks}
                  showAuthButtons={showAuthButtons}
                  isAuthenticated={isAuthenticated}
                  onLinkClick={handleNavLinkClick}
                />
              </div>
            </div>
          )}
        </div>
      </header>

      <Dialog
        open={!!authPromptTarget}
        onOpenChange={(open) => {
          if (!open) {
            closeAuthPrompt()
          }
        }}
        title={t('Sign in required')}
        description={t('Please sign in to view {{module}}.', {
          module: authPromptTarget?.title || '',
        })}
        contentClassName='sm:max-w-md'
        contentHeight='auto'
        footer={
          <>
            <Button variant='outline' onClick={closeAuthPrompt}>
              {t('Cancel')}
            </Button>
            <Button onClick={navigateToSignIn}>{t('Sign in now')}</Button>
          </>
        }
      >
        <div className='bg-muted/40 text-muted-foreground rounded-lg px-3 py-2 text-sm'>
          {t('Redirecting to sign in in {{seconds}} seconds.', {
            seconds: authPromptSecondsLeft,
          })}
        </div>
      </Dialog>
    </>
  )
}
