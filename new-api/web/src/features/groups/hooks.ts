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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { getUserGroups, type GroupAccessInfo } from '@/lib/api'

import {
  fetchLegacyGroupNames,
  fetchRouteGroups,
  fetchSelfEntitlement,
  fetchUserGroups,
} from './api'
import type { GroupSelectOption, UserEntitlementPayload } from './types'

export const groupsQueryKeys = {
  all: ['groups-v2'] as const,
  routeGroups: () => [...groupsQueryKeys.all, 'route-groups'] as const,
  userGroups: () => [...groupsQueryKeys.all, 'user-groups'] as const,
  selfEntitlement: () => [...groupsQueryKeys.all, 'self-entitlement'] as const,
  routeGroupGrants: (routeGroupId: string) =>
    [...groupsQueryKeys.all, 'route-grants', routeGroupId] as const,
  userDirectGrants: (userId: number) =>
    [...groupsQueryKeys.all, 'user-grants', userId] as const,
}

export function useInvalidateGroupsQueries() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: groupsQueryKeys.all })
    void queryClient.invalidateQueries({ queryKey: ['groups'] })
    void queryClient.invalidateQueries({ queryKey: ['userGroups'] })
    void queryClient.invalidateQueries({ queryKey: ['available-groups'] })
    void queryClient.invalidateQueries({ queryKey: ['token-auto-groups'] })
  }
}

export function useRouteGroupsQuery(enabled = true) {
  return useQuery({
    queryKey: groupsQueryKeys.routeGroups(),
    queryFn: fetchRouteGroups,
    ...(enabled !== undefined ? { enabled } : {}),
    staleTime: 30_000,
  })
}

export function useUserGroupsQuery(enabled = true) {
  return useQuery({
    queryKey: groupsQueryKeys.userGroups(),
    queryFn: fetchUserGroups,
    ...(enabled !== undefined ? { enabled } : {}),
    staleTime: 30_000,
  })
}

export function useRouteGroupOptions(options?: {
  includeArchived?: boolean
  enabled?: boolean
}) {
  const includeArchived = options?.includeArchived ?? false
  const enabled = options?.enabled ?? true

  const routeGroupsQuery = useQuery({
    queryKey: [...groupsQueryKeys.routeGroups(), 'options'],
    queryFn: async (): Promise<GroupSelectOption[]> => {
      try {
        const data = await fetchRouteGroups()
        if (Array.isArray(data.route_groups) && data.route_groups.length > 0) {
          return data.route_groups.map((item) => ({
            value: item.id,
            label:
              item.display_name && item.display_name !== item.id
                ? `${item.display_name} (${item.id})`
                : item.id,
            description: item.description,
            ratio: item.base_ratio,
            visibility: item.visibility,
            status: item.status,
            archived: item.status === 'archived',
          }))
        }
      } catch {
        // Fallback for older servers or test mocks that only stub /api/group/.
      }
      const legacy = await fetchLegacyGroupNames()
      return legacy.map((id) => ({
        value: id,
        label: id,
      }))
    },
    enabled,
    staleTime: 60_000,
  })

  const filtered = useMemo(() => {
    const items = routeGroupsQuery.data ?? []
    if (includeArchived) return items
    return items.filter((item) => !item.archived)
  }, [includeArchived, routeGroupsQuery.data])

  return {
    options: filtered,
    allOptions: routeGroupsQuery.data ?? [],
    isLoading: routeGroupsQuery.isLoading,
    refetch: routeGroupsQuery.refetch,
  }
}

export function useUserGroupOptions(options?: {
  includeArchived?: boolean
  enabled?: boolean
}) {
  const includeArchived = options?.includeArchived ?? false
  const enabled = options?.enabled ?? true

  const userGroupsQuery = useQuery({
    queryKey: [...groupsQueryKeys.userGroups(), 'options'],
    queryFn: async (): Promise<GroupSelectOption[]> => {
      try {
        const data = await fetchUserGroups()
        if (Array.isArray(data) && data.length > 0) {
          return data.map((item) => ({
            value: item.id,
            label:
              item.display_name && item.display_name !== item.id
                ? `${item.display_name} (${item.id})`
                : item.id,
            description: item.description,
            ratio: item.topup_ratio,
            status: item.status,
            archived: item.status === 'archived',
          }))
        }
      } catch {
        // Fallback for tests or older endpoints mocking /api/group/.
      }
      const legacy = await fetchLegacyGroupNames()
      return legacy.map((id) => ({
        value: id,
        label: id,
      }))
    },
    enabled,
    staleTime: 60_000,
  })

  const filtered = useMemo(() => {
    const items = userGroupsQuery.data ?? []
    if (includeArchived) return items
    return items.filter((item) => !item.archived)
  }, [includeArchived, userGroupsQuery.data])

  return {
    options: filtered,
    allOptions: userGroupsQuery.data ?? [],
    isLoading: userGroupsQuery.isLoading,
    refetch: userGroupsQuery.refetch,
  }
}

function legacyGroupsToEntitlement(
  raw: Record<string, GroupAccessInfo>
): UserEntitlementPayload {
  const routes: UserEntitlementPayload['routes'] = {}
  const ordered: UserEntitlementPayload['ordered_routes'] = []
  let allowAuto = false
  let autoDescription = ''
  for (const [id, info] of Object.entries(raw)) {
    if (id === 'auto') {
      allowAuto = true
      autoDescription = info.desc || ''
      continue
    }
    const numericRatio = typeof info.ratio === 'number' ? info.ratio : 1
    const entry = {
      route_group_id: id,
      display_name: info.name || id,
      description: info.desc || '',
      base_ratio: numericRatio,
      effective_ratio: numericRatio,
      visibility: 'public' as const,
      status: (info.archived ? 'archived' : 'active') as 'archived' | 'active',
      auto_enabled: false,
      rate_limit_max: 0,
      rate_limit_success: 0,
      sort_order: ordered.length,
      sources: [info.source || 'public'],
      primary_source: info.source || 'public',
    }
    routes[id] = entry
    ordered.push(entry)
  }
  return {
    user_id: 0,
    user_role: 1,
    user_group_id: 'default',
    user_group_name: 'Default',
    route_policy: 'public_plus_extra',
    default_route_group_id: 'default',
    topup_ratio: 1,
    allow_auto_route: allowAuto,
    auto_description: autoDescription || undefined,
    routes,
    ordered_routes: ordered,
    auto_order: [],
    active_subscriptions: [],
  }
}

export function useUserEntitlementQuery(enabled?: boolean) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: groupsQueryKeys.selfEntitlement(),
    queryFn: async (): Promise<UserEntitlementPayload> => {
      try {
        const entitlement = await fetchSelfEntitlement()
        if (entitlement && Array.isArray(entitlement.ordered_routes)) {
          return entitlement
        }
      } catch {
        // Fallback for tests or legacy backends without /api/user/self/entitlement.
      }
      const cached = queryClient.getQueryData<{
        data?: Record<string, GroupAccessInfo>
      }>(['user-groups'])
      if (cached?.data) {
        return legacyGroupsToEntitlement(cached.data)
      }
      const res = await getUserGroups()
      return legacyGroupsToEntitlement(res.data ?? {})
    },
    ...(enabled !== undefined ? { enabled } : {}),
    staleTime: 30_000,
  })
}
