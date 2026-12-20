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
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'

import type { UsageLog } from '../../data/schema'
import type { LogOtherData } from '../../types'
import { DetailsDialog } from '../dialogs/details-dialog'

function makeLog(other: LogOtherData): UsageLog {
  return {
    id: 1,
    user_id: 1,
    created_at: 1,
    type: 2,
    content: '',
    username: 'alice',
    token_name: 'dev-token',
    model_name: 'gpt-4o',
    quota: 1000,
    prompt_tokens: 10,
    completion_tokens: 20,
    use_time: 100,
    is_stream: false,
    channel: 1,
    channel_name: 'openai-main',
    token_id: 5,
    group: 'default',
    ip: '',
    other: JSON.stringify(other),
    request_id: 'req-pi-1',
    upstream_request_id: '',
  }
}

describe('DetailsDialog prompt_inject_sources', () => {
  const queryClients: QueryClient[] = []

  afterEach(() => {
    cleanup()
    queryClients.splice(0).forEach((client) => client.clear())
  })

  function renderDialog(other: LogOtherData) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const freshAt = Date.now() + 60_000
    queryClient.setQueryData(['status'], {}, { updatedAt: freshAt })
    queryClient.setQueryData(
      ['pricing'],
      { data: [], vendors: [] },
      { updatedAt: freshAt }
    )
    queryClients.push(queryClient)

    render(
      <QueryClientProvider client={queryClient}>
        <DetailsDialog
          log={makeLog(other)}
          isAdmin={false}
          isRoot={false}
          open
          onOpenChange={() => undefined}
        />
      </QueryClientProvider>
    )
  }

  test('renders prompt_inject_sources badges alongside Overwritten', () => {
    renderDialog({
      is_system_prompt_overwritten: true,
      prompt_inject_sources: ['policy:global', 'channel:1', 'token:5'],
    })

    expect(screen.getByText('Overwritten')).toBeInTheDocument()
    expect(screen.getByText('policy:global')).toBeInTheDocument()
    expect(screen.getByText('channel:1')).toBeInTheDocument()
    expect(screen.getByText('token:5')).toBeInTheDocument()
  })

  test('renders prompt_inject_sources badges even when not overwritten', () => {
    renderDialog({
      is_system_prompt_overwritten: false,
      prompt_inject_sources: ['policy:user-suffix'],
    })

    expect(screen.queryByText('Overwritten')).not.toBeInTheDocument()
    expect(screen.getByText('policy:user-suffix')).toBeInTheDocument()
  })
})
