package operation_setting

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// Option keys for multi-level affiliate & agent distribution settings.
const (
	AffiliateEnabledOptionKey                 = "affiliate_setting.enabled"
	AffiliateInviteOnlyRegisterOptionKey      = "affiliate_setting.invite_only_register"
	AffiliateAllowNonAgentInviteOptionKey     = "affiliate_setting.allow_non_agent_invite"
	AffiliateMaxAgentDepthOptionKey           = "affiliate_setting.max_agent_depth"
	AffiliateTopupCommissionEnabledOptionKey  = "affiliate_setting.topup_commission_enabled"
	AffiliateCommissionModeOptionKey          = "affiliate_setting.commission_mode"
	AffiliateTopupCommissionRatesOptionKey    = "affiliate_setting.topup_commission_rates"
	AffiliateRegisterBonusLevelsOptionKey     = "affiliate_setting.register_bonus_levels"
	AffiliateCommissionSourcesOptionKey       = "affiliate_setting.commission_sources"
	AffiliateCommissionOnlyForAgentsOptionKey = "affiliate_setting.commission_only_for_agents"
	AffiliateInactiveAncestorPolicyOptionKey  = "affiliate_setting.inactive_ancestor_policy"
	AffiliateMaxCodesPerAgentOptionKey        = "affiliate_setting.max_codes_per_agent"

	// Dual-mode (Personal + Enterprise) onboarding, enterprise capabilities, and payouts.
	AffiliatePersonalApplyEnabledOptionKey           = "affiliate_setting.personal_apply_enabled"
	AffiliatePersonalAutoApproveOptionKey            = "affiliate_setting.personal_auto_approve"
	AffiliatePersonalCanCreateSubAgentOptionKey      = "affiliate_setting.personal_can_create_sub_agent"
	AffiliateEnterpriseApplyEnabledOptionKey         = "affiliate_setting.enterprise_apply_enabled"
	AffiliateEnterpriseMaxCodesOptionKey             = "affiliate_setting.enterprise_max_codes"
	AffiliateEnterpriseMaxSeatsOptionKey             = "affiliate_setting.enterprise_max_seats"
	AffiliateEnterpriseBrandedSignupEnabledOptionKey = "affiliate_setting.enterprise_branded_signup_enabled"
	AffiliateEnterpriseQuotaAllocationOptionKey      = "affiliate_setting.enterprise_quota_allocation_enabled"
	AffiliateEnterpriseAllocationSingleCapOptionKey  = "affiliate_setting.enterprise_allocation_single_cap"
	AffiliateEnterpriseAllocationDailyCapOptionKey   = "affiliate_setting.enterprise_allocation_daily_cap"
	AffiliateEnterpriseWebhookEnabledOptionKey       = "affiliate_setting.enterprise_webhook_enabled"
	AffiliatePayoutEnabledOptionKey                  = "affiliate_setting.payout_enabled"
	AffiliatePayoutMinQuotaOptionKey                 = "affiliate_setting.payout_min_quota"
	AffiliatePayoutMethodsOptionKey                  = "affiliate_setting.payout_methods"
	AffiliateEnterpriseRequireInvoiceOptionKey       = "affiliate_setting.enterprise_require_invoice"
)

// Commission modes, inactive ancestor policies, payout methods, and safety bounds.
const (
	AffiliateCommissionModeFixedByDepth = "fixed_by_depth"
	AffiliateCommissionModeDifferential = "differential"

	AffiliateInactivePolicySkip   = "skip"
	AffiliateInactivePolicyRollup = "rollup"

	AffiliatePayoutMethodAlipay        = "alipay"
	AffiliatePayoutMethodWeChat        = "wechat"
	AffiliatePayoutMethodPersonalBank  = "personal_bank"
	AffiliatePayoutMethodCorporateBank = "corporate_bank"
	AffiliatePayoutMethodUSDT          = "usdt"

	AffiliateMinAgentDepth        = 1
	AffiliateDefaultMaxAgentDepth = 3
	AffiliateMaxAgentDepthLimit   = 5

	AffiliateMaxSingleRate = 0.50
	AffiliateMaxTotalRate  = 0.50

	AffiliateDefaultMaxCodesPerAgent         = 20
	AffiliateMaxCodesPerAgentLimit           = 500
	AffiliateDefaultEnterpriseMaxCodes       = 100
	AffiliateEnterpriseMaxCodesLimit         = 1000
	AffiliateDefaultEnterpriseMaxSeats       = 10
	AffiliateEnterpriseMaxSeatsLimit         = 200
	AffiliateDefaultPayoutMinQuota     int64 = 5000000

	affiliateRateEpsilon = 1e-9
)

var defaultAffiliatePayoutMethods = []string{
	AffiliatePayoutMethodAlipay,
	AffiliatePayoutMethodWeChat,
	AffiliatePayoutMethodPersonalBank,
	AffiliatePayoutMethodCorporateBank,
	AffiliatePayoutMethodUSDT,
}

// IsValidAffiliatePayoutMethod reports whether method is a supported settlement method.
func IsValidAffiliatePayoutMethod(method string) bool {
	switch strings.TrimSpace(method) {
	case AffiliatePayoutMethodAlipay,
		AffiliatePayoutMethodWeChat,
		AffiliatePayoutMethodPersonalBank,
		AffiliatePayoutMethodCorporateBank,
		AffiliatePayoutMethodUSDT:
		return true
	default:
		return false
	}
}

// AffiliateCommissionSources selects which payment/recharge events generate
// multi-level commissions.
type AffiliateCommissionSources struct {
	OnlineTopup  bool `json:"online_topup"`
	Subscription bool `json:"subscription"`
	Redemption   bool `json:"redemption"`
	ManualTopup  bool `json:"manual_topup"`
}

// AffiliateSetting configures the multi-level agent distribution and
// invitation reward engine across both Personal and Enterprise modes.
type AffiliateSetting struct {
	Enabled                 bool                       `json:"enabled"`
	InviteOnlyRegister      bool                       `json:"invite_only_register"`
	AllowNonAgentInvite     bool                       `json:"allow_non_agent_invite"`
	MaxAgentDepth           int                        `json:"max_agent_depth"`
	TopupCommissionEnabled  bool                       `json:"topup_commission_enabled"`
	CommissionMode          string                     `json:"commission_mode"`
	TopupCommissionRates    []float64                  `json:"topup_commission_rates"`
	RegisterBonusLevels     []int                      `json:"register_bonus_levels"`
	CommissionSources       AffiliateCommissionSources `json:"commission_sources"`
	CommissionOnlyForAgents bool                       `json:"commission_only_for_agents"`
	InactiveAncestorPolicy  string                     `json:"inactive_ancestor_policy"`
	MaxCodesPerAgent        int                        `json:"max_codes_per_agent"`

	// Dual-mode onboarding & personal defaults
	PersonalApplyEnabled      bool `json:"personal_apply_enabled"`
	PersonalAutoApprove       bool `json:"personal_auto_approve"`
	PersonalCanCreateSubAgent bool `json:"personal_can_create_sub_agent"`
	EnterpriseApplyEnabled    bool `json:"enterprise_apply_enabled"`

	// Enterprise capabilities & limits
	EnterpriseMaxCodes              int   `json:"enterprise_max_codes"`
	EnterpriseMaxSeats              int   `json:"enterprise_max_seats"`
	EnterpriseBrandedSignupEnabled  bool  `json:"enterprise_branded_signup_enabled"`
	EnterpriseQuotaAllocationEnable bool  `json:"enterprise_quota_allocation_enabled"`
	EnterpriseAllocationSingleCap   int64 `json:"enterprise_allocation_single_cap"`
	EnterpriseAllocationDailyCap    int64 `json:"enterprise_allocation_daily_cap"`
	EnterpriseWebhookEnabled        bool  `json:"enterprise_webhook_enabled"`

	// Unified payout & corporate invoicing
	PayoutEnabled            bool     `json:"payout_enabled"`
	PayoutMinQuota           int64    `json:"payout_min_quota"`
	PayoutMethods            []string `json:"payout_methods"`
	EnterpriseRequireInvoice bool     `json:"enterprise_require_invoice"`
}

var affiliateSetting = AffiliateSetting{
	Enabled:                true,
	InviteOnlyRegister:     false,
	AllowNonAgentInvite:    true,
	MaxAgentDepth:          AffiliateDefaultMaxAgentDepth,
	TopupCommissionEnabled: false,
	CommissionMode:         AffiliateCommissionModeFixedByDepth,
	TopupCommissionRates:   []float64{0.10, 0.05, 0.02},
	RegisterBonusLevels:    []int{},
	CommissionSources: AffiliateCommissionSources{
		OnlineTopup:  true,
		Subscription: true,
		Redemption:   false,
		ManualTopup:  false,
	},
	CommissionOnlyForAgents:         true,
	InactiveAncestorPolicy:          AffiliateInactivePolicySkip,
	MaxCodesPerAgent:                AffiliateDefaultMaxCodesPerAgent,
	PersonalApplyEnabled:            true,
	PersonalAutoApprove:             false,
	PersonalCanCreateSubAgent:       false,
	EnterpriseApplyEnabled:          true,
	EnterpriseMaxCodes:              AffiliateDefaultEnterpriseMaxCodes,
	EnterpriseMaxSeats:              AffiliateDefaultEnterpriseMaxSeats,
	EnterpriseBrandedSignupEnabled:  true,
	EnterpriseQuotaAllocationEnable: true,
	EnterpriseAllocationSingleCap:   0,
	EnterpriseAllocationDailyCap:    0,
	EnterpriseWebhookEnabled:        true,
	PayoutEnabled:                   false,
	PayoutMinQuota:                  AffiliateDefaultPayoutMinQuota,
	PayoutMethods:                   slices.Clone(defaultAffiliatePayoutMethods),
	EnterpriseRequireInvoice:        true,
}

func init() {
	config.GlobalConfig.Register("affiliate_setting", &affiliateSetting)
}

func GetAffiliateSetting() *AffiliateSetting {
	return &affiliateSetting
}

// SnapshotAffiliateSetting returns a race-free deep copy of affiliate settings.
func SnapshotAffiliateSetting() AffiliateSetting {
	common.OptionMapRWMutex.RLock()
	snapshot := affiliateSetting
	snapshot.TopupCommissionRates = slices.Clone(affiliateSetting.TopupCommissionRates)
	snapshot.RegisterBonusLevels = slices.Clone(affiliateSetting.RegisterBonusLevels)
	snapshot.PayoutMethods = slices.Clone(affiliateSetting.PayoutMethods)
	common.OptionMapRWMutex.RUnlock()
	return snapshot
}

// EffectiveMaxDepth returns the clamped agent hierarchy depth in [1, 5].
func (s AffiliateSetting) EffectiveMaxDepth() int {
	if s.MaxAgentDepth < AffiliateMinAgentDepth {
		return AffiliateDefaultMaxAgentDepth
	}
	if s.MaxAgentDepth > AffiliateMaxAgentDepthLimit {
		return AffiliateMaxAgentDepthLimit
	}
	return s.MaxAgentDepth
}

// EffectiveMaxCodesPerAgent returns the clamped per-agent invite code limit.
func (s AffiliateSetting) EffectiveMaxCodesPerAgent() int {
	if s.MaxCodesPerAgent < 1 {
		return AffiliateDefaultMaxCodesPerAgent
	}
	if s.MaxCodesPerAgent > AffiliateMaxCodesPerAgentLimit {
		return AffiliateMaxCodesPerAgentLimit
	}
	return s.MaxCodesPerAgent
}

// EffectiveEnterpriseMaxCodes returns the clamped enterprise invite code limit.
func (s AffiliateSetting) EffectiveEnterpriseMaxCodes() int {
	if s.EnterpriseMaxCodes < 1 {
		return AffiliateDefaultEnterpriseMaxCodes
	}
	if s.EnterpriseMaxCodes > AffiliateEnterpriseMaxCodesLimit {
		return AffiliateEnterpriseMaxCodesLimit
	}
	return s.EnterpriseMaxCodes
}

// EffectiveEnterpriseMaxSeats returns the clamped enterprise operator seat limit.
func (s AffiliateSetting) EffectiveEnterpriseMaxSeats() int {
	if s.EnterpriseMaxSeats < 1 {
		return AffiliateDefaultEnterpriseMaxSeats
	}
	if s.EnterpriseMaxSeats > AffiliateEnterpriseMaxSeatsLimit {
		return AffiliateEnterpriseMaxSeatsLimit
	}
	return s.EnterpriseMaxSeats
}

// EffectiveEnterpriseAllocationSingleCap returns the clamped per-allocation cap (0 = unlimited).
func (s AffiliateSetting) EffectiveEnterpriseAllocationSingleCap() int64 {
	if s.EnterpriseAllocationSingleCap <= 0 {
		return 0
	}
	if s.EnterpriseAllocationSingleCap > int64(common.MaxWalletQuota) {
		return int64(common.MaxWalletQuota)
	}
	return s.EnterpriseAllocationSingleCap
}

// EffectiveEnterpriseAllocationDailyCap returns the clamped daily allocation cap (0 = unlimited).
func (s AffiliateSetting) EffectiveEnterpriseAllocationDailyCap() int64 {
	if s.EnterpriseAllocationDailyCap <= 0 {
		return 0
	}
	if s.EnterpriseAllocationDailyCap > int64(common.MaxWalletQuota) {
		return int64(common.MaxWalletQuota)
	}
	return s.EnterpriseAllocationDailyCap
}

// EffectivePayoutMinQuota returns the clamped minimum payout quota.
func (s AffiliateSetting) EffectivePayoutMinQuota() int64 {
	if s.PayoutMinQuota < 1 {
		return AffiliateDefaultPayoutMinQuota
	}
	if s.PayoutMinQuota > int64(common.MaxWalletQuota) {
		return int64(common.MaxWalletQuota)
	}
	return s.PayoutMinQuota
}

// EffectivePayoutMethods returns the normalized allowed settlement methods.
func (s AffiliateSetting) EffectivePayoutMethods() []string {
	if s.PayoutMethods == nil {
		return slices.Clone(defaultAffiliatePayoutMethods)
	}
	seen := make(map[string]struct{}, len(s.PayoutMethods))
	out := make([]string, 0, len(s.PayoutMethods))
	for _, m := range s.PayoutMethods {
		trimmed := strings.TrimSpace(m)
		if !IsValidAffiliatePayoutMethod(trimmed) {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

// SupportsPayoutMethod reports whether method is enabled in payout_methods.
func (s AffiliateSetting) SupportsPayoutMethod(method string) bool {
	trimmed := strings.TrimSpace(method)
	if !IsValidAffiliatePayoutMethod(trimmed) {
		return false
	}
	return slices.Contains(s.EffectivePayoutMethods(), trimmed)
}

// EffectiveCommissionMode returns the normalized commission calculation mode.
func (s AffiliateSetting) EffectiveCommissionMode() string {
	if strings.EqualFold(strings.TrimSpace(s.CommissionMode), AffiliateCommissionModeDifferential) {
		return AffiliateCommissionModeDifferential
	}
	return AffiliateCommissionModeFixedByDepth
}

// EffectiveInactivePolicy returns the normalized inactive ancestor policy.
func (s AffiliateSetting) EffectiveInactivePolicy() string {
	if strings.EqualFold(strings.TrimSpace(s.InactiveAncestorPolicy), AffiliateInactivePolicyRollup) {
		return AffiliateInactivePolicyRollup
	}
	return AffiliateInactivePolicySkip
}

// RateForDepth returns the configured default commission rate for 1-based depth.
func (s AffiliateSetting) RateForDepth(depth int) float64 {
	if depth < 1 || depth > len(s.TopupCommissionRates) {
		return 0
	}
	rate := s.TopupCommissionRates[depth-1]
	if math.IsNaN(rate) || math.IsInf(rate, 0) || rate <= 0 {
		return 0
	}
	return min(rate, AffiliateMaxSingleRate)
}

// RegisterBonusForDepth returns the registration bonus quota for 1-based depth.
// When RegisterBonusLevels is empty, depth 1 falls back to legacyQuotaForInviter.
func (s AffiliateSetting) RegisterBonusForDepth(depth int, legacyQuotaForInviter int) int {
	if depth < 1 || depth > s.EffectiveMaxDepth() {
		return 0
	}
	if len(s.RegisterBonusLevels) == 0 {
		if depth == 1 && legacyQuotaForInviter > 0 {
			return legacyQuotaForInviter
		}
		return 0
	}
	if depth > len(s.RegisterBonusLevels) {
		return 0
	}
	bonus := s.RegisterBonusLevels[depth-1]
	if bonus <= 0 {
		return 0
	}
	return bonus
}

// SupportsSource reports whether a payment source type is enabled for commissions.
func (s AffiliateSetting) SupportsSource(sourceType string) bool {
	switch sourceType {
	case "topup":
		return s.CommissionSources.OnlineTopup
	case "subscription":
		return s.CommissionSources.Subscription
	case "redemption":
		return s.CommissionSources.Redemption
	case "manual_topup":
		return s.CommissionSources.ManualTopup
	default:
		return false
	}
}

// IsAffiliateComplianceOption reports whether updating key/value activates
// financial affiliate rewards or cash payouts that require payment compliance confirmation.
func IsAffiliateComplianceOption(key, value string) bool {
	switch key {
	case AffiliateTopupCommissionEnabledOptionKey,
		AffiliatePayoutEnabledOptionKey:
		enabled, err := strconv.ParseBool(strings.TrimSpace(value))
		return err == nil && enabled
	case AffiliateRegisterBonusLevelsOptionKey:
		var levels []int
		if err := common.UnmarshalJsonStr(strings.TrimSpace(value), &levels); err != nil {
			return false
		}
		return slices.ContainsFunc(levels, func(v int) bool { return v > 0 })
	default:
		return false
	}
}

// ValidateAffiliateSetting validates every affiliate_setting.* option before persistence.
func ValidateAffiliateSetting(key, value string) error {
	if !strings.HasPrefix(key, "affiliate_setting.") {
		return nil
	}
	trimmed := strings.TrimSpace(value)
	switch key {
	case AffiliateEnabledOptionKey,
		AffiliateInviteOnlyRegisterOptionKey,
		AffiliateAllowNonAgentInviteOptionKey,
		AffiliateTopupCommissionEnabledOptionKey,
		AffiliateCommissionOnlyForAgentsOptionKey,
		AffiliatePersonalApplyEnabledOptionKey,
		AffiliatePersonalAutoApproveOptionKey,
		AffiliatePersonalCanCreateSubAgentOptionKey,
		AffiliateEnterpriseApplyEnabledOptionKey,
		AffiliateEnterpriseBrandedSignupEnabledOptionKey,
		AffiliateEnterpriseQuotaAllocationOptionKey,
		AffiliateEnterpriseWebhookEnabledOptionKey,
		AffiliatePayoutEnabledOptionKey,
		AffiliateEnterpriseRequireInvoiceOptionKey:
		if _, err := strconv.ParseBool(trimmed); err != nil {
			return common.NewMessage("Invalid boolean value for affiliate setting")
		}
		return nil
	case AffiliateMaxAgentDepthOptionKey:
		depth, err := strconv.Atoi(trimmed)
		if err != nil || depth < AffiliateMinAgentDepth || depth > AffiliateMaxAgentDepthLimit {
			return common.NewMessage("Max agent depth must be between {{min}} and {{max}}", map[string]any{
				"min": AffiliateMinAgentDepth,
				"max": AffiliateMaxAgentDepthLimit,
			})
		}
		return nil
	case AffiliateCommissionModeOptionKey:
		if trimmed != AffiliateCommissionModeFixedByDepth && trimmed != AffiliateCommissionModeDifferential {
			return common.NewMessage("Commission mode must be fixed_by_depth or differential")
		}
		return nil
	case AffiliateInactiveAncestorPolicyOptionKey:
		if trimmed != AffiliateInactivePolicySkip && trimmed != AffiliateInactivePolicyRollup {
			return common.NewMessage("Inactive ancestor policy must be skip or rollup")
		}
		return nil
	case AffiliateMaxCodesPerAgentOptionKey:
		limit, err := strconv.Atoi(trimmed)
		if err != nil || limit < 1 || limit > AffiliateMaxCodesPerAgentLimit {
			return common.NewMessage("Max invite codes per agent must be between 1 and {{max}}", map[string]any{
				"max": AffiliateMaxCodesPerAgentLimit,
			})
		}
		return nil
	case AffiliateEnterpriseMaxCodesOptionKey:
		limit, err := strconv.Atoi(trimmed)
		if err != nil || limit < 1 || limit > AffiliateEnterpriseMaxCodesLimit {
			return common.NewMessage("Enterprise max invite codes must be between 1 and {{max}}", map[string]any{
				"max": AffiliateEnterpriseMaxCodesLimit,
			})
		}
		return nil
	case AffiliateEnterpriseMaxSeatsOptionKey:
		limit, err := strconv.Atoi(trimmed)
		if err != nil || limit < 1 || limit > AffiliateEnterpriseMaxSeatsLimit {
			return common.NewMessage("Enterprise max team seats must be between 1 and {{max}}", map[string]any{
				"max": AffiliateEnterpriseMaxSeatsLimit,
			})
		}
		return nil
	case AffiliateEnterpriseAllocationSingleCapOptionKey,
		AffiliateEnterpriseAllocationDailyCapOptionKey:
		capVal, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil || capVal < 0 || capVal > int64(common.MaxWalletQuota) {
			return common.NewMessage("Enterprise allocation cap must be between 0 and max wallet quota")
		}
		return nil
	case AffiliatePayoutMinQuotaOptionKey:
		minVal, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil || minVal < 1 || minVal > int64(common.MaxWalletQuota) {
			return common.NewMessage("Minimum payout quota must be between 1 and max wallet quota")
		}
		return nil
	case AffiliatePayoutMethodsOptionKey:
		var methods []string
		if err := common.UnmarshalJsonStr(trimmed, &methods); err != nil {
			return common.NewMessage("Payout methods must be a JSON array of strings")
		}
		for _, m := range methods {
			if !IsValidAffiliatePayoutMethod(m) {
				return common.NewMessage("Unsupported payout method: {{method}}", map[string]any{
					"method": strings.TrimSpace(m),
				})
			}
		}
		return nil
	case AffiliateTopupCommissionRatesOptionKey:
		var rates []float64
		if err := common.UnmarshalJsonStr(trimmed, &rates); err != nil {
			return common.NewMessage("Top-up commission rates must be a JSON array of numbers")
		}
		if len(rates) > AffiliateMaxAgentDepthLimit {
			return common.NewMessage("Top-up commission rates cannot exceed {{max}} levels", map[string]any{
				"max": AffiliateMaxAgentDepthLimit,
			})
		}
		total := 0.0
		for _, r := range rates {
			if math.IsNaN(r) || math.IsInf(r, 0) || r < 0 || r > AffiliateMaxSingleRate+affiliateRateEpsilon {
				return common.NewMessage("Each commission rate must be between 0 and {{max}}", map[string]any{
					"max": AffiliateMaxSingleRate,
				})
			}
			total += r
		}
		if total > AffiliateMaxTotalRate+affiliateRateEpsilon {
			return common.NewMessage("Total commission rate cannot exceed {{max}}", map[string]any{
				"max": AffiliateMaxTotalRate,
			})
		}
		return nil
	case AffiliateRegisterBonusLevelsOptionKey:
		var levels []int
		if err := common.UnmarshalJsonStr(trimmed, &levels); err != nil {
			return common.NewMessage("Registration bonus levels must be a JSON array of integers")
		}
		if len(levels) > AffiliateMaxAgentDepthLimit {
			return common.NewMessage("Registration bonus levels cannot exceed {{max}} levels", map[string]any{
				"max": AffiliateMaxAgentDepthLimit,
			})
		}
		for _, bonus := range levels {
			if bonus < 0 || bonus > common.MaxWalletQuota {
				return common.NewMessage("Registration bonus must be between 0 and max wallet quota")
			}
		}
		return nil
	case AffiliateCommissionSourcesOptionKey:
		var sources AffiliateCommissionSources
		if err := common.UnmarshalJsonStr(trimmed, &sources); err != nil {
			return common.NewMessage("Commission sources must be a valid JSON object")
		}
		return nil
	default:
		return common.NewMessage("Unknown affiliate setting key")
	}
}

// ParseCommissionRatesJSON parses and validates a per-agent or per-code
// commission rate map JSON (e.g. {"1":0.15,"2":0.05}). Empty input returns nil.
func ParseCommissionRatesJSON(raw string, maxDepth int) (map[int]float64, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "{}" || trimmed == "null" {
		return nil, nil
	}
	if maxDepth < AffiliateMinAgentDepth || maxDepth > AffiliateMaxAgentDepthLimit {
		maxDepth = AffiliateMaxAgentDepthLimit
	}
	var rawMap map[string]float64
	if err := common.UnmarshalJsonStr(trimmed, &rawMap); err != nil {
		return nil, common.NewMessage("Commission rates must be a JSON object mapping level to rate")
	}
	if len(rawMap) == 0 {
		return nil, nil
	}
	parsed := make(map[int]float64, len(rawMap))
	total := 0.0
	for levelKey, rate := range rawMap {
		level, err := strconv.Atoi(strings.TrimSpace(levelKey))
		if err != nil || level < 1 || level > maxDepth {
			return nil, common.NewMessage("Commission rate level must be between 1 and {{max}}", map[string]any{
				"max": maxDepth,
			})
		}
		if math.IsNaN(rate) || math.IsInf(rate, 0) || rate < 0 || rate > AffiliateMaxSingleRate+affiliateRateEpsilon {
			return nil, common.NewMessage("Each commission rate must be between 0 and {{max}}", map[string]any{
				"max": AffiliateMaxSingleRate,
			})
		}
		parsed[level] = rate
		total += rate
	}
	if total > AffiliateMaxTotalRate+affiliateRateEpsilon {
		return nil, common.NewMessage("Total commission rate cannot exceed {{max}}", map[string]any{
			"max": AffiliateMaxTotalRate,
		})
	}
	return parsed, nil
}

// NormalizeCommissionRatesJSON validates a rate map JSON string and re-encodes
// it into canonical JSON (or "" when empty).
func NormalizeCommissionRatesJSON(raw string, maxDepth int) (string, map[int]float64, error) {
	parsed, err := ParseCommissionRatesJSON(raw, maxDepth)
	if err != nil {
		return "", nil, err
	}
	if len(parsed) == 0 {
		return "", nil, nil
	}
	stringMap := make(map[string]float64, len(parsed))
	for level, rate := range parsed {
		stringMap[strconv.Itoa(level)] = rate
	}
	encoded, err := common.Marshal(stringMap)
	if err != nil {
		return "", nil, fmt.Errorf("marshal commission rates: %w", err)
	}
	return string(encoded), parsed, nil
}
