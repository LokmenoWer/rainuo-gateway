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
import { Ban, GitBranch, RotateCcw, Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { GroupBadge } from '@/components/group-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { listAdminInviteCodes, revokeAdminInviteCode } from '../api'
import { formatCommissionRateMap, parsePositiveIntInput } from '../lib'
import {
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  type InviteCodeDTO,
} from '../types'
import { InviteCodeStatusBadge, InviteCodeTypeBadge } from './agent-badges'
import { TablePagination } from './table-pagination'

interface InviteCodesTabProps {
  onInspectLineage: (userId: number) => void
}

const PAGE_SIZE = 20
const ALL_VALUE = 'all'

export function InviteCodesTab({ onInspectLineage }: InviteCodesTabProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [draftOwnerId, setDraftOwnerId] = useState('')
  const [appliedOwnerId, setAppliedOwnerId] = useState('')
  const [typeFilter, setTypeFilter] = useState(ALL_VALUE)
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE)
  const [page, setPage] = useState(1)

  const [revokeTarget, setRevokeTarget] = useState<InviteCodeDTO | null>(null)

  const parsedOwnerId = parsePositiveIntInput(appliedOwnerId)
  const parsedStatus =
    statusFilter === ALL_VALUE ? undefined : Number.parseInt(statusFilter, 10)
  const parsedCodeType = typeFilter === ALL_VALUE ? undefined : typeFilter

  const codesQuery = useQuery({
    queryKey: [
      'admin-agents',
      'codes',
      page,
      PAGE_SIZE,
      appliedKeyword,
      parsedOwnerId,
      parsedCodeType,
      parsedStatus,
    ],
    queryFn: async () => {
      const res = await listAdminInviteCodes({
        p: page,
        page_size: PAGE_SIZE,
        owner_user_id: parsedOwnerId,
        code_type: parsedCodeType,
        status: parsedStatus,
        keyword: appliedKeyword || undefined,
      })
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load invite codes'))
      }
      return res.data
    },
    placeholderData: (prev) => prev,
  })

  const revokeMutation = useMutation({
    mutationFn: async (codeId: number) =>
      requireServerSuccess(await revokeAdminInviteCode(codeId)),
    onSuccess: () => {
      toast.success(t('Invite code revoked'))
      setRevokeTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to revoke invite code'))
      setRevokeTarget(null)
    },
  })

  const handleApplySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedOwner = draftOwnerId.trim()
    if (trimmedOwner && parsePositiveIntInput(trimmedOwner) === undefined) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    setAppliedKeyword(draftKeyword.trim())
    setAppliedOwnerId(trimmedOwner)
    setPage(1)
  }

  const handleResetFilters = () => {
    setDraftKeyword('')
    setAppliedKeyword('')
    setDraftOwnerId('')
    setAppliedOwnerId('')
    setTypeFilter(ALL_VALUE)
    setStatusFilter(ALL_VALUE)
    setPage(1)
  }

  const hasFilters =
    Boolean(appliedKeyword) ||
    Boolean(appliedOwnerId) ||
    typeFilter !== ALL_VALUE ||
    statusFilter !== ALL_VALUE

  const items = codesQuery.data?.items ?? []
  const total = codesQuery.data?.total ?? 0

  return (
    <div className='space-y-4'>
      {/* Filter Toolbar */}
      <form
        onSubmit={handleApplySearch}
        className='border-border bg-card flex flex-wrap items-center gap-2 rounded-[2px] border p-3'
      >
        <Input
          type='text'
          value={draftKeyword}
          onChange={(e) => setDraftKeyword(e.target.value)}
          placeholder={t('Search code, label, or owner username...')}
          aria-label={t('Search invite codes')}
          className='h-8 min-w-[200px] flex-1 rounded-[2px] text-xs'
        />
        <Input
          type='number'
          min={1}
          value={draftOwnerId}
          onChange={(e) => setDraftOwnerId(e.target.value)}
          placeholder={t('Owner User ID')}
          aria-label={t('Filter by owner user ID')}
          className='h-8 w-36 rounded-[2px] font-mono text-xs'
        />
        <Select
          value={typeFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setTypeFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-40 rounded-[2px] text-xs'
            aria-label={t('Filter by code type')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Types')}</SelectItem>
              <SelectItem value={INVITE_CODE_TYPE.USER}>
                {t('User Invite')}
              </SelectItem>
              <SelectItem value={INVITE_CODE_TYPE.SUB_AGENT}>
                {t('Sub-Agent Invite')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            if (value !== null) {
              setStatusFilter(value)
              setPage(1)
            }
          }}
        >
          <SelectTrigger
            size='sm'
            className='h-8 w-32 rounded-[2px] text-xs'
            aria-label={t('Filter by status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_VALUE}>{t('All Statuses')}</SelectItem>
              <SelectItem value={String(INVITE_CODE_STATUS.ENABLED)}>
                {t('Enabled')}
              </SelectItem>
              <SelectItem value={String(INVITE_CODE_STATUS.DISABLED)}>
                {t('Disabled')}
              </SelectItem>
              <SelectItem value={String(INVITE_CODE_STATUS.REVOKED)}>
                {t('Revoked')}
              </SelectItem>
              <SelectItem value={String(INVITE_CODE_STATUS.EXHAUSTED)}>
                {t('Exhausted')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='submit'
          variant='outline'
          size='sm'
          className='h-8 rounded-[2px] font-mono text-xs'
        >
          <Search className='size-3.5' aria-hidden='true' />
          {t('Search')}
        </Button>

        {hasFilters ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-8 rounded-[2px] font-mono text-xs'
            onClick={handleResetFilters}
          >
            <RotateCcw className='size-3.5' aria-hidden='true' />
            {t('Reset')}
          </Button>
        ) : null}
      </form>

      {/* Table Surface */}
      <div className='border-border bg-card rounded-[2px] border'>
        {codesQuery.isLoading ? (
          <div className='space-y-2 p-4'>
            {['code-1', 'code-2', 'code-3', 'code-4'].map((key) => (
              <Skeleton key={key} className='h-10 w-full rounded-[2px]' />
            ))}
          </div>
        ) : null}

        {codesQuery.isError ? (
          <div className='p-6'>
            <ErrorState
              title={t('Failed to load invite codes')}
              description={
                codesQuery.error instanceof Error
                  ? codesQuery.error.message
                  : undefined
              }
              onRetry={() => {
                void codesQuery.refetch()
              }}
            />
          </div>
        ) : null}

        {!codesQuery.isLoading && !codesQuery.isError && items.length === 0 ? (
          <div className='p-6'>
            <EmptyState
              title={t('No Invite Codes Found')}
              description={
                hasFilters
                  ? t('No invite codes matched the current filters.')
                  : t('Invite codes created by users and agents will appear here.')
              }
            />
          </div>
        ) : null}

        {!codesQuery.isLoading && !codesQuery.isError && items.length > 0 ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Code')}</TableHead>
                  <TableHead>{t('Type / Status')}</TableHead>
                  <TableHead>{t('Owner')}</TableHead>
                  <TableHead>{t('Operator')}</TableHead>
                  <TableHead>{t('Usage')}</TableHead>
                  <TableHead>{t('Grants & Overrides')}</TableHead>
                  <TableHead>{t('Expires / Created')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((code) => {
                  const rateText = formatCommissionRateMap(
                    code.grant_commission_rates
                  )
                  const isRevoked = code.status === INVITE_CODE_STATUS.REVOKED
                  return (
                    <TableRow key={code.id}>
                      <TableCell>
                        <div className='flex flex-col gap-0.5'>
                          <div className='flex items-center gap-1'>
                            <code className='font-mono text-xs font-semibold'>
                              {code.code}
                            </code>
                            <CopyButton
                              value={code.code}
                              variant='ghost'
                              className='size-6 rounded-[2px]'
                              iconClassName='size-3'
                              tooltip={t('Copy invite code')}
                              aria-label={t('Copy invite code')}
                            />
                          </div>
                          {code.label ? (
                            <span className='text-muted-foreground text-xs'>
                              {code.label}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <InviteCodeTypeBadge codeType={code.code_type} />
                          <InviteCodeStatusBadge status={code.status} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col'>
                          <span className='text-xs font-medium'>
                            {code.owner_username || `#${code.owner_user_id}`}{' '}
                            <span className='text-muted-foreground font-mono'>
                              #{code.owner_user_id}
                            </span>
                          </span>
                          {code.owner_display_name &&
                          code.owner_display_name !== code.owner_username ? (
                            <span className='text-muted-foreground text-[11px]'>
                              {code.owner_display_name}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        {code.operator_user_id > 0 ? (
                          <span className='text-xs font-medium'>
                            {code.operator_username ||
                              `#${code.operator_user_id}`}{' '}
                            <span className='text-muted-foreground font-mono'>
                              #{code.operator_user_id}
                            </span>
                          </span>
                        ) : (
                          <span className='text-muted-foreground font-mono text-xs'>
                            {t('Owner')}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className='font-mono text-xs tabular-nums'>
                        {code.max_uses > 0
                          ? `${code.used_count} / ${code.max_uses}`
                          : `${code.used_count} / ∞`}
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col gap-1 text-xs'>
                          {code.code_type === INVITE_CODE_TYPE.SUB_AGENT ? (
                            <span className='font-mono text-[11px]'>
                              {t('Grants Tier {{tier}}', {
                                tier: code.grant_agent_tier,
                              })}
                              {code.grant_can_create_sub_agent
                                ? ` · ${t('Can Recruit')}`
                                : ''}
                            </span>
                          ) : null}
                          {rateText ? (
                            <span className='text-muted-foreground font-mono text-[11px]'>
                              {rateText}
                            </span>
                          ) : null}
                          <div className='flex flex-wrap items-center gap-1.5'>
                            {code.invitee_group ? (
                              <GroupBadge
                                group={code.invitee_group}
                                className='font-normal'
                              />
                            ) : null}
                            {code.extra_invitee_quota > 0 ? (
                              <span className='text-muted-foreground font-mono text-[11px]'>
                                +{formatQuota(code.extra_invitee_quota)}
                              </span>
                            ) : null}
                          </div>
                          {code.code_type !== INVITE_CODE_TYPE.SUB_AGENT &&
                          !code.invitee_group &&
                          code.extra_invitee_quota === 0 ? (
                            <span className='text-muted-foreground'>—</span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex flex-col font-mono text-[11px]'>
                          <span>
                            {code.expires_at > 0
                              ? t('Exp: {{time}}', {
                                  time: formatTimestampToDate(code.expires_at),
                                })
                              : t('Never expires')}
                          </span>
                          <span className='text-muted-foreground'>
                            {formatTimestampToDate(code.created_at)}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex items-center justify-end gap-1'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => onInspectLineage(code.owner_user_id)}
                          >
                            <GitBranch
                              className='size-3.5'
                              aria-hidden='true'
                            />
                            {t('Owner')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='text-destructive hover:text-destructive h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            disabled={isRevoked}
                            onClick={() => setRevokeTarget(code)}
                          >
                            <Ban className='size-3.5' aria-hidden='true' />
                            {t('Revoke')}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <TablePagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              isFetching={codesQuery.isFetching}
              onPageChange={setPage}
            />
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setRevokeTarget(null)
        }}
        destructive
        title={t('Revoke Invite Code')}
        desc={t(
          'Permanently revoke invite code "{{code}}"? It can no longer be used for registration or re-enabled later.',
          { code: revokeTarget?.code ?? '' }
        )}
        confirmText={t('Revoke Code')}
        isLoading={revokeMutation.isPending}
        handleConfirm={() => {
          if (revokeTarget) {
            revokeMutation.mutate(revokeTarget.id)
          }
        }}
      />
    </div>
  )
}
