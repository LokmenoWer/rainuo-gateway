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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { UserProfile } from '@/features/profile/types'
import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { AccountBindings } from '../components/account-bindings'
import { TelegramBindDialog } from '../components/dialogs/telegram-bind-dialog'
import { PasskeyCard } from '../components/passkey-card'

const profile: UserProfile = {
  id: 1,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  group: 'default',
  quota: 1000000,
  used_quota: 0,
  request_count: 0,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
  email: 'alice@example.com',
  github_id: 'gh_123',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('security clean UI', () => {
  it('tucks passkey device details behind Details collapsible and confirms removal via ConfirmDialog', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          enabled: true,
          backup_eligible: true,
          backup_state: true,
          last_used_at: '2026-10-01T12:00:00Z',
        },
      },
    })

    const user = userEvent.setup()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={client}>
        <PasskeyCard loading={false} />
      </QueryClientProvider>
    )

    expect(await screen.findByText('Passkey Login')).toBeVisible()
    const link = screen.getByRole('link', { name: 'View documentation' })
    expect(link).toHaveAttribute('href', '/docs#account-security')
    expect(
      screen.queryByText(
        'Use Passkey to sign in without entering your password.'
      )
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Backed up')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(await screen.findByText('Backed up')).toBeVisible()
    expect(screen.getByText(/Last used:/)).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Remove Passkey' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Remove Passkey?' })
    ).toBeVisible()
  })

  it('omits redundant disabled Bound action buttons on bound built-in OAuth rows', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(STATUS_QUERY_KEY, {
      email_verification: true,
      github_oauth: true,
      oidc_enabled: true,
    })

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: [] },
    })

    render(
      <QueryClientProvider client={client}>
        <AccountBindings profile={profile} onUpdate={vi.fn()} />
      </QueryClientProvider>
    )

    expect(await screen.findByText('alice@example.com')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Bind' })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Bound' })
    ).not.toBeInTheDocument()
  })

  it('keeps Telegram bind dialog focused on bot name without repetitive helper prose', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          flow_token: 'tg_flow_1',
          callback_url: 'https://example.com/oauth/telegram/callback',
        },
      },
    })

    render(
      <TelegramBindDialog
        open
        onOpenChange={vi.fn()}
        botName='demo_bot'
        onSuccess={vi.fn()}
      />
    )

    const dialog = await screen.findByRole('dialog', {
      name: 'Bind Telegram Account',
    })
    expect(dialog).toHaveTextContent('@demo_bot')
    expect(
      screen.queryByText(/We will open a Telegram sign-in link/i)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/complete the sign-in in the opened Telegram page/i)
    ).not.toBeInTheDocument()
  })
})
