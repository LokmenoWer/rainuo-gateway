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
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { UsageLogs } from '..'
import { AuditLogs } from '../audit'
import type { AuditLog } from '../audit/api'
import { AuditLogViewer } from '../audit/components/audit-log-viewer'
import { DetailsDialog } from '../components/dialogs/details-dialog'
import { FailReasonDialog } from '../components/dialogs/fail-reason-dialog'
import { PromptDialog } from '../components/dialogs/prompt-dialog'
import { TaskDetailsDialog } from '../components/dialogs/task-details-dialog'
import { UsageLogsProvider } from '../components/usage-logs-provider'
import { UsageLogsTable } from '../components/usage-logs-table'
import { usageLogSchema } from '../data/schema'
import type { LogCategory, TaskLog } from '../types'

vi.mock('@lobehub/icons', () => ({}))

let queryClient: QueryClient
const previousUser = useAuthStore.getState().auth.user

function createClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {}, { updatedAt: Date.now() + 60_000 })
  return client
}

function renderWithUsageRouter(
  initialPath: string,
  element: React.ReactElement
) {
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: () => element,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

function parseTableMinWidth(table: HTMLElement): number {
  const match = table.style.minWidth.match(/(\d+(?:\.\d+)?)px/)
  expect(match).not.toBeNull()
  return Number.parseFloat(match?.[1] ?? 'NaN')
}

beforeEach(() => {
  localStorage.clear()
  queryClient = createClient()
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'admin',
    display_name: 'Admin',
    role: ROLE.SUPER_ADMIN,
    status: 1,
    email: '',
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    aff_code: '',
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/log/stat' || url.startsWith('/api/log/stat?')) {
      return { data: { success: true, data: { quota: 0, rpm: 0, tpm: 0 } } }
    }
    if (url === '/api/log/self/stat' || url.startsWith('/api/log/self/stat?')) {
      return { data: { success: true, data: { quota: 0, rpm: 0, tpm: 0 } } }
    }
    if (url.startsWith('/api/task')) {
      const taskItem: TaskLog = {
        id: 11,
        user_id: 2,
        username: 'alice',
        platform: 'alibaba',
        task_id: 'task-single-line-001',
        action: 'text_to_image',
        channel_id: 12,
        group: 'default',
        quota: 1000,
        submit_time: 1788840000,
        finish_time: 1788840012,
        status: 'FAILURE',
        progress: '50%',
        fail_reason: 'Upstream timeout error',
        admin_info: {
          task_plugin: {
            key: 'bailian',
            name: 'Bailian Studio',
            version: '1.2.3',
            author: {
              name: 'Maintainer',
              url: 'https://plugins.example.com/maintainer',
            },
          },
        },
      }
      return {
        data: { success: true, data: { items: [taskItem], total: 1 } },
      }
    }
    if (url.startsWith('/api/mj')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 1,
                user_id: 2,
                mj_id: 'mj-001',
                action: 'IMAGINE',
                submit_time: 1788840000000,
                finish_time: 1788840005000,
                status: 'SUCCESS',
                progress: '100%',
                code: 1,
                channel_id: 5,
                prompt: 'A quiet landscape',
              },
            ],
            total: 1,
          },
        },
      }
    }
    if (url.startsWith('/api/log/context')) {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    if (url.startsWith('/api/log')) {
      const logItem = usageLogSchema.parse({
        id: 1,
        user_id: 2,
        created_at: 1788840000,
        type: 2,
        content: '',
        username: 'alice',
        token_name: 'main-key',
        model_name:
          'claude-3-7-sonnet-with-an-unusually-long-provider-model-identifier',
        quota: 5000,
        prompt_tokens: 1200,
        completion_tokens: 300,
        use_time: 2,
        is_stream: true,
        channel: 7,
        channel_name: 'Primary Channel',
        group: 'default',
        request_id: 'req-visible-only-on-toggle',
        other: JSON.stringify({ model_ratio: 1, completion_ratio: 2 }),
      })
      return {
        data: { success: true, data: { items: [logItem], total: 1 } },
      }
    }
    if (url.startsWith('/api/audit')) {
      const entry: AuditLog = {
        event_id: 'evt-1',
        user_id: 2,
        username: 'alice',
        actor_role: ROLE.USER,
        created_at: 1788840000,
        category: 'token',
        action: 'token.create',
        token_ref: '',
        content: '',
        other: { token_name: 'deploy-key' },
        request_id: 'audit-req-1',
        user_agent: 'SDK/1.0',
        method: 'POST',
        route: '/api/token/',
        ip: '10.0.0.5',
        status: 200,
        success: true,
      }
      return {
        data: { success: true, data: { items: [entry], total: 1 } },
      }
    }
    if (url === '/api/group/') return { data: { success: true, data: [] } }
    if (url === '/api/user/self/groups') {
      return { data: { success: true, data: {} } }
    }
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(previousUser)
})

describe('usage-logs clean UI & layout', () => {
  test.each(['common', 'task', 'drawing'] as const)(
    'places DocsLink next to %s page title and avoids it on admin context view',
    async (section) => {
      renderWithUsageRouter(`/usage-logs/${section}`, <UsageLogs />)
      const docsLink = await screen.findByRole('link', {
        name: 'View documentation',
      })
      expect(docsLink).toHaveAttribute('href', '/docs#usage-logs')
    }
  )

  test('preserves admin Raw Context page without cluttering it with user DocsLink', async () => {
    renderWithUsageRouter('/usage-logs/context', <UsageLogs />)
    expect(await screen.findByText('Raw Context')).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'View documentation' })
    ).not.toBeInTheDocument()
  })

  test('places DocsLink beside Audit Logs page title', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <AuditLogs />
      </QueryClientProvider>
    )
    const docsLink = await screen.findByRole('link', {
      name: 'View documentation',
    })
    expect(docsLink).toHaveAttribute('href', '/docs#usage-logs')
  })

  test.each<LogCategory>(['common', 'task', 'drawing'])(
    'keeps desktop %s table compact without full-width horizontal overflow',
    async (logCategory) => {
      renderWithUsageRouter(
        `/usage-logs/${logCategory}`,
        <UsageLogsProvider>
          <UsageLogsTable logCategory={logCategory} />
        </UsageLogsProvider>
      )
      const table = await screen.findByRole('table')
      const minWidth = parseTableMinWidth(table)
      expect(minWidth).toBeLessThanOrEqual(1000)

      if (logCategory === 'common') {
        expect(
          screen.queryByRole('columnheader', { name: 'Stream' })
        ).not.toBeInTheDocument()
      } else {
        expect(
          screen.queryByRole('columnheader', { name: 'Progress' })
        ).not.toBeInTheDocument()
      }
    }
  )

  test('keeps Task Logs desktop cells single-line without stacked metadata inflation', async () => {
    renderWithUsageRouter(
      '/usage-logs/task',
      <UsageLogsProvider>
        <UsageLogsTable logCategory='task' />
      </UsageLogsProvider>
    )
    expect(await screen.findByText('Bailian Studio')).toBeVisible()
    expect(screen.queryByText('Maintainer')).not.toBeInTheDocument()
    expect(
      screen.queryByText('https://plugins.example.com/maintainer')
    ).not.toBeInTheDocument()
  })

  test('hides secondary HTTP columns on Audit Logs desktop table by default while preserving them in details dialog', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={queryClient}>
        <AuditLogViewer scope='all' />
      </QueryClientProvider>
    )
    const table = await screen.findByRole('table')
    const minWidth = parseTableMinWidth(table)
    expect(minWidth).toBeLessThanOrEqual(950)
    expect(
      screen.queryByRole('columnheader', { name: 'Method' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('columnheader', { name: 'Route' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('columnheader', { name: 'HTTP' })
    ).not.toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Details' }))
    const dialog = await screen.findByRole('dialog', { name: 'Log Details' })
    expect(within(dialog).getByText('POST')).toBeVisible()
    expect(within(dialog).getByText('/api/token/')).toBeVisible()
    expect(within(dialog).getByText('200')).toBeVisible()
  })

  test('removes verbose legacy top-up disclaimer, tucks technical trace behind Switch, and closes on Escape despite DocsLink', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const legacyTopup = usageLogSchema.parse({
      id: 2,
      user_id: 2,
      created_at: 1788840000,
      type: 1,
      content: 'Top up',
      quota: 500000,
      ip: '203.0.113.10',
      request_id: 'trace-req-99',
      upstream_request_id: 'up-req-77',
      other: JSON.stringify({
        admin_info: {
          payment_method: 'stripe',
          request_policy: [],
        },
        request_conversion: ['openai', 'anthropic'],
        po: ['set temperature=0.2'],
      }),
    })
    render(
      <QueryClientProvider client={queryClient}>
        <DetailsDialog
          log={legacyTopup}
          isAdmin
          isRoot={false}
          open
          onOpenChange={onOpenChange}
        />
      </QueryClientProvider>
    )
    expect(
      screen.queryByText(/This historical record predates audit-info tracking/)
    ).not.toBeInTheDocument()
    expect(screen.queryByText('trace-req-99')).not.toBeInTheDocument()
    expect(screen.queryByText('203.0.113.10')).not.toBeInTheDocument()

    const toggle = screen.getByRole('switch', { name: 'Technical details' })
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    await waitFor(() => {
      expect(screen.getByText('trace-req-99')).toBeVisible()
      expect(screen.getByText('up-req-77')).toBeVisible()
      expect(screen.getByText('203.0.113.10')).toBeVisible()
    })

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalled()
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false)
  })

  test('renders TaskDetailsDialog with DocsLink and hides boilerplate descriptions on auxiliary dialogs', () => {
    const { rerender } = render(
      <TaskDetailsDialog
        log={{
          id: 1,
          user_id: 2,
          platform: 'alibaba',
          task_id: 'task-1',
          action: 'text_to_image',
          channel_id: 3,
          group: 'default',
          quota: 100,
          submit_time: 1788840000,
          status: 'SUCCESS',
        }}
        isAdmin={false}
        isRoot={false}
        open
        onOpenChange={() => undefined}
      />
    )
    expect(
      screen.getByRole('link', { name: 'View documentation' })
    ).toHaveAttribute('href', '/docs#usage-logs')
    expect(screen.getByText('Task Details', { selector: 'p' })).toHaveClass(
      'sr-only'
    )
    expect(
      screen.queryByText('View the complete details for this task')
    ).not.toBeInTheDocument()

    rerender(
      <FailReasonDialog
        failReason='Upstream rate limited'
        open
        onOpenChange={() => undefined}
      />
    )
    expect(
      screen.getByText('Fail Reason Details', { selector: 'p' })
    ).toHaveClass('sr-only')
    expect(
      screen.queryByText('View the complete error message and details')
    ).not.toBeInTheDocument()

    rerender(
      <PromptDialog
        prompt='Draw a mountain'
        open
        onOpenChange={() => undefined}
      />
    )
    expect(screen.getByText('Prompt Details', { selector: 'p' })).toHaveClass(
      'sr-only'
    )
    expect(
      screen.queryByText('View the complete prompt and its English translation')
    ).not.toBeInTheDocument()
  })
})
