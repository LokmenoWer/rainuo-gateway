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
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import type { ReactElement } from 'react'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { Route as SubscriptionRoute } from '@/routes/_authenticated/subscriptions'
import { useAuthStore } from '@/stores/auth-store'

import { GroupSettingsPage } from '../group-settings-page'
import { useUserEntitlementQuery } from '../hooks'
import { RouteGroupsPage } from '../route-groups-page'
import { UserGroupsPage } from '../user-groups-page'

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

const clients: QueryClient[] = []
const footers: HTMLDivElement[] = []

function buildFixtureRoutes() {
  return [
    {
      id: 'default',
      display_name: 'Standard Pool',
      description: 'Default shared pool',
      base_ratio: 1,
      visibility: 'public',
      auto_enabled: true,
      auto_priority: 1,
      rate_limit_max: 0,
      rate_limit_success: 0,
      status: 'active',
      sort_order: 1,
      references: {
        channels: 3,
        model_configs: 5,
        keys: 2,
        user_groups: 1,
        plans: 0,
        subscriptions: 0,
        direct_grants: 0,
      },
    },
    {
      id: 'free-sandbox',
      display_name: 'Free Sandbox',
      description: 'Zero-multiplier pool',
      base_ratio: 0,
      visibility: 'private',
      auto_enabled: false,
      auto_priority: 0,
      rate_limit_max: 100,
      rate_limit_success: 10,
      status: 'archived',
      sort_order: 2,
      references: {
        channels: 1,
        model_configs: 2,
        keys: 0,
        user_groups: 0,
        plans: 1,
        subscriptions: 0,
        direct_grants: 2,
      },
    },
  ]
}

async function renderWithRouter(initialPath: string, element: ReactElement) {
  const footer = document.createElement('div')
  footers.push(footer)
  document.body.appendChild(footer)

  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const routesRoute = createRoute({
    getParentRoute: () => auth,
    path: 'groups/routes',
    component: () => element,
  })
  const usersRoute = createRoute({
    getParentRoute: () => auth,
    path: 'groups/users',
    component: () => element,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => auth,
    path: 'groups/settings',
    component: () => element,
  })

  const subscriptionsRouteOptions = {
    id: '/subscriptions/',
    path: '/subscriptions/',
    getParentRoute: () => auth,
    component: SubscriptionRoute.options.component,
  }
  const subscriptionsRoute = SubscriptionRoute.update(subscriptionsRouteOptions)
  const router = createRouter({
    routeTree: root.addChildren([
      auth.addChildren([
        routesRoute,
        usersRoute,
        settingsRoute,
        subscriptionsRoute,
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <PageFooterProvider container={footer}>
            <RouterProvider router={router} />
          </PageFooterProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
  return router
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
})

afterEach(() => {
  vi.restoreAllMocks()
  clients.splice(0).forEach((c) => c.clear())
  footers.splice(0).forEach((f) => f.remove())
  useAuthStore.getState().auth.reset()
})

describe('Groups v2 admin pages and entitlement hook', () => {
  it('renders RouteGroupsPage with 0x base ratio, visibility, and status badges', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/route_group/') {
        return {
          data: {
            success: true,
            data: {
              route_groups: buildFixtureRoutes(),
              auto_settings: {
                auto_route_order: ['default'],
                default_use_auto_group: false,
                max_token_auto_groups: 3,
                auto_enabled_for_all: false,
              },
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    await renderWithRouter('/groups/routes', <RouteGroupsPage />)
    expect(await screen.findByText('Free Sandbox')).toBeInTheDocument()
    expect(screen.getByText('0x')).toBeInTheDocument()
    expect(screen.getByText('Private')).toBeInTheDocument()
    expect(screen.getByText('Archived')).toBeInTheDocument()
    expect(screen.getByText('Public')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
  })

  it('opens route-filtered subscriptions and refreshes the page and count after invalidation', async () => {
    const user = userEvent.setup()
    const listPath = '/api/subscription/admin/user_subscriptions'
    let invalidated = false
    const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      const total = invalidated ? 20 : 21
      if (url === '/api/route_group/') {
        return {
          data: {
            success: true,
            data: {
              route_groups: buildFixtureRoutes().map((route) => ({
                ...route,
                channel_count: 0,
                model_count: 0,
                grant_count: 0,
                subscription_count: route.id === 'free-sandbox' ? total : 0,
              })),
              auto_settings: {
                auto_route_order: ['default'],
                default_use_auto_group: false,
                max_token_auto_groups: 3,
                auto_enabled_for_all: false,
              },
            },
          },
        }
      }
      if (url === listPath) {
        const page = (config?.params as { p?: number } | undefined)?.p
        const item = (id: number, username: string) => ({
          username,
          plan_title: 'Scoped plan',
          subscription: {
            id,
            user_id: id,
            status: 'active',
            end_time: 4_102_444_800,
            scope_type: 'route_groups',
            route_groups: ['free-sandbox'],
          },
        })
        let items = [item(21, 'first-page-user')]
        if (page === 2) {
          items = invalidated ? [] : [item(1, 'last-page-user')]
        }
        return { data: { success: true, data: { total, items } } }
      }
      return { data: { success: true, data: [] } }
    })
    const post = vi.spyOn(api, 'post').mockImplementation(async () => {
      invalidated = true
      return { data: { success: true } }
    })

    const router = await renderWithRouter('/groups/routes', <RouteGroupsPage />)
    expect(await screen.findByText('0 grants · 21 subs')).toBeInTheDocument()
    await user.click(await screen.findByRole('link', { name: 'View Subscriptions (Free Sandbox)' }))
    await screen.findByText('first-page-user')
    expect(get).toHaveBeenCalledWith(listPath, expect.objectContaining({
      params: expect.objectContaining({ route_group_id: 'free-sandbox', status: 'active', p: 1 }),
    }))

    await user.click(screen.getByRole('button', { name: 'Next' }))
    const row = await screen.findByRole('row', { name: /last-page-user/ })
    await user.click(within(row).getByRole('button', { name: 'Invalidate' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Invalidate Subscription' })
    expect(within(dialog).getByText(/ends the entire subscription/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Invalidate' }))
    await screen.findByText('first-page-user')
    expect(screen.queryByText('last-page-user')).not.toBeInTheDocument()
    expect(post).toHaveBeenCalledWith(`${listPath}/1/invalidate`)

    await user.click(screen.getByRole('link', { name: 'Clear Route Group Filter' }))
    await waitFor(() => expect(get).toHaveBeenCalledWith(listPath, expect.objectContaining({
      params: expect.objectContaining({ route_group_id: undefined, status: undefined, p: 1 }),
    })))
    await act(async () => { await router.navigate({ to: '/groups/routes' }) })
    expect(await screen.findByText('0 grants · 20 subs')).toBeInTheDocument()
  })

  it('renders UserGroupsPage with policy badges, default route, and 0x topup ratio', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/user_group/') {
        return {
          data: {
            success: true,
            data: [
              {
                id: 'partner',
                display_name: 'Partner Tier',
                description: 'Zero topup tier',
                default_route_group_id: 'default',
                route_policy: 'whitelist_only',
                allowed_route_groups: ['free-sandbox'],
                route_ratio_overrides: { default: 0.5 },
                topup_ratio: 0,
                allow_auto_route: true,
                status: 'active',
                sort_order: 1,
                user_count: 4,
                invite_code_count: 1,
                agent_default_count: 2,
                references: { users: 4, invite_codes: 1, agent_profiles: 2 },
              },
            ],
          },
        }
      }
      if (url === '/api/route_group/') {
        return {
          data: {
            success: true,
            data: {
              route_groups: buildFixtureRoutes(),
              auto_settings: {
                auto_route_order: ['default'],
                default_use_auto_group: false,
                max_token_auto_groups: 3,
                auto_enabled_for_all: false,
              },
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    await renderWithRouter('/groups/users', <UserGroupsPage />)
    expect(await screen.findByText('Partner Tier')).toBeInTheDocument()
    expect(screen.getByText('0x')).toBeInTheDocument()
    expect(screen.getByText('Whitelist Only')).toBeInTheDocument()
    expect(
      screen.getByText('4 users · 1 invites · 2 agents')
    ).toBeInTheDocument()
  })

  it('renders GroupSettingsPage auto pool and global toggles', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/route_group/') {
        return {
          data: {
            success: true,
            data: {
              route_groups: buildFixtureRoutes(),
              auto_settings: {
                auto_route_order: ['default'],
                default_use_auto_group: true,
                max_token_auto_groups: 4,
                auto_enabled_for_all: true,
              },
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    await renderWithRouter('/groups/settings', <GroupSettingsPage />)
    expect(
      await screen.findByText('Auto Routing Priority')
    ).toBeInTheDocument()
    expect(screen.getByText('Global Auto Policy')).toBeInTheDocument()
    expect(screen.getByDisplayValue('4')).toBeInTheDocument()
  })

  it('falls back cleanly to /api/user/self/groups preserving 0x ratios in useUserEntitlementQuery', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/user/self/entitlement') {
        throw new Error('legacy endpoint only')
      }
      if (url === '/api/user/self/groups') {
        return {
          data: {
            success: true,
            data: {
              auto: { desc: 'Auto routing', ratio: 'auto' },
              promo: {
                name: 'Promo Free',
                desc: 'Zero cost route',
                ratio: 0,
                source: 'grant',
              },
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    function Probe() {
      const { data } = useUserEntitlementQuery()
      if (!data) return <div>loading</div>
      return (
        <div>
          <span data-testid='auto'>{String(data.allow_auto_route)}</span>
          <span data-testid='ratio'>
            {String(data.routes.promo?.effective_ratio)}
          </span>
        </div>
      )
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)
    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      </I18nextProvider>
    )

    await waitFor(() =>
      expect(screen.getByTestId('auto')).toHaveTextContent('true')
    )
    expect(screen.getByTestId('ratio')).toHaveTextContent('0')
  })
})
