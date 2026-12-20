package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupSubscriptionPaymentControllerTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	confirmPaymentComplianceForTest(t)

	prevDB := model.DB
	prevLogDB := model.LOG_DB
	prevType := common.MainDatabaseType()
	prevRedis := common.RedisEnabled
	prevMemCache := common.MemoryCacheEnabled

	prevEpayID := operation_setting.EpayId
	prevEpayKey := operation_setting.EpayKey
	prevPayAddr := operation_setting.PayAddress
	prevStripeSecret := setting.StripeApiSecret
	prevStripeWebhook := setting.StripeWebhookSecret
	prevCreemSecret := setting.CreemWebhookSecret
	prevCreemTestMode := setting.CreemTestMode
	prevWaffoMerchant := setting.WaffoPancakeMerchantID
	prevWaffoKey := setting.WaffoPancakePrivateKey

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)

	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.SubscriptionPlan{},
		&model.UserSubscription{},
		&model.SubscriptionOrder{},
	))

	model.DB = db
	model.LOG_DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	require.NoError(t, model.PurgeSubscriptionPlanCache())

	operation_setting.PayAddress = "https://epay.example.com"
	operation_setting.EpayId = "1001"
	operation_setting.EpayKey = "epay-secret"
	setting.StripeApiSecret = "sk_test_123456"
	setting.StripeWebhookSecret = "whsec_test_123456"
	setting.CreemTestMode = true
	setting.CreemWebhookSecret = "creem_secret"
	setting.WaffoPancakeMerchantID = "wp_merchant"
	setting.WaffoPancakePrivateKey = "wp_private_key"

	t.Cleanup(func() {
		_ = model.PurgeSubscriptionPlanCache()
		model.DB = prevDB
		model.LOG_DB = prevLogDB
		common.SetMainDatabaseType(prevType)
		common.RedisEnabled = prevRedis
		common.MemoryCacheEnabled = prevMemCache
		operation_setting.EpayId = prevEpayID
		operation_setting.EpayKey = prevEpayKey
		operation_setting.PayAddress = prevPayAddr
		setting.StripeApiSecret = prevStripeSecret
		setting.StripeWebhookSecret = prevStripeWebhook
		setting.CreemWebhookSecret = prevCreemSecret
		setting.CreemTestMode = prevCreemTestMode
		setting.WaffoPancakeMerchantID = prevWaffoMerchant
		setting.WaffoPancakePrivateKey = prevWaffoKey
		_ = sqlDB.Close()
	})
	return db
}

func seedPaymentControllerUser(t *testing.T, db *gorm.DB, id int, username string) *model.User {
	t.Helper()
	user := &model.User{
		Id:       id,
		Username: username,
		Password: "password-placeholder",
		Email:    username + "@example.com",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		AffCode:  "aff-" + username,
	}
	require.NoError(t, db.Create(user).Error)
	return user
}

func TestPaymentControllersRejectMissingPrerequisiteWithoutCreatingOrders(t *testing.T) {
	db := setupSubscriptionPaymentControllerTestDB(t)
	user := seedPaymentControllerUser(t, db, 1001, "prereq-user")

	basePlan := &model.SubscriptionPlan{
		Id:            1,
		Title:         "Starter Base",
		PriceAmount:   10,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
		Enabled:       true,
	}
	gatedPlan := &model.SubscriptionPlan{
		Id:                    2,
		Title:                 "Pro Addon",
		PriceAmount:           25,
		Currency:              "USD",
		DurationUnit:          model.SubscriptionDurationMonth,
		DurationValue:         1,
		TotalAmount:           2000,
		RequiredPlanId:        1,
		StripePriceId:         "price_pro_addon",
		CreemProductId:        "prod_pro_addon",
		WaffoPancakeProductId: "wp_pro_addon",
		Enabled:               true,
	}
	require.NoError(t, db.Create(basePlan).Error)
	require.NoError(t, db.Create(gatedPlan).Error)

	cases := []struct {
		name    string
		target  string
		body    any
		handler func(*gin.Context)
	}{
		{
			name:    "epay",
			target:  "/api/subscription/epay/pay",
			body:    map[string]any{"plan_id": gatedPlan.Id, "payment_method": "alipay"},
			handler: SubscriptionRequestEpay,
		},
		{
			name:    "stripe",
			target:  "/api/subscription/stripe/pay",
			body:    map[string]any{"plan_id": gatedPlan.Id},
			handler: SubscriptionRequestStripePay,
		},
		{
			name:    "creem",
			target:  "/api/subscription/creem/pay",
			body:    map[string]any{"plan_id": gatedPlan.Id},
			handler: SubscriptionRequestCreemPay,
		},
		{
			name:    "waffo_pancake",
			target:  "/api/subscription/waffo-pancake/pay",
			body:    map[string]any{"plan_id": gatedPlan.Id},
			handler: SubscriptionRequestWaffoPancakePay,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, rec := newAuthenticatedContext(t, http.MethodPost, tc.target, tc.body, user.Id)
			ctx.Request.Header.Set("Accept-Language", "en")
			tc.handler(ctx)

			resp := decodeAPIResponse(t, rec)
			assert.False(t, resp.Success)
			assert.Contains(t, resp.Message, "Starter Base")

			var orderCount int64
			require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&orderCount).Error)
			assert.Zero(t, orderCount)
		})
	}
}

func TestCreemRejectsPriceDifferenceUpgrade(t *testing.T) {
	db := setupSubscriptionPaymentControllerTestDB(t)
	now := time.Now().Unix()
	user := seedPaymentControllerUser(t, db, 1002, "creem-upgrade-user")

	sourcePlan := &model.SubscriptionPlan{
		Id:            10,
		Title:         "Creem Base",
		PriceAmount:   10,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
		Enabled:       true,
	}
	targetPlan := &model.SubscriptionPlan{
		Id:             11,
		Title:          "Creem Pro",
		PriceAmount:    20,
		Currency:       "USD",
		DurationUnit:   model.SubscriptionDurationMonth,
		DurationValue:  1,
		TotalAmount:    2000,
		CreemProductId: "prod_creem_pro",
		Enabled:        true,
	}
	require.NoError(t, db.Create(sourcePlan).Error)
	require.NoError(t, db.Create(targetPlan).Error)
	require.NoError(t, db.Create(&model.UserSubscription{
		Id:          100,
		UserId:      user.Id,
		PlanId:      sourcePlan.Id,
		AmountTotal: 1000,
		AmountUsed:  0,
		StartTime:   now - 60,
		EndTime:     now + 3600,
		Status:      "active",
	}).Error)

	ctx, rec := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/creem/pay", map[string]any{
		"plan_id":                      targetPlan.Id,
		"upgrade_from_subscription_id": 100,
	}, user.Id)
	ctx.Request.Header.Set("Accept-Language", "en")
	SubscriptionRequestCreemPay(ctx)

	resp := decodeAPIResponse(t, rec)
	assert.False(t, resp.Success)
	assert.Contains(t, resp.Message, "Creem does not support price-difference upgrades")

	var orderCount int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&orderCount).Error)
	assert.Zero(t, orderCount)
}

func TestPreviewSubscriptionUpgradeAcrossUnrelatedPlans(t *testing.T) {
	db := setupSubscriptionPaymentControllerTestDB(t)
	now := time.Now().Unix()
	user := seedPaymentControllerUser(t, db, 1003, "preview-user")

	sourcePlan := &model.SubscriptionPlan{
		Id:            20,
		Title:         "Alpha VIP",
		PriceAmount:   20,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
		UpgradeGroup:  "vip",
		Enabled:       true,
	}
	targetPlan := &model.SubscriptionPlan{
		Id:            21,
		Title:         "Beta SVIP",
		PriceAmount:   30,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   3000,
		UpgradeGroup:  "svip",
		Enabled:       true,
	}
	require.NoError(t, db.Create(sourcePlan).Error)
	require.NoError(t, db.Create(targetPlan).Error)

	// Time remaining ~90%, quota remaining = 50% -> min(time, quota) = 0.50 -> credit = 10.00, payable = 20.00.
	require.NoError(t, db.Create(&model.UserSubscription{
		Id:           200,
		UserId:       user.Id,
		PlanId:       sourcePlan.Id,
		AmountTotal:  1000,
		AmountUsed:   500,
		StartTime:    now - 1000,
		EndTime:      now + 9000,
		Status:       "active",
		UpgradeGroup: "vip",
	}).Error)

	ctx, rec := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/upgrade/preview", map[string]any{
		"plan_id":                      targetPlan.Id,
		"upgrade_from_subscription_id": 200,
	}, user.Id)
	PreviewSubscriptionUpgrade(ctx)

	require.Equal(t, http.StatusOK, rec.Code)
	var envelope struct {
		Success bool                             `json:"success"`
		Message string                           `json:"message"`
		Data    model.SubscriptionUpgradePreview `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &envelope))
	require.True(t, envelope.Success, envelope.Message)
	assert.Equal(t, targetPlan.Id, envelope.Data.TargetPlanId)
	assert.Equal(t, 200, envelope.Data.SourceSubscriptionId)
	assert.Equal(t, sourcePlan.Id, envelope.Data.SourcePlanId)
	assert.InDelta(t, 0.50, envelope.Data.EffectiveRatio, 0.0001)
	assert.InDelta(t, 10.00, envelope.Data.CreditAmount, 0.001)
	assert.InDelta(t, 20.00, envelope.Data.PayableAmount, 0.001)
	assert.Greater(t, envelope.Data.BalanceQuota, 0)
}

func TestPaymentControllersRejectLowUpgradeDiff(t *testing.T) {
	db := setupSubscriptionPaymentControllerTestDB(t)
	now := time.Now().Unix()
	user := seedPaymentControllerUser(t, db, 1004, "low-diff-user")

	sourcePlan := &model.SubscriptionPlan{
		Id:            30,
		Title:         "Source 20",
		PriceAmount:   20.00,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
		Enabled:       true,
	}
	stripeTarget := &model.SubscriptionPlan{
		Id:            31,
		Title:         "Target 20.30",
		PriceAmount:   20.30,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   2000,
		StripePriceId: "price_low_diff",
		Enabled:       true,
	}
	tinyTarget := &model.SubscriptionPlan{
		Id:                    32,
		Title:                 "Target 20.005",
		PriceAmount:           20.005,
		Currency:              "USD",
		DurationUnit:          model.SubscriptionDurationMonth,
		DurationValue:         1,
		TotalAmount:           2000,
		WaffoPancakeProductId: "wp_low_diff",
		Enabled:               true,
	}
	require.NoError(t, db.Create(sourcePlan).Error)
	require.NoError(t, db.Create(stripeTarget).Error)
	require.NoError(t, db.Create(tinyTarget).Error)

	// Remaining time >= 100% of [StartTime, EndTime] and 0 used -> effectiveRatio = 1.0 -> credit = 20.00.
	require.NoError(t, db.Create(&model.UserSubscription{
		Id:          300,
		UserId:      user.Id,
		PlanId:      sourcePlan.Id,
		AmountTotal: 1000,
		AmountUsed:  0,
		StartTime:   now + 60,
		EndTime:     now + 86460,
		Status:      "active",
	}).Error)

	// Stripe rejects payableAmount = 0.30 < 0.50.
	ctxStripe, recStripe := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/stripe/pay", map[string]any{
		"plan_id":                      stripeTarget.Id,
		"upgrade_from_subscription_id": 300,
	}, user.Id)
	ctxStripe.Request.Header.Set("Accept-Language", "en")
	SubscriptionRequestStripePay(ctxStripe)
	respStripe := decodeAPIResponse(t, recStripe)
	assert.False(t, respStripe.Success)
	assert.Contains(t, respStripe.Message, "Upgrade difference is too low for Stripe, please use another payment method")

	// Epay rejects payableAmount = 0.005 < 0.01.
	ctxEpay, recEpay := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/epay/pay", map[string]any{
		"plan_id":                      tinyTarget.Id,
		"payment_method":               "alipay",
		"upgrade_from_subscription_id": 300,
	}, user.Id)
	ctxEpay.Request.Header.Set("Accept-Language", "en")
	SubscriptionRequestEpay(ctxEpay)
	respEpay := decodeAPIResponse(t, recEpay)
	assert.False(t, respEpay.Success)
	assert.Contains(t, respEpay.Message, "Plan amount is too low")

	// Waffo Pancake rejects payableAmount = 0.005 < 0.01.
	ctxWaffo, recWaffo := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/waffo-pancake/pay", map[string]any{
		"plan_id":                      tinyTarget.Id,
		"upgrade_from_subscription_id": 300,
	}, user.Id)
	ctxWaffo.Request.Header.Set("Accept-Language", "en")
	SubscriptionRequestWaffoPancakePay(ctxWaffo)
	respWaffo := decodeAPIResponse(t, recWaffo)
	assert.False(t, respWaffo.Success)
	assert.Contains(t, respWaffo.Message, "Plan amount is too low")

	var orderCount int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&orderCount).Error)
	assert.Zero(t, orderCount)
}

func TestStripeUpgradeDoesNotRequireRecurringPriceId(t *testing.T) {
	db := setupSubscriptionPaymentControllerTestDB(t)
	user := seedPaymentControllerUser(t, db, 1004, "stripe-upgrade-user")
	targetPlan := &model.SubscriptionPlan{
		Id:            41,
		Title:         "Stripe Upgrade Target",
		PriceAmount:   30,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   3000,
		Enabled:       true,
	}
	require.NoError(t, db.Create(targetPlan).Error)

	ctx, rec := newAuthenticatedContext(t, http.MethodPost, "/api/subscription/stripe/pay", map[string]any{
		"plan_id":                      targetPlan.Id,
		"upgrade_from_subscription_id": 99999,
	}, user.Id)
	ctx.Request.Header.Set("Accept-Language", "en")
	SubscriptionRequestStripePay(ctx)

	resp := decodeAPIResponse(t, rec)
	assert.False(t, resp.Success)
	assert.Contains(t, resp.Message, "Source subscription not found")
	assert.NotContains(t, resp.Message, "StripePriceId is not configured for this plan")
}
