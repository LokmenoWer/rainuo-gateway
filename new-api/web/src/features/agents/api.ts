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

import { api } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

import type {
  AdminAffiliateOverviewResponse,
  AdminAffiliatePayoutListParams,
  AdminAgentApplicationListParams,
  AdminAgentListParams,
  AdminApproveApplicationRequest,
  AdminCommissionListParams,
  AdminCreateAgentRequest,
  AdminInviteCodeListParams,
  AdminPayoutActionRequest,
  AdminPayoutInvoiceRequest,
  AdminQuotaAllocationListParams,
  AdminReverseCommissionRequest,
  AdminStatementExportParams,
  AdminUpdateAgentRequest,
  AdminUserLineageResponse,
  AffiliateCommissionListResult,
  AffiliatePayoutDTO,
  AffiliatePayoutListResult,
  AgentApplicationDTO,
  AgentApplicationReviewResult,
  AgentProfileDTO,
  AgentUserCandidate,
  ApiResponse,
  CommissionReversalResult,
  InviteCodeDTO,
  PagedResult,
  QuotaAllocationDTO,
} from './types'

// ============================================================================
// Admin Affiliate & Agent Management APIs (/api/affiliate/admin/*)
// ============================================================================

export async function getAdminAffiliateOverview(): Promise<
  ApiResponse<AdminAffiliateOverviewResponse>
> {
  const res = await api.get('/api/affiliate/admin/overview')
  return res.data
}

export async function listAdminAgents(
  params: AdminAgentListParams = {}
): Promise<ApiResponse<PagedResult<AgentProfileDTO>>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  if (params.agent_type?.trim()) {
    query.set('agent_type', params.agent_type.trim())
  }
  if (params.tier !== undefined && params.tier > 0) {
    query.set('tier', String(params.tier))
  }
  if (params.status !== undefined) {
    query.set('status', String(params.status))
  }
  if (params.parent_agent_id !== undefined) {
    query.set('parent_agent_id', String(params.parent_agent_id))
  }
  const res = await api.get(`/api/affiliate/admin/agents?${query.toString()}`)
  return res.data
}

export async function createAdminAgent(
  payload: AdminCreateAgentRequest
): Promise<ApiResponse<AgentProfileDTO>> {
  const res = await api.post('/api/affiliate/admin/agents', payload)
  return res.data
}

export async function updateAdminAgent(
  userId: number,
  payload: AdminUpdateAgentRequest
): Promise<ApiResponse<AgentProfileDTO>> {
  const res = await api.put(`/api/affiliate/admin/agents/${userId}`, payload)
  return res.data
}

export async function getAdminUserLineage(
  userId: number
): Promise<ApiResponse<AdminUserLineageResponse>> {
  const res = await api.get(`/api/affiliate/admin/users/${userId}/lineage`)
  return res.data
}

export async function rebindAdminUserInviter(
  userId: number,
  inviterId: number
): Promise<ApiResponse<null>> {
  const res = await api.put(`/api/affiliate/admin/users/${userId}/inviter`, {
    inviter_id: inviterId,
  })
  return res.data
}

export async function listAdminInviteCodes(
  params: AdminInviteCodeListParams = {}
): Promise<ApiResponse<PagedResult<InviteCodeDTO>>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (params.owner_user_id !== undefined && params.owner_user_id > 0) {
    query.set('owner_user_id', String(params.owner_user_id))
  }
  if (params.code_type?.trim()) {
    query.set('code_type', params.code_type.trim())
  }
  if (params.status !== undefined) {
    query.set('status', String(params.status))
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  const res = await api.get(`/api/affiliate/admin/codes?${query.toString()}`)
  return res.data
}

export async function revokeAdminInviteCode(
  codeId: number
): Promise<ApiResponse<null>> {
  const res = await api.put(`/api/affiliate/admin/codes/${codeId}/revoke`)
  return res.data
}

export async function listAdminCommissions(
  params: AdminCommissionListParams = {}
): Promise<ApiResponse<AffiliateCommissionListResult>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (
    params.beneficiary_user_id !== undefined &&
    params.beneficiary_user_id > 0
  ) {
    query.set('beneficiary_user_id', String(params.beneficiary_user_id))
  }
  if (params.source_user_id !== undefined && params.source_user_id > 0) {
    query.set('source_user_id', String(params.source_user_id))
  }
  if (params.source_type?.trim()) {
    query.set('source_type', params.source_type.trim())
  }
  if (params.level !== undefined && params.level > 0) {
    query.set('level', String(params.level))
  }
  if (params.status !== undefined && params.status > 0) {
    query.set('status', String(params.status))
  }
  if (params.start_timestamp !== undefined && params.start_timestamp > 0) {
    query.set('start_timestamp', String(params.start_timestamp))
  }
  if (params.end_timestamp !== undefined && params.end_timestamp > 0) {
    query.set('end_timestamp', String(params.end_timestamp))
  }
  const res = await api.get(
    `/api/affiliate/admin/commissions?${query.toString()}`
  )
  return res.data
}

export async function reverseAdminCommission(
  commissionId: number,
  payload: AdminReverseCommissionRequest
): Promise<ApiResponse<CommissionReversalResult>> {
  const res = await api.post(
    `/api/affiliate/admin/commissions/${commissionId}/reverse`,
    payload
  )
  return res.data
}

// ============================================================================
// Admin Applications & KYB Review APIs
// ============================================================================

export async function listAdminApplications(
  params: AdminAgentApplicationListParams = {}
): Promise<ApiResponse<PagedResult<AgentApplicationDTO>>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (params.apply_type?.trim()) {
    query.set('apply_type', params.apply_type.trim())
  }
  if (params.status?.trim()) {
    query.set('status', params.status.trim())
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  const res = await api.get(
    `/api/affiliate/admin/applications?${query.toString()}`
  )
  return res.data
}

export async function approveAdminApplication(
  applicationId: number,
  payload: AdminApproveApplicationRequest = {}
): Promise<ApiResponse<AgentApplicationReviewResult>> {
  const res = await api.post(
    `/api/affiliate/admin/applications/${applicationId}/approve`,
    payload
  )
  return res.data
}

export async function rejectAdminApplication(
  applicationId: number,
  reviewNote: string
): Promise<ApiResponse<AgentApplicationDTO>> {
  const res = await api.post(
    `/api/affiliate/admin/applications/${applicationId}/reject`,
    { review_note: reviewNote }
  )
  return res.data
}

// ============================================================================
// Admin Payouts & Corporate Invoicing APIs
// ============================================================================

export async function listAdminPayouts(
  params: AdminAffiliatePayoutListParams = {}
): Promise<ApiResponse<AffiliatePayoutListResult>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (params.user_id !== undefined && params.user_id > 0) {
    query.set('user_id', String(params.user_id))
  }
  if (params.agent_type?.trim()) {
    query.set('agent_type', params.agent_type.trim())
  }
  if (params.status?.trim()) {
    query.set('status', params.status.trim())
  }
  if (params.payout_method?.trim()) {
    query.set('payout_method', params.payout_method.trim())
  }
  if (params.invoice_status?.trim()) {
    query.set('invoice_status', params.invoice_status.trim())
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  const res = await api.get(`/api/affiliate/admin/payouts?${query.toString()}`)
  return res.data
}

export async function approveAdminPayout(
  payoutId: number,
  payload: AdminPayoutActionRequest = {}
): Promise<ApiResponse<AffiliatePayoutDTO>> {
  const res = await api.post(
    `/api/affiliate/admin/payouts/${payoutId}/approve`,
    payload
  )
  return res.data
}

export async function payAdminPayout(
  payoutId: number,
  payload: AdminPayoutActionRequest = {}
): Promise<ApiResponse<AffiliatePayoutDTO>> {
  const res = await api.post(
    `/api/affiliate/admin/payouts/${payoutId}/pay`,
    payload
  )
  return res.data
}

export async function rejectAdminPayout(
  payoutId: number,
  payload: AdminPayoutActionRequest = {}
): Promise<ApiResponse<AffiliatePayoutDTO>> {
  const res = await api.post(
    `/api/affiliate/admin/payouts/${payoutId}/reject`,
    payload
  )
  return res.data
}

export async function updateAdminPayoutInvoice(
  payoutId: number,
  payload: AdminPayoutInvoiceRequest
): Promise<ApiResponse<AffiliatePayoutDTO>> {
  const res = await api.put(
    `/api/affiliate/admin/payouts/${payoutId}/invoice`,
    payload
  )
  return res.data
}

// ============================================================================
// Admin Quota Allocations Audit & CSV Statements Export APIs
// ============================================================================

export async function listAdminAllocations(
  params: AdminQuotaAllocationListParams = {}
): Promise<ApiResponse<PagedResult<QuotaAllocationDTO>>> {
  const query = new URLSearchParams()
  query.set('p', String(params.p ?? 1))
  query.set('page_size', String(params.page_size ?? 20))
  if (params.agent_user_id !== undefined && params.agent_user_id > 0) {
    query.set('agent_user_id', String(params.agent_user_id))
  }
  if (params.target_user_id !== undefined && params.target_user_id > 0) {
    query.set('target_user_id', String(params.target_user_id))
  }
  if (params.source_pool?.trim()) {
    query.set('source_pool', params.source_pool.trim())
  }
  if (params.start_timestamp !== undefined && params.start_timestamp > 0) {
    query.set('start_timestamp', String(params.start_timestamp))
  }
  if (params.end_timestamp !== undefined && params.end_timestamp > 0) {
    query.set('end_timestamp', String(params.end_timestamp))
  }
  const res = await api.get(
    `/api/affiliate/admin/allocations?${query.toString()}`
  )
  return res.data
}

function parseFilenameFromDisposition(
  header: string | undefined,
  fallback: string
): string {
  if (!header) return fallback
  const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(header)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim())
    } catch {
      return utf8Match[1].trim()
    }
  }
  const match = /filename="?([^";\r\n]+)"?/i.exec(header)
  return match?.[1]?.trim() || fallback
}

export async function exportAdminStatementCSV(
  params: AdminStatementExportParams
): Promise<string> {
  const query = new URLSearchParams()
  query.set('type', params.type)
  if (params.agent_user_id !== undefined && params.agent_user_id > 0) {
    query.set('agent_user_id', String(params.agent_user_id))
  }
  if (params.month?.trim()) {
    query.set('month', params.month.trim())
  }
  if (params.start_timestamp !== undefined && params.start_timestamp > 0) {
    query.set('start_timestamp', String(params.start_timestamp))
  }
  if (params.end_timestamp !== undefined && params.end_timestamp > 0) {
    query.set('end_timestamp', String(params.end_timestamp))
  }

  let res
  try {
    res = await api.get(
      `/api/affiliate/admin/statements/export?${query.toString()}`,
      {
        responseType: 'blob',
        disableDuplicate: true,
      }
    )
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
      let parsed: ApiResponse | undefined
      try {
        const text = await err.response.data.text()
        const candidate: unknown = JSON.parse(text)
        if (candidate && typeof candidate === 'object') {
          parsed = candidate as ApiResponse
        }
      } catch {
        // Non-JSON blob error body; rethrow original Axios error below.
      }
      if (parsed) {
        throw createServerError(parsed, 'Failed to export CSV statement')
      }
    }
    throw err
  }

  const contentType = String(
    res.headers?.['content-type'] ?? res.data?.type ?? ''
  ).toLowerCase()
  const blob: Blob =
    res.data instanceof Blob
      ? res.data
      : new Blob([String(res.data ?? '')], {
          type: 'text/csv;charset=utf-8',
        })

  if (contentType.includes('application/json')) {
    const text = await blob.text()
    let parsed: ApiResponse | undefined
    try {
      const candidate: unknown = JSON.parse(text)
      if (candidate && typeof candidate === 'object') {
        parsed = candidate as ApiResponse
      }
    } catch {
      // Malformed JSON response body; fall through to generic export error.
    }
    if (parsed) {
      throw createServerError(parsed, 'Failed to export CSV statement')
    }
    throw new Error('Failed to export CSV statement')
  }

  const fallbackName = `affiliate-${params.type}.csv`
  const disposition = res.headers?.['content-disposition'] as
    | string
    | undefined
  const filename = parseFilenameFromDisposition(disposition, fallbackName)

  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
  } finally {
    URL.revokeObjectURL(url)
  }
  return filename
}

// ============================================================================
// Supporting Lookups (isolated here to prevent feature import cycles)
// ============================================================================

export async function searchAgentUserCandidates(
  keyword: string
): Promise<ApiResponse<PagedResult<AgentUserCandidate>>> {
  const query = new URLSearchParams()
  query.set('keyword', keyword.trim())
  query.set('group', '')
  query.set('p', '1')
  query.set('page_size', '10')
  const res = await api.get(`/api/user/search?${query.toString()}`)
  return res.data
}

export async function getAvailableUserGroups(): Promise<ApiResponse<string[]>> {
  try {
    const v2 =
      await api.get<ApiResponse<Array<{ id: string; status?: string }>>>(
        '/api/user_group/'
      )
    const list = v2.data?.data
    if (v2.data?.success && Array.isArray(list) && list.length > 0) {
      return {
        success: true,
        message: '',
        data: list
          .filter((item) => item.status !== 'archived')
          .map((item) => item.id),
      }
    }
  } catch {
    // Fall back to /api/group/ when /api/user_group/ is unavailable or unmocked.
  }
  const res = await api.get('/api/group/')
  return res.data
}
