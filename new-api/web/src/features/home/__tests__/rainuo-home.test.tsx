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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CTA,
  Features,
  Hero,
  HomeFAQ,
  HowItWorks,
  LiveModels,
  Stats,
} from '@/features/home/components'
import * as usePricingDataModule from '@/features/pricing/hooks/use-pricing-data'
import * as useStatusModule from '@/hooks/use-status'

function renderWithRouter(ui: ReactElement) {
  const root = createRootRoute({ component: Outlet })
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => ui,
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

describe('Rainuo product-specialized Home sections', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard'
  )

  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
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

    vi.spyOn(usePricingDataModule, 'usePricingData').mockReturnValue({
      models: [
        {
          model_name: 'gpt-6.1-sol',
          quota_type: 0,
          model_ratio: 1.25,
          model_price: 0,
          owner_by: 'OpenAI',
          completion_ratio: 4,
          cache_ratio: 0.25,
          enable_groups: ['default'],
          supported_endpoint_types: ['openai-response', 'openai', 'anthropic'],
        },
      ],
      vendors: [],
      groupRatio: { default: 1 },
      usableGroup: { default: 'Default' },
      supportedEndpoint: {},
      autoGroups: [],
      loading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof usePricingDataModule.usePricingData>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
    } else {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('renders minimalist Home sections without decorative mist/prism/gradient classes or upstream template copy', async () => {
    const { container } = renderWithRouter(
      <div>
        <Hero isAuthenticated={false} />
        <Stats />
        <LiveModels />
        <HowItWorks />
        <Features />
        <CTA isAuthenticated={false} />
      </div>
    )

    const baseUrlNodes = await screen.findAllByText('https://api.rainuo.ai/v1')
    expect(baseUrlNodes.length).toBeGreaterThan(0)
    expect(screen.getAllByText('gpt-6.1-sol').length).toBeGreaterThan(0)

    expect(
      container.querySelector(
        '.rainuo-ambient-mist, .rainuo-prism-grid, .rainuo-rain-streaks, .rainuo-text-gradient'
      )
    ).toBeNull()

    expect(screen.getByText('06')).toBeVisible()

    const anchors = [...container.querySelectorAll('a')].map((a) =>
      a.getAttribute('href')
    )
    expect(anchors.some((href) => href?.includes('docs.newapi.pro'))).toBe(
      false
    )

    const html = container.textContent ?? ''
    expect(html).not.toContain('Deploy your own gateway')
    expect(html).not.toContain('set up channels')
    expect(html).not.toContain('Community driven, self-hosted')
    expect(html).not.toContain('Purpose-built for Codex CLI')
    expect(html).not.toContain('Responses · Chat · Claude · Gemini with zero')
    expect(html).not.toContain('Balances traffic across distributed')

    // Docs fallback (/docs) in Hero + contextual DocsLink icons on sections
    expect(anchors).toContain('/docs')
    expect(anchors).toContain('/docs#models')
    expect(anchors).toContain('/docs#overview')
  })

  it('respects external docs_link and header_nav_modules.docs=false in Hero, and formats per-request pricing via i18n', async () => {
    vi.spyOn(usePricingDataModule, 'usePricingData').mockReturnValue({
      models: [
        {
          model_name: 'gpt-image-1',
          quota_type: 1,
          model_ratio: 0,
          model_price: 0.04,
          owner_by: 'OpenAI',
          completion_ratio: 1,
          enable_groups: ['default'],
          supported_endpoint_types: ['openai'],
        },
      ],
      vendors: [],
      groupRatio: { default: 1 },
      usableGroup: { default: 'Default' },
      supportedEndpoint: {},
      autoGroups: [],
      loading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof usePricingDataModule.usePricingData>)

    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        server_address: 'https://api.rainuo.ai',
        docs_link: 'https://docs.rainuo.example',
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { container } = renderWithRouter(
      <div>
        <Hero isAuthenticated={false} />
        <LiveModels />
      </div>
    )

    const externalDocsBtn = await screen.findByRole('button', {
      name: /Developer Docs|rainuo\.hero\.ctaDocs/i,
    })
    expect(externalDocsBtn).toHaveAttribute(
      'href',
      'https://docs.rainuo.example'
    )
    expect(
      container.querySelector('a[href="https://docs.rainuo.example"]')
    ).not.toBeNull()
    expect(
      screen.getByText(/\$0\.04\s*\/\s*(per request|每次请求)/)
    ).toBeVisible()

    cleanup()
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        server_address: 'https://api.rainuo.ai',
        docs_link: '',
        HeaderNavModules: JSON.stringify({ docs: false }),
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    renderWithRouter(<Hero isAuthenticated />)
    await screen.findByRole('heading', { level: 1 })
    expect(
      screen.queryByRole('button', {
        name: /Developer Docs|rainuo\.hero\.ctaDocs/i,
      })
    ).not.toBeInTheDocument()
  })

  it('renders the hero cURL request panel and copies the curl command when CopyButton is clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { container } = renderWithRouter(<Hero isAuthenticated={false} />)

    const endpointHeading = await screen.findByText(
      'https://api.rainuo.ai/v1/chat/completions'
    )
    expect(endpointHeading).toBeVisible()

    const pre = container.querySelector('pre')
    expect(pre).not.toBeNull()
    expect(pre?.textContent).toContain(
      'curl -X POST https://api.rainuo.ai/v1/chat/completions'
    )
    expect(pre?.textContent).toContain('Authorization: Bearer $RAINUO_API_KEY')

    const copyBtn = screen.getByRole('button', {
      name: /copyCurl|Copy cURL/i,
    })
    fireEvent.click(copyBtn)

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const copiedValue = writeText.mock.calls[0]?.[0] as string
    expect(copiedValue).toContain(
      'curl -X POST https://api.rainuo.ai/v1/chat/completions'
    )
    expect(copiedValue).toContain('Authorization: Bearer $RAINUO_API_KEY')
  })

  it('switches Quickstart Workbench snippets across Codex CLI, Claude Code, and SDK tabs', async () => {
    renderWithRouter(<HowItWorks />)

    expect(await screen.findByText(/OPENAI_BASE_URL/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }))
    expect(screen.getByText(/ANTHROPIC_BASE_URL/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'OpenAI / TS SDK' }))
    expect(screen.getByText(/rainuo\.responses\.create/)).toBeVisible()
  })

  it('renders Lyber architectural markers (01..06 indices, headline flag block, halftone SVG, and zero legacy classes)', async () => {
    const { container } = renderWithRouter(
      <div>
        <Hero isAuthenticated={false} />
        <Stats />
        <Features />
        <CTA isAuthenticated={false} />
      </div>
    )

    const h1 = await screen.findByRole('heading', { level: 1 })
    const flagBlock = h1.querySelector('[data-lyber-flag="true"]')
    expect(flagBlock).not.toBeNull()
    expect(flagBlock?.textContent?.trim().length).toBeGreaterThan(0)

    for (const num of ['01', '02', '03', '04', '05', '06']) {
      expect(screen.getByText(num)).toBeVisible()
    }

    expect(
      container.querySelectorAll('svg[aria-hidden="true"]').length
    ).toBeGreaterThan(0)
    expect(
      container.querySelector(
        '.rainuo-ambient-mist, .rainuo-prism-grid, .rainuo-rain-streaks, .rainuo-text-gradient'
      )
    ).toBeNull()
  })

  it('includes referral/agent fallback FAQs (Q9-Q10) by default and omits them when affiliate_enabled is false', async () => {
    renderWithRouter(<HomeFAQ />)
    expect(await screen.findByText('Q9')).toBeVisible()
    expect(screen.getByText('Q10')).toBeVisible()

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

    cleanup()
    renderWithRouter(<HomeFAQ />)
    expect(await screen.findByText('Q8')).toBeVisible()
    expect(screen.queryByText('Q9')).not.toBeInTheDocument()
    expect(screen.queryByText('Q10')).not.toBeInTheDocument()
  })
})
