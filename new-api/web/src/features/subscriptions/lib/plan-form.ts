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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseQuotaFromDollars, quotaUnitsToDollars } from '@/lib/format'

import type { SubscriptionPlan, PlanPayload } from '../types'

export const quotaWindowFormSchema = z.object({
  key: z.string(),
  label: z.string().optional(),
  window_type: z.enum(['rolling_5h', 'daily', 'weekly', 'monthly', 'custom']),
  reset_mode: z.enum(['from_first_use', 'calendar', 'fixed_interval']),
  duration_seconds: z.coerce.number().min(0),
  quota_limit_dollars: z.coerce.number().min(0),
})

export type QuotaWindowFormRow = z.infer<typeof quotaWindowFormSchema>

export function getPlanFormSchema(t: TFunction) {
  return z.object({
    title: z.string().min(1, t('Please enter plan title')),
    subtitle: z.string().optional(),
    price_amount: z.coerce.number().min(0, t('Please enter amount')),
    duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
    duration_value: z.coerce.number().min(1),
    custom_seconds: z.coerce.number().min(0).optional(),
    quota_reset_period: z.enum([
      'never',
      'daily',
      'weekly',
      'monthly',
      'custom',
    ]),
    quota_reset_custom_seconds: z.coerce.number().min(0).optional(),
    enabled: z.boolean(),
    sort_order: z.coerce.number(),
    allow_balance_pay: z.boolean(),
    allow_wallet_overflow: z.boolean(),
    max_purchase_per_user: z.coerce.number().min(0),
    total_amount: z.coerce.number().min(0),
    required_plan_id: z.number().int().nonnegative(),
    upgrade_group: z.string().optional(),
    downgrade_group: z.string().optional(),
    stripe_price_id: z.string().optional(),
    creem_product_id: z.string().optional(),
    waffo_pancake_product_id: z.string().optional(),
    plan_group_key: z.string().optional(),
    tier_level: z.coerce.number().int().default(0),
    scope_type: z.enum(['all', 'route_groups']).default('all'),
    route_groups: z.array(z.string()).default([]),
    allowed_models: z.array(z.string()).default([]),
    quota_windows: z.array(quotaWindowFormSchema).default([]),
    renewal_mode: z.enum(['extend', 'stack']).default('extend'),
    max_active_per_user: z.coerce.number().int().min(0).default(0),
    exhausted_policy: z
      .enum([
        'fallback_next_or_wallet',
        'fallback_subscription_only',
        'block',
      ])
      .default('fallback_next_or_wallet'),
    required_plan_group_key: z.string().optional(),
    billing_ratio_override: z.string().optional(),
  })
}

export type PlanFormValues = z.infer<ReturnType<typeof getPlanFormSchema>>

export const PLAN_FORM_DEFAULTS: PlanFormValues = {
  title: '',
  subtitle: '',
  price_amount: 0,
  duration_unit: 'month',
  duration_value: 1,
  custom_seconds: 0,
  quota_reset_period: 'never',
  quota_reset_custom_seconds: 0,
  enabled: true,
  sort_order: 0,
  allow_balance_pay: true,
  allow_wallet_overflow: true,
  max_purchase_per_user: 0,
  total_amount: 0,
  required_plan_id: 0,
  upgrade_group: '',
  downgrade_group: '',
  stripe_price_id: '',
  creem_product_id: '',
  waffo_pancake_product_id: '',
  plan_group_key: '',
  tier_level: 0,
  scope_type: 'all',
  route_groups: [],
  allowed_models: [],
  quota_windows: [],
  renewal_mode: 'extend',
  max_active_per_user: 0,
  exhausted_policy: 'fallback_next_or_wallet',
  required_plan_group_key: '',
  billing_ratio_override: '',
}

export function planToFormValues(plan: SubscriptionPlan): PlanFormValues {
  const scopeType =
    plan.scope_type === 'route_groups' ||
    (plan.route_groups && plan.route_groups.length > 0)
      ? 'route_groups'
      : 'all'
  const policy =
    plan.exhausted_policy ||
    (plan.allow_wallet_overflow === false
      ? 'block'
      : 'fallback_next_or_wallet')
  let resolvedRouteGroups: string[] = []
  if (plan.route_groups && plan.route_groups.length > 0) {
    resolvedRouteGroups = plan.route_groups
  } else if (plan.upgrade_group) {
    resolvedRouteGroups = [plan.upgrade_group]
  }
  return {
    title: plan.title || '',
    subtitle: plan.subtitle || '',
    price_amount: Number(plan.price_amount || 0),
    duration_unit: plan.duration_unit || 'month',
    duration_value: Number(plan.duration_value || 1),
    custom_seconds: Number(plan.custom_seconds || 0),
    quota_reset_period: plan.quota_reset_period || 'never',
    quota_reset_custom_seconds: Number(plan.quota_reset_custom_seconds || 0),
    enabled: plan.enabled !== false,
    sort_order: Number(plan.sort_order || 0),
    allow_balance_pay: plan.allow_balance_pay !== false,
    allow_wallet_overflow: policy === 'fallback_next_or_wallet',
    max_purchase_per_user: Number(plan.max_purchase_per_user || 0),
    total_amount: quotaUnitsToDollars(Number(plan.total_amount || 0)),
    required_plan_id: plan.required_plan_id ?? 0,
    upgrade_group: plan.upgrade_group || '',
    downgrade_group: plan.downgrade_group || '',
    stripe_price_id: plan.stripe_price_id || '',
    creem_product_id: plan.creem_product_id || '',
    waffo_pancake_product_id: plan.waffo_pancake_product_id || '',
    plan_group_key: plan.plan_group_key || '',
    tier_level: Number(plan.tier_level ?? 0),
    scope_type: scopeType,
    route_groups: resolvedRouteGroups,
    allowed_models: plan.allowed_models ?? [],
    quota_windows: (plan.quota_windows ?? []).map((w) => ({
      key: w.key,
      label: w.label || '',
      window_type: w.window_type,
      reset_mode: w.reset_mode,
      duration_seconds: Number(w.duration_seconds || 0),
      quota_limit_dollars: quotaUnitsToDollars(Number(w.quota_limit || 0)),
    })),
    renewal_mode: plan.renewal_mode === 'stack' ? 'stack' : 'extend',
    max_active_per_user: Number(plan.max_active_per_user ?? 0),
    exhausted_policy: policy,
    required_plan_group_key: plan.required_plan_group_key || '',
    billing_ratio_override:
      plan.billing_ratio_override != null
        ? String(plan.billing_ratio_override)
        : '',
  }
}

export function formValuesToPlanPayload(values: PlanFormValues): PlanPayload {
  const {
    billing_ratio_override: ratioOverrideRaw,
    quota_windows: rawWindows,
    ...rest
  } = values
  const trimmedRatio = (ratioOverrideRaw ?? '').trim()
  const parsedRatio = trimmedRatio === '' ? null : Number(trimmedRatio)
  const billingRatioOverride =
    parsedRatio !== null && !Number.isNaN(parsedRatio) && parsedRatio >= 0
      ? parsedRatio
      : null

  return {
    plan: {
      ...rest,
      price_amount: Number(values.price_amount || 0),
      currency: 'USD',
      duration_value: Number(values.duration_value || 0),
      custom_seconds: Number(values.custom_seconds || 0),
      quota_reset_period: values.quota_reset_period || 'never',
      quota_reset_custom_seconds:
        values.quota_reset_period === 'custom'
          ? Number(values.quota_reset_custom_seconds || 0)
          : 0,
      sort_order: Number(values.sort_order || 0),
      max_purchase_per_user: Number(values.max_purchase_per_user || 0),
      total_amount: parseQuotaFromDollars(Number(values.total_amount || 0)),
      upgrade_group:
        values.scope_type === 'route_groups'
          ? (values.route_groups[0] ?? '')
          : '',
      downgrade_group: '',
      plan_group_key: (values.plan_group_key || '').trim(),
      tier_level: Number(values.tier_level || 0),
      scope_type: values.scope_type,
      route_groups:
        values.scope_type === 'route_groups' ? values.route_groups : [],
      allowed_models: values.allowed_models ?? [],
      quota_windows: (rawWindows ?? [])
        .filter((w) => w.key.trim() !== '')
        .map((w) => ({
          key: w.key.trim(),
          label: (w.label || '').trim() || undefined,
          window_type: w.window_type,
          reset_mode: w.reset_mode,
          duration_seconds: Number(w.duration_seconds || 0),
          quota_limit: parseQuotaFromDollars(Number(w.quota_limit_dollars || 0)),
        })),
      renewal_mode: values.renewal_mode,
      max_active_per_user: Number(values.max_active_per_user || 0),
      exhausted_policy: values.exhausted_policy,
      allow_wallet_overflow:
        values.exhausted_policy === 'fallback_next_or_wallet',
      required_plan_group_key: (values.required_plan_group_key || '').trim(),
      billing_ratio_override: billingRatioOverride,
    },
  }
}
