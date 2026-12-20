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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban,
  Edit3,
  KeyRound,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  listAffiliateCodes,
  listEnterpriseMembers,
  revokeAffiliateCode,
  updateAffiliateCode,
} from '../api'
import {
  AFFILIATE_PERM,
  buildInviteShareLink,
  DEFAULT_AFFILIATE_PAGE_SIZE,
  formatRatePercent,
  getInviteCodeStatusMeta,
  hasAffiliatePermission,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  isEnterpriseAgentOverview,
  isSalesActorOverview,
} from '../constants'
import type { AffiliateOverviewResponse, InviteCodeDTO } from '../types'
import { ChannelAnalyticsPanel } from './channel-analytics-panel'
import {
  CreateInviteCodeDialog,
  EditInviteCodeDialog,
  ShareInviteCodeDialog,
} from './invite-code-dialogs'
import { AffiliatePaginationBar } from './pagination-bar'

interface InviteCodesTabProps {
  overview: AffiliateOverviewResponse
  agentId?: number
  onChanged: () => void
}

export function InviteCodesTab({
  overview,
  agentId,
  onChanged,
}: InviteCodesTabProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const userRole = useAuthStore((state) => state.auth.user?.role ?? 0)
  const isAdmin = userRole >= ROLE.ADMIN

  const isEnterprise = isEnterpriseAgentOverview(overview)
  const isSales = isSalesActorOverview(overview)
  const canWriteCodes = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.CODES_WRITE
  )
  const canViewAnalytics = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.ANALYTICS_VIEW
  )
  const canLoadMembers =
    isEnterprise &&
    !isSales &&
    hasAffiliatePermission(overview, AFFILIATE_PERM.MEMBERS_READ)

  const [codeTypeFilter, setCodeTypeFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [operatorFilter, setOperatorFilter] = useState<string>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_AFFILIATE_PAGE_SIZE)

  const [createOpen, setCreateOpen] = useState(false)
  const [editingCode, setEditingCode] = useState<InviteCodeDTO | null>(null)
  const [sharingCode, setSharingCode] = useState<InviteCodeDTO | null>(null)
  const [revokingCode, setRevokingCode] = useState<InviteCodeDTO | null>(null)

  const canCreateCode =
    canWriteCodes &&
    (isAdmin || overview.is_agent || overview.allow_non_agent_invite)

  const membersQuery = useQuery({
    queryKey: ['affiliate', 'enterprise', 'members', agentId ?? 0],
    queryFn: async () => {
      const res = await listEnterpriseMembers(agentId)
      if (!res.success || !Array.isArray(res.data?.items)) {
        return []
      }
      return res.data.items
    },
    enabled: canLoadMembers,
    retry: false,
  })

  const operatorOptions = membersQuery.data ?? []

  const codesQuery = useQuery({
    queryKey: [
      'affiliate',
      'codes',
      agentId ?? 0,
      { codeTypeFilter, statusFilter, operatorFilter, page, pageSize },
    ],
    queryFn: async () => {
      const res = await listAffiliateCodes(
        {
          code_type: codeTypeFilter === 'all' ? undefined : codeTypeFilter,
          status:
            statusFilter === 'all'
              ? undefined
              : Number.parseInt(statusFilter, 10),
          operator_user_id:
            operatorFilter === 'all'
              ? undefined
              : Number.parseInt(operatorFilter, 10),
          p: page,
          page_size: pageSize,
        },
        agentId
      )
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load invitation codes'))
      }
      return res.data
    },
    retry: false,
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['affiliate', 'codes'] })
    void queryClient.invalidateQueries({
      queryKey: ['affiliate', 'analytics', 'channels'],
    })
    onChanged()
  }

  const toggleMutation = useMutation({
    mutationFn: async (code: InviteCodeDTO) => {
      const nextStatus =
        code.status === INVITE_CODE_STATUS.ENABLED
          ? INVITE_CODE_STATUS.DISABLED
          : INVITE_CODE_STATUS.ENABLED
      const res = await updateAffiliateCode(
        code.id,
        { status: nextStatus },
        agentId
      )
      if (!res.success) {
        throw createServerError(res, t('Failed to update code status'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Code status updated'))
      refreshAll()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update code status'))
    },
  })

  const revokeMutation = useMutation({
    mutationFn: async (codeId: number) => {
      const res = await revokeAffiliateCode(codeId, agentId)
      if (!res.success) {
        throw createServerError(res, t('Failed to revoke invitation code'))
      }
    },
    onSuccess: () => {
      toast.success(t('Invitation code revoked'))
      setRevokingCode(null)
      refreshAll()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to revoke invitation code'))
    },
  })

  const columns: StaticDataTableColumn<InviteCodeDTO>[] = [
    {
      id: 'code',
      header: t('Code & Label'),
      cell: (row) => (
        <div className='min-w-0 space-y-1'>
          <div className='flex items-center gap-1.5'>
            <code className='font-mono text-xs font-semibold'>{row.code}</code>
            <CopyButton
              value={row.code}
              size='icon'
              className='size-6 rounded-[2px]'
              iconClassName='size-3'
              tooltip={t('Copy invite code')}
              aria-label={t('Copy invite code')}
            />
          </div>
          {row.label ? (
            <div className='text-muted-foreground truncate text-xs'>
              {row.label}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'type',
      header: t('Type'),
      cell: (row) => {
        if (row.code_type === INVITE_CODE_TYPE.SUB_AGENT) {
          return (
            <div className='flex flex-wrap items-center gap-1'>
              <span className='lyber-flag'>
                {t('Sub-Agent T{{tier}}', { tier: row.grant_agent_tier })}
              </span>
              {row.grant_can_create_sub_agent ? (
                <Badge
                  variant='outline'
                  className='rounded-[2px] font-mono text-[10px]'
                >
                  {t('Can Recruit')}
                </Badge>
              ) : null}
            </div>
          )
        }
        return (
          <Badge
            variant='secondary'
            className='rounded-[2px] font-mono text-[10px] uppercase'
          >
            {t('User Invite')}
          </Badge>
        )
      },
    },
    ...(isEnterprise
      ? [
          {
            id: 'operator',
            header: t('Operator'),
            cell: (row: InviteCodeDTO) => (
              <span className='font-mono text-xs'>
                {row.operator_username ||
                  (row.operator_user_id && row.operator_user_id > 0
                    ? `#${row.operator_user_id}`
                    : t('Owner'))}
              </span>
            ),
          },
        ]
      : []),
    {
      id: 'usage',
      header: t('Usage'),
      cell: (row) => (
        <span className='font-mono text-xs tabular-nums'>
          {row.max_uses > 0
            ? `${formatNumber(row.used_count, locale)} / ${formatNumber(row.max_uses, locale)}`
            : `${formatNumber(row.used_count, locale)} / ∞`}
        </span>
      ),
    },
    {
      id: 'config',
      header: t('Rates & Perks'),
      cell: (row) => {
        const rateEntries = row.grant_commission_rates
          ? Object.entries(row.grant_commission_rates)
          : []
        const hasAny =
          rateEntries.length > 0 ||
          Boolean(row.invitee_group) ||
          row.extra_invitee_quota > 0
        if (!hasAny) {
          return (
            <span className='text-muted-foreground font-mono text-xs'>-</span>
          )
        }
        return (
          <div className='flex flex-wrap items-center gap-1'>
            {rateEntries.map(([level, rate]) => (
              <Badge
                key={level}
                variant='outline'
                className='rounded-[2px] font-mono text-[10px] tabular-nums'
              >
                L{level}: {formatRatePercent(rate)}
              </Badge>
            ))}
            {row.invitee_group ? (
              <Badge
                variant='secondary'
                className='rounded-[2px] font-mono text-[10px]'
              >
                {t('Group: {{group}}', { group: row.invitee_group })}
              </Badge>
            ) : null}
            {row.extra_invitee_quota > 0 ? (
              <Badge
                variant='secondary'
                className='rounded-[2px] font-mono text-[10px] tabular-nums'
              >
                +{formatQuota(row.extra_invitee_quota)}
              </Badge>
            ) : null}
          </div>
        )
      },
    },
    {
      id: 'expires',
      header: t('Expires'),
      cell: (row) => (
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {row.expires_at > 0
            ? formatTimestampToDate(row.expires_at)
            : t('Never')}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('Status'),
      cell: (row) => {
        const meta = getInviteCodeStatusMeta(row.status)
        return (
          <StatusBadge
            label={t(meta.labelKey)}
            variant={meta.variant}
            copyable={false}
          />
        )
      },
    },
    {
      id: 'actions',
      header: t('Actions'),
      className: 'text-right',
      cellClassName: 'text-right',
      cell: (row) => {
        const isRevoked = row.status === INVITE_CODE_STATUS.REVOKED
        const isExhausted = row.status === INVITE_CODE_STATUS.EXHAUSTED
        const canToggle = canWriteCodes && !isRevoked && !isExhausted
        const shareUrl = buildInviteShareLink(row.code)

        return (
          <div className='flex items-center justify-end gap-1'>
            <CopyButton
              value={shareUrl}
              variant='ghost'
              size='icon'
              className='size-7 rounded-[2px]'
              iconClassName='size-3.5'
              tooltip={t('Copy share URL')}
              aria-label={t('Copy share URL')}
            />
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-7 rounded-[2px]'
              onClick={() => setSharingCode(row)}
              aria-label={t('Show QR code')}
              title={t('Show QR code')}
            >
              <QrCode className='size-3.5' aria-hidden='true' />
            </Button>
            {canToggle ? (
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='size-7 rounded-[2px]'
                disabled={toggleMutation.isPending}
                onClick={() => toggleMutation.mutate(row)}
                aria-label={
                  row.status === INVITE_CODE_STATUS.ENABLED
                    ? t('Disable code')
                    : t('Enable code')
                }
                title={
                  row.status === INVITE_CODE_STATUS.ENABLED
                    ? t('Disable code')
                    : t('Enable code')
                }
              >
                {row.status === INVITE_CODE_STATUS.ENABLED ? (
                  <Pause className='size-3.5' aria-hidden='true' />
                ) : (
                  <Play className='size-3.5' aria-hidden='true' />
                )}
              </Button>
            ) : null}
            {canWriteCodes && !isRevoked ? (
              <>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='size-7 rounded-[2px]'
                  onClick={() => setEditingCode(row)}
                  aria-label={t('Edit code')}
                  title={t('Edit code')}
                >
                  <Edit3 className='size-3.5' aria-hidden='true' />
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='text-destructive hover:text-destructive size-7 rounded-[2px]'
                  onClick={() => setRevokingCode(row)}
                  aria-label={t('Revoke code')}
                  title={t('Revoke code')}
                >
                  <Ban className='size-3.5' aria-hidden='true' />
                </Button>
              </>
            ) : null}
          </div>
        )
      },
    },
  ]

  const items = codesQuery.data?.items ?? []
  const total = codesQuery.data?.total ?? 0

  return (
    <div className='space-y-5'>
      {/* Toolbar */}
      <div className='border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-[2px] border p-3.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <Select
            items={[
              { value: 'all', label: t('All Code Types') },
              { value: INVITE_CODE_TYPE.USER, label: t('User Invites') },
              {
                value: INVITE_CODE_TYPE.SUB_AGENT,
                label: t('Sub-Agent Invites'),
              },
            ]}
            value={codeTypeFilter}
            onValueChange={(value) => {
              if (value) {
                setCodeTypeFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-44 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Code Types')}</SelectItem>
                <SelectItem value={INVITE_CODE_TYPE.USER}>
                  {t('User Invites')}
                </SelectItem>
                <SelectItem value={INVITE_CODE_TYPE.SUB_AGENT}>
                  {t('Sub-Agent Invites')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            items={[
              { value: 'all', label: t('All Statuses') },
              {
                value: String(INVITE_CODE_STATUS.ENABLED),
                label: t('Enabled'),
              },
              {
                value: String(INVITE_CODE_STATUS.DISABLED),
                label: t('Disabled'),
              },
              {
                value: String(INVITE_CODE_STATUS.EXHAUSTED),
                label: t('Exhausted'),
              },
              {
                value: String(INVITE_CODE_STATUS.REVOKED),
                label: t('Revoked'),
              },
            ]}
            value={statusFilter}
            onValueChange={(value) => {
              if (value) {
                setStatusFilter(value)
                setPage(1)
              }
            }}
          >
            <SelectTrigger className='h-8 w-36 rounded-[2px] font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='all'>{t('All Statuses')}</SelectItem>
                <SelectItem value={String(INVITE_CODE_STATUS.ENABLED)}>
                  {t('Enabled')}
                </SelectItem>
                <SelectItem value={String(INVITE_CODE_STATUS.DISABLED)}>
                  {t('Disabled')}
                </SelectItem>
                <SelectItem value={String(INVITE_CODE_STATUS.EXHAUSTED)}>
                  {t('Exhausted')}
                </SelectItem>
                <SelectItem value={String(INVITE_CODE_STATUS.REVOKED)}>
                  {t('Revoked')}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {canLoadMembers && operatorOptions.length > 0 ? (
            <Select
              items={[
                { value: 'all', label: t('All Operators') },
                ...operatorOptions.map((member) => ({
                  value: String(member.member_user_id),
                  label: member.display_name || member.username,
                })),
              ]}
              value={operatorFilter}
              onValueChange={(value) => {
                if (value) {
                  setOperatorFilter(value)
                  setPage(1)
                }
              }}
            >
              <SelectTrigger className='h-8 w-44 rounded-[2px] font-mono text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value='all'>{t('All Operators')}</SelectItem>
                  {operatorOptions.map((member) => (
                    <SelectItem
                      key={member.member_user_id}
                      value={String(member.member_user_id)}
                    >
                      {member.display_name || member.username}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : null}

          <Badge
            variant='outline'
            className='rounded-[2px] font-mono text-[11px] tabular-nums'
          >
            {t('Active: {{active}} / {{limit}}', {
              active: formatNumber(overview.active_code_count, locale),
              limit: formatNumber(overview.max_codes_per_agent, locale),
            })}
          </Badge>

          {isSales ? (
            <Badge
              variant='secondary'
              className='rounded-[2px] font-mono text-[10px] uppercase'
            >
              {t('Sales Scope: Own Codes')}
            </Badge>
          ) : null}
        </div>

        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void codesQuery.refetch()}
            disabled={codesQuery.isFetching}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                codesQuery.isFetching && 'animate-spin'
              )}
              aria-hidden='true'
            />
            {t('Refresh')}
          </Button>
          {canWriteCodes ? (
            <Button
              type='button'
              size='sm'
              disabled={!canCreateCode}
              onClick={() => setCreateOpen(true)}
            >
              <Plus className='size-3.5' aria-hidden='true' />
              {t('Create Code')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Table */}
      {codesQuery.isLoading ? (
        <div className='space-y-2'>
          {['row-1', 'row-2', 'row-3', 'row-4'].map((key) => (
            <Skeleton key={key} className='h-12 w-full rounded-[2px]' />
          ))}
        </div>
      ) : null}

      {codesQuery.isError ? (
        <ErrorState
          title={t('Failed to load invitation codes')}
          description={
            codesQuery.error instanceof Error
              ? codesQuery.error.message
              : undefined
          }
          onRetry={() => void codesQuery.refetch()}
        />
      ) : null}

      {!codesQuery.isLoading && !codesQuery.isError ? (
        <div className='space-y-3'>
          <StaticDataTable
            columns={columns}
            data={items}
            getRowKey={(row) => row.id}
            className='rounded-[2px]'
            empty={items.length === 0}
            emptyContent={
              <EmptyState
                icon={KeyRound}
                title={t('No invitation codes yet')}
                description={
                  canCreateCode
                    ? t(
                        'Create a trackable code to monitor campaigns or recruit sub-agents.'
                      )
                    : t(
                        'Invitation code creation is currently restricted to agents.'
                      )
                }
              />
            }
          />
          {total > 0 ? (
            <AffiliatePaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next)
                setPage(1)
              }}
              disabled={codesQuery.isFetching}
            />
          ) : null}
        </div>
      ) : null}

      {/* Channel & Campaign Analytics */}
      {canViewAnalytics ? (
        <ChannelAnalyticsPanel
          agentId={agentId}
          operatorOptions={operatorOptions}
          showOperatorFilter={canLoadMembers}
        />
      ) : null}

      <CreateInviteCodeDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        overview={overview}
        agentId={agentId}
        isAdmin={isAdmin}
        operatorOptions={operatorOptions}
        onCreated={refreshAll}
      />

      <EditInviteCodeDialog
        code={editingCode}
        agentId={agentId}
        onOpenChange={(open) => {
          if (!open) setEditingCode(null)
        }}
        onUpdated={refreshAll}
      />

      <ShareInviteCodeDialog
        code={sharingCode}
        onOpenChange={(open) => {
          if (!open) setSharingCode(null)
        }}
      />

      <ConfirmDialog
        open={Boolean(revokingCode)}
        onOpenChange={(open) => {
          if (!open) setRevokingCode(null)
        }}
        title={t('Revoke Invitation Code')}
        desc={t(
          'Permanently revoke code "{{code}}"? Existing users invited by this code are unaffected, but the code can no longer be used or reactivated.',
          { code: revokingCode?.code ?? '' }
        )}
        confirmText={t('Revoke')}
        destructive
        isLoading={revokeMutation.isPending}
        handleConfirm={() => {
          if (revokingCode) {
            revokeMutation.mutate(revokingCode.id)
          }
        }}
      />
    </div>
  )
}
