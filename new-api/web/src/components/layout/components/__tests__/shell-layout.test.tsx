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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { Activity, Key } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DocsLink } from '@/components/docs-link'
import { SidebarProvider } from '@/components/ui/sidebar'
import { LayoutProvider } from '@/context/layout-provider'
import { SearchProvider } from '@/context/search-provider'
import { ThemeProvider } from '@/context/theme-provider'
import { useSystemUpdateStore } from '@/features/system-update/store'
import * as useSidebarViewModule from '@/hooks/use-sidebar-view'
import * as useStatusModule from '@/hooks/use-status'
import * as useSystemConfigModule from '@/hooks/use-system-config'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { AppHeader } from '../app-header'
import { AppSidebar } from '../app-sidebar'
import { Footer } from '../footer'
import { MobileDrawer } from '../mobile-drawer'
import { NavGroup } from '../nav-group'
import { NavLinkItem } from '../nav-link-item'
import { PublicHeader } from '../public-header'
import { PublicNavigation } from '../public-navigation'
import { SectionPageLayout } from '../section-page-layout'

function renderWithShellRouter(
  ui: React.ReactElement,
  initialPath = '/dashboard/overview'
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => ui,
  })
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => ui,
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme='light'>
        <LayoutProvider>
          <SearchProvider>
            <SidebarProvider defaultOpen>
              <RouterProvider router={router} />
            </SidebarProvider>
          </SearchProvider>
        </LayoutProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('Shell & layout regression tests', () => {
  beforeEach(() => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        version: 'v1.0.0',
        user_agreement_enabled: true,
        privacy_policy_enabled: true,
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
    useAuthStore.getState().auth.reset()
    useSystemUpdateStore.setState({ snapshot: null })
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('marks the active sidebar item with aria-current="page" and left accent indicator instead of a solid pill fill', async () => {
    renderWithShellRouter(
      <div>
        <NavGroup
          title='General'
          items={[
            { title: 'Overview', url: '/dashboard/overview', icon: Activity },
            { title: 'API Keys', url: '/keys', icon: Key },
          ]}
        />
        <NavLinkItem
          link={{ title: 'Direct Link', href: '/dashboard/overview' }}
          isActive
        />
      </div>,
      '/dashboard/overview'
    )

    const activeSidebarLink = await screen.findByRole('link', {
      name: 'Overview',
    })
    const inactiveSidebarLink = screen.getByRole('link', { name: 'API Keys' })

    expect(activeSidebarLink).toHaveAttribute('aria-current', 'page')
    expect(inactiveSidebarLink).not.toHaveAttribute('aria-current', 'page')
    expect(activeSidebarLink.className).toContain('data-active:bg-transparent')
    expect(activeSidebarLink.className).toContain('data-active:font-semibold')
    expect(activeSidebarLink.className).toContain('data-active:text-foreground')
    expect(activeSidebarLink.className).toContain('var(--rainuo-accent)')
    expect(activeSidebarLink.className).not.toContain(
      'data-active:bg-sidebar-accent'
    )

    const activeNavItem = screen.getByRole('link', { name: 'Direct Link' })
    expect(activeNavItem).toHaveAttribute('aria-current', 'page')
    expect(activeNavItem.className).toContain('font-semibold')
    expect(activeNavItem.className).toContain('text-foreground')
    expect(activeNavItem.className).toContain('var(--rainuo-accent)')
  })

  it('renders Footer with ProjectAttribution linking to QuantumNous/new-api in both default and custom footerHtml modes', async () => {
    renderWithShellRouter(<Footer />)

    const attributionLink = await screen.findByRole('link', {
      name: /New API/i,
    })
    expect(attributionLink).toHaveAttribute(
      'href',
      'https://github.com/QuantumNous/new-api'
    )
    expect(attributionLink).toHaveAttribute('target', '_blank')
    expect(attributionLink).toHaveAttribute('rel', 'noopener noreferrer')
    expect(
      screen.getByRole('link', { name: 'User Agreement' })
    ).toHaveAttribute('href', '/user-agreement')

    cleanup()
    vi.spyOn(useSystemConfigModule, 'useSystemConfig').mockReturnValue({
      systemName: 'Rainuo',
      logo: '/logo.png',
      footerHtml: '<p>Custom Operator Footer</p>',
      demoSiteEnabled: false,
      loading: false,
      logoLoaded: true,
    } as unknown as ReturnType<typeof useSystemConfigModule.useSystemConfig>)

    renderWithShellRouter(<Footer />)
    expect(await screen.findByText('Custom Operator Footer')).toBeVisible()
    const customModeAttribution = screen.getByRole('link', {
      name: /New API/i,
    })
    expect(customModeAttribution).toHaveAttribute(
      'href',
      'https://github.com/QuantumNous/new-api'
    )
  })

  it('opens and closes MobileDrawer on trigger, close button, and link navigation interactions', async () => {
    renderWithShellRouter(
      <MobileDrawer
        displaySiteName='Rainuo'
        links={[
          { title: 'Home', href: '/' },
          { title: 'Model Square', href: '/pricing' },
        ]}
        isAuthenticated={false}
      />,
      '/'
    )

    const trigger = await screen.findByRole('button', {
      name: 'Toggle navigation menu',
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('link', { name: 'Model Square' })
    ).not.toBeInTheDocument()

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const pricingLink = await screen.findByRole('link', {
      name: 'Model Square',
    })
    expect(pricingLink).toBeVisible()
    const primaryAction = screen.getByRole('button', { name: 'Sign in' })
    expect(primaryAction).toBeVisible()
    expect(primaryAction).toHaveAttribute('href', '/sign-in')

    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }))
    await waitFor(() => {
      expect(
        screen.queryByRole('link', { name: 'Model Square' })
      ).not.toBeInTheDocument()
    })

    fireEvent.click(trigger)
    const pricingLinkReopened = await screen.findByRole('link', {
      name: 'Model Square',
    })
    fireEvent.click(pricingLinkReopened)
    await waitFor(() => {
      expect(
        screen.queryByRole('link', { name: 'Model Square' })
      ).not.toBeInTheDocument()
    })
  })

  it('renders solid PublicHeader without glassmorphism pill and with single primary CTA', async () => {
    const { container } = renderWithShellRouter(
      <PublicHeader
        navLinks={[
          { title: 'Home', href: '/' },
          { title: 'Model Square', href: '/pricing' },
        ]}
      />,
      '/'
    )

    expect(await screen.findByText('Rainuo')).toBeVisible()
    expect(screen.getByText('Rainuo').className).toContain('font-display')
    expect(screen.getByText('Rainuo').className).toContain('uppercase')
    const headerEl = container.querySelector('header')
    expect(headerEl).not.toBeNull()
    expect(headerEl?.className).toContain('bg-background')
    expect(headerEl?.className).toContain('border-b')
    expect(headerEl?.className).not.toContain('backdrop-blur')

    expect(screen.getByRole('link', { name: 'Model Square' })).toBeVisible()
    const signInBtn = screen.getByRole('button', { name: 'Sign in' })
    expect(signInBtn).toBeVisible()
    expect(signInBtn.className).toContain('--lyber-accent')
    expect(
      screen.queryByRole('button', { name: 'Get Started' })
    ).not.toBeInTheDocument()
  })

  it('renders AppHeader with resolved breadcrumbs and command menu trigger', async () => {
    renderWithShellRouter(<AppHeader />, '/dashboard/overview')

    const breadcrumbNav = await screen.findByRole('navigation', {
      name: 'breadcrumb',
    })
    expect(breadcrumbNav).toBeInTheDocument()
    expect(screen.getByText('General')).toBeInTheDocument()
    expect(screen.getByText('/')).toBeInTheDocument()

    const currentPageCrumb = screen.getByText('Overview')
    expect(currentPageCrumb).toHaveAttribute('aria-current', 'page')
    expect(currentPageCrumb.className).toContain('font-mono')
    expect(currentPageCrumb.className).toContain('font-semibold')

    const searchTrigger = screen.getByRole('button', { name: 'Search' })
    expect(searchTrigger).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Toggle Sidebar/i })
    ).toBeVisible()
  })

  it('links Docs in Footer and AppSidebar with module visibility respected, and handles active prefix + whitespace-nowrap nav items', async () => {
    vi.spyOn(useSidebarViewModule, 'useSidebarView').mockReturnValue({
      key: 'root',
      view: null,
      navGroups: [
        {
          id: 'general',
          title: 'General',
          items: [
            { title: 'Overview', url: '/dashboard/overview', icon: Activity },
          ],
        },
      ],
    })

    const { container } = renderWithShellRouter(
      <div>
        <PublicNavigation
          links={[
            { title: 'Home', href: '/' },
            { title: 'Model Square', href: '/pricing' },
            { title: 'Docs', href: '/docs' },
          ]}
        />
        <AppSidebar />
        <Footer />
        <SectionPageLayout>
          <SectionPageLayout.Title>
            <span>API Keys</span>
            <DocsLink section='keys' />
          </SectionPageLayout.Title>
          <SectionPageLayout.Content>Body</SectionPageLayout.Content>
        </SectionPageLayout>
      </div>,
      '/pricing/gpt-6.1-sol'
    )

    const pricingNavLinks = await screen.findAllByRole('link', {
      name: 'Model Square',
      current: 'page',
    })
    const headerPricingLink = pricingNavLinks.find((el) =>
      el.className.includes('shrink-0')
    )
    expect(headerPricingLink).toBeDefined()
    expect(headerPricingLink?.className).toContain('whitespace-nowrap')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
      'aria-current',
      'page'
    )

    const docsLinks = screen.getAllByRole('link', { name: 'Docs' })
    expect(docsLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of docsLinks) {
      expect(link).toHaveAttribute('href', '/docs')
    }

    expect(screen.getByText('GATEWAY')).toBeInTheDocument()
    expect(container.querySelector('a[href="/docs#keys"]')).not.toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-agent"]')
    ).not.toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-enterprise"]')
    ).not.toBeNull()

    cleanup()
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        HeaderNavModules: JSON.stringify({ docs: false }),
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const hiddenDocsRender = renderWithShellRouter(
      <div>
        <AppSidebar />
        <Footer />
      </div>,
      '/docs'
    )

    await screen.findByRole('link', { name: 'Overview' })
    expect(screen.queryByRole('link', { name: 'Docs' })).not.toBeInTheDocument()
    expect(
      hiddenDocsRender.container.querySelector('a[href="/docs#referral-agent"]')
    ).toBeNull()
    expect(
      hiddenDocsRender.container.querySelector(
        'a[href="/docs#referral-enterprise"]'
      )
    ).toBeNull()

    cleanup()
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        affiliate_enabled: false,
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const disabledAffiliateFooter = renderWithShellRouter(<Footer />, '/')
    await screen.findByRole('link', { name: 'Docs' })
    expect(
      disabledAffiliateFooter.container.querySelector(
        'a[href="/docs#referral-agent"]'
      )
    ).toBeNull()
    expect(
      disabledAffiliateFooter.container.querySelector(
        'a[href="/docs#referral-enterprise"]'
      )
    ).toBeNull()
  })

  it('hides SystemUpdateAction in AppHeader for non-admin users and renders it for administrators', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            tag_name: 'v1.1.0',
            draft: false,
            prerelease: false,
            published_at: '2026-09-08T13:01:00Z',
            body: 'Release notes',
          },
        ]),
        { headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    useAuthStore.getState().auth.reset()
    renderWithShellRouter(<AppHeader />, '/dashboard/overview')
    await screen.findByRole('button', { name: 'Search' })
    expect(
      screen.queryByRole('button', {
        name: /Check for updates|New version available/i,
      })
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    cleanup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'user', role: ROLE.USER })
    renderWithShellRouter(<AppHeader />, '/dashboard/overview')
    await screen.findByRole('button', { name: 'Search' })
    expect(
      screen.queryByRole('button', {
        name: /Check for updates|New version available/i,
      })
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    cleanup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
    renderWithShellRouter(<AppHeader />, '/dashboard/overview')
    const updateButton = await screen.findByRole('button', {
      name: 'New version available: v1.1.0',
    })
    expect(updateButton).toBeInTheDocument()
    expect(updateButton).toHaveAttribute('aria-haspopup', 'dialog')
  })
})
