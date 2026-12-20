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
import type { TFunction } from 'i18next'
import {
  KeyRound,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TitledCard } from '@/components/ui/titled-card'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { executePoolAccountAction } from '../api'
import {
  formatDurationCompact,
  getPoolAccountState,
} from '../lib/account-state'
import type {
  PoolAccount,
  PoolAccountActionType,
  PoolChannel,
  PoolGroup,
  PoolInstanceStatus,
  PoolQuotaWindow,
} from '../types'
import { PoolAccountImportDialog } from './pool-account-import-dialog'
import { PoolAccountTestDialog } from './pool-account-test-dialog'

type PoolAccountsPanelProps = {
  accounts: PoolAccount[]
  groups: PoolGroup[]
  channels?: PoolChannel[]
  instances?: PoolInstanceStatus[]
  instanceKey?: string
  onChanged?: () => void
}

function relativeTime(value: string | null, locale: Intl.LocalesArgument) {
  if (value == null) return '-'
  return formatTimestampRelative(
    new Date(value).getTime(),
    'milliseconds',
    locale
  )
}

function QuotaWindowItem({
  label,
  window,
  t,
}: {
  label: string
  window?: PoolQuotaWindow | null
  t: TFunction
}) {
  if (window == null) return null
  const pct = Math.max(0, window.utilization)
  const isExhausted = pct >= 100
  const isWarn = !isExhausted && (pct >= 80 || window.exhausts_before_reset)

  let etaText = ''
  if (isExhausted) {
    etaText = t('Exhausted')
  } else if (
    window.exhausts_before_reset &&
    window.estimated_exhaust_seconds != null
  ) {
    etaText = t('ETA {{duration}}', {
      duration: formatDurationCompact(window.estimated_exhaust_seconds),
    })
  } else if (window.remaining_seconds > 0) {
    etaText = t('Resets {{duration}}', {
      duration: formatDurationCompact(window.remaining_seconds),
    })
  }

  let etaClassName = 'text-muted-foreground'
  if (isExhausted) {
    etaClassName = 'text-destructive'
  } else if (window.exhausts_before_reset) {
    etaClassName = 'text-amber-600 dark:text-amber-400'
  }

  return (
    <div className='flex items-center gap-2 text-xs'>
      <span className='text-muted-foreground w-6 shrink-0 font-mono'>
        {label}
      </span>
      <span
        className={cn(
          'font-mono tabular-nums',
          isExhausted && 'text-destructive font-semibold',
          isWarn && 'font-medium text-amber-600 dark:text-amber-400'
        )}
      >
        {pct.toFixed(pct >= 10 ? 0 : 1)}%
      </span>
      {etaText !== '' && (
        <span className={cn('text-[11px]', etaClassName)}>({etaText})</span>
      )}
    </div>
  )
}

export function PoolAccountsPanel(props: PoolAccountsPanelProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [testingAccount, setTestingAccount] = useState<PoolAccount | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const groupNames = new Map(
    props.groups.map((group) => [group.id, group.name])
  )
  const now = Date.now()

  const actionMutation = useMutation({
    mutationFn: async (vars: {
      account: PoolAccount
      action: Exclude<PoolAccountActionType, 'test'>
      schedulable?: boolean
    }) => {
      const key = `${vars.account.id}:${vars.action}`
      setPendingKey(key)
      const res = await executePoolAccountAction(vars.account.id, vars.action, {
        schedulable: vars.schedulable,
        instance_key: vars.account.instance_key || props.instanceKey,
      })
      if (!res.success) {
        throw createServerError(res, t('Account action failed'))
      }
      return { vars, data: res.data }
    },
    onSuccess: ({ vars, data }) => {
      toast.success(
        data?.message ||
          t('Account {{name}} updated', { name: vars.account.name })
      )
      props.onChanged?.()
    },
    onError: (error) => {
      handleServerError(error, t('Account action failed'))
    },
    onSettled: () => {
      setPendingKey(null)
    },
  })

  return (
    <TitledCard
      title={t('Pool accounts')}
      description={t(
        'Upstream accounts managed by Sub2API. Manage scheduling, rate limits, token refresh, or connectivity tests directly below.'
      )}
      icon={<Users className='size-4' aria-hidden='true' />}
      action={
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => setImportOpen(true)}
        >
          <Upload className='size-4' aria-hidden='true' />
          {t('Import Accounts')}
        </Button>
      }
      disableHoverEffect
    >
      {props.accounts.length === 0 ? (
        <EmptyState title={t('No pool accounts')} />
      ) : (
        <div className='overflow-x-auto p-4 sm:p-5'>
          <Table className='min-w-[1080px]'>
            <TableHeader>
              <TableRow className='bg-muted/40 hover:bg-muted/40'>
                <TableHead className='h-9 px-4 text-xs'>
                  {t('Account')}
                </TableHead>
                <TableHead className='h-9 text-xs'>{t('Status')}</TableHead>
                <TableHead className='h-9 text-xs'>{t('Platform')}</TableHead>
                <TableHead className='h-9 text-xs'>{t('Group')}</TableHead>
                <TableHead className='h-9 text-xs'>
                  {t('Quota Windows')}
                </TableHead>
                <TableHead className='h-9 text-xs'>
                  {t('Concurrency')}
                </TableHead>
                <TableHead className='h-9 text-xs'>{t('Last Used')}</TableHead>
                <TableHead className='h-9 px-4 text-right text-xs'>
                  {t('Actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {props.accounts.map((account) => {
                const state = getPoolAccountState(account, now)
                const detail =
                  account.error_message || account.temp_unschedulable_reason
                const qw = account.quota_windows
                const hasQuota =
                  qw != null && (qw.five_hour != null || qw.seven_day != null)
                const hasError =
                  account.status === 'error' || account.error_message !== ''
                const hasRateLimit =
                  account.rate_limit_reset_at != null ||
                  account.overload_until != null ||
                  account.temp_unschedulable_until != null
                const isRowBusy =
                  actionMutation.isPending &&
                  pendingKey?.startsWith(`${account.id}:`)
                let schedulableIcon = <Play className='size-3' />
                if (pendingKey === `${account.id}:schedulable`) {
                  schedulableIcon = <Loader2 className='size-3 animate-spin' />
                } else if (account.schedulable) {
                  schedulableIcon = <Pause className='size-3' />
                }

                return (
                  <TableRow
                    key={`${account.instance_key ?? 'default'}-${account.id}`}
                    className='hover:bg-muted/30'
                  >
                    <TableCell className='px-4 py-2.5'>
                      <div className='text-sm font-medium'>{account.name}</div>
                      <div className='text-muted-foreground text-[11px]'>
                        {account.type}
                      </div>
                    </TableCell>
                    <TableCell className='py-2.5'>
                      <StatusBadge
                        label={t(state.labelKey)}
                        variant={state.variant}
                        copyable={false}
                      />
                      {state.until != null && (
                        <div className='text-muted-foreground mt-1 text-[11px]'>
                          {t('Back {{time}}', {
                            time: relativeTime(state.until, locale),
                          })}
                        </div>
                      )}
                      {detail !== '' && (
                        <div className='text-muted-foreground mt-1 max-w-[280px] text-[11px] break-words'>
                          {detail}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className='py-2.5 text-sm'>
                      {account.platform}
                    </TableCell>
                    <TableCell className='py-2.5 text-sm'>
                      {(account.group_ids ?? [])
                        .map((id) => groupNames.get(id) ?? `#${id}`)
                        .join(', ') || '-'}
                    </TableCell>
                    <TableCell className='py-2.5'>
                      {hasQuota ? (
                        <div className='space-y-0.5'>
                          <QuotaWindowItem
                            label='5h'
                            window={qw?.five_hour}
                            t={t}
                          />
                          <QuotaWindowItem
                            label='7d'
                            window={qw?.seven_day}
                            t={t}
                          />
                        </div>
                      ) : (
                        <span className='text-muted-foreground text-xs'>-</span>
                      )}
                    </TableCell>
                    <TableCell className='py-2.5 font-mono text-xs tabular-nums'>
                      {account.current_concurrency} / {account.concurrency}
                    </TableCell>
                    <TableCell className='text-muted-foreground py-2.5 text-xs'>
                      {relativeTime(account.last_used_at, locale)}
                    </TableCell>
                    <TableCell className='px-4 py-2.5 text-right'>
                      <div className='flex flex-wrap items-center justify-end gap-1'>
                        <Button
                          type='button'
                          variant='outline'
                          size='xs'
                          disabled={isRowBusy}
                          onClick={() =>
                            actionMutation.mutate({
                              account,
                              action: 'schedulable',
                              schedulable: !account.schedulable,
                            })
                          }
                        >
                          {schedulableIcon}
                          {account.schedulable ? t('Pause') : t('Resume')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='xs'
                          disabled={isRowBusy}
                          onClick={() => setTestingAccount(account)}
                        >
                          <Sparkles className='size-3' />
                          {t('Test')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='xs'
                          disabled={isRowBusy}
                          onClick={() =>
                            actionMutation.mutate({
                              account,
                              action: 'refresh',
                            })
                          }
                        >
                          {pendingKey === `${account.id}:refresh` ? (
                            <Loader2 className='size-3 animate-spin' />
                          ) : (
                            <KeyRound className='size-3' />
                          )}
                          {t('Refresh Token')}
                        </Button>
                        {hasError && (
                          <Button
                            type='button'
                            variant='outline'
                            size='xs'
                            disabled={isRowBusy}
                            onClick={() =>
                              actionMutation.mutate({
                                account,
                                action: 'clear-error',
                              })
                            }
                          >
                            {pendingKey === `${account.id}:clear-error` ? (
                              <Loader2 className='size-3 animate-spin' />
                            ) : (
                              <ShieldAlert className='size-3' />
                            )}
                            {t('Clear Error')}
                          </Button>
                        )}
                        {hasRateLimit && (
                          <Button
                            type='button'
                            variant='outline'
                            size='xs'
                            disabled={isRowBusy}
                            onClick={() =>
                              actionMutation.mutate({
                                account,
                                action: 'clear-rate-limit',
                              })
                            }
                          >
                            {pendingKey === `${account.id}:clear-rate-limit` ? (
                              <Loader2 className='size-3 animate-spin' />
                            ) : (
                              <RotateCcw className='size-3' />
                            )}
                            {t('Clear Rate Limit')}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {testingAccount != null && (
        <PoolAccountTestDialog
          key={`${testingAccount.instance_key ?? 'default'}-${testingAccount.id}`}
          account={testingAccount}
          open
          instanceKey={props.instanceKey}
          onOpenChange={(open) => {
            if (!open) setTestingAccount(null)
          }}
          onTested={() => props.onChanged?.()}
        />
      )}
      <PoolAccountImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        instanceKey={props.instanceKey}
        channels={props.channels}
        groups={props.groups}
        instances={props.instances}
        onImported={() => props.onChanged?.()}
      />
    </TitledCard>
  )
}
