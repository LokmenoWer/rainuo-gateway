package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// These older fixtures put test plans into their own named groups.
func setupSubscriptionGroupBindings(t *testing.T, db *gorm.DB) {
	t.Helper()
	require.NoError(t, MigrateGroupManagement(db))
	require.NoError(t, db.AutoMigrate(&Option{}))
	ratios := `{"default":1,"basic":1,"vip":1,"svip":1,"pro":1,"max":1,"free":1,"free-clause":1,"group-a":1,"group-b":1,"group-c":1,"downgrade":1,"expired":1,"manual":1,"tier1":1,"tier2":1,"tier3":1}`
	require.NoError(t, db.Save(&Option{Key: "GroupRatio", Value: ratios}).Error)
	t.Cleanup(func() { require.NoError(t, db.Delete(&Option{Key: "GroupRatio"}).Error) })
}

func setupSubscriptionGroupTestDB(t *testing.T) {
	t.Helper()
	truncateTables(t)
	setupSubscriptionGroupBindings(t, DB)
	require.NoError(t, DB.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}, &SubscriptionPreConsumeRecord{}))
	require.NoError(t, PurgeSubscriptionPlanCache())
	t.Cleanup(func() {
		DB.Exec("DELETE FROM subscription_pre_consume_records")
		_ = PurgeSubscriptionPlanCache()
	})
}

func seedGroupPlan(t *testing.T, id int, title string, upgradeGroup string, totalAmount int64, allowOverflow bool) *SubscriptionPlan {
	t.Helper()
	plan := &SubscriptionPlan{
		Id:                  id,
		Title:               title,
		PriceAmount:         10,
		DurationUnit:        SubscriptionDurationMonth,
		DurationValue:       1,
		TotalAmount:         totalAmount,
		UpgradeGroup:        upgradeGroup,
		AllowWalletOverflow: common.GetPointer(allowOverflow),
		QuotaResetPeriod:    SubscriptionResetNever,
		Enabled:             true,
	}
	require.NoError(t, DB.Create(plan).Error)
	return plan
}

func seedGroupUserSub(t *testing.T, id int, userID int, planID int, upgradeGroup string, totalAmount int64, usedAmount int64, allowOverflow bool, status string, endOffset int64) *UserSubscription {
	t.Helper()
	now := GetDBTimestamp()
	sub := &UserSubscription{
		Id:                  id,
		UserId:              userID,
		PlanId:              planID,
		AmountTotal:         totalAmount,
		AmountUsed:          usedAmount,
		StartTime:           now - 3600,
		EndTime:             now + endOffset,
		Status:              status,
		UpgradeGroup:        upgradeGroup,
		AllowWalletOverflow: allowOverflow,
	}
	require.NoError(t, DB.Create(sub).Error)
	return sub
}

func TestSubscriptionMatchesGroup(t *testing.T) {
	tests := []struct {
		name         string
		upgradeGroup string
		requestGroup string
		want         bool
	}{
		{name: "universal matches empty", upgradeGroup: "", requestGroup: "", want: true},
		{name: "universal matches free", upgradeGroup: "", requestGroup: "free", want: true},
		{name: "universal whitespace matches vip", upgradeGroup: "  ", requestGroup: "vip", want: true},
		{name: "exact match", upgradeGroup: "free", requestGroup: "free", want: true},
		{name: "trimmed match", upgradeGroup: " free ", requestGroup: " free ", want: true},
		{name: "group bound rejects different group", upgradeGroup: "free", requestGroup: "vip", want: false},
		{name: "group bound rejects prefix sibling", upgradeGroup: "free", requestGroup: "free-clause", want: false},
		{name: "group bound rejects empty request group", upgradeGroup: "free", requestGroup: "", want: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, SubscriptionMatchesGroup(tc.upgradeGroup, tc.requestGroup))
		})
	}
}

func TestHasActiveUserSubscriptionForGroup(t *testing.T) {
	setupSubscriptionGroupTestDB(t)

	_, err := HasActiveUserSubscriptionForGroup(0, "free")
	require.Error(t, err)

	seedGroupPlan(t, 8101, "Free Plan", "free", 0, false)
	seedGroupPlan(t, 8102, "Free Clause Plan", "free-clause", 1000, true)
	seedGroupPlan(t, 8103, "Expired VIP", "vip", 1000, true)

	seedGroupUserSub(t, 8201, 401, 8101, "free", 0, 0, false, "active", 86400)
	seedGroupUserSub(t, 8202, 401, 8102, "free-clause", 1000, 0, true, "active", 86400)
	seedGroupUserSub(t, 8203, 401, 8103, "vip", 1000, 0, true, "active", -10)
	seedGroupUserSub(t, 8204, 401, 8103, "vip", 1000, 0, true, "cancelled", 86400)

	hasFree, err := HasActiveUserSubscriptionForGroup(401, "free")
	require.NoError(t, err)
	assert.True(t, hasFree)

	hasClause, err := HasActiveUserSubscriptionForGroup(401, "free-clause")
	require.NoError(t, err)
	assert.True(t, hasClause)

	hasVIP, err := HasActiveUserSubscriptionForGroup(401, "vip")
	require.NoError(t, err)
	assert.False(t, hasVIP)

	// Universal subscription matches any group.
	seedGroupPlan(t, 8104, "Universal Plan", "", 5000, true)
	seedGroupUserSub(t, 8205, 402, 8104, "", 5000, 0, true, "active", 86400)

	hasVIPForUniversal, err := HasActiveUserSubscriptionForGroup(402, "vip")
	require.NoError(t, err)
	assert.True(t, hasVIPForUniversal)

	hasDefaultForUniversal, err := HasActiveUserSubscriptionForGroup(402, "default")
	require.NoError(t, err)
	assert.True(t, hasDefaultForUniversal)
}

func TestUserActiveSubscriptionsAllowWalletOverflowForGroup(t *testing.T) {
	setupSubscriptionGroupTestDB(t)

	_, err := UserActiveSubscriptionsAllowWalletOverflowForGroup(0, "free")
	require.Error(t, err)

	seedGroupPlan(t, 8301, "Strict Free", "free", 100, false)
	seedGroupPlan(t, 8302, "Overflow Clause", "free-clause", 100, true)
	seedGroupUserSub(t, 8401, 501, 8301, "free", 100, 100, false, "active", 86400)
	seedGroupUserSub(t, 8402, 501, 8302, "free-clause", 100, 100, true, "active", 86400)

	allowFree, err := UserActiveSubscriptionsAllowWalletOverflowForGroup(501, "free")
	require.NoError(t, err)
	assert.False(t, allowFree)

	allowClause, err := UserActiveSubscriptionsAllowWalletOverflowForGroup(501, "free-clause")
	require.NoError(t, err)
	assert.True(t, allowClause)

	allowVIP, err := UserActiveSubscriptionsAllowWalletOverflowForGroup(501, "vip")
	require.NoError(t, err)
	assert.True(t, allowVIP)

	// Universal strict subscription blocks wallet overflow for every group.
	seedGroupPlan(t, 8303, "Strict Universal", "", 100, false)
	seedGroupUserSub(t, 8403, 502, 8303, "", 100, 100, false, "active", 86400)

	allowUniversalVIP, err := UserActiveSubscriptionsAllowWalletOverflowForGroup(502, "vip")
	require.NoError(t, err)
	assert.False(t, allowUniversalVIP)
}

func TestPreConsumeUserSubscriptionGroupFiltering(t *testing.T) {
	t.Run("free unlimited sub matches free and rejects vip", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		seedGroupPlan(t, 8501, "Free Unlimited", "free", 0, false)
		seedGroupUserSub(t, 8601, 601, 8501, "free", 0, 0, false, "active", 86400)

		// No active subs at all.
		_, err := PreConsumeUserSubscription("req-no-sub", 699, "gpt-test", "free", 0, 50)
		require.ErrorIs(t, err, ErrNoActiveSubscription)

		// Mismatched group returns ErrNoActiveSubscriptionForGroup without consuming.
		_, err = PreConsumeUserSubscription("req-vip-reject", 601, "gpt-test", "vip", 0, 50)
		require.ErrorIs(t, err, ErrNoActiveSubscriptionForGroup)

		// Matching group succeeds and exposes UpgradeGroup.
		res, err := PreConsumeUserSubscription("req-free-ok", 601, "gpt-test", "free", 0, 50)
		require.NoError(t, err)
		assert.Equal(t, 8601, res.UserSubscriptionId)
		assert.Equal(t, "free", res.UpgradeGroup)
		assert.EqualValues(t, 50, res.AmountUsedAfter)

		// Idempotent replay also preserves UpgradeGroup.
		replay, err := PreConsumeUserSubscription("req-free-ok", 601, "gpt-test", "free", 0, 50)
		require.NoError(t, err)
		assert.Equal(t, "free", replay.UpgradeGroup)
		assert.EqualValues(t, 50, replay.AmountUsedAfter)
	})

	t.Run("universal sub matches any group", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		seedGroupPlan(t, 8502, "Universal", "", 1000, true)
		seedGroupUserSub(t, 8602, 602, 8502, "", 1000, 0, true, "active", 86400)

		resVIP, err := PreConsumeUserSubscription("req-uni-vip", 602, "gpt-test", "vip", 0, 100)
		require.NoError(t, err)
		assert.Equal(t, 8602, resVIP.UserSubscriptionId)
		assert.Equal(t, "", resVIP.UpgradeGroup)
		assert.EqualValues(t, 100, resVIP.AmountUsedAfter)

		resDefault, err := PreConsumeUserSubscription("req-uni-default", 602, "gpt-test", "default", 0, 200)
		require.NoError(t, err)
		assert.Equal(t, 8602, resDefault.UserSubscriptionId)
		assert.Equal(t, "", resDefault.UpgradeGroup)
		assert.EqualValues(t, 300, resDefault.AmountUsedAfter)
	})

	t.Run("dual subs free and free-clause match exact and skip both on vip", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		seedGroupPlan(t, 8503, "Free", "free", 500, false)
		seedGroupPlan(t, 8504, "Free Clause", "free-clause", 500, false)
		seedGroupUserSub(t, 8603, 603, 8503, "free", 500, 0, false, "active", 3600)
		seedGroupUserSub(t, 8604, 603, 8504, "free-clause", 500, 0, false, "active", 7200)

		resClause, err := PreConsumeUserSubscription("req-clause", 603, "gpt-test", "free-clause", 0, 120)
		require.NoError(t, err)
		assert.Equal(t, 8604, resClause.UserSubscriptionId)
		assert.Equal(t, "free-clause", resClause.UpgradeGroup)

		resFree, err := PreConsumeUserSubscription("req-free", 603, "gpt-test", "free", 0, 80)
		require.NoError(t, err)
		assert.Equal(t, 8603, resFree.UserSubscriptionId)
		assert.Equal(t, "free", resFree.UpgradeGroup)

		_, err = PreConsumeUserSubscription("req-vip", 603, "gpt-test", "vip", 0, 50)
		require.ErrorIs(t, err, ErrNoActiveSubscriptionForGroup)
	})

	t.Run("matched group with exhausted quota returns ErrSubscriptionQuotaInsufficient", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		seedGroupPlan(t, 8505, "Small Free", "free", 100, false)
		seedGroupUserSub(t, 8605, 604, 8505, "free", 100, 90, false, "active", 86400)

		_, err := PreConsumeUserSubscription("req-over-quota", 604, "gpt-test", "free", 0, 50)
		require.ErrorIs(t, err, ErrSubscriptionQuotaInsufficient)
	})
}

func TestSubscriptionPrerequisiteAndOverlappingGroups(t *testing.T) {
	for _, removeOlderFirst := range []bool{true, false} {
		t.Run(map[bool]string{true: "base_expires_first", false: "upgrade_cancelled_first"}[removeOlderFirst], func(t *testing.T) {
			setupSubscriptionGroupTestDB(t)
			user := User{Username: "upgrade", Group: "default", Quota: 500}
			require.NoError(t, DB.Create(&user).Error)
			base := seedGroupPlan(t, 8610, "Basic", "basic", 100, true)
			pro := seedGroupPlan(t, 8611, "Pro", "pro", 200, true)
			pro.RequiredPlanId = base.Id
			pro.PriceAmount = 0
			require.NoError(t, DB.Save(pro).Error)
			require.ErrorContains(t, PurchaseSubscriptionWithBalance(user.Id, pro.Id), "Requires active plan")
			require.NoError(t, pro.ValidatePrerequisite(DB))
			base.RequiredPlanId = pro.Id
			require.ErrorContains(t, base.ValidatePrerequisite(DB), "Invalid prerequisite")
			base.RequiredPlanId = 0
			_, err := AdminBindSubscription(user.Id, base.Id, "")
			require.NoError(t, err)
			require.NoError(t, PurchaseSubscriptionWithBalance(user.Id, pro.Id))
			groups, err := ActiveSubscriptionGroups(user.Id)
			require.NoError(t, err)
			require.ElementsMatch(t, []string{"basic", "pro"}, groups)
			var first, second UserSubscription
			require.NoError(t, DB.Where("plan_id = ?", base.Id).First(&first).Error)
			require.NoError(t, DB.Where("plan_id = ?", pro.Id).First(&second).Error)
			if removeOlderFirst {
				require.NoError(t, DB.Model(&first).Update("end_time", common.GetTimestamp()-1).Error)
				require.ErrorContains(t, pro.CheckPurchasePrerequisite(DB, user.Id), "Requires active plan")
				_, err := ExpireDueSubscriptions(10)
				require.NoError(t, err)
				groups, err := ActiveSubscriptionGroups(user.Id)
				require.NoError(t, err)
				require.Equal(t, []string{"pro"}, groups)
				_, err = AdminInvalidateUserSubscription(second.Id)
				require.NoError(t, err)
			} else {
				_, err := AdminInvalidateUserSubscription(second.Id)
				require.NoError(t, err)
				groups, err := ActiveSubscriptionGroups(user.Id)
				require.NoError(t, err)
				require.Equal(t, []string{"basic"}, groups)
				_, err = AdminDeleteUserSubscription(first.Id)
				require.NoError(t, err)
			}
			// v2: users.group stays "default" throughout; active subscription groups become empty.
			group, err := GetUserGroup(user.Id, true)
			require.NoError(t, err)
			require.Equal(t, "default", group)
			groups, err = ActiveSubscriptionGroups(user.Id)
			require.NoError(t, err)
			require.Empty(t, groups)
		})
	}
}

func TestPaidUpgradeStillCompletesOnceAfterPrerequisiteExpires(t *testing.T) {
	setupSubscriptionGroupTestDB(t)
	insertUserForPaymentGuardTest(t, 381, 0)
	base := seedGroupPlan(t, 8811, "Basic", "basic", 100, true)
	pro := seedGroupPlan(t, 8812, "Pro", "pro", 200, true)
	pro.RequiredPlanId = base.Id
	require.NoError(t, DB.Save(pro).Error)
	before := seedGroupUserSub(t, 8821, 381, base.Id, "basic", 100, 0, true, "active", 3600)
	require.NoError(t, pro.CheckPurchasePrerequisite(DB, 381))
	order := SubscriptionOrder{UserId: 381, PlanId: pro.Id, TradeNo: "paid-upgrade", PaymentProvider: PaymentProviderStripe, PaymentMethod: PaymentMethodStripe, Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	require.NoError(t, DB.Model(before).Update("end_time", common.GetTimestamp()-1).Error)
	require.Error(t, pro.CheckPurchasePrerequisite(DB, 381))
	for range 2 {
		require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "", PaymentProviderStripe, ""))
	}
	count, err := CountUserSubscriptionsByPlan(381, pro.Id)
	require.NoError(t, err)
	require.EqualValues(t, 1, count)
}

func TestDbTimestampNilGuard(t *testing.T) {
	ts := dbTimestamp(nil)
	assert.Greater(t, ts, int64(0))
}

func TestSubscriptionPrerequisitePlanTitleErrorAndAdminBypass(t *testing.T) {
	setupSubscriptionGroupTestDB(t)
	user := User{Username: "prereq-title-user", Group: "default", Quota: 500000}
	require.NoError(t, DB.Create(&user).Error)

	base := seedGroupPlan(t, 8901, "Starter Pack", "starter", 100, true)
	pro := seedGroupPlan(t, 8902, "Pro Pack", "pro", 200, true)
	pro.RequiredPlanId = base.Id
	pro.PriceAmount = 0
	require.NoError(t, DB.Save(pro).Error)
	InvalidateSubscriptionPlanCache(base.Id)
	InvalidateSubscriptionPlanCache(pro.Id)

	// Missing prerequisite returns *common.Message with the plan's title.
	err := PurchaseSubscriptionWithBalance(user.Id, pro.Id)
	require.Error(t, err)
	var msg *common.Message
	require.ErrorAs(t, err, &msg)
	assert.Equal(t, "Requires active plan {{plan}}", msg.Key)
	assert.Equal(t, "Starter Pack", msg.Params["plan"])

	// When required plan row is missing, falls back to #<id>.
	orphan := seedGroupPlan(t, 8903, "Orphan Pro", "pro", 200, true)
	orphan.RequiredPlanId = 999999
	orphan.PriceAmount = 0
	require.NoError(t, DB.Save(orphan).Error)
	InvalidateSubscriptionPlanCache(orphan.Id)
	err = PurchaseSubscriptionWithBalance(user.Id, orphan.Id)
	require.ErrorAs(t, err, &msg)
	assert.Equal(t, "#999999", msg.Params["plan"])

	// AdminBindSubscription bypasses prerequisite check even when user has no Starter Pack.
	notice, err := AdminBindSubscription(user.Id, pro.Id, "admin-bypass")
	require.NoError(t, err)
	assert.Nil(t, notice)
	group, err := GetUserGroup(user.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "default", group)
	subGroups, err := ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"pro"}, subGroups)
}

func TestSubscriptionBatchExpirationAndStaleUnsweptOnAdminCancel(t *testing.T) {
	t.Run("batch expiration splices multiple due subs in order", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		user := User{Username: "batch-exp-user", Group: "default", Quota: 0}
		require.NoError(t, DB.Create(&user).Error)

		p1 := seedGroupPlan(t, 8911, "Tier1", "tier1", 100, true)
		p2 := seedGroupPlan(t, 8912, "Tier2", "tier2", 200, true)
		p3 := seedGroupPlan(t, 8913, "Tier3", "tier3", 300, true)

		_, err := AdminBindSubscription(user.Id, p1.Id, "")
		require.NoError(t, err)
		_, err = AdminBindSubscription(user.Id, p2.Id, "")
		require.NoError(t, err)
		_, err = AdminBindSubscription(user.Id, p3.Id, "")
		require.NoError(t, err)

		var sub1, sub2, sub3 UserSubscription
		require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, p1.Id).First(&sub1).Error)
		require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, p2.Id).First(&sub2).Error)
		require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, p3.Id).First(&sub3).Error)

		now := GetDBTimestamp()
		// Make sub2 expire even earlier than sub1, both due; sub3 remains active.
		require.NoError(t, DB.Model(&sub2).Update("end_time", now-200).Error)
		require.NoError(t, DB.Model(&sub1).Update("end_time", now-100).Error)

		expired, err := ExpireDueSubscriptions(10)
		require.NoError(t, err)
		assert.Equal(t, 2, expired)

		require.NoError(t, DB.First(&sub1, sub1.Id).Error)
		require.NoError(t, DB.First(&sub2, sub2.Id).Error)
		require.NoError(t, DB.First(&sub3, sub3.Id).Error)
		assert.Equal(t, "expired", sub1.Status)
		assert.Equal(t, "expired", sub2.Status)
		assert.Equal(t, "active", sub3.Status)

		group, err := GetUserGroup(user.Id, true)
		require.NoError(t, err)
		assert.Equal(t, "default", group)
		subGroups, err := ActiveSubscriptionGroups(user.Id)
		require.NoError(t, err)
		assert.Equal(t, []string{"tier3"}, subGroups)

		// Now expire sub3 -> active subscription groups become empty; users.group stays default.
		require.NoError(t, DB.Model(&sub3).Update("end_time", now-10).Error)
		expired, err = ExpireDueSubscriptions(10)
		require.NoError(t, err)
		assert.Equal(t, 1, expired)

		group, err = GetUserGroup(user.Id, true)
		require.NoError(t, err)
		assert.Equal(t, "default", group)
		subGroups, err = ActiveSubscriptionGroups(user.Id)
		require.NoError(t, err)
		assert.Empty(t, subGroups)
	})

	t.Run("admin cancel sweeps stale unswept due sub and revokes subscription route", func(t *testing.T) {
		setupSubscriptionGroupTestDB(t)
		user := User{Username: "stale-cancel-user", Group: "default", Quota: 0}
		require.NoError(t, DB.Create(&user).Error)

		basic := seedGroupPlan(t, 8921, "Basic", "basic", 100, true)
		pro := seedGroupPlan(t, 8922, "Pro", "pro", 200, true)

		_, err := AdminBindSubscription(user.Id, basic.Id, "")
		require.NoError(t, err)
		_, err = AdminBindSubscription(user.Id, pro.Id, "")
		require.NoError(t, err)

		var subBasic, subPro UserSubscription
		require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, basic.Id).First(&subBasic).Error)
		require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, pro.Id).First(&subPro).Error)

		// Mark basic past end_time without sweeping status="expired".
		now := GetDBTimestamp()
		require.NoError(t, DB.Model(&subBasic).Update("end_time", now-60).Error)

		// Cancelling Pro must first expire stale Basic and remove both from active subscription groups.
		notice, err := AdminInvalidateUserSubscription(subPro.Id)
		require.NoError(t, err)
		assert.Nil(t, notice)

		require.NoError(t, DB.First(&subBasic, subBasic.Id).Error)
		require.NoError(t, DB.First(&subPro, subPro.Id).Error)
		assert.Equal(t, "expired", subBasic.Status)
		assert.Equal(t, "cancelled", subPro.Status)

		group, err := GetUserGroup(user.Id, true)
		require.NoError(t, err)
		assert.Equal(t, "default", group)
		subGroups, err := ActiveSubscriptionGroups(user.Id)
		require.NoError(t, err)
		assert.Empty(t, subGroups)
	})
}

func TestSubscriptionManualGroupChangePreservedOnDowngrade(t *testing.T) {
	setupSubscriptionGroupTestDB(t)
	user := User{Username: "manual-group-user", Group: "default", Quota: 0}
	require.NoError(t, DB.Create(&user).Error)

	basic := seedGroupPlan(t, 8931, "Basic", "basic", 100, true)
	pro := seedGroupPlan(t, 8932, "Pro", "pro", 200, true)

	_, err := AdminBindSubscription(user.Id, basic.Id, "")
	require.NoError(t, err)

	// Admin manually changes user's group to vip-manual after basic sub was bound.
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("group", "vip-manual").Error)

	// Now user gets Pro sub; users.group stays vip-manual.
	_, err = AdminBindSubscription(user.Id, pro.Id, "")
	require.NoError(t, err)

	var subPro UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, pro.Id).First(&subPro).Error)
	assert.Equal(t, "vip-manual", func() string {
		g, _ := GetUserGroup(user.Id, true)
		return g
	}())

	// Cancelling Pro leaves manual admin group intact and keeps basic subscription active.
	notice, err := AdminInvalidateUserSubscription(subPro.Id)
	require.NoError(t, err)
	assert.Nil(t, notice)

	group, err := GetUserGroup(user.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "vip-manual", group)
	subGroups, err := ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"basic"}, subGroups)
}
