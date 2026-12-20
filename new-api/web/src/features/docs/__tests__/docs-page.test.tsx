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
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DocsSectionId } from '@/components/docs-link'
import { Docs } from '@/features/docs'
import * as useStatusModule from '@/hooks/use-status'
import * as useSystemConfigModule from '@/hooks/use-system-config'

const REQUIRED_SECTIONS: DocsSectionId[] = [
  'overview',
  'models',
  'keys',
  'usage-logs',
  'wallet',
  'account-security',
  'playground-chat',
  'referral-agent',
]

function renderDocsRoute(initialEntry = '/docs') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const docsRoute = createRoute({
    getParentRoute: () => root,
    path: '/docs',
    component: Docs,
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => <div>Route</div>,
  })
  const router = createRouter({
    routeTree: root.addChildren([docsRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })

  return {
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
  }
}

describe('Docs center page', () => {
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView'
  )
  const originalMatchMedia = Object.getOwnPropertyDescriptor(
    window,
    'matchMedia'
  )

  beforeEach(() => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        server_address: 'https://api.rainuo.ai',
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
    window.history.replaceState(null, '', '/')
    if (originalScrollIntoView) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        originalScrollIntoView
      )
    }
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', originalMatchMedia)
    }
  })

  it('renders all eight required anchored sections and displays gateway base URL', async () => {
    const { container } = renderDocsRoute('/docs')

    expect(
      await screen.findByRole('heading', { name: 'Rainuo Documentation' })
    ).toBeVisible()
    expect(await screen.findByText('https://api.rainuo.ai/v1')).toBeVisible()

    for (const sectionId of REQUIRED_SECTIONS) {
      const sectionEl = container.querySelector(`section#${sectionId}`)
      expect(sectionEl).not.toBeNull()
    }
  })

  it('scrolls smoothly to anchored section when loaded with a hash and respects reduced motion', async () => {
    const scrollIntoViewSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewSpy,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })

    renderDocsRoute('/docs#models')

    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'start',
      })
    })
  })

  it('updates active section and scrolls with auto behavior under reduced motion on TOC click', async () => {
    const user = userEvent.setup()
    const scrollIntoViewSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewSpy,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })

    renderDocsRoute('/docs')
    await screen.findByRole('heading', { name: 'Rainuo Documentation' })

    const keysLinks = screen.getAllByRole('link', {
      name: /API Keys & Access Guardrails/,
    })
    await user.click(keysLinks[0])

    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalledWith({
        behavior: 'auto',
        block: 'start',
      })
    })
    expect(keysLinks[0]).toHaveAttribute('data-active', 'true')
    const overviewLinks = screen.getAllByRole('link', {
      name: /Gateway & Dashboard Overview/,
    })
    expect(overviewLinks[0]).toHaveAttribute('data-active', 'false')
  })

  it('renders consolidated technical formulas and rules inside their canonical sections', async () => {
    const { container } = renderDocsRoute('/docs')

    await screen.findByRole('heading', { name: 'Rainuo Documentation' })

    const modelsSection = container.querySelector('section#models')
    expect(modelsSection?.textContent).toContain(
      'Token Cost = ((Input × Model Ratio) + (Output × Model Ratio × Completion Ratio)) × Group Ratio'
    )
    expect(modelsSection?.textContent).toContain('Auto Group Chain')

    const keysSection = container.querySelector('section#keys')
    expect(keysSection?.textContent).toContain(
      'Capped Total = Used + Remaining'
    )

    const logsSection = container.querySelector('section#usage-logs')
    expect(logsSection?.textContent).toContain('Response Model mismatch')

    const walletSection = container.querySelector('section#wallet')
    expect(walletSection?.textContent).toContain('Subscription First')

    const securitySection = container.querySelector('section#account-security')
    expect(securitySection?.textContent).toContain('nap_...')

    const chatSection = container.querySelector('section#playground-chat')
    expect(chatSection?.textContent).toContain('{cherryConfig}')
  })

  it('renders Referral & Agent Help Guide overview, 3-step quick start, CTAs, and switches through Core Features and FAQs tabs', async () => {
    const user = userEvent.setup()
    const { container } = renderDocsRoute('/docs#referral-agent')

    await screen.findByRole('heading', { name: 'Rainuo Documentation' })

    const referralSection = container.querySelector<HTMLElement>(
      'section#referral-agent'
    )
    expect(referralSection).not.toBeNull()
    const section = within(referralSection as HTMLElement)

    // Overview & 3-Step Quick Start (default tab)
    expect(section.getByText('Ordinary User')).toBeVisible()
    expect(section.getByText('Personal Agent')).toBeVisible()
    expect(section.getByText('Enterprise Partner')).toBeVisible()
    expect(section.getByText('3-STEP QUICK START')).toBeVisible()
    expect(section.getByText('Open Referral Center & Share')).toBeVisible()
    expect(
      section.getByText('Apply as Personal Agent or Enterprise Partner')
    ).toBeVisible()
    expect(
      section.getByText('Track Attribution, Grow Team & Settle')
    ).toBeVisible()

    // Direct CTAs to /affiliate and /sign-up
    const affiliateCtas = section.getAllByRole('button', {
      name: /Open Referral Center/,
    })
    expect(affiliateCtas.length).toBeGreaterThanOrEqual(1)
    for (const cta of affiliateCtas) {
      expect(cta).toHaveAttribute('href', '/affiliate')
    }
    const signUpCta = section.getByRole('button', {
      name: /Sign Up with Invite/,
    })
    expect(signUpCta).toHaveAttribute('href', '/sign-up')

    // Switch to Core Features tab and verify all 5 modules
    await user.click(section.getByRole('tab', { name: /Core Features/ }))
    expect(
      await section.findByText('Overview & 1-Click Sharing')
    ).toBeVisible()
    expect(
      section.getByText('Multi-Invite Codes & Channel Attribution Analytics')
    ).toBeVisible()
    expect(
      section.getByText('Multi-Level Team & Interactive Org Tree')
    ).toBeVisible()
    expect(
      section.getByText(
        'Transparent Commission Ledger & Reconciliation Statements'
      )
    ).toBeVisible()
    expect(
      section.getByText('Flexible Payouts & Corporate Settlement')
    ).toBeVisible()
    expect(referralSection?.textContent).toContain('user_invite')
    expect(referralSection?.textContent).toContain('sub_agent_invite')
    expect(referralSection?.textContent).toContain('Atomic Balance Escrow')

    // Switch to Referral FAQs tab and verify accordion Q&As
    await user.click(section.getByRole('tab', { name: /Referral FAQs/ }))
    expect(
      await section.findByText('REFERRAL & AGENT FREQUENTLY ASKED QUESTIONS')
    ).toBeVisible()
    expect(
      section.getByText(/upgrade from Personal Agent to Enterprise Partner/)
    ).toBeVisible()
  })

  it('deep-links directly to #referral-enterprise showing comparison matrix, seamless upgrade callout, and 4 Enterprise B2B pillars', async () => {
    const { container } = renderDocsRoute('/docs#referral-enterprise')

    await screen.findByRole('heading', { name: 'Rainuo Documentation' })

    const referralSection = container.querySelector<HTMLElement>(
      'section#referral-agent'
    )
    expect(referralSection).not.toBeNull()
    const section = within(referralSection as HTMLElement)

    expect(
      await section.findByText('Seamless Personal → Enterprise In-Place Upgrade')
    ).toBeVisible()
    expect(
      section.getByText('IDENTITY TIERS & CAPABILITY MATRIX')
    ).toBeVisible()
    expect(section.getByText('Co-Branded Partner Sign-Up Page')).toBeVisible()
    expect(
      section.getByText('Multi-Seat Team RBAC & Workspace Switcher')
    ).toBeVisible()
    expect(
      section.getByText('Downline Quota Allocation with Caps')
    ).toBeVisible()
    expect(section.getByText('Signed HTTPS Outbound Webhooks')).toBeVisible()
    expect(referralSection?.textContent).toContain('owner | manager | sales | finance')
    expect(referralSection?.textContent).toContain('X-Rainuo-Signature')
  })

  it('deep-links to #referral-quickstart, #referral-features, #referral-faq, responds to hashchange and Desktop TOC clicks, and preserves history state without scroll-jump on manual tab switch', async () => {
    const user = userEvent.setup()
    const scrollIntoViewSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewSpy,
    })

    // 1. Initial deep-link to #referral-quickstart
    const { container, unmount } = renderDocsRoute('/docs#referral-quickstart')
    await screen.findByRole('heading', { name: 'Rainuo Documentation' })
    let section = within(
      container.querySelector('section#referral-agent') as HTMLElement
    )
    expect(await section.findByText('3-STEP QUICK START')).toBeVisible()
    unmount()

    // 2. Initial deep-link to #referral-features
    const featuresRender = renderDocsRoute('/docs#referral-features')
    await screen.findByRole('heading', { name: 'Rainuo Documentation' })
    section = within(
      featuresRender.container.querySelector(
        'section#referral-agent'
      ) as HTMLElement
    )
    expect(
      await section.findByText(
        'Multi-Invite Codes & Channel Attribution Analytics'
      )
    ).toBeVisible()
    featuresRender.unmount()

    // 3. Initial deep-link to #referral-faq + hashchange + Desktop TOC sub-anchor + non-scrolling manual tab click
    const initialState = { __TSR_key: 'keep-tsr-key', __TSR_index: 3 }
    window.history.replaceState(initialState, '', '/docs#referral-faq')
    const faqRender = renderDocsRoute('/docs#referral-faq')
    await screen.findByRole('heading', { name: 'Rainuo Documentation' })
    section = within(
      faqRender.container.querySelector('section#referral-agent') as HTMLElement
    )
    expect(
      await section.findByText('REFERRAL & AGENT FREQUENTLY ASKED QUESTIONS')
    ).toBeVisible()

    // Wait for initial scroll, then clear spy
    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalled()
    })
    scrollIntoViewSpy.mockClear()

    // Manual tab click updates URL hash, preserves history.state, and does NOT call scrollIntoView
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')
    await user.click(section.getByRole('tab', { name: /Core Features/ }))
    expect(
      await section.findByText('Overview & 1-Click Sharing')
    ).toBeVisible()
    expect(replaceStateSpy).toHaveBeenCalledWith(
      initialState,
      '',
      expect.stringContaining('#referral-features')
    )
    expect(window.history.state).toEqual(initialState)
    expect(window.location.hash).toBe('#referral-features')
    expect(scrollIntoViewSpy).not.toHaveBeenCalled()

    // hashchange switches tab and scrolls
    window.history.replaceState(initialState, '', '/docs#referral-enterprise')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(
      await section.findByText('FOUR ENTERPRISE B2B PARTNER PILLARS')
    ).toBeVisible()
    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1)
    })

    // Desktop TOC sub-anchor click switches tab and scrolls
    scrollIntoViewSpy.mockClear()
    const faqTocLink = faqRender.container.querySelector<HTMLAnchorElement>(
      'aside a[href="/docs#referral-faq"]'
    )
    expect(faqTocLink).not.toBeNull()
    await user.click(faqTocLink as HTMLAnchorElement)
    expect(
      await section.findByText('REFERRAL & AGENT FREQUENTLY ASKED QUESTIONS')
    ).toBeVisible()
    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalled()
    })
  })

  it('hides Section 08, header quick-jump pills, and TOC sub-links when affiliate_enabled is false', async () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        server_address: 'https://api.rainuo.ai',
        docs_link: '',
        affiliate_enabled: false,
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { container } = renderDocsRoute('/docs#referral-enterprise')
    await screen.findByRole('heading', { name: 'Rainuo Documentation' })

    expect(container.querySelector('section#referral-agent')).toBeNull()
    expect(container.querySelector('a[href="/docs#referral-agent"]')).toBeNull()
    expect(
      container.querySelector('a[href="/docs#referral-enterprise"]')
    ).toBeNull()
    expect(container.querySelector('section#overview')).not.toBeNull()
  })
})
