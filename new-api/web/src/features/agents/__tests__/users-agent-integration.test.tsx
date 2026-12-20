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
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { useUsersColumns } from '@/features/users/components/users-columns'
import { UsersProvider } from '@/features/users/components/users-provider'
import type { User } from '@/features/users/types'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { AGENT_STATUS, AGENT_TYPE } from '../types'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
  initAsync: false,
})

let client: QueryClient

function InviteAndActionsTable({ users }: { users: User[] }) {
  const columns = useUsersColumns().filter((col) =>
    ['invite_info', 'actions'].includes(
      col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '')
    )
  )
  const table = useReactTable({
    data: users,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <table>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <tr key={row.id}>
            {row.getVisibleCells().map((cell) => (
              <td key={cell.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.getState().auth.reset()
  vi.restoreAllMocks()
})

describe('Users table agent badge and lineage drawer integration', () => {
  it('renders agent tier & frozen badge in Invite Info column and opens lineage drawer from row actions', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          user: {
            user_id: 33,
            username: 'frozen_agent',
            display_name: 'Frozen Agent',
            status: 1,
            depth: 0,
            is_agent: false,
            agent_tier: 2,
            agent_status: AGENT_STATUS.FROZEN,
            aff_count: 5,
            team_user_count: 9,
          },
          ancestors: [],
          direct_children: [],
          level_counts: {},
        },
      },
    })

    const mockUser: User = {
      id: 33,
      username: 'frozen_agent',
      display_name: 'Frozen Agent',
      role: ROLE.USER,
      status: 1,
      quota: 0,
      used_quota: 0,
      request_count: 0,
      group: 'default',
      aff_count: 5,
      aff_history_quota: 500000,
      inviter_id: 2,
      agent: {
        is_agent: false,
        agent_tier: 2,
        agent_status: AGENT_STATUS.FROZEN,
        can_create_sub_agent: false,
      },
    }

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <QueryClientProvider client={client}>
            <UsersProvider>
              <InviteAndActionsTable users={[mockUser]} />
            </UsersProvider>
          </QueryClientProvider>
        </TooltipProvider>
      </I18nextProvider>
    )

    expect(screen.getByText('Tier 2')).toBeVisible()
    expect(screen.getByText('Frozen')).toBeVisible()
    expect(screen.getByText('Inviter ID: 2')).toBeVisible()

    // Open row action menu -> Agent & Lineage
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(
      await screen.findByRole('menuitem', { name: 'Agent & Lineage' })
    )

    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('User Lineage & Org Tree')).toBeVisible()
    expect(await within(drawer).findByText('frozen_agent')).toBeVisible()
    expect(getSpy).toHaveBeenCalledWith('/api/affiliate/admin/users/33/lineage')
  })

  it('renders Enterprise badge in Invite Info column for enterprise agents', () => {
    const enterpriseUser: User = {
      id: 44,
      username: 'ent_partner',
      display_name: 'Enterprise Partner',
      role: ROLE.USER,
      status: 1,
      quota: 0,
      used_quota: 0,
      request_count: 0,
      group: 'default',
      aff_count: 12,
      aff_history_quota: 2500000,
      inviter_id: 0,
      agent: {
        is_agent: true,
        agent_type: AGENT_TYPE.ENTERPRISE,
        agent_tier: 1,
        agent_status: AGENT_STATUS.ACTIVE,
        can_create_sub_agent: true,
        company_name: 'Acme Cloud Corp',
      },
    }

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <QueryClientProvider client={client}>
            <UsersProvider>
              <InviteAndActionsTable users={[enterpriseUser]} />
            </UsersProvider>
          </QueryClientProvider>
        </TooltipProvider>
      </I18nextProvider>
    )

    expect(screen.getByText('Tier 1')).toBeVisible()
    expect(screen.getByText('Enterprise')).toBeVisible()
  })
})
