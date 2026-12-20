package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupSubscriptionUpgradeTestDB(t *testing.T) {
	t.Helper()
	truncateTables(t)
	setupSubscriptionGroupBindings(t, DB)
	require.NoError(t, DB.AutoMigrate(&User{}, &TopUp{}, &SubscriptionPlan{}, &SubscriptionOrder{}, &UserSubscription{}))
	require.NoError(t, PurgeSubscriptionPlanCache())
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		_ = PurgeSubscriptionPlanCache()
	})
}

func seedUpgradePlan(t *testing.T, id int, title string, price float64, totalAmount int64, upgradeGroup string, requiredPlanId int) *SubscriptionPlan {
	t.Helper()
	plan := &SubscriptionPlan{
		Id:               id,
		Title:            title,
		PriceAmount:      price,
		Currency:         "USD",
		DurationUnit:     SubscriptionDurationMonth,
		DurationValue:    1,
		TotalAmount:      totalAmount,
		UpgradeGroup:     upgradeGroup,
		RequiredPlanId:   requiredPlanId,
		QuotaResetPeriod: SubscriptionResetNever,
		Enabled:          true,
	}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	return plan
}

func TestPreviewSubscriptionUpgradeProrationMathAndValidation(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	user := User{Username: "preview-math-user", Group: "default", Quota: 0}
	require.NoError(t, DB.Create(&user).Error)

	planA := seedUpgradePlan(t, 9501, "Starter", 10.00, 1000, "basic", 0)
	planB := seedUpgradePlan(t, 9502, "Pro", 30.00, 5000, "pro", 0)
	planUnlimited := seedUpgradePlan(t, 9503, "UnlimitedStarter", 20.00, 0, "basic", 0)
	planDisabled := seedUpgradePlan(t, 9504, "Disabled", 50.00, 10000, "vip", 0)
	require.NoError(t, DB.Model(planDisabled).Update("enabled", false).Error)
	InvalidateSubscriptionPlanCache(planDisabled.Id)

	now := int64(1_700_001_000)

	t.Run("finite quota uses min(timeRatio, quotaRatio) and floors credit to 2 decimals", func(t *testing.T) {
		// 50% time remaining (500/1000), 25% quota remaining (250/1000) -> effectiveRatio = 0.25
		sub := &UserSubscription{
			Id:          9601,
			UserId:      user.Id,
			PlanId:      planA.Id,
			AmountTotal: 1000,
			AmountUsed:  750,
			StartTime:   now - 500,
			EndTime:     now + 500,
			Status:      "active",
		}
		require.NoError(t, DB.Create(sub).Error)

		preview, err := PreviewSubscriptionUpgradeTx(DB, user.Id, planB, sub.Id, now)
		require.NoError(t, err)
		assert.Equal(t, planB.Id, preview.TargetPlanId)
		assert.Equal(t, "Pro", preview.TargetPlanTitle)
		assert.InDelta(t, 30.0, preview.TargetPrice, 1e-6)
		assert.Equal(t, sub.Id, preview.SourceSubscriptionId)
		assert.Equal(t, planA.Id, preview.SourcePlanId)
		assert.Equal(t, "Starter", preview.SourcePlanTitle)
		assert.InDelta(t, 10.0, preview.SourcePrice, 1e-6)
		assert.InDelta(t, 0.5, preview.RemainingTimeRatio, 1e-6)
		assert.InDelta(t, 0.25, preview.RemainingQuotaRatio, 1e-6)
		assert.InDelta(t, 0.25, preview.EffectiveRatio, 1e-6)
		assert.InDelta(t, 2.50, preview.CreditAmount, 1e-6)
		assert.InDelta(t, 27.50, preview.PayableAmount, 1e-6)
		assert.Equal(t, int(27.50*500000), preview.BalanceQuota)

		// When time remaining is smaller (10% time, 25% quota) -> effectiveRatio = 0.10
		require.NoError(t, DB.Model(sub).Updates(map[string]any{"start_time": now - 900, "end_time": now + 100}).Error)
		preview, err = PreviewSubscriptionUpgradeTx(DB, user.Id, planB, sub.Id, now)
		require.NoError(t, err)
		assert.InDelta(t, 0.10, preview.EffectiveRatio, 1e-6)
		assert.InDelta(t, 1.00, preview.CreditAmount, 1e-6)
		assert.InDelta(t, 29.00, preview.PayableAmount, 1e-6)
	})

	t.Run("unlimited quota uses quotaRatio=1 and timeRatio", func(t *testing.T) {
		// 1/3 time remaining -> 20.00 * (1/3) = 6.6666 -> RoundFloor(2) = 6.66
		sub := &UserSubscription{
			Id:          9602,
			UserId:      user.Id,
			PlanId:      planUnlimited.Id,
			AmountTotal: 0,
			AmountUsed:  9999,
			StartTime:   now - 2000,
			EndTime:     now + 1000,
			Status:      "active",
		}
		require.NoError(t, DB.Create(sub).Error)

		preview, err := PreviewSubscriptionUpgradeTx(DB, user.Id, planB, sub.Id, now)
		require.NoError(t, err)
		assert.InDelta(t, 1.0, preview.RemainingQuotaRatio, 1e-6)
		assert.InDelta(t, 1.0/3.0, preview.RemainingTimeRatio, 1e-4)
		assert.InDelta(t, 1.0/3.0, preview.EffectiveRatio, 1e-4)
		assert.InDelta(t, 6.66, preview.CreditAmount, 1e-6)
		assert.InDelta(t, 23.34, preview.PayableAmount, 1e-6)
		assert.Equal(t, int(23.34*500000), preview.BalanceQuota)
	})

	t.Run("validation errors", func(t *testing.T) {
		sub := &UserSubscription{
			Id:          9603,
			UserId:      user.Id,
			PlanId:      planA.Id,
			AmountTotal: 1000,
			AmountUsed:  0,
			StartTime:   now - 100,
			EndTime:     now + 900,
			Status:      "active",
		}
		require.NoError(t, DB.Create(sub).Error)

		// Disabled target plan
		_, err := PreviewSubscriptionUpgradeTx(DB, user.Id, planDisabled, sub.Id, now)
		require.Error(t, err)

		// Same plan
		_, err = PreviewSubscriptionUpgradeTx(DB, user.Id, planA, sub.Id, now)
		require.Error(t, err)

		// Wrong user
		_, err = PreviewSubscriptionUpgradeTx(DB, user.Id+1, planB, sub.Id, now)
		require.Error(t, err)

		// Expired source subscription
		_, err = PreviewSubscriptionUpgradeTx(DB, user.Id, planB, sub.Id, now+1000)
		require.Error(t, err)

		// Higher/equal price source plan cannot downgrade
		subHigher := &UserSubscription{
			Id:          9604,
			UserId:      user.Id,
			PlanId:      planB.Id,
			AmountTotal: 5000,
			AmountUsed:  0,
			StartTime:   now - 100,
			EndTime:     now + 900,
			Status:      "active",
		}
		require.NoError(t, DB.Create(subHigher).Error)
		_, err = PreviewSubscriptionUpgradeTx(DB, user.Id, planUnlimited, subHigher.Id, now)
		require.Error(t, err)
	})
}

func TestPreviewSubscriptionUpgradeUsesPurchasedPriceSnapshot(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	user := User{Username: "price-snapshot-user", Group: "default", Quota: 0}
	require.NoError(t, DB.Create(&user).Error)

	sourcePlan := seedUpgradePlan(t, 9641, "Legacy Starter", 10.00, 1000, "basic", 0)
	targetPlan := seedUpgradePlan(t, 9642, "Pro", 30.00, 5000, "pro", 0)
	_, err := AdminBindSubscription(user.Id, sourcePlan.Id, "test")
	require.NoError(t, err)
	var sourceSub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", user.Id).First(&sourceSub).Error)
	assert.InDelta(t, 10.00, sourceSub.PriceAmount, 1e-6)

	require.NoError(t, DB.Model(sourcePlan).Update("price_amount", 20.00).Error)
	InvalidateSubscriptionPlanCache(sourcePlan.Id)

	preview, err := PreviewSubscriptionUpgrade(user.Id, targetPlan.Id, sourceSub.Id)
	require.NoError(t, err)
	assert.InDelta(t, 10.00, preview.SourcePrice, 1e-6)
	assert.InDelta(t, 10.00, preview.CreditAmount, 0.01)
	assert.InDelta(t, 20.00, preview.PayableAmount, 0.01)
}

func TestPurchaseSubscriptionWithBalanceUpgradeCrossSeriesABC(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	useUserCacheMiniRedis(t)

	// Seed buffer above $100 so a 1-second wall-clock tick (dropping $0.01 credit on RoundFloor(2)) stays covered.
	initialQuota := 105 * 500000
	user := User{
		Username: "cross-series-abc",
		Password: "unused",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    initialQuota,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	planA := seedUpgradePlan(t, 9511, "Plan A", 10, 1000, "group-a", 0)
	// Plan B requires Plan A AND upgrades from A (verifies prerequisite checked BEFORE replacing A)
	planB := seedUpgradePlan(t, 9512, "Plan B", 30, 3000, "group-b", planA.Id)
	// Plan C is unrelated series (no prerequisite) with higher price
	planC := seedUpgradePlan(t, 9513, "Plan C", 100, 10000, "group-c", 0)

	// 1. Purchase A normally
	require.NoError(t, PurchaseSubscriptionWithBalanceUpgrade(user.Id, planA.Id, 0))
	var subA UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, planA.Id).First(&subA).Error)
	assert.Equal(t, "active", subA.Status)

	groups, err := ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"group-a"}, groups)

	// 2. Upgrade A -> B (prorated, A has 0 usage and ~100% time remaining, so credit <= 10)
	previewAB, err := PreviewSubscriptionUpgrade(user.Id, planB.Id, subA.Id)
	require.NoError(t, err)
	require.Greater(t, previewAB.CreditAmount, 9.0)
	require.NoError(t, PurchaseSubscriptionWithBalanceUpgrade(user.Id, planB.Id, subA.Id))

	require.NoError(t, DB.First(&subA, subA.Id).Error)
	assert.Equal(t, "upgraded", subA.Status)

	var subB UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, planB.Id).First(&subB).Error)
	assert.Equal(t, "active", subB.Status)
	subB.HydrateV2Fields()
	assert.Equal(t, []string{"group-b"}, subB.RouteGroups)

	var orderB SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, planB.Id).First(&orderB).Error)
	assert.Equal(t, subA.Id, orderB.UpgradeFromSubscriptionId)
	assert.Greater(t, orderB.UpgradeCreditAmount, 9.0)
	assert.Less(t, orderB.Money, 30.0)

	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"group-b"}, groups)

	// 3. Cross-series upgrade B -> C
	require.NoError(t, PurchaseSubscriptionWithBalanceUpgrade(user.Id, planC.Id, subB.Id))
	require.NoError(t, DB.First(&subB, subB.Id).Error)
	assert.Equal(t, "upgraded", subB.Status)

	var subC UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, planC.Id).First(&subC).Error)
	assert.Equal(t, "active", subC.Status)
	subC.HydrateV2Fields()
	assert.Equal(t, []string{"group-c"}, subC.RouteGroups)

	// Verify DB group/quota and Redis user cache match orders
	var orders []SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ?", user.Id).Order("id asc").Find(&orders).Error)
	require.Len(t, orders, 3)
	expectedDeducted := 0
	for _, o := range orders {
		q, qErr := calcSubscriptionBalanceQuota(o.Money)
		require.NoError(t, qErr)
		expectedDeducted += q
	}
	var updatedUser User
	require.NoError(t, DB.First(&updatedUser, user.Id).Error)
	assert.Equal(t, initialQuota-expectedDeducted, updatedUser.Quota)
	assert.Equal(t, "default", updatedUser.Group)
	cachedUser, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, "default", cachedUser.Group)
	assert.Equal(t, updatedUser.Quota, cachedUser.Quota)

	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"group-c"}, groups)

	// Cancel C -> users.group stays "default" and active subscription groups become empty.
	notice, err := AdminInvalidateUserSubscription(subC.Id)
	require.NoError(t, err)
	assert.Nil(t, notice)
	require.NoError(t, DB.First(&updatedUser, user.Id).Error)
	assert.Equal(t, "default", updatedUser.Group)
	cachedUser, err = GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, "default", cachedUser.Group)
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Empty(t, groups)
}

func TestSubscriptionSummaryPlanMetadataAndMissingPlanFallback(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	user := User{Username: "summary-meta-user", Group: "default"}
	require.NoError(t, DB.Create(&user).Error)

	plan := seedUpgradePlan(t, 9521, "Gold Plan", 49.99, 5000, "", 0)
	now := GetDBTimestamp()
	require.NoError(t, DB.Create(&UserSubscription{
		Id:        9621,
		UserId:    user.Id,
		PlanId:    plan.Id,
		StartTime: now - 10,
		EndTime:   now + 3600,
		Status:    "active",
	}).Error)
	require.NoError(t, DB.Create(&UserSubscription{
		Id:        9622,
		UserId:    user.Id,
		PlanId:    998877, // deleted/missing plan
		StartTime: now - 10,
		EndTime:   now + 3600,
		Status:    "active",
	}).Error)

	summaries, err := GetAllActiveUserSubscriptions(user.Id)
	require.NoError(t, err)
	require.Len(t, summaries, 2)

	bySubId := map[int]SubscriptionSummary{}
	for _, s := range summaries {
		bySubId[s.Subscription.Id] = s
	}
	assert.Equal(t, "Gold Plan", bySubId[9621].PlanTitle)
	assert.InDelta(t, 49.99, bySubId[9621].PlanPrice, 1e-6)
	assert.Equal(t, "", bySubId[9622].PlanTitle)
	assert.Equal(t, 0.0, bySubId[9622].PlanPrice)
}

func TestCompleteSubscriptionOrderUpgradeAndDoubleSpendWalletFallback(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	useUserCacheMiniRedis(t)

	user := User{
		Username: "double-spend-user",
		Password: "unused",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    1000,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	planA := seedUpgradePlan(t, 9531, "Basic", 10.00, 1000, "basic", 0)
	planB := seedUpgradePlan(t, 9532, "Pro", 30.00, 5000, "pro", 0)
	planC := seedUpgradePlan(t, 9533, "Max", 50.00, 9000, "max", 0)

	_, err := AdminBindSubscription(user.Id, planA.Id, "")
	require.NoError(t, err)
	var subA UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, planA.Id).First(&subA).Error)

	now := common.GetTimestamp()
	// Create two concurrent pending upgrade orders referencing the same source subA.
	order1 := SubscriptionOrder{
		UserId:                    user.Id,
		PlanId:                    planB.Id,
		Money:                     20.00,
		UpgradeFromSubscriptionId: subA.Id,
		UpgradeCreditAmount:       10.00,
		TradeNo:                   "upgrade-order-1",
		PaymentMethod:             PaymentMethodStripe,
		PaymentProvider:           PaymentProviderStripe,
		Status:                    common.TopUpStatusPending,
		CreateTime:                now,
	}
	order2 := SubscriptionOrder{
		UserId:                    user.Id,
		PlanId:                    planC.Id,
		Money:                     40.00,
		UpgradeFromSubscriptionId: subA.Id,
		UpgradeCreditAmount:       10.00,
		TradeNo:                   "upgrade-order-2",
		PaymentMethod:             PaymentMethodWaffoPancake,
		PaymentProvider:           PaymentProviderWaffoPancake,
		Status:                    common.TopUpStatusPending,
		CreateTime:                now,
	}
	require.NoError(t, order1.Insert())
	require.NoError(t, order2.Insert())

	// First webhook completes normally: upgrades subA -> planB.
	require.NoError(t, CompleteSubscriptionOrder(order1.TradeNo, `{"ok":1}`, PaymentProviderStripe, ""))
	require.NoError(t, DB.First(&subA, subA.Id).Error)
	assert.Equal(t, "upgraded", subA.Status)
	countB, err := CountUserSubscriptionsByPlan(user.Id, planB.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, countB)

	groups, err := ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"pro"}, groups)

	// Second webhook sees subA is no longer "active" -> executes wallet-credit fallback!
	require.NoError(t, CompleteSubscriptionOrder(order2.TradeNo, `{"ok":2}`, PaymentProviderWaffoPancake, ""))
	countC, err := CountUserSubscriptionsByPlan(user.Id, planC.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 0, countC)

	expectedFallbackQuota := int(40.00 * 500000)
	var updatedUser User
	require.NoError(t, DB.First(&updatedUser, user.Id).Error)
	assert.Equal(t, 1000+expectedFallbackQuota, updatedUser.Quota)

	cachedUser, err := cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 1000+expectedFallbackQuota, cachedUser.Quota)

	reloadedOrder2 := GetSubscriptionOrderByTradeNo(order2.TradeNo)
	require.NotNil(t, reloadedOrder2)
	assert.Equal(t, common.TopUpStatusSuccess, reloadedOrder2.Status)
	assert.Contains(t, reloadedOrder2.ProviderPayload, "upgrade_fallback=wallet_credit")
	assert.Contains(t, reloadedOrder2.ProviderPayload, fmt.Sprintf("credited_quota=%d", expectedFallbackQuota))

	topUp2 := GetTopUpByTradeNo(order2.TradeNo)
	require.NotNil(t, topUp2)
	assert.Equal(t, common.TopUpStatusSuccess, topUp2.Status)
	assert.EqualValues(t, expectedFallbackQuota, topUp2.Amount)
	assert.InDelta(t, 40.00, topUp2.Money, 1e-6)

	// Idempotent replay of second webhook must NOT double-credit wallet.
	require.NoError(t, CompleteSubscriptionOrder(order2.TradeNo, `{"ok":2}`, PaymentProviderWaffoPancake, ""))
	require.NoError(t, DB.First(&updatedUser, user.Id).Error)
	assert.Equal(t, 1000+expectedFallbackQuota, updatedUser.Quota)
}

func TestCompleteSubscriptionOrderFallsBackWhenUpgradeQuoteChanges(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	useUserCacheMiniRedis(t)

	user := User{
		Username: "stale-upgrade-quote-user",
		Password: "unused",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    1000,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	sourcePlan := seedUpgradePlan(t, 9651, "Basic", 10.00, 1000, "basic", 0)
	targetPlan := seedUpgradePlan(t, 9652, "Pro", 30.00, 5000, "pro", 0)
	_, err := AdminBindSubscription(user.Id, sourcePlan.Id, "")
	require.NoError(t, err)

	var sourceSub UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, sourcePlan.Id).First(&sourceSub).Error)
	order := SubscriptionOrder{
		UserId:                    user.Id,
		PlanId:                    targetPlan.Id,
		Money:                     20.00,
		UpgradeFromSubscriptionId: sourceSub.Id,
		UpgradeCreditAmount:       10.00,
		TradeNo:                   "stale-upgrade-quote",
		PaymentMethod:             PaymentMethodStripe,
		PaymentProvider:           PaymentProviderStripe,
		Status:                    common.TopUpStatusPending,
		CreateTime:                common.GetTimestamp(),
	}
	require.NoError(t, order.Insert())

	require.NoError(t, DB.Model(&sourceSub).Update("amount_used", 500).Error)
	require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, `{"ok":1}`, PaymentProviderStripe, ""))

	var reloadedSource UserSubscription
	require.NoError(t, DB.First(&reloadedSource, sourceSub.Id).Error)
	assert.Equal(t, "active", reloadedSource.Status)
	var targetCount int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ? AND plan_id = ?", user.Id, targetPlan.Id).Count(&targetCount).Error)
	assert.Zero(t, targetCount)

	updatedUser := User{}
	require.NoError(t, DB.First(&updatedUser, user.Id).Error)
	assert.Equal(t, 1000+int(20.00*500000), updatedUser.Quota)
	reloadedOrder := GetSubscriptionOrderByTradeNo(order.TradeNo)
	require.NotNil(t, reloadedOrder)
	assert.Contains(t, reloadedOrder.ProviderPayload, "reason=upgrade_quote_changed")
}

func TestCompleteSubscriptionOrderFallsBackWhenSourceSubscriptionExpires(t *testing.T) {
	setupSubscriptionUpgradeTestDB(t)
	useUserCacheMiniRedis(t)

	user := User{
		Username: "expired-upgrade-source-user",
		Password: "unused",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    1000,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	sourcePlan := seedUpgradePlan(t, 9661, "Basic", 10.00, 1000, "basic", 0)
	targetPlan := seedUpgradePlan(t, 9662, "Pro", 30.00, 5000, "pro", 0)
	_, err := AdminBindSubscription(user.Id, sourcePlan.Id, "")
	require.NoError(t, err)

	var sourceSub UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, sourcePlan.Id).First(&sourceSub).Error)
	require.NoError(t, DB.Model(&sourceSub).Update("end_time", common.GetTimestamp()-1).Error)

	order := SubscriptionOrder{
		UserId:                    user.Id,
		PlanId:                    targetPlan.Id,
		Money:                     20.00,
		UpgradeFromSubscriptionId: sourceSub.Id,
		UpgradeCreditAmount:       10.00,
		TradeNo:                   "expired-upgrade-source",
		PaymentMethod:             PaymentMethodStripe,
		PaymentProvider:           PaymentProviderStripe,
		Status:                    common.TopUpStatusPending,
		CreateTime:                common.GetTimestamp(),
	}
	require.NoError(t, order.Insert())
	require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, `{"ok":1}`, PaymentProviderStripe, ""))

	var targetCount int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ? AND plan_id = ?", user.Id, targetPlan.Id).Count(&targetCount).Error)
	assert.Zero(t, targetCount)
	reloadedOrder := GetSubscriptionOrderByTradeNo(order.TradeNo)
	require.NotNil(t, reloadedOrder)
	assert.Contains(t, reloadedOrder.ProviderPayload, "reason=source_subscription_unavailable")
}
