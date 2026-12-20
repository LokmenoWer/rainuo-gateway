package controller

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupControllerV2TestDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	confirmPaymentComplianceForTest(t)

	prevDB, prevLogDB := model.DB, model.LOG_DB
	prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
	prevRedis, prevMem := common.RedisEnabled, common.MemoryCacheEnabled
	prevOpts := common.OptionMap
	prevGroupRatio := ratio_setting.GroupRatio2JSONString()
	prevGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	prevUsable := setting.UserUsableGroups2JSONString()
	prevAuto := setting.AutoGroups2JsonString()
	prevTopup := common.TopupGroupRatio2JSONString()
	prevRateLimit := setting.ModelRequestRateLimitGroup2JSONString()
	prevSpecial := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.ReadAll()
	prevAutoEnabled := setting.GetAutoEnabledForAll()
	prevDefaultUseAuto := setting.GetDefaultUseAutoGroup()
	prevMaxTokenAuto := setting.GetMaxTokenAutoGroups()

	ratio_setting.ReplaceGroupRatios(map[string]float64{"default": 1})
	ratio_setting.ReplaceGroupGroupRatios(map[string]map[string]float64{})
	ratio_setting.ReplaceGroupSpecialUsableGroup(map[string]map[string]string{})
	setting.ReplaceUserUsableGroups(map[string]string{"default": "Default"})
	setting.ReplaceAutoGroups(nil)
	common.ReplaceTopupGroupRatio(map[string]float64{})
	setting.ReplaceModelRequestRateLimitGroup(map[string][2]int{})

	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)

	require.NoError(t, db.AutoMigrate(
		&model.Option{},
		&model.SystemTask{},
		&model.User{},
		&model.Token{},
		&model.Channel{},
		&model.Ability{},
		&model.GroupProfile{},
		&model.AccessControlMeta{},
		&model.RouteGroup{},
		&model.UserGroup{},
		&model.UserRouteGrant{},
		&model.SubscriptionPlan{},
		&model.SubscriptionOrder{},
		&model.UserSubscription{},
		&model.UserSubscriptionWindow{},
		&model.SubscriptionPreConsumeRecord{},
		&model.InviteCode{},
		&model.AgentProfile{},
	))

	model.DB = db
	model.LOG_DB = db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	common.OptionMap = map[string]string{}
	require.NoError(t, model.PurgeSubscriptionPlanCache())
	require.NoError(t, model.MigrateAccessAndSubscriptionV2(db))
	require.NoError(t, model.RefreshAccessControlCache())

	t.Cleanup(func() {
		_ = sqlDB.Close()
		model.DB, model.LOG_DB = prevDB, prevLogDB
		common.SetDatabaseTypes(prevMain, prevLog)
		common.RedisEnabled, common.MemoryCacheEnabled = prevRedis, prevMem
		common.OptionMap = prevOpts
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevGroupRatio)
		_ = ratio_setting.UpdateGroupGroupRatioByJSONString(prevGroupGroupRatio)
		_ = setting.UpdateUserUsableGroupsByJSONString(prevUsable)
		_ = setting.UpdateAutoGroupsByJsonString(prevAuto)
		_ = common.UpdateTopupGroupRatioByJSONString(prevTopup)
		_ = setting.UpdateModelRequestRateLimitGroupByJSONString(prevRateLimit)
		ratio_setting.ReplaceGroupSpecialUsableGroup(prevSpecial)
		setting.SetAutoEnabledForAll(prevAutoEnabled)
		setting.SetDefaultUseAutoGroup(prevDefaultUseAuto)
		_ = setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", prevMaxTokenAuto))
		_ = model.PurgeSubscriptionPlanCache()
		_ = model.RefreshAccessControlCache()
	})

	return db
}

func callJSONHandler(t *testing.T, handler gin.HandlerFunc, method, path string, body any, actorID int, role int, userGroup string, params ...gin.Param) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		buf.Write(raw)
	}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(method, path, &buf)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", actorID)
	c.Set("role", role)
	c.Set("group", userGroup)
	if len(params) > 0 {
		c.Params = params
	}
	handler(c)
	return rec
}

func TestRouteAndUserGroupControllersV2(t *testing.T) {
	db := setupControllerV2TestDB(t)

	root := &model.User{Id: 8001, Username: "ctrl-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "cr1"}
	admin := &model.User{Id: 8002, Username: "ctrl-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "ca1"}
	user := &model.User{Id: 8003, Username: "ctrl-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "cu1"}
	for _, u := range []*model.User{root, admin, user} {
		require.NoError(t, db.Create(u).Error)
	}
	tok := &model.Token{Id: 8010, UserId: user.Id, Name: "pinned-codex", Key: "tok-ctrl-codex", Group: "codex-pool", RemainQuota: 1000}
	require.NoError(t, db.Create(tok).Error)

	// 1. Create private RouteGroup & public 0x RouteGroup
	rec := callJSONHandler(t, CreateRouteGroup, http.MethodPost, "/api/route_group/", map[string]any{
		"id":           "codex-pool",
		"display_name": "Codex Private",
		"base_ratio":   2.5,
		"visibility":   model.RouteGroupVisibilityPrivate,
		"auto_enabled": true,
	}, root.Id, root.Role, root.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	rec = callJSONHandler(t, CreateRouteGroup, http.MethodPost, "/api/route_group/", map[string]any{
		"id":           "free-pool",
		"display_name": "Free 0x",
		"base_ratio":   0,
		"visibility":   model.RouteGroupVisibilityPublic,
		"auto_enabled": true,
	}, root.Id, root.Role, root.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	// 2. GetRouteGroups returns both new route groups and auto settings
	rec = callJSONHandler(t, GetRouteGroups, http.MethodGet, "/api/route_group/", nil, admin.Id, admin.Role, admin.Group)
	require.Equal(t, http.StatusOK, rec.Code)
	var rgResp struct {
		Success bool `json:"success"`
		Data    struct {
			RouteGroups []routeGroupSummaryDTO `json:"route_groups"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rgResp))
	assert.True(t, rgResp.Success)
	assert.GreaterOrEqual(t, len(rgResp.Data.RouteGroups), 3)

	// 3. Deleting referenced route group returns 409 Conflict with reference counts
	rec = callJSONHandler(t, DeleteRouteGroup, http.MethodDelete, "/api/route_group/codex-pool", nil, root.Id, root.Role, root.Group, gin.Param{Key: "id", Value: "codex-pool"})
	require.Equal(t, http.StatusConflict, rec.Code)

	// 4. Direct grant upsert + revoke
	expires := model.GetDBTimestamp() + 3600
	rec = callJSONHandler(t, UpsertRouteGroupGrant, http.MethodPut, "/api/route_group/codex-pool/grants/8003", map[string]any{
		"expires_at": expires,
		"note":       "beta grant",
	}, root.Id, root.Role, root.Group, gin.Param{Key: "id", Value: "codex-pool"}, gin.Param{Key: "user_id", Value: "8003"})
	require.Equal(t, http.StatusOK, rec.Code)

	// 5. Create UserGroup with 0x override & whitelist policy
	rec = callJSONHandler(t, CreateUserGroup, http.MethodPost, "/api/user_group/", map[string]any{
		"id":                     "pro-tier",
		"display_name":           "Pro Tier",
		"default_route_group_id": "free-pool",
		"route_policy":           model.UserGroupPolicyPublicPlusExtra,
		"allowed_route_groups":   []string{},
		"route_ratio_overrides":  map[string]float64{"free-pool": 0, "codex-pool": 1.5},
		"topup_ratio":            0.9,
		"allow_auto_route":       true,
	}, root.Id, root.Role, root.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	// 6. Transfer user via preview + commit
	rec = callJSONHandler(t, TransferUserGroupMembers, http.MethodPost, "/api/user_group/transfer", map[string]any{
		"user_ids":             []int{user.Id},
		"target_user_group_id": "pro-tier",
	}, admin.Id, admin.Role, admin.Group)
	require.Equal(t, http.StatusOK, rec.Code)
	var transferResp struct {
		Success bool                           `json:"success"`
		Data    model.UserGroupTransferPreview `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &transferResp))
	require.NotEmpty(t, transferResp.Data.Version)

	rec = callJSONHandler(t, TransferUserGroupMembers, http.MethodPost, "/api/user_group/transfer", map[string]any{
		"user_ids":             []int{user.Id},
		"target_user_group_id": "pro-tier",
		"version":              transferResp.Data.Version,
	}, admin.Id, admin.Role, admin.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	// 7. GetSelfEntitlement reflects transferred tier, 0x free-pool, direct grant with 1.5 override
	rec = callJSONHandler(t, GetSelfEntitlement, http.MethodGet, "/api/user/self/entitlement", nil, user.Id, user.Role, "pro-tier")
	require.Equal(t, http.StatusOK, rec.Code)
	var entResp struct {
		Success bool `json:"success"`
		Data    struct {
			UserGroupID         string  `json:"user_group_id"`
			DefaultRouteGroupID string  `json:"default_route_group_id"`
			TopupRatio          float64 `json:"topup_ratio"`
			Routes              map[string]struct {
				EffectiveRatio float64  `json:"effective_ratio"`
				Sources        []string `json:"sources"`
				GrantExpiresAt int64    `json:"grant_expires_at"`
			} `json:"routes"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entResp))
	assert.True(t, entResp.Success)
	assert.Equal(t, "pro-tier", entResp.Data.UserGroupID)
	assert.Equal(t, "free-pool", entResp.Data.DefaultRouteGroupID)
	assert.Equal(t, 0.9, entResp.Data.TopupRatio)
	assert.Equal(t, 0.0, entResp.Data.Routes["free-pool"].EffectiveRatio)
	assert.Equal(t, 1.5, entResp.Data.Routes["codex-pool"].EffectiveRatio)
	assert.Equal(t, expires, entResp.Data.Routes["codex-pool"].GrantExpiresAt)
}

func TestSubscriptionV2CheckoutAndAdminControllers(t *testing.T) {
	db := setupControllerV2TestDB(t)

	root := &model.User{Id: 8101, Username: "sub-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "sr1"}
	user := &model.User{Id: 8102, Username: "sub-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: int(500 * common.QuotaPerUnit), AffCode: "su1"}
	for _, u := range []*model.User{root, user} {
		require.NoError(t, db.Create(u).Error)
	}
	_, err := model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID:          "codex",
		DisplayName: "Codex",
		BaseRatio:   1,
		Visibility:  model.RouteGroupVisibilityPrivate,
	})
	require.NoError(t, err)

	// 1. Admin creates v2 plan with multi-window quotas + route_groups scope
	rec := callJSONHandler(t, AdminCreateSubscriptionPlan, http.MethodPost, "/api/subscription/admin/plans", map[string]any{
		"plan": map[string]any{
			"title":               "Codex Pro",
			"price_amount":        20,
			"duration_unit":       model.SubscriptionDurationMonth,
			"duration_value":      1,
			"total_amount":        int64(100 * common.QuotaPerUnit),
			"plan_group_key":      "codex",
			"tier_level":          1,
			"scope_type":          model.SubscriptionScopeRouteGroups,
			"route_groups":        []string{"codex"},
			"allowed_models":      []string{"gpt-5-codex"},
			"renewal_mode":        model.SubscriptionRenewalExtend,
			"exhausted_policy":    model.SubscriptionExhaustedBlock,
			"max_active_per_user": 1,
			"enabled":             true,
			"quota_windows": []model.QuotaWindowSpec{
				{
					Key:             "5h",
					Label:           "5h Rolling",
					WindowType:      model.SubscriptionWindowRolling5h,
					ResetMode:       model.SubscriptionWindowResetFromFirstUse,
					DurationSeconds: 5 * 3600,
					QuotaLimit:      int64(20 * common.QuotaPerUnit),
				},
			},
		},
	}, root.Id, root.Role, root.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	var planCreateResp struct {
		Success bool                   `json:"success"`
		Data    model.SubscriptionPlan `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &planCreateResp))
	plan := planCreateResp.Data
	require.NotZero(t, plan.Id)

	// 2. Preview & purchase via balance v2 endpoint (does NOT change user.Group)
	rec = callJSONHandler(t, SubscriptionCheckoutPreview, http.MethodPost, "/api/subscription/checkout/preview", map[string]any{
		"plan_id": plan.Id,
	}, user.Id, user.Role, user.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	rec = callJSONHandler(t, SubscriptionCheckoutBalance, http.MethodPost, "/api/subscription/checkout/balance", map[string]any{
		"plan_id": plan.Id,
	}, user.Id, user.Role, user.Group)
	require.Equal(t, http.StatusOK, rec.Code)

	var reloadedUser model.User
	require.NoError(t, db.First(&reloadedUser, user.Id).Error)
	assert.Equal(t, "default", reloadedUser.Group)

	// 3. Admin lists all user subscriptions, extends duration, and resets windows
	rec = callJSONHandler(t, AdminListAllUserSubscriptions, http.MethodGet, "/api/subscription/admin/user_subscriptions?keyword=sub-user", nil, root.Id, root.Role, root.Group)
	require.Equal(t, http.StatusOK, rec.Code)
	var listResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []model.AdminUserSubscriptionItem `json:"items"`
			Total int64                             `json:"total"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &listResp))
	require.EqualValues(t, 1, listResp.Data.Total)
	sub := listResp.Data.Items[0]
	require.Len(t, sub.Subscription.Windows, 1)

	subIDStr := fmt.Sprintf("%d", sub.Subscription.Id)
	rec = callJSONHandler(t, AdminExtendUserSubscription, http.MethodPost, "/api/subscription/admin/user_subscriptions/"+subIDStr+"/extend", map[string]any{
		"duration_unit":  model.SubscriptionDurationDay,
		"duration_value": 7,
	}, root.Id, root.Role, root.Group, gin.Param{Key: "id", Value: subIDStr})
	require.Equal(t, http.StatusOK, rec.Code)

	rec = callJSONHandler(t, AdminResetUserSubscriptionWindows, http.MethodPost, "/api/subscription/admin/user_subscriptions/"+subIDStr+"/reset_windows", map[string]any{
		"window_keys": []string{"5h"},
	}, root.Id, root.Role, root.Group, gin.Param{Key: "id", Value: subIDStr})
	require.Equal(t, http.StatusOK, rec.Code)
}

func TestAdminRouteGroupSubscriptionManagement(t *testing.T) {
	db := setupControllerV2TestDB(t)
	// Initialize dialect-specific column names used by API key auth and cancellation.
	t.Setenv("LOG_SQL_DSN", "")
	master := common.IsMasterNode
	common.IsMasterNode = false
	err := model.InitLogDB()
	common.IsMasterNode = master
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.UserSession{}, &model.AuditLog{}))
	root := model.User{Id: 8301, Username: "root", Role: common.RoleRootUser, Group: "default", AffCode: "sub-root"}
	admin := model.User{Id: 8302, Username: "admin", Role: common.RoleAdminUser, Group: "default", AffCode: "sub-admin"}
	alice := model.User{Id: 8303, Username: "alice", Email: "alice@example.test", Group: "default", AffCode: "sub-alice"}
	bob := model.User{Id: 8304, Username: "bob", Email: "bob@example.test", Group: "default", AffCode: "sub-bob"}
	for _, user := range []*model.User{&root, &admin, &alice, &bob} {
		user.Status = common.UserStatusEnabled
		user.AuthVersion = 1
		require.NoError(t, db.Create(user).Error)
	}
	for _, id := range []string{"codex", "codex-pro", "legacy"} {
		_, err := model.CreateRouteGroup(root.Id, model.RouteGroup{
			ID: id, DisplayName: id, BaseRatio: 1, Visibility: model.RouteGroupVisibilityPrivate,
		})
		require.NoError(t, err)
	}

	require.NoError(t, db.Create(&model.SubscriptionPlan{Id: 1, Title: "Codex subscription"}).Error)
	now := model.GetDBTimestamp()
	for _, sub := range []model.UserSubscription{
		{Id: 1, UserId: alice.Id, ScopeType: "route_groups", RouteGroups: []string{"codex", "codex-pro"}, EndTime: now + 3600},
		{Id: 2, UserId: bob.Id, UpgradeGroup: "codex", EndTime: now + 3600},
		{Id: 3, UserId: bob.Id, ScopeType: "route_groups", RouteGroups: []string{"codex"}, EndTime: now + 3600},
		{Id: 4, UserId: bob.Id, ScopeType: "route_groups", RouteGroups: []string{"codex-pro"}, EndTime: now + 3600},
		{Id: 5, UserId: bob.Id, ScopeType: "all", RouteGroups: []string{"codex"}, EndTime: now + 3600},
		{Id: 6, UserId: bob.Id, ScopeType: "route_groups", RouteGroups: []string{"codex"}, EndTime: now - 1},
		// The migration preserved the old upgrade group while defaulting billing scope to all.
		{Id: 7, UserId: bob.Id, ScopeType: "all", RouteGroups: []string{"legacy"}, UpgradeGroup: "legacy", EndTime: now + 3600},
	} {
		sub.PlanId = 1
		sub.Status = "active"
		sub.StartTime = now - 3600
		require.NoError(t, db.Create(&sub).Error)
	}
	// Simulate an older snapshot with no serialized scope or route list.
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("id = ?", 2).
		Updates(map[string]any{"scope_type": "", "route_groups_json": ""}).Error)

	adminSession, err := service.CreateLoginSession(admin.Id, "password", "127.0.0.1", "test")
	require.NoError(t, err)
	userSession, err := service.CreateLoginSession(alice.Id, "password", "127.0.0.1", "test")
	require.NoError(t, err)
	const listPath = "/api/subscription/admin/user_subscriptions"
	const routeGroupPath = "/api/route_group/"
	engine := gin.New()
	engine.GET(listPath, middleware.AdminAuth(), AdminListAllUserSubscriptions)
	engine.POST(listPath+"/:id/invalidate", middleware.AdminAuth(), AdminInvalidateUserSubscription)
	engine.GET(routeGroupPath, middleware.AdminAuth(), GetRouteGroups)
	engine.POST("/v1/chat/completions", middleware.TokenAuth(), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	request := func(method, path, bearer string, userID int) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer "+bearer)
		if userID > 0 {
			req.Header.Set("New-Api-User", strconv.Itoa(userID))
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}
	assert.Equal(t, http.StatusForbidden, request(http.MethodGet, listPath+"?route_group_id=codex", userSession.AccessToken, alice.Id).Code)

	listIDs := func(query string, total int64, wantIDs ...int) {
		t.Helper()
		rec := request(http.MethodGet, listPath+query, adminSession.AccessToken, admin.Id)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var resp struct {
			Success bool `json:"success"`
			Data    struct {
				Items []model.AdminUserSubscriptionItem `json:"items"`
				Total int64                             `json:"total"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success, rec.Body.String())
		assert.Equal(t, total, resp.Data.Total)
		var ids []int
		for _, item := range resp.Data.Items {
			assert.NotEmpty(t, item.Username)
			ids = append(ids, item.Subscription.Id)
		}
		assert.Equal(t, wantIDs, ids)
	}
	assertRouteCount := func(groupID string, want int64) {
		t.Helper()
		rec := request(http.MethodGet, routeGroupPath, adminSession.AccessToken, admin.Id)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var resp struct {
			Success bool `json:"success"`
			Data    struct {
				Groups []routeGroupSummaryDTO `json:"route_groups"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success, rec.Body.String())
		for _, route := range resp.Data.Groups {
			if route.ID == groupID {
				assert.Equal(t, want, route.SubscriptionCount)
				return
			}
		}
		t.Fatalf("%s route group missing", groupID)
	}

	const activeCodex = "?status=active&route_group_id=codex"
	listIDs(activeCodex+"&page_size=2", 3, 3, 2)
	listIDs(activeCodex+"&page_size=2&p=2", 3, 1)
	listIDs(activeCodex+"&keyword=bob%40example.test", 2, 3, 2)
	listIDs(activeCodex+"&keyword=alice", 1, 1)
	listIDs("?status=active", 6, 7, 5, 4, 3, 2, 1)
	listIDs("?status=active&route_group_id=legacy", 1, 7)
	assertRouteCount("legacy", 1)
	listIDs("?status=expired&route_group_id=codex", 1, 6)
	assertRouteCount("codex", 3)

	for _, user := range []*model.User{&alice, &bob} {
		require.NoError(t, db.Create(&model.Token{
			UserId: user.Id, Key: "routekey" + user.Username, Name: "codex", Group: "codex",
			ExpiredTime: -1, UnlimitedQuota: true, Status: common.TokenStatusEnabled,
		}).Error)
	}
	assertAPIKeyStatus := func(user model.User, want int) {
		t.Helper()
		rec := request(http.MethodPost, "/v1/chat/completions", "sk-routekey"+user.Username, 0)
		assert.Equal(t, want, rec.Code, rec.Body.String())
	}
	invalidate := func(id int) {
		t.Helper()
		rec := request(http.MethodPost, fmt.Sprintf("%s/%d/invalidate", listPath, id), adminSession.AccessToken, admin.Id)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Contains(t, rec.Body.String(), `"success":true`)
	}
	assertAPIKeyStatus(alice, http.StatusOK)
	invalidate(1)
	assertAPIKeyStatus(alice, http.StatusForbidden)
	invalidate(3)
	assertAPIKeyStatus(bob, http.StatusOK) // The legacy snapshot still grants codex.
	listIDs(activeCodex, 1, 2)
	assertRouteCount("codex", 1)

	// Direct access remains available after the final granting subscription ends.
	require.NoError(t, model.UpsertUserRouteGrant(root.Id, bob.Id, "codex", 0, ""))
	invalidate(2)
	assertAPIKeyStatus(bob, http.StatusOK)
	listIDs(activeCodex, 0)
	assertRouteCount("codex", 0)
}

func TestNormalizeAndValidatePlanInputScopeCompatibility(t *testing.T) {
	universal := model.SubscriptionPlan{
		ScopeType:      model.SubscriptionScopeAll,
		UpgradeGroup:   "free",
		DowngradeGroup: "default",
		RouteGroups:    []string{"free"},
	}
	require.NoError(t, normalizeAndValidatePlanInput(&universal))
	assert.Empty(t, universal.UpgradeGroup)
	assert.Empty(t, universal.DowngradeGroup)
	assert.Empty(t, universal.RouteGroups)
	assert.JSONEq(t, "[]", universal.RouteGroupsJSON)

	legacy := model.SubscriptionPlan{UpgradeGroup: "free"}
	require.NoError(t, normalizeAndValidatePlanInput(&legacy))
	assert.Equal(t, model.SubscriptionScopeRouteGroups, legacy.ScopeType)
	assert.JSONEq(t, `["free"]`, legacy.RouteGroupsJSON)
}
