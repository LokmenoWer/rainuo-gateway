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
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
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
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { SignUpForm } from '@/features/auth/sign-up/components/sign-up-form'
import { AffiliateRewardsCard } from '@/features/wallet/components/affiliate-rewards-card'
import * as useStatusModule from '@/hooks/use-status'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { exportAffiliateStatementCSV } from '../api'

import {
  AFFILIATE_PERM,
  AGENT_APPLICATION_STATUS,
  AGENT_MEMBER_ROLE,
  AGENT_MEMBER_STATUS,
  AGENT_STATUS,
  AGENT_TYPE,
  COMMISSION_MODE,
  getVisibleAffiliateTabs,
  INVOICE_STATUS,
  INVOICE_TYPE,
  isValidHttpsUrl,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
  QUOTA_ALLOCATION_POOL,
  WEBHOOK_EVENT,
} from '../constants'
import { AffiliateCenter } from '../index'
import type {
  AffiliateChannelAnalyticsResponse,
  AffiliateOverviewResponse,
  AffiliatePayoutListResult,
  AffiliateStatementResponse,
  AffiliateTeamMemberDTO,
  AffiliateWorkspaceDTO,
  EnterpriseMemberListResponse,
  EnterpriseWebhookConfigDTO,
  QuotaAllocationListResult,
} from '../types'

const enterpriseOwnerPerms = Object.values(AFFILIATE_PERM)
const financePerms = [
  AFFILIATE_PERM.OVERVIEW_VIEW,
  AFFILIATE_PERM.TEAM_VIEW,
  AFFILIATE_PERM.TEAM_TREE,
  AFFILIATE_PERM.COMMISSIONS_READ,
  AFFILIATE_PERM.ANALYTICS_VIEW,
  AFFILIATE_PERM.PAYOUTS_READ,
  AFFILIATE_PERM.PAYOUTS_WRITE,
  AFFILIATE_PERM.ALLOCATIONS_READ,
  AFFILIATE_PERM.STATEMENTS_READ,
]
const salesPerms = [
  AFFILIATE_PERM.OVERVIEW_VIEW,
  AFFILIATE_PERM.CODES_READ,
  AFFILIATE_PERM.CODES_WRITE,
  AFFILIATE_PERM.TEAM_VIEW,
  AFFILIATE_PERM.COMMISSIONS_READ,
  AFFILIATE_PERM.ANALYTICS_VIEW,
]

const enterpriseAgentProfile = {
  id: 5,
  user_id: 100,
  username: 'acme_owner',
  display_name: 'Acme Corp',
  user_status: 1,
  agent_type: AGENT_TYPE.ENTERPRISE,
  status: AGENT_STATUS.ACTIVE,
  tier: 1,
  parent_agent_id: 0,
  max_sub_agent_depth: 3,
  effective_max_sub_tier: 3,
  can_create_sub_agent: true,
  commission_rates: { '1': 0.15, '2': 0.05 },
  commission_rates_json: '{"1":0.15,"2":0.05}',
  default_invitee_group: 'enterprise',
  total_sub_agents: 2,
  total_team_users: 25,
  total_commission_quota: 50000000,
  remark: '',
  company_name: 'Acme Cloud Technologies Ltd.',
  tax_id: '91310000MA1K3TESTX',
  contact_name: 'Alice Chen',
  contact_phone: '+86 13800001111',
  contact_email: 'partner@acme.example',
  contract_code: 'ENT-2026-001',
  contract_expires_at: 1800000000,
  brand_name: 'Acme Cloud AI',
  brand_logo_url: 'https://cdn.acme.example/logo.png',
  brand_welcome_text: 'Official enterprise AI distribution partner.',
  brand_support_contact: 'support@acme.example',
  settlement_bank_name: 'China Merchants Bank',
  settlement_bank_branch: 'Shanghai Pudong Branch',
  settlement_bank_account: '6225880012345678',
  settlement_account_name: 'Acme Cloud Technologies Ltd.',
  default_invoice_type: INVOICE_TYPE.VAT_SPECIAL,
  max_invite_codes: 100,
  effective_max_codes: 100,
  max_team_seats: 10,
  effective_max_seats: 10,
  can_allocate_quota: true,
  allocation_single_cap: 5000000, // $10
  effective_allocation_single_cap: 5000000,
  allocation_daily_cap: 10000000, // $20
  effective_allocation_daily_cap: 10000000,
  webhook_enabled: true,
  webhook_url: 'https://hooks.acme.example/affiliate',
  webhook_secret_configured: true,
  webhook_events: [
    WEBHOOK_EVENT.INVITE_REGISTERED,
    WEBHOOK_EVENT.COMMISSION_SETTLED,
  ],
  webhook_last_status: 200,
  webhook_last_error: '',
  webhook_last_sent_at: 1700005000,
  created_at: 1700000000,
  updated_at: 1700005000,
}

const enterpriseOverview: AffiliateOverviewResponse = {
  user_id: 100,
  aff_code: 'ACME_ENT',
  aff_count: 12,
  aff_quota: 10000000, // $20
  aff_history_quota: 50000000,
  wallet_quota: 25000000, // $50
  escrowed_payout_quota: 2500000, // $5
  inviter_id: 0,
  is_agent: true,
  agent_type: AGENT_TYPE.ENTERPRISE,
  agent: enterpriseAgentProfile,
  actor_user_id: 100,
  actor_role: AGENT_MEMBER_ROLE.OWNER,
  actor_permissions: enterpriseOwnerPerms,
  effective_rates: { '1': 0.15, '2': 0.05 },
  max_agent_depth: 3,
  commission_mode: COMMISSION_MODE.FIXED_BY_DEPTH,
  topup_commission_enabled: true,
  allow_non_agent_invite: true,
  payment_compliance_confirmed: true,
  min_transfer_quota: 500000,
  max_codes_per_agent: 100,
  effective_max_seats: 10,
  active_seat_count: 2,
  active_code_count: 5,
  level_counts: { '1': 12, '2': 13 },
  sub_agent_count: 2,
  team_total_users: 25,
  commission_30d_quota: 6000000,
  settled_commission_count: 40,
  personal_apply_enabled: true,
  personal_auto_approve: false,
  enterprise_apply_enabled: true,
  enterprise_branded_signup_enabled: true,
  enterprise_quota_allocation_enabled: true,
  enterprise_webhook_enabled: true,
  payout_enabled: true,
  payout_min_quota: 5000000, // $10
  payout_methods: [
    PAYOUT_METHOD.ALIPAY,
    PAYOUT_METHOD.WECHAT,
    PAYOUT_METHOD.PERSONAL_BANK,
    PAYOUT_METHOD.CORPORATE_BANK,
    PAYOUT_METHOD.USDT,
  ],
  enterprise_require_invoice: true,
}

const personalOverview: AffiliateOverviewResponse = {
  ...enterpriseOverview,
  user_id: 10,
  aff_code: 'PERS10',
  agent_type: AGENT_TYPE.PERSONAL,
  agent: {
    ...enterpriseAgentProfile,
    id: 2,
    user_id: 10,
    agent_type: AGENT_TYPE.PERSONAL,
    company_name: '',
    brand_name: '',
    can_allocate_quota: false,
  },
  actor_user_id: 10,
  actor_role: AGENT_MEMBER_ROLE.OWNER,
  actor_permissions: enterpriseOwnerPerms,
  effective_max_seats: 0,
  active_seat_count: 0,
}

function renderWithProviders(ui: ReactElement, initialPath = '/affiliate') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const catchAll = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => ui,
  })
  const router = createRouter({
    routeTree: root.addChildren([catchAll]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme='light'>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('Enterprise & dual-mode helper guards', () => {
  it('validates strict HTTPS URLs and computes role-aware visible tabs', () => {
    expect(isValidHttpsUrl('https://cdn.example.com/logo.png')).toBe(true)
    expect(isValidHttpsUrl('http://cdn.example.com/logo.png')).toBe(false)
    expect(isValidHttpsUrl('javascript:alert(1)')).toBe(false)

    expect(getVisibleAffiliateTabs(enterpriseOverview)).toEqual([
      'overview',
      'codes',
      'team',
      'commissions',
      'payouts',
      'allocations',
      'enterprise',
    ])
    expect(getVisibleAffiliateTabs(personalOverview)).toEqual([
      'overview',
      'codes',
      'team',
      'commissions',
      'payouts',
    ])
    expect(
      getVisibleAffiliateTabs({
        ...enterpriseOverview,
        actor_role: AGENT_MEMBER_ROLE.FINANCE,
        actor_permissions: financePerms,
      })
    ).toEqual(['overview', 'team', 'commissions', 'payouts', 'allocations'])
    expect(
      getVisibleAffiliateTabs({
        ...enterpriseOverview,
        actor_role: AGENT_MEMBER_ROLE.SALES,
        actor_permissions: salesPerms,
      })
    ).toEqual(['overview', 'codes', 'team', 'commissions'])
  })
})

describe('Enterprise Co-Branded Partner Card on SignUpForm', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState({}, '', '/sign-up?aff=ACME_ENT')
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        affiliate_enabled: true,
        invite_only_register: false,
        user_agreement_enabled: false,
        privacy_policy_enabled: false,
      },
      loading: false,
      error: null,
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  it('renders verified Enterprise Co-Branded Partner Card with no-referrer logo and graceful monogram fallback', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/invite/validate') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              valid: true,
              code: 'ACME_ENT',
              code_type: 'user_invite',
              inviter_display_name: 'Acme Corp',
              grant_agent_tier: 0,
              invitee_bonus_quota: 0,
              invite_only_register: false,
              branding: {
                agent_type: AGENT_TYPE.ENTERPRISE,
                brand_name: 'Acme Cloud',
                logo_url: 'https://cdn.acme.example/logo.png',
                welcome_text: 'Welcome to Acme Cloud AI!',
                support_contact: 'support@acme.example',
                verified: true,
              },
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<SignUpForm />, '/sign-up')

    const card = await screen.findByTestId('enterprise-partner-card')
    expect(within(card).getByText('Acme Cloud')).toBeVisible()
    expect(within(card).getByText('Verified Enterprise Partner')).toBeVisible()
    expect(within(card).getByText('Welcome to Acme Cloud AI!')).toBeVisible()
    expect(
      within(card).getByText('Partner Support: support@acme.example')
    ).toBeVisible()

    const img = within(card).getByRole('img', { name: 'Acme Cloud' })
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer')

    // Trigger image error -> falls back to monogram "AC"
    fireEvent.error(img)
    expect(within(card).queryByRole('img')).not.toBeInTheDocument()
    expect(within(card).getByText('AC')).toBeVisible()
  })

  it('rejects brand logo URLs containing embedded credentials and renders monogram fallback', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/invite/validate') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              valid: true,
              code: 'ACME_ENT',
              code_type: 'user_invite',
              inviter_display_name: 'Acme Corp',
              grant_agent_tier: 0,
              invitee_bonus_quota: 0,
              invite_only_register: false,
              branding: {
                agent_type: AGENT_TYPE.ENTERPRISE,
                brand_name: 'Acme Cloud',
                logo_url: 'https://user:pass@cdn.acme.example/logo.png',
                welcome_text: 'Welcome!',
                verified: true,
              },
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<SignUpForm />, '/sign-up')

    const card = await screen.findByTestId('enterprise-partner-card')
    expect(within(card).queryByRole('img')).not.toBeInTheDocument()
    expect(within(card).getByText('AC')).toBeVisible()
  })
})

describe('Wallet AffiliateRewardsCard dual-mode & enterprise seat badges', () => {
  afterEach(() => {
    cleanup()
    useAuthStore.getState().auth.reset('complete')
  })

  it('displays Enterprise Partner badge for enterprise agents and Agent Center CTA for enterprise seat holders without commission copy', () => {
    const { rerender } = render(
      <AffiliateRewardsCard
        user={{
          id: 100,
          username: 'acme_owner',
          quota: 1000000,
          used_quota: 0,
          request_count: 0,
          aff_quota: 500000,
          aff_history_quota: 2000000,
          aff_count: 10,
          group: 'default',
          agent: {
            is_agent: true,
            agent_type: AGENT_TYPE.ENTERPRISE,
            agent_tier: 1,
            agent_status: 1,
            can_create_sub_agent: true,
            company_name: 'Acme Cloud',
          },
        }}
        affiliateLink='https://example.com/sign-up?aff=ACME_ENT'
        onTransfer={vi.fn()}
      />
    )

    expect(screen.getByText('Enterprise Partner')).toBeVisible()
    expect(screen.getByText('Tier 1 Agent')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Agent Center' })).toHaveAttribute(
      'href',
      '/affiliate'
    )
    expect(screen.queryByText(/commission/i)).not.toBeInTheDocument()

    // Non-agent user holding delegated enterprise seats still gets Agent Center CTA
    rerender(
      <AffiliateRewardsCard
        user={{
          id: 205,
          username: 'finance_bob',
          quota: 500000,
          used_quota: 0,
          request_count: 0,
          aff_quota: 0,
          aff_history_quota: 0,
          aff_count: 0,
          group: 'default',
          agent: {
            is_agent: false,
            agent_tier: 0,
            agent_status: 0,
            can_create_sub_agent: false,
            enterprise_seats: 2,
          },
        }}
        affiliateLink='https://example.com/sign-up?aff=BOB'
        onTransfer={vi.fn()}
      />
    )

    expect(screen.getByText('Enterprise Partner')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Agent Center' })).toHaveAttribute(
      'href',
      '/affiliate'
    )
    expect(screen.queryByText(/commission/i)).not.toBeInTheDocument()
  })
})

describe('AffiliateCenter Enterprise & Dual-Mode Workflows', () => {
  beforeEach(() => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        displayInCurrency: true,
        quotaDisplayType: 'USD',
        quotaPerUnit: 500000,
        usdExchangeRate: 1,
      },
    })
    useAuthStore.getState().auth.setUser({
      id: 100,
      username: 'acme_owner',
      role: 1,
      aff_code: 'ACME_ENT',
      agent: {
        is_agent: true,
        agent_type: AGENT_TYPE.ENTERPRISE,
        agent_tier: 1,
        agent_status: 1,
        can_create_sub_agent: true,
      },
    })
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        affiliate_enabled: true,
      },
      loading: false,
      error: null,
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset('complete')
    useSystemConfigStore.getState().setConfig({
      currency: DEFAULT_CURRENCY_CONFIG,
    })
  })

  it('switches workspace via ?agent_id & X-Agent-Id and enforces Finance RBAC on tabs & wallet transfer', async () => {
    useAuthStore.getState().auth.setUser({
      id: 10,
      username: 'bob_finance',
      role: 1,
      aff_code: 'BOB10',
    })

    const workspaces: AffiliateWorkspaceDTO[] = [
      {
        agent_user_id: 10,
        is_self: true,
        role: AGENT_MEMBER_ROLE.OWNER,
        agent_type: AGENT_TYPE.PERSONAL,
        agent_status: 1,
        agent_tier: 1,
        label: 'bob_finance',
        permissions: enterpriseOwnerPerms,
      },
      {
        agent_user_id: 100,
        is_self: false,
        role: AGENT_MEMBER_ROLE.FINANCE,
        agent_type: AGENT_TYPE.ENTERPRISE,
        agent_status: 1,
        agent_tier: 1,
        label: 'Acme Cloud AI',
        company_name: 'Acme Cloud Technologies Ltd.',
        brand_name: 'Acme Cloud AI',
        permissions: financePerms,
      },
    ]

    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: workspaces } }
      }
      if (url === '/api/affiliate/overview') {
        const agentId = (cfg as { params?: { agent_id?: number } })?.params
          ?.agent_id
        if (agentId === 100) {
          return {
            data: {
              success: true,
              message: '',
              data: {
                ...enterpriseOverview,
                actor_user_id: 10,
                actor_role: AGENT_MEMBER_ROLE.FINANCE,
                actor_permissions: financePerms,
              },
            },
          }
        }
        return { data: { success: true, message: '', data: personalOverview } }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<AffiliateCenter initialAgentId={100} />)

    expect(await screen.findByText('Role: Finance')).toBeVisible()
    expect(
      screen.getByText('Delegated Enterprise Workspace (Finance)')
    ).toBeVisible()
    // Finance does NOT see Transfer to Balance (owner-only), Invite Codes, or Enterprise tab
    expect(
      screen.queryByRole('button', { name: 'Transfer to Balance' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'Invite Codes' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'Enterprise' })
    ).not.toBeInTheDocument()
    // Finance DOES see Payouts & Allocations tabs
    expect(screen.getByRole('tab', { name: 'Payouts' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Allocations' })).toBeVisible()

    expect(getSpy).toHaveBeenCalledWith(
      '/api/affiliate/overview',
      expect.objectContaining({
        params: { agent_id: 100 },
        headers: { 'X-Agent-Id': '100' },
      })
    )
  })

  it('submits Personal -> Enterprise Upgrade application and views application history', async () => {
    useAuthStore.getState().auth.setUser({
      id: 10,
      username: 'pers_agent',
      role: 1,
    })

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: personalOverview } }
      }
      if (url === '/api/affiliate/applications') {
        return {
          data: {
            success: true,
            message: '',
            data: [
              {
                id: 7,
                user_id: 10,
                apply_type: AGENT_TYPE.ENTERPRISE,
                is_upgrade: true,
                status: AGENT_APPLICATION_STATUS.PENDING,
                company_name: 'Nova Labs LLC',
                tax_id: 'TAX-9988',
                contact_name: 'Jane Doe',
                contact_phone: '',
                contact_email: 'jane@nova.example',
                business_scope: '',
                expected_monthly_volume: '',
                brand_name: '',
                brand_logo_url: '',
                brand_welcome_text: '',
                brand_support_contact: '',
                settlement_bank_name: '',
                settlement_bank_branch: '',
                settlement_bank_account: '',
                settlement_account_name: '',
                invoice_type: INVOICE_TYPE.VAT_SPECIAL,
                remark: '',
                reviewed_by: 0,
                reviewed_at: 0,
                review_note: '',
                created_at: 1700010000,
                updated_at: 1700010000,
              },
            ],
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          id: 7,
          apply_type: AGENT_TYPE.ENTERPRISE,
          status: AGENT_APPLICATION_STATUS.PENDING,
        },
      },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter />)

    const upgradeButtons = await screen.findAllByRole('button', {
      name: 'Upgrade to Enterprise',
    })
    await user.click(upgradeButtons[0])

    const dialog = await screen.findByRole('dialog', {
      name: 'Upgrade to Enterprise Partner',
    })
    await user.type(
      within(dialog).getByLabelText(/Company \/ Organization Name/),
      'Nova Labs LLC'
    )
    await user.type(
      within(dialog).getByLabelText(/Tax ID \/ Unified Credit Code/),
      'TAX-9988'
    )
    const contactNameInput = within(dialog).getByLabelText(/Contact Name/)
    await user.clear(contactNameInput)
    await user.type(contactNameInput, 'Jane Doe')
    const contactEmailInput = within(dialog).getByLabelText('Contact Email')
    await user.clear(contactEmailInput)
    await user.type(contactEmailInput, 'jane@nova.example')

    await user.click(
      within(dialog).getByRole('button', { name: 'Submit Upgrade Application' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/applications',
        expect.objectContaining({
          apply_type: AGENT_TYPE.ENTERPRISE,
          company_name: 'Nova Labs LLC',
          tax_id: 'TAX-9988',
          contact_name: 'Jane Doe',
          contact_email: 'jane@nova.example',
        })
      )
    })
  })

  it('renders Channel & Campaign Analytics and Operator Rollup in Invite Codes tab', async () => {
    const analyticsPayload: AffiliateChannelAnalyticsResponse = {
      items: [
        {
          invite_code_id: 51,
          code: 'LAUNCH_Q4',
          label: 'Q4 Enterprise Campaign',
          code_type: 'user_invite',
          status: 1,
          operator_user_id: 201,
          operator_username: 'sales_amy',
          registrations: 20,
          sub_agents_recruited: 1,
          active_paying_users: 8,
          conversion_rate: 0.4,
          total_recharged_quota: 15000000,
          total_commission_quota: 2250000,
        },
      ],
      page: 1,
      page_size: 20,
      total: 1,
      legacy_code_summary: {
        invite_code_id: 0,
        code: 'ACME_ENT',
        label: 'Default Referral Link',
        code_type: 'user_invite',
        status: 1,
        operator_user_id: 100,
        operator_username: 'acme_owner',
        registrations: 5,
        sub_agents_recruited: 0,
        active_paying_users: 2,
        conversion_rate: 0.4,
        total_recharged_quota: 3000000,
        total_commission_quota: 450000,
      },
      by_operator: [
        {
          operator_user_id: 201,
          operator_username: 'sales_amy',
          code_count: 3,
          registrations: 20,
          active_paying_users: 8,
          total_recharged_quota: 15000000,
          total_commission_quota: 2250000,
        },
      ],
    }

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: enterpriseOverview } }
      }
      if (url === '/api/affiliate/codes') {
        return {
          data: {
            success: true,
            message: '',
            data: { items: [], page: 1, page_size: 20, total: 0 },
          },
        }
      }
      if (url === '/api/affiliate/enterprise/members') {
        return {
          data: {
            success: true,
            message: '',
            data: { items: [], max_seats: 10, used_seats: 0 },
          },
        }
      }
      if (url === '/api/affiliate/analytics/channels') {
        return { data: { success: true, message: '', data: analyticsPayload } }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<AffiliateCenter initialTab='codes' />)

    expect(await screen.findByText('Channel & Campaign Analytics')).toBeVisible()
    expect(await screen.findByText('LAUNCH_Q4')).toBeVisible()
    expect(screen.getByText('40%')).toBeVisible()
    expect(screen.getByText('Performance by Operator')).toBeVisible()
    expect(screen.getAllByText('sales_amy').length).toBeGreaterThanOrEqual(1)
  })

  it('loads Reconciliation Statement and exports CSV blob in Commissions tab', async () => {
    const createObjectURL = vi.fn(() => 'blob:affiliate-csv')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    })
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    const statementPayload: AffiliateStatementResponse = {
      period_start: 1700000000,
      period_end: 1702592000,
      agent_user_id: 100,
      agent_type: AGENT_TYPE.ENTERPRISE,
      company_name: 'Acme Cloud Technologies Ltd.',
      commission_settled_quota: 5000000,
      commission_settled_count: 10,
      commission_reversed_quota: 500000,
      commission_reversed_count: 1,
      net_commission_quota: 4500000,
      payout_requested_quota: 2500000,
      payout_paid_quota: 1500000,
      payout_escrowed_quota: 1000000,
      allocation_out_quota: 2000000,
      allocation_out_count: 4,
      current_aff_quota: 10000000,
      current_escrowed_quota: 2500000,
      by_source_type: [
        {
          source_type: 'topup',
          count: 10,
          base_quota: 33333333,
          commission_quota: 5000000,
          reversed_quota: 500000,
        },
      ],
      by_level: [],
      by_invite_code: [],
      by_sub_agent: [],
    }

    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: enterpriseOverview } }
      }
      if (url === '/api/affiliate/statements') {
        return { data: { success: true, message: '', data: statementPayload } }
      }
      if (url === '/api/affiliate/statements/export') {
        return {
          data: new Blob(['\uFEFFID,Amount\n1,500000\n'], {
            type: 'text/csv;charset=utf-8',
          }),
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition':
              'attachment; filename="affiliate-commissions-20261126.csv"',
          },
        }
      }
      if (url === '/api/affiliate/commissions') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: [],
              page: 1,
              page_size: 20,
              total: 0,
              total_settled_quota: 5000000,
              total_reversed_quota: 500000,
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const user = userEvent.setup()
    try {
      renderWithProviders(<AffiliateCenter initialTab='commissions' />)

      expect(
        await screen.findByText('Reconciliation Statements & CSV Export')
      ).toBeVisible()
      expect(await screen.findByText('Net Commission')).toBeVisible()
      expect(screen.getByText('10 settled · 1 reversed')).toBeVisible()

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledWith(
          '/api/affiliate/statements/export',
          expect.objectContaining({
            responseType: 'blob',
            params: expect.objectContaining({ type: 'commissions' }),
          })
        )
      })
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
    } finally {
      Reflect.deleteProperty(URL, 'createObjectURL')
      Reflect.deleteProperty(URL, 'revokeObjectURL')
    }
  })

  it('requests Enterprise corporate bank payout with VAT invoice, updates invoice number, and cancels pending payout', async () => {
    const payoutsPayload: AffiliatePayoutListResult = {
      items: [
        {
          id: 91,
          payout_no: 'PO-2026-0091',
          user_id: 100,
          submitted_by_user_id: 100,
          agent_type: AGENT_TYPE.ENTERPRISE,
          quota_amount: 5000000,
          fee_quota: 0,
          cash_amount: 10,
          currency: 'USD',
          payout_method: PAYOUT_METHOD.CORPORATE_BANK,
          account_name: 'Acme Cloud Technologies Ltd.',
          account_no: '6225880012345678',
          bank_name: 'China Merchants Bank',
          bank_branch: 'Shanghai Pudong Branch',
          invoice_type: INVOICE_TYPE.VAT_SPECIAL,
          invoice_title: 'Acme Cloud Technologies Ltd.',
          invoice_tax_id: '91310000MA1K3TESTX',
          invoice_status: INVOICE_STATUS.PENDING,
          invoice_no: '',
          status: PAYOUT_STATUS.PENDING,
          user_remark: '',
          review_note: '',
          payment_reference: '',
          reviewed_by: 0,
          reviewed_at: 0,
          paid_by: 0,
          paid_at: 0,
          created_at: 1700010000,
          updated_at: 1700010000,
        },
      ],
      page: 1,
      page_size: 20,
      total: 1,
      total_escrowed_quota: 5000000,
      total_paid_quota: 0,
    }

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: enterpriseOverview } }
      }
      if (url === '/api/affiliate/payouts') {
        return { data: { success: true, message: '', data: payoutsPayload } }
      }
      return { data: { success: true, data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: '', data: payoutsPayload.items[0] },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: { ...payoutsPayload.items[0], invoice_no: 'INV-889900' },
      },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='payouts' />)

    expect(await screen.findByText('PO-2026-0091')).toBeVisible()
    expect(screen.getByText('Invoice Pending')).toBeVisible()

    // Request a new payout (prefilled corporate bank + VAT invoice from Enterprise profile)
    await user.click(screen.getByRole('button', { name: 'Request Payout' }))
    const reqDialog = await screen.findByRole('dialog', {
      name: 'Request Payout',
    })
    await user.click(
      within(reqDialog).getByRole('button', { name: 'Submit Payout Request' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/payouts',
        expect.objectContaining({
          quota_amount: 10000000,
          payout_method: PAYOUT_METHOD.CORPORATE_BANK,
          account_name: 'Acme Cloud Technologies Ltd.',
          account_no: '6225880012345678',
          bank_name: 'China Merchants Bank',
          invoice_type: INVOICE_TYPE.VAT_SPECIAL,
          invoice_title: 'Acme Cloud Technologies Ltd.',
          invoice_tax_id: '91310000MA1K3TESTX',
        })
      )
    })

    // Submit invoice number
    await user.click(screen.getByRole('button', { name: 'Submit Invoice No' }))
    const invDialog = await screen.findByRole('dialog', {
      name: 'Submit Invoice Number',
    })
    await user.type(
      within(invDialog).getByLabelText(/VAT Invoice Number/),
      'INV-889900'
    )
    await user.click(
      within(invDialog).getByRole('button', { name: 'Save Invoice No' })
    )

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/affiliate/payouts/91/invoice', {
        invoice_no: 'INV-889900',
      })
    })

    // Cancel pending payout
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const confirmCancel = await screen.findByRole('alertdialog', {
      name: 'Cancel Payout Request',
    })
    await user.click(
      within(confirmCancel).getByRole('button', { name: 'Confirm Cancel' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/payouts/91/cancel',
        {}
      )
    })
  })

  it('allocates quota in Allocations tab and supports Quick Allocate from Team tab', async () => {
    const allocationsPayload: QuotaAllocationListResult = {
      items: [
        {
          id: 301,
          allocation_no: 'AL-2026-0301',
          agent_user_id: 100,
          operator_user_id: 100,
          operator_username: 'acme_owner',
          target_user_id: 22,
          target_username: 'user_carol',
          source_pool: QUOTA_ALLOCATION_POOL.WALLET,
          quota_amount: 4000000,
          idempotency_key: 'alloc_initial',
          status: 1,
          remark: 'Initial credit',
          created_at: 1700020000,
        },
      ],
      page: 1,
      page_size: 20,
      total: 1,
      total_allocated_quota: 4000000,
      today_allocated_quota: 4000000,
      single_cap: 5000000,
      daily_cap: 10000000,
      can_allocate_quota: true,
    }

    const teamMember: AffiliateTeamMemberDTO = {
      user_id: 22,
      username: 'user_carol',
      display_name: 'Carol Customer',
      status: 1,
      depth: 1,
      inviter_id: 100,
      is_agent: false,
      agent_tier: 0,
      agent_status: 0,
      can_create_sub_agent: false,
      direct_invite_count: 0,
      team_user_count: 0,
      sub_agent_count: 0,
      commission_contributed: 200000,
      has_children: false,
      created_at: 1700000200,
    }

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: enterpriseOverview } }
      }
      if (url === '/api/affiliate/allocations') {
        return {
          data: { success: true, message: '', data: allocationsPayload },
        }
      }
      if (url === '/api/affiliate/team') {
        return {
          data: {
            success: true,
            message: '',
            data: { items: [teamMember], page: 1, page_size: 20, total: 1 },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          ...allocationsPayload.items[0],
          id: 302,
          allocation_no: 'AL-2026-0302',
          quota_amount: 1000000,
        },
      },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='allocations' />)

    expect(await screen.findByText('AL-2026-0301')).toBeVisible()
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', '40')

    // Switch to Team tab and click Quick Allocate on Carol Customer
    await user.click(screen.getByRole('tab', { name: 'Team & Tree' }))
    expect(await screen.findByText('Carol Customer')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Allocate' }))

    const allocDialog = await screen.findByRole('dialog', {
      name: 'Allocate Quota to Downline',
    })
    expect(
      within(allocDialog).getByLabelText(/Target Downline User ID/)
    ).toHaveValue(22)
    await user.type(within(allocDialog).getByLabelText(/Allocation Amount/), '2')
    await user.click(
      within(allocDialog).getByRole('button', { name: 'Confirm Allocation' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/allocations',
        expect.objectContaining({
          target_user_id: 22,
          source_pool: QUOTA_ALLOCATION_POOL.WALLET,
          quota_amount: 1000000,
        })
      )
    })
  })

  it('manages Enterprise Branding preview, Team Seats RBAC, and Webhooks secret rotation + Test Ping', async () => {
    const membersPayload: EnterpriseMemberListResponse = {
      items: [
        {
          id: 1,
          agent_user_id: 100,
          member_user_id: 201,
          username: 'sales_amy',
          display_name: 'Amy Sales',
          role: AGENT_MEMBER_ROLE.SALES,
          status: AGENT_MEMBER_STATUS.ACTIVE,
          remark: 'East region',
          added_by: 100,
          permissions: salesPerms,
          created_at: 1700001000,
          updated_at: 1700001000,
        },
      ],
      max_seats: 10,
      used_seats: 1,
    }

    const webhookPayload: EnterpriseWebhookConfigDTO = {
      enabled: true,
      webhook_enabled: true,
      webhook_url: 'https://hooks.acme.example/affiliate',
      secret_configured: true,
      events: [WEBHOOK_EVENT.INVITE_REGISTERED],
      last_status: 200,
      last_error: '',
      last_sent_at: 1700005000,
    }

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: enterpriseOverview } }
      }
      if (url === '/api/affiliate/enterprise/members') {
        return { data: { success: true, message: '', data: membersPayload } }
      }
      if (url === '/api/affiliate/enterprise/webhook') {
        return { data: { success: true, message: '', data: webhookPayload } }
      }
      return { data: { success: true, data: {} } }
    })

    const putSpy = vi.spyOn(api, 'put').mockImplementation(async (url) => {
      if (url === '/api/affiliate/enterprise/profile') {
        return {
          data: { success: true, message: '', data: enterpriseOverview.agent },
        }
      }
      if (url === '/api/affiliate/enterprise/webhook') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              ...webhookPayload,
              new_secret: 'whsec_rotated_secret_value_123456',
            },
          },
        }
      }
      return { data: { success: true, message: '', data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/affiliate/enterprise/members') {
        return {
          data: {
            success: true,
            message: '',
            data: { ...membersPayload.items[0], member_user_id: 202 },
          },
        }
      }
      if (url === '/api/affiliate/enterprise/webhook/test') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              delivered: true,
              status_code: 200,
              delivery_id: 'WH-TEST-001',
              sent_at: 1700009000,
            },
          },
        }
      }
      return { data: { success: true, message: '', data: {} } }
    })

    const deleteSpy = vi.spyOn(api, 'delete').mockResolvedValue({
      data: { success: true, message: '', data: null },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='enterprise' />)

    // 1. Brand & Live /sign-up Preview
    const preview = await screen.findByTestId('enterprise-branding-preview')
    expect(within(preview).getByText('Acme Cloud AI')).toBeVisible()
    const brandInput = screen.getByLabelText('Brand Display Name')
    await user.clear(brandInput)
    await user.type(brandInput, 'Acme HyperCloud')
    expect(within(preview).getByText('Acme HyperCloud')).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Save Enterprise Profile' })
    )
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/affiliate/enterprise/profile',
        expect.objectContaining({
          brand_name: 'Acme HyperCloud',
        })
      )
    })

    // 2. Team Seats RBAC: list, add, remove
    await user.click(screen.getByRole('button', { name: 'Team Seats' }))
    expect(await screen.findByText('Amy Sales')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add Member' }))
    const addDialog = await screen.findByRole('dialog', {
      name: 'Add Enterprise Team Member',
    })
    await user.type(
      within(addDialog).getByLabelText(/User ID or Exact Username/),
      'bob_mgr'
    )
    await user.click(
      within(addDialog).getByRole('button', { name: 'Add Member' })
    )
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/enterprise/members',
        expect.objectContaining({
          username: 'bob_mgr',
          role: AGENT_MEMBER_ROLE.SALES,
        })
      )
    })

    await user.click(screen.getByRole('button', { name: 'Remove member' }))
    const confirmRemove = await screen.findByRole('alertdialog', {
      name: 'Remove Enterprise Seat',
    })
    await user.click(
      within(confirmRemove).getByRole('button', { name: 'Remove' })
    )
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(
        '/api/affiliate/enterprise/members/201'
      )
    })

    // 3. Webhooks: rotate secret + Test Ping
    await user.click(screen.getByRole('button', { name: 'Webhooks' }))
    expect(
      await screen.findByText('Outbound Webhook Configuration')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Rotate Secret' }))
    expect(
      await screen.findByText('whsec_rotated_secret_value_123456')
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Send Test Ping' }))
    const pingResult = await screen.findByTestId('webhook-ping-result')
    expect(within(pingResult).getByText('Delivered (HTTP 200)')).toBeVisible()
    expect(within(pingResult).getByText('Delivery ID: WH-TEST-001')).toBeVisible()
  })

  it('decodes Blob JSON errors on CSV export (both HTTP 403 rejection and HTTP 200 JSON payload)', async () => {
    const headers = new AxiosHeaders({ 'content-type': 'application/json' })
    const errBlob = new Blob(
      [JSON.stringify({ success: false, message: 'Permission denied for payout export' })],
      { type: 'application/json' }
    )
    const axiosErr = new AxiosError(
      'Request failed with status code 403',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        data: errBlob,
        status: 403,
        statusText: 'Forbidden',
        headers,
        config: { headers },
      }
    )

    vi.spyOn(api, 'get').mockRejectedValueOnce(axiosErr)
    await expect(
      exportAffiliateStatementCSV({ type: 'payouts' })
    ).rejects.toThrow('Permission denied for payout export')

    // HTTP 200 application/json without message still throws instead of downloading CSV
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: new Blob([JSON.stringify({ success: false })], {
        type: 'application/json',
      }),
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
    await expect(
      exportAffiliateStatementCSV({ type: 'commissions' })
    ).rejects.toThrow('Failed to export CSV statement')
  })

  it('respects explicit empty payout_methods [] and renders sales-scoped Overview without empty Personal Share Link card', async () => {
    const emptyMethodsOverview: AffiliateOverviewResponse = {
      ...enterpriseOverview,
      payout_methods: [],
    }
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return {
          data: { success: true, message: '', data: emptyMethodsOverview },
        }
      }
      if (url === '/api/affiliate/payouts') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: [],
              page: 1,
              page_size: 20,
              total: 0,
              total_escrowed_quota: 0,
              total_paid_quota: 0,
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const { unmount } = renderWithProviders(
      <AffiliateCenter initialTab='payouts' />
    )
    const requestBtn = await screen.findByRole('button', {
      name: 'Request Payout',
    })
    expect(requestBtn).toBeDisabled()
    unmount()

    // Now render as a delegated Sales operator (backend zeroes aff_code / aff_quota / aff_history_quota)
    const salesOverview: AffiliateOverviewResponse = {
      ...enterpriseOverview,
      aff_code: '',
      aff_quota: 0,
      aff_history_quota: 0,
      wallet_quota: 0,
      escrowed_payout_quota: 0,
      commission_30d_quota: 2500000, // $5.00
      settled_commission_count: 7,
      actor_user_id: 201,
      actor_role: AGENT_MEMBER_ROLE.SALES,
      actor_permissions: salesPerms,
    }
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/workspaces') {
        return { data: { success: true, message: '', data: [] } }
      }
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: salesOverview } }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<AffiliateCenter />)
    expect(await screen.findByText('Role: Sales')).toBeVisible()
    expect(
      screen.queryByText('Personal Share Link & QR')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('No code')).not.toBeInTheDocument()
    expect(
      screen.getAllByText('Sales Scope: Own Codes').length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/\$5/).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('Available Rewards')).not.toBeInTheDocument()
    expect(screen.queryByText('Total Earned')).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: 'Manage distribution codes' })
        .length
    ).toBeGreaterThanOrEqual(1)
  })
})
