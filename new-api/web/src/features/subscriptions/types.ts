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
import { z } from 'zod'

// ============================================================================
// Subscription Plan Schema & Types
// ============================================================================

export const quotaWindowSpecSchema = z.object({
  key: z.string(),
  label: z.string().optional(),
  window_type: z.enum(['rolling_5h', 'daily', 'weekly', 'monthly', 'custom']),
  reset_mode: z.enum(['from_first_use', 'calendar', 'fixed_interval']),
  duration_seconds: z.number().int().nonnegative(),
  quota_limit: z.number().nonnegative(),
})

export type QuotaWindowSpec = z.infer<typeof quotaWindowSpecSchema>

export const userSubscriptionWindowSchema = z.object({
  id: z.number().optional(),
  user_subscription_id: z.number().optional(),
  window_key: z.string(),
  label: z.string().optional(),
  window_type: z.string(),
  reset_mode: z.string(),
  duration_seconds: z.number(),
  quota_limit: z.number(),
  quota_used: z.number(),
  window_start_at: z.number(),
  window_reset_at: z.number(),
})

export type UserSubscriptionWindow = z.infer<
  typeof userSubscriptionWindowSchema
>

export const subscriptionPlanSchema = z.object({
  id: z.number(),
  title: z.string(),
  subtitle: z.string().optional(),
  price_amount: z.number(),
  currency: z.string().default('USD'),
  duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
  duration_value: z.number(),
  custom_seconds: z.number().optional(),
  quota_reset_period: z.enum(['never', 'daily', 'weekly', 'monthly', 'custom']),
  quota_reset_custom_seconds: z.number().optional(),
  enabled: z.boolean(),
  sort_order: z.number(),
  allow_balance_pay: z.boolean().optional().default(true),
  allow_wallet_overflow: z.boolean().optional().default(true),
  max_purchase_per_user: z.number(),
  total_amount: z.number(),
  required_plan_id: z.number().int().nonnegative().optional(),
  upgrade_group: z.string().optional(),
  downgrade_group: z.string().optional(),
  stripe_price_id: z.string().optional(),
  creem_product_id: z.string().optional(),
  waffo_pancake_product_id: z.string().optional(),
  plan_group_key: z.string().optional(),
  tier_level: z.number().int().optional(),
  scope_type: z.enum(['all', 'route_groups']).optional(),
  route_groups: z.array(z.string()).optional(),
  allowed_models: z.array(z.string()).optional(),
  quota_windows: z.array(quotaWindowSpecSchema).optional(),
  renewal_mode: z.enum(['extend', 'stack']).optional(),
  max_active_per_user: z.number().int().nonnegative().optional(),
  exhausted_policy: z
    .enum(['fallback_next_or_wallet', 'fallback_subscription_only', 'block'])
    .optional(),
  required_plan_group_key: z.string().optional(),
  billing_ratio_override: z.number().nullable().optional(),
})

export type SubscriptionPlan = z.infer<typeof subscriptionPlanSchema>

export interface PlanRecord {
  plan: SubscriptionPlan
}

// ============================================================================
// User Subscription Schema & Types
// ============================================================================

export const userSubscriptionSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  plan_id: z.number(),
  status: z.string(),
  source: z.string().optional(),
  start_time: z.number(),
  end_time: z.number(),
  amount_total: z.number(),
  amount_used: z.number(),
  price_amount: z.number().optional(),
  upgrade_group: z.string().optional(),
  next_reset_time: z.number().optional(),
  plan_group_key: z.string().optional(),
  tier_level: z.number().optional(),
  scope_type: z.string().optional(),
  route_groups: z.array(z.string()).optional(),
  allowed_models: z.array(z.string()).optional(),
  exhausted_policy: z.string().optional(),
  billing_ratio_override: z.number().nullable().optional(),
  windows: z.array(userSubscriptionWindowSchema).optional(),
})

export type UserSubscription = z.infer<typeof userSubscriptionSchema>

export interface UserSubscriptionRecord {
  subscription: UserSubscription
  plan_title?: string
  plan_price?: number
}

export interface AdminUserSubscriptionItem {
  subscription: UserSubscription
  username: string
  user_email: string
  plan_title: string
  plan_price: number
}

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface PlanPayload {
  plan: Partial<SubscriptionPlan>
}

export interface SubscriptionPayRequest {
  plan_id: number
  payment_method?: string
  action_type?: 'purchase' | 'renew' | 'upgrade'
  target_subscription_id?: number
  upgrade_from_subscription_id?: number
}

export interface SubscriptionCheckoutPreview {
  action_type: 'purchase' | 'renew' | 'upgrade'
  target_plan_id: number
  target_plan_title: string
  target_price: number
  target_subscription_id?: number
  source_subscription_id?: number
  source_plan_id?: number
  source_plan_title?: string
  source_price?: number
  remaining_time_ratio?: number
  remaining_quota_ratio?: number
  effective_ratio?: number
  credit_amount: number
  payable_amount: number
  balance_quota: number
  current_end_time?: number
  new_end_time?: number
  scope_type: string
  route_groups: string[]
  allowed_models: string[]
  quota_windows: QuotaWindowSpec[]
}

export interface SubscriptionUpgradePreview {
  target_plan_id: number
  target_plan_title: string
  target_price: number
  source_subscription_id: number
  source_plan_id: number
  source_plan_title: string
  source_price: number
  remaining_time_ratio: number
  remaining_quota_ratio: number
  effective_ratio: number
  credit_amount: number
  payable_amount: number
  balance_quota: number
}

export interface SubscriptionPayResponse {
  success: boolean
  message?: string
  data?: {
    // Stripe-style hosted checkout link.
    pay_link?: string
    // Waffo Pancake / Creem hosted checkout URL.
    checkout_url?: string
    // Pancake-only: order metadata + self-service buyer session token,
    // surfaced for future flows (refund / cancel from new-api's own UI).
    session_id?: string
    expires_at?: number | string
    order_id?: string
    token?: string
    token_expires_at?: number | string
  }
  url?: string
}

export interface CreateUserSubscriptionRequest {
  plan_id: number
}

export interface ResetUserSubscriptionsRequest {
  plan_id: number
  advance_reset_time: boolean
}

export interface ResetPlanSubscriptionsRequest {
  advance_reset_time: boolean
}

export interface SubscriptionResetResult {
  plan_id: number
  matched_count: number
  reset_count: number
  user_count: number
  advance_reset_time: boolean
}

// ============================================================================
// Self Subscription Data (user-facing)
// ============================================================================

export interface SelfSubscriptionData {
  billing_preference: string
  subscriptions: UserSubscriptionRecord[]
  all_subscriptions: UserSubscriptionRecord[]
}

// ============================================================================
// Dialog Types
// ============================================================================

export type SubscriptionsDialogType =
  | 'create'
  | 'update'
  | 'toggle-status'
  | 'reset-subscriptions'
