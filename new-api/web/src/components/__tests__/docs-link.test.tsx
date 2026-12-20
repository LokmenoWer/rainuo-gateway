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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { DocsLink, type DocsSectionId } from '@/components/docs-link'

function renderWithRouter(ui: ReactElement, initialEntry = '/') {
  const root = createRootRoute({ component: Outlet })
  const homeRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => ui,
  })
  const docsRoute = createRoute({
    getParentRoute: () => root,
    path: '/docs',
    component: () => <div data-testid='docs-target'>Docs Target</div>,
  })
  const router = createRouter({
    routeTree: root.addChildren([homeRoute, docsRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  return {
    router,
    ...render(<RouterProvider router={router} />),
  }
}

describe('DocsLink', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders a compact non-wrapping link pointing to /docs#<section> with default accessible label', async () => {
    const sections: DocsSectionId[] = [
      'overview',
      'models',
      'keys',
      'usage-logs',
      'wallet',
      'account-security',
      'playground-chat',
      'referral-agent',
    ]

    renderWithRouter(
      <div>
        {sections.map((section) => (
          <DocsLink key={section} section={section} />
        ))}
      </div>
    )

    const links = await screen.findAllByRole('link', {
      name: 'View documentation',
    })
    expect(links).toHaveLength(sections.length)

    sections.forEach((section, index) => {
      const link = links[index]
      expect(link).toHaveAttribute('href', `/docs#${section}`)
      expect(link.className).toContain('inline-flex')
      expect(link.className).toContain('shrink-0')
      expect(link.className).toContain('items-center')
      expect(link.className).toContain('justify-center')
      const svg = link.querySelector('svg')
      expect(svg).not.toBeNull()
      expect(svg).toHaveAttribute('aria-hidden', 'true')
    })
  })

  it('applies custom label and className and reveals tooltip on hover', async () => {
    const user = userEvent.setup()

    renderWithRouter(
      <DocsLink
        section='models'
        label='Read model pricing rules'
        className='ml-2'
      />
    )

    const link = await screen.findByRole('link', {
      name: 'Read model pricing rules',
    })
    expect(link).toHaveAttribute('href', '/docs#models')
    expect(link.className).toContain('ml-2')

    await user.hover(link)
    expect(
      await screen.findByText('Read model pricing rules')
    ).toBeInTheDocument()
  })

  it('navigates to /docs with matching section hash when clicked', async () => {
    const user = userEvent.setup()
    const { router } = renderWithRouter(<DocsLink section='keys' />)

    const link = await screen.findByRole('link', { name: 'View documentation' })
    await user.click(link)

    await waitFor(() => {
      expect(screen.getByTestId('docs-target')).toBeVisible()
    })
    expect(router.state.location.pathname).toBe('/docs')
    expect(router.state.location.hash).toBe('keys')
  })

  it('renders an anchor link fallback safely outside RouterProvider', () => {
    render(<DocsLink section='wallet' label='Wallet documentation' />)

    const link = screen.getByRole('link', { name: 'Wallet documentation' })
    expect(link).toHaveAttribute('href', '/docs#wallet')
  })
})
