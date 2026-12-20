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
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import * as useStatusModule from '@/hooks/use-status'
import * as useSystemConfigModule from '@/hooks/use-system-config'

import { OAuthCallbackScreen } from '../components/oauth-callback-screen'
import { OAuthProviders } from '../components/oauth-providers'
import { ForgotPassword } from '../forgot-password'
import { SecureVerificationDialog } from '../secure-verification/components/secure-verification-dialog'
import { SignIn } from '../sign-in'
import { SignUp } from '../sign-up'

function renderAuthRoute(ui: ReactElement, initialPath = '/sign-in') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const authGroup = createRoute({
    getParentRoute: () => root,
    id: '/(auth)',
    component: Outlet,
  })
  const signInRoute = createRoute({
    getParentRoute: () => authGroup,
    path: '/sign-in',
    component: () => (initialPath === '/sign-in' ? ui : null),
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => (initialPath !== '/sign-in' ? ui : null),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      authGroup.addChildren([signInRoute]),
      catchAllRoute,
    ]),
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

describe('Auth pages UI cleanup & layout', () => {
  beforeEach(() => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        user_agreement_enabled: true,
        privacy_policy_enabled: true,
        custom_oauth_providers: [
          {
            slug: 'enterprise-sso',
            name: 'Very Long Enterprise Single Sign On Provider Name',
          },
        ],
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

  it('renders SignIn without redundant TermsFooter prose and keeps Forgot Password link in header row', async () => {
    const { container } = renderAuthRoute(<SignIn />, '/sign-in')

    const forgotLink = await screen.findByRole('link', {
      name: 'Forgot password?',
    })
    expect(forgotLink).toHaveAttribute('href', '/forgot-password')
    expect(forgotLink.className).not.toContain('absolute')
    expect(forgotLink.className).toContain('whitespace-nowrap')

    // LegalConsent checkbox handles agreements without repeating TermsFooter prose
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toContain('By clicking sign in')
    expect(container.querySelector('.lyber-dot-grid')).not.toBeNull()
    expect(screen.getByText('RAINUO UNIFIED AI GATEWAY')).toBeVisible()
  })

  it('renders SignUp without redundant TermsFooter prose', async () => {
    const { container } = renderAuthRoute(<SignUp />, '/sign-up')

    expect(
      await screen.findByRole('heading', { name: 'Create an account' })
    ).toBeVisible()
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toContain('By creating an account')
  })

  it('renders localized ForgotPassword form controls and sign-in return link', async () => {
    const { container } = renderAuthRoute(
      <ForgotPassword />,
      '/forgot-password'
    )

    expect(await screen.findByLabelText('Email')).toBeVisible()
    expect(screen.getByPlaceholderText('Enter your email')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Back to login' })).toHaveAttribute(
      'href',
      '/sign-in'
    )
    expect(container.textContent ?? '').not.toContain(
      'Enter your registered email and we will send you a link'
    )
  })

  it('renders OAuthProviders with truncation and concise OAuthCallbackScreen', async () => {
    const { container } = renderAuthRoute(
      <div>
        <OAuthProviders
          status={{
            custom_oauth_providers: [
              {
                id: 1,
                slug: 'enterprise-sso',
                name: 'Very Long Enterprise Single Sign On Provider Name',
                icon: '',
                client_id: 'sso-client-id',
                authorization_endpoint: 'https://sso.example.com/authorize',
                scopes: 'openid profile',
              },
            ],
          }}
        />
        <OAuthCallbackScreen provider='github' mode='login' />
      </div>,
      '/oauth'
    )

    const customBtn = await screen.findByRole('button', {
      name: /Very Long Enterprise Single Sign On Provider Name/,
    })
    expect(customBtn.className).toContain('min-w-0')
    expect(customBtn.className).toContain('rounded-[2px]')
    expect(container.querySelector('.truncate')?.textContent ?? '').toContain(
      'Very Long Enterprise Single Sign On Provider Name'
    )

    const text = container.textContent ?? ''
    expect(text).toContain('Processing OAuth response...')
    expect(text).not.toContain('Hang tight while we finish connecting')
    expect(text).not.toContain('This may take a few moments')
  })

  it('renders SecureVerificationDialog with exact accessible title, wrappable TabsList, and without repetitive 2FA instructions', async () => {
    const { container } = renderAuthRoute(
      <SecureVerificationDialog
        state={{
          phase: 'ready',
          request: {
            scope: 'passkey.register',
          },
          requirements: {
            scope: 'passkey.register',
            methods: [
              { method: '2fa', available: true },
              { method: 'passkey', available: true },
            ],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
          input: { method: '2fa', code: '' },
        }}
        onVerify={vi.fn()}
        onCancel={vi.fn()}
        onRetry={vi.fn()}
        onInputChange={vi.fn()}
      />,
      '/security'
    )

    expect(
      await screen.findByRole('dialog', { name: 'Security verification' })
    ).toBeVisible()
    expect(
      screen.getByLabelText('Authenticator code or backup code')
    ).toBeVisible()
    const tabList = screen.getByRole('tablist')
    expect(tabList.className).toContain('flex-wrap')
    expect(document.body.textContent ?? '').not.toContain(
      'Enter the 6-digit authenticator code or an unused backup code.'
    )
    expect(container).toBeTruthy()
  })
})
