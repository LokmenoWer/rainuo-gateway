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
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as PoliciesRoute } from '@/routes/_authenticated/system-settings/request-policies/$section'

import { RequestPolicies } from '..'
import type { RequestPluginInstance } from '../api'
import {
  DEFAULT_CLAUDE_CYBER_MESSAGE,
  DEFAULT_GEMINI_CYBER_MESSAGE,
  DEFAULT_OPENAI_CYBER_MESSAGE,
} from '../cyber-abuse-preview-card'
import { defaultRequestPolicySettings } from '../defaults'

type PolicyBeforeLoad = (context: { params: { section: string } }) => void

let queryClient: QueryClient
let optionStore: Record<string, string>
let instances: RequestPluginInstance[]

async function renderRequestChecks(
  initialPath = '/system-settings/request-policies/filtering'
) {
  const root = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const policyRoute = createRoute({
    getParentRoute: () => authenticated,
    path: '/system-settings/request-policies/$section',
    beforeLoad: PoliciesRoute.options.beforeLoad as PolicyBeforeLoad,
    component: RequestPolicies,
  })
  const usageLogsRoute = createRoute({
    getParentRoute: () => authenticated,
    path: '/usage-logs/$section',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      authenticated.addChildren([policyRoute, usageLogsRoute]),
    ]),
    history: createMemoryHistory({
      initialEntries: [initialPath],
    }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(() => router.load())
  await screen.findByRole('switch', { name: 'Enable Conversation Blacklist' })
  return router
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.spyOn(toast, 'success').mockImplementation(() => '')
  vi.spyOn(toast, 'info').mockImplementation(() => '')
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  optionStore = Object.fromEntries(
    Object.entries(defaultRequestPolicySettings).map(([key, value]) => [
      key,
      String(value),
    ])
  )
  instances = [
    {
      id: 'rp_redact',
      name: 'Redact',
      plugin: 'request-redact',
      enabled: true,
      global: true,
      groups: [],
      models: [],
      config: { replacement: '[X]' },
    },
    {
      id: 'rp_filter',
      name: 'Sensitive words',
      plugin: 'request-filter',
      enabled: true,
      global: true,
      groups: [],
      models: [],
      config: {
        rules: [],
        keywords: 'blocked',
        keywordsCaseSensitive: false,
        message: '',
        replies: false,
      },
    },
  ]

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') {
      return {
        data: {
          success: true,
          message: '',
          data: Object.entries(optionStore).map(([key, value]) => ({
            key,
            value,
          })),
        },
      }
    }
    if (url === '/api/request_plugin/instances') {
      return {
        data: {
          success: true,
          message: '',
          data: { instances },
        },
      }
    }
    return { data: { success: true, message: '', data: {} } }
  })

  vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
    if (url === '/api/option/') {
      const payload = body as { key: string; value: string | boolean | number }
      optionStore[payload.key] = String(payload.value)
      return { data: { success: true, message: '' } }
    }
    if (url === '/api/request_plugin/instances') {
      instances = (
        body as { instances: RequestPluginInstance[] }
      ).instances.map((item, index) => ({
        ...item,
        id: item.id ?? `rp_new_${index}`,
      }))
      return {
        data: {
          success: true,
          message: '',
          data: { instances },
        },
      }
    }
    return { data: { success: true, message: '' } }
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

describe('unified request checks settings', () => {
  it('renders defaults from GET /api/option/ and GET /api/request_plugin/instances and links to /usage-logs/blacklist', async () => {
    await renderRequestChecks()

    expect(
      screen.getByRole('switch', { name: 'Enable filtering' })
    ).toBeChecked()
    expect(
      screen.getByRole('textbox', { name: 'Blocked keywords' })
    ).toHaveValue('blocked')
    expect(
      screen.getByRole('switch', { name: 'Enable Conversation Blacklist' })
    ).toBeChecked()
    expect(
      screen.getByRole('spinbutton', {
        name: 'Default manual block TTL (seconds)',
      })
    ).toHaveValue(0)
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on request check match',
      })
    ).toBeChecked()
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on upstream cyber abuse response',
      })
    ).not.toBeChecked()
    expect(
      screen.getByRole('spinbutton', { name: 'Auto-block TTL (seconds)' })
    ).toHaveValue(86400)
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on Raw Context violation',
      })
    ).not.toBeChecked()

    expect(
      screen.getByRole('textbox', { name: 'OpenAI message' })
    ).toHaveAttribute('placeholder', DEFAULT_OPENAI_CYBER_MESSAGE)
    expect(
      screen.getByRole('textbox', { name: 'Claude message' })
    ).toHaveAttribute('placeholder', DEFAULT_CLAUDE_CYBER_MESSAGE)
    expect(
      screen.getByRole('textbox', { name: 'Gemini message' })
    ).toHaveAttribute('placeholder', DEFAULT_GEMINI_CYBER_MESSAGE)

    const consoleLink = screen.getByRole('link', {
      name: 'Open Blacklist Console',
    })
    expect(consoleLink).toHaveAttribute('href', '/usage-logs/blacklist')
  })

  it('redirects legacy /system-settings/request-policies/conversation-blacklist to filtering', async () => {
    const router = await renderRequestChecks(
      '/system-settings/request-policies/conversation-blacklist'
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/system-settings/request-policies/filtering'
      )
    )
  })

  it('quick TTL preset buttons update both manual and auto-block TTL fields', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    const manualTtlInput = screen.getByRole('spinbutton', {
      name: 'Default manual block TTL (seconds)',
    })
    const manualGroup = screen.getByRole('group', {
      name: 'Default manual block TTL presets',
    })

    await user.click(within(manualGroup).getByRole('button', { name: '1h' }))
    expect(manualTtlInput).toHaveValue(3600)

    await user.click(within(manualGroup).getByRole('button', { name: '24h' }))
    expect(manualTtlInput).toHaveValue(86400)

    await user.click(within(manualGroup).getByRole('button', { name: '7d' }))
    expect(manualTtlInput).toHaveValue(604800)

    await user.click(within(manualGroup).getByRole('button', { name: '30d' }))
    expect(manualTtlInput).toHaveValue(2592000)

    await user.click(
      within(manualGroup).getByRole('button', { name: 'Permanent' })
    )
    expect(manualTtlInput).toHaveValue(0)

    const autoTtlInput = screen.getByRole('spinbutton', {
      name: 'Auto-block TTL (seconds)',
    })
    const autoGroup = screen.getByRole('group', {
      name: 'Auto-block TTL presets',
    })

    await user.click(within(autoGroup).getByRole('button', { name: '7d' }))
    expect(autoTtlInput).toHaveValue(604800)

    await user.click(
      within(autoGroup).getByRole('button', { name: 'Permanent' })
    )
    expect(autoTtlInput).toHaveValue(0)
  })

  it('saving only sensitive words updates request plugin instances without calling PUT /api/option/', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Blocked keywords' }),
      { target: { value: 'blocked\nexploit' } }
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledExactlyOnceWith(
        '/api/request_plugin/instances',
        {
          instances: [
            instances[0],
            {
              ...instances[1],
              config: {
                ...instances[1].config,
                keywords: 'blocked\nexploit',
              },
            },
          ],
        }
      )
    )
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('toggling auto_block_on_request_filter and blacklist options saves only changed options via PUT /api/option/', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    await user.click(
      screen.getByRole('switch', { name: 'Enable Conversation Blacklist' })
    )
    await user.click(
      within(
        screen.getByRole('group', { name: 'Default manual block TTL presets' })
      ).getByRole('button', { name: '7d' })
    )
    await user.click(
      screen.getByRole('switch', {
        name: 'Auto-block on request check match',
      })
    )
    await user.click(
      screen.getByRole('switch', {
        name: 'Auto-block on upstream cyber abuse response',
      })
    )
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'Auto-block TTL (seconds)' }),
      { target: { value: '3600' } }
    )
    await user.click(
      screen.getByRole('switch', {
        name: 'Auto-block on Raw Context violation',
      })
    )

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(6))
    expect(api.put).not.toHaveBeenCalledWith(
      '/api/request_plugin/instances',
      expect.anything()
    )
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.enabled',
      value: false,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.default_ttl_seconds',
      value: 604800,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.auto_block_on_request_filter',
      value: false,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.auto_block_on_upstream_cyber',
      value: true,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.auto_block_ttl_seconds',
      value: 3600,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.auto_block_on_context_violation',
      value: true,
    })
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('single-click Save Changes persists both sensitive words and blacklist options with one toast', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Blocked keywords' }),
      { target: { value: 'cyber-exploit' } }
    )
    await user.click(
      screen.getByRole('switch', { name: 'Auto-block on request check match' })
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'OpenAI message' }), {
      target: { value: 'Unified custom message' },
    })

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
    expect(api.put).toHaveBeenCalledWith('/api/request_plugin/instances', {
      instances: [
        instances[0],
        {
          id: 'rp_filter',
          name: 'Sensitive words',
          plugin: 'request-filter',
          enabled: true,
          global: true,
          groups: [],
          models: [],
          config: {
            rules: [],
            keywords: 'cyber-exploit',
            keywordsCaseSensitive: false,
            message: '',
            replies: false,
          },
        },
      ],
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.auto_block_on_request_filter',
      value: false,
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.openai_message',
      value: 'Unified custom message',
    })
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('updates live protocol previews across all 4 tabs with no gateway watermark and supports Reset to Default', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    const openAIField = screen.getByRole('textbox', { name: 'OpenAI message' })
    const claudeField = screen.getByRole('textbox', { name: 'Claude message' })
    const geminiField = screen.getByRole('textbox', { name: 'Gemini message' })

    const openAIPreview = screen.getByRole('region', {
      name: 'OpenAI Chat JSON',
    })
    expect(openAIPreview).toHaveTextContent(DEFAULT_OPENAI_CYBER_MESSAGE)
    expect(openAIPreview.textContent).not.toContain('(request id:')

    fireEvent.change(openAIField, {
      target: { value: 'Custom OpenAI cyber block' },
    })
    fireEvent.change(claudeField, {
      target: { value: 'Custom Claude cyber block' },
    })
    fireEvent.change(geminiField, {
      target: { value: 'Custom Gemini cyber block' },
    })

    expect(openAIPreview).toHaveTextContent('Custom OpenAI cyber block')
    expect(openAIPreview).toHaveTextContent('"code": "cyber_policy"')

    await user.click(screen.getByRole('tab', { name: 'OpenAI Responses SSE' }))
    const ssePreview = screen.getByRole('region', {
      name: 'OpenAI Responses SSE',
    })
    expect(ssePreview).toHaveTextContent('event: response.created')
    expect(ssePreview).toHaveTextContent('event: response.failed')
    expect(ssePreview).toHaveTextContent('Custom OpenAI cyber block')
    expect(ssePreview.textContent).not.toContain('(request id:')

    await user.click(screen.getByRole('tab', { name: 'Anthropic Claude JSON' }))
    const claudePreview = screen.getByRole('region', {
      name: 'Anthropic Claude JSON',
    })
    expect(claudePreview).toHaveTextContent('Custom Claude cyber block')
    expect(claudePreview).toHaveTextContent('"type": "invalid_request_error"')

    await user.click(screen.getByRole('tab', { name: 'Google Gemini JSON' }))
    const geminiPreview = screen.getByRole('region', {
      name: 'Google Gemini JSON',
    })
    expect(geminiPreview).toHaveTextContent('Custom Gemini cyber block')
    expect(geminiPreview).toHaveTextContent('"status": "INVALID_ARGUMENT"')

    const resetButtons = screen.getAllByRole('button', {
      name: 'Reset to Default',
    })
    expect(resetButtons).toHaveLength(3)
    await user.click(resetButtons[0])
    expect(openAIField).toHaveValue('')

    await user.click(screen.getByRole('tab', { name: 'OpenAI Chat JSON' }))
    expect(
      screen.getByRole('region', { name: 'OpenAI Chat JSON' })
    ).toHaveTextContent(DEFAULT_OPENAI_CYBER_MESSAGE)

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.claude_message',
      value: 'Custom Claude cyber block',
    })
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.gemini_message',
      value: 'Custom Gemini cyber block',
    })
  })

  it('rejects oversized protocol messages and out-of-range TTLs before calling PUT /api/option/', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    const openAIField = screen.getByRole('textbox', { name: 'OpenAI message' })
    const ttlInput = screen.getByRole('spinbutton', {
      name: 'Default manual block TTL (seconds)',
    })

    fireEvent.change(openAIField, { target: { value: 'a'.repeat(2049) } })
    fireEvent.change(ttlInput, { target: { value: '31536001' } })

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => {
      expect(openAIField).toHaveAttribute('aria-invalid', 'true')
      expect(ttlInput).toHaveAttribute('aria-invalid', 'true')
    })
    expect(screen.getByText('Message must not exceed 2048 bytes')).toBeVisible()
    expect(
      screen.getByText('Enter a non-negative integer between 0 and 31,536,000')
    ).toBeVisible()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('retains edited values when saving fails so the user can retry', async () => {
    const user = userEvent.setup()
    await renderRequestChecks()

    vi.mocked(api.put).mockRejectedValueOnce(new Error('Network failure'))

    const geminiField = screen.getByRole('textbox', { name: 'Gemini message' })
    fireEvent.change(geminiField, { target: { value: 'Retryable message' } })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(geminiField).toHaveValue('Retryable message')

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(api.put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'conversation_blacklist_setting.gemini_message',
      value: 'Retryable message',
    })
  })

  it('renders custom initial values loaded from GET /api/option/', async () => {
    optionStore['conversation_blacklist_setting.enabled'] = 'false'
    optionStore['conversation_blacklist_setting.default_ttl_seconds'] = '86400'
    optionStore['conversation_blacklist_setting.auto_block_on_request_filter'] =
      'false'
    optionStore['conversation_blacklist_setting.auto_block_on_upstream_cyber'] =
      'true'
    optionStore['conversation_blacklist_setting.auto_block_ttl_seconds'] =
      '604800'
    optionStore[
      'conversation_blacklist_setting.auto_block_on_context_violation'
    ] = 'true'
    optionStore['conversation_blacklist_setting.openai_message'] =
      'Loaded OpenAI message'

    await renderRequestChecks()

    expect(
      screen.getByRole('switch', { name: 'Enable Conversation Blacklist' })
    ).not.toBeChecked()
    expect(
      screen.getByRole('spinbutton', {
        name: 'Default manual block TTL (seconds)',
      })
    ).toHaveValue(86400)
    expect(
      within(
        screen.getByRole('group', { name: 'Default manual block TTL presets' })
      ).getByRole('button', { name: '24h' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on request check match',
      })
    ).not.toBeChecked()
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on upstream cyber abuse response',
      })
    ).toBeChecked()
    expect(
      screen.getByRole('spinbutton', { name: 'Auto-block TTL (seconds)' })
    ).toHaveValue(604800)
    expect(
      within(
        screen.getByRole('group', { name: 'Auto-block TTL presets' })
      ).getByRole('button', { name: '7d' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('switch', {
        name: 'Auto-block on Raw Context violation',
      })
    ).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'OpenAI message' })).toHaveValue(
      'Loaded OpenAI message'
    )
  })
})
