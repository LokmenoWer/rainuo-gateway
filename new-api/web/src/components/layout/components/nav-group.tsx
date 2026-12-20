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
import { ChevronRight } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'

import { checkIsActive } from '../lib/url-utils'
import type {
  NavChatPresets,
  NavCollapsible,
  NavGroup as NavGroupProps,
  NavLink,
} from '../types'
import { ChatPresetsItem } from './chat-presets-item'

const SIDEBAR_LINK_CLASS =
  'relative text-muted-foreground hover:bg-muted/50 hover:text-foreground data-active:bg-transparent data-active:font-semibold data-active:text-foreground data-active:hover:bg-muted/50 data-active:hover:text-foreground before:pointer-events-none before:absolute before:inset-y-1.5 before:start-0 before:w-[2px] before:rounded-full before:bg-transparent data-active:before:bg-[var(--rainuo-accent)]'

const SIDEBAR_SUBLINK_CLASS =
  'relative text-muted-foreground hover:bg-muted/50 hover:text-foreground data-active:bg-transparent data-active:font-semibold data-active:text-foreground data-active:hover:bg-muted/50 data-active:hover:text-foreground before:pointer-events-none before:absolute before:inset-y-1 before:start-0 before:w-[2px] before:rounded-full before:bg-transparent data-active:before:bg-[var(--rainuo-accent)]'

/**
 * Sidebar navigation group component.
 * Renders a quiet uppercase group label and navigation items.
 */
export function NavGroup(props: NavGroupProps) {
  const { state, isMobile } = useSidebar()
  const href = useLocation({ select: (location) => location.href })

  return (
    <SidebarGroup className='px-2 py-1.5'>
      <SidebarGroupLabel className='text-muted-foreground px-2 text-[11px] font-medium tracking-wider uppercase'>
        {props.title}
      </SidebarGroupLabel>
      <SidebarMenu>
        {props.items.map((item) => {
          const key = `${item.title}-${item.url || item.type}`

          if (item.type === 'chat-presets') {
            return <ChatPresetsItem key={key} item={item as NavChatPresets} />
          }

          if (!item.items) {
            return (
              <SidebarMenuLink key={key} item={item as NavLink} href={href} />
            )
          }

          if (state === 'collapsed' && !isMobile) {
            return (
              <SidebarMenuCollapsedDropdown
                key={key}
                item={item as NavCollapsible}
                href={href}
              />
            )
          }

          return (
            <SidebarMenuCollapsible
              key={key}
              item={item as NavCollapsible}
              href={href}
            />
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function NavBadge(props: { children: ReactNode }) {
  return <Badge className='shrink-0 px-1 py-0 text-xs'>{props.children}</Badge>
}

function SidebarMenuLink(props: { item: NavLink; href: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const isActive = checkIsActive(props.href, props.item)

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        tooltip={props.item.title}
        aria-current={isActive ? 'page' : undefined}
        className={SIDEBAR_LINK_CLASS}
        render={
          <Link
            to={props.item.url}
            preload={isMobile ? false : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        {props.item.icon && <props.item.icon className='shrink-0' />}
        <span className='min-w-0 flex-1 truncate'>{props.item.title}</span>
        {props.item.badge && <NavBadge>{props.item.badge}</NavBadge>}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

function SidebarMenuCollapsible(props: { item: NavCollapsible; href: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const isSubItemActive = checkIsActive(props.href, props.item)
  const [isOpen, setIsOpen] = useState(() => isSubItemActive)

  useEffect(() => {
    if (isSubItemActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsOpen(true)
    }
  }, [isSubItemActive])

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setIsOpen}
      className='group/collapsible'
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger
        className='group/collapsible-trigger'
        render={
          <SidebarMenuButton
            tooltip={props.item.title}
            className='text-muted-foreground hover:bg-muted/50 hover:text-foreground'
          />
        }
      >
        {props.item.icon && <props.item.icon className='shrink-0' />}
        <span className='min-w-0 flex-1 truncate'>{props.item.title}</span>
        {props.item.badge && <NavBadge>{props.item.badge}</NavBadge>}
        <ChevronRight className='ms-auto size-4 shrink-0 transition-transform duration-200 group-data-[panel-open]/collapsible-trigger:rotate-90' />
      </CollapsibleTrigger>
      <CollapsibleContent className='CollapsibleContent'>
        <SidebarMenuSub>
          {props.item.items.map((subItem) => {
            const isSubActive = checkIsActive(props.href, subItem)
            return (
              <SidebarMenuSubItem key={subItem.title}>
                <SidebarMenuSubButton
                  isActive={isSubActive}
                  aria-current={isSubActive ? 'page' : undefined}
                  className={SIDEBAR_SUBLINK_CLASS}
                  render={
                    <Link
                      to={subItem.url}
                      preload={isMobile ? false : undefined}
                      onClick={() => setOpenMobile(false)}
                    />
                  }
                >
                  {subItem.icon && <subItem.icon className='shrink-0' />}
                  <span className='min-w-0 flex-1 truncate'>
                    {subItem.title}
                  </span>
                  {subItem.badge && <NavBadge>{subItem.badge}</NavBadge>}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  )
}

function SidebarMenuCollapsedDropdown(props: {
  item: NavCollapsible
  href: string
}) {
  const isGroupActive = checkIsActive(props.href, props.item)

  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger
          className='group/dropdown-trigger'
          render={
            <SidebarMenuButton
              tooltip={props.item.title}
              isActive={isGroupActive}
              className={SIDEBAR_LINK_CLASS}
            />
          }
        >
          {props.item.icon && <props.item.icon className='shrink-0' />}
          <span className='min-w-0 flex-1 truncate'>{props.item.title}</span>
          {props.item.badge && <NavBadge>{props.item.badge}</NavBadge>}
          <ChevronRight className='ms-auto size-4 shrink-0 transition-transform duration-200 group-data-[popup-open]/dropdown-trigger:rotate-90' />
        </DropdownMenuTrigger>
        <DropdownMenuContent side='right' align='start' sideOffset={4}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              {props.item.title}
              {props.item.badge ? ` (${props.item.badge})` : ''}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {props.item.items.map((sub) => {
              const isSubActive = checkIsActive(props.href, sub)
              return (
                <DropdownMenuItem
                  key={`${sub.title}-${sub.url}`}
                  render={
                    <Link
                      to={sub.url}
                      aria-current={isSubActive ? 'page' : undefined}
                      className={
                        isSubActive
                          ? 'text-foreground font-semibold'
                          : 'text-muted-foreground'
                      }
                    />
                  }
                >
                  {sub.icon && <sub.icon />}
                  <span className='max-w-52 text-wrap'>{sub.title}</span>
                  {sub.badge && (
                    <span className='ms-auto text-xs'>{sub.badge}</span>
                  )}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  )
}
