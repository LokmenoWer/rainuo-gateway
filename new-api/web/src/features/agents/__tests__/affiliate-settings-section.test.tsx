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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AffiliateSettingsSection,
  type AffiliateSettingsValues,
} from '@/features/system-settings/billing/affiliate-settings-section'
import { BILLING_SECTION_IDS } from '@/features/system-settings/billing/section-registry'
import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import { api } from '@/lib/api'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
  initAsync: false,
})

const BASE_DEFAULTS: AffiliateSettingsValues = {
  enabled: true,
  invite_only_register: false,
  allow_non_agent_invite: true,
  max_agent_depth: 3,
  topup_commission_enabled: false,
  commission_mode: 'fixed_by_depth',
  topup_commission_rates: '[0.1,0.05,0.02]',
  register_bonus_levels: '[]',
  commission_sources:
    '{"online_topup":true,"subscription":true,"redemption":false,"manual_topup":false}',
  commission_only_for_agents: true,
  inactive_ancestor_policy: 'skip',
  max_codes_per_agent: 20,
  personal_apply_enabled: true,
  personal_auto_approve: false,
  personal_can_create_sub_agent: false,
  enterprise_apply_enabled: true,
  enterprise_max_codes: 100,
  enterprise_max_seats: 10,
  enterprise_branded_signup_enabled: true,
  enterprise_quota_allocation_enabled: true,
  enterprise_allocation_single_cap: 0,
  enterprise_allocation_daily_cap: 0,
  enterprise_webhook_enabled: true,
  payout_enabled: false,
  payout_min_quota: 5000000,
  payout_methods: '["alipay","wechat","personal_bank","corporate_bank","usdt"]',
  enterprise_require_invoice: true,
}

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

async function renderSettings(
  complianceConfirmed: boolean,
  overrides: Partial<AffiliateSettingsValues> = {}
) {
  let setExternalValues:
    | ((next: Partial<AffiliateSettingsValues>) => void)
    | undefined

  function Wrapper() {
    const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null)
    const [values, setValues] = useState<AffiliateSettingsValues>({
      ...BASE_DEFAULTS,
      ...overrides,
    })
    setExternalValues = (next) =>
      setValues((prev) => ({
        ...prev,
        ...next,
      }))
    return (
      <SettingsPageProvider actionsContainer={actionsEl}>
        <div ref={setActionsEl} />
        <AffiliateSettingsSection
          defaultValues={values}
          complianceConfirmed={complianceConfirmed}
        />
      </SettingsPageProvider>
    )
  }

  const root = createRootRoute()
  const billingRoute = createRoute({
    getParentRoute: () => root,
    path: '/system-settings/billing/$section',
    component: Wrapper,
  })
  const router = createRouter({
    routeTree: root.addChildren([billingRoute]),
    history: createMemoryHistory({
      initialEntries: ['/system-settings/billing/affiliate'],
    }),
  })
  await router.load()

  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )

  return {
    updateServerDefaults: (next: Partial<AffiliateSettingsValues>) => {
      setExternalValues?.(next)
    },
  }
}

describe('AffiliateSettingsSection', () => {
  it('registers affiliate section in billing registry', () => {
    expect(BILLING_SECTION_IDS).toContain('affiliate')
  })

  it('shows compliance alert when unconfirmed and blocks enabling top-up commissions and payouts', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, message: '' } })

    await renderSettings(false)

    expect(
      await screen.findByText('Payment Compliance Confirmation Required')
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Go to Payment Gateway' })
    ).toBeVisible()

    // Test top-up commission compliance block
    await user.click(
      screen.getByRole('switch', { name: 'Enable Top-Up Commissions' })
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(
      await screen.findByText(
        'Top-up commissions, non-zero registration bonuses, and affiliate payouts require compliance confirmation in Payment Gateway settings.'
      )
    ).toBeVisible()
    expect(putSpy).not.toHaveBeenCalled()

    // Reset and test payout_enabled compliance block
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    await user.click(
      screen.getByRole('switch', { name: 'Enable Affiliate Cash Payouts' })
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(
      await screen.findByText(
        'Top-up commissions, non-zero registration bonuses, and affiliate payouts require compliance confirmation in Payment Gateway settings.'
      )
    ).toBeVisible()
    expect(putSpy).not.toHaveBeenCalled()
  })

  it('rejects top-up commission rates totaling over 50% and invalid enterprise integer caps', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, message: '' } })

    await renderSettings(true)

    fireEvent.change(await screen.findByLabelText('Level 1 (%)'), {
      target: { value: '30' },
    })
    fireEvent.change(screen.getByLabelText('Level 2 (%)'), {
      target: { value: '25' },
    })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(
      screen.getAllByText('Total commission rate cannot exceed 50%').length
    ).toBeGreaterThan(0)
    expect(putSpy).not.toHaveBeenCalled()

    // Reset and verify strict integer validation on Enterprise Max Team Seats
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    fireEvent.change(screen.getByLabelText('Enterprise Max Team Seats'), {
      target: { value: '250' },
    })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(
      await screen.findByText(
        'Enterprise max team seats must be between 1 and 200'
      )
    ).toBeVisible()
    expect(putSpy).not.toHaveBeenCalled()
  })

  it('persists only changed legacy and dual-mode enterprise/payout options on save', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, message: '' } })

    await renderSettings(true)

    await user.click(
      await screen.findByRole('switch', { name: 'Invite-Only Registration' })
    )
    await user.click(
      screen.getByRole('switch', {
        name: 'Auto-Approve Personal Agent Applications',
      })
    )
    fireEvent.change(screen.getByLabelText('Enterprise Max Team Seats'), {
      target: { value: '25' },
    })
    fireEvent.change(screen.getByLabelText('Minimum Payout Quota'), {
      target: { value: '10000000' },
    })
    await user.click(screen.getByRole('switch', { name: 'USDT' }))

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(5))
    expect(putSpy).toHaveBeenCalledWith('/api/option/', {
      key: 'affiliate_setting.invite_only_register',
      value: 'true',
    })
    expect(putSpy).toHaveBeenCalledWith('/api/option/', {
      key: 'affiliate_setting.personal_auto_approve',
      value: 'true',
    })
    expect(putSpy).toHaveBeenCalledWith('/api/option/', {
      key: 'affiliate_setting.enterprise_max_seats',
      value: '25',
    })
    expect(putSpy).toHaveBeenCalledWith('/api/option/', {
      key: 'affiliate_setting.payout_min_quota',
      value: '10000000',
    })
    expect(putSpy).toHaveBeenCalledWith('/api/option/', {
      key: 'affiliate_setting.payout_methods',
      value: '["alipay","wechat","personal_bank","corporate_bank"]',
    })
  })

  it('preserves unsaved edits when server defaults refresh after partial save or background refetch', async () => {
    const user = userEvent.setup()
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: false, message: 'Server rejected option' },
    })

    const { updateServerDefaults } = await renderSettings(true)

    const depthInput = await screen.findByLabelText('Max Agent Hierarchy Depth')
    const minPayoutInput = screen.getByLabelText('Minimum Payout Quota')
    const seatsInput = screen.getByLabelText('Enterprise Max Team Seats')

    // Reject fractional input
    fireEvent.change(depthInput, { target: { value: '3.5' } })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(
      await screen.findByText('Max agent depth must be between 1 and 5')
    ).toBeVisible()
    expect(putSpy).not.toHaveBeenCalled()

    // Make valid unsaved edits on depth and minPayout while seats stays clean
    fireEvent.change(depthInput, { target: { value: '4' } })
    fireEvent.change(minPayoutInput, { target: { value: '8000000' } })

    // Simulate background refetch updating untouched enterprise_max_seats to 30
    updateServerDefaults({ enterprise_max_seats: 30 })

    // Clean field syncs while dirty user edits stay intact
    await waitFor(() => expect(seatsInput).toHaveValue(30))
    expect(depthInput).toHaveValue(4)
    expect(minPayoutInput).toHaveValue(8000000)
  })

  it('rejects registration bonus values exceeding Number.MAX_SAFE_INTEGER and falls back in preview', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, message: '' } })

    await renderSettings(true)

    const bonusL1Input = await screen.findByLabelText('Level 1 Quota')
    fireEvent.change(bonusL1Input, {
      target: { value: '10000000000000000' },
    })

    // Preview caption for L1 falls back instead of formatting unsafe float
    const bonusL1Container = bonusL1Input.parentElement
    expect(bonusL1Container).not.toBeNull()
    expect(bonusL1Container?.textContent).toContain('Fallback / 0')

    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(
      await screen.findByText(
        'Registration bonus for L1 must be a non-negative integer'
      )
    ).toBeVisible()
    expect(putSpy).not.toHaveBeenCalled()
  })
})
