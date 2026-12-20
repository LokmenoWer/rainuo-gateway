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
export interface AffiliateApiResponse<T = unknown> {
  success: boolean
  message: string
  data?: T
}

export interface PagedResult<T> {
  items: T[]
  page: number
  page_size: number
  total: number
}

export type AgentType = 'personal' | 'enterprise'
export type AgentApplicationStatus = 'pending' | 'approved' | 'rejected'
export type AgentMemberRole = 'owner' | 'manager' | 'sales' | 'finance'
export type DelegatedMemberRole = 'manager' | 'sales' | 'finance'
export type QuotaAllocationPool = 'wallet' | 'aff_quota'
export type AffiliatePayoutMethod =
  | 'alipay'
  | 'wechat'
  | 'personal_bank'
  | 'corporate_bank'
  | 'usdt'
export type AffiliatePayoutStatus =
  | 'pending'
  | 'approved'
  | 'paid'
  | 'rejected'
  | 'cancelled'
export type AffiliateInvoiceType = 'none' | 'vat_normal' | 'vat_special'
export type AffiliateInvoiceStatus = 'not_required' | 'pending' | 'received'
export type AffiliateWebhookEvent =
  | 'invite.registered'
  | 'commission.settled'
  | 'payout.updated'
  | 'allocation.completed'

export interface AgentProfileDTO {
  id: number
  user_id: number
  username?: string
  display_name?: string
  user_status?: number
  agent_type?: AgentType | string
  status: number
  tier: number
  parent_agent_id: number
  parent_agent_name?: string
  max_sub_agent_depth: number
  effective_max_sub_tier: number
  can_create_sub_agent: boolean
  commission_rates: Record<string, number> | null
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
  default_invoice_type?: AffiliateInvoiceType | string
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

export interface AgentApplicationDTO {
  id: number
  user_id: number
  username?: string
  display_name?: string
  apply_type: AgentType | string
  is_upgrade: boolean
  status: AgentApplicationStatus | string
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
  invoice_type: AffiliateInvoiceType | string
  remark: string
  reviewed_by: number
  reviewed_by_username?: string
  reviewed_at: number
  review_note: string
  created_at: number
  updated_at: number
}

export interface SubmitAgentApplicationRequest {
  apply_type: AgentType
  company_name?: string
  tax_id?: string
  contact_name?: string
  contact_phone?: string
  contact_email?: string
  business_scope?: string
  expected_monthly_volume?: string
  brand_name?: string
  brand_logo_url?: string
  brand_welcome_text?: string
  brand_support_contact?: string
  settlement_bank_name?: string
  settlement_bank_branch?: string
  settlement_bank_account?: string
  settlement_account_name?: string
  invoice_type?: AffiliateInvoiceType | string
  remark?: string
}

export interface AffiliateWorkspaceDTO {
  agent_user_id: number
  is_self: boolean
  role: AgentMemberRole | string
  agent_type: AgentType | string
  agent_status: number
  agent_tier: number
  label: string
  company_name?: string
  brand_name?: string
  permissions: string[]
}

export interface AffiliateOverviewResponse {
  user_id: number
  aff_code: string
  aff_count: number
  aff_quota: number
  aff_history_quota: number
  wallet_quota?: number
  escrowed_payout_quota?: number
  inviter_id: number
  is_agent: boolean
  agent_type?: AgentType | string
  agent: AgentProfileDTO | null
  actor_user_id?: number
  actor_role?: AgentMemberRole | string
  actor_permissions?: string[]
  effective_rates: Record<string, number>
  max_agent_depth: number
  commission_mode: string
  topup_commission_enabled: boolean
  allow_non_agent_invite: boolean
  payment_compliance_confirmed: boolean
  min_transfer_quota: number
  max_codes_per_agent: number
  effective_max_seats?: number
  active_seat_count?: number
  active_code_count: number
  level_counts: Record<string, number>
  sub_agent_count: number
  team_total_users: number
  commission_30d_quota: number
  settled_commission_count: number
  latest_application?: AgentApplicationDTO | null
  personal_apply_enabled?: boolean
  personal_auto_approve?: boolean
  enterprise_apply_enabled?: boolean
  enterprise_branded_signup_enabled?: boolean
  enterprise_quota_allocation_enabled?: boolean
  enterprise_webhook_enabled?: boolean
  payout_enabled?: boolean
  payout_min_quota?: number
  payout_methods?: string[]
  enterprise_require_invoice?: boolean
}

export interface InviteCodeDTO {
  id: number
  code: string
  owner_user_id: number
  owner_username?: string
  owner_display_name?: string
  operator_user_id?: number
  operator_username?: string
  code_type: string
  label: string
  status: number
  max_uses: number
  used_count: number
  expires_at: number
  grant_agent_tier: number
  grant_commission_rates: Record<string, number> | null
  grant_can_create_sub_agent: boolean
  invitee_group: string
  extra_invitee_quota: number
  created_at: number
  updated_at: number
}

export interface CreateInviteCodeRequest {
  code?: string
  code_type: string
  label?: string
  max_uses?: number
  expires_at?: number
  grant_commission_rates?: Record<number, number>
  grant_can_create_sub_agent?: boolean
  invitee_group?: string
  extra_invitee_quota?: number
  operator_user_id?: number
}

export interface UpdateInviteCodeRequest {
  label?: string
  status?: number
  max_uses?: number
  expires_at?: number
}

export interface AffiliateCodeListParams {
  code_type?: string
  status?: number
  operator_user_id?: number
  p?: number
  page_size?: number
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
  agent_type?: AgentType | string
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

export interface AffiliateTeamListParams {
  level?: number
  role?: 'agent' | 'user' | ''
  keyword?: string
  p?: number
  page_size?: number
}

export interface AffiliateTeamTreeParams {
  parent_id?: number
  p?: number
  page_size?: number
}

export interface PromoteSubAgentRequest {
  commission_rates?: Record<number, number>
  can_create_sub_agent?: boolean
  remark?: string
}

export interface UpdateSubAgentRequest {
  status?: number
  commission_rates?: Record<number, number>
  clear_rates?: boolean
  can_create_sub_agent?: boolean
  remark?: string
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

export interface AffiliateCommissionListResult {
  items: AffiliateCommissionDTO[]
  page: number
  page_size: number
  total: number
  total_settled_quota: number
  total_reversed_quota: number
}

export interface AffiliateCommissionListParams {
  source_type?: string
  status?: number
  level?: number
  invite_code_id?: number
  start_timestamp?: number
  end_timestamp?: number
  p?: number
  page_size?: number
}

export interface ChannelCodeMetricsDTO {
  invite_code_id: number
  code: string
  label: string
  code_type: string
  status: number
  operator_user_id: number
  operator_username?: string
  registrations: number
  sub_agents_recruited: number
  active_paying_users: number
  conversion_rate: number
  total_recharged_quota: number
  total_commission_quota: number
}

export interface ChannelOperatorMetricsDTO {
  operator_user_id: number
  operator_username: string
  code_count: number
  registrations: number
  active_paying_users: number
  total_recharged_quota: number
  total_commission_quota: number
}

export interface AffiliateChannelAnalyticsResponse {
  items: ChannelCodeMetricsDTO[]
  page: number
  page_size: number
  total: number
  legacy_code_summary?: ChannelCodeMetricsDTO | null
  by_operator: ChannelOperatorMetricsDTO[]
}

export interface AffiliateChannelAnalyticsParams {
  start_timestamp?: number
  end_timestamp?: number
  operator_user_id?: number
  code_type?: string
  keyword?: string
  p?: number
  page_size?: number
}

export interface AffiliatePayoutDTO {
  id: number
  payout_no: string
  user_id: number
  username?: string
  company_name?: string
  submitted_by_user_id: number
  submitted_by_username?: string
  agent_type: AgentType | string
  quota_amount: number
  fee_quota: number
  cash_amount: number
  currency: string
  payout_method: AffiliatePayoutMethod | string
  account_name: string
  account_no: string
  bank_name: string
  bank_branch: string
  invoice_type: AffiliateInvoiceType | string
  invoice_title: string
  invoice_tax_id: string
  invoice_status: AffiliateInvoiceStatus | string
  invoice_no: string
  status: AffiliatePayoutStatus | string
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

export interface AffiliatePayoutListResult {
  items: AffiliatePayoutDTO[]
  page: number
  page_size: number
  total: number
  total_escrowed_quota: number
  total_paid_quota: number
}

export interface AffiliatePayoutListParams {
  status?: string
  payout_method?: string
  p?: number
  page_size?: number
}

export interface CreateAffiliatePayoutRequest {
  quota_amount: number
  payout_method: string
  account_name: string
  account_no: string
  bank_name?: string
  bank_branch?: string
  invoice_type?: string
  invoice_title?: string
  invoice_tax_id?: string
  user_remark?: string
}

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
  source_pool: QuotaAllocationPool | string
  quota_amount: number
  idempotency_key: string
  status: number
  remark: string
  created_at: number
}

export interface QuotaAllocationListResult {
  items: QuotaAllocationDTO[]
  page: number
  page_size: number
  total: number
  total_allocated_quota: number
  today_allocated_quota: number
  single_cap: number
  daily_cap: number
  can_allocate_quota: boolean
}

export interface QuotaAllocationListParams {
  target_user_id?: number
  source_pool?: string
  start_timestamp?: number
  end_timestamp?: number
  p?: number
  page_size?: number
}

export interface CreateQuotaAllocationRequest {
  target_user_id: number
  source_pool: QuotaAllocationPool
  quota_amount: number
  idempotency_key?: string
  remark?: string
}

export interface StatementSourceBreakdown {
  source_type: string
  count: number
  base_quota: number
  commission_quota: number
  reversed_quota: number
}

export interface StatementLevelBreakdown {
  level: number
  count: number
  commission_quota: number
  reversed_quota: number
}

export interface StatementSubAgentBreakdown {
  user_id: number
  username: string
  display_name: string
  tier: number
  agent_type: string
  team_users: number
  commission_contributed: number
}

export interface AffiliateStatementResponse {
  period_start: number
  period_end: number
  agent_user_id: number
  agent_type: string
  company_name?: string
  commission_settled_quota: number
  commission_settled_count: number
  commission_reversed_quota: number
  commission_reversed_count: number
  net_commission_quota: number
  payout_requested_quota: number
  payout_paid_quota: number
  payout_escrowed_quota: number
  allocation_out_quota: number
  allocation_out_count: number
  current_aff_quota: number
  current_escrowed_quota: number
  by_source_type: StatementSourceBreakdown[]
  by_level: StatementLevelBreakdown[]
  by_invite_code: ChannelCodeMetricsDTO[]
  by_sub_agent: StatementSubAgentBreakdown[]
}

export interface AffiliateStatementParams {
  month?: string
  start_timestamp?: number
  end_timestamp?: number
}

export type AffiliateCSVExportType =
  | 'commissions'
  | 'payouts'
  | 'allocations'
  | 'summary'

export interface AffiliateCSVExportParams extends AffiliateStatementParams {
  type: AffiliateCSVExportType
}

export interface UpdateEnterpriseProfileRequest {
  contact_name?: string
  contact_phone?: string
  contact_email?: string
  brand_name?: string
  brand_logo_url?: string
  brand_welcome_text?: string
  brand_support_contact?: string
  settlement_bank_name?: string
  settlement_bank_branch?: string
  settlement_bank_account?: string
  settlement_account_name?: string
  default_invoice_type?: string
}

export interface EnterpriseMemberDTO {
  id: number
  agent_user_id: number
  member_user_id: number
  username: string
  display_name: string
  role: DelegatedMemberRole | string
  status: number
  remark: string
  added_by: number
  permissions: string[]
  created_at: number
  updated_at: number
}

export interface EnterpriseMemberListResponse {
  items: EnterpriseMemberDTO[]
  max_seats: number
  used_seats: number
}

export interface AddEnterpriseMemberRequest {
  member_user_id?: number
  username?: string
  role: DelegatedMemberRole
  remark?: string
}

export interface UpdateEnterpriseMemberRequest {
  role?: DelegatedMemberRole
  status?: number
  remark?: string
}

export interface EnterpriseWebhookConfigDTO {
  enabled: boolean
  webhook_enabled: boolean
  webhook_url: string
  secret_configured: boolean
  new_secret?: string
  events: string[]
  last_status: number
  last_error: string
  last_sent_at: number
}

export interface UpdateEnterpriseWebhookRequest {
  webhook_enabled?: boolean
  webhook_url?: string
  webhook_secret?: string
  rotate_secret?: boolean
  events?: string[]
}

export interface EnterpriseWebhookTestResult {
  delivered: boolean
  status_code: number
  error?: string
  delivery_id: string
  sent_at: number
}
