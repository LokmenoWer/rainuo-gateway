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
import { api } from '@/lib/api'

import type {
  ApiResponse,
  PlanRecord,
  PlanPayload,
  UserSubscriptionRecord,
  CreateUserSubscriptionRequest,
  ResetUserSubscriptionsRequest,
  ResetPlanSubscriptionsRequest,
  SubscriptionResetResult,
  SubscriptionPayResponse,
  SubscriptionPayRequest,
  SubscriptionUpgradePreview,
  SubscriptionCheckoutPreview,
  AdminUserSubscriptionItem,
  UserSubscription,
  SelfSubscriptionData,
} from './types'

// ============================================================================
// Admin Plan Management
// ============================================================================

export async function getAdminPlans(): Promise<ApiResponse<PlanRecord[]>> {
  const res = await api.get('/api/subscription/admin/plans')
  return res.data
}

export async function createPlan(
  data: PlanPayload
): Promise<ApiResponse<PlanRecord>> {
  const res = await api.post('/api/subscription/admin/plans', data)
  return res.data
}

export async function updatePlan(
  id: number,
  data: PlanPayload
): Promise<ApiResponse<PlanRecord>> {
  const res = await api.put(`/api/subscription/admin/plans/${id}`, data)
  return res.data
}

export async function patchPlanStatus(
  id: number,
  enabled: boolean
): Promise<ApiResponse> {
  const res = await api.patch(`/api/subscription/admin/plans/${id}`, {
    enabled,
  })
  return res.data
}

// ============================================================================
// Admin User Subscription Management
// ============================================================================

export async function getUserSubscriptions(
  userId: number
): Promise<ApiResponse<UserSubscriptionRecord[]>> {
  const res = await api.get(
    `/api/subscription/admin/users/${userId}/subscriptions`
  )
  return res.data
}

export async function createUserSubscription(
  userId: number,
  data: CreateUserSubscriptionRequest
): Promise<ApiResponse<{ message?: string }>> {
  const res = await api.post(
    `/api/subscription/admin/users/${userId}/subscriptions`,
    data
  )
  return res.data
}

export async function invalidateUserSubscription(
  subId: number
): Promise<ApiResponse<{ message?: string }>> {
  const res = await api.post(
    `/api/subscription/admin/user_subscriptions/${subId}/invalidate`
  )
  return res.data
}

export async function deleteUserSubscription(
  subId: number
): Promise<ApiResponse> {
  const res = await api.delete(
    `/api/subscription/admin/user_subscriptions/${subId}`
  )
  return res.data
}

export async function resetUserSubscriptionsByPlan(
  userId: number,
  data: ResetUserSubscriptionsRequest
): Promise<ApiResponse<SubscriptionResetResult>> {
  const res = await api.post(
    `/api/subscription/admin/users/${userId}/subscriptions/reset`,
    data
  )
  return res.data
}

export async function resetPlanSubscriptions(
  planId: number,
  data: ResetPlanSubscriptionsRequest
): Promise<ApiResponse<SubscriptionResetResult>> {
  const res = await api.post(
    `/api/subscription/admin/plans/${planId}/subscriptions/reset`,
    data
  )
  return res.data
}

// ============================================================================
// User-facing Subscription Payment
// ============================================================================

export async function paySubscriptionStripe(
  data: SubscriptionPayRequest
): Promise<SubscriptionPayResponse> {
  const res = await api.post('/api/subscription/stripe/pay', data)
  return res.data
}

export async function paySubscriptionCreem(
  data: SubscriptionPayRequest
): Promise<SubscriptionPayResponse> {
  const res = await api.post('/api/subscription/creem/pay', data)
  return res.data
}

export async function paySubscriptionWaffoPancake(
  data: SubscriptionPayRequest
): Promise<SubscriptionPayResponse> {
  const res = await api.post('/api/subscription/waffo-pancake/pay', data)
  return res.data
}

export async function paySubscriptionBalance(
  data: SubscriptionPayRequest
): Promise<SubscriptionPayResponse> {
  const res = await api.post('/api/subscription/balance/pay', data)
  return res.data
}

export async function previewSubscriptionUpgrade(data: {
  plan_id: number
  upgrade_from_subscription_id: number
}): Promise<ApiResponse<SubscriptionUpgradePreview>> {
  const res = await api.post('/api/subscription/upgrade/preview', data)
  return res.data
}

export async function previewSubscriptionCheckout(data: {
  plan_id: number
  action_type?: 'purchase' | 'renew' | 'upgrade'
  target_subscription_id?: number
}): Promise<ApiResponse<SubscriptionCheckoutPreview>> {
  const res = await api.post('/api/subscription/checkout/preview', data)
  return res.data
}

export async function checkoutSubscriptionBalance(data: {
  plan_id: number
  action_type?: 'purchase' | 'renew' | 'upgrade'
  target_subscription_id?: number
}): Promise<ApiResponse> {
  const res = await api.post('/api/subscription/checkout/balance', data)
  return res.data
}

export async function getAdminAllUserSubscriptions(params: {
  keyword?: string
  plan_id?: number
  route_group_id?: string
  status?: string
  p?: number
  page_size?: number
}): Promise<
  ApiResponse<{
    items: AdminUserSubscriptionItem[]
    total: number
    page: number
    page_size: number
  }>
> {
  const res = await api.get('/api/subscription/admin/user_subscriptions', {
    params: {
      keyword: params.keyword || undefined,
      plan_id: params.plan_id || undefined,
      route_group_id: params.route_group_id || undefined,
      status: params.status || undefined,
      p: params.p ?? 1,
      page_size: params.page_size ?? 20,
    },
  })
  return res.data
}

export async function extendAdminUserSubscription(
  subId: number,
  data: {
    duration_unit: string
    duration_value: number
    custom_seconds?: number
  }
): Promise<ApiResponse<UserSubscription>> {
  const res = await api.post(
    `/api/subscription/admin/user_subscriptions/${subId}/extend`,
    data
  )
  return res.data
}

export async function resetAdminUserSubscriptionWindows(
  subId: number,
  data: {
    window_keys?: string[]
    advance_reset_time?: boolean
  }
): Promise<ApiResponse<UserSubscription>> {
  const res = await api.post(
    `/api/subscription/admin/user_subscriptions/${subId}/reset_windows`,
    data
  )
  return res.data
}

// Mints a Pancake OnetimeProduct (see controller for the OnetimeProduct vs
// SubscriptionProduct rationale) using persisted creds + StoreID.
export async function createWaffoPancakeSubscriptionProduct(data: {
  name: string
  amount: string
}): Promise<
  ApiResponse<{ product_id: string; product_name: string; store_id: string }>
> {
  const res = await api.post(
    '/api/option/waffo-pancake/subscription-product',
    data
  )
  return res.data
}

// Returns the OnetimeProducts in the saved Pancake store; empty when the
// gateway isn't fully configured.
export async function listWaffoPancakeSubscriptionProductOptions(): Promise<
  ApiResponse<{
    store_id: string
    products: { id: string; name: string; status: string }[]
  }>
> {
  const res = await api.get(
    '/api/option/waffo-pancake/subscription-product-options'
  )
  return res.data
}

export async function paySubscriptionEpay(
  data: SubscriptionPayRequest & { payment_method: string }
): Promise<SubscriptionPayResponse & { url?: string }> {
  const res = await api.post('/api/subscription/epay/pay', data)
  return {
    ...res.data,
    url: res.data.url || (res as unknown as { url?: string }).url,
  }
}

// ============================================================================
// User Self Subscriptions
// ============================================================================

export async function getSelfSubscriptions(): Promise<
  ApiResponse<UserSubscriptionRecord[]>
> {
  const res = await api.get('/api/subscription/self')
  return res.data
}

export async function getSelfSubscriptionFull(): Promise<
  ApiResponse<SelfSubscriptionData>
> {
  const res = await api.get('/api/subscription/self')
  return res.data
}

export async function getPublicPlans(): Promise<ApiResponse<PlanRecord[]>> {
  const res = await api.get('/api/subscription/plans')
  return res.data
}

export async function updateBillingPreference(
  preference: string
): Promise<ApiResponse<{ billing_preference?: string }>> {
  const res = await api.put('/api/subscription/self/preference', {
    billing_preference: preference,
  })
  return res.data
}

export async function getGroups(): Promise<ApiResponse<string[]>> {
  try {
    const v2 = await api.get<
      ApiResponse<{
        route_groups?: Array<{ id: string; status?: string }>
      }>
    >('/api/route_group/')
    const list = v2.data?.data?.route_groups
    if (v2.data?.success && Array.isArray(list) && list.length > 0) {
      return {
        success: true,
        message: '',
        data: list
          .filter((item) => item.status !== 'archived')
          .map((item) => item.id),
      }
    }
  } catch {
    // Fall back to /api/group when /api/route_group/ is unavailable or unmocked.
  }
  const res = await api.get('/api/group')
  return res.data
}
