package operation_setting

import (
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAffiliateEnterpriseSettingValidationAndCompliance(t *testing.T) {
	tests := []struct {
		name    string
		key     string
		value   string
		wantErr bool
	}{
		{"personal apply bool valid", AffiliatePersonalApplyEnabledOptionKey, "true", false},
		{"personal apply bool invalid", AffiliatePersonalApplyEnabledOptionKey, "yes", true},
		{"personal auto approve valid", AffiliatePersonalAutoApproveOptionKey, "false", false},
		{"personal can create sub agent valid", AffiliatePersonalCanCreateSubAgentOptionKey, "true", false},
		{"enterprise apply valid", AffiliateEnterpriseApplyEnabledOptionKey, "true", false},
		{"enterprise max codes valid", AffiliateEnterpriseMaxCodesOptionKey, "200", false},
		{"enterprise max codes zero", AffiliateEnterpriseMaxCodesOptionKey, "0", true},
		{"enterprise max codes too high", AffiliateEnterpriseMaxCodesOptionKey, "1001", true},
		{"enterprise max seats valid", AffiliateEnterpriseMaxSeatsOptionKey, "25", false},
		{"enterprise max seats zero", AffiliateEnterpriseMaxSeatsOptionKey, "0", true},
		{"enterprise max seats too high", AffiliateEnterpriseMaxSeatsOptionKey, "201", true},
		{"enterprise branded signup valid", AffiliateEnterpriseBrandedSignupEnabledOptionKey, "true", false},
		{"enterprise quota allocation valid", AffiliateEnterpriseQuotaAllocationOptionKey, "false", false},
		{"enterprise single cap zero unlimited", AffiliateEnterpriseAllocationSingleCapOptionKey, "0", false},
		{"enterprise single cap positive", AffiliateEnterpriseAllocationSingleCapOptionKey, "5000000", false},
		{"enterprise single cap negative", AffiliateEnterpriseAllocationSingleCapOptionKey, "-1", true},
		{"enterprise daily cap overflow", AffiliateEnterpriseAllocationDailyCapOptionKey, strconv.FormatInt(int64(common.MaxWalletQuota)+1, 10), true},
		{"enterprise webhook valid", AffiliateEnterpriseWebhookEnabledOptionKey, "true", false},
		{"payout enabled valid", AffiliatePayoutEnabledOptionKey, "true", false},
		{"payout enabled invalid", AffiliatePayoutEnabledOptionKey, "invalid", true},
		{"payout min quota valid", AffiliatePayoutMinQuotaOptionKey, "1000000", false},
		{"payout min quota zero", AffiliatePayoutMinQuotaOptionKey, "0", true},
		{"payout methods valid", AffiliatePayoutMethodsOptionKey, `["alipay","corporate_bank","usdt"]`, false},
		{"payout methods empty array valid", AffiliatePayoutMethodsOptionKey, `[]`, false},
		{"payout methods invalid json", AffiliatePayoutMethodsOptionKey, `not-json`, true},
		{"payout methods unsupported method", AffiliatePayoutMethodsOptionKey, `["alipay","crypto_cash"]`, true},
		{"enterprise require invoice valid", AffiliateEnterpriseRequireInvoiceOptionKey, "true", false},
		{"unknown affiliate key", "affiliate_setting.nonexistent_key", "true", true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateAffiliateSetting(tc.key, tc.value)
			if tc.wantErr {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
			}
		})
	}

	// Compliance gate checks
	assert.True(t, IsAffiliateComplianceOption(AffiliatePayoutEnabledOptionKey, "true"))
	assert.False(t, IsAffiliateComplianceOption(AffiliatePayoutEnabledOptionKey, "false"))
	assert.True(t, IsAffiliateComplianceOption(AffiliateTopupCommissionEnabledOptionKey, "true"))
	assert.False(t, IsAffiliateComplianceOption(AffiliateEnterpriseWebhookEnabledOptionKey, "true"))
}

func TestAffiliateEnterpriseSettingHelpers(t *testing.T) {
	cfg := AffiliateSetting{
		EnterpriseMaxCodes:            0,
		EnterpriseMaxSeats:            999,
		EnterpriseAllocationSingleCap: -10,
		EnterpriseAllocationDailyCap:  int64(common.MaxWalletQuota) + 50,
		PayoutMinQuota:                0,
		PayoutMethods:                 nil,
	}
	assert.Equal(t, AffiliateDefaultEnterpriseMaxCodes, cfg.EffectiveEnterpriseMaxCodes())
	assert.Equal(t, AffiliateEnterpriseMaxSeatsLimit, cfg.EffectiveEnterpriseMaxSeats())
	assert.Equal(t, int64(0), cfg.EffectiveEnterpriseAllocationSingleCap())
	assert.Equal(t, int64(common.MaxWalletQuota), cfg.EffectiveEnterpriseAllocationDailyCap())
	assert.Equal(t, AffiliateDefaultPayoutMinQuota, cfg.EffectivePayoutMinQuota())
	assert.Len(t, cfg.EffectivePayoutMethods(), 5)
	assert.True(t, cfg.SupportsPayoutMethod(AffiliatePayoutMethodCorporateBank))

	cfg.PayoutMethods = []string{"alipay", "alipay", "invalid", "usdt"}
	assert.Equal(t, []string{"alipay", "usdt"}, cfg.EffectivePayoutMethods())
	assert.True(t, cfg.SupportsPayoutMethod("alipay"))
	assert.False(t, cfg.SupportsPayoutMethod("wechat"))
	assert.False(t, cfg.SupportsPayoutMethod("invalid"))

	// Snapshot deep-clones PayoutMethods
	snap := SnapshotAffiliateSetting()
	if len(snap.PayoutMethods) > 0 {
		snap.PayoutMethods[0] = "mutated"
		fresh := SnapshotAffiliateSetting()
		assert.NotEqual(t, "mutated", fresh.PayoutMethods[0])
	}
}
