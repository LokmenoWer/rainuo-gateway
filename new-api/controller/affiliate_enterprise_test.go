package controller

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func newEnterpriseAffiliateTestRouter() *gin.Engine {
	r := gin.New()
	r.GET("/api/invite/validate", ValidateInviteCode)
	r.POST("/api/user/register", Register)

	authMW := func(minRole int) gin.HandlerFunc {
		return func(c *gin.Context) {
			id, err := strconv.Atoi(c.GetHeader("X-Test-User-Id"))
			if err != nil || id <= 0 {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"success": false, "message": "unauthorized"})
				return
			}
			role, _ := strconv.Atoi(c.GetHeader("X-Test-User-Role"))
			if role < minRole {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"success": false, "message": "forbidden"})
				return
			}
			c.Set("id", id)
			c.Set("role", role)
			c.Next()
		}
	}

	user := r.Group("/api/user", authMW(common.RoleCommonUser))
	{
		user.GET("/self", GetSelf)
	}

	aff := r.Group("/api/affiliate", authMW(common.RoleCommonUser))
	{
		aff.GET("/overview", GetAffiliateOverview)
		aff.GET("/workspaces", ListAffiliateWorkspaces)
		aff.GET("/applications", ListMyAgentApplications)
		aff.POST("/applications", SubmitAgentApplication)
		aff.GET("/codes", ListUserInviteCodes)
		aff.POST("/codes", CreateUserInviteCode)
		aff.PUT("/codes/:id", UpdateUserInviteCode)
		aff.DELETE("/codes/:id", RevokeUserInviteCode)
		aff.GET("/analytics/channels", GetAffiliateChannelAnalytics)
		aff.GET("/team", ListAffiliateTeam)
		aff.GET("/team/tree", GetAffiliateTeamTree)
		aff.POST("/sub-agents/:user_id/promote", PromoteDirectSubAgent)
		aff.PUT("/sub-agents/:user_id", UpdateDirectSubAgent)
		aff.GET("/commissions", ListUserAffiliateCommissions)
		aff.GET("/payouts", ListAffiliatePayouts)
		aff.POST("/payouts", CreateAffiliatePayout)
		aff.POST("/payouts/:id/cancel", CancelAffiliatePayout)
		aff.PUT("/payouts/:id/invoice", SubmitAffiliatePayoutInvoice)
		aff.GET("/allocations", ListQuotaAllocations)
		aff.POST("/allocations", CreateQuotaAllocation)
		aff.GET("/statements", GetAffiliateStatement)
		aff.GET("/statements/export", ExportAffiliateStatementCSV)
		aff.PUT("/enterprise/profile", UpdateEnterpriseProfile)
		aff.GET("/enterprise/members", ListEnterpriseMembers)
		aff.POST("/enterprise/members", AddEnterpriseMember)
		aff.PUT("/enterprise/members/:member_user_id", UpdateEnterpriseMember)
		aff.DELETE("/enterprise/members/:member_user_id", RemoveEnterpriseMember)
		aff.GET("/enterprise/webhook", GetEnterpriseWebhook)
		aff.PUT("/enterprise/webhook", UpdateEnterpriseWebhook)
		aff.POST("/enterprise/webhook/test", TestEnterpriseWebhook)
	}

	adm := r.Group("/api/affiliate/admin", authMW(common.RoleAdminUser))
	{
		adm.GET("/overview", GetAdminAffiliateOverview)
		adm.GET("/agents", AdminListAgents)
		adm.POST("/agents", AdminCreateAgent)
		adm.PUT("/agents/:user_id", AdminUpdateAgent)
		adm.GET("/applications", AdminListAgentApplications)
		adm.POST("/applications/:id/approve", AdminApproveAgentApplication)
		adm.POST("/applications/:id/reject", AdminRejectAgentApplication)
		adm.GET("/users/:user_id/lineage", AdminGetUserLineage)
		adm.PUT("/users/:user_id/inviter", AdminRebindUserInviter)
		adm.GET("/codes", AdminListInviteCodes)
		adm.PUT("/codes/:id/revoke", AdminRevokeInviteCode)
		adm.GET("/commissions", AdminListAffiliateCommissions)
		adm.POST("/commissions/:id/reverse", AdminReverseAffiliateCommission)
		adm.GET("/payouts", AdminListAffiliatePayouts)
		adm.POST("/payouts/:id/approve", AdminApproveAffiliatePayout)
		adm.POST("/payouts/:id/pay", AdminPayAffiliatePayout)
		adm.POST("/payouts/:id/reject", AdminRejectAffiliatePayout)
		adm.PUT("/payouts/:id/invoice", AdminUpdateAffiliatePayoutInvoice)
		adm.GET("/allocations", AdminListQuotaAllocations)
		adm.GET("/statements/export", AdminExportAffiliateStatementCSV)
	}
	return r
}

func doEnterpriseReq(t *testing.T, r *gin.Engine, method, path string, body any, actor *model.User, extraHeaders map[string]string, forceChunked bool) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != nil {
		encoded, err := common.Marshal(body)
		require.NoError(t, err)
		reader = bytes.NewReader(encoded)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	if forceChunked {
		req.ContentLength = -1
	}
	req.Header.Set("Content-Type", "application/json")
	if actor != nil {
		req.Header.Set("X-Test-User-Id", fmt.Sprintf("%d", actor.Id))
		req.Header.Set("X-Test-User-Role", fmt.Sprintf("%d", actor.Role))
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func enableEnterpriseControllerDefaults() {
	cfg := operation_setting.GetAffiliateSetting()
	cfg.Enabled = true
	cfg.TopupCommissionEnabled = true
	cfg.PersonalApplyEnabled = true
	cfg.PersonalAutoApprove = false
	cfg.EnterpriseApplyEnabled = true
	cfg.EnterpriseMaxCodes = 100
	cfg.EnterpriseMaxSeats = 10
	cfg.EnterpriseBrandedSignupEnabled = true
	cfg.EnterpriseQuotaAllocationEnable = true
	cfg.EnterpriseWebhookEnabled = true
	cfg.PayoutEnabled = true
	cfg.PayoutMinQuota = 1000
	cfg.PayoutMethods = []string{
		operation_setting.AffiliatePayoutMethodAlipay,
		operation_setting.AffiliatePayoutMethodWeChat,
		operation_setting.AffiliatePayoutMethodPersonalBank,
		operation_setting.AffiliatePayoutMethodCorporateBank,
		operation_setting.AffiliatePayoutMethodUSDT,
	}
	cfg.EnterpriseRequireInvoice = true
}

func TestEnterpriseAffiliateEndToEndHTTPWorkflows(t *testing.T) {
	db := setupAffiliateControllerTestEnv(t)
	enableEnterpriseControllerDefaults()
	r := newEnterpriseAffiliateTestRouter()

	admin := createCtrlTestUser(t, db, "adm_ent", common.RoleAdminUser, "ADMENT01")
	owner := createCtrlTestUser(t, db, "biz_owner", common.RoleCommonUser, "BIZOWN01")
	personal := createCtrlTestUser(t, db, "pers_only", common.RoleCommonUser, "PERSOL01")
	mgr := createCtrlTestUser(t, db, "biz_mgr", common.RoleCommonUser, "BIZMGR01")
	sales := createCtrlTestUser(t, db, "biz_sales", common.RoleCommonUser, "BIZSLS01")
	fin := createCtrlTestUser(t, db, "biz_fin", common.RoleCommonUser, "BIZFIN01")

	require.NoError(t, db.Model(&model.User{}).Where("id = ?", owner.Id).Updates(map[string]any{
		"quota":       500000,
		"aff_quota":   200000,
		"aff_history": 200000,
	}).Error)

	// 1) Personal application -> Admin approves with empty chunked body (ContentLength = -1).
	rec := doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/applications", map[string]any{
		"apply_type":   "personal",
		"contact_name": "Pers",
	}, personal, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var appResp struct {
		Success bool                        `json:"success"`
		Data    service.AgentApplicationDTO `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &appResp))
	require.True(t, appResp.Success)
	assert.Equal(t, model.AgentApplicationStatusPending, appResp.Data.Status)

	// Chunked empty body on POST /admin/applications/:id/approve must succeed.
	rec = doEnterpriseReq(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/admin/applications/%d/approve", appResp.Data.Id), nil, admin, nil, true)
	require.Equal(t, http.StatusOK, rec.Code)
	var reviewResp struct {
		Success bool                                 `json:"success"`
		Data    service.AgentApplicationReviewResult `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &reviewResp))
	require.True(t, reviewResp.Success)
	assert.Equal(t, model.AgentTypePersonal, reviewResp.Data.Agent.AgentType)

	// Personal agent calling enterprise-only endpoints receives HTTP 403!
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/affiliate/enterprise/members", nil, personal, nil, false)
	assert.Equal(t, http.StatusForbidden, rec.Code)
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/affiliate/allocations", nil, personal, nil, false)
	assert.Equal(t, http.StatusForbidden, rec.Code)

	// 2) Enterprise KYB application -> Admin approves -> Verify /api/invite/validate branding card!
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/applications", map[string]any{
		"apply_type":              "enterprise",
		"company_name":            "CloudPeak AI Corp",
		"tax_id":                  "91110105MA00777777",
		"contact_name":            "Li Ming",
		"contact_email":           "bd@cloudpeak.example.com",
		"brand_name":              "CloudPeak Partner",
		"brand_logo_url":          "https://cdn.example.com/cloudpeak.png",
		"brand_welcome_text":      "Welcome to CloudPeak Enterprise Portal",
		"brand_support_contact":   "support@cloudpeak.example.com",
		"settlement_bank_name":    "CMB",
		"settlement_bank_account": "6225880199990001",
		"settlement_account_name": "CloudPeak AI Corp",
		"invoice_type":            "vat_special",
	}, owner, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &appResp))
	require.True(t, appResp.Success)

	rec = doEnterpriseReq(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/admin/applications/%d/approve", appResp.Data.Id), map[string]any{
		"contract_code": "CP-2026-01",
		"review_note":   "KYB passed",
	}, admin, nil, true)
	require.Equal(t, http.StatusOK, rec.Code)

	// Validate branding on public /api/invite/validate.
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/invite/validate?code=BIZOWN01", nil, nil, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var valResp struct {
		Success bool                             `json:"success"`
		Data    service.InviteValidationResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &valResp))
	require.True(t, valResp.Data.Valid)
	require.NotNil(t, valResp.Data.Branding)
	assert.Equal(t, "CloudPeak Partner", valResp.Data.Branding.BrandName)
	assert.Equal(t, "https://cdn.example.com/cloudpeak.png", valResp.Data.Branding.LogoURL)

	// 3) Enterprise owner adds manager, sales, finance seats.
	for _, seat := range []struct {
		u    *model.User
		role string
	}{
		{mgr, "manager"},
		{sales, "sales"},
		{fin, "finance"},
	} {
		rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/enterprise/members", map[string]any{
			"username": seat.u.Username,
			"role":     seat.role,
		}, owner, nil, false)
		require.Equal(t, http.StatusOK, rec.Code)
	}

	// Verify GET /api/user/self reports enterprise_seats=1 for sales member.
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/user/self", nil, sales, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var selfResp struct {
		Success bool `json:"success"`
		Data    struct {
			Agent *service.SelfAgentSummary `json:"agent"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &selfResp))
	require.NotNil(t, selfResp.Data.Agent)
	assert.Equal(t, 1, selfResp.Data.Agent.EnterpriseSeats)

	// 4) Workspace header X-Agent-Id & query ?agent_id= RBAC checks.
	entHeader := map[string]string{"X-Agent-Id": strconv.Itoa(owner.Id)}

	// Sales creates own campaign code via X-Agent-Id header.
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/codes", map[string]any{
		"code":      "SLSCODE1",
		"code_type": "user_invite",
		"label":     "Q4 Enterprise",
	}, sales, entHeader, false)
	require.Equal(t, http.StatusOK, rec.Code)

	// Sales gets 403 on payouts, allocations, statements, and members!
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/affiliate/payouts"},
		{http.MethodGet, "/api/affiliate/allocations"},
		{http.MethodGet, "/api/affiliate/statements"},
		{http.MethodGet, "/api/affiliate/enterprise/members"},
	} {
		rec = doEnterpriseReq(t, r, tc.method, tc.path, nil, sales, entHeader, false)
		assert.Equal(t, http.StatusForbidden, rec.Code, "sales must be forbidden on %s %s", tc.method, tc.path)
	}

	// Register customer using Sales's code -> settle commission.
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/user/register", map[string]any{
		"username": "ent_buyer1",
		"password": "Password1234!",
		"email":    "buyer1@example.com",
		"aff_code": "SLSCODE1",
	}, nil, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var buyer model.User
	require.NoError(t, db.Where("username = ?", "ent_buyer1").First(&buyer).Error)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, txErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:ENT-HTTP-1",
			SourceUserId: buyer.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "=CMD|'/C calc'!A0",
			BaseQuota:    100000,
		})
		return txErr
	}))

	// Channel analytics returns SLSCODE1 attribution with operator = sales.
	rec = doEnterpriseReq(t, r, http.MethodGet, fmt.Sprintf("/api/affiliate/analytics/channels?agent_id=%d", owner.Id), nil, sales, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var chResp struct {
		Success bool                                      `json:"success"`
		Data    service.AffiliateChannelAnalyticsResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &chResp))
	require.Len(t, chResp.Data.Items, 1)
	assert.Equal(t, "SLSCODE1", chResp.Data.Items[0].Code)
	assert.Equal(t, sales.Id, chResp.Data.Items[0].OperatorUserId)
	assert.Equal(t, int64(10000), chResp.Data.Items[0].TotalCommissionQuota)

	// 5) Manager allocates quota to downline buyer via ?agent_id= query param; Finance gets 403 on allocate.
	rec = doEnterpriseReq(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/allocations?agent_id=%d", owner.Id), map[string]any{
		"target_user_id":  buyer.Id,
		"source_pool":     "wallet",
		"quota_amount":    5000,
		"idempotency_key": "http-alloc-1",
		"remark":          "Trial credit",
	}, mgr, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/allocations", map[string]any{
		"target_user_id": buyer.Id,
		"quota_amount":   5000,
	}, fin, entHeader, false)
	assert.Equal(t, http.StatusForbidden, rec.Code)

	// 6) Finance submits corporate payout -> submits invoice_no -> Admin approves (chunked empty body) -> marks paid!
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/payouts", map[string]any{
		"quota_amount":  50000,
		"payout_method": "corporate_bank",
	}, fin, entHeader, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var payoutResp struct {
		Success bool                       `json:"success"`
		Data    service.AffiliatePayoutDTO `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &payoutResp))
	require.True(t, payoutResp.Success)
	payoutId := payoutResp.Data.Id

	// Invoice submission.
	rec = doEnterpriseReq(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/payouts/%d/invoice", payoutId), map[string]any{
		"invoice_no": "VAT-2026-8888",
	}, fin, entHeader, false)
	require.Equal(t, http.StatusOK, rec.Code)

	// Admin approves with chunked empty body (ContentLength = -1).
	rec = doEnterpriseReq(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/admin/payouts/%d/approve", payoutId), nil, admin, nil, true)
	require.Equal(t, http.StatusOK, rec.Code)

	// Admin marks paid confirming invoice receipt.
	rec = doEnterpriseReq(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/admin/payouts/%d/pay", payoutId), map[string]any{
		"payment_reference":        "WIRE-99001",
		"confirm_invoice_received": true,
	}, admin, nil, true)
	require.Equal(t, http.StatusOK, rec.Code)
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &payoutResp))
	assert.Equal(t, model.AffiliatePayoutStatusPaid, payoutResp.Data.Status)

	// 7) Statements + CSV Export (headers, UTF-8 BOM, formula neutralization).
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/affiliate/statements/export?type=commissions", nil, fin, entHeader, false)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Header().Get("Content-Type"), "text/csv")
	assert.Contains(t, rec.Header().Get("Content-Disposition"), "attachment; filename=")
	assert.Equal(t, "nosniff", rec.Header().Get("X-Content-Type-Options"))
	bodyBytes := rec.Body.Bytes()
	require.True(t, len(bodyBytes) >= 3 && bodyBytes[0] == 0xEF && bodyBytes[1] == 0xBB && bodyBytes[2] == 0xBF)
	csvRows, err := csv.NewReader(bytes.NewReader(bodyBytes[3:])).ReadAll()
	require.NoError(t, err)
	require.Len(t, csvRows, 2)
	assert.True(t, strings.HasPrefix(csvRows[1][7], "'="), "formula injection must be escaped in HTTP CSV export")

	// Admin CSV export works too.
	rec = doEnterpriseReq(t, r, http.MethodGet, "/api/affiliate/admin/statements/export?type=payouts", nil, admin, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Header().Get("Content-Type"), "text/csv")

	// 8) Webhook SSRF rejection & test ping.
	rec = doEnterpriseReq(t, r, http.MethodPut, "/api/affiliate/enterprise/webhook", map[string]any{
		"webhook_enabled": true,
		"webhook_url":     "https://169.254.169.254/latest/meta-data",
		"events":          []string{"payout.updated"},
	}, owner, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	var errBody struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &errBody))
	assert.False(t, errBody.Success)

	// Valid webhook test ping via mock server.
	mockSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "webhook.ping", r.Header.Get("X-Rainuo-Event"))
		assert.True(t, strings.HasPrefix(r.Header.Get("X-Rainuo-Signature"), "sha256="))
		w.WriteHeader(http.StatusOK)
	}))
	defer mockSrv.Close()
	cleanupWH := service.SetEnterpriseWebhookTestHooks(mockSrv.Client(), func(string) error { return nil })
	defer cleanupWH()

	rec = doEnterpriseReq(t, r, http.MethodPut, "/api/affiliate/enterprise/webhook", map[string]any{
		"webhook_enabled": true,
		"webhook_url":     mockSrv.URL + "/hook",
		"rotate_secret":   true,
		"events":          []string{"payout.updated"},
	}, owner, nil, false)
	require.Equal(t, http.StatusOK, rec.Code)
	rec = doEnterpriseReq(t, r, http.MethodPost, "/api/affiliate/enterprise/webhook/test", nil, owner, nil, true)
	require.Equal(t, http.StatusOK, rec.Code)
	var pingResp struct {
		Success bool                                `json:"success"`
		Data    service.EnterpriseWebhookTestResult `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &pingResp))
	assert.True(t, pingResp.Data.Delivered)
	assert.Equal(t, http.StatusOK, pingResp.Data.StatusCode)

	// Verify admin audit logs were recorded for approvals/payouts.
	var auditCount int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action LIKE 'affiliate.%'").Count(&auditCount).Error)
	assert.GreaterOrEqual(t, auditCount, int64(4))
}
