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
export type PoolQuotaWindow = {
  window: string
  utilization: number
  resets_at?: string | null
  remaining_seconds: number
  estimated_exhaust_seconds?: number | null
  estimated_exhaust_at?: string | null
  exhausts_before_reset: boolean
  used_requests?: number
  limit_requests?: number
}

export type PoolAccountQuotaWindows = {
  source?: string
  updated_at?: string | null
  five_hour?: PoolQuotaWindow | null
  seven_day?: PoolQuotaWindow | null
}

export type PoolAccount = {
  id: number
  instance_key?: string
  name: string
  platform: string
  type: string
  status: string
  error_message: string
  schedulable: boolean
  concurrency: number
  current_concurrency: number
  priority: number
  group_ids: number[] | null
  last_used_at: string | null
  rate_limit_reset_at: string | null
  overload_until: string | null
  temp_unschedulable_until: string | null
  temp_unschedulable_reason: string
  quota_windows?: PoolAccountQuotaWindows | null
}

export type PoolGroup = {
  id: number
  name: string
  platform: string
  status: string
}

export type PoolChannel = {
  id: number
  name: string
  status: number
  base_url: string
  session_passthrough: boolean
  session_header_overridden?: boolean
  overridden_session_headers?: string[]
  priority: number
  auto_ban: boolean
  sub2api_group_id?: number
  sub2api_admin_url?: string
  sub2api_admin_api_key_set?: boolean
  instance_key?: string
  circuit_state?: string
  circuit_open_until?: string | null
  available_accounts?: number | null
  total_accounts?: number | null
  pending_unpriced_models?: string[]
}

export type PoolAccountActionType =
  | 'clear-error'
  | 'clear-rate-limit'
  | 'schedulable'
  | 'test'
  | 'refresh'

export type PoolAccountModel = {
  id: string
  display_name?: string
  type?: string
  owned_by?: string
}

export type PoolAccountModelsResponse = {
  success: boolean
  message?: string
  data?: PoolAccountModel[]
}

export type PoolAccountActionResult = {
  action: string
  account_id: number
  instance_key?: string
  success: boolean
  message?: string
  model?: string
  output?: string
  account?: PoolAccount
}

export type PoolAccountActionResponse = {
  success: boolean
  message?: string
  data?: PoolAccountActionResult
}

export type UpdatePoolChannelConfigPayload = {
  sub2api_group_id?: number
  sub2api_admin_url?: string
  sub2api_admin_api_key?: string
  sub2api_admin_api_key_clear?: boolean
}

export type UpdatePoolChannelConfigResponse = {
  success: boolean
  message?: string
  data?: PoolChannel
}

export type SyncPoolChannelModelsResponse = {
  success: boolean
  message?: string
  data?: {
    channel_id: number
    models: string
    auto_added_models: number
    unpriced_models: string[]
    remove_models: string[]
  }
}

export type PoolChannelSettings = {
  header_override?: string
  priority: number
  auto_ban: number
}

export type PoolInstanceStatus = {
  instance_key: string
  admin_url: string
  gateway_url?: string
  configured: boolean
  pool_error: string
  channels: PoolChannel[]
  groups: PoolGroup[]
  accounts: PoolAccount[]
}

export type PoolStatus = {
  configured: boolean
  pool_error: string
  channels: PoolChannel[]
  recommended_channel_settings: PoolChannelSettings
  groups: PoolGroup[]
  accounts: PoolAccount[]
  instances?: PoolInstanceStatus[]
}

export type PoolStatusResponse = {
  success: boolean
  message?: string
  data?: PoolStatus
}

export type PoolMarginRow = {
  channel_id?: number
  channel_name?: string
  model?: string
  account_id?: number
  account_name?: string
  instance_key?: string
  requests: number
  revenue_usd: number
  cost_usd: number
  margin_usd: number
  margin_rate: number | null
}

export type UnmatchedGatewayLogItem = {
  id: number
  created_at: number
  channel_id: number
  channel_name: string
  model_name: string
  request_id: string
  revenue_usd: number
  prompt_tokens: number
  completion_tokens: number
}

export type UnmatchedPoolUsageItem = {
  id: number
  created_at: number
  request_id: string
  account_id?: number
  account_name?: string
  group_id?: number
  model: string
  cost_usd: number
  input_tokens: number
  output_tokens: number
  instance_key?: string
}

export type PoolReconcileReport = {
  window_start: number
  window_end: number
  hours: number
  edge_seconds: number
  quota_per_unit: number
  pool_error?: string
  totals: PoolMarginRow
  by_channel_model: PoolMarginRow[]
  by_channel: PoolMarginRow[]
  by_model: PoolMarginRow[]
  by_account: PoolMarginRow[]
  gateway_logs_without_id_count: number
  unmatched_gateway_logs: UnmatchedGatewayLogItem[]
  unmatched_pool_usages: UnmatchedPoolUsageItem[]
  records_upserted: number
}

export type PoolReconcileResponse = {
  success: boolean
  message?: string
  data?: PoolReconcileReport
}

export type ImportPoolAccountsPayload = {
  instance_key?: string
  channel_id?: number
  group_id?: number
  contents: string[]
  update_existing: boolean
  concurrency?: number
  priority?: number
}

export type PoolImportItemAction = 'created' | 'updated' | 'skipped' | 'failed'

export type PoolImportItem = {
  index: number
  name?: string
  email?: string
  action: PoolImportItemAction
  account_id?: number
  message?: string
}

export type PoolImportMessage = {
  index: number
  name?: string
  message: string
}

export type PoolImportResult = {
  instance_key?: string
  group_ids?: number[]
  total: number
  created: number
  updated: number
  skipped: number
  failed: number
  items?: PoolImportItem[]
  warnings?: PoolImportMessage[]
  errors?: PoolImportMessage[]
}

export type PoolImportAccountsResponse = {
  success: boolean
  message?: string
  data?: PoolImportResult
}
