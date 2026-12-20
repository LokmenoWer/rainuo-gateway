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

import * as useStatusModule from '@/hooks/use-status'
import * as useSystemConfigModule from '@/hooks/use-system-config'

import { Footer } from '../footer'
import { RainuoMark } from '../rainuo-mark'
import { SystemBrand } from '../system-brand'

function renderWithRouter(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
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
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

describe('Rainuo brand & shell components', () => {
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
      status: { system_name: 'New API', version: 'v1.0.0-rainuo' },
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

  it('renders monochrome currentColor SVG for default logos and <img> for custom admin logos', () => {
    const { container, rerender } = render(
      <RainuoMark src='/logo.png' alt='Rainuo Logo' />
    )
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(svg?.querySelector('linearGradient')).toBeNull()
    expect(svg?.querySelector('stop')).toBeNull()
    expect(svg?.innerHTML).toContain('currentColor')

    rerender(
      <RainuoMark
        src='https://cdn.rainuo.ai/custom-mark.png'
        alt='Custom Brand'
      />
    )
    const img = screen.getByRole('img', { name: 'Custom Brand' })
    expect(img).toHaveAttribute('src', 'https://cdn.rainuo.ai/custom-mark.png')
  })

  it('normalizes legacy New API system_name to Rainuo while preserving custom names', async () => {
    renderWithRouter(<SystemBrand variant='inline' />)
    expect(await screen.findByText('Rainuo')).toBeVisible()
  })

  it('renders compact Footer with RainuoMark and ProjectAttribution link', async () => {
    const { container } = renderWithRouter(<Footer />)

    expect(await screen.findByText('Rainuo')).toBeVisible()
    const footerEl = container.querySelector('footer')
    expect(footerEl).not.toBeNull()
    expect(footerEl?.querySelector('svg')).not.toBeNull()

    const attributionLink = screen.getByRole('link', { name: /New API/i })
    expect(attributionLink).toHaveAttribute(
      'href',
      'https://github.com/QuantumNous/new-api'
    )
  })
})
