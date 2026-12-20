package service

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupServiceV2Test(t *testing.T) {
	t.Helper()
	truncate(t)

	prevGroupRatio := ratio_setting.GroupRatio2JSONString()
	prevGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	prevUsable := setting.UserUsableGroups2JSONString()
	prevAuto := setting.AutoGroups2JsonString()
	prevTopup := common.TopupGroupRatio2JSONString()
	prevRateLimit := setting.ModelRequestRateLimitGroup2JSONString()
	prevSpecial := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.ReadAll()
	prevAutoEnabled := setting.GetAutoEnabledForAll()

	ratio_setting.ReplaceGroupRatios(map[string]float64{"default": 1})
	ratio_setting.ReplaceGroupGroupRatios(map[string]map[string]float64{})
	ratio_setting.ReplaceGroupSpecialUsableGroup(map[string]map[string]string{})
	setting.ReplaceUserUsableGroups(map[string]string{"default": "Default group"})
	setting.ReplaceAutoGroups(nil)
	common.ReplaceTopupGroupRatio(map[string]float64{})
	setting.ReplaceModelRequestRateLimitGroup(map[string][2]int{})

	require.NoError(t, model.DB.AutoMigrate(
		&model.Option{},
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
	))
	for _, table := range []string{"group_profiles", "route_groups", "user_groups", "user_route_grants", "access_control_meta"} {
		model.DB.Exec("DELETE FROM " + table)
	}
	require.NoError(t, model.PurgeSubscriptionPlanCache())
	require.NoError(t, model.MigrateAccessAndSubscriptionV2(model.DB))
	require.NoError(t, model.RefreshAccessControlCache())
	t.Cleanup(func() {
		for _, table := range []string{
			"subscription_pre_consume_records",
			"user_subscription_windows",
			"user_subscriptions",
			"subscription_orders",
			"subscription_plans",
			"user_route_grants",
			"user_groups",
			"route_groups",
			"group_profiles",
			"access_control_meta",
			"abilities",
			"channels",
			"tokens",
			"users",
			"options",
		} {
			model.DB.Exec("DELETE FROM " + table)
		}
		_ = model.PurgeSubscriptionPlanCache()
		_ = model.RefreshAccessControlCache()
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevGroupRatio)
		_ = ratio_setting.UpdateGroupGroupRatioByJSONString(prevGroupGroupRatio)
		_ = setting.UpdateUserUsableGroupsByJSONString(prevUsable)
		_ = setting.UpdateAutoGroupsByJsonString(prevAuto)
		_ = common.UpdateTopupGroupRatioByJSONString(prevTopup)
		_ = setting.UpdateModelRequestRateLimitGroupByJSONString(prevRateLimit)
		ratio_setting.ReplaceGroupSpecialUsableGroup(prevSpecial)
		setting.SetAutoEnabledForAll(prevAutoEnabled)
	})
}

func makeV2ServiceCtx(userID int, role int, userGroup string) *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("id", userID)
	ctx.Set("role", role)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, userGroup)
	return ctx
}

func TestEntitlementV2ResolutionAndRatios(t *testing.T) {
	setupServiceV2Test(t)

	root := &model.User{Id: 7101, Username: "v2-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "v2r1"}
	userA := &model.User{Id: 7102, Username: "v2-user-a", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "v2u1"}
	userB := &model.User{Id: 7103, Username: "v2-user-b", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "wl", AffCode: "v2u2"}
	for _, u := range []*model.User{root, userA, userB} {
		require.NoError(t, model.DB.Create(u).Error)
	}

	_, err := model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID:          "free-route",
		DisplayName: "Free Pool",
		BaseRatio:   0,
		Visibility:  model.RouteGroupVisibilityPublic,
		AutoEnabled: true,
	})
	require.NoError(t, err)
	_, err = model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID:          "codex",
		DisplayName: "Codex Private",
		BaseRatio:   2.5,
		Visibility:  model.RouteGroupVisibilityPrivate,
		AutoEnabled: false,
	})
	require.NoError(t, err)
	_, err = model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID:          "claude",
		DisplayName: "Claude Private",
		BaseRatio:   3.0,
		Visibility:  model.RouteGroupVisibilityPrivate,
		AutoEnabled: false,
	})
	require.NoError(t, err)

	_, err = model.CreateUserGroup(root.Id, model.UserGroup{
		ID:                  "wl",
		DisplayName:         "Whitelist Tier",
		DefaultRouteGroupID: "free-route",
		RoutePolicy:         model.UserGroupPolicyWhitelistOnly,
		AllowedRouteGroups:  []string{"free-route", "claude"},
		RouteRatioOverrides: map[string]float64{"claude": 1.25, "free-route": 0},
		TopupRatio:          0.8,
		AllowAutoRoute:      false,
	})
	require.NoError(t, err)

	// Preserves 0x ratio and overrides cleanly.
	ratio, ok := EffectiveGroupRatio("wl", "free-route")
	require.True(t, ok)
	assert.Equal(t, 0.0, ratio)
	ratio, ok = EffectiveGroupRatio("wl", "claude")
	require.True(t, ok)
	assert.Equal(t, 1.25, ratio)
	ratio, ok = EffectiveGroupRatio("default", "codex")
	require.True(t, ok)
	assert.Equal(t, 2.5, ratio)

	// Whitelist user gets default + allowed private route, NOT public default pool unless listed, NOT codex.
	entB, err := ResolveUserEntitlement(userB.Id, userB.Role, "wl")
	require.NoError(t, err)
	assert.True(t, entB.Allows("free-route"))
	assert.True(t, entB.Allows("claude"))
	assert.False(t, entB.Allows("default"))
	assert.False(t, entB.Allows("codex"))
	assert.False(t, entB.Allows("auto"))

	// Universal subscription ("all") does NOT unlock private codex route.
	now := model.GetDBTimestamp()
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:          7201,
		UserId:      userA.Id,
		PlanId:      1,
		ScopeType:   model.SubscriptionScopeAll,
		AmountTotal: 1000,
		Status:      "active",
		StartTime:   now - 60,
		EndTime:     now + 3600,
	}).Error)
	entA, err := ResolveUserEntitlement(userA.Id, userA.Role, "default")
	require.NoError(t, err)
	assert.True(t, entA.Allows("default"))
	assert.True(t, entA.Allows("free-route"))
	assert.False(t, entA.Allows("codex"))

	// Expired grant does not unlock; active grant unlocks private codex.
	require.NoError(t, model.DB.Create(&model.UserRouteGrant{
		UserID:       userA.Id,
		RouteGroupID: "codex",
		ExpiresAt:    now - 10,
	}).Error)
	entA, err = ResolveUserEntitlement(userA.Id, userA.Role, "default")
	require.NoError(t, err)
	assert.False(t, entA.Allows("codex"))

	require.NoError(t, model.UpsertUserRouteGrant(root.Id, userA.Id, "codex", now+3600, "vip trial"))
	entA, err = ResolveUserEntitlement(userA.Id, userA.Role, "default")
	require.NoError(t, err)
	assert.True(t, entA.Allows("codex"))
	assert.Equal(t, now+3600, entA.Routes["codex"].GrantExpiresAt)

	// Subscription scoped to route_groups grants private claude route too.
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:          7202,
		UserId:      userA.Id,
		PlanId:      2,
		ScopeType:   model.SubscriptionScopeRouteGroups,
		RouteGroups: []string{"claude"},
		AmountTotal: 1000,
		Status:      "active",
		StartTime:   now - 60,
		EndTime:     now + 3600,
	}).Error)
	entA, err = ResolveUserEntitlement(userA.Id, userA.Role, "default")
	require.NoError(t, err)
	assert.True(t, entA.Allows("claude"))

	// Root user can explicitly select any active route group.
	entRoot, err := ResolveUserEntitlement(root.Id, root.Role, "default")
	require.NoError(t, err)
	assert.True(t, entRoot.Allows("codex"))
	assert.True(t, entRoot.Allows("claude"))
}

func TestSmartRouteCandidateRanking(t *testing.T) {
	setupServiceV2Test(t)

	root := &model.User{Id: 7301, Username: "sr-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "srr1"}
	user := &model.User{Id: 7302, Username: "sr-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "sru1"}
	for _, u := range []*model.User{root, user} {
		require.NoError(t, model.DB.Create(u).Error)
	}
	_, err := model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID:          "codex",
		DisplayName: "Codex Route",
		BaseRatio:   1,
		Visibility:  model.RouteGroupVisibilityPrivate,
	})
	require.NoError(t, err)

	_, err = model.CreateRouteGroup(root.Id, model.RouteGroup{
		ID: "auto-fallback", BaseRatio: 1, AutoEnabled: true, Visibility: model.RouteGroupVisibilityPublic,
	})
	require.NoError(t, err)
	require.NoError(t, model.ReorderAutoRouteGroups(root.Id, []string{"auto-fallback"}, false, 4, true))

	now := model.GetDBTimestamp()
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:            7350,
		UserId:        user.Id,
		PlanId:        10,
		ScopeType:     model.SubscriptionScopeRouteGroups,
		RouteGroups:   []string{"codex"},
		AllowedModels: []string{"gpt-5-codex"},
		AmountTotal:   5_000,
		AmountUsed:    0,
		Status:        "active",
		StartTime:     now - 60,
		EndTime:       now + 3600,
	}).Error)

	ctx := makeV2ServiceCtx(user.Id, user.Role, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenSmartRoute, true)

	// Covered model prioritizes codex route ahead of default.
	codexCandidates := ResolveSmartRouteCandidates(ctx, "gpt-5-codex", "default")
	assert.Equal(t, []string{"codex", "default", "auto-fallback"}, codexCandidates)

	// Uncovered model routes to default first.
	claudeCandidates := ResolveSmartRouteCandidates(ctx, "claude-3-7-sonnet", "default")
	assert.Equal(t, []string{"default", "auto-fallback"}, claudeCandidates)
}

func TestMultiWindowBillingSessionLifecycleAndOverage(t *testing.T) {
	setupServiceV2Test(t)

	root := &model.User{Id: 7401, Username: "mw-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "mwr1"}
	user := &model.User{Id: 7402, Username: "mw-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 50_000, AffCode: "mwu1"}
	for _, u := range []*model.User{root, user} {
		require.NoError(t, model.DB.Create(u).Error)
	}
	tok := &model.Token{Id: 7410, UserId: user.Id, Name: "mw-tok", Key: "tok-mw-v2-test", RemainQuota: 100_000}
	require.NoError(t, model.DB.Create(tok).Error)

	plan := &model.SubscriptionPlan{
		Id:              7420,
		Title:           "Codex Windowed",
		DurationUnit:    model.SubscriptionDurationMonth,
		DurationValue:   1,
		TotalAmount:     10_000,
		ScopeType:       model.SubscriptionScopeRouteGroups,
		RouteGroups:     []string{"default"},
		ExhaustedPolicy: model.SubscriptionExhaustedBlock,
		Enabled:         true,
		QuotaWindows: []model.QuotaWindowSpec{
			{
				Key:             "5h",
				Label:           "5h Rolling",
				WindowType:      model.SubscriptionWindowRolling5h,
				ResetMode:       model.SubscriptionWindowResetFromFirstUse,
				DurationSeconds: 5 * 3600,
				QuotaLimit:      3_000,
			},
		},
	}
	require.NoError(t, model.DB.Create(plan).Error)

	now := model.GetDBTimestamp()
	sub := &model.UserSubscription{
		Id:                  7430,
		UserId:              user.Id,
		PlanId:              plan.Id,
		ScopeType:           model.SubscriptionScopeRouteGroups,
		RouteGroups:         []string{"default"},
		ExhaustedPolicy:     model.SubscriptionExhaustedBlock,
		AllowWalletOverflow: false,
		AmountTotal:         10_000,
		Status:              "active",
		StartTime:           now - 60,
		EndTime:             now + 3600,
	}
	require.NoError(t, model.DB.Create(sub).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscriptionWindow{
		UserSubscriptionId: sub.Id,
		WindowKey:          "5h",
		Label:              "5h Rolling",
		WindowType:         model.SubscriptionWindowRolling5h,
		ResetMode:          model.SubscriptionWindowResetFromFirstUse,
		DurationSeconds:    5 * 3600,
		QuotaLimit:         3_000,
	}).Error)

	// 1. PreConsume 2_000 -> ReserveBeforeSubmit 2_500 -> Settle final 3_200 (streaming overage allowed).
	ctx := makeV2ServiceCtx(user.Id, user.Role, "default")
	info1 := &relaycommon.RelayInfo{
		UserId:          user.Id,
		TokenId:         tok.Id,
		TokenKey:        tok.Key,
		RequestId:       "req-mw-1",
		OriginModelName: "gpt-5",
		UsingGroup:      "default",
		UserGroup:       "default",
		ForcePreConsume: true,
		StartTime:       time.Now(),
		UserSetting:     dto.UserSetting{BillingPreference: "subscription_first"},
	}
	session1, apiErr := NewBillingSession(ctx, info1, 2_000)
	require.Nil(t, apiErr)
	require.Equal(t, BillingSourceSubscription, info1.BillingSource)
	require.NoError(t, session1.ReserveBeforeSubmit(2_500))
	require.NoError(t, session1.Settle(3_200))

	var updatedSub model.UserSubscription
	require.NoError(t, model.DB.First(&updatedSub, sub.Id).Error)
	assert.EqualValues(t, 3_200, updatedSub.AmountUsed)
	var win model.UserSubscriptionWindow
	require.NoError(t, model.DB.Where("user_subscription_id = ? AND window_key = ?", sub.Id, "5h").First(&win).Error)
	assert.EqualValues(t, 3_200, win.QuotaUsed)
	assert.True(t, win.WindowResetAt > now)

	// 2. Next request must fail with 429 TooManyRequests and window reset info, NOT fall back to wallet because ExhaustedPolicy=block.
	info2 := &relaycommon.RelayInfo{
		UserId:          user.Id,
		TokenId:         tok.Id,
		TokenKey:        tok.Key,
		RequestId:       "req-mw-2",
		OriginModelName: "gpt-5",
		UsingGroup:      "default",
		UserGroup:       "default",
		ForcePreConsume: true,
		StartTime:       time.Now(),
		UserSetting:     dto.UserSetting{BillingPreference: "subscription_first"},
	}
	session2, apiErr2 := NewBillingSession(ctx, info2, 500)
	assert.Nil(t, session2)
	require.NotNil(t, apiErr2)
	assert.Equal(t, http.StatusTooManyRequests, apiErr2.StatusCode)
	assert.Contains(t, apiErr2.Error(), "5h Rolling")

	// 3. When ExhaustedPolicy switches to fallback_next_or_wallet, next request seamlessly falls back to wallet.
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", sub.Id).Updates(map[string]any{
		"exhausted_policy":      model.SubscriptionExhaustedFallbackNextOrWallet,
		"allow_wallet_overflow": true,
	}).Error)
	info3 := &relaycommon.RelayInfo{
		UserId:          user.Id,
		TokenId:         tok.Id,
		TokenKey:        tok.Key,
		RequestId:       "req-mw-3",
		OriginModelName: "gpt-5",
		UsingGroup:      "default",
		UserGroup:       "default",
		ForcePreConsume: true,
		StartTime:       time.Now(),
		UserSetting:     dto.UserSetting{BillingPreference: "subscription_first"},
	}
	session3, apiErr3 := NewBillingSession(ctx, info3, 500)
	require.Nil(t, apiErr3)
	assert.Equal(t, BillingSourceWallet, info3.BillingSource)
	session3.Refund(ctx)
}

func TestCrossGroupRetryMultiScopeSubscription(t *testing.T) {
	setupServiceV2Test(t)

	root := &model.User{Id: 7501, Username: "cg-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "cgr1"}
	user := &model.User{Id: 7502, Username: "cg-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 50_000, AffCode: "cgu1"}
	for _, u := range []*model.User{root, user} {
		require.NoError(t, model.DB.Create(u).Error)
	}
	tok := &model.Token{Id: 7510, UserId: user.Id, Name: "cg-tok", Key: "tok-cg-v2-test", RemainQuota: 100_000}
	require.NoError(t, model.DB.Create(tok).Error)

	now := model.GetDBTimestamp()
	sub := &model.UserSubscription{
		Id:          7520,
		UserId:      user.Id,
		PlanId:      1,
		ScopeType:   model.SubscriptionScopeRouteGroups,
		RouteGroups: []string{"codex", "claude"},
		AmountTotal: 10_000,
		Status:      "active",
		StartTime:   now - 60,
		EndTime:     now + 3600,
	}
	require.NoError(t, model.DB.Create(sub).Error)

	ctx := makeV2ServiceCtx(user.Id, user.Role, "default")
	info := &relaycommon.RelayInfo{
		UserId:          user.Id,
		TokenId:         tok.Id,
		TokenKey:        tok.Key,
		RequestId:       "req-cg-v2",
		OriginModelName: "gpt-5",
		UsingGroup:      "codex",
		UserGroup:       "default",
		ForcePreConsume: true,
		StartTime:       time.Now(),
		UserSetting:     dto.UserSetting{BillingPreference: "subscription_first"},
	}
	require.Nil(t, PreConsumeBilling(ctx, 2_000, info))
	assert.Equal(t, sub.Id, info.SubscriptionId)

	session := info.Billing.(*BillingSession)
	assert.True(t, session.matchesBillingGroup("claude"))
	assert.False(t, session.matchesBillingGroup("vip"))

	// Retry inside scope ("claude") keeps same pre-consume cleanly.
	info.UsingGroup = "claude"
	require.Nil(t, PreConsumeBilling(ctx, 2_000, info))
	assert.Equal(t, sub.Id, info.SubscriptionId)

	// Retry outside scope ("vip") refunds sub and falls back to wallet.
	info.UsingGroup = "vip"
	require.Nil(t, PreConsumeBilling(ctx, 2_000, info))
	assert.Equal(t, BillingSourceWallet, info.BillingSource)

	var reloaded model.UserSubscription
	require.NoError(t, model.DB.First(&reloaded, sub.Id).Error)
	assert.EqualValues(t, 0, reloaded.AmountUsed)
}

func TestSmartRouteRejectsUnavailableDefault(t *testing.T) {
	setupServiceV2Test(t)
	root := &model.User{Username: "smart-archive", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "smart-archive"}
	require.NoError(t, model.DB.Create(root).Error)
	_, err := model.CreateRouteGroup(root.Id, model.RouteGroup{ID: "archive-pool", BaseRatio: 1})
	require.NoError(t, err)
	_, err = model.CreateUserGroup(root.Id, model.UserGroup{
		ID: "archived-default", DefaultRouteGroupID: "archive-pool", RoutePolicy: model.UserGroupPolicyWhitelistOnly, TopupRatio: 1,
	})
	require.NoError(t, err)
	require.NoError(t, model.SetRouteGroupStatus(root.Id, "archive-pool", model.GroupStatusArchived))
	c := makeV2ServiceCtx(0, common.RoleCommonUser, "archived-default")
	common.SetContextKey(c, constant.ContextKeyTokenSmartRoute, true)
	retry := &RetryParam{Ctx: c, TokenGroup: "archive-pool", ModelName: "test-model"}
	channel, _, selectErr := SelectChannelForRequest(c, retry.ModelName, retry)
	require.NotNil(t, selectErr)
	assert.Equal(t, http.StatusForbidden, selectErr.StatusCode)
	assert.Nil(t, channel)
}

func TestSubscriptionOverridePricesFirstReservationAndSettlement(t *testing.T) {
	setupServiceV2Test(t)
	user := &model.User{Username: "subscription-price", AffCode: "subscription-price", Group: "default"}
	require.NoError(t, model.DB.Create(user).Error)
	now := model.GetDBTimestamp()
	sub := model.UserSubscription{
		UserId: user.Id, Status: "active", StartTime: now - 60, EndTime: now + 3600,
		AmountTotal: 30, ExhaustedPolicy: model.SubscriptionExhaustedBlock,
		BillingRatioOverride: common.GetPointer(0.25),
	}
	require.NoError(t, model.DB.Create(&sub).Error)
	snapshot := &billingexpr.BillingSnapshot{EstimatedQuotaBeforeGroup: 100, EstimatedQuotaAfterGroup: 200, GroupRatio: 2}
	info := &relaycommon.RelayInfo{
		UserId: user.Id, RequestId: "first-override-price", OriginModelName: "gpt-5",
		UsingGroup: "default", UserGroup: "default", IsPlayground: true,
		UserSetting: dto.UserSetting{BillingPreference: "subscription_only"}, TieredBillingSnapshot: snapshot,
	}
	ctx := makeV2ServiceCtx(user.Id, user.Role, "default")
	session, apiErr := NewBillingSession(ctx, info, 200)
	require.Nil(t, apiErr)
	require.NotNil(t, session)
	assert.Equal(t, 25, session.GetPreConsumedQuota())
	assert.Equal(t, 0.25, info.PriceData.GroupRatioInfo.GroupRatio)
	assert.Equal(t, 0.25, snapshot.GroupRatio)
	assert.Equal(t, 25, snapshot.EstimatedQuotaAfterGroup)
	require.NoError(t, session.Settle(30))
	require.NoError(t, model.DB.First(&sub, sub.Id).Error)
	assert.EqualValues(t, 30, sub.AmountUsed)
}
