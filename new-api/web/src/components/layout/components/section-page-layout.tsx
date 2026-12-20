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
import {
  Children,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

import { Main } from './main'
import { PageFooterProvider } from './page-footer'

type SlotProps = { children?: ReactNode }

function SectionPageLayoutTitle(_props: SlotProps) {
  return null
}
SectionPageLayoutTitle.displayName = 'SectionPageLayout.Title'

function SectionPageLayoutActions(_props: SlotProps) {
  return null
}
SectionPageLayoutActions.displayName = 'SectionPageLayout.Actions'

function SectionPageLayoutContent(_props: SlotProps) {
  return null
}
SectionPageLayoutContent.displayName = 'SectionPageLayout.Content'

function SectionPageLayoutBreadcrumb(_props: SlotProps) {
  return null
}
SectionPageLayoutBreadcrumb.displayName = 'SectionPageLayout.Breadcrumb'

function SectionPageLayoutTabs(_props: SlotProps) {
  return null
}
SectionPageLayoutTabs.displayName = 'SectionPageLayout.Tabs'

export type SectionPageLayoutProps = {
  children: ReactNode
  fixedContent?: boolean
  stackActionsOnMobile?: boolean
}

export function SectionPageLayout(props: SectionPageLayoutProps) {
  const [footerContainer, setFooterContainer] = useState<HTMLDivElement | null>(
    null
  )

  let title: ReactNode = null
  let actions: ReactNode = null
  let content: ReactNode = null
  let breadcrumb: ReactNode = null
  let tabs: ReactNode = null

  Children.forEach(props.children, (node) => {
    if (!isValidElement(node)) return
    const child = node as ReactElement<SlotProps>
    if (child.type === SectionPageLayoutTitle) title = child.props.children
    else if (child.type === SectionPageLayoutActions) {
      actions = child.props.children
    } else if (child.type === SectionPageLayoutContent) {
      content = child.props.children
    } else if (child.type === SectionPageLayoutBreadcrumb) {
      breadcrumb = child.props.children
    } else if (child.type === SectionPageLayoutTabs) {
      tabs = child.props.children
    }
  })

  return (
    <PageFooterProvider container={footerContainer}>
      <Main>
        <div className='border-border mb-4 shrink-0 border-b px-3 pt-4 pb-4 sm:px-5 sm:pt-5'>
          {breadcrumb != null && (
            <div className='mb-2 font-mono text-xs tracking-[0.06em] uppercase'>
              {breadcrumb}
            </div>
          )}
          <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:gap-x-4'>
            <div
              className={
                props.stackActionsOnMobile
                  ? 'min-w-0 flex-1 max-sm:basis-full'
                  : 'min-w-0 flex-1'
              }
            >
              <h2 className='font-display flex min-w-0 items-center gap-2 text-2xl font-extrabold tracking-[-0.03em]'>
                {typeof title === 'string' || typeof title === 'number' ? (
                  <span className='min-w-0 truncate'>{title}</span>
                ) : (
                  title
                )}
              </h2>
            </div>
            {actions != null && (
              <div className='flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-x-3'>
                {actions}
              </div>
            )}
          </div>
          {tabs != null && (
            <div className='border-border [&_[data-active]]:text-foreground [&_[aria-selected=true]]:text-foreground mt-3 -mb-4 flex items-center gap-4 border-t pt-2 font-mono text-xs uppercase [&_[aria-selected=true]]:border-b-2 [&_[aria-selected=true]]:border-[var(--lyber-accent,#ffd700)] [&_[aria-selected=true]]:pb-2 [&_[data-active]]:border-b-2 [&_[data-active]]:border-[var(--lyber-accent,#ffd700)] [&_[data-active]]:pb-2'>
              {tabs}
            </div>
          )}
        </div>

        <div
          className={
            props.fixedContent
              ? 'min-h-0 flex-1 overflow-hidden px-3 pb-3 sm:px-5 sm:pb-5 [&_[data-slot=tabs-trigger]]:rounded-none [&_[data-slot=tabs-trigger]]:font-mono [&_[data-slot=tabs-trigger]]:text-xs [&_[data-slot=tabs-trigger]]:uppercase [&_[data-slot=tabs-trigger]]:after:hidden [&_[data-slot=tabs-trigger][data-active]]:border-b-2 [&_[data-slot=tabs-trigger][data-active]]:border-[var(--lyber-accent,#ffd700)]'
              : 'min-h-0 flex-1 overflow-auto px-3 pb-3 sm:px-5 sm:pb-5 [&_[data-slot=tabs-trigger]]:rounded-none [&_[data-slot=tabs-trigger]]:font-mono [&_[data-slot=tabs-trigger]]:text-xs [&_[data-slot=tabs-trigger]]:uppercase [&_[data-slot=tabs-trigger]]:after:hidden [&_[data-slot=tabs-trigger][data-active]]:border-b-2 [&_[data-slot=tabs-trigger][data-active]]:border-[var(--lyber-accent,#ffd700)]'
          }
        >
          {content}
        </div>

        <div
          ref={setFooterContainer}
          className='bg-background border-border shrink-0 border-t px-3 py-2.5 empty:hidden sm:px-5 sm:py-3'
        />
      </Main>
    </PageFooterProvider>
  )
}

SectionPageLayout.Title = SectionPageLayoutTitle
SectionPageLayout.Actions = SectionPageLayoutActions
SectionPageLayout.Content = SectionPageLayoutContent
SectionPageLayout.Breadcrumb = SectionPageLayoutBreadcrumb
SectionPageLayout.Tabs = SectionPageLayoutTabs
