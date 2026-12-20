package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

func sanitizeCSVDownloadFilename(name string) string {
	cleaned := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			return r
		}
		return '-'
	}, strings.TrimSpace(name))
	if cleaned == "" {
		return "affiliate-statement.csv"
	}
	return cleaned
}

func writeAffiliateCSVDownload(c *gin.Context, filename string, data []byte) {
	safeName := sanitizeCSVDownloadFilename(filename)
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, safeName))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, "text/csv; charset=utf-8", data)
}

// ============================================================================
// User & Enterprise Agent Portal Endpoints (/api/affiliate/*)
// ============================================================================

// ListAffiliateWorkspaces handles GET /api/affiliate/workspaces.
func ListAffiliateWorkspaces(c *gin.Context) {
	userId := c.GetInt("id")
	items, err := service.ListAffiliateWorkspaces(userId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, items)
}

// ListMyAgentApplications handles GET /api/affiliate/applications.
func ListMyAgentApplications(c *gin.Context) {
	userId := c.GetInt("id")
	items, err := service.ListMyAgentApplications(userId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, items)
}

// SubmitAgentApplication handles POST /api/affiliate/applications.
func SubmitAgentApplication(c *gin.Context) {
	userId := c.GetInt("id")
	var req service.SubmitAgentApplicationRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.SubmitAgentApplication(userId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// GetAffiliateChannelAnalytics handles GET /api/affiliate/analytics/channels.
func GetAffiliateChannelAnalytics(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	page, pageSize := parseAffiliatePageParams(c)
	startTs, ok1 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok2 := parseOptionalInt64Query(c, "end_timestamp")
	operatorPtr, ok3 := parseOptionalIntQuery(c, "operator_user_id")
	if !ok0 || !ok1 || !ok2 || !ok3 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	operatorId := 0
	if operatorPtr != nil {
		operatorId = *operatorPtr
	}
	resp, err := service.GetAffiliateChannelAnalyticsForActor(userId, agentId, service.AffiliateChannelAnalyticsFilter{
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
		OperatorUserId: operatorId,
		CodeType:       strings.TrimSpace(c.Query("code_type")),
		Keyword:        strings.TrimSpace(c.Query("keyword")),
		Page:           page,
		PageSize:       pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ListAffiliatePayouts handles GET /api/affiliate/payouts.
func ListAffiliatePayouts(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	page, pageSize := parseAffiliatePageParams(c)
	resp, err := service.ListAffiliatePayoutsForActor(userId, agentId, service.AffiliatePayoutFilter{
		Status:       strings.TrimSpace(c.Query("status")),
		PayoutMethod: strings.TrimSpace(c.Query("payout_method")),
		Page:         page,
		PageSize:     pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// CreateAffiliatePayout handles POST /api/affiliate/payouts.
func CreateAffiliatePayout(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.CreateAffiliatePayoutRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.CreateAffiliatePayoutForActor(userId, agentId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

type cancelAffiliatePayoutRequest struct {
	Note string `json:"note"`
}

// CancelAffiliatePayout handles POST /api/affiliate/payouts/:id/cancel.
func CancelAffiliatePayout(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req cancelAffiliatePayoutRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.CancelAffiliatePayoutForActor(userId, agentId, payoutId, req.Note)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

type submitAffiliatePayoutInvoiceRequest struct {
	InvoiceNo string `json:"invoice_no"`
}

// SubmitAffiliatePayoutInvoice handles PUT /api/affiliate/payouts/:id/invoice.
func SubmitAffiliatePayoutInvoice(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req submitAffiliatePayoutInvoiceRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.SubmitAffiliatePayoutInvoiceForActor(userId, agentId, payoutId, req.InvoiceNo)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ListQuotaAllocations handles GET /api/affiliate/allocations.
func ListQuotaAllocations(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	page, pageSize := parseAffiliatePageParams(c)
	targetPtr, ok1 := parseOptionalIntQuery(c, "target_user_id")
	startTs, ok2 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok3 := parseOptionalInt64Query(c, "end_timestamp")
	if !ok0 || !ok1 || !ok2 || !ok3 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	targetId := 0
	if targetPtr != nil {
		targetId = *targetPtr
	}
	resp, err := service.ListQuotaAllocationsForActor(userId, agentId, service.QuotaAllocationFilter{
		TargetUserId:   targetId,
		SourcePool:     strings.TrimSpace(c.Query("source_pool")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
		Page:           page,
		PageSize:       pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// CreateQuotaAllocation handles POST /api/affiliate/allocations.
func CreateQuotaAllocation(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.CreateQuotaAllocationRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AllocateQuotaForActor(userId, agentId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// GetAffiliateStatement handles GET /api/affiliate/statements.
func GetAffiliateStatement(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	startTs, ok1 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok2 := parseOptionalInt64Query(c, "end_timestamp")
	if !ok0 || !ok1 || !ok2 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.GetAffiliateStatementForActor(userId, agentId, service.AffiliateStatementFilter{
		Month:          strings.TrimSpace(c.Query("month")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ExportAffiliateStatementCSV handles GET /api/affiliate/statements/export.
func ExportAffiliateStatementCSV(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	startTs, ok1 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok2 := parseOptionalInt64Query(c, "end_timestamp")
	if !ok0 || !ok1 || !ok2 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var buf bytes.Buffer
	filename, _, err := service.ExportAffiliateStatementCSVForActor(userId, agentId, service.AffiliateCSVExportFilter{
		ExportType:     strings.TrimSpace(c.Query("type")),
		Month:          strings.TrimSpace(c.Query("month")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
	}, &buf)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	writeAffiliateCSVDownload(c, filename, buf.Bytes())
}

// UpdateEnterpriseProfile handles PUT /api/affiliate/enterprise/profile.
func UpdateEnterpriseProfile(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.UpdateEnterpriseProfileRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.UpdateEnterpriseProfileForActor(userId, agentId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ListEnterpriseMembers handles GET /api/affiliate/enterprise/members.
func ListEnterpriseMembers(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.ListEnterpriseMembersForActor(userId, agentId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AddEnterpriseMember handles POST /api/affiliate/enterprise/members.
func AddEnterpriseMember(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AddEnterpriseMemberRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AddEnterpriseMemberForActor(userId, agentId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// UpdateEnterpriseMember handles PUT /api/affiliate/enterprise/members/:member_user_id.
func UpdateEnterpriseMember(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	memberUserId, err := strconv.Atoi(c.Param("member_user_id"))
	if err != nil || memberUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.UpdateEnterpriseMemberRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.UpdateEnterpriseMemberForActor(userId, agentId, memberUserId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// RemoveEnterpriseMember handles DELETE /api/affiliate/enterprise/members/:member_user_id.
func RemoveEnterpriseMember(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	memberUserId, err := strconv.Atoi(c.Param("member_user_id"))
	if err != nil || memberUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := service.RemoveEnterpriseMemberForActor(userId, agentId, memberUserId); err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// GetEnterpriseWebhook handles GET /api/affiliate/enterprise/webhook.
func GetEnterpriseWebhook(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.GetEnterpriseWebhookConfigForActor(userId, agentId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// UpdateEnterpriseWebhook handles PUT /api/affiliate/enterprise/webhook.
func UpdateEnterpriseWebhook(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.UpdateEnterpriseWebhookRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.UpdateEnterpriseWebhookConfigForActor(userId, agentId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// TestEnterpriseWebhook handles POST /api/affiliate/enterprise/webhook/test.
func TestEnterpriseWebhook(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.TestEnterpriseWebhookForActor(userId, agentId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ============================================================================
// Admin Management Endpoints (/api/affiliate/admin/*)
// ============================================================================

// AdminListAgentApplications handles GET /api/affiliate/admin/applications.
func AdminListAgentApplications(c *gin.Context) {
	page, pageSize := parseAffiliatePageParams(c)
	resp, err := service.AdminListAgentApplications(service.AdminAgentApplicationFilter{
		ApplyType: strings.TrimSpace(c.Query("apply_type")),
		Status:    strings.TrimSpace(c.Query("status")),
		Keyword:   strings.TrimSpace(c.Query("keyword")),
		Page:      page,
		PageSize:  pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminApproveAgentApplication handles POST /api/affiliate/admin/applications/:id/approve.
func AdminApproveAgentApplication(c *gin.Context) {
	appId, err := strconv.Atoi(c.Param("id"))
	if err != nil || appId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminApproveApplicationRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminApproveAgentApplication(appId, c.GetInt("id"), req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.Agent.UserId, "affiliate.application_approve", map[string]any{
		"application_id": resp.Application.Id,
		"user_id":        resp.Agent.UserId,
		"apply_type":     resp.Application.ApplyType,
		"is_upgrade":     resp.Application.IsUpgrade,
		"agent_type":     resp.Agent.AgentType,
		"tier":           resp.Agent.Tier,
	})
	common.ApiSuccess(c, resp)
}

type adminRejectApplicationRequest struct {
	ReviewNote string `json:"review_note"`
}

// AdminRejectAgentApplication handles POST /api/affiliate/admin/applications/:id/reject.
func AdminRejectAgentApplication(c *gin.Context) {
	appId, err := strconv.Atoi(c.Param("id"))
	if err != nil || appId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req adminRejectApplicationRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminRejectAgentApplication(appId, c.GetInt("id"), req.ReviewNote)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.application_reject", map[string]any{
		"application_id": resp.Id,
		"user_id":        resp.UserId,
		"apply_type":     resp.ApplyType,
		"review_note":    resp.ReviewNote,
	})
	common.ApiSuccess(c, resp)
}

// AdminListAffiliatePayouts handles GET /api/affiliate/admin/payouts.
func AdminListAffiliatePayouts(c *gin.Context) {
	page, pageSize := parseAffiliatePageParams(c)
	userPtr, ok := parseOptionalIntQuery(c, "user_id")
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	userId := 0
	if userPtr != nil {
		userId = *userPtr
	}
	resp, err := service.AdminListAffiliatePayouts(service.AdminAffiliatePayoutFilter{
		UserId:        userId,
		AgentType:     strings.TrimSpace(c.Query("agent_type")),
		Status:        strings.TrimSpace(c.Query("status")),
		PayoutMethod:  strings.TrimSpace(c.Query("payout_method")),
		InvoiceStatus: strings.TrimSpace(c.Query("invoice_status")),
		Keyword:       strings.TrimSpace(c.Query("keyword")),
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminApproveAffiliatePayout handles POST /api/affiliate/admin/payouts/:id/approve.
func AdminApproveAffiliatePayout(c *gin.Context) {
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminPayoutActionRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminApproveAffiliatePayout(payoutId, c.GetInt("id"), req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.payout_approve", map[string]any{
		"payout_id":      resp.Id,
		"payout_no":      resp.PayoutNo,
		"user_id":        resp.UserId,
		"agent_type":     resp.AgentType,
		"quota_amount":   resp.QuotaAmount,
		"status":         resp.Status,
		"invoice_status": resp.InvoiceStatus,
	})
	common.ApiSuccess(c, resp)
}

// AdminPayAffiliatePayout handles POST /api/affiliate/admin/payouts/:id/pay.
func AdminPayAffiliatePayout(c *gin.Context) {
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminPayoutActionRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminPayAffiliatePayout(payoutId, c.GetInt("id"), req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.payout_pay", map[string]any{
		"payout_id":         resp.Id,
		"payout_no":         resp.PayoutNo,
		"user_id":           resp.UserId,
		"agent_type":        resp.AgentType,
		"quota_amount":      resp.QuotaAmount,
		"status":            resp.Status,
		"invoice_status":    resp.InvoiceStatus,
		"payment_reference": resp.PaymentReference,
	})
	common.ApiSuccess(c, resp)
}

// AdminRejectAffiliatePayout handles POST /api/affiliate/admin/payouts/:id/reject.
func AdminRejectAffiliatePayout(c *gin.Context) {
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminPayoutActionRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminRejectAffiliatePayout(payoutId, c.GetInt("id"), req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.payout_reject", map[string]any{
		"payout_id":    resp.Id,
		"payout_no":    resp.PayoutNo,
		"user_id":      resp.UserId,
		"quota_amount": resp.QuotaAmount,
		"status":       resp.Status,
		"review_note":  resp.ReviewNote,
	})
	common.ApiSuccess(c, resp)
}

// AdminUpdateAffiliatePayoutInvoice handles PUT /api/affiliate/admin/payouts/:id/invoice.
func AdminUpdateAffiliatePayoutInvoice(c *gin.Context) {
	payoutId, err := strconv.Atoi(c.Param("id"))
	if err != nil || payoutId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminPayoutInvoiceRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminUpdateAffiliatePayoutInvoice(payoutId, c.GetInt("id"), req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.payout_invoice_update", map[string]any{
		"payout_id":      resp.Id,
		"payout_no":      resp.PayoutNo,
		"invoice_status": resp.InvoiceStatus,
		"invoice_no":     resp.InvoiceNo,
	})
	common.ApiSuccess(c, resp)
}

// AdminListQuotaAllocations handles GET /api/affiliate/admin/allocations.
func AdminListQuotaAllocations(c *gin.Context) {
	page, pageSize := parseAffiliatePageParams(c)
	agentPtr, ok1 := parseOptionalIntQuery(c, "agent_user_id")
	targetPtr, ok2 := parseOptionalIntQuery(c, "target_user_id")
	startTs, ok3 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok4 := parseOptionalInt64Query(c, "end_timestamp")
	if !ok1 || !ok2 || !ok3 || !ok4 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	agentId, targetId := 0, 0
	if agentPtr != nil {
		agentId = *agentPtr
	}
	if targetPtr != nil {
		targetId = *targetPtr
	}
	resp, err := service.AdminListQuotaAllocations(service.AdminQuotaAllocationFilter{
		AgentUserId:    agentId,
		TargetUserId:   targetId,
		SourcePool:     strings.TrimSpace(c.Query("source_pool")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
		Page:           page,
		PageSize:       pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminExportAffiliateStatementCSV handles GET /api/affiliate/admin/statements/export.
func AdminExportAffiliateStatementCSV(c *gin.Context) {
	agentPtr, ok1 := parseOptionalIntQuery(c, "agent_user_id")
	startTs, ok2 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok3 := parseOptionalInt64Query(c, "end_timestamp")
	if !ok1 || !ok2 || !ok3 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	agentId := 0
	if agentPtr != nil {
		agentId = *agentPtr
	}
	var buf bytes.Buffer
	filename, _, err := service.AdminExportAffiliateStatementCSV(service.AdminAffiliateCSVExportFilter{
		ExportType:     strings.TrimSpace(c.Query("type")),
		AgentUserId:    agentId,
		Month:          strings.TrimSpace(c.Query("month")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
	}, &buf)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	writeAffiliateCSVDownload(c, filename, buf.Bytes())
}
