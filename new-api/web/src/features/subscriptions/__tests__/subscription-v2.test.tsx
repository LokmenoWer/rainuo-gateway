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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { SubscriptionPurchaseDialog } from '../components/dialogs/subscription-purchase-dialog'
import { WindowProgressList } from '../components/window-progress-list'
import { formValuesToPlanPayload, planToFormValues } from '../lib/plan-form'
import type { PlanRecord, SubscriptionPlan } from '../types'

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

const clients: QueryClient[] = []

function buildPlanRecord(
  overrides: Partial<SubscriptionPlan> = {}
): PlanRecord {
  return {
    plan: {
      id: 10,
      title: 'Pro Multi-Window',
      subtitle: 'Scoped 5h + Weekly',
      price_amount: 20,
      currency: 'USD',
      duration_unit: 'month',
      duration_value: 1,
      custom_seconds: 0,
      quota_reset_period: 'never',
      quota_reset_custom_seconds: 0,
      enabled: true,
      sort_order: 1,
      allow_balance_pay: true,
      allow_wallet_overflow: false,
      max_purchase_per_user: 0,
      total_amount: 50_000_000,
      required_plan_id: 0,
      plan_group_key: 'coding',
      tier_level: 2,
      scope_type: 'route_groups',
      route_groups: ['claude-pool', 'gpt-pool'],
      allowed_models: ['claude-sonnet-4', 'gpt-5'],
      quota_windows: [
        {
          key: 'rolling_5h',
          label: '5h Burst',
          window_type: 'rolling_5h',
          reset_mode: 'from_first_use',
          duration_seconds: 18000,
          quota_limit: 5_000_000,
        },
      ],
      renewal_mode: 'extend',
      max_active_per_user: 1,
      exhausted_policy: 'block',
      billing_ratio_override: 0,
      ...overrides,
    },
  }
}

beforeEach(() => {
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

afterEach(() => {
  vi.restoreAllMocks()
  clients.splice(0).forEach((c) => c.clear())
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

describe('Subscription v2 components and form helpers', () => {
  it('round-trips v2 plan form fields including 0 billing ratio override and multi-window limits', () => {
    const { plan } = buildPlanRecord()
    const formValues = planToFormValues(plan)
    expect(formValues.scope_type).toBe('route_groups')
    expect(formValues.route_groups).toEqual(['claude-pool', 'gpt-pool'])
    expect(formValues.allowed_models).toEqual(['claude-sonnet-4', 'gpt-5'])
    expect(formValues.exhausted_policy).toBe('block')
    expect(formValues.billing_ratio_override).toBe('0')
    expect(formValues.quota_windows).toHaveLength(1)
    expect(formValues.quota_windows[0]?.quota_limit_dollars).toBe(10)

    const payload = formValuesToPlanPayload(formValues)
    expect(payload.plan.scope_type).toBe('route_groups')
    expect(payload.plan.route_groups).toEqual(['claude-pool', 'gpt-pool'])
    expect(payload.plan.allowed_models).toEqual(['claude-sonnet-4', 'gpt-5'])
    expect(payload.plan.exhausted_policy).toBe('block')
    expect(payload.plan.allow_wallet_overflow).toBe(false)
    expect(payload.plan.billing_ratio_override).toBe(0)
    expect(payload.plan.quota_windows?.[0]?.quota_limit).toBe(5_000_000)
  })

  it('renders WindowProgressList route scope, models, policy badge, and window countdown state', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WindowProgressList
            amountTotal={50_000_000}
            amountUsed={10_000_000}
            scopeType='route_groups'
            routeGroups={['claude-pool']}
            allowedModels={['claude-sonnet-4']}
            exhaustedPolicy='block'
            windows={[
              {
                window_key: 'rolling_5h',
                label: '5h Burst',
                window_type: 'rolling_5h',
                reset_mode: 'from_first_use',
                duration_seconds: 18000,
                quota_limit: 5_000_000,
                quota_used: 2_500_000,
                window_start_at: 0,
                window_reset_at: 0,
              },
            ]}
          />
        </TooltipProvider>
      </I18nextProvider>
    )

    expect(screen.getByText('claude-pool')).toBeInTheDocument()
    expect(screen.getByText('claude-sonnet-4')).toBeInTheDocument()
    expect(screen.getByText('Hard Limit')).toBeInTheDocument()
    expect(screen.getByText('5h Burst')).toBeInTheDocument()
    expect(screen.getByText(/Starts on first use/)).toBeInTheDocument()
  })

  it('previews renew and submits checkout/balance with action_type and target_subscription_id', async () => {
    const user = userEvent.setup()
    const planRecord = buildPlanRecord()
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/subscription/checkout/preview') {
        return {
          data: {
            success: true,
            data: {
              action_type: 'renew',
              target_plan_id: 10,
              target_plan_title: 'Pro Multi-Window',
              target_price: 20,
              target_subscription_id: 88,
              credit_amount: 0,
              payable_amount: 20,
              balance_quota: 10_000_000,
              new_end_time: 1_900_000_000,
              scope_type: 'route_groups',
              route_groups: ['claude-pool'],
              allowed_models: ['claude-sonnet-4'],
              quota_windows: [],
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <SubscriptionPurchaseDialog
            open
            onOpenChange={vi.fn()}
            plan={planRecord}
            initialActionType='renew'
            initialTargetSubscriptionId={88}
            userQuota={50_000_000}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(await screen.findByText('Renew Subscription')).toBeInTheDocument()
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/subscription/checkout/preview', {
        plan_id: 10,
        action_type: 'renew',
        target_subscription_id: 88,
      })
    )
    expect(screen.getByText('claude-pool')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Pay with Balance' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/subscription/checkout/balance', {
        plan_id: 10,
        action_type: 'renew',
        target_subscription_id: 88,
      })
    )
  })

  it('disables purchase when checkout preview rejects the plan', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: false, message: 'Active subscription limit reached' },
    })
    const client = new QueryClient()
    clients.push(client)

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <SubscriptionPurchaseDialog
            open
            onOpenChange={vi.fn()}
            plan={buildPlanRecord()}
            userQuota={50_000_000}
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(
      screen.getByRole('button', { name: 'Pay with Balance' })
    ).toBeDisabled()
    expect(
      await screen.findByText('Active subscription limit reached')
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Pay with Balance' })
    ).toBeDisabled()
    expect(post).toHaveBeenCalledTimes(1)
  })
})
