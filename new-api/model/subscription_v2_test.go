package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSubscriptionV2ScopeMatchingAndMultiWindowPreConsumeSettleRefund(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())

	user := User{Username: "subv2-user", AffCode: "subv2-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 5000000}
	require.NoError(t, DB.Create(&user).Error)
	root := User{Username: "subv2-root", AffCode: "subv2-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, DB.Create(&root).Error)

	_, err := CreateRouteGroup(root.Id, RouteGroup{
		ID:          "claude-pool",
		DisplayName: "Claude",
		BaseRatio:   1,
		Visibility:  RouteGroupVisibilityPrivate,
	})
	require.NoError(t, err)

	plan := &SubscriptionPlan{
		Title:           "Claude Pro",
		PriceAmount:     20,
		DurationUnit:    SubscriptionDurationMonth,
		DurationValue:   1,
		Enabled:         true,
		PlanGroupKey:    "claude-series",
		TierLevel:       20,
		ScopeType:       SubscriptionScopeRouteGroups,
		RouteGroups:     []string{"claude-pool"},
		AllowedModels:   []string{"claude-*"},
		RenewalMode:     SubscriptionRenewalExtend,
		ExhaustedPolicy: SubscriptionExhaustedBlock,
		QuotaWindows: []QuotaWindowSpec{
			{Key: "5h", Label: "5h Burst", WindowType: SubscriptionWindowRolling5h, ResetMode: SubscriptionWindowResetFromFirstUse, DurationSeconds: 18000, QuotaLimit: 1000},
			{Key: "weekly", Label: "Weekly Cap", WindowType: SubscriptionWindowWeekly, ResetMode: SubscriptionWindowResetCalendar, QuotaLimit: 5000},
		},
	}
	require.NoError(t, DB.Create(plan).Error)

	_, err = AdminBindSubscription(user.Id, plan.Id, "test")
	require.NoError(t, err)

	// Before first use, 5h window has WindowStartAt == 0 and WindowResetAt == 0.
	var subs []UserSubscription
	require.NoError(t, DB.Where("user_id = ?", user.Id).Find(&subs).Error)
	require.Len(t, subs, 1)
	var wins []UserSubscriptionWindow
	require.NoError(t, DB.Where("user_subscription_id = ?", subs[0].Id).Order("window_key asc").Find(&wins).Error)
	require.Len(t, wins, 2)
	assert.EqualValues(t, 0, wins[0].WindowStartAt)
	assert.Greater(t, wins[1].WindowResetAt, int64(0))

	// Wrong route group or wrong model does not match.
	_, err = PreConsumeUserSubscriptionV2("req-miss-route", user.Id, "claude-3-7-sonnet", "default", 100)
	var subErr *SubscriptionPreConsumeError
	require.ErrorAs(t, err, &subErr)
	assert.Equal(t, "no_matching_subscription", subErr.Reason)
	assert.True(t, subErr.AllowWalletFallback)

	_, err = PreConsumeUserSubscriptionV2("req-miss-model", user.Id, "gpt-4o", "claude-pool", 100)
	require.ErrorAs(t, err, &subErr)
	assert.Equal(t, "no_matching_subscription", subErr.Reason)

	// Matching request activates 5h window from first use and reserves 600 in both windows.
	res, err := PreConsumeUserSubscriptionV2("req-hit-1", user.Id, "claude-3-7-sonnet@latest", "claude-pool", 600)
	require.NoError(t, err)
	assert.Equal(t, subs[0].Id, res.UserSubscriptionId)
	assert.EqualValues(t, 600, res.PreConsumed)

	// Idempotent replay returns exact same result without double-consuming.
	replay, err := PreConsumeUserSubscriptionV2("req-hit-1", user.Id, "claude-3-7-sonnet@latest", "claude-pool", 600)
	require.NoError(t, err)
	assert.EqualValues(t, 600, replay.PreConsumed)

	require.NoError(t, DB.Where("user_subscription_id = ?", subs[0].Id).Order("window_key asc").Find(&wins).Error)
	assert.Greater(t, wins[0].WindowStartAt, int64(0))
	assert.EqualValues(t, wins[0].WindowStartAt+18000, wins[0].WindowResetAt)
	assert.EqualValues(t, 600, wins[0].QuotaUsed)
	assert.EqualValues(t, 600, wins[1].QuotaUsed)

	// Next request needing 500 exceeds 5h remaining (400) and blocks wallet fallback per ExhaustedPolicy=block.
	_, err = PreConsumeUserSubscriptionV2("req-block-1", user.Id, "claude-3-7-sonnet", "claude-pool", 500)
	require.ErrorAs(t, err, &subErr)
	assert.Equal(t, "window_exhausted", subErr.Reason)
	assert.Equal(t, "5h", subErr.BlockedByWindowKey)
	assert.False(t, subErr.AllowWalletFallback)

	// Streaming settle overage (+500 -> 1100 used on 1000 limit) is recorded accurately without error.
	require.NoError(t, SettleSubscriptionV2Delta("req-hit-1", subs[0].Id, 500))
	require.NoError(t, DB.Where("user_subscription_id = ?", subs[0].Id).Order("window_key asc").Find(&wins).Error)
	assert.EqualValues(t, 1100, wins[0].QuotaUsed)
	assert.EqualValues(t, 1100, wins[1].QuotaUsed)

	// Refund on a new request rolls back cleanly, even after 5h window rolls over.
	require.NoError(t, DB.Model(&wins[0]).Updates(map[string]any{
		"window_start_at": time.Now().Unix() - 20000,
		"window_reset_at": time.Now().Unix() - 10,
	}).Error)
	res2, err := PreConsumeUserSubscriptionV2("req-hit-2", user.Id, "claude-3-7-sonnet", "claude-pool", 300)
	require.NoError(t, err)
	assert.EqualValues(t, 300, res2.PreConsumed)
	require.NoError(t, RefundSubscriptionPreConsumeV2("req-hit-2"))
	require.NoError(t, DB.Where("user_subscription_id = ?", subs[0].Id).Order("window_key asc").Find(&wins).Error)
	assert.EqualValues(t, 0, wins[0].QuotaUsed)
	assert.EqualValues(t, 1100, wins[1].QuotaUsed)
}

func TestSubscriptionV2RenewalExtendVsStackAndSeriesUpgrade(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())

	user := User{Username: "renew-user", AffCode: "renew-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 200 * 500000}
	require.NoError(t, DB.Create(&user).Error)

	starter := &SubscriptionPlan{
		Title:         "Starter",
		PriceAmount:   10,
		DurationUnit:  SubscriptionDurationDay,
		DurationValue: 30,
		Enabled:       true,
		PlanGroupKey:  "coding",
		TierLevel:     10,
		RenewalMode:   SubscriptionRenewalExtend,
	}
	pro := &SubscriptionPlan{
		Title:         "Pro",
		PriceAmount:   30,
		DurationUnit:  SubscriptionDurationDay,
		DurationValue: 30,
		Enabled:       true,
		PlanGroupKey:  "coding",
		TierLevel:     20,
		RenewalMode:   SubscriptionRenewalExtend,
	}
	addon := &SubscriptionPlan{
		Title:         "Quota Pack",
		PriceAmount:   5,
		DurationUnit:  SubscriptionDurationDay,
		DurationValue: 30,
		Enabled:       true,
		TotalAmount:   500000,
		RenewalMode:   SubscriptionRenewalStack,
	}
	for _, p := range []*SubscriptionPlan{starter, pro, addon} {
		require.NoError(t, DB.Create(p).Error)
	}

	// First purchase Starter.
	require.NoError(t, PurchaseSubscriptionWithBalanceV2(user.Id, starter.Id, "", 0))
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, starter.Id).First(&sub).Error)
	firstEnd := sub.EndTime

	// Second purchase of same extend plan automatically extends EndTime instead of creating duplicate row.
	preview, err := PreviewSubscriptionCheckout(user.Id, starter.Id, "", 0)
	require.NoError(t, err)
	assert.Equal(t, SubscriptionActionRenew, preview.ActionType)
	assert.Equal(t, sub.Id, preview.TargetSubscriptionId)
	assert.Greater(t, preview.NewEndTime, firstEnd)

	require.NoError(t, PurchaseSubscriptionWithBalanceV2(user.Id, starter.Id, SubscriptionActionRenew, sub.Id))
	var count int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ? AND plan_id = ?", user.Id, starter.Id).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.Greater(t, sub.EndTime, firstEnd+29*86400)

	// Upgrade Starter -> Pro in same series.
	upPreview, err := PreviewSubscriptionCheckout(user.Id, pro.Id, SubscriptionActionUpgrade, sub.Id)
	require.NoError(t, err)
	assert.Equal(t, SubscriptionActionUpgrade, upPreview.ActionType)
	assert.Greater(t, upPreview.CreditAmount, 9.0)
	require.NoError(t, PurchaseSubscriptionWithBalanceV2(user.Id, pro.Id, SubscriptionActionUpgrade, sub.Id))
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.Equal(t, "upgraded", sub.Status)

	// Stack plan creates multiple active subscriptions.
	require.NoError(t, PurchaseSubscriptionWithBalanceV2(user.Id, addon.Id, "", 0))
	require.NoError(t, PurchaseSubscriptionWithBalanceV2(user.Id, addon.Id, "", 0))
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ? AND plan_id = ? AND status = ?", user.Id, addon.Id, "active").Count(&count).Error)
	assert.EqualValues(t, 2, count)
}

func TestSubscriptionWindowResetDoesNotRefundNewUsage(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())
	user := User{Username: "window-reset", AffCode: "window-reset"}
	require.NoError(t, DB.Create(&user).Error)
	plan := SubscriptionPlan{
		Title: "Daily", Enabled: true, DurationUnit: SubscriptionDurationMonth, DurationValue: 1,
		QuotaWindows: []QuotaWindowSpec{{Key: "daily", WindowType: SubscriptionWindowDaily, QuotaLimit: 1000}},
	}
	require.NoError(t, DB.Create(&plan).Error)
	_, err := AdminBindSubscription(user.Id, plan.Id, "test")
	require.NoError(t, err)
	old, err := PreConsumeUserSubscriptionV2("old-window-request", user.Id, "model", "default", 100)
	require.NoError(t, err)
	_, err = AdminResetUserSubscriptionWindows(old.UserSubscriptionId, []string{"daily"}, false)
	require.NoError(t, err)
	_, err = PreConsumeUserSubscriptionV2("new-window-request", user.Id, "model", "default", 250)
	require.NoError(t, err)
	require.NoError(t, RefundSubscriptionPreConsumeV2("old-window-request"))
	var window UserSubscriptionWindow
	require.NoError(t, DB.Where("user_subscription_id = ?", old.UserSubscriptionId).First(&window).Error)
	assert.EqualValues(t, 250, window.QuotaUsed)
}

func TestSubscriptionOrderRechecksEligibilityBeforeFulfillment(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())
	user := User{Username: "paid-order", AffCode: "paid-order"}
	require.NoError(t, DB.Create(&user).Error)
	plan := SubscriptionPlan{
		Title: "Limited", Enabled: true, DurationUnit: SubscriptionDurationMonth, DurationValue: 1,
		PriceAmount: 2, MaxActivePerUser: 1,
	}
	require.NoError(t, DB.Create(&plan).Error)
	for _, tradeNo := range []string{"first-paid", "second-paid"} {
		order := SubscriptionOrder{
			UserId: user.Id, PlanId: plan.Id, TradeNo: tradeNo, Money: plan.PriceAmount,
			ActionType: SubscriptionActionPurchase, Status: common.TopUpStatusPending,
			PaymentProvider: PaymentProviderStripe, PaymentMethod: PaymentMethodStripe,
		}
		require.NoError(t, order.InsertForCheckout())
	}
	for _, tradeNo := range []string{"first-paid", "second-paid", "second-paid"} {
		require.NoError(t, CompleteSubscriptionOrder(tradeNo, "", PaymentProviderStripe, ""))
	}
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, plan.Id).First(&sub).Error)
	count, err := CountUserSubscriptionsByPlan(user.Id, plan.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, count)
	credit, err := calcSubscriptionBalanceQuota(plan.PriceAmount)
	require.NoError(t, err)
	require.NoError(t, DB.First(&user, user.Id).Error)
	assert.Equal(t, credit, user.Quota)
	assert.Contains(t, GetSubscriptionOrderByTradeNo("second-paid").ProviderPayload, "checkout_fallback=wallet_credit")

	renew := SubscriptionOrder{
		UserId: user.Id, PlanId: plan.Id, TradeNo: "expired-renewal", Money: plan.PriceAmount,
		ActionType: SubscriptionActionRenew, TargetSubscriptionId: sub.Id, Status: common.TopUpStatusPending,
		PaymentProvider: PaymentProviderStripe, PaymentMethod: PaymentMethodStripe,
	}
	require.NoError(t, renew.InsertForCheckout())
	require.NoError(t, DB.Model(&sub).Update("end_time", GetDBTimestamp()-1).Error)
	require.NoError(t, CompleteSubscriptionOrder(renew.TradeNo, "", PaymentProviderStripe, ""))
	require.NoError(t, DB.First(&user, user.Id).Error)
	assert.Equal(t, 2*credit, user.Quota)
	assert.Contains(t, GetSubscriptionOrderByTradeNo(renew.TradeNo).ProviderPayload, "renewal_target_unavailable")
}
