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
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

import { AffiliateCenter } from '../index'
import {
  AGENT_STATUS,
  AFFILIATE_SOURCE_TYPE,
  buildInviteShareLink,
  COMMISSION_MODE,
  COMMISSION_STATUS,
  formatRatePercent,
  getParentRateCap,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  parseRateInputsToDecimal,
  parseStrictNonNegativeInt,
} from '../constants'
import type {
  AffiliateCommissionListResult,
  AffiliateOverviewResponse,
  AffiliateTeamMemberDTO,
  InviteCodeDTO,
} from '../types'

const mockOverview: AffiliateOverviewResponse = {
  user_id: 10,
  aff_code: 'AGNT10',
  aff_count: 4,
  aff_quota: 2500000,
  aff_history_quota: 7500000,
  inviter_id: 0,
  is_agent: true,
  agent: {
    id: 1,
    user_id: 10,
    username: 'agent_alpha',
    display_name: 'Agent Alpha',
    user_status: 1,
    status: AGENT_STATUS.ACTIVE,
    tier: 1,
    parent_agent_id: 0,
    max_sub_agent_depth: 2,
    effective_max_sub_tier: 3,
    can_create_sub_agent: true,
    commission_rates: { '1': 0.1, '2': 0.05, '3': 0.02 },
    commission_rates_json: '{"1":0.1,"2":0.05,"3":0.02}',
    default_invitee_group: 'vip',
    total_sub_agents: 1,
    total_team_users: 6,
    total_commission_quota: 7500000,
    remark: '',
    created_at: 1700000000,
    updated_at: 1700000000,
  },
  effective_rates: { '1': 0.1, '2': 0.05, '3': 0.02 },
  max_agent_depth: 3,
  commission_mode: COMMISSION_MODE.FIXED_BY_DEPTH,
  topup_commission_enabled: true,
  allow_non_agent_invite: true,
  payment_compliance_confirmed: true,
  min_transfer_quota: 500000,
  max_codes_per_agent: 20,
  active_code_count: 2,
  level_counts: { '1': 4, '2': 2, '3': 0 },
  sub_agent_count: 1,
  team_total_users: 6,
  commission_30d_quota: 1500000,
  settled_commission_count: 12,
}

const mockCodes: InviteCodeDTO[] = [
  {
    id: 101,
    code: 'SUB_PARTNER_1',
    owner_user_id: 10,
    code_type: INVITE_CODE_TYPE.SUB_AGENT,
    label: 'Partner Onboarding',
    status: INVITE_CODE_STATUS.ENABLED,
    max_uses: 10,
    used_count: 3,
    expires_at: 0,
    grant_agent_tier: 2,
    grant_commission_rates: { '1': 0.08, '2': 0.03 },
    grant_can_create_sub_agent: true,
    invitee_group: 'vip',
    extra_invitee_quota: 0,
    created_at: 1700000000,
    updated_at: 1700000000,
  },
]

const mockL1Members: AffiliateTeamMemberDTO[] = [
  {
    user_id: 21,
    username: 'sub_bob',
    display_name: 'Bob Sub',
    email_masked: 'b***@example.com',
    status: 1,
    depth: 1,
    inviter_id: 10,
    is_agent: true,
    agent_tier: 2,
    agent_status: AGENT_STATUS.ACTIVE,
    can_create_sub_agent: true,
    direct_invite_count: 2,
    team_user_count: 2,
    sub_agent_count: 0,
    commission_contributed: 500000,
    has_children: true,
    created_at: 1700000100,
  },
  {
    user_id: 22,
    username: 'user_carol',
    display_name: 'Carol Direct',
    email_masked: 'c***@example.com',
    status: 1,
    depth: 1,
    inviter_id: 10,
    is_agent: false,
    agent_tier: 0,
    agent_status: 0,
    can_create_sub_agent: false,
    direct_invite_count: 0,
    team_user_count: 0,
    sub_agent_count: 0,
    commission_contributed: 100000,
    has_children: false,
    created_at: 1700000200,
  },
]

const mockL2Children: AffiliateTeamMemberDTO[] = [
  {
    user_id: 31,
    username: 'leaf_dave',
    display_name: 'Dave Leaf',
    status: 1,
    depth: 2,
    inviter_id: 21,
    is_agent: false,
    agent_tier: 0,
    agent_status: 0,
    can_create_sub_agent: false,
    direct_invite_count: 0,
    team_user_count: 0,
    sub_agent_count: 0,
    commission_contributed: 50000,
    has_children: false,
    created_at: 1700000300,
  },
]

const mockCommissions: AffiliateCommissionListResult = {
  items: [
    {
      id: 501,
      event_key: 'topup:order-1',
      beneficiary_user_id: 10,
      source_user_id: 21,
      source_username: 'sub_bob',
      source_type: AFFILIATE_SOURCE_TYPE.TOPUP,
      source_ref: 'ORD-001',
      invite_code_id: 101,
      level: 1,
      base_quota: 5000000,
      rate: 0.1,
      commission_quota: 500000,
      status: COMMISSION_STATUS.SETTLED,
      remark: 'Epay top-up',
      created_at: 1700001000,
      settled_at: 1700001000,
    },
  ],
  page: 1,
  page_size: 20,
  total: 1,
  total_settled_quota: 500000,
  total_reversed_quota: 0,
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

describe('Affiliate feature helpers', () => {
  it('formats rates, builds share links, and parses rate inputs accurately', () => {
    expect(formatRatePercent(0.1)).toBe('10%')
    expect(formatRatePercent(0.025)).toBe('2.5%')
    expect(buildInviteShareLink('PARTNER 01')).toContain(
      '/sign-up?aff=PARTNER%2001'
    )

    const valid = parseRateInputsToDecimal({ 1: '10', 2: '5', 3: '' }, 3)
    expect(valid.invalidLevel).toBeUndefined()
    expect(valid.rates).toEqual({ 1: 0.1, 2: 0.05 })
    expect(valid.total).toBe(0.15)

    const invalid = parseRateInputsToDecimal({ 1: '60' }, 3)
    expect(invalid.invalidLevel).toBe(1)

    // Parent rate cap defaults omitted 0% levels to 0 and uses L1 in differential mode
    expect(
      getParentRateCap(
        {
          commission_mode: COMMISSION_MODE.FIXED_BY_DEPTH,
          effective_rates: { '1': 0.1 },
        },
        2
      )
    ).toBe(0)
    expect(
      getParentRateCap(
        {
          commission_mode: COMMISSION_MODE.DIFFERENTIAL,
          effective_rates: { '1': 0.12 },
        },
        3
      )
    ).toBe(0.12)

    // Strict non-negative integer parsing rejects decimals & trailing garbage
    expect(parseStrictNonNegativeInt('')).toBe(0)
    expect(parseStrictNonNegativeInt('15')).toBe(15)
    expect(parseStrictNonNegativeInt('10.5')).toBeNull()
    expect(parseStrictNonNegativeInt('10abc')).toBeNull()
    expect(parseStrictNonNegativeInt('-1')).toBeNull()
  })
})

describe('SignUpForm invite code validation & registration integration', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState({}, '', '/sign-up?aff=SUB_PARTNER_1')
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        affiliate_enabled: true,
        invite_only_register: true,
        wechat_login: true,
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

  it('prefills ?aff=, validates code via /api/invite/validate, and forwards aff to WeChat & register', async () => {
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/invite/validate') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              valid: true,
              code: 'SUB_PARTNER_1',
              code_type: 'sub_agent_invite',
              inviter_display_name: 'Agent Alpha',
              grant_agent_tier: 2,
              invitee_bonus_quota: 500000,
              invite_only_register: true,
            },
          },
        }
      }
      if (url === '/api/oauth/wechat') {
        return {
          data: {
            success: false,
            message: 'Invalid code',
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: '' },
    })

    const user = userEvent.setup()
    renderWithProviders(<SignUpForm />, '/sign-up')

    const inviteInput = await screen.findByLabelText('Invitation code')
    expect(inviteInput).toHaveValue('SUB_PARTNER_1')
    expect(window.localStorage.getItem('aff')).toBe('SUB_PARTNER_1')

    expect(await screen.findByText('Invited by Agent Alpha')).toBeVisible()
    expect(screen.getByText('Grants Tier 2 Agent')).toBeVisible()
    expect(screen.getByText(/Bonus/)).toBeVisible()

    // Open WeChat dialog first and verify aff param is forwarded
    await user.click(
      screen.getByRole('button', { name: /Continue with WeChat/ })
    )
    const dialog = await screen.findByRole('dialog', { name: 'WeChat sign in' })
    await user.type(
      within(dialog).getByLabelText('Verification code'),
      'WX1234'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/api/oauth/wechat', {
        params: { code: 'WX1234', aff: 'SUB_PARTNER_1' },
      })
    })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    // Submit form and assert aff_code is passed
    await user.type(screen.getByLabelText('Username'), 'newpartner')
    await user.type(screen.getByLabelText('Password'), 'Str0ngPass!123')
    await user.type(screen.getByLabelText('Confirm password'), 'Str0ngPass!123')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/user/register',
        expect.objectContaining({
          username: 'newpartner',
          aff_code: 'SUB_PARTNER_1',
        }),
        expect.any(Object)
      )
    })
  })

  it('shows error status when invite code is invalid and blocks submit when invite-only is empty', async () => {
    window.history.replaceState({}, '', '/sign-up')
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          valid: false,
          code: 'BADCODE',
          code_type: '',
          inviter_display_name: '',
          grant_agent_tier: 0,
          invitee_bonus_quota: 0,
          invite_only_register: true,
          reason: 'Invitation code is invalid or unavailable',
        },
      },
    })
    const postSpy = vi.spyOn(api, 'post')

    const user = userEvent.setup()
    renderWithProviders(<SignUpForm />, '/sign-up')

    expect(
      await screen.findByText('An invitation code is required to register.')
    ).toBeVisible()

    const inviteInput = screen.getByLabelText('Invitation code')
    await user.type(inviteInput, 'BADCODE')

    expect(
      await screen.findByText('Invitation code is invalid or unavailable')
    ).toBeVisible()

    await user.type(screen.getByLabelText('Username'), 'newuser')
    await user.type(screen.getByLabelText('Password'), 'Str0ngPass!123')
    await user.type(screen.getByLabelText('Confirm password'), 'Str0ngPass!123')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(postSpy).not.toHaveBeenCalled()
  })
})

describe('AffiliateRewardsCard agent tier & CTA', () => {
  afterEach(() => {
    cleanup()
    useAuthStore.getState().auth.reset('complete')
  })

  it('shows Agent Tier badge and Agent Center link to /affiliate without commission copy', () => {
    render(
      <AffiliateRewardsCard
        user={{
          id: 10,
          username: 'agent_alpha',
          quota: 1000000,
          used_quota: 0,
          request_count: 0,
          aff_quota: 500000,
          aff_history_quota: 1000000,
          aff_count: 4,
          group: 'default',
          agent: {
            is_agent: true,
            agent_tier: 1,
            agent_status: 1,
            can_create_sub_agent: true,
          },
        }}
        affiliateLink='https://example.com/sign-up?aff=AGNT10'
        onTransfer={vi.fn()}
      />
    )

    expect(screen.getByText('Tier 1 Agent')).toBeVisible()
    const ctaLink = screen.getByRole('link', { name: 'Agent Center' })
    expect(ctaLink).toHaveAttribute('href', '/affiliate')
    expect(screen.queryByText(/commission/i)).not.toBeInTheDocument()
  })
})

describe('AffiliateCenter 4-tab user & agent workflows', () => {
  beforeEach(() => {
    useAuthStore.getState().auth.setUser({
      id: 10,
      username: 'agent_alpha',
      role: 1,
      aff_code: 'AGNT10',
      agent: {
        is_agent: true,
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
  })

  it('renders Overview KPIs, rates, QR code, and submits reward transfer', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      if (url === '/api/user/self') {
        return { data: { success: true, data: {} } }
      }
      return { data: { success: true, data: {} } }
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: 'Transfer successful' },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter />)

    expect(await screen.findByText('AGNT10')).toBeVisible()
    expect(screen.getByText('Agent & Referral Center')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Help Guide' })).toHaveAttribute(
      'href',
      '/docs#referral-agent'
    )
    expect(
      screen.queryByRole('link', { name: 'Referral & Agent Help Guide' })
    ).not.toBeInTheDocument()
    expect(screen.getAllByText('Tier 1 Agent').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('10%')).toBeVisible()
    expect(screen.getByText('5%')).toBeVisible()

    // Open transfer dialog and confirm
    await user.click(
      screen.getByRole('button', { name: 'Transfer to Balance' })
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Transfer Rewards to Wallet',
    })
    await user.click(within(dialog).getByRole('button', { name: 'Transfer' }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/user/aff_transfer', {
        quota: mockOverview.aff_quota,
      })
    })
  })

  it('lists, creates, shares, and revokes invite codes', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      if (url === '/api/affiliate/codes') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: mockCodes,
              page: 1,
              page_size: 20,
              total: 1,
            },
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
          ...mockCodes[0],
          id: 102,
          code: 'NEWCODE99',
          code_type: INVITE_CODE_TYPE.USER,
          label: 'Launch Wave',
        },
      },
    })
    const deleteSpy = vi.spyOn(api, 'delete').mockResolvedValue({
      data: { success: true, message: '', data: null },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='codes' />)

    expect(await screen.findByText('SUB_PARTNER_1')).toBeVisible()
    expect(screen.getByText('Partner Onboarding')).toBeVisible()

    // Open QR share modal
    await user.click(screen.getByRole('button', { name: 'Show QR code' }))
    const qrDialog = await screen.findByRole('dialog', {
      name: 'Share Invitation Code',
    })
    expect(within(qrDialog).getByText('SUB_PARTNER_1')).toBeVisible()
    await user.click(
      within(qrDialog).getAllByRole('button', { name: 'Close' })[0]
    )

    // Create a new invite code
    await user.click(screen.getByRole('button', { name: 'Create Code' }))
    const createDialog = await screen.findByRole('dialog', {
      name: 'Create Invitation Code',
    })
    await user.type(
      within(createDialog).getByLabelText('Custom Code (Optional)'),
      'NEWCODE99'
    )
    await user.type(
      within(createDialog).getByLabelText('Label / Campaign'),
      'Launch Wave'
    )
    await user.click(
      within(createDialog).getByRole('button', { name: 'Create Code' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/affiliate/codes',
        expect.objectContaining({
          code: 'NEWCODE99',
          code_type: INVITE_CODE_TYPE.USER,
          label: 'Launch Wave',
        })
      )
    })

    // Revoke existing code
    await user.click(screen.getByRole('button', { name: 'Revoke code' }))
    const confirmDialog = await screen.findByRole('alertdialog', {
      name: 'Revoke Invitation Code',
    })
    await user.click(
      within(confirmDialog).getByRole('button', { name: 'Revoke' })
    )

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('/api/affiliate/codes/101')
    })
  })

  it('supports Team list, L1 promotion, and lazy-loaded Org Tree expansion', async () => {
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      if (url === '/api/affiliate/team') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: mockL1Members,
              page: 1,
              page_size: 20,
              total: 2,
            },
          },
        }
      }
      if (url === '/api/affiliate/team/tree') {
        const parentId = (cfg as { params?: { parent_id?: number } })?.params
          ?.parent_id
        if (parentId === 21) {
          return {
            data: {
              success: true,
              message: '',
              data: {
                items: mockL2Children,
                page: 1,
                page_size: 20,
                total: 1,
              },
            },
          }
        }
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: mockL1Members,
              page: 1,
              page_size: 20,
              total: 2,
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: { ...mockOverview.agent, user_id: 22, tier: 2 },
      },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: { ...mockOverview.agent, user_id: 21, tier: 2, status: 1 },
      },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='team' />)

    expect(await screen.findByText('Bob Sub')).toBeVisible()
    expect(screen.getByText('b***@example.com')).toBeVisible()
    expect(screen.getByText('Carol Direct')).toBeVisible()

    // Edit existing L1 sub-agent Bob Sub without touching can_create_sub_agent
    await user.click(screen.getByRole('button', { name: 'Edit Sub-Agent' }))
    const editSubDialog = await screen.findByRole('dialog', {
      name: 'Manage Sub-Agent',
    })
    await user.type(
      within(editSubDialog).getByLabelText('Update Remark (Optional)'),
      'Verified partner'
    )
    await user.click(
      within(editSubDialog).getByRole('button', { name: 'Save Changes' })
    )

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/affiliate/sub-agents/21', {
        status: 1,
        remark: 'Verified partner',
      })
    })

    // Promote Carol Direct to Sub-Agent
    await user.click(screen.getByRole('button', { name: 'Promote' }))
    const promoteDialog = await screen.findByRole('dialog', {
      name: 'Promote to Sub-Agent',
    })
    await user.type(
      within(promoteDialog).getByLabelText('Remark (Optional)'),
      'Top referrer'
    )
    await user.click(
      within(promoteDialog).getByRole('button', { name: 'Confirm Promotion' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/affiliate/sub-agents/22/promote', {
        can_create_sub_agent: false,
        remark: 'Top referrer',
      })
    })

    // Switch to Org Tree and lazily expand sub_bob -> leaf_dave
    await user.click(screen.getByRole('button', { name: 'Org Tree' }))
    const expandBtn = await screen.findByRole('button', {
      name: 'Expand sub_bob',
    })
    await user.click(expandBtn)

    expect(await screen.findByText('Dave Leaf')).toBeVisible()
    expect(getSpy).toHaveBeenCalledWith(
      '/api/affiliate/team/tree',
      expect.objectContaining({
        params: expect.objectContaining({ parent_id: 21 }),
      })
    )
  })

  it('renders Commission Ledger summary KPIs and entries', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      if (url === '/api/affiliate/commissions') {
        return {
          data: {
            success: true,
            message: '',
            data: mockCommissions,
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    renderWithProviders(<AffiliateCenter initialTab='commissions' />)

    expect(await screen.findByText('sub_bob')).toBeVisible()
    expect(screen.getByText('Settled Commissions')).toBeVisible()
    expect(screen.getByText('Reversed / Clawback')).toBeVisible()
    expect(screen.getByText('ORD-001')).toBeVisible()
    expect(screen.getByText('Epay top-up')).toBeVisible()
  })

  it('hides Help Guide button in header when header_nav_modules.docs is false', async () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        system_name: 'Rainuo',
        affiliate_enabled: true,
        HeaderNavModules: JSON.stringify({ docs: false }),
      },
      loading: false,
      error: null,
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      return { data: { success: true, data: [] } }
    })

    renderWithProviders(<AffiliateCenter />)

    expect(await screen.findByText('AGNT10')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Help Guide' })
    ).not.toBeInTheDocument()
  })

  it('floors non-round availableQuota in transfer dialog and updates auth store via getSelf', async () => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        displayInCurrency: true,
        quotaDisplayType: 'USD',
        quotaPerUnit: 500000,
        usdExchangeRate: 1,
      },
    })
    const nonRoundOverview: AffiliateOverviewResponse = {
      ...mockOverview,
      aff_quota: 1234567, // $2.469134 -> rounds to $2.47 (> available) unless floored to $2.46
    }
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: nonRoundOverview } }
      }
      if (url === '/api/user/self') {
        return {
          data: {
            success: true,
            data: { id: 10, username: 'agent_alpha', role: 1, quota: 2230000 },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: 'Transfer successful' },
    })

    const user = userEvent.setup()
    try {
      renderWithProviders(<AffiliateCenter />)

      expect(await screen.findByText('AGNT10')).toBeVisible()
      await user.click(
        screen.getByRole('button', { name: 'Transfer to Balance' })
      )
      const dialog = await screen.findByRole('dialog', {
        name: 'Transfer Rewards to Wallet',
      })
      const transferBtn = within(dialog).getByRole('button', {
        name: 'Transfer',
      })
      expect(transferBtn).toBeEnabled()
      await user.click(transferBtn)

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/api/user/aff_transfer', {
          quota: 1230000,
        })
      })
      await waitFor(() => {
        expect(useAuthStore.getState().auth.user?.quota).toBe(2230000)
      })
    } finally {
      useSystemConfigStore.getState().setConfig({
        currency: DEFAULT_CURRENCY_CONFIG,
      })
    }
  })

  it('omits untouched expires_at when editing expired code and retries failed root Load More page without skipping', async () => {
    const expiredCode: InviteCodeDTO = {
      ...mockCodes[0],
      id: 202,
      code: 'EXPIRED_CODE',
      expires_at: 1600000000,
    }
    let page2Attempts = 0
    vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/affiliate/overview') {
        return { data: { success: true, message: '', data: mockOverview } }
      }
      if (url === '/api/affiliate/codes') {
        return {
          data: {
            success: true,
            message: '',
            data: { items: [expiredCode], page: 1, page_size: 20, total: 1 },
          },
        }
      }
      if (url === '/api/affiliate/team/tree') {
        const p = (cfg as { params?: { p?: number } })?.params?.p ?? 1
        if (p === 1) {
          return {
            data: {
              success: true,
              message: '',
              data: { items: [mockL1Members[0]], page: 1, page_size: 20, total: 2 },
            },
          }
        }
        if (p === 2) {
          page2Attempts += 1
          if (page2Attempts === 1) {
            return {
              data: { success: false, message: 'Temporary tree error' },
            }
          }
          return {
            data: {
              success: true,
              message: '',
              data: { items: [mockL1Members[1]], page: 2, page_size: 20, total: 2 },
            },
          }
        }
      }
      return { data: { success: true, data: {} } }
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: { ...expiredCode, label: 'Updated' } },
    })

    const user = userEvent.setup()
    renderWithProviders(<AffiliateCenter initialTab='codes' />)

    expect(await screen.findByText('EXPIRED_CODE')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Edit code' }))
    const editDialog = await screen.findByRole('dialog', {
      name: 'Edit Invitation Code',
    })
    const labelInput = within(editDialog).getByLabelText('Label / Campaign')
    await user.clear(labelInput)
    await user.type(labelInput, 'Updated')
    await user.click(
      within(editDialog).getByRole('button', { name: 'Save Changes' })
    )

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/affiliate/codes/202', {
        label: 'Updated',
        max_uses: 10,
        status: INVITE_CODE_STATUS.ENABLED,
      })
    })

    // Switch to Team & Tree -> Org Tree, fail Load More page 2, then Retry page 2
    await user.click(screen.getByRole('tab', { name: 'Team & Tree' }))
    await user.click(screen.getByRole('button', { name: 'Org Tree' }))
    const loadMoreBtn = await screen.findByRole('button', {
      name: /Load more \(1 \/ 2\)/,
    })
    await user.click(loadMoreBtn)

    expect(await screen.findByText('Temporary tree error')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Carol Direct')).toBeVisible()
    expect(page2Attempts).toBe(2)
  })
})
