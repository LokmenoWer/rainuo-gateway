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
import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { handleServerError } from '@/lib/handle-server-error'

import { transferUserGroupMembers } from './api'
import { useInvalidateGroupsQueries, useUserGroupOptions } from './hooks'
import type { UserGroupTransferPreview } from './types'

type UserGroupTransferDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  userIds: number[]
  initialTargetGroup?: string
  onTransferred?: () => void
}

export function UserGroupTransferDialog(props: UserGroupTransferDialogProps) {
  const { t } = useTranslation()
  const invalidateGroups = useInvalidateGroupsQueries()
  const { options: userGroupOptions } = useUserGroupOptions({
    includeArchived: false,
    enabled: props.open,
  })

  const [targetGroup, setTargetGroup] = useState(
    props.initialTargetGroup || 'default'
  )
  const [preview, setPreview] = useState<UserGroupTransferPreview | null>(null)

  const previewMutation = useMutation({
    mutationFn: (target: string) =>
      transferUserGroupMembers({
        user_ids: props.userIds,
        target_user_group_id: target,
      }),
    onSuccess: (data) => setPreview(data),
    onError: (err) => handleServerError(err),
  })

  const commitMutation = useMutation({
    mutationFn: (params: { target: string; version: string }) =>
      transferUserGroupMembers({
        user_ids: props.userIds,
        target_user_group_id: params.target,
        version: params.version,
      }),
    onSuccess: () => {
      toast.success(t('User group updated for selected accounts'))
      invalidateGroups()
      props.onTransferred?.()
      props.onOpenChange(false)
    },
    onError: (err) => {
      handleServerError(err)
      void previewMutation.mutate(targetGroup)
    },
  })

  useEffect(() => {
    if (!props.open) {
      setPreview(null)
      return
    }
    const nextTarget =
      props.initialTargetGroup || userGroupOptions[0]?.value || 'default'
    setTargetGroup(nextTarget)
    if (props.userIds.length > 0 && nextTarget) {
      previewMutation.mutate(nextTarget)
    }
  }, [props.open, props.initialTargetGroup]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleTargetChange = (next: string | null) => {
    if (!next) return
    setTargetGroup(next)
    if (props.userIds.length > 0) {
      previewMutation.mutate(next)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      contentClassName='sm:max-w-2xl'
      title={t('Transfer User Group')}
      description={t(
        'Preview how moving selected accounts changes their default route, topup multiplier, accessible route pools, and existing API keys.'
      )}
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={
              !preview?.version ||
              previewMutation.isPending ||
              commitMutation.isPending
            }
            onClick={() => {
              if (!preview?.version) return
              commitMutation.mutate({
                target: targetGroup,
                version: preview.version,
              })
            }}
          >
            {commitMutation.isPending ? t('Applying...') : t('Confirm Transfer')}
          </Button>
        </>
      }
    >
      <div className='flex flex-col gap-4'>
        <div className='flex flex-col gap-1.5'>
          <Label>{t('Target User Group')}</Label>
          <Select value={targetGroup} onValueChange={handleTargetChange}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {userGroupOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {(() => {
          if (previewMutation.isPending) return <LoadingState />
          if (!preview) return null
          return (
            <div className='flex max-h-80 flex-col gap-3 overflow-y-auto'>
              {preview.members.map((member) => (
                <div
                  key={member.id}
                  className='flex flex-col gap-2 rounded-lg border p-3 text-sm'
                >
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <span className='font-medium'>
                      {member.username} (#{member.id})
                    </span>
                    <div className='flex items-center gap-1.5 text-xs'>
                      <Badge variant='outline'>{member.from}</Badge>
                      <ArrowRight className='h-3.5 w-3.5' />
                      <Badge variant='secondary'>{preview.target}</Badge>
                    </div>
                  </div>
                  <div className='text-muted-foreground grid gap-2 text-xs sm:grid-cols-2'>
                    <div>
                      <div className='font-medium'>{t('Before')}</div>
                      <div>
                        {t('Default route')}: {member.before.default_route_group_id}
                      </div>
                      <div>
                        {t('Topup ratio')}: {member.before.topup_ratio ?? 1}x
                      </div>
                      <div className='mt-1 flex flex-wrap gap-1'>
                        {member.before.routes.map((r) => (
                          <GroupBadge
                            key={r.group}
                            group={r.group}
                            ratio={r.ratio ?? 1}
                          />
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className='font-medium'>{t('After')}</div>
                      <div>
                        {t('Default route')}: {member.after.default_route_group_id}
                      </div>
                      <div>
                        {t('Topup ratio')}: {member.after.topup_ratio ?? 1}x
                      </div>
                      <div className='mt-1 flex flex-wrap gap-1'>
                        {member.after.routes.map((r) => (
                          <GroupBadge
                            key={r.group}
                            group={r.group}
                            ratio={r.ratio ?? 1}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                  {member.key_count > 0 ? (
                    <div className='text-muted-foreground border-t pt-2 text-xs'>
                      {t('Affected API keys: {{count}}', {
                        count: member.key_count,
                      })}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )
        })()}
      </div>
    </Dialog>
  )
}
