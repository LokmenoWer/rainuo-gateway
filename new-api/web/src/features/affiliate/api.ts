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
import axios from 'axios'

import { api, type ApiRequestConfig } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

import type {
  AddEnterpriseMemberRequest,
  AffiliateApiResponse,
  AffiliateChannelAnalyticsParams,
  AffiliateChannelAnalyticsResponse,
  AffiliateCodeListParams,
  AffiliateCommissionListParams,
  AffiliateCommissionListResult,
  AffiliateCSVExportParams,
  AffiliateOverviewResponse,
  AffiliatePayoutDTO,
  AffiliatePayoutListParams,
  AffiliatePayoutListResult,
  AffiliateStatementParams,
  AffiliateStatementResponse,
  AffiliateTeamListParams,
  AffiliateTeamMemberDTO,
  AffiliateTeamTreeParams,
  AffiliateWorkspaceDTO,
  AgentApplicationDTO,
  AgentProfileDTO,
  CreateAffiliatePayoutRequest,
  CreateInviteCodeRequest,
  CreateQuotaAllocationRequest,
  EnterpriseMemberDTO,
  EnterpriseMemberListResponse,
  EnterpriseWebhookConfigDTO,
  EnterpriseWebhookTestResult,
  InviteCodeDTO,
  PagedResult,
  PromoteSubAgentRequest,
  QuotaAllocationDTO,
  QuotaAllocationListParams,
  QuotaAllocationListResult,
  SubmitAgentApplicationRequest,
  UpdateEnterpriseMemberRequest,
  UpdateEnterpriseProfileRequest,
  UpdateEnterpriseWebhookRequest,
  UpdateInviteCodeRequest,
  UpdateSubAgentRequest,
} from './types'

function buildWorkspaceConfig(
  agentId?: number,
  params?: Record<string, unknown>
): ApiRequestConfig | undefined {
  const hasAgentId = agentId != null && agentId > 0
  const mergedParams: Record<string, unknown> = {
    ...params,
    ...(hasAgentId ? { agent_id: agentId } : {}),
  }
  const hasParams = Object.keys(mergedParams).length > 0
  if (!hasAgentId && !hasParams) {
    return undefined
  }
  return {
    ...(hasParams ? { params: mergedParams } : {}),
    ...(hasAgentId ? { headers: { 'X-Agent-Id': String(agentId) } } : {}),
  }
}

export async function listAffiliateWorkspaces(): Promise<
  AffiliateApiResponse<AffiliateWorkspaceDTO[]>
> {
  const res = await api.get<AffiliateApiResponse<AffiliateWorkspaceDTO[]>>(
    '/api/affiliate/workspaces'
  )
  return res.data
}

export async function getAffiliateOverview(
  agentId?: number
): Promise<AffiliateApiResponse<AffiliateOverviewResponse>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.get<AffiliateApiResponse<AffiliateOverviewResponse>>(
        '/api/affiliate/overview',
        cfg
      )
    : await api.get<AffiliateApiResponse<AffiliateOverviewResponse>>(
        '/api/affiliate/overview'
      )
  return res.data
}

export async function listMyAgentApplications(): Promise<
  AffiliateApiResponse<AgentApplicationDTO[]>
> {
  const res = await api.get<AffiliateApiResponse<AgentApplicationDTO[]>>(
    '/api/affiliate/applications'
  )
  return res.data
}

export async function submitAgentApplication(
  payload: SubmitAgentApplicationRequest
): Promise<AffiliateApiResponse<AgentApplicationDTO>> {
  const res = await api.post<AffiliateApiResponse<AgentApplicationDTO>>(
    '/api/affiliate/applications',
    payload
  )
  return res.data
}

export async function listAffiliateCodes(
  params: AffiliateCodeListParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<PagedResult<InviteCodeDTO>>> {
  const queryParams: Record<string, unknown> = {
    ...(params.code_type ? { code_type: params.code_type } : {}),
    ...(params.status != null ? { status: params.status } : {}),
    ...(params.operator_user_id != null && params.operator_user_id > 0
      ? { operator_user_id: params.operator_user_id }
      : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<AffiliateApiResponse<PagedResult<InviteCodeDTO>>>(
    '/api/affiliate/codes',
    cfg ?? { params: queryParams }
  )
  return res.data
}

export async function createAffiliateCode(
  payload: CreateInviteCodeRequest,
  agentId?: number
): Promise<AffiliateApiResponse<InviteCodeDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<InviteCodeDTO>>(
        '/api/affiliate/codes',
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<InviteCodeDTO>>(
        '/api/affiliate/codes',
        payload
      )
  return res.data
}

export async function updateAffiliateCode(
  codeId: number,
  payload: UpdateInviteCodeRequest,
  agentId?: number
): Promise<AffiliateApiResponse<InviteCodeDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<InviteCodeDTO>>(
        `/api/affiliate/codes/${codeId}`,
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<InviteCodeDTO>>(
        `/api/affiliate/codes/${codeId}`,
        payload
      )
  return res.data
}

export async function revokeAffiliateCode(
  codeId: number,
  agentId?: number
): Promise<AffiliateApiResponse<null>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.delete<AffiliateApiResponse<null>>(
        `/api/affiliate/codes/${codeId}`,
        cfg
      )
    : await api.delete<AffiliateApiResponse<null>>(
        `/api/affiliate/codes/${codeId}`
      )
  return res.data
}

export async function getAffiliateChannelAnalytics(
  params: AffiliateChannelAnalyticsParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<AffiliateChannelAnalyticsResponse>> {
  const queryParams: Record<string, unknown> = {
    ...(params.start_timestamp != null && params.start_timestamp > 0
      ? { start_timestamp: params.start_timestamp }
      : {}),
    ...(params.end_timestamp != null && params.end_timestamp > 0
      ? { end_timestamp: params.end_timestamp }
      : {}),
    ...(params.operator_user_id != null && params.operator_user_id > 0
      ? { operator_user_id: params.operator_user_id }
      : {}),
    ...(params.code_type ? { code_type: params.code_type } : {}),
    ...(params.keyword?.trim() ? { keyword: params.keyword.trim() } : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<
    AffiliateApiResponse<AffiliateChannelAnalyticsResponse>
  >('/api/affiliate/analytics/channels', cfg ?? { params: queryParams })
  return res.data
}

export async function listAffiliateTeam(
  params: AffiliateTeamListParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<PagedResult<AffiliateTeamMemberDTO>>> {
  const queryParams: Record<string, unknown> = {
    ...(params.level != null && params.level > 0
      ? { level: params.level }
      : {}),
    ...(params.role ? { role: params.role } : {}),
    ...(params.keyword?.trim() ? { keyword: params.keyword.trim() } : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<
    AffiliateApiResponse<PagedResult<AffiliateTeamMemberDTO>>
  >('/api/affiliate/team', cfg ?? { params: queryParams })
  return res.data
}

export async function getAffiliateTeamTree(
  params: AffiliateTeamTreeParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<PagedResult<AffiliateTeamMemberDTO>>> {
  const queryParams: Record<string, unknown> = {
    ...(params.parent_id != null && params.parent_id > 0
      ? { parent_id: params.parent_id }
      : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<
    AffiliateApiResponse<PagedResult<AffiliateTeamMemberDTO>>
  >('/api/affiliate/team/tree', cfg ?? { params: queryParams })
  return res.data
}

export async function promoteDirectSubAgent(
  userId: number,
  payload: PromoteSubAgentRequest,
  agentId?: number
): Promise<AffiliateApiResponse<AgentProfileDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<AgentProfileDTO>>(
        `/api/affiliate/sub-agents/${userId}/promote`,
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<AgentProfileDTO>>(
        `/api/affiliate/sub-agents/${userId}/promote`,
        payload
      )
  return res.data
}

export async function updateDirectSubAgent(
  userId: number,
  payload: UpdateSubAgentRequest,
  agentId?: number
): Promise<AffiliateApiResponse<AgentProfileDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<AgentProfileDTO>>(
        `/api/affiliate/sub-agents/${userId}`,
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<AgentProfileDTO>>(
        `/api/affiliate/sub-agents/${userId}`,
        payload
      )
  return res.data
}

export async function listAffiliateCommissions(
  params: AffiliateCommissionListParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<AffiliateCommissionListResult>> {
  const queryParams: Record<string, unknown> = {
    ...(params.source_type ? { source_type: params.source_type } : {}),
    ...(params.status != null && params.status > 0
      ? { status: params.status }
      : {}),
    ...(params.level != null && params.level > 0
      ? { level: params.level }
      : {}),
    ...(params.invite_code_id != null && params.invite_code_id > 0
      ? { invite_code_id: params.invite_code_id }
      : {}),
    ...(params.start_timestamp != null && params.start_timestamp > 0
      ? { start_timestamp: params.start_timestamp }
      : {}),
    ...(params.end_timestamp != null && params.end_timestamp > 0
      ? { end_timestamp: params.end_timestamp }
      : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<
    AffiliateApiResponse<AffiliateCommissionListResult>
  >('/api/affiliate/commissions', cfg ?? { params: queryParams })
  return res.data
}

export async function getAffiliateStatement(
  params: AffiliateStatementParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<AffiliateStatementResponse>> {
  const queryParams: Record<string, unknown> = {
    ...(params.month?.trim() ? { month: params.month.trim() } : {}),
    ...(params.start_timestamp != null && params.start_timestamp > 0
      ? { start_timestamp: params.start_timestamp }
      : {}),
    ...(params.end_timestamp != null && params.end_timestamp > 0
      ? { end_timestamp: params.end_timestamp }
      : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<AffiliateApiResponse<AffiliateStatementResponse>>(
    '/api/affiliate/statements',
    cfg ?? { params: queryParams }
  )
  return res.data
}

function extractFilenameFromDisposition(
  disposition: string | undefined,
  fallback: string
): string {
  if (!disposition) return fallback
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim())
    } catch {
      return utf8Match[1].trim()
    }
  }
  const match = /filename="?([^";]+)"?/i.exec(disposition)
  return match?.[1]?.trim() || fallback
}

async function decodeBlobJsonError(
  blob: Blob,
  fallbackMessage: string
): Promise<Error> {
  const rawText = await blob.text()
  try {
    const parsed = JSON.parse(rawText) as {
      message?: string
      message_key?: string
      message_params?: Record<string, unknown>
    }
    return createServerError(parsed, fallbackMessage)
  } catch {
    return createServerError(
      { message: rawText.trim() || undefined },
      fallbackMessage
    )
  }
}

export async function exportAffiliateStatementCSV(
  params: AffiliateCSVExportParams,
  agentId?: number
): Promise<{ blob: Blob; filename: string }> {
  const queryParams: Record<string, unknown> = {
    type: params.type,
    ...(params.month?.trim() ? { month: params.month.trim() } : {}),
    ...(params.start_timestamp != null && params.start_timestamp > 0
      ? { start_timestamp: params.start_timestamp }
      : {}),
    ...(params.end_timestamp != null && params.end_timestamp > 0
      ? { end_timestamp: params.end_timestamp }
      : {}),
  }
  const baseCfg = buildWorkspaceConfig(agentId, queryParams) ?? {
    params: queryParams,
  }
  const fallbackError = 'Failed to export CSV statement'
  let res: Awaited<ReturnType<typeof api.get<Blob>>>
  try {
    res = await api.get<Blob>('/api/affiliate/statements/export', {
      ...baseCfg,
      responseType: 'blob',
      disableDuplicate: true,
    })
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
      throw await decodeBlobJsonError(error.response.data, fallbackError)
    }
    throw error
  }

  const headers = (res.headers ?? {}) as Record<string, string | undefined>
  const contentType = (headers['content-type'] || '').toLowerCase()
  const blobType =
    res.data instanceof Blob ? (res.data.type || '').toLowerCase() : ''
  if (
    contentType.includes('application/json') ||
    blobType.includes('application/json')
  ) {
    if (res.data instanceof Blob) {
      throw await decodeBlobJsonError(res.data, fallbackError)
    }
    throw createServerError(
      res.data as {
        message?: string
        message_key?: string
        message_params?: Record<string, unknown>
      },
      fallbackError
    )
  }

  const filename = extractFilenameFromDisposition(
    headers['content-disposition'],
    `affiliate-${params.type}.csv`
  )
  const blob =
    res.data instanceof Blob
      ? res.data
      : new Blob([String(res.data ?? '')], { type: 'text/csv;charset=utf-8' })
  return { blob, filename }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export async function listAffiliatePayouts(
  params: AffiliatePayoutListParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<AffiliatePayoutListResult>> {
  const queryParams: Record<string, unknown> = {
    ...(params.status ? { status: params.status } : {}),
    ...(params.payout_method ? { payout_method: params.payout_method } : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<AffiliateApiResponse<AffiliatePayoutListResult>>(
    '/api/affiliate/payouts',
    cfg ?? { params: queryParams }
  )
  return res.data
}

export async function createAffiliatePayout(
  payload: CreateAffiliatePayoutRequest,
  agentId?: number
): Promise<AffiliateApiResponse<AffiliatePayoutDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<AffiliatePayoutDTO>>(
        '/api/affiliate/payouts',
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<AffiliatePayoutDTO>>(
        '/api/affiliate/payouts',
        payload
      )
  return res.data
}

export async function cancelAffiliatePayout(
  payoutId: number,
  note?: string,
  agentId?: number
): Promise<AffiliateApiResponse<AffiliatePayoutDTO>> {
  const payload = note?.trim() ? { note: note.trim() } : {}
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<AffiliatePayoutDTO>>(
        `/api/affiliate/payouts/${payoutId}/cancel`,
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<AffiliatePayoutDTO>>(
        `/api/affiliate/payouts/${payoutId}/cancel`,
        payload
      )
  return res.data
}

export async function submitAffiliatePayoutInvoice(
  payoutId: number,
  invoiceNo: string,
  agentId?: number
): Promise<AffiliateApiResponse<AffiliatePayoutDTO>> {
  const payload = { invoice_no: invoiceNo }
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<AffiliatePayoutDTO>>(
        `/api/affiliate/payouts/${payoutId}/invoice`,
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<AffiliatePayoutDTO>>(
        `/api/affiliate/payouts/${payoutId}/invoice`,
        payload
      )
  return res.data
}

export async function listQuotaAllocations(
  params: QuotaAllocationListParams = {},
  agentId?: number
): Promise<AffiliateApiResponse<QuotaAllocationListResult>> {
  const queryParams: Record<string, unknown> = {
    ...(params.target_user_id != null && params.target_user_id > 0
      ? { target_user_id: params.target_user_id }
      : {}),
    ...(params.source_pool ? { source_pool: params.source_pool } : {}),
    ...(params.start_timestamp != null && params.start_timestamp > 0
      ? { start_timestamp: params.start_timestamp }
      : {}),
    ...(params.end_timestamp != null && params.end_timestamp > 0
      ? { end_timestamp: params.end_timestamp }
      : {}),
    ...(params.p != null ? { p: params.p } : {}),
    ...(params.page_size != null ? { page_size: params.page_size } : {}),
  }
  const cfg = buildWorkspaceConfig(agentId, queryParams)
  const res = await api.get<AffiliateApiResponse<QuotaAllocationListResult>>(
    '/api/affiliate/allocations',
    cfg ?? { params: queryParams }
  )
  return res.data
}

export async function createQuotaAllocation(
  payload: CreateQuotaAllocationRequest,
  agentId?: number
): Promise<AffiliateApiResponse<QuotaAllocationDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<QuotaAllocationDTO>>(
        '/api/affiliate/allocations',
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<QuotaAllocationDTO>>(
        '/api/affiliate/allocations',
        payload
      )
  return res.data
}

export async function updateEnterpriseProfile(
  payload: UpdateEnterpriseProfileRequest,
  agentId?: number
): Promise<AffiliateApiResponse<AgentProfileDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<AgentProfileDTO>>(
        '/api/affiliate/enterprise/profile',
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<AgentProfileDTO>>(
        '/api/affiliate/enterprise/profile',
        payload
      )
  return res.data
}

export async function listEnterpriseMembers(
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseMemberListResponse>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.get<AffiliateApiResponse<EnterpriseMemberListResponse>>(
        '/api/affiliate/enterprise/members',
        cfg
      )
    : await api.get<AffiliateApiResponse<EnterpriseMemberListResponse>>(
        '/api/affiliate/enterprise/members'
      )
  return res.data
}

export async function addEnterpriseMember(
  payload: AddEnterpriseMemberRequest,
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseMemberDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<EnterpriseMemberDTO>>(
        '/api/affiliate/enterprise/members',
        payload,
        cfg
      )
    : await api.post<AffiliateApiResponse<EnterpriseMemberDTO>>(
        '/api/affiliate/enterprise/members',
        payload
      )
  return res.data
}

export async function updateEnterpriseMember(
  memberUserId: number,
  payload: UpdateEnterpriseMemberRequest,
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseMemberDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<EnterpriseMemberDTO>>(
        `/api/affiliate/enterprise/members/${memberUserId}`,
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<EnterpriseMemberDTO>>(
        `/api/affiliate/enterprise/members/${memberUserId}`,
        payload
      )
  return res.data
}

export async function removeEnterpriseMember(
  memberUserId: number,
  agentId?: number
): Promise<AffiliateApiResponse<null>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.delete<AffiliateApiResponse<null>>(
        `/api/affiliate/enterprise/members/${memberUserId}`,
        cfg
      )
    : await api.delete<AffiliateApiResponse<null>>(
        `/api/affiliate/enterprise/members/${memberUserId}`
      )
  return res.data
}

export async function getEnterpriseWebhookConfig(
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseWebhookConfigDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.get<AffiliateApiResponse<EnterpriseWebhookConfigDTO>>(
        '/api/affiliate/enterprise/webhook',
        cfg
      )
    : await api.get<AffiliateApiResponse<EnterpriseWebhookConfigDTO>>(
        '/api/affiliate/enterprise/webhook'
      )
  return res.data
}

export async function updateEnterpriseWebhookConfig(
  payload: UpdateEnterpriseWebhookRequest,
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseWebhookConfigDTO>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.put<AffiliateApiResponse<EnterpriseWebhookConfigDTO>>(
        '/api/affiliate/enterprise/webhook',
        payload,
        cfg
      )
    : await api.put<AffiliateApiResponse<EnterpriseWebhookConfigDTO>>(
        '/api/affiliate/enterprise/webhook',
        payload
      )
  return res.data
}

export async function testEnterpriseWebhook(
  agentId?: number
): Promise<AffiliateApiResponse<EnterpriseWebhookTestResult>> {
  const cfg = buildWorkspaceConfig(agentId)
  const res = cfg
    ? await api.post<AffiliateApiResponse<EnterpriseWebhookTestResult>>(
        '/api/affiliate/enterprise/webhook/test',
        {},
        cfg
      )
    : await api.post<AffiliateApiResponse<EnterpriseWebhookTestResult>>(
        '/api/affiliate/enterprise/webhook/test',
        {}
      )
  return res.data
}

export async function transferAffiliateRewards(
  quota: number
): Promise<AffiliateApiResponse<unknown>> {
  const res = await api.post<AffiliateApiResponse<unknown>>(
    '/api/user/aff_transfer',
    { quota }
  )
  return res.data
}
