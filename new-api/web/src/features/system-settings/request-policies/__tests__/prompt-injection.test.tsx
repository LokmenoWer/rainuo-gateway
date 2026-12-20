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
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import type { DryRunRequestPluginResult, RequestPluginInstance } from '../api'
import { PromptInjectionSection } from '../prompt-injection-section'

const UNRELATED_FILTER: RequestPluginInstance = {
  id: 'rp_filter_1',
  name: 'Sensitive words',
  plugin: 'request-filter',
  enabled: true,
  global: true,
  groups: [],
  models: [],
  config: { keywords: ['forbidden'] },
}

const UNRELATED_OVERRIDE: RequestPluginInstance = {
  id: 'rp_override_1',
  name: 'Max tokens cap',
  plugin: 'param-override',
  enabled: true,
  global: false,
  groups: ['vip'],
  models: [],
  config: { params: { max_tokens: 4096 } },
}

describe('PromptInjectionSection', () => {
  let queryClient: QueryClient
  let storedInstances: RequestPluginInstance[]

  function renderSection() {
    return render(
      <QueryClientProvider client={queryClient}>
        <PromptInjectionSection />
      </QueryClientProvider>
    )
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    storedInstances = [
      UNRELATED_FILTER,
      {
        id: 'pi_1',
        name: 'First policy',
        plugin: 'prompt-inject',
        enabled: true,
        global: true,
        groups: ['default'],
        models: ['gpt-4o'],
        config: {
          target: 'system',
          mode: 'fallback',
          content: 'Base instructions for {{model}}',
          templateVariables: true,
          rules: [
            {
              id: 'r1',
              name: 'VIP override',
              enabled: true,
              target: 'user_prefix',
              mode: 'prepend',
              content: '[VIP]',
              groups: ['vip'],
            },
          ],
        },
      },
      {
        id: 'pi_2',
        name: 'Second policy',
        plugin: 'prompt-inject',
        enabled: false,
        global: false,
        groups: [],
        models: [],
        config: {
          target: 'user_suffix',
          mode: 'append',
          content: 'Cite sources.',
        },
      },
      UNRELATED_OVERRIDE,
    ]

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/request_plugin/instances') {
        return {
          data: {
            success: true,
            message: '',
            data: { instances: storedInstances },
          },
        }
      }
      if (url === '/api/group/') {
        return {
          data: {
            success: true,
            message: '',
            data: ['default', 'vip', 'enterprise'],
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    vi.spyOn(api, 'put').mockImplementation(
      async (url: string, body?: unknown) => {
        if (url === '/api/request_plugin/instances') {
          const next = (body as { instances: RequestPluginInstance[] })
            .instances
          storedInstances = next
          return {
            data: {
              success: true,
              message: '',
              data: { instances: storedInstances },
            },
          }
        }
        throw new Error(`Unexpected PUT ${url}`)
      }
    )
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.restoreAllMocks()
  })

  it('displays only prompt-inject policies and recovers after load error', async () => {
    const baseGet = vi.mocked(api.get).getMockImplementation()
    if (!baseGet) throw new Error('Missing mock')
    vi.mocked(api.get).mockImplementationOnce(async (url, config) => {
      if (url === '/api/request_plugin/instances') {
        throw new Error('Network error')
      }
      return baseGet(url, config)
    })

    renderSection()

    expect(
      await screen.findByText('Failed to load prompt injection policies')
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('First policy')).toBeInTheDocument()
    expect(screen.getByText('Second policy')).toBeInTheDocument()
    expect(screen.queryByText('Sensitive words')).not.toBeInTheDocument()
    expect(screen.queryByText('Max tokens cap')).not.toBeInTheDocument()
  })

  it('creates a policy from preset with template variable chip and sub-rule while preserving unrelated instances', async () => {
    renderSection()
    await screen.findByText('First policy')

    await userEvent.click(
      screen.getByRole('button', { name: 'Default system prompt' })
    )

    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByLabelText('Policy name')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'Compliance prefix')

    await userEvent.click(
      within(dialog).getByRole('button', { name: '{{channel_id}}' })
    )

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add sub-rule' })
    )
    const subRuleContent = within(dialog).getByPlaceholderText(
      'Enter prompt text for this sub-rule...'
    )
    await userEvent.type(subRuleContent, 'Audit channel ')
    const channelChips = within(dialog).getAllByRole('button', {
      name: '{{channel_id}}',
    })
    const lastChannelChip = channelChips.at(-1)
    if (!lastChannelChip) throw new Error('Expected channel chip')
    await userEvent.click(lastChannelChip)

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))

    const savedPayload = vi.mocked(api.put).mock.calls[0]?.[1] as {
      instances: RequestPluginInstance[]
    }
    expect(savedPayload.instances).toHaveLength(5)
    expect(savedPayload.instances[0]).toEqual(UNRELATED_FILTER)
    expect(savedPayload.instances[4]).toEqual(UNRELATED_OVERRIDE)

    const created = savedPayload.instances[3]
    expect(created.name).toBe('Compliance prefix')
    expect(created.plugin).toBe('prompt-inject')
    expect(String(created.config?.content)).toContain('{{channel_id}}')
    expect(created.config?.rules).toEqual([
      {
        id: 'rule-1',
        enabled: true,
        content: 'Audit channel {{channel_id}}',
      },
    ])

    const cached = queryClient.getQueryData<RequestPluginInstance[]>([
      'request-plugin-instances',
    ])
    expect(cached).toHaveLength(5)
  })

  it('reorders, toggles, duplicates, and deletes policies with ConfirmDialog while preserving unrelated instances', async () => {
    renderSection()
    await screen.findByText('First policy')

    // Move Second policy up
    await userEvent.click(
      screen.getByRole('button', { name: 'Move Second policy up' })
    )
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    const reordered = (vi.mocked(api.put).mock.calls[0]?.[1] ?? {
      instances: [],
    }) as { instances: RequestPluginInstance[] }
    expect(reordered.instances.map((i) => i.id)).toEqual([
      'rp_filter_1',
      'pi_2',
      'pi_1',
      'rp_override_1',
    ])

    // Toggle Second policy enabled
    await userEvent.click(
      screen.getByRole('switch', { name: 'Toggle Second policy' })
    )
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    const toggled = (vi.mocked(api.put).mock.calls[1]?.[1] ?? {
      instances: [],
    }) as { instances: RequestPluginInstance[] }
    expect(toggled.instances[1]?.enabled).toBe(true)

    // Duplicate First policy
    await userEvent.click(
      screen.getByRole('button', { name: 'Duplicate First policy' })
    )
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
    const duplicatedList = (vi.mocked(api.put).mock.calls[2]?.[1] ?? {
      instances: [],
    }) as { instances: RequestPluginInstance[] }
    expect(duplicatedList.instances).toHaveLength(5)
    expect(duplicatedList.instances[3]?.name).toBe('First policy (Copy)')
    expect(duplicatedList.instances[3]?.id).not.toBe('pi_1')

    // Delete via ConfirmDialog
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Second policy' })
    )
    const confirmDialog = await screen.findByRole('alertdialog')
    expect(
      within(confirmDialog).getByText('Delete prompt injection policy')
    ).toBeInTheDocument()
    await userEvent.click(
      within(confirmDialog).getByRole('button', { name: 'Delete' })
    )
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(4))
    const afterDelete = (vi.mocked(api.put).mock.calls[3]?.[1] ?? {
      instances: [],
    }) as { instances: RequestPluginInstance[] }
    expect(afterDelete.instances.some((item) => item.id === 'pi_2')).toBe(false)
    expect(afterDelete.instances[0]).toEqual(UNRELATED_FILTER)
    expect(afterDelete.instances.at(-1)).toEqual(UNRELATED_OVERRIDE)
  })

  it('executes dry-run test across protocols and displays steps and patched output', async () => {
    const dryRunResult: DryRunRequestPluginResult = {
      rejected: null,
      failed: null,
      steps: [
        {
          instance: 'pi_1',
          name: 'First policy',
          plugin: 'prompt-inject',
          version: '1.0.0',
          stage: 'ingress',
          action: 'continue',
          effects: 1,
          findings: [{ rule: 'r1', category: 'prompt-inject', count: 1 }],
          duration_ms: 2,
        },
      ],
      record: [
        {
          plugin: 'prompt-inject',
          name: { en: 'Prompt Inject', zh: '提示词注入' },
          stage: 'ingress',
          changes: [
            {
              op: 'replace',
              path: 'messages.0.content',
              value: 'Base instructions for gpt-4o',
            },
          ],
          notice: {
            en: 'Injected system fallback prompt',
            zh: '已注入系统兜底提示词',
          },
        },
      ],
      body: {
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: 'Base instructions for gpt-4o' },
          { role: 'user', content: 'Hello!' },
        ],
      },
      headers: {},
    }

    vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        success: true,
        message: '',
        data: dryRunResult,
      },
    })

    renderSection()
    await screen.findByText('First policy')

    const dryRunButtons = screen.getAllByRole('button', { name: 'Dry run' })
    await userEvent.click(dryRunButtons[0])

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Dry-run policy: First policy')
    ).toBeInTheDocument()

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Run dry-run' })
    )

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(api.post).toHaveBeenCalledWith(
      '/api/request_plugin/dry_run',
      expect.objectContaining({
        format: 'openai',
        path: '/v1/chat/completions',
        model: 'gpt-4o',
        group: 'default',
        instance: expect.objectContaining({ id: 'pi_1' }),
      })
    )

    expect(await within(dialog).findByText('1 effects')).toBeInTheDocument()
    expect(within(dialog).getByText('Prompt Inject')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'replace messages.0.content: "Base instructions for gpt-4o"'
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('Injected system fallback prompt')
    ).toBeInTheDocument()
    const patchedPre = dialog.querySelector('pre')
    expect(patchedPre?.textContent).toContain('Base instructions for gpt-4o')
  })

  it('persists explicit empty separator at policy and sub-rule levels while omitting inherited sub-rule fields', async () => {
    renderSection()
    await screen.findByText('First policy')

    await userEvent.click(screen.getByRole('button', { name: 'Add policy' }))

    const dialog = await screen.findByRole('dialog')
    await userEvent.type(
      within(dialog).getByLabelText('Policy name'),
      'Zero delimiter policy'
    )
    await userEvent.type(
      within(dialog).getByLabelText('Prompt content'),
      'Prefix:'
    )

    // Choose explicit empty separator on primary rule
    await userEvent.click(within(dialog).getByLabelText('Separator'))
    await userEvent.click(
      await screen.findByRole('option', { name: 'None (empty string)' })
    )

    // Sub-rule 1 inherits target/mode/separator/templateVariables; sub-rule 2 sets empty separator
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add sub-rule' })
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add sub-rule' })
    )

    const subRuleTextareas = within(dialog).getAllByPlaceholderText(
      'Enter prompt text for this sub-rule...'
    )
    await userEvent.type(subRuleTextareas[0], 'Inherited rule')
    await userEvent.type(subRuleTextareas[1], 'Tight rule')

    const separatorTriggers = within(dialog).getAllByLabelText('Separator')
    expect(separatorTriggers).toHaveLength(3)
    await userEvent.click(separatorTriggers[2])
    await userEvent.click(
      await screen.findByRole('option', { name: 'None (empty string)' })
    )

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))

    const savedPayload = vi.mocked(api.put).mock.calls[0]?.[1] as {
      instances: RequestPluginInstance[]
    }
    const created = savedPayload.instances[3]
    expect(created.name).toBe('Zero delimiter policy')
    expect(created.config?.separator).toBe('')
    expect(created.config?.rules).toEqual([
      {
        id: 'rule-1',
        enabled: true,
        content: 'Inherited rule',
      },
      {
        id: 'rule-2',
        enabled: true,
        separator: '',
        content: 'Tight rule',
      },
    ])

    // Re-open edit and re-save without edits to confirm empty separators round-trip cleanly
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Zero delimiter policy' })
    )
    const editDialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(editDialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    const reSavedPayload = vi.mocked(api.put).mock.calls[1]?.[1] as {
      instances: RequestPluginInstance[]
    }
    const updated = reSavedPayload.instances[3]
    expect(updated.config?.separator).toBe('')
    expect(updated.config?.rules).toEqual([
      {
        id: 'rule-1',
        enabled: true,
        content: 'Inherited rule',
      },
      {
        id: 'rule-2',
        enabled: true,
        separator: '',
        content: 'Tight rule',
      },
    ])
  })

  it('shows Group-scoped badge and defaults dry-run inputs from the selected policy', async () => {
    renderSection()
    await screen.findByText('First policy')

    expect(screen.getByText('Group-scoped')).toBeInTheDocument()

    const dryRunButtons = screen.getAllByRole('button', { name: 'Dry run' })
    await userEvent.click(dryRunButtons[0])

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Dry-run policy: First policy')
    ).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Group')).toHaveValue('default')
    expect(within(dialog).getByLabelText('Model')).toHaveValue('gpt-4o')
  })

  it('locks and unchecks Global policy when groups are chosen and defaults dry-run group to the first configured group', async () => {
    renderSection()
    await screen.findByText('First policy')

    await userEvent.click(
      screen.getByRole('button', { name: 'Default system prompt' })
    )

    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByLabelText('Policy name')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'VIP only')

    const globalSwitch = within(dialog).getByRole('switch', {
      name: 'Global policy',
    })
    expect(globalSwitch).toBeChecked()
    expect(globalSwitch).not.toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(within(dialog).getByRole('button', { name: 'vip' }))
    expect(globalSwitch).not.toBeChecked()
    expect(globalSwitch).toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    const savedPayload = vi.mocked(api.put).mock.calls[0]?.[1] as {
      instances: RequestPluginInstance[]
    }
    const created = savedPayload.instances.find((i) => i.name === 'VIP only')
    expect(created).toBeDefined()
    expect(created?.global).toBe(false)
    expect(created?.groups).toEqual(['vip'])

    await screen.findByText('VIP only')
    const dryRunButtons = screen.getAllByRole('button', { name: 'Dry run' })
    const lastDryRun = dryRunButtons.at(-1)
    if (!lastDryRun) throw new Error('Expected Dry run button for VIP only')
    await userEvent.click(lastDryRun)

    const dryDialog = await screen.findByRole('dialog')
    expect(
      within(dryDialog).getByText('Dry-run policy: VIP only')
    ).toBeInTheDocument()
    expect(within(dryDialog).getByLabelText('Group')).toHaveValue('vip')
  })

  it('flushes unsubmitted Groups input on Save policy without pressing Enter', async () => {
    renderSection()
    await screen.findByText('First policy')

    await userEvent.click(
      screen.getByRole('button', { name: 'Default system prompt' })
    )

    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByLabelText('Policy name')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'Enterprise flush')

    const groupsInput = within(dialog).getByLabelText('Groups')
    const globalSwitch = within(dialog).getByRole('switch', {
      name: 'Global policy',
    })

    await userEvent.type(groupsInput, 'enterprise')
    expect(globalSwitch).not.toBeChecked()
    expect(globalSwitch).toHaveAttribute('aria-disabled', 'true')

    await userEvent.clear(groupsInput)
    expect(globalSwitch).not.toHaveAttribute('aria-disabled', 'true')

    await userEvent.type(groupsInput, 'enterprise')
    expect(globalSwitch).not.toBeChecked()
    expect(globalSwitch).toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    const savedPayload = vi.mocked(api.put).mock.calls[0]?.[1] as {
      instances: RequestPluginInstance[]
    }
    const created = savedPayload.instances.find(
      (i) => i.name === 'Enterprise flush'
    )
    expect(created).toBeDefined()
    expect(created?.global).toBe(false)
    expect(created?.groups).toEqual(['enterprise'])
  })

  it('handles null groups/models defensively and clamps duplicated long names to <= 64 chars without unhandled rejections', async () => {
    const longName = 'A'.repeat(62)
    storedInstances = [
      {
        id: 'pi_null_fields',
        name: longName,
        plugin: 'prompt-inject',
        enabled: true,
        global: true,
        groups: null as unknown as string[],
        models: null as unknown as string[],
        config: {
          target: 'system',
          mode: 'fallback',
          content: 'Resilient prompt',
        },
      },
    ]

    renderSection()
    expect(await screen.findByText(longName)).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: `Duplicate ${longName}` })
    )
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))

    const savedPayload = vi.mocked(api.put).mock.calls[0]?.[1] as {
      instances: RequestPluginInstance[]
    }
    expect(savedPayload.instances).toHaveLength(2)
    const duplicate = savedPayload.instances[1]
    expect([...(duplicate?.name ?? '')].length).toBeLessThanOrEqual(64)
    expect(duplicate?.groups).toEqual([])
    expect(duplicate?.models).toEqual([])
  })

  it('validates blank dry-run model inline and suppresses duplicate toast + unhandled rejections on dry-run failure', async () => {
    const onMutationError = vi.fn()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    queryClient.getMutationCache().config.onError = (
      _err,
      _vars,
      _ctx,
      mutation
    ) => {
      if (mutation.meta?.errorToast !== false) {
        onMutationError()
      }
    }

    const postSpy = vi
      .spyOn(api, 'post')
      .mockRejectedValueOnce(new Error('Backend dry-run failure'))

    renderSection()
    await screen.findByText('First policy')

    const dryRunButtons = screen.getAllByRole('button', { name: 'Dry run' })
    await userEvent.click(dryRunButtons[0])
    const dialog = await screen.findByRole('dialog')

    // Clearing Model should trigger inline validation without calling API
    const modelInput = within(dialog).getByLabelText('Model')
    await userEvent.clear(modelInput)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Run dry-run' })
    )
    expect(
      await within(dialog).findByText(
        'A dry run needs a format, a model and a JSON object body'
      )
    ).toBeInTheDocument()
    expect(postSpy).not.toHaveBeenCalled()

    // Filling Model and hitting server failure renders inline alert without global error toast
    await userEvent.type(modelInput, 'gpt-4o')
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Run dry-run' })
    )

    expect(
      await within(dialog).findByText('Dry-run failed')
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('Backend dry-run failure')
    ).toBeInTheDocument()
    expect(onMutationError).not.toHaveBeenCalled()
  })

  it('keeps rule dialog open and avoids unhandled rejection when saving fails', async () => {
    vi.spyOn(api, 'put').mockRejectedValueOnce(new Error('Save rejected'))

    renderSection()
    await screen.findByText('First policy')

    await userEvent.click(screen.getByRole('button', { name: 'Add policy' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(
      within(dialog).getByLabelText('Policy name'),
      'Failing save'
    )
    await userEvent.type(
      within(dialog).getByLabelText('Prompt content'),
      'Prompt text'
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save policy' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
