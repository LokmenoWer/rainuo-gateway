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
import { Gift, ExternalLink, Loader2, Receipt, WalletCards } from 'lucide-react'
import { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatCurrency,
  getDiscountLabel,
  getPaymentIcon,
  getMinTopupAmount,
  calculatePresetPricing,
} from '../lib'
import type {
  PaymentMethod,
  PresetAmount,
  TopupInfo,
  CreemProduct,
  WaffoPayMethod,
} from '../types'
import { CreemProductsSection } from './creem-products-section'

interface RechargeFormCardProps {
  topupInfo: TopupInfo | null
  presetAmounts: PresetAmount[]
  selectedPreset: number | null
  onSelectPreset: (preset: PresetAmount) => void
  topupAmount: number
  onTopupAmountChange: (amount: number) => void
  paymentAmount: number
  calculating: boolean
  onPaymentMethodSelect: (method: PaymentMethod) => void
  paymentLoading: string | null
  redemptionCode: string
  onRedemptionCodeChange: (code: string) => void
  onRedeem: () => void
  redeeming: boolean
  topupLink?: string
  loading?: boolean
  priceRatio?: number
  usdExchangeRate?: number
  onOpenBilling?: () => void
  creemProducts?: CreemProduct[]
  enableCreemTopup?: boolean
  onCreemProductSelect?: (product: CreemProduct) => void
  enableWaffoTopup?: boolean
  waffoPayMethods?: WaffoPayMethod[]
  waffoMinTopup?: number
  onWaffoMethodSelect?: (method: WaffoPayMethod, index: number) => void
  enableWaffoPancakeTopup?: boolean
}

export function RechargeFormCard(props: RechargeFormCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const priceRatio = props.priceRatio ?? 1
  const usdExchangeRate = props.usdExchangeRate ?? 1
  const [localAmount, setLocalAmount] = useState(props.topupAmount.toString())

  useEffect(() => {
    // Empty string must survive, otherwise the field can never be cleared
    setLocalAmount((prev) =>
      prev === '' && props.topupAmount === 0
        ? prev
        : props.topupAmount.toString()
    )
  }, [props.topupAmount])

  const handleAmountChange = (value: string) => {
    setLocalAmount(value)
    const numValue = Number.parseInt(value) || 0
    if (numValue >= 0) {
      props.onTopupAmountChange(numValue)
    }
  }

  const hasConfigurableTopup =
    props.topupInfo?.enable_online_topup ||
    props.topupInfo?.enable_stripe_topup ||
    props.enableWaffoTopup ||
    props.enableWaffoPancakeTopup
  const hasAnyTopup = hasConfigurableTopup || props.enableCreemTopup
  const hasStandardPaymentMethods =
    Array.isArray(props.topupInfo?.pay_methods) &&
    props.topupInfo.pay_methods.length > 0
  const hasWaffoPaymentMethods =
    Array.isArray(props.waffoPayMethods) && props.waffoPayMethods.length > 0
  const minTopup = getMinTopupAmount(props.topupInfo)
  const redemptionEnabled = props.topupInfo?.enable_redemption !== false

  if (props.loading) {
    return (
      <Card
        data-card-hover='false'
        className='border-border gap-0 overflow-hidden rounded-[2px] py-0'
      >
        <CardHeader className='border-border border-b p-3 !pb-3 sm:p-5 sm:!pb-5'>
          <Skeleton className='h-6 w-32 rounded-[2px]' />
          <Skeleton className='mt-2 h-4 w-48 rounded-[2px]' />
        </CardHeader>
        <CardContent className='space-y-4 p-3 sm:space-y-6 sm:p-5'>
          <div className='space-y-4 sm:space-y-6'>
            {/* Preset Amounts Skeleton */}
            <div className='space-y-3'>
              <Skeleton className='h-3 w-16 rounded-[2px]' />
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                {Array.from({ length: 8 }, (_, index) => `preset-${index}`).map(
                  (key) => (
                    <Skeleton key={key} className='h-[72px] rounded-[2px]' />
                  )
                )}
              </div>
            </div>

            {/* Custom Amount Input Skeleton */}
            <div className='space-y-3'>
              <Skeleton className='h-3 w-28 rounded-[2px]' />
              <Skeleton className='h-[42px] w-full rounded-[2px]' />
            </div>

            {/* Payment Methods Skeleton */}
            <div className='space-y-3'>
              <Skeleton className='h-3 w-32 rounded-[2px]' />
              <div className='flex flex-wrap gap-3'>
                {['primary', 'secondary', 'tertiary'].map((key) => (
                  <Skeleton key={key} className='h-10 w-24 rounded-[2px]' />
                ))}
              </div>
            </div>
          </div>

          {/* Redemption Code Section Skeleton */}
          <div className='border-border space-y-3 border-t pt-8'>
            <Skeleton className='h-3 w-24 rounded-[2px]' />
            <div className='flex gap-2'>
              <Skeleton className='h-10 flex-1 rounded-[2px]' />
              <Skeleton className='h-10 w-20 rounded-[2px]' />
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <TitledCard
      title={
        <span className='inline-flex items-center gap-1.5'>
          <span>{t('Add Funds')}</span>
          <DocsLink section='wallet' />
        </span>
      }
      icon={<WalletCards className='h-4 w-4' />}
      iconTone='success'
      className='border-border rounded-[2px]'
      headerClassName='border-border'
      titleClassName='font-mono text-xs font-semibold uppercase tracking-[0.09em] sm:text-sm'
      disableHoverEffect
      action={
        props.onOpenBilling ? (
          <Button
            variant='outline'
            size='sm'
            onClick={props.onOpenBilling}
            className='w-full gap-2 rounded-[2px] font-mono text-xs tracking-[0.06em] uppercase sm:w-auto'
          >
            <Receipt className='h-4 w-4' />
            {t('Order History')}
          </Button>
        ) : null
      }
      contentClassName='space-y-4 sm:space-y-6'
    >
      {/* Online Topup Section */}
      {hasAnyTopup ? (
        <div className='space-y-4 sm:space-y-6'>
          {hasConfigurableTopup && (
            <>
              {props.presetAmounts.length > 0 && (
                <div className='space-y-2.5 sm:space-y-3'>
                  <Label className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
                    {t('Amount')}
                  </Label>
                  <div className='grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4'>
                    {props.presetAmounts.map((preset) => {
                      const discount =
                        preset.discount ||
                        props.topupInfo?.discount?.[preset.value] ||
                        1.0
                      const {
                        displayValue,
                        actualPrice,
                        savedAmount,
                        hasDiscount,
                      } = calculatePresetPricing(
                        preset.value,
                        priceRatio,
                        discount,
                        usdExchangeRate
                      )
                      const isSelected = props.selectedPreset === preset.value
                      return (
                        <Button
                          key={preset.value}
                          variant='outline'
                          className={cn(
                            'flex h-auto min-h-16 flex-col items-start rounded-[2px] border px-3 py-2.5 text-left font-mono whitespace-normal tabular-nums sm:min-h-[72px] sm:p-4',
                            isSelected
                              ? 'border-[#0b0b0a] bg-[var(--lyber-accent,#ffd700)] font-bold text-[#0b0b0a] hover:bg-[var(--lyber-accent-hover,#ffe766)] hover:text-[#0b0b0a] dark:border-[#ffd700]'
                              : 'border-border bg-card hover:border-foreground/50'
                          )}
                          onClick={() => props.onSelectPreset(preset)}
                        >
                          <div className='flex w-full items-center justify-between gap-1'>
                            <div className='font-display text-base font-bold sm:text-lg'>
                              {formatNumber(displayValue, locale)}
                            </div>
                            {hasDiscount && (
                              <div
                                className={cn(
                                  'text-[11px] font-semibold',
                                  isSelected ? 'text-[#0b0b0a]' : 'text-success'
                                )}
                              >
                                {getDiscountLabel(discount, t)}
                              </div>
                            )}
                          </div>
                          <div
                            className={cn(
                              'mt-1.5 w-full text-xs sm:mt-2',
                              isSelected
                                ? 'font-medium text-[#0b0b0a]/80'
                                : 'text-muted-foreground'
                            )}
                          >
                            {hasDiscount && savedAmount > 0 ? (
                              <Trans
                                t={t}
                                i18nKey='Pay {{amount}} <savings>• Save {{saved}}</savings>'
                                values={{
                                  amount: formatCurrency(actualPrice, locale),
                                  saved: formatCurrency(savedAmount, locale),
                                }}
                                components={{
                                  savings: (
                                    <span
                                      className={
                                        isSelected
                                          ? 'font-bold text-[#0b0b0a]'
                                          : 'text-success'
                                      }
                                    />
                                  ),
                                }}
                              />
                            ) : (
                              t('Pay {{amount}}', {
                                amount: formatCurrency(actualPrice, locale),
                              })
                            )}
                          </div>
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className='space-y-2.5 sm:space-y-3'>
                <Label
                  htmlFor='topup-amount'
                  className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'
                >
                  {t('Custom Amount')}
                </Label>
                <div className='grid grid-cols-[minmax(0,1fr)_minmax(110px,0.55fr)] gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center'>
                  <Input
                    id='topup-amount'
                    type='number'
                    value={localAmount}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    min={minTopup}
                    placeholder={t('Minimum {{amount}}', { amount: minTopup })}
                    className='border-border h-9 rounded-[2px] font-mono text-base tabular-nums sm:h-10 sm:text-lg'
                  />
                  <div className='border-border bg-muted/30 flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-[2px] border px-3 sm:min-h-10 lg:min-w-52'>
                    <span className='text-muted-foreground truncate font-mono text-[11px] uppercase'>
                      {t('Amount to pay:')}
                    </span>
                    {props.calculating ? (
                      <Skeleton className='h-5 w-16 rounded-[2px]' />
                    ) : (
                      <span className='font-mono text-sm font-bold tabular-nums'>
                        {formatCurrency(props.paymentAmount, locale)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className='space-y-2.5 sm:space-y-3'>
                <Label className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
                  {t('Payment Method')}
                </Label>
                {hasStandardPaymentMethods ? (
                  <div className='grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3'>
                    {props.topupInfo?.pay_methods?.map((method) => {
                      const methodMinTopup = Math.max(
                        method.min_topup || 0,
                        getMinTopupAmount(props.topupInfo)
                      )
                      const disabled = methodMinTopup > props.topupAmount
                      const disabledReason = disabled
                        ? t('Minimum topup amount: {{amount}}', {
                            amount: methodMinTopup,
                          })
                        : undefined
                      const disabledLabel = disabled
                        ? `${t('Minimum:')} ${methodMinTopup}`
                        : undefined

                      const button = (
                        <Button
                          key={method.type}
                          variant='outline'
                          onClick={() => props.onPaymentMethodSelect(method)}
                          disabled={disabled || !!props.paymentLoading}
                          title={disabledReason}
                          aria-label={
                            disabledReason
                              ? `${method.name}. ${disabledReason}`
                              : method.name
                          }
                          className='border-border hover:border-foreground/50 min-h-14 min-w-0 justify-start gap-2 rounded-[2px] px-3 py-2 text-left font-mono text-xs'
                        >
                          {props.paymentLoading === method.type ? (
                            <Loader2 className='h-4 w-4 animate-spin' />
                          ) : (
                            getPaymentIcon(
                              method.type,
                              'h-4 w-4',
                              method.icon,
                              method.name
                            )
                          )}
                          <span className='flex min-w-0 flex-col items-start gap-0.5'>
                            <span className='max-w-full truncate font-semibold'>
                              {method.name}
                            </span>
                            {disabledLabel && (
                              <span className='text-muted-foreground max-w-full truncate text-[11px] leading-4 font-normal'>
                                {disabledLabel}
                              </span>
                            )}
                          </span>
                        </Button>
                      )

                      return disabled ? (
                        <TooltipProvider key={method.type}>
                          <Tooltip>
                            <TooltipTrigger render={button} />
                            <TooltipContent>{disabledReason}</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ) : (
                        button
                      )
                    })}
                  </div>
                ) : null}
                {!hasStandardPaymentMethods && !hasWaffoPaymentMethods && (
                  <Alert className='rounded-[2px]'>
                    <AlertDescription>
                      {t(
                        'No payment methods available. Please contact administrator.'
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              {props.enableWaffoTopup &&
                hasWaffoPaymentMethods &&
                props.onWaffoMethodSelect && (
                  <div className='space-y-2.5 sm:space-y-3'>
                    <Label className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
                      {t('Waffo Payment')}
                    </Label>
                    <div className='grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3'>
                      {props.waffoPayMethods?.map((method, index) => {
                        const loadingKey = `waffo-${index}`
                        const methodKey = `${method.payMethodType ?? 'unknown'}-${method.payMethodName ?? method.name}`
                        const waffoMin = props.waffoMinTopup || 0
                        const belowMin = waffoMin > props.topupAmount
                        const disabledReason = belowMin
                          ? t('Minimum topup amount: {{amount}}', {
                              amount: waffoMin,
                            })
                          : undefined
                        const disabledLabel = belowMin
                          ? `${t('Minimum:')} ${waffoMin}`
                          : undefined

                        let methodIcon = getPaymentIcon('waffo')
                        if (props.paymentLoading === loadingKey) {
                          methodIcon = (
                            <Loader2 className='h-4 w-4 animate-spin' />
                          )
                        } else if (method.icon) {
                          methodIcon = (
                            <img
                              src={method.icon}
                              alt={method.name}
                              className='h-4 w-4 object-contain'
                            />
                          )
                        }

                        const button = (
                          <Button
                            key={methodKey}
                            variant='outline'
                            onClick={() =>
                              props.onWaffoMethodSelect?.(method, index)
                            }
                            disabled={belowMin || !!props.paymentLoading}
                            title={disabledReason}
                            aria-label={
                              disabledReason
                                ? `${method.name}. ${disabledReason}`
                                : method.name
                            }
                            className='border-border hover:border-foreground/50 min-h-14 min-w-0 justify-start gap-2 rounded-[2px] px-3 py-2 text-left font-mono text-xs'
                          >
                            {methodIcon}
                            <span className='flex min-w-0 flex-col items-start gap-0.5'>
                              <span className='max-w-full truncate font-semibold'>
                                {method.name}
                              </span>
                              {disabledLabel && (
                                <span className='text-muted-foreground max-w-full truncate text-[11px] leading-4 font-normal'>
                                  {disabledLabel}
                                </span>
                              )}
                            </span>
                          </Button>
                        )

                        return belowMin ? (
                          <TooltipProvider key={methodKey}>
                            <Tooltip>
                              <TooltipTrigger render={button} />
                              <TooltipContent>{disabledReason}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          button
                        )
                      })}
                    </div>
                  </div>
                )}
            </>
          )}
        </div>
      ) : (
        <Alert className='rounded-[2px]'>
          <AlertDescription>
            {t(
              'Online topup is not enabled. Please use redemption code or contact administrator.'
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Creem Products Section */}
      {props.enableCreemTopup &&
        Array.isArray(props.creemProducts) &&
        props.creemProducts.length > 0 &&
        props.onCreemProductSelect && (
          <div className='border-border space-y-2.5 border-t pt-4 sm:space-y-3 sm:pt-6'>
            <Label className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
              {t('Creem Payment')}
            </Label>
            <CreemProductsSection
              products={props.creemProducts}
              onProductSelect={props.onCreemProductSelect}
            />
          </div>
        )}

      {/* Redemption Code Section */}
      {redemptionEnabled ? (
        <div className='border-border space-y-2.5 border-t pt-4 sm:space-y-3 sm:pt-6'>
          <div className='flex items-center gap-2'>
            <IconBadge tone='warning' size='xs' className='rounded-[2px]'>
              <Gift />
            </IconBadge>
            <Label
              htmlFor='redemption-code'
              className='text-muted-foreground font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'
            >
              {t('Have a Code?')}
            </Label>
            <DocsLink section='wallet' />
          </div>
          <div className='grid grid-cols-[minmax(0,1fr)_auto] gap-2'>
            <Input
              id='redemption-code'
              value={props.redemptionCode}
              onChange={(e) => props.onRedemptionCodeChange(e.target.value)}
              placeholder={t('Enter your redemption code')}
              className='border-border h-9 min-w-0 rounded-[2px] font-mono text-xs'
            />
            <Button
              onClick={props.onRedeem}
              disabled={props.redeeming}
              className='h-9 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] px-4 font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
            >
              {props.redeeming && (
                <Loader2 className='mr-2 h-4 w-4 animate-spin' />
              )}
              {t('Redeem')}
            </Button>
          </div>
          {props.topupLink && (
            <p className='text-muted-foreground text-xs'>
              {t('Need a redemption code?')}{' '}
              <a
                href={props.topupLink}
                target='_blank'
                rel='noopener noreferrer'
                className='inline-flex items-center gap-1 underline-offset-4 hover:underline'
              >
                {t('Get one here')}
                <ExternalLink className='h-3 w-3' />
              </a>
            </p>
          )}
        </div>
      ) : (
        <Alert className='border-border rounded-[2px] border-t'>
          <AlertDescription>
            {t(
              'Redemption codes are disabled until the administrator confirms compliance terms.'
            )}
          </AlertDescription>
        </Alert>
      )}
    </TitledCard>
  )
}
