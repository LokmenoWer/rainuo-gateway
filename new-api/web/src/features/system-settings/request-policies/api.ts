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
import type { LocalizedTextValue } from '@/lib/localized-text'
import { requireServerSuccess } from '@/lib/server-error-message'

export type PolicyConfig = {
  options: Record<string, string>
}
export type PolicyDecision = { action: string; reason: string; source: string }
export type PolicyEvent = {
  attempt: number
  channel_id?: number
  group?: string
  rule?: string
  status?: number
  error_code?: string
  error_source?: string
  elapsed_ms: number
  decision: PolicyDecision
  health?: string
}
export type RequestPluginInstance = {
  id?: string
  name: string
  plugin: string
  enabled: boolean
  global: boolean
  groups: string[]
  models: string[]
  config?: Record<string, unknown>
}
type Response<T> = { success: boolean; message?: string; data: T }
type RequestPluginInstancesData = {
  instances?: RequestPluginInstance[]
}
export async function getPolicyConfig() {
  const response = await api.get<Response<PolicyConfig>>(
    '/api/option/request_policy'
  )
  return requireServerSuccess(response.data).data
}
export async function savePolicyConfig(options: Record<string, string>) {
  const response = await api.patch<Response<PolicyConfig>>(
    '/api/option/request_policy',
    { options }
  )
  return requireServerSuccess(response.data).data
}
export async function getRequestPluginInstances() {
  const response = await api.get<Response<RequestPluginInstancesData>>(
    '/api/request_plugin/instances'
  )
  return requireServerSuccess(response.data).data?.instances ?? []
}
export type PromptInjectTarget = 'system' | 'user_prefix' | 'user_suffix'
export type PromptInjectMode = 'fallback' | 'prepend' | 'append' | 'replace'

export type PromptInjectRule = {
  id?: string
  name?: string
  enabled?: boolean
  target?: PromptInjectTarget
  mode?: PromptInjectMode
  content: string
  separator?: string
  templateVariables?: boolean
  groups?: string[]
  models?: string[]
  modelPattern?: string
  tokenIds?: number[]
  userIds?: number[]
}

export type PromptInjectConfig = {
  target: PromptInjectTarget
  mode: PromptInjectMode
  content: string
  separator?: string
  templateVariables?: boolean
  modelPattern?: string
  tokenIds?: number[]
  userIds?: number[]
  notice?: string
  rules?: PromptInjectRule[]
}

export type DryRunFinding = {
  rule: string
  category?: string
  count: number
}

export type DryRunStep = {
  instance: string
  name: string
  plugin: string
  version?: string
  stage?: string
  action?: string
  rule?: string
  effects?: number
  findings?: DryRunFinding[]
  duration_ms?: number
  error_class?: string
  error?: string
}

export type DryRunRecordChange = {
  op: string
  from?: string
  path: string
  value?: unknown
  type?: string
  length?: number
  overridden?: boolean
}

export type DryRunRecordHeaderChange = {
  set?: string[]
  remove?: string[]
  overridden?: string[]
}

export type DryRunRecordMediaChange = {
  index: number
  from: { mime: string; bytes: number }
  to: { mime: string; bytes: number }
  lossless: boolean
}

export type DryRunRecordAttachment = {
  kind: string
  mime: string
  status: string
  reason?: string
  rewritten?: boolean
}

export type DryRunRecordCount = {
  category?: string
  count: number
}

export type DryRunRecordRejected = {
  code: string
}

export type DryRunRecord = {
  plugin?: string
  name?: LocalizedTextValue
  stage?: string
  unchecked?: boolean
  audio?: boolean
  changes?: DryRunRecordChange[]
  more_changes?: number
  headers?: DryRunRecordHeaderChange
  reasoning_effort?: string
  media?: DryRunRecordMediaChange[]
  attachments?: DryRunRecordAttachment[]
  more_attachments?: number
  masked?: number
  findings?: DryRunRecordCount[]
  notice?: LocalizedTextValue
  rejected?: DryRunRecordRejected
  truncated?: number
}

export type DryRunRejection = {
  instance: string
  code: string
  message: string
}

export type DryRunFailure = {
  instance: string
  error: string
}

export type DryRunRequestPluginPayload = {
  format?: string
  path?: string
  model?: string
  group?: string
  channel_id?: number
  body: unknown
  reply?: string
  instance?: RequestPluginInstance
}

export type DryRunRequestPluginResult = {
  rejected: DryRunRejection | null
  failed: DryRunFailure | null
  steps: DryRunStep[]
  record: DryRunRecord[]
  body: unknown
  headers: {
    set?: Record<string, string>
    remove?: string[]
  }
  reasoning_effort?: string
  reasoning_effort_before?: string
  reply?: {
    text: string
    stopped: DryRunRejection | null
  } | null
}

export async function saveRequestPluginInstances(
  instances: RequestPluginInstance[]
) {
  const response = await api.put<Response<RequestPluginInstancesData>>(
    '/api/request_plugin/instances',
    { instances }
  )
  return requireServerSuccess(response.data).data?.instances ?? []
}

export async function dryRunRequestPlugin(payload: DryRunRequestPluginPayload) {
  const response = await api.post<Response<DryRunRequestPluginResult>>(
    '/api/request_plugin/dry_run',
    payload
  )
  return requireServerSuccess(response.data).data
}
