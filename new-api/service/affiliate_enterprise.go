package service

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Granular permissions enforced across /api/affiliate/* for Enterprise multi-seat workspaces.
const (
	AffiliatePermOverviewView           = "overview:view"
	AffiliatePermCodesRead              = "codes:read"
	AffiliatePermCodesWrite             = "codes:write"
	AffiliatePermTeamView               = "team:view"
	AffiliatePermTeamTreeView           = "team:tree"
	AffiliatePermSubAgentsManage        = "sub_agents:manage"
	AffiliatePermCommissionsRead        = "commissions:read"
	AffiliatePermAnalyticsView          = "analytics:view"
	AffiliatePermPayoutsRead            = "payouts:read"
	AffiliatePermPayoutsWrite           = "payouts:write"
	AffiliatePermAllocationsRead        = "allocations:read"
	AffiliatePermAllocationsWrite       = "allocations:write"
	AffiliatePermStatementsRead         = "statements:read"
	AffiliatePermMembersRead            = "members:read"
	AffiliatePermMembersManage          = "members:manage"
	AffiliatePermEnterpriseProfileWrite = "enterprise_profile:write"
	AffiliatePermWebhookManage          = "webhook:manage"
)

const (
	affiliateCSVMaxRows      = 50000
	affiliateStatementMaxSec = 366 * 24 * 60 * 60
)

var affiliateRolePermissions = map[string][]string{
	model.AgentMemberRoleOwner: {
		AffiliatePermOverviewView,
		AffiliatePermCodesRead,
		AffiliatePermCodesWrite,
		AffiliatePermTeamView,
		AffiliatePermTeamTreeView,
		AffiliatePermSubAgentsManage,
		AffiliatePermCommissionsRead,
		AffiliatePermAnalyticsView,
		AffiliatePermPayoutsRead,
		AffiliatePermPayoutsWrite,
		AffiliatePermAllocationsRead,
		AffiliatePermAllocationsWrite,
		AffiliatePermStatementsRead,
		AffiliatePermMembersRead,
		AffiliatePermMembersManage,
		AffiliatePermEnterpriseProfileWrite,
		AffiliatePermWebhookManage,
	},
	model.AgentMemberRoleManager: {
		AffiliatePermOverviewView,
		AffiliatePermCodesRead,
		AffiliatePermCodesWrite,
		AffiliatePermTeamView,
		AffiliatePermTeamTreeView,
		AffiliatePermSubAgentsManage,
		AffiliatePermCommissionsRead,
		AffiliatePermAnalyticsView,
		AffiliatePermAllocationsRead,
		AffiliatePermAllocationsWrite,
		AffiliatePermStatementsRead,
		AffiliatePermMembersRead,
	},
	model.AgentMemberRoleSales: {
		AffiliatePermOverviewView,
		AffiliatePermCodesRead,
		AffiliatePermCodesWrite,
		AffiliatePermTeamView,
		AffiliatePermCommissionsRead,
		AffiliatePermAnalyticsView,
	},
	model.AgentMemberRoleFinance: {
		AffiliatePermOverviewView,
		AffiliatePermTeamView,
		AffiliatePermTeamTreeView,
		AffiliatePermCommissionsRead,
		AffiliatePermAnalyticsView,
		AffiliatePermPayoutsRead,
		AffiliatePermPayoutsWrite,
		AffiliatePermAllocationsRead,
		AffiliatePermStatementsRead,
	},
}

// AffiliateActorContext describes the authenticated caller acting on an agent workspace.
type AffiliateActorContext struct {
	TargetAgentUserId int
	ActorUserId       int
	MemberRole        string
	IsOwner           bool
	Permissions       []string
	Agent             *model.AgentProfile
}

// HasPermission reports whether this actor holds perm on the target workspace.
func (a *AffiliateActorContext) HasPermission(perm string) bool {
	if a == nil {
		return false
	}
	if a.IsOwner {
		return true
	}
	return slices.Contains(a.Permissions, perm)
}

// IsSalesScoped reports whether queries must be restricted to the caller's own invite codes.
func (a *AffiliateActorContext) IsSalesScoped() bool {
	return a != nil && !a.IsOwner && a.MemberRole == model.AgentMemberRoleSales
}

// ResolveAffiliateActor resolves callerUserId acting on requestedAgentId (0 = self)
// and enforces the Enterprise multi-seat RBAC matrix.
func ResolveAffiliateActor(callerUserId int, requestedAgentId int, requiredPerm string) (*AffiliateActorContext, error) {
	if callerUserId <= 0 {
		return nil, model.ErrAgentNotAuthorized
	}
	targetId := requestedAgentId
	if targetId <= 0 {
		targetId = callerUserId
	}

	if targetId == callerUserId {
		profile, err := model.GetAgentProfileByUserId(callerUserId)
		if err != nil {
			return nil, err
		}
		return &AffiliateActorContext{
			TargetAgentUserId: callerUserId,
			ActorUserId:       callerUserId,
			MemberRole:        model.AgentMemberRoleOwner,
			IsOwner:           true,
			Permissions:       slices.Clone(affiliateRolePermissions[model.AgentMemberRoleOwner]),
			Agent:             profile,
		}, nil
	}

	// Acting on another user's enterprise workspace requires an active enterprise
	// profile, an enabled owner account, and an active agent_members seat.
	ownerUser, err := model.GetUserById(targetId, false)
	if err != nil || ownerUser == nil || ownerUser.Status != common.UserStatusEnabled {
		return nil, model.ErrAgentNotAuthorized
	}
	profile, err := model.GetAgentProfileByUserId(targetId)
	if err != nil {
		return nil, err
	}
	if profile == nil || profile.EffectiveAgentType() != model.AgentTypeEnterprise || profile.Status != model.AgentStatusActive {
		return nil, model.ErrAgentNotAuthorized
	}
	var member model.AgentMember
	if err := model.DB.Where("agent_user_id = ? AND member_user_id = ? AND status = ?", targetId, callerUserId, model.AgentMemberStatusActive).
		First(&member).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, model.ErrAgentNotAuthorized
		}
		return nil, err
	}
	perms := affiliateRolePermissions[member.Role]
	if requiredPerm != "" && !slices.Contains(perms, requiredPerm) {
		return nil, model.ErrAgentNotAuthorized
	}
	return &AffiliateActorContext{
		TargetAgentUserId: targetId,
		ActorUserId:       callerUserId,
		MemberRole:        member.Role,
		IsOwner:           false,
		Permissions:       slices.Clone(perms),
		Agent:             profile,
	}, nil
}

// ============================================================================
// Workspaces
// ============================================================================

// AffiliateWorkspaceDTO represents one agent workspace selectable by the caller.
type AffiliateWorkspaceDTO struct {
	AgentUserId int      `json:"agent_user_id"`
	IsSelf      bool     `json:"is_self"`
	Role        string   `json:"role"`
	AgentType   string   `json:"agent_type"`
	AgentStatus int      `json:"agent_status"`
	AgentTier   int      `json:"agent_tier"`
	Label       string   `json:"label"`
	CompanyName string   `json:"company_name,omitempty"`
	BrandName   string   `json:"brand_name,omitempty"`
	Permissions []string `json:"permissions"`
}

// ListAffiliateWorkspaces returns the caller's own workspace plus every active
// enterprise workspace where the caller holds an active operator seat.
func ListAffiliateWorkspaces(callerUserId int) ([]AffiliateWorkspaceDTO, error) {
	if callerUserId <= 0 {
		return nil, model.ErrAgentNotAuthorized
	}
	selfUser, err := model.GetUserById(callerUserId, false)
	if err != nil {
		return nil, err
	}
	selfProfile, err := model.GetAgentProfileByUserId(callerUserId)
	if err != nil {
		return nil, err
	}

	selfLabel := strings.TrimSpace(selfUser.DisplayName)
	if selfLabel == "" {
		selfLabel = selfUser.Username
	}
	selfWS := AffiliateWorkspaceDTO{
		AgentUserId: callerUserId,
		IsSelf:      true,
		Role:        model.AgentMemberRoleOwner,
		AgentType:   "",
		Label:       selfLabel,
		Permissions: slices.Clone(affiliateRolePermissions[model.AgentMemberRoleOwner]),
	}
	if selfProfile != nil {
		selfWS.AgentType = selfProfile.EffectiveAgentType()
		selfWS.AgentStatus = selfProfile.Status
		selfWS.AgentTier = selfProfile.Tier
		selfWS.CompanyName = selfProfile.CompanyName
		selfWS.BrandName = selfProfile.BrandName
		if strings.TrimSpace(selfProfile.BrandName) != "" {
			selfWS.Label = selfProfile.BrandName
		} else if strings.TrimSpace(selfProfile.CompanyName) != "" {
			selfWS.Label = selfProfile.CompanyName
		}
	}

	workspaces := []AffiliateWorkspaceDTO{selfWS}
	if !model.DB.Migrator().HasTable(&model.AgentMember{}) {
		return workspaces, nil
	}

	type seatRow struct {
		AgentUserId int
		Role        string
		Tier        int
		Status      int
		CompanyName string
		BrandName   string
		Username    string
		DisplayName string
	}
	var rows []seatRow
	if err := model.DB.Table("agent_members AS am").
		Joins("JOIN agent_profiles AS ap ON ap.user_id = am.agent_user_id").
		Joins("JOIN users AS u ON u.id = am.agent_user_id").
		Select("am.agent_user_id, am.role, ap.tier, ap.status, COALESCE(ap.company_name, '') AS company_name, COALESCE(ap.brand_name, '') AS brand_name, COALESCE(u.username, '') AS username, COALESCE(u.display_name, '') AS display_name").
		Where("am.member_user_id = ? AND am.status = ? AND ap.agent_type = ? AND ap.status = ? AND u.status = ? AND u.deleted_at IS NULL",
			callerUserId, model.AgentMemberStatusActive, model.AgentTypeEnterprise, model.AgentStatusActive, common.UserStatusEnabled).
		Order("am.id asc").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		label := strings.TrimSpace(r.BrandName)
		if label == "" {
			label = strings.TrimSpace(r.CompanyName)
		}
		if label == "" {
			label = strings.TrimSpace(r.DisplayName)
		}
		if label == "" {
			label = r.Username
		}
		workspaces = append(workspaces, AffiliateWorkspaceDTO{
			AgentUserId: r.AgentUserId,
			IsSelf:      false,
			Role:        r.Role,
			AgentType:   model.AgentTypeEnterprise,
			AgentStatus: r.Status,
			AgentTier:   r.Tier,
			Label:       label,
			CompanyName: r.CompanyName,
			BrandName:   r.BrandName,
			Permissions: slices.Clone(affiliateRolePermissions[r.Role]),
		})
	}
	return workspaces, nil
}

// ============================================================================
// Brand URL Validation & Enterprise Profile Self-Service Update
// ============================================================================

// ValidateBrandLogoURL validates a public co-marketing logo URL (strict HTTPS,
// valid host, no userinfo/control chars, max 512 chars). Empty string is allowed.
func ValidateBrandLogoURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) > 512 || strings.ContainsAny(trimmed, "\r\n\t \"'<>") {
		return "", common.NewMessage("Brand logo URL is invalid or too long")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil {
		return "", common.NewMessage("Invalid brand logo URL format")
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return "", common.NewMessage("Brand logo URL must use HTTPS")
	}
	if parsed.User != nil || parsed.Hostname() == "" {
		return "", common.NewMessage("Brand logo URL must specify a valid host")
	}
	return trimmed, nil
}

// UpdateEnterpriseProfileRequest is the payload for PUT /api/affiliate/enterprise/profile.
// KYB fields (company_name, tax_id, contract_*) are admin-verified and cannot be self-edited.
type UpdateEnterpriseProfileRequest struct {
	ContactName           *string `json:"contact_name"`
	ContactPhone          *string `json:"contact_phone"`
	ContactEmail          *string `json:"contact_email"`
	BrandName             *string `json:"brand_name"`
	BrandLogoURL          *string `json:"brand_logo_url"`
	BrandWelcomeText      *string `json:"brand_welcome_text"`
	BrandSupportContact   *string `json:"brand_support_contact"`
	SettlementBankName    *string `json:"settlement_bank_name"`
	SettlementBankBranch  *string `json:"settlement_bank_branch"`
	SettlementBankAccount *string `json:"settlement_bank_account"`
	SettlementAccountName *string `json:"settlement_account_name"`
	DefaultInvoiceType    *string `json:"default_invoice_type"`
}

// UpdateEnterpriseProfileForActor lets an active enterprise agent owner update
// mutable branding, contact info, and default settlement bank/invoice preferences.
func UpdateEnterpriseProfileForActor(callerId int, requestedAgentId int, req UpdateEnterpriseProfileRequest) (*AgentProfileDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermEnterpriseProfileWrite)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}

	now := common.GetTimestamp()
	profile := *actor.Agent
	updates := map[string]any{"updated_at": now}

	if req.ContactName != nil {
		v := strings.TrimSpace(*req.ContactName)
		if utf8.RuneCountInString(v) > 64 {
			return nil, common.NewMessage("Contact name is too long")
		}
		updates["contact_name"] = v
		profile.ContactName = v
	}
	if req.ContactPhone != nil {
		v := strings.TrimSpace(*req.ContactPhone)
		if utf8.RuneCountInString(v) > 32 {
			return nil, common.NewMessage("Contact phone is too long")
		}
		updates["contact_phone"] = v
		profile.ContactPhone = v
	}
	if req.ContactEmail != nil {
		v := strings.TrimSpace(*req.ContactEmail)
		if utf8.RuneCountInString(v) > 128 {
			return nil, common.NewMessage("Contact email is too long")
		}
		updates["contact_email"] = v
		profile.ContactEmail = v
	}
	if req.BrandName != nil {
		v := strings.TrimSpace(*req.BrandName)
		if utf8.RuneCountInString(v) > 100 {
			return nil, common.NewMessage("Brand name is too long")
		}
		updates["brand_name"] = v
		profile.BrandName = v
	}
	if req.BrandLogoURL != nil {
		v, urlErr := ValidateBrandLogoURL(*req.BrandLogoURL)
		if urlErr != nil {
			return nil, urlErr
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
		v := strings.TrimSpace(*req.SettlementBankName)
		if utf8.RuneCountInString(v) > 128 {
			return nil, common.NewMessage("Settlement bank name is too long")
		}
		updates["settlement_bank_name"] = v
		profile.SettlementBankName = v
	}
	if req.SettlementBankBranch != nil {
		v := strings.TrimSpace(*req.SettlementBankBranch)
		if utf8.RuneCountInString(v) > 128 {
			return nil, common.NewMessage("Settlement bank branch is too long")
		}
		updates["settlement_bank_branch"] = v
		profile.SettlementBankBranch = v
	}
	if req.SettlementBankAccount != nil {
		v := strings.TrimSpace(*req.SettlementBankAccount)
		if utf8.RuneCountInString(v) > 128 {
			return nil, common.NewMessage("Settlement bank account is too long")
		}
		updates["settlement_bank_account"] = v
		profile.SettlementBankAccount = v
	}
	if req.SettlementAccountName != nil {
		v := strings.TrimSpace(*req.SettlementAccountName)
		if utf8.RuneCountInString(v) > 128 {
			return nil, common.NewMessage("Settlement account name is too long")
		}
		updates["settlement_account_name"] = v
		profile.SettlementAccountName = v
	}
	if req.DefaultInvoiceType != nil {
		v := strings.TrimSpace(*req.DefaultInvoiceType)
		if v == "" {
			v = model.AffiliateInvoiceTypeNone
		}
		if !model.IsValidInvoiceType(v) {
			return nil, common.NewMessage("Invalid invoice type")
		}
		updates["default_invoice_type"] = v
		profile.DefaultInvoiceType = v
	}

	if err := model.DB.Model(&model.AgentProfile{}).Where("id = ?", profile.Id).Updates(updates).Error; err != nil {
		return nil, err
	}
	profile.UpdatedAt = now
	ownerUser, _ := model.GetUserById(profile.UserId, false)
	dto := buildAgentProfileDTO(&profile, ownerUser, "", operation_setting.SnapshotAffiliateSetting())
	return &dto, nil
}

// ============================================================================
// Self-Service Applications & Enterprise KYB Onboarding / Upgrade
// ============================================================================

// AgentApplicationDTO represents one Personal or Enterprise application record.
type AgentApplicationDTO struct {
	Id                    int    `json:"id"`
	UserId                int    `json:"user_id"`
	Username              string `json:"username,omitempty"`
	DisplayName           string `json:"display_name,omitempty"`
	ApplyType             string `json:"apply_type"`
	IsUpgrade             bool   `json:"is_upgrade"`
	Status                string `json:"status"`
	CompanyName           string `json:"company_name"`
	TaxId                 string `json:"tax_id"`
	ContactName           string `json:"contact_name"`
	ContactPhone          string `json:"contact_phone"`
	ContactEmail          string `json:"contact_email"`
	BusinessScope         string `json:"business_scope"`
	ExpectedMonthlyVolume string `json:"expected_monthly_volume"`
	BrandName             string `json:"brand_name"`
	BrandLogoURL          string `json:"brand_logo_url"`
	BrandWelcomeText      string `json:"brand_welcome_text"`
	BrandSupportContact   string `json:"brand_support_contact"`
	SettlementBankName    string `json:"settlement_bank_name"`
	SettlementBankBranch  string `json:"settlement_bank_branch"`
	SettlementBankAccount string `json:"settlement_bank_account"`
	SettlementAccountName string `json:"settlement_account_name"`
	InvoiceType           string `json:"invoice_type"`
	Remark                string `json:"remark"`
	ReviewedBy            int    `json:"reviewed_by"`
	ReviewedByUsername    string `json:"reviewed_by_username,omitempty"`
	ReviewedAt            int64  `json:"reviewed_at"`
	ReviewNote            string `json:"review_note"`
	CreatedAt             int64  `json:"created_at"`
	UpdatedAt             int64  `json:"updated_at"`
}

// SubmitAgentApplicationRequest is the payload for POST /api/affiliate/applications.
type SubmitAgentApplicationRequest struct {
	ApplyType             string `json:"apply_type"`
	CompanyName           string `json:"company_name"`
	TaxId                 string `json:"tax_id"`
	ContactName           string `json:"contact_name"`
	ContactPhone          string `json:"contact_phone"`
	ContactEmail          string `json:"contact_email"`
	BusinessScope         string `json:"business_scope"`
	ExpectedMonthlyVolume string `json:"expected_monthly_volume"`
	BrandName             string `json:"brand_name"`
	BrandLogoURL          string `json:"brand_logo_url"`
	BrandWelcomeText      string `json:"brand_welcome_text"`
	BrandSupportContact   string `json:"brand_support_contact"`
	SettlementBankName    string `json:"settlement_bank_name"`
	SettlementBankBranch  string `json:"settlement_bank_branch"`
	SettlementBankAccount string `json:"settlement_bank_account"`
	SettlementAccountName string `json:"settlement_account_name"`
	InvoiceType           string `json:"invoice_type"`
	Remark                string `json:"remark"`
}

// AdminAgentApplicationFilter filters GET /api/affiliate/admin/applications.
type AdminAgentApplicationFilter struct {
	ApplyType string
	Status    string
	Keyword   string
	Page      int
	PageSize  int
}

// AdminApproveApplicationRequest is the payload for POST /api/affiliate/admin/applications/:id/approve.
type AdminApproveApplicationRequest struct {
	Tier                *int            `json:"tier"`
	ParentAgentId       *int            `json:"parent_agent_id"`
	MaxSubAgentDepth    *int            `json:"max_sub_agent_depth"`
	CanCreateSubAgent   *bool           `json:"can_create_sub_agent"`
	CommissionRates     map[int]float64 `json:"commission_rates"`
	DefaultInviteeGroup *string         `json:"default_invitee_group"`
	ContractCode        string          `json:"contract_code"`
	ContractExpiresAt   int64           `json:"contract_expires_at"`
	MaxInviteCodes      *int            `json:"max_invite_codes"`
	MaxTeamSeats        *int            `json:"max_team_seats"`
	CanAllocateQuota    *bool           `json:"can_allocate_quota"`
	AllocationSingleCap *int64          `json:"allocation_single_cap"`
	AllocationDailyCap  *int64          `json:"allocation_daily_cap"`
	ReviewNote          string          `json:"review_note"`
}

// AgentApplicationReviewResult returns both the reviewed application and provisioned/upgraded agent.
type AgentApplicationReviewResult struct {
	Application AgentApplicationDTO `json:"application"`
	Agent       AgentProfileDTO     `json:"agent"`
}

// ListMyAgentApplications returns caller's own agent applications, newest first.
func ListMyAgentApplications(userId int) ([]AgentApplicationDTO, error) {
	if userId <= 0 {
		return nil, model.ErrAgentNotAuthorized
	}
	var rows []model.AgentApplication
	if err := model.DB.Where("user_id = ?", userId).Order("id desc").Limit(50).Find(&rows).Error; err != nil {
		return nil, err
	}
	return buildAgentApplicationDTOs(rows), nil
}

// SubmitAgentApplication submits a Personal or Enterprise onboarding/upgrade application.
// If ApplyType == "personal" and personal_auto_approve is enabled, the application is
// auto-approved and the Personal AgentProfile is provisioned immediately in the same tx.
func SubmitAgentApplication(userId int, req SubmitAgentApplicationRequest) (*AgentApplicationDTO, error) {
	if userId <= 0 {
		return nil, model.ErrAgentNotAuthorized
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled {
		return nil, common.NewMessage("Affiliate system is currently disabled")
	}

	applyType := strings.TrimSpace(req.ApplyType)
	if !model.IsValidAgentType(applyType) {
		return nil, common.NewMessage("Application type must be personal or enterprise")
	}
	if applyType == model.AgentTypePersonal && !cfg.PersonalApplyEnabled {
		return nil, common.NewMessage("Personal agent self-application is currently disabled")
	}
	if applyType == model.AgentTypeEnterprise && !cfg.EnterpriseApplyEnabled {
		return nil, common.NewMessage("Enterprise agent self-application is currently disabled")
	}

	companyName := strings.TrimSpace(req.CompanyName)
	taxId := strings.TrimSpace(req.TaxId)
	contactName := strings.TrimSpace(req.ContactName)
	contactPhone := strings.TrimSpace(req.ContactPhone)
	contactEmail := strings.TrimSpace(req.ContactEmail)
	businessScope := sanitizeSingleLineText(req.BusinessScope, 255)
	expectedVol := sanitizeSingleLineText(req.ExpectedMonthlyVolume, 64)
	brandName := strings.TrimSpace(req.BrandName)
	brandWelcome := sanitizeSingleLineText(req.BrandWelcomeText, 255)
	brandSupport := sanitizeSingleLineText(req.BrandSupportContact, 128)
	bankName := strings.TrimSpace(req.SettlementBankName)
	bankBranch := strings.TrimSpace(req.SettlementBankBranch)
	bankAccount := strings.TrimSpace(req.SettlementBankAccount)
	accountName := strings.TrimSpace(req.SettlementAccountName)
	invoiceType := strings.TrimSpace(req.InvoiceType)
	if invoiceType == "" {
		invoiceType = model.AffiliateInvoiceTypeNone
	}
	if !model.IsValidInvoiceType(invoiceType) {
		return nil, common.NewMessage("Invalid invoice type")
	}
	remark := truncateUTF8(strings.TrimSpace(req.Remark), 500)

	brandLogoURL, err := ValidateBrandLogoURL(req.BrandLogoURL)
	if err != nil {
		return nil, err
	}
	if applyType == model.AgentTypeEnterprise {
		if companyName == "" {
			return nil, common.NewMessage("Company or organization name is required for enterprise applications")
		}
		if taxId == "" {
			return nil, common.NewMessage("Unified social credit code or tax ID is required for enterprise applications")
		}
		if contactName == "" || (contactPhone == "" && contactEmail == "") {
			return nil, common.NewMessage("Contact name and phone or email are required for enterprise applications")
		}
	} else {
		if contactName == "" && contactPhone == "" && contactEmail == "" && businessScope == "" && remark == "" {
			// Still allow lightweight one-click personal application when auto-approve is on,
			// but sanitize lengths cleanly.
		}
	}

	if utf8.RuneCountInString(companyName) > 128 || utf8.RuneCountInString(taxId) > 64 ||
		utf8.RuneCountInString(contactName) > 64 || utf8.RuneCountInString(contactPhone) > 32 ||
		utf8.RuneCountInString(contactEmail) > 128 || utf8.RuneCountInString(brandName) > 100 ||
		utf8.RuneCountInString(bankName) > 128 || utf8.RuneCountInString(bankBranch) > 128 ||
		utf8.RuneCountInString(bankAccount) > 128 || utf8.RuneCountInString(accountName) > 128 {
		return nil, common.NewMessage("One or more application fields exceed maximum allowed length")
	}

	now := common.GetTimestamp()
	var created model.AgentApplication

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		// Serialize per-user application submission using row lock on User.
		var user model.User
		if err := model.LockForUpdate(tx).Where("id = ?", userId).First(&user).Error; err != nil {
			return err
		}
		if user.Status != common.UserStatusEnabled {
			return model.ErrInviteOwnerDisabled
		}
		var pendingCount int64
		if err := tx.Model(&model.AgentApplication{}).
			Where("user_id = ? AND status = ?", userId, model.AgentApplicationStatusPending).
			Count(&pendingCount).Error; err != nil {
			return err
		}
		if pendingCount > 0 {
			return model.ErrAgentApplicationPendingExists
		}

		var existingProfile model.AgentProfile
		profileErr := tx.Where("user_id = ?", userId).First(&existingProfile).Error
		hasProfile := profileErr == nil
		if profileErr != nil && !errors.Is(profileErr, gorm.ErrRecordNotFound) {
			return profileErr
		}

		isUpgrade := false
		if applyType == model.AgentTypePersonal {
			if hasProfile {
				return common.NewMessage("Your account is already configured as an agent")
			}
		} else {
			if hasProfile {
				if existingProfile.EffectiveAgentType() == model.AgentTypeEnterprise {
					return common.NewMessage("Your account is already configured as an enterprise agent")
				}
				if existingProfile.Status != model.AgentStatusActive {
					return common.NewMessage("Only active personal agents can apply to upgrade to enterprise")
				}
				isUpgrade = true
			}
		}

		autoApprove := applyType == model.AgentTypePersonal && cfg.PersonalAutoApprove
		status := model.AgentApplicationStatusPending
		reviewedAt := int64(0)
		reviewNote := ""
		if autoApprove {
			status = model.AgentApplicationStatusApproved
			reviewedAt = now
			reviewNote = "Auto-approved per platform policy"
		}

		created = model.AgentApplication{
			UserId:                userId,
			ApplyType:             applyType,
			IsUpgrade:             isUpgrade,
			Status:                status,
			CompanyName:           companyName,
			TaxId:                 taxId,
			ContactName:           contactName,
			ContactPhone:          contactPhone,
			ContactEmail:          contactEmail,
			BusinessScope:         businessScope,
			ExpectedMonthlyVolume: expectedVol,
			BrandName:             brandName,
			BrandLogoURL:          brandLogoURL,
			BrandWelcomeText:      brandWelcome,
			BrandSupportContact:   brandSupport,
			SettlementBankName:    bankName,
			SettlementBankBranch:  bankBranch,
			SettlementBankAccount: bankAccount,
			SettlementAccountName: accountName,
			InvoiceType:           invoiceType,
			Remark:                remark,
			ReviewedBy:            0,
			ReviewedAt:            reviewedAt,
			ReviewNote:            reviewNote,
			CreatedAt:             now,
			UpdatedAt:             now,
		}
		if err := tx.Create(&created).Error; err != nil {
			return err
		}

		if autoApprove {
			parentAgentID, tier := resolveNaturalParentAgentTx(tx, user.InviterId, cfg.EffectiveMaxDepth())
			var existingTeam, existingSubs int64
			if err := tx.Model(&model.AgentRelation{}).Where("ancestor_id = ?", userId).Count(&existingTeam).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.AgentProfile{}).Where("parent_agent_id = ?", userId).Count(&existingSubs).Error; err != nil {
				return err
			}
			profile := model.AgentProfile{
				UserId:            userId,
				AgentType:         model.AgentTypePersonal,
				Status:            model.AgentStatusActive,
				Tier:              tier,
				ParentAgentId:     parentAgentID,
				MaxSubAgentDepth:  -1,
				CanCreateSubAgent: cfg.PersonalCanCreateSubAgent,
				ContactName:       contactName,
				ContactPhone:      contactPhone,
				ContactEmail:      contactEmail,
				TotalSubAgents:    int(existingSubs),
				TotalTeamUsers:    int(existingTeam),
				CreatedAt:         now,
				UpdatedAt:         now,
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
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	dtos := buildAgentApplicationDTOs([]model.AgentApplication{created})
	return &dtos[0], nil
}

func resolveNaturalParentAgentTx(tx *gorm.DB, inviterId int, maxDepth int) (int, int) {
	if inviterId <= 0 {
		return 0, 1
	}
	var parent model.AgentProfile
	if err := tx.Where("user_id = ?", inviterId).First(&parent).Error; err != nil {
		return 0, 1
	}
	if parent.Tier+1 > maxDepth {
		return 0, 1
	}
	return parent.UserId, parent.Tier + 1
}

// AdminListAgentApplications returns paginated agent applications for admin review.
func AdminListAgentApplications(filter AdminAgentApplicationFilter) (*PagedResult[AgentApplicationDTO], error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	query := model.DB.Table("agent_applications AS aa").
		Joins("LEFT JOIN users AS u ON u.id = aa.user_id")

	if t := strings.TrimSpace(filter.ApplyType); t != "" {
		query = query.Where("aa.apply_type = ?", t)
	}
	if st := strings.TrimSpace(filter.Status); st != "" {
		query = query.Where("aa.status = ?", st)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		if id, err := strconv.Atoi(kw); err == nil && id > 0 {
			query = query.Where("(aa.user_id = ? OR u.username LIKE ? OR aa.company_name LIKE ? OR aa.tax_id LIKE ? OR aa.contact_name LIKE ?)",
				id, pattern, pattern, pattern, pattern)
		} else {
			query = query.Where("(u.username LIKE ? OR aa.company_name LIKE ? OR aa.tax_id LIKE ? OR aa.contact_name LIKE ?)",
				pattern, pattern, pattern, pattern)
		}
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []model.AgentApplication
	if err := query.Select("aa.*").Order("aa.id desc").Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	return &PagedResult[AgentApplicationDTO]{
		Items:    buildAgentApplicationDTOs(rows),
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// AdminApproveAgentApplication atomically approves a pending application and either
// provisions a new AgentProfile or upgrades an existing Personal agent in place to
// Enterprise while preserving all agent_relations, invite_codes, aff_quota, and commissions.
func AdminApproveAgentApplication(applicationId int, adminUserId int, req AdminApproveApplicationRequest) (*AgentApplicationReviewResult, error) {
	if applicationId <= 0 {
		return nil, model.ErrAgentApplicationNotFound
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxDepth := cfg.EffectiveMaxDepth()

	var ratesJSON string
	var err error
	if len(req.CommissionRates) > 0 {
		ratesJSON, err = marshalValidatedRates(req.CommissionRates, maxDepth)
		if err != nil {
			return nil, err
		}
	}
	if req.MaxSubAgentDepth != nil && (*req.MaxSubAgentDepth < -1 || *req.MaxSubAgentDepth > operation_setting.AffiliateMaxAgentDepthLimit) {
		return nil, common.NewMessage("Invalid max sub-agent depth")
	}
	if req.MaxInviteCodes != nil && (*req.MaxInviteCodes < 0 || *req.MaxInviteCodes > operation_setting.AffiliateEnterpriseMaxCodesLimit) {
		return nil, common.NewMessage("Invalid max invite codes override")
	}
	if req.MaxTeamSeats != nil && (*req.MaxTeamSeats < 0 || *req.MaxTeamSeats > operation_setting.AffiliateEnterpriseMaxSeatsLimit) {
		return nil, common.NewMessage("Invalid max team seats override")
	}
	if req.AllocationSingleCap != nil && (*req.AllocationSingleCap < 0 || *req.AllocationSingleCap > int64(common.MaxWalletQuota)) {
		return nil, common.NewMessage("Invalid allocation single cap")
	}
	if req.AllocationDailyCap != nil && (*req.AllocationDailyCap < 0 || *req.AllocationDailyCap > int64(common.MaxWalletQuota)) {
		return nil, common.NewMessage("Invalid allocation daily cap")
	}

	var app model.AgentApplication
	var profile model.AgentProfile
	var targetUser model.User
	now := common.GetTimestamp()

	err = model.WithAgentReparentTx(func(tx *gorm.DB) error {
		if req.DefaultInviteeGroup != nil {
			if err := model.LockGroupBindings(tx); err != nil {
				return err
			}
		}
		if err := model.LockForUpdate(tx).Where("id = ?", applicationId).First(&app).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentApplicationNotFound
			}
			return err
		}
		if app.Status != model.AgentApplicationStatusPending {
			return model.ErrAgentApplicationAlreadyReviewed
		}
		if err := tx.Where("id = ?", app.UserId).First(&targetUser).Error; err != nil {
			return err
		}
		if targetUser.Status != common.UserStatusEnabled {
			return common.NewMessage("Applicant user account is disabled")
		}

		profileErr := tx.Where("user_id = ?", app.UserId).First(&profile).Error
		hasProfile := profileErr == nil
		if profileErr != nil && !errors.Is(profileErr, gorm.ErrRecordNotFound) {
			return profileErr
		}

		if hasProfile {
			// Guard against stale application downgrading an enterprise agent to personal
			// or re-applying at the same/lower tier without going through AdminUpdateAgent.
			if app.ApplyType == model.AgentTypePersonal || profile.EffectiveAgentType() == model.AgentTypeEnterprise {
				return common.NewMessage("Applicant is already configured at or above the requested agent type")
			}
			// In-place upgrade (Personal -> Enterprise): preserve id, user_id, lineage,
			// invite_codes, aff_quota, commissions, and payouts!
			if req.ParentAgentId != nil && *req.ParentAgentId != profile.ParentAgentId {
				newParent := *req.ParentAgentId
				if newParent > 0 {
					var p model.AgentProfile
					if err := tx.Where("user_id = ?", newParent).First(&p).Error; err != nil {
						return common.NewMessage("Parent agent does not exist")
					}
					if p.Tier+1 > maxDepth {
						return model.ErrAgentDepthExceeded
					}
				}
				if err := model.RebuildSubtreeRelationsTx(tx, app.UserId, newParent); err != nil {
					return err
				}
				if err := tx.Where("user_id = ?", app.UserId).First(&profile).Error; err != nil {
					return err
				}
			}

			updates := map[string]any{
				"agent_type": app.ApplyType,
				"status":     model.AgentStatusActive,
				"updated_at": now,
			}
			profile.AgentType = app.ApplyType
			profile.Status = model.AgentStatusActive

			if app.ApplyType == model.AgentTypeEnterprise {
				applyEnterpriseFieldsFromApp(&profile, &app, updates, req, cfg)
			} else {
				if app.ContactName != "" {
					updates["contact_name"] = app.ContactName
					profile.ContactName = app.ContactName
				}
				if app.ContactPhone != "" {
					updates["contact_phone"] = app.ContactPhone
					profile.ContactPhone = app.ContactPhone
				}
				if app.ContactEmail != "" {
					updates["contact_email"] = app.ContactEmail
					profile.ContactEmail = app.ContactEmail
				}
			}
			if req.Tier != nil {
				if *req.Tier < 1 || *req.Tier > maxDepth {
					return model.ErrAgentDepthExceeded
				}
				updates["tier"] = *req.Tier
				profile.Tier = *req.Tier
			}
			if req.MaxSubAgentDepth != nil {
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
			if ratesJSON != "" {
				updates["commission_rates_json"] = ratesJSON
				profile.CommissionRatesJSON = ratesJSON
			}
			if req.DefaultInviteeGroup != nil {
				grp := strings.TrimSpace(*req.DefaultInviteeGroup)
				if err := model.ValidateNewGroupBindings(tx, model.AddedGroups([]string{"default", profile.DefaultInviteeGroup}, []string{grp})); err != nil {
					return err
				}
				updates["default_invitee_group"] = grp
				profile.DefaultInviteeGroup = grp
			}
			if err := tx.Model(&model.AgentProfile{}).Where("id = ?", profile.Id).Updates(updates).Error; err != nil {
				return err
			}
			profile.UpdatedAt = now
		} else {
			// Provision brand-new AgentProfile.
			parentAgentID := 0
			tier := 1
			if req.ParentAgentId != nil {
				parentAgentID = *req.ParentAgentId
				if parentAgentID > 0 {
					if parentAgentID == app.UserId {
						return model.ErrAgentCycleDetected
					}
					var p model.AgentProfile
					if err := tx.Where("user_id = ?", parentAgentID).First(&p).Error; err != nil {
						return common.NewMessage("Parent agent does not exist")
					}
					tier = p.Tier + 1
					if targetUser.InviterId != parentAgentID {
						if err := model.RebuildSubtreeRelationsTx(tx, app.UserId, parentAgentID); err != nil {
							return err
						}
					}
				}
			} else {
				parentAgentID, tier = resolveNaturalParentAgentTx(tx, targetUser.InviterId, maxDepth)
			}
			if req.Tier != nil && *req.Tier > 0 {
				tier = *req.Tier
			}
			if tier < 1 || tier > maxDepth {
				return model.ErrAgentDepthExceeded
			}

			maxSubDepth := -1
			if req.MaxSubAgentDepth != nil {
				maxSubDepth = *req.MaxSubAgentDepth
			}
			canCreate := cfg.PersonalCanCreateSubAgent
			if app.ApplyType == model.AgentTypeEnterprise {
				canCreate = true
			}
			if req.CanCreateSubAgent != nil {
				canCreate = *req.CanCreateSubAgent
			}
			defaultGroup := ""
			if req.DefaultInviteeGroup != nil {
				defaultGroup = strings.TrimSpace(*req.DefaultInviteeGroup)
				if err := model.ValidateNewGroupBindings(tx, model.AddedGroups([]string{"default"}, []string{defaultGroup})); err != nil {
					return err
				}
			}

			var existingTeam, existingSubs int64
			if err := tx.Model(&model.AgentRelation{}).Where("ancestor_id = ?", app.UserId).Count(&existingTeam).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.AgentProfile{}).Where("parent_agent_id = ?", app.UserId).Count(&existingSubs).Error; err != nil {
				return err
			}

			profile = model.AgentProfile{
				UserId:              app.UserId,
				AgentType:           app.ApplyType,
				Status:              model.AgentStatusActive,
				Tier:                tier,
				ParentAgentId:       parentAgentID,
				MaxSubAgentDepth:    maxSubDepth,
				CanCreateSubAgent:   canCreate,
				CommissionRatesJSON: ratesJSON,
				DefaultInviteeGroup: defaultGroup,
				TotalSubAgents:      int(existingSubs),
				TotalTeamUsers:      int(existingTeam),
				ContactName:         app.ContactName,
				ContactPhone:        app.ContactPhone,
				ContactEmail:        app.ContactEmail,
				CreatedAt:           now,
				UpdatedAt:           now,
			}
			if app.ApplyType == model.AgentTypeEnterprise {
				dummyUpdates := map[string]any{}
				applyEnterpriseFieldsFromApp(&profile, &app, dummyUpdates, req, cfg)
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
		}

		note := truncateUTF8(strings.TrimSpace(req.ReviewNote), 255)
		app.Status = model.AgentApplicationStatusApproved
		app.ReviewedBy = adminUserId
		app.ReviewedAt = now
		app.ReviewNote = note
		app.UpdatedAt = now
		return tx.Model(&model.AgentApplication{}).Where("id = ?", app.Id).Updates(map[string]any{
			"status":      app.Status,
			"reviewed_by": app.ReviewedBy,
			"reviewed_at": app.ReviewedAt,
			"review_note": app.ReviewNote,
			"updated_at":  app.UpdatedAt,
		}).Error
	})
	if err != nil {
		return nil, err
	}

	if model.LOG_DB != nil {
		model.RecordLog(app.UserId, model.LogTypeSystem, common.NewMessage("Your {{type}} agent application has been approved", map[string]any{
			"type": app.ApplyType,
		}))
	}

	appDTOs := buildAgentApplicationDTOs([]model.AgentApplication{app})
	agentDTO := buildAgentProfileDTO(&profile, &targetUser, "", cfg)
	return &AgentApplicationReviewResult{
		Application: appDTOs[0],
		Agent:       agentDTO,
	}, nil
}

func applyEnterpriseFieldsFromApp(
	profile *model.AgentProfile,
	app *model.AgentApplication,
	updates map[string]any,
	req AdminApproveApplicationRequest,
	cfg operation_setting.AffiliateSetting,
) {
	brandName := strings.TrimSpace(app.BrandName)
	if brandName == "" {
		brandName = app.CompanyName
	}
	brandName = truncateUTF8(brandName, 100)
	canAlloc := cfg.EnterpriseQuotaAllocationEnable
	if req.CanAllocateQuota != nil {
		canAlloc = *req.CanAllocateQuota
	}

	profile.CompanyName = app.CompanyName
	profile.TaxId = app.TaxId
	profile.ContactName = app.ContactName
	profile.ContactPhone = app.ContactPhone
	profile.ContactEmail = app.ContactEmail
	profile.BrandName = brandName
	profile.BrandLogoURL = app.BrandLogoURL
	profile.BrandWelcomeText = app.BrandWelcomeText
	profile.BrandSupportContact = app.BrandSupportContact
	profile.SettlementBankName = app.SettlementBankName
	profile.SettlementBankBranch = app.SettlementBankBranch
	profile.SettlementBankAccount = app.SettlementBankAccount
	profile.SettlementAccountName = app.SettlementAccountName
	profile.DefaultInvoiceType = app.InvoiceType
	profile.CanAllocateQuota = canAlloc
	profile.ContractCode = truncateUTF8(strings.TrimSpace(req.ContractCode), 64)
	profile.ContractExpiresAt = req.ContractExpiresAt

	updates["company_name"] = profile.CompanyName
	updates["tax_id"] = profile.TaxId
	updates["contact_name"] = profile.ContactName
	updates["contact_phone"] = profile.ContactPhone
	updates["contact_email"] = profile.ContactEmail
	updates["brand_name"] = profile.BrandName
	updates["brand_logo_url"] = profile.BrandLogoURL
	updates["brand_welcome_text"] = profile.BrandWelcomeText
	updates["brand_support_contact"] = profile.BrandSupportContact
	updates["settlement_bank_name"] = profile.SettlementBankName
	updates["settlement_bank_branch"] = profile.SettlementBankBranch
	updates["settlement_bank_account"] = profile.SettlementBankAccount
	updates["settlement_account_name"] = profile.SettlementAccountName
	updates["default_invoice_type"] = profile.DefaultInvoiceType
	updates["can_allocate_quota"] = profile.CanAllocateQuota
	updates["contract_code"] = profile.ContractCode
	updates["contract_expires_at"] = profile.ContractExpiresAt

	if req.MaxInviteCodes != nil {
		profile.MaxInviteCodes = *req.MaxInviteCodes
		updates["max_invite_codes"] = *req.MaxInviteCodes
	}
	if req.MaxTeamSeats != nil {
		profile.MaxTeamSeats = *req.MaxTeamSeats
		updates["max_team_seats"] = *req.MaxTeamSeats
	}
	if req.AllocationSingleCap != nil {
		profile.AllocationSingleCap = *req.AllocationSingleCap
		updates["allocation_single_cap"] = *req.AllocationSingleCap
	}
	if req.AllocationDailyCap != nil {
		profile.AllocationDailyCap = *req.AllocationDailyCap
		updates["allocation_daily_cap"] = *req.AllocationDailyCap
	}
}

// AdminRejectAgentApplication rejects a pending agent application with an optional reason.
func AdminRejectAgentApplication(applicationId int, adminUserId int, reviewNote string) (*AgentApplicationDTO, error) {
	if applicationId <= 0 {
		return nil, model.ErrAgentApplicationNotFound
	}
	var app model.AgentApplication
	now := common.GetTimestamp()
	note := truncateUTF8(strings.TrimSpace(reviewNote), 255)

	err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.LockForUpdate(tx).Where("id = ?", applicationId).First(&app).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentApplicationNotFound
			}
			return err
		}
		if app.Status != model.AgentApplicationStatusPending {
			return model.ErrAgentApplicationAlreadyReviewed
		}
		app.Status = model.AgentApplicationStatusRejected
		app.ReviewedBy = adminUserId
		app.ReviewedAt = now
		app.ReviewNote = note
		app.UpdatedAt = now
		return tx.Model(&model.AgentApplication{}).Where("id = ?", app.Id).Updates(map[string]any{
			"status":      app.Status,
			"reviewed_by": app.ReviewedBy,
			"reviewed_at": app.ReviewedAt,
			"review_note": app.ReviewNote,
			"updated_at":  app.UpdatedAt,
		}).Error
	})
	if err != nil {
		return nil, err
	}
	if model.LOG_DB != nil {
		model.RecordLog(app.UserId, model.LogTypeSystem, common.NewMessage("Your {{type}} agent application was rejected", map[string]any{
			"type": app.ApplyType,
		}))
	}
	dtos := buildAgentApplicationDTOs([]model.AgentApplication{app})
	return &dtos[0], nil
}

// ============================================================================
// Enterprise Multi-Seat Team Members (agent_members)
// ============================================================================

// EnterpriseMemberDTO represents one delegated operator seat.
type EnterpriseMemberDTO struct {
	Id           int      `json:"id"`
	AgentUserId  int      `json:"agent_user_id"`
	MemberUserId int      `json:"member_user_id"`
	Username     string   `json:"username"`
	DisplayName  string   `json:"display_name"`
	Role         string   `json:"role"`
	Status       int      `json:"status"`
	Remark       string   `json:"remark"`
	AddedBy      int      `json:"added_by"`
	Permissions  []string `json:"permissions"`
	CreatedAt    int64    `json:"created_at"`
	UpdatedAt    int64    `json:"updated_at"`
}

// EnterpriseMemberListResponse powers GET /api/affiliate/enterprise/members.
type EnterpriseMemberListResponse struct {
	Items     []EnterpriseMemberDTO `json:"items"`
	MaxSeats  int                   `json:"max_seats"`
	UsedSeats int                   `json:"used_seats"`
}

// AddEnterpriseMemberRequest is the payload for POST /api/affiliate/enterprise/members.
type AddEnterpriseMemberRequest struct {
	MemberUserId int    `json:"member_user_id"`
	Username     string `json:"username"`
	Role         string `json:"role"`
	Remark       string `json:"remark"`
}

// UpdateEnterpriseMemberRequest is the payload for PUT /api/affiliate/enterprise/members/:member_user_id.
type UpdateEnterpriseMemberRequest struct {
	Role   *string `json:"role"`
	Status *int    `json:"status"`
	Remark *string `json:"remark"`
}

// ListEnterpriseMembersForActor lists all delegated seats for an enterprise workspace.
func ListEnterpriseMembersForActor(callerId int, requestedAgentId int) (*EnterpriseMemberListResponse, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermMembersRead)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxSeats := model.EffectiveAgentMaxTeamSeats(actor.Agent, cfg)

	type memberRow struct {
		model.AgentMember
		Username    string `gorm:"column:username"`
		DisplayName string `gorm:"column:display_name"`
	}
	var rows []memberRow
	if err := model.DB.Table("agent_members AS am").
		Joins("JOIN users AS u ON u.id = am.member_user_id").
		Select("am.*, COALESCE(u.username, '') AS username, COALESCE(u.display_name, '') AS display_name").
		Where("am.agent_user_id = ? AND u.deleted_at IS NULL", actor.TargetAgentUserId).
		Order("am.id asc").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	items := make([]EnterpriseMemberDTO, 0, len(rows))
	usedSeats := 0
	for _, r := range rows {
		if r.Status == model.AgentMemberStatusActive {
			usedSeats++
		}
		items = append(items, EnterpriseMemberDTO{
			Id:           r.Id,
			AgentUserId:  r.AgentUserId,
			MemberUserId: r.MemberUserId,
			Username:     r.Username,
			DisplayName:  r.DisplayName,
			Role:         r.Role,
			Status:       r.Status,
			Remark:       r.Remark,
			AddedBy:      r.AddedBy,
			Permissions:  slices.Clone(affiliateRolePermissions[r.Role]),
			CreatedAt:    r.CreatedAt,
			UpdatedAt:    r.UpdatedAt,
		})
	}
	return &EnterpriseMemberListResponse{
		Items:     items,
		MaxSeats:  maxSeats,
		UsedSeats: usedSeats,
	}, nil
}

// AddEnterpriseMemberForActor adds a platform user (by exact user_id or username)
// as a delegated operator seat on the enterprise workspace.
func AddEnterpriseMemberForActor(callerId int, requestedAgentId int, req AddEnterpriseMemberRequest) (*EnterpriseMemberDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermMembersManage)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	role := strings.TrimSpace(req.Role)
	if !model.IsValidDelegatedMemberRole(role) {
		return nil, common.NewMessage("Member role must be manager, sales, or finance")
	}
	remark := truncateUTF8(strings.TrimSpace(req.Remark), 255)
	cfg := operation_setting.SnapshotAffiliateSetting()
	maxSeats := model.EffectiveAgentMaxTeamSeats(actor.Agent, cfg)

	var targetUser model.User
	var created model.AgentMember
	now := common.GetTimestamp()

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var lockedAgent model.AgentProfile
		if err := model.LockForUpdate(tx).Where("user_id = ?", actor.TargetAgentUserId).First(&lockedAgent).Error; err != nil {
			return err
		}
		if req.MemberUserId > 0 {
			if err := tx.Where("id = ?", req.MemberUserId).First(&targetUser).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.NewMessage("Target user does not exist")
				}
				return err
			}
		} else if uname := strings.TrimSpace(req.Username); uname != "" {
			if err := tx.Where("username = ?", uname).First(&targetUser).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.NewMessage("Target user does not exist")
				}
				return err
			}
		} else {
			return common.NewMessage("Member user ID or exact username is required")
		}

		if targetUser.Status != common.UserStatusEnabled {
			return common.NewMessage("Target user account is disabled")
		}
		if targetUser.Id == actor.TargetAgentUserId {
			return common.NewMessage("Enterprise owner already has full access and cannot be added as a delegated seat")
		}

		var existing model.AgentMember
		dupErr := tx.Where("agent_user_id = ? AND member_user_id = ?", actor.TargetAgentUserId, targetUser.Id).First(&existing).Error
		if dupErr == nil {
			return common.NewMessage("This user is already a member of your enterprise workspace")
		}
		if !errors.Is(dupErr, gorm.ErrRecordNotFound) {
			return dupErr
		}

		var activeCount int64
		if err := tx.Model(&model.AgentMember{}).
			Where("agent_user_id = ? AND status = ?", actor.TargetAgentUserId, model.AgentMemberStatusActive).
			Count(&activeCount).Error; err != nil {
			return err
		}
		if int(activeCount) >= maxSeats {
			return model.ErrAgentMemberSeatLimitReached
		}

		created = model.AgentMember{
			AgentUserId:  actor.TargetAgentUserId,
			MemberUserId: targetUser.Id,
			Role:         role,
			Status:       model.AgentMemberStatusActive,
			Remark:       remark,
			AddedBy:      actor.ActorUserId,
			CreatedAt:    now,
			UpdatedAt:    now,
		}
		return tx.Create(&created).Error
	})
	if err != nil {
		return nil, err
	}

	return &EnterpriseMemberDTO{
		Id:           created.Id,
		AgentUserId:  created.AgentUserId,
		MemberUserId: created.MemberUserId,
		Username:     targetUser.Username,
		DisplayName:  targetUser.DisplayName,
		Role:         created.Role,
		Status:       created.Status,
		Remark:       created.Remark,
		AddedBy:      created.AddedBy,
		Permissions:  slices.Clone(affiliateRolePermissions[created.Role]),
		CreatedAt:    created.CreatedAt,
		UpdatedAt:    created.UpdatedAt,
	}, nil
}

// UpdateEnterpriseMemberForActor updates a delegated seat's role, status, or remark.
func UpdateEnterpriseMemberForActor(callerId int, requestedAgentId int, memberUserId int, req UpdateEnterpriseMemberRequest) (*EnterpriseMemberDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermMembersManage)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	if memberUserId <= 0 {
		return nil, model.ErrAgentMemberNotFound
	}
	cfg := operation_setting.SnapshotAffiliateSetting()

	var member model.AgentMember
	var targetUser model.User
	now := common.GetTimestamp()

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var lockedAgent model.AgentProfile
		if err := model.LockForUpdate(tx).Where("user_id = ?", actor.TargetAgentUserId).First(&lockedAgent).Error; err != nil {
			return err
		}
		if lockedAgent.EffectiveAgentType() != model.AgentTypeEnterprise || lockedAgent.Status != model.AgentStatusActive {
			return model.ErrAgentEnterpriseRequired
		}
		maxSeats := model.EffectiveAgentMaxTeamSeats(&lockedAgent, cfg)
		if err := model.LockForUpdate(tx).Where("agent_user_id = ? AND member_user_id = ?", actor.TargetAgentUserId, memberUserId).First(&member).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAgentMemberNotFound
			}
			return err
		}
		if err := tx.Where("id = ?", memberUserId).First(&targetUser).Error; err != nil {
			return err
		}
		updates := map[string]any{"updated_at": now}
		if req.Role != nil {
			r := strings.TrimSpace(*req.Role)
			if !model.IsValidDelegatedMemberRole(r) {
				return common.NewMessage("Member role must be manager, sales, or finance")
			}
			updates["role"] = r
			member.Role = r
		}
		if req.Status != nil {
			st := *req.Status
			if st != model.AgentMemberStatusActive && st != model.AgentMemberStatusDisabled {
				return common.NewMessage("Invalid member status")
			}
			if st == model.AgentMemberStatusActive && member.Status != model.AgentMemberStatusActive {
				var activeCount int64
				if err := tx.Model(&model.AgentMember{}).
					Where("agent_user_id = ? AND status = ?", actor.TargetAgentUserId, model.AgentMemberStatusActive).
					Count(&activeCount).Error; err != nil {
					return err
				}
				if int(activeCount) >= maxSeats {
					return model.ErrAgentMemberSeatLimitReached
				}
			}
			updates["status"] = st
			member.Status = st
		}
		if req.Remark != nil {
			v := truncateUTF8(strings.TrimSpace(*req.Remark), 255)
			updates["remark"] = v
			member.Remark = v
		}
		member.UpdatedAt = now
		return tx.Model(&model.AgentMember{}).Where("id = ?", member.Id).Updates(updates).Error
	})
	if err != nil {
		return nil, err
	}

	return &EnterpriseMemberDTO{
		Id:           member.Id,
		AgentUserId:  member.AgentUserId,
		MemberUserId: member.MemberUserId,
		Username:     targetUser.Username,
		DisplayName:  targetUser.DisplayName,
		Role:         member.Role,
		Status:       member.Status,
		Remark:       member.Remark,
		AddedBy:      member.AddedBy,
		Permissions:  slices.Clone(affiliateRolePermissions[member.Role]),
		CreatedAt:    member.CreatedAt,
		UpdatedAt:    member.UpdatedAt,
	}, nil
}

// RemoveEnterpriseMemberForActor deletes a delegated operator seat.
func RemoveEnterpriseMemberForActor(callerId int, requestedAgentId int, memberUserId int) error {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermMembersManage)
	if err != nil {
		return err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return model.ErrAgentEnterpriseRequired
	}
	res := model.DB.Where("agent_user_id = ? AND member_user_id = ?", actor.TargetAgentUserId, memberUserId).Delete(&model.AgentMember{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return model.ErrAgentMemberNotFound
	}
	return nil
}

// ============================================================================
// Channel / Campaign Attribution Analytics
// ============================================================================

// AffiliateChannelAnalyticsFilter filters GET /api/affiliate/analytics/channels.
type AffiliateChannelAnalyticsFilter struct {
	StartTimestamp int64
	EndTimestamp   int64
	OperatorUserId int
	CodeType       string
	Keyword        string
	Page           int
	PageSize       int
}

// ChannelCodeMetricsDTO holds per-invite-code conversion and revenue attribution stats.
type ChannelCodeMetricsDTO struct {
	InviteCodeId         int     `json:"invite_code_id"`
	Code                 string  `json:"code"`
	Label                string  `json:"label"`
	CodeType             string  `json:"code_type"`
	Status               int     `json:"status"`
	OperatorUserId       int     `json:"operator_user_id"`
	OperatorUsername     string  `json:"operator_username,omitempty"`
	Registrations        int64   `json:"registrations"`
	SubAgentsRecruited   int64   `json:"sub_agents_recruited"`
	ActivePayingUsers    int64   `json:"active_paying_users"`
	ConversionRate       float64 `json:"conversion_rate"`
	TotalRechargedQuota  int64   `json:"total_recharged_quota"`
	TotalCommissionQuota int64   `json:"total_commission_quota"`
}

// ChannelOperatorMetricsDTO aggregates conversion & commission stats by enterprise operator/sales rep.
type ChannelOperatorMetricsDTO struct {
	OperatorUserId       int    `json:"operator_user_id"`
	OperatorUsername     string `json:"operator_username"`
	CodeCount            int64  `json:"code_count"`
	Registrations        int64  `json:"registrations"`
	ActivePayingUsers    int64  `json:"active_paying_users"`
	TotalRechargedQuota  int64  `json:"total_recharged_quota"`
	TotalCommissionQuota int64  `json:"total_commission_quota"`
}

// AffiliateChannelAnalyticsResponse powers GET /api/affiliate/analytics/channels.
type AffiliateChannelAnalyticsResponse struct {
	Items             []ChannelCodeMetricsDTO     `json:"items"`
	Page              int                         `json:"page"`
	PageSize          int                         `json:"page_size"`
	Total             int64                       `json:"total"`
	LegacyCodeSummary *ChannelCodeMetricsDTO      `json:"legacy_code_summary,omitempty"`
	ByOperator        []ChannelOperatorMetricsDTO `json:"by_operator"`
}

var rechargeCommissionSourceTypes = []string{
	model.AffiliateSourceTopup,
	model.AffiliateSourceSubscription,
	model.AffiliateSourceRedemption,
	model.AffiliateSourceManualTopup,
}

// GetAffiliateChannelAnalyticsForActor computes per-invite-code conversion metrics
// and operator/sales attribution rollups across SQLite, MySQL, and PostgreSQL.
func GetAffiliateChannelAnalyticsForActor(
	callerId int,
	requestedAgentId int,
	filter AffiliateChannelAnalyticsFilter,
) (*AffiliateChannelAnalyticsResponse, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermAnalyticsView)
	if err != nil {
		return nil, err
	}
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)

	effectiveOperator := filter.OperatorUserId
	if actor.IsSalesScoped() {
		effectiveOperator = actor.ActorUserId
	}

	codeQuery := model.DB.Model(&model.InviteCode{}).Where("owner_user_id = ?", actor.TargetAgentUserId)
	if effectiveOperator > 0 {
		codeQuery = codeQuery.Where("operator_user_id = ?", effectiveOperator)
	}
	if ct := strings.TrimSpace(filter.CodeType); ct != "" {
		codeQuery = codeQuery.Where("code_type = ?", ct)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		codeQuery = codeQuery.Where("(code LIKE ? OR label LIKE ?)", pattern, pattern)
	}

	var total int64
	if err := codeQuery.Count(&total).Error; err != nil {
		return nil, err
	}
	var codes []model.InviteCode
	if err := codeQuery.Order("id desc").Limit(pageSize).Offset(offset).Find(&codes).Error; err != nil {
		return nil, err
	}

	codeIDs := make([]int, 0, len(codes))
	operatorIDs := make([]int, 0, len(codes)+1)
	for _, c := range codes {
		codeIDs = append(codeIDs, c.Id)
		if c.OperatorUserId > 0 {
			operatorIDs = append(operatorIDs, c.OperatorUserId)
		}
	}

	regByCode, subByCode, payByCode, volByCode, commByCode, err := loadCodeMetricsBatch(
		actor.TargetAgentUserId, codeIDs, filter.StartTimestamp, filter.EndTimestamp,
	)
	if err != nil {
		return nil, err
	}

	usernames := loadUsernameMap(append(operatorIDs, actor.TargetAgentUserId))
	items := make([]ChannelCodeMetricsDTO, 0, len(codes))
	for _, c := range codes {
		regs := regByCode[c.Id]
		paying := payByCode[c.Id]
		conv := 0.0
		if regs > 0 {
			conv = float64(paying) / float64(regs)
		}
		opId := c.OperatorUserId
		if opId == 0 {
			opId = c.OwnerUserId
		}
		items = append(items, ChannelCodeMetricsDTO{
			InviteCodeId:         c.Id,
			Code:                 c.Code,
			Label:                c.Label,
			CodeType:             c.CodeType,
			Status:               c.Status,
			OperatorUserId:       opId,
			OperatorUsername:     usernames[opId],
			Registrations:        regs,
			SubAgentsRecruited:   subByCode[c.Id],
			ActivePayingUsers:    paying,
			ConversionRate:       conv,
			TotalRechargedQuota:  volByCode[c.Id],
			TotalCommissionQuota: commByCode[c.Id],
		})
	}

	var legacySummary *ChannelCodeMetricsDTO
	if !actor.IsSalesScoped() && effectiveOperator == 0 {
		ownerUser, uErr := model.GetUserById(actor.TargetAgentUserId, false)
		if uErr == nil && ownerUser != nil {
			lReg, lSub, lPay, lVol, lComm, mErr := loadCodeMetricsBatch(
				actor.TargetAgentUserId, []int{0}, filter.StartTimestamp, filter.EndTimestamp,
			)
			if mErr == nil {
				regs := lReg[0]
				paying := lPay[0]
				conv := 0.0
				if regs > 0 {
					conv = float64(paying) / float64(regs)
				}
				legacySummary = &ChannelCodeMetricsDTO{
					InviteCodeId:         0,
					Code:                 ownerUser.AffCode,
					Label:                "Default Referral Link",
					CodeType:             model.InviteCodeTypeUser,
					Status:               model.InviteCodeStatusEnabled,
					OperatorUserId:       actor.TargetAgentUserId,
					OperatorUsername:     ownerUser.Username,
					Registrations:        regs,
					SubAgentsRecruited:   lSub[0],
					ActivePayingUsers:    paying,
					ConversionRate:       conv,
					TotalRechargedQuota:  lVol[0],
					TotalCommissionQuota: lComm[0],
				}
			}
		}
	}

	// Operator rollup across all accessible codes of this workspace.
	var allCodes []model.InviteCode
	allCodeQ := model.DB.Model(&model.InviteCode{}).
		Select("id", "owner_user_id", "operator_user_id").
		Where("owner_user_id = ?", actor.TargetAgentUserId)
	if effectiveOperator > 0 {
		allCodeQ = allCodeQ.Where("operator_user_id = ?", effectiveOperator)
	}
	if err := allCodeQ.Find(&allCodes).Error; err != nil {
		return nil, err
	}
	allCodeIDs := make([]int, 0, len(allCodes))
	allOpIDs := make([]int, 0, len(allCodes)+1)
	for _, c := range allCodes {
		allCodeIDs = append(allCodeIDs, c.Id)
		if c.OperatorUserId > 0 {
			allOpIDs = append(allOpIDs, c.OperatorUserId)
		} else {
			allOpIDs = append(allOpIDs, c.OwnerUserId)
		}
	}
	allOpNames := loadUsernameMap(allOpIDs)
	allReg, _, allPay, allVol, allComm, err := loadCodeMetricsBatch(
		actor.TargetAgentUserId, allCodeIDs, filter.StartTimestamp, filter.EndTimestamp,
	)
	if err != nil {
		return nil, err
	}
	opAggMap := make(map[int]*ChannelOperatorMetricsDTO)
	for _, c := range allCodes {
		opId := c.OperatorUserId
		if opId == 0 {
			opId = c.OwnerUserId
		}
		entry, ok := opAggMap[opId]
		if !ok {
			entry = &ChannelOperatorMetricsDTO{
				OperatorUserId:   opId,
				OperatorUsername: allOpNames[opId],
			}
			opAggMap[opId] = entry
		}
		entry.CodeCount++
		entry.Registrations += allReg[c.Id]
		entry.ActivePayingUsers += allPay[c.Id]
		entry.TotalRechargedQuota += allVol[c.Id]
		entry.TotalCommissionQuota += allComm[c.Id]
	}
	byOperator := make([]ChannelOperatorMetricsDTO, 0, len(opAggMap))
	for _, entry := range opAggMap {
		byOperator = append(byOperator, *entry)
	}
	slices.SortFunc(byOperator, func(a, b ChannelOperatorMetricsDTO) int {
		if a.TotalCommissionQuota != b.TotalCommissionQuota {
			if a.TotalCommissionQuota > b.TotalCommissionQuota {
				return -1
			}
			return 1
		}
		return a.OperatorUserId - b.OperatorUserId
	})

	return &AffiliateChannelAnalyticsResponse{
		Items:             items,
		Page:              page,
		PageSize:          pageSize,
		Total:             total,
		LegacyCodeSummary: legacySummary,
		ByOperator:        byOperator,
	}, nil
}

func loadCodeMetricsBatch(
	agentUserId int,
	codeIDs []int,
	startTs int64,
	endTs int64,
) (map[int]int64, map[int]int64, map[int]int64, map[int]int64, map[int]int64, error) {
	regMap := make(map[int]int64)
	subMap := make(map[int]int64)
	payMap := make(map[int]int64)
	volMap := make(map[int]int64)
	commMap := make(map[int]int64)
	if len(codeIDs) == 0 {
		return regMap, subMap, payMap, volMap, commMap, nil
	}

	type countRow struct {
		InviteCodeId int
		Cnt          int64
	}
	regQ := model.DB.Model(&model.AgentRelation{}).
		Select("invite_code_id, COUNT(*) AS cnt").
		Where("ancestor_id = ? AND depth = 1 AND invite_code_id IN ?", agentUserId, codeIDs)
	if startTs > 0 {
		regQ = regQ.Where("created_at >= ?", startTs)
	}
	if endTs > 0 {
		regQ = regQ.Where("created_at <= ?", endTs)
	}
	var regRows []countRow
	if err := regQ.Group("invite_code_id").Scan(&regRows).Error; err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for _, r := range regRows {
		regMap[r.InviteCodeId] = r.Cnt
	}

	subQ := model.DB.Table("agent_relations AS ar").
		Joins("JOIN agent_profiles AS ap ON ap.user_id = ar.descendant_id").
		Select("ar.invite_code_id AS invite_code_id, COUNT(*) AS cnt").
		Where("ar.ancestor_id = ? AND ar.depth = 1 AND ar.invite_code_id IN ?", agentUserId, codeIDs)
	if startTs > 0 {
		subQ = subQ.Where("ar.created_at >= ?", startTs)
	}
	if endTs > 0 {
		subQ = subQ.Where("ar.created_at <= ?", endTs)
	}
	var subRows []countRow
	if err := subQ.Group("ar.invite_code_id").Scan(&subRows).Error; err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for _, r := range subRows {
		subMap[r.InviteCodeId] = r.Cnt
	}

	type commAggRow struct {
		InviteCodeId int
		TotalComm    int64
	}
	commQ := model.DB.Model(&model.AffiliateCommission{}).
		Select("invite_code_id, COALESCE(SUM(commission_quota), 0) AS total_comm").
		Where("beneficiary_user_id = ? AND status = ? AND invite_code_id IN ?",
			agentUserId, model.AffiliateCommissionStatusSettled, codeIDs)
	if startTs > 0 {
		commQ = commQ.Where("created_at >= ?", startTs)
	}
	if endTs > 0 {
		commQ = commQ.Where("created_at <= ?", endTs)
	}
	var commRows []commAggRow
	if err := commQ.Group("invite_code_id").Scan(&commRows).Error; err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for _, r := range commRows {
		commMap[r.InviteCodeId] = r.TotalComm
	}

	type rechargeAggRow struct {
		InviteCodeId int
		PayingUsers  int64
		TotalBase    int64
	}
	rechQ := model.DB.Model(&model.AffiliateCommission{}).
		Select("invite_code_id, COUNT(DISTINCT source_user_id) AS paying_users, COALESCE(SUM(base_quota), 0) AS total_base").
		Where("beneficiary_user_id = ? AND status = ? AND source_type IN ? AND invite_code_id IN ?",
			agentUserId, model.AffiliateCommissionStatusSettled, rechargeCommissionSourceTypes, codeIDs)
	if startTs > 0 {
		rechQ = rechQ.Where("created_at >= ?", startTs)
	}
	if endTs > 0 {
		rechQ = rechQ.Where("created_at <= ?", endTs)
	}
	var rechRows []rechargeAggRow
	if err := rechQ.Group("invite_code_id").Scan(&rechRows).Error; err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for _, r := range rechRows {
		payMap[r.InviteCodeId] = r.PayingUsers
		volMap[r.InviteCodeId] = r.TotalBase
	}
	return regMap, subMap, payMap, volMap, commMap, nil
}

// ============================================================================
// Enterprise Customer Quota Allocation / Distribution
// ============================================================================

// QuotaAllocationDTO represents one enterprise-to-downline quota allocation record.
type QuotaAllocationDTO struct {
	Id               int    `json:"id"`
	AllocationNo     string `json:"allocation_no"`
	AgentUserId      int    `json:"agent_user_id"`
	AgentUsername    string `json:"agent_username,omitempty"`
	CompanyName      string `json:"company_name,omitempty"`
	OperatorUserId   int    `json:"operator_user_id"`
	OperatorUsername string `json:"operator_username,omitempty"`
	TargetUserId     int    `json:"target_user_id"`
	TargetUsername   string `json:"target_username,omitempty"`
	SourcePool       string `json:"source_pool"`
	QuotaAmount      int64  `json:"quota_amount"`
	IdempotencyKey   string `json:"idempotency_key"`
	Status           int    `json:"status"`
	Remark           string `json:"remark"`
	CreatedAt        int64  `json:"created_at"`
}

// CreateQuotaAllocationRequest is the payload for POST /api/affiliate/allocations.
type CreateQuotaAllocationRequest struct {
	TargetUserId   int    `json:"target_user_id"`
	SourcePool     string `json:"source_pool"`
	QuotaAmount    int64  `json:"quota_amount"`
	IdempotencyKey string `json:"idempotency_key"`
	Remark         string `json:"remark"`
}

// QuotaAllocationFilter filters GET /api/affiliate/allocations.
type QuotaAllocationFilter struct {
	TargetUserId   int
	SourcePool     string
	StartTimestamp int64
	EndTimestamp   int64
	Page           int
	PageSize       int
}

// AdminQuotaAllocationFilter filters GET /api/affiliate/admin/allocations.
type AdminQuotaAllocationFilter struct {
	AgentUserId    int
	TargetUserId   int
	SourcePool     string
	StartTimestamp int64
	EndTimestamp   int64
	Page           int
	PageSize       int
}

// QuotaAllocationListResult wraps paginated quota allocations plus daily cap progress.
type QuotaAllocationListResult struct {
	Items               []QuotaAllocationDTO `json:"items"`
	Page                int                  `json:"page"`
	PageSize            int                  `json:"page_size"`
	Total               int64                `json:"total"`
	TotalAllocatedQuota int64                `json:"total_allocated_quota"`
	TodayAllocatedQuota int64                `json:"today_allocated_quota"`
	SingleCap           int64                `json:"single_cap"`
	DailyCap            int64                `json:"daily_cap"`
	CanAllocateQuota    bool                 `json:"can_allocate_quota"`
}

// ListQuotaAllocationsForActor lists enterprise quota allocations and daily cap status.
func ListQuotaAllocationsForActor(callerId int, requestedAgentId int, filter QuotaAllocationFilter) (*QuotaAllocationListResult, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermAllocationsRead)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)

	base := model.DB.Model(&model.AgentQuotaAllocation{}).Where("agent_user_id = ?", actor.TargetAgentUserId)
	if filter.TargetUserId > 0 {
		base = base.Where("target_user_id = ?", filter.TargetUserId)
	}
	if sp := strings.TrimSpace(filter.SourcePool); sp != "" {
		base = base.Where("source_pool = ?", sp)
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
	var rows []model.AgentQuotaAllocation
	if err := base.Session(&gorm.Session{}).Order("id desc").Limit(pageSize).Offset(offset).Find(&rows).Error; err != nil {
		return nil, err
	}
	var sumAgg struct{ Total int64 }
	if err := base.Session(&gorm.Session{}).Select("COALESCE(SUM(quota_amount), 0) AS total").Scan(&sumAgg).Error; err != nil {
		return nil, err
	}

	utcNow := time.Now().UTC()
	dayStart := time.Date(utcNow.Year(), utcNow.Month(), utcNow.Day(), 0, 0, 0, 0, time.UTC).Unix()
	todayUsed, err := model.GetAgentDailyAllocatedQuotaTx(model.DB, actor.TargetAgentUserId, dayStart)
	if err != nil {
		return nil, err
	}

	return &QuotaAllocationListResult{
		Items:               buildQuotaAllocationDTOs(rows),
		Page:                page,
		PageSize:            pageSize,
		Total:               total,
		TotalAllocatedQuota: sumAgg.Total,
		TodayAllocatedQuota: todayUsed,
		SingleCap:           model.EffectiveAgentAllocationSingleCap(actor.Agent, cfg),
		DailyCap:            model.EffectiveAgentAllocationDailyCap(actor.Agent, cfg),
		CanAllocateQuota:    cfg.Enabled && cfg.EnterpriseQuotaAllocationEnable && actor.Agent.Status == model.AgentStatusActive && actor.Agent.CanAllocateQuota,
	}, nil
}

// AllocateQuotaForActor atomically allocates API quota from an enterprise agent's
// wallet or aff_quota pool to an active downline user or sub-agent.
func AllocateQuotaForActor(callerId int, requestedAgentId int, req CreateQuotaAllocationRequest) (*QuotaAllocationDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermAllocationsWrite)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	sourcePool := strings.TrimSpace(req.SourcePool)
	if sourcePool == "" {
		sourcePool = model.QuotaAllocationPoolWallet
	}
	if sourcePool == model.QuotaAllocationPoolAffQuota && !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, common.NewMessage("Payment compliance confirmation is required before distributing affiliate rewards")
	}

	var alloc *model.AgentQuotaAllocation
	var replayed bool
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		alloc, replayed, txErr = model.ExecuteQuotaAllocationTx(tx, model.ExecuteQuotaAllocationParams{
			AgentUserId:    actor.TargetAgentUserId,
			OperatorUserId: actor.ActorUserId,
			TargetUserId:   req.TargetUserId,
			SourcePool:     sourcePool,
			QuotaAmount:    req.QuotaAmount,
			IdempotencyKey: req.IdempotencyKey,
			Remark:         req.Remark,
			Config:         cfg,
		})
		return txErr
	})
	if err != nil {
		return nil, err
	}

	if !replayed && alloc != nil {
		if alloc.SourcePool == model.QuotaAllocationPoolWallet {
			model.SyncDebitUserQuotaCache(alloc.AgentUserId, int(alloc.QuotaAmount), common.LogText("enterprise quota allocation"))
		}
		model.SyncCreditUserQuotaCache(alloc.TargetUserId, int(alloc.QuotaAmount), common.LogText("enterprise quota allocation"))
		if model.LOG_DB != nil {
			model.RecordLog(alloc.AgentUserId, model.LogTypeSystem, common.NewMessage("Allocated {{quota}} to downline user #{{target}} ({{order}})", map[string]any{
				"quota":  logger.FormatQuota(int(alloc.QuotaAmount)),
				"target": alloc.TargetUserId,
				"order":  alloc.AllocationNo,
			}))
			model.RecordLog(alloc.TargetUserId, model.LogTypeTopup, common.NewMessage("Received {{quota}} quota allocated by enterprise partner ({{order}})", map[string]any{
				"quota": logger.FormatQuota(int(alloc.QuotaAmount)),
				"order": alloc.AllocationNo,
			}))
		}
		model.EmitAffiliateEvent(model.AffiliateEvent{
			EventType:   model.AffiliateWebhookEventAllocationCompleted,
			AgentUserId: alloc.AgentUserId,
			Payload: map[string]any{
				"allocation_id":    alloc.Id,
				"allocation_no":    alloc.AllocationNo,
				"agent_user_id":    alloc.AgentUserId,
				"operator_user_id": alloc.OperatorUserId,
				"target_user_id":   alloc.TargetUserId,
				"source_pool":      alloc.SourcePool,
				"quota_amount":     alloc.QuotaAmount,
				"remark":           alloc.Remark,
			},
		})
	}

	dtos := buildQuotaAllocationDTOs([]model.AgentQuotaAllocation{*alloc})
	return &dtos[0], nil
}

// AdminListQuotaAllocations lists all enterprise quota allocations platform-wide.
func AdminListQuotaAllocations(filter AdminQuotaAllocationFilter) (*PagedResult[QuotaAllocationDTO], error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	query := model.DB.Model(&model.AgentQuotaAllocation{})
	if filter.AgentUserId > 0 {
		query = query.Where("agent_user_id = ?", filter.AgentUserId)
	}
	if filter.TargetUserId > 0 {
		query = query.Where("target_user_id = ?", filter.TargetUserId)
	}
	if sp := strings.TrimSpace(filter.SourcePool); sp != "" {
		query = query.Where("source_pool = ?", sp)
	}
	if filter.StartTimestamp > 0 {
		query = query.Where("created_at >= ?", filter.StartTimestamp)
	}
	if filter.EndTimestamp > 0 {
		query = query.Where("created_at <= ?", filter.EndTimestamp)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []model.AgentQuotaAllocation
	if err := query.Order("id desc").Limit(pageSize).Offset(offset).Find(&rows).Error; err != nil {
		return nil, err
	}
	return &PagedResult[QuotaAllocationDTO]{
		Items:    buildQuotaAllocationDTOs(rows),
		Page:     page,
		PageSize: pageSize,
		Total:    total,
	}, nil
}

// ============================================================================
// Unified Payout / Settlement & Corporate Invoicing Workflow
// ============================================================================

// AffiliatePayoutDTO represents a personal or corporate payout record.
type AffiliatePayoutDTO struct {
	Id                  int     `json:"id"`
	PayoutNo            string  `json:"payout_no"`
	UserId              int     `json:"user_id"`
	Username            string  `json:"username,omitempty"`
	CompanyName         string  `json:"company_name,omitempty"`
	SubmittedByUserId   int     `json:"submitted_by_user_id"`
	SubmittedByUsername string  `json:"submitted_by_username,omitempty"`
	AgentType           string  `json:"agent_type"`
	QuotaAmount         int64   `json:"quota_amount"`
	FeeQuota            int64   `json:"fee_quota"`
	CashAmount          float64 `json:"cash_amount"`
	Currency            string  `json:"currency"`
	PayoutMethod        string  `json:"payout_method"`
	AccountName         string  `json:"account_name"`
	AccountNo           string  `json:"account_no"`
	BankName            string  `json:"bank_name"`
	BankBranch          string  `json:"bank_branch"`
	InvoiceType         string  `json:"invoice_type"`
	InvoiceTitle        string  `json:"invoice_title"`
	InvoiceTaxId        string  `json:"invoice_tax_id"`
	InvoiceStatus       string  `json:"invoice_status"`
	InvoiceNo           string  `json:"invoice_no"`
	Status              string  `json:"status"`
	UserRemark          string  `json:"user_remark"`
	ReviewNote          string  `json:"review_note"`
	PaymentReference    string  `json:"payment_reference"`
	ReviewedBy          int     `json:"reviewed_by"`
	ReviewedByUsername  string  `json:"reviewed_by_username,omitempty"`
	ReviewedAt          int64   `json:"reviewed_at"`
	PaidBy              int     `json:"paid_by"`
	PaidByUsername      string  `json:"paid_by_username,omitempty"`
	PaidAt              int64   `json:"paid_at"`
	CreatedAt           int64   `json:"created_at"`
	UpdatedAt           int64   `json:"updated_at"`
}

// AffiliatePayoutListResult wraps paginated payout records with escrow/paid totals.
type AffiliatePayoutListResult struct {
	Items              []AffiliatePayoutDTO `json:"items"`
	Page               int                  `json:"page"`
	PageSize           int                  `json:"page_size"`
	Total              int64                `json:"total"`
	TotalEscrowedQuota int64                `json:"total_escrowed_quota"`
	TotalPaidQuota     int64                `json:"total_paid_quota"`
}

// CreateAffiliatePayoutRequest is the payload for POST /api/affiliate/payouts.
type CreateAffiliatePayoutRequest struct {
	QuotaAmount  int64  `json:"quota_amount"`
	PayoutMethod string `json:"payout_method"`
	AccountName  string `json:"account_name"`
	AccountNo    string `json:"account_no"`
	BankName     string `json:"bank_name"`
	BankBranch   string `json:"bank_branch"`
	InvoiceType  string `json:"invoice_type"`
	InvoiceTitle string `json:"invoice_title"`
	InvoiceTaxId string `json:"invoice_tax_id"`
	UserRemark   string `json:"user_remark"`
}

// AffiliatePayoutFilter filters GET /api/affiliate/payouts.
type AffiliatePayoutFilter struct {
	Status       string
	PayoutMethod string
	Page         int
	PageSize     int
}

// AdminAffiliatePayoutFilter filters GET /api/affiliate/admin/payouts.
type AdminAffiliatePayoutFilter struct {
	UserId        int
	AgentType     string
	Status        string
	PayoutMethod  string
	InvoiceStatus string
	Keyword       string
	Page          int
	PageSize      int
}

// AdminPayoutActionRequest is the payload for admin approve/pay/reject payout actions.
type AdminPayoutActionRequest struct {
	ReviewNote             string `json:"review_note"`
	PaymentReference       string `json:"payment_reference"`
	InvoiceStatus          string `json:"invoice_status"`
	InvoiceNo              string `json:"invoice_no"`
	ConfirmInvoiceReceived bool   `json:"confirm_invoice_received"`
}

// AdminPayoutInvoiceRequest is the payload for PUT /api/affiliate/admin/payouts/:id/invoice.
type AdminPayoutInvoiceRequest struct {
	InvoiceStatus string `json:"invoice_status"`
	InvoiceNo     string `json:"invoice_no"`
}

// ListAffiliatePayoutsForActor lists workspace payouts plus escrowed and paid totals.
func ListAffiliatePayoutsForActor(callerId int, requestedAgentId int, filter AffiliatePayoutFilter) (*AffiliatePayoutListResult, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermPayoutsRead)
	if err != nil {
		return nil, err
	}
	return listAffiliatePayoutsInternal(AdminAffiliatePayoutFilter{
		UserId:       actor.TargetAgentUserId,
		Status:       filter.Status,
		PayoutMethod: filter.PayoutMethod,
		Page:         filter.Page,
		PageSize:     filter.PageSize,
	})
}

// AdminListAffiliatePayouts lists all platform payouts with filters and totals.
func AdminListAffiliatePayouts(filter AdminAffiliatePayoutFilter) (*AffiliatePayoutListResult, error) {
	return listAffiliatePayoutsInternal(filter)
}

func listAffiliatePayoutsInternal(filter AdminAffiliatePayoutFilter) (*AffiliatePayoutListResult, error) {
	page, pageSize, offset := normalizeAffiliatePagination(filter.Page, filter.PageSize)
	base := model.DB.Table("affiliate_payouts AS ap").
		Joins("LEFT JOIN users AS u ON u.id = ap.user_id")

	if filter.UserId > 0 {
		base = base.Where("ap.user_id = ?", filter.UserId)
	}
	if at := strings.TrimSpace(filter.AgentType); at != "" {
		base = base.Where("ap.agent_type = ?", at)
	}
	if st := strings.TrimSpace(filter.Status); st != "" {
		base = base.Where("ap.status = ?", st)
	}
	if pm := strings.TrimSpace(filter.PayoutMethod); pm != "" {
		base = base.Where("ap.payout_method = ?", pm)
	}
	if is := strings.TrimSpace(filter.InvoiceStatus); is != "" {
		base = base.Where("ap.invoice_status = ?", is)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		pattern := "%" + kw + "%"
		base = base.Where("(ap.payout_no LIKE ? OR u.username LIKE ? OR ap.account_name LIKE ? OR ap.invoice_title LIKE ?)",
			pattern, pattern, pattern, pattern)
	}

	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []model.AffiliatePayout
	if err := base.Session(&gorm.Session{}).Select("ap.*").Order("ap.id desc").Limit(pageSize).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, err
	}

	var escrowedAgg, paidAgg struct{ Total int64 }
	if err := base.Session(&gorm.Session{}).
		Select("COALESCE(SUM(ap.quota_amount), 0) AS total").
		Where("ap.status IN ?", []string{model.AffiliatePayoutStatusPending, model.AffiliatePayoutStatusApproved}).
		Scan(&escrowedAgg).Error; err != nil {
		return nil, err
	}
	if err := base.Session(&gorm.Session{}).
		Select("COALESCE(SUM(ap.quota_amount), 0) AS total").
		Where("ap.status = ?", model.AffiliatePayoutStatusPaid).
		Scan(&paidAgg).Error; err != nil {
		return nil, err
	}

	return &AffiliatePayoutListResult{
		Items:              buildAffiliatePayoutDTOs(rows),
		Page:               page,
		PageSize:           pageSize,
		Total:              total,
		TotalEscrowedQuota: escrowedAgg.Total,
		TotalPaidQuota:     paidAgg.Total,
	}, nil
}

// CreateAffiliatePayoutForActor atomically escrows aff_quota into a new payout request.
func CreateAffiliatePayoutForActor(callerId int, requestedAgentId int, req CreateAffiliatePayoutRequest) (*AffiliatePayoutDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermPayoutsWrite)
	if err != nil {
		return nil, err
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled || !cfg.PayoutEnabled {
		return nil, common.NewMessage("Affiliate payouts are currently disabled")
	}
	if !operation_setting.IsPaymentComplianceConfirmed() {
		return nil, common.NewMessage("Payment compliance confirmation is required before requesting payouts")
	}
	if req.QuotaAmount < cfg.EffectivePayoutMinQuota() {
		return nil, common.NewMessage("Payout amount is below the minimum threshold")
	}
	if req.QuotaAmount > int64(common.MaxWalletQuota) {
		return nil, common.NewMessage("Payout amount exceeds maximum allowed limit")
	}

	method := strings.TrimSpace(req.PayoutMethod)
	if !cfg.SupportsPayoutMethod(method) {
		return nil, common.NewMessage("Selected payout method is not enabled")
	}

	agentType := model.AgentTypePersonal
	if actor.Agent != nil {
		if actor.Agent.Status != model.AgentStatusActive {
			return nil, model.ErrAgentNotAuthorized
		}
		agentType = actor.Agent.EffectiveAgentType()
	}
	if method == operation_setting.AffiliatePayoutMethodCorporateBank && agentType != model.AgentTypeEnterprise {
		return nil, model.ErrAgentEnterpriseRequired
	}

	accountName := strings.TrimSpace(req.AccountName)
	accountNo := strings.TrimSpace(req.AccountNo)
	bankName := strings.TrimSpace(req.BankName)
	bankBranch := strings.TrimSpace(req.BankBranch)
	invoiceType := strings.TrimSpace(req.InvoiceType)
	invoiceTitle := strings.TrimSpace(req.InvoiceTitle)
	invoiceTaxId := strings.TrimSpace(req.InvoiceTaxId)

	// Prefill verified enterprise settlement & invoice defaults when omitted.
	if agentType == model.AgentTypeEnterprise && actor.Agent != nil {
		if accountName == "" {
			accountName = actor.Agent.SettlementAccountName
		}
		if accountNo == "" {
			accountNo = actor.Agent.SettlementBankAccount
		}
		if bankName == "" {
			bankName = actor.Agent.SettlementBankName
		}
		if bankBranch == "" {
			bankBranch = actor.Agent.SettlementBankBranch
		}
		if invoiceType == "" {
			invoiceType = actor.Agent.DefaultInvoiceType
		}
		if invoiceTitle == "" {
			invoiceTitle = actor.Agent.CompanyName
		}
		if invoiceTaxId == "" {
			invoiceTaxId = actor.Agent.TaxId
		}
	}

	if accountName == "" || accountNo == "" {
		return nil, common.NewMessage("Beneficiary account name and account number are required")
	}
	if (method == operation_setting.AffiliatePayoutMethodPersonalBank || method == operation_setting.AffiliatePayoutMethodCorporateBank) && bankName == "" {
		return nil, common.NewMessage("Bank name is required for bank transfers")
	}
	if invoiceType == "" {
		invoiceType = model.AffiliateInvoiceTypeNone
	}
	if !model.IsValidInvoiceType(invoiceType) {
		return nil, common.NewMessage("Invalid invoice type")
	}

	invoiceStatus := model.AffiliateInvoiceStatusNotRequired
	if agentType == model.AgentTypeEnterprise {
		if cfg.EnterpriseRequireInvoice {
			if invoiceType == model.AffiliateInvoiceTypeNone {
				return nil, common.NewMessage("Corporate VAT invoice type is required for enterprise payouts")
			}
			if invoiceTitle == "" || invoiceTaxId == "" {
				return nil, common.NewMessage("Invoice title and tax ID are required for enterprise payouts")
			}
			invoiceStatus = model.AffiliateInvoiceStatusPending
		} else if invoiceType != model.AffiliateInvoiceTypeNone {
			if invoiceTitle == "" || invoiceTaxId == "" {
				return nil, common.NewMessage("Invoice title and tax ID are required when requesting an invoice")
			}
			invoiceStatus = model.AffiliateInvoiceStatusPending
		}
	} else {
		// Personal payouts do not use corporate VAT invoicing.
		invoiceType = model.AffiliateInvoiceTypeNone
		invoiceTitle = ""
		invoiceTaxId = ""
		invoiceStatus = model.AffiliateInvoiceStatusNotRequired
	}

	cashAmount, currency := computePayoutCashSnapshot(req.QuotaAmount)
	now := common.GetTimestamp()
	payout := model.AffiliatePayout{
		PayoutNo:          model.GenerateAffiliateOrderNo("PO"),
		UserId:            actor.TargetAgentUserId,
		SubmittedByUserId: actor.ActorUserId,
		AgentType:         agentType,
		QuotaAmount:       req.QuotaAmount,
		FeeQuota:          0,
		CashAmount:        cashAmount,
		Currency:          currency,
		PayoutMethod:      method,
		AccountName:       truncateUTF8(accountName, 128),
		AccountNo:         truncateUTF8(accountNo, 128),
		BankName:          truncateUTF8(bankName, 128),
		BankBranch:        truncateUTF8(bankBranch, 128),
		InvoiceType:       invoiceType,
		InvoiceTitle:      truncateUTF8(invoiceTitle, 128),
		InvoiceTaxId:      truncateUTF8(invoiceTaxId, 64),
		InvoiceStatus:     invoiceStatus,
		Status:            model.AffiliatePayoutStatusPending,
		UserRemark:        truncateUTF8(strings.TrimSpace(req.UserRemark), 255),
		CreatedAt:         now,
		UpdatedAt:         now,
	}

	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		return model.CreatePayoutEscrowTx(tx, &payout)
	}); err != nil {
		return nil, err
	}

	if model.LOG_DB != nil {
		model.RecordLog(payout.UserId, model.LogTypeSystem, common.NewMessage("Submitted payout request {{order}} for {{quota}}", map[string]any{
			"order": payout.PayoutNo,
			"quota": logger.FormatQuota(int(payout.QuotaAmount)),
		}))
	}
	emitPayoutUpdatedEvent(&payout)

	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{payout})
	return &dtos[0], nil
}

// CancelAffiliatePayoutForActor cancels a pending payout and atomically refunds escrowed aff_quota.
func CancelAffiliatePayoutForActor(callerId int, requestedAgentId int, payoutId int, note string) (*AffiliatePayoutDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermPayoutsWrite)
	if err != nil {
		return nil, err
	}
	var updated *model.AffiliatePayout
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		updated, txErr = model.TransitionPayoutStatusTx(tx, payoutId, actor.TargetAgentUserId, model.AffiliatePayoutStatusCancelled, model.PayoutTransitionOptions{
			ActorUserId: actor.ActorUserId,
			ReviewNote:  note,
		})
		return txErr
	})
	if err != nil {
		return nil, err
	}
	if model.LOG_DB != nil {
		model.RecordLog(updated.UserId, model.LogTypeSystem, common.NewMessage("Cancelled payout request {{order}}; refunded {{quota}} to rewards", map[string]any{
			"order": updated.PayoutNo,
			"quota": logger.FormatQuota(int(updated.QuotaAmount)),
		}))
	}
	emitPayoutUpdatedEvent(updated)
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{*updated})
	return &dtos[0], nil
}

// SubmitAffiliatePayoutInvoiceForActor lets an enterprise owner/finance submit an invoice number.
func SubmitAffiliatePayoutInvoiceForActor(callerId int, requestedAgentId int, payoutId int, invoiceNo string) (*AffiliatePayoutDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermPayoutsWrite)
	if err != nil {
		return nil, err
	}
	trimmed := truncateUTF8(strings.TrimSpace(invoiceNo), 64)
	if trimmed == "" {
		return nil, common.NewMessage("Invoice number is required")
	}

	var payout model.AffiliatePayout
	now := common.GetTimestamp()
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.LockForUpdate(tx).Where("id = ? AND user_id = ?", payoutId, actor.TargetAgentUserId).First(&payout).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAffiliatePayoutNotFound
			}
			return err
		}
		if payout.AgentType != model.AgentTypeEnterprise || payout.InvoiceStatus == model.AffiliateInvoiceStatusNotRequired {
			return common.NewMessage("Invoice submission is only supported for corporate payouts requiring an invoice")
		}
		if payout.Status != model.AffiliatePayoutStatusPending && payout.Status != model.AffiliatePayoutStatusApproved {
			return model.ErrAffiliatePayoutInvalidTransition
		}
		payout.InvoiceNo = trimmed
		payout.UpdatedAt = now
		res := tx.Model(&model.AffiliatePayout{}).
			Where("id = ? AND status IN ?", payout.Id, []string{model.AffiliatePayoutStatusPending, model.AffiliatePayoutStatusApproved}).
			Updates(map[string]any{
				"invoice_no": trimmed,
				"updated_at": now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return model.ErrAffiliatePayoutInvalidTransition
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{payout})
	return &dtos[0], nil
}

// AdminApproveAffiliatePayout transitions pending -> approved.
func AdminApproveAffiliatePayout(payoutId int, adminUserId int, req AdminPayoutActionRequest) (*AffiliatePayoutDTO, error) {
	var updated *model.AffiliatePayout
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		updated, txErr = model.TransitionPayoutStatusTx(tx, payoutId, 0, model.AffiliatePayoutStatusApproved, model.PayoutTransitionOptions{
			ActorUserId:   adminUserId,
			ReviewNote:    req.ReviewNote,
			InvoiceStatus: strings.TrimSpace(req.InvoiceStatus),
			InvoiceNo:     req.InvoiceNo,
		})
		return txErr
	})
	if err != nil {
		return nil, err
	}
	emitPayoutUpdatedEvent(updated)
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{*updated})
	return &dtos[0], nil
}

// AdminPayAffiliatePayout transitions pending|approved -> paid.
func AdminPayAffiliatePayout(payoutId int, adminUserId int, req AdminPayoutActionRequest) (*AffiliatePayoutDTO, error) {
	cfg := operation_setting.SnapshotAffiliateSetting()
	var updated *model.AffiliatePayout
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		updated, txErr = model.TransitionPayoutStatusTx(tx, payoutId, 0, model.AffiliatePayoutStatusPaid, model.PayoutTransitionOptions{
			ActorUserId:            adminUserId,
			ReviewNote:             req.ReviewNote,
			PaymentReference:       req.PaymentReference,
			InvoiceStatus:          strings.TrimSpace(req.InvoiceStatus),
			InvoiceNo:              req.InvoiceNo,
			ConfirmInvoiceReceived: req.ConfirmInvoiceReceived,
			RequireEnterpriseInv:   cfg.EnterpriseRequireInvoice,
		})
		return txErr
	})
	if err != nil {
		return nil, err
	}
	if model.LOG_DB != nil {
		model.RecordLog(updated.UserId, model.LogTypeSystem, common.NewMessage("Payout {{order}} ({{quota}}) has been marked paid", map[string]any{
			"order": updated.PayoutNo,
			"quota": logger.FormatQuota(int(updated.QuotaAmount)),
		}))
	}
	emitPayoutUpdatedEvent(updated)
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{*updated})
	return &dtos[0], nil
}

// AdminRejectAffiliatePayout transitions pending|approved -> rejected and refunds aff_quota.
func AdminRejectAffiliatePayout(payoutId int, adminUserId int, req AdminPayoutActionRequest) (*AffiliatePayoutDTO, error) {
	var updated *model.AffiliatePayout
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		updated, txErr = model.TransitionPayoutStatusTx(tx, payoutId, 0, model.AffiliatePayoutStatusRejected, model.PayoutTransitionOptions{
			ActorUserId: adminUserId,
			ReviewNote:  req.ReviewNote,
		})
		return txErr
	})
	if err != nil {
		return nil, err
	}
	if model.LOG_DB != nil {
		model.RecordLog(updated.UserId, model.LogTypeSystem, common.NewMessage("Payout {{order}} was rejected; {{quota}} refunded to rewards", map[string]any{
			"order": updated.PayoutNo,
			"quota": logger.FormatQuota(int(updated.QuotaAmount)),
		}))
	}
	emitPayoutUpdatedEvent(updated)
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{*updated})
	return &dtos[0], nil
}

// AdminUpdateAffiliatePayoutInvoice updates invoice_status and optional invoice_no.
func AdminUpdateAffiliatePayoutInvoice(payoutId int, adminUserId int, req AdminPayoutInvoiceRequest) (*AffiliatePayoutDTO, error) {
	if payoutId <= 0 {
		return nil, model.ErrAffiliatePayoutNotFound
	}
	invStatus := strings.TrimSpace(req.InvoiceStatus)
	if invStatus != "" && !model.IsValidInvoiceStatus(invStatus) {
		return nil, common.NewMessage("Invalid invoice status")
	}
	invNo := truncateUTF8(strings.TrimSpace(req.InvoiceNo), 64)
	if invStatus == "" && invNo == "" {
		return nil, common.NewMessage("Invoice status or invoice number is required")
	}
	var payout model.AffiliatePayout
	now := common.GetTimestamp()
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.LockForUpdate(tx).Where("id = ?", payoutId).First(&payout).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrAffiliatePayoutNotFound
			}
			return err
		}
		if payout.Status == model.AffiliatePayoutStatusRejected || payout.Status == model.AffiliatePayoutStatusCancelled {
			return model.ErrAffiliatePayoutInvalidTransition
		}
		updates := map[string]any{"updated_at": now}
		if invStatus != "" {
			updates["invoice_status"] = invStatus
			payout.InvoiceStatus = invStatus
		}
		if invNo != "" {
			updates["invoice_no"] = invNo
			payout.InvoiceNo = invNo
		}
		payout.UpdatedAt = now
		res := tx.Model(&model.AffiliatePayout{}).
			Where("id = ? AND status NOT IN ?", payout.Id, []string{model.AffiliatePayoutStatusRejected, model.AffiliatePayoutStatusCancelled}).
			Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return model.ErrAffiliatePayoutInvalidTransition
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	dtos := buildAffiliatePayoutDTOs([]model.AffiliatePayout{payout})
	return &dtos[0], nil
}

func emitPayoutUpdatedEvent(payout *model.AffiliatePayout) {
	if payout == nil {
		return
	}
	model.EmitAffiliateEvent(model.AffiliateEvent{
		EventType:   model.AffiliateWebhookEventPayoutUpdated,
		AgentUserId: payout.UserId,
		Payload: map[string]any{
			"payout_id":         payout.Id,
			"payout_no":         payout.PayoutNo,
			"user_id":           payout.UserId,
			"agent_type":        payout.AgentType,
			"quota_amount":      payout.QuotaAmount,
			"cash_amount":       payout.CashAmount,
			"currency":          payout.Currency,
			"payout_method":     payout.PayoutMethod,
			"status":            payout.Status,
			"invoice_status":    payout.InvoiceStatus,
			"invoice_no":        payout.InvoiceNo,
			"payment_reference": payout.PaymentReference,
		},
	})
}

func computePayoutCashSnapshot(quotaAmount int64) (float64, string) {
	qpu := common.QuotaPerUnit
	if qpu <= 0 {
		qpu = 500000
	}
	usd := decimal.NewFromInt(quotaAmount).Div(decimal.NewFromFloat(qpu))
	displayType := operation_setting.GetQuotaDisplayType()
	currency := "USD"
	amount := usd
	if strings.EqualFold(displayType, "CNY") && operation_setting.USDExchangeRate > 0 {
		currency = "CNY"
		amount = usd.Mul(decimal.NewFromFloat(operation_setting.USDExchangeRate))
	} else if strings.EqualFold(displayType, "CUSTOM") {
		gs := operation_setting.GetGeneralSetting()
		if gs != nil && gs.CustomCurrencyExchangeRate > 0 {
			if sym := strings.TrimSpace(gs.CustomCurrencySymbol); sym != "" {
				currency = truncateUTF8(sym, 16)
			}
			amount = usd.Mul(decimal.NewFromFloat(gs.CustomCurrencyExchangeRate))
		}
	}
	val, _ := amount.Round(4).Float64()
	return val, currency
}

// ============================================================================
// Reconciliation Statements & Formula-Safe CSV Export
// ============================================================================

// AffiliateStatementFilter filters GET /api/affiliate/statements.
type AffiliateStatementFilter struct {
	Month          string // optional "YYYY-MM"
	StartTimestamp int64
	EndTimestamp   int64
}

// StatementSourceBreakdown aggregates commissions by source_type in a period.
type StatementSourceBreakdown struct {
	SourceType      string `json:"source_type"`
	Count           int64  `json:"count"`
	BaseQuota       int64  `json:"base_quota"`
	CommissionQuota int64  `json:"commission_quota"`
	ReversedQuota   int64  `json:"reversed_quota"`
}

// StatementLevelBreakdown aggregates commissions by hierarchy level in a period.
type StatementLevelBreakdown struct {
	Level           int   `json:"level"`
	Count           int64 `json:"count"`
	CommissionQuota int64 `json:"commission_quota"`
	ReversedQuota   int64 `json:"reversed_quota"`
}

// StatementSubAgentBreakdown summarizes a direct sub-agent's contribution in a period.
type StatementSubAgentBreakdown struct {
	UserId                int    `json:"user_id"`
	Username              string `json:"username"`
	DisplayName           string `json:"display_name"`
	Tier                  int    `json:"tier"`
	AgentType             string `json:"agent_type"`
	TeamUsers             int    `json:"team_users"`
	CommissionContributed int64  `json:"commission_contributed"`
}

// AffiliateStatementResponse powers GET /api/affiliate/statements.
type AffiliateStatementResponse struct {
	PeriodStart             int64                        `json:"period_start"`
	PeriodEnd               int64                        `json:"period_end"`
	AgentUserId             int                          `json:"agent_user_id"`
	AgentType               string                       `json:"agent_type"`
	CompanyName             string                       `json:"company_name,omitempty"`
	CommissionSettledQuota  int64                        `json:"commission_settled_quota"`
	CommissionSettledCount  int64                        `json:"commission_settled_count"`
	CommissionReversedQuota int64                        `json:"commission_reversed_quota"`
	CommissionReversedCount int64                        `json:"commission_reversed_count"`
	NetCommissionQuota      int64                        `json:"net_commission_quota"`
	PayoutRequestedQuota    int64                        `json:"payout_requested_quota"`
	PayoutPaidQuota         int64                        `json:"payout_paid_quota"`
	PayoutEscrowedQuota     int64                        `json:"payout_escrowed_quota"`
	AllocationOutQuota      int64                        `json:"allocation_out_quota"`
	AllocationOutCount      int64                        `json:"allocation_out_count"`
	CurrentAffQuota         int                          `json:"current_aff_quota"`
	CurrentEscrowedQuota    int64                        `json:"current_escrowed_quota"`
	BySourceType            []StatementSourceBreakdown   `json:"by_source_type"`
	ByLevel                 []StatementLevelBreakdown    `json:"by_level"`
	ByInviteCode            []ChannelCodeMetricsDTO      `json:"by_invite_code"`
	BySubAgent              []StatementSubAgentBreakdown `json:"by_sub_agent"`
}

// AffiliateCSVExportFilter configures GET /api/affiliate/statements/export.
type AffiliateCSVExportFilter struct {
	ExportType     string // "commissions" | "payouts" | "allocations" | "summary"
	Month          string
	StartTimestamp int64
	EndTimestamp   int64
}

// AdminAffiliateCSVExportFilter configures GET /api/affiliate/admin/statements/export.
type AdminAffiliateCSVExportFilter struct {
	ExportType     string // "commissions" | "payouts" | "allocations"
	AgentUserId    int
	Month          string
	StartTimestamp int64
	EndTimestamp   int64
}

func resolveStatementPeriod(month string, startTs int64, endTs int64) (int64, int64, error) {
	m := strings.TrimSpace(month)
	if m != "" {
		parsed, err := time.Parse("2006-01", m)
		if err != nil {
			return 0, 0, common.NewMessage("Month must be in YYYY-MM format")
		}
		start := time.Date(parsed.Year(), parsed.Month(), 1, 0, 0, 0, 0, time.UTC)
		end := start.AddDate(0, 1, 0).Add(-time.Second)
		return start.Unix(), end.Unix(), nil
	}
	if startTs <= 0 && endTs <= 0 {
		now := time.Now().UTC()
		start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
		return start.Unix(), now.Unix(), nil
	}
	if endTs <= 0 {
		endTs = common.GetTimestamp()
	}
	if startTs <= 0 {
		startTs = endTs - 30*24*60*60
	}
	if endTs < startTs {
		return 0, 0, common.NewMessage("End timestamp must be greater than or equal to start timestamp")
	}
	if endTs-startTs > affiliateStatementMaxSec {
		return 0, 0, common.NewMessage("Statement date range cannot exceed 366 days")
	}
	return startTs, endTs, nil
}

// GetAffiliateStatementForActor generates a reconciliation statement for the
// selected period across commissions, clawbacks, payouts, allocations, codes, and sub-agents.
func GetAffiliateStatementForActor(callerId int, requestedAgentId int, filter AffiliateStatementFilter) (*AffiliateStatementResponse, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermStatementsRead)
	if err != nil {
		return nil, err
	}
	startTs, endTs, err := resolveStatementPeriod(filter.Month, filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		return nil, err
	}

	user, err := model.GetUserById(actor.TargetAgentUserId, false)
	if err != nil {
		return nil, err
	}
	canReadPayouts := actor.HasPermission(AffiliatePermPayoutsRead)
	canReadAllocations := actor.HasPermission(AffiliatePermAllocationsRead)
	var currentEscrowed int64
	if canReadPayouts {
		currentEscrowed, err = model.GetUserEscrowedPayoutQuota(actor.TargetAgentUserId)
		if err != nil {
			return nil, err
		}
	}

	agentType := ""
	companyName := ""
	if actor.Agent != nil {
		agentType = actor.Agent.EffectiveAgentType()
		companyName = actor.Agent.CompanyName
	}

	resp := &AffiliateStatementResponse{
		PeriodStart:          startTs,
		PeriodEnd:            endTs,
		AgentUserId:          actor.TargetAgentUserId,
		AgentType:            agentType,
		CompanyName:          companyName,
		CurrentAffQuota:      user.AffQuota,
		CurrentEscrowedQuota: currentEscrowed,
		BySourceType:         []StatementSourceBreakdown{},
		ByLevel:              []StatementLevelBreakdown{},
		ByInviteCode:         []ChannelCodeMetricsDTO{},
		BySubAgent:           []StatementSubAgentBreakdown{},
	}

	// Commission aggregation by status, source_type, and level.
	type commGroupRow struct {
		SourceType string
		Level      int
		Status     int
		Cnt        int64
		BaseTotal  int64
		CommTotal  int64
	}
	var commRows []commGroupRow
	if err := model.DB.Model(&model.AffiliateCommission{}).
		Select("source_type, level, status, COUNT(*) AS cnt, COALESCE(SUM(base_quota), 0) AS base_total, COALESCE(SUM(commission_quota), 0) AS comm_total").
		Where("beneficiary_user_id = ? AND created_at >= ? AND created_at <= ?", actor.TargetAgentUserId, startTs, endTs).
		Group("source_type, level, status").
		Scan(&commRows).Error; err != nil {
		return nil, err
	}

	sourceMap := make(map[string]*StatementSourceBreakdown)
	levelMap := make(map[int]*StatementLevelBreakdown)
	for _, r := range commRows {
		src, ok := sourceMap[r.SourceType]
		if !ok {
			src = &StatementSourceBreakdown{SourceType: r.SourceType}
			sourceMap[r.SourceType] = src
		}
		lvl, ok := levelMap[r.Level]
		if !ok {
			lvl = &StatementLevelBreakdown{Level: r.Level}
			levelMap[r.Level] = lvl
		}
		switch r.Status {
		case model.AffiliateCommissionStatusSettled:
			resp.CommissionSettledQuota += r.CommTotal
			resp.CommissionSettledCount += r.Cnt
			src.Count += r.Cnt
			src.BaseQuota += r.BaseTotal
			src.CommissionQuota += r.CommTotal
			lvl.Count += r.Cnt
			lvl.CommissionQuota += r.CommTotal
		case model.AffiliateCommissionStatusReversed:
			resp.CommissionReversedQuota += r.CommTotal
			resp.CommissionReversedCount += r.Cnt
			src.ReversedQuota += r.CommTotal
			lvl.ReversedQuota += r.CommTotal
		}
	}
	resp.NetCommissionQuota = resp.CommissionSettledQuota - resp.CommissionReversedQuota
	for _, s := range sourceMap {
		resp.BySourceType = append(resp.BySourceType, *s)
	}
	slices.SortFunc(resp.BySourceType, func(a, b StatementSourceBreakdown) int {
		return strings.Compare(a.SourceType, b.SourceType)
	})
	for _, l := range levelMap {
		resp.ByLevel = append(resp.ByLevel, *l)
	}
	slices.SortFunc(resp.ByLevel, func(a, b StatementLevelBreakdown) int {
		return a.Level - b.Level
	})

	// Payout totals within period (scoped to actors with payouts:read).
	if canReadPayouts {
		type payoutStatusAgg struct {
			Status string
			Total  int64
		}
		var payoutRows []payoutStatusAgg
		if err := model.DB.Model(&model.AffiliatePayout{}).
			Select("status, COALESCE(SUM(quota_amount), 0) AS total").
			Where("user_id = ? AND created_at >= ? AND created_at <= ?", actor.TargetAgentUserId, startTs, endTs).
			Group("status").
			Scan(&payoutRows).Error; err != nil {
			return nil, err
		}
		for _, r := range payoutRows {
			switch r.Status {
			case model.AffiliatePayoutStatusPending, model.AffiliatePayoutStatusApproved:
				resp.PayoutRequestedQuota += r.Total
				resp.PayoutEscrowedQuota += r.Total
			case model.AffiliatePayoutStatusPaid:
				resp.PayoutRequestedQuota += r.Total
				resp.PayoutPaidQuota += r.Total
			}
		}
	}

	// Enterprise quota allocation totals within period (scoped to actors with allocations:read).
	if canReadAllocations {
		var allocAgg struct {
			Cnt   int64
			Total int64
		}
		if err := model.DB.Model(&model.AgentQuotaAllocation{}).
			Select("COUNT(*) AS cnt, COALESCE(SUM(quota_amount), 0) AS total").
			Where("agent_user_id = ? AND status = ? AND created_at >= ? AND created_at <= ?",
				actor.TargetAgentUserId, model.QuotaAllocationStatusCompleted, startTs, endTs).
			Scan(&allocAgg).Error; err != nil {
			return nil, err
		}
		resp.AllocationOutCount = allocAgg.Cnt
		resp.AllocationOutQuota = allocAgg.Total
	}

	// Per-code breakdown (top 50 codes).
	chAnalytics, err := GetAffiliateChannelAnalyticsForActor(callerId, requestedAgentId, AffiliateChannelAnalyticsFilter{
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
		Page:           1,
		PageSize:       50,
	})
	if err != nil {
		return nil, err
	}
	resp.ByInviteCode = chAnalytics.Items

	// Direct sub-agent breakdown.
	type subRow struct {
		UserId         int
		Username       string
		DisplayName    string
		Tier           int
		AgentType      string
		TotalTeamUsers int
	}
	var subs []subRow
	if err := model.DB.Table("agent_profiles AS ap").
		Joins("JOIN users AS u ON u.id = ap.user_id").
		Select("ap.user_id, COALESCE(u.username, '') AS username, COALESCE(u.display_name, '') AS display_name, ap.tier, COALESCE(ap.agent_type, '') AS agent_type, ap.total_team_users").
		Where("ap.parent_agent_id = ? AND u.deleted_at IS NULL", actor.TargetAgentUserId).
		Order("ap.total_commission_quota desc, ap.id asc").
		Limit(50).
		Scan(&subs).Error; err != nil {
		return nil, err
	}
	if len(subs) > 0 {
		subIDs := make([]int, 0, len(subs))
		for _, s := range subs {
			subIDs = append(subIDs, s.UserId)
		}
		type contribRow struct {
			SourceUserId int
			Total        int64
		}
		var cRows []contribRow
		if err := model.DB.Model(&model.AffiliateCommission{}).
			Select("source_user_id, COALESCE(SUM(commission_quota), 0) AS total").
			Where("beneficiary_user_id = ? AND source_user_id IN ? AND status = ? AND created_at >= ? AND created_at <= ?",
				actor.TargetAgentUserId, subIDs, model.AffiliateCommissionStatusSettled, startTs, endTs).
			Group("source_user_id").
			Scan(&cRows).Error; err != nil {
			return nil, err
		}
		contribMap := make(map[int]int64, len(cRows))
		for _, cr := range cRows {
			contribMap[cr.SourceUserId] = cr.Total
		}
		for _, s := range subs {
			at := s.AgentType
			if at == "" {
				at = model.AgentTypePersonal
			}
			resp.BySubAgent = append(resp.BySubAgent, StatementSubAgentBreakdown{
				UserId:                s.UserId,
				Username:              s.Username,
				DisplayName:           s.DisplayName,
				Tier:                  s.Tier,
				AgentType:             at,
				TeamUsers:             s.TotalTeamUsers,
				CommissionContributed: contribMap[s.UserId],
			})
		}
	}

	return resp, nil
}

// SanitizeCSVCell defends against CSV/Excel formula injection (OWASP) by
// flattening embedded line breaks and prefixing cells that begin with =, +, -,
// @, \t, or \r (ignoring leading spaces) with a leading single quote (').
func SanitizeCSVCell(raw string) string {
	cleaned := strings.ReplaceAll(raw, "\r\n", " ")
	cleaned = strings.ReplaceAll(cleaned, "\r", " ")
	cleaned = strings.ReplaceAll(cleaned, "\n", " ")
	if cleaned == "" {
		return ""
	}
	first := cleaned[0]
	trimmedLeft := strings.TrimLeftFunc(cleaned, unicode.IsSpace)
	if isCSVFormulaPrefix(first) || (len(trimmedLeft) > 0 && isCSVFormulaPrefix(trimmedLeft[0])) {
		return "'" + cleaned
	}
	return cleaned
}

func isCSVFormulaPrefix(b byte) bool {
	switch b {
	case '=', '+', '-', '@', '\t', '\r':
		return true
	default:
		return false
	}
}

// ExportAffiliateStatementCSVForActor writes a UTF-8 BOM formula-safe CSV
// report for the caller's workspace and returns (filename, rowCount, err).
func ExportAffiliateStatementCSVForActor(
	callerId int,
	requestedAgentId int,
	filter AffiliateCSVExportFilter,
	w io.Writer,
) (string, int, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermStatementsRead)
	if err != nil {
		return "", 0, err
	}
	startTs, endTs, err := resolveStatementPeriod(filter.Month, filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		return "", 0, err
	}
	exportType := strings.ToLower(strings.TrimSpace(filter.ExportType))
	if exportType == "" {
		exportType = "commissions"
	}
	switch exportType {
	case "commissions":
		// Covered by AffiliatePermStatementsRead.
	case "payouts":
		if !actor.HasPermission(AffiliatePermPayoutsRead) {
			return "", 0, model.ErrAgentNotAuthorized
		}
	case "allocations":
		if !actor.HasPermission(AffiliatePermAllocationsRead) {
			return "", 0, model.ErrAgentNotAuthorized
		}
		if actor.Agent == nil || actor.Agent.Status != model.AgentStatusActive || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise {
			return "", 0, model.ErrAgentEnterpriseRequired
		}
	case "summary":
		stmt, err := GetAffiliateStatementForActor(callerId, requestedAgentId, AffiliateStatementFilter{
			Month:          filter.Month,
			StartTimestamp: startTs,
			EndTimestamp:   endTs,
		})
		if err != nil {
			return "", 0, err
		}
		return writeStatementSummaryCSV(stmt, w)
	default:
		return "", 0, common.NewMessage("Unsupported export type; must be commissions, payouts, allocations, or summary")
	}
	return exportAffiliateTableCSV(exportType, actor.TargetAgentUserId, startTs, endTs, w)
}

// AdminExportAffiliateStatementCSV exports platform-wide or per-agent affiliate CSVs.
func AdminExportAffiliateStatementCSV(filter AdminAffiliateCSVExportFilter, w io.Writer) (string, int, error) {
	startTs, endTs, err := resolveStatementPeriod(filter.Month, filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		return "", 0, err
	}
	exportType := strings.ToLower(strings.TrimSpace(filter.ExportType))
	if exportType == "" {
		exportType = "commissions"
	}
	return exportAffiliateTableCSV(exportType, filter.AgentUserId, startTs, endTs, w)
}

func writeStatementSummaryCSV(stmt *AffiliateStatementResponse, w io.Writer) (string, int, error) {
	filename := fmt.Sprintf("affiliate-statement-summary-%s.csv", time.Now().UTC().Format("20060102"))
	if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
		return "", 0, err
	}
	cw := csv.NewWriter(w)
	rows := [][]string{
		{"Metric", "Value"},
		{"Agent User ID", strconv.Itoa(stmt.AgentUserId)},
		{"Agent Type", SanitizeCSVCell(stmt.AgentType)},
		{"Company Name", SanitizeCSVCell(stmt.CompanyName)},
		{"Period Start (UTC)", time.Unix(stmt.PeriodStart, 0).UTC().Format(time.RFC3339)},
		{"Period End (UTC)", time.Unix(stmt.PeriodEnd, 0).UTC().Format(time.RFC3339)},
		{"Settled Commissions Quota", strconv.FormatInt(stmt.CommissionSettledQuota, 10)},
		{"Settled Commissions Count", strconv.FormatInt(stmt.CommissionSettledCount, 10)},
		{"Reversed Commissions Quota", strconv.FormatInt(stmt.CommissionReversedQuota, 10)},
		{"Net Commission Quota", strconv.FormatInt(stmt.NetCommissionQuota, 10)},
		{"Payout Requested Quota", strconv.FormatInt(stmt.PayoutRequestedQuota, 10)},
		{"Payout Paid Quota", strconv.FormatInt(stmt.PayoutPaidQuota, 10)},
		{"Payout Escrowed Quota", strconv.FormatInt(stmt.PayoutEscrowedQuota, 10)},
		{"Quota Allocations Out", strconv.FormatInt(stmt.AllocationOutQuota, 10)},
		{"Current Available Aff Quota", strconv.Itoa(stmt.CurrentAffQuota)},
		{"Current Escrowed Payout Quota", strconv.FormatInt(stmt.CurrentEscrowedQuota, 10)},
	}
	for _, r := range rows {
		if err := cw.Write(r); err != nil {
			return "", 0, err
		}
	}
	cw.Flush()
	return filename, len(rows) - 1, cw.Error()
}

func exportAffiliateTableCSV(exportType string, agentUserId int, startTs int64, endTs int64, w io.Writer) (string, int, error) {
	dateTag := time.Now().UTC().Format("20060102")
	switch exportType {
	case "commissions":
		q := model.DB.Model(&model.AffiliateCommission{}).
			Where("created_at >= ? AND created_at <= ?", startTs, endTs)
		if agentUserId > 0 {
			q = q.Where("beneficiary_user_id = ?", agentUserId)
		}
		var rows []model.AffiliateCommission
		if err := q.Order("id desc").Limit(affiliateCSVMaxRows).Find(&rows).Error; err != nil {
			return "", 0, err
		}
		ids := make([]int, 0, len(rows)*2)
		for _, r := range rows {
			ids = append(ids, r.BeneficiaryUserId, r.SourceUserId)
		}
		usernames := loadUsernameMap(ids)
		if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
			return "", 0, err
		}
		cw := csv.NewWriter(w)
		if err := cw.Write([]string{
			"ID", "Event Key", "Beneficiary User ID", "Beneficiary Username",
			"Source User ID", "Source Username", "Source Type", "Source Ref",
			"Invite Code ID", "Level", "Base Quota", "Rate", "Commission Quota",
			"Status", "Remark", "Created At (UTC)",
		}); err != nil {
			return "", 0, err
		}
		for _, r := range rows {
			if err := cw.Write([]string{
				strconv.Itoa(r.Id),
				SanitizeCSVCell(r.EventKey),
				strconv.Itoa(r.BeneficiaryUserId),
				SanitizeCSVCell(usernames[r.BeneficiaryUserId]),
				strconv.Itoa(r.SourceUserId),
				SanitizeCSVCell(usernames[r.SourceUserId]),
				SanitizeCSVCell(r.SourceType),
				SanitizeCSVCell(r.SourceRef),
				strconv.Itoa(r.InviteCodeId),
				strconv.Itoa(r.Level),
				strconv.FormatInt(r.BaseQuota, 10),
				strconv.FormatFloat(r.Rate, 'f', 4, 64),
				strconv.FormatInt(r.CommissionQuota, 10),
				strconv.Itoa(r.Status),
				SanitizeCSVCell(r.Remark),
				time.Unix(r.CreatedAt, 0).UTC().Format(time.RFC3339),
			}); err != nil {
				return "", 0, err
			}
		}
		cw.Flush()
		return fmt.Sprintf("affiliate-commissions-%s.csv", dateTag), len(rows), cw.Error()

	case "payouts":
		q := model.DB.Model(&model.AffiliatePayout{}).
			Where("created_at >= ? AND created_at <= ?", startTs, endTs)
		if agentUserId > 0 {
			q = q.Where("user_id = ?", agentUserId)
		}
		var rows []model.AffiliatePayout
		if err := q.Order("id desc").Limit(affiliateCSVMaxRows).Find(&rows).Error; err != nil {
			return "", 0, err
		}
		dtos := buildAffiliatePayoutDTOs(rows)
		if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
			return "", 0, err
		}
		cw := csv.NewWriter(w)
		if err := cw.Write([]string{
			"Payout No", "User ID", "Username", "Agent Type", "Company Name",
			"Quota Amount", "Cash Amount", "Currency", "Method",
			"Account Name", "Account No", "Bank Name", "Bank Branch",
			"Invoice Type", "Invoice Title", "Invoice Tax ID", "Invoice Status", "Invoice No",
			"Status", "Payment Reference", "User Remark", "Review Note", "Created At (UTC)", "Paid At (UTC)",
		}); err != nil {
			return "", 0, err
		}
		for _, r := range dtos {
			paidAt := ""
			if r.PaidAt > 0 {
				paidAt = time.Unix(r.PaidAt, 0).UTC().Format(time.RFC3339)
			}
			if err := cw.Write([]string{
				SanitizeCSVCell(r.PayoutNo),
				strconv.Itoa(r.UserId),
				SanitizeCSVCell(r.Username),
				SanitizeCSVCell(r.AgentType),
				SanitizeCSVCell(r.CompanyName),
				strconv.FormatInt(r.QuotaAmount, 10),
				strconv.FormatFloat(r.CashAmount, 'f', 4, 64),
				SanitizeCSVCell(r.Currency),
				SanitizeCSVCell(r.PayoutMethod),
				SanitizeCSVCell(r.AccountName),
				SanitizeCSVCell(r.AccountNo),
				SanitizeCSVCell(r.BankName),
				SanitizeCSVCell(r.BankBranch),
				SanitizeCSVCell(r.InvoiceType),
				SanitizeCSVCell(r.InvoiceTitle),
				SanitizeCSVCell(r.InvoiceTaxId),
				SanitizeCSVCell(r.InvoiceStatus),
				SanitizeCSVCell(r.InvoiceNo),
				SanitizeCSVCell(r.Status),
				SanitizeCSVCell(r.PaymentReference),
				SanitizeCSVCell(r.UserRemark),
				SanitizeCSVCell(r.ReviewNote),
				time.Unix(r.CreatedAt, 0).UTC().Format(time.RFC3339),
				paidAt,
			}); err != nil {
				return "", 0, err
			}
		}
		cw.Flush()
		return fmt.Sprintf("affiliate-payouts-%s.csv", dateTag), len(dtos), cw.Error()

	case "allocations":
		q := model.DB.Model(&model.AgentQuotaAllocation{}).
			Where("created_at >= ? AND created_at <= ?", startTs, endTs)
		if agentUserId > 0 {
			q = q.Where("agent_user_id = ?", agentUserId)
		}
		var rows []model.AgentQuotaAllocation
		if err := q.Order("id desc").Limit(affiliateCSVMaxRows).Find(&rows).Error; err != nil {
			return "", 0, err
		}
		dtos := buildQuotaAllocationDTOs(rows)
		if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
			return "", 0, err
		}
		cw := csv.NewWriter(w)
		if err := cw.Write([]string{
			"Allocation No", "Agent User ID", "Agent Username", "Company Name",
			"Operator User ID", "Operator Username", "Target User ID", "Target Username",
			"Source Pool", "Quota Amount", "Remark", "Created At (UTC)",
		}); err != nil {
			return "", 0, err
		}
		for _, r := range dtos {
			if err := cw.Write([]string{
				SanitizeCSVCell(r.AllocationNo),
				strconv.Itoa(r.AgentUserId),
				SanitizeCSVCell(r.AgentUsername),
				SanitizeCSVCell(r.CompanyName),
				strconv.Itoa(r.OperatorUserId),
				SanitizeCSVCell(r.OperatorUsername),
				strconv.Itoa(r.TargetUserId),
				SanitizeCSVCell(r.TargetUsername),
				SanitizeCSVCell(r.SourcePool),
				strconv.FormatInt(r.QuotaAmount, 10),
				SanitizeCSVCell(r.Remark),
				time.Unix(r.CreatedAt, 0).UTC().Format(time.RFC3339),
			}); err != nil {
				return "", 0, err
			}
		}
		cw.Flush()
		return fmt.Sprintf("affiliate-allocations-%s.csv", dateTag), len(dtos), cw.Error()

	default:
		return "", 0, common.NewMessage("Unsupported export type; must be commissions, payouts, allocations, or summary")
	}
}

// ============================================================================
// Internal Builders & Scoped Lookups
// ============================================================================

func listOperatorInviteCodeIDs(agentUserId int, operatorUserId int) ([]int, error) {
	var ids []int
	if err := model.DB.Model(&model.InviteCode{}).
		Where("owner_user_id = ? AND operator_user_id = ?", agentUserId, operatorUserId).
		Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	return ids, nil
}

func buildAgentApplicationDTOs(rows []model.AgentApplication) []AgentApplicationDTO {
	if len(rows) == 0 {
		return []AgentApplicationDTO{}
	}
	userIDs := make([]int, 0, len(rows)*2)
	for _, r := range rows {
		userIDs = append(userIDs, r.UserId)
		if r.ReviewedBy > 0 {
			userIDs = append(userIDs, r.ReviewedBy)
		}
	}
	usersById := loadBasicUserMap(userIDs)
	out := make([]AgentApplicationDTO, 0, len(rows))
	for _, r := range rows {
		u := usersById[r.UserId]
		reviewer := usersById[r.ReviewedBy]
		out = append(out, AgentApplicationDTO{
			Id:                    r.Id,
			UserId:                r.UserId,
			Username:              u.Username,
			DisplayName:           u.DisplayName,
			ApplyType:             r.ApplyType,
			IsUpgrade:             r.IsUpgrade,
			Status:                r.Status,
			CompanyName:           r.CompanyName,
			TaxId:                 r.TaxId,
			ContactName:           r.ContactName,
			ContactPhone:          r.ContactPhone,
			ContactEmail:          r.ContactEmail,
			BusinessScope:         r.BusinessScope,
			ExpectedMonthlyVolume: r.ExpectedMonthlyVolume,
			BrandName:             r.BrandName,
			BrandLogoURL:          r.BrandLogoURL,
			BrandWelcomeText:      r.BrandWelcomeText,
			BrandSupportContact:   r.BrandSupportContact,
			SettlementBankName:    r.SettlementBankName,
			SettlementBankBranch:  r.SettlementBankBranch,
			SettlementBankAccount: r.SettlementBankAccount,
			SettlementAccountName: r.SettlementAccountName,
			InvoiceType:           r.InvoiceType,
			Remark:                r.Remark,
			ReviewedBy:            r.ReviewedBy,
			ReviewedByUsername:    reviewer.Username,
			ReviewedAt:            r.ReviewedAt,
			ReviewNote:            r.ReviewNote,
			CreatedAt:             r.CreatedAt,
			UpdatedAt:             r.UpdatedAt,
		})
	}
	return out
}

func buildQuotaAllocationDTOs(rows []model.AgentQuotaAllocation) []QuotaAllocationDTO {
	if len(rows) == 0 {
		return []QuotaAllocationDTO{}
	}
	userIDs := make([]int, 0, len(rows)*3)
	agentIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		userIDs = append(userIDs, r.AgentUserId, r.OperatorUserId, r.TargetUserId)
		agentIDs = append(agentIDs, r.AgentUserId)
	}
	usernames := loadUsernameMap(userIDs)
	companies := loadAgentCompanyMap(agentIDs)
	out := make([]QuotaAllocationDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, QuotaAllocationDTO{
			Id:               r.Id,
			AllocationNo:     r.AllocationNo,
			AgentUserId:      r.AgentUserId,
			AgentUsername:    usernames[r.AgentUserId],
			CompanyName:      companies[r.AgentUserId],
			OperatorUserId:   r.OperatorUserId,
			OperatorUsername: usernames[r.OperatorUserId],
			TargetUserId:     r.TargetUserId,
			TargetUsername:   usernames[r.TargetUserId],
			SourcePool:       r.SourcePool,
			QuotaAmount:      r.QuotaAmount,
			IdempotencyKey:   r.IdempotencyKey,
			Status:           r.Status,
			Remark:           r.Remark,
			CreatedAt:        r.CreatedAt,
		})
	}
	return out
}

func buildAffiliatePayoutDTOs(rows []model.AffiliatePayout) []AffiliatePayoutDTO {
	if len(rows) == 0 {
		return []AffiliatePayoutDTO{}
	}
	userIDs := make([]int, 0, len(rows)*4)
	agentIDs := make([]int, 0, len(rows))
	for _, r := range rows {
		userIDs = append(userIDs, r.UserId)
		agentIDs = append(agentIDs, r.UserId)
		if r.SubmittedByUserId > 0 {
			userIDs = append(userIDs, r.SubmittedByUserId)
		}
		if r.ReviewedBy > 0 {
			userIDs = append(userIDs, r.ReviewedBy)
		}
		if r.PaidBy > 0 {
			userIDs = append(userIDs, r.PaidBy)
		}
	}
	usernames := loadUsernameMap(userIDs)
	companies := loadAgentCompanyMap(agentIDs)
	out := make([]AffiliatePayoutDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, AffiliatePayoutDTO{
			Id:                  r.Id,
			PayoutNo:            r.PayoutNo,
			UserId:              r.UserId,
			Username:            usernames[r.UserId],
			CompanyName:         companies[r.UserId],
			SubmittedByUserId:   r.SubmittedByUserId,
			SubmittedByUsername: usernames[r.SubmittedByUserId],
			AgentType:           r.AgentType,
			QuotaAmount:         r.QuotaAmount,
			FeeQuota:            r.FeeQuota,
			CashAmount:          r.CashAmount,
			Currency:            r.Currency,
			PayoutMethod:        r.PayoutMethod,
			AccountName:         r.AccountName,
			AccountNo:           r.AccountNo,
			BankName:            r.BankName,
			BankBranch:          r.BankBranch,
			InvoiceType:         r.InvoiceType,
			InvoiceTitle:        r.InvoiceTitle,
			InvoiceTaxId:        r.InvoiceTaxId,
			InvoiceStatus:       r.InvoiceStatus,
			InvoiceNo:           r.InvoiceNo,
			Status:              r.Status,
			UserRemark:          r.UserRemark,
			ReviewNote:          r.ReviewNote,
			PaymentReference:    r.PaymentReference,
			ReviewedBy:          r.ReviewedBy,
			ReviewedByUsername:  usernames[r.ReviewedBy],
			ReviewedAt:          r.ReviewedAt,
			PaidBy:              r.PaidBy,
			PaidByUsername:      usernames[r.PaidBy],
			PaidAt:              r.PaidAt,
			CreatedAt:           r.CreatedAt,
			UpdatedAt:           r.UpdatedAt,
		})
	}
	return out
}

func loadBasicUserMap(userIDs []int) map[int]model.User {
	res := make(map[int]model.User)
	if len(userIDs) == 0 {
		return res
	}
	unique := slices.Clone(userIDs)
	slices.Sort(unique)
	unique = slices.Compact(unique)
	var users []model.User
	if err := model.DB.Unscoped().Select("id", "username", "display_name").Where("id IN ?", unique).Find(&users).Error; err != nil {
		return res
	}
	for _, u := range users {
		res[u.Id] = u
	}
	return res
}

func loadAgentCompanyMap(userIDs []int) map[int]string {
	res := make(map[int]string)
	if len(userIDs) == 0 {
		return res
	}
	unique := slices.Clone(userIDs)
	slices.Sort(unique)
	unique = slices.Compact(unique)
	var profiles []model.AgentProfile
	if err := model.DB.Select("user_id", "company_name").Where("user_id IN ?", unique).Find(&profiles).Error; err != nil {
		return res
	}
	for _, p := range profiles {
		res[p.UserId] = p.CompanyName
	}
	return res
}

func sanitizeSingleLineText(raw string, maxRunes int) string {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\r\n", " ")
	cleaned = strings.ReplaceAll(cleaned, "\r", " ")
	cleaned = strings.ReplaceAll(cleaned, "\n", " ")
	cleaned = strings.ReplaceAll(cleaned, "\t", " ")
	return truncateUTF8(cleaned, maxRunes)
}
