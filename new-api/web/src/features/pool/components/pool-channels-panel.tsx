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
import { Loader2, Radio, RefreshCw, Settings2, Wrench } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TitledCard } from '@/components/ui/titled-card'
import { updateChannel } from '@/features/channels/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { syncPoolChannelModels, updatePoolChannelConfig } from '../api'
import { getPoolChannelFixes } from '../lib/account-state'
import type { PoolChannel, PoolChannelSettings, PoolGroup } from '../types'

const CHANNEL_STATUS_ENABLED = 1

type PoolChannelsPanelProps = {
  channels: PoolChannel[]
  recommended: PoolChannelSettings
  groups?: PoolGroup[]
  onChanged: () => void
}

type SettingCellProps = {
  ok: boolean
  label: string
}

function SettingCell(props: SettingCellProps) {
  return (
    <StatusBadge
      label={props.label}
      variant={props.ok ? 'success' : 'warning'}
      copyable={false}
    />
  )
}

export function PoolChannelsPanel(props: PoolChannelsPanelProps) {
  const { t } = useTranslation()
  const [editingChannel, setEditingChannel] = useState<PoolChannel | null>(null)
  const [groupIdDraft, setGroupIdDraft] = useState('')
  const [adminUrlDraft, setAdminUrlDraft] = useState('')
  const [adminKeyDraft, setAdminKeyDraft] = useState('')
  const [clearAdminKey, setClearAdminKey] = useState(false)
  const [syncingChannelId, setSyncingChannelId] = useState<number | null>(null)

  const groupNames = new Map(
    (props.groups ?? []).map((group) => [group.id, group.name])
  )

  const openConfigDialog = (channel: PoolChannel) => {
    setEditingChannel(channel)
    setGroupIdDraft(
      channel.sub2api_group_id && channel.sub2api_group_id > 0
        ? String(channel.sub2api_group_id)
        : ''
    )
    setAdminUrlDraft(channel.sub2api_admin_url || '')
    setAdminKeyDraft('')
    setClearAdminKey(false)
  }

  const pendingFixes = props.channels
    .map((channel) => ({
      channel,
      fixes: getPoolChannelFixes(channel, props.recommended),
    }))
    .filter((item) => Object.keys(item.fixes).length > 0)

  const applyMutation = useMutation({
    mutationFn: async () => {
      // One at a time: each update rebuilds the gateway's channel cache.
      for (const item of pendingFixes) {
        const res = await updateChannel(item.channel.id, item.fixes)
        if (!res.success) {
          throw createServerError(res, t('Failed to update pool channel'))
        }
      }
      return pendingFixes.length
    },
    onSuccess: (count) => {
      toast.success(t('Updated {{count}} pool channels', { count }))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update pool channel'))
    },
    onSettled: () => {
      props.onChanged()
    },
  })

  const configMutation = useMutation({
    mutationFn: async () => {
      if (editingChannel == null) return
      const trimmedGroup = groupIdDraft.trim()
      if (trimmedGroup !== '' && !/^\d+$/.test(trimmedGroup)) {
        throw new Error(t('Pool group ID must be a non-negative integer'))
      }
      const parsedGroup =
        trimmedGroup === '' ? 0 : Number.parseInt(trimmedGroup, 10)
      if (!Number.isSafeInteger(parsedGroup) || parsedGroup < 0) {
        throw new Error(t('Pool group ID must be a non-negative integer'))
      }
      const res = await updatePoolChannelConfig(editingChannel.id, {
        sub2api_group_id: parsedGroup,
        sub2api_admin_url: adminUrlDraft.trim(),
        sub2api_admin_api_key: clearAdminKey
          ? undefined
          : adminKeyDraft.trim() || undefined,
        sub2api_admin_api_key_clear: clearAdminKey || undefined,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to save pool channel settings'))
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Pool channel configuration saved'))
      setEditingChannel(null)
      props.onChanged()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save pool channel settings'))
    },
  })

  const syncModelsMutation = useMutation({
    mutationFn: async (channelId: number) => {
      setSyncingChannelId(channelId)
      const res = await syncPoolChannelModels(channelId)
      if (!res.success) {
        throw createServerError(res, t('Failed to sync upstream models'))
      }
      return res.data
    },
    onSuccess: (data) => {
      const added = data?.auto_added_models ?? 0
      const unpriced = data?.unpriced_models?.length ?? 0
      if (unpriced > 0) {
        toast.warning(
          t(
            'Synced {{added}} priced models ({{unpriced}} unpriced models pending review)',
            { added, unpriced }
          )
        )
      } else {
        toast.success(t('Synced {{added}} upstream models', { added }))
      }
      props.onChanged()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to sync upstream models'))
    },
    onSettled: () => {
      setSyncingChannelId(null)
    },
  })

  const action =
    pendingFixes.length > 0 ? (
      <Button
        type='button'
        size='sm'
        onClick={() => applyMutation.mutate()}
        disabled={applyMutation.isPending}
      >
        {applyMutation.isPending ? (
          <Loader2 className='size-4 animate-spin' aria-hidden='true' />
        ) : (
          <Wrench className='size-4' aria-hidden='true' />
        )}
        {t('Apply pool channel settings')}
      </Button>
    ) : undefined

  return (
    <>
      <TitledCard
        title={t('Pool channels')}
        description={t(
          'Sub2API channels of this gateway. A pool channel forwards session headers, ranks above fallback channels, and is never auto-disabled.'
        )}
        icon={<Radio className='size-4' aria-hidden='true' />}
        action={action}
        disableHoverEffect
      >
        {props.channels.length === 0 ? (
          <EmptyState
            title={t('No Sub2API channels')}
            description={t(
              'Add a channel of type Sub2API to route requests to the account pool.'
            )}
          />
        ) : (
          <div className='overflow-x-auto p-4 sm:p-5'>
            <Table className='min-w-[880px]'>
              <TableHeader>
                <TableRow className='bg-muted/40 hover:bg-muted/40'>
                  <TableHead className='h-9 px-4 text-xs'>
                    {t('Channel')}
                  </TableHead>
                  <TableHead className='h-9 text-xs'>{t('Status')}</TableHead>
                  <TableHead className='h-9 text-xs'>
                    {t('Pool Group & Capacity')}
                  </TableHead>
                  <TableHead className='h-9 text-xs'>
                    {t('Session headers')}
                  </TableHead>
                  <TableHead className='h-9 text-xs'>{t('Priority')}</TableHead>
                  <TableHead className='h-9 text-xs'>
                    {t('Auto-disable')}
                  </TableHead>
                  <TableHead className='h-9 px-4 text-right text-xs'>
                    {t('Actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {props.channels.map((channel) => {
                  const groupId = channel.sub2api_group_id ?? 0
                  const groupLabel =
                    groupId > 0
                      ? (groupNames.get(groupId) ?? `#${groupId}`)
                      : t('Unmapped')
                  const hasCapacity =
                    channel.available_accounts != null &&
                    channel.total_accounts != null
                  const unpricedCount =
                    channel.pending_unpriced_models?.length ?? 0

                  return (
                    <TableRow key={channel.id} className='hover:bg-muted/30'>
                      <TableCell className='px-4 py-2.5'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <span className='text-sm font-medium'>
                            {channel.name}
                          </span>
                          {channel.circuit_state === 'open' && (
                            <StatusBadge
                              label={t('Circuit open')}
                              variant='danger'
                              size='sm'
                              copyable={false}
                            />
                          )}
                          {channel.circuit_state === 'half_open' && (
                            <StatusBadge
                              label={t('Circuit half-open')}
                              variant='warning'
                              size='sm'
                              copyable={false}
                            />
                          )}
                          {unpricedCount > 0 && (
                            <StatusBadge
                              label={t('{{count}} unpriced models', {
                                count: unpricedCount,
                              })}
                              variant='warning'
                              size='sm'
                              copyable={false}
                            />
                          )}
                        </div>
                        <div className='text-muted-foreground font-mono text-[11px]'>
                          {channel.base_url || '-'}
                        </div>
                      </TableCell>
                      <TableCell className='py-2.5'>
                        <StatusBadge
                          label={
                            channel.status === CHANNEL_STATUS_ENABLED
                              ? t('Enabled')
                              : t('Disabled')
                          }
                          variant={
                            channel.status === CHANNEL_STATUS_ENABLED
                              ? 'success'
                              : 'neutral'
                          }
                          copyable={false}
                        />
                      </TableCell>
                      <TableCell className='py-2.5'>
                        <div className='text-xs font-medium'>{groupLabel}</div>
                        {hasCapacity && (
                          <div className='text-muted-foreground font-mono text-[11px]'>
                            {t('{{available}} / {{total}} schedulable', {
                              available: channel.available_accounts,
                              total: channel.total_accounts,
                            })}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className='py-2.5'>
                        <SettingCell
                          ok={
                            channel.session_passthrough &&
                            !channel.session_header_overridden
                          }
                          label={
                            channel.session_header_overridden ||
                            !channel.session_passthrough
                              ? t('Overridden')
                              : t('Forwarded')
                          }
                        />
                        {channel.overridden_session_headers &&
                          channel.overridden_session_headers.length > 0 && (
                            <div className='text-muted-foreground mt-1 font-mono text-[11px]'>
                              {channel.overridden_session_headers.join(', ')}
                            </div>
                          )}
                      </TableCell>
                      <TableCell className='py-2.5'>
                        <SettingCell
                          ok={channel.priority > 0}
                          label={String(channel.priority)}
                        />
                      </TableCell>
                      <TableCell className='py-2.5'>
                        <SettingCell
                          ok={!channel.auto_ban}
                          label={channel.auto_ban ? t('On') : t('Off')}
                        />
                      </TableCell>
                      <TableCell className='px-4 py-2.5 text-right'>
                        <div className='flex items-center justify-end gap-1'>
                          <Button
                            type='button'
                            variant='outline'
                            size='xs'
                            disabled={syncModelsMutation.isPending}
                            onClick={() =>
                              syncModelsMutation.mutate(channel.id)
                            }
                          >
                            {syncingChannelId === channel.id ? (
                              <Loader2 className='size-3 animate-spin' />
                            ) : (
                              <RefreshCw className='size-3' />
                            )}
                            {t('Sync Models')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='xs'
                            onClick={() => openConfigDialog(channel)}
                          >
                            <Settings2 className='size-3' />
                            {t('Configure')}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </TitledCard>

      <Dialog
        open={editingChannel != null}
        onOpenChange={(open) => {
          if (!open) setEditingChannel(null)
        }}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('Configure Pool Channel')}{' '}
              {editingChannel ? `(${editingChannel.name})` : ''}
            </DialogTitle>
            <DialogDescription>
              {t(
                'Map this channel to a Sub2API group and optionally bind a dedicated Sub2API admin instance.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className='space-y-3 py-1'>
            <div className='space-y-1.5'>
              <Label htmlFor='pool-group-id'>{t('Sub2API Group ID')}</Label>
              <Input
                id='pool-group-id'
                type='number'
                min={0}
                placeholder='0'
                value={groupIdDraft}
                onChange={(e) => setGroupIdDraft(e.target.value)}
              />
              {(props.groups ?? []).length > 0 && (
                <p className='text-muted-foreground text-xs'>
                  {t('Available groups')}:{' '}
                  {(props.groups ?? [])
                    .map((g) => `${g.name} (#${g.id})`)
                    .join(', ')}
                </p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='pool-admin-url'>
                {t('Sub2API Admin URL (optional)')}
              </Label>
              <Input
                id='pool-admin-url'
                type='url'
                placeholder='http://127.0.0.1:8080'
                value={adminUrlDraft}
                onChange={(e) => setAdminUrlDraft(e.target.value)}
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='pool-admin-key'>
                {t('Sub2API Admin API Key (encrypted, never echoed)')}
              </Label>
              <Input
                id='pool-admin-key'
                type='password'
                disabled={clearAdminKey}
                placeholder={
                  editingChannel?.sub2api_admin_api_key_set
                    ? t('Configured — leave blank to keep current key')
                    : t('Leave blank to use default SUB2API_ADMIN_API_KEY')
                }
                value={adminKeyDraft}
                onChange={(e) => setAdminKeyDraft(e.target.value)}
              />
              {editingChannel?.sub2api_admin_api_key_set && (
                <label className='text-muted-foreground flex items-center gap-2 text-xs'>
                  <input
                    type='checkbox'
                    checked={clearAdminKey}
                    onChange={(e) => setClearAdminKey(e.target.checked)}
                  />
                  {t('Clear stored per-channel admin API key')}
                </label>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => setEditingChannel(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={configMutation.isPending}
              onClick={() => configMutation.mutate()}
            >
              {configMutation.isPending && (
                <Loader2 className='size-4 animate-spin' />
              )}
              {t('Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
