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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { AffiliateRewardsCard } from '../components/affiliate-rewards-card'
import { BillingHistoryDialog } from '../components/dialogs/billing-history-dialog'
import { RechargeFormCard } from '../components/recharge-form-card'
import { SubscriptionPlansCard } from '../components/subscription-plans-card'
import { WalletStatsCard } from '../components/wallet-stats-card'
import type { TopupInfo, UserWalletData } from '../types'

const topupInfo: TopupInfo = {
  enable_online_topup: true,
  enable_stripe_topup: false,
  pay_methods: [{ name: 'Alipay', type: 'alipay' }],
  min_topup: 1,
  stripe_min_topup: 1,
  amount_options: [10, 20],
  discount: {},
}

const walletUser: UserWalletData = {
  id: 1,
  username: 'alice',
  quota: 500000,
  used_quota: 0,
  request_count: 0,
  aff_quota: 100000,
  aff_history_quota: 250000,
  aff_count: 3,
  group: 'default',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('wallet clean UI', () => {
  it('links recharge and redemption cards to wallet docs without verbose subtitles', () => {
    render(
      <RechargeFormCard
        topupInfo={topupInfo}
        presetAmounts={[{ value: 10 }, { value: 20 }]}
        selectedPreset={10}
        onSelectPreset={vi.fn()}
        topupAmount={10}
        onTopupAmountChange={vi.fn()}
        paymentAmount={10}
        calculating={false}
        onPaymentMethodSelect={vi.fn()}
        paymentLoading={null}
        redemptionCode=''
        onRedemptionCodeChange={vi.fn()}
        onRedeem={vi.fn()}
        redeeming={false}
      />
    )

    const links = screen.getAllByRole('link', { name: 'View documentation' })
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/docs#wallet')
    }
    expect(
      screen.queryByText('Choose an amount and payment method')
    ).not.toBeInTheDocument()
  })

  it('links referral program card to wallet docs without verbose explanation copy', () => {
    render(
      <AffiliateRewardsCard
        user={walletUser}
        affiliateLink='https://example.com/invite/abc'
        onTransfer={vi.fn()}
      />
    )

    const link = screen.getByRole('link', { name: 'View documentation' })
    expect(link).toHaveAttribute('href', '/docs#wallet')
    expect(screen.queryByText(/commission/i)).not.toBeInTheDocument()
  })

  it('tucks billing record secondary metadata behind Details collapsible', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [
            {
              id: 10,
              user_id: 1,
              amount: 10,
              money: 10,
              trade_no: 'ORD-2026-001',
              payment_method: 'alipay',
              create_time: 1700000000,
              status: 'success',
            },
          ],
          total: 1,
          page: 1,
          page_size: 10,
        },
      },
    })

    const user = userEvent.setup()
    render(<BillingHistoryDialog open onOpenChange={vi.fn()} />)

    const dialog = await screen.findByRole('dialog', {
      name: 'Billing History',
    })
    expect(within(dialog).getByText('ORD-2026-001')).toBeVisible()
    expect(within(dialog).queryByText('Payment Method')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Created')).not.toBeInTheDocument()
    expect(
      within(dialog).queryByText(
        'View your topup transaction records and payment history'
      )
    ).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Details' }))
    expect(await within(dialog).findByText('Payment Method')).toBeVisible()
    expect(within(dialog).getByText('Created')).toBeVisible()
  })

  it('tucks expired subscriptions behind collapsible and shows wallet docs links', async () => {
    const now = Math.floor(Date.now() / 1000)
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/subscription/plans') {
        return {
          data: {
            success: true,
            data: [
              {
                plan: {
                  id: 1,
                  title: 'Starter Plan',
                  price_amount: 10,
                  currency: 'USD',
                  duration_unit: 'month',
                  duration_value: 1,
                  quota_reset_period: 'monthly',
                  enabled: true,
                  sort_order: 1,
                  allow_balance_pay: true,
                  allow_wallet_overflow: true,
                  max_purchase_per_user: 0,
                  total_amount: 500000,
                },
              },
            ],
          },
        }
      }
      if (url === '/api/subscription/self') {
        return {
          data: {
            success: true,
            data: {
              billing_preference: 'subscription_first',
              subscriptions: [
                {
                  subscription: {
                    id: 101,
                    user_id: 1,
                    plan_id: 1,
                    status: 'active',
                    start_time: now - 3600,
                    end_time: now + 86400,
                    amount_total: 500000,
                    amount_used: 100000,
                  },
                },
              ],
              all_subscriptions: [
                {
                  subscription: {
                    id: 101,
                    user_id: 1,
                    plan_id: 1,
                    status: 'active',
                    start_time: now - 3600,
                    end_time: now + 86400,
                    amount_total: 500000,
                    amount_used: 100000,
                  },
                },
                {
                  subscription: {
                    id: 99,
                    user_id: 1,
                    plan_id: 1,
                    status: 'expired',
                    start_time: now - 172800,
                    end_time: now - 86400,
                    amount_total: 500000,
                    amount_used: 500000,
                  },
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const user = userEvent.setup()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <SubscriptionPlansCard topupInfo={topupInfo} userQuota={500000} />
      </QueryClientProvider>
    )

    expect(await screen.findByText(/Subscription #101/)).toBeVisible()
    expect(screen.queryByText(/Subscription #99/)).not.toBeInTheDocument()
    expect(
      screen.queryByText('Subscribe to a plan for model access')
    ).not.toBeInTheDocument()

    const docLinks = screen.getAllByRole('link', { name: 'View documentation' })
    expect(docLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of docLinks) {
      expect(link).toHaveAttribute('href', '/docs#wallet')
    }

    await user.click(screen.getByRole('button', { name: /Expired \(1\)/ }))
    expect(await screen.findByText(/Subscription #99/)).toBeVisible()
  })

  it('renders Lyber 3-column WalletStatsCard KPI strip', () => {
    render(<WalletStatsCard user={walletUser} loading={false} />)

    expect(screen.getByText('[01]')).toBeVisible()
    expect(screen.getByText('Current Balance')).toBeVisible()
    expect(screen.getByText('[02]')).toBeVisible()
    expect(screen.getByText('Historical Consumption')).toBeVisible()
    expect(screen.getByText('[03]')).toBeVisible()
    expect(screen.getByText('Total Requests')).toBeVisible()
  })
})
