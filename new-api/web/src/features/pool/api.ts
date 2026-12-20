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

import type {
  ImportPoolAccountsPayload,
  PoolAccountActionResponse,
  PoolAccountActionType,
  PoolAccountModelsResponse,
  PoolImportAccountsResponse,
  PoolReconcileResponse,
  PoolStatusResponse,
  SyncPoolChannelModelsResponse,
  UpdatePoolChannelConfigPayload,
  UpdatePoolChannelConfigResponse,
} from './types'

export async function getPoolStatus() {
  const res = await api.get<PoolStatusResponse>('/api/pool/status')
  return res.data
}

export async function getPoolReconcile(params?: {
  hours?: number
  edgeSeconds?: number
  refresh?: boolean
}) {
  const search = new URLSearchParams()
  if (params?.hours != null) {
    search.set('hours', String(params.hours))
  }
  if (params?.edgeSeconds != null) {
    search.set('edge_seconds', String(params.edgeSeconds))
  }
  if (params?.refresh != null) {
    search.set('refresh', String(params.refresh))
  }
  const qs = search.toString()
  const res = await api.get<PoolReconcileResponse>(
    `/api/pool/reconcile${qs ? `?${qs}` : ''}`
  )
  return res.data
}

export async function getPoolAccountModels(
  accountId: number,
  params?: {
    instance_key?: string
    channel_id?: number
  }
) {
  const search = new URLSearchParams()
  if (params?.instance_key) {
    search.set('instance_key', params.instance_key)
  }
  if (params?.channel_id != null) {
    search.set('channel_id', String(params.channel_id))
  }
  const qs = search.toString()
  const res = await api.get<PoolAccountModelsResponse>(
    `/api/pool/accounts/${accountId}/models${qs ? `?${qs}` : ''}`
  )
  return res.data
}

export async function executePoolAccountAction(
  accountId: number,
  action: PoolAccountActionType,
  payload?: {
    schedulable?: boolean
    model_id?: string
    instance_key?: string
    channel_id?: number
  }
) {
  const res = await api.post<PoolAccountActionResponse>(
    `/api/pool/accounts/${accountId}/${action}`,
    payload ?? {}
  )
  return res.data
}

export async function updatePoolChannelConfig(
  channelId: number,
  payload: UpdatePoolChannelConfigPayload
) {
  const res = await api.put<UpdatePoolChannelConfigResponse>(
    `/api/pool/channels/${channelId}/config`,
    payload
  )
  return res.data
}

export async function syncPoolChannelModels(channelId: number) {
  const res = await api.post<SyncPoolChannelModelsResponse>(
    `/api/pool/channels/${channelId}/sync-models`,
    {}
  )
  return res.data
}

export async function importPoolAccounts(payload: ImportPoolAccountsPayload) {
  const res = await api.post<PoolImportAccountsResponse>(
    '/api/pool/accounts/import',
    payload
  )
  return res.data
}
