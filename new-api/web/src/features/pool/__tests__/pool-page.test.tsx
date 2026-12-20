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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { Pool } from '..'
import type { PoolReconcileReport, PoolStatus } from '../types'

const status: PoolStatus = {
  configured: true,
  pool_error: '',
  channels: [
    {
      id: 7,
      name: 'pool-channel',
      status: 1,
      base_url: 'http://127.0.0.1:8080',
      session_passthrough: true,
      priority: 0,
      auto_ban: true,
    },
  ],
  recommended_channel_settings: {
    priority: 10,
    auto_ban: 0,
  },
  groups: [
    { id: 2, name: 'openai-pool', platform: 'openai', status: 'active' },
  ],
  accounts: [
    {
      id: 3,
      name: 'account-a',
      platform: 'openai',
      type: 'oauth',
      status: 'error',
      error_message: 'Authentication failed (401)',
      schedulable: false,
      concurrency: 10,
      current_concurrency: 4,
      priority: 1,
      group_ids: [2],
      last_used_at: null,
      rate_limit_reset_at: null,
      overload_until: null,
      temp_unschedulable_until: null,
      temp_unschedulable_reason: '',
    },
  ],
}

function mockStatus(data: PoolStatus) {
  return vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data } })
}

function renderPool() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Pool />
      <Toaster />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('lists pool accounts with their state, group and concurrency', async () => {
  mockStatus(status)
  renderPool()

  expect(await screen.findByText('account-a')).toBeTruthy()
  expect(screen.getByText('Error')).toBeTruthy()
  expect(screen.getByText('Authentication failed (401)')).toBeTruthy()
  expect(screen.getByText('openai-pool')).toBeTruthy()
  expect(screen.getByText('4 / 10')).toBeTruthy()
})

it('applies only the missing pool settings to a channel and reloads', async () => {
  const get = mockStatus(status)
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderPool()

  await userEvent.click(
    await screen.findByRole('button', { name: 'Apply pool channel settings' })
  )

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/channel/',
      { id: 7, priority: 10, auto_ban: 0 },
      expect.anything()
    )
  )
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
})

it('warns when custom header_override overrides sticky session headers without offering to overwrite it', async () => {
  mockStatus({
    ...status,
    channels: [
      {
        ...status.channels[0],
        session_passthrough: false,
        session_header_overridden: true,
        overridden_session_headers: ['session_id'],
        priority: 10,
        auto_ban: false,
      },
    ],
  })
  renderPool()

  expect(await screen.findByText('Overridden')).toBeTruthy()
  expect(screen.getByText('session_id')).toBeTruthy()
  expect(
    screen.queryByRole('button', { name: 'Apply pool channel settings' })
  ).toBeNull()
})

it('offers no apply action when every channel already has pool settings', async () => {
  mockStatus({
    ...status,
    channels: [
      {
        ...status.channels[0],
        session_passthrough: true,
        priority: 10,
        auto_ban: false,
      },
    ],
  })
  renderPool()

  await screen.findByText('pool-channel')
  expect(
    screen.queryByRole('button', { name: 'Apply pool channel settings' })
  ).toBeNull()
})

it('explains the missing admin connection instead of listing accounts', async () => {
  mockStatus({ ...status, configured: false, accounts: [], groups: [] })
  renderPool()

  expect(
    await screen.findByText('Sub2API admin access is not set up')
  ).toBeTruthy()
  expect(screen.queryByText('Pool accounts')).toBeNull()
})

it('shows the Sub2API failure and keeps the channel checks visible', async () => {
  mockStatus({
    ...status,
    pool_error: 'Sub2API admin request failed with status 401',
    accounts: [],
    groups: [],
  })
  renderPool()

  expect(
    await screen.findByText('Sub2API admin request failed with status 401')
  ).toBeTruthy()
  expect(screen.getByText('pool-channel')).toBeTruthy()
  expect(screen.queryByText('Pool accounts')).toBeNull()
})

it('renders 5h and 7d subscription quota windows with predicted exhaustion ETA', async () => {
  mockStatus({
    ...status,
    accounts: [
      {
        ...status.accounts[0],
        status: 'active',
        error_message: '',
        schedulable: true,
        quota_windows: {
          source: 'passive',
          five_hour: {
            window: '5h',
            utilization: 50,
            remaining_seconds: 14400,
            estimated_exhaust_seconds: 3600,
            exhausts_before_reset: true,
          },
          seven_day: {
            window: '7d',
            utilization: 20,
            remaining_seconds: 86400,
            estimated_exhaust_seconds: 2073600,
            exhausts_before_reset: false,
          },
        },
      },
    ],
  })
  renderPool()

  expect(await screen.findByText('50%')).toBeTruthy()
  expect(screen.getByText('(ETA 1h)')).toBeTruthy()
  expect(screen.getByText('20%')).toBeTruthy()
  expect(screen.getByText('(Resets 1d)')).toBeTruthy()
})

it('renders gross margin breakdowns and unmatched requests in the Cost & Margin tab', async () => {
  const reconcileReport: PoolReconcileReport = {
    window_start: 1760000000,
    window_end: 1760086400,
    hours: 24,
    edge_seconds: 300,
    quota_per_unit: 500000,
    totals: {
      requests: 3,
      revenue_usd: 0.3,
      cost_usd: 0.12,
      margin_usd: 0.18,
      margin_rate: 60,
    },
    by_channel_model: [],
    by_channel: [
      {
        channel_id: 7,
        channel_name: 'pool-channel',
        requests: 3,
        revenue_usd: 0.3,
        cost_usd: 0.12,
        margin_usd: 0.18,
        margin_rate: 60,
      },
    ],
    by_model: [
      {
        model: 'gpt-4o-mini',
        requests: 3,
        revenue_usd: 0.3,
        cost_usd: 0.12,
        margin_usd: 0.18,
        margin_rate: 60,
      },
    ],
    by_account: [
      {
        account_id: 3,
        account_name: 'account-a',
        requests: 3,
        revenue_usd: 0.3,
        cost_usd: 0.12,
        margin_usd: 0.18,
        margin_rate: 60,
      },
    ],
    gateway_logs_without_id_count: 0,
    unmatched_gateway_logs: [
      {
        id: 101,
        created_at: 1760001000,
        channel_id: 7,
        channel_name: 'pool-channel',
        model_name: 'gpt-4o',
        request_id: 'req-missing-pool',
        revenue_usd: 0.05,
        prompt_tokens: 10,
        completion_tokens: 20,
      },
    ],
    unmatched_pool_usages: [
      {
        id: 909,
        created_at: 1760002000,
        request_id: 'req-bypass-direct',
        account_id: 3,
        account_name: 'account-a',
        model: 'gpt-4o',
        cost_usd: 0.025,
        input_tokens: 30,
        output_tokens: 40,
      },
    ],
    records_upserted: 3,
  }

  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('/api/pool/reconcile')) {
      return { data: { success: true, data: reconcileReport } } as never
    }
    return { data: { success: true, data: status } } as never
  })

  renderPool()
  await screen.findByText('pool-channel')

  await userEvent.click(screen.getByRole('tab', { name: 'Cost & Margin' }))

  expect((await screen.findAllByText('$0.180000')).length).toBeGreaterThan(0)
  expect(screen.getAllByText('60.0%').length).toBeGreaterThan(0)
  expect(screen.getByText('req-missing-pool')).toBeTruthy()
  expect(screen.getByText('req-bypass-direct')).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'By Account' }))
  expect(screen.getAllByText('account-a (#3)').length).toBeGreaterThan(0)
})

it('executes operational account actions (clear-error, resume, test with selected model) and reloads pool status', async () => {
  const statusWithInstance = {
    ...status,
    accounts: [
      {
        ...status.accounts[0],
        instance_key: 'http://127.0.0.1:8080',
      },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('/api/pool/accounts/3/models')) {
      return {
        data: {
          success: true,
          data: [
            { id: 'gpt-image-2', display_name: 'GPT Image 2' },
            { id: 'gpt-6.1-sol', display_name: 'GPT 6.1 Sol' },
            { id: 'gpt-6-astra', display_name: 'GPT 6 Astra' },
          ],
        },
      } as never
    }
    return { data: { success: true, data: statusWithInstance } } as never
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
    if (url.endsWith('/test')) {
      return {
        data: {
          success: true,
          data: {
            action: 'test',
            account_id: 3,
            success: true,
            model: 'gpt-6-astra',
            output: 'OK',
          },
        },
      } as never
    }
    return {
      data: {
        success: true,
        data: { action: 'ok', account_id: 3, success: true },
      },
    } as never
  })

  renderPool()
  await screen.findByText('account-a')

  await userEvent.click(screen.getByRole('button', { name: 'Clear Error' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/pool/accounts/3/clear-error', {
      schedulable: undefined,
      instance_key: 'http://127.0.0.1:8080',
    })
  )

  await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/pool/accounts/3/schedulable', {
      schedulable: true,
      instance_key: 'http://127.0.0.1:8080',
    })
  )

  await userEvent.click(screen.getByRole('button', { name: 'Test' }))
  const modelCombobox = await screen.findByRole('combobox', {
    name: 'Test Model',
  })
  await waitFor(() =>
    expect((modelCombobox as HTMLInputElement).value).toBe(
      'GPT 6.1 Sol (gpt-6.1-sol)'
    )
  )
  expect(modelCombobox.getAttribute('aria-expanded')).toBe('false')

  await userEvent.click(modelCombobox)
  await waitFor(() =>
    expect(modelCombobox.getAttribute('aria-expanded')).toBe('true')
  )
  const listbox = await screen.findByRole('listbox')
  expect(screen.getByRole('dialog').contains(listbox)).toBe(false)
  expect(
    screen.getByRole('option', { name: 'GPT Image 2 (gpt-image-2)' })
  ).toBeVisible()
  expect(
    screen.getByRole('option', { name: 'GPT 6.1 Sol (gpt-6.1-sol)' })
  ).toBeVisible()
  const astraOption = screen.getByRole('option', {
    name: 'GPT 6 Astra (gpt-6-astra)',
  })
  expect(astraOption).toBeVisible()

  await userEvent.click(astraOption)
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect((modelCombobox as HTMLInputElement).value).toBe(
    'GPT 6 Astra (gpt-6-astra)'
  )

  await userEvent.click(screen.getByRole('button', { name: 'Start Test' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/pool/accounts/3/test', {
      model_id: 'gpt-6-astra',
      instance_key: 'http://127.0.0.1:8080',
    })
  )

  expect(await screen.findByText('Test Passed')).toBeTruthy()
  expect(screen.getByText('OK')).toBeTruthy()
  await waitFor(() =>
    expect(
      get.mock.calls.filter(([u]) => u === '/api/pool/status')
    ).toHaveLength(4)
  )
})

it('shows upstream failure details and supports manual model input when model loading fails', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('/api/pool/accounts/3/models')) {
      throw new Error('upstream models unavailable')
    }
    return { data: { success: true, data: status } } as never
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        action: 'test',
        account_id: 3,
        success: false,
        model: 'gpt-5.4',
        message:
          'API returned 400: {"detail":"The \'gpt-5.4\' model is not supported when using Codex with a ChatGPT account."}',
      },
    },
  } as never)

  renderPool()
  await screen.findByText('account-a')

  await userEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(
    await screen.findByText(
      'Failed to load model list; you can still enter a model ID manually.'
    )
  ).toBeTruthy()

  const modelCombobox = screen.getByRole('combobox', { name: 'Test Model' })
  await userEvent.type(modelCombobox, 'gpt-5.4')
  const customOption = await screen.findByRole('option', {
    name: /gpt-5\.4.*Use custom model ID/,
  })
  expect(customOption).toBeVisible()
  await userEvent.click(customOption)
  expect((modelCombobox as HTMLInputElement).value).toBe('gpt-5.4')
  await userEvent.click(screen.getByRole('button', { name: 'Start Test' }))

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/pool/accounts/3/test', {
      model_id: 'gpt-5.4',
      instance_key: undefined,
    })
  )
  expect(await screen.findByText('Test Failed')).toBeTruthy()
  expect(
    screen.getAllByText(
      /The 'gpt-5.4' model is not supported when using Codex with a ChatGPT account\./
    ).length
  ).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: 'Retest' })).toBeTruthy()
})

it('configures channel group mapping, syncs models, and displays circuit/unpriced badges', async () => {
  mockStatus({
    ...status,
    channels: [
      {
        ...status.channels[0],
        priority: 10,
        auto_ban: false,
        sub2api_group_id: 2,
        circuit_state: 'open',
        available_accounts: 1,
        total_accounts: 3,
        pending_unpriced_models: ['gpt-6.1-sol'],
      },
    ],
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: status.channels[0] } })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        channel_id: 7,
        models: 'gpt-4o-mini',
        auto_added_models: 1,
        unpriced_models: ['gpt-6.1-sol'],
        remove_models: [],
      },
    },
  })

  renderPool()
  expect(await screen.findByText('Circuit open')).toBeTruthy()
  expect(screen.getByText('1 unpriced models')).toBeTruthy()
  expect(screen.getByText('1 / 3 schedulable')).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Sync Models' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/pool/channels/7/sync-models', {})
  )

  await userEvent.click(screen.getByRole('button', { name: 'Configure' }))
  const groupInput = await screen.findByLabelText('Sub2API Group ID')
  await userEvent.clear(groupInput)
  await userEvent.type(groupInput, '5')
  const urlInput = screen.getByLabelText('Sub2API Admin URL (optional)')
  await userEvent.clear(urlInput)
  await userEvent.type(urlInput, 'http://127.0.0.1:9090')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/pool/channels/7/config', {
      sub2api_group_id: 5,
      sub2api_admin_url: 'http://127.0.0.1:9090',
      sub2api_admin_api_key: undefined,
      sub2api_admin_api_key_clear: undefined,
    })
  )
})

it('groups channels and accounts per Sub2API instance when multiple instances are configured', async () => {
  mockStatus({
    ...status,
    instances: [
      {
        instance_key: 'http://s2a-one:8080',
        admin_url: 'http://s2a-one:8080',
        configured: true,
        pool_error: '',
        channels: [
          {
            ...status.channels[0],
            id: 7,
            name: 'pool-one-ch',
            priority: 10,
            auto_ban: false,
          },
        ],
        groups: [
          { id: 2, name: 'group-one', platform: 'openai', status: 'active' },
        ],
        accounts: [
          {
            ...status.accounts[0],
            id: 101,
            instance_key: 'http://s2a-one:8080',
            name: 'acc-inst-one',
          },
        ],
      },
      {
        instance_key: 'http://s2a-two:8080',
        admin_url: 'http://s2a-two:8080',
        configured: true,
        pool_error: '',
        channels: [
          {
            ...status.channels[0],
            id: 8,
            name: 'pool-two-ch',
            priority: 10,
            auto_ban: false,
          },
        ],
        groups: [
          { id: 9, name: 'group-two', platform: 'anthropic', status: 'active' },
        ],
        accounts: [
          {
            ...status.accounts[0],
            id: 202,
            instance_key: 'http://s2a-two:8080',
            name: 'acc-inst-two',
            group_ids: [9],
          },
        ],
      },
    ],
  })

  renderPool()
  expect(await screen.findByText('http://s2a-one:8080')).toBeTruthy()
  expect(screen.getByText('http://s2a-two:8080')).toBeTruthy()
  expect(screen.getByText('pool-one-ch')).toBeTruthy()
  expect(screen.getByText('pool-two-ch')).toBeTruthy()
  expect(screen.getByText('acc-inst-one')).toBeTruthy()
  expect(screen.getByText('acc-inst-two')).toBeTruthy()
})

it('rejects non-integer group IDs when configuring a pool channel', async () => {
  mockStatus({
    ...status,
    channels: [
      {
        ...status.channels[0],
        priority: 10,
        auto_ban: false,
      },
    ],
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })

  renderPool()
  await userEvent.click(
    await screen.findByRole('button', { name: /Configure/ })
  )
  const groupInput = await screen.findByLabelText('Sub2API Group ID')
  await userEvent.clear(groupInput)
  await userEvent.type(groupInput, '1.5')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  expect(
    await screen.findByText('Pool group ID must be a non-negative integer')
  ).toBeTruthy()
  expect(put).not.toHaveBeenCalled()
})
