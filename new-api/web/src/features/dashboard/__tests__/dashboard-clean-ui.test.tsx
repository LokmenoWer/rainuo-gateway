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
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { buildDefaultDashboardFilters } from '@/features/dashboard/lib'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { FlowCharts } from '../components/flow/flow-charts'
import { LogStatCards } from '../components/models/log-stat-cards'
import { ModelsChartPreferences } from '../components/models/models-chart-preferences'
import { ModelsFilter } from '../components/models/models-filter-dialog'
import { PerformanceOverview } from '../components/models/performance-overview'
import { OverviewDashboard } from '../components/overview/overview-dashboard'
import { DEFAULT_DASHBOARD_CHART_PREFERENCES } from '../constants'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

let client: QueryClient

function mockDashboardApis() {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    switch (url.split('?')[0]) {
      case '/api/token/':
        return {
          data: {
            success: true,
            data: {
              items: [{ id: 1, name: 'App key', key: 'masked', status: 1 }],
            },
          },
        }
      case '/api/status':
        return {
          data: {
            success: true,
            data: {
              api_info_enabled: true,
              api_info: [
                {
                  url: 'https://api.example.com',
                  route: 'Primary',
                  description: 'OpenAI compatible',
                },
              ],
              announcements_enabled: true,
              announcements: [
                {
                  id: 1,
                  content: 'Scheduled maintenance complete',
                  publishDate: '2026-01-01T00:00:00Z',
                  type: 'info',
                },
              ],
              faq_enabled: true,
              faq: [
                {
                  id: 1,
                  question: 'How to rotate keys?',
                  answer: 'Create a new key and revoke the old one.',
                },
              ],
              uptime_kuma_enabled: true,
            },
          },
        }
      case '/api/uptime/status':
        return {
          data: {
            success: true,
            data: [
              {
                categoryName: 'Core',
                monitors: [{ name: 'Gateway', status: 1, uptime: 1 }],
              },
            ],
          },
        }
      case '/api/perf-metrics/summary':
        return {
          data: {
            success: true,
            data: {
              summary: {
                success_rate: 99.5,
                avg_latency_ms: 420,
                avg_tps: 54,
              },
              models: [
                {
                  model_name: 'gpt-4o-mini',
                  success_rate: 99.5,
                },
              ],
            },
          },
        }
      case '/api/user/models':
        return { data: { success: true, data: ['gpt-4o-mini'] } }
      case '/api/data':
      case '/api/data/self':
        return {
          data: {
            success: true,
            data: [
              {
                model_name: 'gpt-4o-mini',
                created_at: Math.floor(Date.now() / 1000),
                quota: 500000,
                count: 10,
                token_used: 2000,
                cache_read_tokens: 400,
                cache_creation_tokens: 100,
              },
            ],
          },
        }
      case '/api/data/flow':
      case '/api/data/flow/self':
        return {
          data: {
            success: true,
            data: [
              {
                user_id: 1,
                username: 'alice',
                token_id: 1,
                token_name: 'App key',
                model_name: 'gpt-4o-mini',
                channel_id: 1,
                channel_name: 'OpenAI',
                quota: 500000,
                count: 5,
                token_used: 1200,
              },
            ],
          },
        }
      default:
        throw new Error(`Unexpected dashboard request: ${url}`)
    }
  })
}

async function renderWithRouter(Component: () => React.JSX.Element) {
  const router = createRouter({
    routeTree: createRootRoute({ component: Component }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'admin-user',
    role: 10,
    quota: 1_000_000,
    used_quota: 500_000,
    request_count: 10,
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  mockDashboardApis()
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('dashboard clean UI', () => {
  it('removes explanatory subtitles from overview cards and panels while linking to /docs#overview', async () => {
    await renderWithRouter(() => <OverviewDashboard />)

    expect(await screen.findByText('Usage at a glance')).toBeInTheDocument()
    expect(await screen.findByText('Performance health')).toBeInTheDocument()
    expect(screen.getByText('24h')).toBeInTheDocument()
    expect(await screen.findByText('Uptime')).toBeInTheDocument()
    expect(screen.getByText('API Info')).toBeInTheDocument()
    expect(screen.getByText('Announcements')).toBeInTheDocument()
    expect(screen.getByText('FAQ')).toBeInTheDocument()

    const removedCopy = [
      'Monitor balance, usage, and request volume',
      'Consumed in the last 24 hours',
      'Total consumed quota',
      'Total requests made',
      'Performance metrics for the last 24 hours',
      'Grouped monitor status from Uptime Kuma',
      'Configured routes and latency checks',
      'Latest platform updates and notices',
      'Click for details',
      'Answers for common access and billing questions',
      'A focused home for keys, balance, routing, and service health.',
      'Build on your API gateway in minutes',
      'Keep the platform ready',
    ]
    for (const copy of removedCopy) {
      expect(screen.queryByText(copy)).not.toBeInTheDocument()
    }

    const docsLinks = screen.getAllByRole('link', {
      name: 'View documentation',
    })
    expect(docsLinks.length).toBeGreaterThanOrEqual(4)
    for (const link of docsLinks) {
      expect(link).toHaveAttribute('href', '/docs#overview')
    }
  })

  it('uses compact units and non-cramped grid breakpoints in model KPI cards', async () => {
    const { container } = await renderWithRouter(() => <LogStatCards />)

    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Total Count' })).toBeVisible()
    )

    const grid = container.querySelector('.xl\\:grid-cols-7')
    expect(grid).not.toBeNull()
    expect(grid).toHaveClass('lg:grid-cols-4')

    expect(screen.getByText('Requests')).toBeInTheDocument()
    expect(screen.getAllByText('Tokens')).toHaveLength(3)
    expect(screen.getByText('RPM')).toBeInTheDocument()
    expect(screen.getByText('TPM')).toBeInTheDocument()

    for (const noise of [
      'Statistical count',
      'Statistical quota',
      'Statistical tokens',
      'Requests per minute',
      'Tokens per minute',
    ]) {
      expect(screen.queryByText(noise)).not.toBeInTheDocument()
    }
  })

  it('links model analytics dialogs and flow panel to /docs#overview without explanatory descriptions', async () => {
    const user = userEvent.setup()
    await renderWithRouter(() => (
      <div>
        <PerformanceOverview />
        <ModelsChartPreferences
          preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
          onPreferencesChange={vi.fn()}
        />
        <ModelsFilter
          preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
          currentFilters={buildDefaultDashboardFilters(
            DEFAULT_DASHBOARD_CHART_PREFERENCES
          )}
          onFilterChange={vi.fn()}
          onReset={vi.fn()}
        />
        <FlowCharts
          filters={buildDefaultDashboardFilters(
            DEFAULT_DASHBOARD_CHART_PREFERENCES
          )}
        />
      </div>
    ))

    await waitFor(() =>
      expect(screen.getByText('Flow width metric')).toBeInTheDocument()
    )
    expect(screen.getByText('Flow')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Show or hide flow columns' })
    ).not.toBeInTheDocument()

    const docsLinks = screen.getAllByRole('link', {
      name: 'View documentation',
    })
    expect(docsLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of docsLinks) {
      expect(link).toHaveAttribute('href', '/docs#overview')
    }

    await user.click(screen.getByRole('button', { name: 'Preferences' }))
    const prefDialog = await screen.findByRole('dialog')
    expect(
      within(prefDialog).queryByText(
        'Set default ranges and charts for model analytics.'
      )
    ).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Filter' }))
    const filterDialog = await screen.findByRole('dialog')
    expect(
      within(filterDialog).queryByText(
        'Filter the model analytics view by time range and user.'
      )
    ).not.toBeInTheDocument()
  })
})
