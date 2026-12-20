package service

import (
	"bytes"
	"encoding/csv"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupEnterpriseAffiliateTestEnv(t *testing.T) *gorm.DB {
	t.Helper()
	db := setupAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.PersonalApplyEnabled = true
	cfg.PersonalAutoApprove = false
	cfg.PersonalCanCreateSubAgent = false
	cfg.EnterpriseApplyEnabled = true
	cfg.EnterpriseMaxCodes = 100
	cfg.EnterpriseMaxSeats = 10
	cfg.EnterpriseBrandedSignupEnabled = true
	cfg.EnterpriseQuotaAllocationEnable = true
	cfg.EnterpriseAllocationSingleCap = 0
	cfg.EnterpriseAllocationDailyCap = 0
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
	return db
}

func TestPersonalAutoApproveAndManualReviewLifecycle(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()

	admin := createAffiliateTestUser(t, db, "admin_rev", "ADMREV01", 0)
	rootAgent := createAffiliateTestUser(t, db, "root_ag", "ROOTAG01", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:            rootAgent.Id,
		AgentType:         model.AgentTypePersonal,
		Tier:              1,
		CanCreateSubAgent: true,
	})
	require.NoError(t, err)

	// 1) Manual review path: submit -> duplicate blocked -> reject -> re-apply -> approve.
	applicant, _, err := registerUserWithInviteCode(t, "manual_user", "ROOTAG01", true)
	require.NoError(t, err)

	app1, err := SubmitAgentApplication(applicant.Id, SubmitAgentApplicationRequest{
		ApplyType:     model.AgentTypePersonal,
		ContactName:   "Alice",
		ContactEmail:  "alice@example.com",
		BusinessScope: "Tech blog",
	})
	require.NoError(t, err)
	assert.Equal(t, model.AgentApplicationStatusPending, app1.Status)
	assert.False(t, app1.IsUpgrade)

	// Duplicate pending must be rejected.
	_, err = SubmitAgentApplication(applicant.Id, SubmitAgentApplicationRequest{
		ApplyType:   model.AgentTypePersonal,
		ContactName: "Alice 2",
	})
	require.ErrorIs(t, err, model.ErrAgentApplicationPendingExists)

	// Admin rejects.
	rejected, err := AdminRejectAgentApplication(app1.Id, admin.Id, "Incomplete channel details")
	require.NoError(t, err)
	assert.Equal(t, model.AgentApplicationStatusRejected, rejected.Status)

	// Cannot review an already-reviewed application.
	_, err = AdminApproveAgentApplication(app1.Id, admin.Id, AdminApproveApplicationRequest{})
	require.ErrorIs(t, err, model.ErrAgentApplicationAlreadyReviewed)

	// Re-apply after rejection succeeds.
	app2, err := SubmitAgentApplication(applicant.Id, SubmitAgentApplicationRequest{
		ApplyType:     model.AgentTypePersonal,
		ContactName:   "Alice",
		ContactPhone:  "13800138000",
		BusinessScope: "Developer YouTube",
	})
	require.NoError(t, err)
	assert.Equal(t, model.AgentApplicationStatusPending, app2.Status)

	reviewed, err := AdminApproveAgentApplication(app2.Id, admin.Id, AdminApproveApplicationRequest{
		ReviewNote: "Verified",
	})
	require.NoError(t, err)
	assert.Equal(t, model.AgentApplicationStatusApproved, reviewed.Application.Status)
	assert.Equal(t, model.AgentTypePersonal, reviewed.Agent.AgentType)
	// Preserves natural inviter parent agent relationship (Tier 2 under rootAgent).
	assert.Equal(t, rootAgent.Id, reviewed.Agent.ParentAgentId)
	assert.Equal(t, 2, reviewed.Agent.Tier)

	// 2) Auto-approve path for Personal agents.
	cfg.PersonalAutoApprove = true
	cfg.PersonalCanCreateSubAgent = true
	autoApplicant, _, err := registerUserWithInviteCode(t, "auto_user", "ROOTAG01", true)
	require.NoError(t, err)

	autoApp, err := SubmitAgentApplication(autoApplicant.Id, SubmitAgentApplicationRequest{
		ApplyType:   model.AgentTypePersonal,
		ContactName: "Bob",
	})
	require.NoError(t, err)
	assert.Equal(t, model.AgentApplicationStatusApproved, autoApp.Status)
	autoProfile, err := model.GetAgentProfileByUserId(autoApplicant.Id)
	require.NoError(t, err)
	require.NotNil(t, autoProfile)
	assert.Equal(t, model.AgentTypePersonal, autoProfile.EffectiveAgentType())
	assert.Equal(t, rootAgent.Id, autoProfile.ParentAgentId)
	assert.Equal(t, 2, autoProfile.Tier)
	assert.True(t, autoProfile.CanCreateSubAgent)
}

func TestPersonalToEnterpriseUpgradePreservesLineageAndAssets(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true

	admin := createAffiliateTestUser(t, db, "admin_up", "ADMUP001", 0)
	personalUser := createAffiliateTestUser(t, db, "personal_pro", "PERPRO01", 0)

	createdPersonal, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:            personalUser.Id,
		AgentType:         model.AgentTypePersonal,
		Tier:              1,
		CanCreateSubAgent: true,
	})
	require.NoError(t, err)
	originalProfileId := createdPersonal.Id

	// Create campaign code, recruit customer & settle commission BEFORE upgrade.
	code, err := CreateUserInviteCode(personalUser.Id, false, CreateInviteCodeRequest{
		Code:     "PERCAMP1",
		CodeType: model.InviteCodeTypeUser,
		Label:    "Personal Campaign",
	})
	require.NoError(t, err)

	customer, _, err := registerUserWithInviteCode(t, "cust_before_up", code.Code, true)
	require.NoError(t, err)

	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, txErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:PRE-UPGRADE-1",
			SourceUserId: customer.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "PRE-UPGRADE-1",
			BaseQuota:    100000,
		})
		return txErr
	}))

	beforeUser, err := model.GetUserById(personalUser.Id, false)
	require.NoError(t, err)
	assert.Equal(t, 10000, beforeUser.AffQuota)

	// Submit Enterprise KYB Upgrade application.
	app, err := SubmitAgentApplication(personalUser.Id, SubmitAgentApplicationRequest{
		ApplyType:             model.AgentTypeEnterprise,
		CompanyName:           "Acme Cloud Tech Ltd.",
		TaxId:                 "91110000MA01234567",
		ContactName:           "Zhang Wei",
		ContactPhone:          "13900139000",
		ContactEmail:          "partner@acme.example.com",
		BrandName:             "Acme AI Gateway",
		BrandLogoURL:          "https://cdn.example.com/acme-logo.png",
		BrandWelcomeText:      "Welcome from Acme Cloud Enterprise Partner",
		BrandSupportContact:   "support@acme.example.com",
		SettlementBankName:    "China Merchants Bank",
		SettlementBankBranch:  "Beijing Chaoyang Branch",
		SettlementBankAccount: "6225880100009999",
		SettlementAccountName: "Acme Cloud Tech Ltd.",
		InvoiceType:           model.AffiliateInvoiceTypeVATSpecial,
	})
	require.NoError(t, err)
	assert.True(t, app.IsUpgrade)
	assert.Equal(t, model.AgentApplicationStatusPending, app.Status)

	// Admin approves upgrade with contract code and enterprise caps.
	canAlloc := true
	maxCodes := 150
	maxSeats := 15
	result, err := AdminApproveAgentApplication(app.Id, admin.Id, AdminApproveApplicationRequest{
		ContractCode:     "ENT-2026-0088",
		CanAllocateQuota: &canAlloc,
		MaxInviteCodes:   &maxCodes,
		MaxTeamSeats:     &maxSeats,
		ReviewNote:       "KYB verified",
	})
	require.NoError(t, err)
	assert.Equal(t, originalProfileId, result.Agent.Id, "upgrade must preserve AgentProfile row in place")
	assert.Equal(t, model.AgentTypeEnterprise, result.Agent.AgentType)
	assert.Equal(t, "Acme Cloud Tech Ltd.", result.Agent.CompanyName)
	assert.Equal(t, "ENT-2026-0088", result.Agent.ContractCode)
	assert.Equal(t, 150, result.Agent.EffectiveMaxCodes)
	assert.Equal(t, 15, result.Agent.EffectiveMaxSeats)
	assert.True(t, result.Agent.CanAllocateQuota)

	// Verify all lineage, invite codes, aff_quota, and commissions remain completely intact!
	afterUser, err := model.GetUserById(personalUser.Id, false)
	require.NoError(t, err)
	assert.Equal(t, beforeUser.AffQuota, afterUser.AffQuota)
	assert.Equal(t, beforeUser.AffHistoryQuota, afterUser.AffHistoryQuota)

	team, err := ListAffiliateTeam(personalUser.Id, AffiliateTeamFilter{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.Equal(t, int64(1), team.Total)
	assert.Equal(t, customer.Id, team.Items[0].UserId)

	codes, err := ListUserInviteCodes(personalUser.Id, "", nil, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(1), codes.Total)
	assert.Equal(t, "PERCAMP1", codes.Items[0].Code)

	comms, err := ListAffiliateCommissions(AffiliateCommissionFilter{BeneficiaryUserId: personalUser.Id})
	require.NoError(t, err)
	assert.Equal(t, int64(1), comms.Total)
	assert.Equal(t, int64(10000), comms.TotalSettledQuota)

	// Verify branded /api/invite/validate output for upgraded enterprise.
	valResp, err := ValidateInviteCode("PERCAMP1")
	require.NoError(t, err)
	require.True(t, valResp.Valid)
	require.NotNil(t, valResp.Branding)
	assert.Equal(t, model.AgentTypeEnterprise, valResp.Branding.AgentType)
	assert.Equal(t, "Acme AI Gateway", valResp.Branding.BrandName)
	assert.Equal(t, "https://cdn.example.com/acme-logo.png", valResp.Branding.LogoURL)
	assert.True(t, valResp.Branding.Verified)

	// Disabling global branded signup toggle hides branding cleanly.
	cfg.EnterpriseBrandedSignupEnabled = false
	valNoBrand, err := ValidateInviteCode("PERCAMP1")
	require.NoError(t, err)
	assert.Nil(t, valNoBrand.Branding)

	// Invalid brand logo URL rejected on self-service enterprise profile update.
	badLogo := "javascript:alert(1)"
	_, err = UpdateEnterpriseProfileForActor(personalUser.Id, 0, UpdateEnterpriseProfileRequest{
		BrandLogoURL: &badLogo,
	})
	require.Error(t, err)
}

func TestEnterpriseMultiSeatRBACMatrixAndWorkspaceScoping(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true

	owner := createAffiliateTestUser(t, db, "ent_owner", "ENTOWN01", 0)
	manager := createAffiliateTestUser(t, db, "ent_mgr", "ENTMGR01", 0)
	salesA := createAffiliateTestUser(t, db, "ent_sales_a", "ENTSLA01", 0)
	salesB := createAffiliateTestUser(t, db, "ent_sales_b", "ENTSLB01", 0)
	finance := createAffiliateTestUser(t, db, "ent_fin", "ENTFIN01", 0)
	outsider := createAffiliateTestUser(t, db, "outsider", "OUTSID01", 0)

	// Fund owner wallet & aff_quota for allocation / payout tests.
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", owner.Id).Updates(map[string]any{
		"quota":     500000,
		"aff_quota": 200000,
	}).Error)

	canAlloc := true
	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:                owner.Id,
		AgentType:             model.AgentTypeEnterprise,
		Tier:                  1,
		CanCreateSubAgent:     true,
		CanAllocateQuota:      &canAlloc,
		CompanyName:           "Nebula Enterprise Corp",
		TaxId:                 "91310000MA99999999",
		BrandName:             "Nebula AI",
		SettlementBankName:    "ICBC",
		SettlementBankAccount: "6222000011112222",
		SettlementAccountName: "Nebula Enterprise Corp",
		DefaultInvoiceType:    model.AffiliateInvoiceTypeVATNormal,
		MaxTeamSeats:          4,
	})
	require.NoError(t, err)

	// Add manager, salesA, salesB, finance (4 seats = max).
	_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{Username: manager.Username, Role: model.AgentMemberRoleManager})
	require.NoError(t, err)
	_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{Username: salesA.Username, Role: model.AgentMemberRoleSales})
	require.NoError(t, err)
	_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{Username: salesB.Username, Role: model.AgentMemberRoleSales})
	require.NoError(t, err)
	_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{Username: finance.Username, Role: model.AgentMemberRoleFinance})
	require.NoError(t, err)

	// 5th seat exceeds max_team_seats=4.
	_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{Username: outsider.Username, Role: model.AgentMemberRoleSales})
	require.ErrorIs(t, err, model.ErrAgentMemberSeatLimitReached)

	// Self-agent summary & workspaces reflect delegated seats.
	salesSummary, err := GetSelfAgentSummary(salesA.Id)
	require.NoError(t, err)
	assert.Equal(t, 1, salesSummary.EnterpriseSeats)
	wsList, err := ListAffiliateWorkspaces(salesA.Id)
	require.NoError(t, err)
	require.Len(t, wsList, 2)
	assert.Equal(t, owner.Id, wsList[1].AgentUserId)
	assert.Equal(t, model.AgentMemberRoleSales, wsList[1].Role)

	// Outsider is rejected on every enterprise workspace call.
	_, err = GetAffiliateOverviewForActor(outsider.Id, owner.Id)
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Sales A creates own user_invite code; CANNOT create sub_agent_invite.
	salesACode, err := CreateUserInviteCodeForActor(salesA.Id, owner.Id, false, CreateInviteCodeRequest{
		Code:     "SALESAC1",
		CodeType: model.InviteCodeTypeUser,
		Label:    "Sales A Deal",
	})
	require.NoError(t, err)
	assert.Equal(t, owner.Id, salesACode.OwnerUserId)
	assert.Equal(t, salesA.Id, salesACode.OperatorUserId)

	_, err = CreateUserInviteCodeForActor(salesA.Id, owner.Id, false, CreateInviteCodeRequest{
		Code:     "SALESASUB",
		CodeType: model.InviteCodeTypeSubAgent,
	})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Sales B creates own code; Sales A CANNOT edit or revoke Sales B's code.
	salesBCode, err := CreateUserInviteCodeForActor(salesB.Id, owner.Id, false, CreateInviteCodeRequest{
		Code:     "SALESBC1",
		CodeType: model.InviteCodeTypeUser,
		Label:    "Sales B Deal",
	})
	require.NoError(t, err)
	newLabel := "Hijacked"
	_, err = UpdateUserInviteCodeForActor(salesA.Id, owner.Id, salesBCode.Id, UpdateInviteCodeRequest{Label: &newLabel})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	err = RevokeUserInviteCodeForActor(salesA.Id, owner.Id, salesBCode.Id)
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Register customers under Sales A and Sales B and settle commissions.
	custA, _, err := registerUserWithInviteCode(t, "cust_sales_a", "SALESAC1", true)
	require.NoError(t, err)
	custB, _, err := registerUserWithInviteCode(t, "cust_sales_b", "SALESBC1", true)
	require.NoError(t, err)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		if _, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey: "topup:SA1", SourceUserId: custA.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "SA1", BaseQuota: 50000,
		}); err != nil {
			return err
		}
		_, err := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey: "topup:SB1", SourceUserId: custB.Id, SourceType: model.AffiliateSourceTopup, SourceRef: "SB1", BaseQuota: 80000,
		})
		return err
	}))

	// Sales A only sees custA in team, commissions, and analytics!
	teamA, err := ListAffiliateTeamForActor(salesA.Id, owner.Id, AffiliateTeamFilter{Page: 1, PageSize: 20})
	require.NoError(t, err)
	require.Equal(t, int64(1), teamA.Total)
	assert.Equal(t, custA.Id, teamA.Items[0].UserId)

	commA, err := ListUserAffiliateCommissionsForActor(salesA.Id, owner.Id, AffiliateCommissionFilter{Page: 1, PageSize: 20})
	require.NoError(t, err)
	require.Equal(t, int64(1), commA.Total)
	assert.Equal(t, custA.Id, commA.Items[0].SourceUserId)

	analyticsA, err := GetAffiliateChannelAnalyticsForActor(salesA.Id, owner.Id, AffiliateChannelAnalyticsFilter{Page: 1, PageSize: 20})
	require.NoError(t, err)
	require.Equal(t, int64(1), analyticsA.Total)
	assert.Equal(t, "SALESAC1", analyticsA.Items[0].Code)
	assert.Equal(t, int64(5000), analyticsA.Items[0].TotalCommissionQuota)

	// Sales A cannot access payouts, allocations, statements, tree, members, profile, or webhooks.
	_, err = ListAffiliatePayoutsForActor(salesA.Id, owner.Id, AffiliatePayoutFilter{})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = AllocateQuotaForActor(salesA.Id, owner.Id, CreateQuotaAllocationRequest{TargetUserId: custA.Id, QuotaAmount: 100})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = GetAffiliateStatementForActor(salesA.Id, owner.Id, AffiliateStatementFilter{})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = GetAffiliateTeamTreeForActor(salesA.Id, owner.Id, owner.Id, 1, 20)
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Finance CAN view statements & submit payouts, but CANNOT create codes or allocate quota or manage members.
	stmtFin, err := GetAffiliateStatementForActor(finance.Id, owner.Id, AffiliateStatementFilter{})
	require.NoError(t, err)
	assert.Equal(t, int64(13000), stmtFin.CommissionSettledQuota)
	payoutFin, err := CreateAffiliatePayoutForActor(finance.Id, owner.Id, CreateAffiliatePayoutRequest{
		QuotaAmount:  5000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodCorporateBank,
	})
	require.NoError(t, err)
	assert.Equal(t, finance.Id, payoutFin.SubmittedByUserId)
	_, err = CreateUserInviteCodeForActor(finance.Id, owner.Id, false, CreateInviteCodeRequest{Code: "FINCODE1"})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = AllocateQuotaForActor(finance.Id, owner.Id, CreateQuotaAllocationRequest{TargetUserId: custA.Id, QuotaAmount: 100})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Manager CAN allocate quota, promote sub-agents, manage codes; CANNOT access payouts or manage members/profile.
	allocMgr, err := AllocateQuotaForActor(manager.Id, owner.Id, CreateQuotaAllocationRequest{
		TargetUserId: custA.Id,
		SourcePool:   model.QuotaAllocationPoolWallet,
		QuotaAmount:  2000,
	})
	require.NoError(t, err)
	assert.Equal(t, manager.Id, allocMgr.OperatorUserId)
	_, err = ListAffiliatePayoutsForActor(manager.Id, owner.Id, AffiliatePayoutFilter{})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	_, err = AddEnterpriseMemberForActor(manager.Id, owner.Id, AddEnterpriseMemberRequest{Username: outsider.Username, Role: model.AgentMemberRoleSales})
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

	// Downgrading enterprise -> personal via AdminUpdateAgent disables active seats cleanly.
	personalType := model.AgentTypePersonal
	_, err = AdminUpdateAgent(owner.Id, AdminUpdateAgentRequest{AgentType: &personalType})
	require.NoError(t, err)
	_, err = GetAffiliateOverviewForActor(manager.Id, owner.Id)
	require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
}

func TestEnterpriseQuotaAllocationCapsIdempotencyAndNoCommissionLoop(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true
	cfg.CommissionSources = operation_setting.AffiliateCommissionSources{
		OnlineTopup: true, Subscription: true, Redemption: true, ManualTopup: true,
	}

	ent := createAffiliateTestUser(t, db, "ent_alloc", "ENTALL01", 0)
	unrelated := createAffiliateTestUser(t, db, "unrelated", "UNREL001", 0)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", ent.Id).Updates(map[string]any{
		"quota":     100000,
		"aff_quota": 50000,
	}).Error)

	canAlloc := true
	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:              ent.Id,
		AgentType:           model.AgentTypeEnterprise,
		Tier:                1,
		CanAllocateQuota:    &canAlloc,
		AllocationSingleCap: 20000,
		AllocationDailyCap:  30000,
	})
	require.NoError(t, err)

	downline, _, err := registerUserWithInviteCode(t, "down_alloc", "ENTALL01", true)
	require.NoError(t, err)

	// 1) Non-downline rejected.
	_, err = AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId: unrelated.Id,
		SourcePool:   model.QuotaAllocationPoolWallet,
		QuotaAmount:  1000,
	})
	require.ErrorIs(t, err, model.ErrQuotaAllocationTargetInvalid)

	// 2) Single cap exceeded rejected.
	_, err = AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId: downline.Id,
		SourcePool:   model.QuotaAllocationPoolWallet,
		QuotaAmount:  25000,
	})
	require.ErrorIs(t, err, model.ErrQuotaAllocationCapExceeded)

	// 3) Valid allocation from wallet + idempotent replay.
	a1, err := AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId:   downline.Id,
		SourcePool:     model.QuotaAllocationPoolWallet,
		QuotaAmount:    18000,
		IdempotencyKey: "alloc-key-1",
		Remark:         "Initial client balance",
	})
	require.NoError(t, err)
	a1Replay, err := AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId:   downline.Id,
		SourcePool:     model.QuotaAllocationPoolWallet,
		QuotaAmount:    18000,
		IdempotencyKey: "alloc-key-1",
	})
	require.NoError(t, err)
	assert.Equal(t, a1.Id, a1Replay.Id)

	// 4) Valid allocation from aff_quota pool (12000 -> total today = 30000 = daily cap).
	_, err = AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId: downline.Id,
		SourcePool:   model.QuotaAllocationPoolAffQuota,
		QuotaAmount:  12000,
	})
	require.NoError(t, err)

	// 5) Next 1 quota exceeds daily cap (30000).
	_, err = AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
		TargetUserId: downline.Id,
		SourcePool:   model.QuotaAllocationPoolWallet,
		QuotaAmount:  1,
	})
	require.ErrorIs(t, err, model.ErrQuotaAllocationCapExceeded)

	// Verify exact balances & ZERO commission records created (no infinite loop!).
	entAfter, err := model.GetUserById(ent.Id, false)
	require.NoError(t, err)
	downAfter, err := model.GetUserById(downline.Id, false)
	require.NoError(t, err)
	assert.Equal(t, 100000-18000, entAfter.Quota)
	assert.Equal(t, 50000-12000, entAfter.AffQuota)
	assert.Equal(t, 30000, downAfter.Quota)

	var commCount int64
	require.NoError(t, db.Model(&model.AffiliateCommission{}).Count(&commCount).Error)
	assert.Equal(t, int64(0), commCount, "quota allocations must never generate affiliate commissions")
}

func TestUnifiedPayoutEscrowDoubleSpendCancelRejectAndInvoiceWorkflow(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)

	admin := createAffiliateTestUser(t, db, "admin_pay", "ADMPAY01", 0)
	personal := createAffiliateTestUser(t, db, "pers_pay", "PERPAY01", 0)
	ent := createAffiliateTestUser(t, db, "ent_pay", "ENTPAY01", 0)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", personal.Id).Updates(map[string]any{
		"aff_quota":   1000000,
		"aff_history": 1000000,
	}).Error)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", ent.Id).Updates(map[string]any{
		"aff_quota":   2000000,
		"aff_history": 2000000,
	}).Error)

	_, err := AdminCreateAgent(AdminCreateAgentRequest{UserId: personal.Id, AgentType: model.AgentTypePersonal, Tier: 1})
	require.NoError(t, err)
	_, err = AdminCreateAgent(AdminCreateAgentRequest{
		UserId:                ent.Id,
		AgentType:             model.AgentTypeEnterprise,
		Tier:                  1,
		CompanyName:           "Star Corp",
		TaxId:                 "91440300MA55555555",
		SettlementBankName:    "Bank of China",
		SettlementBankBranch:  "Shenzhen Branch",
		SettlementBankAccount: "4563510000008888",
		SettlementAccountName: "Star Corp",
		DefaultInvoiceType:    model.AffiliateInvoiceTypeVATSpecial,
	})
	require.NoError(t, err)

	// Personal cannot request corporate_bank.
	_, err = CreateAffiliatePayoutForActor(personal.Id, 0, CreateAffiliatePayoutRequest{
		QuotaAmount:  600000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodCorporateBank,
		AccountName:  "Personal User",
		AccountNo:    "62220000",
		BankName:     "BOC",
	})
	require.ErrorIs(t, err, model.ErrAgentEnterpriseRequired)

	// Personal submits payout of 600,000 -> escrowed immediately from aff_quota (remaining = 400,000).
	p1, err := CreateAffiliatePayoutForActor(personal.Id, 0, CreateAffiliatePayoutRequest{
		QuotaAmount:  600000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
		AccountName:  "Personal User",
		AccountNo:    "pers@alipay.com",
	})
	require.NoError(t, err)
	assert.Equal(t, model.AffiliatePayoutStatusPending, p1.Status)
	assert.Equal(t, model.AffiliateInvoiceStatusNotRequired, p1.InvoiceStatus)

	// Double-spend prevention: trying to transfer 500,000 to wallet OR submit another 500,000 payout MUST FAIL.
	pUser, err := model.GetUserById(personal.Id, false)
	require.NoError(t, err)
	assert.Equal(t, 400000, pUser.AffQuota)
	err = pUser.TransferAffQuotaToQuota(500000)
	require.Error(t, err)
	_, err = CreateAffiliatePayoutForActor(personal.Id, 0, CreateAffiliatePayoutRequest{
		QuotaAmount:  500000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
		AccountName:  "Personal User",
		AccountNo:    "pers@alipay.com",
	})
	require.ErrorIs(t, err, model.ErrAffiliatePayoutInsufficientQuota)

	// Cancel pending payout -> atomically refunds back to 1,000,000!
	cancelled, err := CancelAffiliatePayoutForActor(personal.Id, 0, p1.Id, "Changed mind")
	require.NoError(t, err)
	assert.Equal(t, model.AffiliatePayoutStatusCancelled, cancelled.Status)
	pUser, _ = model.GetUserById(personal.Id, false)
	assert.Equal(t, 1000000, pUser.AffQuota)

	// Concurrent payout race test: 5 goroutines each requesting 600,000 from 1,000,000 -> at most 1 succeeds!
	var wg sync.WaitGroup
	var succeeded atomic.Int32
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, raceErr := CreateAffiliatePayoutForActor(personal.Id, 0, CreateAffiliatePayoutRequest{
				QuotaAmount:  600000,
				PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
				AccountName:  "Personal User",
				AccountNo:    "pers@alipay.com",
			})
			if raceErr == nil {
				succeeded.Add(1)
			}
		}()
	}
	wg.Wait()
	assert.Equal(t, int32(1), succeeded.Load(), "only one concurrent 600k payout may succeed from 1M balance")

	// Enterprise corporate settlement & VAT invoice workflow.
	entPayout, err := CreateAffiliatePayoutForActor(ent.Id, 0, CreateAffiliatePayoutRequest{
		QuotaAmount:  1000000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodCorporateBank,
	})
	require.NoError(t, err)
	assert.Equal(t, model.AffiliateInvoiceStatusPending, entPayout.InvoiceStatus)
	assert.Equal(t, "Star Corp", entPayout.InvoiceTitle)
	assert.Equal(t, "91440300MA55555555", entPayout.InvoiceTaxId)

	// Admin approves -> still cannot mark paid until invoice received!
	_, err = AdminApproveAffiliatePayout(entPayout.Id, admin.Id, AdminPayoutActionRequest{ReviewNote: "Approved"})
	require.NoError(t, err)
	_, err = AdminPayAffiliatePayout(entPayout.Id, admin.Id, AdminPayoutActionRequest{PaymentReference: "BANK-001"})
	require.ErrorIs(t, err, model.ErrAffiliatePayoutInvoiceRequired)

	// Enterprise submits invoice no; Admin confirms receipt & pays.
	_, err = SubmitAffiliatePayoutInvoiceForActor(ent.Id, 0, entPayout.Id, "INV-2026-0099")
	require.NoError(t, err)
	paid, err := AdminPayAffiliatePayout(entPayout.Id, admin.Id, AdminPayoutActionRequest{
		PaymentReference:       "BANK-001",
		ConfirmInvoiceReceived: true,
	})
	require.NoError(t, err)
	assert.Equal(t, model.AffiliatePayoutStatusPaid, paid.Status)
	assert.Equal(t, model.AffiliateInvoiceStatusReceived, paid.InvoiceStatus)
	assert.Equal(t, "INV-2026-0099", paid.InvoiceNo)
	assert.Greater(t, paid.PaidAt, int64(0))

	// Terminal state cannot be rejected.
	_, err = AdminRejectAffiliatePayout(entPayout.Id, admin.Id, AdminPayoutActionRequest{ReviewNote: "Late reject"})
	require.ErrorIs(t, err, model.ErrAffiliatePayoutInvalidTransition)

	// Second enterprise payout rejected after approval -> refunds escrowed quota cleanly!
	entPayout2, err := CreateAffiliatePayoutForActor(ent.Id, 0, CreateAffiliatePayoutRequest{
		QuotaAmount:  500000,
		PayoutMethod: operation_setting.AffiliatePayoutMethodCorporateBank,
	})
	require.NoError(t, err)
	_, err = AdminApproveAffiliatePayout(entPayout2.Id, admin.Id, AdminPayoutActionRequest{})
	require.NoError(t, err)
	rejectedP, err := AdminRejectAffiliatePayout(entPayout2.Id, admin.Id, AdminPayoutActionRequest{ReviewNote: "Bank mismatch"})
	require.NoError(t, err)
	assert.Equal(t, model.AffiliatePayoutStatusRejected, rejectedP.Status)
	entAfter, _ := model.GetUserById(ent.Id, false)
	assert.Equal(t, 1000000, entAfter.AffQuota)
}

func TestChannelAnalyticsStatementsAndFormulaSafeCSVExport(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true

	ent := createAffiliateTestUser(t, db, "ent_csv", "ENTCSV01", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:      ent.Id,
		AgentType:   model.AgentTypeEnterprise,
		Tier:        1,
		CompanyName: "=HYPERLINK(\"http://evil\",\"Acme\")",
	})
	require.NoError(t, err)

	code, err := CreateUserInviteCode(ent.Id, false, CreateInviteCodeRequest{
		Code:  "CSVCAMP1",
		Label: "+SUM(1,2)",
	})
	require.NoError(t, err)

	buyer, _, err := registerUserWithInviteCode(t, "buyer_csv", code.Code, true)
	require.NoError(t, err)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		_, txErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
			EventKey:     "topup:CSV-1",
			SourceUserId: buyer.Id,
			SourceType:   model.AffiliateSourceTopup,
			SourceRef:    "=cmd|' /C calc'!A0",
			BaseQuota:    200000,
		})
		return txErr
	}))

	// Verify CSV formula neutralization unit helper directly.
	assert.Equal(t, "'=SUM(A1)", SanitizeCSVCell("=SUM(A1)"))
	assert.Equal(t, "'+1+1", SanitizeCSVCell("+1+1"))
	assert.Equal(t, "'-2+3", SanitizeCSVCell("-2+3"))
	assert.Equal(t, "'@cmd", SanitizeCSVCell("@cmd"))
	assert.Equal(t, "'\t=1", SanitizeCSVCell("\t=1"))
	assert.Equal(t, "' =1+1", SanitizeCSVCell(" =1+1"))
	assert.Equal(t, "normal text", SanitizeCSVCell("normal\ntext"))

	// Statement check.
	stmt, err := GetAffiliateStatementForActor(ent.Id, 0, AffiliateStatementFilter{})
	require.NoError(t, err)
	assert.Equal(t, int64(20000), stmt.CommissionSettledQuota)
	assert.Equal(t, int64(20000), stmt.NetCommissionQuota)
	require.Len(t, stmt.ByInviteCode, 1)
	assert.Equal(t, int64(1), stmt.ByInviteCode[0].Registrations)
	assert.Equal(t, int64(1), stmt.ByInviteCode[0].ActivePayingUsers)
	assert.Equal(t, 1.0, stmt.ByInviteCode[0].ConversionRate)

	// Commissions CSV export: UTF-8 BOM + formula neutralized!
	var buf bytes.Buffer
	filename, rowCount, err := ExportAffiliateStatementCSVForActor(ent.Id, 0, AffiliateCSVExportFilter{
		ExportType: "commissions",
	}, &buf)
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(filename, "affiliate-commissions-"))
	assert.Equal(t, 1, rowCount)
	rawBytes := buf.Bytes()
	require.True(t, len(rawBytes) >= 3 && rawBytes[0] == 0xEF && rawBytes[1] == 0xBB && rawBytes[2] == 0xBF, "CSV must start with UTF-8 BOM")
	records, err := csv.NewReader(bytes.NewReader(rawBytes[3:])).ReadAll()
	require.NoError(t, err)
	require.Len(t, records, 2)
	assert.True(t, strings.HasPrefix(records[1][7], "'="), "formula payload in source_ref must be neutralized")

	// Summary CSV export neutralizes company_name formula too.
	var sumBuf bytes.Buffer
	_, _, err = ExportAffiliateStatementCSVForActor(ent.Id, 0, AffiliateCSVExportFilter{
		ExportType: "summary",
	}, &sumBuf)
	require.NoError(t, err)
	assert.Contains(t, sumBuf.String(), "'=HYPERLINK")
}

func TestEnterpriseWebhookSSRFProtectionAndSignedDispatch(t *testing.T) {
	db := setupEnterpriseAffiliateTestEnv(t)
	cfg := operation_setting.GetAffiliateSetting()
	cfg.TopupCommissionEnabled = true

	// 1) SSRF URL validation rejects non-HTTPS, loopback, RFC1918, metadata, non-443.
	badURLs := []string{
		"http://hooks.example.com/callback",
		"https://127.0.0.1/callback",
		"https://169.254.169.254/latest/meta-data",
		"https://10.0.0.1/internal",
		"https://192.168.1.1/hook",
		"https://[::1]/hook",
		"https://hooks.example.com:8443/hook",
		"https://user:pass@hooks.example.com/hook",
	}
	for _, u := range badURLs {
		assert.Error(t, ValidateEnterpriseWebhookURL(u), "expected SSRF rejection for %s", u)
	}

	// 2) Signed dispatch verification using mock httptest server + test hook.
	type receivedHook struct {
		Event     string
		Timestamp string
		Signature string
		Delivery  string
		Body      []byte
	}
	receivedCh := make(chan receivedHook, 8)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		receivedCh <- receivedHook{
			Event:     r.Header.Get("X-Rainuo-Event"),
			Timestamp: r.Header.Get("X-Rainuo-Timestamp"),
			Signature: r.Header.Get("X-Rainuo-Signature"),
			Delivery:  r.Header.Get("X-Rainuo-Delivery"),
			Body:      body,
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	cleanupHooks := SetEnterpriseWebhookTestHooks(srv.Client(), func(string) error { return nil })
	defer cleanupHooks()

	ent := createAffiliateTestUser(t, db, "ent_hook", "ENTHOOK1", 0)
	_, err := AdminCreateAgent(AdminCreateAgentRequest{
		UserId:      ent.Id,
		AgentType:   model.AgentTypeEnterprise,
		Tier:        1,
		CompanyName: "Hook Corp",
	})
	require.NoError(t, err)

	enabled := true
	urlStr := srv.URL + "/events"
	whCfg, err := UpdateEnterpriseWebhookConfigForActor(ent.Id, 0, UpdateEnterpriseWebhookRequest{
		WebhookEnabled: &enabled,
		WebhookURL:     &urlStr,
		RotateSecret:   true,
		Events: []string{
			model.AffiliateWebhookEventInviteRegistered,
			model.AffiliateWebhookEventCommissionSettled,
		},
	})
	require.NoError(t, err)
	require.NotEmpty(t, whCfg.NewSecret)
	assert.True(t, whCfg.SecretConfigured)

	// GET must NOT leak secret.
	readCfg, err := GetEnterpriseWebhookConfigForActor(ent.Id, 0)
	require.NoError(t, err)
	assert.Empty(t, readCfg.NewSecret)
	assert.True(t, readCfg.SecretConfigured)

	// Synchronous test ping.
	pingRes, err := TestEnterpriseWebhookForActor(ent.Id, 0)
	require.NoError(t, err)
	assert.True(t, pingRes.Delivered)
	assert.Equal(t, http.StatusOK, pingRes.StatusCode)

	select {
	case h := <-receivedCh:
		assert.Equal(t, model.AffiliateWebhookEventPing, h.Event)
		ts, parseErr := strconv.ParseInt(h.Timestamp, 10, 64)
		require.NoError(t, parseErr)
		expectedSig := SignEnterpriseWebhookPayload(whCfg.NewSecret, ts, h.Body)
		assert.Equal(t, expectedSig, h.Signature)
		assert.NotEmpty(t, h.Delivery)
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for webhook.ping")
	}

	// Async invite.registered delivery via registration hook.
	_, _, err = registerUserWithInviteCode(t, "hook_invitee", "ENTHOOK1", true)
	require.NoError(t, err)
	select {
	case h := <-receivedCh:
		assert.Equal(t, model.AffiliateWebhookEventInviteRegistered, h.Event)
		ts, parseErr := strconv.ParseInt(h.Timestamp, 10, 64)
		require.NoError(t, parseErr)
		assert.Equal(t, SignEnterpriseWebhookPayload(whCfg.NewSecret, ts, h.Body), h.Signature)
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for async invite.registered webhook")
	}

	WaitEnterpriseWebhooksForTest()
	afterCfg, err := GetEnterpriseWebhookConfigForActor(ent.Id, 0)
	require.NoError(t, err)
	assert.Equal(t, http.StatusOK, afterCfg.LastStatus)
	assert.Empty(t, afterCfg.LastError)
	assert.Greater(t, afterCfg.LastSentAt, int64(0))
}

func TestEnterpriseVerifierDefectsRegression(t *testing.T) {
	t.Run("defect1_frozen_agent_payout_rejected_no_invoice_bypass", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)
		cfg := operation_setting.GetAffiliateSetting()
		cfg.EnterpriseRequireInvoice = true

		ent := createAffiliateTestUser(t, db, "ent_frozen_pay", "ENTFRZ01", 0)
		personal := createAffiliateTestUser(t, db, "pers_frozen_pay", "PRSFRZ01", 0)
		require.NoError(t, db.Model(&model.User{}).Where("id IN ?", []int{ent.Id, personal.Id}).Update("aff_quota", 1000000).Error)

		_, err := AdminCreateAgent(AdminCreateAgentRequest{
			UserId:                ent.Id,
			AgentType:             model.AgentTypeEnterprise,
			Tier:                  1,
			CompanyName:           "Frozen Corp",
			TaxId:                 "91110105MA11111111",
			SettlementBankName:    "ICBC",
			SettlementBankAccount: "62220001",
			SettlementAccountName: "Frozen Corp",
			DefaultInvoiceType:    model.AffiliateInvoiceTypeVATSpecial,
		})
		require.NoError(t, err)
		_, err = AdminCreateAgent(AdminCreateAgentRequest{
			UserId:    personal.Id,
			AgentType: model.AgentTypePersonal,
			Tier:      1,
		})
		require.NoError(t, err)

		// Freeze both agents.
		require.NoError(t, db.Model(&model.AgentProfile{}).Where("user_id IN ?", []int{ent.Id, personal.Id}).
			Update("status", model.AgentStatusDisabled).Error)

		// Frozen enterprise agent cannot fall back to personal payout to bypass VAT invoice.
		_, err = CreateAffiliatePayoutForActor(ent.Id, 0, CreateAffiliatePayoutRequest{
			QuotaAmount:  50000,
			PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
			AccountName:  "Frozen Bypass",
			AccountNo:    "bypass@alipay.com",
		})
		require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

		// Frozen personal agent is also blocked from submitting payouts.
		_, err = CreateAffiliatePayoutForActor(personal.Id, 0, CreateAffiliatePayoutRequest{
			QuotaAmount:  50000,
			PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
			AccountName:  "Frozen Personal",
			AccountNo:    "frozen@alipay.com",
		})
		require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

		// Model-layer defense-in-depth: CreatePayoutEscrowTx rejects frozen profile AND type mismatch.
		err = db.Transaction(func(tx *gorm.DB) error {
			return model.CreatePayoutEscrowTx(tx, &model.AffiliatePayout{
				PayoutNo:      model.GenerateAffiliateOrderNo("PO"),
				UserId:        ent.Id,
				AgentType:     model.AgentTypePersonal,
				QuotaAmount:   50000,
				PayoutMethod:  operation_setting.AffiliatePayoutMethodAlipay,
				AccountName:   "Direct Bypass",
				AccountNo:     "direct@alipay.com",
				InvoiceType:   model.AffiliateInvoiceTypeNone,
				InvoiceStatus: model.AffiliateInvoiceStatusNotRequired,
				Status:        model.AffiliatePayoutStatusPending,
			})
		})
		require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	})

	t.Run("defect2_and_3_rbac_overview_statement_and_csv_export", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)
		cfg := operation_setting.GetAffiliateSetting()
		cfg.TopupCommissionEnabled = true
		cfg.EnterpriseRequireInvoice = false

		owner := createAffiliateTestUser(t, db, "ent_rbac_owner", "RBACOWN1", 0)
		sales := createAffiliateTestUser(t, db, "ent_rbac_sales", "RBACSLS1", 0)
		manager := createAffiliateTestUser(t, db, "ent_rbac_mgr", "RBACMGR1", 0)
		finance := createAffiliateTestUser(t, db, "ent_rbac_fin", "RBACFIN1", 0)
		personal := createAffiliateTestUser(t, db, "pers_csv_only", "PRSCVS01", 0)
		require.NoError(t, db.Model(&model.User{}).Where("id = ?", owner.Id).Updates(map[string]any{
			"quota":       5000000,
			"aff_quota":   2000000,
			"aff_history": 3000000,
		}).Error)

		_, err := AdminCreateAgent(AdminCreateAgentRequest{
			UserId:                owner.Id,
			AgentType:             model.AgentTypeEnterprise,
			Tier:                  1,
			CanCreateSubAgent:     true,
			CompanyName:           "RBAC Corp",
			TaxId:                 "91310115MA99999999",
			ContactName:           "Alice Owner",
			ContactPhone:          "13800138000",
			ContactEmail:          "alice@rbac.example",
			ContractCode:          "CTR-2026-888",
			SettlementBankName:    "CMB",
			SettlementBankBranch:  "Shanghai Branch",
			SettlementBankAccount: "6225888899990000",
			SettlementAccountName: "RBAC Corp",
			DefaultInvoiceType:    model.AffiliateInvoiceTypeVATSpecial,
		})
		require.NoError(t, err)
		require.NoError(t, db.Model(&model.AgentProfile{}).Where("user_id = ?", owner.Id).Updates(map[string]any{
			"webhook_enabled": true,
			"webhook_url":     "https://hooks.rbac.example/events",
			"webhook_secret":  "whsec_supersecret",
		}).Error)
		_, err = AdminCreateAgent(AdminCreateAgentRequest{
			UserId:    personal.Id,
			AgentType: model.AgentTypePersonal,
			Tier:      1,
		})
		require.NoError(t, err)

		// Add seats: sales, manager, finance.
		_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{MemberUserId: sales.Id, Role: model.AgentMemberRoleSales})
		require.NoError(t, err)
		_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{MemberUserId: manager.Id, Role: model.AgentMemberRoleManager})
		require.NoError(t, err)
		_, err = AddEnterpriseMemberForActor(owner.Id, 0, AddEnterpriseMemberRequest{MemberUserId: finance.Id, Role: model.AgentMemberRoleFinance})
		require.NoError(t, err)

		// Create owner code + sales code, register 1 buyer on each, settle 1 commission on each.
		ownerCode, err := CreateUserInviteCodeForActor(owner.Id, 0, false, CreateInviteCodeRequest{Code: "OWNCD001"})
		require.NoError(t, err)
		salesCode, err := CreateUserInviteCodeForActor(sales.Id, owner.Id, false, CreateInviteCodeRequest{Code: "SLSCD001"})
		require.NoError(t, err)

		ownerBuyer, _, err := registerUserWithInviteCode(t, "rbac_buyer_own", ownerCode.Code, true)
		require.NoError(t, err)
		salesBuyer, _, err := registerUserWithInviteCode(t, "rbac_buyer_sls", salesCode.Code, true)
		require.NoError(t, err)

		require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
			if _, txErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
				EventKey: "topup:RBAC-OWN", SourceUserId: ownerBuyer.Id, SourceType: model.AffiliateSourceTopup, BaseQuota: 500000,
			}); txErr != nil {
				return txErr
			}
			_, txErr := model.SettleTopUpCommissionTx(tx, model.TopUpCommissionRequest{
				EventKey: "topup:RBAC-SLS", SourceUserId: salesBuyer.Id, SourceType: model.AffiliateSourceTopup, BaseQuota: 100000,
			})
			return txErr
		}))

		// Create an escrowed payout on owner's workspace.
		_, err = CreateAffiliatePayoutForActor(owner.Id, 0, CreateAffiliatePayoutRequest{
			QuotaAmount:  200000,
			PayoutMethod: operation_setting.AffiliatePayoutMethodCorporateBank,
		})
		require.NoError(t, err)

		// Defect #3: sales overview must be strictly scoped & redacted.
		salesOv, err := GetAffiliateOverviewForActor(sales.Id, owner.Id)
		require.NoError(t, err)
		assert.Equal(t, int64(1), salesOv.TeamTotalUsers, "sales must only see own-code downline count")
		assert.Equal(t, int64(1), salesOv.LevelCounts[1])
		assert.Equal(t, int64(10000), salesOv.Commission30dQuota, "sales must only see own-code commission")
		assert.Equal(t, int64(1), salesOv.SettledCommissionCount)
		assert.Equal(t, int64(1), salesOv.ActiveCodeCount)
		assert.Empty(t, salesOv.AffCode)
		assert.Zero(t, salesOv.AffCount)
		assert.Zero(t, salesOv.AffQuota)
		assert.Zero(t, salesOv.AffHistoryQuota)
		assert.Zero(t, salesOv.WalletQuota)
		assert.Zero(t, salesOv.EscrowedPayoutQuota)
		assert.Zero(t, salesOv.SubAgentCount)
		assert.Zero(t, salesOv.ActiveSeatCount)
		require.NotNil(t, salesOv.Agent)
		assert.Empty(t, salesOv.Agent.SettlementBankName)
		assert.Empty(t, salesOv.Agent.SettlementBankAccount)
		assert.Empty(t, salesOv.Agent.DefaultInvoiceType)
		assert.Empty(t, salesOv.Agent.WebhookURL)
		assert.False(t, salesOv.Agent.WebhookEnabled)
		assert.Empty(t, salesOv.Agent.TaxId)
		assert.Empty(t, salesOv.Agent.ContractCode)
		assert.Empty(t, salesOv.Agent.ContactPhone)
		assert.Empty(t, salesOv.Agent.ContactEmail)
		assert.Zero(t, salesOv.Agent.TotalCommissionQuota)
		assert.Zero(t, salesOv.Agent.TotalTeamUsers)
		assert.Zero(t, salesOv.Agent.TotalSubAgents)

		// Manager overview: redacts payouts/bank & webhook, keeps team totals.
		mgrOv, err := GetAffiliateOverviewForActor(manager.Id, owner.Id)
		require.NoError(t, err)
		assert.Zero(t, mgrOv.EscrowedPayoutQuota)
		assert.Equal(t, int64(2), mgrOv.TeamTotalUsers)
		require.NotNil(t, mgrOv.Agent)
		assert.Empty(t, mgrOv.Agent.SettlementBankAccount)
		assert.Empty(t, mgrOv.Agent.WebhookURL)
		assert.False(t, mgrOv.Agent.WebhookEnabled)

		// Finance overview: sees payouts/bank, redacts webhook.
		finOv, err := GetAffiliateOverviewForActor(finance.Id, owner.Id)
		require.NoError(t, err)
		assert.Equal(t, int64(200000), finOv.EscrowedPayoutQuota)
		require.NotNil(t, finOv.Agent)
		assert.Equal(t, "6225888899990000", finOv.Agent.SettlementBankAccount)
		assert.Empty(t, finOv.Agent.WebhookURL)
		assert.False(t, finOv.Agent.WebhookEnabled)

		// Owner overview: unredacted.
		ownOv, err := GetAffiliateOverviewForActor(owner.Id, 0)
		require.NoError(t, err)
		assert.Equal(t, int64(200000), ownOv.EscrowedPayoutQuota)
		assert.Equal(t, "https://hooks.rbac.example/events", ownOv.Agent.WebhookURL)
		assert.Equal(t, "6225888899990000", ownOv.Agent.SettlementBankAccount)

		// Defect #2: manager cannot see payouts in statement or export payouts CSV.
		mgrStmt, err := GetAffiliateStatementForActor(manager.Id, owner.Id, AffiliateStatementFilter{})
		require.NoError(t, err)
		assert.Zero(t, mgrStmt.PayoutRequestedQuota)
		assert.Zero(t, mgrStmt.PayoutEscrowedQuota)
		assert.Zero(t, mgrStmt.CurrentEscrowedQuota)

		var csvBuf bytes.Buffer
		_, _, err = ExportAffiliateStatementCSVForActor(manager.Id, owner.Id, AffiliateCSVExportFilter{ExportType: "payouts"}, &csvBuf)
		require.ErrorIs(t, err, model.ErrAgentNotAuthorized)

		// Finance CAN export payouts CSV.
		csvBuf.Reset()
		_, rows, err := ExportAffiliateStatementCSVForActor(finance.Id, owner.Id, AffiliateCSVExportFilter{ExportType: "payouts"}, &csvBuf)
		require.NoError(t, err)
		assert.Equal(t, 1, rows)

		// Personal agent CANNOT export allocations CSV.
		csvBuf.Reset()
		_, _, err = ExportAffiliateStatementCSVForActor(personal.Id, 0, AffiliateCSVExportFilter{ExportType: "allocations"}, &csvBuf)
		require.ErrorIs(t, err, model.ErrAgentEnterpriseRequired)

		// Sales CANNOT export commissions CSV (no statements:read).
		csvBuf.Reset()
		_, _, err = ExportAffiliateStatementCSVForActor(sales.Id, owner.Id, AffiliateCSVExportFilter{ExportType: "commissions"}, &csvBuf)
		require.ErrorIs(t, err, model.ErrAgentNotAuthorized)
	})

	t.Run("defect4_webhook_singleton_url_clear_and_delivery_id", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)

		// Default webhook HTTP client must be a singleton (no per-call transport leak).
		c1 := getEnterpriseWebhookHTTPClient()
		c2 := getEnterpriseWebhookHTTPClient()
		assert.Same(t, c1, c2)

		var gotDeliveryHeader string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotDeliveryHeader = r.Header.Get("X-Rainuo-Delivery")
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		cleanupHooks := SetEnterpriseWebhookTestHooks(srv.Client(), func(string) error { return nil })
		defer cleanupHooks()

		ent := createAffiliateTestUser(t, db, "ent_wh_d4", "ENTWHD41", 0)
		_, err := AdminCreateAgent(AdminCreateAgentRequest{
			UserId:      ent.Id,
			AgentType:   model.AgentTypeEnterprise,
			Tier:        1,
			CompanyName: "Webhook D4 Corp",
		})
		require.NoError(t, err)

		enabled := true
		urlStr := srv.URL + "/hook"
		_, err = UpdateEnterpriseWebhookConfigForActor(ent.Id, 0, UpdateEnterpriseWebhookRequest{
			WebhookEnabled: &enabled,
			WebhookURL:     &urlStr,
		})
		require.NoError(t, err)

		// Clearing webhook_url while webhook_enabled remains true MUST fail.
		emptyURL := ""
		_, err = UpdateEnterpriseWebhookConfigForActor(ent.Id, 0, UpdateEnterpriseWebhookRequest{
			WebhookURL: &emptyURL,
		})
		require.Error(t, err)

		// Synchronous test ping DeliveryId must match X-Rainuo-Delivery header exactly.
		pingRes, err := TestEnterpriseWebhookForActor(ent.Id, 0)
		require.NoError(t, err)
		assert.True(t, pingRes.Delivered)
		assert.NotEmpty(t, pingRes.DeliveryId)
		assert.Equal(t, gotDeliveryHeader, pingRes.DeliveryId)
	})

	t.Run("defect5_alloc_idem_key_len_and_concurrent_payout_refund_once", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)
		admin := createAffiliateTestUser(t, db, "admin_d5", "ADMD5001", 0)
		ent := createAffiliateTestUser(t, db, "ent_d5", "ENTD5001", 0)
		require.NoError(t, db.Model(&model.User{}).Where("id = ?", ent.Id).Updates(map[string]any{
			"quota":     1000000,
			"aff_quota": 1000000,
		}).Error)
		_, err := AdminCreateAgent(AdminCreateAgentRequest{
			UserId:      ent.Id,
			AgentType:   model.AgentTypeEnterprise,
			Tier:        1,
			CompanyName: "D5 Corp",
		})
		require.NoError(t, err)
		downline, _, err := registerUserWithInviteCode(t, "down_d5", "ENTD5001", true)
		require.NoError(t, err)

		// Idempotency key > 64 runes must be rejected, not truncated.
		longKey := strings.Repeat("a", 65)
		_, err = AllocateQuotaForActor(ent.Id, 0, CreateQuotaAllocationRequest{
			TargetUserId:   downline.Id,
			SourcePool:     model.QuotaAllocationPoolWallet,
			QuotaAmount:    10000,
			IdempotencyKey: longKey,
		})
		require.Error(t, err)

		// Concurrent cancel vs admin reject on the same pending payout must refund AT MOST ONCE.
		pers := createAffiliateTestUser(t, db, "pers_d5_race", "PRSD5001", 0)
		require.NoError(t, db.Model(&model.User{}).Where("id = ?", pers.Id).Update("aff_quota", 500000).Error)
		po, err := CreateAffiliatePayoutForActor(pers.Id, 0, CreateAffiliatePayoutRequest{
			QuotaAmount:  200000,
			PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
			AccountName:  "Race User",
			AccountNo:    "race@alipay.com",
		})
		require.NoError(t, err)

		var wg sync.WaitGroup
		var wins atomic.Int32
		for i := 0; i < 6; i++ {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				var txErr error
				if idx%2 == 0 {
					_, txErr = CancelAffiliatePayoutForActor(pers.Id, 0, po.Id, "cancel race")
				} else {
					_, txErr = AdminRejectAffiliatePayout(po.Id, admin.Id, AdminPayoutActionRequest{ReviewNote: "reject race"})
				}
				if txErr == nil {
					wins.Add(1)
				}
			}(i)
		}
		wg.Wait()
		assert.Equal(t, int32(1), wins.Load(), "only one concurrent cancel/reject may win")
		afterUser, err := model.GetUserById(pers.Id, false)
		require.NoError(t, err)
		assert.Equal(t, 500000, afterUser.AffQuota, "escrowed quota must be refunded exactly once")
	})

	t.Run("defect6_brand_name_truncation_and_no_stale_downgrade", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)
		admin := createAffiliateTestUser(t, db, "admin_d6", "ADMD6001", 0)
		applicant := createAffiliateTestUser(t, db, "app_d6", "APPD6001", 0)

		// 120-rune CompanyName with empty BrandName must truncate BrandName to <= 100 runes.
		longCompany := strings.Repeat("企", 120)
		app, err := SubmitAgentApplication(applicant.Id, SubmitAgentApplicationRequest{
			ApplyType:    model.AgentTypeEnterprise,
			CompanyName:  longCompany,
			TaxId:        "91330100MA66666666",
			ContactName:  "Long Brand",
			ContactEmail: "long@brand.example",
		})
		require.NoError(t, err)
		approved, err := AdminApproveAgentApplication(app.Id, admin.Id, AdminApproveApplicationRequest{})
		require.NoError(t, err)
		require.NotNil(t, approved.Agent)
		assert.LessOrEqual(t, utf8.RuneCountInString(approved.Agent.BrandName), 100)
		assert.Equal(t, 100, utf8.RuneCountInString(approved.Agent.BrandName))

		// Stale pending personal application for an already-enterprise agent must be rejected (no downgrade).
		staleApp := model.AgentApplication{
			UserId:    applicant.Id,
			ApplyType: model.AgentTypePersonal,
			Status:    model.AgentApplicationStatusPending,
			CreatedAt: 1700000000,
			UpdatedAt: 1700000000,
		}
		require.NoError(t, db.Create(&staleApp).Error)
		_, err = AdminApproveAgentApplication(staleApp.Id, admin.Id, AdminApproveApplicationRequest{})
		require.Error(t, err)

		profile, err := model.GetAgentProfileByUserId(applicant.Id)
		require.NoError(t, err)
		require.NotNil(t, profile)
		assert.Equal(t, model.AgentTypeEnterprise, profile.EffectiveAgentType())
	})

	t.Run("defect7_logo_read_validation_csv_unicode_space_and_personal_invoice_reject", func(t *testing.T) {
		db := setupEnterpriseAffiliateTestEnv(t)

		// Dirty non-HTTPS logo URL in DB must be dropped on ValidateInviteCode read.
		ent := createAffiliateTestUser(t, db, "ent_d7", "ENTD7001", 0)
		_, err := AdminCreateAgent(AdminCreateAgentRequest{
			UserId:      ent.Id,
			AgentType:   model.AgentTypeEnterprise,
			Tier:        1,
			CompanyName: "Dirty Logo Corp",
			BrandName:   "Dirty Brand",
		})
		require.NoError(t, err)
		require.NoError(t, db.Model(&model.AgentProfile{}).Where("user_id = ?", ent.Id).
			Update("brand_logo_url", "javascript:alert(1)").Error)

		val, err := ValidateInviteCode("ENTD7001")
		require.NoError(t, err)
		require.True(t, val.Valid)
		require.NotNil(t, val.Branding)
		assert.Empty(t, val.Branding.LogoURL, "invalid stored logo URL must be stripped on read")

		// SanitizeCSVCell must neutralize Unicode/control whitespace prefixes before formula chars.
		assert.Equal(t, "'\v=1", SanitizeCSVCell("\v=1"))
		assert.Equal(t, "'\f+1", SanitizeCSVCell("\f+1"))
		assert.Equal(t, "'\u00a0=1", SanitizeCSVCell("\u00a0=1"))
		assert.Equal(t, "'\u3000@cmd", SanitizeCSVCell("\u3000@cmd"))

		// SubmitAffiliatePayoutInvoiceForActor must reject personal payouts (invoice not required).
		pers := createAffiliateTestUser(t, db, "pers_d7", "PRSD7001", 0)
		require.NoError(t, db.Model(&model.User{}).Where("id = ?", pers.Id).Update("aff_quota", 500000).Error)
		po, err := CreateAffiliatePayoutForActor(pers.Id, 0, CreateAffiliatePayoutRequest{
			QuotaAmount:  50000,
			PayoutMethod: operation_setting.AffiliatePayoutMethodAlipay,
			AccountName:  "Personal D7",
			AccountNo:    "d7@alipay.com",
		})
		require.NoError(t, err)
		_, err = SubmitAffiliatePayoutInvoiceForActor(pers.Id, 0, po.Id, "INV-FAKE-001")
		require.Error(t, err)
	})
}
