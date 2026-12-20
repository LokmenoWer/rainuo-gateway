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
  AlertTriangle,
  ChevronDown,
  KeyRound,
  Loader2,
  ShieldAlert,
} from 'lucide-react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DocsLink } from '@/components/docs-link'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { usePasskeyManagement } from '@/features/auth/passkey'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'

interface PasskeyCardProps {
  loading: boolean
}

export function PasskeyCard(props: PasskeyCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const {
    status,
    statusError,
    fetchStatus,
    loading,
    registering,
    removing,
    supported,
    enabled,
    lastUsed,
    register,
    remove,
  } = usePasskeyManagement()

  const verification = useSecureVerification()

  const handleRegister = useCallback(async () => {
    if (registering || removing || verification.isActive) return
    const proof = await verification.requestVerification({
      scope: 'passkey.register',
    })
    if (!proof) return
    try {
      await register(proof.proof_token)
      toast.success(t('Passkey registered successfully'))
    } catch (error) {
      const failure = AuthOperationError.from(error)
      if (failure.code !== 'AUTH_CANCELLED') handleServerError(failure)
    }
  }, [register, registering, removing, t, verification])

  const handleRemove = useCallback(async () => {
    if (registering || removing || verification.isActive) return
    setConfirmOpen(false)
    const proof = await verification.requestVerification({
      scope: 'passkey.delete',
    })
    if (!proof) return
    try {
      await remove(proof.proof_token)
      toast.success(t('Passkey removed successfully'))
    } catch (error) {
      const failure = AuthOperationError.from(error)
      if (failure.code !== 'AUTH_CANCELLED') handleServerError(failure)
    }
  }, [registering, remove, removing, t, verification])

  if (props.loading || loading) {
    return (
      <Card data-card-hover='false' className='gap-0 overflow-hidden py-0'>
        <CardHeader className='p-3 sm:p-5'>
          <Skeleton className='h-6 w-48' />
        </CardHeader>
        <CardContent className='p-3 sm:p-5'>
          <Skeleton className='h-20 w-full' />
        </CardContent>
      </Card>
    )
  }

  if (statusError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-1.5'>
            <span>{t('Passkey Login')}</span>
            <DocsLink section='account-security' />
          </CardTitle>
        </CardHeader>
        <CardContent className='space-y-3'>
          <p role='alert'>{t(statusError)}</p>
          <Button onClick={() => void fetchStatus()}>{t('Retry')}</Button>
        </CardContent>
      </Card>
    )
  }

  const formattedLastUsed =
    lastUsed && !Number.isNaN(Date.parse(lastUsed))
      ? formatTimestampRelative(Date.parse(lastUsed), 'milliseconds', locale)
      : t('Not used yet')

  const showUnsupportedNotice = !supported && !enabled
  let backupStatus: {
    label: string
    variant: 'success' | 'warning' | 'neutral'
  } | null = null

  if (status?.backup_eligible !== undefined) {
    backupStatus = {
      label: t('No backup'),
      variant: 'neutral',
    }

    if (status.backup_eligible) {
      backupStatus = {
        label: status.backup_state ? t('Backed up') : t('Not backed up'),
        variant: status.backup_state ? 'success' : 'warning',
      }
    }
  }

  return (
    <>
      <Card data-card-hover='false' className='gap-0 overflow-hidden py-0'>
        <CardHeader className='p-3 sm:p-5'>
          <CardTitle className='flex items-center gap-1.5 text-lg tracking-tight sm:text-xl'>
            <span>{t('Passkey Login')}</span>
            <DocsLink section='account-security' />
          </CardTitle>
        </CardHeader>

        <CardContent className='p-3 sm:p-5'>
          <div className='space-y-5'>
            <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between xl:flex-col 2xl:flex-row'>
              <div className='flex min-w-0 items-start gap-4'>
                <IconBadge tone='info' size='sm'>
                  <KeyRound />
                </IconBadge>
                <div className='min-w-0 space-y-1.5'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <p className='font-medium'>{t('Passkey Authentication')}</p>
                    <StatusBadge
                      label={enabled ? t('Enabled') : t('Disabled')}
                      variant={enabled ? 'success' : 'neutral'}
                      showDot
                      copyable={false}
                    />
                  </div>
                  {(enabled || lastUsed || backupStatus) && (
                    <Collapsible>
                      <CollapsibleTrigger
                        render={
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='text-muted-foreground hover:text-foreground -ml-2 h-7 gap-1 px-2 text-xs'
                          />
                        }
                      >
                        <span>{t('Details')}</span>
                        <ChevronDown className='size-3.5 transition-transform duration-150 [[data-panel-open]>&]:rotate-180' />
                      </CollapsibleTrigger>
                      <CollapsibleContent className='space-y-1.5 pt-1.5'>
                        {backupStatus && (
                          <div>
                            <StatusBadge
                              label={backupStatus.label}
                              variant={backupStatus.variant}
                              showDot
                              copyable={false}
                            />
                          </div>
                        )}
                        <p className='text-muted-foreground text-xs'>
                          {t('Last used:')} {formattedLastUsed}
                        </p>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </div>
              </div>

              {!enabled && (
                <Button
                  className='w-full sm:w-auto xl:w-full 2xl:w-auto'
                  onClick={handleRegister}
                  disabled={!supported || registering || verification.isActive}
                >
                  {registering && (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  )}
                  {t('Enable Passkey')}
                </Button>
              )}
            </div>

            {enabled && (
              <div className='flex flex-col gap-3 border-t pt-5 sm:flex-row xl:flex-col 2xl:flex-row'>
                <Button
                  variant='destructive'
                  className='flex-1'
                  disabled={removing}
                  onClick={() => setConfirmOpen(true)}
                >
                  {removing ? (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  ) : (
                    <AlertTriangle className='mr-2 h-4 w-4' />
                  )}
                  {t('Remove Passkey')}
                </Button>
              </div>
            )}

            {showUnsupportedNotice && (
              <div className='bg-muted/60 text-muted-foreground flex items-center gap-3 rounded-md p-3.5 text-sm'>
                <ShieldAlert className='h-4 w-4 flex-shrink-0 text-amber-500' />
                <p className='text-foreground font-medium'>
                  {t('Passkey not supported on this device')}
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Remove Passkey?')}
        desc={t(
          'Removing Passkey will require you to sign in with your password next time. You can re-register anytime.'
        )}
        cancelBtnText={t('Cancel')}
        confirmText={t('Remove')}
        destructive
        isLoading={removing}
        handleConfirm={handleRemove}
      />

      <SecureVerificationDialog {...verification.dialogProps} />
    </>
  )
}
