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
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  PoolAccountImportDialog,
  inspectCPAAuthInputs,
} from '../components/pool-account-import-dialog'
import { PoolAccountsPanel } from '../components/pool-accounts-panel'
import type { PoolChannel, PoolGroup, PoolInstanceStatus } from '../types'

const sampleChannels: PoolChannel[] = [
  {
    id: 5,
    name: 'mock-openai-channel',
    status: 1,
    base_url: 'http://127.0.0.1:8080',
    session_passthrough: true,
    priority: 10,
    auto_ban: false,
    sub2api_group_id: 1,
  },
  {
    id: 7,
    name: 'pool-openai-channel',
    status: 1,
    base_url: 'http://127.0.0.1:8080',
    session_passthrough: true,
    priority: 10,
    auto_ban: false,
    sub2api_group_id: 2,
  },
]

const sampleGroups: PoolGroup[] = [
  { id: 1, name: 'mock-pool', platform: 'openai', status: 'active' },
  { id: 2, name: 'openai-pool', platform: 'openai', status: 'active' },
]

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
  const utils = render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>
  )
  return { client, invalidateSpy, ...utils }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('inspectCPAAuthInputs', () => {
  it('parses single object, JSON array, JSONL, BOM, nested tokens, non-codex, and invalid entries', () => {
    const single = `\uFEFF${JSON.stringify({
      type: 'Codex',
      access_token: 'tok-1',
      email: 'a@example.com',
    })}`
    const array = JSON.stringify([
      {
        tokens: { refresh_token: 'ref-2' },
        email: 'b@example.com',
      },
      {
        type: 'gemini',
        access_token: 'tok-gemini',
      },
      {
        type: 'codex',
        email: 'missing-tokens@example.com',
      },
      'not-an-object',
    ])
    const jsonl = [
      JSON.stringify({ type: 'codex', refresh_token: 'ref-3' }),
      '',
      '{"type":"claude","access_token":"tok-claude"}',
      '{malformed',
    ].join('\n')

    const result = inspectCPAAuthInputs([single, '   ', array, jsonl])
    expect(result).toEqual({
      totalCount: 8,
      codexCount: 3,
      nonCodexCount: 2,
      invalidCount: 3,
    })
  })
})

describe('PoolAccountImportDialog', () => {
  it('opens from PoolAccountsPanel, uploads files, pastes JSON, toggles update_existing, submits, shows summary/errors, and invalidates pool status', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          instance_key: 'http://127.0.0.1:8080',
          group_ids: [2],
          total: 4,
          created: 1,
          updated: 1,
          skipped: 1,
          failed: 1,
          items: [
            {
              index: 1,
              email: 'a@example.com',
              action: 'created',
              account_id: 11,
            },
            {
              index: 2,
              email: 'b@example.com',
              action: 'updated',
              account_id: 12,
            },
            {
              index: 3,
              name: 'gemini-acct',
              action: 'skipped',
              message: 'skipped unsupported type "gemini"',
            },
            {
              index: 4,
              name: 'broken-acct',
              action: 'failed',
              message: 'missing access_token and refresh_token',
            },
          ],
          warnings: [
            {
              index: 2,
              name: 'b@example.com',
              message: 'existing token refreshed',
            },
          ],
          errors: [
            {
              index: 4,
              name: 'broken-acct',
              message: 'missing access_token and refresh_token',
            },
          ],
        },
      },
    })

    const onChanged = vi.fn()
    const { invalidateSpy } = renderWithQueryClient(
      <PoolAccountsPanel
        accounts={[]}
        groups={sampleGroups}
        channels={sampleChannels}
        instanceKey='http://127.0.0.1:8080'
        onChanged={onChanged}
      />
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Import Accounts' })
    )
    expect(await screen.findByText('Import Pool Accounts')).toBeTruthy()

    // Smart channel default should pick channel 7 (openai-pool, not mock-pool).
    const channelSelect = screen.getByLabelText(
      'Target Channel'
    ) as HTMLSelectElement
    expect(channelSelect.value).toBe('7')

    const submitBtn = screen.getByRole('button', { name: 'Start Import' })
    expect(submitBtn).toBeDisabled()

    // Upload valid JSON file + invalid JSON file.
    const fileInput = screen.getByLabelText('CPA JSON files')
    const validFileContent = JSON.stringify({
      type: 'codex',
      access_token: 'tok-file',
      email: 'a@example.com',
    })
    const validFile = new File([validFileContent], 'auth-a.json', {
      type: 'application/json',
    })
    const badFile = new File(['{broken json'], 'bad.json', {
      type: 'application/json',
    })
    await userEvent.upload(fileInput, [validFile, badFile])

    expect(await screen.findByText('auth-a.json')).toBeTruthy()
    expect(
      await screen.findByText('Invalid JSON or JSONL file: bad.json')
    ).toBeTruthy()
    expect(screen.queryByText('bad.json')).toBeNull()

    // Paste JSONL with codex, non-codex, and missing-token entries.
    const pasteContent = [
      JSON.stringify({
        type: 'codex',
        refresh_token: 'ref-paste',
        email: 'b@example.com',
      }),
      JSON.stringify({ type: 'gemini', access_token: 'tok-skip' }),
      JSON.stringify({ type: 'codex', email: 'missing@example.com' }),
    ].join('\n')
    const textarea = screen.getByLabelText('Paste CPA JSON or JSONL')
    await userEvent.click(textarea)
    await userEvent.paste(pasteContent)

    expect(screen.getByText('Codex: 2')).toBeTruthy()
    expect(screen.getByText('Non-Codex (skipped): 1')).toBeTruthy()
    expect(screen.getByText('Invalid: 1')).toBeTruthy()
    expect(submitBtn).toBeEnabled()

    // Toggle update_existing switch from true to false.
    const updateSwitch = screen.getByRole('switch', {
      name: /Update existing accounts/i,
    })
    expect(updateSwitch).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(updateSwitch)
    expect(updateSwitch).toHaveAttribute('aria-checked', 'false')

    await userEvent.click(submitBtn)

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/pool/accounts/import', {
        instance_key: 'http://127.0.0.1:8080',
        channel_id: 7,
        contents: [validFileContent, pasteContent],
        update_existing: false,
      })
    )

    expect(await screen.findByText('Import Result')).toBeTruthy()
    expect(screen.getByText('Created: 1')).toBeTruthy()
    expect(screen.getByText('Updated: 1')).toBeTruthy()
    expect(screen.getByText('Skipped: 1')).toBeTruthy()
    expect(screen.getByText('Failed: 1')).toBeTruthy()
    expect(
      screen.getByText(
        '#4 (broken-acct): missing access_token and refresh_token'
      )
    ).toBeTruthy()
    expect(
      screen.getByText('#2 (b@example.com): existing token refreshed')
    ).toBeTruthy()
    expect(
      screen.getByText('#3 (gemini-acct): skipped unsupported type "gemini"')
    ).toBeTruthy()

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['pool', 'status'],
    })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('supports multiple instances and disables submit above 500 entries', async () => {
    const instances: PoolInstanceStatus[] = [
      {
        instance_key: 'inst-1',
        admin_url: 'http://s2a-one:8080',
        configured: true,
        pool_error: '',
        channels: [
          {
            id: 10,
            name: 'one-ch',
            status: 1,
            base_url: 'http://s2a-one:8080',
            session_passthrough: true,
            priority: 10,
            auto_ban: false,
            sub2api_group_id: 1,
          },
        ],
        groups: [
          { id: 1, name: 'one-openai', platform: 'openai', status: 'active' },
        ],
        accounts: [],
      },
      {
        instance_key: 'inst-2',
        admin_url: 'http://s2a-two:8080',
        configured: true,
        pool_error: '',
        channels: [
          {
            id: 20,
            name: 'two-ch',
            status: 1,
            base_url: 'http://s2a-two:8080',
            session_passthrough: true,
            priority: 10,
            auto_ban: false,
            sub2api_group_id: 2,
          },
        ],
        groups: [
          { id: 2, name: 'two-openai', platform: 'openai', status: 'active' },
        ],
        accounts: [],
      },
    ]

    renderWithQueryClient(
      <PoolAccountImportDialog
        open
        onOpenChange={() => {}}
        instances={instances}
      />
    )

    const instanceSelect = screen.getByLabelText(
      'Instance'
    ) as HTMLSelectElement
    const channelSelect = screen.getByLabelText(
      'Target Channel'
    ) as HTMLSelectElement
    expect(instanceSelect.value).toBe('inst-1')
    expect(channelSelect.value).toBe('10')

    await userEvent.selectOptions(instanceSelect, 'inst-2')
    expect(channelSelect.value).toBe('20')

    const tooMany = JSON.stringify(
      Array.from({ length: 501 }, (_, idx) => ({
        type: 'codex',
        access_token: `tok-${idx}`,
      }))
    )
    const textarea = screen.getByLabelText('Paste CPA JSON or JSONL')
    await userEvent.click(textarea)
    await userEvent.paste(tooMany)

    expect(
      await screen.findByText('Maximum 500 entries per import (currently 501).')
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start Import' })).toBeDisabled()
  })

  it('supports drag-and-drop file selection, individual file removal, clear action, and fallback channel selection', async () => {
    renderWithQueryClient(
      <PoolAccountImportDialog
        open
        onOpenChange={() => {}}
        channels={[sampleChannels[0]]}
        groups={sampleGroups}
      />
    )

    // Fallback when no non-mock openai channel exists picks first openai channel.
    const channelSelect = screen.getByLabelText(
      'Target Channel'
    ) as HTMLSelectElement
    expect(channelSelect.value).toBe('5')

    const dropZone = screen
      .getByText('Drop CPA JSON files here')
      .closest('div')?.parentElement
    if (dropZone == null) {
      throw new Error('Drop zone element not found')
    }

    const fileA = new File(
      [JSON.stringify({ type: 'codex', access_token: 'tok-a' })],
      'drop-a.json',
      { type: 'application/json' }
    )
    const fileB = new File(
      [JSON.stringify({ type: 'codex', refresh_token: 'ref-b' })],
      'drop-b.json',
      { type: 'application/json' }
    )

    fireEvent.dragOver(dropZone)
    fireEvent.drop(dropZone, { dataTransfer: { files: [fileA, fileB] } })

    expect(await screen.findByText('drop-a.json')).toBeTruthy()
    expect(screen.getByText('drop-b.json')).toBeTruthy()
    expect(screen.getByText('Codex: 2')).toBeTruthy()

    await userEvent.click(
      screen.getByRole('button', { name: 'Remove drop-a.json' })
    )
    expect(screen.queryByText('drop-a.json')).toBeNull()
    expect(screen.getByText('drop-b.json')).toBeTruthy()
    expect(screen.getByText('Codex: 1')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByText('drop-b.json')).toBeNull()
    expect(screen.getByRole('button', { name: 'Start Import' })).toBeDisabled()
  })
})
