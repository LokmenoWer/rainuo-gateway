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
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, AxiosHeaders } from 'axios'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { exportAdminStatementCSV } from '../api'
import { AgentsConsole, type AgentsConsoleTab } from '../index'
import {
  AFFILIATE_SOURCE_TYPE,
  AGENT_STATUS,
  AGENT_TYPE,
  ALLOCATION_SOURCE_POOL,
  ALLOCATION_STATUS,
  APPLICATION_STATUS,
  COMMISSION_STATUS,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  INVOICE_STATUS,
  INVOICE_TYPE,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
} from '../types'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
  initAsync: false,
})

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

function renderConsole(initialTab: AgentsConsoleTab = 'overview') {
  return render(
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>
        <QueryClientProvider client={client}>
          <AgentsConsole initialTab={initialTab} />
        </QueryClientProvider>
      </TooltipProvider>
    </I18nextProvider>
  )
}

function mockAdminGetEndpoints() {
  return vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/affiliate/admin/overview') {
      return {
        data: {
          success: true,
          data: {
            total_agents: 12,
            active_agents: 9,
            personal_agents: 8,
            enterprise_agents: 4,
            agents_by_tier: { '1': 4, '2': 5, '3': 3 },
            total_invited_users: 140,
            total_active_codes: 27,
            total_settled_quota: 5000000,
            total_pending_liability: 1000000,
            total_reversed_quota: 500000,
            pending_applications: 3,
            pending_payouts_count: 2,
            pending_payouts_quota: 1500000,
            total_paid_payout_quota: 4000000,
            total_allocated_quota: 2000000,
            leaderboard: [
              {
                user_id: 10,
                username: 'top_agent',
                display_name: 'Top Agent',
                agent_type: AGENT_TYPE.ENTERPRISE,
                company_name: 'Acme Cloud Corp',
                tier: 1,
                status: AGENT_STATUS.ACTIVE,
                total_sub_agents: 3,
                total_team_users: 45,
                total_commission_quota: 2500000,
              },
            ],
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/agents')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 1,
                user_id: 10,
                username: 'top_agent',
                display_name: 'Top Agent',
                user_status: 1,
                agent_type: AGENT_TYPE.PERSONAL,
                status: AGENT_STATUS.ACTIVE,
                tier: 1,
                parent_agent_id: 0,
                parent_agent_name: '',
                max_sub_agent_depth: -1,
                effective_max_sub_tier: 3,
                can_create_sub_agent: true,
                commission_rates: { 1: 0.12, 2: 0.05 },
                commission_rates_json: '{"1":0.12,"2":0.05}',
                default_invitee_group: 'vip',
                total_sub_agents: 3,
                total_team_users: 45,
                total_commission_quota: 2500000,
                remark: 'Regional partner',
                company_name: '',
                tax_id: '',
                contact_name: '',
                contact_phone: '',
                contact_email: '',
                contract_code: '',
                contract_expires_at: 0,
                brand_name: '',
                brand_logo_url: '',
                brand_welcome_text: '',
                brand_support_contact: '',
                settlement_bank_name: '',
                settlement_bank_branch: '',
                settlement_bank_account: '',
                settlement_account_name: '',
                default_invoice_type: INVOICE_TYPE.NONE,
                max_invite_codes: 0,
                effective_max_codes: 20,
                max_team_seats: 0,
                effective_max_seats: 0,
                can_allocate_quota: false,
                allocation_single_cap: 0,
                effective_allocation_single_cap: 0,
                allocation_daily_cap: 0,
                effective_allocation_daily_cap: 0,
                created_at: 1762900000,
                updated_at: 1762900100,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/applications')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 501,
                user_id: 10,
                username: 'top_agent',
                display_name: 'Top Agent',
                apply_type: AGENT_TYPE.ENTERPRISE,
                is_upgrade: true,
                status: APPLICATION_STATUS.PENDING,
                company_name: 'Acme Cloud Corp',
                tax_id: '91310000MA1K88888X',
                contact_name: 'Alice Chen',
                contact_phone: '+86-13800001111',
                contact_email: 'alice@acme.test',
                business_scope: 'Enterprise AI API resale',
                expected_monthly_volume: '$50k/mo',
                brand_name: 'Acme AI',
                brand_logo_url: 'https://cdn.acme.test/logo.png',
                brand_welcome_text: 'Welcome to Acme AI',
                brand_support_contact: 'support@acme.test',
                settlement_bank_name: 'China Merchants Bank',
                settlement_bank_branch: 'Shanghai Branch',
                settlement_bank_account: '6225880011223344',
                settlement_account_name: 'Acme Cloud Corp',
                invoice_type: INVOICE_TYPE.VAT_SPECIAL,
                remark: 'Upgrading to enterprise partner',
                reviewed_by: 0,
                reviewed_at: 0,
                review_note: '',
                created_at: 1762900000,
                updated_at: 1762900000,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/payouts')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 301,
                payout_no: 'PO20261126ABCD1234',
                user_id: 10,
                username: 'top_agent',
                company_name: 'Acme Cloud Corp',
                submitted_by_user_id: 12,
                submitted_by_username: 'finance_op',
                agent_type: AGENT_TYPE.ENTERPRISE,
                quota_amount: 5000000,
                fee_quota: 0,
                cash_amount: 10,
                currency: 'USD',
                payout_method: PAYOUT_METHOD.CORPORATE_BANK,
                account_name: 'Acme Cloud Corp',
                account_no: '6225880011223344',
                bank_name: 'China Merchants Bank',
                bank_branch: 'Shanghai Branch',
                invoice_type: INVOICE_TYPE.VAT_SPECIAL,
                invoice_title: 'Acme Cloud Corp',
                invoice_tax_id: '91310000MA1K88888X',
                invoice_status: INVOICE_STATUS.PENDING,
                invoice_no: '',
                status: PAYOUT_STATUS.PENDING,
                user_remark: 'November settlement',
                review_note: '',
                payment_reference: '',
                reviewed_by: 0,
                reviewed_at: 0,
                paid_by: 0,
                paid_at: 0,
                created_at: 1762900000,
                updated_at: 1762900000,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
            total_escrowed_quota: 5000000,
            total_paid_quota: 10000000,
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/allocations')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 701,
                allocation_no: 'AL20261126XYZ98765',
                agent_user_id: 10,
                agent_username: 'top_agent',
                company_name: 'Acme Cloud Corp',
                operator_user_id: 15,
                operator_username: 'mgr_user',
                target_user_id: 22,
                target_username: 'sub_member',
                source_pool: ALLOCATION_SOURCE_POOL.WALLET,
                quota_amount: 1000000,
                idempotency_key: 'idem-alloc-001',
                status: ALLOCATION_STATUS.COMPLETED,
                remark: 'Monthly customer top-up',
                created_at: 1762900000,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/statements/export')) {
      return {
        data: new Blob(['\uFEFFHeader\nRow1\n'], {
          type: 'text/csv;charset=utf-8',
        }),
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition':
            'attachment; filename="affiliate-export-20261126.csv"',
        },
      }
    }
    if (url === '/api/affiliate/admin/users/10/lineage') {
      return {
        data: {
          success: true,
          data: {
            user: {
              user_id: 10,
              username: 'top_agent',
              display_name: 'Top Agent',
              status: 1,
              depth: 0,
              is_agent: true,
              agent_type: AGENT_TYPE.ENTERPRISE,
              company_name: 'Acme Cloud Corp',
              agent_tier: 1,
              agent_status: AGENT_STATUS.ACTIVE,
              aff_count: 15,
              team_user_count: 45,
            },
            ancestors: [
              {
                user_id: 2,
                username: 'root_inviter',
                display_name: 'Root Inviter',
                status: 1,
                depth: 1,
                is_agent: true,
                agent_type: AGENT_TYPE.PERSONAL,
                agent_tier: 1,
                agent_status: AGENT_STATUS.ACTIVE,
                aff_count: 50,
                team_user_count: 120,
              },
            ],
            direct_children: [
              {
                user_id: 22,
                username: 'sub_member',
                display_name: 'Sub Member',
                status: 1,
                depth: 1,
                inviter_id: 10,
                is_agent: true,
                agent_type: AGENT_TYPE.PERSONAL,
                agent_tier: 2,
                agent_status: AGENT_STATUS.ACTIVE,
                can_create_sub_agent: false,
                direct_invite_count: 4,
                team_user_count: 4,
                sub_agent_count: 0,
                commission_contributed: 500000,
                has_children: true,
                created_at: 1762900000,
              },
            ],
            level_counts: { '1': 15, '2': 30 },
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/codes')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 77,
                code: 'AGNT2026',
                owner_user_id: 10,
                owner_username: 'top_agent',
                owner_display_name: 'Top Agent',
                operator_user_id: 30,
                operator_username: 'sales_rep',
                code_type: INVITE_CODE_TYPE.SUB_AGENT,
                label: 'Q4 Recruit',
                status: INVITE_CODE_STATUS.ENABLED,
                max_uses: 10,
                used_count: 3,
                expires_at: 0,
                grant_agent_tier: 2,
                grant_commission_rates: { 1: 0.08 },
                grant_can_create_sub_agent: true,
                invitee_group: 'vip',
                extra_invitee_quota: 0,
                created_at: 1762900000,
                updated_at: 1762900000,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
          },
        },
      }
    }
    if (url.startsWith('/api/affiliate/admin/commissions')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 901,
                event_key: 'topup:order_abc:10',
                beneficiary_user_id: 10,
                beneficiary_username: 'top_agent',
                source_user_id: 22,
                source_username: 'sub_member',
                source_type: AFFILIATE_SOURCE_TYPE.TOPUP,
                source_ref: 'order_abc',
                invite_code_id: 77,
                level: 1,
                base_quota: 5000000,
                rate: 0.1,
                commission_quota: 500000,
                status: COMMISSION_STATUS.SETTLED,
                remark: '',
                created_at: 1762900000,
                settled_at: 1762900010,
              },
            ],
            page: 1,
            page_size: 20,
            total: 1,
            total_settled_quota: 500000,
            total_reversed_quota: 0,
          },
        },
      }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default', 'vip'] } }
    }
    return { data: { success: true, data: {} } }
  })
}

describe('AgentsConsole admin flows', () => {
  it('renders enriched dual-mode overview KPIs, enterprise leaderboard badge, and user lineage drawer', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: null } })

    renderConsole('overview')

    expect(await screen.findByText('top_agent')).toBeVisible()
    expect(screen.getByText('Acme Cloud Corp')).toBeVisible()
    expect(screen.getByText('Personal: 8')).toBeVisible()
    expect(screen.getByText('Enterprise: 4')).toBeVisible()
    expect(screen.getByText('140')).toBeVisible()
    expect(screen.getByText('27 active invite codes')).toBeVisible()
    expect(screen.getByText('(2 requests)')).toBeVisible()

    // Open lineage drawer from leaderboard row
    const leaderboardRow = screen.getByRole('row', { name: /top_agent/ })
    expect(within(leaderboardRow).getByText('Enterprise')).toBeVisible()
    await user.click(
      within(leaderboardRow).getByRole('button', { name: 'Lineage' })
    )
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('User Lineage & Org Tree')).toBeVisible()
    expect(await within(drawer).findByText('root_inviter')).toBeVisible()
    expect(within(drawer).getByText('sub_member')).toBeVisible()

    // Rebind inviter
    fireEvent.change(within(drawer).getByLabelText('New Inviter User ID'), {
      target: { value: '5' },
    })
    await user.click(
      within(drawer).getByRole('button', { name: 'Rebind Inviter' })
    )
    const confirmBtn = await screen.findByRole('button', {
      name: 'Confirm Rebind',
    })
    await user.click(confirmBtn)

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/users/10/inviter',
        { inviter_id: 5 }
      )
    )
  })

  it('authorizes a new agent and rejects custom rates summing over 50%', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 2,
          user_id: 55,
          agent_type: AGENT_TYPE.PERSONAL,
          tier: 1,
          status: AGENT_STATUS.ACTIVE,
        },
      },
    })

    renderConsole('agents')
    expect(await screen.findByText('Regional partner')).toBeVisible()

    const authorizeButtons = screen.getAllByRole('button', {
      name: 'Authorize Agent',
    })
    await user.click(authorizeButtons[0])

    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('User ID'), {
      target: { value: '55' },
    })

    await user.click(
      within(dialog).getByRole('switch', {
        name: 'Custom Commission Rates Override',
      })
    )
    fireEvent.change(within(dialog).getByLabelText('L1 (%)'), {
      target: { value: '35' },
    })
    fireEvent.change(within(dialog).getByLabelText('L2 (%)'), {
      target: { value: '20' },
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Authorize Agent' })
    )

    expect(
      await within(dialog).findByText(
        'Total commission rate cannot exceed 50%'
      )
    ).toBeVisible()
    expect(postSpy).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText('L2 (%)'), {
      target: { value: '10' },
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Authorize Agent' })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/agents',
        expect.objectContaining({
          user_id: 55,
          agent_type: AGENT_TYPE.PERSONAL,
          commission_rates: { 1: 0.35, 2: 0.1 },
        })
      )
    )
  })

  it('omits unchanged tier when re-parenting an agent in edit mode', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 1,
          user_id: 10,
          agent_type: AGENT_TYPE.PERSONAL,
          tier: 2,
          parent_agent_id: 2,
          status: AGENT_STATUS.ACTIVE,
        },
      },
    })

    renderConsole('agents')
    expect(await screen.findByText('Regional partner')).toBeVisible()

    const row = screen.getByRole('row', { name: /top_agent/ })
    await user.click(within(row).getByRole('button', { name: 'Edit' }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Parent Agent User ID'), {
      target: { value: '2' },
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Save Changes' })
    )

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/agents/10',
        expect.objectContaining({ parent_agent_id: 2 })
      )
    )
    const sentPayload = putSpy.mock.calls[0]?.[1] as Record<string, unknown>
    expect(sentPayload).not.toHaveProperty('tier')
  })

  it('converts a Personal agent to Enterprise with KYB & cap overrides in AgentMutateDialog', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 1,
          user_id: 10,
          agent_type: AGENT_TYPE.ENTERPRISE,
          tier: 1,
          status: AGENT_STATUS.ACTIVE,
        },
      },
    })

    renderConsole('agents')
    expect(await screen.findByText('Regional partner')).toBeVisible()

    const row = screen.getByRole('row', { name: /top_agent/ })
    await user.click(within(row).getByRole('button', { name: 'Edit' }))

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('combobox', { name: 'Agent Mode' }))
    await user.click(
      await screen.findByRole('option', { name: 'Enterprise Partner' })
    )

    expect(
      await within(dialog).findByText(/Upgrading this Personal agent to Enterprise/i)
    ).toBeVisible()

    fireEvent.change(within(dialog).getByLabelText('Company Name'), {
      target: { value: 'Acme Cloud Corp' },
    })
    fireEvent.change(within(dialog).getByLabelText('Tax ID / Credit Code'), {
      target: { value: '91310000MA1K88888X' },
    })
    fireEvent.change(
      within(dialog).getByLabelText('Max Team Seats (0 = Inherit)'),
      { target: { value: '25' } }
    )
    await user.click(
      within(dialog).getByRole('switch', {
        name: 'Allow Downline Quota Allocation',
      })
    )
    await user.click(
      within(dialog).getByRole('button', { name: 'Save Changes' })
    )

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/agents/10',
        expect.objectContaining({
          agent_type: AGENT_TYPE.ENTERPRISE,
          company_name: 'Acme Cloud Corp',
          tax_id: '91310000MA1K88888X',
          max_team_seats: 25,
          can_allocate_quota: true,
        })
      )
    )
  })

  it('reviews KYB details, approves an enterprise upgrade application, and supports rejection', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          application: { id: 501, is_upgrade: true, status: 'approved' },
          agent: { user_id: 10, agent_type: AGENT_TYPE.ENTERPRISE },
        },
      },
    })

    renderConsole('applications')
    expect(await screen.findByText('Acme Cloud Corp')).toBeVisible()
    expect(screen.getByText('91310000MA1K88888X')).toBeVisible()
    expect(screen.getByText('Upgrade')).toBeVisible()

    // Inspect KYB drawer
    await user.click(screen.getByRole('button', { name: 'Inspect' }))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('China Merchants Bank')).toBeVisible()
    expect(within(drawer).getByText('Enterprise AI API resale')).toBeVisible()

    // Click Approve & Provision from drawer
    await user.click(
      within(drawer).getByRole('button', { name: 'Approve & Provision' })
    )
    const approveDialog = await screen.findByRole('dialog')
    fireEvent.change(within(approveDialog).getByLabelText('Contract Code'), {
      target: { value: 'ENT-2026-88' },
    })
    fireEvent.change(within(approveDialog).getByLabelText('Review Note'), {
      target: { value: 'KYB verified' },
    })
    await user.click(
      within(approveDialog).getByRole('button', { name: 'Confirm Approval' })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/applications/501/approve',
        expect.objectContaining({
          contract_code: 'ENT-2026-88',
          review_note: 'KYB verified',
          can_allocate_quota: true,
        })
      )
    )

    // Reject flow
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    const rejectDialog = await screen.findByRole('dialog')
    fireEvent.change(within(rejectDialog).getByLabelText('Rejection Reason'), {
      target: { value: 'Missing license scan' },
    })
    await user.click(
      within(rejectDialog).getByRole('button', { name: 'Confirm Rejection' })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/applications/501/reject',
        { review_note: 'Missing license scan' }
      )
    )
  })

  it('manages payouts: invoice update, mark paid, reject-refund, and CSV export', async () => {
    const user = userEvent.setup()
    const getSpy = mockAdminGetEndpoints()
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true, data: { id: 301 } } })
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: { id: 301 } } })
    const createObjUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock')
    const revokeObjUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    renderConsole('payouts')
    expect(await screen.findByText('PO20261126ABCD1234')).toBeVisible()
    expect(screen.getByText('USD 10.00')).toBeVisible()

    // Approve payout
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    const approveDialog = await screen.findByRole('dialog')
    fireEvent.change(within(approveDialog).getByLabelText('Review Note'), {
      target: { value: 'Verified ledger balance' },
    })
    await user.click(
      within(approveDialog).getByRole('button', { name: 'Approve Payout' })
    )
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/payouts/301/approve',
        expect.objectContaining({
          review_note: 'Verified ledger balance',
        })
      )
    )

    // Update invoice
    await user.click(screen.getByRole('button', { name: 'Invoice' }))
    const invDialog = await screen.findByRole('dialog')
    fireEvent.change(within(invDialog).getByLabelText('Invoice Number'), {
      target: { value: 'INV-2026-009' },
    })
    await user.click(
      within(invDialog).getByRole('button', { name: 'Save Invoice' })
    )
    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/payouts/301/invoice',
        {
          invoice_status: INVOICE_STATUS.PENDING,
          invoice_no: 'INV-2026-009',
        }
      )
    )

    // Mark Paid with payment reference + invoice confirmation
    await user.click(screen.getByRole('button', { name: 'Mark Paid' }))
    const payDialog = await screen.findByRole('dialog')
    fireEvent.change(within(payDialog).getByLabelText('Payment Reference'), {
      target: { value: 'WIRE-998877' },
    })
    await user.click(
      within(payDialog).getByRole('switch', {
        name: 'Confirm Corporate Invoice Received',
      })
    )
    await user.click(
      within(payDialog).getByRole('button', { name: 'Confirm Paid' })
    )
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/payouts/301/pay',
        expect.objectContaining({
          payment_reference: 'WIRE-998877',
          confirm_invoice_received: true,
        })
      )
    )

    // Reject payout (with atomic refund notice)
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    const rejectDialog = await screen.findByRole('dialog')
    expect(
      within(rejectDialog).getByText(/atomically refunded back to user #10/i)
    ).toBeVisible()
    fireEvent.change(within(rejectDialog).getByLabelText('Rejection Reason'), {
      target: { value: 'Account name mismatch' },
    })
    await user.click(
      within(rejectDialog).getByRole('button', { name: 'Reject & Refund' })
    )
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/payouts/301/reject',
        { review_note: 'Account name mismatch' }
      )
    )

    // Export CSV
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/statements/export?type=payouts',
        expect.objectContaining({ responseType: 'blob' })
      )
    )
    expect(createObjUrlSpy).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    expect(revokeObjUrlSpy).toHaveBeenCalled()
  })

  it('lists enterprise quota allocations audit ledger and exports CSV', async () => {
    const user = userEvent.setup()
    const getSpy = mockAdminGetEndpoints()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    renderConsole('allocations')
    expect(await screen.findByText('AL20261126XYZ98765')).toBeVisible()
    expect(screen.getByText('mgr_user')).toBeVisible()
    expect(screen.getByText('sub_member')).toBeVisible()
    expect(screen.getByText('Main Wallet')).toBeVisible()
    expect(screen.getByText('Monthly customer top-up')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/statements/export?type=allocations',
        expect.objectContaining({ responseType: 'blob' })
      )
    )
  })

  it('lists global invite codes with operator column and revokes an active code', async () => {
    const user = userEvent.setup()
    mockAdminGetEndpoints()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: null } })

    renderConsole('codes')
    expect(await screen.findByText('AGNT2026')).toBeVisible()
    expect(screen.getByText('sales_rep')).toBeVisible()
    expect(screen.getByText('3 / 10')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    const confirmBtn = await screen.findByRole('button', {
      name: 'Revoke Code',
    })
    await user.click(confirmBtn)

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith('/api/affiliate/admin/codes/77/revoke')
    )
  })

  it('lists platform commissions, exports CSV, and reverses a settled commission', async () => {
    const user = userEvent.setup()
    const getSpy = mockAdminGetEndpoints()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          commission_id: 901,
          beneficiary_user_id: 10,
          commission_quota: 500000,
          deducted_aff_quota: 200000,
          deducted_wallet_quota: 300000,
          unrecovered_quota: 0,
        },
      },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    renderConsole('commissions')
    expect(await screen.findByText('topup:order_abc:10')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/statements/export?type=commissions',
        expect.objectContaining({ responseType: 'blob' })
      )
    )

    await user.click(screen.getByRole('button', { name: 'Reverse' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reversal Reason'), {
      target: { value: 'Stripe chargeback' },
    })
    await user.click(
      within(dialog).getByRole('switch', {
        name: 'Deduct Shortfall from Main Wallet',
      })
    )
    await user.click(
      within(dialog).getByRole('button', { name: 'Confirm Reversal' })
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/commissions/901/reverse',
        {
          reason: 'Stripe chargeback',
          deduct_wallet_on_shortfall: true,
        }
      )
    )
  })

  it('decodes server error message from Blob payload when CSV export returns non-2xx AxiosError', async () => {
    const errorBlob = new Blob(
      [
        JSON.stringify({
          success: false,
          message: 'Export rate limit exceeded',
        }),
      ],
      { type: 'application/json' }
    )
    const axiosErr = new AxiosError(
      'Request failed with status code 429',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        data: errorBlob,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new AxiosHeaders({ 'content-type': 'application/json' }),
        config: { headers: new AxiosHeaders() },
      }
    )
    vi.spyOn(api, 'get').mockRejectedValueOnce(axiosErr)

    await expect(
      exportAdminStatementCSV({ type: 'payouts' })
    ).rejects.toThrow('Export rate limit exceeded')
  })

  it('gates application brand logo rendering on HTTPS URL and handles image load error', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/affiliate/admin/applications')) {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: 502,
                  user_id: 11,
                  username: 'insecure_corp',
                  display_name: 'Insecure Corp',
                  apply_type: AGENT_TYPE.ENTERPRISE,
                  is_upgrade: false,
                  status: APPLICATION_STATUS.PENDING,
                  company_name: 'Insecure Corp LLC',
                  tax_id: '91310000MA1K99999X',
                  contact_name: 'Bob',
                  contact_phone: '13800000000',
                  contact_email: 'bob@insecure.test',
                  business_scope: 'Resale',
                  expected_monthly_volume: '$10k/mo',
                  brand_name: 'InsecureBrand',
                  brand_logo_url: 'http://insecure.test/logo.png',
                  brand_welcome_text: '',
                  brand_support_contact: '',
                  settlement_bank_name: '',
                  settlement_bank_branch: '',
                  settlement_bank_account: '',
                  settlement_account_name: '',
                  invoice_type: INVOICE_TYPE.NONE,
                  remark: '',
                  reviewed_by: 0,
                  reviewed_at: 0,
                  review_note: '',
                  created_at: 1762900000,
                  updated_at: 1762900000,
                },
                {
                  id: 503,
                  user_id: 12,
                  username: 'broken_logo_corp',
                  display_name: 'Broken Logo Corp',
                  apply_type: AGENT_TYPE.ENTERPRISE,
                  is_upgrade: false,
                  status: APPLICATION_STATUS.PENDING,
                  company_name: 'Broken Logo Corp',
                  tax_id: '91310000MA1K77777X',
                  contact_name: 'Carol',
                  contact_phone: '13800000001',
                  contact_email: 'carol@broken.test',
                  business_scope: 'Resale',
                  expected_monthly_volume: '$20k/mo',
                  brand_name: 'BrokenBrand',
                  brand_logo_url: 'https://cdn.broken.test/missing.png',
                  brand_welcome_text: '',
                  brand_support_contact: '',
                  settlement_bank_name: '',
                  settlement_bank_branch: '',
                  settlement_bank_account: '',
                  settlement_account_name: '',
                  invoice_type: INVOICE_TYPE.NONE,
                  remark: '',
                  reviewed_by: 0,
                  reviewed_at: 0,
                  review_note: '',
                  created_at: 1762900000,
                  updated_at: 1762900000,
                },
              ],
              page: 1,
              page_size: 20,
              total: 2,
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    renderConsole('applications')
    expect(await screen.findByText('Insecure Corp LLC')).toBeVisible()

    // Non-HTTPS URL must NOT render <img>
    const insecureRow = screen.getByRole('row', { name: /Insecure Corp LLC/ })
    await user.click(within(insecureRow).getByRole('button', { name: 'Inspect' }))
    const drawer1 = await screen.findByRole('dialog')
    expect(within(drawer1).getByText('http://insecure.test/logo.png')).toBeVisible()
    expect(within(drawer1).queryByRole('img')).toBeNull()
    await user.keyboard('{Escape}')

    // Valid HTTPS URL renders <img> and falls back cleanly on load error
    const brokenRow = screen.getByRole('row', { name: /Broken Logo Corp/ })
    await user.click(within(brokenRow).getByRole('button', { name: 'Inspect' }))
    const drawer2 = await screen.findByRole('dialog')
    const logoImg = within(drawer2).getByRole('img', { name: 'BrokenBrand' })
    expect(logoImg).toHaveAttribute('src', 'https://cdn.broken.test/missing.png')
    fireEvent.error(logoImg)
    expect(within(drawer2).queryByRole('img')).toBeNull()
    expect(
      within(drawer2).getByText('https://cdn.broken.test/missing.png')
    ).toBeVisible()
  })

  it('skips hidden Enterprise field validation and omits Enterprise pointer fields when downgrading to Personal', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/affiliate/admin/agents')) {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: 2,
                  user_id: 20,
                  username: 'ent_partner',
                  display_name: 'Ent Partner',
                  user_status: 1,
                  agent_type: AGENT_TYPE.ENTERPRISE,
                  status: AGENT_STATUS.ACTIVE,
                  tier: 1,
                  parent_agent_id: 0,
                  parent_agent_name: '',
                  max_sub_agent_depth: -1,
                  effective_max_sub_tier: 3,
                  can_create_sub_agent: true,
                  commission_rates: {},
                  commission_rates_json: '',
                  default_invitee_group: '',
                  total_sub_agents: 0,
                  total_team_users: 5,
                  total_commission_quota: 0,
                  remark: 'Enterprise partner',
                  company_name: 'Legacy Ent Ltd',
                  tax_id: '91310000MA1K00001X',
                  contact_name: 'Dana',
                  contact_phone: '13900000000',
                  contact_email: 'dana@legacy.test',
                  contract_code: 'ENT-2026-01',
                  contract_expires_at: 0,
                  brand_name: 'LegacyBrand',
                  brand_logo_url: 'https://cdn.legacy.test/logo.png',
                  brand_welcome_text: 'Welcome',
                  brand_support_contact: 'help@legacy.test',
                  settlement_bank_name: 'CMB',
                  settlement_bank_branch: 'HQ',
                  settlement_bank_account: '6225000011112222',
                  settlement_account_name: 'Legacy Ent Ltd',
                  default_invoice_type: INVOICE_TYPE.VAT_SPECIAL,
                  max_invite_codes: 50,
                  effective_max_codes: 50,
                  max_team_seats: 20,
                  effective_max_seats: 20,
                  can_allocate_quota: true,
                  allocation_single_cap: 1000000,
                  effective_allocation_single_cap: 1000000,
                  allocation_daily_cap: 5000000,
                  effective_allocation_daily_cap: 5000000,
                  created_at: 1762900000,
                  updated_at: 1762900100,
                },
              ],
              page: 1,
              page_size: 20,
              total: 1,
            },
          },
        }
      }
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default', 'vip'] } }
      }
      return { data: { success: true, data: {} } }
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 2,
          user_id: 20,
          agent_type: AGENT_TYPE.PERSONAL,
          tier: 1,
          status: AGENT_STATUS.ACTIVE,
        },
      },
    })

    renderConsole('agents')
    expect(await screen.findByText('ent_partner')).toBeVisible()

    const row = screen.getByRole('row', { name: /ent_partner/ })
    await user.click(within(row).getByRole('button', { name: 'Edit' }))

    const dialog = await screen.findByRole('dialog')
    // Dirty Enterprise-only fields with invalid values before switching to Personal
    fireEvent.change(within(dialog).getByLabelText('Brand Logo URL (HTTPS)'), {
      target: { value: 'http://not-https.test/logo.png' },
    })
    fireEvent.change(
      within(dialog).getByLabelText('Max Team Seats (0 = Inherit)'),
      { target: { value: '9999' } }
    )

    // Switch Agent Mode to Personal Agent
    await user.click(within(dialog).getByRole('combobox', { name: 'Agent Mode' }))
    await user.click(
      await screen.findByRole('option', { name: 'Personal Agent' })
    )

    await user.click(
      within(dialog).getByRole('button', { name: 'Save Changes' })
    )

    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/admin/agents/20',
        expect.objectContaining({
          agent_type: AGENT_TYPE.PERSONAL,
          can_allocate_quota: false,
          max_invite_codes: 50,
          contact_name: 'Dana',
        })
      )
    )
    const sentPayload = putSpy.mock.calls[0]?.[1] as Record<string, unknown>
    expect(sentPayload).not.toHaveProperty('company_name')
    expect(sentPayload).not.toHaveProperty('tax_id')
    expect(sentPayload).not.toHaveProperty('brand_logo_url')
    expect(sentPayload).not.toHaveProperty('max_team_seats')
    expect(sentPayload).not.toHaveProperty('allocation_single_cap')
    expect(sentPayload).not.toHaveProperty('allocation_daily_cap')
    expect(sentPayload).not.toHaveProperty('contract_code')
    expect(sentPayload).not.toHaveProperty('contract_expires_at')
    expect(sentPayload).not.toHaveProperty('settlement_bank_name')
  })
})
