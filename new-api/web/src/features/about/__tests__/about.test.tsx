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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import * as useStatusModule from '@/hooks/use-status'
import * as useSystemConfigModule from '@/hooks/use-system-config'

import { About } from '..'
import * as aboutApi from '../api'

function renderAbout() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const aboutRoute = createRoute({
    getParentRoute: () => root,
    path: '/about',
    component: About,
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([aboutRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: ['/about'] }),
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme='light'>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('About page cleanup', () => {
  beforeEach(() => {
    vi.spyOn(aboutApi, 'getAboutContent').mockResolvedValue({
      success: true,
      message: '',
      data: '',
    })

    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        docs_link: '',
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    vi.spyOn(useSystemConfigModule, 'useSystemConfig').mockReturnValue({
      systemName: 'Rainuo',
      logo: '/logo.png',
      footerHtml: '',
      demoSiteEnabled: false,
      loading: false,
      logoLoaded: true,
    } as unknown as ReturnType<typeof useSystemConfigModule.useSystemConfig>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders concise About overview with Docs links and AGPL notice without redundant architecture essay cards', async () => {
    const { container } = renderAbout()

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading).toBeVisible()

    // Inline DocsLink icon next to heading + primary Docs button + Referral & Enterprise Guide links
    expect(container.querySelector('a[href="/docs#overview"]')).not.toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-agent"]')
    ).not.toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-enterprise"]')
    ).not.toBeNull()
    expect(
      screen.getAllByRole('link', { name: 'Docs' }).length
    ).toBeGreaterThan(0)

    // Preserves AGPLv3 attribution notice (in About notice and Footer)
    const attributionLinks = screen.getAllByRole('link', { name: 'New API' })
    expect(attributionLinks.length).toBeGreaterThanOrEqual(1)
    for (const link of attributionLinks) {
      expect(link).toHaveAttribute(
        'href',
        'https://github.com/QuantumNous/new-api'
      )
    }

    // Removes repeated architecture prose from /about default overview
    const text = container.textContent ?? ''
    expect(text).not.toContain('Distributed Pool High Availability')
    expect(text).not.toContain('Zero-Retention Data Privacy')
    expect(text).not.toContain('ABOUT RAINUO')
  })

  it('hides Docs action button on About when header_nav_modules.docs is false', async () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        HeaderNavModules: JSON.stringify({ docs: false }),
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { container } = renderAbout()
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('link', { name: 'Docs' })).not.toBeInTheDocument()
    expect(container.querySelector('a[href="/docs#referral-agent"]')).toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-enterprise"]')
    ).toBeNull()
  })

  it('hides Referral & Agent card on About when affiliate_enabled is false', async () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        docs_link: '',
        affiliate_enabled: false,
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { container } = renderAbout()
    await screen.findByRole('heading', { level: 1 })
    expect(
      screen.getAllByRole('link', { name: 'Docs' }).length
    ).toBeGreaterThan(0)
    expect(container.querySelector('a[href="/docs#referral-agent"]')).toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-enterprise"]')
    ).toBeNull()
  })
})
