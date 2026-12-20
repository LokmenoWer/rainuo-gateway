package service

import (
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"gorm.io/gorm"
)

var customInviteCodePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{4,32}$`)

const (
	defaultAffiliatePageSize = 20
	maxAffiliatePageSize     = 100
	affiliateWindow30DaysSec = 30 * 24 * 60 * 60
)

// PagedResult is the standard paginated list payload for affiliate endpoints.
type PagedResult[T any] struct {
	Items    []T   `json:"items"`
	Page     int   `json:"page"`
	PageSize int   `json:"page_size"`
	Total    int64 `json:"total"`
}

// SelfAgentSummary is a compact agent status block suitable for GET /api/user/self.
type SelfAgentSummary struct {
	IsAgent           bool   `json:"is_agent"`
	AgentType         string `json:"agent_type,omitempty"`
	AgentTier         int    `json:"agent_tier"`
	AgentStatus       int    `json:"agent_status"`
	CanCreateSubAgent bool   `json:"can_create_sub_agent"`
	CompanyName       string `json:"company_name,omitempty"`
	BrandName         string `json:"brand_name,omitempty"`
	EnterpriseSeats   int    `json:"enterprise_seats,omitempty"`
}

// InviteBrandingDTO exposes verified Enterprise co-marketing branding on /sign-up?aff=...
type InviteBrandingDTO struct {
	AgentType      string `json:"agent_type"`
	BrandName      string `json:"brand_name"`
	LogoURL        string `json:"logo_url,omitempty"`
	WelcomeText    string `json:"welcome_text,omitempty"`
	SupportContact string `json:"support_contact,omitempty"`
	Verified       bool   `json:"verified"`
}

// InviteValidationResponse is the public non-PII response for GET /api/invite/validate.
type InviteValidationResponse struct {
	Valid              bool               `json:"valid"`
	Code               string             `json:"code"`
	CodeType           string             `json:"code_type"`
	InviterDisplayName string             `json:"inviter_display_name"`
	GrantAgentTier     int                `json:"grant_agent_tier"`
	InviteeBonusQuota  int64              `json:"invitee_bonus_quota"`
	InviteOnlyRegister bool               `json:"invite_only_register"`
	Reason             string             `json:"reason,omitempty"`
	Branding           *InviteBrandingDTO `json:"branding,omitempty"`
}

// AgentProfileDTO represents an agent's profile, dual-mode metadata, and permissions.
type AgentProfileDTO struct {
	Id                           int             `json:"id"`
	UserId                       int             `json:"user_id"`
	Username                     string          `json:"username,omitempty"`
	DisplayName                  string          `json:"display_name,omitempty"`
	UserStatus                   int             `json:"user_status,omitempty"`
	AgentType                    string          `json:"agent_type"`
	Status                       int             `json:"status"`
	Tier                         int             `json:"tier"`
	ParentAgentId                int             `json:"parent_agent_id"`
	ParentAgentName              string          `json:"parent_agent_name,omitempty"`
	MaxSubAgentDepth             int             `json:"max_sub_agent_depth"`
	EffectiveMaxSubTier          int             `json:"effective_max_sub_tier"`
	CanCreateSubAgent            bool            `json:"can_create_sub_agent"`
	CommissionRates              map[int]float64 `json:"commission_rates"`
	CommissionRatesJSON          string          `json:"commission_rates_json"`
	DefaultInviteeGroup          string          `json:"default_invitee_group"`
	TotalSubAgents               int             `json:"total_sub_agents"`
	TotalTeamUsers               int             `json:"total_team_users"`
	TotalCommissionQuota         int64           `json:"total_commission_quota"`
	Remark                       string          `json:"remark"`
	CompanyName                  string          `json:"company_name"`
	TaxId                        string          `json:"tax_id"`
	ContactName                  string          `json:"contact_name"`
	ContactPhone                 string          `json:"contact_phone"`
	ContactEmail                 string          `json:"contact_email"`
	ContractCode                 string          `json:"contract_code"`
	ContractExpiresAt            int64           `json:"contract_expires_at"`
	BrandName                    string          `json:"brand_name"`
	BrandLogoURL                 string          `json:"brand_logo_url"`
	BrandWelcomeText             string          `json:"brand_welcome_text"`
	BrandSupportContact          string          `json:"brand_support_contact"`
	SettlementBankName           string          `json:"settlement_bank_name"`
	SettlementBankBranch         string          `json:"settlement_bank_branch"`
	SettlementBankAccount        string          `json:"settlement_bank_account"`
	SettlementAccountName        string          `json:"settlement_account_name"`
	DefaultInvoiceType           string          `json:"default_invoice_type"`
	MaxInviteCodes               int             `json:"max_invite_codes"`
	EffectiveMaxCodes            int             `json:"effective_max_codes"`
	MaxTeamSeats                 int             `json:"max_team_seats"`
	EffectiveMaxSeats            int             `json:"effective_max_seats"`
	CanAllocateQuota             bool            `json:"can_allocate_quota"`
	AllocationSingleCap          int64           `json:"allocation_single_cap"`
	EffectiveAllocationSingleCap int64           `json:"effective_allocation_single_cap"`
	AllocationDailyCap           int64           `json:"allocation_daily_cap"`
	EffectiveAllocationDailyCap  int64           `json:"effective_allocation_daily_cap"`
	WebhookEnabled               bool            `json:"webhook_enabled"`
	WebhookURL                   string          `json:"webhook_url"`
	WebhookSecretConfigured      bool            `json:"webhook_secret_configured"`
	WebhookEvents                []string        `json:"webhook_events"`
	WebhookLastStatus            int             `json:"webhook_last_status"`
	WebhookLastError             string          `json:"webhook_last_error"`
	WebhookLastSentAt            int64           `json:"webhook_last_sent_at"`
	CreatedAt                    int64           `json:"created_at"`
	UpdatedAt                    int64           `json:"updated_at"`
}

// AffiliateOverviewResponse powers GET /api/affiliate/overview.
type AffiliateOverviewResponse struct {
	UserId                           int                  `json:"user_id"`
	AffCode                          string               `json:"aff_code"`
	AffCount                         int                  `json:"aff_count"`
	AffQuota                         int                  `json:"aff_quota"`
	AffHistoryQuota                  int                  `json:"aff_history_quota"`
	WalletQuota                      int                  `json:"wallet_quota"`
	EscrowedPayoutQuota              int64                `json:"escrowed_payout_quota"`
	InviterId                        int                  `json:"inviter_id"`
	IsAgent                          bool                 `json:"is_agent"`
	AgentType                        string               `json:"agent_type"`
	Agent                            *AgentProfileDTO     `json:"agent"`
	ActorUserId                      int                  `json:"actor_user_id"`
	ActorRole                        string               `json:"actor_role"`
	ActorPermissions                 []string             `json:"actor_permissions"`
	EffectiveRates                   map[int]float64      `json:"effective_rates"`
	MaxAgentDepth                    int                  `json:"max_agent_depth"`
	CommissionMode                   string               `json:"commission_mode"`
	TopupCommissionEnabled           bool                 `json:"topup_commission_enabled"`
	AllowNonAgentInvite              bool                 `json:"allow_non_agent_invite"`
	PaymentComplianceOK              bool                 `json:"payment_compliance_confirmed"`
	MinTransferQuota                 int                  `json:"min_transfer_quota"`
	MaxCodesPerAgent                 int                  `json:"max_codes_per_agent"`
	EffectiveMaxSeats                int                  `json:"effective_max_seats"`
	ActiveSeatCount                  int64                `json:"active_seat_count"`
	ActiveCodeCount                  int64                `json:"active_code_count"`
	LevelCounts                      map[int]int64        `json:"level_counts"`
	SubAgentCount                    int64                `json:"sub_agent_count"`
	TeamTotalUsers                   int64                `json:"team_total_users"`
	Commission30dQuota               int64                `json:"commission_30d_quota"`
	SettledCommissionCount           int64                `json:"settled_commission_count"`
	LatestApplication                *AgentApplicationDTO `json:"latest_application,omitempty"`
	PersonalApplyEnabled             bool                 `json:"personal_apply_enabled"`
	PersonalAutoApprove              bool                 `json:"personal_auto_approve"`
	EnterpriseApplyEnabled           bool                 `json:"enterprise_apply_enabled"`
	EnterpriseBrandedSignupEnabled   bool                 `json:"enterprise_branded_signup_enabled"`
	EnterpriseQuotaAllocationEnabled bool                 `json:"enterprise_quota_allocation_enabled"`
	EnterpriseWebhookEnabled         bool                 `json:"enterprise_webhook_enabled"`
	PayoutEnabled                    bool                 `json:"payout_enabled"`
	PayoutMinQuota                   int64                `json:"payout_min_quota"`
	PayoutMethods                    []string             `json:"payout_methods"`
	EnterpriseRequireInvoice         bool                 `json:"enterprise_require_invoice"`
}

// AffiliateCodeListFilter filters GET /api/affiliate/codes.
type AffiliateCodeListFilter struct {
	CodeType       string
	Status         *int
	OperatorUserId int
	Page           int
	PageSize       int
}

// CreateInviteCodeRequest is the payload for POST /api/affiliate/codes.
type CreateInviteCodeRequest struct {
	Code                   string          `json:"code"`
	CodeType               string          `json:"code_type"`
	Label                  string          `json:"label"`
	MaxUses                int             `json:"max_uses"`
	ExpiresAt              int64           `json:"expires_at"`
	GrantCommissionRates   map[int]float64 `json:"grant_commission_rates"`
	GrantCanCreateSubAgent bool            `json:"grant_can_create_sub_agent"`
	InviteeGroup           string          `json:"invitee_group"`
	ExtraInviteeQuota      int64           `json:"extra_invitee_quota"`
	OperatorUserId         int             `json:"operator_user_id"`
}

// UpdateInviteCodeRequest is the payload for PUT /api/affiliate/codes/:id.
type UpdateInviteCodeRequest struct {
	Label     *string `json:"label"`
	Status    *int    `json:"status"`
	MaxUses   *int    `json:"max_uses"`
	ExpiresAt *int64  `json:"expires_at"`
}

// InviteCodeDTO represents a distributed invite code.
type InviteCodeDTO struct {
	Id                     int             `json:"id"`
	Code                   string          `json:"code"`
	OwnerUserId            int             `json:"owner_user_id"`
	OwnerUsername          string          `json:"owner_username,omitempty"`
	OwnerDisplayName       string          `json:"owner_display_name,omitempty"`
	OperatorUserId         int             `json:"operator_user_id"`
	OperatorUsername       string          `json:"operator_username,omitempty"`
	CodeType               string          `json:"code_type"`
	Label                  string          `json:"label"`
	Status                 int             `json:"status"`
	MaxUses                int             `json:"max_uses"`
	UsedCount              int             `json:"used_count"`
	ExpiresAt              int64           `json:"expires_at"`
	GrantAgentTier         int             `json:"grant_agent_tier"`
	GrantCommissionRates   map[int]float64 `json:"grant_commission_rates"`
	GrantCanCreateSubAgent bool            `json:"grant_can_create_sub_agent"`
	InviteeGroup           string          `json:"invitee_group"`
	ExtraInviteeQuota      int64           `json:"extra_invitee_quota"`
	CreatedAt              int64           `json:"created_at"`
	UpdatedAt              int64           `json:"updated_at"`
}

// AffiliateTeamFilter filters GET /api/affiliate/team.
type AffiliateTeamFilter struct {
	Level    int
	Role     string
	Keyword  string
	Page     int
	PageSize int
}

// AffiliateTeamMemberDTO represents one member in an agent's downline list/tree.
type AffiliateTeamMemberDTO struct {
	UserId                int    `json:"user_id"`
	Username              string `json:"username"`
	DisplayName           string `json:"display_name"`
	EmailMasked           string `json:"email_masked,omitempty"`
	Status                int    `json:"status"`
	Depth                 int    `json:"depth"`
	InviterId             int    `json:"inviter_id"`
	IsAgent               bool   `json:"is_agent"`
	AgentType             string `json:"agent_type,omitempty"`
	CompanyName           string `json:"company_name,omitempty"`
	AgentTier             int    `json:"agent_tier"`
	AgentStatus           int    `json:"agent_status"`
	CanCreateSubAgent     bool   `json:"can_create_sub_agent"`
	DirectInviteCount     int    `json:"direct_invite_count"`
	TeamUserCount         int    `json:"team_user_count"`
	SubAgentCount         int    `json:"sub_agent_count"`
	CommissionContributed int64  `json:"commission_contributed"`
	HasChildren           bool   `json:"has_children"`
	CreatedAt             int64  `json:"created_at"`
}

// PromoteSubAgentRequest is the payload for POST /api/affiliate/sub-agents/:user_id/promote.
type PromoteSubAgentRequest struct {
	CommissionRates   map[int]float64 `json:"commission_rates"`
	CanCreateSubAgent bool            `json:"can_create_sub_agent"`
	Remark            string          `json:"remark"`
}

// UpdateSubAgentRequest is the payload for PUT /api/affiliate/sub-agents/:user_id.
type UpdateSubAgentRequest struct {
	Status            *int            `json:"status"`
	CommissionRates   map[int]float64 `json:"commission_rates"`
	ClearRates        bool            `json:"clear_rates"`
	CanCreateSubAgent *bool           `json:"can_create_sub_agent"`
	Remark            *string         `json:"remark"`
}

// AffiliateCommissionFilter filters self and admin commission ledger queries.
type AffiliateCommissionFilter struct {
	BeneficiaryUserId int
	SourceUserId      int
	SourceType        string
	InviteCodeId      int
	InviteCodeIDs     []int
	Level             int
	Status            int
	StartTimestamp    int64
	EndTimestamp      int64
	Page              int
	PageSize          int
}

// AffiliateCommissionDTO represents one ledger row.
type AffiliateCommissionDTO struct {
	Id                  int     `json:"id"`
	EventKey            string  `json:"event_key"`
	BeneficiaryUserId   int     `json:"beneficiary_user_id"`
	BeneficiaryUsername string  `json:"beneficiary_username,omitempty"`
	SourceUserId        int     `json:"source_user_id"`
	SourceUsername      string  `json:"source_username,omitempty"`
	SourceType          string  `json:"source_type"`
	SourceRef           string  `json:"source_ref"`
	InviteCodeId        int     `json:"invite_code_id"`
	Level               int     `json:"level"`
	BaseQuota           int64   `json:"base_quota"`
	Rate                float64 `json:"rate"`
	CommissionQuota     int64   `json:"commission_quota"`
	Status              int     `json:"status"`
	Remark              string  `json:"remark"`
	CreatedAt           int64   `json:"created_at"`
	SettledAt           int64   `json:"settled_at"`
}

// AffiliateCommissionListResult wraps paginated commissions with summary totals.
type AffiliateCommissionListResult struct {
	Items              []AffiliateCommissionDTO `json:"items"`
	Page               int                      `json:"page"`
	PageSize           int                      `json:"page_size"`
	Total              int64                    `json:"total"`
	TotalSettledQuota  int64                    `json:"total_settled_quota"`
	TotalReversedQuota int64                    `json:"total_reversed_quota"`
}

// AdminAgentLeaderboardItem is one row in the admin overview leaderboard.
type AdminAgentLeaderboardItem struct {
	UserId               int    `json:"user_id"`
	Username             string `json:"username"`
	DisplayName          string `json:"display_name"`
	AgentType            string `json:"agent_type"`
	CompanyName          string `json:"company_name,omitempty"`
	Tier                 int    `json:"tier"`
	Status               int    `json:"status"`
	TotalSubAgents       int    `json:"total_sub_agents"`
	TotalTeamUsers       int    `json:"total_team_users"`
	TotalCommissionQuota int64  `json:"total_commission_quota"`
}

// AdminAffiliateOverviewResponse powers GET /api/affiliate/admin/overview.
type AdminAffiliateOverviewResponse struct {
	TotalAgents           int64                       `json:"total_agents"`
	ActiveAgents          int64                       `json:"active_agents"`
	PersonalAgents        int64                       `json:"personal_agents"`
	EnterpriseAgents      int64                       `json:"enterprise_agents"`
	AgentsByTier          map[int]int64               `json:"agents_by_tier"`
	TotalInvitedUsers     int64                       `json:"total_invited_users"`
	TotalActiveCodes      int64                       `json:"total_active_codes"`
	TotalSettledQuota     int64                       `json:"total_settled_quota"`
	TotalPendingLiability int64                       `json:"total_pending_liability"`
	TotalReversedQuota    int64                       `json:"total_reversed_quota"`
	PendingApplications   int64                       `json:"pending_applications"`
	PendingPayoutsCount   int64                       `json:"pending_payouts_count"`
	PendingPayoutsQuota   int64                       `json:"pending_payouts_quota"`
	TotalPaidPayoutQuota  int64                       `json:"total_paid_payout_quota"`
	TotalAllocatedQuota   int64                       `json:"total_allocated_quota"`
	Leaderboard           []AdminAgentLeaderboardItem `json:"leaderboard"`
}

// AdminAgentFilter filters GET /api/affiliate/admin/agents.
type AdminAgentFilter struct {
	Keyword       string
	AgentType     string
	Tier          int
	Status        *int
	ParentAgentId *int
	Page          int
	PageSize      int
}

// AdminCreateAgentRequest is the payload for POST /api/affiliate/admin/agents.
type AdminCreateAgentRequest struct {
	UserId                int             `json:"user_id"`
	AgentType             string          `json:"agent_type"`
	Tier                  int             `json:"tier"`
	ParentAgentId         int             `json:"parent_agent_id"`
	Status                *int            `json:"status"`
	MaxSubAgentDepth      *int            `json:"max_sub_agent_depth"`
	CanCreateSubAgent     bool            `json:"can_create_sub_agent"`
	CommissionRates       map[int]float64 `json:"commission_rates"`
	DefaultInviteeGroup   string          `json:"default_invitee_group"`
	Remark                string          `json:"remark"`
	CompanyName           string          `json:"company_name"`
	TaxId                 string          `json:"tax_id"`
	ContactName           string          `json:"contact_name"`
	ContactPhone          string          `json:"contact_phone"`
	ContactEmail          string          `json:"contact_email"`
	ContractCode          string          `json:"contract_code"`
	ContractExpiresAt     int64           `json:"contract_expires_at"`
	BrandName             string          `json:"brand_name"`
	BrandLogoURL          string          `json:"brand_logo_url"`
	BrandWelcomeText      string          `json:"brand_welcome_text"`
	BrandSupportContact   string          `json:"brand_support_contact"`
	SettlementBankName    string          `json:"settlement_bank_name"`
	SettlementBankBranch  string          `json:"settlement_bank_branch"`
	SettlementBankAccount string          `json:"settlement_bank_account"`
	SettlementAccountName string          `json:"settlement_account_name"`
	DefaultInvoiceType    string          `json:"default_invoice_type"`
	MaxInviteCodes        int             `json:"max_invite_codes"`
	MaxTeamSeats          int             `json:"max_team_seats"`
	CanAllocateQuota      *bool           `json:"can_allocate_quota"`
	AllocationSingleCap   int64           `json:"allocation_single_cap"`
	AllocationDailyCap    int64           `json:"allocation_daily_cap"`
}

// AdminUpdateAgentRequest is the payload for PUT /api/affiliate/admin/agents/:user_id.
type AdminUpdateAgentRequest struct {
	AgentType             *string         `json:"agent_type"`
	Tier                  *int            `json:"tier"`
	ParentAgentId         *int            `json:"parent_agent_id"`
	Status                *int            `json:"status"`
	MaxSubAgentDepth      *int            `json:"max_sub_agent_depth"`
	CanCreateSubAgent     *bool           `json:"can_create_sub_agent"`
	CommissionRates       map[int]float64 `json:"commission_rates"`
	ClearRates            bool            `json:"clear_rates"`
	DefaultInviteeGroup   *string         `json:"default_invitee_group"`
	Remark                *string         `json:"remark"`
	CompanyName           *string         `json:"company_name"`
	TaxId                 *string         `json:"tax_id"`
	ContactName           *string         `json:"contact_name"`
	ContactPhone          *string         `json:"contact_phone"`
	ContactEmail          *string         `json:"contact_email"`
	ContractCode          *string         `json:"contract_code"`
	ContractExpiresAt     *int64          `json:"contract_expires_at"`
	BrandName             *string         `json:"brand_name"`
	BrandLogoURL          *string         `json:"brand_logo_url"`
	BrandWelcomeText      *string         `json:"brand_welcome_text"`
	BrandSupportContact   *string         `json:"brand_support_contact"`
	SettlementBankName    *string         `json:"settlement_bank_name"`
	SettlementBankBranch  *string         `json:"settlement_bank_branch"`
	SettlementBankAccount *string         `json:"settlement_bank_account"`
	SettlementAccountName *string         `json:"settlement_account_name"`
	DefaultInvoiceType    *string         `json:"default_invoice_type"`
	MaxInviteCodes        *int            `json:"max_invite_codes"`
	MaxTeamSeats          *int            `json:"max_team_seats"`
	CanAllocateQuota      *bool           `json:"can_allocate_quota"`
	AllocationSingleCap   *int64          `json:"allocation_single_cap"`
	AllocationDailyCap    *int64          `json:"allocation_daily_cap"`
}

// UserLineageNodeDTO represents a node in an admin user lineage response.
type UserLineageNodeDTO struct {
	UserId        int    `json:"user_id"`
	Username      string `json:"username"`
	DisplayName   string `json:"display_name"`
	Status        int    `json:"status"`
	Depth         int    `json:"depth"`
	IsAgent       bool   `json:"is_agent"`
	AgentType     string `json:"agent_type,omitempty"`
	CompanyName   string `json:"company_name,omitempty"`
	AgentTier     int    `json:"agent_tier"`
	AgentStatus   int    `json:"agent_status"`
	AffCount      int    `json:"aff_count"`
	TeamUserCount int    `json:"team_user_count"`
}

// AdminUserLineageResponse powers GET /api/affiliate/admin/users/:user_id/lineage.
type AdminUserLineageResponse struct {
	User           UserLineageNodeDTO       `json:"user"`
	Ancestors      []UserLineageNodeDTO     `json:"ancestors"`
	DirectChildren []AffiliateTeamMemberDTO `json:"direct_children"`
	LevelCounts    map[int]int64            `json:"level_counts"`
}

// AdminInviteCodeFilter filters GET /api/affiliate/admin/codes.
type AdminInviteCodeFilter struct {
	OwnerUserId int
	CodeType    string
	Status      *int
	Keyword     string
	Page        int
	PageSize    int
}

// PrepareRegistrationInviteTx delegates to model.PrepareRegistrationInviteTx.
func PrepareRegistrationInviteTx(tx *gorm.DB, rawAffCode string, rejectInvalidWhenOptional bool) (*model.ResolvedInviteCode, error) {
	return model.PrepareRegistrationInviteTx(tx, rawAffCode, rejectInvalidWhenOptional)
}

// BindRegistrationInviteTx delegates to model.BindRegistrationInviteTx.
func BindRegistrationInviteTx(tx *gorm.DB, newUser *model.User, resolved *model.ResolvedInviteCode) (*model.RegistrationBindResult, error) {
	return model.BindRegistrationInviteTx(tx, newUser, resolved)
}

// FinalizeRegistrationBind delegates to model.FinalizeRegistrationBind.
func FinalizeRegistrationBind(result *model.RegistrationBindResult) {
	model.FinalizeRegistrationBind(result)
}

// GetSelfAgentSummary returns a compact agent status block for /api/user/self.
func GetSelfAgentSummary(userId int) (*SelfAgentSummary, error) {
	profile, err := model.GetAgentProfileByUserId(userId)
	if err != nil {
		return nil, err
	}
	seatCount, _ := model.CountActiveEnterpriseSeatsForUser(userId)
	if profile == nil {
		return &SelfAgentSummary{
			EnterpriseSeats: int(seatCount),
		}, nil
	}
	return &SelfAgentSummary{
		IsAgent:           profile.Status == model.AgentStatusActive,
		AgentType:         profile.EffectiveAgentType(),
		AgentTier:         profile.Tier,
		AgentStatus:       profile.Status,
		CanCreateSubAgent: profile.Status == model.AgentStatusActive && profile.CanCreateSubAgent,
		CompanyName:       profile.CompanyName,
		BrandName:         profile.BrandName,
		EnterpriseSeats:   int(seatCount),
	}, nil
}

// ValidateInviteCode validates a registration invite code without leaking PII,
// and attaches verified Enterprise co-marketing branding when enabled.
func ValidateInviteCode(rawCode string) (*InviteValidationResponse, error) {
	cfg := operation_setting.SnapshotAffiliateSetting()
	code := strings.TrimSpace(rawCode)
	resp := &InviteValidationResponse{
		Valid:              false,
		Code:               code,
		InviteOnlyRegister: cfg.Enabled && cfg.InviteOnlyRegister,
	}
	if code == "" {
		resp.Reason = "Invitation code is required for registration"
		return resp, nil
	}
	resolved, err := model.ResolveInviteCodeTx(model.DB, code, false)
	if err != nil || resolved == nil || resolved.Owner == nil {
		// Return a uniform generic reason for all invalid/unavailable states
		// to avoid leaking valid code existence or account disabled status.
		resp.Reason = "Invitation code is invalid or unavailable"
		return resp, nil
	}

	displayName := strings.TrimSpace(resolved.Owner.DisplayName)
	if displayName == "" {
		displayName = maskUsername(resolved.Owner.Username)
	}
	codeType := model.InviteCodeTypeUser
	grantTier := 0
	extraQuota := int64(0)
	if resolved.Code != nil {
		codeType = resolved.Code.CodeType
		if codeType == model.InviteCodeTypeSubAgent && resolved.OwnerAgent != nil {
			grantTier = resolved.OwnerAgent.Tier + 1
		}
		if resolved.Code.ExtraInviteeQuota > 0 {
			extraQuota = resolved.Code.ExtraInviteeQuota
		}
	}
	bonusQuota := int64(0)
	if operation_setting.IsPaymentComplianceConfirmed() {
		bonusQuota = int64(common.QuotaForInvitee) + extraQuota
	}

	resp.Valid = true
	resp.CodeType = codeType
	resp.InviterDisplayName = displayName
	resp.GrantAgentTier = grantTier
	resp.InviteeBonusQuota = bonusQuota

	if cfg.Enabled && cfg.EnterpriseBrandedSignupEnabled &&
		resolved.OwnerAgent != nil &&
		resolved.OwnerAgent.EffectiveAgentType() == model.AgentTypeEnterprise &&
		resolved.OwnerAgent.Status == model.AgentStatusActive {
		oa := resolved.OwnerAgent
		brandName := strings.TrimSpace(oa.BrandName)
		if brandName == "" {
			brandName = strings.TrimSpace(oa.CompanyName)
		}
		if brandName != "" || strings.TrimSpace(oa.BrandLogoURL) != "" || strings.TrimSpace(oa.BrandWelcomeText) != "" {
			if brandName == "" {
				brandName = displayName
			}
			safeLogoURL, logoErr := ValidateBrandLogoURL(oa.BrandLogoURL)
			if logoErr != nil {
				safeLogoURL = ""
			}
			resp.Branding = &InviteBrandingDTO{
				AgentType:      model.AgentTypeEnterprise,
				BrandName:      brandName,
				LogoURL:        safeLogoURL,
				WelcomeText:    strings.TrimSpace(oa.BrandWelcomeText),
				SupportContact: strings.TrimSpace(oa.BrandSupportContact),
				Verified:       true,
			}
		}
	}
	return resp, nil
}

// GetAffiliateOverview returns the authenticated user's referral & agent dashboard data.
func GetAffiliateOverview(userId int) (*AffiliateOverviewResponse, error) {
	return GetAffiliateOverviewForActor(userId, 0)
}

// GetAffiliateOverviewForActor returns workspace overview data enforcing enterprise RBAC.
func GetAffiliateOverviewForActor(callerId int, requestedAgentId int) (*AffiliateOverviewResponse, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermOverviewView)
	if err != nil {
		return nil, err
	}
	userId := actor.TargetAgentUserId
	user, err := model.GetUserById(userId, false)
	if err != nil {
		return nil, err
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	profile := actor.Agent

	var agentDTO *AgentProfileDTO
	isAgent := false
	agentType := ""
	if profile != nil {
		isAgent = profile.Status == model.AgentStatusActive
		agentType = profile.EffectiveAgentType()
		dto := buildAgentProfileDTO(profile, user, "", cfg)
		redactAgentProfileDTOForActor(&dto, actor)
		agentDTO = &dto
	}

	effectiveRates := make(map[int]float64)
	maxDepth := cfg.EffectiveMaxDepth()
	if cfg.EffectiveCommissionMode() == operation_setting.AffiliateCommissionModeDifferential {
		if profile != nil {
			effectiveRates[1] = model.EffectiveDifferentialCap(profile, 1, cfg)
		} else if rate := cfg.RateForDepth(1); rate > 0 {
			effectiveRates[1] = rate
		}
	} else {
		var overrideRates map[int]float64
		if profile != nil && strings.TrimSpace(profile.CommissionRatesJSON) != "" {
			overrideRates, _ = operation_setting.ParseCommissionRatesJSON(profile.CommissionRatesJSON, maxDepth)
		}
		for level := 1; level <= maxDepth; level++ {
			if rate, ok := overrideRates[level]; ok {
				effectiveRates[level] = rate
			} else if rate := cfg.RateForDepth(level); rate > 0 {
				effectiveRates[level] = rate
			}
		}
	}

	salesScoped := actor.IsSalesScoped()
	var salesCodeIDs []int
	if salesScoped {
		salesCodeIDs, err = listOperatorInviteCodeIDs(userId, actor.ActorUserId)
		if err != nil {
			return nil, err
		}
	}

	levelCounts := make(map[int]int64, maxDepth)
	type depthCount struct {
		Depth int
		Count int64
	}
	var teamTotal int64
	if !salesScoped || len(salesCodeIDs) > 0 {
		var rawCounts []depthCount
		relQ := model.DB.Model(&model.AgentRelation{}).
			Select("depth, COUNT(*) AS count").
			Where("ancestor_id = ? AND depth <= ?", userId, maxDepth)
		if salesScoped {
			relQ = relQ.Where("invite_code_id IN ?", salesCodeIDs)
		}
		if err := relQ.Group("depth").Scan(&rawCounts).Error; err != nil {
			return nil, err
		}
		for _, rc := range rawCounts {
			levelCounts[rc.Depth] = rc.Count
			teamTotal += rc.Count
		}
	}

	var activeCodeCount int64
	codeCountQ := model.DB.Model(&model.InviteCode{}).
		Where("owner_user_id = ? AND status = ?", userId, model.InviteCodeStatusEnabled)
	if salesScoped {
		codeCountQ = codeCountQ.Where("operator_user_id = ?", actor.ActorUserId)
	}
	if err := codeCountQ.Count(&activeCodeCount).Error; err != nil {
		return nil, err
	}

	var subAgentCount int64
	if !salesScoped {
		if err := model.DB.Model(&model.AgentProfile{}).
			Where("parent_agent_id = ? AND status = ?", userId, model.AgentStatusActive).
			Count(&subAgentCount).Error; err != nil {
			return nil, err
		}
	}

	var activeSeatCount int64
	if !salesScoped && profile != nil && profile.EffectiveAgentType() == model.AgentTypeEnterprise && model.DB.Migrator().HasTable(&model.AgentMember{}) {
		if err := model.DB.Model(&model.AgentMember{}).
			Where("agent_user_id = ? AND status = ?", userId, model.AgentMemberStatusActive).
			Count(&activeSeatCount).Error; err != nil {
			return nil, err
		}
	}

	since30d := common.GetTimestamp() - affiliateWindow30DaysSec
	var comm30d struct {
		Total int64
	}
	var settledCount int64
	if !salesScoped || len(salesCodeIDs) > 0 {
		comm30Q := model.DB.Model(&model.AffiliateCommission{}).
			Select("COALESCE(SUM(commission_quota), 0) AS total").
			Where("beneficiary_user_id = ? AND status = ? AND created_at >= ?", userId, model.AffiliateCommissionStatusSettled, since30d)
		settledQ := model.DB.Model(&model.AffiliateCommission{}).
			Where("beneficiary_user_id = ? AND status = ?", userId, model.AffiliateCommissionStatusSettled)
		if salesScoped {
			comm30Q = comm30Q.Where("invite_code_id IN ?", salesCodeIDs)
			settledQ = settledQ.Where("invite_code_id IN ?", salesCodeIDs)
		}
		if err := comm30Q.Scan(&comm30d).Error; err != nil {
			return nil, err
		}
		if err := settledQ.Count(&settledCount).Error; err != nil {
			return nil, err
		}
	}

	var escrowedPayout int64
	if actor.HasPermission(AffiliatePermPayoutsRead) {
		escrowedPayout, err = model.GetUserEscrowedPayoutQuota(userId)
		if err != nil {
			return nil, err
		}
	}

	var latestAppDTO *AgentApplicationDTO
	if actor.IsOwner && model.DB.Migrator().HasTable(&model.AgentApplication{}) {
		var latestApp model.AgentApplication
		if appErr := model.DB.Where("user_id = ?", userId).Order("id desc").First(&latestApp).Error; appErr == nil {
			dtos := buildAgentApplicationDTOs([]model.AgentApplication{latestApp})
			latestAppDTO = &dtos[0]
		}
	}

	minTransfer := common.QuotaFromFloat(common.QuotaPerUnit)
	if minTransfer <= 0 {
		minTransfer = 1
	}

	affCode := user.AffCode
	affCount := user.AffCount
	affQuota := user.AffQuota
	affHistoryQuota := user.AffHistoryQuota
	walletQuota := user.Quota
	if salesScoped {
		affCode = ""
		affCount = 0
		affQuota = 0
		affHistoryQuota = 0
		walletQuota = 0
	} else if !actor.HasPermission(AffiliatePermPayoutsRead) && !actor.HasPermission(AffiliatePermAllocationsRead) {
		affQuota = 0
		affHistoryQuota = 0
		walletQuota = 0
	}

	return &AffiliateOverviewResponse{
		UserId:                           user.Id,
		AffCode:                          affCode,
		AffCount:                         affCount,
		AffQuota:                         affQuota,
		AffHistoryQuota:                  affHistoryQuota,
		WalletQuota:                      walletQuota,
		EscrowedPayoutQuota:              escrowedPayout,
		InviterId:                        user.InviterId,
		IsAgent:                          isAgent,
		AgentType:                        agentType,
		Agent:                            agentDTO,
		ActorUserId:                      actor.ActorUserId,
		ActorRole:                        actor.MemberRole,
		ActorPermissions:                 actor.Permissions,
		EffectiveRates:                   effectiveRates,
		MaxAgentDepth:                    maxDepth,
		CommissionMode:                   cfg.EffectiveCommissionMode(),
		TopupCommissionEnabled:           cfg.TopupCommissionEnabled,
		AllowNonAgentInvite:              cfg.AllowNonAgentInvite,
		PaymentComplianceOK:              operation_setting.IsPaymentComplianceConfirmed(),
		MinTransferQuota:                 minTransfer,
		MaxCodesPerAgent:                 model.EffectiveAgentMaxInviteCodes(profile, cfg),
		EffectiveMaxSeats:                model.EffectiveAgentMaxTeamSeats(profile, cfg),
		ActiveSeatCount:                  activeSeatCount,
		ActiveCodeCount:                  activeCodeCount,
		LevelCounts:                      levelCounts,
		SubAgentCount:                    subAgentCount,
		TeamTotalUsers:                   teamTotal,
		Commission30dQuota:               comm30d.Total,
		SettledCommissionCount:           settledCount,
		LatestApplication:                latestAppDTO,
		PersonalApplyEnabled:             cfg.PersonalApplyEnabled,
		PersonalAutoApprove:              cfg.PersonalAutoApprove,
		EnterpriseApplyEnabled:           cfg.EnterpriseApplyEnabled,
		EnterpriseBrandedSignupEnabled:   cfg.EnterpriseBrandedSignupEnabled,
		EnterpriseQuotaAllocationEnabled: cfg.EnterpriseQuotaAllocationEnable,
		EnterpriseWebhookEnabled:         cfg.EnterpriseWebhookEnabled,
		PayoutEnabled:                    cfg.PayoutEnabled,
		PayoutMinQuota:                   cfg.EffectivePayoutMinQuota(),
		PayoutMethods:                    cfg.EffectivePayoutMethods(),
		EnterpriseRequireInvoice:         cfg.EnterpriseRequireInvoice,
	}, nil
}

func redactAgentProfileDTOForActor(dto *AgentProfileDTO, actor *AffiliateActorContext) {
	if dto == nil || actor == nil || actor.IsOwner {
		return
	}
	if !actor.HasPermission(AffiliatePermPayoutsRead) {
		dto.SettlementBankName = ""
		dto.SettlementBankBranch = ""
		dto.SettlementBankAccount = ""
		dto.SettlementAccountName = ""
		dto.DefaultInvoiceType = ""
	}
	if !actor.HasPermission(AffiliatePermWebhookManage) {
		dto.WebhookEnabled = false
		dto.WebhookURL = ""
		dto.WebhookSecretConfigured = false
		dto.WebhookEvents = []string{}
		dto.WebhookLastStatus = 0
		dto.WebhookLastError = ""
		dto.WebhookLastSentAt = 0
	}
	if actor.IsSalesScoped() {
		dto.TaxId = ""
		dto.ContractCode = ""
		dto.ContractExpiresAt = 0
		dto.ContactPhone = ""
		dto.ContactEmail = ""
		dto.TotalCommissionQuota = 0
		dto.TotalTeamUsers = 0
		dto.TotalSubAgents = 0
		dto.AllocationSingleCap = 0
		dto.EffectiveAllocationSingleCap = 0
		dto.AllocationDailyCap = 0
		dto.EffectiveAllocationDailyCap = 0
	}
}

// ListUserInviteCodes returns paginated invite codes owned by userId.
func ListUserInviteCodes(userId int, codeType string, status *int, page int, pageSize int) (*PagedResult[InviteCodeDTO], error) {
	return ListUserInviteCodesForActor(userId, 0, AffiliateCodeListFilter{
		CodeType: codeType,
		Status:   status,
		Page:     page,
		PageSize: pageSize,
	})
}

// ListUserInviteCodesForActor returns paginated invite codes enforcing enterprise workspace RBAC.
func ListUserInviteCodesForActor(callerId int, requestedAgentId int, filter AffiliateCodeListFilter) (*PagedResult[InviteCodeDTO], error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermCodesRead)
	if err != nil {
		return nil, err
	}
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	query := model.DB.Model(&model.InviteCode{}).Where("owner_user_id = ?", actor.TargetAgentUserId)
	if actor.IsSalesScoped() {
		query = query.Where("operator_user_id = ?", actor.ActorUserId)
	} else if filter.OperatorUserId > 0 {
		query = query.Where("operator_user_id = ?", filter.OperatorUserId)
	}
	if filter.CodeType != "" {
		query = query.Where("code_type = ?", filter.CodeType)
	}
	if filter.Status != nil {
		query = query.Where("status = ?", *filter.Status)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}
	var codes []model.InviteCode
	if err := query.Order("id desc").Limit(pageSize).Offset(offset).Find(&codes).Error; err != nil {
		return nil, err
	}

	opIDs := make([]int, 0, len(codes))
	for _, c := range codes {
		if c.OperatorUserId > 0 {
			opIDs = append(opIDs, c.OperatorUserId)
		}
	}
	opNames := loadUsernameMap(opIDs)

	cfg := operation_setting.SnapshotAffiliateSetting()
	items := make([]InviteCodeDTO, 0, len(codes))
	for i := range codes {
		dto := buildInviteCodeDTO(&codes[i], nil, cfg)
		if codes[i].OperatorUserId > 0 {
			dto.OperatorUsername = opNames[codes[i].OperatorUserId]
		}
		items = append(items, dto)
	}
	return &PagedResult[InviteCodeDTO]{
		Items:    items,
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// CreateUserInviteCode creates a user or sub-agent invite code owned by userId.
func CreateUserInviteCode(userId int, isAdmin bool, req CreateInviteCodeRequest) (*InviteCodeDTO, error) {
	return CreateUserInviteCodeForActor(userId, 0, isAdmin, req)
}

// CreateUserInviteCodeForActor creates an invite code within the target workspace,
// enforcing role permissions, sales code-type/operator scoping, and per-agent limits.
func CreateUserInviteCodeForActor(callerId int, requestedAgentId int, isAdmin bool, req CreateInviteCodeRequest) (*InviteCodeDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermCodesWrite)
	if err != nil {
		return nil, err
	}
	userId := actor.TargetAgentUserId
	if userId <= 0 {
		return nil, common.NewMessage("Invalid parameters")
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled {
		return nil, common.NewMessage("Affiliate system is currently disabled")
	}

	codeType := strings.TrimSpace(req.CodeType)
	if codeType == "" {
		codeType = model.InviteCodeTypeUser
	}
	if codeType != model.InviteCodeTypeUser && codeType != model.InviteCodeTypeSubAgent {
		return nil, common.NewMessage("Invalid invite code type")
	}
	if actor.IsSalesScoped() && codeType == model.InviteCodeTypeSubAgent {
		return nil, model.ErrAgentNotAuthorized
	}
	if req.MaxUses < 0 {
		return nil, common.NewMessage("Max uses cannot be negative")
	}
	now := common.GetTimestamp()
	if req.ExpiresAt != 0 && req.ExpiresAt <= now {
		return nil, common.NewMessage("Expiration time must be in the future")
	}
	label := strings.TrimSpace(req.Label)
	if utf8.RuneCountInString(label) > 100 {
		return nil, common.NewMessage("Label is too long")
	}
	customCode := strings.TrimSpace(req.Code)
	if customCode != "" && !customInviteCodePattern.MatchString(customCode) {
		return nil, common.NewMessage("Invitation code must be 4-32 letters, digits, underscores, or hyphens")
	}

	user, err := model.GetUserById(userId, false)
	if err != nil {
		return nil, err
	}
	if user.Status != common.UserStatusEnabled {
		return nil, model.ErrInviteOwnerDisabled
	}

	ownerAgent, err := model.GetAgentProfileByUserId(userId)
	if err != nil {
		return nil, err
	}
	if !isAdmin && !cfg.AllowNonAgentInvite && (ownerAgent == nil || ownerAgent.Status != model.AgentStatusActive) {
		return nil, model.ErrInviteOwnerDisabled
	}

	// Resolve operator_user_id attribution cleanly.
	operatorId := actor.ActorUserId
	if !actor.IsSalesScoped() && req.OperatorUserId > 0 && req.OperatorUserId != userId {
		if ownerAgent == nil || ownerAgent.EffectiveAgentType() != model.AgentTypeEnterprise {
			return nil, model.ErrAgentNotAuthorized
		}
		var seatCount int64
		if err := model.DB.Model(&model.AgentMember{}).
			Where("agent_user_id = ? AND member_user_id = ? AND status = ?", userId, req.OperatorUserId, model.AgentMemberStatusActive).
			Count(&seatCount).Error; err != nil {
			return nil, err
		}
		if seatCount == 0 {
			return nil, common.NewMessage("Assigned operator must be an active member of this enterprise")
		}
		operatorId = req.OperatorUserId
	}

	grantTier := 0
	grantRatesJSON := ""
	grantCanCreate := false
	if codeType == model.InviteCodeTypeSubAgent {
		if ownerAgent == nil || ownerAgent.Status != model.AgentStatusActive || !ownerAgent.CanCreateSubAgent {
			return nil, model.ErrAgentNotAuthorized
		}
		maxSubTier := model.EffectiveAgentMaxSubDepth(ownerAgent, cfg)
		if ownerAgent.Tier+1 > maxSubTier {
			return nil, model.ErrAgentDepthExceeded
		}
		grantTier = ownerAgent.Tier + 1
		grantCanCreate = req.GrantCanCreateSubAgent && grantTier < maxSubTier
		var rateErr error
		grantRatesJSON, rateErr = validateChildRatesForParent(ownerAgent, grantTier, req.GrantCommissionRates, cfg)
		if rateErr != nil {
			return nil, rateErr
		}
	}

	extraQuota := req.ExtraInviteeQuota
	if extraQuota < 0 || extraQuota > int64(common.MaxWalletQuota) {
		return nil, common.NewMessage("Extra invitee quota is invalid")
	}
	if extraQuota > 0 && !isAdmin {
		return nil, common.NewMessage("Only administrators can configure extra invitee bonus quota")
	}

	inviteeGroup := strings.TrimSpace(req.InviteeGroup)
	if inviteeGroup != "" && !isAdmin {
		if ownerAgent == nil || ownerAgent.DefaultInviteeGroup != inviteeGroup {
			return nil, common.NewMessage("You are not allowed to override invitee group")
		}
	}

	maxCodes := model.EffectiveAgentMaxInviteCodes(ownerAgent, cfg)
	var created model.InviteCode
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.GuardNewGroupBindings(tx, model.AddedGroups([]string{"default"}, []string{inviteeGroup})); err != nil {
			return err
		}
		var activeCount int64
		if err := tx.Model(&model.InviteCode{}).
			Where("owner_user_id = ? AND status IN ?", userId, []int{model.InviteCodeStatusEnabled, model.InviteCodeStatusDisabled}).
			Count(&activeCount).Error; err != nil {
			return err
		}
		if !isAdmin && int(activeCount) >= maxCodes {
			return model.ErrInviteCodeLimitReached
		}

		finalCode := customCode
		if finalCode == "" {
			var genErr error
			finalCode, genErr = model.GenerateUniqueAffCodeTx(tx)
			if genErr != nil {
				return genErr
			}
		} else {
			var dupUser, dupCode int64
			if err := tx.Unscoped().Model(&model.User{}).Where("aff_code = ?", finalCode).Count(&dupUser).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.InviteCode{}).Where("code = ?", finalCode).Count(&dupCode).Error; err != nil {
				return err
			}
			if dupUser > 0 || dupCode > 0 {
				return model.ErrInviteCodeDuplicate
			}
		}

		created = model.InviteCode{
			Code:                     finalCode,
			OwnerUserId:              userId,
			OperatorUserId:           operatorId,
			CodeType:                 codeType,
			Label:                    label,
			Status:                   model.InviteCodeStatusEnabled,
			MaxUses:                  req.MaxUses,
			UsedCount:                0,
			ExpiresAt:                req.ExpiresAt,
			GrantAgentTier:           grantTier,
			GrantCommissionRatesJSON: grantRatesJSON,
			GrantCanCreateSubAgent:   grantCanCreate,
			InviteeGroup:             inviteeGroup,
			ExtraInviteeQuota:        extraQuota,
			CreatedAt:                now,
			UpdatedAt:                now,
		}
		return tx.Create(&created).Error
	})
	if err != nil {
		return nil, err
	}

	dto := buildInviteCodeDTO(&created, user, cfg)
	if operatorId > 0 {
		dto.OperatorUsername = loadUsernameMap([]int{operatorId})[operatorId]
	}
	return &dto, nil
}

// UpdateUserInviteCode updates mutable fields on an invite code owned by userId.
func UpdateUserInviteCode(userId int, codeId int, req UpdateInviteCodeRequest) (*InviteCodeDTO, error) {
	return UpdateUserInviteCodeForActor(userId, 0, codeId, req)
}

// UpdateUserInviteCodeForActor updates an invite code enforcing enterprise RBAC.
func UpdateUserInviteCodeForActor(callerId int, requestedAgentId int, codeId int, req UpdateInviteCodeRequest) (*InviteCodeDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermCodesWrite)
	if err != nil {
		return nil, err
	}
	userId := actor.TargetAgentUserId
	if userId <= 0 || codeId <= 0 {
		return nil, model.ErrInviteCodeNotFound
	}
	var updated model.InviteCode
	now := common.GetTimestamp()
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		q := tx.Where("id = ? AND owner_user_id = ?", codeId, userId)
		if actor.IsSalesScoped() {
			q = q.Where("operator_user_id = ?", actor.ActorUserId)
		}
		if err := q.First(&updated).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if actor.IsSalesScoped() {
					return model.ErrAgentNotAuthorized
				}
				return model.ErrInviteCodeNotFound
			}
			return err
		}
		if updated.Status == model.InviteCodeStatusRevoked {
			return common.NewMessage("Revoked invitation codes cannot be modified")
		}
		updates := map[string]any{"updated_at": now}
		if req.Label != nil {
			trimmed := strings.TrimSpace(*req.Label)
			if utf8.RuneCountInString(trimmed) > 100 {
				return common.NewMessage("Label is too long")
			}
			updates["label"] = trimmed
			updated.Label = trimmed
		}
		if req.MaxUses != nil {
			if *req.MaxUses < 0 {
				return common.NewMessage("Max uses cannot be negative")
			}
			updates["max_uses"] = *req.MaxUses
			updated.MaxUses = *req.MaxUses
			if updated.MaxUses > 0 && updated.UsedCount >= updated.MaxUses {
				updates["status"] = model.InviteCodeStatusExhausted
				updated.Status = model.InviteCodeStatusExhausted
			}
		}
		if req.ExpiresAt != nil {
			if *req.ExpiresAt != 0 && *req.ExpiresAt <= now {
				return common.NewMessage("Expiration time must be in the future")
			}
			updates["expires_at"] = *req.ExpiresAt
			updated.ExpiresAt = *req.ExpiresAt
		}
		if req.Status != nil {
			nextStatus := *req.Status
			if nextStatus != model.InviteCodeStatusEnabled &&
				nextStatus != model.InviteCodeStatusDisabled &&
				nextStatus != model.InviteCodeStatusRevoked {
				return common.NewMessage("Invalid invitation code status")
			}
			if nextStatus == model.InviteCodeStatusEnabled && updated.MaxUses > 0 && updated.UsedCount >= updated.MaxUses {
				return model.ErrInviteCodeExhausted
			}
			updates["status"] = nextStatus
			updated.Status = nextStatus
		}
		updated.UpdatedAt = now
		return tx.Model(&model.InviteCode{}).Where("id = ?", updated.Id).Updates(updates).Error
	})
	if err != nil {
		return nil, err
	}
	dto := buildInviteCodeDTO(&updated, nil, operation_setting.SnapshotAffiliateSetting())
	if updated.OperatorUserId > 0 {
		dto.OperatorUsername = loadUsernameMap([]int{updated.OperatorUserId})[updated.OperatorUserId]
	}
	return &dto, nil
}

// RevokeUserInviteCode permanently revokes a code owned by userId.
func RevokeUserInviteCode(userId int, codeId int) error {
	return RevokeUserInviteCodeForActor(userId, 0, codeId)
}

// RevokeUserInviteCodeForActor revokes a code enforcing enterprise RBAC.
func RevokeUserInviteCodeForActor(callerId int, requestedAgentId int, codeId int) error {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermCodesWrite)
	if err != nil {
		return err
	}
	userId := actor.TargetAgentUserId
	if userId <= 0 || codeId <= 0 {
		return model.ErrInviteCodeNotFound
	}
	q := model.DB.Model(&model.InviteCode{}).Where("id = ? AND owner_user_id = ?", codeId, userId)
	if actor.IsSalesScoped() {
		q = q.Where("operator_user_id = ?", actor.ActorUserId)
	}
	res := q.Updates(map[string]any{
		"status":     model.InviteCodeStatusRevoked,
		"updated_at": common.GetTimestamp(),
	})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		if actor.IsSalesScoped() {
			return model.ErrAgentNotAuthorized
		}
		return model.ErrInviteCodeNotFound
	}
	return nil
}

// ListAffiliateTeam lists downline members under agentUserId with level/role/keyword filters.
func ListAffiliateTeam(agentUserId int, filter AffiliateTeamFilter) (*PagedResult[AffiliateTeamMemberDTO], error) {
	return ListAffiliateTeamForActor(agentUserId, 0, filter)
}

// ListAffiliateTeamForActor lists downline members enforcing enterprise workspace RBAC
// (sales seats only see customers registered via their own invite codes).
func ListAffiliateTeamForActor(callerId int, requestedAgentId int, filter AffiliateTeamFilter) (*PagedResult[AffiliateTeamMemberDTO], error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermTeamView)
	if err != nil {
		return nil, err
	}
	agentUserId := actor.TargetAgentUserId
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxDepth := cfg.EffectiveMaxDepth()

	query := model.DB.Table("agent_relations AS ar").
		Joins("JOIN users AS u ON u.id = ar.descendant_id").
		Joins("LEFT JOIN agent_profiles AS ap ON ap.user_id = u.id").
		Where("ar.ancestor_id = ? AND u.deleted_at IS NULL", agentUserId)

	if actor.IsSalesScoped() {
		salesCodeIDs, codeErr := listOperatorInviteCodeIDs(agentUserId, actor.ActorUserId)
		if codeErr != nil {
			return nil, codeErr
		}
		if len(salesCodeIDs) == 0 {
			return &PagedResult[AffiliateTeamMemberDTO]{
				Items:    []AffiliateTeamMemberDTO{},
				Page:     page,
				PageSize: pageSize,
				Total:    0,
			}, nil
		}
		query = query.Where("ar.invite_code_id IN ?", salesCodeIDs)
	}

	if filter.Level > maxDepth {
		return &PagedResult[AffiliateTeamMemberDTO]{
			Items:    []AffiliateTeamMemberDTO{},
			Page:     page,
			PageSize: pageSize,
			Total:    0,
		}, nil
	}
	if filter.Level > 0 {
		query = query.Where("ar.depth = ?", filter.Level)
	} else {
		query = query.Where("ar.depth <= ?", maxDepth)
	}
	switch strings.ToLower(strings.TrimSpace(filter.Role)) {
	case "agent":
		query = query.Where("ap.id IS NOT NULL")
	case "user":
		query = query.Where("ap.id IS NULL")
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		if id, err := strconv.Atoi(kw); err == nil && id > 0 {
			query = query.Where("(u.id = ? OR u.username LIKE ? OR u.display_name LIKE ?)", id, pattern, pattern)
		} else {
			query = query.Where("(u.username LIKE ? OR u.display_name LIKE ?)", pattern, pattern)
		}
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}

	type teamRow struct {
		UserId            int
		Username          string
		DisplayName       string
		Email             string
		Status            int
		Depth             int
		InviterId         int
		AffCount          int
		CreatedAt         int64
		AgentProfileId    int
		AgentType         string
		CompanyName       string
		AgentTier         int
		AgentStatus       int
		CanCreateSubAgent *bool
		TotalTeamUsers    int
		TotalSubAgents    int
	}
	var rows []teamRow
	if err := query.Select(
		"u.id AS user_id, u.username, u.display_name, u.email, u.status, ar.depth, u.inviter_id, u.aff_count, u.created_at, " +
			"COALESCE(ap.id, 0) AS agent_profile_id, COALESCE(ap.agent_type, '') AS agent_type, COALESCE(ap.company_name, '') AS company_name, " +
			"COALESCE(ap.tier, 0) AS agent_tier, COALESCE(ap.status, 0) AS agent_status, " +
			"ap.can_create_sub_agent AS can_create_sub_agent, COALESCE(ap.total_team_users, 0) AS total_team_users, COALESCE(ap.total_sub_agents, 0) AS total_sub_agents",
	).Order("ar.depth asc, u.id desc").Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	memberIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		memberIDs = append(memberIDs, r.UserId)
	}
	contribByUser := loadCommissionContributionMap(agentUserId, memberIDs)
	childCounts := loadDirectChildCountMap(memberIDs)

	items := make([]AffiliateTeamMemberDTO, 0, len(rows))
	for _, r := range rows {
		emailMasked := ""
		if r.Depth == 1 {
			emailMasked = maskEmail(r.Email)
		}
		isAgent := r.AgentProfileId > 0 && r.AgentStatus == model.AgentStatusActive
		canCreateSub := isAgent && r.CanCreateSubAgent != nil && *r.CanCreateSubAgent
		items = append(items, AffiliateTeamMemberDTO{
			UserId:                r.UserId,
			Username:              r.Username,
			DisplayName:           r.DisplayName,
			EmailMasked:           emailMasked,
			Status:                r.Status,
			Depth:                 r.Depth,
			InviterId:             r.InviterId,
			IsAgent:               isAgent,
			AgentType:             r.AgentType,
			CompanyName:           r.CompanyName,
			AgentTier:             r.AgentTier,
			AgentStatus:           r.AgentStatus,
			CanCreateSubAgent:     canCreateSub,
			DirectInviteCount:     r.AffCount,
			TeamUserCount:         r.TotalTeamUsers,
			SubAgentCount:         r.TotalSubAgents,
			CommissionContributed: contribByUser[r.UserId],
			HasChildren:           childCounts[r.UserId] > 0,
			CreatedAt:             r.CreatedAt,
		})
	}
	return &PagedResult[AffiliateTeamMemberDTO]{
		Items:    items,
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// GetAffiliateTeamTree returns direct children of parentUserId after strictly
// verifying that parentUserId is agentUserId or lies inside agentUserId's subtree.
func GetAffiliateTeamTree(agentUserId int, parentUserId int, page int, pageSize int) (*PagedResult[AffiliateTeamMemberDTO], error) {
	return GetAffiliateTeamTreeForActor(agentUserId, 0, parentUserId, page, pageSize)
}

// GetAffiliateTeamTreeForActor returns lazy team tree children enforcing workspace RBAC.
func GetAffiliateTeamTreeForActor(callerId int, requestedAgentId int, parentUserId int, page int, pageSize int) (*PagedResult[AffiliateTeamMemberDTO], error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermTeamTreeView)
	if err != nil {
		return nil, err
	}
	agentUserId := actor.TargetAgentUserId
	if parentUserId <= 0 {
		parentUserId = agentUserId
	}
	relativeBaseDepth := 0
	if parentUserId != agentUserId {
		var rel model.AgentRelation
		err := model.DB.Where("ancestor_id = ? AND descendant_id = ?", agentUserId, parentUserId).First(&rel).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, model.ErrAgentNotAuthorized
			}
			return nil, err
		}
		relativeBaseDepth = rel.Depth
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if relativeBaseDepth >= cfg.EffectiveMaxDepth() {
		page, pageSize, _ = normalizeAffiliatePagination(page, pageSize)
		return &PagedResult[AffiliateTeamMemberDTO]{Items: []AffiliateTeamMemberDTO{}, Page: page, PageSize: pageSize, Total: 0}, nil
	}

	page, pageSize, offset := normalizeAffiliatePagination(page, pageSize)
	query := model.DB.Table("agent_relations AS ar").
		Joins("JOIN users AS u ON u.id = ar.descendant_id").
		Joins("LEFT JOIN agent_profiles AS ap ON ap.user_id = u.id").
		Where("ar.ancestor_id = ? AND ar.depth = 1 AND u.deleted_at IS NULL", parentUserId)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}

	type treeRow struct {
		UserId            int
		Username          string
		DisplayName       string
		Email             string
		Status            int
		InviterId         int
		AffCount          int
		CreatedAt         int64
		AgentProfileId    int
		AgentType         string
		CompanyName       string
		AgentTier         int
		AgentStatus       int
		CanCreateSubAgent *bool
		TotalTeamUsers    int
		TotalSubAgents    int
	}
	var rows []treeRow
	if err := query.Select(
		"u.id AS user_id, u.username, u.display_name, u.email, u.status, u.inviter_id, u.aff_count, u.created_at, " +
			"COALESCE(ap.id, 0) AS agent_profile_id, COALESCE(ap.agent_type, '') AS agent_type, COALESCE(ap.company_name, '') AS company_name, " +
			"COALESCE(ap.tier, 0) AS agent_tier, COALESCE(ap.status, 0) AS agent_status, " +
			"ap.can_create_sub_agent AS can_create_sub_agent, COALESCE(ap.total_team_users, 0) AS total_team_users, COALESCE(ap.total_sub_agents, 0) AS total_sub_agents",
	).Order("u.id desc").Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	memberIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		memberIDs = append(memberIDs, r.UserId)
	}
	contribByUser := loadCommissionContributionMap(agentUserId, memberIDs)
	childCounts := loadDirectChildCountMap(memberIDs)

	items := make([]AffiliateTeamMemberDTO, 0, len(rows))
	childDepthFromRoot := relativeBaseDepth + 1
	for _, r := range rows {
		emailMasked := ""
		if childDepthFromRoot == 1 {
			emailMasked = maskEmail(r.Email)
		}
		isAgent := r.AgentProfileId > 0 && r.AgentStatus == model.AgentStatusActive
		canCreateSub := isAgent && r.CanCreateSubAgent != nil && *r.CanCreateSubAgent
		items = append(items, AffiliateTeamMemberDTO{
			UserId:                r.UserId,
			Username:              r.Username,
			DisplayName:           r.DisplayName,
			EmailMasked:           emailMasked,
			Status:                r.Status,
			Depth:                 childDepthFromRoot,
			InviterId:             r.InviterId,
			IsAgent:               isAgent,
			AgentType:             r.AgentType,
			CompanyName:           r.CompanyName,
			AgentTier:             r.AgentTier,
			AgentStatus:           r.AgentStatus,
			CanCreateSubAgent:     canCreateSub,
			DirectInviteCount:     r.AffCount,
			TeamUserCount:         r.TotalTeamUsers,
			SubAgentCount:         r.TotalSubAgents,
			CommissionContributed: contribByUser[r.UserId],
			HasChildren:           childCounts[r.UserId] > 0 && childDepthFromRoot < cfg.EffectiveMaxDepth(),
			CreatedAt:             r.CreatedAt,
		})
	}
	return &PagedResult[AffiliateTeamMemberDTO]{
		Items:    items,
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// PromoteDirectSubAgent lets an authorized active agent promote one of their
// direct (depth=1) invitees into a sub-agent within depth and rate bounds.
func PromoteDirectSubAgent(parentAgentUserId int, targetUserId int, req PromoteSubAgentRequest) (*AgentProfileDTO, error) {
	return PromoteDirectSubAgentForActor(parentAgentUserId, 0, targetUserId, req)
}

// PromoteDirectSubAgentForActor promotes a direct invitee into a personal sub-agent enforcing RBAC.
func PromoteDirectSubAgentForActor(callerId int, requestedAgentId int, targetUserId int, req PromoteSubAgentRequest) (*AgentProfileDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermSubAgentsManage)
	if err != nil {
		return nil, err
	}
	parentAgentUserId := actor.TargetAgentUserId
	if parentAgentUserId <= 0 || targetUserId <= 0 || parentAgentUserId == targetUserId {
		return nil, common.NewMessage("Invalid parameters")
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled {
		return nil, common.NewMessage("Affiliate system is currently disabled")
	}
	remark := strings.TrimSpace(req.Remark)
	if utf8.RuneCountInString(remark) > 255 {
		return nil, common.NewMessage("Remark is too long")
	}

	var createdProfile model.AgentProfile
	var targetUser model.User
	now := common.GetTimestamp()
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.LockGroupBindings(tx); err != nil {
			return err
		}
		var parentProfile model.AgentProfile
		if err := tx.Where("user_id = ?", parentAgentUserId).First(&parentProfile).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentNotAuthorized
			}
			return err
		}
		if parentProfile.Status != model.AgentStatusActive || !parentProfile.CanCreateSubAgent {
			return model.ErrAgentNotAuthorized
		}
		maxSubTier := model.EffectiveAgentMaxSubDepth(&parentProfile, cfg)
		if parentProfile.Tier+1 > maxSubTier {
			return model.ErrAgentDepthExceeded
		}

		// Verify targetUserId is a direct (depth=1) invitee of parentAgentUserId.
		var relCount int64
		if err := tx.Model(&model.AgentRelation{}).
			Where("ancestor_id = ? AND descendant_id = ? AND depth = 1", parentAgentUserId, targetUserId).
			Count(&relCount).Error; err != nil {
			return err
		}
		if relCount == 0 {
			return model.ErrAgentNotAuthorized
		}
		if err := tx.Where("id = ?", targetUserId).First(&targetUser).Error; err != nil {
			return err
		}
		if targetUser.Status != common.UserStatusEnabled {
			return common.NewMessage("Target user is disabled")
		}

		var existingCount int64
		if err := tx.Model(&model.AgentProfile{}).Where("user_id = ?", targetUserId).Count(&existingCount).Error; err != nil {
			return err
		}
		if existingCount > 0 {
			return common.NewMessage("This user is already configured as an agent")
		}

		newTier := parentProfile.Tier + 1
		ratesJSON, rateErr := validateChildRatesForParent(&parentProfile, newTier, req.CommissionRates, cfg)
		if rateErr != nil {
			return rateErr
		}
		childMaxSubDepth := -1
		if parentProfile.MaxSubAgentDepth > 0 {
			childMaxSubDepth = max(parentProfile.MaxSubAgentDepth-1, 0)
		} else if parentProfile.MaxSubAgentDepth == 0 {
			childMaxSubDepth = 0
		}
		canCreate := req.CanCreateSubAgent && newTier < maxSubTier && childMaxSubDepth != 0

		var existingTeam int64
		if err := tx.Model(&model.AgentRelation{}).Where("ancestor_id = ?", targetUserId).Count(&existingTeam).Error; err != nil {
			return err
		}

		if err := model.ValidateNewGroupBindings(tx, model.AddedGroups([]string{"default"}, []string{parentProfile.DefaultInviteeGroup})); err != nil {
			return err
		}
		createdProfile = model.AgentProfile{
			UserId:              targetUserId,
			AgentType:           model.AgentTypePersonal,
			Status:              model.AgentStatusActive,
			Tier:                newTier,
			ParentAgentId:       parentAgentUserId,
			MaxSubAgentDepth:    childMaxSubDepth,
			CanCreateSubAgent:   canCreate,
			CommissionRatesJSON: ratesJSON,
			DefaultInviteeGroup: parentProfile.DefaultInviteeGroup,
			TotalTeamUsers:      int(existingTeam),
			Remark:              remark,
			CreatedAt:           now,
			UpdatedAt:           now,
		}
		if err := tx.Create(&createdProfile).Error; err != nil {
			return err
		}
		return tx.Model(&model.AgentProfile{}).Where("id = ?", parentProfile.Id).Updates(map[string]any{
			"total_sub_agents": gorm.Expr("total_sub_agents + ?", 1),
			"updated_at":       now,
		}).Error
	})
	if err != nil {
		return nil, err
	}

	dto := buildAgentProfileDTO(&createdProfile, &targetUser, "", cfg)
	return &dto, nil
}

// UpdateDirectSubAgent lets a parent agent adjust a direct sub-agent's status,
// rates (within parent/system bounds), or sub-agent creation flag.
func UpdateDirectSubAgent(parentAgentUserId int, targetUserId int, req UpdateSubAgentRequest) (*AgentProfileDTO, error) {
	return UpdateDirectSubAgentForActor(parentAgentUserId, 0, targetUserId, req)
}

// UpdateDirectSubAgentForActor adjusts a direct sub-agent enforcing workspace RBAC.
func UpdateDirectSubAgentForActor(callerId int, requestedAgentId int, targetUserId int, req UpdateSubAgentRequest) (*AgentProfileDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermSubAgentsManage)
	if err != nil {
		return nil, err
	}
	parentAgentUserId := actor.TargetAgentUserId
	if parentAgentUserId <= 0 || targetUserId <= 0 || parentAgentUserId == targetUserId {
		return nil, common.NewMessage("Invalid parameters")
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	var targetProfile model.AgentProfile
	var targetUser model.User
	now := common.GetTimestamp()

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var parentProfile model.AgentProfile
		if err := tx.Where("user_id = ?", parentAgentUserId).First(&parentProfile).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentNotAuthorized
			}
			return err
		}
		if parentProfile.Status != model.AgentStatusActive {
			return model.ErrAgentNotAuthorized
		}

		if err := tx.Where("user_id = ? AND parent_agent_id = ?", targetUserId, parentAgentUserId).First(&targetProfile).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentNotAuthorized
			}
			return err
		}
		if err := tx.Where("id = ?", targetUserId).First(&targetUser).Error; err != nil {
			return err
		}

		updates := map[string]any{"updated_at": now}
		if req.Status != nil {
			st := *req.Status
			if st != model.AgentStatusDisabled && st != model.AgentStatusActive && st != model.AgentStatusFrozen {
				return common.NewMessage("Invalid agent status")
			}
			updates["status"] = st
			targetProfile.Status = st
			if st != model.AgentStatusActive {
				if err := model.RevokeUserAgentAssetsTx(tx, targetUserId, false); err != nil {
					return err
				}
			}
		}
		if req.ClearRates {
			cappedJSON, capErr := model.ComputeCappedDefaultChildRatesJSON(&parentProfile, targetProfile.Tier, cfg)
			if capErr != nil {
				return capErr
			}
			updates["commission_rates_json"] = cappedJSON
			targetProfile.CommissionRatesJSON = cappedJSON
		} else if len(req.CommissionRates) > 0 {
			ratesJSON, rateErr := validateChildRatesForParent(&parentProfile, targetProfile.Tier, req.CommissionRates, cfg)
			if rateErr != nil {
				return rateErr
			}
			updates["commission_rates_json"] = ratesJSON
			targetProfile.CommissionRatesJSON = ratesJSON
		}
		if req.CanCreateSubAgent != nil {
			maxSubTier := model.EffectiveAgentMaxSubDepth(&parentProfile, cfg)
			if *req.CanCreateSubAgent && (!parentProfile.CanCreateSubAgent || targetProfile.Tier >= maxSubTier) {
				return model.ErrAgentDepthExceeded
			}
			updates["can_create_sub_agent"] = *req.CanCreateSubAgent
			targetProfile.CanCreateSubAgent = *req.CanCreateSubAgent
		}
		if req.Remark != nil {
			trimmed := strings.TrimSpace(*req.Remark)
			if utf8.RuneCountInString(trimmed) > 255 {
				return common.NewMessage("Remark is too long")
			}
			updates["remark"] = trimmed
			targetProfile.Remark = trimmed
		}
		targetProfile.UpdatedAt = now
		return tx.Model(&model.AgentProfile{}).Where("id = ?", targetProfile.Id).Updates(updates).Error
	})
	if err != nil {
		return nil, err
	}
	dto := buildAgentProfileDTO(&targetProfile, &targetUser, "", cfg)
	return &dto, nil
}

// ListUserAffiliateCommissionsForActor lists workspace commissions enforcing RBAC
// (sales seats only see commissions attributed to their own invite codes).
func ListUserAffiliateCommissionsForActor(callerId int, requestedAgentId int, filter AffiliateCommissionFilter) (*AffiliateCommissionListResult, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermCommissionsRead)
	if err != nil {
		return nil, err
	}
	filter.BeneficiaryUserId = actor.TargetAgentUserId
	if actor.IsSalesScoped() {
		salesCodeIDs, codeErr := listOperatorInviteCodeIDs(actor.TargetAgentUserId, actor.ActorUserId)
		if codeErr != nil {
			return nil, codeErr
		}
		if len(salesCodeIDs) == 0 {
			page, pageSize, _ := normalizeAffiliatePagination(filter.Page, filter.PageSize)
			return &AffiliateCommissionListResult{
				Items:    []AffiliateCommissionDTO{},
				Page:     page,
				PageSize: pageSize,
				Total:    0,
			}, nil
		}
		filter.InviteCodeIDs = salesCodeIDs
	}
	return ListAffiliateCommissions(filter)
}

// ListAffiliateCommissions returns paginated commission ledger rows and totals.
func ListAffiliateCommissions(filter AffiliateCommissionFilter) (*AffiliateCommissionListResult, error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	base := model.DB.Model(&model.AffiliateCommission{})
	if filter.BeneficiaryUserId > 0 {
		base = base.Where("beneficiary_user_id = ?", filter.BeneficiaryUserId)
	}
	if filter.SourceUserId > 0 {
		base = base.Where("source_user_id = ?", filter.SourceUserId)
	}
	if filter.SourceType != "" {
		base = base.Where("source_type = ?", strings.TrimSpace(filter.SourceType))
	}
	if filter.InviteCodeId > 0 {
		base = base.Where("invite_code_id = ?", filter.InviteCodeId)
	}
	if len(filter.InviteCodeIDs) > 0 {
		base = base.Where("invite_code_id IN ?", filter.InviteCodeIDs)
	}
	if filter.Level > 0 {
		base = base.Where("level = ?", filter.Level)
	}
	if filter.Status > 0 {
		base = base.Where("status = ?", filter.Status)
	}
	if filter.StartTimestamp > 0 {
		base = base.Where("created_at >= ?", filter.StartTimestamp)
	}
	if filter.EndTimestamp > 0 {
		base = base.Where("created_at <= ?", filter.EndTimestamp)
	}

	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, err
	}

	var rows []model.AffiliateCommission
	if err := base.Session(&gorm.Session{}).Order("id desc").Limit(pageSize).Offset(offset).Find(&rows).Error; err != nil {
		return nil, err
	}

	var settledAgg, reversedAgg struct{ Total int64 }
	if err := base.Session(&gorm.Session{}).
		Select("COALESCE(SUM(commission_quota), 0) AS total").
		Where("status = ?", model.AffiliateCommissionStatusSettled).
		Scan(&settledAgg).Error; err != nil {
		return nil, err
	}
	if err := base.Session(&gorm.Session{}).
		Select("COALESCE(SUM(commission_quota), 0) AS total").
		Where("status = ?", model.AffiliateCommissionStatusReversed).
		Scan(&reversedAgg).Error; err != nil {
		return nil, err
	}

	userIDs := make([]int, 0, len(rows)*2)
	for _, r := range rows {
		userIDs = append(userIDs, r.BeneficiaryUserId, r.SourceUserId)
	}
	usernames := loadUsernameMap(userIDs)

	items := make([]AffiliateCommissionDTO, 0, len(rows))
	for _, r := range rows {
		items = append(items, AffiliateCommissionDTO{
			Id:                  r.Id,
			EventKey:            r.EventKey,
			BeneficiaryUserId:   r.BeneficiaryUserId,
			BeneficiaryUsername: usernames[r.BeneficiaryUserId],
			SourceUserId:        r.SourceUserId,
			SourceUsername:      usernames[r.SourceUserId],
			SourceType:          r.SourceType,
			SourceRef:           r.SourceRef,
			InviteCodeId:        r.InviteCodeId,
			Level:               r.Level,
			BaseQuota:           r.BaseQuota,
			Rate:                r.Rate,
			CommissionQuota:     r.CommissionQuota,
			Status:              r.Status,
			Remark:              r.Remark,
			CreatedAt:           r.CreatedAt,
			SettledAt:           r.SettledAt,
		})
	}
	return &AffiliateCommissionListResult{
		Items:              items,
		Page:               page,
		PageSize:           pageSize,
		Total:              total,
		TotalSettledQuota:  settledAgg.Total,
		TotalReversedQuota: reversedAgg.Total,
	}, nil
}

// GetAdminAffiliateOverview computes platform-wide agent, dual-mode, payout, & commission KPIs.
func GetAdminAffiliateOverview() (*AdminAffiliateOverviewResponse, error) {
	resp := &AdminAffiliateOverviewResponse{
		AgentsByTier: make(map[int]int64),
		Leaderboard:  []AdminAgentLeaderboardItem{},
	}

	if err := model.DB.Model(&model.AgentProfile{}).Count(&resp.TotalAgents).Error; err != nil {
		return nil, err
	}
	if err := model.DB.Model(&model.AgentProfile{}).Where("status = ?", model.AgentStatusActive).Count(&resp.ActiveAgents).Error; err != nil {
		return nil, err
	}
	if err := model.DB.Model(&model.AgentProfile{}).Where("agent_type = ?", model.AgentTypeEnterprise).Count(&resp.EnterpriseAgents).Error; err != nil {
		return nil, err
	}
	resp.PersonalAgents = max(resp.TotalAgents-resp.EnterpriseAgents, 0)

	type tierCount struct {
		Tier  int
		Count int64
	}
	var tierCounts []tierCount
	if err := model.DB.Model(&model.AgentProfile{}).Select("tier, COUNT(*) AS count").Group("tier").Scan(&tierCounts).Error; err != nil {
		return nil, err
	}
	for _, tc := range tierCounts {
		resp.AgentsByTier[tc.Tier] = tc.Count
	}

	if err := model.DB.Model(&model.User{}).Where("inviter_id > 0").Count(&resp.TotalInvitedUsers).Error; err != nil {
		return nil, err
	}
	if err := model.DB.Model(&model.InviteCode{}).Where("status = ?", model.InviteCodeStatusEnabled).Count(&resp.TotalActiveCodes).Error; err != nil {
		return nil, err
	}

	var settled, reversed, pending struct{ Total int64 }
	if err := model.DB.Model(&model.AffiliateCommission{}).
		Select("COALESCE(SUM(commission_quota), 0) AS total").
		Where("status = ?", model.AffiliateCommissionStatusSettled).
		Scan(&settled).Error; err != nil {
		return nil, err
	}
	if err := model.DB.Model(&model.AffiliateCommission{}).
		Select("COALESCE(SUM(commission_quota), 0) AS total").
		Where("status = ?", model.AffiliateCommissionStatusReversed).
		Scan(&reversed).Error; err != nil {
		return nil, err
	}
	if err := model.DB.Model(&model.User{}).
		Select("COALESCE(SUM(aff_quota), 0) AS total").
		Scan(&pending).Error; err != nil {
		return nil, err
	}
	resp.TotalSettledQuota = settled.Total
	resp.TotalReversedQuota = reversed.Total
	resp.TotalPendingLiability = pending.Total

	if model.DB.Migrator().HasTable(&model.AgentApplication{}) {
		if err := model.DB.Model(&model.AgentApplication{}).
			Where("status = ?", model.AgentApplicationStatusPending).
			Count(&resp.PendingApplications).Error; err != nil {
			return nil, err
		}
	}
	if model.DB.Migrator().HasTable(&model.AffiliatePayout{}) {
		var escrowed struct {
			Cnt   int64
			Total int64
		}
		if err := model.DB.Model(&model.AffiliatePayout{}).
			Select("COUNT(*) AS cnt, COALESCE(SUM(quota_amount), 0) AS total").
			Where("status IN ?", []string{model.AffiliatePayoutStatusPending, model.AffiliatePayoutStatusApproved}).
			Scan(&escrowed).Error; err != nil {
			return nil, err
		}
		var paid struct{ Total int64 }
		if err := model.DB.Model(&model.AffiliatePayout{}).
			Select("COALESCE(SUM(quota_amount), 0) AS total").
			Where("status = ?", model.AffiliatePayoutStatusPaid).
			Scan(&paid).Error; err != nil {
			return nil, err
		}
		resp.PendingPayoutsCount = escrowed.Cnt
		resp.PendingPayoutsQuota = escrowed.Total
		resp.TotalPaidPayoutQuota = paid.Total
	}
	if model.DB.Migrator().HasTable(&model.AgentQuotaAllocation{}) {
		var alloc struct{ Total int64 }
		if err := model.DB.Model(&model.AgentQuotaAllocation{}).
			Select("COALESCE(SUM(quota_amount), 0) AS total").
			Where("status = ?", model.QuotaAllocationStatusCompleted).
			Scan(&alloc).Error; err != nil {
			return nil, err
		}
		resp.TotalAllocatedQuota = alloc.Total
	}

	var topRows []AdminAgentLeaderboardItem
	if err := model.DB.Table("agent_profiles AS ap").
		Joins("JOIN users AS u ON u.id = ap.user_id").
		Select("ap.user_id, u.username, u.display_name, COALESCE(ap.agent_type, 'personal') AS agent_type, COALESCE(ap.company_name, '') AS company_name, ap.tier, ap.status, ap.total_sub_agents, ap.total_team_users, ap.total_commission_quota").
		Order("ap.total_commission_quota desc, ap.total_team_users desc, ap.id asc").
		Limit(10).
		Scan(&topRows).Error; err != nil {
		return nil, err
	}
	if topRows != nil {
		resp.Leaderboard = topRows
	}
	return resp, nil
}

// AdminListAgents lists all configured agents with search & filters.
func AdminListAgents(filter AdminAgentFilter) (*PagedResult[AgentProfileDTO], error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	query := model.DB.Table("agent_profiles AS ap").
		Joins("JOIN users AS u ON u.id = ap.user_id")

	if at := strings.TrimSpace(filter.AgentType); at != "" {
		if at == model.AgentTypePersonal {
			query = query.Where("(ap.agent_type = ? OR ap.agent_type = '')", model.AgentTypePersonal)
		} else {
			query = query.Where("ap.agent_type = ?", at)
		}
	}
	if filter.Tier > 0 {
		query = query.Where("ap.tier = ?", filter.Tier)
	}
	if filter.Status != nil {
		query = query.Where("ap.status = ?", *filter.Status)
	}
	if filter.ParentAgentId != nil {
		query = query.Where("ap.parent_agent_id = ?", *filter.ParentAgentId)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		if id, err := strconv.Atoi(kw); err == nil && id > 0 {
			query = query.Where("(u.id = ? OR u.username LIKE ? OR u.display_name LIKE ? OR ap.remark LIKE ? OR ap.company_name LIKE ? OR ap.brand_name LIKE ?)",
				id, pattern, pattern, pattern, pattern, pattern)
		} else {
			query = query.Where("(u.username LIKE ? OR u.display_name LIKE ? OR ap.remark LIKE ? OR ap.company_name LIKE ? OR ap.brand_name LIKE ?)",
				pattern, pattern, pattern, pattern, pattern)
		}
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}

	type agentJoinRow struct {
		model.AgentProfile
		Username    string `gorm:"column:username"`
		DisplayName string `gorm:"column:display_name"`
		UserStatus  int    `gorm:"column:user_status"`
	}
	var rows []agentJoinRow
	if err := query.Select("ap.*, u.username AS username, u.display_name AS display_name, u.status AS user_status").
		Order("ap.tier asc, ap.total_commission_quota desc, ap.id desc").
		Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	parentIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		if r.ParentAgentId > 0 {
			parentIDs = append(parentIDs, r.ParentAgentId)
		}
	}
	parentNames := loadUsernameMap(parentIDs)

	cfg := operation_setting.SnapshotAffiliateSetting()
	items := make([]AgentProfileDTO, 0, len(rows))
	for i := range rows {
		r := &rows[i]
		u := &model.User{Id: r.UserId, Username: r.Username, DisplayName: r.DisplayName, Status: r.UserStatus}
		items = append(items, buildAgentProfileDTO(&r.AgentProfile, u, parentNames[r.ParentAgentId], cfg))
	}
	return &PagedResult[AgentProfileDTO]{
		Items:    items,
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// AdminCreateAgent authorizes an existing user as a Personal or Enterprise agent.
func AdminCreateAgent(req AdminCreateAgentRequest) (*AgentProfileDTO, error) {
	if req.UserId <= 0 {
		return nil, common.NewMessage("Invalid parameters")
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxDepth := cfg.EffectiveMaxDepth()

	agentType := strings.TrimSpace(req.AgentType)
	if agentType == "" {
		agentType = model.AgentTypePersonal
	}
	if !model.IsValidAgentType(agentType) {
		return nil, common.NewMessage("Agent type must be personal or enterprise")
	}

	status := model.AgentStatusActive
	if req.Status != nil {
		status = *req.Status
	}
	if status != model.AgentStatusDisabled && status != model.AgentStatusActive && status != model.AgentStatusFrozen {
		return nil, common.NewMessage("Invalid agent status")
	}
	maxSubDepth := -1
	if req.MaxSubAgentDepth != nil {
		maxSubDepth = *req.MaxSubAgentDepth
		if maxSubDepth < -1 || maxSubDepth > operation_setting.AffiliateMaxAgentDepthLimit {
			return nil, common.NewMessage("Invalid max sub-agent depth")
		}
	}
	if req.MaxInviteCodes < 0 || req.MaxInviteCodes > operation_setting.AffiliateEnterpriseMaxCodesLimit {
		return nil, common.NewMessage("Invalid max invite codes override")
	}
	if req.MaxTeamSeats < 0 || req.MaxTeamSeats > operation_setting.AffiliateEnterpriseMaxSeatsLimit {
		return nil, common.NewMessage("Invalid max team seats override")
	}
	if req.AllocationSingleCap < 0 || req.AllocationSingleCap > int64(common.MaxWalletQuota) ||
		req.AllocationDailyCap < 0 || req.AllocationDailyCap > int64(common.MaxWalletQuota) {
		return nil, common.NewMessage("Invalid allocation cap")
	}
	remark := strings.TrimSpace(req.Remark)
	if utf8.RuneCountInString(remark) > 255 {
		return nil, common.NewMessage("Remark is too long")
	}
	brandLogoURL, err := ValidateBrandLogoURL(req.BrandLogoURL)
	if err != nil {
		return nil, err
	}
	invoiceType := strings.TrimSpace(req.DefaultInvoiceType)
	if invoiceType == "" {
		invoiceType = model.AffiliateInvoiceTypeNone
	}
	if !model.IsValidInvoiceType(invoiceType) {
		return nil, common.NewMessage("Invalid invoice type")
	}
	ratesJSON, err := marshalValidatedRates(req.CommissionRates, maxDepth)
	if err != nil {
		return nil, err
	}

	var profile model.AgentProfile
	var targetUser model.User
	now := common.GetTimestamp()

	err = model.WithAgentReparentTx(func(tx *gorm.DB) error {
		if err := model.GuardNewGroupBindings(tx, model.AddedGroups([]string{"default"}, []string{strings.TrimSpace(req.DefaultInviteeGroup)})); err != nil {
			return err
		}
		if err := tx.Where("id = ?", req.UserId).First(&targetUser).Error; err != nil {
			return err
		}
		var existingCount int64
		if err := tx.Model(&model.AgentProfile{}).Where("user_id = ?", req.UserId).Count(&existingCount).Error; err != nil {
			return err
		}
		if existingCount > 0 {
			return common.NewMessage("This user is already configured as an agent")
		}

		parentAgentID := req.ParentAgentId
		tier := req.Tier
		if parentAgentID > 0 {
			if parentAgentID == req.UserId {
				return model.ErrAgentCycleDetected
			}
			var parentAgent model.AgentProfile
			if err := tx.Where("user_id = ?", parentAgentID).First(&parentAgent).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.NewMessage("Parent agent does not exist")
				}
				return err
			}
			if tier <= 0 {
				tier = parentAgent.Tier + 1
			}
			if tier > maxDepth {
				return model.ErrAgentDepthExceeded
			}
			// Rebind user's inviter to parentAgentID if not already attached there (enforces cycle prevention).
			if targetUser.InviterId != parentAgentID {
				if err := model.RebuildSubtreeRelationsTx(tx, req.UserId, parentAgentID); err != nil {
					return err
				}
			}
		} else {
			if tier <= 0 {
				tier = 1
			}
			if tier > maxDepth {
				return model.ErrAgentDepthExceeded
			}
		}

		var existingTeam int64
		if err := tx.Model(&model.AgentRelation{}).Where("ancestor_id = ?", req.UserId).Count(&existingTeam).Error; err != nil {
			return err
		}
		var existingSubAgents int64
		if err := tx.Model(&model.AgentProfile{}).Where("parent_agent_id = ?", req.UserId).Count(&existingSubAgents).Error; err != nil {
			return err
		}

		canAlloc := agentType == model.AgentTypeEnterprise && cfg.EnterpriseQuotaAllocationEnable
		if req.CanAllocateQuota != nil {
			canAlloc = *req.CanAllocateQuota && agentType == model.AgentTypeEnterprise
		}

		profile = model.AgentProfile{
			UserId:                req.UserId,
			AgentType:             agentType,
			Status:                status,
			Tier:                  tier,
			ParentAgentId:         parentAgentID,
			MaxSubAgentDepth:      maxSubDepth,
			CanCreateSubAgent:     req.CanCreateSubAgent,
			CommissionRatesJSON:   ratesJSON,
			DefaultInviteeGroup:   strings.TrimSpace(req.DefaultInviteeGroup),
			TotalSubAgents:        int(existingSubAgents),
			TotalTeamUsers:        int(existingTeam),
			Remark:                remark,
			CompanyName:           truncateUTF8(strings.TrimSpace(req.CompanyName), 128),
			TaxId:                 truncateUTF8(strings.TrimSpace(req.TaxId), 64),
			ContactName:           truncateUTF8(strings.TrimSpace(req.ContactName), 64),
			ContactPhone:          truncateUTF8(strings.TrimSpace(req.ContactPhone), 32),
			ContactEmail:          truncateUTF8(strings.TrimSpace(req.ContactEmail), 128),
			ContractCode:          truncateUTF8(strings.TrimSpace(req.ContractCode), 64),
			ContractExpiresAt:     req.ContractExpiresAt,
			BrandName:             truncateUTF8(strings.TrimSpace(req.BrandName), 100),
			BrandLogoURL:          brandLogoURL,
			BrandWelcomeText:      sanitizeSingleLineText(req.BrandWelcomeText, 255),
			BrandSupportContact:   sanitizeSingleLineText(req.BrandSupportContact, 128),
			SettlementBankName:    truncateUTF8(strings.TrimSpace(req.SettlementBankName), 128),
			SettlementBankBranch:  truncateUTF8(strings.TrimSpace(req.SettlementBankBranch), 128),
			SettlementBankAccount: truncateUTF8(strings.TrimSpace(req.SettlementBankAccount), 128),
			SettlementAccountName: truncateUTF8(strings.TrimSpace(req.SettlementAccountName), 128),
			DefaultInvoiceType:    invoiceType,
			MaxInviteCodes:        req.MaxInviteCodes,
			MaxTeamSeats:          req.MaxTeamSeats,
			CanAllocateQuota:      canAlloc,
			AllocationSingleCap:   req.AllocationSingleCap,
			AllocationDailyCap:    req.AllocationDailyCap,
			CreatedAt:             now,
			UpdatedAt:             now,
		}
		if profile.Tier >= model.EffectiveAgentMaxSubDepth(&profile, cfg) {
			profile.CanCreateSubAgent = false
		}
		if err := tx.Create(&profile).Error; err != nil {
			return err
		}
		if parentAgentID > 0 {
			if err := tx.Model(&model.AgentProfile{}).
				Where("user_id = ?", parentAgentID).
				Updates(map[string]any{
					"total_sub_agents": gorm.Expr("total_sub_agents + ?", 1),
					"updated_at":       now,
				}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	dto := buildAgentProfileDTO(&profile, &targetUser, "", cfg)
	return &dto, nil
}

// AdminUpdateAgent updates an existing agent profile, including atomic re-parenting
// and Personal <-> Enterprise transitions.
func AdminUpdateAgent(userId int, req AdminUpdateAgentRequest) (*AgentProfileDTO, error) {
	if userId <= 0 {
		return nil, model.ErrAgentProfileNotFound
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxDepth := cfg.EffectiveMaxDepth()
	var profile model.AgentProfile
	var targetUser model.User
	now := common.GetTimestamp()

	err := model.WithAgentReparentTx(func(tx *gorm.DB) error {
		if req.DefaultInviteeGroup != nil {
			if err := model.LockGroupBindings(tx); err != nil {
				return err
			}
		}
		if err := tx.Where("user_id = ?", userId).First(&profile).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentProfileNotFound
			}
			return err
		}
		if err := tx.Unscoped().Where("id = ?", userId).First(&targetUser).Error; err != nil {
			return err
		}

		if req.ParentAgentId != nil && *req.ParentAgentId != profile.ParentAgentId {
			newParentID := *req.ParentAgentId
			if newParentID > 0 {
				var parentProfile model.AgentProfile
				if err := tx.Where("user_id = ?", newParentID).First(&parentProfile).Error; err != nil {
					if errors.Is(err, gorm.ErrRecordNotFound) {
						return common.NewMessage("Parent agent does not exist")
					}
					return err
				}
				if parentProfile.Tier+1 > maxDepth {
					return model.ErrAgentDepthExceeded
				}
			}
			if err := model.RebuildSubtreeRelationsTx(tx, userId, newParentID); err != nil {
				return err
			}
			// Reload profile after subtree rebuild updated parent_agent_id, tier & can_create_sub_agent.
			if err := tx.Where("user_id = ?", userId).First(&profile).Error; err != nil {
				return err
			}
		}

		updates := map[string]any{"updated_at": now}
		prevType := profile.EffectiveAgentType()
		if req.AgentType != nil {
			at := strings.TrimSpace(*req.AgentType)
			if !model.IsValidAgentType(at) {
				return common.NewMessage("Agent type must be personal or enterprise")
			}
			updates["agent_type"] = at
			profile.AgentType = at
			if prevType == model.AgentTypeEnterprise && at == model.AgentTypePersonal {
				// Cleanly disable delegated enterprise seats, webhook, and allocation on downgrade.
				updates["can_allocate_quota"] = false
				updates["webhook_enabled"] = false
				profile.CanAllocateQuota = false
				profile.WebhookEnabled = false
				if tx.Migrator().HasTable(&model.AgentMember{}) {
					if err := tx.Model(&model.AgentMember{}).
						Where("agent_user_id = ? AND status = ?", userId, model.AgentMemberStatusActive).
						Updates(map[string]any{"status": model.AgentMemberStatusDisabled, "updated_at": now}).Error; err != nil {
						return err
					}
				}
			}
		}
		if req.Tier != nil {
			if *req.Tier < 1 || *req.Tier > maxDepth {
				return model.ErrAgentDepthExceeded
			}
			updates["tier"] = *req.Tier
			profile.Tier = *req.Tier
		}
		if req.Status != nil {
			st := *req.Status
			if st != model.AgentStatusDisabled && st != model.AgentStatusActive && st != model.AgentStatusFrozen {
				return common.NewMessage("Invalid agent status")
			}
			updates["status"] = st
			profile.Status = st
			if st != model.AgentStatusActive {
				if err := model.RevokeUserAgentAssetsTx(tx, userId, false); err != nil {
					return err
				}
			}
		}
		if req.MaxSubAgentDepth != nil {
			if *req.MaxSubAgentDepth < -1 || *req.MaxSubAgentDepth > operation_setting.AffiliateMaxAgentDepthLimit {
				return common.NewMessage("Invalid max sub-agent depth")
			}
			updates["max_sub_agent_depth"] = *req.MaxSubAgentDepth
			profile.MaxSubAgentDepth = *req.MaxSubAgentDepth
		}
		if req.CanCreateSubAgent != nil {
			updates["can_create_sub_agent"] = *req.CanCreateSubAgent
			profile.CanCreateSubAgent = *req.CanCreateSubAgent
		}
		if profile.Tier >= model.EffectiveAgentMaxSubDepth(&profile, cfg) && profile.CanCreateSubAgent {
			updates["can_create_sub_agent"] = false
			profile.CanCreateSubAgent = false
		}
		if req.ClearRates {
			updates["commission_rates_json"] = ""
			profile.CommissionRatesJSON = ""
		} else if len(req.CommissionRates) > 0 {
			ratesJSON, rateErr := marshalValidatedRates(req.CommissionRates, maxDepth)
			if rateErr != nil {
				return rateErr
			}
			updates["commission_rates_json"] = ratesJSON
			profile.CommissionRatesJSON = ratesJSON
		}
		if req.DefaultInviteeGroup != nil {
			trimmed := strings.TrimSpace(*req.DefaultInviteeGroup)
			if err := model.ValidateNewGroupBindings(tx, model.AddedGroups([]string{"default", profile.DefaultInviteeGroup}, []string{trimmed})); err != nil {
				return err
			}
			updates["default_invitee_group"] = trimmed
			profile.DefaultInviteeGroup = trimmed
		}
		if req.Remark != nil {
			trimmed := strings.TrimSpace(*req.Remark)
			if utf8.RuneCountInString(trimmed) > 255 {
				return common.NewMessage("Remark is too long")
			}
			updates["remark"] = trimmed
			profile.Remark = trimmed
		}
		if req.CompanyName != nil {
			v := truncateUTF8(strings.TrimSpace(*req.CompanyName), 128)
			updates["company_name"] = v
			profile.CompanyName = v
		}
		if req.TaxId != nil {
			v := truncateUTF8(strings.TrimSpace(*req.TaxId), 64)
			updates["tax_id"] = v
			profile.TaxId = v
		}
		if req.ContactName != nil {
			v := truncateUTF8(strings.TrimSpace(*req.ContactName), 64)
			updates["contact_name"] = v
			profile.ContactName = v
		}
		if req.ContactPhone != nil {
			v := truncateUTF8(strings.TrimSpace(*req.ContactPhone), 32)
			updates["contact_phone"] = v
			profile.ContactPhone = v
		}
		if req.ContactEmail != nil {
			v := truncateUTF8(strings.TrimSpace(*req.ContactEmail), 128)
			updates["contact_email"] = v
			profile.ContactEmail = v
		}
		if req.ContractCode != nil {
			v := truncateUTF8(strings.TrimSpace(*req.ContractCode), 64)
			updates["contract_code"] = v
			profile.ContractCode = v
		}
		if req.ContractExpiresAt != nil {
			updates["contract_expires_at"] = *req.ContractExpiresAt
			profile.ContractExpiresAt = *req.ContractExpiresAt
		}
		if req.BrandName != nil {
			v := truncateUTF8(strings.TrimSpace(*req.BrandName), 100)
			updates["brand_name"] = v
			profile.BrandName = v
		}
		if req.BrandLogoURL != nil {
			v, urlErr := ValidateBrandLogoURL(*req.BrandLogoURL)
			if urlErr != nil {
				return urlErr
			}
			updates["brand_logo_url"] = v
			profile.BrandLogoURL = v
		}
		if req.BrandWelcomeText != nil {
			v := sanitizeSingleLineText(*req.BrandWelcomeText, 255)
			updates["brand_welcome_text"] = v
			profile.BrandWelcomeText = v
		}
		if req.BrandSupportContact != nil {
			v := sanitizeSingleLineText(*req.BrandSupportContact, 128)
			updates["brand_support_contact"] = v
			profile.BrandSupportContact = v
		}
		if req.SettlementBankName != nil {
			v := truncateUTF8(strings.TrimSpace(*req.SettlementBankName), 128)
			updates["settlement_bank_name"] = v
			profile.SettlementBankName = v
		}
		if req.SettlementBankBranch != nil {
			v := truncateUTF8(strings.TrimSpace(*req.SettlementBankBranch), 128)
			updates["settlement_bank_branch"] = v
			profile.SettlementBankBranch = v
		}
		if req.SettlementBankAccount != nil {
			v := truncateUTF8(strings.TrimSpace(*req.SettlementBankAccount), 128)
			updates["settlement_bank_account"] = v
			profile.SettlementBankAccount = v
		}
		if req.SettlementAccountName != nil {
			v := truncateUTF8(strings.TrimSpace(*req.SettlementAccountName), 128)
			updates["settlement_account_name"] = v
			profile.SettlementAccountName = v
		}
		if req.DefaultInvoiceType != nil {
			v := strings.TrimSpace(*req.DefaultInvoiceType)
			if v == "" {
				v = model.AffiliateInvoiceTypeNone
			}
			if !model.IsValidInvoiceType(v) {
				return common.NewMessage("Invalid invoice type")
			}
			updates["default_invoice_type"] = v
			profile.DefaultInvoiceType = v
		}
		if req.MaxInviteCodes != nil {
			if *req.MaxInviteCodes < 0 || *req.MaxInviteCodes > operation_setting.AffiliateEnterpriseMaxCodesLimit {
				return common.NewMessage("Invalid max invite codes override")
			}
			updates["max_invite_codes"] = *req.MaxInviteCodes
			profile.MaxInviteCodes = *req.MaxInviteCodes
		}
		if req.MaxTeamSeats != nil {
			if *req.MaxTeamSeats < 0 || *req.MaxTeamSeats > operation_setting.AffiliateEnterpriseMaxSeatsLimit {
				return common.NewMessage("Invalid max team seats override")
			}
			updates["max_team_seats"] = *req.MaxTeamSeats
			profile.MaxTeamSeats = *req.MaxTeamSeats
		}
		if req.CanAllocateQuota != nil {
			val := *req.CanAllocateQuota && profile.EffectiveAgentType() == model.AgentTypeEnterprise
			updates["can_allocate_quota"] = val
			profile.CanAllocateQuota = val
		}
		if req.AllocationSingleCap != nil {
			if *req.AllocationSingleCap < 0 || *req.AllocationSingleCap > int64(common.MaxWalletQuota) {
				return common.NewMessage("Invalid allocation single cap")
			}
			updates["allocation_single_cap"] = *req.AllocationSingleCap
			profile.AllocationSingleCap = *req.AllocationSingleCap
		}
		if req.AllocationDailyCap != nil {
			if *req.AllocationDailyCap < 0 || *req.AllocationDailyCap > int64(common.MaxWalletQuota) {
				return common.NewMessage("Invalid allocation daily cap")
			}
			updates["allocation_daily_cap"] = *req.AllocationDailyCap
			profile.AllocationDailyCap = *req.AllocationDailyCap
		}

		profile.UpdatedAt = now
		return tx.Model(&model.AgentProfile{}).Where("id = ?", profile.Id).Updates(updates).Error
	})
	if err != nil {
		return nil, err
	}
	dto := buildAgentProfileDTO(&profile, &targetUser, "", cfg)
	return &dto, nil
}

// AdminGetUserLineage returns a user's full ancestor chain, direct children, and team counts.
func AdminGetUserLineage(userId int) (*AdminUserLineageResponse, error) {
	if userId <= 0 {
		return nil, common.NewMessage("Invalid parameters")
	}
	var user model.User
	if err := model.DB.Unscoped().Where("id = ?", userId).First(&user).Error; err != nil {
		return nil, err
	}
	selfProfile, err := model.GetAgentProfileByUserId(userId)
	if err != nil {
		return nil, err
	}

	var ancRels []model.AgentRelation
	if err := model.DB.Where("descendant_id = ?", userId).Order("depth asc").Find(&ancRels).Error; err != nil {
		return nil, err
	}
	ancIDs := make([]int, 0, len(ancRels))
	for _, r := range ancRels {
		ancIDs = append(ancIDs, r.AncestorId)
	}

	ancUsers := make(map[int]model.User, len(ancIDs))
	ancProfiles := make(map[int]model.AgentProfile, len(ancIDs))
	if len(ancIDs) > 0 {
		var uList []model.User
		if err := model.DB.Unscoped().
			Select("id", "username", "display_name", "status", "aff_count").
			Where("id IN ?", ancIDs).Find(&uList).Error; err != nil {
			return nil, err
		}
		for _, u := range uList {
			ancUsers[u.Id] = u
		}
		var pList []model.AgentProfile
		if err := model.DB.Where("user_id IN ?", ancIDs).Find(&pList).Error; err != nil {
			return nil, err
		}
		for _, p := range pList {
			ancProfiles[p.UserId] = p
		}
	}

	ancestors := make([]UserLineageNodeDTO, 0, len(ancRels))
	for _, r := range ancRels {
		u := ancUsers[r.AncestorId]
		p, hasP := ancProfiles[r.AncestorId]
		ancestors = append(ancestors, UserLineageNodeDTO{
			UserId:        r.AncestorId,
			Username:      u.Username,
			DisplayName:   u.DisplayName,
			Status:        u.Status,
			Depth:         r.Depth,
			IsAgent:       hasP && p.Status == model.AgentStatusActive,
			AgentType:     p.AgentType,
			CompanyName:   p.CompanyName,
			AgentTier:     p.Tier,
			AgentStatus:   p.Status,
			AffCount:      u.AffCount,
			TeamUserCount: p.TotalTeamUsers,
		})
	}

	childrenPage, err := GetAffiliateTeamTree(userId, userId, 1, maxAffiliatePageSize)
	if err != nil {
		return nil, err
	}

	type depthCount struct {
		Depth int
		Count int64
	}
	var rawCounts []depthCount
	if err := model.DB.Model(&model.AgentRelation{}).
		Select("depth, COUNT(*) AS count").
		Where("ancestor_id = ?", userId).
		Group("depth").
		Scan(&rawCounts).Error; err != nil {
		return nil, err
	}
	levelCounts := make(map[int]int64, len(rawCounts))
	for _, rc := range rawCounts {
		levelCounts[rc.Depth] = rc.Count
	}

	selfNode := UserLineageNodeDTO{
		UserId:      user.Id,
		Username:    user.Username,
		DisplayName: user.DisplayName,
		Status:      user.Status,
		Depth:       0,
		AffCount:    user.AffCount,
	}
	if selfProfile != nil {
		selfNode.IsAgent = selfProfile.Status == model.AgentStatusActive
		selfNode.AgentType = selfProfile.EffectiveAgentType()
		selfNode.CompanyName = selfProfile.CompanyName
		selfNode.AgentTier = selfProfile.Tier
		selfNode.AgentStatus = selfProfile.Status
		selfNode.TeamUserCount = selfProfile.TotalTeamUsers
	}

	return &AdminUserLineageResponse{
		User:           selfNode,
		Ancestors:      ancestors,
		DirectChildren: childrenPage.Items,
		LevelCounts:    levelCounts,
	}, nil
}

// AdminRebindUserInviter atomically re-parents userId to newInviterId (0 = clear inviter).
func AdminRebindUserInviter(userId int, newInviterId int) error {
	return model.WithAgentReparentTx(func(tx *gorm.DB) error {
		return model.RebuildSubtreeRelationsTx(tx, userId, newInviterId)
	})
}

// AdminListInviteCodes returns platform-wide invite codes for auditing.
func AdminListInviteCodes(filter AdminInviteCodeFilter) (*PagedResult[InviteCodeDTO], error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	query := model.DB.Table("invite_codes AS ic").
		Joins("LEFT JOIN users AS u ON u.id = ic.owner_user_id")

	if filter.OwnerUserId > 0 {
		query = query.Where("ic.owner_user_id = ?", filter.OwnerUserId)
	}
	if filter.CodeType != "" {
		query = query.Where("ic.code_type = ?", strings.TrimSpace(filter.CodeType))
	}
	if filter.Status != nil {
		query = query.Where("ic.status = ?", *filter.Status)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		query = query.Where("(ic.code LIKE ? OR ic.label LIKE ? OR u.username LIKE ?)", pattern, pattern, pattern)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}

	type codeJoinRow struct {
		model.InviteCode
		OwnerUsername    string `gorm:"column:owner_username"`
		OwnerDisplayName string `gorm:"column:owner_display_name"`
	}
	var rows []codeJoinRow
	if err := query.Select("ic.*, COALESCE(u.username, '') AS owner_username, COALESCE(u.display_name, '') AS owner_display_name").
		Order("ic.id desc").Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	opIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		if r.OperatorUserId > 0 {
			opIDs = append(opIDs, r.OperatorUserId)
		}
	}
	opNames := loadUsernameMap(opIDs)

	cfg := operation_setting.SnapshotAffiliateSetting()
	items := make([]InviteCodeDTO, 0, len(rows))
	for i := range rows {
		r := &rows[i]
		owner := &model.User{Id: r.OwnerUserId, Username: r.OwnerUsername, DisplayName: r.OwnerDisplayName}
		dto := buildInviteCodeDTO(&r.InviteCode, owner, cfg)
		if r.OperatorUserId > 0 {
			dto.OperatorUsername = opNames[r.OperatorUserId]
		}
		items = append(items, dto)
	}
	return &PagedResult[InviteCodeDTO]{
		Items:    items,
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// AdminRevokeInviteCode revokes any invite code platform-wide.
func AdminRevokeInviteCode(codeId int) error {
	if codeId <= 0 {
		return model.ErrInviteCodeNotFound
	}
	res := model.DB.Model(&model.InviteCode{}).
		Where("id = ?", codeId).
		Updates(map[string]any{
			"status":     model.InviteCodeStatusRevoked,
			"updated_at": common.GetTimestamp(),
		})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return model.ErrInviteCodeNotFound
	}
	return nil
}

// AdminReverseCommission reverses a commission record atomically and syncs cache/logs.
func AdminReverseCommission(commissionId int, reason string, deductWalletOnShortfall bool) (*model.CommissionReversalResult, error) {
	var result *model.CommissionReversalResult
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var revErr error
		result, revErr = model.ReverseAffiliateCommissionTx(tx, commissionId, reason, deductWalletOnShortfall)
		return revErr
	})
	if err != nil {
		return nil, err
	}
	if result != nil {
		if result.DeductedWalletQuota > 0 {
			model.SyncDebitUserQuotaCache(result.BeneficiaryUserId, int(result.DeductedWalletQuota), common.LogText("affiliate commission reversal"))
		}
		if model.LOG_DB != nil {
			model.RecordLog(result.BeneficiaryUserId, model.LogTypeSystem, common.NewMessage("Affiliate commission {{quota}} reversed", map[string]any{
				"quota": logger.FormatQuota(int(result.CommissionQuota)),
			}))
		}
	}
	return result, nil
}

func validateChildRatesForParent(parent *model.AgentProfile, childTier int, childRates map[int]float64, cfg operation_setting.AffiliateSetting) (string, error) {
	return model.ValidateAndCapChildRatesForParent(parent, childTier, childRates, cfg)
}

func marshalValidatedRates(rates map[int]float64, maxDepth int) (string, error) {
	if len(rates) == 0 {
		return "", nil
	}
	raw := make(map[string]float64, len(rates))
	for level, rate := range rates {
		raw[strconv.Itoa(level)] = rate
	}
	encoded, err := common.Marshal(raw)
	if err != nil {
		return "", err
	}
	normalized, _, err := operation_setting.NormalizeCommissionRatesJSON(string(encoded), maxDepth)
	return normalized, err
}

func buildAgentProfileDTO(profile *model.AgentProfile, user *model.User, parentName string, cfg operation_setting.AffiliateSetting) AgentProfileDTO {
	rates, _ := operation_setting.ParseCommissionRatesJSON(profile.CommissionRatesJSON, cfg.EffectiveMaxDepth())
	if rates == nil {
		rates = map[int]float64{}
	}
	dto := AgentProfileDTO{
		Id:                           profile.Id,
		UserId:                       profile.UserId,
		AgentType:                    profile.EffectiveAgentType(),
		Status:                       profile.Status,
		Tier:                         profile.Tier,
		ParentAgentId:                profile.ParentAgentId,
		ParentAgentName:              parentName,
		MaxSubAgentDepth:             profile.MaxSubAgentDepth,
		EffectiveMaxSubTier:          model.EffectiveAgentMaxSubDepth(profile, cfg),
		CanCreateSubAgent:            profile.CanCreateSubAgent,
		CommissionRates:              rates,
		CommissionRatesJSON:          profile.CommissionRatesJSON,
		DefaultInviteeGroup:          profile.DefaultInviteeGroup,
		TotalSubAgents:               profile.TotalSubAgents,
		TotalTeamUsers:               profile.TotalTeamUsers,
		TotalCommissionQuota:         profile.TotalCommissionQuota,
		Remark:                       profile.Remark,
		CompanyName:                  profile.CompanyName,
		TaxId:                        profile.TaxId,
		ContactName:                  profile.ContactName,
		ContactPhone:                 profile.ContactPhone,
		ContactEmail:                 profile.ContactEmail,
		ContractCode:                 profile.ContractCode,
		ContractExpiresAt:            profile.ContractExpiresAt,
		BrandName:                    profile.BrandName,
		BrandLogoURL:                 profile.BrandLogoURL,
		BrandWelcomeText:             profile.BrandWelcomeText,
		BrandSupportContact:          profile.BrandSupportContact,
		SettlementBankName:           profile.SettlementBankName,
		SettlementBankBranch:         profile.SettlementBankBranch,
		SettlementBankAccount:        profile.SettlementBankAccount,
		SettlementAccountName:        profile.SettlementAccountName,
		DefaultInvoiceType:           profile.DefaultInvoiceType,
		MaxInviteCodes:               profile.MaxInviteCodes,
		EffectiveMaxCodes:            model.EffectiveAgentMaxInviteCodes(profile, cfg),
		MaxTeamSeats:                 profile.MaxTeamSeats,
		EffectiveMaxSeats:            model.EffectiveAgentMaxTeamSeats(profile, cfg),
		CanAllocateQuota:             profile.CanAllocateQuota,
		AllocationSingleCap:          profile.AllocationSingleCap,
		EffectiveAllocationSingleCap: model.EffectiveAgentAllocationSingleCap(profile, cfg),
		AllocationDailyCap:           profile.AllocationDailyCap,
		EffectiveAllocationDailyCap:  model.EffectiveAgentAllocationDailyCap(profile, cfg),
		WebhookEnabled:               profile.WebhookEnabled,
		WebhookURL:                   profile.WebhookURL,
		WebhookSecretConfigured:      strings.TrimSpace(profile.WebhookSecret) != "",
		WebhookEvents:                ParseWebhookEventsJSON(profile.WebhookEventsJSON),
		WebhookLastStatus:            profile.WebhookLastStatus,
		WebhookLastError:             profile.WebhookLastError,
		WebhookLastSentAt:            profile.WebhookLastSentAt,
		CreatedAt:                    profile.CreatedAt,
		UpdatedAt:                    profile.UpdatedAt,
	}
	if user != nil {
		dto.Username = user.Username
		dto.DisplayName = user.DisplayName
		dto.UserStatus = user.Status
	}
	return dto
}

func buildInviteCodeDTO(code *model.InviteCode, owner *model.User, cfg operation_setting.AffiliateSetting) InviteCodeDTO {
	rates, _ := operation_setting.ParseCommissionRatesJSON(code.GrantCommissionRatesJSON, cfg.EffectiveMaxDepth())
	if rates == nil {
		rates = map[int]float64{}
	}
	dto := InviteCodeDTO{
		Id:                     code.Id,
		Code:                   code.Code,
		OwnerUserId:            code.OwnerUserId,
		OperatorUserId:         code.OperatorUserId,
		CodeType:               code.CodeType,
		Label:                  code.Label,
		Status:                 code.Status,
		MaxUses:                code.MaxUses,
		UsedCount:              code.UsedCount,
		ExpiresAt:              code.ExpiresAt,
		GrantAgentTier:         code.GrantAgentTier,
		GrantCommissionRates:   rates,
		GrantCanCreateSubAgent: code.GrantCanCreateSubAgent,
		InviteeGroup:           code.InviteeGroup,
		ExtraInviteeQuota:      code.ExtraInviteeQuota,
		CreatedAt:              code.CreatedAt,
		UpdatedAt:              code.UpdatedAt,
	}
	if owner != nil {
		dto.OwnerUsername = owner.Username
		dto.OwnerDisplayName = owner.DisplayName
	}
	return dto
}

func normalizeAffiliatePagination(page int, pageSize int) (int, int, int) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultAffiliatePageSize
	}
	if pageSize > maxAffiliatePageSize {
		pageSize = maxAffiliatePageSize
	}
	return page, pageSize, (page - 1) * pageSize
}

func loadUsernameMap(userIDs []int) map[int]string {
	result := make(map[int]string)
	if len(userIDs) == 0 {
		return result
	}
	unique := slices.Clone(userIDs)
	slices.Sort(unique)
	unique = slices.Compact(unique)
	var users []model.User
	if err := model.DB.Unscoped().Select("id", "username").Where("id IN ?", unique).Find(&users).Error; err != nil {
		return result
	}
	for _, u := range users {
		result[u.Id] = u.Username
	}
	return result
}

func loadCommissionContributionMap(beneficiaryUserId int, sourceUserIDs []int) map[int]int64 {
	result := make(map[int]int64)
	if beneficiaryUserId <= 0 || len(sourceUserIDs) == 0 {
		return result
	}
	type aggRow struct {
		SourceUserId int
		Total        int64
	}
	var rows []aggRow
	if err := model.DB.Model(&model.AffiliateCommission{}).
		Select("source_user_id, COALESCE(SUM(commission_quota), 0) AS total").
		Where("beneficiary_user_id = ? AND source_user_id IN ? AND status = ?", beneficiaryUserId, sourceUserIDs, model.AffiliateCommissionStatusSettled).
		Group("source_user_id").
		Scan(&rows).Error; err != nil {
		return result
	}
	for _, r := range rows {
		result[r.SourceUserId] = r.Total
	}
	return result
}

func loadDirectChildCountMap(parentIDs []int) map[int]int64 {
	result := make(map[int]int64)
	if len(parentIDs) == 0 {
		return result
	}
	type aggRow struct {
		AncestorId int
		Count      int64
	}
	var rows []aggRow
	if err := model.DB.Model(&model.AgentRelation{}).
		Select("ancestor_id, COUNT(*) AS count").
		Where("ancestor_id IN ? AND depth = 1", parentIDs).
		Group("ancestor_id").
		Scan(&rows).Error; err != nil {
		return result
	}
	for _, r := range rows {
		result[r.AncestorId] = r.Count
	}
	return result
}

func maskEmail(email string) string {
	email = strings.TrimSpace(email)
	if email == "" {
		return ""
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || domain == "" {
		return ""
	}
	runes := []rune(local)
	if len(runes) <= 1 {
		return "*@" + domain
	}
	if len(runes) == 2 {
		return string(runes[0]) + "*@" + domain
	}
	return string(runes[0]) + "***" + string(runes[len(runes)-1]) + "@" + domain
}

func maskUsername(username string) string {
	runes := []rune(strings.TrimSpace(username))
	if len(runes) == 0 {
		return "Member"
	}
	if len(runes) <= 2 {
		return string(runes[0]) + "*"
	}
	return string(runes[0]) + "***" + string(runes[len(runes)-1])
}
