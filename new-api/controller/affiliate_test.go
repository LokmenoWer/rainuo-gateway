package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAffiliateControllerTestEnv(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)

	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMain, oldLog := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis, oldMem, oldBatch := common.RedisEnabled, common.MemoryCacheEnabled, common.BatchUpdateEnabled
	oldRegister, oldPwdReg, oldEmailVerify := common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled
	oldWeChatEnabled, oldWeChatAddr, oldWeChatTok := common.WeChatAuthEnabled, common.WeChatServerAddress, common.WeChatServerToken
	oldGenToken := constant.GenerateDefaultToken
	oldQuotaPerUnit := common.QuotaPerUnit
	oldNew, oldInviter, oldInvitee := common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee
	oldOptionMap := common.OptionMap

	affPtr := operation_setting.GetAffiliateSetting()
	oldAff := operation_setting.SnapshotAffiliateSetting()
	payPtr := operation_setting.GetPaymentSetting()
	oldPay := *payPtr

	dbPath := filepath.Join(t.TempDir(), "affiliate_ctrl_test.db")
	db, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)

	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	common.BatchUpdateEnabled = false
	common.RegisterEnabled = true
	common.PasswordRegisterEnabled = true
	common.EmailVerificationEnabled = false
	constant.GenerateDefaultToken = false
	common.QuotaPerUnit = 500000
	common.QuotaForNewUser = 0
	common.QuotaForInviter = 0
	common.QuotaForInvitee = 0
	common.OptionMap = map[string]string{}

	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.UserSession{},
		&model.UserAccessToken{},
		&model.TwoFA{},
		&model.PasskeyCredential{},
		&model.SystemTask{},
		&model.Log{},
		&model.AuditLog{},
		&model.Option{},
		&model.TopUp{},
	))
	require.NoError(t, model.MigrateGroupManagement(db))
	require.NoError(t, model.EnsureAffiliateSchema(db))

	*affPtr = operation_setting.AffiliateSetting{
		Enabled:                true,
		InviteOnlyRegister:     false,
		AllowNonAgentInvite:    true,
		MaxAgentDepth:          3,
		TopupCommissionEnabled: false,
		CommissionMode:         operation_setting.AffiliateCommissionModeFixedByDepth,
		TopupCommissionRates:   []float64{0.10, 0.05, 0.02},
		RegisterBonusLevels:    []int{},
		CommissionSources: operation_setting.AffiliateCommissionSources{
			OnlineTopup:  true,
			Subscription: true,
			Redemption:   false,
			ManualTopup:  false,
		},
		CommissionOnlyForAgents: true,
		InactiveAncestorPolicy:  operation_setting.AffiliateInactivePolicySkip,
		MaxCodesPerAgent:        20,
	}
	payPtr.ComplianceConfirmed = true
	payPtr.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion

	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMain, oldLog)
		common.RedisEnabled, common.MemoryCacheEnabled, common.BatchUpdateEnabled = oldRedis, oldMem, oldBatch
		common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled = oldRegister, oldPwdReg, oldEmailVerify
		common.WeChatAuthEnabled, common.WeChatServerAddress, common.WeChatServerToken = oldWeChatEnabled, oldWeChatAddr, oldWeChatTok
		constant.GenerateDefaultToken = oldGenToken
		common.QuotaPerUnit = oldQuotaPerUnit
		common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = oldNew, oldInviter, oldInvitee
		common.OptionMap = oldOptionMap
		*affPtr = oldAff
		*payPtr = oldPay
		_ = sqlDB.Close()
	})
	return db
}

func createCtrlTestUser(t *testing.T, db *gorm.DB, username string, role int, affCode string) *model.User {
	t.Helper()
	u := &model.User{
		Username:    username,
		DisplayName: "Name-" + username,
		Email:       username + "@secret.example.com",
		Password:    "placeholder-hash",
		Role:        role,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AffCode:     affCode,
		AuthVersion: 1,
	}
	require.NoError(t, db.Create(u).Error)
	return u
}

func doAffiliateJSONRequest(t *testing.T, engine *gin.Engine, method, path string, body any, actor *model.User) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		encoded, err := common.Marshal(body)
		require.NoError(t, err)
		buf.Write(encoded)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if actor != nil {
		req.Header.Set("X-Test-User-Id", fmt.Sprintf("%d", actor.Id))
		req.Header.Set("X-Test-User-Role", fmt.Sprintf("%d", actor.Role))
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	return rec
}

func newAffiliateTestRouter() *gin.Engine {
	r := gin.New()
	r.GET("/api/status", GetStatus)
	r.GET("/api/invite/validate", ValidateInviteCode)
	r.POST("/api/user/register", Register)
	r.GET("/api/oauth/wechat", WeChatAuth)

	injectActor := func(c *gin.Context) {
		if rawID := c.GetHeader("X-Test-User-Id"); rawID != "" {
			var uid, role int
			_, _ = fmt.Sscanf(rawID, "%d", &uid)
			_, _ = fmt.Sscanf(c.GetHeader("X-Test-User-Role"), "%d", &role)
			c.Set("id", uid)
			c.Set("role", role)
			c.Set("username", fmt.Sprintf("user-%d", uid))
		}
		c.Next()
	}

	r.GET("/api/user/self", injectActor, GetSelf)
	r.PUT("/api/option/", injectActor, UpdateOption)

	aff := r.Group("/api/affiliate", injectActor)
	{
		aff.GET("/overview", GetAffiliateOverview)
		aff.GET("/codes", ListUserInviteCodes)
		aff.POST("/codes", CreateUserInviteCode)
		aff.PUT("/codes/:id", UpdateUserInviteCode)
		aff.DELETE("/codes/:id", RevokeUserInviteCode)
		aff.GET("/team", ListAffiliateTeam)
		aff.GET("/team/tree", GetAffiliateTeamTree)
		aff.POST("/sub-agents/:user_id/promote", PromoteDirectSubAgent)
		aff.PUT("/sub-agents/:user_id", UpdateDirectSubAgent)
		aff.GET("/commissions", ListUserAffiliateCommissions)
	}

	adminOnly := func(c *gin.Context) {
		if c.GetInt("role") < common.RoleAdminUser {
			c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "Forbidden"})
			c.Abort()
			return
		}
		c.Next()
	}
	affAdmin := r.Group("/api/affiliate/admin", injectActor, adminOnly)
	{
		affAdmin.GET("/overview", GetAdminAffiliateOverview)
		affAdmin.GET("/agents", AdminListAgents)
		affAdmin.POST("/agents", AdminCreateAgent)
		affAdmin.PUT("/agents/:user_id", AdminUpdateAgent)
		affAdmin.GET("/users/:user_id/lineage", AdminGetUserLineage)
		affAdmin.PUT("/users/:user_id/inviter", AdminRebindUserInviter)
		affAdmin.GET("/codes", AdminListInviteCodes)
		affAdmin.PUT("/codes/:id/revoke", AdminRevokeInviteCode)
		affAdmin.GET("/commissions", AdminListAffiliateCommissions)
		affAdmin.POST("/commissions/:id/reverse", AdminReverseAffiliateCommission)
	}
	return r
}

func TestInviteValidateStatusAndOptionComplianceGate(t *testing.T) {
	db := setupAffiliateControllerTestEnv(t)
	r := newAffiliateTestRouter()

	admin := createCtrlTestUser(t, db, "opt_root", common.RoleRootUser, "root-aff")
	agentUser := createCtrlTestUser(t, db, "agent_one", common.RoleCommonUser, "agent-one-aff")
	_, err := service.AdminCreateAgent(service.AdminCreateAgentRequest{
		UserId:            agentUser.Id,
		Tier:              1,
		CanCreateSubAgent: true,
	})
	require.NoError(t, err)
	subCode, err := service.CreateUserInviteCode(agentUser.Id, false, service.CreateInviteCodeRequest{
		Code:                   "PARTNER-L2",
		CodeType:               model.InviteCodeTypeSubAgent,
		GrantCanCreateSubAgent: true,
	})
	require.NoError(t, err)

	// 1. /api/status exposes affiliate_enabled and invite_only_register.
	operation_setting.GetAffiliateSetting().InviteOnlyRegister = true
	statusRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/status", nil, nil)
	require.Equal(t, http.StatusOK, statusRec.Code)
	var statusResp struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(statusRec.Body.Bytes(), &statusResp))
	assert.True(t, statusResp.Success)
	assert.Equal(t, true, statusResp.Data["affiliate_enabled"])
	assert.Equal(t, true, statusResp.Data["invite_only_register"])

	// 2. /api/invite/validate returns safe non-PII metadata for sub_agent_invite and invalid codes.
	common.QuotaForInvitee = 1500
	valRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/invite/validate?code="+subCode.Code, nil, nil)
	require.Equal(t, http.StatusOK, valRec.Code)
	bodyStr := valRec.Body.String()
	assert.NotContains(t, bodyStr, "secret.example.com", "must not leak email")
	assert.NotContains(t, bodyStr, `"username"`, "must not leak username field")
	var valResp struct {
		Success bool                             `json:"success"`
		Data    service.InviteValidationResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(valRec.Body.Bytes(), &valResp))
	assert.True(t, valResp.Data.Valid)
	assert.Equal(t, model.InviteCodeTypeSubAgent, valResp.Data.CodeType)
	assert.Equal(t, "Name-agent_one", valResp.Data.InviterDisplayName)
	assert.Equal(t, 2, valResp.Data.GrantAgentTier)
	assert.Equal(t, int64(1500), valResp.Data.InviteeBonusQuota)
	assert.True(t, valResp.Data.InviteOnlyRegister)

	badRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/invite/validate?code=MISSING-CODE", nil, nil)
	require.Equal(t, http.StatusOK, badRec.Code)
	require.NoError(t, common.Unmarshal(badRec.Body.Bytes(), &valResp))
	assert.False(t, valResp.Data.Valid)
	assert.Empty(t, valResp.Data.InviterDisplayName)

	// 3. PUT /api/option/ enforces compliance confirmation for topup_commission_enabled & positive register_bonus_levels.
	operation_setting.GetPaymentSetting().ComplianceConfirmed = false
	for _, payload := range []map[string]any{
		{"key": operation_setting.AffiliateTopupCommissionEnabledOptionKey, "value": true},
		{"key": operation_setting.AffiliateRegisterBonusLevelsOptionKey, "value": "[1000,500]"},
	} {
		rec := doAffiliateJSONRequest(t, r, http.MethodPut, "/api/option/", payload, admin)
		var optResp struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &optResp))
		assert.False(t, optResp.Success, "must reject %v without compliance confirmation", payload["key"])
	}

	// Confirm compliance -> option update succeeds.
	operation_setting.GetPaymentSetting().ComplianceConfirmed = true
	okRec := doAffiliateJSONRequest(t, r, http.MethodPut, "/api/option/", map[string]any{
		"key":   operation_setting.AffiliateTopupCommissionEnabledOptionKey,
		"value": true,
	}, admin)
	var optResp struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(okRec.Body.Bytes(), &optResp))
	assert.True(t, optResp.Success)
	assert.True(t, operation_setting.SnapshotAffiliateSetting().TopupCommissionEnabled)
}

func TestRegistrationPathsRegisterOAuthAndWeChatWithInviteCodes(t *testing.T) {
	db := setupAffiliateControllerTestEnv(t)
	r := newAffiliateTestRouter()

	rootAgent := createCtrlTestUser(t, db, "reg_agent", common.RoleCommonUser, "reg-agent-aff")
	_, err := service.AdminCreateAgent(service.AdminCreateAgentRequest{
		UserId:            rootAgent.Id,
		Tier:              1,
		CanCreateSubAgent: true,
	})
	require.NoError(t, err)
	subCode, err := service.CreateUserInviteCode(rootAgent.Id, false, service.CreateInviteCodeRequest{
		Code:                   "REG-SUB-L2",
		CodeType:               model.InviteCodeTypeSubAgent,
		GrantCanCreateSubAgent: true,
	})
	require.NoError(t, err)

	// 1. Invite-only Register rejects missing & unknown codes, accepts valid sub_agent_invite code.
	operation_setting.GetAffiliateSetting().InviteOnlyRegister = true
	missingRec := doAffiliateJSONRequest(t, r, http.MethodPost, "/api/user/register", map[string]any{
		"username": "noinviteuser",
		"password": "password1234",
	}, nil)
	assert.Contains(t, missingRec.Body.String(), `"success":false`)

	okRec := doAffiliateJSONRequest(t, r, http.MethodPost, "/api/user/register", map[string]any{
		"username": "subagentreg",
		"password": "password1234",
		"aff_code": subCode.Code,
	}, nil)
	assert.Contains(t, okRec.Body.String(), `"success":true`)

	var createdSub model.User
	require.NoError(t, db.Where("username = ?", "subagentreg").First(&createdSub).Error)
	assert.Equal(t, rootAgent.Id, createdSub.InviterId)
	subProfile, err := model.GetAgentProfileByUserId(createdSub.Id)
	require.NoError(t, err)
	require.NotNil(t, subProfile)
	assert.Equal(t, 2, subProfile.Tier)

	// /api/user/self includes optional agent summary without breaking existing fields.
	selfRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/user/self", nil, &createdSub)
	require.Equal(t, http.StatusOK, selfRec.Code)
	var selfResp struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(selfRec.Body.Bytes(), &selfResp))
	assert.True(t, selfResp.Success)
	assert.Equal(t, "subagentreg", selfResp.Data["username"])
	agentObj, ok := selfResp.Data["agent"].(map[string]any)
	require.True(t, ok, "GetSelf must expose agent summary")
	assert.Equal(t, true, agentObj["is_agent"])
	assert.Equal(t, float64(2), agentObj["agent_tier"])

	// 2. OAuth registration enforces invite_only_register and binds sub_agent_invite code.
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	provider := &oauth.GitHubProvider{}
	_, _, err = findOrCreateOAuthUser(ctx, provider, &oauth.OAuthUser{ProviderUserID: "gh-blocked", Username: "ghblocked"}, &oauth.OAuthToken{}, "")
	assert.ErrorIs(t, err, model.ErrInviteCodeRequired)

	oauthCreated, _, err := findOrCreateOAuthUser(ctx, provider, &oauth.OAuthUser{ProviderUserID: "gh-invited", Username: "ghinvited"}, &oauth.OAuthToken{}, subCode.Code)
	require.NoError(t, err)
	assert.Equal(t, rootAgent.Id, oauthCreated.InviterId)
	oauthProfile, err := model.GetAgentProfileByUserId(oauthCreated.Id)
	require.NoError(t, err)
	require.NotNil(t, oauthProfile)
	assert.Equal(t, 2, oauthProfile.Tier)

	// 3. WeChat registration accepts ?aff= and enforces invite_only_register.
	wechatServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		code := req.URL.Query().Get("code")
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"success":true,"message":"","data":"wx-%s"}`, code)
	}))
	t.Cleanup(wechatServer.Close)
	common.WeChatAuthEnabled = true
	common.WeChatServerAddress = wechatServer.URL
	common.WeChatServerToken = "wx-token"

	wxBlocked := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/oauth/wechat?code=c1", nil, nil)
	assert.Contains(t, wxBlocked.Body.String(), `"success":false`)

	wxOK := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/oauth/wechat?code=c2&aff="+rootAgent.AffCode, nil, nil)
	assert.Contains(t, wxOK.Body.String(), `"success":true`)
	var wxUser model.User
	require.NoError(t, db.Where("wechat_id = ?", "wx-c2").First(&wxUser).Error)
	assert.Equal(t, rootAgent.Id, wxUser.InviterId)
}

func TestAffiliateSelfAndAdminEndpointsEndToEnd(t *testing.T) {
	db := setupAffiliateControllerTestEnv(t)
	r := newAffiliateTestRouter()

	admin := createCtrlTestUser(t, db, "aff_admin", common.RoleAdminUser, "admin-aff")
	agentA := createCtrlTestUser(t, db, "aff_a", common.RoleCommonUser, "aff-a")
	userB := createCtrlTestUser(t, db, "aff_b", common.RoleCommonUser, "aff-b")
	userC := createCtrlTestUser(t, db, "aff_c", common.RoleCommonUser, "aff-c")
	outsider := createCtrlTestUser(t, db, "aff_out", common.RoleCommonUser, "aff-out")

	// Common user is forbidden on /api/affiliate/admin/* endpoints.
	forbRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/admin/overview", nil, agentA)
	assert.Equal(t, http.StatusForbidden, forbRec.Code)

	// Admin creates L1 agent A.
	createAgentRec := doAffiliateJSONRequest(t, r, http.MethodPost, "/api/affiliate/admin/agents", map[string]any{
		"user_id":              agentA.Id,
		"tier":                 1,
		"can_create_sub_agent": true,
		"commission_rates":     map[string]float64{"1": 0.12, "2": 0.06},
	}, admin)
	require.Equal(t, http.StatusOK, createAgentRec.Code)
	assert.Contains(t, createAgentRec.Body.String(), `"success":true`)

	// Admin binds B -> A and C -> B; rejects cycle A -> C.
	rebindB := doAffiliateJSONRequest(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/admin/users/%d/inviter", userB.Id), map[string]any{"inviter_id": agentA.Id}, admin)
	assert.Contains(t, rebindB.Body.String(), `"success":true`)
	rebindC := doAffiliateJSONRequest(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/admin/users/%d/inviter", userC.Id), map[string]any{"inviter_id": userB.Id}, admin)
	assert.Contains(t, rebindC.Body.String(), `"success":true`)
	cycleRec := doAffiliateJSONRequest(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/admin/users/%d/inviter", agentA.Id), map[string]any{"inviter_id": userC.Id}, admin)
	assert.Contains(t, cycleRec.Body.String(), `"success":false`)

	// Self endpoints: overview, codes CRUD, team, subtree authz, promote L1 vs reject L2.
	ovRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/overview", nil, agentA)
	assert.Contains(t, ovRec.Body.String(), `"is_agent":true`)

	codeRec := doAffiliateJSONRequest(t, r, http.MethodPost, "/api/affiliate/codes", map[string]any{
		"code":      "CAMPAIGN-1",
		"code_type": model.InviteCodeTypeUser,
		"label":     "Spring",
		"max_uses":  10,
	}, agentA)
	var codeResp struct {
		Success bool                  `json:"success"`
		Data    service.InviteCodeDTO `json:"data"`
	}
	require.NoError(t, common.Unmarshal(codeRec.Body.Bytes(), &codeResp))
	require.True(t, codeResp.Success)
	assert.Equal(t, "CAMPAIGN-1", codeResp.Data.Code)

	listCodesRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/codes?p=1&page_size=10", nil, agentA)
	assert.Contains(t, listCodesRec.Body.String(), `"CAMPAIGN-1"`)

	updCodeRec := doAffiliateJSONRequest(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/codes/%d", codeResp.Data.Id), map[string]any{"label": "Summer"}, agentA)
	assert.Contains(t, updCodeRec.Body.String(), `"Summer"`)

	// Outsider cannot inspect agentA's subtree (HTTP 403).
	outTreeRec := doAffiliateJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/affiliate/team/tree?parent_id=%d", userB.Id), nil, outsider)
	assert.Equal(t, http.StatusForbidden, outTreeRec.Code)

	// AgentA can inspect userB's subtree and sees userC at depth 2.
	okTreeRec := doAffiliateJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/affiliate/team/tree?parent_id=%d", userB.Id), nil, agentA)
	require.Equal(t, http.StatusOK, okTreeRec.Code)
	assert.Contains(t, okTreeRec.Body.String(), `"aff_c"`)

	// AgentA cannot promote L2 userC (HTTP 403), can promote L1 userB.
	promL2Rec := doAffiliateJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/sub-agents/%d/promote", userC.Id), map[string]any{}, agentA)
	assert.Equal(t, http.StatusForbidden, promL2Rec.Code)

	promL1Rec := doAffiliateJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/sub-agents/%d/promote", userB.Id), map[string]any{
		"commission_rates":     map[string]float64{"1": 0.08},
		"can_create_sub_agent": true,
	}, agentA)
	require.Equal(t, http.StatusOK, promL1Rec.Code)
	assert.Contains(t, promL1Rec.Body.String(), `"tier":2`)

	// Settle a top-up commission, verify self/admin ledger and admin reversal.
	operation_setting.GetAffiliateSetting().TopupCommissionEnabled = true
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:CTRL-1",
			SourceUserId: userC.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "CTRL-1",
			BaseQuota:    100000,
		})
		return err
	}))

	selfCommRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/commissions", nil, agentA)
	var commList struct {
		Success bool                                  `json:"success"`
		Data    service.AffiliateCommissionListResult `json:"data"`
	}
	require.NoError(t, common.Unmarshal(selfCommRec.Body.Bytes(), &commList))
	require.True(t, commList.Success)
	require.Len(t, commList.Data.Items, 1)
	assert.Equal(t, int64(6000), commList.Data.Items[0].CommissionQuota)

	// Admin lineage, overview, code revoke, and commission reversal.
	lineageRec := doAffiliateJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/affiliate/admin/users/%d/lineage", userC.Id), nil, admin)
	assert.Contains(t, lineageRec.Body.String(), `"aff_a"`)

	adminCodesRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/admin/codes", nil, admin)
	assert.Contains(t, adminCodesRec.Body.String(), `"CAMPAIGN-1"`)

	revokeRec := doAffiliateJSONRequest(t, r, http.MethodPut, fmt.Sprintf("/api/affiliate/admin/codes/%d/revoke", codeResp.Data.Id), nil, admin)
	assert.Contains(t, revokeRec.Body.String(), `"success":true`)

	revCommRec := doAffiliateJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/affiliate/admin/commissions/%d/reverse", commList.Data.Items[0].Id), map[string]any{
		"reason": "refund",
	}, admin)
	assert.Contains(t, revCommRec.Body.String(), `"deducted_aff_quota":6000`)

	adminOvRec := doAffiliateJSONRequest(t, r, http.MethodGet, "/api/affiliate/admin/overview", nil, admin)
	assert.Contains(t, adminOvRec.Body.String(), `"total_agents":2`)

	// Verify PAT scope rules are registered for all affiliate routes.
	for _, routeKey := range []string{
		"GET /api/invite/validate",
		"GET /api/affiliate/overview",
		"POST /api/affiliate/codes",
		"GET /api/affiliate/admin/overview",
		"POST /api/affiliate/admin/agents",
		"POST /api/affiliate/admin/commissions/:id/reverse",
	} {
		_, ok := middleware.AccessTokenRouteRule(routeKey)
		assert.True(t, ok, "route %s must have PAT rule", routeKey)
	}
}

func TestChunkedRequestBodiesDecodedForPromoteAndReverse(t *testing.T) {
	db := setupAffiliateControllerTestEnv(t)
	r := newAffiliateTestRouter()

	admin := createCtrlTestUser(t, db, "chk_admin", common.RoleAdminUser, "chk-admin")
	agentA := createCtrlTestUser(t, db, "chk_a", common.RoleCommonUser, "chk-a")
	userB := createCtrlTestUser(t, db, "chk_b", common.RoleCommonUser, "chk-b")
	userC := createCtrlTestUser(t, db, "chk_c", common.RoleCommonUser, "chk-c")

	_, err := service.AdminCreateAgent(service.AdminCreateAgentRequest{
		UserId:            agentA.Id,
		Tier:              1,
		CanCreateSubAgent: true,
		CommissionRates:   map[int]float64{1: 0.12, 2: 0.06},
	})
	require.NoError(t, err)
	require.NoError(t, service.AdminRebindUserInviter(userB.Id, agentA.Id))
	require.NoError(t, service.AdminRebindUserInviter(userC.Id, agentA.Id))

	doChunkedPost := func(path string, rawJSON string, actor *model.User) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewBufferString(rawJSON))
		req.ContentLength = -1 // Simulates HTTP/1.1 chunked or HTTP/2 streaming body
		req.Header.Set("Content-Type", "application/json")
		if actor != nil {
			req.Header.Set("X-Test-User-Id", fmt.Sprintf("%d", actor.Id))
			req.Header.Set("X-Test-User-Role", fmt.Sprintf("%d", actor.Role))
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	// 1. PromoteDirectSubAgent with ContentLength=-1 must decode commission_rates, can_create_sub_agent, and remark.
	promoteRec := doChunkedPost(
		fmt.Sprintf("/api/affiliate/sub-agents/%d/promote", userB.Id),
		`{"commission_rates":{"1":0.07},"can_create_sub_agent":true,"remark":"chunked-promote"}`,
		agentA,
	)
	require.Equal(t, http.StatusOK, promoteRec.Code)
	assert.Contains(t, promoteRec.Body.String(), `"success":true`)
	bProfile, err := model.GetAgentProfileByUserId(userB.Id)
	require.NoError(t, err)
	require.NotNil(t, bProfile)
	assert.True(t, bProfile.CanCreateSubAgent)
	assert.Equal(t, "chunked-promote", bProfile.Remark)
	assert.InDelta(t, 0.07, model.EffectiveFixedDepthRate(bProfile, 1, operation_setting.SnapshotAffiliateSetting()), 1e-9)

	// Empty body with ContentLength=-1 (io.EOF) must still succeed cleanly.
	promoteEmptyRec := doChunkedPost(fmt.Sprintf("/api/affiliate/sub-agents/%d/promote", userC.Id), "", agentA)
	require.Equal(t, http.StatusOK, promoteEmptyRec.Code)
	assert.Contains(t, promoteEmptyRec.Body.String(), `"success":true`)

	// 2. AdminReverseAffiliateCommission with ContentLength=-1 must decode reason and deduct_wallet_on_shortfall.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", agentA.Id).Updates(map[string]any{
		"quota":       5000,
		"aff_quota":   1000,
		"aff_history": 4000,
	}).Error)
	now := common.GetTimestamp()
	comm := model.AffiliateCommission{
		EventKey:          "chunked-rev:1",
		BeneficiaryUserId: agentA.Id,
		SourceUserId:      userB.Id,
		SourceType:        model.AffiliateSourceTopup,
		SourceRef:         "chk-1",
		Level:             1,
		BaseQuota:         40000,
		Rate:              0.10,
		CommissionQuota:   4000,
		Status:            model.AffiliateCommissionStatusSettled,
		CreatedAt:         now,
		SettledAt:         now,
	}
	require.NoError(t, db.Create(&comm).Error)

	revRec := doChunkedPost(
		fmt.Sprintf("/api/affiliate/admin/commissions/%d/reverse", comm.Id),
		`{"reason":"chunked-clawback","deduct_wallet_on_shortfall":true}`,
		admin,
	)
	require.Equal(t, http.StatusOK, revRec.Code)
	assert.Contains(t, revRec.Body.String(), `"deducted_aff_quota":1000`)
	assert.Contains(t, revRec.Body.String(), `"deducted_wallet_quota":3000`)

	var commAfter model.AffiliateCommission
	require.NoError(t, db.First(&commAfter, comm.Id).Error)
	assert.Contains(t, commAfter.Remark, "chunked-clawback")
}
