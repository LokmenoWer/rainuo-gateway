package model

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"gorm.io/gorm"
)

// Application lifecycle statuses.
const (
	AgentApplicationStatusPending  = "pending"
	AgentApplicationStatusApproved = "approved"
	AgentApplicationStatusRejected = "rejected"
)

// Enterprise team member roles and statuses.
const (
	AgentMemberRoleOwner   = "owner"
	AgentMemberRoleManager = "manager"
	AgentMemberRoleSales   = "sales"
	AgentMemberRoleFinance = "finance"

	AgentMemberStatusActive   = 1
	AgentMemberStatusDisabled = 2
)

// Quota allocation source pools and statuses.
const (
	QuotaAllocationPoolWallet   = "wallet"
	QuotaAllocationPoolAffQuota = "aff_quota"

	QuotaAllocationStatusCompleted = 1
)

// Payout statuses, invoice types, and invoice statuses.
const (
	AffiliatePayoutStatusPending   = "pending"
	AffiliatePayoutStatusApproved  = "approved"
	AffiliatePayoutStatusPaid      = "paid"
	AffiliatePayoutStatusRejected  = "rejected"
	AffiliatePayoutStatusCancelled = "cancelled"

	AffiliateInvoiceTypeNone       = "none"
	AffiliateInvoiceTypeVATNormal  = "vat_normal"
	AffiliateInvoiceTypeVATSpecial = "vat_special"

	AffiliateInvoiceStatusNotRequired = "not_required"
	AffiliateInvoiceStatusPending     = "pending"
	AffiliateInvoiceStatusReceived    = "received"
)

// Enterprise outbound webhook event names.
const (
	AffiliateWebhookEventInviteRegistered    = "invite.registered"
	AffiliateWebhookEventCommissionSettled   = "commission.settled"
	AffiliateWebhookEventPayoutUpdated       = "payout.updated"
	AffiliateWebhookEventAllocationCompleted = "allocation.completed"
	AffiliateWebhookEventPing                = "webhook.ping"
)

// Enterprise & payout user-facing errors.
var (
	ErrAgentApplicationNotFound         error = common.NewMessage("Agent application not found")
	ErrAgentApplicationPendingExists    error = common.NewMessage("You already have a pending agent application")
	ErrAgentApplicationAlreadyReviewed  error = common.NewMessage("This agent application has already been reviewed")
	ErrAgentMemberNotFound              error = common.NewMessage("Enterprise team member not found")
	ErrAgentMemberSeatLimitReached      error = common.NewMessage("Maximum enterprise team seat limit reached")
	ErrAgentEnterpriseRequired          error = common.NewMessage("This feature requires an active enterprise agent account")
	ErrAffiliatePayoutNotFound          error = common.NewMessage("Payout request not found")
	ErrAffiliatePayoutInvalidTransition error = common.NewMessage("Invalid payout status transition")
	ErrAffiliatePayoutInsufficientQuota error = common.NewMessage("Available affiliate reward balance is insufficient")
	ErrAffiliatePayoutInvoiceRequired   error = common.NewMessage("Invoice must be confirmed as received before marking this corporate payout as paid")
	ErrQuotaAllocationDisabled          error = common.NewMessage("Enterprise quota allocation is currently disabled")
	ErrQuotaAllocationCapExceeded       error = common.NewMessage("Quota allocation exceeds configured single or daily limit")
	ErrQuotaAllocationInsufficientQuota error = common.NewMessage("Insufficient balance in selected source pool for quota allocation")
	ErrQuotaAllocationTargetInvalid     error = common.NewMessage("Target user must be an active member in your downline network")
)

// IsValidDelegatedMemberRole reports whether role is an assignable delegated enterprise seat role.
func IsValidDelegatedMemberRole(role string) bool {
	switch strings.TrimSpace(role) {
	case AgentMemberRoleManager, AgentMemberRoleSales, AgentMemberRoleFinance:
		return true
	default:
		return false
	}
}

// IsValidInvoiceType reports whether invoiceType is a supported invoice type.
func IsValidInvoiceType(invoiceType string) bool {
	switch strings.TrimSpace(invoiceType) {
	case AffiliateInvoiceTypeNone, AffiliateInvoiceTypeVATNormal, AffiliateInvoiceTypeVATSpecial:
		return true
	default:
		return false
	}
}

// IsValidInvoiceStatus reports whether invoiceStatus is a valid invoice tracking state.
func IsValidInvoiceStatus(invoiceStatus string) bool {
	switch strings.TrimSpace(invoiceStatus) {
	case AffiliateInvoiceStatusNotRequired, AffiliateInvoiceStatusPending, AffiliateInvoiceStatusReceived:
		return true
	default:
		return false
	}
}

// IsValidAffiliateWebhookEvent reports whether evt is a subscribable enterprise webhook event.
func IsValidAffiliateWebhookEvent(evt string) bool {
	switch strings.TrimSpace(evt) {
	case AffiliateWebhookEventInviteRegistered,
		AffiliateWebhookEventCommissionSettled,
		AffiliateWebhookEventPayoutUpdated,
		AffiliateWebhookEventAllocationCompleted:
		return true
	default:
		return false
	}
}

// AgentApplication records self-service Personal onboarding and Enterprise KYB
// onboarding or Personal -> Enterprise upgrade applications.
type AgentApplication struct {
	Id                    int    `json:"id"`
	UserId                int    `json:"user_id" gorm:"column:user_id;type:int;not null;index:idx_agent_app_user_status,priority:1"`
	ApplyType             string `json:"apply_type" gorm:"column:apply_type;type:varchar(24);not null;index"`
	IsUpgrade             bool   `json:"is_upgrade" gorm:"column:is_upgrade"`
	Status                string `json:"status" gorm:"column:status;type:varchar(24);not null;default:'pending';index:idx_agent_app_user_status,priority:2;index"`
	CompanyName           string `json:"company_name" gorm:"column:company_name;type:varchar(128);default:''"`
	TaxId                 string `json:"tax_id" gorm:"column:tax_id;type:varchar(64);default:''"`
	ContactName           string `json:"contact_name" gorm:"column:contact_name;type:varchar(64);default:''"`
	ContactPhone          string `json:"contact_phone" gorm:"column:contact_phone;type:varchar(32);default:''"`
	ContactEmail          string `json:"contact_email" gorm:"column:contact_email;type:varchar(128);default:''"`
	BusinessScope         string `json:"business_scope" gorm:"column:business_scope;type:varchar(255);default:''"`
	ExpectedMonthlyVolume string `json:"expected_monthly_volume" gorm:"column:expected_monthly_volume;type:varchar(64);default:''"`
	BrandName             string `json:"brand_name" gorm:"column:brand_name;type:varchar(100);default:''"`
	BrandLogoURL          string `json:"brand_logo_url" gorm:"column:brand_logo_url;type:varchar(512);default:''"`
	BrandWelcomeText      string `json:"brand_welcome_text" gorm:"column:brand_welcome_text;type:varchar(255);default:''"`
	BrandSupportContact   string `json:"brand_support_contact" gorm:"column:brand_support_contact;type:varchar(128);default:''"`
	SettlementBankName    string `json:"settlement_bank_name" gorm:"column:settlement_bank_name;type:varchar(128);default:''"`
	SettlementBankBranch  string `json:"settlement_bank_branch" gorm:"column:settlement_bank_branch;type:varchar(128);default:''"`
	SettlementBankAccount string `json:"settlement_bank_account" gorm:"column:settlement_bank_account;type:varchar(128);default:''"`
	SettlementAccountName string `json:"settlement_account_name" gorm:"column:settlement_account_name;type:varchar(128);default:''"`
	InvoiceType           string `json:"invoice_type" gorm:"column:invoice_type;type:varchar(24);default:'none'"`
	Remark                string `json:"remark" gorm:"column:remark;type:varchar(500);default:''"`
	ReviewedBy            int    `json:"reviewed_by" gorm:"column:reviewed_by;type:int;default:0"`
	ReviewedAt            int64  `json:"reviewed_at" gorm:"column:reviewed_at;type:bigint;default:0"`
	ReviewNote            string `json:"review_note" gorm:"column:review_note;type:varchar(255);default:''"`
	CreatedAt             int64  `json:"created_at" gorm:"column:created_at;type:bigint;default:0;index"`
	UpdatedAt             int64  `json:"updated_at" gorm:"column:updated_at;type:bigint;default:0"`
}

func (AgentApplication) TableName() string {
	return "agent_applications"
}

// AgentMember grants delegated multi-seat operator permissions on an enterprise
// agent workspace (agent_profiles.user_id is implicitly owner).
type AgentMember struct {
	Id           int    `json:"id"`
	AgentUserId  int    `json:"agent_user_id" gorm:"column:agent_user_id;type:int;not null;uniqueIndex:idx_agent_member_pair,priority:1;index"`
	MemberUserId int    `json:"member_user_id" gorm:"column:member_user_id;type:int;not null;uniqueIndex:idx_agent_member_pair,priority:2;index"`
	Role         string `json:"role" gorm:"column:role;type:varchar(24);not null;default:'sales';index"`
	Status       int    `json:"status" gorm:"column:status;type:int;not null;default:1;index"`
	Remark       string `json:"remark" gorm:"column:remark;type:varchar(255);default:''"`
	AddedBy      int    `json:"added_by" gorm:"column:added_by;type:int;not null;default:0"`
	CreatedAt    int64  `json:"created_at" gorm:"column:created_at;type:bigint;default:0"`
	UpdatedAt    int64  `json:"updated_at" gorm:"column:updated_at;type:bigint;default:0"`
}

func (AgentMember) TableName() string {
	return "agent_members"
}

// AgentQuotaAllocation is the immutable audit ledger of enterprise-to-downline
// API quota distributions.
type AgentQuotaAllocation struct {
	Id             int    `json:"id"`
	AllocationNo   string `json:"allocation_no" gorm:"column:allocation_no;type:varchar(40);not null;uniqueIndex"`
	AgentUserId    int    `json:"agent_user_id" gorm:"column:agent_user_id;type:int;not null;index:idx_agent_alloc_agent_time,priority:1;uniqueIndex:idx_agent_alloc_idem,priority:1"`
	OperatorUserId int    `json:"operator_user_id" gorm:"column:operator_user_id;type:int;not null;default:0;index"`
	TargetUserId   int    `json:"target_user_id" gorm:"column:target_user_id;type:int;not null;index"`
	SourcePool     string `json:"source_pool" gorm:"column:source_pool;type:varchar(24);not null;default:'wallet'"`
	QuotaAmount    int64  `json:"quota_amount" gorm:"column:quota_amount;type:bigint;not null"`
	IdempotencyKey string `json:"idempotency_key" gorm:"column:idempotency_key;type:varchar(64);not null;uniqueIndex:idx_agent_alloc_idem,priority:2"`
	Status         int    `json:"status" gorm:"column:status;type:int;not null;default:1;index"`
	Remark         string `json:"remark" gorm:"column:remark;type:varchar(255);default:''"`
	CreatedAt      int64  `json:"created_at" gorm:"column:created_at;type:bigint;default:0;index:idx_agent_alloc_agent_time,priority:2"`
}

func (AgentQuotaAllocation) TableName() string {
	return "agent_quota_allocations"
}

// AffiliatePayout is the unified settlement & corporate invoicing ledger for
// both Personal payouts and Enterprise corporate disbursements.
type AffiliatePayout struct {
	Id                int     `json:"id"`
	PayoutNo          string  `json:"payout_no" gorm:"column:payout_no;type:varchar(40);not null;uniqueIndex"`
	UserId            int     `json:"user_id" gorm:"column:user_id;type:int;not null;index:idx_aff_payout_user_status,priority:1"`
	SubmittedByUserId int     `json:"submitted_by_user_id" gorm:"column:submitted_by_user_id;type:int;not null;default:0"`
	AgentType         string  `json:"agent_type" gorm:"column:agent_type;type:varchar(24);not null;default:'personal';index"`
	QuotaAmount       int64   `json:"quota_amount" gorm:"column:quota_amount;type:bigint;not null"`
	FeeQuota          int64   `json:"fee_quota" gorm:"column:fee_quota;type:bigint;default:0"`
	CashAmount        float64 `json:"cash_amount" gorm:"column:cash_amount;default:0"`
	Currency          string  `json:"currency" gorm:"column:currency;type:varchar(16);not null;default:'USD'"`
	PayoutMethod      string  `json:"payout_method" gorm:"column:payout_method;type:varchar(32);not null;index"`
	AccountName       string  `json:"account_name" gorm:"column:account_name;type:varchar(128);not null"`
	AccountNo         string  `json:"account_no" gorm:"column:account_no;type:varchar(128);not null"`
	BankName          string  `json:"bank_name" gorm:"column:bank_name;type:varchar(128);default:''"`
	BankBranch        string  `json:"bank_branch" gorm:"column:bank_branch;type:varchar(128);default:''"`
	InvoiceType       string  `json:"invoice_type" gorm:"column:invoice_type;type:varchar(24);not null;default:'none'"`
	InvoiceTitle      string  `json:"invoice_title" gorm:"column:invoice_title;type:varchar(128);default:''"`
	InvoiceTaxId      string  `json:"invoice_tax_id" gorm:"column:invoice_tax_id;type:varchar(64);default:''"`
	InvoiceStatus     string  `json:"invoice_status" gorm:"column:invoice_status;type:varchar(24);not null;default:'not_required';index"`
	InvoiceNo         string  `json:"invoice_no" gorm:"column:invoice_no;type:varchar(64);default:''"`
	Status            string  `json:"status" gorm:"column:status;type:varchar(24);not null;default:'pending';index:idx_aff_payout_user_status,priority:2;index"`
	UserRemark        string  `json:"user_remark" gorm:"column:user_remark;type:varchar(255);default:''"`
	ReviewNote        string  `json:"review_note" gorm:"column:review_note;type:varchar(255);default:''"`
	PaymentReference  string  `json:"payment_reference" gorm:"column:payment_reference;type:varchar(128);default:''"`
	ReviewedBy        int     `json:"reviewed_by" gorm:"column:reviewed_by;type:int;default:0"`
	ReviewedAt        int64   `json:"reviewed_at" gorm:"column:reviewed_at;type:bigint;default:0"`
	PaidBy            int     `json:"paid_by" gorm:"column:paid_by;type:int;default:0"`
	PaidAt            int64   `json:"paid_at" gorm:"column:paid_at;type:bigint;default:0"`
	CreatedAt         int64   `json:"created_at" gorm:"column:created_at;type:bigint;default:0;index"`
	UpdatedAt         int64   `json:"updated_at" gorm:"column:updated_at;type:bigint;default:0"`
}

func (AffiliatePayout) TableName() string {
	return "affiliate_payouts"
}

// EffectiveAgentMaxInviteCodes resolves the effective invite code cap for an agent.
func EffectiveAgentMaxInviteCodes(agent *AgentProfile, cfg operation_setting.AffiliateSetting) int {
	if agent != nil && agent.MaxInviteCodes > 0 {
		return min(agent.MaxInviteCodes, operation_setting.AffiliateEnterpriseMaxCodesLimit)
	}
	if agent != nil && agent.EffectiveAgentType() == AgentTypeEnterprise {
		return cfg.EffectiveEnterpriseMaxCodes()
	}
	return cfg.EffectiveMaxCodesPerAgent()
}

// EffectiveAgentMaxTeamSeats resolves the effective multi-seat limit for an enterprise agent.
func EffectiveAgentMaxTeamSeats(agent *AgentProfile, cfg operation_setting.AffiliateSetting) int {
	if agent == nil || agent.EffectiveAgentType() != AgentTypeEnterprise {
		return 0
	}
	if agent.MaxTeamSeats > 0 {
		return min(agent.MaxTeamSeats, operation_setting.AffiliateEnterpriseMaxSeatsLimit)
	}
	return cfg.EffectiveEnterpriseMaxSeats()
}

// EffectiveAgentAllocationSingleCap resolves the per-allocation cap (0 = unlimited).
func EffectiveAgentAllocationSingleCap(agent *AgentProfile, cfg operation_setting.AffiliateSetting) int64 {
	if agent != nil && agent.AllocationSingleCap > 0 {
		return min(agent.AllocationSingleCap, int64(common.MaxWalletQuota))
	}
	return cfg.EffectiveEnterpriseAllocationSingleCap()
}

// EffectiveAgentAllocationDailyCap resolves the daily allocation cap (0 = unlimited).
func EffectiveAgentAllocationDailyCap(agent *AgentProfile, cfg operation_setting.AffiliateSetting) int64 {
	if agent != nil && agent.AllocationDailyCap > 0 {
		return min(agent.AllocationDailyCap, int64(common.MaxWalletQuota))
	}
	return cfg.EffectiveEnterpriseAllocationDailyCap()
}

// LockForUpdate exposes dialect-aware row locking (FOR UPDATE on MySQL/PostgreSQL,
// no-op on SQLite) for transactional service operations.
func LockForUpdate(tx *gorm.DB) *gorm.DB {
	return lockForUpdate(tx)
}

// GenerateAffiliateOrderNo creates a human-readable order number with UTC date prefix.
func GenerateAffiliateOrderNo(prefix string) string {
	datePart := time.Now().UTC().Format("20060102")
	return fmt.Sprintf("%s%s%s", prefix, datePart, strings.ToUpper(common.GetRandomString(8)))
}

// CreatePayoutEscrowTx atomically locks the beneficiary's user row (and agent
// profile row if present, preserving users -> agent_profiles lock order),
// verifies active status & agent type, deducts payout.QuotaAmount from
// users.aff_quota into escrow, and persists payout.
func CreatePayoutEscrowTx(tx *gorm.DB, payout *AffiliatePayout) error {
	if tx == nil || payout == nil || payout.UserId <= 0 || payout.QuotaAmount <= 0 || payout.QuotaAmount > int64(common.MaxWalletQuota) {
		return common.NewMessage("Invalid parameters")
	}

	var user User
	if err := lockForUpdate(tx).Where("id = ?", payout.UserId).First(&user).Error; err != nil {
		return err
	}
	if user.Status != common.UserStatusEnabled {
		return ErrInviteOwnerDisabled
	}

	// Lock AgentProfile (if present) after User to prevent freeze/upgrade TOCTOU races.
	var agent AgentProfile
	agentErr := lockForUpdate(tx).Where("user_id = ?", payout.UserId).First(&agent).Error
	if agentErr == nil {
		if agent.Status != AgentStatusActive {
			return ErrAgentNotAuthorized
		}
		if agent.EffectiveAgentType() != payout.AgentType {
			return ErrAgentNotAuthorized
		}
	} else if !errors.Is(agentErr, gorm.ErrRecordNotFound) {
		return agentErr
	} else if payout.AgentType == AgentTypeEnterprise {
		return ErrAgentEnterpriseRequired
	}

	if int64(user.AffQuota) < payout.QuotaAmount {
		return ErrAffiliatePayoutInsufficientQuota
	}

	res := tx.Model(&User{}).
		Where("id = ? AND aff_quota >= ?", payout.UserId, payout.QuotaAmount).
		Update("aff_quota", gorm.Expr("aff_quota - ?", payout.QuotaAmount))
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrAffiliatePayoutInsufficientQuota
	}
	return tx.Create(payout).Error
}

// PayoutTransitionOptions supplies metadata when transitioning a payout's state.
type PayoutTransitionOptions struct {
	ActorUserId            int
	ReviewNote             string
	PaymentReference       string
	InvoiceStatus          string
	InvoiceNo              string
	ConfirmInvoiceReceived bool
	RequireEnterpriseInv   bool
}

// TransitionPayoutStatusTx atomically advances a payout through its state machine
// and refunds escrowed quota back to users.aff_quota on cancellation or rejection.
func TransitionPayoutStatusTx(
	tx *gorm.DB,
	payoutId int,
	expectedOwnerId int,
	nextStatus string,
	opts PayoutTransitionOptions,
) (*AffiliatePayout, error) {
	if tx == nil || payoutId <= 0 {
		return nil, ErrAffiliatePayoutNotFound
	}

	var payout AffiliatePayout
	if err := lockForUpdate(tx).Where("id = ?", payoutId).First(&payout).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrAffiliatePayoutNotFound
		}
		return nil, err
	}
	if expectedOwnerId > 0 && payout.UserId != expectedOwnerId {
		return nil, ErrAffiliatePayoutNotFound
	}

	now := common.GetTimestamp()
	updates := map[string]any{"updated_at": now}
	shouldRefund := false

	switch nextStatus {
	case AffiliatePayoutStatusCancelled:
		if payout.Status != AffiliatePayoutStatusPending {
			return nil, ErrAffiliatePayoutInvalidTransition
		}
		shouldRefund = true
		if note := strings.TrimSpace(opts.ReviewNote); note != "" {
			updates["review_note"] = truncateRunes(note, 255)
			payout.ReviewNote = truncateRunes(note, 255)
		}
	case AffiliatePayoutStatusApproved:
		if payout.Status != AffiliatePayoutStatusPending {
			return nil, ErrAffiliatePayoutInvalidTransition
		}
		updates["reviewed_by"] = opts.ActorUserId
		updates["reviewed_at"] = now
		payout.ReviewedBy = opts.ActorUserId
		payout.ReviewedAt = now
		if note := strings.TrimSpace(opts.ReviewNote); note != "" {
			updates["review_note"] = truncateRunes(note, 255)
			payout.ReviewNote = truncateRunes(note, 255)
		}
		if opts.InvoiceStatus != "" {
			if !IsValidInvoiceStatus(opts.InvoiceStatus) {
				return nil, common.NewMessage("Invalid invoice status")
			}
			updates["invoice_status"] = opts.InvoiceStatus
			payout.InvoiceStatus = opts.InvoiceStatus
		}
		if invNo := strings.TrimSpace(opts.InvoiceNo); invNo != "" {
			updates["invoice_no"] = truncateRunes(invNo, 64)
			payout.InvoiceNo = truncateRunes(invNo, 64)
		}
	case AffiliatePayoutStatusPaid:
		if payout.Status != AffiliatePayoutStatusPending && payout.Status != AffiliatePayoutStatusApproved {
			return nil, ErrAffiliatePayoutInvalidTransition
		}
		if opts.ConfirmInvoiceReceived {
			updates["invoice_status"] = AffiliateInvoiceStatusReceived
			payout.InvoiceStatus = AffiliateInvoiceStatusReceived
		} else if opts.InvoiceStatus != "" {
			if !IsValidInvoiceStatus(opts.InvoiceStatus) {
				return nil, common.NewMessage("Invalid invoice status")
			}
			updates["invoice_status"] = opts.InvoiceStatus
			payout.InvoiceStatus = opts.InvoiceStatus
		}
		if invNo := strings.TrimSpace(opts.InvoiceNo); invNo != "" {
			updates["invoice_no"] = truncateRunes(invNo, 64)
			payout.InvoiceNo = truncateRunes(invNo, 64)
		}
		if payout.AgentType == AgentTypeEnterprise && opts.RequireEnterpriseInv &&
			payout.InvoiceStatus != AffiliateInvoiceStatusReceived {
			return nil, ErrAffiliatePayoutInvoiceRequired
		}
		if payout.ReviewedBy == 0 {
			updates["reviewed_by"] = opts.ActorUserId
			updates["reviewed_at"] = now
			payout.ReviewedBy = opts.ActorUserId
			payout.ReviewedAt = now
		}
		updates["paid_by"] = opts.ActorUserId
		updates["paid_at"] = now
		payout.PaidBy = opts.ActorUserId
		payout.PaidAt = now
		if ref := strings.TrimSpace(opts.PaymentReference); ref != "" {
			updates["payment_reference"] = truncateRunes(ref, 128)
			payout.PaymentReference = truncateRunes(ref, 128)
		}
		if note := strings.TrimSpace(opts.ReviewNote); note != "" {
			updates["review_note"] = truncateRunes(note, 255)
			payout.ReviewNote = truncateRunes(note, 255)
		}
	case AffiliatePayoutStatusRejected:
		if payout.Status != AffiliatePayoutStatusPending && payout.Status != AffiliatePayoutStatusApproved {
			return nil, ErrAffiliatePayoutInvalidTransition
		}
		shouldRefund = true
		updates["reviewed_by"] = opts.ActorUserId
		updates["reviewed_at"] = now
		payout.ReviewedBy = opts.ActorUserId
		payout.ReviewedAt = now
		if note := strings.TrimSpace(opts.ReviewNote); note != "" {
			updates["review_note"] = truncateRunes(note, 255)
			payout.ReviewNote = truncateRunes(note, 255)
		}
	default:
		return nil, ErrAffiliatePayoutInvalidTransition
	}

	prevStatus := payout.Status
	updates["status"] = nextStatus
	payout.Status = nextStatus
	payout.UpdatedAt = now

	// Transition payout status with an atomic WHERE guard BEFORE refunding
	// users.aff_quota so concurrent cancel/reject calls cannot double-refund
	// even on SQLite where FOR UPDATE is a no-op.
	res := tx.Model(&AffiliatePayout{}).
		Where("id = ? AND status = ?", payout.Id, prevStatus).
		Updates(updates)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected != 1 {
		return nil, ErrAffiliatePayoutInvalidTransition
	}

	if shouldRefund {
		var user User
		if err := lockForUpdate(tx).Unscoped().Where("id = ?", payout.UserId).First(&user).Error; err != nil {
			return nil, err
		}
		maxCurrent := int64(common.MaxWalletQuota) - payout.QuotaAmount
		if maxCurrent < 0 || int64(user.AffQuota) > maxCurrent {
			return nil, ErrTopUpQuotaLimitExceeded
		}
		refundRes := tx.Model(&User{}).Unscoped().
			Where("id = ? AND aff_quota <= ?", user.Id, maxCurrent).
			Update("aff_quota", gorm.Expr("aff_quota + ?", payout.QuotaAmount))
		if refundRes.Error != nil {
			return nil, refundRes.Error
		}
		if refundRes.RowsAffected != 1 {
			return nil, ErrTopUpQuotaLimitExceeded
		}
	}
	return &payout, nil
}

// ExecuteQuotaAllocationParams configures an atomic enterprise-to-downline quota allocation.
type ExecuteQuotaAllocationParams struct {
	AgentUserId    int
	OperatorUserId int
	TargetUserId   int
	SourcePool     string
	QuotaAmount    int64
	IdempotencyKey string
	Remark         string
	Config         operation_setting.AffiliateSetting
}

// ExecuteQuotaAllocationTx atomically distributes API quota from an active
// enterprise agent's wallet or aff_quota pool to an enabled downline user or
// sub-agent. It enforces caps, idempotency, deadlock-free lock ordering
// (users ascending -> agent_profiles), guarded SQL balance updates, and
// intentionally NEVER triggers affiliate commission settlement.
func ExecuteQuotaAllocationTx(tx *gorm.DB, params ExecuteQuotaAllocationParams) (*AgentQuotaAllocation, bool, error) {
	if tx == nil || params.AgentUserId <= 0 || params.TargetUserId <= 0 ||
		params.AgentUserId == params.TargetUserId || params.QuotaAmount <= 0 ||
		params.QuotaAmount > int64(common.MaxWalletQuota) {
		return nil, false, common.NewMessage("Invalid parameters")
	}
	if !params.Config.Enabled || !params.Config.EnterpriseQuotaAllocationEnable {
		return nil, false, ErrQuotaAllocationDisabled
	}

	sourcePool := strings.TrimSpace(params.SourcePool)
	if sourcePool == "" {
		sourcePool = QuotaAllocationPoolWallet
	}
	if sourcePool != QuotaAllocationPoolWallet && sourcePool != QuotaAllocationPoolAffQuota {
		return nil, false, common.NewMessage("Invalid quota allocation source pool")
	}

	idemKey := strings.TrimSpace(params.IdempotencyKey)
	if utf8.RuneCountInString(idemKey) > 64 {
		return nil, false, common.NewMessage("Idempotency key cannot exceed 64 characters")
	}

	// Lock both User rows FIRST in ascending ID order, THEN lock AgentProfile
	// (matching RebuildSubtreeRelationsTx and ReverseAffiliateCommissionTx to
	// eliminate AB-BA deadlocks and close reparenting TOCTOU windows).
	lockIDs := []int{params.AgentUserId, params.TargetUserId}
	if lockIDs[0] > lockIDs[1] {
		lockIDs[0], lockIDs[1] = lockIDs[1], lockIDs[0]
	}
	var lockedUsers []User
	if err := lockForUpdate(tx).Where("id IN ?", lockIDs).Order("id asc").Find(&lockedUsers).Error; err != nil {
		return nil, false, err
	}
	var owner, target *User
	for i := range lockedUsers {
		switch lockedUsers[i].Id {
		case params.AgentUserId:
			owner = &lockedUsers[i]
		case params.TargetUserId:
			target = &lockedUsers[i]
		}
	}
	if owner == nil || owner.Status != common.UserStatusEnabled {
		return nil, false, ErrInviteOwnerDisabled
	}
	if target == nil || target.Status != common.UserStatusEnabled {
		return nil, false, ErrQuotaAllocationTargetInvalid
	}

	var agent AgentProfile
	if err := lockForUpdate(tx).Where("user_id = ?", params.AgentUserId).First(&agent).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, ErrAgentEnterpriseRequired
		}
		return nil, false, err
	}
	if agent.EffectiveAgentType() != AgentTypeEnterprise || agent.Status != AgentStatusActive {
		return nil, false, ErrAgentEnterpriseRequired
	}
	if !agent.CanAllocateQuota {
		return nil, false, ErrQuotaAllocationDisabled
	}

	if idemKey == "" {
		idemKey = GenerateAffiliateOrderNo("IK")
	} else {
		var existing AgentQuotaAllocation
		err := tx.Where("agent_user_id = ? AND idempotency_key = ?", params.AgentUserId, idemKey).First(&existing).Error
		if err == nil {
			return &existing, true, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, err
		}
	}

	// Verify target lies inside the enterprise agent's downline closure AFTER locking users & agent.
	var relCount int64
	if err := tx.Model(&AgentRelation{}).
		Where("ancestor_id = ? AND descendant_id = ?", params.AgentUserId, params.TargetUserId).
		Count(&relCount).Error; err != nil {
		return nil, false, err
	}
	if relCount == 0 {
		return nil, false, ErrQuotaAllocationTargetInvalid
	}

	singleCap := EffectiveAgentAllocationSingleCap(&agent, params.Config)
	if singleCap > 0 && params.QuotaAmount > singleCap {
		return nil, false, ErrQuotaAllocationCapExceeded
	}

	now := common.GetTimestamp()
	dailyCap := EffectiveAgentAllocationDailyCap(&agent, params.Config)
	if dailyCap > 0 {
		utcNow := time.Unix(now, 0).UTC()
		dayStart := time.Date(utcNow.Year(), utcNow.Month(), utcNow.Day(), 0, 0, 0, 0, time.UTC).Unix()
		usedToday, err := GetAgentDailyAllocatedQuotaTx(tx, params.AgentUserId, dayStart)
		if err != nil {
			return nil, false, err
		}
		if usedToday+params.QuotaAmount > dailyCap {
			return nil, false, ErrQuotaAllocationCapExceeded
		}
	}

	if sourcePool == QuotaAllocationPoolWallet {
		if int64(owner.Quota) < params.QuotaAmount {
			return nil, false, ErrQuotaAllocationInsufficientQuota
		}
	} else {
		if int64(owner.AffQuota) < params.QuotaAmount {
			return nil, false, ErrQuotaAllocationInsufficientQuota
		}
	}

	maxTargetBefore := int64(common.MaxWalletQuota) - params.QuotaAmount
	if maxTargetBefore < 0 || int64(target.Quota) > maxTargetBefore {
		return nil, false, ErrTopUpQuotaLimitExceeded
	}

	if sourcePool == QuotaAllocationPoolWallet {
		debitRes := tx.Model(&User{}).
			Where("id = ? AND quota >= ?", owner.Id, params.QuotaAmount).
			Update("quota", gorm.Expr("quota - ?", params.QuotaAmount))
		if debitRes.Error != nil {
			return nil, false, debitRes.Error
		}
		if debitRes.RowsAffected != 1 {
			return nil, false, ErrQuotaAllocationInsufficientQuota
		}
	} else {
		debitRes := tx.Model(&User{}).
			Where("id = ? AND aff_quota >= ?", owner.Id, params.QuotaAmount).
			Update("aff_quota", gorm.Expr("aff_quota - ?", params.QuotaAmount))
		if debitRes.Error != nil {
			return nil, false, debitRes.Error
		}
		if debitRes.RowsAffected != 1 {
			return nil, false, ErrQuotaAllocationInsufficientQuota
		}
	}

	creditRes := tx.Model(&User{}).
		Where("id = ? AND quota <= ?", target.Id, maxTargetBefore).
		Update("quota", gorm.Expr("quota + ?", params.QuotaAmount))
	if creditRes.Error != nil {
		return nil, false, creditRes.Error
	}
	if creditRes.RowsAffected != 1 {
		return nil, false, ErrTopUpQuotaLimitExceeded
	}

	operatorId := params.OperatorUserId
	if operatorId <= 0 {
		operatorId = params.AgentUserId
	}
	alloc := AgentQuotaAllocation{
		AllocationNo:   GenerateAffiliateOrderNo("AL"),
		AgentUserId:    params.AgentUserId,
		OperatorUserId: operatorId,
		TargetUserId:   params.TargetUserId,
		SourcePool:     sourcePool,
		QuotaAmount:    params.QuotaAmount,
		IdempotencyKey: idemKey,
		Status:         QuotaAllocationStatusCompleted,
		Remark:         truncateRunes(strings.TrimSpace(params.Remark), 255),
		CreatedAt:      now,
	}
	if err := tx.Create(&alloc).Error; err != nil {
		return nil, false, err
	}
	return &alloc, false, nil
}

// GetUserEscrowedPayoutQuota returns total quota currently held in pending or approved payouts.
func GetUserEscrowedPayoutQuota(userId int) (int64, error) {
	if DB == nil || userId <= 0 || !DB.Migrator().HasTable(&AffiliatePayout{}) {
		return 0, nil
	}
	var agg struct{ Total int64 }
	if err := DB.Model(&AffiliatePayout{}).
		Select("COALESCE(SUM(quota_amount), 0) AS total").
		Where("user_id = ? AND status IN ?", userId, []string{AffiliatePayoutStatusPending, AffiliatePayoutStatusApproved}).
		Scan(&agg).Error; err != nil {
		return 0, err
	}
	return agg.Total, nil
}

// GetAgentDailyAllocatedQuotaTx returns total quota allocated by agentUserId since dayStart.
func GetAgentDailyAllocatedQuotaTx(tx *gorm.DB, agentUserId int, dayStart int64) (int64, error) {
	if tx == nil || agentUserId <= 0 || !tx.Migrator().HasTable(&AgentQuotaAllocation{}) {
		return 0, nil
	}
	var agg struct{ Total int64 }
	if err := tx.Model(&AgentQuotaAllocation{}).
		Select("COALESCE(SUM(quota_amount), 0) AS total").
		Where("agent_user_id = ? AND status = ? AND created_at >= ?", agentUserId, QuotaAllocationStatusCompleted, dayStart).
		Scan(&agg).Error; err != nil {
		return 0, err
	}
	return agg.Total, nil
}

// CountActiveEnterpriseSeatsForUser returns how many active enterprise agent
// workspaces have granted memberUserId an active operator seat.
func CountActiveEnterpriseSeatsForUser(memberUserId int) (int64, error) {
	if DB == nil || memberUserId <= 0 || !DB.Migrator().HasTable(&AgentMember{}) {
		return 0, nil
	}
	var count int64
	err := DB.Table("agent_members AS am").
		Joins("JOIN agent_profiles AS ap ON ap.user_id = am.agent_user_id").
		Joins("JOIN users AS u ON u.id = am.agent_user_id").
		Where("am.member_user_id = ? AND am.status = ? AND ap.agent_type = ? AND ap.status = ? AND u.status = ? AND u.deleted_at IS NULL",
			memberUserId, AgentMemberStatusActive, AgentTypeEnterprise, AgentStatusActive, common.UserStatusEnabled).
		Count(&count).Error
	return count, err
}
