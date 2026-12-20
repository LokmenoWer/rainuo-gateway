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
import {
  ChevronDown,
  Crown,
  Lock,
  RefreshCw,
  Sparkles,
  Check,
  ArrowUpRight,
} from 'lucide-react'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DocsLink } from '@/components/docs-link'
import {
  StatusBadge,
  dotColorMap,
  textColorMap,
} from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  getPublicPlans,
  getSelfSubscriptionFull,
  updateBillingPreference,
} from '@/features/subscriptions/api'
import { SubscriptionPurchaseDialog } from '@/features/subscriptions/components/dialogs/subscription-purchase-dialog'
import { WindowProgressList } from '@/features/subscriptions/components/window-progress-list'
import { formatDuration, formatResetPeriod } from '@/features/subscriptions/lib'
import type {
  PlanRecord,
  UserSubscriptionRecord,
} from '@/features/subscriptions/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import type { PaymentMethod, TopupInfo } from '../types'

interface SubscriptionPlansCardProps {
  topupInfo: TopupInfo | null
  onAvailabilityChange?: (available: boolean) => void
  userQuota?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

function getEpayMethods(payMethods: PaymentMethod[] = []): PaymentMethod[] {
  return payMethods.filter(
    (m) => m?.type && m.type !== 'stripe' && m.type !== 'creem'
  )
}

function getBillingPreferenceLabel(
  preference: string,
  t: (key: string) => string
): string {
  switch (preference) {
    case 'subscription_first':
      return t('Subscription First')
    case 'wallet_first':
      return t('Wallet First')
    case 'subscription_only':
      return t('Subscription Only')
    case 'wallet_only':
      return t('Wallet Only')
    default:
      return preference
  }
}

export function SubscriptionPlansCard(props: SubscriptionPlansCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [activeSubscriptions, setActiveSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [allSubscriptions, setAllSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [billingPreference, setBillingPreference] =
    useState('subscription_first')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PlanRecord | null>(null)
  const [checkoutActionType, setCheckoutActionType] = useState<
    'purchase' | 'renew' | 'upgrade'
  >('purchase')
  const [checkoutTargetSubId, setCheckoutTargetSubId] = useState(0)

  const enableStripe = !!props.topupInfo?.enable_stripe_topup
  const enableCreem = !!props.topupInfo?.enable_creem_topup
  const enableWaffoPancake = !!props.topupInfo?.enable_waffo_pancake_topup
  const enableOnlineTopUp = !!props.topupInfo?.enable_online_topup
  const epayMethods = useMemo(
    () => getEpayMethods(props.topupInfo?.pay_methods),
    [props.topupInfo?.pay_methods]
  )

  const fetchPlans = useCallback(async () => {
    try {
      const res = requireServerSuccess(await getPublicPlans())
      if (res.success) {
        setPlans(res.data || [])
      }
    } catch (error) {
      handleServerError(error)
      setPlans([])
    }
  }, [])

  const fetchSelfSubscription = useCallback(async () => {
    try {
      const res = requireServerSuccess(await getSelfSubscriptionFull())
      if (res.success && res.data) {
        setBillingPreference(
          res.data.billing_preference || 'subscription_first'
        )
        setActiveSubscriptions(res.data.subscriptions || [])
        setAllSubscriptions(res.data.all_subscriptions || [])
      }
    } catch (error) {
      handleServerError(error)
    }
  }, [])

  useEffect(() => {
    const init = async () => {
      setLoading(true)
      await Promise.all([fetchPlans(), fetchSelfSubscription()])
      setLoading(false)
    }
    init()
  }, [fetchPlans, fetchSelfSubscription])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await fetchSelfSubscription()
    } finally {
      setRefreshing(false)
    }
  }

  const handlePreferenceChange = async (pref: string) => {
    const previous = billingPreference
    setBillingPreference(pref)
    try {
      const res = await updateBillingPreference(pref)
      if (res.success) {
        toast.success(t('Updated successfully'))
        const normalized = res.data?.billing_preference || pref
        setBillingPreference(normalized)
      } else {
        handleServerError(res, t('Update failed'))
        setBillingPreference(previous)
      }
    } catch (error) {
      handleServerError(error, t('Request failed'))
      setBillingPreference(previous)
    }
  }

  const hasActive = activeSubscriptions.length > 0
  const hasAny = allSubscriptions.length > 0
  const isAvailable = loading || plans.length > 0 || hasAny
  const disablePref = !hasActive
  const isSubPref =
    billingPreference === 'subscription_first' ||
    billingPreference === 'subscription_only'

  const planPurchaseCountMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const sub of allSubscriptions) {
      const planId = sub?.subscription?.plan_id
      if (!planId) continue
      map.set(planId, (map.get(planId) || 0) + 1)
    }
    return map
  }, [allSubscriptions])

  const onAvailabilityChange = props.onAvailabilityChange

  useEffect(() => {
    onAvailabilityChange?.(isAvailable)
  }, [isAvailable, onAvailabilityChange])

  const planMap = useMemo(() => {
    const map = new Map<number, PlanRecord>()
    for (const p of plans) {
      if (p?.plan?.id) {
        map.set(p.plan.id, p)
      }
    }
    return map
  }, [plans])

  const planTitleMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const p of plans) {
      if (p?.plan?.id) {
        map.set(p.plan.id, p.plan.title || '')
      }
    }
    return map
  }, [plans])

  const getRemainingDays = (sub: UserSubscriptionRecord) => {
    const endTime = sub?.subscription?.end_time || 0
    if (!endTime) return 0
    const now = Date.now() / 1000
    return Math.max(0, Math.ceil((endTime - now) / 86400))
  }

  const formatDate = (unixSeconds: number) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(unixSeconds * 1000))

  const openCheckoutDialog = (
    planRecord: PlanRecord,
    action: 'purchase' | 'renew' | 'upgrade',
    targetSubId = 0
  ) => {
    setSelectedPlan(planRecord)
    setCheckoutActionType(action)
    setCheckoutTargetSubId(targetSubId)
    setPurchaseOpen(true)
  }

  const { activeRecordList, inactiveRecordList } = useMemo(() => {
    const now = Date.now() / 1000
    const active: UserSubscriptionRecord[] = []
    const inactive: UserSubscriptionRecord[] = []
    for (const sub of allSubscriptions) {
      const subscription = sub?.subscription
      if (!subscription) continue
      const isActive =
        subscription?.status === 'active' && (subscription?.end_time || 0) > now
      if (isActive) {
        active.push(sub)
      } else {
        inactive.push(sub)
      }
    }
    return { activeRecordList: active, inactiveRecordList: inactive }
  }, [allSubscriptions])

  const renderSubscriptionRecord = (sub: UserSubscriptionRecord) => {
    const subscription = sub?.subscription
    if (!subscription) return null
    const totalAmount = Number(subscription?.amount_total || 0)
    const usedAmount = Number(subscription?.amount_used || 0)
    const planTitle =
      sub.plan_title ||
      (subscription?.plan_id ? planTitleMap.get(subscription.plan_id) : '') ||
      ''
    const remainDays = getRemainingDays(sub)
    const now = Date.now() / 1000
    const isExpired = (subscription?.end_time || 0) <= now
    const isCancelled = subscription?.status === 'cancelled'
    const isUpgraded = subscription?.status === 'upgraded'
    const isActive = subscription?.status === 'active' && !isExpired
    const nextResetTime = subscription?.next_reset_time ?? 0
    const matchingPlanRecord = subscription?.plan_id
      ? planMap.get(subscription.plan_id)
      : undefined
    const sourcePrice = Number(
      subscription?.price_amount ||
        sub.plan_price ||
        matchingPlanRecord?.plan?.price_amount ||
        0
    )
    const higherPlanRecord = plans
      .filter(
        (candidate) =>
          candidate?.plan?.id !== subscription.plan_id &&
          Number(candidate?.plan?.price_amount || 0) > sourcePrice &&
          sourcePrice > 0
      )
      .sort(
        (a, b) =>
          Number(a.plan.price_amount || 0) - Number(b.plan.price_amount || 0)
      )[0]
    let subRouteGroups: string[] = []
    if (subscription?.route_groups?.length) {
      subRouteGroups = subscription.route_groups
    } else if (subscription?.upgrade_group) {
      subRouteGroups = [subscription.upgrade_group]
    }

    let statusBadge = (
      <StatusBadge label={t('Expired')} variant='neutral' copyable={false} />
    )
    if (isActive) {
      statusBadge = (
        <StatusBadge label={t('Active')} variant='success' copyable={false} />
      )
    } else if (isUpgraded) {
      statusBadge = (
        <StatusBadge label={t('Upgraded')} variant='neutral' copyable={false} />
      )
    } else if (isCancelled) {
      statusBadge = (
        <StatusBadge
          label={t('Cancelled')}
          variant='neutral'
          copyable={false}
        />
      )
    }

    let endTimeLabel = t('Expired at')
    if (isActive) {
      endTimeLabel = t('Until')
    } else if (isUpgraded) {
      endTimeLabel = t('Upgraded at')
    } else if (isCancelled) {
      endTimeLabel = t('Cancelled at')
    }

    return (
      <div
        key={subscription?.id}
        className='border-border bg-background space-y-2 rounded-[2px] border p-3 font-mono text-xs'
      >
        <div className='flex items-start justify-between gap-2'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <span className='truncate font-semibold'>
              {planTitle
                ? `${planTitle} · ${t('Subscription')} #${subscription?.id}`
                : `${t('Subscription')} #${subscription?.id}`}
            </span>
            {statusBadge}
          </div>
          {isActive && (
            <span className='text-muted-foreground shrink-0 text-[11px]'>
              {t('{{count}} days remaining', {
                count: remainDays,
              })}
            </span>
          )}
        </div>
        <div className='text-muted-foreground text-[11px]'>
          {endTimeLabel} {formatDate(subscription?.end_time || 0)}
          {isActive && nextResetTime > 0
            ? ` · ${t('Next reset')}: ${formatDate(nextResetTime)}`
            : ''}
        </div>
        <WindowProgressList
          amountTotal={totalAmount}
          amountUsed={usedAmount}
          scopeType={subscription?.scope_type}
          routeGroups={subRouteGroups}
          allowedModels={subscription?.allowed_models}
          exhaustedPolicy={subscription?.exhausted_policy}
          windows={subscription?.windows}
          compact
        />
        {isActive && (matchingPlanRecord || higherPlanRecord) && (
          <div className='flex flex-wrap justify-end gap-2 pt-1'>
            {matchingPlanRecord && (
              <Button
                type='button'
                variant='outline'
                size='xs'
                className='h-7 rounded-[2px] font-mono text-[11px]'
                onClick={() =>
                  openCheckoutDialog(
                    matchingPlanRecord,
                    'renew',
                    subscription.id
                  )
                }
              >
                <RefreshCw className='mr-1 h-3 w-3' />
                {t('Renew')}
              </Button>
            )}
            {higherPlanRecord && (
              <Button
                type='button'
                variant='outline'
                size='xs'
                className='h-7 rounded-[2px] font-mono text-[11px]'
                onClick={() =>
                  openCheckoutDialog(
                    higherPlanRecord,
                    'upgrade',
                    subscription.id
                  )
                }
              >
                <ArrowUpRight className='mr-1 h-3 w-3' />
                {t('Upgrade')}
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  if (loading) {
    return (
      <Card
        data-card-hover='false'
        className='border-border gap-0 overflow-hidden rounded-[2px] py-0'
      >
        <CardHeader className='border-border border-b p-3 !pb-3 sm:p-5 sm:!pb-5'>
          <Skeleton className='h-6 w-32 rounded-[2px]' />
        </CardHeader>
        <CardContent className='space-y-4 p-3 sm:p-5'>
          <Skeleton className='h-20 w-full rounded-[2px]' />
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3'>
            {['first', 'second', 'third'].map((key) => (
              <Skeleton key={key} className='h-48 w-full rounded-[2px]' />
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (plans.length === 0 && !hasAny) {
    return null
  }

  return (
    <>
      <TitledCard
        title={
          <span className='inline-flex items-center gap-1.5'>
            <span>{t('Subscription Plans')}</span>
            <DocsLink section='wallet' />
          </span>
        }
        icon={<Crown className='h-4 w-4' />}
        iconTone='warning'
        className='border-border rounded-[2px]'
        headerClassName='border-border'
        titleClassName='font-mono text-xs font-semibold uppercase tracking-[0.09em] sm:text-sm'
        disableHoverEffect
        contentClassName='space-y-4 sm:space-y-5'
      >
        {/* My subscriptions & billing preference */}
        <div className='border-border rounded-[2px] border p-3 sm:p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2.5 sm:gap-3'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <span className='font-mono text-xs font-semibold tracking-[0.08em] uppercase'>
                {t('My Subscriptions')}
              </span>
              <DocsLink section='wallet' />
              <span className='flex items-center gap-1.5 font-mono text-xs font-medium'>
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-none',
                    hasActive ? dotColorMap.success : dotColorMap.neutral
                  )}
                  aria-hidden='true'
                />
                {hasActive ? (
                  <span className={cn(textColorMap.success)}>
                    {activeSubscriptions.length} {t('active')}
                  </span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('No Active')}
                  </span>
                )}
                {allSubscriptions.length > activeSubscriptions.length && (
                  <>
                    <span className='text-muted-foreground/30'>·</span>
                    <span className='text-muted-foreground'>
                      {allSubscriptions.length - activeSubscriptions.length}{' '}
                      {t('expired')}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className='flex w-full items-center gap-2 sm:w-auto'>
              <Select
                items={[
                  {
                    value: 'subscription_first',
                    label: (
                      <>
                        {getBillingPreferenceLabel('subscription_first', t)}
                        {disablePref ? ` (${t('No Active')})` : ''}
                      </>
                    ),
                  },
                  {
                    value: 'wallet_first',
                    label: getBillingPreferenceLabel('wallet_first', t),
                  },
                  {
                    value: 'subscription_only',
                    label: (
                      <>
                        {getBillingPreferenceLabel('subscription_only', t)}
                        {disablePref ? ` (${t('No Active')})` : ''}
                      </>
                    ),
                  },
                  {
                    value: 'wallet_only',
                    label: getBillingPreferenceLabel('wallet_only', t),
                  },
                ]}
                value={billingPreference}
                onValueChange={(v) => v !== null && handlePreferenceChange(v)}
              >
                <SelectTrigger className='border-border h-8 flex-1 rounded-[2px] font-mono text-xs sm:w-[140px] sm:flex-none'>
                  <SelectValue>
                    {getBillingPreferenceLabel(billingPreference, t)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem
                      value='subscription_first'
                      disabled={disablePref}
                    >
                      {getBillingPreferenceLabel('subscription_first', t)}
                      {disablePref ? ` (${t('No Active')})` : ''}
                    </SelectItem>
                    <SelectItem value='wallet_first'>
                      {getBillingPreferenceLabel('wallet_first', t)}
                    </SelectItem>
                    <SelectItem
                      value='subscription_only'
                      disabled={disablePref}
                    >
                      {getBillingPreferenceLabel('subscription_only', t)}
                      {disablePref ? ` (${t('No Active')})` : ''}
                    </SelectItem>
                    <SelectItem value='wallet_only'>
                      {getBillingPreferenceLabel('wallet_only', t)}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                variant='ghost'
                size='icon'
                className='h-8 w-8 rounded-[2px]'
                onClick={handleRefresh}
                disabled={refreshing}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                />
              </Button>
            </div>
          </div>

          {disablePref && isSubPref && (
            <p className='text-muted-foreground mt-2 text-xs'>
              {billingPreference === 'subscription_only'
                ? t(
                    'Preference saved as {{pref}}, but no active subscription. Requests will be rejected.',
                    { pref: t('Subscription Only') }
                  )
                : t(
                    'Preference saved as {{pref}}, but no active subscription. Wallet will be used automatically.',
                    { pref: t('Subscription First') }
                  )}
            </p>
          )}

          {hasAny && (
            <>
              <Separator className='my-3' />
              <div className='max-h-64 space-y-2.5 overflow-y-auto pr-1'>
                {activeRecordList.map(renderSubscriptionRecord)}
                {inactiveRecordList.length > 0 && (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-muted-foreground h-7 w-full justify-between rounded-[2px] px-2 font-mono text-xs'
                        />
                      }
                    >
                      <span>
                        {t('Expired')} ({inactiveRecordList.length})
                      </span>
                      <ChevronDown className='size-3.5 transition-transform duration-150 [[data-panel-open]>&]:rotate-180' />
                    </CollapsibleTrigger>
                    <CollapsibleContent className='mt-2 space-y-2.5'>
                      {inactiveRecordList.map(renderSubscriptionRecord)}
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </div>
            </>
          )}
        </div>

        {/* Available plans grid */}
        {plans.length > 0 ? (
          <div className='grid grid-cols-1 gap-3 2xl:grid-cols-2 2xl:gap-4'>
            {plans.map((p, index) => {
              const plan = p?.plan
              if (!plan) return null
              const totalAmount = Number(plan.total_amount || 0)
              const price = Number(plan.price_amount || 0).toFixed(2)
              const isPopular = index === 0 && plans.length > 1
              const limit = Number(plan.max_purchase_per_user || 0)
              const count = planPurchaseCountMap.get(plan.id) || 0
              const reached = limit > 0 && count >= limit

              const prerequisite = plan.required_plan_id || 0
              const prerequisiteLabel = prerequisite
                ? t('Requires active plan {{plan}}', {
                    plan: planTitleMap.get(prerequisite) || `#${prerequisite}`,
                  })
                : null
              const eligible =
                !prerequisite ||
                activeSubscriptions.some(
                  ({ subscription }) =>
                    subscription?.plan_id === prerequisite &&
                    subscription?.status === 'active' &&
                    (subscription?.end_time || 0) > Date.now() / 1000
                )
              let planRouteGroups: string[] = []
              if (plan.route_groups?.length) {
                planRouteGroups = plan.route_groups
              } else if (plan.upgrade_group) {
                planRouteGroups = [plan.upgrade_group]
              }
              const routeScopeLabel =
                plan.scope_type === 'route_groups' && planRouteGroups.length > 0
                  ? `${t('Route Scope')}: ${planRouteGroups.join(', ')}`
                  : `${t('Route Scope')}: ${t('All Authorized Routes')}`
              let exhaustedPolicyLabel = `${t('When Exhausted')}: ${t('Wallet Overflow')}`
              if (plan.exhausted_policy === 'block') {
                exhaustedPolicyLabel = `${t('When Exhausted')}: ${t('Hard Limit')}`
              } else if (
                plan.exhausted_policy === 'fallback_subscription_only'
              ) {
                exhaustedPolicyLabel = `${t('When Exhausted')}: ${t('Sub Fallback')}`
              }
              const quotaWindowLabels = (plan.quota_windows || []).map((w) => {
                const winName = w.label || w.window_type
                const winQuota =
                  w.quota_limit > 0
                    ? formatQuota(w.quota_limit)
                    : t('Unlimited')
                return `${winName}: ${winQuota}`
              })
              let quotaResetBenefits: Array<{ label: string; locked: boolean }> =
                []
              if (quotaWindowLabels.length > 0) {
                quotaResetBenefits = quotaWindowLabels.map((lbl) => ({
                  label: lbl,
                  locked: false,
                }))
              } else if (formatResetPeriod(plan, t) !== t('No Reset')) {
                quotaResetBenefits = [
                  {
                    label: `${t('Quota Reset')}: ${formatResetPeriod(plan, t)}`,
                    locked: false,
                  },
                ]
              }
              const benefits = [
                ...(prerequisiteLabel
                  ? [{ label: prerequisiteLabel, locked: !eligible }]
                  : []),
                {
                  label: `${t('Validity Period')}: ${formatDuration(plan, t)}`,
                  locked: false,
                },
                {
                  label: routeScopeLabel,
                  locked: false,
                },
                ...(plan.allowed_models && plan.allowed_models.length > 0
                  ? [
                      {
                        label: `${t('Allowed Models')}: ${plan.allowed_models.slice(0, 3).join(', ')}${plan.allowed_models.length > 3 ? ` +${plan.allowed_models.length - 3}` : ''}`,
                        locked: false,
                      },
                    ]
                  : []),
                ...quotaResetBenefits,
                {
                  label:
                    totalAmount > 0
                      ? `${t('Total Quota')}: ${formatQuota(totalAmount)}`
                      : `${t('Total Quota')}: ${t('Unlimited')}`,
                  locked: false,
                },
                {
                  label: exhaustedPolicyLabel,
                  locked: false,
                },
                ...(limit > 0
                  ? [
                      {
                        label: `${t('Purchase Limit')}: ${limit}`,
                        locked: false,
                      },
                    ]
                  : []),
              ]

              let actionControl: React.ReactNode
              if (reached) {
                actionControl = (
                  <Tooltip>
                    <TooltipTrigger render={<div />}>
                      <Button
                        variant='outline'
                        className='w-full rounded-[2px] font-mono text-xs tracking-[0.06em] uppercase'
                        disabled
                      >
                        {t('Limit Reached')}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {t('Purchase limit reached')} ({count}/{limit})
                    </TooltipContent>
                  </Tooltip>
                )
              } else if (!eligible) {
                actionControl = (
                  <Tooltip>
                    <TooltipTrigger render={<div />}>
                      <Button
                        disabled
                        variant={isPopular ? 'default' : 'outline'}
                        className={cn(
                          'w-full rounded-[2px] font-mono text-xs font-semibold tracking-[0.06em] uppercase',
                          isPopular
                            ? 'border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] text-[#0b0b0a] hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                            : 'border-border hover:border-foreground/50'
                        )}
                      >
                        {t('Subscribe Now')}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{prerequisiteLabel}</TooltipContent>
                  </Tooltip>
                )
              } else {
                actionControl = (
                  <Button
                    variant={isPopular ? 'default' : 'outline'}
                    className={cn(
                      'w-full rounded-[2px] font-mono text-xs font-semibold tracking-[0.06em] uppercase',
                      isPopular
                        ? 'border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] text-[#0b0b0a] hover:bg-[var(--lyber-accent-hover,#ffe766)]'
                        : 'border-border hover:border-foreground/50'
                    )}
                    onClick={() => openCheckoutDialog(p, 'purchase', 0)}
                  >
                    {t('Subscribe Now')}
                  </Button>
                )
              }

              return (
                <Card
                  key={plan.id}
                  data-card-hover='false'
                  className={cn(
                    'rounded-[2px] border py-0',
                    isPopular
                      ? 'border-[#0b0b0a] dark:border-[#ffd700]'
                      : 'border-border'
                  )}
                >
                  <CardContent className='flex h-full flex-col p-4 sm:p-5'>
                    <div className='mb-2 flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <h4 className='truncate font-mono text-xs font-semibold tracking-[0.08em] uppercase'>
                          {plan.title || t('Subscription Plans')}
                        </h4>
                        {plan.subtitle && (
                          <p className='text-muted-foreground mt-0.5 truncate text-xs'>
                            {plan.subtitle}
                          </p>
                        )}
                      </div>
                      {isPopular && (
                        <span className='inline-flex shrink-0 items-center gap-1 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.08em] text-[#0b0b0a] uppercase'>
                          <Sparkles className='h-3 w-3' />
                          {t('Recommended')}
                        </span>
                      )}
                    </div>

                    <div className='py-2.5'>
                      <span className='font-display text-foreground text-3xl font-extrabold tracking-[-0.03em] tabular-nums'>
                        ${price}
                      </span>
                    </div>

                    <div className='flex-1 space-y-1.5 pb-4'>
                      {benefits.map(({ label, locked }) => (
                        <div
                          key={label}
                          className={cn(
                            'flex items-center gap-2 font-mono text-xs',
                            locked
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-muted-foreground'
                          )}
                        >
                          {locked ? (
                            <Lock className='h-3.5 w-3.5 shrink-0' />
                          ) : (
                            <Check className='h-3.5 w-3.5 shrink-0 text-[#b88900] dark:text-[#ffd700]' />
                          )}
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>

                    <Separator className='mb-3' />

                    {actionControl}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        ) : (
          <p className='text-muted-foreground py-4 text-center text-sm'>
            {t('No plans available')}
          </p>
        )}
      </TitledCard>

      <SubscriptionPurchaseDialog
        open={purchaseOpen}
        onOpenChange={(open) => {
          setPurchaseOpen(open)
          if (!open) {
            setCheckoutActionType('purchase')
            setCheckoutTargetSubId(0)
            fetchSelfSubscription()
          }
        }}
        plan={selectedPlan}
        initialActionType={checkoutActionType}
        initialTargetSubscriptionId={checkoutTargetSubId}
        activeSubscriptions={activeRecordList}
        planTitleMap={planTitleMap}
        enableStripe={enableStripe}
        enableCreem={enableCreem}
        enableWaffoPancake={enableWaffoPancake}
        enableOnlineTopUp={enableOnlineTopUp}
        epayMethods={epayMethods}
        userQuota={props.userQuota}
        onPurchaseSuccess={props.onPurchaseSuccess}
        purchaseLimit={
          selectedPlan?.plan?.max_purchase_per_user
            ? Number(selectedPlan.plan.max_purchase_per_user)
            : undefined
        }
        purchaseCount={
          selectedPlan?.plan?.id
            ? planPurchaseCountMap.get(selectedPlan.plan.id)
            : undefined
        }
      />
    </>
  )
}
