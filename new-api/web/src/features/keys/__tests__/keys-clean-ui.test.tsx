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
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { ApiKeys } from '..'
import { ApiKeyGroupCell } from '../components/api-key-group-cell'
import { ApiKeysMutateDrawer } from '../components/api-keys-mutate-drawer'
import { ApiKeysProvider } from '../components/api-keys-provider'
import { apiKeySchema, type ApiKey } from '../types'

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

const sampleKey: ApiKey = apiKeySchema.parse({
  id: 42,
  key: 'abcd1234',
  status: 1,
  name: 'extremely-long-production-api-key-name-for-truncation-check',
  created_time: 1_700_000_000,
  accessed_time: 1_700_003_600,
  expired_time: -1,
  remain_quota: 5_000_000,
  used_quota: 2_500_000,
  unlimited_quota: false,
  model_limits_enabled: true,
  model_limits: 'gpt-4o',
  allow_ips: '192.0.2.1',
  group: 'auto',
  auto_groups: [],
  cross_group_retry: true,
  allow_user_quota_query: true,
})

let client: QueryClient

async function renderKeysPage() {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/token/')) {
      return {
        data: { success: true, data: { items: [sampleKey], total: 1 } },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: { default: { ratio: 1 }, auto: { ratio: 'Auto' } },
        },
      }
    }
    if (url === '/api/user/models') {
      return { data: { success: true, data: ['gpt-4o', 'claude-3-7-sonnet'] } }
    }
    if (url === '/api/status') {
      return {
        data: { data: { default_use_auto_group: true } },
      }
    }
    throw new Error(`Unexpected request: ${url}`)
  })

  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const keysRoute = createRoute({
    getParentRoute: () => auth,
    path: 'keys/',
    component: ApiKeys,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([keysRoute])]),
    history: createMemoryHistory({ initialEntries: ['/keys/'] }),
  })
  await router.load()

  const view = render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  await screen.findByText(sampleKey.name)
  return view
}

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('keys clean UI', () => {
  it('hides secondary columns behind Details toggle and keeps table compact without wrapping names', async () => {
    const user = userEvent.setup()
    await renderKeysPage()

    const table = screen.getByRole('table')
    const minWidthMatch = /max\(100%,\s*(\d+)px\)/.exec(table.style.minWidth)
    expect(Number(minWidthMatch?.[1] ?? Number.POSITIVE_INFINITY)).toBeLessThan(
      1100
    )

    const nameCell = screen.getByText(sampleKey.name)
    expect(nameCell.closest('.truncate')).not.toBeNull()

    for (const secondaryHeader of ['Models', 'IP Restriction', 'Time']) {
      expect(
        screen.queryByRole('columnheader', { name: secondaryHeader })
      ).not.toBeInTheDocument()
    }

    const docsLink = screen.getByRole('link', { name: 'View documentation' })
    expect(docsLink).toHaveAttribute('href', '/docs#keys')

    const detailsSwitch = screen.getByRole('switch', { name: 'Details' })
    expect(detailsSwitch).not.toBeChecked()
    await user.click(detailsSwitch)

    for (const secondaryHeader of ['Models', 'IP Restriction', 'Time']) {
      expect(
        screen.getByRole('columnheader', { name: secondaryHeader })
      ).toBeInTheDocument()
    }

    await user.click(detailsSwitch)
    for (const secondaryHeader of ['Models', 'IP Restriction', 'Time']) {
      expect(
        screen.queryByRole('columnheader', { name: secondaryHeader })
      ).not.toBeInTheDocument()
    }
  })

  it('removes explanatory tooltip prose from auto group badge and quota details popover', async () => {
    const user = userEvent.setup()
    await renderKeysPage()

    const quotaButton = screen.getByRole('button', { name: /Remaining 10/ })
    await user.click(quotaButton)
    const detailPopover = await screen.findByRole('dialog')
    expect(within(detailPopover).getByText('Remaining')).toBeInTheDocument()
    expect(
      within(detailPopover).queryByText(/Total = used \+ remaining/)
    ).not.toBeInTheDocument()

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <ApiKeyGroupCell
            group='auto'
            ratio='Auto'
            crossGroupRetry
            shouldReduceMotion={false}
          />
        </TooltipProvider>
      </I18nextProvider>
    )
    expect(
      screen.queryByText(/circuit breaker mechanism/)
    ).not.toBeInTheDocument()
  })

  it('removes verbose descriptions from mutate drawer and adds /docs#keys links cleanly outside trigger buttons', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      switch (url) {
        case '/api/status':
          return { data: { data: { default_use_auto_group: true } } }
        case '/api/user/models':
          return { data: { success: true, data: ['gpt-4o'] } }
        case '/api/user/self/groups':
          return {
            data: {
              success: true,
              data: {
                auto: { desc: 'Auto', ratio: 'Auto' },
                default: { desc: 'Default', ratio: 1 },
              },
            },
          }
        default:
          return { data: { success: true, data: {} } }
      }
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ApiKeysProvider>
            <ApiKeysMutateDrawer open onOpenChange={vi.fn()} />
          </ApiKeysProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    const drawer = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(within(drawer).getByText('Auto group order')).toBeInTheDocument()
    )

    const removedProse = [
      'Add a new API key by providing necessary info.',
      'Set API key basic information',
      'Choose and order the groups this API key will try.',
      'When enabled, if channels in the current group fail, it will try channels in the next group in order.',
      'Create multiple API keys at once (random suffix will be added to names)',
      'Set quota amount and limits',
      'Enter the quota amount in $',
      'Enable unlimited quota for this API key',
      'Set API key access restrictions',
    ]
    for (const copy of removedProse) {
      expect(within(drawer).queryByText(copy)).not.toBeInTheDocument()
    }

    const advancedTrigger = within(drawer).getByRole('button', {
      name: /Advanced Settings/,
    })
    expect(within(advancedTrigger).queryByRole('link')).not.toBeInTheDocument()
    await user.click(advancedTrigger)

    expect(
      within(drawer).queryByText('Limit which models can be used with this key')
    ).not.toBeInTheDocument()
    expect(
      within(drawer).queryByText(/Do not over-trust this feature/)
    ).not.toBeInTheDocument()
    expect(
      within(drawer).queryByText(/When enabled, this API key can be used/)
    ).not.toBeInTheDocument()

    const docsLinks = within(drawer).getAllByRole('link', {
      name: 'View documentation',
    })
    expect(docsLinks.length).toBeGreaterThanOrEqual(7)
    for (const link of docsLinks) {
      expect(link).toHaveAttribute('href', '/docs#keys')
      expect(link.closest('button')).toBeNull()
    }
  })

  it('renders Create API Key button and gold healthy quota progress indicator', async () => {
    await renderKeysPage()

    expect(screen.getByRole('button', { name: 'Create API Key' })).toBeVisible()
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveClass('text-success')
  })
})
