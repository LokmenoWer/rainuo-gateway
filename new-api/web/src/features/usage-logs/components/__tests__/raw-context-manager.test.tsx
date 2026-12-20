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
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next, { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { UsageLogs } from '@/features/usage-logs'
import {
  CONTEXT_RECORD_DETAIL_QUERY_KEY,
  getContextRecordDetailQueryKey,
} from '@/features/usage-logs/api'
import { renderAuditContent } from '@/features/usage-logs/lib/format'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api, type ApiRequestConfig } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { Route as UsageLogsSectionRoute } from '@/routes/_authenticated/usage-logs/$section'
import { useAuthStore } from '@/stores/auth-store'

import { RawContextManager } from '../raw-context-manager'
import { UsageLogsProvider } from '../usage-logs-provider'

const i18n = createInstance()
let client: QueryClient
const previousUser = useAuthStore.getState().auth.user

beforeEach(async () => {
  window.sessionStorage.clear()
  await i18n.init({
    lng: 'en',
    resources: { en },
    interpolation: { escapeValue: false },
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'root',
    display_name: 'Root',
    role: ROLE.SUPER_ADMIN,
    status: 1,
    email: '',
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    aff_code: '',
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [], total: 0, page: 1, page_size: 20 },
    },
  })
})

afterEach(async () => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(previousUser)
  await i18next.changeLanguage('en')
})

function toConversationViewPayload<
  T extends Record<string, unknown> & { conversation_json?: string },
>(
  record: T,
  conversationState:
    | 'available'
    | 'missing'
    | 'invalid' = record.conversation_json ? 'available' : 'missing'
) {
  const { request: _req, response: _res, ...metadata } = record
  return {
    ...metadata,
    view: 'conversation' as const,
    conversation_state: conversationState,
    conversation_json: record.conversation_json ?? '',
  }
}

function toRawViewPayload<
  T extends Record<string, unknown> & { request?: string; response?: string },
>(record: T) {
  const { conversation_json: _conv, ...metadata } = record
  return {
    ...metadata,
    view: 'raw' as const,
    request: record.request ?? '',
    response: record.response ?? '',
  }
}

function renderManager() {
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <UsageLogsProvider>
          <RawContextManager />
        </UsageLogsProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}

test('gracefully handles null items from backend when no raw context records exist', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: null,
        total: 0,
        page: 1,
        page_size: 20,
      },
    },
  })

  renderManager()

  expect(await screen.findByText('No raw context records found.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Clear All' })).toBeDisabled()
})

test('lists raw context records, filters by API key and user, views full payload, and deletes records', async () => {
  const user = userEvent.setup()
  const record77 = {
    id: 77,
    request_id: 'req-full-77',
    user_id: 12,
    username: 'alice',
    token_id: 34,
    token_name: 'cursor-prod',
    model_name: 'gpt-5.4',
    created_at: 1762900000,
    request:
      '{"model":"gpt-5.4","messages":[{"role":"user","content":"hello full context"}]}',
    response:
      'data: {"choices":[{"delta":{"content":"world"}}]}\n\ndata: [DONE]\n\n',
    truncated: false,
    status: 200,
    is_stream: true,
  }
  const getSpy = vi
    .spyOn(api, 'get')
    .mockImplementation(async (url: string) => {
      if (url === '/api/log/context/77?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(record77, 'missing'),
          },
        }
      }
      if (url === '/api/log/context/77?view=raw') {
        return {
          data: {
            success: true,
            data: toRawViewPayload(record77),
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            items: [record77],
            total: 1,
            page: 1,
            page_size: 20,
          },
        },
      }
    })
  const deleteSpy = vi.spyOn(api, 'delete').mockResolvedValue({
    data: {
      success: true,
      data: { deleted: 1 },
    },
  })

  renderManager()

  expect(await screen.findByText('cursor-prod')).toBeVisible()
  expect(screen.getByText('alice')).toBeVisible()
  expect(screen.getByText('req-full-77')).toBeVisible()

  // Open detail dialog: missing conversation triggers raw fallback, and Raw Payload tab shows exact SSE bytes
  await user.click(screen.getByRole('button', { name: 'View Details' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText('Raw Context Details')).toBeVisible()
  expect(await within(dialog).findByText(/hello full context/)).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  expect(await within(dialog).findByText(/data: \[DONE\]/)).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Close' }))

  // Filter by username + token_name
  fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), {
    target: { value: 'alice' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Token Name' }), {
    target: { value: 'cursor-prod' },
  })
  await user.click(screen.getByRole('button', { name: 'Search' }))

  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('username=alice')
    )
  )
  expect(getSpy).toHaveBeenLastCalledWith(
    expect.stringContaining('token_name=cursor-prod')
  )

  // Bulk delete matching records
  await user.click(screen.getByRole('button', { name: 'Clear Matching' }))
  const confirmDialog = await screen.findByRole('alertdialog')
  await user.click(
    within(confirmDialog).getByRole('button', { name: 'Delete' })
  )

  await waitFor(() =>
    expect(deleteSpy).toHaveBeenCalledWith(
      '/api/log/context?username=alice&token_name=cursor-prod'
    )
  )
})

test('supports #id and id: entity filters for unnamed API keys/users and handles legacy id=0 rows safely', async () => {
  const user = userEvent.setup()
  const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 0,
            request_id: 'ch-legacy-1',
            user_id: 12,
            username: '',
            token_id: 34,
            token_name: '',
            model_name: 'claude-sonnet-4-6',
            created_at: 1762900001,
            request: '{"messages":[]}',
            response: '{"id":"msg_1"}',
            truncated: false,
            status: 200,
            is_stream: false,
          },
          {
            id: 0,
            request_id: 'ch-legacy-2',
            user_id: 12,
            username: '',
            token_id: 34,
            token_name: '',
            model_name: 'claude-sonnet-4-6',
            created_at: 1762900002,
            request: '{"messages":[]}',
            response: '{"id":"msg_2"}',
            truncated: false,
            status: 200,
            is_stream: false,
          },
        ],
        total: 2,
        page: 1,
        page_size: 20,
      },
    },
  })
  const deleteSpy = vi.spyOn(api, 'delete').mockResolvedValue({
    data: {
      success: true,
      data: { deleted: 2 },
    },
  })

  renderManager()

  expect(await screen.findByText('ch-legacy-1')).toBeVisible()
  expect(screen.getByText('ch-legacy-2')).toBeVisible()

  // Single-row delete is disabled when id <= 0, while bulk filter/delete works.
  const deleteButtons = screen.getAllByRole('button', { name: 'Delete' })
  expect(deleteButtons).toHaveLength(2)
  for (const btn of deleteButtons) {
    expect(btn).toBeDisabled()
  }

  fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), {
    target: { value: 'id:12' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Token Name' }), {
    target: { value: '#34' },
  })
  await user.click(screen.getByRole('button', { name: 'Search' }))

  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('user_id=12&token_id=34')
    )
  )

  await user.click(screen.getByRole('button', { name: 'Clear Matching' }))
  const confirmDialog = await screen.findByRole('alertdialog')
  await user.click(
    within(confirmDialog).getByRole('button', { name: 'Delete' })
  )

  await waitFor(() =>
    expect(deleteSpy).toHaveBeenCalledWith(
      '/api/log/context?user_id=12&token_id=34'
    )
  )
})

test('surfaces localized server errors for failed context queries and delete mutations instead of showing empty state', async () => {
  const user = userEvent.setup()
  i18n.addResourceBundle('zhCN', 'translation', zh.translation, true, true)
  i18next.addResourceBundle('zhCN', 'translation', zh.translation, true, true)
  await i18n.changeLanguage('zhCN')
  await i18next.changeLanguage('zhCN')

  // 1. Business-level query error (success: false) must render localized error, not empty state.
  const getSpy = vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: {
      success: false,
      message: 'The time range cannot exceed 30 days',
      message_key: 'The time range cannot exceed {{days}} days',
      message_params: { days: 30 },
    },
  })

  renderManager()

  const expectedRangeError = i18next.t(
    'The time range cannot exceed {{days}} days',
    { days: 30 }
  )
  expect(expectedRangeError).not.toBe('The time range cannot exceed 30 days')
  expect(await screen.findByText(expectedRangeError)).toBeVisible()
  expect(
    screen.queryByText(zh.translation['No raw context records found.'])
  ).not.toBeInTheDocument()

  // 2. Refresh with a valid record, then fail single delete with message_key and verify localized toast.
  getSpy.mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 91,
            request_id: 'req-err-91',
            user_id: 1,
            username: 'root',
            token_id: 5,
            token_name: 'k5',
            model_name: 'gpt-4o',
            created_at: 1762900010,
            request: '{"prompt":"hi"}',
            response: '{"ok":true}',
            truncated: false,
            status: 200,
            is_stream: false,
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      },
    },
  })
  const toastErrorSpy = vi.spyOn(toast, 'error')
  vi.spyOn(api, 'delete').mockResolvedValueOnce({
    data: {
      success: false,
      message: 'Invalid parameters',
      message_key: 'Invalid parameters',
    },
  })

  await user.click(
    screen.getByRole('button', { name: zh.translation['Refresh'] })
  )
  expect(await screen.findByText('req-err-91')).toBeVisible()

  await user.click(
    screen.getByRole('button', { name: zh.translation['Delete'] })
  )
  const confirmDialog = await screen.findByRole('alertdialog')
  await user.click(
    within(confirmDialog).getByRole('button', {
      name: zh.translation['Delete'],
    })
  )

  await waitFor(() =>
    expect(toastErrorSpy).toHaveBeenCalledWith(
      zh.translation['Invalid parameters']
    )
  )
})

test('restricts /usage-logs/context route to admins and exposes Raw Context in the Admin sidebar group', () => {
  const beforeLoad = UsageLogsSectionRoute.options.beforeLoad
  expect(beforeLoad).toBeTypeOf('function')

  // Regular user must be redirected to /403 when navigating to /usage-logs/context
  useAuthStore.getState().auth.setUser({
    id: 9,
    username: 'alice',
    display_name: 'Alice',
    role: ROLE.USER,
    status: 1,
    email: '',
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    aff_code: '',
  })

  let caughtRedirect: unknown
  try {
    beforeLoad?.({
      params: { section: 'context' },
      search: {},
    } as never)
  } catch (err) {
    caughtRedirect = err
  }
  expect(caughtRedirect).toMatchObject({
    options: { to: '/403' },
  })

  // Common logs remain accessible to regular users
  expect(() =>
    beforeLoad?.({
      params: { section: 'common' },
      search: {},
    } as never)
  ).not.toThrow()

  // Admin can load /usage-logs/context without redirect
  useAuthStore.getState().auth.setUser({
    id: 2,
    username: 'admin',
    display_name: 'Admin',
    role: ROLE.ADMIN,
    status: 1,
    email: '',
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    aff_code: '',
  })
  expect(() =>
    beforeLoad?.({
      params: { section: 'context' },
      search: {},
    } as never)
  ).not.toThrow()

  // Sidebar places Raw Context under Admin group (requiredRole: ROLE.ADMIN), never under General
  const { result } = renderHook(() => useSidebarData(), {
    wrapper: ({ children }) => (
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    ),
  })
  const generalGroup = result.current.navGroups.find((g) => g.id === 'general')
  const adminGroup = result.current.navGroups.find((g) => g.id === 'admin')
  expect(
    generalGroup?.items.some(
      (item) =>
        ('url' in item && item.url === '/usage-logs/context') ||
        ('activeUrls' in item &&
          item.activeUrls?.includes('/usage-logs/context'))
    )
  ).toBe(false)
  const adminRawContextItem = adminGroup?.items.find(
    (item) => 'url' in item && item.url === '/usage-logs/context'
  )
  expect(adminRawContextItem).toMatchObject({
    url: '/usage-logs/context',
    requiredRole: ROLE.ADMIN,
  })
})

test('live role demotion on open /usage-logs/context immediately purges raw context query cache and redirects to /403', async () => {
  useAuthStore.getState().auth.setUser({
    id: 2,
    username: 'admin',
    display_name: 'Admin',
    role: ROLE.ADMIN,
    status: 1,
    email: '',
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    aff_code: '',
  })

  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('/api/log/context')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 91,
                request_id: 'req-sensitive-91',
                user_id: 12,
                username: 'alice',
                token_id: 34,
                token_name: 'secret-prod-key',
                model_name: 'gpt-5.4',
                created_at: 1762900100,
                request:
                  '{"messages":[{"role":"user","content":"TOP SECRET PROMPT"}]}',
                response: '{"output":"CONFIDENTIAL COMPLETION"}',
                truncated: false,
                status: 200,
                is_stream: false,
              },
            ],
            total: 1,
            page: 1,
            page_size: 20,
          },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })

  // Seed detail-dialog raw context caches (legacy, conversation, and raw) to verify all are evicted
  client.setQueryData(['log-raw-context', 'req-sensitive-91'], {
    id: 91,
    request: 'TOP SECRET PROMPT',
  })
  client.setQueryData(getContextRecordDetailQueryKey(91, 'conversation'), {
    success: true,
    data: { id: 91, view: 'conversation', conversation_state: 'available' },
  })
  client.setQueryData(getContextRecordDetailQueryKey(91, 'raw'), {
    success: true,
    data: { id: 91, view: 'raw', request: 'TOP SECRET PROMPT', response: '' },
  })

  const root = createRootRoute()
  const auth = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const logsRoute = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: UsageLogs,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const forbiddenRoute = createRoute({
    getParentRoute: () => root,
    path: '/403',
    component: () => <div>Forbidden 403 Page</div>,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      auth.addChildren([logsRoute]),
      forbiddenRoute,
    ]),
    history: createMemoryHistory({ initialEntries: ['/usage-logs/context'] }),
  })

  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )

  expect(await screen.findByText('secret-prod-key')).toBeVisible()
  expect(
    client.getQueriesData({ queryKey: ['usage-log-context-records'] }).length
  ).toBeGreaterThan(0)
  expect(
    client.getQueryData(['log-raw-context', 'req-sensitive-91'])
  ).toBeDefined()

  // Simulate session refresh demoting the administrator to a regular user
  act(() => {
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'admin',
      display_name: 'Admin',
      role: ROLE.USER,
      status: 1,
      email: '',
      quota: 0,
      used_quota: 0,
      request_count: 0,
      group: 'default',
      aff_code: '',
    })
  })

  expect(await screen.findByText('Forbidden 403 Page')).toBeVisible()
  expect(screen.queryByText('secret-prod-key')).not.toBeInTheDocument()
  expect(
    client.getQueriesData({ queryKey: ['usage-log-context-records'] })
  ).toHaveLength(0)
  expect(
    client.getQueryData(['log-raw-context', 'req-sensitive-91'])
  ).toBeUndefined()
  expect(
    client.getQueriesData({ queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY] })
  ).toHaveLength(0)
})

test('formats compliance context deletion audit templates in English and Chinese', async () => {
  await i18n.init({
    lng: 'en',
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })

  expect(
    renderAuditContent(
      {
        op: {
          action: 'log.context_delete',
          params: { id: 42, deleted: 1 },
        },
      },
      i18n.t.bind(i18n)
    )
  ).toBe('Deleted raw context record #42 (1 removed)')

  expect(
    renderAuditContent(
      {
        op: {
          action: 'log.context_clear',
          params: { deleted: 15, username: 'alice' },
        },
      },
      i18n.t.bind(i18n)
    )
  ).toBe('Cleared 15 raw context records')

  await i18n.changeLanguage('zh')
  expect(
    renderAuditContent(
      {
        op: {
          action: 'log.context_delete',
          params: { id: 42, deleted: 1 },
        },
      },
      i18n.t.bind(i18n)
    )
  ).toBe('已删除原始上下文记录 #42（移除 1 条）')
  expect(
    renderAuditContent(
      {
        op: {
          action: 'log.context_clear',
          params: { deleted: 15, username: 'alice' },
        },
      },
      i18n.t.bind(i18n)
    )
  ).toBe('已清理 15 条原始上下文记录')
})

test('requests list with omit_body=1, renders preview and risk/review/encryption badges, and filters by keyword, risk_level, and review_status', async () => {
  const user = userEvent.setup()
  const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 55,
            request_id: 'req-risk-55',
            user_id: 12,
            username: 'bob',
            token_id: 9,
            token_name: 'prod-key',
            model_name: 'gpt-5.4',
            created_at: 1762900200,
            request: '',
            response: '',
            preview_text: 'Leak check: [SECRET]',
            request_bytes: 2048,
            response_bytes: 1536,
            media_stripped: 2,
            encrypted: true,
            truncated: false,
            status: 403,
            is_stream: false,
            risk_level: 'high',
            review_status: 'pending',
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      },
    },
  })

  renderManager()

  expect(await screen.findByText('Leak check: [SECRET]')).toBeVisible()
  expect(screen.getByText('2.0 KB / 1.5 KB')).toBeVisible()
  expect(screen.getByText('High')).toBeVisible()
  expect(screen.getByText('Pending')).toBeVisible()
  expect(screen.getByText('Encrypted')).toBeVisible()
  expect(screen.getByText('2 media stripped')).toBeVisible()
  expect(getSpy).toHaveBeenCalledWith(expect.stringContaining('omit_body=1'))

  fireEvent.change(screen.getByRole('textbox', { name: 'Keyword' }), {
    target: { value: 'secret' },
  })
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('keyword=secret')
    )
  )

  await user.click(screen.getByRole('combobox', { name: 'Risk Level' }))
  await user.click(await screen.findByRole('option', { name: 'Flagged' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('risk_level=flagged')
    )
  )

  await user.click(screen.getByRole('combobox', { name: 'Review Status' }))
  await user.click(await screen.findByRole('option', { name: 'Pending' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('review_status=pending')
    )
  )
})

test('fetches full context record on-demand via GET /api/log/context/:id, renders Conversation View, toggles to Raw Payload, and submits review mutation', async () => {
  const user = userEvent.setup()
  const listRecord = {
    id: 88,
    request_id: 'req-detail-88',
    upstream_request_id: 'up-req-88',
    channel_id: 7,
    ip: '203.0.113.5',
    user_id: 12,
    username: 'alice',
    token_id: 34,
    token_name: 'cursor-prod',
    model_name: 'gpt-5.4',
    created_at: 1762900300,
    request: '',
    response: '',
    preview_text: 'Latest jailbreak prompt',
    request_bytes: 120,
    response_bytes: 240,
    truncated: false,
    status: 200,
    is_stream: true,
    risk_level: 'high',
    review_status: 'pending',
  }
  const fullRecord = {
    ...listRecord,
    relay_format: 'openai',
    risk_tags: 'keyword:jailbreak',
    risk_summary: JSON.stringify([
      {
        source: 'keyword',
        severity: 'high',
        rule: 'rule:keyword:jailbreak',
        detail: 'Matched keyword jailbreak',
      },
    ]),
    conversation_json: JSON.stringify({
      system: 'You are a compliant assistant.',
      turns: [
        { role: 'user', text: 'Earlier question' },
        { role: 'assistant', text: 'Earlier answer' },
        {
          role: 'user',
          text: 'Latest jailbreak prompt',
          media_count: 1,
        },
      ],
      reasoning: 'Internal reasoning trace',
      tool_calls: ['lookup_policy({"topic":"safety"})'],
      reply: 'Reconstructed final reply',
    }),
    request:
      '{"messages":[{"role":"user","content":"Latest jailbreak prompt"}]}',
    response:
      'data: {"choices":[{"delta":{"content":"Reconstructed final reply"}}]}\n\n',
  }

  const getSpy = vi
    .spyOn(api, 'get')
    .mockImplementation(async (url: string) => {
      if (url === '/api/log/context/88?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(fullRecord, 'available'),
          },
        }
      }
      if (url === '/api/log/context/88?view=raw') {
        return {
          data: {
            success: true,
            data: toRawViewPayload(fullRecord),
          },
        }
      }
      return {
        data: {
          success: true,
          data: { items: [listRecord], total: 1, page: 1, page_size: 20 },
        },
      }
    })

  const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({
    data: {
      success: true,
      data: {
        updated: 1,
        review_status: 'violation',
        review_note: 'Confirmed violation',
        reviewed_by: 'root',
        reviewed_at: 1762900400,
      },
    },
  })

  renderManager()

  expect(await screen.findByText('req-detail-88')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'View Details' }))

  const dialog = await screen.findByRole('dialog')
  await waitFor(() =>
    expect(getSpy).toHaveBeenCalledWith(
      '/api/log/context/88?view=conversation',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        disableDuplicate: true,
      })
    )
  )
  // Raw payload must NOT be fetched while only viewing Conversation View, and raw cache remains empty
  expect(getSpy).not.toHaveBeenCalledWith(
    '/api/log/context/88?view=raw',
    expect.anything()
  )
  expect(
    client.getQueryData(getContextRecordDetailQueryKey(88, 'raw'))
  ).toBeUndefined()

  // Metadata & Relay Trace + Risk Hits
  expect(within(dialog).getByText('#7')).toBeVisible()
  expect(within(dialog).getByText('203.0.113.5')).toBeVisible()
  expect(within(dialog).getByText('up-req-88')).toBeVisible()
  expect(within(dialog).getByText('rule:keyword:jailbreak')).toBeVisible()
  expect(within(dialog).getByText('Matched keyword jailbreak')).toBeVisible()
  expect(
    within(dialog).getByRole('button', { name: 'Manage User' })
  ).toBeVisible()

  // Conversation View (default when conversation_json parses)
  expect(within(dialog).getByText('Latest User Input')).toBeVisible()
  expect(within(dialog).getByText('Latest jailbreak prompt')).toBeVisible()
  expect(within(dialog).getByText('Reconstructed final reply')).toBeVisible()
  expect(
    within(dialog).getByText('lookup_policy({"topic":"safety"})')
  ).toBeVisible()

  // Collapsible System Prompt & Reasoning
  await user.click(
    within(dialog).getByRole('button', { name: 'System Prompt' })
  )
  expect(
    within(dialog).getByText('You are a compliant assistant.')
  ).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Reasoning' }))
  expect(within(dialog).getByText('Internal reasoning trace')).toBeVisible()

  // Switch to Raw Payload: fetches ?view=raw on demand
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenCalledWith(
      '/api/log/context/88?view=raw',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        disableDuplicate: true,
      })
    )
  )
  expect(
    await within(dialog).findByText(/Latest jailbreak prompt/)
  ).toBeVisible()
  expect(within(dialog).getByText(/Reconstructed final reply/)).toBeVisible()

  // Compliance Review mutation invalidates and refetches BOTH conversation and raw detail caches
  const convCallsBefore = getSpy.mock.calls.filter(
    ([url]) => url === '/api/log/context/88?view=conversation'
  ).length
  const rawCallsBefore = getSpy.mock.calls.filter(
    ([url]) => url === '/api/log/context/88?view=raw'
  ).length
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
  fireEvent.change(
    within(dialog).getByRole('textbox', { name: 'Review Note' }),
    { target: { value: 'Confirmed violation' } }
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Mark Violation' })
  )
  await waitFor(() =>
    expect(patchSpy).toHaveBeenCalledWith('/api/log/context/88/review', {
      review_status: 'violation',
      review_note: 'Confirmed violation',
    })
  )
  await waitFor(() =>
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [CONTEXT_RECORD_DETAIL_QUERY_KEY],
    })
  )
  await waitFor(() => {
    const convCallsAfter = getSpy.mock.calls.filter(
      ([url]) => url === '/api/log/context/88?view=conversation'
    ).length
    const rawCallsAfter = getSpy.mock.calls.filter(
      ([url]) => url === '/api/log/context/88?view=raw'
    ).length
    expect(convCallsAfter).toBeGreaterThan(convCallsBefore)
    expect(rawCallsAfter).toBeGreaterThan(rawCallsBefore)
  })
})

test('exports matching raw context records as NDJSON', async () => {
  const user = userEvent.setup()
  const activeUser = useAuthStore.getState().auth.user
  if (activeUser) {
    useAuthStore.getState().auth.setBundle({
      access_token: 'test-access-token',
      token_type: 'Bearer',
      access_expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: activeUser,
      session: {
        sid: 'test-sid',
        current: true,
        login_method: 'password',
        ip: '127.0.0.1',
        user_agent: 'vitest',
        created_at: Math.floor(Date.now() / 1000),
        last_active_at: Math.floor(Date.now() / 1000),
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      },
    })
  }
  const record = {
    id: 101,
    request_id: 'req-exp-101',
    user_id: 1,
    username: 'root',
    token_id: 1,
    token_name: 'k1',
    model_name: 'gpt-5.4',
    created_at: 1762900500,
    request: '',
    response: '',
    preview_text: 'hello',
    request_bytes: 10,
    response_bytes: 20,
    truncated: false,
    status: 200,
    is_stream: false,
    risk_level: 'clean',
    review_status: 'none',
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [record], total: 1, page: 1, page_size: 20 },
    },
  })

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `${JSON.stringify(record)}\n${JSON.stringify({ success: true, data: { count: 1 } })}\n`
        )
      )
      controller.close()
    },
  })
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(stream, { status: 200 }))
  const createUrlSpy = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:mock-ndjson')
  const revokeUrlSpy = vi
    .spyOn(URL, 'revokeObjectURL')
    .mockImplementation(() => {})
  const anchorClickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})

  renderManager()
  expect(await screen.findByText('req-exp-101')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Export NDJSON' }))

  await waitFor(() =>
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/log/context/export',
      expect.objectContaining({ credentials: 'include' })
    )
  )
  expect(createUrlSpy).toHaveBeenCalledTimes(1)
  expect(anchorClickSpy).toHaveBeenCalledTimes(1)
  expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-ndjson')
})

test('supports Quick Triage filter pills and renders structured Q/A preview snippets', async () => {
  const user = userEvent.setup()
  const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 201,
            request_id: 'req-qa-201',
            user_id: 3,
            username: 'charlie',
            token_id: 1,
            token_name: 'k1',
            model_name: 'gpt-5.4',
            created_at: 1762900600,
            request: '',
            response: '',
            preview_text: '**How to deploy?** | Use `docker compose up`',
            request_bytes: 50,
            response_bytes: 80,
            truncated: false,
            status: 200,
            is_stream: false,
            risk_level: 'clean',
            review_status: 'pending',
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      },
    },
  })

  renderManager()

  expect(await screen.findByText('How to deploy?')).toBeVisible()
  expect(screen.getByText('Use docker compose up')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Needs Review' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('review_status=pending')
    )
  )

  await user.click(screen.getByRole('button', { name: 'Flagged Only' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('risk_level=flagged')
    )
  )

  await user.click(screen.getByRole('button', { name: 'Confirmed Violations' }))
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('review_status=violation')
    )
  )

  await user.click(screen.getByRole('button', { name: 'All Records' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'All Records' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  )
  expect(await screen.findByText('How to deploy?')).toBeVisible()
  expect(getSpy).toHaveBeenCalledTimes(4)
})

test('supports workbench record navigation, clicking risk hit to search conversation, and SSE Events view in Raw Payload', async () => {
  const user = userEvent.setup()
  const records = [
    {
      id: 301,
      request_id: 'req-nav-301',
      user_id: 10,
      username: 'alice',
      token_id: 1,
      token_name: 'k1',
      model_name: 'gpt-5.4',
      created_at: 1762900700,
      request: '{"messages":[{"role":"user","content":"Check forbiddenword"}]}',
      response: [
        'data: {"choices":[{"delta":{"content":"First chunk"}}]}',
        '',
        'data: {"choices":[{"delta":{"content":"Second chunk"}}]}',
        '',
        'data: [DONE]',
      ].join('\n'),
      preview_text: 'Check forbiddenword',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'Please check **forbiddenword** here' }],
        reply: 'Denied with ```ts\nconst safe = true\n```',
      }),
      risk_level: 'high',
      review_status: 'approved',
      risk_tags: 'keyword:forbiddenword',
      risk_summary: JSON.stringify([
        {
          source: 'keyword',
          severity: 'high',
          rule: 'rule:keyword:forbiddenword',
          detail: 'Matched keyword forbiddenword',
        },
      ]),
      truncated: false,
      status: 200,
      is_stream: true,
    },
    {
      id: 302,
      request_id: 'req-nav-302',
      user_id: 11,
      username: 'bob',
      token_id: 2,
      token_name: 'k2',
      model_name: 'claude-sonnet-4-6',
      created_at: 1762900701,
      request:
        '{"messages":[{"role":"user","content":"Second record prompt"}]}',
      response: '{"id":"msg_302"}',
      preview_text: 'Second record prompt',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'Second record prompt' }],
        reply: 'Second record reply',
      }),
      risk_level: 'medium',
      review_status: 'pending',
      truncated: false,
      status: 200,
      is_stream: false,
    },
  ]

  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/log/context/301?view=conversation') {
      return {
        data: {
          success: true,
          data: toConversationViewPayload(records[0], 'available'),
        },
      }
    }
    if (url === '/api/log/context/301?view=raw') {
      return { data: { success: true, data: toRawViewPayload(records[0]) } }
    }
    if (url === '/api/log/context/302?view=conversation') {
      return {
        data: {
          success: true,
          data: toConversationViewPayload(records[1], 'available'),
        },
      }
    }
    if (url === '/api/log/context/302?view=raw') {
      return { data: { success: true, data: toRawViewPayload(records[1]) } }
    }
    return {
      data: {
        success: true,
        data: { items: records, total: 2, page: 1, page_size: 20 },
      },
    }
  })

  renderManager()
  expect(await screen.findByText('req-nav-301')).toBeVisible()

  const viewButtons = screen.getAllByRole('button', { name: 'View Details' })
  await user.click(viewButtons[0])
  const dialog = await screen.findByRole('dialog')

  // Rendered Markdown mode by default: **forbiddenword** -> <strong>
  const strongEl = await within(dialog).findByText('forbiddenword')
  expect(strongEl.tagName).toBe('STRONG')

  // Click Risk Hit card to populate conversation search
  await user.click(
    within(dialog).getByRole('button', { name: /rule:keyword:forbiddenword/ })
  )
  const convSearchInput = within(dialog).getByRole('textbox', {
    name: 'Search in conversation',
  })
  expect(convSearchInput).toHaveValue('forbiddenword')
  expect(within(dialog).getByText('1 matches')).toBeVisible()

  // Switch to Plain Text to see raw markdown source with search highlight
  await user.click(within(dialog).getByRole('button', { name: 'Plain Text' }))
  expect(
    within(dialog).getByText(
      (_, element) =>
        element?.tagName === 'PRE' &&
        element.textContent === 'Please check **forbiddenword** here'
    )
  ).toBeVisible()
  expect(dialog.querySelector('mark')?.textContent).toBe('forbiddenword')

  // Switch to Raw Payload and inspect SSE Events view
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  await user.click(
    await within(dialog).findByRole('button', { name: /SSE Events/ })
  )
  expect(within(dialog).getByText('content: First chunk')).toBeVisible()
  expect(within(dialog).getByText('content: Second chunk')).toBeVisible()

  // Navigate to next record and back to previous record
  expect(within(dialog).getByText('1 / 2')).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Next record' }))
  expect(await within(dialog).findByText('Second record prompt')).toBeVisible()
  expect(within(dialog).getByText('2 / 2')).toBeVisible()

  await user.click(
    within(dialog).getByRole('button', { name: 'Previous record' })
  )
  expect(await within(dialog).findByText('1 / 2')).toBeVisible()
})

test('raw payload load failure only affects raw view, preserves displayed conversation, and recovers on retry', async () => {
  const user = userEvent.setup()
  const record = {
    id: 401,
    request_id: 'req-raw-err-401',
    user_id: 10,
    username: 'alice',
    token_id: 1,
    token_name: 'k1',
    model_name: 'gpt-5.4',
    created_at: 1762900800,
    request: '{"messages":[{"role":"user","content":"recovered raw body"}]}',
    response: '{"ok":true}',
    preview_text: 'Persisted conversation turn',
    conversation_json: JSON.stringify({
      turns: [{ role: 'user', text: 'Persisted conversation turn' }],
      reply: 'Persisted assistant reply',
    }),
    request_bytes: 60,
    response_bytes: 11,
    truncated: false,
    status: 200,
    is_stream: false,
    risk_level: 'clean',
    review_status: 'none',
  }

  let rawAttempts = 0
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/log/context/401?view=conversation') {
      return {
        data: {
          success: true,
          data: toConversationViewPayload(record, 'available'),
        },
      }
    }
    if (url === '/api/log/context/401?view=raw') {
      rawAttempts += 1
      if (rawAttempts === 1) {
        return {
          data: {
            success: false,
            message: 'Raw storage temporarily unavailable',
          },
        }
      }
      return { data: { success: true, data: toRawViewPayload(record) } }
    }
    return {
      data: {
        success: true,
        data: { items: [record], total: 1, page: 1, page_size: 20 },
      },
    }
  })

  renderManager()
  expect(await screen.findByText('req-raw-err-401')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'View Details' }))
  const dialog = await screen.findByRole('dialog')
  expect(
    await within(dialog).findByText('Persisted assistant reply')
  ).toBeVisible()

  // Switch to Raw Payload -> first attempt fails
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  expect(
    await within(dialog).findByText('Failed to load raw payload')
  ).toBeVisible()
  expect(
    within(dialog).getByText('Raw storage temporarily unavailable')
  ).toBeVisible()

  // Switching back to Conversation View keeps the already-displayed conversation intact
  await user.click(
    within(dialog).getByRole('button', { name: 'Conversation View' })
  )
  expect(within(dialog).getByText('Persisted assistant reply')).toBeVisible()

  // Switch back to Raw Payload and Retry -> succeeds
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  const retryBtn = within(dialog).queryByRole('button', { name: 'Retry' })
  if (retryBtn) {
    await user.click(retryBtn)
  }
  expect(await within(dialog).findByText(/recovered raw body/)).toBeVisible()
})

test('deleting a record evicts both conversation and raw detail caches and aborts in-flight detail requests on close', async () => {
  const user = userEvent.setup()
  const record = {
    id: 402,
    request_id: 'req-del-402',
    user_id: 10,
    username: 'alice',
    token_id: 1,
    token_name: 'k1',
    model_name: 'gpt-5.4',
    created_at: 1762900900,
    request: '{"messages":[{"role":"user","content":"to be deleted"}]}',
    response: '{"ok":true}',
    preview_text: 'to be deleted',
    conversation_json: JSON.stringify({
      turns: [{ role: 'user', text: 'to be deleted' }],
    }),
    request_bytes: 55,
    response_bytes: 11,
    truncated: false,
    status: 200,
    is_stream: false,
    risk_level: 'clean',
    review_status: 'none',
  }

  let capturedRawSignal: AbortSignal | undefined
  vi.spyOn(api, 'get').mockImplementation(
    async (url: string, config?: ApiRequestConfig) => {
      if (url === '/api/log/context/402?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(record, 'available'),
          },
        }
      }
      if (url === '/api/log/context/402?view=raw') {
        capturedRawSignal = config?.signal as AbortSignal | undefined
        return new Promise(() => {
          // Keep pending until aborted by closing the dialog
        })
      }
      return {
        data: {
          success: true,
          data: { items: [record], total: 1, page: 1, page_size: 20 },
        },
      }
    }
  )
  vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: { deleted: 1 } },
  })

  renderManager()
  expect(await screen.findByText('req-del-402')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'View Details' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText('to be deleted')).toBeVisible()

  // Trigger raw fetch, then close dialog while raw fetch is in flight -> signal must abort
  await user.click(within(dialog).getByRole('button', { name: 'Raw Payload' }))
  await waitFor(() => expect(capturedRawSignal).toBeDefined())
  expect(capturedRawSignal?.aborted).toBe(false)

  await user.click(within(dialog).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(capturedRawSignal?.aborted).toBe(true))

  // Seed raw cache too and delete record -> both conversation and raw caches must be evicted
  client.setQueryData(getContextRecordDetailQueryKey(402, 'raw'), {
    success: true,
    data: toRawViewPayload(record),
  })
  expect(
    client.getQueryData(getContextRecordDetailQueryKey(402, 'conversation'))
  ).toBeDefined()
  expect(
    client.getQueryData(getContextRecordDetailQueryKey(402, 'raw'))
  ).toBeDefined()

  await user.click(screen.getByRole('button', { name: 'Delete' }))
  const confirmDialog = await screen.findByRole('alertdialog')
  await user.click(
    within(confirmDialog).getByRole('button', { name: 'Delete' })
  )

  await waitFor(() =>
    expect(
      client.getQueryData(getContextRecordDetailQueryKey(402, 'conversation'))
    ).toBeUndefined()
  )
  expect(
    client.getQueryData(getContextRecordDetailQueryKey(402, 'raw'))
  ).toBeUndefined()
})

test('closing and reopening the same record resets raw view state, avoids refetching raw, and parses conversation_json once on cold open', async () => {
  const user = userEvent.setup()
  const conversationJson = JSON.stringify({
    turns: [{ role: 'user', text: 'reopen test prompt' }],
    reply: 'reopen test reply',
  })
  const record = {
    id: 403,
    request_id: 'req-reopen-403',
    user_id: 10,
    username: 'alice',
    token_id: 1,
    token_name: 'k1',
    model_name: 'gpt-5.4',
    created_at: 1762901000,
    request: '{"messages":[{"role":"user","content":"reopen test prompt"}]}',
    response: '{"ok":true}',
    preview_text: 'reopen test prompt',
    conversation_json: conversationJson,
    request_bytes: 60,
    response_bytes: 11,
    truncated: false,
    status: 200,
    is_stream: false,
    risk_level: 'clean',
    review_status: 'none',
  }

  let rawCalls = 0
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/log/context/403?view=conversation') {
      return {
        data: {
          success: true,
          data: toConversationViewPayload(record, 'available'),
        },
      }
    }
    if (url === '/api/log/context/403?view=raw') {
      rawCalls += 1
      return { data: { success: true, data: toRawViewPayload(record) } }
    }
    return {
      data: {
        success: true,
        data: { items: [record], total: 1, page: 1, page_size: 20 },
      },
    }
  })

  renderManager()
  expect(await screen.findByText('req-reopen-403')).toBeVisible()

  // Cold open: conversation_json must be parsed at most once (no double JSON.parse)
  const parseSpy = vi.spyOn(JSON, 'parse')
  await user.click(screen.getByRole('button', { name: 'View Details' }))
  const firstDialog = await screen.findByRole('dialog')
  expect(
    await within(firstDialog).findByText('reopen test reply')
  ).toBeVisible()
  const convParseCount = parseSpy.mock.calls.filter(
    ([text]) => text === conversationJson
  ).length
  expect(convParseCount).toBe(1)
  expect(rawCalls).toBe(0)

  // Switch to Raw Payload -> fetches ?view=raw once
  await user.click(
    within(firstDialog).getByRole('button', { name: 'Raw Payload' })
  )
  expect(
    await within(firstDialog).findByText(/reopen test prompt/)
  ).toBeVisible()
  expect(rawCalls).toBe(1)

  // Close dialog and evict raw cache (simulating post-gcTime), then reopen the SAME record
  await user.click(within(firstDialog).getByRole('button', { name: 'Close' }))
  client.removeQueries({
    queryKey: getContextRecordDetailQueryKey(403, 'raw'),
  })

  await user.click(screen.getByRole('button', { name: 'View Details' }))
  const reopenedDialog = await screen.findByRole('dialog')
  expect(
    await within(reopenedDialog).findByText('reopen test reply')
  ).toBeVisible()
  // Must reopen cleanly in Conversation View without triggering ?view=raw
  expect(rawCalls).toBe(1)
  expect(
    reopenedDialog
      .querySelector('[data-context-view-mode]')
      ?.getAttribute('data-context-view-mode')
  ).toBe('conversation')
})

test('caches search queries across filter switches, passes nocache=1 on manual refresh, and restores filters from sessionStorage', async () => {
  const user = userEvent.setup()
  const requestedUrls: string[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    requestedUrls.push(url)
    return {
      data: {
        success: true,
        data: {
          items: [
            {
              id: 501,
              request_id: url.includes('keyword=alpha')
                ? 'req-alpha'
                : 'req-default',
              user_id: 1,
              username: 'root',
              token_id: 1,
              token_name: 'k1',
              model_name: 'gpt-5',
              created_at: 1762902000,
              truncated: false,
              status: 200,
              is_stream: false,
            },
          ],
          total: 1,
          page: 1,
          page_size: 20,
        },
      },
    }
  })

  const firstView = renderManager()
  expect(await screen.findByText('req-default')).toBeVisible()
  expect(requestedUrls).toHaveLength(1)
  expect(requestedUrls[0]).not.toContain('nocache=1')

  const keywordInput = screen.getByRole('textbox', { name: 'Keyword' })
  await user.type(keywordInput, 'alpha')
  await user.click(screen.getByRole('button', { name: 'Search' }))

  expect(await screen.findByText('req-alpha')).toBeVisible()
  expect(requestedUrls).toHaveLength(2)
  expect(requestedUrls[1]).toContain('keyword=alpha')

  // Unmount and remount with the same QueryClient: sessionStorage restores filter & TanStack Query serves cached result without refetching
  firstView.unmount()
  renderManager()

  expect(await screen.findByText('req-alpha')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Keyword' })).toHaveValue('alpha')
  expect(requestedUrls).toHaveLength(2)

  // Manual Refresh must bypass cache with nocache=1
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(requestedUrls).toHaveLength(3))
  expect(requestedUrls[2]).toContain('nocache=1')
  expect(requestedUrls[2]).toContain('keyword=alpha')

  // Reset returns to default cached query without refetching within staleTime
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(await screen.findByText('req-default')).toBeVisible()
  expect(requestedUrls).toHaveLength(3)
})
