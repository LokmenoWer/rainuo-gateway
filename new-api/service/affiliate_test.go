package service

import (
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAffiliateTestEnv(t *testing.T) *gorm.DB {
	t.Helper()

	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMain, oldLog := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis, oldBatch := common.RedisEnabled, common.BatchUpdateEnabled
	oldQuotaPerUnit := common.QuotaPerUnit
	oldInviterQuota, oldInviteeQuota, oldNewUserQuota := common.QuotaForInviter, common.QuotaForInvitee, common.QuotaForNewUser

	affSettingPtr := operation_setting.GetAffiliateSetting()
	oldAffSetting := operation_setting.SnapshotAffiliateSetting()
	paySettingPtr := operation_setting.GetPaymentSetting()
	oldPaySetting := *paySettingPtr

	dbPath := filepath.Join(t.TempDir(), "affiliate_test.db")
	db, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)

	model.DB = db
	model.LOG_DB = db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	common.QuotaPerUnit = 500000
	common.QuotaForNewUser = 0
	common.QuotaForInviter = 0
	common.QuotaForInvitee = 0

	require.NoError(t, model.MigrateGroupManagement(db))
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Log{},
		&model.TopUp{},
		&model.Redemption{},
		&model.SubscriptionPlan{},
		&model.SubscriptionOrder{},
		&model.UserSubscription{},
		&model.UserSession{},
		&model.UserAccessToken{},
		&model.Option{},
	))
	require.NoError(t, model.EnsureAffiliateSchema(db))
	_ = model.PurgeSubscriptionPlanCache()

	*affSettingPtr = operation_setting.AffiliateSetting{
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
	paySettingPtr.ComplianceConfirmed = true
	paySettingPtr.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion

	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMain, oldLog)
		common.RedisEnabled, common.BatchUpdateEnabled = oldRedis, oldBatch
		common.QuotaPerUnit = oldQuotaPerUnit
		common.QuotaForInviter, common.QuotaForInvitee, common.QuotaForNewUser = oldInviterQuota, oldInviteeQuota, oldNewUserQuota
		*affSettingPtr = oldAffSetting
		*paySettingPtr = oldPaySetting
		_ = sqlDB.Close()
	})
	return db
}

func createAffiliateTestUser(t *testing.T, db *gorm.DB, username string, affCode string, inviterId int) *model.User {
	t.Helper()
	u := &model.User{
		Username:    username,
		DisplayName: "Display-" + username,
		Email:       username + "@example.com",
		Password:    "placeholder-hash",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AffCode:     affCode,
		InviterId:   inviterId,
		AuthVersion: 1,
	}
	require.NoError(t, db.Create(u).Error)
	return u
}

func registerUserWithInviteCode(t *testing.T, username string, rawAffCode string, rejectInvalid bool) (*model.User, *model.RegistrationBindResult, error) {
	t.Helper()
	u := &model.User{
		Username:    username,
		DisplayName: "Display-" + username,
		Email:       username + "@example.com",
		Password:    "secret123456",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		AuthVersion: 1,
	}
	var bindRes *model.RegistrationBindResult
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		resolved, err := PrepareRegistrationInviteTx(tx, rawAffCode, rejectInvalid)
		if err != nil {
			return err
		}
		bindRes, err = u.InsertWithPreparedInviteTx(tx, resolved)
		return err
	})
	if err == nil && bindRes != nil {
		FinalizeRegistrationBind(bindRes)
	}
	return u, bindRes, err
}

func TestAffiliateSettingValidationAndCompliance(t *testing.T) {
	tests := []struct {
		name    string
		key     string
		value   string
		wantErr bool
	}{
		{"unrelated key ignored", "QuotaForNewUser", "100", false},
		{"valid enabled bool", operation_setting.AffiliateEnabledOptionKey, "true", false},
		{"invalid enabled bool", operation_setting.AffiliateEnabledOptionKey, "not-a-bool", true},
		{"valid max depth", operation_setting.AffiliateMaxAgentDepthOptionKey, "5", false},
		{"depth too low", operation_setting.AffiliateMaxAgentDepthOptionKey, "0", true},
		{"depth too high", operation_setting.AffiliateMaxAgentDepthOptionKey, "6", true},
		{"valid fixed mode", operation_setting.AffiliateCommissionModeOptionKey, "fixed_by_depth", false},
		{"valid differential mode", operation_setting.AffiliateCommissionModeOptionKey, "differential", false},
		{"invalid mode", operation_setting.AffiliateCommissionModeOptionKey, "pyramid", true},
		{"valid inactive skip", operation_setting.AffiliateInactiveAncestorPolicyOptionKey, "skip", false},
		{"valid inactive rollup", operation_setting.AffiliateInactiveAncestorPolicyOptionKey, "rollup", false},
		{"invalid inactive policy", operation_setting.AffiliateInactiveAncestorPolicyOptionKey, "drop", true},
		{"valid rates", operation_setting.AffiliateTopupCommissionRatesOptionKey, `[0.15, 0.10, 0.05]`, false},
		{"single rate exceeds cap", operation_setting.AffiliateTopupCommissionRatesOptionKey, `[0.60]`, true},
		{"total rate exceeds cap", operation_setting.AffiliateTopupCommissionRatesOptionKey, `[0.30, 0.25]`, true},
		{"negative rate rejected", operation_setting.AffiliateTopupCommissionRatesOptionKey, `[-0.01]`, true},
		{"too many rate levels", operation_setting.AffiliateTopupCommissionRatesOptionKey, `[0.05,0.05,0.05,0.05,0.05,0.05]`, true},
		{"valid register bonus levels", operation_setting.AffiliateRegisterBonusLevelsOptionKey, `[1000, 500, 0]`, false},
		{"negative register bonus", operation_setting.AffiliateRegisterBonusLevelsOptionKey, `[-10]`, true},
		{"valid sources", operation_setting.AffiliateCommissionSourcesOptionKey, `{"online_topup":true,"subscription":true,"redemption":false,"manual_topup":false}`, false},
		{"invalid sources json", operation_setting.AffiliateCommissionSourcesOptionKey, `not-json`, true},
		{"valid max codes", operation_setting.AffiliateMaxCodesPerAgentOptionKey, "50", false},
		{"max codes out of range", operation_setting.AffiliateMaxCodesPerAgentOptionKey, "501", true},
		{"unknown affiliate key", "affiliate_setting.unknown_knob", "1", true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := operation_setting.ValidateAffiliateSetting(tc.key, tc.value)
			if tc.wantErr {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}

	assert.True(t, operation_setting.IsAffiliateComplianceOption(operation_setting.AffiliateTopupCommissionEnabledOptionKey, "true"))
	assert.False(t, operation_setting.IsAffiliateComplianceOption(operation_setting.AffiliateTopupCommissionEnabledOptionKey, "false"))
	assert.True(t, operation_setting.IsAffiliateComplianceOption(operation_setting.AffiliateRegisterBonusLevelsOptionKey, `[0, 500]`))
	assert.False(t, operation_setting.IsAffiliateComplianceOption(operation_setting.AffiliateRegisterBonusLevelsOptionKey, `[0, 0]`))

	normalized, parsed, err := operation_setting.NormalizeCommissionRatesJSON(`{"1":0.12,"2":0.06}`, 3)
	require.NoError(t, err)
	assert.NotEmpty(t, normalized)
	assert.InDelta(t, 0.12, parsed[1], 1e-9)
	assert.InDelta(t, 0.06, parsed[2], 1e-9)

	_, _, err = operation_setting.NormalizeCommissionRatesJSON(`{"1":0.30,"2":0.25}`, 3)
	assert.Error(t, err)
}

func TestBackfillAgentRelationsIdempotentAndCycleSafe(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	a := createAffiliateTestUser(t, db, "backfill_a", "bf-a", 0)
	b := createAffiliateTestUser(t, db, "backfill_b", "bf-b", a.Id)
	c := createAffiliateTestUser(t, db, "backfill_c", "bf-c", b.Id)
	d := createAffiliateTestUser(t, db, "backfill_d", "bf-d", c.Id)

	// Introduce a pre-existing 2-cycle and self-loop to verify cycle safety.
	x := createAffiliateTestUser(t, db, "cycle_x", "cy-x", 0)
	y := createAffiliateTestUser(t, db, "cycle_y", "cy-y", x.Id)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", x.Id).Update("inviter_id", y.Id).Error)
	z := createAffiliateTestUser(t, db, "self_z", "cy-z", 0)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", z.Id).Update("inviter_id", z.Id).Error)

	require.NoError(t, model.BackfillAgentRelations())
	require.NoError(t, model.BackfillAgentRelations(), "second backfill run must be idempotent")

	var dRels []model.AgentRelation
	require.NoError(t, db.Where("descendant_id = ?", d.Id).Order("depth asc").Find(&dRels).Error)
	require.Len(t, dRels, 3)
	assert.Equal(t, c.Id, dRels[0].AncestorId)
	assert.Equal(t, 1, dRels[0].Depth)
	assert.Equal(t, b.Id, dRels[1].AncestorId)
	assert.Equal(t, 2, dRels[1].Depth)
	assert.Equal(t, a.Id, dRels[2].AncestorId)
	assert.Equal(t, 3, dRels[2].Depth)

	var selfCount int64
	require.NoError(t, db.Model(&model.AgentRelation{}).Where("ancestor_id = descendant_id").Count(&selfCount).Error)
	assert.Equal(t, int64(0), selfCount)
}

func TestRegistrationInviteCodesSubAgentAndLegacyFallback(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	// 1. Disabled inviter must be rejected by legacy lookup.
	disabledOwner := createAffiliateTestUser(t, db, "disabled_owner", "disabled-aff", 0)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", disabledOwner.Id).Update("status", common.UserStatusDisabled).Error)
	_, err := model.GetUserIdByAffCode("disabled-aff")
	assert.ErrorIs(t, err, model.ErrInviteOwnerDisabled)

	// 2. Legacy aff_code works and increments aff_count even when QuotaForInviter == 0.
	common.QuotaForInviter = 0
	common.QuotaForInvitee = 0
	rootAgentUser := createAffiliateTestUser(t, db, "agent_root", "legacy-root", 0)
	legacyInvitee, _, err := registerUserWithInviteCode(t, "legacy_child", "legacy-root", true)
	require.NoError(t, err)
	assert.Equal(t, rootAgentUser.Id, legacyInvitee.InviterId)

	var refreshedRoot model.User
	require.NoError(t, db.First(&refreshedRoot, rootAgentUser.Id).Error)
	assert.Equal(t, 1, refreshedRoot.AffCount, "aff_count must increment even when QuotaForInviter == 0")

	// 3. Invite-only mode blocks empty or invalid invite codes.
	operation_setting.GetAffiliateSetting().InviteOnlyRegister = true
	_, _, err = registerUserWithInviteCode(t, "blocked_empty", "", false)
	assert.ErrorIs(t, err, model.ErrInviteCodeRequired)
	_, _, err = registerUserWithInviteCode(t, "blocked_bad", "no-such-code", false)
	assert.ErrorIs(t, err, model.ErrInviteCodeInvalid)

	// 4. Authorize rootAgentUser as L1 agent and issue a 1-use sub_agent_invite code.
	l1DTO, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:              rootAgentUser.Id,
		Tier:                1,
		CanCreateSubAgent:   true,
		CommissionRates:     map[int]float64{1: 0.12, 2: 0.06, 3: 0.03},
		DefaultInviteeGroup: "vip",
	})
	require.NoError(t, err)
	assert.Equal(t, 1, l1DTO.Tier)
	assert.Equal(t, 3, l1DTO.EffectiveMaxSubTier)

	subCode, err := CreateUserInviteCode(rootAgentUser.Id, false, CreateInviteCodeRequest{
		Code:                   "SUBAGENT-L2",
		CodeType:               model.InviteCodeTypeSubAgent,
		Label:                  "L2 distributor",
		MaxUses:                1,
		GrantCommissionRates:   map[int]float64{1: 0.10, 2: 0.04},
		GrantCanCreateSubAgent: true,
		InviteeGroup:           "vip",
	})
	require.NoError(t, err)
	assert.Equal(t, 2, subCode.GrantAgentTier)
	assert.True(t, subCode.GrantCanCreateSubAgent)

	// Non-admin cannot set extra_invitee_quota or exceed parent rates.
	_, err = CreateUserInviteCode(rootAgentUser.Id, false, CreateInviteCodeRequest{
		CodeType:          model.InviteCodeTypeUser,
		ExtraInviteeQuota: 5000,
	})
	assert.Error(t, err)
	_, err = CreateUserInviteCode(rootAgentUser.Id, false, CreateInviteCodeRequest{
		CodeType:             model.InviteCodeTypeSubAgent,
		GrantCommissionRates: map[int]float64{1: 0.25},
	})
	assert.ErrorIs(t, err, model.ErrAgentRateExceeded)

	// Public validation returns safe metadata with no PII.
	common.QuotaForInvitee = 2000
	operation_setting.GetAffiliateSetting().RegisterBonusLevels = []int{3000, 1000}
	valResp, err := ValidateInviteCode("SUBAGENT-L2")
	require.NoError(t, err)
	assert.True(t, valResp.Valid)
	assert.Equal(t, model.InviteCodeTypeSubAgent, valResp.CodeType)
	assert.Equal(t, "Display-agent_root", valResp.InviterDisplayName)
	assert.Equal(t, 2, valResp.GrantAgentTier)
	assert.Equal(t, int64(2000), valResp.InviteeBonusQuota)

	// Register L2 sub-agent via SUBAGENT-L2.
	l2User, bindRes, err := registerUserWithInviteCode(t, "agent_l2", "SUBAGENT-L2", true)
	require.NoError(t, err)
	require.NotNil(t, bindRes)
	assert.True(t, bindRes.CreatedSubAgent)
	assert.Equal(t, 2, bindRes.SubAgentTier)
	assert.Equal(t, "vip", l2User.Group)
	assert.Equal(t, 2000, l2User.Quota)

	// Code must now be exhausted and reject a second registration.
	var storedCode model.InviteCode
	require.NoError(t, db.First(&storedCode, subCode.Id).Error)
	assert.Equal(t, 1, storedCode.UsedCount)
	assert.Equal(t, model.InviteCodeStatusExhausted, storedCode.Status)
	_, _, err = registerUserWithInviteCode(t, "agent_l2_dup", "SUBAGENT-L2", true)
	assert.ErrorIs(t, err, model.ErrInviteCodeExhausted)

	// Verify L2 AgentProfile was auto-provisioned and L1 received registration bonus.
	l2Profile, err := model.GetAgentProfileByUserId(l2User.Id)
	require.NoError(t, err)
	require.NotNil(t, l2Profile)
	assert.Equal(t, 2, l2Profile.Tier)
	assert.Equal(t, rootAgentUser.Id, l2Profile.ParentAgentId)
	assert.True(t, l2Profile.CanCreateSubAgent)

	require.NoError(t, db.First(&refreshedRoot, rootAgentUser.Id).Error)
	assert.Equal(t, 3000, refreshedRoot.AffQuota)

	// L2 creates L3 sub-agent code -> L3 registers -> both L2 (L1 bonus 3000) and L1 (L2 bonus 1000) earn bonuses!
	l3Code, err := CreateUserInviteCode(l2User.Id, false, CreateInviteCodeRequest{
		Code:                   "SUBAGENT-L3",
		CodeType:               model.InviteCodeTypeSubAgent,
		GrantCanCreateSubAgent: true, // At max_agent_depth=3, L3 must be clamped to CanCreateSubAgent=false.
	})
	require.NoError(t, err)
	assert.Equal(t, 3, l3Code.GrantAgentTier)
	assert.False(t, l3Code.GrantCanCreateSubAgent)

	l3User, _, err := registerUserWithInviteCode(t, "agent_l3", "SUBAGENT-L3", true)
	require.NoError(t, err)
	l3Profile, err := model.GetAgentProfileByUserId(l3User.Id)
	require.NoError(t, err)
	require.NotNil(t, l3Profile)
	assert.Equal(t, 3, l3Profile.Tier)
	assert.False(t, l3Profile.CanCreateSubAgent)

	// L3 cannot create L4 sub-agent code when max_agent_depth=3.
	_, err = CreateUserInviteCode(l3User.Id, false, CreateInviteCodeRequest{
		CodeType: model.InviteCodeTypeSubAgent,
	})
	assert.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Verify multi-level registration bonus ledger for L3 registration: L2 got 3000, L1 got 1000.
	var l2Refreshed model.User
	require.NoError(t, db.First(&l2Refreshed, l2User.Id).Error)
	assert.Equal(t, 3000, l2Refreshed.AffQuota)
	require.NoError(t, db.First(&refreshedRoot, rootAgentUser.Id).Error)
	assert.Equal(t, 4000, refreshedRoot.AffQuota)
}

func TestMultiLevelTopUpAndSubscriptionCommissionSettlement(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	// Build 3-level hierarchy: A (L1) -> B (L2) -> C (L3) -> U (normal user).
	a := createAffiliateTestUser(t, db, "comm_a", "comm-a", 0)
	b := createAffiliateTestUser(t, db, "comm_b", "comm-b", a.Id)
	c := createAffiliateTestUser(t, db, "comm_c", "comm-c", b.Id)
	u := createAffiliateTestUser(t, db, "comm_u", "comm-u", c.Id)
	require.NoError(t, model.BackfillAgentRelations())

	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: a.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: b.Id, Tier: 2, ParentAgentId: a.Id, CanCreateSubAgent: true})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: c.Id, Tier: 3, ParentAgentId: b.Id})
	require.NoError(t, err)

	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeFixedByDepth
	cfg.TopupCommissionRates = []float64{0.10, 0.05, 0.02}

	// 1. Compliance gate: when unconfirmed, top-up settles zero commissions.
	operation_setting.GetPaymentSetting().ComplianceConfirmed = false
	topUpGate := &model.TopUp{
		UserId:          u.Id,
		Amount:          10,
		Money:           10,
		TradeNo:         "EPAY-UNCONFIRMED-1",
		PaymentMethod:   "alipay",
		PaymentProvider: model.PaymentProviderEpay,
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, topUpGate.Insert())
	_, err = model.RechargeEpay("EPAY-UNCONFIRMED-1", "alipay", "127.0.0.1")
	require.NoError(t, err)
	var gateCount int64
	require.NoError(t, db.Model(&model.AffiliateCommission{}).Count(&gateCount).Error)
	assert.Equal(t, int64(0), gateCount)

	// 2. Fixed-by-depth Epay top-up with compliance confirmed: 100 units = 50,000,000 quota.
	operation_setting.GetPaymentSetting().ComplianceConfirmed = true
	topUp := &model.TopUp{
		UserId:          u.Id,
		Amount:          100,
		Money:           100,
		TradeNo:         "EPAY-MULTI-1",
		PaymentMethod:   "alipay",
		PaymentProvider: model.PaymentProviderEpay,
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, topUp.Insert())
	alreadyDone, err := model.RechargeEpay("EPAY-MULTI-1", "alipay", "127.0.0.1")
	require.NoError(t, err)
	assert.False(t, alreadyDone)

	// Replay callback must be idempotent (zero duplicate payouts).
	alreadyDone, err = model.RechargeEpay("EPAY-MULTI-1", "alipay", "127.0.0.1")
	require.NoError(t, err)
	assert.True(t, alreadyDone)
	// Direct replay of SettleTopUpCommissionTx with same event_key must also be idempotent.
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		notices, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:EPAY-MULTI-1",
			SourceUserId: u.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "EPAY-MULTI-1",
			BaseQuota:    50000000,
		})
		require.NoError(t, err)
		assert.Empty(t, notices)
		return nil
	}))

	var uA, uB, uC model.User
	require.NoError(t, db.First(&uA, a.Id).Error)
	require.NoError(t, db.First(&uB, b.Id).Error)
	require.NoError(t, db.First(&uC, c.Id).Error)
	assert.Equal(t, 5000000, uC.AffQuota, "L1 agent C gets 10% of 50M")
	assert.Equal(t, 2500000, uB.AffQuota, "L2 agent B gets 5% of 50M")
	assert.Equal(t, 1000000, uA.AffQuota, "L3 agent A gets 2% of 50M")

	// 3. External paid subscription earns commission; balance-paid subscription does NOT.
	plan := &model.SubscriptionPlan{
		Title:         "Pro Monthly",
		PriceAmount:   20,
		Currency:      "USD",
		DurationUnit:  model.SubscriptionDurationMonth,
		DurationValue: 1,
		Enabled:       true,
		TotalAmount:   10000000,
	}
	require.NoError(t, db.Create(plan).Error)
	subOrder := &model.SubscriptionOrder{
		UserId:          u.Id,
		PlanId:          plan.Id,
		Money:           20, // 20 * 500,000 = 10,000,000 quota base
		TradeNo:         "STRIPE-SUB-1",
		PaymentMethod:   model.PaymentMethodStripe,
		PaymentProvider: model.PaymentProviderStripe,
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, subOrder.Insert())
	require.NoError(t, model.CompleteSubscriptionOrder("STRIPE-SUB-1", model.PaymentProviderStripe, model.PaymentMethodStripe, ""))

	require.NoError(t, db.First(&uC, c.Id).Error)
	assert.Equal(t, 6000000, uC.AffQuota, "C gained 10% of 10M subscription")

	// Balance-paid subscription must NOT generate commission.
	require.NoError(t, model.PurchaseSubscriptionWithBalance(u.Id, plan.Id))
	require.NoError(t, db.First(&uC, c.Id).Error)
	assert.Equal(t, 6000000, uC.AffQuota, "balance-paid subscription must not double-commission")

	// 4. Manual top-up is excluded by default, then included when source flag is enabled.
	manualTopUp := &model.TopUp{
		UserId:          u.Id,
		Amount:          10,
		Money:           10,
		TradeNo:         "MANUAL-1",
		PaymentMethod:   "alipay",
		PaymentProvider: model.PaymentProviderEpay,
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, manualTopUp.Insert())
	require.NoError(t, model.ManualCompleteTopUp("MANUAL-1", "127.0.0.1"))
	require.NoError(t, db.First(&uC, c.Id).Error)
	assert.Equal(t, 6000000, uC.AffQuota, "manual_topup disabled by default")

	cfg.CommissionSources.ManualTopup = true
	manualTopUp2 := &model.TopUp{
		UserId:          u.Id,
		Amount:          10,
		Money:           10,
		TradeNo:         "MANUAL-2",
		PaymentMethod:   "alipay",
		PaymentProvider: model.PaymentProviderEpay,
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, manualTopUp2.Insert())
	require.NoError(t, model.ManualCompleteTopUp("MANUAL-2", "127.0.0.1"))
	require.NoError(t, db.First(&uC, c.Id).Error)
	assert.Equal(t, 6500000, uC.AffQuota, "manual_topup settled 10% of 5M when enabled")

	// 5. Differential mode: A=20%, B=12%, C=5% on 10,000 quota -> C=500, B=700, A=800.
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeDifferential
	_, err = AdminUpdateAgent(a.Id, AdminUpdateAgentRequest{CommissionRates: map[int]float64{1: 0.20}})
	require.NoError(t, err)
	_, err = AdminUpdateAgent(b.Id, AdminUpdateAgentRequest{CommissionRates: map[int]float64{1: 0.12}})
	require.NoError(t, err)
	_, err = AdminUpdateAgent(c.Id, AdminUpdateAgentRequest{CommissionRates: map[int]float64{1: 0.05}})
	require.NoError(t, err)

	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		notices, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:DIFF-1",
			SourceUserId: u.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "DIFF-1",
			BaseQuota:    10000,
		})
		require.NoError(t, err)
		require.Len(t, notices, 3)
		assert.Equal(t, c.Id, notices[0].BeneficiaryUserId)
		assert.Equal(t, 500, notices[0].CommissionQuota)
		assert.Equal(t, b.Id, notices[1].BeneficiaryUserId)
		assert.Equal(t, 700, notices[1].CommissionQuota)
		assert.Equal(t, a.Id, notices[2].BeneficiaryUserId)
		assert.Equal(t, 800, notices[2].CommissionQuota)
		return nil
	}))

	// 6. Disabled intermediate agent B under skip vs rollup policy (fixed_by_depth).
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeFixedByDepth
	_, err = AdminUpdateAgent(a.Id, AdminUpdateAgentRequest{ClearRates: true})
	require.NoError(t, err)
	_, err = AdminUpdateAgent(c.Id, AdminUpdateAgentRequest{ClearRates: true})
	require.NoError(t, err)
	disabled := model.AgentStatusDisabled
	_, err = AdminUpdateAgent(b.Id, AdminUpdateAgentRequest{Status: &disabled, ClearRates: true})
	require.NoError(t, err)

	// Policy = skip -> C gets L1 (10% = 1000), B skipped (L2 forfeited), A gets L3 (2% = 200).
	cfg.InactiveAncestorPolicy = operation_setting.AffiliateInactivePolicySkip
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		notices, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:SKIP-1",
			SourceUserId: u.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "SKIP-1",
			BaseQuota:    10000,
		})
		require.NoError(t, err)
		require.Len(t, notices, 2)
		assert.Equal(t, c.Id, notices[0].BeneficiaryUserId)
		assert.Equal(t, 1000, notices[0].CommissionQuota)
		assert.Equal(t, a.Id, notices[1].BeneficiaryUserId)
		assert.Equal(t, 3, notices[1].Level)
		assert.Equal(t, 200, notices[1].CommissionQuota)
		return nil
	}))

	// Policy = rollup -> C gets L1 (10% = 1000), B skipped without advancing level, A rolls up to L2 (5% = 500).
	cfg.InactiveAncestorPolicy = operation_setting.AffiliateInactivePolicyRollup
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		notices, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:ROLLUP-1",
			SourceUserId: u.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "ROLLUP-1",
			BaseQuota:    10000,
		})
		require.NoError(t, err)
		require.Len(t, notices, 2)
		assert.Equal(t, c.Id, notices[0].BeneficiaryUserId)
		assert.Equal(t, 1000, notices[0].CommissionQuota)
		assert.Equal(t, a.Id, notices[1].BeneficiaryUserId)
		assert.Equal(t, 2, notices[1].Level)
		assert.Equal(t, 500, notices[1].CommissionQuota)
		return nil
	}))
}

func TestSubtreeReparentingCyclePreventionAndSoftDelete(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	a := createAffiliateTestUser(t, db, "tree_a", "tr-a", 0)
	b := createAffiliateTestUser(t, db, "tree_b", "tr-b", a.Id)
	c := createAffiliateTestUser(t, db, "tree_c", "tr-c", b.Id)
	d := createAffiliateTestUser(t, db, "tree_d", "tr-d", c.Id)
	e := createAffiliateTestUser(t, db, "tree_e", "tr-e", 0)
	require.NoError(t, model.BackfillAgentRelations())

	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: a.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: b.Id, Tier: 2, ParentAgentId: a.Id, CanCreateSubAgent: true})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: c.Id, Tier: 3, ParentAgentId: b.Id})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: e.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)

	// Cycle prevention: self-parent and descendant-as-parent must fail.
	assert.ErrorIs(t, AdminRebindUserInviter(a.Id, a.Id), model.ErrAgentCycleDetected)
	assert.ErrorIs(t, AdminRebindUserInviter(a.Id, c.Id), model.ErrAgentCycleDetected)
	assert.ErrorIs(t, AdminRebindUserInviter(b.Id, d.Id), model.ErrAgentCycleDetected)

	// Re-parent B (with subtree C -> D) from A to E.
	require.NoError(t, AdminRebindUserInviter(b.Id, e.Id))

	// A should no longer be ancestor of B/C/D; E should be ancestor at depths 1/2/3.
	isAnc, err := model.IsDescendant(a.Id, d.Id)
	require.NoError(t, err)
	assert.False(t, isAnc)

	var dRels []model.AgentRelation
	require.NoError(t, db.Where("descendant_id = ?", d.Id).Order("depth asc").Find(&dRels).Error)
	require.Len(t, dRels, 3)
	assert.Equal(t, c.Id, dRels[0].AncestorId)
	assert.Equal(t, b.Id, dRels[1].AncestorId)
	assert.Equal(t, e.Id, dRels[2].AncestorId)

	// Create an active invite code owned by B, then soft-delete B:
	// code must be revoked, B's agent profile disabled, but E->C/D relations must remain intact.
	codeB, err := CreateUserInviteCode(b.Id, false, CreateInviteCodeRequest{Code: "B-ACTIVE"})
	require.NoError(t, err)
	_, err = b.Delete()
	require.NoError(t, err)

	var storedCode model.InviteCode
	require.NoError(t, db.First(&storedCode, codeB.Id).Error)
	assert.Equal(t, model.InviteCodeStatusRevoked, storedCode.Status)

	bProfile, err := model.GetAgentProfileByUserId(b.Id)
	require.NoError(t, err)
	assert.Equal(t, model.AgentStatusDisabled, bProfile.Status)

	stillDesc, err := model.IsDescendant(e.Id, d.Id)
	require.NoError(t, err)
	assert.True(t, stillDesc, "soft-deleting an intermediate agent must preserve lineage edges")
}

func TestSelfServiceTeamTreeAuthSubAgentPromoteAndCommissionReversal(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	root := createAffiliateTestUser(t, db, "svc_root", "svc-root", 0)
	child := createAffiliateTestUser(t, db, "svc_child", "svc-child", root.Id)
	grand := createAffiliateTestUser(t, db, "svc_grand", "svc-grand", child.Id)
	outsider := createAffiliateTestUser(t, db, "svc_out", "svc-out", 0)
	require.NoError(t, model.BackfillAgentRelations())

	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:            root.Id,
		Tier:              1,
		CanCreateSubAgent: true,
		CommissionRates:   map[int]float64{1: 0.15, 2: 0.08},
	})
	require.NoError(t, err)

	// Subtree authorization: root can view child's tree, outsider cannot.
	flatTeam, err := ListAffiliateTeam(root.Id, AffiliateTeamFilter{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.Equal(t, int64(2), flatTeam.Total)
	require.Len(t, flatTeam.Items, 2)
	assert.Equal(t, child.Id, flatTeam.Items[0].UserId)
	assert.NotEmpty(t, flatTeam.Items[0].EmailMasked, "L1 email is masked")
	assert.Equal(t, grand.Id, flatTeam.Items[1].UserId)
	assert.Empty(t, flatTeam.Items[1].EmailMasked, "L2+ email must be omitted")

	treePage, err := GetAffiliateTeamTree(root.Id, child.Id, 1, 20)
	require.NoError(t, err)
	require.Len(t, treePage.Items, 1)
	assert.Equal(t, grand.Id, treePage.Items[0].UserId)
	assert.Equal(t, 2, treePage.Items[0].Depth)
	assert.Empty(t, treePage.Items[0].EmailMasked, "L2+ email must be omitted for privacy")

	_, err = GetAffiliateTeamTree(outsider.Id, child.Id, 1, 20)
	assert.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Direct L1 promotion succeeds; L2 promotion or excessive rate fails.
	_, err = PromoteDirectSubAgent(root.Id, grand.Id, PromoteSubAgentRequest{})
	assert.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = PromoteDirectSubAgent(root.Id, child.Id, PromoteSubAgentRequest{
		CommissionRates: map[int]float64{1: 0.30},
	})
	assert.ErrorIs(t, err, model.ErrAgentRateExceeded)

	promoted, err := PromoteDirectSubAgent(root.Id, child.Id, PromoteSubAgentRequest{
		CommissionRates:   map[int]float64{1: 0.10},
		CanCreateSubAgent: true,
		Remark:            "Direct partner",
	})
	require.NoError(t, err)
	assert.Equal(t, 2, promoted.Tier)
	assert.Equal(t, root.Id, promoted.ParentAgentId)

	// Parent agent can freeze direct sub-agent.
	frozen := model.AgentStatusFrozen
	updatedSub, err := UpdateDirectSubAgent(root.Id, child.Id, UpdateSubAgentRequest{Status: &frozen})
	require.NoError(t, err)
	assert.Equal(t, model.AgentStatusFrozen, updatedSub.Status)

	// Settle a commission for root, transfer part to wallet, then test reversal with shortfall clawback.
	operation_setting.GetAffiliateSetting().TopupCommissionEnabled = true
	operation_setting.GetAffiliateSetting().TopupCommissionRates = []float64{0.10, 0.05}
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:REV-1",
			SourceUserId: child.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "REV-1",
			BaseQuota:    10000000, // root gets 15% = 1,500,000
		})
		return err
	}))

	var rootReload model.User
	require.NoError(t, db.First(&rootReload, root.Id).Error)
	require.Equal(t, 1500000, rootReload.AffQuota)

	// Transfer 1,000,000 from aff_quota to wallet quota -> leaves 500,000 in aff_quota, 1,000,000 in quota.
	require.NoError(t, rootReload.TransferAffQuotaToQuota(1000000))
	require.NoError(t, db.First(&rootReload, root.Id).Error)
	assert.Equal(t, 500000, rootReload.AffQuota)
	assert.Equal(t, 1000000, rootReload.Quota)

	// List commission ledger and reverse with wallet clawback on shortfall.
	ledger, err := ListAffiliateCommissions(AffiliateCommissionFilter{BeneficiaryUserId: root.Id})
	require.NoError(t, err)
	require.Len(t, ledger.Items, 1)
	assert.Equal(t, int64(1500000), ledger.TotalSettledQuota)

	revRes, err := AdminReverseCommission(ledger.Items[0].Id, "chargeback", true)
	require.NoError(t, err)
	assert.Equal(t, int64(500000), revRes.DeductedAffQuota)
	assert.Equal(t, int64(1000000), revRes.DeductedWalletQuota)
	assert.Equal(t, int64(0), revRes.UnrecoveredQuota)

	require.NoError(t, db.First(&rootReload, root.Id).Error)
	assert.Equal(t, 0, rootReload.AffQuota)
	assert.Equal(t, 0, rootReload.Quota)

	// Second reversal must fail cleanly.
	_, err = AdminReverseCommission(ledger.Items[0].Id, "duplicate", false)
	assert.ErrorIs(t, err, model.ErrAffiliateCommissionAlreadyReverse)

	// Overview, lineage, and admin overview endpoints succeed with coherent aggregates.
	overview, err := GetAffiliateOverview(root.Id)
	require.NoError(t, err)
	assert.True(t, overview.IsAgent)
	assert.Equal(t, int64(2), overview.TeamTotalUsers)

	lineage, err := AdminGetUserLineage(grand.Id)
	require.NoError(t, err)
	require.Len(t, lineage.Ancestors, 2)
	assert.Equal(t, child.Id, lineage.Ancestors[0].UserId)
	assert.Equal(t, root.Id, lineage.Ancestors[1].UserId)

	adminOverview, err := GetAdminAffiliateOverview()
	require.NoError(t, err)
	assert.Equal(t, int64(2), adminOverview.TotalAgents)
	assert.Equal(t, int64(1500000), adminOverview.TotalReversedQuota)
}

func TestCommissionListPage2TotalsAndEmptyLeaderboardJSON(t *testing.T) {
	db := setupAffiliateTestEnv(t)

	// Empty admin overview must marshal leaderboard as [] (never null).
	emptyOverview, err := GetAdminAffiliateOverview()
	require.NoError(t, err)
	require.NotNil(t, emptyOverview.Leaderboard)
	assert.Empty(t, emptyOverview.Leaderboard)
	rawOverview, err := common.Marshal(emptyOverview)
	require.NoError(t, err)
	assert.Contains(t, string(rawOverview), `"leaderboard":[]`)

	agent := createAffiliateTestUser(t, db, "pg_agent", "pg-agent", 0)
	buyer := createAffiliateTestUser(t, db, "pg_buyer", "pg-buyer", 0)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: agent.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(buyer.Id, agent.Id))

	// ListAffiliateTeam with level > maxDepth returns empty instead of clamping to maxDepth.
	tooDeep, err := ListAffiliateTeam(agent.Id, AffiliateTeamFilter{Level: 99})
	require.NoError(t, err)
	assert.Equal(t, int64(0), tooDeep.Total)
	assert.Empty(t, tooDeep.Items)

	// Create 3 commissions: 2 settled (1000, 2000) and 1 reversed (500).
	now := common.GetTimestamp()
	rows := []model.AffiliateCommission{
		{EventKey: "ev:1", BeneficiaryUserId: agent.Id, SourceUserId: buyer.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "t1", Level: 1, BaseQuota: 10000, Rate: 0.10, CommissionQuota: 1000, Status: model.AffiliateCommissionStatusSettled, CreatedAt: now, SettledAt: now},
		{EventKey: "ev:2", BeneficiaryUserId: agent.Id, SourceUserId: buyer.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "t2", Level: 1, BaseQuota: 20000, Rate: 0.10, CommissionQuota: 2000, Status: model.AffiliateCommissionStatusSettled, CreatedAt: now, SettledAt: now},
		{EventKey: "ev:3", BeneficiaryUserId: agent.Id, SourceUserId: buyer.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "t3", Level: 1, BaseQuota: 5000, Rate: 0.10, CommissionQuota: 500, Status: model.AffiliateCommissionStatusReversed, CreatedAt: now, SettledAt: now},
	}
	require.NoError(t, db.Create(&rows).Error)

	page1, err := ListAffiliateCommissions(AffiliateCommissionFilter{BeneficiaryUserId: agent.Id, Page: 1, PageSize: 1})
	require.NoError(t, err)
	assert.Equal(t, int64(3), page1.Total)
	assert.Len(t, page1.Items, 1)
	assert.Equal(t, int64(3000), page1.TotalSettledQuota)
	assert.Equal(t, int64(500), page1.TotalReversedQuota)

	page2, err := ListAffiliateCommissions(AffiliateCommissionFilter{BeneficiaryUserId: agent.Id, Page: 2, PageSize: 1})
	require.NoError(t, err)
	assert.Equal(t, int64(3), page2.Total)
	assert.Len(t, page2.Items, 1)
	assert.Equal(t, int64(3000), page2.TotalSettledQuota)
	assert.Equal(t, int64(500), page2.TotalReversedQuota)
}

func TestReverseCommissionUTF8AndPendingGuard(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	agent := createAffiliateTestUser(t, db, "rev_agent", "rev-agent", 0)
	buyer := createAffiliateTestUser(t, db, "rev_buyer", "rev-buyer", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: agent.Id, Tier: 1})
	require.NoError(t, err)

	// Credit agent wallet so we can verify pending reversal does NOT claw back anything.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", agent.Id).Updates(map[string]any{"aff_quota": 5000, "aff_history": 5000}).Error)
	now := common.GetTimestamp()
	pendingComm := model.AffiliateCommission{
		EventKey:          "pend:1",
		BeneficiaryUserId: agent.Id,
		SourceUserId:      buyer.Id,
		SourceType:        model.AffiliateSourceTopup,
		SourceRef:         "p1",
		Level:             1,
		BaseQuota:         10000,
		Rate:              0.10,
		CommissionQuota:   1000,
		Status:            model.AffiliateCommissionStatusPending,
		CreatedAt:         now,
	}
	require.NoError(t, db.Create(&pendingComm).Error)

	_, err = AdminReverseCommission(pendingComm.Id, "should not reverse pending", true)
	require.Error(t, err)
	var unchanged model.User
	require.NoError(t, db.First(&unchanged, agent.Id).Error)
	assert.Equal(t, 5000, unchanged.AffQuota)

	// Long multi-byte Chinese reason must truncate by runes cleanly without corrupting UTF-8.
	settledComm := model.AffiliateCommission{
		EventKey:          "settle:utf8",
		BeneficiaryUserId: agent.Id,
		SourceUserId:      buyer.Id,
		SourceType:        model.AffiliateSourceTopup,
		SourceRef:         "s1",
		Level:             1,
		BaseQuota:         10000,
		Rate:              0.10,
		CommissionQuota:   1000,
		Status:            model.AffiliateCommissionStatusSettled,
		CreatedAt:         now,
		SettledAt:         now,
	}
	require.NoError(t, db.Create(&settledComm).Error)
	longChineseReason := strings.Repeat("退款冲正测试原因", 60)
	res, err := AdminReverseCommission(settledComm.Id, longChineseReason, false)
	require.NoError(t, err)
	assert.Equal(t, int64(1000), res.DeductedAffQuota)

	var updatedComm model.AffiliateCommission
	require.NoError(t, db.First(&updatedComm, settledComm.Id).Error)
	assert.True(t, utf8.ValidString(updatedComm.Remark))
	assert.LessOrEqual(t, utf8.RuneCountInString(updatedComm.Remark), 255)
}

func TestDifferentialSkipForfeitAndRateEscalationPrevention(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeDifferential
	cfg.TopupCommissionRates = []float64{0.15, 0.08, 0.05}
	cfg.InactiveAncestorPolicy = operation_setting.AffiliateInactivePolicySkip

	// 1. Differential skip vs rollup with inactive intermediate agent.
	a := createAffiliateTestUser(t, db, "diff_a", "diff-a", 0)
	b := createAffiliateTestUser(t, db, "diff_b", "diff-b", 0)
	c := createAffiliateTestUser(t, db, "diff_c", "diff-c", 0)
	d := createAffiliateTestUser(t, db, "diff_d", "diff-d", 0)

	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: a.Id, Tier: 1, CanCreateSubAgent: true, CommissionRates: map[int]float64{1: 0.15}})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(b.Id, a.Id))
	disabledStatus := model.AgentStatusDisabled
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: b.Id, ParentAgentId: a.Id, Tier: 2, Status: &disabledStatus, CommissionRates: map[int]float64{1: 0.08}})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(c.Id, b.Id))
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: c.Id, ParentAgentId: b.Id, Tier: 3, CommissionRates: map[int]float64{1: 0.05}})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(d.Id, c.Id))

	// Under skip: C gets 5% (500), B's 3% spread (0.08 - 0.05) is forfeited, A gets 7% (0.15 - 0.08 = 700).
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, settleErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey: "diff-skip:1", SourceUserId: d.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "ds1", BaseQuota: 10000,
		})
		return settleErr
	}))
	var aRow, cRow model.User
	require.NoError(t, db.First(&aRow, a.Id).Error)
	require.NoError(t, db.First(&cRow, c.Id).Error)
	assert.Equal(t, 500, cRow.AffQuota)
	assert.Equal(t, 700, aRow.AffQuota, "differential skip must forfeit inactive agent's spread instead of rolling up")

	// Under rollup: C gets 5% (500), A absorbs B's spread and gets 10% (0.15 - 0.05 = 1000).
	cfg.InactiveAncestorPolicy = operation_setting.AffiliateInactivePolicyRollup
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, settleErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey: "diff-rollup:1", SourceUserId: d.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "dr1", BaseQuota: 10000,
		})
		return settleErr
	}))
	require.NoError(t, db.First(&aRow, a.Id).Error)
	require.NoError(t, db.First(&cRow, c.Id).Error)
	assert.Equal(t, 1000, cRow.AffQuota)
	assert.Equal(t, 1700, aRow.AffQuota)

	// 2. Differential 0%-rate parent cannot escalate child to Tier-1 rate.
	zeroParent := createAffiliateTestUser(t, db, "zero_p", "zero-p", 0)
	zeroChild := createAffiliateTestUser(t, db, "zero_c", "zero-c", 0)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: zeroParent.Id, Tier: 1, CanCreateSubAgent: true, CommissionRates: map[int]float64{1: 0.0}})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(zeroChild.Id, zeroParent.Id))
	_, err = PromoteDirectSubAgent(zeroParent.Id, zeroChild.Id, PromoteSubAgentRequest{CommissionRates: map[int]float64{1: 0.05}})
	assert.ErrorIs(t, err, model.ErrAgentRateExceeded)

	// Omitting rates under 0%-rate parent must cap child to 0% instead of falling back to Tier-2 default (8%).
	promotedZero, err := PromoteDirectSubAgent(zeroParent.Id, zeroChild.Id, PromoteSubAgentRequest{})
	require.NoError(t, err)
	assert.Equal(t, 0.0, promotedZero.CommissionRates[1])

	// 3. Rate escalation via omitted rates, ClearRates, and stale sub_agent_invite code in fixed_by_depth mode.
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeFixedByDepth
	cfg.TopupCommissionRates = []float64{0.15, 0.05, 0.02}

	lowParent := createAffiliateTestUser(t, db, "low_p", "low-p", 0)
	lowChild := createAffiliateTestUser(t, db, "low_c", "low-c", 0)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{
		UserId:            lowParent.Id,
		Tier:              1,
		CanCreateSubAgent: true,
		CommissionRates:   map[int]float64{1: 0.05},
	})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(lowChild.Id, lowParent.Id))

	// Promote with empty rates: child must be capped at parent's 0.05 on L1 (not platform 0.15).
	childDTO, err := PromoteDirectSubAgent(lowParent.Id, lowChild.Id, PromoteSubAgentRequest{})
	require.NoError(t, err)
	assert.InDelta(t, 0.05, childDTO.CommissionRates[1], 1e-9)

	// UpdateDirectSubAgent with ClearRates=true must ALSO remain capped at parent's 0.05.
	clearedDTO, err := UpdateDirectSubAgent(lowParent.Id, lowChild.Id, UpdateSubAgentRequest{ClearRates: true})
	require.NoError(t, err)
	assert.InDelta(t, 0.05, clearedDTO.CommissionRates[1], 1e-9)

	// Issue sub_agent_invite code granting 0.05, then admin lowers parent to 0.02;
	// registration with that code must clamp the new sub-agent to parent's current 0.02.
	codeDTO, err := CreateUserInviteCode(lowParent.Id, false, CreateInviteCodeRequest{
		Code:                 "CLAMP-CODE",
		CodeType:             model.InviteCodeTypeSubAgent,
		GrantCommissionRates: map[int]float64{1: 0.05},
	})
	require.NoError(t, err)
	_, err = AdminUpdateAgent(lowParent.Id, AdminUpdateAgentRequest{
		CommissionRates: map[int]float64{1: 0.02},
	})
	require.NoError(t, err)

	lateReg, _, err := registerUserWithInviteCode(t, "late_sub", codeDTO.Code, true)
	require.NoError(t, err)
	lateProfile, err := model.GetAgentProfileByUserId(lateReg.Id)
	require.NoError(t, err)
	require.NotNil(t, lateProfile)
	assert.InDelta(t, 0.02, model.EffectiveFixedDepthRate(lateProfile, 1, operation_setting.SnapshotAffiliateSetting()), 1e-9)
}

func TestReparentNonAgentSubtreeDepthCheckAndSameInviterAgentSync(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	operation_setting.GetAffiliateSetting().MaxAgentDepth = 3

	// Setup: A (T1) -> U (non-agent) -> B (T2, CanCreateSubAgent=true) -> C (T3).
	a := createAffiliateTestUser(t, db, "rp_a", "rp-a", 0)
	u := createAffiliateTestUser(t, db, "rp_u", "rp-u", 0)
	b := createAffiliateTestUser(t, db, "rp_b", "rp-b", 0)
	c := createAffiliateTestUser(t, db, "rp_c", "rp-c", 0)
	x := createAffiliateTestUser(t, db, "rp_x", "rp-x", 0)
	y := createAffiliateTestUser(t, db, "rp_y", "rp-y", 0)

	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: a.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(u.Id, a.Id))
	require.NoError(t, AdminRebindUserInviter(b.Id, u.Id))
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: b.Id, Tier: 2, CanCreateSubAgent: true})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(c.Id, b.Id))
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: c.Id, ParentAgentId: b.Id, Tier: 3})
	require.NoError(t, err)

	// X (T1) -> Y (T2)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: x.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(y.Id, x.Id))
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: y.Id, ParentAgentId: x.Id, Tier: 2, CanCreateSubAgent: true})
	require.NoError(t, err)

	// 1. Moving non-agent U under Y (T2) would push B->T3 and C->T4 (> maxDepth=3): MUST fail & roll back.
	err = AdminRebindUserInviter(u.Id, y.Id)
	assert.ErrorIs(t, err, model.ErrAgentDepthExceeded)
	var uAfterFail model.User
	require.NoError(t, db.First(&uAfterFail, u.Id).Error)
	assert.Equal(t, a.Id, uAfterFail.InviterId)

	// 2. Moving non-agent U under X (T1) succeeds and reconciles B.ParentAgentId -> X (T2) & X.TotalSubAgents.
	require.NoError(t, AdminRebindUserInviter(u.Id, x.Id))
	bProf, err := model.GetAgentProfileByUserId(b.Id)
	require.NoError(t, err)
	assert.Equal(t, x.Id, bProf.ParentAgentId)
	assert.Equal(t, 2, bProf.Tier)
	xProf, err := model.GetAgentProfileByUserId(x.Id)
	require.NoError(t, err)
	assert.Equal(t, 2, xProf.TotalSubAgents) // Y and B

	// 3. Moving a sub-agent (without sub-agents) to Tier 3 clamps CanCreateSubAgent=false.
	leaf := createAffiliateTestUser(t, db, "rp_leaf", "rp-leaf", 0)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: leaf.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	updatedLeaf, err := AdminUpdateAgent(leaf.Id, AdminUpdateAgentRequest{ParentAgentId: &y.Id})
	require.NoError(t, err)
	assert.Equal(t, 3, updatedLeaf.Tier)
	assert.False(t, updatedLeaf.CanCreateSubAgent, "agent moved to max_agent_depth must have CanCreateSubAgent clamped to false")

	// 4. AdminUpdateAgent updating ParentAgentId when user.InviterId ALREADY equals newParentId must still update AgentProfile.
	sameInv := createAffiliateTestUser(t, db, "rp_same", "rp-same", 0)
	require.NoError(t, AdminRebindUserInviter(sameInv.Id, a.Id))
	_, err = AdminCreateAgent(AdminCreateAgentRequest{UserId: sameInv.Id, ParentAgentId: 0, Tier: 1})
	require.NoError(t, err)
	synced, err := AdminUpdateAgent(sameInv.Id, AdminUpdateAgentRequest{ParentAgentId: &a.Id})
	require.NoError(t, err)
	assert.Equal(t, a.Id, synced.ParentAgentId)
	assert.Equal(t, 2, synced.Tier)

	// 5. Concurrent opposing reparents (p1->c2 where p2->c2, and p2->c1 where p1->c1) must never create a cycle.
	p1 := createAffiliateTestUser(t, db, "race_p1", "race-p1", 0)
	c1 := createAffiliateTestUser(t, db, "race_c1", "race-c1", 0)
	p2 := createAffiliateTestUser(t, db, "race_p2", "race-p2", 0)
	c2 := createAffiliateTestUser(t, db, "race_c2", "race-c2", 0)
	require.NoError(t, AdminRebindUserInviter(c1.Id, p1.Id))
	require.NoError(t, AdminRebindUserInviter(c2.Id, p2.Id))

	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		errs[0] = AdminRebindUserInviter(p1.Id, c2.Id)
	}()
	go func() {
		defer wg.Done()
		errs[1] = AdminRebindUserInviter(p2.Id, c1.Id)
	}()
	wg.Wait()

	// Exactly one succeeds and the other must be rejected with ErrAgentCycleDetected.
	succeeded := 0
	cycleErrors := 0
	for _, e := range errs {
		if e == nil {
			succeeded++
		} else if e == model.ErrAgentCycleDetected {
			cycleErrors++
		}
	}
	assert.Equal(t, 1, succeeded)
	assert.Equal(t, 1, cycleErrors)
}

func TestValidateInviteCodeAntiEnumerationAndDisabledGate(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	agent := createAffiliateTestUser(t, db, "enum_agent", "enum-agent", 0)
	disabledOwner := createAffiliateTestUser(t, db, "enum_dis", "enum-dis", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: agent.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)

	// Exhausted code.
	exCode, err := CreateUserInviteCode(agent.Id, false, CreateInviteCodeRequest{Code: "ENUM-EXH", MaxUses: 1})
	require.NoError(t, err)
	_, _, err = registerUserWithInviteCode(t, "enum_used_by", exCode.Code, true)
	require.NoError(t, err)

	// Expired code (set expires_at in past).
	expCode, err := CreateUserInviteCode(agent.Id, false, CreateInviteCodeRequest{Code: "ENUM-EXP"})
	require.NoError(t, err)
	require.NoError(t, db.Model(&model.InviteCode{}).Where("id = ?", expCode.Id).Update("expires_at", common.GetTimestamp()-100).Error)

	// Disabled owner legacy code.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", disabledOwner.Id).Update("status", common.UserStatusDisabled).Error)

	const expectedGeneric = "Invitation code is invalid or unavailable"
	for _, probe := range []string{"ENUM-MISSING", exCode.Code, expCode.Code, disabledOwner.AffCode} {
		resp, valErr := ValidateInviteCode(probe)
		require.NoError(t, valErr)
		assert.False(t, resp.Valid)
		assert.Equal(t, expectedGeneric, resp.Reason, "probe %q must return uniform anti-enumeration reason", probe)
	}

	// When affiliate system is disabled (Enabled=false), AllowNonAgentInvite=false and
	// multi-level RegisterBonusLevels must NOT restrict legacy invites or pay L2 register bonuses.
	cfg := operation_setting.GetAffiliateSetting()
	cfg.Enabled = false
	cfg.AllowNonAgentInvite = false
	cfg.RegisterBonusLevels = []int{1000, 500}
	common.QuotaForInviter = 300

	nonAgentL1 := createAffiliateTestUser(t, db, "legacy_l1", "leg-l1", 0)
	nonAgentL2, _, err := registerUserWithInviteCode(t, "legacy_l2", nonAgentL1.AffCode, true)
	require.NoError(t, err)
	_, _, err = registerUserWithInviteCode(t, "legacy_l3", nonAgentL2.AffCode, true)
	require.NoError(t, err)

	var l1Row, l2Row model.User
	require.NoError(t, db.First(&l1Row, nonAgentL1.Id).Error)
	require.NoError(t, db.First(&l2Row, nonAgentL2.Id).Error)
	// L1 got 300 from L2's registration only (NOT 500 L2 bonus from L3's registration).
	assert.Equal(t, 300, l1Row.AffQuota)
	// L2 got 300 (legacy common.QuotaForInviter, NOT 1000 from RegisterBonusLevels).
	assert.Equal(t, 300, l2Row.AffQuota)
}

func TestRedemptionCommissionAndTransferWalletCap(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true
	cfg.TopupCommissionRates = []float64{0.10, 0.05}
	cfg.CommissionSources.Redemption = false

	agent := createAffiliateTestUser(t, db, "red_agent", "red-agent", 0)
	buyer := createAffiliateTestUser(t, db, "red_buyer", "red-buyer", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: agent.Id, Tier: 1})
	require.NoError(t, err)
	require.NoError(t, AdminRebindUserInviter(buyer.Id, agent.Id))

	// With CommissionSources.Redemption=false, redeeming does NOT pay commission.
	r1 := &model.Redemption{
		UserId:      agent.Id,
		Key:         "REDEEM-NO-COMM-00000000000000001",
		Status:      common.RedemptionCodeStatusEnabled,
		Name:        "no-comm",
		Quota:       10000,
		CreatedTime: common.GetTimestamp(),
	}
	require.NoError(t, db.Create(r1).Error)
	_, err = model.Redeem(r1.Key, buyer.Id)
	require.NoError(t, err)
	var agentRow model.User
	require.NoError(t, db.First(&agentRow, agent.Id).Error)
	assert.Equal(t, 0, agentRow.AffQuota)

	// With CommissionSources.Redemption=true, redeeming settles commission atomically.
	cfg.CommissionSources.Redemption = true
	r2 := &model.Redemption{
		UserId:      agent.Id,
		Key:         "REDEEM-WITH-COMM-000000000000002",
		Status:      common.RedemptionCodeStatusEnabled,
		Name:        "with-comm",
		Quota:       10000,
		CreatedTime: common.GetTimestamp(),
	}
	require.NoError(t, db.Create(r2).Error)
	_, err = model.Redeem(r2.Key, buyer.Id)
	require.NoError(t, err)
	require.NoError(t, db.First(&agentRow, agent.Id).Error)
	assert.Equal(t, 1000, agentRow.AffQuota)

	// TransferAffQuotaToQuota must reject transfers that exceed common.MaxWalletQuota.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", agent.Id).Updates(map[string]any{
		"quota":     common.MaxWalletQuota - 100000,
		"aff_quota": 500000,
	}).Error)
	agentRow.Id = agent.Id
	err = agentRow.TransferAffQuotaToQuota(500000)
	assert.ErrorIs(t, err, model.ErrTopUpQuotaLimitExceeded)
}

func TestReverseRegisterInviteeAccountingAndDifferentialOverviewRates(t *testing.T) {
	db := setupAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.CommissionMode = operation_setting.AffiliateCommissionModeDifferential
	cfg.TopupCommissionRates = []float64{0.15, 0.08, 0.05}
	common.QuotaForInvitee = 2000

	// 1. GetAffiliateOverview in differential mode must return Tier 2's differential cap (0.08), NOT Tier 1's 0.15.
	l1 := createAffiliateTestUser(t, db, "ov_l1", "ov-l1", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: l1.Id, Tier: 1, CanCreateSubAgent: true})
	require.NoError(t, err)
	subCode, err := CreateUserInviteCode(l1.Id, false, CreateInviteCodeRequest{
		Code:                   "OV-DIFF-L2",
		CodeType:               model.InviteCodeTypeSubAgent,
		GrantCanCreateSubAgent: true,
	})
	require.NoError(t, err)

	// Register L2 sub-agent via subCode so they receive a register_invitee bonus (2000 -> users.quota) AND Tier 2 profile (no custom override).
	l2, bindRes, err := registerUserWithInviteCode(t, "ov_l2", subCode.Code, true)
	require.NoError(t, err)
	require.NotNil(t, bindRes)
	assert.Equal(t, 2000, bindRes.InviteeBonusQuota)

	ovL2, err := GetAffiliateOverview(l2.Id)
	require.NoError(t, err)
	assert.InDelta(t, 0.08, ovL2.EffectiveRates[1], 1e-9, "Tier 2 agent with no override must see Tier 2 differential cap (0.08), not Tier 1 (0.15)")
	_, hasL2Key := ovL2.EffectiveRates[2]
	assert.False(t, hasL2Key)

	// 2. Reversing register_invitee ledger entry must deduct directly from users.quota (even with deductWalletOnShortfall=false)
	// and NEVER touch aff_quota, aff_history, or agent_profiles.total_commission_quota.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", l2.Id).Updates(map[string]any{
		"aff_quota":   3000,
		"aff_history": 3000,
	}).Error)
	require.NoError(t, db.Model(&model.AgentProfile{}).Where("user_id = ?", l2.Id).
		Update("total_commission_quota", 3000).Error)

	var inviteeComm model.AffiliateCommission
	require.NoError(t, db.Where("beneficiary_user_id = ? AND source_type = ?", l2.Id, model.AffiliateSourceRegisterInvitee).First(&inviteeComm).Error)
	assert.Equal(t, 0, inviteeComm.Level)

	revRes, err := AdminReverseCommission(inviteeComm.Id, "abuse invitee bonus", false)
	require.NoError(t, err)
	assert.Equal(t, int64(0), revRes.DeductedAffQuota)
	assert.Equal(t, int64(2000), revRes.DeductedWalletQuota)
	assert.Equal(t, int64(0), revRes.UnrecoveredQuota)

	var l2After model.User
	require.NoError(t, db.First(&l2After, l2.Id).Error)
	assert.Equal(t, 0, l2After.Quota)
	assert.Equal(t, 3000, l2After.AffQuota)
	assert.Equal(t, 3000, l2After.AffHistoryQuota)

	l2ProfileAfter, err := model.GetAgentProfileByUserId(l2.Id)
	require.NoError(t, err)
	assert.Equal(t, int64(3000), l2ProfileAfter.TotalCommissionQuota)
}
