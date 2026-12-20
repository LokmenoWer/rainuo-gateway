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
import { Link, useLocation } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import { SystemUpdateAction } from '@/features/system-update/system-update-action'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import { cn } from '@/lib/utils'

import { resolveSidebarView } from '../lib/sidebar-view-registry'
import { checkIsActive } from '../lib/url-utils'
import type { NavGroup, TopNavLink } from '../types'
import { Header } from './header'

type BreadcrumbSegment = {
  label: string
  href?: string
}

function getItemBaseSegment(url: unknown): string | null {
  if (typeof url !== 'string' || !url.startsWith('/')) {
    return null
  }
  const firstSegment = url.split('/')[1]
  return firstSegment ? `/${firstSegment}` : null
}

function findMatchingGroupTrail(
  pathname: string,
  navGroups: NavGroup[]
): BreadcrumbSegment[] {
  for (const group of navGroups) {
    for (const item of group.items) {
      if (item.type === 'chat-presets') {
        if (pathname.startsWith('/chat')) {
          return [{ label: group.title }, { label: item.title }]
        }
        continue
      }

      if ('items' in item && item.items) {
        const matchedSub = item.items.find((subItem) =>
          checkIsActive(pathname, subItem)
        )
        if (matchedSub) {
          return [
            { label: group.title },
            { label: item.title },
            { label: matchedSub.title },
          ]
        }
        continue
      }

      if (checkIsActive(pathname, item)) {
        return [{ label: group.title }, { label: item.title }]
      }
    }
  }

  // Fallback to top-level path segment prefix when viewing sub-routes (e.g. /models/*)
  const firstSegment = pathname.split('/')[1]
  if (!firstSegment) {
    return []
  }
  const prefix = `/${firstSegment}`
  for (const group of navGroups) {
    for (const item of group.items) {
      if (
        !('items' in item) &&
        item.url &&
        getItemBaseSegment(item.url) === prefix
      ) {
        return [{ label: group.title }, { label: item.title }]
      }
    }
  }

  return []
}

function resolveHeaderBreadcrumbs(
  pathname: string,
  rootGroups: NavGroup[],
  t: TFunction
): BreadcrumbSegment[] {
  const normalizedPath =
    pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const nestedView = resolveSidebarView(normalizedPath)

  if (nestedView) {
    const viewGroups = nestedView.getNavGroups(t, {})
    const nestedTrail = findMatchingGroupTrail(normalizedPath, viewGroups)
    if (nestedTrail.length > 0) {
      if (nestedView.id === 'system-settings') {
        return [
          { label: t('System Settings'), href: '/system-settings/site' },
          ...nestedTrail.slice(1),
        ]
      }
      return nestedTrail
    }
    if (nestedView.id === 'system-settings') {
      return [{ label: t('System Settings') }]
    }
  }

  const rootTrail = findMatchingGroupTrail(normalizedPath, rootGroups)
  if (rootTrail.length > 0) {
    return rootTrail
  }

  return [{ label: t('Console') }]
}

function renderBreadcrumbContent(crumb: BreadcrumbSegment, isLast: boolean) {
  if (isLast) {
    return (
      <BreadcrumbPage className='text-foreground truncate font-mono text-xs font-semibold tracking-[0.04em] uppercase'>
        {crumb.label}
      </BreadcrumbPage>
    )
  }
  if (crumb.href) {
    return (
      <BreadcrumbLink
        className='truncate font-mono text-xs tracking-[0.04em] uppercase'
        render={<Link to={crumb.href} />}
      >
        {crumb.label}
      </BreadcrumbLink>
    )
  }
  return (
    <span className='text-muted-foreground truncate font-mono text-xs tracking-[0.04em] uppercase'>
      {crumb.label}
    </span>
  )
}

/**
 * General application Header component
 * Fixed 48px solid header with breadcrumbs on the left and search, theme switch, and profile dropdown on the right.
 */
type AppHeaderProps = {
  navLinks?: TopNavLink[]
  showTopNav?: boolean
  leftContent?: React.ReactNode
  showSearch?: boolean
  rightContent?: React.ReactNode
  showNotifications?: boolean
  showConfigDrawer?: boolean
  showProfileDropdown?: boolean
}

export function AppHeader(props: AppHeaderProps) {
  const showSearch = props.showSearch ?? true
  const showProfileDropdown = props.showProfileDropdown ?? true

  const { t } = useTranslation()
  const pathname = useLocation({ select: (location) => location.pathname })
  const sidebarData = useSidebarData()
  const breadcrumbs = resolveHeaderBreadcrumbs(
    pathname,
    sidebarData.navGroups,
    t
  )

  return (
    <Header>
      <Separator
        orientation='vertical'
        className='mx-0.5 h-4 shrink-0 data-vertical:self-auto'
      />

      <div className='flex min-w-0 flex-1 items-center gap-2'>
        <Breadcrumb className='min-w-0'>
          <BreadcrumbList className='flex-nowrap text-[13px]'>
            {breadcrumbs.map((crumb, index) => {
              const isLast = index === breadcrumbs.length - 1
              return (
                <Fragment
                  key={
                    crumb.href ? `${crumb.label}:${crumb.href}` : crumb.label
                  }
                >
                  {index > 0 && (
                    <BreadcrumbSeparator className='text-muted-foreground/60 hidden font-mono text-xs sm:inline-flex'>
                      /
                    </BreadcrumbSeparator>
                  )}
                  <BreadcrumbItem
                    className={cn(
                      'min-w-0',
                      !isLast && 'hidden sm:inline-flex'
                    )}
                  >
                    {renderBreadcrumbContent(crumb, isLast)}
                  </BreadcrumbItem>
                </Fragment>
              )
            })}
          </BreadcrumbList>
        </Breadcrumb>

        {props.leftContent ? (
          <div className='ms-2 flex items-center'>{props.leftContent}</div>
        ) : null}
      </div>

      {props.rightContent ?? (
        <div className='ms-auto flex shrink-0 items-center gap-1.5'>
          {showSearch && (
            <Search className='w-8 flex-none [&>span]:hidden sm:[&>span]:inline' />
          )}
          <SystemUpdateAction />
          <ThemeSwitch />
          {showProfileDropdown && <ProfileDropdown />}
        </div>
      )}
    </Header>
  )
}
