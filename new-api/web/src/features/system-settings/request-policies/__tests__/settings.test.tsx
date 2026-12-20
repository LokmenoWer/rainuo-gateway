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
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as ModelsRoute } from '@/routes/_authenticated/system-settings/models/$section'
import { Route as OperationsRoute } from '@/routes/_authenticated/system-settings/operations/$section'
import { Route as PoliciesRoute } from '@/routes/_authenticated/system-settings/request-policies/$section'
import { Route as PolicyIndexRoute } from '@/routes/_authenticated/system-settings/request-policies/index'
import { Route as SecurityRoute } from '@/routes/_authenticated/system-settings/security/$section'

import { RequestPolicies } from '..'
import type { RequestPluginInstance } from '../api'
import {
  defaultRequestPolicySettings,
  type RequestPolicySettings,
} from '../defaults'
import { POLICY_SECTION_IDS } from '../section-registry'

type PolicyBeforeLoad = (context: { params: { section: string } }) => void

let queryClient: QueryClient
let settings: RequestPolicySettings
let instances: RequestPluginInstance[]

function optionsResponse() {
  return {
    success: true,
    data: Object.entries(settings).map(([key, value]) => ({
      key,
      value: String(value),
    })),
  }
}

async function renderPolicies(path: string) {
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
  const routes = [
    policyRoute,
    createRoute({
      getParentRoute: () => authenticated,
      path: '/system-settings/request-policies/',
      beforeLoad: PolicyIndexRoute.options.beforeLoad as () => void,
    }),
    createRoute({
      getParentRoute: () => authenticated,
      path: '/system-settings/models/$section',
      beforeLoad: ModelsRoute.options.beforeLoad as PolicyBeforeLoad,
    }),
    createRoute({
      getParentRoute: () => authenticated,
      path: '/system-settings/security/$section',
      beforeLoad: SecurityRoute.options.beforeLoad as PolicyBeforeLoad,
    }),
    createRoute({
      getParentRoute: () => authenticated,
      path: '/system-settings/operations/$section',
      beforeLoad: OperationsRoute.options.beforeLoad as PolicyBeforeLoad,
    }),
  ]
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren(routes)]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(() => router.load())
  return router
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  settings = {
    ...defaultRequestPolicySettings,
    RetryTimes: 2,
    AutomaticRetryStatusCodes: '429,500-503',
    AutomaticDisableChannelEnabled: true,
    AutomaticEnableChannelEnabled: true,
    'monitor_setting.auto_test_channel_enabled': true,
    'channel_affinity_setting.rules': JSON.stringify([
      {
        name: 'Existing session rule',
        model_regex: ['gpt-.*'],
        path_regex: ['/v1/chat/completions'],
        key_sources: [{ type: 'request_header', key: 'X-Session-ID' }],
        ttl_seconds: 600,
        skip_retry_on_failure: true,
        include_using_group: true,
        include_model_name: false,
        include_rule_name: true,
        param_override_template: { temperature: 0 },
      },
    ]),
  }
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
  vi.spyOn(api, 'patch').mockResolvedValue({
    data: {
      success: true,
      data: { options: {} },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') return { data: optionsResponse() }
    if (url === '/api/request_plugin/instances') {
      return {
        data: {
          success: true,
          data: { instances },
        },
      }
    }
    if (url === '/api/option/request_policy') {
      return {
        data: {
          success: true,
          data: {
            options: Object.fromEntries(
              Object.entries(settings).map(([key, value]) => [
                key,
                String(value),
              ])
            ),
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          enabled: false,
          total: 0,
          unknown: 0,
          by_rule_name: {},
          cache_capacity: 100000,
          cache_algo: 'lru',
        },
      },
    }
  })
  vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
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
          data: { instances },
        },
      }
    }
    return { data: { success: true } }
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe('request policy settings', () => {
  it('registers the 4 consolidated policy sections and passes defaultValues to filtering', async () => {
    expect(POLICY_SECTION_IDS).toEqual([
      'filtering',
      'prompt-injection',
      'routing',
      'health',
    ])
    settings['conversation_blacklist_setting.auto_block_on_request_filter'] =
      false
    settings['conversation_blacklist_setting.default_ttl_seconds'] = 86400
    await renderPolicies('/system-settings/request-policies/filtering')
    expect(
      await screen.findByRole('switch', {
        name: 'Auto-block on request check match',
      })
    ).not.toBeChecked()
    expect(
      screen.getByRole('spinbutton', {
        name: 'Default manual block TTL (seconds)',
      })
    ).toHaveValue(86400)
  })

  it.each([
    ['retry', 'Save Changes'],
    ['health', 'Save Changes'],
    ['filtering', 'Save Changes'],
    ['affinity', 'Save Changes'],
  ])(
    'opening %s and saving unchanged values does not write options',
    async (section, saveLabel) => {
      await renderPolicies(`/system-settings/request-policies/${section}`)
      const save = await screen.findByRole('button', { name: saveLabel })
      expect(api.put).not.toHaveBeenCalled()
      expect(api.patch).not.toHaveBeenCalled()
      await userEvent.click(save)
      await waitFor(() => expect(save).toBeEnabled())
      expect(api.put).not.toHaveBeenCalled()
      expect(api.patch).not.toHaveBeenCalled()
    }
  )

  it.each([
    [
      'health',
      'Channel test concurrency',
      '4',
      'monitor_setting.channel_test_concurrency',
      4,
    ],
  ])(
    'saving a changed %s field writes only that original option key',
    async (section, label, input, key, value) => {
      await renderPolicies(`/system-settings/request-policies/${section}`)
      fireEvent.change(await screen.findByRole('spinbutton', { name: label }), {
        target: { value: input },
      })
      await userEvent.click(
        screen.getByRole('button', { name: 'Save Changes' })
      )
      await waitFor(() =>
        expect(api.patch).toHaveBeenCalledExactlyOnceWith(
          '/api/option/request_policy',
          { options: { [key]: String(value) } }
        )
      )
    }
  )

  it('turning Enable filtering off updates the request-filter instance while preserving keywords and unrelated instances', async () => {
    instances[1] = {
      ...instances[1],
      config: {
        rules: [],
        keywords: 'blocked',
        keywordsCaseSensitive: true,
        message: 'Custom reject',
        replies: true,
      },
    }
    await renderPolicies('/system-settings/request-policies/filtering')
    const toggle = await screen.findByRole('switch', {
      name: 'Enable filtering',
    })
    expect(toggle).toBeChecked()
    expect(
      screen.queryByRole('switch', { name: 'Inspect user prompts' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Prompt text filtering is active with the current form values.'
      )
    ).toBeVisible()

    await userEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(
      screen.getByRole('textbox', { name: 'Blocked keywords' })
    ).toHaveValue('blocked')
    expect(
      screen.getByText(
        'Prompt text filtering needs filtering enabled and a non-empty keyword list.'
      )
    ).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledExactlyOnceWith(
        '/api/request_plugin/instances',
        {
          instances: [
            instances[0],
            {
              id: 'rp_filter',
              name: 'Sensitive words',
              plugin: 'request-filter',
              enabled: false,
              global: true,
              groups: [],
              models: [],
              config: {
                rules: [],
                keywords: 'blocked',
                keywordsCaseSensitive: true,
                message: 'Custom reject',
                replies: true,
              },
            },
          ],
        }
      )
    )
    expect(api.patch).not.toHaveBeenCalled()
  })

  it('enabling filtering and entering keywords appends a global request-filter instance when none exists', async () => {
    const unrelated = instances[0]
    instances = [unrelated]
    await renderPolicies('/system-settings/request-policies/filtering')

    const toggle = await screen.findByRole('switch', {
      name: 'Enable filtering',
    })
    const keywords = screen.getByRole('textbox', {
      name: 'Blocked keywords',
    })
    expect(toggle).not.toBeChecked()
    expect(keywords).toHaveValue('')
    expect(
      screen.getByText(
        'Prompt text filtering needs filtering enabled and a non-empty keyword list.'
      )
    ).toBeVisible()

    await userEvent.click(toggle)
    fireEvent.change(keywords, { target: { value: 'secret\nbad' } })
    expect(
      screen.getByText(
        'Prompt text filtering is active with the current form values.'
      )
    ).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledExactlyOnceWith(
        '/api/request_plugin/instances',
        {
          instances: [
            unrelated,
            {
              name: 'Sensitive words',
              plugin: 'request-filter',
              enabled: true,
              global: true,
              groups: [],
              models: [],
              config: {
                rules: [],
                keywords: 'secret\nbad',
                keywordsCaseSensitive: false,
                message: '',
                replies: false,
              },
            },
          ],
        }
      )
    )
    expect(api.patch).not.toHaveBeenCalled()
  })

  it('invalidating request-plugin-instances keeps unsaved keyword edits', async () => {
    await renderPolicies('/system-settings/request-policies/filtering')
    const keywords = await screen.findByRole('textbox', {
      name: 'Blocked keywords',
    })
    fireEvent.change(keywords, { target: { value: 'unsaved' } })
    instances = [
      instances[0],
      {
        ...instances[1],
        enabled: false,
        config: {
          ...instances[1].config,
          keywords: 'remote-updated',
        },
      },
    ]
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ['request-plugin-instances'],
      })
    })
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Enable filtering' })
      ).not.toBeChecked()
    )
    expect(keywords).toHaveValue('unsaved')
  })

  it('failed loading of request plugin instances shows retry and recovers', async () => {
    const baseGet = vi.mocked(api.get).getMockImplementation()
    if (!baseGet) throw new Error('Missing api.get mock')
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === '/api/request_plugin/instances') {
        vi.mocked(api.get).mockImplementation(baseGet)
        throw new Error('Unavailable')
      }
      return baseGet(url, config)
    })

    await renderPolicies('/system-settings/request-policies/filtering')
    expect(await screen.findByText('Failed to load settings')).toBeVisible()
    expect(
      screen.queryByRole('textbox', { name: 'Blocked keywords' })
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('textbox', { name: 'Blocked keywords' })
    ).toHaveValue('blocked')
    expect(api.put).not.toHaveBeenCalled()
  })

  it('prefers named sensitive-word instance, then empty rules, and keeps failed PUT edits', async () => {
    instances = [
      {
        id: 'rp_rules',
        name: 'Custom regex filter',
        plugin: 'request-filter',
        enabled: true,
        global: true,
        groups: [],
        models: [],
        config: { rules: [{ pattern: 'secret' }], keywords: 'from-rules' },
      },
      {
        id: 'rp_empty_rules',
        name: 'Fallback filter',
        plugin: 'request-filter',
        enabled: true,
        global: true,
        groups: [],
        models: [],
        config: { rules: [], keywords: 'from-empty-rules' },
      },
      {
        id: 'rp_zh',
        name: '敏感词',
        plugin: 'request-filter',
        enabled: false,
        global: true,
        groups: [],
        models: [],
        config: { rules: [{ pattern: 'keep-me' }], keywords: 'from-named' },
      },
    ]

    await renderPolicies('/system-settings/request-policies/filtering')
    const keywords = await screen.findByRole('textbox', {
      name: 'Blocked keywords',
    })
    expect(keywords).toHaveValue('from-named')
    expect(
      screen.getByRole('switch', { name: 'Enable filtering' })
    ).not.toBeChecked()

    vi.mocked(api.put).mockRejectedValueOnce(new Error('Save failed'))
    fireEvent.change(keywords, { target: { value: 'edited-word' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
    )
    expect(keywords).toHaveValue('edited-word')

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.put).mock.calls[1][1]).toEqual({
      instances: [
        instances[0],
        instances[1],
        {
          id: 'rp_zh',
          name: '敏感词',
          plugin: 'request-filter',
          enabled: false,
          global: true,
          groups: [],
          models: [],
          config: { rules: [{ pattern: 'keep-me' }], keywords: 'edited-word' },
        },
      ],
    })
  })

  it('invalid retry status ranges show validation and do not write options', async () => {
    await renderPolicies('/system-settings/request-policies/retry')
    const codes = await screen.findByRole('textbox', {
      name: 'Auto-retry status codes',
    })
    expect(codes).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Advanced settings' })
    ).not.toBeInTheDocument()
    fireEvent.change(codes, { target: { value: '599-500' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(codes).toHaveAttribute('aria-invalid', 'true')
    expect(api.put).not.toHaveBeenCalled()
  })

  it('a rejected save keeps the edited retry value and allows another save', async () => {
    vi.mocked(api.patch).mockResolvedValue({
      data: { success: false, message: 'Save rejected' },
    })
    await renderPolicies('/system-settings/request-policies/retry')
    const retries = await screen.findByRole('spinbutton', {
      name: 'Maximum retries',
    })
    fireEvent.change(retries, { target: { value: '4' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
    )
    expect(retries).toHaveValue(4)
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2))
  })

  it('failed initial loading shows a retry action instead of editable fallback values', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error('Unavailable'))
    await renderPolicies('/system-settings/request-policies/retry')
    expect(await screen.findByText('Failed to load settings')).toBeVisible()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('spinbutton', {
        name: 'Maximum retries',
      })
    ).toHaveValue(2)
    expect(api.put).not.toHaveBeenCalled()
  })

  it('turning scheduled checks off explains recovery without changing the recovery setting', async () => {
    await renderPolicies('/system-settings/request-policies/health')
    await userEvent.click(
      await screen.findByRole('switch', { name: 'Scheduled channel tests' })
    )
    expect(
      screen.getByText(
        'Scheduled recovery is off. Bulk channel tests can still re-enable automatically disabled channels.'
      )
    ).toBeVisible()
    expect(
      screen.getByRole('switch', { name: 'Re-enable on success' })
    ).toBeChecked()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('the affinity cache section opens with the keyboard and keeps the existing values', async () => {
    await renderPolicies('/system-settings/request-policies/affinity')
    const toggle = await screen.findByRole('button', {
      name: 'Affinity cache settings',
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    toggle.focus()
    await userEvent.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByRole('spinbutton', { name: 'Maximum cached sessions' })
    ).toHaveValue(100000)
    expect(
      screen.getByRole('spinbutton', {
        name: 'Default session lifetime (seconds)',
      })
    ).toHaveValue(3600)
    expect(api.put).not.toHaveBeenCalled()
  })

  it.each([
    ['/system-settings/models/channel-affinity', 'routing'],
    ['/system-settings/models/routing-reliability', 'routing'],
    ['/system-settings/security/sensitive-words', 'filtering'],
    ['/system-settings/request-policies/prompt-injection', 'prompt-injection'],
    ['/system-settings/request-policies/conversation-blacklist', 'filtering'],
    ['/system-settings/operations/monitoring', 'health'],
    ['/system-settings/request-policies/', 'routing'],
    ['/system-settings/request-policies/unknown', 'routing'],
  ])('%s opens the corresponding policy page', async (path, section) => {
    const router = await renderPolicies(path)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/system-settings/request-policies/${section}`
      )
    )
    expect(api.put).not.toHaveBeenCalled()
  })
})
