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
import { Plus, Save } from 'lucide-react'
import { Reorder } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { AutoGroupOrderItem } from '@/components/auto-group-order-item'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { updateAutoRoutingSettings } from './api'
import { GroupsLayout } from './groups-layout'
import { useInvalidateGroupsQueries, useRouteGroupsQuery } from './hooks'

export function GroupSettingsPage() {
  const { t } = useTranslation()
  const authUser = useAuthStore((s) => s.auth.user)
  const isRoot = (authUser?.role ?? 0) >= ROLE.SUPER_ADMIN
  const invalidateGroups = useInvalidateGroupsQueries()

  const { data, isLoading, error, refetch } = useRouteGroupsQuery()

  const [orderedIds, setOrderedIds] = useState<string[]>([])
  const [defaultUseAuto, setDefaultUseAuto] = useState(false)
  const [maxTokenAuto, setMaxTokenAuto] = useState('3')
  const [autoEnabledForAll, setAutoEnabledForAll] = useState(false)
  const [selectedToAdd, setSelectedToAdd] = useState('')

  useEffect(() => {
    if (!data?.auto_settings) return
    setOrderedIds(data.auto_settings.auto_route_order ?? [])
    setDefaultUseAuto(Boolean(data.auto_settings.default_use_auto_group))
    setMaxTokenAuto(String(data.auto_settings.max_token_auto_groups ?? 3))
    setAutoEnabledForAll(Boolean(data.auto_settings.auto_enabled_for_all))
  }, [data?.auto_settings])

  const saveMutation = useMutation({
    mutationFn: () =>
      updateAutoRoutingSettings({
        ordered_ids: orderedIds,
        default_use_auto_group: defaultUseAuto,
        max_token_auto_groups: Math.max(1, Number(maxTokenAuto) || 1),
        auto_enabled_for_all: autoEnabledForAll,
      }),
    onSuccess: () => {
      toast.success(t('Routing settings saved'))
      invalidateGroups()
    },
    onError: (err) => handleServerError(err),
  })

  const availableToAdd = useMemo(() => {
    const activeSet = new Set(orderedIds)
    return (data?.route_groups ?? []).filter(
      (rg) => rg.status === 'active' && !activeSet.has(rg.id)
    )
  }, [data?.route_groups, orderedIds])

  const routeMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const rg of data?.route_groups ?? []) {
      map.set(rg.id, rg.display_name || rg.id)
    }
    return map
  }, [data?.route_groups])

  const handleMove = (index: number, direction: 'up' | 'down') => {
    const target = direction === 'up' ? index - 1 : index + 1
    if (target < 0 || target >= orderedIds.length) return
    const next = [...orderedIds]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setOrderedIds(next)
  }

  const handleRemove = (id: string) => {
    setOrderedIds((prev) => prev.filter((item) => item !== id))
  }

  return (
    <GroupsLayout
      activeTab='settings'
      actions={
        isRoot ? (
          <Button
            type='button'
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className='mr-1.5 h-4 w-4' />
            {saveMutation.isPending ? t('Saving...') : t('Save Settings')}
          </Button>
        ) : null
      }
    >
      {(() => {
        if (isLoading) return <LoadingState />
        if (error) {
          return (
            <ErrorState
              title={t('Failed to load routing settings')}
              onRetry={() => void refetch()}
            />
          )
        }
        return (
          <div className='grid gap-6 lg:grid-cols-2'>
          <Card>
            <CardHeader>
              <CardTitle>{t('Auto Routing Priority')}</CardTitle>
              <CardDescription>
                {t(
                  'Drag to arrange fallback order for API keys configured with Auto routing.'
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className='flex flex-col gap-4'>
              {availableToAdd.length > 0 && isRoot ? (
                <div className='flex items-center gap-2'>
                  <Select
                    value={selectedToAdd}
                    onValueChange={(value) => setSelectedToAdd(value ?? '')}
                  >
                    <SelectTrigger className='flex-1'>
                      <SelectValue
                        placeholder={t('Add route group to Auto pool...')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {availableToAdd.map((rg) => (
                        <SelectItem key={rg.id} value={rg.id}>
                          {rg.display_name || rg.id} ({rg.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type='button'
                    variant='outline'
                    disabled={!selectedToAdd}
                    onClick={() => {
                      if (!selectedToAdd) return
                      setOrderedIds((prev) => [...prev, selectedToAdd])
                      setSelectedToAdd('')
                    }}
                  >
                    <Plus className='mr-1 h-4 w-4' />
                    {t('Add')}
                  </Button>
                </div>
              ) : null}

              {orderedIds.length === 0 ? (
                <EmptyState
                  title={t('No route groups in Auto pool')}
                  description={t(
                    'Add active route groups above to enable Auto routing.'
                  )}
                />
              ) : (
                <Reorder.Group
                  axis='y'
                  values={orderedIds}
                  onReorder={isRoot ? setOrderedIds : () => {}}
                  className='flex flex-col gap-2'
                >
                  {orderedIds.map((groupId, idx) => (
                    <AutoGroupOrderItem
                      key={groupId}
                      group={groupId}
                      index={idx}
                      count={orderedIds.length}
                      leading={
                        <Badge variant='secondary' className='tabular-nums'>
                          #{idx + 1}
                        </Badge>
                      }
                      onMove={handleMove}
                      onRemove={handleRemove}
                    >
                      {routeMap.get(groupId) &&
                      routeMap.get(groupId) !== groupId ? (
                        <span className='text-muted-foreground text-xs'>
                          {routeMap.get(groupId)}
                        </span>
                      ) : null}
                    </AutoGroupOrderItem>
                  ))}
                </Reorder.Group>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('Global Auto Policy')}</CardTitle>
              <CardDescription>
                {t(
                  'Configure Auto routing availability, new token defaults, and maximum per-token Auto selections.'
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className='flex flex-col gap-4'>
              <label className='flex items-center justify-between gap-3 rounded-lg border p-3'>
                <div className='flex flex-col'>
                  <span className='text-sm font-medium'>
                    {t('Enable Auto Routing Globally')}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {t(
                      'When disabled, only User Groups with Auto Routing enabled can select Auto.'
                    )}
                  </span>
                </div>
                <Switch
                  disabled={!isRoot}
                  checked={autoEnabledForAll}
                  onCheckedChange={setAutoEnabledForAll}
                />
              </label>

              <label className='flex items-center justify-between gap-3 rounded-lg border p-3'>
                <div className='flex flex-col'>
                  <span className='text-sm font-medium'>
                    {t('Default New Accounts to Auto Key')}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {t(
                      'Assign the initial auto-generated API key of newly registered users to Auto instead of Smart Default.'
                    )}
                  </span>
                </div>
                <Switch
                  disabled={!isRoot}
                  checked={defaultUseAuto}
                  onCheckedChange={setDefaultUseAuto}
                />
              </label>

              <div className='flex flex-col gap-1.5'>
                <Label htmlFor='max-token-auto'>
                  {t('Maximum Custom Auto Groups Per Token')}
                </Label>
                <Input
                  id='max-token-auto'
                  type='number'
                  min='1'
                  max='50'
                  disabled={!isRoot}
                  value={maxTokenAuto}
                  onChange={(e) => setMaxTokenAuto(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>
        </div>
        )
      })()}
    </GroupsLayout>
  )
}
