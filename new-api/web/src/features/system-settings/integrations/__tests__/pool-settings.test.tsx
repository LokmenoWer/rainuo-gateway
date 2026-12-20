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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { PoolSettingsSection } from '../pool-settings-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <PoolSettingsSection
          defaultValues={{
            'pool_setting.snapshot_enabled': true,
            'pool_setting.snapshot_interval_seconds': 15,
            'pool_setting.snapshot_ttl_seconds': 60,
            'pool_setting.circuit_breaker_enabled': true,
            'pool_setting.circuit_breaker_threshold': 3,
            'pool_setting.circuit_breaker_window_seconds': 30,
            'pool_setting.circuit_breaker_open_seconds': 30,
            'pool_setting.reconcile_enabled': true,
            'pool_setting.reconcile_interval_minutes': 5,
            'pool_setting.reconcile_lookback_minutes': 60,
            'pool_setting.alert_enabled': true,
            'pool_setting.alert_min_available_accounts': 1,
            'pool_setting.alert_cooldown_seconds': 600,
            'pool_setting.bridge_min_balance': 100_000_000,
            'pool_setting.bridge_target_balance': 1_000_000_000,
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

test('saving sends only the changed pool options', async () => {
  renderSettings()

  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Consecutive failure threshold' }),
    { target: { value: '5' } }
  )
  await userEvent.click(
    screen.getByRole('switch', { name: 'Enable pool alerts' })
  )
  await userEvent.click(await screen.findByRole('button', { name: /save/i }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'pool_setting.circuit_breaker_threshold',
    value: 5,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'pool_setting.alert_enabled',
    value: false,
  })
})

test('a snapshot validity shorter than twice the interval is not saved', async () => {
  renderSettings()

  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Snapshot validity (seconds)' }),
    { target: { value: '20' } }
  )
  await userEvent.click(await screen.findByRole('button', { name: /save/i }))

  expect(
    await screen.findByText('Must be at least twice the snapshot interval')
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()
})

test('turning the circuit breaker off disables its thresholds', async () => {
  renderSettings()

  await userEvent.click(
    screen.getByRole('switch', { name: 'Enable pool circuit breaker' })
  )

  expect(
    screen.getByRole('spinbutton', { name: 'Consecutive failure threshold' })
  ).toBeDisabled()
  expect(
    screen.getByRole('spinbutton', { name: 'Snapshot interval (seconds)' })
  ).toBeEnabled()
})
