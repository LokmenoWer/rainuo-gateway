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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { Route as UsersRoute } from '@/routes/_authenticated/users/index'
import { useAuthStore } from '@/stores/auth-store'

import { UsersProvider } from '../users-provider'
import { UsersTable } from '../users-table'

const clients: QueryClient[] = []
const footers: HTMLDivElement[] = []
const premiumSearchUrl =
  '/api/user/search?keyword=&group=premium&p=1&page_size=20'

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
})

afterEach(() => {
  clients.splice(0).forEach((client) => client.clear())
  footers.splice(0).forEach((footer) => footer.remove())
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

async function renderUsers(initialEntry = '/users/', paginated = false) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default', 'premium'] } }
    }
    if (url === '/api/user_group/') {
      return {
        data: {
          success: true,
          data: [
            {
              id: 'default',
              display_name: 'Default',
              description: '',
              default_route_group_id: 'default',
              route_policy: 'public_plus_extra',
              allowed_route_groups: [],
              route_ratio_overrides: {},
              topup_ratio: 1,
              allow_auto_route: false,
              status: 'active',
              sort_order: 0,
              references: { users: 1, invite_codes: 0, agent_profiles: 0 },
            },
            {
              id: 'retired',
              display_name: 'Retired',
              description: '',
              default_route_group_id: 'default',
              route_policy: 'public_plus_extra',
              allowed_route_groups: [],
              route_ratio_overrides: {},
              topup_ratio: 4,
              allow_auto_route: false,
              status: 'archived',
              sort_order: 1,
              references: { users: 0, invite_codes: 0, agent_profiles: 0 },
            },
          ],
        },
      }
    }
    const params = config?.params as { p?: number } | undefined
    const isSecondPage = paginated && params?.p === 2
    return {
      data: {
        success: true,
        data: {
          items: [
            {
              id: isSecondPage ? 23 : 2,
              username: isSecondPage ? 'other-page-user' : 'premium-user',
              display_name: '',
              role: 1,
              status: 1,
              quota: 0,
              used_quota: 0,
              request_count: 0,
              group: 'premium',
            },
          ],
          total: paginated ? 21 : 1,
        },
      },
    }
  })
  const footer = document.createElement('div')
  footers.push(footer)
  document.body.appendChild(footer)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const users = createRoute({
    getParentRoute: () => auth,
    path: 'users/',
    validateSearch: UsersRoute.options.validateSearch,
    component: () => (
      <TooltipProvider>
        <UsersProvider>
          <UsersTable />
        </UsersProvider>
      </TooltipProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([users])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <PageFooterProvider container={footer}>
        <RouterProvider router={router} />
      </PageFooterProvider>
    </QueryClientProvider>
  )
  await screen.findByText('premium-user')
  return { get, router }
}

// The User Group column header is a sort menu with the same name; the
// filter chip is the one that opens a dialog.
function getGroupFilterTrigger() {
  const trigger = screen
    .getAllByRole('button', { name: /^User Group/ })
    .find((button) => button.getAttribute('aria-haspopup') === 'dialog')
  expect(trigger).toBeDefined()
  return trigger as HTMLElement
}

it('searches only the selected user group and lists all users again after the filter is cleared', async () => {
  const user = userEvent.setup()
  const { get, router } = await renderUsers()
  expect(get).toHaveBeenCalledWith('/api/user/', {
    params: { p: 1, page_size: 20 },
  })

  await user.click(getGroupFilterTrigger())
  await user.click(await screen.findByRole('option', { name: /^premium/ }))

  await waitFor(() => expect(get).toHaveBeenLastCalledWith(premiumSearchUrl))
  expect(router.state.location.search).toMatchObject({ group: ['premium'] })
  expect(getGroupFilterTrigger()).toHaveTextContent('premium')

  await user.click(screen.getByRole('option', { name: 'Clear filters' }))

  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/', {
      params: { p: 1, page_size: 20 },
    })
  )
  expect(router.state.location.search).not.toHaveProperty('group')
})

it('restores the user group filter from the page URL on load', async () => {
  const { get } = await renderUsers('/users/?group=%5B%22premium%22%5D')

  expect(get).toHaveBeenCalledWith(premiumSearchUrl)
  expect(get).not.toHaveBeenCalledWith('/api/user/', expect.anything())
  expect(getGroupFilterTrigger()).toHaveTextContent('premium')
})

it('previews selected users across pages and requires a new preview after a conflict', async () => {
  const user = userEvent.setup()
  const sideState = {
    default_route_group_id: 'default',
    topup_ratio: 1,
    routes: [{ group: 'default', ratio: 1 }],
  }
  const makePreview = (version: string) => ({
    data: {
      success: true,
      data: {
        target: 'default',
        version,
        members: [2, 23].map((id) => ({
          id,
          username: `user-${id}`,
          from: 'premium',
          before: sideState,
          after: sideState,
          keys: [],
          key_count: 0,
        })),
      },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce(makePreview('preview-1'))
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValueOnce(makePreview('preview-2'))
    .mockResolvedValueOnce(makePreview('preview-2'))
  await renderUsers('/users/', true)
  await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await screen.findByText('other-page-user')
  await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
  await user.click(screen.getByRole('button', { name: 'Move to group' }))
  const dialog = await screen.findByRole('dialog', {
    name: 'Transfer User Group',
  })
  expect(
    await within(dialog).findByText('user-2 (#2)')
  ).toBeVisible()
  expect(within(dialog).getByText('user-23 (#23)')).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/user_group/transfer',
    { user_ids: [2, 23], target_user_group_id: 'default' }
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Confirm Transfer' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenNthCalledWith(3, '/api/user_group/transfer', {
      user_ids: [2, 23],
      target_user_group_id: 'default',
    })
  )
  await user.click(
    await within(dialog).findByRole('button', {
      name: 'Confirm Transfer',
    })
  )
  expect(post).toHaveBeenLastCalledWith(
    '/api/user_group/transfer',
    {
      user_ids: [2, 23],
      target_user_group_id: 'default',
      version: 'preview-2',
    }
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Transfer User Group' })
    ).not.toBeInTheDocument()
  )
})
