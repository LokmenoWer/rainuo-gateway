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
	"github.com/QuantumNous/new-api/relaykit/types"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupBillingSubGroupDB(t *testing.T) {
	t.Helper()
	truncate(t)
	require.NoError(t, model.DB.AutoMigrate(
		&model.SubscriptionPlan{},
		&model.UserSubscription{},
		&model.SubscriptionPreConsumeRecord{},
	))
	require.NoError(t, model.PurgeSubscriptionPlanCache())
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM subscription_pre_consume_records")
		model.DB.Exec("DELETE FROM subscription_plans")
		_ = model.PurgeSubscriptionPlanCache()
	})
}

func seedServiceSubPlan(t *testing.T, id int, title string, upgradeGroup string, totalAmount int64, allowOverflow bool) {
	t.Helper()
	plan := &model.SubscriptionPlan{
		Id:                  id,
		Title:               title,
		PriceAmount:         10,
		DurationUnit:        model.SubscriptionDurationMonth,
		DurationValue:       1,
		TotalAmount:         totalAmount,
		UpgradeGroup:        upgradeGroup,
		AllowWalletOverflow: common.GetPointer(allowOverflow),
		QuotaResetPeriod:    model.SubscriptionResetNever,
		Enabled:             true,
	}
	require.NoError(t, model.DB.Create(plan).Error)
}

func seedServiceUserSub(t *testing.T, id int, userID int, planID int, upgradeGroup string, totalAmount int64, usedAmount int64, allowOverflow bool) {
	t.Helper()
	now := model.GetDBTimestamp()
	sub := &model.UserSubscription{
		Id:                  id,
		UserId:              userID,
		PlanId:              planID,
		AmountTotal:         totalAmount,
		AmountUsed:          usedAmount,
		StartTime:           now - 3600,
		EndTime:             now + 86400,
		Status:              "active",
		UpgradeGroup:        upgradeGroup,
		AllowWalletOverflow: allowOverflow,
	}
	require.NoError(t, model.DB.Create(sub).Error)
}

func getServiceSub(t *testing.T, id int) model.UserSubscription {
	t.Helper()
	var sub model.UserSubscription
	require.NoError(t, model.DB.Where("id = ?", id).First(&sub).Error)
	return sub
}

func makeSubGroupContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	return ctx
}

func makeSubGroupRelayInfo(userID int, tokenID int, tokenKey string, reqID string, usingGroup string, billingPref string) *relaycommon.RelayInfo {
	return &relaycommon.RelayInfo{
		UserId:          userID,
		TokenId:         tokenID,
		TokenKey:        tokenKey,
		RequestId:       reqID,
		OriginModelName: "gpt-test",
		UsingGroup:      usingGroup,
		UserGroup:       usingGroup,
		ForcePreConsume: true,
		StartTime:       time.Now(),
		UserSetting: dto.UserSetting{
			BillingPreference: billingPref,
		},
		PriceData: hosttypes.PriceData{
			GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1.0},
		},
	}
}

func TestSubscriptionGroupBilling_Scenario1_FreeSubRejectsVIPZeroWallet(t *testing.T) {
	setupBillingSubGroupDB(t)

	const userID = 9101
	const tokenID = 9201
	seedUser(t, userID, 0)
	seedToken(t, tokenID, userID, "tok-s1", 1_000_000)
	seedServiceSubPlan(t, 9301, "Free Plan", "free", 0, false)
	seedServiceUserSub(t, 9401, userID, 9301, "free", 0, 0, false)

	// Matching group "free" succeeds via subscription.
	ctx := makeSubGroupContext()
	infoFree := makeSubGroupRelayInfo(userID, tokenID, "tok-s1", "req-s1-free", "free", "subscription_first")
	require.Nil(t, PreConsumeBilling(ctx, 1000, infoFree))
	assert.Equal(t, BillingSourceSubscription, infoFree.BillingSource)
	assert.Equal(t, 9401, infoFree.SubscriptionId)
	assert.EqualValues(t, 1000, getServiceSub(t, 9401).AmountUsed)

	// Non-matching group "vip" with 0 wallet returns 403 across subscription_first, wallet_first, subscription_only.
	for _, pref := range []string{"subscription_first", "wallet_first", "subscription_only"} {
		t.Run(pref, func(t *testing.T) {
			infoVIP := makeSubGroupRelayInfo(userID, tokenID, "tok-s1", "req-s1-vip-"+pref, "vip", pref)
			apiErr := PreConsumeBilling(makeSubGroupContext(), 1000, infoVIP)
			require.NotNil(t, apiErr)
			assert.Equal(t, http.StatusForbidden, apiErr.StatusCode)
			assert.Equal(t, types.ErrorCodeInsufficientUserQuota, apiErr.GetErrorCode())
			assert.Nil(t, infoVIP.Billing)
			assert.EqualValues(t, 1000, getServiceSub(t, 9401).AmountUsed)
		})
	}
}

func TestSubscriptionGroupBilling_Scenario2_FreeSubWithStrictOverflowStillBillsWalletForVIP(t *testing.T) {
	setupBillingSubGroupDB(t)

	const userID = 9102
	const tokenID = 9202
	seedUser(t, userID, 50_000)
	seedToken(t, tokenID, userID, "tok-s2", 1_000_000)
	// allow_wallet_overflow=false on "free" sub must NOT block wallet billing for "vip".
	seedServiceSubPlan(t, 9302, "Strict Free Plan", "free", 0, false)
	seedServiceUserSub(t, 9402, userID, 9302, "free", 0, 0, false)

	info := makeSubGroupRelayInfo(userID, tokenID, "tok-s2", "req-s2-vip", "vip", "subscription_first")
	require.Nil(t, PreConsumeBilling(makeSubGroupContext(), 10_000, info))
	assert.Equal(t, BillingSourceWallet, info.BillingSource)
	assert.Zero(t, info.SubscriptionId)
	assert.EqualValues(t, 0, getServiceSub(t, 9402).AmountUsed)

	userQuota, err := model.GetUserQuota(userID, false)
	require.NoError(t, err)
	assert.Equal(t, 40_000, userQuota)
}

func TestSubscriptionGroupBilling_Scenario3_UniversalSubBillsAnyGroup(t *testing.T) {
	setupBillingSubGroupDB(t)

	const userID = 9103
	const tokenID = 9203
	seedUser(t, userID, 0)
	seedToken(t, tokenID, userID, "tok-s3", 1_000_000)
	seedServiceSubPlan(t, 9303, "Universal Plan", "", 10_000, false)
	seedServiceUserSub(t, 9403, userID, 9303, "", 10_000, 0, false)

	infoVIP := makeSubGroupRelayInfo(userID, tokenID, "tok-s3", "req-s3-vip", "vip", "subscription_first")
	require.Nil(t, PreConsumeBilling(makeSubGroupContext(), 1500, infoVIP))
	assert.Equal(t, BillingSourceSubscription, infoVIP.BillingSource)
	assert.Equal(t, 9403, infoVIP.SubscriptionId)

	infoDefault := makeSubGroupRelayInfo(userID, tokenID, "tok-s3", "req-s3-default", "default", "subscription_first")
	require.Nil(t, PreConsumeBilling(makeSubGroupContext(), 2500, infoDefault))
	assert.Equal(t, BillingSourceSubscription, infoDefault.BillingSource)
	assert.Equal(t, 9403, infoDefault.SubscriptionId)

	assert.EqualValues(t, 4000, getServiceSub(t, 9403).AmountUsed)
}

func TestSubscriptionGroupBilling_Scenario4_DualSubsExactMatchAndSkipOnVIP(t *testing.T) {
	setupBillingSubGroupDB(t)

	const userID = 9104
	const tokenID = 9204
	seedUser(t, userID, 25_000)
	seedToken(t, tokenID, userID, "tok-s4", 1_000_000)
	seedServiceSubPlan(t, 9304, "Free Plan", "free", 5_000, false)
	seedServiceSubPlan(t, 9305, "Free Clause Plan", "free-clause", 5_000, false)
	seedServiceUserSub(t, 9404, userID, 9304, "free", 5_000, 0, false)
	seedServiceUserSub(t, 9405, userID, 9305, "free-clause", 5_000, 0, false)

	// free-clause hits the second subscription.
	infoClause := makeSubGroupRelayInfo(userID, tokenID, "tok-s4", "req-s4-clause", "free-clause", "subscription_first")
	require.Nil(t, PreConsumeBilling(makeSubGroupContext(), 2_000, infoClause))
	assert.Equal(t, BillingSourceSubscription, infoClause.BillingSource)
	assert.Equal(t, 9405, infoClause.SubscriptionId)
	assert.EqualValues(t, 0, getServiceSub(t, 9404).AmountUsed)
	assert.EqualValues(t, 2_000, getServiceSub(t, 9405).AmountUsed)

	// vip skips both subscriptions and bills wallet.
	infoVIP := makeSubGroupRelayInfo(userID, tokenID, "tok-s4", "req-s4-vip", "vip", "subscription_first")
	require.Nil(t, PreConsumeBilling(makeSubGroupContext(), 5_000, infoVIP))
	assert.Equal(t, BillingSourceWallet, infoVIP.BillingSource)
	assert.Zero(t, infoVIP.SubscriptionId)
	assert.EqualValues(t, 0, getServiceSub(t, 9404).AmountUsed)
	assert.EqualValues(t, 2_000, getServiceSub(t, 9405).AmountUsed)

	userQuota, err := model.GetUserQuota(userID, false)
	require.NoError(t, err)
	assert.Equal(t, 20_000, userQuota)
}

func TestSubscriptionGroupBilling_Scenario5_AutoGroupResolution(t *testing.T) {
	setupBillingSubGroupDB(t)

	const userID = 9105
	const tokenID = 9205
	seedUser(t, userID, 20_000)
	seedToken(t, tokenID, userID, "tok-s5", 1_000_000)
	seedServiceSubPlan(t, 9306, "Free Plan", "free", 0, false)
	seedServiceUserSub(t, 9406, userID, 9306, "free", 0, 0, false)

	// UsingGroup="auto" + ContextKeyAutoGroup="vip" skips "free" sub -> bills wallet.
	ctxVIP := makeSubGroupContext()
	common.SetContextKey(ctxVIP, constant.ContextKeyUsingGroup, "auto")
	common.SetContextKey(ctxVIP, constant.ContextKeyAutoGroup, "vip")
	infoVIP := makeSubGroupRelayInfo(userID, tokenID, "tok-s5", "req-s5-auto-vip", "auto", "subscription_first")
	require.Nil(t, PreConsumeBilling(ctxVIP, 3_000, infoVIP))
	assert.Equal(t, BillingSourceWallet, infoVIP.BillingSource)
	assert.EqualValues(t, 0, getServiceSub(t, 9406).AmountUsed)

	// UsingGroup="auto" + ContextKeyAutoGroup="free" hits "free" sub.
	ctxFree := makeSubGroupContext()
	common.SetContextKey(ctxFree, constant.ContextKeyUsingGroup, "auto")
	common.SetContextKey(ctxFree, constant.ContextKeyAutoGroup, "free")
	infoFree := makeSubGroupRelayInfo(userID, tokenID, "tok-s5", "req-s5-auto-free", "auto", "subscription_first")
	require.Nil(t, PreConsumeBilling(ctxFree, 4_000, infoFree))
	assert.Equal(t, BillingSourceSubscription, infoFree.BillingSource)
	assert.Equal(t, 9406, infoFree.SubscriptionId)
	assert.EqualValues(t, 4_000, getServiceSub(t, 9406).AmountUsed)

	// UsingGroup="auto" with unresolved ContextKeyAutoGroup never falsely matches "free" sub.
	ctxUnresolved := makeSubGroupContext()
	common.SetContextKey(ctxUnresolved, constant.ContextKeyUsingGroup, "auto")
	infoUnresolved := makeSubGroupRelayInfo(userID, tokenID, "tok-s5", "req-s5-auto-unresolved", "auto", "subscription_first")
	require.Nil(t, PreConsumeBilling(ctxUnresolved, 2_000, infoUnresolved))
	assert.Equal(t, BillingSourceWallet, infoUnresolved.BillingSource)
	assert.EqualValues(t, 4_000, getServiceSub(t, 9406).AmountUsed)
}

func TestSubscriptionGroupBilling_Scenario6_CrossGroupRetryRebinding(t *testing.T) {
	t.Run("PrepareTieredBillingForSelectedGroup switches free sub to wallet on vip retry", func(t *testing.T) {
		setupBillingSubGroupDB(t)

		const userID = 9106
		const tokenID = 9206
		const expr = `tier("base", p)`
		seedUser(t, userID, 50_000)
		seedToken(t, tokenID, userID, "tok-s6-1", 100_000)
		seedServiceSubPlan(t, 9307, "Free Plan", "free", 10_000, false)
		seedServiceUserSub(t, 9407, userID, 9307, "free", 10_000, 0, false)

		ctx := makeSubGroupContext()
		common.SetContextKey(ctx, constant.ContextKeyUsingGroup, "auto")
		common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "free")

		info := makeSubGroupRelayInfo(userID, tokenID, "tok-s6-1", "req-s6-tiered-wallet", "free", "subscription_first")
		info.PriceData = hosttypes.PriceData{
			GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1.0},
		}
		info.TieredBillingSnapshot = &billingexpr.BillingSnapshot{
			BillingMode:               "tiered_expr",
			ExprString:                expr,
			ExprHash:                  billingexpr.ExprHashString(expr),
			GroupRatio:                1.0,
			EstimatedQuotaBeforeGroup: 10_000,
			EstimatedQuotaAfterGroup:  10_000,
			QuotaPerUnit:              testQuotaPerUnit,
		}

		// Attempt 0: binds "free" sub.
		require.Nil(t, PreConsumeBilling(ctx, 10_000, info))
		assert.Equal(t, BillingSourceSubscription, info.BillingSource)
		assert.Equal(t, 9407, info.SubscriptionId)
		assert.EqualValues(t, 10_000, getServiceSub(t, 9407).AmountUsed)

		// Attempt 1: retry switches to "vip" (GroupRatio=2.0 -> target 20_000).
		common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "vip")
		info.UsingGroup = "vip"
		info.PriceData.GroupRatioInfo.GroupRatio = 2.0

		require.Nil(t, PrepareTieredBillingForSelectedGroup(ctx, info))
		assert.Equal(t, BillingSourceWallet, info.BillingSource)
		assert.Zero(t, info.SubscriptionId)
		assert.Zero(t, info.SubscriptionPlanId)
		assert.Equal(t, "", info.SubscriptionPlanTitle)
		assert.Equal(t, 20_000, info.FinalPreConsumedQuota)

		// Old "free" sub and its pre-consume record are synchronously refunded.
		assert.EqualValues(t, 0, getServiceSub(t, 9407).AmountUsed)
		var rec model.SubscriptionPreConsumeRecord
		require.NoError(t, model.DB.Where("request_id = ?", "req-s6-tiered-wallet").First(&rec).Error)
		assert.Equal(t, "refunded", rec.Status)

		// Wallet charged 20_000; token quota reflects only the 20_000 reservation (10_000 refunded + 20_000 charged).
		userQuota, err := model.GetUserQuota(userID, false)
		require.NoError(t, err)
		assert.Equal(t, 30_000, userQuota)

		var token model.Token
		require.NoError(t, model.DB.Where("id = ?", tokenID).First(&token).Error)
		assert.Equal(t, 80_000, token.RemainQuota)
	})

	t.Run("PrepareTieredBillingForSelectedGroup returns 403 when vip retry has zero wallet", func(t *testing.T) {
		setupBillingSubGroupDB(t)

		const userID = 9107
		const tokenID = 9207
		const expr = `tier("base", p)`
		seedUser(t, userID, 0)
		seedToken(t, tokenID, userID, "tok-s6-2", 100_000)
		seedServiceSubPlan(t, 9308, "Free Plan", "free", 10_000, false)
		seedServiceUserSub(t, 9408, userID, 9308, "free", 10_000, 0, false)

		ctx := makeSubGroupContext()
		info := makeSubGroupRelayInfo(userID, tokenID, "tok-s6-2", "req-s6-tiered-403", "free", "subscription_first")
		info.TieredBillingSnapshot = &billingexpr.BillingSnapshot{
			BillingMode:               "tiered_expr",
			ExprString:                expr,
			ExprHash:                  billingexpr.ExprHashString(expr),
			GroupRatio:                1.0,
			EstimatedQuotaBeforeGroup: 10_000,
			EstimatedQuotaAfterGroup:  10_000,
			QuotaPerUnit:              testQuotaPerUnit,
		}

		require.Nil(t, PreConsumeBilling(ctx, 10_000, info))
		assert.EqualValues(t, 10_000, getServiceSub(t, 9408).AmountUsed)

		info.UsingGroup = "vip"
		info.PriceData.GroupRatioInfo.GroupRatio = 1.5
		apiErr := PrepareTieredBillingForSelectedGroup(ctx, info)
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusForbidden, apiErr.StatusCode)
		assert.Equal(t, types.ErrorCodeInsufficientUserQuota, apiErr.GetErrorCode())
		assert.Nil(t, info.Billing)
		assert.Zero(t, info.FinalPreConsumedQuota)

		// Synchronous refund restored subscription and token quota.
		assert.EqualValues(t, 0, getServiceSub(t, 9408).AmountUsed)
		var token model.Token
		require.NoError(t, model.DB.Where("id = ?", tokenID).First(&token).Error)
		assert.Equal(t, 100_000, token.RemainQuota)
	})

	t.Run("PreConsumeBilling non-tiered rebinds from free sub to vip sub and back safely", func(t *testing.T) {
		setupBillingSubGroupDB(t)

		const userID = 9108
		const tokenID = 9208
		seedUser(t, userID, 0)
		seedToken(t, tokenID, userID, "tok-s6-3", 100_000)
		seedServiceSubPlan(t, 9309, "Free Plan", "free", 10_000, false)
		seedServiceSubPlan(t, 9310, "VIP Plan", "vip", 10_000, false)
		seedServiceUserSub(t, 9409, userID, 9309, "free", 10_000, 0, false)
		seedServiceUserSub(t, 9410, userID, 9310, "vip", 10_000, 0, false)

		ctx := makeSubGroupContext()
		common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "free")
		info := makeSubGroupRelayInfo(userID, tokenID, "tok-s6-3", "req-s6-preconsume", "auto", "subscription_first")

		// Attempt 0: auto -> free binds free sub.
		require.Nil(t, PreConsumeBilling(ctx, 4_000, info))
		assert.Equal(t, 9409, info.SubscriptionId)
		assert.EqualValues(t, 4_000, getServiceSub(t, 9409).AmountUsed)

		// Attempt 1: auto -> vip refunds free sub and binds vip sub.
		common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "vip")
		require.Nil(t, PreConsumeBilling(ctx, 6_000, info))
		assert.Equal(t, BillingSourceSubscription, info.BillingSource)
		assert.Equal(t, 9410, info.SubscriptionId)
		assert.Equal(t, 6_000, info.FinalPreConsumedQuota)
		assert.EqualValues(t, 0, getServiceSub(t, 9409).AmountUsed)
		assert.EqualValues(t, 6_000, getServiceSub(t, 9410).AmountUsed)

		// Attempt 2: switching back to free avoids RequestId collision.
		common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "free")
		require.Nil(t, PreConsumeBilling(ctx, 3_000, info))
		assert.Equal(t, 9409, info.SubscriptionId)
		assert.EqualValues(t, 3_000, getServiceSub(t, 9409).AmountUsed)
		assert.EqualValues(t, 0, getServiceSub(t, 9410).AmountUsed)

		var token model.Token
		require.NoError(t, model.DB.Where("id = ?", tokenID).First(&token).Error)
		assert.Equal(t, 97_000, token.RemainQuota)
	})

	t.Run("PrepareTieredBillingForSelectedGroup non-tiered snapshot nil and paid-to-free", func(t *testing.T) {
		setupBillingSubGroupDB(t)

		const userID = 9109
		const tokenID = 9209
		seedUser(t, userID, 50_000)
		seedToken(t, tokenID, userID, "tok-s6-4", 100_000)
		seedServiceSubPlan(t, 9311, "Free Plan", "free", 10_000, false)
		seedServiceUserSub(t, 9411, userID, 9311, "free", 10_000, 0, false)

		ctx := makeSubGroupContext()
		info := makeSubGroupRelayInfo(userID, tokenID, "tok-s6-4", "req-s6-nontiered", "free", "subscription_first")
		info.PriceData.QuotaToPreConsume = 5_000

		// Non-tiered initial bind on "free".
		require.Nil(t, PreConsumeBilling(ctx, 5_000, info))
		assert.Equal(t, 9411, info.SubscriptionId)

		// Non-tiered PrepareTieredBillingForSelectedGroup with snap == nil switches to "vip" wallet.
		info.UsingGroup = "vip"
		require.Nil(t, PrepareTieredBillingForSelectedGroup(ctx, info))
		assert.Equal(t, BillingSourceWallet, info.BillingSource)
		assert.Equal(t, 5_000, info.FinalPreConsumedQuota)
		assert.EqualValues(t, 0, getServiceSub(t, 9411).AmountUsed)

		// Paid-to-free on tiered: free sub bound, retry switches to free group (GroupRatio=0) -> only refunds sub, no new session.
		const expr = `tier("base", p)`
		infoTiered := makeSubGroupRelayInfo(userID, tokenID, "tok-s6-4", "req-s6-paid-to-free", "free", "subscription_first")
		infoTiered.TieredBillingSnapshot = &billingexpr.BillingSnapshot{
			BillingMode:               "tiered_expr",
			ExprString:                expr,
			ExprHash:                  billingexpr.ExprHashString(expr),
			GroupRatio:                1.0,
			EstimatedQuotaBeforeGroup: 5_000,
			EstimatedQuotaAfterGroup:  5_000,
			QuotaPerUnit:              testQuotaPerUnit,
		}
		require.Nil(t, PreConsumeBilling(ctx, 5_000, infoTiered))
		assert.EqualValues(t, 5_000, getServiceSub(t, 9411).AmountUsed)

		infoTiered.UsingGroup = "vip-free"
		infoTiered.PriceData.GroupRatioInfo.GroupRatio = 0
		require.Nil(t, PrepareTieredBillingForSelectedGroup(ctx, infoTiered))
		assert.Nil(t, infoTiered.Billing)
		assert.EqualValues(t, 0, getServiceSub(t, 9411).AmountUsed)
	})
}
