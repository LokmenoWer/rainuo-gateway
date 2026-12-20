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
import { createInstance, type TFunction } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api as apiClient } from '@/lib/api'

import { ApiKeysMutateDrawer } from '../../components/api-keys-mutate-drawer'
import { ApiKeysProvider } from '../../components/api-keys-provider'
import type { ApiKey } from '../../types'
import {
  API_KEY_FORM_DEFAULT_VALUES,
  getApiKeyFormSchema,
  transformApiKeyToFormDefaults,
  transformFormDataToPayload,
} from '../api-key-form'

const noopT = ((key: string, options?: Record<string, unknown>) => {
  if (options?.max !== undefined) {
    return `${key} (${options.max})`
  }
  return key
}) as TFunction

const baseApiKey: ApiKey = {
  id: 42,
  name: 'Prompted key',
  key: 'sk-test',
  status: 1,
  remain_quota: 0,
  used_quota: 0,
  unlimited_quota: true,
  expired_time: -1,
  created_time: 1,
  accessed_time: 0,
  group: 'default',
  auto_groups: [],
  cross_group_retry: false,
  model_limits_enabled: false,
  model_limits: '',
  allow_ips: '',
  allow_user_quota_query: false,
}

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

describe('API key system_prompt & system_prompt_mode form helpers', () => {
  test('clears system_prompt_mode when system_prompt is empty or whitespace', () => {
    const emptyPayload = transformFormDataToPayload({
      ...API_KEY_FORM_DEFAULT_VALUES,
      name: 'k1',
      system_prompt: '',
      system_prompt_mode: 'prepend',
    })
    expect(emptyPayload.system_prompt).toBe('')
    expect(emptyPayload.system_prompt_mode).toBe('')

    const whitespacePayload = transformFormDataToPayload({
      ...API_KEY_FORM_DEFAULT_VALUES,
      name: 'k2',
      system_prompt: '   \n  ',
      system_prompt_mode: 'replace',
    })
    expect(whitespacePayload.system_prompt).toBe('')
    expect(whitespacePayload.system_prompt_mode).toBe('')
  })

  test('preserves system_prompt and system_prompt_mode when prompt is non-empty', () => {
    const payload = transformFormDataToPayload({
      ...API_KEY_FORM_DEFAULT_VALUES,
      name: 'k3',
      system_prompt: 'Act as {{token_name}}',
      system_prompt_mode: 'append',
    })
    expect(payload.system_prompt).toBe('Act as {{token_name}}')
    expect(payload.system_prompt_mode).toBe('append')
  })

  test('maps existing ApiKey system_prompt fields into form defaults', () => {
    const defaults = transformApiKeyToFormDefaults({
      ...baseApiKey,
      system_prompt: 'Follow team guidelines',
      system_prompt_mode: 'replace',
    })
    expect(defaults.system_prompt).toBe('Follow team guidelines')
    expect(defaults.system_prompt_mode).toBe('replace')
  })

  test('enforces max 8192 characters on system_prompt', () => {
    const schema = getApiKeyFormSchema(noopT)
    const tooLong = 'a'.repeat(8193)
    const result = schema.safeParse({
      ...API_KEY_FORM_DEFAULT_VALUES,
      name: 'too-long',
      system_prompt: tooLong,
      system_prompt_mode: 'fallback',
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['system_prompt'])
    }
  })
})

describe('ApiKeysMutateDrawer system_prompt UI', () => {
  const originalGet = apiClient.get
  const originalPost = apiClient.post
  const queryClients: QueryClient[] = []

  afterEach(() => {
    cleanup()
    queryClients.splice(0).forEach((client) => client.clear())
    apiClient.get = originalGet
    apiClient.post = originalPost
    vi.restoreAllMocks()
  })

  function setupDrawer(currentRow?: ApiKey, fetchedKey?: ApiKey) {
    const createdPayloads: Array<Record<string, unknown>> = []
    apiClient.get = (async (url: string) => {
      if (url === '/api/status') {
        return { data: { data: { default_use_auto_group: false } } }
      }
      if (url === '/api/user/models') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/user/self/groups') {
        return {
          data: {
            success: true,
            data: { default: { desc: 'Default', ratio: 1 } },
          },
        }
      }
      if (url === '/api/token/auto-groups') {
        return {
          data: { success: true, data: { groups: ['default'], max_count: 3 } },
        }
      }
      if (currentRow && url === `/api/token/${currentRow.id}`) {
        return {
          data: { success: true, data: fetchedKey ?? currentRow },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    }) as unknown as typeof apiClient.get
    apiClient.post = (async (url: string, data?: unknown) => {
      expect(url).toBe('/api/token/')
      createdPayloads.push(data as Record<string, unknown>)
      return { data: { success: true } }
    }) as unknown as typeof apiClient.post

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClients.push(queryClient)

    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <ApiKeysProvider>
            <ApiKeysMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={currentRow}
            />
          </ApiKeysProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    return { createdPayloads }
  }

  test('renders character counter and template variable chips inside Advanced Settings and submits values', async () => {
    const { createdPayloads } = setupDrawer()
    const user = userEvent.setup()

    const nameInput = await screen.findByLabelText('Name')
    await user.type(nameInput, 'System Prompt Key')

    await user.click(screen.getByRole('button', { name: /Advanced Settings/i }))

    const textarea = await screen.findByPlaceholderText(
      'Optional default system prompt for requests using this API key'
    )
    expect(screen.getByText('0 / 8192')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '{{token_name}}' }))
    expect(textarea).toHaveValue('{{token_name}}')
    expect(screen.getByText('14 / 8192')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.system_prompt).toBe('{{token_name}}')
    expect(createdPayloads[0]?.system_prompt_mode).toBe('fallback')
  })

  test('auto-expands Advanced Settings when editing an existing key with non-empty system_prompt', async () => {
    const keyWithPrompt: ApiKey = {
      ...baseApiKey,
      system_prompt: 'Always respond in JSON.',
      system_prompt_mode: 'prepend',
    }
    setupDrawer(keyWithPrompt, keyWithPrompt)

    const textarea = await screen.findByPlaceholderText(
      'Optional default system prompt for requests using this API key'
    )
    expect(textarea).toBeVisible()
    expect(textarea).toHaveValue('Always respond in JSON.')
  })
})
