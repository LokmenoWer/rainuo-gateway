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
import type * as React from 'react'

import { cn } from '@/lib/utils'

import type { TopNavLink } from '../types'

interface NavLinkItemProps {
  link: TopNavLink
  isActive?: boolean
  variant?: 'vertical' | 'horizontal'
  className?: string
  onClick?: (
    event: React.MouseEvent<HTMLAnchorElement>,
    link: TopNavLink
  ) => void
}

/**
 * Renders a single navigation link (internal or external).
 * Vertical active items render a left 2px `--rainuo-accent` indicator without a solid background pill.
 */
export function NavLinkItem(props: NavLinkItemProps) {
  const isActive = props.isActive ?? props.link.isActive ?? false
  const variant = props.variant ?? 'vertical'
  const showLeftIndicator = variant === 'vertical' && isActive

  const linkClassName = cn(
    'relative transition-colors duration-150',
    variant === 'horizontal' && 'shrink-0 whitespace-nowrap',
    isActive
      ? 'font-semibold text-foreground'
      : 'text-muted-foreground hover:text-foreground',
    showLeftIndicator &&
      'ps-2.5 before:pointer-events-none before:absolute before:inset-y-1 before:start-0 before:w-[2px] before:rounded-full before:bg-[var(--rainuo-accent)]',
    props.link.disabled && 'pointer-events-none opacity-50',
    props.className
  )

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (props.link.disabled) {
      event.preventDefault()
      return
    }
    props.onClick?.(event, props.link)
  }

  if (props.link.external) {
    return (
      <a
        href={props.link.href}
        target='_blank'
        rel='noopener noreferrer'
        aria-current={isActive ? 'page' : undefined}
        aria-disabled={props.link.disabled}
        tabIndex={props.link.disabled ? -1 : undefined}
        onClick={handleClick}
        className={linkClassName}
      >
        {props.link.title}
      </a>
    )
  }

  const [toPath, hash] = props.link.href.split('#', 2)

  return (
    <Link
      to={toPath || '/'}
      hash={hash}
      aria-current={isActive ? 'page' : undefined}
      disabled={props.link.disabled}
      onClick={handleClick}
      className={linkClassName}
    >
      {props.link.title}
    </Link>
  )
}

interface NavLinkListProps {
  links: TopNavLink[]
  activePathname?: string
  variant?: 'vertical' | 'horizontal'
  className?: string
  itemClassName?: string
  onLinkClick?: (
    event: React.MouseEvent<HTMLAnchorElement>,
    link: TopNavLink
  ) => void
}

function isNavLinkActive(
  link: TopNavLink,
  activePathname?: string
): boolean | undefined {
  if (!activePathname) {
    return link.isActive
  }
  const baseHref = link.href.split('#', 1)[0]?.split('?', 1)[0] || link.href
  if (baseHref === '/') {
    return activePathname === '/'
  }
  return (
    activePathname === baseHref || activePathname.startsWith(`${baseHref}/`)
  )
}

/**
 * Renders a list of navigation links.
 */
export function NavLinkList(props: NavLinkListProps) {
  return (
    <>
      {props.links.map((link) => {
        const isActive = isNavLinkActive(link, props.activePathname)
        return (
          <NavLinkItem
            key={`${link.title}:${link.href}`}
            link={link}
            isActive={isActive}
            variant={props.variant}
            onClick={props.onLinkClick}
            className={cn(props.className, props.itemClassName)}
          />
        )
      })}
    </>
  )
}
