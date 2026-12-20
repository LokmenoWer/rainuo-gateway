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

import * as legalApi from '../api'
import { PrivacyPolicy } from '../privacy-policy'
import { UserAgreement } from '../user-agreement'

function renderLegalPage(initialPath: '/user-agreement' | '/privacy-policy') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const uaRoute = createRoute({
    getParentRoute: () => root,
    path: '/user-agreement',
    component: UserAgreement,
  })
  const ppRoute = createRoute({
    getParentRoute: () => root,
    path: '/privacy-policy',
    component: PrivacyPolicy,
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([uaRoute, ppRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme='light'>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('Legal pages', () => {
  beforeEach(() => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        user_agreement_enabled: true,
        privacy_policy_enabled: true,
      },
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    vi.spyOn(useSystemConfigModule, 'useSystemConfig').mockReturnValue({
      systemName: 'Rainuo',
      logo: '/logo.png',
      footerHtml: '',
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useSystemConfigModule.useSystemConfig>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders Markdown User Agreement with document switcher and Footer', async () => {
    vi.spyOn(legalApi, 'getUserAgreement').mockResolvedValue({
      success: true,
      message: '',
      data: '## 1. Scope of Service\n\nRainuo provides multi-protocol AI gateway routing.',
    })

    renderLegalPage('/user-agreement')

    expect(
      await screen.findByRole('heading', { level: 1, name: /User Agreement/i })
    ).toBeVisible()
    expect(await screen.findByText(/1\. Scope of Service/i)).toBeInTheDocument()
    expect(screen.getByText(/Rainuo provides multi-protocol/i)).toBeVisible()
    expect(document.querySelector('a[href="/privacy-policy"]')).not.toBeNull()
    expect(document.querySelector('footer')).not.toBeNull()
  })

  it('renders external link card when Privacy Policy points to a URL', async () => {
    vi.spyOn(legalApi, 'getPrivacyPolicy').mockResolvedValue({
      success: true,
      message: '',
      data: 'https://rainuo.example.com/privacy',
    })

    renderLegalPage('/privacy-policy')

    const externalLink = await screen.findByRole('link', {
      name: /View document/i,
    })
    expect(externalLink).toHaveAttribute(
      'href',
      'https://rainuo.example.com/privacy'
    )
    expect(document.querySelector('footer')).not.toBeNull()
  })

  it('renders fallback notice when legal document is disabled or empty', async () => {
    vi.spyOn(legalApi, 'getPrivacyPolicy').mockResolvedValue({
      success: false,
      message: 'Privacy policy is disabled.',
      data: '',
    })

    renderLegalPage('/privacy-policy')

    expect(await screen.findByText('Privacy policy is disabled.')).toBeVisible()
    expect(document.querySelector('footer')).not.toBeNull()
  })
})
