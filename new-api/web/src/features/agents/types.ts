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
// ============================================================================
// Constants (locked to backend model/agent*.go & setting/operation_setting)
// ============================================================================

export const AGENT_TYPE = {
  PERSONAL: 'personal',
  ENTERPRISE: 'enterprise',
} as const

export type AgentTypeValue = (typeof AGENT_TYPE)[keyof typeof AGENT_TYPE]

export const AGENT_STATUS = {
  DISABLED: 0,
  ACTIVE: 1,
  FROZEN: 2,
} as const

export type AgentStatusValue = (typeof AGENT_STATUS)[keyof typeof AGENT_STATUS]

export const INVITE_CODE_TYPE = {
  USER: 'user_invite',
  SUB_AGENT: 'sub_agent_invite',
} as const

export type InviteCodeTypeValue =
  (typeof INVITE_CODE_TYPE)[keyof typeof INVITE_CODE_TYPE]

export const INVITE_CODE_STATUS = {
  ENABLED: 1,
  DISABLED: 2,
  REVOKED: 3,
  EXHAUSTED: 4,
} as const

export type InviteCodeStatusValue =
  (typeof INVITE_CODE_STATUS)[keyof typeof INVITE_CODE_STATUS]

export const AFFILIATE_SOURCE_TYPE = {
  REGISTER_INVITER: 'register_inviter',
  REGISTER_INVITEE: 'register_invitee',
  TOPUP: 'topup',
  SUBSCRIPTION: 'subscription',
  REDEMPTION: 'redemption',
  MANUAL_TOPUP: 'manual_topup',
} as const

export type AffiliateSourceTypeValue =
  (typeof AFFILIATE_SOURCE_TYPE)[keyof typeof AFFILIATE_SOURCE_TYPE]

export const COMMISSION_STATUS = {
  SETTLED: 1,
  PENDING: 2,
  REVERSED: 3,
} as const

export type CommissionStatusValue =
  (typeof COMMISSION_STATUS)[keyof typeof COMMISSION_STATUS]

export const APPLICATION_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const

export type ApplicationStatusValue =
  (typeof APPLICATION_STATUS)[keyof typeof APPLICATION_STATUS]

export const PAYOUT_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  PAID: 'paid',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const

export type PayoutStatusValue =
  (typeof PAYOUT_STATUS)[keyof typeof PAYOUT_STATUS]

export const PAYOUT_METHOD = {
  ALIPAY: 'alipay',
  WECHAT: 'wechat',
  PERSONAL_BANK: 'personal_bank',
  CORPORATE_BANK: 'corporate_bank',
  USDT: 'usdt',
} as const

export type PayoutMethodValue =
  (typeof PAYOUT_METHOD)[keyof typeof PAYOUT_METHOD]

export const INVOICE_TYPE = {
  NONE: 'none',
  VAT_NORMAL: 'vat_normal',
  VAT_SPECIAL: 'vat_special',
} as const

export type InvoiceTypeValue = (typeof INVOICE_TYPE)[keyof typeof INVOICE_TYPE]

export const INVOICE_STATUS = {
  NOT_REQUIRED: 'not_required',
  PENDING: 'pending',
  RECEIVED: 'received',
} as const

export type InvoiceStatusValue =
  (typeof INVOICE_STATUS)[keyof typeof INVOICE_STATUS]

export const ALLOCATION_SOURCE_POOL = {
  WALLET: 'wallet',
  AFF_QUOTA: 'aff_quota',
} as const

export type AllocationSourcePoolValue =
  (typeof ALLOCATION_SOURCE_POOL)[keyof typeof ALLOCATION_SOURCE_POOL]

export const ALLOCATION_STATUS = {
  COMPLETED: 1,
} as const

export const MAX_AGENT_DEPTH_LIMIT = 5
export const MAX_COMMISSION_RATE = 0.5
export const MAX_COMMISSION_PERCENT = 50
export const MAX_ENTERPRISE_CODES_LIMIT = 1000
export const MAX_ENTERPRISE_SEATS_LIMIT = 200

// ============================================================================
// Shared Envelopes
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  message_key?: string
  message_params?: Record<string, unknown>
  data?: T
}

export interface PagedResult<T> {
  items: T[]
  page: number
  page_size: number
  total: number
}

// ============================================================================
// Admin Agent & Affiliate DTOs
// ============================================================================

export interface AgentProfileDTO {
  id: number
  user_id: number
  username?: string
  display_name?: string
  user_status?: number
  agent_type: string
  status: number
  tier: number
  parent_agent_id: number
  parent_agent_name?: string
  max_sub_agent_depth: number
  effective_max_sub_tier: number
  can_create_sub_agent: boolean
  commission_rates: Record<number, number>
  commission_rates_json: string
  default_invitee_group: string
  total_sub_agents: number
  total_team_users: number
  total_commission_quota: number
  remark: string
  company_name?: string
  tax_id?: string
  contact_name?: string
  contact_phone?: string
  contact_email?: string
  contract_code?: string
  contract_expires_at?: number
  brand_name?: string
  brand_logo_url?: string
  brand_welcome_text?: string
  brand_support_contact?: string
  settlement_bank_name?: string
  settlement_bank_branch?: string
  settlement_bank_account?: string
  settlement_account_name?: string
  default_invoice_type?: string
  max_invite_codes?: number
  effective_max_codes?: number
  max_team_seats?: number
  effective_max_seats?: number
  can_allocate_quota?: boolean
  allocation_single_cap?: number
  effective_allocation_single_cap?: number
  allocation_daily_cap?: number
  effective_allocation_daily_cap?: number
  webhook_enabled?: boolean
  webhook_url?: string
  webhook_secret_configured?: boolean
  webhook_events?: string[]
  webhook_last_status?: number
  webhook_last_error?: string
  webhook_last_sent_at?: number
  created_at: number
  updated_at: number
}

export interface AdminAgentLeaderboardItem {
  user_id: number
  username: string
  display_name: string
  agent_type: string
  company_name?: string
  tier: number
  status: number
  total_sub_agents: number
  total_team_users: number
  total_commission_quota: number
}

export interface AdminAffiliateOverviewResponse {
  total_agents: number
  active_agents: number
  personal_agents: number
  enterprise_agents: number
  agents_by_tier: Record<string, number>
  total_invited_users: number
  total_active_codes: number
  total_settled_quota: number
  total_pending_liability: number
  total_reversed_quota: number
  pending_applications: number
  pending_payouts_count: number
  pending_payouts_quota: number
  total_paid_payout_quota: number
  total_allocated_quota: number
  leaderboard: AdminAgentLeaderboardItem[]
}

export interface AdminCreateAgentRequest {
  user_id: number
  agent_type?: string
  tier?: number
  parent_agent_id?: number
  status?: number
  max_sub_agent_depth?: number
  can_create_sub_agent?: boolean
  commission_rates?: Record<number, number>
  default_invitee_group?: string
  remark?: string
  company_name?: string
  tax_id?: string
  contact_name?: string
  contact_phone?: string
  contact_email?: string
  contract_code?: string
  contract_expires_at?: number
  brand_name?: string
  brand_logo_url?: string
  brand_welcome_text?: string
  brand_support_contact?: string
  settlement_bank_name?: string
  settlement_bank_branch?: string
  settlement_bank_account?: string
  settlement_account_name?: string
  default_invoice_type?: string
  max_invite_codes?: number
  max_team_seats?: number
  can_allocate_quota?: boolean
  allocation_single_cap?: number
  allocation_daily_cap?: number
}

export interface AdminUpdateAgentRequest {
  agent_type?: string
  tier?: number
  parent_agent_id?: number
  status?: number
  max_sub_agent_depth?: number
  can_create_sub_agent?: boolean
  commission_rates?: Record<number, number>
  clear_rates?: boolean
  default_invitee_group?: string
  remark?: string
  company_name?: string
  tax_id?: string
  contact_name?: string
  contact_phone?: string
  contact_email?: string
  contract_code?: string
  contract_expires_at?: number
  brand_name?: string
  brand_logo_url?: string
  brand_welcome_text?: string
  brand_support_contact?: string
  settlement_bank_name?: string
  settlement_bank_branch?: string
  settlement_bank_account?: string
  settlement_account_name?: string
  default_invoice_type?: string
  max_invite_codes?: number
  max_team_seats?: number
  can_allocate_quota?: boolean
  allocation_single_cap?: number
  allocation_daily_cap?: number
}

export interface UserLineageNodeDTO {
  user_id: number
  username: string
  display_name: string
  status: number
  depth: number
  is_agent: boolean
  agent_type?: string
  company_name?: string
  agent_tier: number
  agent_status: number
  aff_count: number
  team_user_count: number
}

export interface AffiliateTeamMemberDTO {
  user_id: number
  username: string
  display_name: string
  email_masked?: string
  status: number
  depth: number
  inviter_id: number
  is_agent: boolean
  agent_type?: string
  company_name?: string
  agent_tier: number
  agent_status: number
  can_create_sub_agent: boolean
  direct_invite_count: number
  team_user_count: number
  sub_agent_count: number
  commission_contributed: number
  has_children: boolean
  created_at: number
}

export interface AdminUserLineageResponse {
  user: UserLineageNodeDTO
  ancestors: UserLineageNodeDTO[]
  direct_children: AffiliateTeamMemberDTO[]
  level_counts: Record<string, number>
}

export interface InviteCodeDTO {
  id: number
  code: string
  owner_user_id: number
  owner_username?: string
  owner_display_name?: string
  operator_user_id: number
  operator_username?: string
  code_type: string
  label: string
  status: number
  max_uses: number
  used_count: number
  expires_at: number
  grant_agent_tier: number
  grant_commission_rates: Record<number, number>
  grant_can_create_sub_agent: boolean
  invitee_group: string
  extra_invitee_quota: number
  created_at: number
  updated_at: number
}

export interface AffiliateCommissionDTO {
  id: number
  event_key: string
  beneficiary_user_id: number
  beneficiary_username?: string
  source_user_id: number
  source_username?: string
  source_type: string
  source_ref: string
  invite_code_id: number
  level: number
  base_quota: number
  rate: number
  commission_quota: number
  status: number
  remark: string
  created_at: number
  settled_at: number
}

export interface AffiliateCommissionListResult extends PagedResult<AffiliateCommissionDTO> {
  total_settled_quota: number
  total_reversed_quota: number
}

export interface CommissionReversalResult {
  commission_id: number
  beneficiary_user_id: number
  commission_quota: number
  deducted_aff_quota: number
  deducted_wallet_quota: number
  unrecovered_quota: number
}

export interface AdminReverseCommissionRequest {
  reason?: string
  deduct_wallet_on_shortfall?: boolean
}

// ============================================================================
// Applications & KYB Review DTOs
// ============================================================================

export interface AgentApplicationDTO {
  id: number
  user_id: number
  username?: string
  display_name?: string
  apply_type: string
  is_upgrade: boolean
  status: string
  company_name: string
  tax_id: string
  contact_name: string
  contact_phone: string
  contact_email: string
  business_scope: string
  expected_monthly_volume: string
  brand_name: string
  brand_logo_url: string
  brand_welcome_text: string
  brand_support_contact: string
  settlement_bank_name: string
  settlement_bank_branch: string
  settlement_bank_account: string
  settlement_account_name: string
  invoice_type: string
  remark: string
  reviewed_by: number
  reviewed_by_username?: string
  reviewed_at: number
  review_note: string
  created_at: number
  updated_at: number
}

export interface AdminApproveApplicationRequest {
  tier?: number
  parent_agent_id?: number
  max_sub_agent_depth?: number
  can_create_sub_agent?: boolean
  commission_rates?: Record<number, number>
  default_invitee_group?: string
  contract_code?: string
  contract_expires_at?: number
  max_invite_codes?: number
  max_team_seats?: number
  can_allocate_quota?: boolean
  allocation_single_cap?: number
  allocation_daily_cap?: number
  review_note?: string
}

export interface AgentApplicationReviewResult {
  application: AgentApplicationDTO
  agent: AgentProfileDTO
}

// ============================================================================
// Payouts & Corporate Invoicing DTOs
// ============================================================================

export interface AffiliatePayoutDTO {
  id: number
  payout_no: string
  user_id: number
  username?: string
  company_name?: string
  submitted_by_user_id: number
  submitted_by_username?: string
  agent_type: string
  quota_amount: number
  fee_quota: number
  cash_amount: number
  currency: string
  payout_method: string
  account_name: string
  account_no: string
  bank_name: string
  bank_branch: string
  invoice_type: string
  invoice_title: string
  invoice_tax_id: string
  invoice_status: string
  invoice_no: string
  status: string
  user_remark: string
  review_note: string
  payment_reference: string
  reviewed_by: number
  reviewed_by_username?: string
  reviewed_at: number
  paid_by: number
  paid_by_username?: string
  paid_at: number
  created_at: number
  updated_at: number
}

export interface AffiliatePayoutListResult extends PagedResult<AffiliatePayoutDTO> {
  total_escrowed_quota: number
  total_paid_quota: number
}

export interface AdminPayoutActionRequest {
  review_note?: string
  payment_reference?: string
  invoice_status?: string
  invoice_no?: string
  confirm_invoice_received?: boolean
}

export interface AdminPayoutInvoiceRequest {
  invoice_status?: string
  invoice_no?: string
}

// ============================================================================
// Enterprise Quota Allocations Audit DTOs
// ============================================================================

export interface QuotaAllocationDTO {
  id: number
  allocation_no: string
  agent_user_id: number
  agent_username?: string
  company_name?: string
  operator_user_id: number
  operator_username?: string
  target_user_id: number
  target_username?: string
  source_pool: string
  quota_amount: number
  idempotency_key: string
  status: number
  remark: string
  created_at: number
}

// ============================================================================
// Query Filter Params
// ============================================================================

export interface AdminAgentListParams {
  keyword?: string
  agent_type?: string
  tier?: number
  status?: number
  parent_agent_id?: number
  p?: number
  page_size?: number
}

export interface AdminAgentApplicationListParams {
  apply_type?: string
  status?: string
  keyword?: string
  p?: number
  page_size?: number
}

export interface AdminAffiliatePayoutListParams {
  user_id?: number
  agent_type?: string
  status?: string
  payout_method?: string
  invoice_status?: string
  keyword?: string
  p?: number
  page_size?: number
}

export interface AdminQuotaAllocationListParams {
  agent_user_id?: number
  target_user_id?: number
  source_pool?: string
  start_timestamp?: number
  end_timestamp?: number
  p?: number
  page_size?: number
}

export interface AdminInviteCodeListParams {
  owner_user_id?: number
  code_type?: string
  status?: number
  keyword?: string
  p?: number
  page_size?: number
}

export interface AdminCommissionListParams {
  beneficiary_user_id?: number
  source_user_id?: number
  source_type?: string
  level?: number
  status?: number
  start_timestamp?: number
  end_timestamp?: number
  p?: number
  page_size?: number
}

export type AdminStatementExportType = 'commissions' | 'payouts' | 'allocations'

export interface AdminStatementExportParams {
  type: AdminStatementExportType
  agent_user_id?: number
  month?: string
  start_timestamp?: number
  end_timestamp?: number
}

export interface AgentUserCandidate {
  id: number
  username: string
  display_name: string
  status: number
  group: string
}
