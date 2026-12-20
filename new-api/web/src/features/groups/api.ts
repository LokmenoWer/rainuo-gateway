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
import { api } from '@/lib/api'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import type {
  AutoRoutingSettings,
  GroupLifecycleStatus,
  RouteGroupItem,
  RouteGroupListPayload,
  RouteGroupReferenceReport,
  RouteGroupVisibility,
  UserEntitlementPayload,
  UserGroupItem,
  UserGroupReferenceReport,
  UserGroupRoutePolicy,
  UserGroupTransferPreview,
  UserRouteGrantDetail,
} from './types'

type ApiResponse<T = unknown> = {
  success: boolean
  message?: string
  data?: T
}

function unwrapData<T>(response: ApiResponse<T>, fallback: string): T {
  const checked = requireServerSuccess(response)
  if (checked.data === undefined) {
    throw createServerError(checked, fallback)
  }
  return checked.data
}

export type RouteGroupInput = {
  id: string
  display_name: string
  description: string
  base_ratio: number
  visibility: RouteGroupVisibility
  auto_enabled: boolean
  auto_priority?: number
  rate_limit_max: number
  rate_limit_success: number
  status?: GroupLifecycleStatus
  sort_order?: number
}

export type UserGroupInput = {
  id: string
  display_name: string
  description: string
  default_route_group_id: string
  route_policy: UserGroupRoutePolicy
  allowed_route_groups: string[]
  route_ratio_overrides: Record<string, number>
  topup_ratio: number
  allow_auto_route: boolean
  rate_limit_max?: number
  rate_limit_success?: number
  status?: GroupLifecycleStatus
  sort_order?: number
}

export function extractConflictData<T>(error: unknown): T | null {
  const candidate = error as {
    response?: { data?: { data?: T } }
  }
  return candidate?.response?.data?.data ?? null
}

export async function fetchRouteGroups(): Promise<RouteGroupListPayload> {
  const res = await api.get<ApiResponse<RouteGroupListPayload>>(
    '/api/route_group/'
  )
  return unwrapData(res.data, 'Failed to load route groups')
}

export async function createRouteGroup(
  payload: RouteGroupInput
): Promise<RouteGroupItem> {
  const res = await api.post<ApiResponse<RouteGroupItem>>(
    '/api/route_group/',
    payload
  )
  return unwrapData(res.data, 'Failed to create route group')
}

export async function updateRouteGroup(
  id: string,
  payload: RouteGroupInput
): Promise<RouteGroupItem> {
  const res = await api.put<ApiResponse<RouteGroupItem>>(
    `/api/route_group/${encodeURIComponent(id)}`,
    payload
  )
  return unwrapData(res.data, 'Failed to update route group')
}

export async function updateRouteGroupStatus(
  id: string,
  status: GroupLifecycleStatus
): Promise<void> {
  const res = await api.put<ApiResponse>(
    `/api/route_group/${encodeURIComponent(id)}/status`,
    { status }
  )
  requireServerSuccess(res.data)
}

export async function fetchRouteGroupReferences(
  id: string
): Promise<RouteGroupReferenceReport> {
  const res = await api.get<ApiResponse<RouteGroupReferenceReport>>(
    `/api/route_group/${encodeURIComponent(id)}/references`
  )
  return unwrapData(res.data, 'Failed to load route group references')
}

export async function deleteRouteGroup(
  id: string
): Promise<RouteGroupReferenceReport> {
  const res = await api.delete<ApiResponse<RouteGroupReferenceReport>>(
    `/api/route_group/${encodeURIComponent(id)}`
  )
  return unwrapData(res.data, 'Failed to delete route group')
}

export async function updateAutoRoutingSettings(params: {
  ordered_ids: string[]
  default_use_auto_group: boolean
  max_token_auto_groups: number
  auto_enabled_for_all: boolean
}): Promise<AutoRoutingSettings> {
  const res = await api.put<ApiResponse<AutoRoutingSettings>>(
    '/api/route_group/auto/order',
    params
  )
  return unwrapData(res.data, 'Failed to save routing settings')
}

export async function fetchRouteGroupGrants(params: {
  routeGroupId: string
  keyword?: string
  grantedOnly?: boolean
  page?: number
  pageSize?: number
}): Promise<{
  items: UserRouteGrantDetail[]
  total: number
  page: number
  page_size: number
}> {
  const res = await api.get<
    ApiResponse<{
      items: UserRouteGrantDetail[]
      total: number
      page: number
      page_size: number
    }>
  >(`/api/route_group/${encodeURIComponent(params.routeGroupId)}/grants`, {
    params: {
      keyword: params.keyword || undefined,
      granted_only: params.grantedOnly ? 'true' : 'false',
      p: params.page ?? 1,
      page_size: params.pageSize ?? 20,
    },
  })
  return unwrapData(res.data, 'Failed to load direct grants')
}

export async function upsertRouteGroupGrant(params: {
  routeGroupId: string
  userId: number
  expires_at: number
  note: string
}): Promise<void> {
  const res = await api.put<ApiResponse>(
    `/api/route_group/${encodeURIComponent(params.routeGroupId)}/grants/${params.userId}`,
    {
      expires_at: params.expires_at,
      note: params.note,
    }
  )
  requireServerSuccess(res.data)
}

export async function revokeRouteGroupGrant(params: {
  routeGroupId: string
  userId: number
}): Promise<void> {
  const res = await api.delete<ApiResponse>(
    `/api/route_group/${encodeURIComponent(params.routeGroupId)}/grants/${params.userId}`
  )
  requireServerSuccess(res.data)
}

export async function fetchUserGroups(): Promise<UserGroupItem[]> {
  const res = await api.get<ApiResponse<UserGroupItem[]>>('/api/user_group/')
  return unwrapData(res.data, 'Failed to load user groups')
}

export async function createUserGroup(
  payload: UserGroupInput
): Promise<UserGroupItem> {
  const res = await api.post<ApiResponse<UserGroupItem>>(
    '/api/user_group/',
    payload
  )
  return unwrapData(res.data, 'Failed to create user group')
}

export async function updateUserGroup(
  id: string,
  payload: UserGroupInput
): Promise<UserGroupItem> {
  const res = await api.put<ApiResponse<UserGroupItem>>(
    `/api/user_group/${encodeURIComponent(id)}`,
    payload
  )
  return unwrapData(res.data, 'Failed to update user group')
}

export async function updateUserGroupStatus(
  id: string,
  status: GroupLifecycleStatus
): Promise<void> {
  const res = await api.put<ApiResponse>(
    `/api/user_group/${encodeURIComponent(id)}/status`,
    { status }
  )
  requireServerSuccess(res.data)
}

export async function fetchUserGroupReferences(
  id: string
): Promise<UserGroupReferenceReport> {
  const res = await api.get<ApiResponse<UserGroupReferenceReport>>(
    `/api/user_group/${encodeURIComponent(id)}/references`
  )
  return unwrapData(res.data, 'Failed to load user group references')
}

export async function deleteUserGroup(
  id: string
): Promise<UserGroupReferenceReport> {
  const res = await api.delete<ApiResponse<UserGroupReferenceReport>>(
    `/api/user_group/${encodeURIComponent(id)}`
  )
  return unwrapData(res.data, 'Failed to delete user group')
}

export async function transferUserGroupMembers(params: {
  user_ids: number[]
  target_user_group_id: string
  version?: string
}): Promise<UserGroupTransferPreview> {
  const res = await api.post<ApiResponse<UserGroupTransferPreview>>(
    '/api/user_group/transfer',
    params
  )
  return unwrapData(res.data, 'Failed to transfer user group')
}

export async function fetchUserDirectRouteGrants(
  userId: number
): Promise<UserRouteGrantDetail[]> {
  const res = await api.get<ApiResponse<UserRouteGrantDetail[]>>(
    `/api/user/${userId}/route_grants`
  )
  return unwrapData(res.data, 'Failed to load user route grants')
}

export async function replaceUserDirectRouteGrants(params: {
  userId: number
  grants: Array<{ route_group_id: string; expires_at: number; note: string }>
}): Promise<UserRouteGrantDetail[]> {
  const res = await api.put<ApiResponse<UserRouteGrantDetail[]>>(
    `/api/user/${params.userId}/route_grants`,
    { grants: params.grants }
  )
  return unwrapData(res.data, 'Failed to update user route grants')
}

export async function fetchSelfEntitlement(): Promise<UserEntitlementPayload> {
  const res = await api.get<ApiResponse<UserEntitlementPayload>>(
    '/api/user/self/entitlement'
  )
  return unwrapData(res.data, 'Failed to load account entitlement')
}

export async function fetchLegacyGroupNames(): Promise<string[]> {
  const res = await api.get<ApiResponse<string[]>>('/api/group/')
  return unwrapData(res.data, 'Failed to load groups')
}
