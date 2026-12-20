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
import { BookOpen } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useTranslation } from 'react-i18next'

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import { useLayout } from '@/context/layout-provider'
import { useSidebarView } from '@/hooks/use-sidebar-view'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { DEFAULT_SYSTEM_NAME } from '@/lib/constants'
import { MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'

import { NavGroup } from './nav-group'
import { RainuoMark } from './rainuo-mark'
import { SidebarViewHeader } from './sidebar-view-header'

/**
 * Application sidebar.
 *
 * Adopts the Vercel / Cloudflare "drill-in" pattern: the URL drives
 * which sidebar *view* is rendered. Clicking a top-level entry like
 * `System Settings` swaps the sidebar to a contextual workspace —
 * with a `← Back to Dashboard` affordance — instead of stacking the
 * sub-navigation inside the root tree.
 */
export function AppSidebar() {
  const { t } = useTranslation()
  const { collapsible } = useLayout()
  const { key, view, navGroups } = useSidebarView()
  const { status } = useStatus()
  const { systemName, logo } = useSystemConfig()
  const { setOpenMobile } = useSidebar()
  const pathname = useLocation({ select: (location) => location.pathname })
  const shouldReduce = useReducedMotion()

  const rawSystemName = systemName?.trim() || status?.system_name?.trim()
  const displayName =
    rawSystemName && rawSystemName !== 'New API'
      ? rawSystemName
      : DEFAULT_SYSTEM_NAME

  const modules = parseHeaderNavModulesFromStatus(
    status as Record<string, unknown> | null
  )
  const rawDocsLink = status?.docs_link
  const docsHref =
    (typeof rawDocsLink === 'string' ? rawDocsLink.trim() : '') || '/docs'
  const isExternalDocs = docsHref.startsWith('http')
  const [docsPath, docsHash] = docsHref.split('#', 2)
  const isDocsActive =
    !isExternalDocs &&
    (pathname === docsPath || pathname.startsWith(`${docsPath}/`))

  return (
    <Sidebar
      collapsible={collapsible}
      variant='sidebar'
      className='bg-sidebar border-sidebar-border border-r'
    >
      {view ? (
        <SidebarViewHeader view={view} />
      ) : (
        <SidebarHeader className='border-sidebar-border border-b px-3 py-2.5'>
          <Link
            to='/'
            onClick={() => setOpenMobile(false)}
            className='text-sidebar-foreground flex min-w-0 items-center justify-between gap-2 outline-none'
          >
            <span className='flex min-w-0 items-center gap-2'>
              <span className='border-sidebar-border bg-background flex size-6 shrink-0 items-center justify-center rounded-[2px] border p-0.5'>
                <RainuoMark src={logo} alt={displayName} />
              </span>
              <span className='font-display truncate text-sm font-extrabold tracking-[-0.03em] uppercase group-data-[collapsible=icon]:hidden'>
                {displayName}
              </span>
            </span>
            <span className='shrink-0 rounded-[2px] bg-[var(--lyber-flag-bg,#0b0b0a)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.1em] text-[var(--lyber-flag-fg,#ffd700)] uppercase group-data-[collapsible=icon]:hidden'>
              GATEWAY
            </span>
          </Link>
        </SidebarHeader>
      )}

      <SidebarContent className='bg-sidebar py-2'>
        <AnimatePresence mode='wait' initial={false}>
          <motion.div
            key={key}
            initial={
              shouldReduce ? false : MOTION_VARIANTS.sidebarSlide.initial
            }
            animate={MOTION_VARIANTS.sidebarSlide.animate}
            exit={shouldReduce ? undefined : MOTION_VARIANTS.sidebarSlide.exit}
            transition={MOTION_TRANSITION.fast}
            className='flex flex-col'
          >
            {navGroups.map((group) => (
              <NavGroup key={group.id || group.title} {...group} />
            ))}
          </motion.div>
        </AnimatePresence>
      </SidebarContent>

      {modules.docs !== false && (
        <SidebarFooter className='bg-sidebar border-sidebar-border border-t p-2'>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={t('Docs')}
                isActive={isDocsActive}
                className='text-muted-foreground hover:bg-muted/50 hover:text-foreground data-active:text-foreground data-active:hover:bg-muted/50 data-active:hover:text-foreground font-mono text-xs data-active:bg-transparent data-active:font-semibold'
                render={
                  isExternalDocs ? (
                    <a
                      href={docsHref}
                      target='_blank'
                      rel='noopener noreferrer'
                      aria-label={t('Docs')}
                      onClick={() => setOpenMobile(false)}
                    />
                  ) : (
                    <Link
                      to={docsPath || '/docs'}
                      hash={docsHash}
                      aria-label={t('Docs')}
                      aria-current={isDocsActive ? 'page' : undefined}
                      onClick={() => setOpenMobile(false)}
                    />
                  )
                }
              >
                <BookOpen className='size-4' aria-hidden='true' />
                <span>{t('Docs')}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      )}

      <SidebarRail />
    </Sidebar>
  )
}
