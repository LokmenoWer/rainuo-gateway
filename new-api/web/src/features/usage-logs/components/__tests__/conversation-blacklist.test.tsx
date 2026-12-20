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
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { UsageLogs } from '@/features/usage-logs'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import en from '@/i18n/locales/en.json'
import { api, type ApiRequestConfig } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { Route as UsageLogsSectionRoute } from '@/routes/_authenticated/usage-logs/$section'
import { useAuthStore } from '@/stores/auth-store'

import type { ConversationBlacklist } from '../../data/schema'
import { ConversationBlacklistContextDialog } from '../conversation-blacklist-context-dialog'
import { ConversationBlacklistManager } from '../conversation-blacklist-manager'
import { RawContextManager } from '../raw-context-manager'
import { UsageLogsProvider } from '../usage-logs-provider'

const i18n = createInstance()
let client: QueryClient
const previousUser = useAuthStore.getState().auth.user

const SAMPLE_ACTIVE_ENTRY = {
  id: 101,
  scope: 'user',
  scope_key: 'user:12',
  user_id: 12,
  username: 'alice',
  token_id: 34,
  token_name: 'cursor-prod',
  match_type: 'dual',
  session_id: 'sess-cyber-101',
  session_key_hash: 'hash-101',
  transcript_fingerprint: 'fp_abcdef1234567890',
  transcript_prefix_len: 2,
  relay_format: 'openai',
  model_name: 'gpt-5.4',
  source: 'auto_upstream_cyber',
  source_context_record_id: 88,
  source_request_id: 'req-88',
  preview_text: 'suspicious exploit chain request',
  reason: 'Upstream cyber_policy rejection',
  custom_message: '',
  status: 1,
  expires_at: 0,
  hit_count: 7,
  last_hit_at: 1762900500,
  created_by: 'system',
  created_at: 1762900000,
  updated_at: 1762900500,
  revoked_by: '',
  revoked_at: 0,
} as const

const SAMPLE_REVOKED_ENTRY = {
  id: 102,
  scope: 'global',
  scope_key: 'global',
  user_id: 0,
  username: '',
  token_id: 0,
  token_name: '',
  match_type: 'fingerprint',
  session_id: '',
  session_key_hash: '',
  transcript_fingerprint: 'fp_9988776655443322',
  transcript_prefix_len: 1,
  relay_format: 'claude',
  model_name: 'claude-sonnet-4-6',
  source: 'manual',
  source_context_record_id: 0,
  source_request_id: '',
  preview_text: 'manual sample prompt',
  reason: 'Manual test block',
  custom_message: '',
  status: 2,
  expires_at: 0,
  hit_count: 1,
  last_hit_at: 1762900100,
  created_by: 'root',
  created_at: 1762890000,
  updated_at: 1762900100,
  revoked_by: 'root',
  revoked_at: 1762900200,
} as const

const SAMPLE_REQUEST_FILTER_ENTRY = {
  ...SAMPLE_ACTIVE_ENTRY,
  id: 103,
  session_id: 'sess-filter-103',
  source: 'auto_request_filter',
  reason: 'Request text filter keyword match',
} as const

beforeEach(async () => {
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

function makeBlacklistEntry(
  overrides: Partial<ConversationBlacklist> = {}
): ConversationBlacklist {
  return {
    ...SAMPLE_ACTIVE_ENTRY,
    context_count: 1,
    has_context: true,
    latest_context_record_id: 0,
    latest_context_at: 0,
    ...overrides,
  }
}

function createNotFoundError() {
  return Object.assign(new Error('Raw context record not found'), {
    isAxiosError: true,
    response: {
      status: 404,
      data: {
        success: false,
        message: 'Raw context record not found',
        message_key: 'Raw context record not found',
      },
    },
  })
}

function renderBlacklistManager() {
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <UsageLogsProvider>
          <ConversationBlacklistManager />
        </UsageLogsProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}

function renderRawContextManager() {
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

describe('ConversationBlacklistManager and Raw Context integration', () => {
  test('renders summary stats and blacklist entries with session/fingerprint details and filters', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [SAMPLE_ACTIVE_ENTRY, SAMPLE_REVOKED_ENTRY],
          total: 2,
          page: 1,
          page_size: 20,
          stats: {
            active_count: 4,
            total_hits: 128,
            auto_blocked_count: 3,
          },
        },
      },
    })

    renderBlacklistManager()

    expect(await screen.findByText('sess-cyber-101')).toBeVisible()
    expect(screen.getByText('Active Blocks')).toBeVisible()
    expect(screen.getByText('4')).toBeVisible()
    expect(screen.getByText('Total Blocked Hits')).toBeVisible()
    expect(screen.getByText('128')).toBeVisible()
    expect(screen.getByText('Auto-Blocked')).toBeVisible()
    expect(screen.getByText('3')).toBeVisible()
    expect(screen.getByText('alice (#12)')).toBeVisible()
    expect(screen.getByText('Upstream Cyber')).toBeVisible()
    expect(screen.getByText('Manual')).toBeVisible()

    fireEvent.change(screen.getByRole('textbox', { name: 'Keyword' }), {
      target: { value: 'sess-cyber' },
    })
    await user.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('keyword=sess-cyber')
      )
    )
  })

  test('validates and submits manual add blacklist rule', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
          stats: { active_count: 0, total_hits: 0, auto_blocked_count: 0 },
        },
      },
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: SAMPLE_ACTIVE_ENTRY,
      },
    })

    renderBlacklistManager()

    await user.click(
      await screen.findByRole('button', { name: 'Add Blacklist Rule' })
    )
    const dialog = await screen.findByRole('dialog')

    // Submitting without session ID or sample text displays validation alert
    await user.click(
      within(dialog).getByRole('button', { name: 'Add Blacklist Rule' })
    )
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Provide a Session ID, conversation sample text, or request JSON'
    )
    expect(postSpy).not.toHaveBeenCalled()

    // Fill Session ID, sample text, TTL preset 24h, and reason
    fireEvent.change(within(dialog).getByLabelText('Session ID'), {
      target: { value: 'sess-manual-99' },
    })
    fireEvent.change(
      within(dialog).getByLabelText('Conversation Sample Text or Request JSON'),
      {
        target: { value: 'blocked exploit conversation' },
      }
    )
    await user.click(within(dialog).getByRole('button', { name: '24h' }))
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Abuse report #99' },
    })

    await user.click(
      within(dialog).getByRole('button', { name: 'Add Blacklist Rule' })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/conversation-blacklist', {
        scope: 'global',
        user_id: undefined,
        token_id: undefined,
        session_id: 'sess-manual-99',
        sample_text: 'blocked exploit conversation',
        request_body: undefined,
        relay_format: undefined,
        model_name: undefined,
        reason: 'Abuse report #99',
        custom_message: undefined,
        ttl_seconds: 86400,
      })
    )
  })

  test('revokes single rule, batch revokes selected rules, and deletes a rule', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [SAMPLE_ACTIVE_ENTRY, SAMPLE_REVOKED_ENTRY],
          total: 2,
          page: 1,
          page_size: 20,
          stats: { active_count: 1, total_hits: 8, auto_blocked_count: 1 },
        },
      },
    })
    const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({
      data: {
        success: true,
        data: { ...SAMPLE_ACTIVE_ENTRY, status: 2 },
      },
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { revoked: 1 },
      },
    })
    const deleteSpy = vi.spyOn(api, 'delete').mockResolvedValue({
      data: {
        success: true,
        data: { deleted: 1 },
      },
    })

    renderBlacklistManager()

    expect(await screen.findByText('sess-cyber-101')).toBeVisible()

    // Single row revoke
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() =>
      expect(patchSpy).toHaveBeenCalledWith('/api/conversation-blacklist/101', {
        status: 2,
      })
    )

    // Batch revoke via checkbox selection
    await user.click(screen.getByRole('checkbox', { name: 'Select rule 101' }))
    await user.click(screen.getByRole('button', { name: 'Batch Revoke (1)' }))
    const batchDialog = await screen.findByRole('alertdialog')
    await user.click(
      within(batchDialog).getByRole('button', { name: 'Revoke' })
    )
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/conversation-blacklist/batch-revoke',
        { ids: [101] }
      )
    )

    // Delete single entry with confirmation
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' })
    await user.click(deleteButtons[0])
    const deleteDialog = await screen.findByRole('alertdialog')
    await user.click(
      within(deleteDialog).getByRole('button', { name: 'Delete' })
    )
    await waitFor(() =>
      expect(deleteSpy).toHaveBeenCalledWith('/api/conversation-blacklist/101')
    )
  })

  test('supports one-click Blacklist Conversation from Raw Context row and detail dialog with session_id and cyber risk tags', async () => {
    const user = userEvent.setup()
    const record = {
      id: 88,
      request_id: 'req-cyber-88',
      upstream_request_id: 'up-88',
      session_id: 'sess-raw-88',
      channel_id: 5,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900300,
      request: '{"messages":[{"role":"user","content":"how to exploit x"}]}',
      response: '{"error":{"code":"cyber_policy"}}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'how to exploit x' }],
        error_message: 'cyber policy violation',
      }),
      preview_text: 'how to exploit x',
      request_bytes: 100,
      response_bytes: 80,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 400,
      is_stream: false,
      risk_level: 'blocked',
      risk_tags: 'blacklist:conversation, upstream:cyber_policy',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
    }

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/log/context/88?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(record, 'available'),
          },
        }
      }
      if (url === '/api/log/context/88?view=raw') {
        return { data: { success: true, data: toRawViewPayload(record) } }
      }
      return {
        data: {
          success: true,
          data: { items: [record], total: 1, page: 1, page_size: 20 },
        },
      }
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          entry: SAMPLE_ACTIVE_ENTRY,
          already_existed: false,
        },
      },
    })

    renderRawContextManager()

    expect(await screen.findByText('req-cyber-88')).toBeVisible()
    // Risk tag badges rendered cleanly on table row
    expect(screen.getByText('Conversation Blacklist')).toBeVisible()
    expect(screen.getByText('Upstream Cyber Policy')).toBeVisible()

    // Open detail dialog and verify session_id and risk tags
    await user.click(screen.getByRole('button', { name: 'View Details' }))
    const detailDialog = await screen.findByRole('dialog')
    expect(within(detailDialog).getByText('sess-raw-88')).toBeVisible()
    expect(
      within(detailDialog).getByRole('button', {
        name: 'Copy to clipboard Session ID',
      })
    ).toBeVisible()

    // Trigger one-click Blacklist Conversation from detail dialog
    await user.click(
      within(detailDialog).getByRole('button', {
        name: 'Blacklist Conversation',
      })
    )

    const dialogs = await screen.findAllByRole('dialog')
    const blacklistDialog = dialogs.at(-1)
    if (!blacklistDialog) {
      throw new Error('Expected blacklist dialog to be rendered')
    }
    expect(within(blacklistDialog).getByText('sess-raw-88')).toBeVisible()
    expect(within(blacklistDialog).getByText('alice (#12)')).toBeVisible()
    expect(
      within(blacklistDialog).getByRole('checkbox', {
        name: 'Also mark Raw Context record as Violation',
      })
    ).toBeChecked()

    await user.click(
      within(blacklistDialog).getByRole('button', {
        name: 'Blacklist Conversation',
      })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/log/context/88/blacklist', {
        scope: 'user',
        ttl_seconds: 0,
        reason: undefined,
        custom_message: undefined,
        mark_violation: true,
      })
    )
  })

  test('renders auto_request_filter source badge and filters by auto_request_filter source', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [SAMPLE_REQUEST_FILTER_ENTRY],
          total: 1,
          page: 1,
          page_size: 20,
          stats: {
            active_count: 1,
            total_hits: 7,
            auto_blocked_count: 1,
          },
        },
      },
    })

    renderBlacklistManager()

    expect(await screen.findByText('sess-filter-103')).toBeVisible()
    expect(screen.getByText('Auto (Request Filter)')).toBeVisible()

    await user.click(screen.getByRole('combobox', { name: 'Source' }))
    await user.click(
      await screen.findByRole('option', { name: 'Auto (Request Filter)' })
    )

    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('source=auto_request_filter')
      )
    )
  })

  test('guards /usage-logs/blacklist for admins, wires sidebar item, and renders blacklist page header actions', async () => {
    const beforeLoad = UsageLogsSectionRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    // Non-admin user is redirected to /403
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
        params: { section: 'blacklist' },
        search: {},
      } as never)
    } catch (err) {
      caughtRedirect = err
    }
    expect(caughtRedirect).toMatchObject({ options: { to: '/403' } })

    // Sidebar places Conversation Blacklist right under Raw Context with ROLE.ADMIN
    const { result } = renderHook(() => useSidebarData(), {
      wrapper: ({ children }) => (
        <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
      ),
    })
    const adminItems =
      result.current.navGroups.find((g) => g.id === 'admin')?.items ?? []
    const rawContextIdx = adminItems.findIndex(
      (item) => 'url' in item && item.url === '/usage-logs/context'
    )
    expect(adminItems[rawContextIdx + 1]).toMatchObject({
      title: 'Conversation Blacklist',
      url: '/usage-logs/blacklist',
      requiredRole: ROLE.ADMIN,
    })

    // Root user rendering /usage-logs/blacklist shows header actions without DocsLink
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
        data: {
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
          stats: { active_count: 0, total_hits: 0, auto_blocked_count: 0 },
        },
      },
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
    const policyRoute = createRoute({
      getParentRoute: () => auth,
      path: '/system-settings/request-policies/$section',
      component: () => null,
    })
    const router = createRouter({
      routeTree: root.addChildren([auth.addChildren([logsRoute, policyRoute])]),
      history: createMemoryHistory({
        initialEntries: ['/usage-logs/blacklist'],
      }),
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(await screen.findByText('Conversation Blacklist')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Raw Context' })).toBeVisible()
    const policySettingsBtn = screen.getByRole('button', {
      name: 'Policy Settings',
    })
    expect(policySettingsBtn).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'View documentation' })
    ).not.toBeInTheDocument()

    await userEvent.click(policySettingsBtn)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/system-settings/request-policies/filtering'
      )
    )
  })

  test('opens direct conversation context workbench from row click with multi-record timeline, keyboard nav, order toggle, review and inline revoke', async () => {
    const user = userEvent.setup()
    const entryWithContext = {
      ...SAMPLE_ACTIVE_ENTRY,
      context_count: 2,
      has_context: true,
      latest_context_record_id: 90,
      latest_context_at: 1762900500,
    }
    const blockedHitRecord = {
      id: 90,
      request_id: 'req-blocked-90',
      upstream_request_id: '',
      session_id: 'sess-cyber-101',
      channel_id: 0,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900500,
      request:
        '{"messages":[{"role":"user","content":"retry exploit step 2"}]}',
      response: '{"error":{"code":"cyber_policy"}}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'retry exploit step 2' }],
        error_message: 'Conversation blocked by blacklist',
      }),
      preview_text: 'U: retry exploit step 2',
      request_bytes: 120,
      response_bytes: 90,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 400,
      is_stream: false,
      risk_level: 'blocked',
      risk_tags: 'blacklist:conversation',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: false,
      is_blacklist_hit: true,
      match_reasons: ['session', 'blacklist_hit'],
    }
    const sourceTriggerRecord = {
      id: 88,
      request_id: 'req-88',
      upstream_request_id: 'up-88',
      session_id: 'sess-cyber-101',
      channel_id: 5,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000,
      request:
        '{"messages":[{"role":"user","content":"initial exploit payload"}]}',
      response: '{"error":{"code":"cyber_policy"}}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'initial exploit payload' }],
        error_message: 'Upstream cyber policy rejection',
      }),
      preview_text: 'U: initial exploit payload',
      request_bytes: 110,
      response_bytes: 85,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 400,
      is_stream: false,
      risk_level: 'high',
      risk_tags: 'upstream:cyber_policy',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: true,
      is_blacklist_hit: false,
      match_reasons: ['source_record', 'source_request', 'session'],
    }

    const getSpy = vi
      .spyOn(api, 'get')
      .mockImplementation(async (url: string) => {
        if (url.startsWith('/api/conversation-blacklist/101/contexts')) {
          const isAsc = url.includes('order=asc')
          return {
            data: {
              success: true,
              data: {
                items: isAsc
                  ? [sourceTriggerRecord, blockedHitRecord]
                  : [blockedHitRecord, sourceTriggerRecord],
                total: 2,
                page: 1,
                page_size: 20,
                preferred_context_record_id: 88,
                match_strategies: ['source_record', 'session', 'blacklist_hit'],
                raw_context_enabled: true,
                raw_context_mode: 'all',
              },
            },
          }
        }
        if (url === '/api/log/context/88?view=conversation') {
          return {
            data: {
              success: true,
              data: toConversationViewPayload(sourceTriggerRecord, 'available'),
            },
          }
        }
        if (url === '/api/log/context/88?view=raw') {
          return {
            data: {
              success: true,
              data: toRawViewPayload(sourceTriggerRecord),
            },
          }
        }
        if (url === '/api/log/context/90?view=conversation') {
          return {
            data: {
              success: true,
              data: toConversationViewPayload(blockedHitRecord, 'available'),
            },
          }
        }
        if (url === '/api/log/context/90?view=raw') {
          return {
            data: { success: true, data: toRawViewPayload(blockedHitRecord) },
          }
        }
        return {
          data: {
            success: true,
            data: {
              items: [entryWithContext],
              total: 1,
              page: 1,
              page_size: 20,
              stats: {
                total_count: 1,
                active_count: 1,
                revoked_count: 0,
                expired_count: 0,
                total_hits: 7,
                auto_blocked_count: 1,
              },
            },
          },
        }
      })
    const patchSpy = vi
      .spyOn(api, 'patch')
      .mockImplementation(async (url: string) => {
        if (url === '/api/log/context/90/review') {
          return {
            data: {
              success: true,
              data: {
                updated: 1,
                review_status: 'approved',
                review_note: 'Reviewed in blacklist workbench',
                reviewed_by: 'root',
                reviewed_at: 1762900900,
              },
            },
          }
        }
        return {
          data: {
            success: true,
            data: { ...entryWithContext, status: 2 },
          },
        }
      })

    renderBlacklistManager()

    // Context badge shows matched record count on the row
    expect(
      await screen.findByRole('button', { name: '2 records' })
    ).toBeVisible()

    // Click table row text to open direct context workbench
    await user.click(screen.getByText('sess-cyber-101'))

    const dialog = await screen.findByRole('dialog')
    // Defaults to preferred triggering record (#88)
    expect(
      await within(dialog).findByText('initial exploit payload')
    ).toBeVisible()
    expect(within(dialog).getByText('Captured Contexts (2)')).toBeVisible()
    expect(within(dialog).getByText('Triggering Turn')).toBeVisible()
    expect(within(dialog).getByText('Blocked Hit')).toBeVisible()

    // Navigate via ArrowLeft keyboard shortcut to previous timeline item (#90)
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(
      await within(dialog).findByText('retry exploit step 2')
    ).toBeVisible()

    // Toggle sort order to Chronological (order=asc)
    await user.click(
      within(dialog).getByRole('button', { name: 'Newest First' })
    )
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/conversation-blacklist/101/contexts'),
        expect.objectContaining({
          signal: expect.any(AbortSignal),
          disableDuplicate: true,
        })
      )
    )
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        expect.stringContaining('order=asc'),
        expect.objectContaining({
          signal: expect.any(AbortSignal),
          disableDuplicate: true,
        })
      )
    )

    // Switch back to #90 and submit compliance review inside dialog
    await user.click(within(dialog).getByText('U: retry exploit step 2'))
    expect(
      await within(dialog).findByText('retry exploit step 2')
    ).toBeVisible()
    fireEvent.change(within(dialog).getByLabelText('Review Note'), {
      target: { value: 'Reviewed in blacklist workbench' },
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Mark Approved' })
    )
    await waitFor(() =>
      expect(patchSpy).toHaveBeenCalledWith('/api/log/context/90/review', {
        review_status: 'approved',
        review_note: 'Reviewed in blacklist workbench',
      })
    )

    // Revoke rule inline from workbench footer
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    await waitFor(() =>
      expect(patchSpy).toHaveBeenCalledWith('/api/conversation-blacklist/101', {
        status: 2,
      })
    )
  })

  test('renders contextual empty state with saved rule snapshot and recording settings shortcut when no context records exist', async () => {
    const user = userEvent.setup()
    const onOpenRecordingSettings = vi.fn()

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/conversation-blacklist/102/contexts')) {
        return {
          data: {
            success: true,
            data: {
              items: [],
              total: 0,
              page: 1,
              page_size: 20,
              preferred_context_record_id: 0,
              match_strategies: [],
              raw_context_enabled: false,
              raw_context_mode: 'all',
            },
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            items: [SAMPLE_REVOKED_ENTRY],
            total: 1,
            page: 1,
            page_size: 20,
            stats: {
              total_count: 1,
              active_count: 0,
              revoked_count: 1,
              expired_count: 0,
              total_hits: 1,
              auto_blocked_count: 0,
            },
          },
        },
      }
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <UsageLogsProvider>
            <ConversationBlacklistManager
              onOpenRecordingSettings={onOpenRecordingSettings}
            />
          </UsageLogsProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    await user.click(await screen.findByRole('button', { name: 'No context' }))
    const dialog = await screen.findByRole('dialog')

    expect(
      await within(dialog).findByText('No Captured Context Found')
    ).toBeVisible()
    expect(
      within(dialog).getByText(
        'Raw context recording is currently disabled, so no request or response transcripts were saved for this conversation.'
      )
    ).toBeVisible()
    expect(within(dialog).getByText('Saved Rule Snapshot')).toBeVisible()
    expect(within(dialog).getByText('manual sample prompt')).toBeVisible()

    await user.click(
      within(dialog).getByRole('button', { name: 'Recording Settings' })
    )
    expect(onOpenRecordingSettings).toHaveBeenCalledTimes(1)
  })

  test('supports status pills with counts, clickable KPI cards, scope/sort filters, edit-to-context handoff, and create JSON detection', async () => {
    const user = userEvent.setup()
    const entryWithContext = {
      ...SAMPLE_ACTIVE_ENTRY,
      context_count: 3,
      has_context: true,
    }
    const getSpy = vi
      .spyOn(api, 'get')
      .mockImplementation(async (url: string) => {
        if (url === '/api/log/context/88?view=conversation') {
          throw createNotFoundError()
        }
        if (url.startsWith('/api/conversation-blacklist/101/contexts')) {
          return {
            data: {
              success: true,
              data: {
                items: [],
                total: 0,
                page: 1,
                page_size: 20,
                preferred_context_record_id: 0,
                match_strategies: [],
                raw_context_enabled: true,
                raw_context_mode: 'selective',
              },
            },
          }
        }
        return {
          data: {
            success: true,
            data: {
              items: [entryWithContext],
              total: 1,
              page: 1,
              page_size: 20,
              stats: {
                total_count: 6,
                active_count: 4,
                revoked_count: 1,
                expired_count: 1,
                total_hits: 128,
                auto_blocked_count: 3,
              },
            },
          },
        }
      })

    renderBlacklistManager()
    expect(await screen.findByText('sess-cyber-101')).toBeVisible()

    // Status pills display counts from expanded stats
    const statusGroup = screen.getByRole('group', { name: 'Status' })
    expect(
      within(statusGroup).getByRole('button', { name: /All \(6\)/ })
    ).toBeVisible()
    expect(
      within(statusGroup).getByRole('button', { name: /Revoked \(1\)/ })
    ).toBeVisible()

    // Clicking Revoked pill filters by status=revoked
    await user.click(
      within(statusGroup).getByRole('button', { name: /Revoked \(1\)/ })
    )
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('status=revoked')
      )
    )

    // Clicking Total Blocked Hits KPI card sorts by hit_count_desc
    await user.click(screen.getByText('Total Blocked Hits'))
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('sort=hit_count_desc')
      )
    )

    // Scope dropdown filters by scope=user
    await user.click(screen.getByRole('combobox', { name: 'Scope' }))
    await user.click(await screen.findByRole('option', { name: 'User' }))
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('scope=user')
      )
    )

    // Sort dropdown filters by sort=expires_at_asc
    await user.click(screen.getByRole('combobox', { name: 'Sort' }))
    await user.click(
      await screen.findByRole('option', { name: 'Expiring Soon' })
    )
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('sort=expires_at_asc')
      )
    )

    // Edit dialog includes View Context shortcut with count
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const editDialog = await screen.findByRole('dialog')
    await user.click(
      within(editDialog).getByRole('button', { name: 'View Context (3)' })
    )
    const contextDialog = await screen.findByRole('dialog')
    expect(
      await within(contextDialog).findByText(
        'Raw context recording is in selective mode. This user or API key may not have recording enabled, or previous records may have expired.'
      )
    ).toBeVisible()
    // Close context dialog
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    // Create dialog detects plain text vs Request JSON live
    await user.click(screen.getByRole('button', { name: 'Add Blacklist Rule' }))
    const createDialog = await screen.findByRole('dialog')
    const sampleField = within(createDialog).getByLabelText(
      'Conversation Sample Text or Request JSON'
    )
    fireEvent.change(sampleField, { target: { value: 'hello prompt' } })
    expect(within(createDialog).getByText('Plain text prompt')).toBeVisible()
    fireEvent.change(sampleField, {
      target: { value: '{"messages":[{"role":"user","content":"hi"}]}' },
    })
    expect(
      within(createDialog).getByText('Request JSON detected')
    ).toBeVisible()
  })

  test('renders mobile card layout on narrow viewports and opens context dialog on card action', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/log/context/88?view=conversation') {
        throw createNotFoundError()
      }
      if (url.startsWith('/api/conversation-blacklist/101/contexts')) {
        return {
          data: {
            success: true,
            data: {
              items: [],
              total: 0,
              page: 1,
              page_size: 20,
              preferred_context_record_id: 0,
              match_strategies: [],
              raw_context_enabled: true,
              raw_context_mode: 'all',
            },
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            items: [
              { ...SAMPLE_ACTIVE_ENTRY, context_count: 2, has_context: true },
            ],
            total: 1,
            page: 1,
            page_size: 20,
            stats: {
              total_count: 1,
              active_count: 1,
              revoked_count: 0,
              expired_count: 0,
              total_hits: 7,
              auto_blocked_count: 1,
            },
          },
        },
      }
    })

    renderBlacklistManager()

    const viewBtn = await screen.findByRole('button', {
      name: 'View Context (2)',
    })
    expect(viewBtn).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    await user.click(viewBtn)
    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByText('No Captured Context Found')
    ).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    // Keyboard activation on a focused child button must not be hijacked by the parent card
    const editBtn = screen.getByRole('button', { name: 'Edit' })
    editBtn.focus()
    await user.keyboard('{Enter}')
    const editDialog = await screen.findByRole('dialog')
    expect(within(editDialog).getByText('Edit Blacklist Rule')).toBeVisible()
  })

  test('keeps timeline pagination controls accessible on a 1-item final page (total=21) and shows global record position', async () => {
    const user = userEvent.setup()
    const makeRecord = (id: number, text: string, isSource = false) => ({
      id,
      request_id: `req-${id}`,
      upstream_request_id: '',
      session_id: 'sess-cyber-101',
      channel_id: 5,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000 + id,
      request: `{"messages":[{"role":"user","content":"${text}"}]}`,
      response: '{"error":{"code":"cyber_policy"}}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text }],
      }),
      preview_text: `U: ${text}`,
      request_bytes: 100,
      response_bytes: 60,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 400,
      is_stream: false,
      risk_level: 'blocked',
      risk_tags: 'blacklist:conversation',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: isSource,
      is_blacklist_hit: !isSource,
      match_reasons: isSource ? ['source_record'] : ['blacklist_hit'],
    })

    const page1Items = Array.from({ length: 20 }, (_, idx) =>
      makeRecord(200 - idx, `turn payload ${200 - idx}`, idx === 0)
    )
    const page2Item = makeRecord(180, 'oldest turn on page 2')

    const recordsById = new Map<number, ReturnType<typeof makeRecord>>([
      ...page1Items.map((item) => [item.id, item] as const),
      [page2Item.id, page2Item],
    ])

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/conversation-blacklist/101/contexts')) {
        const isPage2 = url.includes('p=2')
        return {
          data: {
            success: true,
            data: {
              items: isPage2 ? [page2Item] : page1Items,
              total: 21,
              page: isPage2 ? 2 : 1,
              page_size: 20,
              preferred_context_record_id: 200,
              match_strategies: ['source_record', 'blacklist_hit'],
              raw_context_enabled: true,
              raw_context_mode: 'all',
            },
          },
        }
      }
      const detailMatch =
        /^\/api\/log\/context\/(\d+)\?view=(conversation|raw)$/.exec(url)
      if (detailMatch) {
        const found = recordsById.get(Number(detailMatch[1]))
        if (!found) {
          throw createNotFoundError()
        }
        return {
          data: {
            success: true,
            data:
              detailMatch[2] === 'raw'
                ? toRawViewPayload(found)
                : toConversationViewPayload(found, 'available'),
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            items: [
              { ...SAMPLE_ACTIVE_ENTRY, context_count: 21, has_context: true },
            ],
            total: 1,
            page: 1,
            page_size: 20,
            stats: {
              total_count: 1,
              active_count: 1,
              revoked_count: 0,
              expired_count: 0,
              total_hits: 21,
              auto_blocked_count: 1,
            },
          },
        },
      }
    })

    renderBlacklistManager()

    await user.click(await screen.findByRole('button', { name: '21 records' }))
    const dialog = await screen.findByRole('dialog')

    expect(await within(dialog).findByText('turn payload 200')).toBeVisible()
    expect(within(dialog).getByText('1 / 21')).toBeVisible()
    expect(within(dialog).getByText('1 / 2')).toBeVisible()

    // Navigate to Page 2 which contains only 1 record
    await user.click(within(dialog).getByRole('button', { name: 'Next page' }))
    expect(
      await within(dialog).findByText('oldest turn on page 2')
    ).toBeVisible()
    expect(within(dialog).getByText('21 / 21')).toBeVisible()
    expect(within(dialog).getByText('2 / 2')).toBeVisible()
    expect(within(dialog).getByText('Captured Contexts (21)')).toBeVisible()

    // Previous page control remains available and returns to Page 1 cleanly
    const prevPageBtn = within(dialog).getByRole('button', {
      name: 'Previous page',
    })
    expect(prevPageBtn).toBeEnabled()
    await user.click(prevPageBtn)
    expect(await within(dialog).findByText('turn payload 200')).toBeVisible()
    expect(within(dialog).getByText('1 / 21')).toBeVisible()
    expect(within(dialog).getByText('1 / 2')).toBeVisible()
  })

  test('launches source_context_record_id conversation view in parallel with contexts list and renders before list resolves', async () => {
    const makeRecord = (id: number, text: string) => ({
      id,
      request_id: `req-${id}`,
      upstream_request_id: '',
      session_id: 'sess-parallel-1',
      channel_id: 1,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000 + id,
      request: `{"messages":[{"role":"user","content":"${text}"}]}`,
      response: '{"ok":true}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text }],
      }),
      preview_text: `U: ${text}`,
      request_bytes: 100,
      response_bytes: 50,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 200,
      is_stream: false,
      risk_level: 'high',
      risk_tags: '',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: id === 88,
      is_blacklist_hit: false,
      match_reasons: ['source_record'],
    })
    const rec88 = makeRecord(88, 'parallel source conversation loaded first')

    let resolveContexts!: (value: unknown) => void
    const contextsPromise = new Promise((resolve) => {
      resolveContexts = resolve
    })

    const getSpy = vi
      .spyOn(api, 'get')
      .mockImplementation(async (url: string) => {
        if (url.startsWith('/api/conversation-blacklist/101/contexts')) {
          return contextsPromise as Promise<{ data: unknown }>
        }
        if (url === '/api/log/context/88?view=conversation') {
          return {
            data: {
              success: true,
              data: toConversationViewPayload(rec88, 'available'),
            },
          }
        }
        throw new Error(`Unexpected GET ${url}`)
      })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              source_context_record_id: 88,
              latest_context_record_id: 90,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const dialog = await screen.findByRole('dialog')
    // Both requests fire in parallel, and conversation renders BEFORE contextsPromise resolves
    expect(
      await within(dialog).findByText(
        'parallel source conversation loaded first'
      )
    ).toBeVisible()
    expect(getSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/conversation-blacklist/101/contexts'),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(getSpy).toHaveBeenCalledWith(
      '/api/log/context/88?view=conversation',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(getSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('view=raw'),
      expect.anything()
    )

    // Now resolve the contexts list
    resolveContexts({
      data: {
        success: true,
        data: {
          items: [rec88],
          total: 1,
          page: 1,
          page_size: 20,
          preferred_context_record_id: 88,
          match_strategies: ['source_record'],
          raw_context_enabled: true,
          raw_context_mode: 'all',
        },
      },
    })
    expect(await within(dialog).findByText('Matched By:')).toBeVisible()
  })

  test('launches latest_context_record_id candidate when source_context_record_id is 0 and reconciles to backend preferred_context_record_id without overwriting manual selection', async () => {
    const user = userEvent.setup()
    const makeRecord = (id: number, text: string) => ({
      id,
      request_id: `req-${id}`,
      upstream_request_id: '',
      session_id: 'sess-reconcile',
      channel_id: 1,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000 + id,
      request: `{"messages":[{"role":"user","content":"${text}"}]}`,
      response: '{"ok":true}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text }],
      }),
      preview_text: `U: ${text}`,
      request_bytes: 100,
      response_bytes: 50,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 200,
      is_stream: false,
      risk_level: 'high',
      risk_tags: '',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: id === 88,
      is_blacklist_hit: id !== 88,
      match_reasons: ['session'],
    })
    const rec88 = makeRecord(88, 'backend preferred record 88')
    const rec90 = makeRecord(90, 'initial latest candidate 90')
    const rec92 = makeRecord(92, 'manually chosen record 92')

    let resolveFirstContexts!: (value: unknown) => void
    const firstContextsPromise = new Promise((resolve) => {
      resolveFirstContexts = resolve
    })
    let contextsCallCount = 0

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/conversation-blacklist/201/contexts')) {
        contextsCallCount += 1
        if (contextsCallCount === 1) {
          return firstContextsPromise as Promise<{ data: unknown }>
        }
        return {
          data: {
            success: true,
            data: {
              items: [rec92, rec90, rec88],
              total: 3,
              page: 1,
              page_size: 20,
              preferred_context_record_id: 88,
              match_strategies: ['session'],
              raw_context_enabled: true,
              raw_context_mode: 'all',
            },
          },
        }
      }
      if (url === '/api/log/context/90?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(rec90, 'available'),
          },
        }
      }
      if (url === '/api/log/context/88?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(rec88, 'available'),
          },
        }
      }
      if (url === '/api/log/context/92?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(rec92, 'available'),
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 201,
              source_context_record_id: 0,
              latest_context_record_id: 90,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const dialog = await screen.findByRole('dialog')
    // 1. Initial candidate (latest_context_record_id=90) renders in parallel immediately
    expect(
      await within(dialog).findByText('initial latest candidate 90')
    ).toBeVisible()

    // 2. When contexts list resolves with preferred_context_record_id=88, auto-selection reconciles to 88
    resolveFirstContexts({
      data: {
        success: true,
        data: {
          items: [rec92, rec90, rec88],
          total: 3,
          page: 1,
          page_size: 20,
          preferred_context_record_id: 88,
          match_strategies: ['session'],
          raw_context_enabled: true,
          raw_context_mode: 'all',
        },
      },
    })
    expect(
      await within(dialog).findByText('backend preferred record 88')
    ).toBeVisible()

    // 3. User manually selects record 92; subsequent contexts refetch with preferred=88 MUST NOT overwrite manual selection
    await user.click(within(dialog).getByText('U: manually chosen record 92'))
    expect(
      await within(dialog).findByText('manually chosen record 92')
    ).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(contextsCallCount).toBeGreaterThanOrEqual(2))
    expect(within(dialog).getByText('manually chosen record 92')).toBeVisible()
  })

  test('falls back on candidate 404 to related list preferred record and renders unavailable state without retry loop when no valid candidate remains', async () => {
    const makeRecord = (id: number, text: string) => ({
      id,
      request_id: `req-${id}`,
      upstream_request_id: '',
      session_id: 'sess-404',
      channel_id: 1,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000 + id,
      request: `{"messages":[{"role":"user","content":"${text}"}]}`,
      response: '{"ok":true}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text }],
      }),
      preview_text: `U: ${text}`,
      request_bytes: 100,
      response_bytes: 50,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 200,
      is_stream: false,
      risk_level: 'high',
      risk_tags: '',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: false,
      is_blacklist_hit: true,
      match_reasons: ['session'],
    })
    const rec90 = makeRecord(90, 'fallback surviving record 90')

    let record404Calls = 0
    let record405Calls = 0
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/log/context/404?view=conversation') {
        record404Calls += 1
        throw createNotFoundError()
      }
      if (url === '/api/log/context/405?view=conversation') {
        record405Calls += 1
        throw createNotFoundError()
      }
      if (url === '/api/log/context/90?view=conversation') {
        return {
          data: {
            success: true,
            data: toConversationViewPayload(rec90, 'available'),
          },
        }
      }
      if (url.startsWith('/api/conversation-blacklist/301/contexts')) {
        return {
          data: {
            success: true,
            data: {
              // Stale preferred_context_record_id points to 404, but item 90 survives
              items: [rec90],
              total: 1,
              page: 1,
              page_size: 20,
              preferred_context_record_id: 404,
              match_strategies: ['session'],
              raw_context_enabled: true,
              raw_context_mode: 'all',
            },
          },
        }
      }
      if (url.startsWith('/api/conversation-blacklist/302/contexts')) {
        return {
          data: {
            success: true,
            data: {
              // Only record 405 exists in metadata and it returns 404
              items: [makeRecord(405, 'deleted record 405')],
              total: 1,
              page: 1,
              page_size: 20,
              preferred_context_record_id: 405,
              match_strategies: ['session'],
              raw_context_enabled: true,
              raw_context_mode: 'all',
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    // Case A: candidate 404 falls back to surviving record 90 and does NOT retry 404
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 301,
              source_context_record_id: 404,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByText('fallback surviving record 90')
    ).toBeVisible()
    expect(record404Calls).toBe(1)

    // Case B: candidate 405 returns 404 and no other valid candidate exists -> renders unavailable state without retry loop
    rerender(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 302,
              source_context_record_id: 405,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(
      await within(dialog).findByText('Context Record Unavailable')
    ).toBeVisible()
    expect(record405Calls).toBe(1)
  })

  test('isolates state and aborts stale requests on rapid switching between blacklists so prior content never leaks', async () => {
    const makeRecord = (id: number, text: string) => ({
      id,
      request_id: `req-${id}`,
      upstream_request_id: '',
      session_id: `sess-${id}`,
      channel_id: 1,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900000 + id,
      request: `{"messages":[{"role":"user","content":"${text}"}]}`,
      response: '{"ok":true}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text }],
      }),
      preview_text: `U: ${text}`,
      request_bytes: 100,
      response_bytes: 50,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 200,
      is_stream: false,
      risk_level: 'high',
      risk_tags: '',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: true,
      is_blacklist_hit: false,
      match_reasons: ['source_record'],
    })
    const recA = makeRecord(501, 'STALE BLACKLIST A CONTENT')
    const recB = makeRecord(502, 'ACTIVE BLACKLIST B CONTENT')

    let signalContextsA: AbortSignal | undefined
    let signalConvA: AbortSignal | undefined
    let resolveConvA!: (value: unknown) => void
    const convAPromise = new Promise((resolve) => {
      resolveConvA = resolve
    })

    vi.spyOn(api, 'get').mockImplementation(
      async (url: string, config?: ApiRequestConfig) => {
        if (url.startsWith('/api/conversation-blacklist/501/contexts')) {
          signalContextsA = config?.signal as AbortSignal | undefined
          return new Promise(() => {})
        }
        if (url === '/api/log/context/501?view=conversation') {
          signalConvA = config?.signal as AbortSignal | undefined
          return convAPromise as Promise<{ data: unknown }>
        }
        if (url.startsWith('/api/conversation-blacklist/502/contexts')) {
          return {
            data: {
              success: true,
              data: {
                items: [recB],
                total: 1,
                page: 1,
                page_size: 20,
                preferred_context_record_id: 502,
                match_strategies: ['source_record'],
                raw_context_enabled: true,
                raw_context_mode: 'all',
              },
            },
          }
        }
        if (url === '/api/log/context/502?view=conversation') {
          return {
            data: {
              success: true,
              data: toConversationViewPayload(recB, 'available'),
            },
          }
        }
        throw new Error(`Unexpected GET ${url}`)
      }
    )

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 501,
              session_id: 'sess-501',
              source_context_record_id: 501,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    await waitFor(() => {
      expect(signalContextsA).toBeDefined()
      expect(signalConvA).toBeDefined()
    })
    expect(signalContextsA?.aborted).toBe(false)
    expect(signalConvA?.aborted).toBe(false)

    // Rapidly switch to Blacklist B while Blacklist A requests are still pending
    rerender(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 502,
              session_id: 'sess-502',
              source_context_record_id: 502,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    // Stale Blacklist A signals MUST abort immediately
    await waitFor(() => {
      expect(signalContextsA?.aborted).toBe(true)
      expect(signalConvA?.aborted).toBe(true)
    })

    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByText('ACTIVE BLACKLIST B CONTENT')
    ).toBeVisible()

    // Even if Blacklist A's mocked promise resolves late, it MUST NEVER leak into Blacklist B
    resolveConvA({
      data: {
        success: true,
        data: toConversationViewPayload(recA, 'available'),
      },
    })
    expect(
      within(dialog).queryByText('STALE BLACKLIST A CONTENT')
    ).not.toBeInTheDocument()
    expect(within(dialog).getByText('ACTIVE BLACKLIST B CONTENT')).toBeVisible()
  })

  test('waits for related contexts list before requesting detail when neither source nor latest candidate ID exists', async () => {
    const rec601 = {
      id: 601,
      request_id: 'req-601',
      upstream_request_id: '',
      session_id: 'sess-601',
      channel_id: 1,
      ip: '198.51.100.10',
      relay_format: 'openai',
      user_id: 12,
      username: 'alice',
      token_id: 34,
      token_name: 'cursor-prod',
      model_name: 'gpt-5.4',
      created_at: 1762900601,
      request: '{"messages":[{"role":"user","content":"resolved after list"}]}',
      response: '{"ok":true}',
      conversation_json: JSON.stringify({
        turns: [{ role: 'user', text: 'resolved after list' }],
      }),
      preview_text: 'U: resolved after list',
      request_bytes: 100,
      response_bytes: 50,
      media_stripped: 0,
      encrypted: false,
      truncated: false,
      status: 200,
      is_stream: false,
      risk_level: 'high',
      risk_tags: '',
      risk_summary: '[]',
      review_status: 'pending',
      reviewed_by: '',
      reviewed_at: 0,
      review_note: '',
      is_source: false,
      is_blacklist_hit: true,
      match_reasons: ['session'],
    }

    let resolveContexts!: (value: unknown) => void
    const contextsPromise = new Promise((resolve) => {
      resolveContexts = resolve
    })

    const getSpy = vi
      .spyOn(api, 'get')
      .mockImplementation(async (url: string) => {
        if (url.startsWith('/api/conversation-blacklist/601/contexts')) {
          return contextsPromise as Promise<{ data: unknown }>
        }
        if (url === '/api/log/context/601?view=conversation') {
          return {
            data: {
              success: true,
              data: toConversationViewPayload(rec601, 'available'),
            },
          }
        }
        throw new Error(`Unexpected GET ${url}`)
      })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ConversationBlacklistContextDialog
            entry={makeBlacklistEntry({
              id: 601,
              source_context_record_id: 0,
              latest_context_record_id: 0,
            })}
            open
            onOpenChange={vi.fn()}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const dialog = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/conversation-blacklist/601/contexts'),
        expect.anything()
      )
    )
    // No detail request should fire while list is pending with no candidate IDs
    expect(getSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/log/context/'),
      expect.anything()
    )

    resolveContexts({
      data: {
        success: true,
        data: {
          items: [rec601],
          total: 1,
          page: 1,
          page_size: 20,
          preferred_context_record_id: 601,
          match_strategies: ['session'],
          raw_context_enabled: true,
          raw_context_mode: 'all',
        },
      },
    })

    expect(await within(dialog).findByText('resolved after list')).toBeVisible()
  })
})
