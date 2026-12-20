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
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { reverseAdminCommission } from '../api'
import { formatCommissionRate, getCommissionSourceLabelKey } from '../lib'
import type { AffiliateCommissionDTO } from '../types'

interface CommissionReverseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  commission: AffiliateCommissionDTO | null
  onSuccess?: () => void
}

export function CommissionReverseDialog({
  open,
  onOpenChange,
  commission,
  onSuccess,
}: CommissionReverseDialogProps) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [deductWalletOnShortfall, setDeductWalletOnShortfall] = useState(false)

  useEffect(() => {
    if (open) {
      setReason('')
      setDeductWalletOnShortfall(false)
    }
  }, [open, commission?.id])

  const reverseMutation = useMutation({
    mutationFn: async ({
      commissionId,
      auditReason,
      deductWallet,
    }: {
      commissionId: number
      auditReason: string
      deductWallet: boolean
    }) =>
      requireServerSuccess(
        await reverseAdminCommission(commissionId, {
          reason: auditReason,
          deduct_wallet_on_shortfall: deductWallet,
        })
      ),
    onSuccess: (res) => {
      const result = res.data
      if (result) {
        toast.success(
          t(
            'Commission #{{id}} reversed (Affiliate: -{{aff}}, Wallet: -{{wallet}}, Unrecovered: {{unrecovered}})',
            {
              id: result.commission_id,
              aff: formatQuota(result.deducted_aff_quota),
              wallet: formatQuota(result.deducted_wallet_quota),
              unrecovered: formatQuota(result.unrecovered_quota),
            }
          )
        )
      } else {
        toast.success(t('Commission reversed successfully'))
      }
      onOpenChange(false)
      onSuccess?.()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to reverse commission'))
    },
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!commission) return
    reverseMutation.mutate({
      commissionId: commission.id,
      auditReason: reason.trim(),
      deductWallet: deductWalletOnShortfall,
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Reverse / Clawback Commission')}
      description={t(
        'Audited reversal marks this commission as reversed and recovers quota from the beneficiary.'
      )}
      contentClassName='rounded-[2px] sm:max-w-lg'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            className='rounded-[2px]'
            disabled={reverseMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='commission-reverse-form'
            variant='destructive'
            className='rounded-[2px] font-mono text-xs uppercase'
            disabled={reverseMutation.isPending || !commission}
          >
            {reverseMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <RotateCcw className='size-3.5' aria-hidden='true' />
            )}
            {t('Confirm Reversal')}
          </Button>
        </>
      }
    >
      {commission ? (
        <form
          id='commission-reverse-form'
          onSubmit={handleSubmit}
          className='space-y-4'
        >
          <div className='border-border bg-muted/30 grid grid-cols-2 gap-2.5 rounded-[2px] border p-3 text-xs'>
            <div>
              <div className='lyber-eyebrow'>{t('Commission ID')}</div>
              <div className='mt-0.5 font-mono font-semibold'>
                #{commission.id}
              </div>
            </div>
            <div>
              <div className='lyber-eyebrow'>{t('Commission Amount')}</div>
              <div className='text-destructive mt-0.5 font-mono font-semibold tabular-nums'>
                {formatQuota(commission.commission_quota)}
              </div>
            </div>
            <div>
              <div className='lyber-eyebrow'>{t('Beneficiary')}</div>
              <div className='mt-0.5 font-medium'>
                {commission.beneficiary_username ||
                  `#${commission.beneficiary_user_id}`}{' '}
                <span className='text-muted-foreground font-mono'>
                  #{commission.beneficiary_user_id}
                </span>
              </div>
            </div>
            <div>
              <div className='lyber-eyebrow'>{t('Source')}</div>
              <div className='mt-0.5'>
                {t(getCommissionSourceLabelKey(commission.source_type))} · L
                {commission.level} ({formatCommissionRate(commission.rate)})
              </div>
            </div>
            <div className='col-span-2'>
              <div className='lyber-eyebrow'>{t('Event Key')}</div>
              <div className='text-muted-foreground mt-0.5 truncate font-mono text-[11px]'>
                {commission.event_key}
              </div>
            </div>
          </div>

          <Alert variant='destructive' className='rounded-[2px]'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {t(
                'This action is irreversible and writes an administrative audit record. Pending affiliate rewards are deducted first.'
              )}
            </AlertDescription>
          </Alert>

          <div className='space-y-1.5'>
            <Label htmlFor='reverse-reason'>{t('Reversal Reason')}</Label>
            <Textarea
              id='reverse-reason'
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={255}
              placeholder={t(
                'e.g. Order refunded, payment chargeback, or fraud adjustment...'
              )}
              className='rounded-[2px]'
            />
          </div>

          <div className='border-border flex items-center justify-between gap-3 rounded-[2px] border p-3'>
            <div className='space-y-0.5'>
              <Label htmlFor='reverse-deduct-wallet'>
                {t('Deduct Shortfall from Main Wallet')}
              </Label>
              <p className='text-muted-foreground text-[11px]'>
                {t(
                  'If the beneficiary has already transferred rewards out of pending affiliate quota, deduct any remaining shortfall from their main wallet quota.'
                )}
              </p>
            </div>
            <Switch
              id='reverse-deduct-wallet'
              checked={deductWalletOnShortfall}
              onCheckedChange={setDeductWalletOnShortfall}
            />
          </div>
        </form>
      ) : null}
    </Dialog>
  )
}
