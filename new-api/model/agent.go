package model

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Agent profile statuses.
const (
	AgentStatusDisabled = 0
	AgentStatusActive   = 1
	AgentStatusFrozen   = 2
)

// Agent business types supporting seamless Personal and Enterprise coexistence.
const (
	AgentTypePersonal   = "personal"
	AgentTypeEnterprise = "enterprise"
)

// IsValidAgentType reports whether agentType is "personal" or "enterprise".
func IsValidAgentType(agentType string) bool {
	switch strings.TrimSpace(agentType) {
	case AgentTypePersonal, AgentTypeEnterprise:
		return true
	default:
		return false
	}
}

// Invite code types.
const (
	InviteCodeTypeUser     = "user_invite"
	InviteCodeTypeSubAgent = "sub_agent_invite"
)

// Invite code statuses.
const (
	InviteCodeStatusEnabled   = 1
	InviteCodeStatusDisabled  = 2
	InviteCodeStatusRevoked   = 3
	InviteCodeStatusExhausted = 4
)

// Commission source types.
const (
	AffiliateSourceRegisterInviter = "register_inviter"
	AffiliateSourceRegisterInvitee = "register_invitee"
	AffiliateSourceTopup           = "topup"
	AffiliateSourceSubscription    = "subscription"
	AffiliateSourceRedemption      = "redemption"
	AffiliateSourceManualTopup     = "manual_topup"
)

// Commission ledger statuses.
const (
	AffiliateCommissionStatusSettled  = 1
	AffiliateCommissionStatusPending  = 2
	AffiliateCommissionStatusReversed = 3
)

// MaxAgentLineageDepth caps closure-table ancestor chain depth for safe bounded storage.
const MaxAgentLineageDepth = 10

const (
	generatedAffCodeLength   = 8
	generatedAffCodeAttempts = 12
)

// User-facing errors returned by affiliate/agent model operations.
var (
	ErrInviteCodeRequired                error = common.NewMessage("Invitation code is required for registration")
	ErrInviteCodeInvalid                 error = common.NewMessage("Invitation code is invalid or unavailable")
	ErrInviteCodeExpired                 error = common.NewMessage("Invitation code has expired")
	ErrInviteCodeExhausted               error = common.NewMessage("Invitation code usage limit has been reached")
	ErrInviteOwnerDisabled               error = common.NewMessage("Inviter account is disabled or cannot issue invitations")
	ErrAgentCycleDetected                error = common.NewMessage("Cannot assign an inviter that would create a hierarchy cycle")
	ErrAgentDepthExceeded                error = common.NewMessage("Maximum agent hierarchy depth exceeded")
	ErrAgentNotAuthorized                error = common.NewMessage("You do not have permission to manage sub-agents")
	ErrAgentRateExceeded                 error = common.NewMessage("Commission rate exceeds allowed limit")
	ErrAgentProfileNotFound              error = common.NewMessage("Agent profile not found")
	ErrAffiliateCommissionNotFound       error = common.NewMessage("Commission record not found")
	ErrAffiliateCommissionAlreadyReverse error = common.NewMessage("Commission record has already been reversed")
	ErrInviteCodeNotFound                error = common.NewMessage("Invitation code not found")
	ErrInviteCodeLimitReached            error = common.NewMessage("Maximum number of invitation codes reached")
	ErrInviteCodeDuplicate               error = common.NewMessage("Invitation code already exists")
)

// AgentProfile extends a User with multi-level distribution authority, dual
// Personal/Enterprise metadata, co-marketing branding, settlement defaults,
// quota allocation caps, and outbound webhook settings.
type AgentProfile struct {
	Id                   int    `json:"id"`
	UserId               int    `json:"user_id" gorm:"column:user_id;not null;uniqueIndex"`
	AgentType            string `json:"agent_type" gorm:"column:agent_type;type:varchar(24);not null;default:'personal';index"`
	Status               int    `json:"status" gorm:"column:status;type:int;not null;index"`
	Tier                 int    `json:"tier" gorm:"column:tier;type:int;default:1;index"`
	ParentAgentId        int    `json:"parent_agent_id" gorm:"column:parent_agent_id;type:int;default:0;index"`
	MaxSubAgentDepth     int    `json:"max_sub_agent_depth" gorm:"column:max_sub_agent_depth;type:int;not null"`
	CanCreateSubAgent    bool   `json:"can_create_sub_agent" gorm:"column:can_create_sub_agent"`
	CommissionRatesJSON  string `json:"commission_rates_json" gorm:"column:commission_rates_json;type:text"`
	DefaultInviteeGroup  string `json:"default_invitee_group" gorm:"column:default_invitee_group;type:varchar(64);default:''"`
	TotalSubAgents       int    `json:"total_sub_agents" gorm:"column:total_sub_agents;type:int;default:0"`
	TotalTeamUsers       int    `json:"total_team_users" gorm:"column:total_team_users;type:int;default:0"`
	TotalCommissionQuota int64  `json:"total_commission_quota" gorm:"column:total_commission_quota;type:bigint;default:0"`
	Remark               string `json:"remark" gorm:"column:remark;type:varchar(255);default:''"`

	// Enterprise KYB & Contract metadata
	CompanyName       string `json:"company_name" gorm:"column:company_name;type:varchar(128);default:''"`
	TaxId             string `json:"tax_id" gorm:"column:tax_id;type:varchar(64);default:''"`
	ContactName       string `json:"contact_name" gorm:"column:contact_name;type:varchar(64);default:''"`
	ContactPhone      string `json:"contact_phone" gorm:"column:contact_phone;type:varchar(32);default:''"`
	ContactEmail      string `json:"contact_email" gorm:"column:contact_email;type:varchar(128);default:''"`
	ContractCode      string `json:"contract_code" gorm:"column:contract_code;type:varchar(64);default:''"`
	ContractExpiresAt int64  `json:"contract_expires_at" gorm:"column:contract_expires_at;type:bigint;default:0"`

	// Enterprise Co-Marketing Branding on /sign-up?aff=...
	BrandName           string `json:"brand_name" gorm:"column:brand_name;type:varchar(100);default:''"`
	BrandLogoURL        string `json:"brand_logo_url" gorm:"column:brand_logo_url;type:varchar(512);default:''"`
	BrandWelcomeText    string `json:"brand_welcome_text" gorm:"column:brand_welcome_text;type:varchar(255);default:''"`
	BrandSupportContact string `json:"brand_support_contact" gorm:"column:brand_support_contact;type:varchar(128);default:''"`

	// Default Settlement & Corporate Invoicing details
	SettlementBankName    string `json:"settlement_bank_name" gorm:"column:settlement_bank_name;type:varchar(128);default:''"`
	SettlementBankBranch  string `json:"settlement_bank_branch" gorm:"column:settlement_bank_branch;type:varchar(128);default:''"`
	SettlementBankAccount string `json:"settlement_bank_account" gorm:"column:settlement_bank_account;type:varchar(128);default:''"`
	SettlementAccountName string `json:"settlement_account_name" gorm:"column:settlement_account_name;type:varchar(128);default:''"`
	DefaultInvoiceType    string `json:"default_invoice_type" gorm:"column:default_invoice_type;type:varchar(24);default:'none'"`

	// Per-agent limit & capability overrides (0 = inherit global setting)
	MaxInviteCodes      int   `json:"max_invite_codes" gorm:"column:max_invite_codes;type:int;default:0"`
	MaxTeamSeats        int   `json:"max_team_seats" gorm:"column:max_team_seats;type:int;default:0"`
	CanAllocateQuota    bool  `json:"can_allocate_quota" gorm:"column:can_allocate_quota"`
	AllocationSingleCap int64 `json:"allocation_single_cap" gorm:"column:allocation_single_cap;type:bigint;default:0"`
	AllocationDailyCap  int64 `json:"allocation_daily_cap" gorm:"column:allocation_daily_cap;type:bigint;default:0"`

	// Enterprise Outbound Signed Webhook configuration
	WebhookEnabled    bool   `json:"webhook_enabled" gorm:"column:webhook_enabled"`
	WebhookURL        string `json:"webhook_url" gorm:"column:webhook_url;type:varchar(512);default:''"`
	WebhookSecret     string `json:"-" gorm:"column:webhook_secret;type:varchar(128);default:''"`
	WebhookEventsJSON string `json:"webhook_events_json" gorm:"column:webhook_events_json;type:varchar(255);default:''"`
	WebhookLastStatus int    `json:"webhook_last_status" gorm:"column:webhook_last_status;type:int;default:0"`
	WebhookLastError  string `json:"webhook_last_error" gorm:"column:webhook_last_error;type:varchar(255);default:''"`
	WebhookLastSentAt int64  `json:"webhook_last_sent_at" gorm:"column:webhook_last_sent_at;type:bigint;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"column:created_at;type:bigint;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"column:updated_at;type:bigint;default:0"`
}

func (AgentProfile) TableName() string {
	return "agent_profiles"
}

// EffectiveAgentType returns the normalized agent type ("personal" or "enterprise").
func (p *AgentProfile) EffectiveAgentType() string {
	if p != nil && strings.EqualFold(strings.TrimSpace(p.AgentType), AgentTypeEnterprise) {
		return AgentTypeEnterprise
	}
	return AgentTypePersonal
}

// AgentRelation is the closure table encoding ancestor -> descendant edges
// across all invited users and sub-agents (portable across SQLite, MySQL 5.7, PG 9.6).
type AgentRelation struct {
	Id           int   `json:"id"`
	AncestorId   int   `json:"ancestor_id" gorm:"column:ancestor_id;not null;uniqueIndex:idx_agent_rel_pair,priority:1;index:idx_agent_rel_anc_depth,priority:1"`
	DescendantId int   `json:"descendant_id" gorm:"column:descendant_id;not null;uniqueIndex:idx_agent_rel_pair,priority:2;index:idx_agent_rel_desc_depth,priority:1"`
	Depth        int   `json:"depth" gorm:"column:depth;type:int;not null;index:idx_agent_rel_anc_depth,priority:2;index:idx_agent_rel_desc_depth,priority:2"`
	InviteCodeId int   `json:"invite_code_id" gorm:"column:invite_code_id;type:int;default:0;index"`
	CreatedAt    int64 `json:"created_at" gorm:"column:created_at;type:bigint;default:0"`
}

func (AgentRelation) TableName() string {
	return "agent_relations"
}

// InviteCode stores agent- or user-distributed registration codes, supporting
// both ordinary user invitations and sub-agent recruitment links.
type InviteCode struct {
	Id                       int    `json:"id"`
	Code                     string `json:"code" gorm:"column:code;type:varchar(32);not null;uniqueIndex"`
	OwnerUserId              int    `json:"owner_user_id" gorm:"column:owner_user_id;type:int;not null;index"`
	OperatorUserId           int    `json:"operator_user_id" gorm:"column:operator_user_id;type:int;not null;default:0;index"`
	CodeType                 string `json:"code_type" gorm:"column:code_type;type:varchar(24);not null;default:'user_invite';index"`
	Label                    string `json:"label" gorm:"column:label;type:varchar(100);default:''"`
	Status                   int    `json:"status" gorm:"column:status;type:int;default:1;index"`
	MaxUses                  int    `json:"max_uses" gorm:"column:max_uses;type:int;default:0"`
	UsedCount                int    `json:"used_count" gorm:"column:used_count;type:int;default:0"`
	ExpiresAt                int64  `json:"expires_at" gorm:"column:expires_at;type:bigint;default:0;index"`
	GrantAgentTier           int    `json:"grant_agent_tier" gorm:"column:grant_agent_tier;type:int;default:0"`
	GrantCommissionRatesJSON string `json:"grant_commission_rates_json" gorm:"column:grant_commission_rates_json;type:text"`
	GrantCanCreateSubAgent   bool   `json:"grant_can_create_sub_agent" gorm:"column:grant_can_create_sub_agent"`
	InviteeGroup             string `json:"invitee_group" gorm:"column:invitee_group;type:varchar(64);default:''"`
	ExtraInviteeQuota        int64  `json:"extra_invitee_quota" gorm:"column:extra_invitee_quota;type:bigint;default:0"`
	CreatedAt                int64  `json:"created_at" gorm:"column:created_at;type:bigint;default:0"`
	UpdatedAt                int64  `json:"updated_at" gorm:"column:updated_at;type:bigint;default:0"`
}

func (InviteCode) TableName() string {
	return "invite_codes"
}

// AffiliateCommission is the immutable, idempotent ledger of all settled,
// pending, or reversed invitation rewards and multi-level commissions.
type AffiliateCommission struct {
	Id                int     `json:"id"`
	EventKey          string  `json:"event_key" gorm:"column:event_key;type:varchar(128);not null;uniqueIndex:idx_aff_comm_event_beneficiary,priority:1"`
	BeneficiaryUserId int     `json:"beneficiary_user_id" gorm:"column:beneficiary_user_id;type:int;not null;uniqueIndex:idx_aff_comm_event_beneficiary,priority:2;index:idx_aff_comm_beneficiary_created,priority:1"`
	SourceUserId      int     `json:"source_user_id" gorm:"column:source_user_id;type:int;not null;index"`
	SourceType        string  `json:"source_type" gorm:"column:source_type;type:varchar(32);not null;index"`
	SourceRef         string  `json:"source_ref" gorm:"column:source_ref;type:varchar(128);default:''"`
	InviteCodeId      int     `json:"invite_code_id" gorm:"column:invite_code_id;type:int;default:0;index"`
	Level             int     `json:"level" gorm:"column:level;type:int;not null;index"`
	BaseQuota         int64   `json:"base_quota" gorm:"column:base_quota;type:bigint;default:0"`
	Rate              float64 `json:"rate" gorm:"column:rate;default:0"`
	CommissionQuota   int64   `json:"commission_quota" gorm:"column:commission_quota;type:bigint;default:0"`
	Status            int     `json:"status" gorm:"column:status;type:int;default:1;index"`
	Remark            string  `json:"remark" gorm:"column:remark;type:varchar(255);default:''"`
	CreatedAt         int64   `json:"created_at" gorm:"column:created_at;type:bigint;default:0;index:idx_aff_comm_beneficiary_created,priority:2"`
	SettledAt         int64   `json:"settled_at" gorm:"column:settled_at;type:bigint;default:0"`
}

func (AffiliateCommission) TableName() string {
	return "affiliate_commissions"
}

// ResolvedInviteCode holds the verified owner, optional InviteCode row, and
// optional AgentProfile for a registration invitation code.
type ResolvedInviteCode struct {
	Code            *InviteCode
	Owner           *User
	OwnerAgent      *AgentProfile
	IsLegacyAffCode bool
}

// SettledCommissionNotice captures post-commit log entries and webhook payloads for settled rewards.
type SettledCommissionNotice struct {
	BeneficiaryUserId int
	SourceUserId      int
	SourceType        string
	SourceRef         string
	EventKey          string
	InviteCodeId      int
	Level             int
	BaseQuota         int64
	CommissionQuota   int
	Rate              float64
	Message           *common.Message
}

// RegistrationBindResult describes post-commit side effects after registration
// invitation binding succeeds inside a transaction.
type RegistrationBindResult struct {
	InviterId           int
	InviteeUserId       int
	InviteCodeId        int
	InviteCode          string
	CreatedSubAgent     bool
	SubAgentTier        int
	InviteeBonusQuota   int
	InviterRewardNotice []SettledCommissionNotice
}

// AffiliateEvent represents a post-commit affiliate lifecycle event dispatched
// asynchronously to subscribed enterprise webhooks (never blocking transactions).
type AffiliateEvent struct {
	EventType   string
	AgentUserId int
	Payload     map[string]any
	OccurredAt  int64
}

var (
	affiliateEventHookMu sync.RWMutex
	affiliateEventHook   func(AffiliateEvent)
)

// RegisterAffiliateEventHook sets the post-commit affiliate event callback
// (wired by service/affiliate_webhook.go in init). Passing nil clears the hook.
func RegisterAffiliateEventHook(fn func(AffiliateEvent)) {
	affiliateEventHookMu.Lock()
	affiliateEventHook = fn
	affiliateEventHookMu.Unlock()
}

// EmitAffiliateEvent invokes the registered post-commit event hook if set.
func EmitAffiliateEvent(evt AffiliateEvent) {
	if evt.AgentUserId <= 0 || strings.TrimSpace(evt.EventType) == "" {
		return
	}
	if evt.OccurredAt == 0 {
		evt.OccurredAt = common.GetTimestamp()
	}
	affiliateEventHookMu.RLock()
	hook := affiliateEventHook
	affiliateEventHookMu.RUnlock()
	if hook != nil {
		hook(evt)
	}
}

// TopUpCommissionRequest carries the event metadata for multi-level commission settlement.
type TopUpCommissionRequest struct {
	EventKey     string
	SourceUserId int
	SourceType   string
	SourceRef    string
	BaseQuota    int
}

// CommissionReversalResult reports exact accounting deltas from an admin reversal.
type CommissionReversalResult struct {
	CommissionId        int   `json:"commission_id"`
	BeneficiaryUserId   int   `json:"beneficiary_user_id"`
	CommissionQuota     int64 `json:"commission_quota"`
	DeductedAffQuota    int64 `json:"deducted_aff_quota"`
	DeductedWalletQuota int64 `json:"deducted_wallet_quota"`
	UnrecoveredQuota    int64 `json:"unrecovered_quota"`
}

// EnsureAffiliateSchema migrates all multi-level & enterprise affiliate tables.
func EnsureAffiliateSchema(db *gorm.DB) error {
	if db == nil {
		return errors.New("database is nil")
	}
	return db.AutoMigrate(
		&AgentProfile{},
		&AgentRelation{},
		&InviteCode{},
		&AffiliateCommission{},
		&AgentApplication{},
		&AgentMember{},
		&AgentQuotaAllocation{},
		&AffiliatePayout{},
	)
}

func hasAffiliateTables(tx *gorm.DB) bool {
	if tx == nil {
		return false
	}
	return tx.Migrator().HasTable(&AgentRelation{}) &&
		tx.Migrator().HasTable(&AgentProfile{}) &&
		tx.Migrator().HasTable(&InviteCode{}) &&
		tx.Migrator().HasTable(&AffiliateCommission{})
}

// BackfillAgentRelations idempotently populates agent_relations from existing
// users.inviter_id links, safely breaking any pre-existing cycles.
func BackfillAgentRelations() error {
	if DB == nil || !DB.Migrator().HasTable(&User{}) || !DB.Migrator().HasTable(&AgentRelation{}) {
		return nil
	}

	type userEdge struct {
		Id        int
		InviterId int
		CreatedAt int64
	}
	var rows []userEdge
	if err := DB.Unscoped().Model(&User{}).Select("id", "inviter_id", "created_at").Find(&rows).Error; err != nil {
		return fmt.Errorf("load users for agent_relations backfill: %w", err)
	}
	if len(rows) == 0 {
		return nil
	}

	parentByID := make(map[int]int, len(rows))
	createdAtByID := make(map[int]int64, len(rows))
	for _, r := range rows {
		parentByID[r.Id] = r.InviterId
		createdAtByID[r.Id] = r.CreatedAt
	}

	now := common.GetTimestamp()
	batch := make([]AgentRelation, 0, 500)
	flush := func(tx *gorm.DB) error {
		if len(batch) == 0 {
			return nil
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&batch).Error; err != nil {
			return err
		}
		batch = batch[:0]
		return nil
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		for _, r := range rows {
			if r.InviterId <= 0 || r.InviterId == r.Id {
				continue
			}
			visited := map[int]bool{r.Id: true}
			curr := r.InviterId
			createdAt := r.CreatedAt
			if createdAt == 0 {
				createdAt = now
			}
			for depth := 1; depth <= MaxAgentLineageDepth && curr > 0; depth++ {
				if visited[curr] {
					break
				}
				if _, exists := parentByID[curr]; !exists {
					break
				}
				visited[curr] = true
				batch = append(batch, AgentRelation{
					AncestorId:   curr,
					DescendantId: r.Id,
					Depth:        depth,
					CreatedAt:    createdAt,
				})
				if len(batch) >= 500 {
					if err := flush(tx); err != nil {
						return err
					}
				}
				curr = parentByID[curr]
			}
		}
		return flush(tx)
	})
}

// GenerateUniqueAffCodeTx generates an 8-character code guaranteed not to
// collide with either users.aff_code or invite_codes.code.
func GenerateUniqueAffCodeTx(tx *gorm.DB) (string, error) {
	if tx == nil {
		tx = DB
	}
	checkInviteCodes := tx.Migrator().HasTable(&InviteCode{})
	for range generatedAffCodeAttempts {
		candidate := common.GetRandomString(generatedAffCodeLength)
		var userCount int64
		if err := tx.Unscoped().Model(&User{}).Where("aff_code = ?", candidate).Count(&userCount).Error; err != nil {
			return "", err
		}
		if userCount > 0 {
			continue
		}
		if checkInviteCodes {
			var codeCount int64
			if err := tx.Model(&InviteCode{}).Where("code = ?", candidate).Count(&codeCount).Error; err != nil {
				return "", err
			}
			if codeCount > 0 {
				continue
			}
		}
		return candidate, nil
	}
	return "", errors.New("failed to generate unique affiliate code")
}

// EffectiveAgentMaxSubDepth returns the deepest sub-agent tier an agent may create.
func EffectiveAgentMaxSubDepth(agent *AgentProfile, cfg operation_setting.AffiliateSetting) int {
	globalMax := cfg.EffectiveMaxDepth()
	if agent == nil {
		return globalMax
	}
	if agent.MaxSubAgentDepth == 0 {
		return agent.Tier
	}
	if agent.MaxSubAgentDepth > 0 {
		return min(agent.Tier+agent.MaxSubAgentDepth, globalMax)
	}
	return globalMax
}

// ResolveInviteCodeTx looks up rawCode in invite_codes first, then falls back
// to legacy users.aff_code, enforcing status, expiry, usage, and agent policy.
func ResolveInviteCodeTx(tx *gorm.DB, rawCode string, forUpdate bool) (*ResolvedInviteCode, error) {
	code := strings.TrimSpace(rawCode)
	if code == "" {
		return nil, nil
	}
	if tx == nil {
		tx = DB
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	now := common.GetTimestamp()

	if tx.Migrator().HasTable(&InviteCode{}) {
		var invite InviteCode
		query := tx
		if forUpdate {
			query = lockForUpdate(tx)
		}
		err := query.Where("code = ?", code).First(&invite).Error
		if err == nil {
			if invite.Status != InviteCodeStatusEnabled {
				if invite.Status == InviteCodeStatusExhausted {
					return nil, ErrInviteCodeExhausted
				}
				return nil, ErrInviteCodeInvalid
			}
			if invite.ExpiresAt > 0 && invite.ExpiresAt < now {
				return nil, ErrInviteCodeExpired
			}
			if invite.MaxUses > 0 && invite.UsedCount >= invite.MaxUses {
				return nil, ErrInviteCodeExhausted
			}
			var owner User
			if err := tx.Where("id = ?", invite.OwnerUserId).First(&owner).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil, ErrInviteOwnerDisabled
				}
				return nil, err
			}
			if owner.Status != common.UserStatusEnabled {
				return nil, ErrInviteOwnerDisabled
			}
			ownerAgent, err := getAgentProfileByUserIdTx(tx, owner.Id)
			if err != nil {
				return nil, err
			}
			if invite.CodeType == InviteCodeTypeSubAgent {
				if !cfg.Enabled || ownerAgent == nil || ownerAgent.Status != AgentStatusActive || !ownerAgent.CanCreateSubAgent {
					return nil, ErrInviteOwnerDisabled
				}
				maxSubTier := EffectiveAgentMaxSubDepth(ownerAgent, cfg)
				if ownerAgent.Tier+1 > maxSubTier {
					return nil, ErrAgentDepthExceeded
				}
			} else if cfg.Enabled && !cfg.AllowNonAgentInvite {
				if ownerAgent == nil || ownerAgent.Status != AgentStatusActive {
					return nil, ErrInviteOwnerDisabled
				}
			}
			return &ResolvedInviteCode{
				Code:            &invite,
				Owner:           &owner,
				OwnerAgent:      ownerAgent,
				IsLegacyAffCode: false,
			}, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// Backward-compatible lookup in users.aff_code.
	var owner User
	if err := tx.Where("aff_code = ?", code).First(&owner).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInviteCodeInvalid
		}
		return nil, err
	}
	if owner.Status != common.UserStatusEnabled {
		return nil, ErrInviteOwnerDisabled
	}
	var ownerAgent *AgentProfile
	if tx.Migrator().HasTable(&AgentProfile{}) {
		var err error
		ownerAgent, err = getAgentProfileByUserIdTx(tx, owner.Id)
		if err != nil {
			return nil, err
		}
	}
	if cfg.Enabled && !cfg.AllowNonAgentInvite && (ownerAgent == nil || ownerAgent.Status != AgentStatusActive) {
		return nil, ErrInviteOwnerDisabled
	}
	return &ResolvedInviteCode{
		Owner:           &owner,
		OwnerAgent:      ownerAgent,
		IsLegacyAffCode: true,
	}, nil
}

// PrepareRegistrationInviteTx validates registration invite requirements and
// resolves rawAffCode inside the registration transaction before creating the user.
func PrepareRegistrationInviteTx(tx *gorm.DB, rawAffCode string, rejectInvalidWhenOptional bool) (*ResolvedInviteCode, error) {
	cfg := operation_setting.SnapshotAffiliateSetting()
	code := strings.TrimSpace(rawAffCode)
	if code == "" {
		if cfg.Enabled && cfg.InviteOnlyRegister {
			return nil, ErrInviteCodeRequired
		}
		return nil, nil
	}
	// Match binding writers: lock the group configuration before locking the
	// invite code, any user rows, or the normalized email during registration.
	if err := LockGroupBindings(tx); err != nil {
		return nil, err
	}
	resolved, err := ResolveInviteCodeTx(tx, code, true)
	if err != nil {
		if cfg.Enabled && cfg.InviteOnlyRegister {
			return nil, err
		}
		if rejectInvalidWhenOptional {
			return nil, err
		}
		return nil, nil
	}
	return resolved, nil
}

// EffectiveInviteeGroup returns the initial user group dictated by a resolved
// invite code or its owning agent's default group, or "" for system default.
func (r *ResolvedInviteCode) EffectiveInviteeGroup() string {
	if r == nil {
		return ""
	}
	if r.Code != nil && strings.TrimSpace(r.Code.InviteeGroup) != "" {
		return strings.TrimSpace(r.Code.InviteeGroup)
	}
	if r.OwnerAgent != nil && strings.TrimSpace(r.OwnerAgent.DefaultInviteeGroup) != "" {
		return strings.TrimSpace(r.OwnerAgent.DefaultInviteeGroup)
	}
	return ""
}

// BindRegistrationInviteTx binds a newly inserted user to their inviter/agent
// chain, consumes invite code usage atomically, auto-provisions sub-agent
// profiles for sub_agent_invite codes, and settles registration bonuses.
// The resolved invite and its group lock come from PrepareRegistrationInviteTx.
func BindRegistrationInviteTx(tx *gorm.DB, newUser *User, resolved *ResolvedInviteCode) (*RegistrationBindResult, error) {
	if tx == nil || newUser == nil || newUser.Id <= 0 || resolved == nil || resolved.Owner == nil {
		return nil, nil
	}
	owner := resolved.Owner
	if owner.Id == newUser.Id {
		return nil, ErrAgentCycleDetected
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	now := common.GetTimestamp()
	result := &RegistrationBindResult{
		InviterId:     owner.Id,
		InviteeUserId: newUser.Id,
	}

	inviteCodeID := 0
	if resolved.Code != nil {
		inviteCodeID = resolved.Code.Id
		result.InviteCodeId = inviteCodeID
		result.InviteCode = resolved.Code.Code
		res := tx.Model(&InviteCode{}).
			Where("id = ? AND status = ? AND (max_uses = 0 OR used_count < max_uses)", inviteCodeID, InviteCodeStatusEnabled).
			Updates(map[string]any{
				"used_count": gorm.Expr("used_count + ?", 1),
				"updated_at": now,
			})
		if res.Error != nil {
			return nil, res.Error
		}
		if res.RowsAffected == 0 {
			return nil, ErrInviteCodeExhausted
		}
		if resolved.Code.MaxUses > 0 {
			if err := tx.Model(&InviteCode{}).
				Where("id = ? AND status = ? AND used_count >= max_uses", inviteCodeID, InviteCodeStatusEnabled).
				Updates(map[string]any{"status": InviteCodeStatusExhausted, "updated_at": now}).Error; err != nil {
				return nil, err
			}
		}
	} else {
		result.InviteCode = owner.AffCode
	}

	// Ensure users.inviter_id is persisted if caller hadn't set it before Insert.
	if newUser.InviterId != owner.Id {
		newUser.InviterId = owner.Id
		if err := tx.Model(&User{}).Where("id = ?", newUser.Id).Update("inviter_id", owner.Id).Error; err != nil {
			return nil, err
		}
	}

	// Always increment direct inviter aff_count (fixes legacy bug when QuotaForInviter == 0).
	if err := tx.Model(&User{}).Where("id = ?", owner.Id).Update("aff_count", gorm.Expr("aff_count + ?", 1)).Error; err != nil {
		return nil, err
	}

	ancestorIDs := []int{owner.Id}
	if hasAffiliateTables(tx) {
		relations, err := insertClosureEdgesForNewUserTx(tx, owner.Id, newUser.Id, inviteCodeID, now)
		if err != nil {
			return nil, err
		}
		ancestorIDs = make([]int, 0, len(relations))
		for _, rel := range relations {
			ancestorIDs = append(ancestorIDs, rel.AncestorId)
		}
		if len(ancestorIDs) > 0 {
			if err := tx.Model(&AgentProfile{}).
				Where("user_id IN ?", ancestorIDs).
				Updates(map[string]any{
					"total_team_users": gorm.Expr("total_team_users + ?", 1),
					"updated_at":       now,
				}).Error; err != nil {
				return nil, err
			}
		}

		// Auto-activate sub-agent profile when registering with a sub_agent_invite code.
		if cfg.Enabled && resolved.Code != nil && resolved.Code.CodeType == InviteCodeTypeSubAgent && resolved.OwnerAgent != nil {
			ownerAgent := resolved.OwnerAgent
			maxSubTier := EffectiveAgentMaxSubDepth(ownerAgent, cfg)
			newTier := ownerAgent.Tier + 1
			if newTier > maxSubTier {
				return nil, ErrAgentDepthExceeded
			}
			childMaxSubDepth := -1
			if ownerAgent.MaxSubAgentDepth > 0 {
				childMaxSubDepth = max(ownerAgent.MaxSubAgentDepth-1, 0)
			} else if ownerAgent.MaxSubAgentDepth == 0 {
				childMaxSubDepth = 0
			}
			childCanCreate := resolved.Code.GrantCanCreateSubAgent && newTier < maxSubTier && childMaxSubDepth != 0
			clampedRatesJSON, err := ClampChildRatesJSONForParent(ownerAgent, newTier, resolved.Code.GrantCommissionRatesJSON, cfg)
			if err != nil {
				return nil, err
			}
			for _, grp := range AddedGroups([]string{"default", newUser.Group}, []string{resolved.Code.InviteeGroup}) {
				if err := ValidateActiveUserGroup(tx, grp); err != nil {
					return nil, err
				}
			}
			subProfile := AgentProfile{
				UserId:              newUser.Id,
				AgentType:           AgentTypePersonal,
				Status:              AgentStatusActive,
				Tier:                newTier,
				ParentAgentId:       owner.Id,
				MaxSubAgentDepth:    childMaxSubDepth,
				CanCreateSubAgent:   childCanCreate,
				CommissionRatesJSON: clampedRatesJSON,
				DefaultInviteeGroup: resolved.Code.InviteeGroup,
				CreatedAt:           now,
				UpdatedAt:           now,
			}
			if err := tx.Create(&subProfile).Error; err != nil {
				return nil, err
			}
			if err := tx.Model(&AgentProfile{}).
				Where("user_id = ?", owner.Id).
				Updates(map[string]any{
					"total_sub_agents": gorm.Expr("total_sub_agents + ?", 1),
					"updated_at":       now,
				}).Error; err != nil {
				return nil, err
			}
			result.CreatedSubAgent = true
			result.SubAgentTier = newTier
		}
	}

	// Settle registration bonuses inside the same transaction when payment compliance is confirmed.
	if operation_setting.IsPaymentComplianceConfirmed() {
		extraBonus := int64(0)
		if cfg.Enabled && resolved.Code != nil && resolved.Code.ExtraInviteeQuota > 0 {
			extraBonus = resolved.Code.ExtraInviteeQuota
		}
		inviteeBonus64 := int64(common.QuotaForInvitee) + extraBonus
		if inviteeBonus64 > 0 && inviteeBonus64 <= int64(common.MaxWalletQuota) {
			inviteeBonus := int(inviteeBonus64)
			creditErr := creditTopUpQuota(tx, newUser.Id, inviteeBonus, nil)
			if creditErr != nil && !errors.Is(creditErr, ErrTopUpQuotaLimitExceeded) {
				return nil, creditErr
			}
			if creditErr == nil {
				newUser.Quota += inviteeBonus
				result.InviteeBonusQuota = inviteeBonus
				if hasAffiliateTables(tx) {
					rec := AffiliateCommission{
						EventKey:          fmt.Sprintf("register_invitee:%d", newUser.Id),
						BeneficiaryUserId: newUser.Id,
						SourceUserId:      newUser.Id,
						SourceType:        AffiliateSourceRegisterInvitee,
						SourceRef:         fmt.Sprintf("user:%d", newUser.Id),
						InviteCodeId:      inviteCodeID,
						Level:             0,
						BaseQuota:         0,
						Rate:              0,
						CommissionQuota:   int64(inviteeBonus),
						Status:            AffiliateCommissionStatusSettled,
						CreatedAt:         now,
						SettledAt:         now,
					}
					if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rec).Error; err != nil {
						return nil, err
					}
				}
			}
		}

		notices, err := settleRegistrationInviterBonusesTx(tx, newUser.Id, owner.Id, inviteCodeID, cfg, now)
		if err != nil {
			return nil, err
		}
		result.InviterRewardNotice = notices
	}

	return result, nil
}

// FinalizeRegistrationBind runs post-commit cache sync, system logs, and
// enterprise webhook dispatch for registration invitation rewards.
func FinalizeRegistrationBind(result *RegistrationBindResult) {
	if result == nil {
		return
	}
	if result.InviteeBonusQuota > 0 && result.InviteeUserId > 0 {
		syncCreditUserQuotaCache(result.InviteeUserId, result.InviteeBonusQuota, common.LogText("invitation bonus"))
		if LOG_DB != nil {
			RecordLog(result.InviteeUserId, LogTypeSystem, common.NewMessage("Invitation code bonus {{quota}}", map[string]any{
				"quota": logger.FormatQuota(result.InviteeBonusQuota),
			}))
		}
	}
	if result.InviterId > 0 && result.InviteeUserId > 0 {
		EmitAffiliateEvent(AffiliateEvent{
			EventType:   AffiliateWebhookEventInviteRegistered,
			AgentUserId: result.InviterId,
			Payload: map[string]any{
				"inviter_user_id":   result.InviterId,
				"invitee_user_id":   result.InviteeUserId,
				"invite_code_id":    result.InviteCodeId,
				"invite_code":       result.InviteCode,
				"created_sub_agent": result.CreatedSubAgent,
				"sub_agent_tier":    result.SubAgentTier,
			},
		})
	}
	RecordSettledCommissionLogs(result.InviterRewardNotice)
}

func insertClosureEdgesForNewUserTx(tx *gorm.DB, ownerId int, newUserId int, inviteCodeId int, now int64) ([]AgentRelation, error) {
	var ownerAncestors []AgentRelation
	if err := tx.Where("descendant_id = ? AND depth < ?", ownerId, MaxAgentLineageDepth).
		Order("depth asc").Find(&ownerAncestors).Error; err != nil {
		return nil, err
	}
	relations := make([]AgentRelation, 0, len(ownerAncestors)+1)
	relations = append(relations, AgentRelation{
		AncestorId:   ownerId,
		DescendantId: newUserId,
		Depth:        1,
		InviteCodeId: inviteCodeId,
		CreatedAt:    now,
	})
	for _, anc := range ownerAncestors {
		if anc.AncestorId == newUserId {
			return nil, ErrAgentCycleDetected
		}
		relations = append(relations, AgentRelation{
			AncestorId:   anc.AncestorId,
			DescendantId: newUserId,
			Depth:        anc.Depth + 1,
			InviteCodeId: inviteCodeId,
			CreatedAt:    now,
		})
	}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&relations).Error; err != nil {
		return nil, err
	}
	return relations, nil
}

func settleRegistrationInviterBonusesTx(
	tx *gorm.DB,
	inviteeId int,
	directInviterId int,
	inviteCodeId int,
	cfg operation_setting.AffiliateSetting,
	now int64,
) ([]SettledCommissionNotice, error) {
	if !cfg.Enabled {
		bonus := common.QuotaForInviter
		if bonus <= 0 {
			return nil, nil
		}
		var directInviter User
		if err := tx.Unscoped().Select("id", "status", "deleted_at").Where("id = ?", directInviterId).First(&directInviter).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, nil
			}
			return nil, err
		}
		if directInviter.DeletedAt.Valid || directInviter.Status != common.UserStatusEnabled {
			return nil, nil
		}
		if hasAffiliateTables(tx) {
			ancProfile, err := getAgentProfileByUserIdTx(tx, directInviterId)
			if err != nil {
				return nil, err
			}
			inserted, err := recordAndCreditCommissionTx(tx, AffiliateCommission{
				EventKey:          fmt.Sprintf("register:%d", inviteeId),
				BeneficiaryUserId: directInviterId,
				SourceUserId:      inviteeId,
				SourceType:        AffiliateSourceRegisterInviter,
				SourceRef:         fmt.Sprintf("user:%d", inviteeId),
				InviteCodeId:      inviteCodeId,
				Level:             1,
				BaseQuota:         0,
				Rate:              0,
				CommissionQuota:   int64(bonus),
				Status:            AffiliateCommissionStatusSettled,
				CreatedAt:         now,
				SettledAt:         now,
			}, ancProfile != nil)
			if err != nil || !inserted {
				return nil, err
			}
		} else {
			credited, err := creditAffQuotaWithCapTx(tx, directInviterId, bonus)
			if err != nil || !credited {
				return nil, err
			}
		}
		return []SettledCommissionNotice{{
			BeneficiaryUserId: directInviterId,
			SourceUserId:      inviteeId,
			SourceType:        AffiliateSourceRegisterInviter,
			Level:             1,
			CommissionQuota:   bonus,
			Message: common.NewMessage("Bonus for inviting a user {{quota}}", map[string]any{
				"quota": logger.FormatQuota(bonus),
			}),
		}}, nil
	}

	maxDepth := cfg.EffectiveMaxDepth()
	if !hasAffiliateTables(tx) {
		bonus := cfg.RegisterBonusForDepth(1, common.QuotaForInviter)
		if bonus <= 0 {
			return nil, nil
		}
		credited, err := creditAffQuotaWithCapTx(tx, directInviterId, bonus)
		if err != nil || !credited {
			return nil, err
		}
		return []SettledCommissionNotice{{
			BeneficiaryUserId: directInviterId,
			SourceUserId:      inviteeId,
			SourceType:        AffiliateSourceRegisterInviter,
			Level:             1,
			CommissionQuota:   bonus,
			Message: common.NewMessage("Bonus for inviting a user {{quota}}", map[string]any{
				"quota": logger.FormatQuota(bonus),
			}),
		}}, nil
	}

	var relations []AgentRelation
	if err := tx.Where("descendant_id = ?", inviteeId).Order("depth asc").Find(&relations).Error; err != nil {
		return nil, err
	}
	if len(relations) == 0 {
		return nil, nil
	}
	usersByID, profilesByID, err := loadAncestorStateTx(tx, relations)
	if err != nil {
		return nil, err
	}

	notices := make([]SettledCommissionNotice, 0, min(len(relations), maxDepth))
	eventKey := fmt.Sprintf("register:%d", inviteeId)
	inactivePolicy := cfg.EffectiveInactivePolicy()
	effectiveLevel := 1

	for _, rel := range relations {
		if effectiveLevel > maxDepth {
			break
		}
		ancUser := usersByID[rel.AncestorId]
		ancProfile := profilesByID[rel.AncestorId]
		eligible := isRegistrationBonusEligible(ancUser, ancProfile, effectiveLevel, cfg)
		if !eligible {
			if inactivePolicy == operation_setting.AffiliateInactivePolicySkip {
				effectiveLevel++
			}
			continue
		}
		bonus := cfg.RegisterBonusForDepth(effectiveLevel, common.QuotaForInviter)
		if bonus > 0 {
			inserted, err := recordAndCreditCommissionTx(tx, AffiliateCommission{
				EventKey:          eventKey,
				BeneficiaryUserId: rel.AncestorId,
				SourceUserId:      inviteeId,
				SourceType:        AffiliateSourceRegisterInviter,
				SourceRef:         fmt.Sprintf("user:%d", inviteeId),
				InviteCodeId:      inviteCodeId,
				Level:             effectiveLevel,
				BaseQuota:         0,
				Rate:              0,
				CommissionQuota:   int64(bonus),
				Status:            AffiliateCommissionStatusSettled,
				CreatedAt:         now,
				SettledAt:         now,
			}, ancProfile != nil)
			if err != nil {
				return nil, err
			}
			if inserted {
				notices = append(notices, SettledCommissionNotice{
					BeneficiaryUserId: rel.AncestorId,
					SourceUserId:      inviteeId,
					SourceType:        AffiliateSourceRegisterInviter,
					Level:             effectiveLevel,
					CommissionQuota:   bonus,
					Message: common.NewMessage("Bonus for inviting a user {{quota}}", map[string]any{
						"quota": logger.FormatQuota(bonus),
					}),
				})
			}
		}
		effectiveLevel++
	}
	return notices, nil
}

func isRegistrationBonusEligible(u *User, profile *AgentProfile, effectiveLevel int, cfg operation_setting.AffiliateSetting) bool {
	if u == nil || u.DeletedAt.Valid || u.Status != common.UserStatusEnabled {
		return false
	}
	if profile != nil && profile.Status != AgentStatusActive {
		return false
	}
	if effectiveLevel >= 2 && cfg.CommissionOnlyForAgents {
		return profile != nil && profile.Status == AgentStatusActive
	}
	if !cfg.AllowNonAgentInvite && (profile == nil || profile.Status != AgentStatusActive) {
		return false
	}
	return true
}

// SyncLegacyInviterRelationTx keeps agent_relations and counters in sync for
// callers that invoke user.Insert(inviterId) or InsertWithTx directly without
// calling BindRegistrationInviteTx.
func SyncLegacyInviterRelationTx(tx *gorm.DB, user *User, inviterId int) error {
	if tx == nil || user == nil || user.Id <= 0 || inviterId <= 0 || inviterId == user.Id {
		return nil
	}
	if !hasAffiliateTables(tx) {
		return nil
	}
	var existing int64
	if err := tx.Model(&AgentRelation{}).Where("descendant_id = ?", user.Id).Count(&existing).Error; err != nil {
		return err
	}
	if existing > 0 {
		return nil
	}
	now := common.GetTimestamp()
	relations, err := insertClosureEdgesForNewUserTx(tx, inviterId, user.Id, 0, now)
	if err != nil {
		return err
	}
	ancestorIDs := make([]int, 0, len(relations))
	for _, rel := range relations {
		ancestorIDs = append(ancestorIDs, rel.AncestorId)
	}
	if len(ancestorIDs) > 0 {
		if err := tx.Model(&AgentProfile{}).
			Where("user_id IN ?", ancestorIDs).
			Updates(map[string]any{
				"total_team_users": gorm.Expr("total_team_users + ?", 1),
				"updated_at":       now,
			}).Error; err != nil {
			return err
		}
	}
	return nil
}

// SettleTopUpCommissionTx atomically computes and credits multi-level
// commissions for a completed recharge, subscription, or redemption event.
// Idempotency is guaranteed by unique(event_key, beneficiary_user_id).
func SettleTopUpCommissionTx(tx *gorm.DB, req TopUpCommissionRequest) ([]SettledCommissionNotice, error) {
	if tx == nil || req.BaseQuota <= 0 || req.SourceUserId <= 0 || strings.TrimSpace(req.EventKey) == "" {
		return nil, nil
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled || !cfg.TopupCommissionEnabled || !cfg.SupportsSource(req.SourceType) {
		return nil, nil
	}
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, nil
	}
	if !hasAffiliateTables(tx) {
		return nil, nil
	}

	var relations []AgentRelation
	if err := tx.Where("descendant_id = ?", req.SourceUserId).Order("depth asc").Find(&relations).Error; err != nil {
		return nil, err
	}
	if len(relations) == 0 {
		return nil, nil
	}

	usersByID, profilesByID, err := loadAncestorStateTx(tx, relations)
	if err != nil {
		return nil, err
	}

	maxDepth := cfg.EffectiveMaxDepth()
	mode := cfg.EffectiveCommissionMode()
	inactivePolicy := cfg.EffectiveInactivePolicy()
	now := common.GetTimestamp()

	maxTotalRateDec := decimal.NewFromFloat(operation_setting.AffiliateMaxTotalRate)
	effectiveLevel := 1
	totalRatePaid := decimal.Zero
	prevChildRate := decimal.Zero
	notices := make([]SettledCommissionNotice, 0, min(len(relations), maxDepth))

	for _, rel := range relations {
		if effectiveLevel > maxDepth {
			break
		}
		if !totalRatePaid.LessThan(maxTotalRateDec) {
			break
		}

		ancUser := usersByID[rel.AncestorId]
		ancProfile := profilesByID[rel.AncestorId]
		if !isTopUpCommissionEligible(ancUser, ancProfile, cfg) {
			if inactivePolicy == operation_setting.AffiliateInactivePolicySkip {
				if mode == operation_setting.AffiliateCommissionModeDifferential {
					skippedCapDec := decimal.NewFromFloat(EffectiveDifferentialCap(ancProfile, effectiveLevel, cfg))
					if skippedCapDec.GreaterThan(prevChildRate) {
						prevChildRate = decimal.Min(skippedCapDec, maxTotalRateDec)
					}
				}
				effectiveLevel++
			}
			continue
		}

		appliedRateDec := decimal.Zero
		remainingDec := maxTotalRateDec.Sub(totalRatePaid)
		if mode == operation_setting.AffiliateCommissionModeDifferential {
			agentCapDec := decimal.NewFromFloat(EffectiveDifferentialCap(ancProfile, effectiveLevel, cfg))
			diffDec := agentCapDec.Sub(prevChildRate)
			if diffDec.IsPositive() {
				appliedRateDec = decimal.Min(diffDec, remainingDec)
			}
		} else {
			rateDec := decimal.NewFromFloat(EffectiveFixedDepthRate(ancProfile, effectiveLevel, cfg))
			if rateDec.IsPositive() {
				appliedRateDec = decimal.Min(rateDec, remainingDec)
			}
		}

		if appliedRateDec.IsPositive() {
			commDec := decimal.NewFromInt(int64(req.BaseQuota)).
				Mul(appliedRateDec).
				Floor()
			commQuota, convErr := common.WalletQuotaFromDecimalStrict(commDec)
			if convErr == nil && commQuota > 0 {
				appliedRateFloat, _ := appliedRateDec.Float64()
				inserted, err := recordAndCreditCommissionTx(tx, AffiliateCommission{
					EventKey:          req.EventKey,
					BeneficiaryUserId: rel.AncestorId,
					SourceUserId:      req.SourceUserId,
					SourceType:        req.SourceType,
					SourceRef:         req.SourceRef,
					InviteCodeId:      rel.InviteCodeId,
					Level:             effectiveLevel,
					BaseQuota:         int64(req.BaseQuota),
					Rate:              appliedRateFloat,
					CommissionQuota:   int64(commQuota),
					Status:            AffiliateCommissionStatusSettled,
					CreatedAt:         now,
					SettledAt:         now,
				}, ancProfile != nil)
				if err != nil {
					return nil, err
				}
				if inserted {
					totalRatePaid = totalRatePaid.Add(appliedRateDec)
					if mode == operation_setting.AffiliateCommissionModeDifferential {
						prevChildRate = prevChildRate.Add(appliedRateDec)
					}
					notices = append(notices, SettledCommissionNotice{
						BeneficiaryUserId: rel.AncestorId,
						SourceUserId:      req.SourceUserId,
						SourceType:        req.SourceType,
						SourceRef:         req.SourceRef,
						EventKey:          req.EventKey,
						InviteCodeId:      rel.InviteCodeId,
						Level:             effectiveLevel,
						BaseQuota:         int64(req.BaseQuota),
						CommissionQuota:   commQuota,
						Rate:              appliedRateFloat,
						Message: common.NewMessage("Level {{level}} affiliate commission {{quota}}", map[string]any{
							"level": effectiveLevel,
							"quota": logger.FormatQuota(commQuota),
						}),
					})
				}
			}
		}
		effectiveLevel++
	}

	return notices, nil
}

// RecordSettledCommissionLogs writes non-blocking system logs and emits
// post-commit webhook events for settled commissions.
func RecordSettledCommissionLogs(notices []SettledCommissionNotice) {
	for _, n := range notices {
		if n.BeneficiaryUserId <= 0 {
			continue
		}
		if LOG_DB != nil && n.Message != nil {
			RecordLog(n.BeneficiaryUserId, LogTypeSystem, n.Message)
		}
		if n.SourceType != AffiliateSourceRegisterInvitee && n.CommissionQuota > 0 {
			EmitAffiliateEvent(AffiliateEvent{
				EventType:   AffiliateWebhookEventCommissionSettled,
				AgentUserId: n.BeneficiaryUserId,
				Payload: map[string]any{
					"beneficiary_user_id": n.BeneficiaryUserId,
					"source_user_id":      n.SourceUserId,
					"source_type":         n.SourceType,
					"source_ref":          n.SourceRef,
					"event_key":           n.EventKey,
					"invite_code_id":      n.InviteCodeId,
					"level":               n.Level,
					"base_quota":          n.BaseQuota,
					"rate":                n.Rate,
					"commission_quota":    n.CommissionQuota,
				},
			})
		}
	}
}

func isTopUpCommissionEligible(u *User, profile *AgentProfile, cfg operation_setting.AffiliateSetting) bool {
	if u == nil || u.DeletedAt.Valid || u.Status != common.UserStatusEnabled {
		return false
	}
	if cfg.CommissionOnlyForAgents {
		return profile != nil && profile.Status == AgentStatusActive
	}
	if profile != nil && profile.Status != AgentStatusActive {
		return false
	}
	return true
}

// EffectiveFixedDepthRate returns an agent's effective commission rate at depth
// in fixed_by_depth mode.
func EffectiveFixedDepthRate(profile *AgentProfile, depth int, cfg operation_setting.AffiliateSetting) float64 {
	if profile != nil && strings.TrimSpace(profile.CommissionRatesJSON) != "" {
		if rates, err := operation_setting.ParseCommissionRatesJSON(profile.CommissionRatesJSON, cfg.EffectiveMaxDepth()); err == nil && len(rates) > 0 {
			if override, ok := rates[depth]; ok {
				return min(override, operation_setting.AffiliateMaxSingleRate)
			}
		}
	}
	return min(cfg.RateForDepth(depth), operation_setting.AffiliateMaxSingleRate)
}

// EffectiveDifferentialCap returns an agent's differential commission ceiling.
// When an agent has no custom override, its ceiling is strictly its tier's
// configured rate (even if 0%) — never escalated back to Tier 1.
func EffectiveDifferentialCap(profile *AgentProfile, depth int, cfg operation_setting.AffiliateSetting) float64 {
	if profile != nil && strings.TrimSpace(profile.CommissionRatesJSON) != "" {
		if rates, err := operation_setting.ParseCommissionRatesJSON(profile.CommissionRatesJSON, cfg.EffectiveMaxDepth()); err == nil && len(rates) > 0 {
			if primary, ok := rates[1]; ok {
				return min(primary, operation_setting.AffiliateMaxSingleRate)
			}
			if override, ok := rates[depth]; ok {
				return min(override, operation_setting.AffiliateMaxSingleRate)
			}
		}
	}
	if profile != nil && profile.Tier >= 1 {
		return min(cfg.RateForDepth(profile.Tier), operation_setting.AffiliateMaxSingleRate)
	}
	return min(cfg.RateForDepth(depth), operation_setting.AffiliateMaxSingleRate)
}

func marshalRateIntMap(rates map[int]float64, maxDepth int) (string, error) {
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

// ComputeCappedDefaultChildRatesJSON returns "" when platform defaults for a
// child at childTier do not exceed parent's effective rates; otherwise returns
// an explicit JSON rate map capped to parent's effective rates so empty or
// cleared child rates can never escalate above parent.
func ComputeCappedDefaultChildRatesJSON(parent *AgentProfile, childTier int, cfg operation_setting.AffiliateSetting) (string, error) {
	if parent == nil {
		return "", nil
	}
	maxDepth := cfg.EffectiveMaxDepth()
	if cfg.EffectiveCommissionMode() == operation_setting.AffiliateCommissionModeDifferential {
		parentCap := EffectiveDifferentialCap(parent, 1, cfg)
		defaultChildCap := min(cfg.RateForDepth(childTier), operation_setting.AffiliateMaxSingleRate)
		if defaultChildCap > parentCap+1e-9 {
			return marshalRateIntMap(map[int]float64{1: parentCap}, maxDepth)
		}
		return "", nil
	}
	capped := make(map[int]float64, maxDepth)
	needsExplicitCap := false
	for depth := 1; depth <= maxDepth; depth++ {
		defaultRate := min(cfg.RateForDepth(depth), operation_setting.AffiliateMaxSingleRate)
		parentRate := EffectiveFixedDepthRate(parent, depth, cfg)
		if defaultRate > parentRate+1e-9 {
			needsExplicitCap = true
			capped[depth] = parentRate
		} else {
			capped[depth] = defaultRate
		}
	}
	if !needsExplicitCap {
		return "", nil
	}
	return marshalRateIntMap(capped, maxDepth)
}

// ValidateAndCapChildRatesForParent validates an explicit childRates map set by
// a parent agent (rejecting any explicit rate > parent's effective ceiling with
// ErrAgentRateExceeded) and ensures omitted levels never inherit a platform
// default higher than parent's effective rate.
func ValidateAndCapChildRatesForParent(parent *AgentProfile, childTier int, childRates map[int]float64, cfg operation_setting.AffiliateSetting) (string, error) {
	if parent == nil {
		return "", ErrAgentNotAuthorized
	}
	if len(childRates) == 0 {
		return ComputeCappedDefaultChildRatesJSON(parent, childTier, cfg)
	}
	maxDepth := cfg.EffectiveMaxDepth()
	ratesJSON, err := marshalRateIntMap(childRates, maxDepth)
	if err != nil {
		return "", err
	}
	parsedChild, err := operation_setting.ParseCommissionRatesJSON(ratesJSON, maxDepth)
	if err != nil {
		return "", err
	}

	if cfg.EffectiveCommissionMode() == operation_setting.AffiliateCommissionModeDifferential {
		parentCap := EffectiveDifferentialCap(parent, 1, cfg)
		for _, r := range parsedChild {
			if r > parentCap+1e-9 {
				return "", ErrAgentRateExceeded
			}
		}
		if _, hasPrimary := parsedChild[1]; !hasPrimary {
			defaultChildCap := min(cfg.RateForDepth(childTier), operation_setting.AffiliateMaxSingleRate)
			if defaultChildCap > parentCap+1e-9 {
				parsedChild[1] = parentCap
				return marshalRateIntMap(parsedChild, maxDepth)
			}
		}
		return ratesJSON, nil
	}

	augmented := make(map[int]float64, maxDepth)
	for level, childRate := range parsedChild {
		parentCeiling := EffectiveFixedDepthRate(parent, level, cfg)
		if childRate > parentCeiling+1e-9 {
			return "", ErrAgentRateExceeded
		}
		augmented[level] = childRate
	}
	for depth := 1; depth <= maxDepth; depth++ {
		if _, ok := augmented[depth]; ok {
			continue
		}
		defaultRate := min(cfg.RateForDepth(depth), operation_setting.AffiliateMaxSingleRate)
		parentRate := EffectiveFixedDepthRate(parent, depth, cfg)
		if defaultRate > parentRate+1e-9 {
			augmented[depth] = parentRate
		}
	}
	return marshalRateIntMap(augmented, maxDepth)
}

// ClampChildRatesJSONForParent re-clamps a pre-configured invite code's granted
// commission rates against parent's current effective rates at registration time.
func ClampChildRatesJSONForParent(parent *AgentProfile, childTier int, grantRatesJSON string, cfg operation_setting.AffiliateSetting) (string, error) {
	if parent == nil {
		return "", nil
	}
	maxDepth := cfg.EffectiveMaxDepth()
	if strings.TrimSpace(grantRatesJSON) == "" {
		return ComputeCappedDefaultChildRatesJSON(parent, childTier, cfg)
	}
	parsed, err := operation_setting.ParseCommissionRatesJSON(grantRatesJSON, maxDepth)
	if err != nil || len(parsed) == 0 {
		return ComputeCappedDefaultChildRatesJSON(parent, childTier, cfg)
	}
	if cfg.EffectiveCommissionMode() == operation_setting.AffiliateCommissionModeDifferential {
		parentCap := EffectiveDifferentialCap(parent, 1, cfg)
		for k, v := range parsed {
			if v > parentCap {
				parsed[k] = parentCap
			}
		}
		if _, hasPrimary := parsed[1]; !hasPrimary {
			defaultChildCap := min(cfg.RateForDepth(childTier), operation_setting.AffiliateMaxSingleRate)
			if defaultChildCap > parentCap+1e-9 {
				parsed[1] = parentCap
			}
		}
		return marshalRateIntMap(parsed, maxDepth)
	}
	for k, v := range parsed {
		ceiling := EffectiveFixedDepthRate(parent, k, cfg)
		if v > ceiling {
			parsed[k] = ceiling
		}
	}
	for depth := 1; depth <= maxDepth; depth++ {
		if _, ok := parsed[depth]; ok {
			continue
		}
		defaultRate := min(cfg.RateForDepth(depth), operation_setting.AffiliateMaxSingleRate)
		parentRate := EffectiveFixedDepthRate(parent, depth, cfg)
		if defaultRate > parentRate+1e-9 {
			parsed[depth] = parentRate
		}
	}
	return marshalRateIntMap(parsed, maxDepth)
}

func loadAncestorStateTx(tx *gorm.DB, relations []AgentRelation) (map[int]*User, map[int]*AgentProfile, error) {
	ids := make([]int, 0, len(relations))
	for _, rel := range relations {
		ids = append(ids, rel.AncestorId)
	}
	var users []User
	if err := tx.Unscoped().
		Select("id", "username", "display_name", "status", "deleted_at", "aff_quota", "aff_history").
		Where("id IN ?", ids).Find(&users).Error; err != nil {
		return nil, nil, err
	}
	usersByID := make(map[int]*User, len(users))
	for i := range users {
		usersByID[users[i].Id] = &users[i]
	}

	var profiles []AgentProfile
	if err := tx.Where("user_id IN ?", ids).Find(&profiles).Error; err != nil {
		return nil, nil, err
	}
	profilesByID := make(map[int]*AgentProfile, len(profiles))
	for i := range profiles {
		profilesByID[profiles[i].UserId] = &profiles[i]
	}
	return usersByID, profilesByID, nil
}

func creditAffQuotaWithCapTx(tx *gorm.DB, userId int, amount int) (bool, error) {
	if amount <= 0 || amount > common.MaxWalletQuota {
		return false, nil
	}
	maxCurrent := common.MaxWalletQuota - amount
	res := tx.Model(&User{}).
		Where("id = ? AND aff_quota <= ? AND aff_history <= ?", userId, maxCurrent, maxCurrent).
		Updates(map[string]any{
			"aff_quota":   gorm.Expr("aff_quota + ?", amount),
			"aff_history": gorm.Expr("aff_history + ?", amount),
		})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}

func recordAndCreditCommissionTx(tx *gorm.DB, record AffiliateCommission, hasAgentProfile bool) (bool, error) {
	if record.CommissionQuota <= 0 || record.CommissionQuota > int64(common.MaxWalletQuota) {
		return false, nil
	}
	// Check idempotency before crediting wallet so retries never over-credit.
	var existing int64
	if err := tx.Model(&AffiliateCommission{}).
		Where("event_key = ? AND beneficiary_user_id = ?", record.EventKey, record.BeneficiaryUserId).
		Count(&existing).Error; err != nil {
		return false, err
	}
	if existing > 0 {
		return false, nil
	}

	// Verify wallet ceiling before persisting ledger row so a maxed-out ancestor
	// never breaks the customer's recharge transaction.
	credited, err := creditAffQuotaWithCapTx(tx, record.BeneficiaryUserId, int(record.CommissionQuota))
	if err != nil {
		return false, err
	}
	if !credited {
		common.SysError(common.LogText("skipped affiliate commission for user %d: wallet cap reached or user missing", record.BeneficiaryUserId))
		return false, nil
	}

	res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&record)
	if res.Error != nil {
		return false, res.Error
	}
	if res.RowsAffected == 0 {
		// Concurrent duplicate lost the race; revert the credit inside this tx.
		if err := tx.Model(&User{}).Where("id = ?", record.BeneficiaryUserId).Updates(map[string]any{
			"aff_quota":   gorm.Expr("aff_quota - ?", record.CommissionQuota),
			"aff_history": gorm.Expr("aff_history - ?", record.CommissionQuota),
		}).Error; err != nil {
			return false, err
		}
		return false, nil
	}

	if hasAgentProfile {
		if err := tx.Model(&AgentProfile{}).
			Where("user_id = ?", record.BeneficiaryUserId).
			Updates(map[string]any{
				"total_commission_quota": gorm.Expr("total_commission_quota + ?", record.CommissionQuota),
				"updated_at":             record.SettledAt,
			}).Error; err != nil {
			return false, err
		}
	}
	return true, nil
}

// RevokeUserAgentAssetsTx disables all active invite codes owned by userId and
// optionally disables their AgentProfile while keeping agent_relations intact.
func RevokeUserAgentAssetsTx(tx *gorm.DB, userId int, disableAgentProfile bool) error {
	if tx == nil || userId <= 0 {
		return nil
	}
	now := common.GetTimestamp()
	if tx.Migrator().HasTable(&InviteCode{}) {
		if err := tx.Model(&InviteCode{}).
			Where("owner_user_id = ? AND status = ?", userId, InviteCodeStatusEnabled).
			Updates(map[string]any{"status": InviteCodeStatusRevoked, "updated_at": now}).Error; err != nil {
			return err
		}
	}
	if disableAgentProfile && tx.Migrator().HasTable(&AgentProfile{}) {
		if err := tx.Model(&AgentProfile{}).
			Where("user_id = ? AND status <> ?", userId, AgentStatusDisabled).
			Updates(map[string]any{"status": AgentStatusDisabled, "updated_at": now}).Error; err != nil {
			return err
		}
	}
	if disableAgentProfile && tx.Migrator().HasTable(&AgentMember{}) {
		if err := tx.Model(&AgentMember{}).
			Where("agent_user_id = ? AND status = ?", userId, AgentMemberStatusActive).
			Updates(map[string]any{"status": AgentMemberStatusDisabled, "updated_at": now}).Error; err != nil {
			return err
		}
	}
	return nil
}

// IsDescendant reports whether descendantId lies anywhere beneath ancestorId.
func IsDescendant(ancestorId int, descendantId int) (bool, error) {
	if ancestorId <= 0 || descendantId <= 0 || ancestorId == descendantId {
		return false, nil
	}
	var count int64
	if err := DB.Model(&AgentRelation{}).
		Where("ancestor_id = ? AND descendant_id = ?", ancestorId, descendantId).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

var agentReparentMu sync.Mutex

const (
	agentReparentLockID   int64 = 724686219
	agentReparentLockName       = "rainuo_agent_reparent"
)

// WithAgentReparentTx runs fn inside a globally serialized transaction so
// concurrent reparenting operations cannot race past cycle checks on SQLite,
// MySQL, or PostgreSQL.
func WithAgentReparentTx(fn func(tx *gorm.DB) error) error {
	switch {
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		return DB.Connection(func(conn *gorm.DB) error {
			var acquired int
			if err := conn.Raw("SELECT GET_LOCK(?, 30)", agentReparentLockName).Row().Scan(&acquired); err != nil {
				return err
			}
			if acquired != 1 {
				return common.NewMessage("Agent hierarchy update is busy, please retry")
			}
			defer func() {
				var released int
				_ = conn.Raw("SELECT RELEASE_LOCK(?)", agentReparentLockName).Row().Scan(&released)
			}()
			return conn.Transaction(fn)
		})
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		return DB.Transaction(func(tx *gorm.DB) error {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", agentReparentLockID).Error; err != nil {
				return err
			}
			return fn(tx)
		})
	default:
		agentReparentMu.Lock()
		defer agentReparentMu.Unlock()
		return DB.Transaction(fn)
	}
}

// RebuildSubtreeRelationsTx atomically re-parents userId (and its entire
// descendant subtree) to newParentId (0 = detach to root), rejecting cycles and
// depth overflows, and reconciling closure edges, team counters, sub-agent
// parentage, tiers, and CanCreateSubAgent flags across the entire moved subtree.
func RebuildSubtreeRelationsTx(tx *gorm.DB, userId int, newParentId int) error {
	if tx == nil || userId <= 0 || newParentId < 0 {
		return common.NewMessage("Invalid parameters")
	}
	if userId == newParentId {
		return ErrAgentCycleDetected
	}
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", agentReparentLockID).Error; err != nil {
			return err
		}
	}

	// Collect all involved user IDs (userId, newParentId, userId's subtree,
	// userId's current ancestors, and newParentId's ancestors) and lock them in
	// ascending ID order to prevent deadlocks and race windows.
	var initialSubRels []AgentRelation
	if err := tx.Where("ancestor_id = ?", userId).Find(&initialSubRels).Error; err != nil {
		return err
	}
	var initialOldAncRels []AgentRelation
	if err := tx.Where("descendant_id = ?", userId).Find(&initialOldAncRels).Error; err != nil {
		return err
	}
	var initialNewAncRels []AgentRelation
	if newParentId > 0 {
		if err := tx.Where("descendant_id = ?", newParentId).Find(&initialNewAncRels).Error; err != nil {
			return err
		}
	}

	lockIDs := make([]int, 0, 2+len(initialSubRels)+len(initialOldAncRels)+len(initialNewAncRels))
	lockIDs = append(lockIDs, userId)
	if newParentId > 0 {
		lockIDs = append(lockIDs, newParentId)
	}
	for _, r := range initialSubRels {
		lockIDs = append(lockIDs, r.DescendantId)
	}
	for _, r := range initialOldAncRels {
		lockIDs = append(lockIDs, r.AncestorId)
	}
	for _, r := range initialNewAncRels {
		lockIDs = append(lockIDs, r.AncestorId)
	}
	slices.Sort(lockIDs)
	lockIDs = slices.Compact(lockIDs)

	var lockedUsers []User
	if err := lockForUpdate(tx).Where("id IN ?", lockIDs).Order("id asc").Find(&lockedUsers).Error; err != nil {
		return err
	}
	var targetUser, newParentUser *User
	for i := range lockedUsers {
		if lockedUsers[i].Id == userId {
			targetUser = &lockedUsers[i]
		}
		if lockedUsers[i].Id == newParentId {
			newParentUser = &lockedUsers[i]
		}
	}
	if targetUser == nil {
		return common.NewMessage("User does not exist")
	}
	if newParentId > 0 && newParentUser == nil {
		return common.NewMessage("Target inviter user does not exist")
	}

	// Re-read subtree after acquiring locks so cycle checks and depth calculations
	// reflect the authoritative locked state.
	var subRels []AgentRelation
	if err := tx.Where("ancestor_id = ?", userId).Find(&subRels).Error; err != nil {
		return err
	}
	subtreeDepth := make(map[int]int, len(subRels)+1)
	subtreeDepth[userId] = 0
	subtreeIDs := make([]int, 0, len(subRels)+1)
	subtreeIDs = append(subtreeIDs, userId)
	for _, rel := range subRels {
		subtreeDepth[rel.DescendantId] = rel.Depth
		subtreeIDs = append(subtreeIDs, rel.DescendantId)
	}

	// Cycle check: newParentId cannot be inside userId's existing subtree.
	if newParentId > 0 {
		if _, inSubtree := subtreeDepth[newParentId]; inSubtree {
			return ErrAgentCycleDetected
		}
	}

	now := common.GetTimestamp()
	var newAncestorIDs []int

	// Phase 1: update users.inviter_id and agent_relations closure when inviter changes
	// (or when a non-zero inviter's direct closure edge is missing).
	needsRelationRebuild := targetUser.InviterId != newParentId
	if !needsRelationRebuild && newParentId > 0 {
		var directEdgeCount int64
		if err := tx.Model(&AgentRelation{}).
			Where("ancestor_id = ? AND descendant_id = ? AND depth = 1", newParentId, userId).
			Count(&directEdgeCount).Error; err != nil {
			return err
		}
		if directEdgeCount == 0 {
			needsRelationRebuild = true
		}
	}

	if needsRelationRebuild {
		var oldAncRels []AgentRelation
		if err := tx.Where("descendant_id = ?", userId).Order("depth asc").Find(&oldAncRels).Error; err != nil {
			return err
		}
		oldAncestorIDs := make([]int, 0, len(oldAncRels))
		for _, rel := range oldAncRels {
			oldAncestorIDs = append(oldAncestorIDs, rel.AncestorId)
		}

		// Remove all external ancestor edges pointing into the subtree while keeping internal subtree edges.
		if err := tx.Where("descendant_id IN ? AND ancestor_id NOT IN ?", subtreeIDs, subtreeIDs).
			Delete(&AgentRelation{}).Error; err != nil {
			return err
		}

		oldInviterId := targetUser.InviterId
		if oldInviterId != newParentId {
			if err := tx.Model(&User{}).Where("id = ?", userId).Update("inviter_id", newParentId).Error; err != nil {
				return err
			}
			if oldInviterId > 0 {
				if err := tx.Model(&User{}).
					Where("id = ? AND aff_count > 0", oldInviterId).
					Update("aff_count", gorm.Expr("aff_count - ?", 1)).Error; err != nil {
					return err
				}
			}
		}

		subtreeSize := len(subtreeIDs)
		if len(oldAncestorIDs) > 0 {
			if err := decrementAgentTeamUsersTx(tx, oldAncestorIDs, subtreeSize, now); err != nil {
				return err
			}
		}

		newAncestorIDs = make([]int, 0)
		if newParentId > 0 {
			type ancDist struct {
				id   int
				dist int
			}
			var newParentAncs []AgentRelation
			if err := tx.Where("descendant_id = ?", newParentId).Order("depth asc").Find(&newParentAncs).Error; err != nil {
				return err
			}
			ancList := make([]ancDist, 0, len(newParentAncs)+1)
			ancList = append(ancList, ancDist{id: newParentId, dist: 1})
			newAncestorIDs = append(newAncestorIDs, newParentId)
			for _, rel := range newParentAncs {
				if _, inSubtree := subtreeDepth[rel.AncestorId]; inSubtree {
					return ErrAgentCycleDetected
				}
				ancList = append(ancList, ancDist{id: rel.AncestorId, dist: rel.Depth + 1})
				newAncestorIDs = append(newAncestorIDs, rel.AncestorId)
			}

			newEdges := make([]AgentRelation, 0, len(ancList)*len(subtreeIDs))
			for _, nodeID := range subtreeIDs {
				relDepth := subtreeDepth[nodeID]
				for _, anc := range ancList {
					totalDepth := anc.dist + relDepth
					if totalDepth > MaxAgentLineageDepth {
						continue
					}
					newEdges = append(newEdges, AgentRelation{
						AncestorId:   anc.id,
						DescendantId: nodeID,
						Depth:        totalDepth,
						CreatedAt:    now,
					})
				}
			}
			for start := 0; start < len(newEdges); start += 500 {
				end := min(start+500, len(newEdges))
				chunk := newEdges[start:end]
				if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&chunk).Error; err != nil {
					return err
				}
			}

			if oldInviterId != newParentId {
				if err := tx.Model(&User{}).Where("id = ?", newParentId).
					Update("aff_count", gorm.Expr("aff_count + ?", 1)).Error; err != nil {
					return err
				}
			}
			if err := tx.Model(&AgentProfile{}).
				Where("user_id IN ?", newAncestorIDs).
				Updates(map[string]any{
					"total_team_users": gorm.Expr("total_team_users + ?", subtreeSize),
					"updated_at":       now,
				}).Error; err != nil {
				return err
			}
		}
	} else {
		var existingAncs []AgentRelation
		if err := tx.Where("descendant_id = ?", userId).Order("depth asc").Find(&existingAncs).Error; err != nil {
			return err
		}
		newAncestorIDs = make([]int, 0, len(existingAncs))
		for _, rel := range existingAncs {
			newAncestorIDs = append(newAncestorIDs, rel.AncestorId)
		}
	}

	// Phase 2: reconcile ALL AgentProfiles inside subtreeIDs (even when userId
	// itself is not an agent or when targetUser.InviterId already matched
	// newParentId), enforcing max_agent_depth and clamping CanCreateSubAgent.
	var subtreeAgents []AgentProfile
	if err := lockForUpdate(tx).Where("user_id IN ?", subtreeIDs).Order("id asc").Find(&subtreeAgents).Error; err != nil {
		return err
	}
	if len(subtreeAgents) == 0 {
		return nil
	}

	cfg := operation_setting.SnapshotAffiliateSetting()
	maxDepth := cfg.EffectiveMaxDepth()

	nearestAncAgentId := 0
	nearestAncAgentTier := 0
	if len(newAncestorIDs) > 0 {
		var ancProfiles []AgentProfile
		if err := tx.Where("user_id IN ?", newAncestorIDs).Find(&ancProfiles).Error; err != nil {
			return err
		}
		ancProfileMap := make(map[int]AgentProfile, len(ancProfiles))
		for _, p := range ancProfiles {
			ancProfileMap[p.UserId] = p
		}
		for _, ancID := range newAncestorIDs {
			if p, ok := ancProfileMap[ancID]; ok {
				nearestAncAgentId = p.UserId
				nearestAncAgentTier = p.Tier
				break
			}
		}
	}

	// Sort subtreeAgents top-down by relative depth from userId so parent agents
	// inside the subtree are always resolved before their descendant sub-agents.
	slices.SortFunc(subtreeAgents, func(a, b AgentProfile) int {
		da, db := subtreeDepth[a.UserId], subtreeDepth[b.UserId]
		if da != db {
			return da - db
		}
		return a.Id - b.Id
	})

	subtreeAgentIDs := make([]int, 0, len(subtreeAgents))
	for _, a := range subtreeAgents {
		subtreeAgentIDs = append(subtreeAgentIDs, a.UserId)
	}
	var internalAgentEdges []AgentRelation
	if len(subtreeAgentIDs) > 1 {
		if err := tx.Where("ancestor_id IN ? AND descendant_id IN ?", subtreeAgentIDs, subtreeAgentIDs).
			Order("depth asc").Find(&internalAgentEdges).Error; err != nil {
			return err
		}
	}
	nearestInternalParent := make(map[int]int, len(subtreeAgents))
	for _, edge := range internalAgentEdges {
		if _, already := nearestInternalParent[edge.DescendantId]; !already {
			nearestInternalParent[edge.DescendantId] = edge.AncestorId
		}
	}

	newParentByUser := make(map[int]int, len(subtreeAgents))
	newTierByUser := make(map[int]int, len(subtreeAgents))
	newCanCreateByUser := make(map[int]bool, len(subtreeAgents))
	subAgentDeltas := make(map[int]int)

	for _, a := range subtreeAgents {
		var nextParent, nextTier int
		if internalParent, ok := nearestInternalParent[a.UserId]; ok {
			nextParent = internalParent
			nextTier = newTierByUser[internalParent] + 1
		} else {
			nextParent = nearestAncAgentId
			nextTier = nearestAncAgentTier + 1
		}
		if nextTier > maxDepth {
			return ErrAgentDepthExceeded
		}
		aCopy := a
		aCopy.Tier = nextTier
		nextCanCreate := a.CanCreateSubAgent && nextTier < EffectiveAgentMaxSubDepth(&aCopy, cfg)

		newParentByUser[a.UserId] = nextParent
		newTierByUser[a.UserId] = nextTier
		newCanCreateByUser[a.UserId] = nextCanCreate

		if a.ParentAgentId != nextParent {
			if a.ParentAgentId > 0 {
				subAgentDeltas[a.ParentAgentId]--
			}
			if nextParent > 0 {
				subAgentDeltas[nextParent]++
			}
		}
	}

	for _, a := range subtreeAgents {
		nextParent := newParentByUser[a.UserId]
		nextTier := newTierByUser[a.UserId]
		nextCanCreate := newCanCreateByUser[a.UserId]
		if a.ParentAgentId == nextParent && a.Tier == nextTier && a.CanCreateSubAgent == nextCanCreate {
			continue
		}
		if err := tx.Model(&AgentProfile{}).Where("id = ?", a.Id).Updates(map[string]any{
			"parent_agent_id":      nextParent,
			"tier":                 nextTier,
			"can_create_sub_agent": nextCanCreate,
			"updated_at":           now,
		}).Error; err != nil {
			return err
		}
	}

	if len(subAgentDeltas) > 0 {
		deltaUserIDs := make([]int, 0, len(subAgentDeltas))
		for uid, delta := range subAgentDeltas {
			if delta != 0 {
				deltaUserIDs = append(deltaUserIDs, uid)
			}
		}
		slices.Sort(deltaUserIDs)
		if len(deltaUserIDs) > 0 {
			var lockedParents []AgentProfile
			if err := lockForUpdate(tx).Where("user_id IN ?", deltaUserIDs).Order("id asc").Find(&lockedParents).Error; err != nil {
				return err
			}
			for _, uid := range deltaUserIDs {
				delta := subAgentDeltas[uid]
				if delta > 0 {
					if err := tx.Model(&AgentProfile{}).Where("user_id = ?", uid).Updates(map[string]any{
						"total_sub_agents": gorm.Expr("total_sub_agents + ?", delta),
						"updated_at":       now,
					}).Error; err != nil {
						return err
					}
				} else {
					dec := -delta
					if err := tx.Model(&AgentProfile{}).Where("user_id = ?", uid).Updates(map[string]any{
						"total_sub_agents": gorm.Expr("CASE WHEN total_sub_agents > ? THEN total_sub_agents - ? ELSE 0 END", dec, dec),
						"updated_at":       now,
					}).Error; err != nil {
						return err
					}
				}
			}
		}
	}

	return nil
}

func decrementAgentTeamUsersTx(tx *gorm.DB, userIDs []int, delta int, now int64) error {
	if len(userIDs) == 0 || delta <= 0 {
		return nil
	}
	var profiles []AgentProfile
	if err := lockForUpdate(tx).Where("user_id IN ?", userIDs).Order("id asc").Find(&profiles).Error; err != nil {
		return err
	}
	if len(profiles) == 0 {
		return nil
	}
	return tx.Model(&AgentProfile{}).
		Where("user_id IN ?", userIDs).
		Updates(map[string]any{
			"total_team_users": gorm.Expr("CASE WHEN total_team_users > ? THEN total_team_users - ? ELSE 0 END", delta, delta),
			"updated_at":       now,
		}).Error
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes])
}

// ReverseAffiliateCommissionTx reverses a settled commission ledger entry,
// clawing back from aff_quota (and optionally wallet quota on shortfall) and
// reconciling aff_history and agent total_commission_quota.
func ReverseAffiliateCommissionTx(tx *gorm.DB, commissionId int, reason string, deductWalletOnShortfall bool) (*CommissionReversalResult, error) {
	if tx == nil || commissionId <= 0 {
		return nil, ErrAffiliateCommissionNotFound
	}
	var comm AffiliateCommission
	if err := lockForUpdate(tx).Where("id = ?", commissionId).First(&comm).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrAffiliateCommissionNotFound
		}
		return nil, err
	}
	if comm.Status == AffiliateCommissionStatusReversed {
		return nil, ErrAffiliateCommissionAlreadyReverse
	}
	if comm.Status != AffiliateCommissionStatusSettled {
		return nil, common.NewMessage("Only settled commissions can be reversed")
	}

	var beneficiary User
	if err := lockForUpdate(tx).Unscoped().Where("id = ?", comm.BeneficiaryUserId).First(&beneficiary).Error; err != nil {
		return nil, err
	}

	amount := comm.CommissionQuota
	now := common.GetTimestamp()
	var deductAff, deductWallet, unrecovered int64

	if comm.SourceType == AffiliateSourceRegisterInvitee {
		// Invitee registration bonuses are credited directly to users.quota
		// (never aff_quota, aff_history, or agent total_commission_quota).
		deductWallet = min(int64(max(beneficiary.Quota, 0)), amount)
		unrecovered = amount - deductWallet
		if deductWallet > 0 {
			if err := tx.Model(&User{}).Unscoped().Where("id = ?", beneficiary.Id).
				Update("quota", int(max(int64(beneficiary.Quota)-deductWallet, 0))).Error; err != nil {
				return nil, err
			}
		}
	} else {
		deductAff = min(int64(max(beneficiary.AffQuota, 0)), amount)
		shortfall := amount - deductAff
		if shortfall > 0 && deductWalletOnShortfall {
			deductWallet = min(int64(max(beneficiary.Quota, 0)), shortfall)
		}
		unrecovered = amount - deductAff - deductWallet

		nextAffQuota := max(int64(beneficiary.AffQuota)-deductAff, 0)
		nextAffHistory := max(int64(beneficiary.AffHistoryQuota)-amount, 0)
		userUpdates := map[string]any{
			"aff_quota":   int(nextAffQuota),
			"aff_history": int(nextAffHistory),
		}
		if deductWallet > 0 {
			userUpdates["quota"] = int(max(int64(beneficiary.Quota)-deductWallet, 0))
		}
		if err := tx.Model(&User{}).Unscoped().Where("id = ?", beneficiary.Id).Updates(userUpdates).Error; err != nil {
			return nil, err
		}

		var agent AgentProfile
		agentErr := lockForUpdate(tx).Where("user_id = ?", beneficiary.Id).First(&agent).Error
		if agentErr != nil && !errors.Is(agentErr, gorm.ErrRecordNotFound) {
			return nil, agentErr
		}
		if agentErr == nil {
			if err := tx.Model(&AgentProfile{}).Where("id = ?", agent.Id).Updates(map[string]any{
				"total_commission_quota": gorm.Expr("CASE WHEN total_commission_quota > ? THEN total_commission_quota - ? ELSE 0 END", amount, amount),
				"updated_at":             now,
			}).Error; err != nil {
				return nil, err
			}
		}
	}

	trimmedReason := strings.TrimSpace(reason)
	nextRemark := comm.Remark
	if trimmedReason != "" {
		if nextRemark != "" {
			nextRemark += " | "
		}
		nextRemark += "reversed: " + trimmedReason
		nextRemark = truncateRunes(nextRemark, 255)
	}
	if err := tx.Model(&AffiliateCommission{}).Where("id = ?", comm.Id).Updates(map[string]any{
		"status": AffiliateCommissionStatusReversed,
		"remark": nextRemark,
	}).Error; err != nil {
		return nil, err
	}

	return &CommissionReversalResult{
		CommissionId:        comm.Id,
		BeneficiaryUserId:   comm.BeneficiaryUserId,
		CommissionQuota:     amount,
		DeductedAffQuota:    deductAff,
		DeductedWalletQuota: deductWallet,
		UnrecoveredQuota:    unrecovered,
	}, nil
}

func getAgentProfileByUserIdTx(tx *gorm.DB, userId int) (*AgentProfile, error) {
	if userId <= 0 {
		return nil, nil
	}
	var profile AgentProfile
	if err := tx.Where("user_id = ?", userId).First(&profile).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &profile, nil
}

// GetAgentProfileByUserId loads a user's AgentProfile, or (nil, nil) if none exists.
func GetAgentProfileByUserId(userId int) (*AgentProfile, error) {
	return getAgentProfileByUserIdTx(DB, userId)
}

// GetInviteCodeById loads an invite code by primary key.
func GetInviteCodeById(id int) (*InviteCode, error) {
	if id <= 0 {
		return nil, ErrInviteCodeNotFound
	}
	var code InviteCode
	if err := DB.Where("id = ?", id).First(&code).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInviteCodeNotFound
		}
		return nil, err
	}
	return &code, nil
}

// SyncCreditUserQuotaCache exposes Redis wallet quota cache credit sync for
// post-commit service callers (e.g. enterprise quota allocation).
func SyncCreditUserQuotaCache(userId int, quota int, operation string) {
	syncCreditUserQuotaCache(userId, quota, operation)
}

// SyncDebitUserQuotaCache exposes Redis wallet quota cache debit sync for
// post-commit service callers (e.g. commission reversal wallet clawbacks and quota allocation).
func SyncDebitUserQuotaCache(userId int, quota int, operation string) {
	if quota <= 0 || !common.RedisEnabled {
		return
	}
	if err := cacheDecrUserQuota(userId, int64(quota)); err != nil {
		common.SysLog(common.LogText("failed to decrease user quota cache after %s: %s", operation, err.Error()))
	}
}
