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
export type RouteGroupVisibility = 'public' | 'private'
export type GroupLifecycleStatus = 'active' | 'archived'
export type UserGroupRoutePolicy = 'public_plus_extra' | 'whitelist_only'

export type RouteGroupItem = {
  id: string
  display_name: string
  description: string
  base_ratio: number
  visibility: RouteGroupVisibility
  auto_enabled: boolean
  auto_priority: number
  rate_limit_max: number
  rate_limit_success: number
  status: GroupLifecycleStatus
  sort_order: number
  created_at?: number
  updated_at?: number
  channel_count: number
  model_count: number
  grant_count: number
  subscription_count: number
}

export type AutoRoutingSettings = {
  auto_route_order: string[]
  default_use_auto_group: boolean
  max_token_auto_groups: number
  auto_enabled_for_all: boolean
}

export type RouteGroupListPayload = {
  route_groups: RouteGroupItem[]
  auto_settings: AutoRoutingSettings
}

export type RouteGroupReferenceReport = {
  id: string
  user_groups?: number
  channels?: number
  tokens?: number
  plans?: number
  active_subscriptions?: number
  grants?: number
  details?: Array<{ kind: string; count: number; items?: string[] }>
}

export type UserRouteGrantDetail = {
  user_id: number
  username: string
  display_name: string
  role: number
  status: number
  route_group_id: string
  route_group_name?: string
  granted: boolean
  expires_at: number
  granted_by: number
  note: string
  created_at: number
}

export type UserGroupItem = {
  id: string
  display_name: string
  description: string
  default_route_group_id: string
  route_policy: UserGroupRoutePolicy
  allowed_route_groups: string[]
  route_ratio_overrides: Record<string, number>
  topup_ratio: number
  allow_auto_route: boolean
  rate_limit_max: number
  rate_limit_success: number
  status: GroupLifecycleStatus
  sort_order: number
  created_at?: number
  updated_at?: number
  user_count: number
  invite_code_count: number
  agent_default_count: number
}

export type UserGroupReferenceReport = {
  id: string
  users: number
  invite_codes: number
  agent_profiles: number
}

export type UserGroupTransferRoute = {
  group: string
  name?: string
  ratio: number
  models?: string[]
}

export type UserGroupTransferAccess = {
  default_route_group_id: string
  topup_ratio: number
  routes: UserGroupTransferRoute[]
  subscription_groups: string[]
}

export type UserGroupTransferKeyImpact = {
  id: number
  name: string
  before: string[]
  after: string[]
}

export type UserGroupTransferMember = {
  id: number
  username: string
  from: string
  before: UserGroupTransferAccess
  after: UserGroupTransferAccess
  keys: UserGroupTransferKeyImpact[]
  key_count: number
}

export type UserGroupTransferPreview = {
  members: UserGroupTransferMember[]
  target: string
  version: string
}

export type RouteEntitlement = {
  route_group_id: string
  display_name: string
  description?: string
  base_ratio: number
  effective_ratio: number
  visibility: RouteGroupVisibility
  status: GroupLifecycleStatus
  auto_enabled: boolean
  rate_limit_max: number
  rate_limit_success: number
  sort_order: number
  sources: string[]
  primary_source: string
  grant_expires_at?: number
  covered_by_sub_ids?: number[]
}

export type SubscriptionWindowProgress = {
  id?: number
  user_subscription_id?: number
  window_key: string
  label: string
  window_type: string
  reset_mode: string
  duration_seconds: number
  quota_limit: number
  quota_used: number
  window_start_at: number
  window_reset_at: number
  updated_at?: number
}

export type ActiveSubscriptionEntitlement = {
  id: number
  plan_id: number
  amount_total: number
  amount_used: number
  start_time: number
  end_time: number
  status: string
  scope_type: string
  route_groups: string[]
  allowed_models: string[]
  exhausted_policy: string
  billing_ratio_override?: number | null
  windows?: SubscriptionWindowProgress[]
}

export type UserEntitlementPayload = {
  user_id: number
  user_role: number
  user_group_id: string
  user_group_name: string
  route_policy: UserGroupRoutePolicy
  default_route_group_id: string
  topup_ratio: number
  allow_auto_route: boolean
  auto_description?: string
  routes: Record<string, RouteEntitlement>
  ordered_routes: RouteEntitlement[]
  auto_order: string[]
  active_subscriptions: ActiveSubscriptionEntitlement[]
}

export type GroupSelectOption = {
  value: string
  label: string
  description?: string
  ratio?: number
  visibility?: RouteGroupVisibility
  status?: GroupLifecycleStatus
  archived?: boolean
}
