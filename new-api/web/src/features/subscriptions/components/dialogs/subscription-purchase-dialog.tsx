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
import { useQuery } from '@tanstack/react-query'
import { Crown, CalendarClock, Package, RefreshCw } from 'lucide-react'
import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Separator } from '@/components/ui/separator'
import { useSystemConfig } from '@/hooks/use-system-config'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'
import { DEFAULT_CURRENCY_CONFIG } from '@/stores/system-config-store'

import {
  checkoutSubscriptionBalance,
  paySubscriptionStripe,
  paySubscriptionCreem,
  paySubscriptionEpay,
  paySubscriptionWaffoPancake,
  previewSubscriptionCheckout,
} from '../../api'
import { formatDuration, formatResetPeriod } from '../../lib'
import type { PlanRecord, UserSubscriptionRecord } from '../../types'

interface PaymentMethod {
  type: string
  name?: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PlanRecord | null
  activeSubscriptions?: UserSubscriptionRecord[]
  planTitleMap?: Map<number, string>
  enableStripe?: boolean
  enableCreem?: boolean
  enableWaffoPancake?: boolean
  enableOnlineTopUp?: boolean
  epayMethods?: PaymentMethod[]
  purchaseLimit?: number
  purchaseCount?: number
  userQuota?: number
  initialActionType?: 'purchase' | 'renew' | 'upgrade'
  initialTargetSubscriptionId?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

export function SubscriptionPurchaseDialog(props: Props) {
  const { t, i18n } = useTranslation()
  const intlLocale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { currency } = useSystemConfig()
  const [paying, setPaying] = useState(false)
  const [selectedEpayMethod, setSelectedEpayMethod] = useState('')
  const [selectedSourceId, setSelectedSourceId] = useState<string>('0')

  const plan = props.plan?.plan
  const isRenewMode =
    props.initialActionType === 'renew' &&
    (props.initialTargetSubscriptionId || 0) > 0

  useEffect(() => {
    if (props.open && props.epayMethods && props.epayMethods.length > 0) {
      setSelectedEpayMethod(props.epayMethods[0].type)
    } else if (!props.open) {
      setSelectedEpayMethod('')
    }
  }, [props.open, props.epayMethods])

  useEffect(() => {
    if (
      props.open &&
      (props.initialActionType === 'renew' ||
        props.initialActionType === 'upgrade') &&
      (props.initialTargetSubscriptionId || 0) > 0
    ) {
      setSelectedSourceId(String(props.initialTargetSubscriptionId))
    } else {
      setSelectedSourceId('0')
    }
  }, [
    props.open,
    plan?.id,
    props.initialActionType,
    props.initialTargetSubscriptionId,
  ])

  const eligibleUpgradeSources = useMemo(() => {
    if (!plan || isRenewMode) return []
    const targetPrice = Number(plan.price_amount || 0)
    if (targetPrice <= 0) return []
    const now = Date.now() / 1000
    return (props.activeSubscriptions || []).filter((record) => {
      const sub = record?.subscription
      if (!sub) return false
      if (sub.status !== 'active') return false
      if ((sub.end_time || 0) <= now) return false
      if (sub.plan_id === plan.id) return false
      const sourcePrice = Number(sub.price_amount || record.plan_price || 0)
      return sourcePrice > 0 && sourcePrice < targetPrice
    })
  }, [plan, props.activeSubscriptions, isRenewMode])

  const targetSubscriptionId = Number(selectedSourceId) || 0
  let actionType: 'purchase' | 'renew' | 'upgrade' = 'purchase'
  if (isRenewMode && targetSubscriptionId > 0) {
    actionType = 'renew'
  } else if (targetSubscriptionId > 0) {
    actionType = 'upgrade'
  }
  const isUpgrade = actionType === 'upgrade'
  const planId = plan?.id ?? 0
  const previewQuery = useQuery({
    queryKey: [
      'subscription-checkout-preview',
      planId,
      actionType,
      targetSubscriptionId,
    ],
    enabled: props.open && planId > 0,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const res = await previewSubscriptionCheckout({
        plan_id: planId,
        action_type: actionType,
        target_subscription_id: targetSubscriptionId || undefined,
      })
      if (!res.success || !res.data) throw createServerError(res)
      return res.data
    },
  })
  const checkoutPreview = previewQuery.data
  const previewLoading = previewQuery.isFetching
  const previewError = previewQuery.isError
    ? getServerErrorMessage(previewQuery.error, t('Request failed'))
    : null

  if (!plan) return null

  const hasStripe = props.enableStripe && (isUpgrade || !!plan.stripe_price_id)
  const hasCreem = props.enableCreem && !!plan.creem_product_id
  const hasWaffoPancake =
    props.enableWaffoPancake && !!plan.waffo_pancake_product_id
  const hasEpay =
    props.enableOnlineTopUp && (props.epayMethods || []).length > 0
  const hasAnyPayment = hasStripe || hasCreem || hasWaffoPancake || hasEpay
  const totalAmount = Number(plan.total_amount || 0)
  const quotaPerUnit =
    currency?.quotaPerUnit && currency.quotaPerUnit > 0
      ? currency.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  const balanceCost = checkoutPreview
    ? Math.max(0, Number(checkoutPreview.balance_quota || 0))
    : Math.max(0, Math.ceil(Number(plan.price_amount || 0) * quotaPerUnit))
  const userQuota = Math.max(0, Number(props.userQuota || 0))
  const allowBalancePay = plan.allow_balance_pay !== false
  const insufficientBalance = userQuota < balanceCost
  const limitReached =
    actionType === 'purchase' &&
    (props.purchaseLimit || 0) > 0 &&
    (props.purchaseCount || 0) >= (props.purchaseLimit || 0)
  const previewBlocked = previewLoading || !!previewError || !checkoutPreview
  const effectivePayableAmount = checkoutPreview
    ? Number(checkoutPreview.payable_amount || 0)
    : Number(plan.price_amount || 0)
  const stripeTooLow = isUpgrade && effectivePayableAmount < 0.5
  const smallPayTooLow = isUpgrade && effectivePayableAmount < 0.01

  const checkoutActionPayload = {
    action_type: actionType,
    ...(actionType !== 'purchase' && targetSubscriptionId > 0
      ? { target_subscription_id: targetSubscriptionId }
      : {}),
    ...(isUpgrade && targetSubscriptionId > 0
      ? { upgrade_from_subscription_id: targetSubscriptionId }
      : {}),
  }

  const scopeType = checkoutPreview?.scope_type || plan.scope_type || 'all'
  let scopeRouteGroups: string[] = []
  if (checkoutPreview?.route_groups?.length) {
    scopeRouteGroups = checkoutPreview.route_groups
  } else if (plan.route_groups?.length) {
    scopeRouteGroups = plan.route_groups
  } else if (plan.upgrade_group) {
    scopeRouteGroups = [plan.upgrade_group]
  }
  const scopeAllowedModels =
    checkoutPreview?.allowed_models ?? plan.allowed_models ?? []
  const previewWindows =
    checkoutPreview?.quota_windows ?? plan.quota_windows ?? []

  const formatDateTime = (ts?: number) => {
    if (!ts || ts <= 0) return ''
    return new Intl.DateTimeFormat(intlLocale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts * 1000))
  }

  let dialogTitleText = t('Purchase Subscription')
  if (actionType === 'renew') {
    dialogTitleText = t('Renew Subscription')
  } else if (actionType === 'upgrade') {
    dialogTitleText = t('Upgrade Subscription')
  }

  const handlePayStripe = async () => {
    setPaying(true)
    try {
      const res = await paySubscriptionStripe({
        plan_id: plan.id,
        ...checkoutActionPayload,
      })
      if (res.message === 'success' && res.data?.pay_link) {
        window.open(res.data.pay_link, '_blank')
        toast.success(t('Payment page opened'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const handlePayCreem = async () => {
    setPaying(true)
    try {
      const res = await paySubscriptionCreem({
        plan_id: plan.id,
        ...checkoutActionPayload,
      })
      if (res.message === 'success' && res.data?.checkout_url) {
        window.open(res.data.checkout_url, '_blank')
        toast.success(t('Payment page opened'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  // In-tab redirect (not window.open) — user-gesture context is lost
  // across the await, so a popup would be blocked. Same as the wallet hook.
  const handlePayWaffoPancake = async () => {
    setPaying(true)
    try {
      const res = await paySubscriptionWaffoPancake({
        plan_id: plan.id,
        ...checkoutActionPayload,
      })
      if (res.message === 'success' && res.data?.checkout_url) {
        toast.success(t('Redirecting to payment page...'))
        window.location.href = res.data.checkout_url
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const isSafari =
    typeof navigator !== 'undefined' &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent)

  const handlePayEpay = async () => {
    if (!selectedEpayMethod) {
      toast.error(t('Please select a payment method'))
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionEpay({
        plan_id: plan.id,
        payment_method: selectedEpayMethod,
        ...checkoutActionPayload,
      })
      if (res.message === 'success' && res.url) {
        const form = document.createElement('form')
        form.action = res.url
        form.method = 'POST'
        if (!isSafari) {
          form.target = '_blank'
        }
        Object.entries(res.data || {}).forEach(([key, value]) => {
          const input = document.createElement('input')
          input.type = 'hidden'
          input.name = key
          input.value = String(value)
          form.appendChild(input)
        })
        document.body.appendChild(form)
        form.submit()
        document.body.removeChild(form)
        toast.success(t('Payment initiated'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const handlePayBalance = async () => {
    if (!allowBalancePay) {
      toast.error(t('This plan does not allow balance redemption'))
      return
    }
    setPaying(true)
    try {
      const res = await checkoutSubscriptionBalance({
        plan_id: plan.id,
        action_type: actionType,
        ...(actionType !== 'purchase' && targetSubscriptionId > 0
          ? { target_subscription_id: targetSubscriptionId }
          : {}),
      })
      if (res.success) {
        let successMessage = t('Subscription purchased successfully')
        if (actionType === 'renew') {
          successMessage = t('Subscription renewed successfully')
        } else if (actionType === 'upgrade') {
          successMessage = t('Subscription upgraded successfully')
        }
        toast.success(successMessage)
        void props.onPurchaseSuccess?.()
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <>
          {actionType === 'renew' ? (
            <RefreshCw className='h-5 w-5' />
          ) : (
            <Crown className='h-5 w-5' />
          )}
          {dialogTitleText}
        </>
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      titleClassName='flex items-center gap-2'
      contentHeight='auto'
      bodyClassName='space-y-4'
    >
      <div className='space-y-3 sm:space-y-4'>
        <div className='bg-muted/50 space-y-2.5 rounded-lg border p-3 sm:space-y-3 sm:p-4'>
          <div className='flex justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Plan Name')}
            </span>
            <span className='max-w-[200px] truncate text-sm font-medium'>
              {plan.title}
            </span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Validity Period')}
            </span>
            <span className='flex items-center gap-1 text-sm'>
              <CalendarClock className='h-3.5 w-3.5' />
              {formatDuration(plan, t)}
            </span>
          </div>
          {formatResetPeriod(plan, t) !== t('No Reset') && (
            <div className='flex justify-between'>
              <span className='text-muted-foreground text-sm'>
                {t('Reset Period')}
              </span>
              <span className='text-sm'>{formatResetPeriod(plan, t)}</span>
            </div>
          )}
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Plan Quota')}
            </span>
            <span className='flex items-center gap-1 text-sm'>
              <Package className='h-3.5 w-3.5' />
              {totalAmount > 0 ? formatQuota(totalAmount) : t('Unlimited')}
            </span>
          </div>
          {scopeType === 'route_groups' && scopeRouteGroups.length > 0 ? (
            <div className='flex items-start justify-between gap-2'>
              <span className='text-muted-foreground text-sm'>
                {t('Route Scope')}
              </span>
              <div className='flex flex-wrap justify-end gap-1'>
                {scopeRouteGroups.map((rg) => (
                  <GroupBadge key={rg} group={rg} />
                ))}
              </div>
            </div>
          ) : (
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground text-sm'>
                {t('Route Scope')}
              </span>
              <Badge variant='secondary' className='text-xs'>
                {t('All Authorized Routes')}
              </Badge>
            </div>
          )}
          {scopeAllowedModels.length > 0 && (
            <div className='flex items-start justify-between gap-2'>
              <span className='text-muted-foreground text-sm'>
                {t('Allowed Models')}
              </span>
              <div className='flex flex-wrap justify-end gap-1'>
                {scopeAllowedModels.slice(0, 3).map((m) => (
                  <Badge key={m} variant='outline' className='text-xs'>
                    {m}
                  </Badge>
                ))}
                {scopeAllowedModels.length > 3 && (
                  <Badge variant='outline' className='text-xs'>
                    +{scopeAllowedModels.length - 3}
                  </Badge>
                )}
              </div>
            </div>
          )}
          {previewWindows.length > 0 && (
            <div className='space-y-1'>
              <span className='text-muted-foreground text-xs'>
                {t('Quota Windows')}
              </span>
              <div className='flex flex-wrap gap-1.5'>
                {previewWindows.map((win) => (
                  <Badge
                    key={win.key || win.window_type}
                    variant='outline'
                    className='font-mono text-[11px]'
                  >
                    {win.label || win.window_type}:{' '}
                    {win.quota_limit > 0
                      ? formatQuota(win.quota_limit)
                      : t('Unlimited')}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {checkoutPreview?.new_end_time && (
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground text-sm'>
                {actionType === 'renew'
                  ? t('Extended Until')
                  : t('Valid Until')}
              </span>
              <span className='text-xs font-medium'>
                {formatDateTime(checkoutPreview.new_end_time)}
              </span>
            </div>
          )}
          <Separator />
          {isUpgrade && checkoutPreview ? (
            <>
              <div className='flex items-center justify-between text-sm'>
                <span className='text-muted-foreground'>
                  {t('Original Price')}
                </span>
                <span>${Number(checkoutPreview.target_price).toFixed(2)}</span>
              </div>
              <div className='flex items-center justify-between gap-2 text-sm'>
                <span className='text-muted-foreground'>
                  {t('Residual Credit')} (
                  {Math.round(
                    Number(checkoutPreview.effective_ratio || 0) * 100
                  )}
                  % {t('Remaining value')})
                </span>
                <span className='text-emerald-600 dark:text-emerald-400'>
                  -${Number(checkoutPreview.credit_amount).toFixed(2)}
                </span>
              </div>
              <div className='flex items-center justify-between'>
                <span className='text-sm font-medium'>{t('Amount Due')}</span>
                <span className='text-primary text-lg font-bold'>
                  ${Number(checkoutPreview.payable_amount).toFixed(2)}
                </span>
              </div>
            </>
          ) : (
            <div className='flex items-center justify-between'>
              <span className='text-sm font-medium'>{t('Amount Due')}</span>
              <span className='text-primary text-lg font-bold'>
                {previewLoading && !checkoutPreview
                  ? t('Loading...')
                  : `$${effectivePayableAmount.toFixed(2)}`}
              </span>
            </div>
          )}
        </div>

        {isRenewMode && (
          <Alert>
            <AlertDescription>
              {t(
                'Renewing existing subscription #{{id}}. Remaining duration will be extended seamlessly.',
                { id: targetSubscriptionId }
              )}
            </AlertDescription>
          </Alert>
        )}

        {eligibleUpgradeSources.length > 0 && (
          <div className='space-y-1.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Upgrade from existing subscription')}
            </p>
            <Combobox
              options={[
                { value: '0', label: t('New purchase (full price)') },
                ...eligibleUpgradeSources.map((record) => {
                  const sub = record.subscription
                  const title =
                    record.plan_title ||
                    props.planTitleMap?.get(sub.plan_id) ||
                    `#${sub.plan_id}`
                  const subPrice = Number(
                    sub.price_amount || record.plan_price || 0
                  ).toFixed(2)
                  return {
                    value: String(sub.id),
                    label: `${title} · #${sub.id} ($${subPrice})`,
                  }
                }),
              ]}
              value={selectedSourceId}
              onValueChange={(v) => v !== null && setSelectedSourceId(v)}
              disabled={paying}
              className='w-full'
            />
          </div>
        )}

        {previewError && (
          <Alert variant='destructive'>
            <AlertDescription>{previewError}</AlertDescription>
          </Alert>
        )}

        {isUpgrade && checkoutPreview && (
          <Alert>
            <AlertDescription>
              {t(
                'Replacing this subscription will end it immediately upon upgrade'
              )}
            </AlertDescription>
          </Alert>
        )}

        {limitReached && (
          <Alert variant='destructive'>
            <AlertDescription>
              {t('Purchase limit reached')} ({props.purchaseCount}/
              {props.purchaseLimit})
            </AlertDescription>
          </Alert>
        )}

        <div className='flex flex-col gap-2 rounded-md border p-3'>
          <div className='flex items-center justify-between gap-2 text-xs'>
            <span className='text-muted-foreground'>{t('Required')}</span>
            <span>{formatQuota(balanceCost)}</span>
          </div>
          <div className='flex items-center justify-between gap-2 text-xs'>
            <span className='text-muted-foreground'>{t('Available')}</span>
            <span>{formatQuota(userQuota)}</span>
          </div>
          {!allowBalancePay ? (
            <Alert variant='destructive'>
              <AlertDescription>
                {t('This plan does not allow balance redemption')}
              </AlertDescription>
            </Alert>
          ) : (
            insufficientBalance && (
              <Alert variant='destructive'>
                <AlertDescription>{t('Insufficient balance')}</AlertDescription>
              </Alert>
            )
          )}
          <Button
            variant='outline'
            onClick={handlePayBalance}
            disabled={
              paying ||
              limitReached ||
              !allowBalancePay ||
              insufficientBalance ||
              previewBlocked
            }
          >
            {t('Pay with Balance')}
          </Button>
        </div>

        {hasAnyPayment && (
          <div className='space-y-3'>
            <p className='text-muted-foreground text-xs'>
              {t('Select payment method')}
            </p>
            {(hasStripe || hasCreem || hasWaffoPancake) && (
              <div className='grid grid-cols-2 gap-2 sm:flex'>
                {hasStripe && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayStripe}
                    disabled={
                      paying || limitReached || previewBlocked || stripeTooLow
                    }
                  >
                    Stripe
                  </Button>
                )}
                {hasCreem && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayCreem}
                    disabled={
                      paying || limitReached || previewBlocked || isUpgrade
                    }
                  >
                    Creem
                  </Button>
                )}
                {hasWaffoPancake && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayWaffoPancake}
                    disabled={
                      paying || limitReached || previewBlocked || smallPayTooLow
                    }
                  >
                    Waffo Pancake
                  </Button>
                )}
              </div>
            )}
            {isUpgrade && hasCreem && (
              <p className='text-muted-foreground text-xs'>
                {t('Creem does not support price-difference upgrades')}
              </p>
            )}
            {isUpgrade && hasStripe && stripeTooLow && (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Upgrade difference is too low for Stripe, please use another payment method'
                )}
              </p>
            )}
            {isUpgrade && (hasEpay || hasWaffoPancake) && smallPayTooLow && (
              <p className='text-muted-foreground text-xs'>
                {t('Plan amount is too low')}
              </p>
            )}
            {hasEpay && (
              <div className='grid grid-cols-[minmax(0,1fr)_auto] gap-2'>
                <Combobox
                  options={(props.epayMethods || []).map((m) => ({
                    value: m.type,
                    label: m.name || m.type,
                  }))}
                  value={selectedEpayMethod}
                  onValueChange={(v) => v !== null && setSelectedEpayMethod(v)}
                  disabled={limitReached || previewBlocked || smallPayTooLow}
                  className='flex-1'
                />
                <Button
                  onClick={handlePayEpay}
                  disabled={
                    paying ||
                    !selectedEpayMethod ||
                    limitReached ||
                    previewBlocked ||
                    smallPayTooLow
                  }
                >
                  {t('Pay')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
