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
  RouterContextProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ChannelsProvider } from '../../components/channels-provider'
import { ChannelMutateDrawer } from '../../components/drawers/channel-mutate-drawer'
import { channelSchema, type Channel } from '../../types'
import { getChannelConfigurationState } from '../channel-configuration'
import {
  buildSettingJSON,
  CHANNEL_FORM_DEFAULT_VALUES,
  transformChannelToFormDefaults,
} from '../channel-form'

function makeChannel(settingObj: Record<string, unknown>): Channel {
  return channelSchema.parse({
    id: 42,
    name: 'Prompt channel',
    key: 'sk-channel',
    type: 1,
    status: 1,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'default',
    setting: JSON.stringify(settingObj),
  })
}

describe('Channel prompt injection form transformation', () => {
  test('maps legacy system_prompt_override: true without system_prompt_mode to prepend', () => {
    const channel = makeChannel({
      system_prompt: 'Legacy override prompt',
      system_prompt_override: true,
    })

    const defaults = transformChannelToFormDefaults(channel)
    expect(defaults.system_prompt).toBe('Legacy override prompt')
    expect(defaults.system_prompt_mode).toBe('prepend')
    expect(defaults.system_prompt_override).toBe(true)
  })

  test('preserves fallback mode and clears system_prompt_override on buildSettingJSON', () => {
    const parsed = JSON.parse(
      buildSettingJSON({
        ...CHANNEL_FORM_DEFAULT_VALUES,
        system_prompt: 'Fallback channel prompt',
        system_prompt_mode: 'fallback',
        system_prompt_override: true,
      })
    )

    expect(parsed.system_prompt_mode).toBe('fallback')
    expect(parsed.system_prompt_override).toBe(false)
  })

  test('synchronizes system_prompt_override = true for prepend/append/replace modes', () => {
    for (const mode of ['prepend', 'append', 'replace'] as const) {
      const parsed = JSON.parse(
        buildSettingJSON({
          ...CHANNEL_FORM_DEFAULT_VALUES,
          system_prompt: 'Channel prompt',
          system_prompt_mode: mode,
          system_prompt_override: false,
          request_plugins: ['pi_bound_1'],
        })
      )
      expect(parsed.system_prompt_mode).toBe(mode)
      expect(parsed.system_prompt_override).toBe(true)
      expect(parsed.request_plugins).toEqual(['pi_bound_1'])
    }
  })

  test('marks requestProcessing configured when request_plugins or non-fallback mode is set', () => {
    const withPlugin = getChannelConfigurationState(
      {
        ...CHANNEL_FORM_DEFAULT_VALUES,
        request_plugins: ['pi_1'],
      },
      {},
      true
    )
    expect(withPlugin.blocks.requestProcessing).toBe('configured')

    const withReplaceMode = getChannelConfigurationState(
      {
        ...CHANNEL_FORM_DEFAULT_VALUES,
        system_prompt_mode: 'replace',
      },
      {},
      true
    )
    expect(withReplaceMode.blocks.requestProcessing).toBe('configured')

    const withDefault = getChannelConfigurationState(
      {
        ...CHANNEL_FORM_DEFAULT_VALUES,
      },
      {},
      true
    )
    expect(withDefault.blocks.requestProcessing).toBe('idle')
  })
})

describe('ChannelMutateDrawer prompt injection & request plugins UI', () => {
  const originalAuth = useAuthStore.getState().auth
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    useAuthStore.setState((state) => ({
      auth: {
        ...state.auth,
        user: {
          id: 1,
          username: 'root',
          display_name: 'Root',
          role: ROLE.SUPER_ADMIN,
          status: 1,
          email: 'root@example.com',
          quota: 0,
          used_quota: 0,
          group: 'default',
          aff_code: '',
          inviter_id: 0,
        },
        accessToken: 'test-token',
      },
    }))
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.restoreAllMocks()
    useAuthStore.setState({ auth: originalAuth })
  })

  test('inserts variable chip, loads request plugin options, and submits system_prompt_mode + request_plugins', async () => {
    const channel = makeChannel({
      system_prompt: 'Prefix: ',
      system_prompt_override: true,
      request_plugins: ['pi_guard'],
    })

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/channel/42') {
        return { data: { success: true, data: channel } }
      }
      if (url === '/api/task_plugin_options') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/channel/models') {
        return { data: { success: true, data: [{ id: 'gpt-4o' }] } }
      }
      if (url === '/api/channel/default_base_urls') {
        return { data: { success: true, data: {} } }
      }
      if (url === '/api/models/list') {
        return { data: { success: true, data: { 1: ['gpt-4o'] } } }
      }
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default'] } }
      }
      if (url === '/api/option/') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/request_plugin/instances') {
        return {
          data: {
            success: true,
            data: {
              instances: [
                {
                  id: 'pi_guard',
                  name: 'Channel Guard',
                  plugin: 'prompt-inject',
                  enabled: true,
                  global: false,
                  groups: [],
                  models: [],
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: [] } }
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: channel },
    })

    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })

    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={queryClient}>
          <ChannelsProvider>
            <ChannelMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={channel}
            />
          </ChannelsProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    await screen.findByDisplayValue('Prompt channel')

    const user = userEvent.setup()
    await user.click(screen.getByRole('tab', { name: /Request & Response/i }))

    const promptTextarea = await screen.findByPlaceholderText(
      'Enter system prompt (user prompt takes priority)'
    )
    expect(promptTextarea).toHaveValue('Prefix: ')

    // Bound instance badge from /api/request_plugin/instances
    expect(
      await screen.findByText('Channel Guard (prompt-inject)')
    ).toBeInTheDocument()

    // RelatedPolicyLink points to /system-settings/request-policies/prompt-injection
    const policyLink = screen.getByRole('link', { name: 'Request policies' })
    expect(policyLink).toHaveAttribute(
      'href',
      '/system-settings/request-policies/prompt-injection'
    )

    // Click variable chip
    await user.click(screen.getByRole('button', { name: '{{upstream_model}}' }))
    expect(promptTextarea).toHaveValue('Prefix: {{upstream_model}}')

    // Save channel and verify setting payload
    await user.click(screen.getByRole('button', { name: 'Update Channel' }))

    await waitFor(() => expect(putSpy).toHaveBeenCalled())
    const payload = putSpy.mock.calls[0]?.[1] as { setting: string }
    const savedSetting = JSON.parse(payload.setting)
    expect(savedSetting.system_prompt).toBe('Prefix: {{upstream_model}}')
    expect(savedSetting.system_prompt_mode).toBe('prepend')
    expect(savedSetting.system_prompt_override).toBe(true)
    expect(savedSetting.request_plugins).toEqual(['pi_guard'])
  })

  test('prunes deleted/unknown bound request_plugins IDs on submit so unrelated channel edits are not blocked', async () => {
    const channel = makeChannel({
      system_prompt: 'Prefix',
      system_prompt_override: false,
      request_plugins: ['pi_guard', 'pi_deleted_policy'],
    })

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/channel/42') {
        return { data: { success: true, data: channel } }
      }
      if (url === '/api/task_plugin_options') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/channel/models') {
        return { data: { success: true, data: [{ id: 'gpt-4o' }] } }
      }
      if (url === '/api/channel/default_base_urls') {
        return { data: { success: true, data: {} } }
      }
      if (url === '/api/models/list') {
        return { data: { success: true, data: { 1: ['gpt-4o'] } } }
      }
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default'] } }
      }
      if (url === '/api/option/') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/request_plugin/instances') {
        return {
          data: {
            success: true,
            data: {
              instances: [
                {
                  id: 'pi_guard',
                  name: 'Channel Guard',
                  plugin: 'prompt-inject',
                  enabled: true,
                  global: false,
                  groups: [],
                  models: [],
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: [] } }
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: channel },
    })

    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })

    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={queryClient}>
          <ChannelsProvider>
            <ChannelMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={channel}
            />
          </ChannelsProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    const nameInput = await screen.findByDisplayValue('Prompt channel')
    const user = userEvent.setup()

    // Ensure request plugin instances have finished loading before submitting an unrelated edit
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/api/request_plugin/instances')
      const state = queryClient.getQueryState(['request-plugin-instances'])
      expect(state?.status).toBe('success')
      expect(state?.fetchStatus).toBe('idle')
    })
    await user.clear(nameInput)
    await user.type(nameInput, 'Renamed channel')
    await user.click(screen.getByRole('button', { name: 'Update Channel' }))

    await waitFor(() => expect(putSpy).toHaveBeenCalled())
    const payload = putSpy.mock.calls[0]?.[1] as {
      name: string
      setting: string
    }
    expect(payload.name).toBe('Renamed channel')
    const savedSetting = JSON.parse(payload.setting)
    expect(savedSetting.request_plugins).toEqual(['pi_guard'])
  })

  test('preserves bound request_plugins IDs when /api/request_plugin/instances fails to load', async () => {
    const channel = makeChannel({
      system_prompt: 'Prefix',
      system_prompt_override: false,
      request_plugins: ['pi_guard', 'pi_newly_created'],
    })

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/channel/42') {
        return { data: { success: true, data: channel } }
      }
      if (url === '/api/task_plugin_options') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/channel/models') {
        return { data: { success: true, data: [{ id: 'gpt-4o' }] } }
      }
      if (url === '/api/channel/default_base_urls') {
        return { data: { success: true, data: {} } }
      }
      if (url === '/api/models/list') {
        return { data: { success: true, data: { 1: ['gpt-4o'] } } }
      }
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default'] } }
      }
      if (url === '/api/option/') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/request_plugin/instances') {
        throw new Error('temporary network failure')
      }
      return { data: { success: true, data: [] } }
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: channel },
    })

    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })

    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={queryClient}>
          <ChannelsProvider>
            <ChannelMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={channel}
            />
          </ChannelsProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    const nameInput = await screen.findByDisplayValue('Prompt channel')
    const user = userEvent.setup()

    await waitFor(() => {
      const state = queryClient.getQueryState(['request-plugin-instances'])
      expect(state?.status).toBe('error')
      expect(state?.fetchStatus).toBe('idle')
    })

    await user.clear(nameInput)
    await user.type(nameInput, 'Renamed while plugin list failed')
    await user.click(screen.getByRole('button', { name: 'Update Channel' }))

    await waitFor(() => expect(putSpy).toHaveBeenCalled())
    const payload = putSpy.mock.calls[0]?.[1] as {
      name: string
      setting: string
    }
    expect(payload.name).toBe('Renamed while plugin list failed')
    const savedSetting = JSON.parse(payload.setting)
    expect(savedSetting.request_plugins).toEqual([
      'pi_guard',
      'pi_newly_created',
    ])
  })
})
