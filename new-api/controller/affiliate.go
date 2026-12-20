package controller

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

const maxOptionalAffiliateJSONBytes = 1 << 20 // 1 MiB

func decodeOptionalJSON(c *gin.Context, dst any) error {
	if c.Request == nil || c.Request.Body == nil || c.Request.ContentLength == 0 {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, maxOptionalAffiliateJSONBytes+1))
	if err != nil {
		return err
	}
	if len(raw) > maxOptionalAffiliateJSONBytes {
		return common.NewMessage("Request payload too large")
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	return common.Unmarshal(raw, dst)
}

func resolveRequestedAgentId(c *gin.Context) (int, bool) {
	raw := strings.TrimSpace(c.Query("agent_id"))
	if raw == "" {
		raw = strings.TrimSpace(c.GetHeader("X-Agent-Id"))
	}
	if raw == "" {
		return 0, true
	}
	parsed, err := strconv.Atoi(raw)
	if err != nil || parsed < 0 {
		return 0, false
	}
	return parsed, true
}

func parseAffiliatePageParams(c *gin.Context) (int, int) {
	pageInfo := common.GetPageQuery(c)
	return pageInfo.GetPage(), pageInfo.GetPageSize()
}

func parseOptionalIntQuery(c *gin.Context, key string) (*int, bool) {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return nil, true
	}
	parsed, err := strconv.Atoi(raw)
	if err != nil {
		return nil, false
	}
	return &parsed, true
}

func parseOptionalInt64Query(c *gin.Context, key string) (int64, bool) {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return 0, true
	}
	parsed, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return 0, false
	}
	return parsed, true
}

func writeAffiliateError(c *gin.Context, err error) {
	if errors.Is(err, model.ErrAgentNotAuthorized) || errors.Is(err, model.ErrAgentEnterpriseRequired) {
		common.ApiErrorStatus(c, http.StatusForbidden, err)
		return
	}
	common.ApiError(c, err)
}

// ValidateInviteCode handles GET /api/invite/validate?code=... (public, rate-limited).
func ValidateInviteCode(c *gin.Context) {
	code := strings.TrimSpace(c.Query("code"))
	resp, err := service.ValidateInviteCode(code)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// GetAffiliateOverview handles GET /api/affiliate/overview.
func GetAffiliateOverview(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.GetAffiliateOverviewForActor(userId, agentId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ListUserInviteCodes handles GET /api/affiliate/codes.
func ListUserInviteCodes(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	page, pageSize := parseAffiliatePageParams(c)
	status, ok1 := parseOptionalIntQuery(c, "status")
	operatorPtr, ok2 := parseOptionalIntQuery(c, "operator_user_id")
	if !ok0 || !ok1 || !ok2 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	operatorId := 0
	if operatorPtr != nil {
		operatorId = *operatorPtr
	}
	resp, err := service.ListUserInviteCodesForActor(userId, agentId, service.AffiliateCodeListFilter{
		CodeType:       strings.TrimSpace(c.Query("code_type")),
		Status:         status,
		OperatorUserId: operatorId,
		Page:           page,
		PageSize:       pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// CreateUserInviteCode handles POST /api/affiliate/codes.
func CreateUserInviteCode(c *gin.Context) {
	userId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= common.RoleAdminUser
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.CreateInviteCodeRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.CreateUserInviteCodeForActor(userId, agentId, isAdmin, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// UpdateUserInviteCode handles PUT /api/affiliate/codes/:id.
func UpdateUserInviteCode(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	codeId, err := strconv.Atoi(c.Param("id"))
	if err != nil || codeId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.UpdateInviteCodeRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.UpdateUserInviteCodeForActor(userId, agentId, codeId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// RevokeUserInviteCode handles DELETE /api/affiliate/codes/:id.
func RevokeUserInviteCode(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	codeId, err := strconv.Atoi(c.Param("id"))
	if err != nil || codeId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := service.RevokeUserInviteCodeForActor(userId, agentId, codeId); err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// ListAffiliateTeam handles GET /api/affiliate/team.
func ListAffiliateTeam(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	page, pageSize := parseAffiliatePageParams(c)
	levelPtr, ok1 := parseOptionalIntQuery(c, "level")
	if !ok0 || !ok1 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	level := 0
	if levelPtr != nil {
		level = *levelPtr
	}
	resp, err := service.ListAffiliateTeamForActor(userId, agentId, service.AffiliateTeamFilter{
		Level:    level,
		Role:     strings.TrimSpace(c.Query("role")),
		Keyword:  strings.TrimSpace(c.Query("keyword")),
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// GetAffiliateTeamTree handles GET /api/affiliate/team/tree.
func GetAffiliateTeamTree(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	page, pageSize := parseAffiliatePageParams(c)
	parentPtr, ok1 := parseOptionalIntQuery(c, "parent_id")
	if !ok0 || !ok1 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	parentId := 0
	if parentPtr != nil && *parentPtr > 0 {
		parentId = *parentPtr
	}
	resp, err := service.GetAffiliateTeamTreeForActor(userId, agentId, parentId, page, pageSize)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// PromoteDirectSubAgent handles POST /api/affiliate/sub-agents/:user_id/promote.
func PromoteDirectSubAgent(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	targetUserId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || targetUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.PromoteSubAgentRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.PromoteDirectSubAgentForActor(userId, agentId, targetUserId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// UpdateDirectSubAgent handles PUT /api/affiliate/sub-agents/:user_id.
func UpdateDirectSubAgent(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok := resolveRequestedAgentId(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	targetUserId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || targetUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.UpdateSubAgentRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.UpdateDirectSubAgentForActor(userId, agentId, targetUserId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// ListUserAffiliateCommissions handles GET /api/affiliate/commissions.
func ListUserAffiliateCommissions(c *gin.Context) {
	userId := c.GetInt("id")
	agentId, ok0 := resolveRequestedAgentId(c)
	filter, ok1 := parseCommissionFilter(c)
	if !ok0 || !ok1 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.ListUserAffiliateCommissionsForActor(userId, agentId, filter)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// GetAdminAffiliateOverview handles GET /api/affiliate/admin/overview.
func GetAdminAffiliateOverview(c *gin.Context) {
	resp, err := service.GetAdminAffiliateOverview()
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminListAgents handles GET /api/affiliate/admin/agents.
func AdminListAgents(c *gin.Context) {
	page, pageSize := parseAffiliatePageParams(c)
	tierPtr, ok1 := parseOptionalIntQuery(c, "tier")
	statusPtr, ok2 := parseOptionalIntQuery(c, "status")
	parentPtr, ok3 := parseOptionalIntQuery(c, "parent_agent_id")
	if !ok1 || !ok2 || !ok3 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	tier := 0
	if tierPtr != nil {
		tier = *tierPtr
	}
	resp, err := service.AdminListAgents(service.AdminAgentFilter{
		Keyword:       strings.TrimSpace(c.Query("keyword")),
		AgentType:     strings.TrimSpace(c.Query("agent_type")),
		Tier:          tier,
		Status:        statusPtr,
		ParentAgentId: parentPtr,
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminCreateAgent handles POST /api/affiliate/admin/agents.
func AdminCreateAgent(c *gin.Context) {
	var req service.AdminCreateAgentRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminCreateAgent(req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.agent_create", map[string]any{
		"user_id":         resp.UserId,
		"agent_type":      resp.AgentType,
		"tier":            resp.Tier,
		"parent_agent_id": resp.ParentAgentId,
		"status":          resp.Status,
	})
	common.ApiSuccess(c, resp)
}

// AdminUpdateAgent handles PUT /api/affiliate/admin/agents/:user_id.
func AdminUpdateAgent(c *gin.Context) {
	targetUserId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || targetUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req service.AdminUpdateAgentRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminUpdateAgent(targetUserId, req)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, resp.UserId, "affiliate.agent_update", map[string]any{
		"user_id":         resp.UserId,
		"agent_type":      resp.AgentType,
		"tier":            resp.Tier,
		"parent_agent_id": resp.ParentAgentId,
		"status":          resp.Status,
	})
	common.ApiSuccess(c, resp)
}

// AdminGetUserLineage handles GET /api/affiliate/admin/users/:user_id/lineage.
func AdminGetUserLineage(c *gin.Context) {
	targetUserId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || targetUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	resp, err := service.AdminGetUserLineage(targetUserId)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

type adminRebindInviterRequest struct {
	InviterId int `json:"inviter_id"`
}

// AdminRebindUserInviter handles PUT /api/affiliate/admin/users/:user_id/inviter.
func AdminRebindUserInviter(c *gin.Context) {
	targetUserId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || targetUserId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req adminRebindInviterRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.InviterId < 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := service.AdminRebindUserInviter(targetUserId, req.InviterId); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, targetUserId, "affiliate.inviter_rebind", map[string]any{
		"user_id":    targetUserId,
		"inviter_id": req.InviterId,
	})
	common.ApiSuccess(c, nil)
}

// AdminListInviteCodes handles GET /api/affiliate/admin/codes.
func AdminListInviteCodes(c *gin.Context) {
	page, pageSize := parseAffiliatePageParams(c)
	ownerPtr, ok1 := parseOptionalIntQuery(c, "owner_user_id")
	statusPtr, ok2 := parseOptionalIntQuery(c, "status")
	if !ok1 || !ok2 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	ownerId := 0
	if ownerPtr != nil {
		ownerId = *ownerPtr
	}
	resp, err := service.AdminListInviteCodes(service.AdminInviteCodeFilter{
		OwnerUserId: ownerId,
		CodeType:    strings.TrimSpace(c.Query("code_type")),
		Status:      statusPtr,
		Keyword:     strings.TrimSpace(c.Query("keyword")),
		Page:        page,
		PageSize:    pageSize,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

// AdminRevokeInviteCode handles PUT /api/affiliate/admin/codes/:id/revoke.
func AdminRevokeInviteCode(c *gin.Context) {
	codeId, err := strconv.Atoi(c.Param("id"))
	if err != nil || codeId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := service.AdminRevokeInviteCode(codeId); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, c.GetInt("id"), "affiliate.code_revoke", map[string]any{
		"code_id": codeId,
	})
	common.ApiSuccess(c, nil)
}

// AdminListAffiliateCommissions handles GET /api/affiliate/admin/commissions.
func AdminListAffiliateCommissions(c *gin.Context) {
	filter, ok := parseCommissionFilter(c)
	if !ok {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	beneficiaryPtr, ok1 := parseOptionalIntQuery(c, "beneficiary_user_id")
	sourcePtr, ok2 := parseOptionalIntQuery(c, "source_user_id")
	if !ok1 || !ok2 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if beneficiaryPtr != nil {
		filter.BeneficiaryUserId = *beneficiaryPtr
	}
	if sourcePtr != nil {
		filter.SourceUserId = *sourcePtr
	}
	resp, err := service.ListAffiliateCommissions(filter)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

type adminReverseCommissionRequest struct {
	Reason                  string `json:"reason"`
	DeductWalletOnShortfall bool   `json:"deduct_wallet_on_shortfall"`
}

// AdminReverseAffiliateCommission handles POST /api/affiliate/admin/commissions/:id/reverse.
func AdminReverseAffiliateCommission(c *gin.Context) {
	commissionId, err := strconv.Atoi(c.Param("id"))
	if err != nil || commissionId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req adminReverseCommissionRequest
	if err := decodeOptionalJSON(c, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	res, err := service.AdminReverseCommission(commissionId, req.Reason, req.DeductWalletOnShortfall)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAuditFor(c, res.BeneficiaryUserId, "affiliate.commission_reverse", map[string]any{
		"commission_id":         res.CommissionId,
		"beneficiary_user_id":   res.BeneficiaryUserId,
		"commission_quota":      res.CommissionQuota,
		"deducted_aff_quota":    res.DeductedAffQuota,
		"deducted_wallet_quota": res.DeductedWalletQuota,
		"unrecovered_quota":     res.UnrecoveredQuota,
		"reason":                strings.TrimSpace(req.Reason),
	})
	common.ApiSuccess(c, res)
}

func parseCommissionFilter(c *gin.Context) (service.AffiliateCommissionFilter, bool) {
	page, pageSize := parseAffiliatePageParams(c)
	levelPtr, ok1 := parseOptionalIntQuery(c, "level")
	statusPtr, ok2 := parseOptionalIntQuery(c, "status")
	startTs, ok3 := parseOptionalInt64Query(c, "start_timestamp")
	endTs, ok4 := parseOptionalInt64Query(c, "end_timestamp")
	inviteCodePtr, ok5 := parseOptionalIntQuery(c, "invite_code_id")
	if !ok1 || !ok2 || !ok3 || !ok4 || !ok5 {
		return service.AffiliateCommissionFilter{}, false
	}
	filter := service.AffiliateCommissionFilter{
		SourceType:     strings.TrimSpace(c.Query("source_type")),
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
		Page:           page,
		PageSize:       pageSize,
	}
	if levelPtr != nil {
		filter.Level = *levelPtr
	}
	if statusPtr != nil {
		filter.Status = *statusPtr
	}
	if inviteCodePtr != nil {
		filter.InviteCodeId = *inviteCodePtr
	}
	return filter, true
}
