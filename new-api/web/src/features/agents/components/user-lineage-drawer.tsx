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
  ArrowLeft,
  ArrowUpRight,
  GitBranch,
  Link2,
  Loader2,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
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

import {
  getAdminUserLineage,
  listAdminAgents,
  rebindAdminUserInviter,
} from '../api'
import { getSortedTierCounts, parseNonNegativeIntInput } from '../lib'
import type { AgentProfileDTO, UserLineageNodeDTO } from '../types'
import {
  AgentStatusBadge,
  AgentTierBadge,
  AgentTypeBadge,
} from './agent-badges'
import { AgentMutateDialog } from './agent-mutate-dialog'

interface UserLineageDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userId: number | null
  onMutated?: () => void
  onConfigureAgent?: (node: UserLineageNodeDTO) => void
}

export function UserLineageDrawer({
  open,
  onOpenChange,
  userId,
  onMutated,
  onConfigureAgent,
}: UserLineageDrawerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [activeUserId, setActiveUserId] = useState<number | null>(userId)
  const [newInviterInput, setNewInviterInput] = useState('')
  const [rebindConfirmOpen, setRebindConfirmOpen] = useState(false)
  const [pendingInviterId, setPendingInviterId] = useState<number | null>(null)

  const [agentDialogOpen, setAgentDialogOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<AgentProfileDTO | null>(null)
  const [loadingAgentProfile, setLoadingAgentProfile] = useState(false)

  useEffect(() => {
    if (open) {
      setActiveUserId(userId)
      setNewInviterInput('')
      setPendingInviterId(null)
      setRebindConfirmOpen(false)
    }
  }, [open, userId])

  const lineageQuery = useQuery({
    queryKey: ['admin-agents', 'lineage', activeUserId],
    queryFn: async () => {
      if (!activeUserId) {
        throw new Error('Missing user ID')
      }
      const res = await getAdminUserLineage(activeUserId)
      if (!res.success || !res.data) {
        throw createServerError(res, t('Failed to load user lineage'))
      }
      return res.data
    },
    enabled: open && Boolean(activeUserId),
  })

  const rebindMutation = useMutation({
    mutationFn: async ({
      targetUserId,
      inviterId,
    }: {
      targetUserId: number
      inviterId: number
    }) =>
      requireServerSuccess(
        await rebindAdminUserInviter(targetUserId, inviterId)
      ),
    onSuccess: () => {
      toast.success(t('Inviter rebound successfully'))
      setNewInviterInput('')
      setRebindConfirmOpen(false)
      setPendingInviterId(null)
      void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
      void lineageQuery.refetch()
      onMutated?.()
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to rebind inviter'))
      setRebindConfirmOpen(false)
    },
  })

  const handleRequestRebind = () => {
    const trimmed = newInviterInput.trim()
    const parsed = trimmed === '' ? 0 : parseNonNegativeIntInput(trimmed)
    if (parsed === undefined) {
      toast.error(t('Inviter User ID must be 0 (clear) or a positive integer'))
      return
    }
    if (activeUserId && parsed === activeUserId) {
      toast.error(t('A user cannot be their own inviter'))
      return
    }
    setPendingInviterId(parsed)
    setRebindConfirmOpen(true)
  }

  const handleOpenConfigureAgent = async (node: UserLineageNodeDTO) => {
    if (onConfigureAgent) {
      onConfigureAgent(node)
      return
    }
    const hasAgentProfile = node.is_agent || node.agent_tier > 0
    if (!hasAgentProfile) {
      setEditingAgent(null)
      setAgentDialogOpen(true)
      return
    }
    setLoadingAgentProfile(true)
    try {
      const keyword = node.username?.trim() || String(node.user_id)
      const pageSize = 100
      let matched: AgentProfileDTO | null = null
      for (let currentPage = 1; currentPage <= 10; currentPage += 1) {
        const res = requireServerSuccess(
          await listAdminAgents({
            keyword,
            p: currentPage,
            page_size: pageSize,
          })
        )
        const items = res.data?.items ?? []
        matched = items.find((item) => item.user_id === node.user_id) ?? null
        const total = res.data?.total ?? 0
        if (matched || currentPage * pageSize >= total || items.length === 0) {
          break
        }
      }
      if (!matched) {
        toast.error(t('Agent profile not found'))
        return
      }
      setEditingAgent(matched)
      setAgentDialogOpen(true)
    } catch (error) {
      handleServerError(error, t('Failed to load agent profile'))
    } finally {
      setLoadingAgentProfile(false)
    }
  }

  const data = lineageQuery.data
  const ancestors = data?.ancestors ?? []
  const directChildren = data?.direct_children ?? []
  const levelCounts = getSortedTierCounts(data?.level_counts)
  const currentInviter = ancestors.find((anc) => anc.depth === 1) ?? null

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side='right'
          className='flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl'
        >
          <SheetHeader className='border-border border-b px-5 py-4'>
            <div className='flex items-center gap-2'>
              <GitBranch
                className='size-4 text-[var(--rainuo-accent)]'
                aria-hidden='true'
              />
              <SheetTitle className='font-mono text-sm font-semibold tracking-[0.06em] uppercase'>
                {t('User Lineage & Org Tree')}
              </SheetTitle>
            </div>
            <SheetDescription className='text-xs'>
              {t(
                'Inspect full ancestor upline, direct downline, and rebind inviter relationships atomically.'
              )}
            </SheetDescription>
            {userId != null && activeUserId !== userId ? (
              <div className='pt-1'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 rounded-[2px] font-mono text-xs'
                  onClick={() => setActiveUserId(userId)}
                >
                  <ArrowLeft className='size-3.5' aria-hidden='true' />
                  {t('Back to #{{id}}', { id: userId })}
                </Button>
              </div>
            ) : null}
          </SheetHeader>

          <div className='flex-1 overflow-y-auto px-5 py-4'>
            {lineageQuery.isLoading ? (
              <div className='space-y-4'>
                <Skeleton className='h-24 rounded-[2px]' />
                <Skeleton className='h-36 rounded-[2px]' />
                <Skeleton className='h-48 rounded-[2px]' />
              </div>
            ) : null}

            {lineageQuery.isError ? (
              <ErrorState
                title={t('Failed to load user lineage')}
                description={
                  lineageQuery.error instanceof Error
                    ? lineageQuery.error.message
                    : undefined
                }
                onRetry={() => {
                  void lineageQuery.refetch()
                }}
              />
            ) : null}

            {data ? (
              <div className='space-y-5'>
                {/* Target User Summary Card */}
                <div className='border-border bg-card space-y-3 rounded-[2px] border p-4'>
                  <div className='flex flex-wrap items-start justify-between gap-3'>
                    <div className='space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='font-display text-base font-bold'>
                          {data.user.username}
                        </span>
                        <span className='text-muted-foreground font-mono text-xs'>
                          #{data.user.user_id}
                        </span>
                        {data.user.agent_tier > 0 ? (
                          <>
                            <AgentTypeBadge agentType={data.user.agent_type} />
                            <AgentTierBadge
                              tier={data.user.agent_tier}
                              status={data.user.agent_status}
                            />
                            <AgentStatusBadge status={data.user.agent_status} />
                          </>
                        ) : (
                          <StatusBadge
                            label={t('Regular User')}
                            variant='neutral'
                            copyable={false}
                            showDot={false}
                          />
                        )}
                      </div>
                      {data.user.company_name ? (
                        <p className='text-info text-xs font-medium'>
                          {data.user.company_name}
                        </p>
                      ) : null}
                      {data.user.display_name &&
                      data.user.display_name !== data.user.username ? (
                        <p className='text-muted-foreground text-xs'>
                          {data.user.display_name}
                        </p>
                      ) : null}
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-8 rounded-[2px] font-mono text-xs'
                      disabled={loadingAgentProfile}
                      onClick={() => void handleOpenConfigureAgent(data.user)}
                    >
                      {loadingAgentProfile ? (
                        <Loader2
                          className='size-3.5 animate-spin'
                          aria-hidden='true'
                        />
                      ) : (
                        <ShieldCheck className='size-3.5' aria-hidden='true' />
                      )}
                      {data.user.agent_tier > 0
                        ? t('Edit Agent')
                        : t('Authorize as Agent')}
                    </Button>
                  </div>

                  <div className='border-border divide-border grid grid-cols-3 divide-x rounded-[2px] border text-center'>
                    <div className='px-2 py-2'>
                      <div className='lyber-eyebrow'>{t('Direct Invites')}</div>
                      <div className='font-display mt-0.5 text-sm font-bold tabular-nums'>
                        {data.user.aff_count.toLocaleString()}
                      </div>
                    </div>
                    <div className='px-2 py-2'>
                      <div className='lyber-eyebrow'>{t('Team Users')}</div>
                      <div className='font-display mt-0.5 text-sm font-bold tabular-nums'>
                        {data.user.team_user_count.toLocaleString()}
                      </div>
                    </div>
                    <div className='px-2 py-2'>
                      <div className='lyber-eyebrow'>
                        {t('Current Inviter')}
                      </div>
                      <div className='mt-0.5 truncate font-mono text-xs font-semibold'>
                        {currentInviter
                          ? `${currentInviter.username} #${currentInviter.user_id}`
                          : t('None')}
                      </div>
                    </div>
                  </div>

                  {levelCounts.length > 0 ? (
                    <div className='flex flex-wrap items-center gap-1.5 pt-1'>
                      <span className='lyber-eyebrow mr-1'>
                        {t('Downline by Depth')}:
                      </span>
                      {levelCounts.map(({ tier: depth, count }) => (
                        <span
                          key={depth}
                          className='border-border bg-muted/40 rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] tabular-nums'
                        >
                          L{depth}: {count}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* Rebind Inviter */}
                <div className='border-border bg-muted/20 space-y-2.5 rounded-[2px] border p-3.5'>
                  <div className='flex items-center gap-1.5'>
                    <Link2 className='size-3.5' aria-hidden='true' />
                    <span className='font-mono text-xs font-semibold tracking-[0.06em] uppercase'>
                      {t('Rebind Inviter')}
                    </span>
                  </div>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Assign a new direct inviter User ID (or enter 0 to detach from current inviter). Subtree closure relations are rebuilt atomically with cycle protection.'
                    )}
                  </p>
                  <div className='flex flex-wrap items-end gap-2'>
                    <div className='min-w-[180px] flex-1 space-y-1'>
                      <Label
                        htmlFor='rebind-inviter-id'
                        className='font-mono text-[11px]'
                      >
                        {t('New Inviter User ID')}
                      </Label>
                      <Input
                        id='rebind-inviter-id'
                        type='number'
                        min={0}
                        placeholder={t('0 to clear inviter')}
                        value={newInviterInput}
                        onChange={(e) => setNewInviterInput(e.target.value)}
                        className='h-8 rounded-[2px] font-mono text-xs'
                      />
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-8 rounded-[2px] font-mono text-xs'
                      disabled={
                        newInviterInput.trim() === '' ||
                        rebindMutation.isPending
                      }
                      onClick={handleRequestRebind}
                    >
                      {t('Rebind Inviter')}
                    </Button>
                  </div>
                </div>

                {/* Ancestor Chain */}
                <div className='space-y-2'>
                  <h4 className='lyber-eyebrow'>
                    {t('Ancestor Chain (Upline)')} ({ancestors.length})
                  </h4>
                  {ancestors.length === 0 ? (
                    <p className='text-muted-foreground border-border rounded-[2px] border border-dashed px-3 py-3 text-xs'>
                      {t('No upline inviter — this user is a root node.')}
                    </p>
                  ) : (
                    <div className='space-y-1.5'>
                      {ancestors.map((ancestor) => (
                        <div
                          key={`${ancestor.depth}-${ancestor.user_id}`}
                          className='border-border bg-card flex items-center justify-between gap-2 rounded-[2px] border px-3 py-2 text-xs'
                        >
                          <div className='flex min-w-0 items-center gap-2'>
                            <span className='border-border bg-muted/60 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold'>
                              L{ancestor.depth}
                            </span>
                            <span className='truncate font-medium'>
                              {ancestor.username}
                            </span>
                            <span className='text-muted-foreground font-mono'>
                              #{ancestor.user_id}
                            </span>
                            {ancestor.agent_tier > 0 ? (
                              <>
                                <AgentTypeBadge
                                  agentType={ancestor.agent_type}
                                />
                                <AgentTierBadge
                                  tier={ancestor.agent_tier}
                                  status={ancestor.agent_status}
                                />
                              </>
                            ) : null}
                          </div>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                            onClick={() => setActiveUserId(ancestor.user_id)}
                          >
                            {t('Inspect')}
                            <ArrowUpRight className='size-3' aria-hidden='true' />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <Separator />

                {/* Direct Children */}
                <div className='space-y-2'>
                  <div className='flex items-center justify-between'>
                    <h4 className='lyber-eyebrow flex items-center gap-1.5'>
                      <Users className='size-3.5' aria-hidden='true' />
                      {t('Direct Children (L1)')} ({directChildren.length})
                    </h4>
                  </div>

                  {directChildren.length === 0 ? (
                    <p className='text-muted-foreground border-border rounded-[2px] border border-dashed px-3 py-3 text-xs'>
                      {t('This user has not directly invited any users yet.')}
                    </p>
                  ) : (
                    <div className='border-border rounded-[2px] border'>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t('User')}</TableHead>
                            <TableHead>{t('Role / Tier')}</TableHead>
                            <TableHead className='text-right'>
                              {t('Invites')}
                            </TableHead>
                            <TableHead className='text-right'>
                              {t('Commission')}
                            </TableHead>
                            <TableHead>{t('Joined')}</TableHead>
                            <TableHead className='text-right'>
                              {t('Tree')}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {directChildren.map((child) => (
                            <TableRow key={child.user_id}>
                              <TableCell>
                                <div className='flex flex-col'>
                                  <span className='text-xs font-medium'>
                                    {child.username}{' '}
                                    <span className='text-muted-foreground font-mono'>
                                      #{child.user_id}
                                    </span>
                                  </span>
                                  {child.display_name &&
                                  child.display_name !== child.username ? (
                                    <span className='text-muted-foreground text-[11px]'>
                                      {child.display_name}
                                    </span>
                                  ) : null}
                                </div>
                              </TableCell>
                              <TableCell>
                                {child.agent_tier > 0 ? (
                                  <div className='flex flex-wrap items-center gap-1'>
                                    <AgentTypeBadge
                                      agentType={child.agent_type}
                                    />
                                    <AgentTierBadge
                                      tier={child.agent_tier}
                                      status={child.agent_status}
                                    />
                                  </div>
                                ) : (
                                  <span className='text-muted-foreground text-xs'>
                                    {t('User')}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {child.direct_invite_count}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {formatQuota(child.commission_contributed)}
                              </TableCell>
                              <TableCell className='text-muted-foreground font-mono text-[11px]'>
                                {formatTimestampToDate(child.created_at)}
                              </TableCell>
                              <TableCell className='text-right'>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='sm'
                                  className='h-7 rounded-[2px] px-2 font-mono text-[11px]'
                                  onClick={() => setActiveUserId(child.user_id)}
                                >
                                  {t('Open')}
                                  <ArrowUpRight
                                    className='size-3'
                                    aria-hidden='true'
                                  />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={rebindConfirmOpen}
        onOpenChange={setRebindConfirmOpen}
        title={t('Confirm Inviter Rebind')}
        desc={
          pendingInviterId === 0
            ? t(
                'Detach user #{{userId}} from their current inviter? Their entire downline subtree relations will be recalculated atomically.',
                { userId: activeUserId }
              )
            : t(
                'Rebind user #{{userId}} to new inviter #{{inviterId}}? Their entire downline subtree relations will be recalculated atomically.',
                { userId: activeUserId, inviterId: pendingInviterId }
              )
        }
        confirmText={t('Confirm Rebind')}
        isLoading={rebindMutation.isPending}
        handleConfirm={() => {
          if (activeUserId != null && pendingInviterId != null) {
            rebindMutation.mutate({
              targetUserId: activeUserId,
              inviterId: pendingInviterId,
            })
          }
        }}
      />

      {!onConfigureAgent ? (
        <AgentMutateDialog
          open={agentDialogOpen}
          onOpenChange={setAgentDialogOpen}
          agent={editingAgent}
          initialUserId={data?.user.user_id}
          initialUserLabel={data?.user.username}
          onSuccess={() => {
            void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
            void lineageQuery.refetch()
            onMutated?.()
          }}
        />
      ) : null}
    </>
  )
}
