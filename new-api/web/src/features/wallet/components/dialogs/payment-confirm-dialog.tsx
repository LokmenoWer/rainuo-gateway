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
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatLocalCurrencyAmount } from '@/lib/currency'

import { DEFAULT_DISCOUNT_RATE } from '../../constants'
import { formatCurrency, getPaymentIcon } from '../../lib'
import type { PaymentMethod } from '../../types'

interface PaymentConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  topupAmount: number
  paymentAmount: number
  paymentMethod: PaymentMethod | undefined
  calculating: boolean
  processing: boolean
  discountRate?: number
  usdExchangeRate?: number
}

export function PaymentConfirmDialog(props: PaymentConfirmDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const discountRate = props.discountRate ?? DEFAULT_DISCOUNT_RATE
  const usdExchangeRate = props.usdExchangeRate ?? 1
  const hasDiscount =
    discountRate > 0 && discountRate < 1 && props.paymentAmount > 0
  const originalAmount = hasDiscount ? props.paymentAmount / discountRate : 0
  const discountAmount = hasDiscount ? originalAmount - props.paymentAmount : 0

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Confirm Payment')}
      titleClassName='text-xl font-semibold'
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      footerClassName='grid grid-cols-2 gap-2 sm:flex'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => props.onOpenChange(false)}
            disabled={props.processing}
          >
            {t('Cancel')}
          </Button>
          <Button onClick={props.onConfirm} disabled={props.processing}>
            {props.processing && (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            )}
            {t('Confirm Payment')}
          </Button>
        </>
      }
    >
      <div className='space-y-3 py-3 sm:space-y-4 sm:py-4'>
        <div className='flex items-center justify-between gap-2'>
          <span className='text-muted-foreground shrink-0 text-sm'>
            {t('Topup Amount')}
          </span>
          <span className='text-lg font-semibold'>
            {formatLocalCurrencyAmount(props.topupAmount * usdExchangeRate, {
              digitsLarge: 2,
              digitsSmall: 2,
              abbreviate: false,
            })}
          </span>
        </div>

        <div className='flex items-center justify-between gap-2'>
          <span className='text-muted-foreground shrink-0 text-sm'>
            {t('You Pay')}
          </span>
          {props.calculating ? (
            <Skeleton className='h-6 w-24' />
          ) : (
            <div className='flex items-baseline gap-2'>
              <span className='text-2xl font-semibold'>
                {formatCurrency(props.paymentAmount, locale)}
              </span>
              {hasDiscount && (
                <span className='text-muted-foreground text-sm line-through'>
                  {formatCurrency(originalAmount, locale)}
                </span>
              )}
            </div>
          )}
        </div>

        {hasDiscount && !props.calculating && (
          <div className='bg-muted/50 rounded-lg p-3'>
            <div className='flex items-center justify-between text-sm'>
              <span className='text-muted-foreground'>{t('You save')}</span>
              <span className='text-success font-semibold'>
                {formatCurrency(discountAmount, locale)}
              </span>
            </div>
          </div>
        )}

        <div className='border-t pt-4'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground shrink-0 text-sm'>
              {t('Payment Method')}
            </span>
            <div className='flex min-w-0 items-center gap-2'>
              {getPaymentIcon(
                props.paymentMethod?.type,
                'h-4 w-4 shrink-0',
                props.paymentMethod?.icon,
                props.paymentMethod?.name
              )}
              <span className='truncate font-medium'>
                {props.paymentMethod?.name}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
