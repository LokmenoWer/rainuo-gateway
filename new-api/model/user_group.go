package model

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	UserGroupPolicyPublicPlusExtra = "public_plus_extra"
	UserGroupPolicyWhitelistOnly   = "whitelist_only"
)

// UserGroup represents a Layer-2 user account tier / pricing & access policy
// aligned 1:1 with users.group.
type UserGroup struct {
	ID                      string             `json:"id" gorm:"primaryKey;size:64"`
	DisplayName             string             `json:"display_name" gorm:"size:128;not null;default:''"`
	Description             string             `json:"description" gorm:"size:512;not null;default:''"`
	DefaultRouteGroupID     string             `json:"default_route_group_id" gorm:"size:64;not null;default:'default'"`
	RoutePolicy             string             `json:"route_policy" gorm:"size:32;not null;default:'public_plus_extra'"`
	AllowedRouteGroupsJSON  string             `json:"-" gorm:"column:allowed_route_groups;type:text"`
	AllowedRouteGroups      []string           `json:"allowed_route_groups" gorm:"-"`
	AllowAutoRoute          bool               `json:"allow_auto_route" gorm:"not null"`
	TopupRatio              float64            `json:"topup_ratio" gorm:"type:decimal(12,6);not null"`
	RouteRatioOverridesJSON string             `json:"-" gorm:"column:route_ratio_overrides;type:text"`
	RouteRatioOverrides     map[string]float64 `json:"route_ratio_overrides" gorm:"-"`
	RateLimitMax            int                `json:"rate_limit_max" gorm:"not null;default:0"`
	RateLimitSuccess        int                `json:"rate_limit_success" gorm:"not null;default:0"`
	Status                  string             `json:"status" gorm:"size:16;not null;default:'active';index"`
	SortOrder               int                `json:"sort_order" gorm:"not null;default:0"`
	CreatedAt               int64              `json:"created_at" gorm:"bigint"`
	UpdatedAt               int64              `json:"updated_at" gorm:"bigint"`
}

func (UserGroup) TableName() string {
	return "user_groups"
}

func (u *UserGroup) Normalize() {
	u.ID = strings.TrimSpace(u.ID)
	u.DisplayName = strings.TrimSpace(u.DisplayName)
	u.Description = strings.TrimSpace(u.Description)
	u.DefaultRouteGroupID = strings.TrimSpace(u.DefaultRouteGroupID)
	if u.DefaultRouteGroupID == "" || u.DefaultRouteGroupID == "auto" {
		u.DefaultRouteGroupID = "default"
	}
	if u.RoutePolicy != UserGroupPolicyWhitelistOnly {
		u.RoutePolicy = UserGroupPolicyPublicPlusExtra
	}
	if u.Status != GroupStatusArchived {
		u.Status = GroupStatusActive
	}
	if u.TopupRatio < 0 {
		u.TopupRatio = 1
	}
	if u.RateLimitMax < 0 {
		u.RateLimitMax = 0
	}
	if u.RateLimitSuccess < 0 {
		u.RateLimitSuccess = 0
	}
	if u.AllowedRouteGroups != nil {
		u.SetAllowedRouteGroups(u.AllowedRouteGroups)
	} else {
		u.AllowedRouteGroups = u.GetAllowedRouteGroups()
	}
	if u.RouteRatioOverrides != nil {
		u.SetRouteRatioOverrides(u.RouteRatioOverrides)
	} else {
		u.RouteRatioOverrides = u.GetRouteRatioOverrides()
	}
}

func (u *UserGroup) IsActive() bool {
	return u.Status != GroupStatusArchived
}

func (u *UserGroup) GetAllowedRouteGroups() []string {
	if u.AllowedRouteGroups != nil {
		return slices.Clone(u.AllowedRouteGroups)
	}
	if strings.TrimSpace(u.AllowedRouteGroupsJSON) == "" {
		return []string{}
	}
	var parsed []string
	if err := common.UnmarshalJsonStr(u.AllowedRouteGroupsJSON, &parsed); err != nil {
		return []string{}
	}
	out := make([]string, 0, len(parsed))
	for _, g := range parsed {
		g = strings.TrimSpace(g)
		if g != "" && g != "auto" && !slices.Contains(out, g) {
			out = append(out, g)
		}
	}
	return out
}

func (u *UserGroup) SetAllowedRouteGroups(groups []string) {
	cleaned := make([]string, 0, len(groups))
	for _, g := range groups {
		g = strings.TrimSpace(g)
		if g != "" && g != "auto" && !slices.Contains(cleaned, g) {
			cleaned = append(cleaned, g)
		}
	}
	u.AllowedRouteGroups = cleaned
	encoded, err := common.Marshal(cleaned)
	if err != nil {
		u.AllowedRouteGroupsJSON = "[]"
		return
	}
	u.AllowedRouteGroupsJSON = string(encoded)
}

func (u *UserGroup) GetRouteRatioOverrides() map[string]float64 {
	if u.RouteRatioOverrides != nil {
		out := make(map[string]float64, len(u.RouteRatioOverrides))
		maps.Copy(out, u.RouteRatioOverrides)
		return out
	}
	if strings.TrimSpace(u.RouteRatioOverridesJSON) == "" {
		return map[string]float64{}
	}
	var parsed map[string]float64
	if err := common.UnmarshalJsonStr(u.RouteRatioOverridesJSON, &parsed); err != nil || parsed == nil {
		return map[string]float64{}
	}
	return parsed
}

func (u *UserGroup) SetRouteRatioOverrides(overrides map[string]float64) {
	cleaned := make(map[string]float64, len(overrides))
	for k, v := range overrides {
		k = strings.TrimSpace(k)
		if k != "" && k != "auto" && v >= 0 {
			cleaned[k] = v
		}
	}
	u.RouteRatioOverrides = cleaned
	encoded, err := common.Marshal(cleaned)
	if err != nil {
		u.RouteRatioOverridesJSON = "{}"
		return
	}
	u.RouteRatioOverridesJSON = string(encoded)
}

// UserRouteGrant grants any user direct access to a concrete private route group,
// optionally bounded by an expiration timestamp.
type UserRouteGrant struct {
	UserID       int    `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	RouteGroupID string `json:"route_group_id" gorm:"primaryKey;size:64;index"`
	ExpiresAt    int64  `json:"expires_at" gorm:"bigint;not null;default:0;index"`
	GrantedBy    int    `json:"granted_by" gorm:"not null;default:0"`
	Note         string `json:"note" gorm:"size:255;not null;default:''"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint"`
}

func (UserRouteGrant) TableName() string {
	return "user_route_grants"
}

type UserRouteGrantInput struct {
	RouteGroupID string `json:"route_group_id"`
	ExpiresAt    int64  `json:"expires_at"`
	Note         string `json:"note"`
}

type UserRouteGrantDetail struct {
	UserID         int    `json:"user_id"`
	Username       string `json:"username"`
	DisplayName    string `json:"display_name"`
	Role           int    `json:"role"`
	Status         int    `json:"status"`
	RouteGroupID   string `json:"route_group_id"`
	RouteGroupName string `json:"route_group_name,omitempty"`
	Granted        bool   `json:"granted"`
	ExpiresAt      int64  `json:"expires_at"`
	GrantedBy      int    `json:"granted_by"`
	Note           string `json:"note"`
	CreatedAt      int64  `json:"created_at"`
}

func ValidateActiveUserGroup(tx *gorm.DB, id string) error {
	id = strings.TrimSpace(id)
	if id == "" || id == "auto" {
		return common.NewMessage("Group does not exist")
	}
	if tx == nil {
		tx = DB
	}
	if !isAccessControlV2Active(tx) {
		return ValidateNewGroupBindings(tx, []string{id})
	}
	var ug UserGroup
	if err := lockForUpdate(tx).Where("id = ?", id).Take(&ug).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return common.NewMessage("Group does not exist")
		}
		return err
	}
	if !ug.IsActive() {
		return common.NewMessage("This group is archived and cannot accept new bindings")
	}
	var defRG RouteGroup
	if err := lockForUpdate(tx).Where("id = ?", ug.DefaultRouteGroupID).Take(&defRG).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return common.NewMessage("Default route group does not exist")
		}
		return err
	}
	if !defRG.IsActive() {
		return common.NewMessage("This group is archived and cannot accept new bindings")
	}
	return nil
}

func validateUserGroupBindingsTx(tx *gorm.DB, ug *UserGroup) error {
	if ug.TopupRatio < 0 {
		return common.NewMessage("Invalid group identifier or ratio")
	}
	for _, ratio := range ug.GetRouteRatioOverrides() {
		if ratio < 0 {
			return common.NewMessage("Invalid group identifier or ratio")
		}
	}
	var routes []RouteGroup
	if err := lockForUpdate(tx).Find(&routes).Error; err != nil {
		return err
	}
	byID := make(map[string]RouteGroup, len(routes))
	for _, r := range routes {
		byID[r.ID] = r
	}
	defRG, ok := byID[ug.DefaultRouteGroupID]
	if !ok {
		return common.NewMessage("Default route group does not exist")
	}
	if !defRG.IsActive() {
		return common.NewMessage("This group is archived and cannot accept new bindings")
	}
	for _, rgID := range ug.GetAllowedRouteGroups() {
		if _, exists := byID[rgID]; !exists {
			return common.NewMessage("Group does not exist")
		}
	}
	for rgID := range ug.GetRouteRatioOverrides() {
		if _, exists := byID[rgID]; !exists {
			return common.NewMessage("Group does not exist")
		}
	}
	return nil
}

func validateUserGroupIDUnique(tx *gorm.DB, id string) error {
	if strings.EqualFold(id, "auto") || !groupIDPattern.MatchString(id) {
		return common.NewMessage("Invalid group identifier or ratio")
	}
	var existing []UserGroup
	if err := tx.Select("id").Find(&existing).Error; err != nil {
		return err
	}
	for _, row := range existing {
		if strings.EqualFold(row.ID, id) {
			return common.NewMessage("Group already exists")
		}
	}
	return nil
}

func CreateUserGroup(actorID int, input UserGroup) (*UserGroup, error) {
	input.Normalize()
	if len([]rune(input.DisplayName)) > 128 || len([]rune(input.Description)) > 512 {
		return nil, common.NewMessage("Invalid group identifier or ratio")
	}
	input.Status = GroupStatusActive
	now := common.GetTimestamp()
	input.CreatedAt = now
	input.UpdatedAt = now

	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if err := validateUserGroupIDUnique(tx, input.ID); err != nil {
			return err
		}
		if err := validateUserGroupBindingsTx(tx, &input); err != nil {
			return err
		}
		if err := tx.Create(&input).Error; err != nil {
			return err
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return nil, err
	}
	if err := RefreshAccessControlCache(); err != nil {
		return nil, err
	}
	return &input, nil
}

func UpdateUserGroup(actorID int, input UserGroup) (*UserGroup, error) {
	input.Normalize()
	if input.ID == "" || input.ID == "auto" || len([]rune(input.DisplayName)) > 128 || len([]rune(input.Description)) > 512 {
		return nil, common.NewMessage("Invalid group identifier or ratio")
	}
	if input.ID == "default" && input.Status == GroupStatusArchived {
		return nil, common.NewMessage("The default group is protected")
	}
	var updated UserGroup
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if err := lockForUpdate(tx).Where("id = ?", input.ID).First(&updated).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Group does not exist")
			}
			return err
		}
		updated.Normalize()
		if err := validateUserGroupBindingsTx(tx, &input); err != nil {
			return err
		}
		updated.DisplayName = input.DisplayName
		updated.Description = input.Description
		updated.DefaultRouteGroupID = input.DefaultRouteGroupID
		updated.RoutePolicy = input.RoutePolicy
		updated.SetAllowedRouteGroups(input.GetAllowedRouteGroups())
		updated.AllowAutoRoute = input.AllowAutoRoute
		updated.TopupRatio = input.TopupRatio
		updated.SetRouteRatioOverrides(input.GetRouteRatioOverrides())
		updated.RateLimitMax = input.RateLimitMax
		updated.RateLimitSuccess = input.RateLimitSuccess
		updated.SortOrder = input.SortOrder
		if input.Status != "" {
			if input.ID == "default" && input.Status == GroupStatusArchived {
				return common.NewMessage("The default group is protected")
			}
			updated.Status = input.Status
		}
		updated.UpdatedAt = common.GetTimestamp()
		if err := tx.Save(&updated).Error; err != nil {
			return err
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return nil, err
	}
	if err := RefreshAccessControlCache(); err != nil {
		return nil, err
	}
	return &updated, nil
}

func SetUserGroupStatus(actorID int, id string, status string) error {
	id = strings.TrimSpace(id)
	if id == "" || id == "auto" {
		return common.NewMessage("Group does not exist")
	}
	if status != GroupStatusActive && status != GroupStatusArchived {
		return common.NewMessage("Invalid parameters")
	}
	if id == "default" && status == GroupStatusArchived {
		return common.NewMessage("The default group is protected")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		var ug UserGroup
		if err := lockForUpdate(tx).Where("id = ?", id).First(&ug).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Group does not exist")
			}
			return err
		}
		if err := tx.Model(&UserGroup{}).Where("id = ?", id).Updates(map[string]any{
			"status":     status,
			"updated_at": common.GetTimestamp(),
		}).Error; err != nil {
			return err
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return err
	}
	return RefreshAccessControlCache()
}

type UserGroupReferenceReport struct {
	Users       int64                     `json:"users"`
	Agents      int64                     `json:"agents"`
	InviteCodes int64                     `json:"invite_codes"`
	UserItems   []RouteGroupReferenceItem `json:"user_items,omitempty"`
}

func (r UserGroupReferenceReport) HasReferences() bool {
	return r.Users > 0 || r.Agents > 0 || r.InviteCodes > 0
}

func InspectUserGroupReferences(tx *gorm.DB, id string) (UserGroupReferenceReport, error) {
	if tx == nil {
		tx = DB
	}
	var report UserGroupReferenceReport
	var users []User
	if err := tx.Select("id", "username").Where(clause.Eq{Column: "group", Value: id}).Limit(20).Find(&users).Error; err != nil {
		return report, err
	}
	if err := tx.Model(&User{}).Where(clause.Eq{Column: "group", Value: id}).Count(&report.Users).Error; err != nil {
		return report, err
	}
	for _, u := range users {
		report.UserItems = append(report.UserItems, RouteGroupReferenceItem{ID: strconv.Itoa(u.Id), Label: u.Username})
	}
	if err := tx.Model(&AgentProfile{}).Where("default_invitee_group = ?", id).Count(&report.Agents).Error; err != nil {
		return report, err
	}
	if err := tx.Model(&InviteCode{}).Where("invitee_group = ? AND status <> ?", id, InviteCodeStatusRevoked).Count(&report.InviteCodes).Error; err != nil {
		return report, err
	}
	return report, nil
}

func DeleteUserGroup(actorID int, id string) (UserGroupReferenceReport, error) {
	id = strings.TrimSpace(id)
	var report UserGroupReferenceReport
	if id == "" || id == "auto" || id == "default" {
		return report, common.NewMessage("The default group is protected")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		var ug UserGroup
		if err := lockForUpdate(tx).Where("id = ?", id).First(&ug).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Group does not exist")
			}
			return err
		}
		var inspectErr error
		report, inspectErr = InspectUserGroupReferences(tx, id)
		if inspectErr != nil {
			return inspectErr
		}
		if report.HasReferences() {
			return ErrGroupReferenced
		}
		if err := tx.Where("id = ?", id).Delete(&UserGroup{}).Error; err != nil {
			return err
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return report, err
	}
	return report, RefreshAccessControlCache()
}

func ListActiveUserRouteGrants(userID int) ([]UserRouteGrant, error) {
	if userID <= 0 || DB == nil || !DB.Migrator().HasTable(&UserRouteGrant{}) {
		return []UserRouteGrant{}, nil
	}
	now := common.GetTimestamp()
	var grants []UserRouteGrant
	if err := DB.Where("user_id = ? AND (expires_at = 0 OR expires_at > ?)", userID, now).
		Order("route_group_id asc").
		Find(&grants).Error; err != nil {
		return nil, err
	}
	return grants, nil
}

func ClearUserRouteGrantsTx(tx *gorm.DB, userID int) error {
	if tx == nil || !tx.Migrator().HasTable(&UserRouteGrant{}) {
		return nil
	}
	return tx.Where("user_id = ?", userID).Delete(&UserRouteGrant{}).Error
}

func ListRouteGroupGrants(routeGroupID, keyword string, grantedOnly bool, page, pageSize int) ([]UserRouteGrantDetail, int64, error) {
	routeGroupID = strings.TrimSpace(routeGroupID)
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 100 {
		pageSize = 20
	}
	now := common.GetTimestamp()
	query := DB.Model(&User{}).Where("status = ?", common.UserStatusEnabled)
	if kw := strings.TrimSpace(keyword); kw != "" {
		pattern := "%" + strings.ToLower(strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(kw)) + "%"
		query = query.Where("LOWER(username) LIKE ? ESCAPE '!' OR LOWER(display_name) LIKE ? ESCAPE '!'", pattern, pattern)
	}
	if grantedOnly {
		sub := DB.Model(&UserRouteGrant{}).
			Select("user_id").
			Where("route_group_id = ? AND (expires_at = 0 OR expires_at > ?)", routeGroupID, now)
		query = query.Where("id IN (?)", sub)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var users []User
	if err := query.Select("id", "username", "display_name", "role", "status").
		Order("id desc").
		Offset((page - 1) * pageSize).
		Limit(pageSize).
		Find(&users).Error; err != nil {
		return nil, 0, err
	}
	ids := make([]int, 0, len(users))
	for _, u := range users {
		ids = append(ids, u.Id)
	}
	grantByUser := make(map[int]UserRouteGrant)
	if len(ids) > 0 {
		var grants []UserRouteGrant
		if err := DB.Where("route_group_id = ? AND user_id IN ? AND (expires_at = 0 OR expires_at > ?)", routeGroupID, ids, now).
			Find(&grants).Error; err != nil {
			return nil, 0, err
		}
		for _, g := range grants {
			grantByUser[g.UserID] = g
		}
	}
	items := make([]UserRouteGrantDetail, 0, len(users))
	for _, u := range users {
		g, ok := grantByUser[u.Id]
		items = append(items, UserRouteGrantDetail{
			UserID:       u.Id,
			Username:     u.Username,
			DisplayName:  u.DisplayName,
			Role:         u.Role,
			Status:       u.Status,
			RouteGroupID: routeGroupID,
			Granted:      ok,
			ExpiresAt:    g.ExpiresAt,
			GrantedBy:    g.GrantedBy,
			Note:         g.Note,
			CreatedAt:    g.CreatedAt,
		})
	}
	return items, total, nil
}

func ListUserDirectRouteGrants(userID int) ([]UserRouteGrantDetail, error) {
	if userID <= 0 {
		return nil, common.NewMessage("Invalid user ID")
	}
	grants, err := ListActiveUserRouteGrants(userID)
	if err != nil {
		return nil, err
	}
	snap := GetAccessControlSnapshot()
	items := make([]UserRouteGrantDetail, 0, len(grants))
	for _, g := range grants {
		rgName := g.RouteGroupID
		if rg, ok := snap.RouteGroups[g.RouteGroupID]; ok && rg.DisplayName != "" {
			rgName = rg.DisplayName
		}
		items = append(items, UserRouteGrantDetail{
			UserID:         userID,
			RouteGroupID:   g.RouteGroupID,
			RouteGroupName: rgName,
			Granted:        true,
			ExpiresAt:      g.ExpiresAt,
			GrantedBy:      g.GrantedBy,
			Note:           g.Note,
			CreatedAt:      g.CreatedAt,
		})
	}
	return items, nil
}

func UpsertUserRouteGrant(actorID, userID int, routeGroupID string, expiresAt int64, note string) error {
	routeGroupID = strings.TrimSpace(routeGroupID)
	note = strings.TrimSpace(note)
	if userID <= 0 || routeGroupID == "" || routeGroupID == "auto" {
		return common.NewMessage("Invalid parameters")
	}
	if expiresAt < 0 {
		expiresAt = 0
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if err := ValidateActiveRouteGroups(tx, []string{routeGroupID}); err != nil {
			return err
		}
		var target User
		if err := lockForUpdate(tx).Select("id", "status").First(&target, userID).Error; err != nil {
			return err
		}
		if target.Status != common.UserStatusEnabled {
			return common.NewMessage("User account is disabled")
		}
		entry := UserRouteGrant{
			UserID:       userID,
			RouteGroupID: routeGroupID,
			ExpiresAt:    expiresAt,
			GrantedBy:    actorID,
			Note:         note,
			CreatedAt:    common.GetTimestamp(),
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}, {Name: "route_group_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"expires_at", "granted_by", "note"}),
		}).Create(&entry).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&GroupGrant{}) {
			_ = tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&GroupGrant{
				UserID:    userID,
				GroupID:   routeGroupID,
				GrantedBy: actorID,
				CreatedAt: entry.CreatedAt,
			}).Error
		}
		return nil
	})
}

func RevokeUserRouteGrant(actorID, userID int, routeGroupID string) error {
	routeGroupID = strings.TrimSpace(routeGroupID)
	if userID <= 0 || routeGroupID == "" {
		return common.NewMessage("Invalid parameters")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND route_group_id = ?", userID, routeGroupID).Delete(&UserRouteGrant{}).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&GroupGrant{}) {
			_ = tx.Where("user_id = ? AND group_id = ?", userID, routeGroupID).Delete(&GroupGrant{}).Error
		}
		return nil
	})
}

func ReplaceUserRouteGrants(actorID, userID int, inputs []UserRouteGrantInput) error {
	if userID <= 0 {
		return common.NewMessage("Invalid parameters")
	}
	routeIDs := make([]string, 0, len(inputs))
	deduped := make([]UserRouteGrantInput, 0, len(inputs))
	seen := make(map[string]struct{}, len(inputs))
	for _, in := range inputs {
		rgID := strings.TrimSpace(in.RouteGroupID)
		if rgID == "" || rgID == "auto" {
			return common.NewMessage("Invalid parameters")
		}
		if _, ok := seen[rgID]; ok {
			continue
		}
		seen[rgID] = struct{}{}
		in.RouteGroupID = rgID
		in.Note = strings.TrimSpace(in.Note)
		if in.ExpiresAt < 0 {
			in.ExpiresAt = 0
		}
		routeIDs = append(routeIDs, rgID)
		deduped = append(deduped, in)
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		var target User
		if err := lockForUpdate(tx).Select("id", "status").First(&target, userID).Error; err != nil {
			return err
		}
		if target.Status != common.UserStatusEnabled {
			return common.NewMessage("User account is disabled")
		}
		if err := ValidateActiveRouteGroups(tx, routeIDs); err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&UserRouteGrant{}).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		for _, in := range deduped {
			if err := tx.Create(&UserRouteGrant{
				UserID:       userID,
				RouteGroupID: in.RouteGroupID,
				ExpiresAt:    in.ExpiresAt,
				GrantedBy:    actorID,
				Note:         in.Note,
				CreatedAt:    now,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

type UserGroupTransferRoute struct {
	Group  string   `json:"group"`
	Name   string   `json:"name,omitempty"`
	Ratio  float64  `json:"ratio"`
	Models []string `json:"models"`
}

type UserGroupTransferAccess struct {
	DefaultRouteGroup  string                   `json:"default_route_group"`
	TopupRatio         float64                  `json:"topup_ratio"`
	Routes             []UserGroupTransferRoute `json:"routes"`
	SubscriptionGroups []string                 `json:"subscription_groups"`
}

type UserGroupTransferKey struct {
	ID     int      `json:"id"`
	Name   string   `json:"name"`
	Before []string `json:"before"`
	After  []string `json:"after"`
}

type UserGroupTransferMember struct {
	ID       int                     `json:"id"`
	Username string                  `json:"username"`
	From     string                  `json:"from"`
	Before   UserGroupTransferAccess `json:"before"`
	After    UserGroupTransferAccess `json:"after"`
	Keys     []UserGroupTransferKey  `json:"keys"`
	KeyCount int                     `json:"key_count"`
}

type UserGroupTransferPreview struct {
	Members []UserGroupTransferMember `json:"members"`
	Target  string                    `json:"target"`
	Version string                    `json:"version"`
}

func buildUserGroupTransferAccess(
	user User,
	ug UserGroup,
	routeMap map[string]RouteGroup,
	autoRouteIDs []string,
	subGroups []string,
	grantGroups []string,
	models map[string][]string,
) (UserGroupTransferAccess, map[string]bool, map[string]bool) {
	ug.Normalize()
	baseline := make(map[string]bool)
	if ug.RoutePolicy == UserGroupPolicyWhitelistOnly {
		for _, rgID := range ug.GetAllowedRouteGroups() {
			if _, ok := routeMap[rgID]; ok {
				baseline[rgID] = true
			}
		}
	} else {
		for rgID, rg := range routeMap {
			if rg.IsActive() && rg.Visibility == RouteGroupVisibilityPublic {
				baseline[rgID] = true
			}
		}
		for _, rgID := range ug.GetAllowedRouteGroups() {
			if _, ok := routeMap[rgID]; ok {
				baseline[rgID] = true
			}
		}
	}
	if _, ok := routeMap[ug.DefaultRouteGroupID]; ok {
		baseline[ug.DefaultRouteGroupID] = true
	}
	for _, g := range grantGroups {
		if _, ok := routeMap[g]; ok {
			baseline[g] = true
		}
	}
	activeSubs := make([]string, 0, len(subGroups))
	for _, g := range subGroups {
		if _, ok := routeMap[g]; ok && !slices.Contains(activeSubs, g) {
			activeSubs = append(activeSubs, g)
			baseline[g] = true
		}
	}
	slices.Sort(activeSubs)
	explicit := maps.Clone(baseline)
	if user.Role == common.RoleRootUser {
		for rgID := range routeMap {
			explicit[rgID] = true
		}
	}
	if ug.AllowAutoRoute {
		baseline["auto"] = true
		explicit["auto"] = true
	}
	overrides := ug.GetRouteRatioOverrides()
	access := UserGroupTransferAccess{
		DefaultRouteGroup:  ug.DefaultRouteGroupID,
		TopupRatio:         ug.TopupRatio,
		Routes:             make([]UserGroupTransferRoute, 0, len(explicit)),
		SubscriptionGroups: activeSubs,
	}
	for _, rgID := range slices.Sorted(maps.Keys(explicit)) {
		if rgID == "auto" {
			continue
		}
		rg, ok := routeMap[rgID]
		if !ok {
			continue
		}
		ratio := rg.BaseRatio
		if ov, exists := overrides[rgID]; exists {
			ratio = ov
		}
		access.Routes = append(access.Routes, UserGroupTransferRoute{
			Group:  rgID,
			Name:   rg.DisplayName,
			Ratio:  ratio,
			Models: models[rgID],
		})
	}
	return access, baseline, explicit
}

func transferTokenRoutesV2(token Token, defaultRoute string, autoOrder []string, maxAuto int, baseline, explicit map[string]bool) []string {
	result := []string{}
	switch token.Group {
	case "":
		if defaultRoute != "" {
			result = append(result, defaultRoute)
		}
	case "auto":
		if !baseline["auto"] {
			return result
		}
		candidates, allowed, limit := autoOrder, baseline, len(autoOrder)
		if token.AutoGroups != "" {
			candidates, _ = token.GetAutoGroups()
			allowed, limit = explicit, maxAuto
		}
		for _, c := range candidates {
			if c != "auto" && allowed[c] && !slices.Contains(result, c) {
				result = append(result, c)
				if limit > 0 && len(result) == limit {
					break
				}
			}
		}
	default:
		if explicit[token.Group] {
			result = append(result, token.Group)
		}
	}
	return result
}

// TransferUsersToUserGroup runs preview (when version == "") or commit for 1..100 users.
func TransferUsersToUserGroup(actorID int, ids []int, targetID, version string) (UserGroupTransferPreview, error) {
	targetID = strings.TrimSpace(targetID)
	preview := UserGroupTransferPreview{Target: targetID}
	if len(ids) == 0 || len(ids) > 100 {
		return preview, common.NewMessage("Select between 1 and 100 users")
	}
	ids = slices.Clone(ids)
	slices.Sort(ids)
	if ids[0] <= 0 || len(slices.Compact(slices.Clone(ids))) != len(ids) {
		return preview, common.NewMessage("Invalid parameters")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		var actor User
		if err := lockForUpdate(tx).Select("id", "role", "status", "auth_version").First(&actor, actorID).Error; err != nil {
			return err
		}
		if actor.Role < common.RoleAdminUser || actor.Status != common.UserStatusEnabled {
			return ErrGroupOperator
		}
		if !isAccessControlV2Active(tx) {
			legacyPreview, err := TransferGroup(actorID, ids, targetID, version)
			if err != nil {
				return err
			}
			preview.Version = legacyPreview.Version
			for _, m := range legacyPreview.Members {
				beforeRoutes := make([]UserGroupTransferRoute, 0, len(m.Before.Routes))
				for _, r := range m.Before.Routes {
					beforeRoutes = append(beforeRoutes, UserGroupTransferRoute{Group: r.Group, Ratio: r.Ratio, Models: r.Models})
				}
				afterRoutes := make([]UserGroupTransferRoute, 0, len(m.After.Routes))
				for _, r := range m.After.Routes {
					afterRoutes = append(afterRoutes, UserGroupTransferRoute{Group: r.Group, Ratio: r.Ratio, Models: r.Models})
				}
				keys := make([]UserGroupTransferKey, 0, len(m.Keys))
				for _, k := range m.Keys {
					keys = append(keys, UserGroupTransferKey{ID: k.ID, Name: k.Name, Before: k.Before, After: k.After})
				}
				preview.Members = append(preview.Members, UserGroupTransferMember{
					ID:       m.ID,
					Username: m.Username,
					From:     m.From,
					Before:   UserGroupTransferAccess{DefaultRouteGroup: m.From, TopupRatio: 1, Routes: beforeRoutes, SubscriptionGroups: m.Before.SubscriptionGroups},
					After:    UserGroupTransferAccess{DefaultRouteGroup: targetID, TopupRatio: 1, Routes: afterRoutes, SubscriptionGroups: m.After.SubscriptionGroups},
					Keys:     keys,
					KeyCount: m.KeyCount,
				})
			}
			return nil
		}

		if err := ValidateActiveUserGroup(tx, targetID); err != nil {
			return err
		}
		var routeList []RouteGroup
		if err := lockForUpdate(tx).Order("sort_order asc, id asc").Find(&routeList).Error; err != nil {
			return err
		}
		routeMap := make(map[string]RouteGroup, len(routeList))
		autoCandidates := make([]RouteGroup, 0)
		for i := range routeList {
			routeList[i].Normalize()
			routeMap[routeList[i].ID] = routeList[i]
			if routeList[i].IsActive() && routeList[i].AutoEnabled {
				autoCandidates = append(autoCandidates, routeList[i])
			}
		}
		slices.SortFunc(autoCandidates, func(a, b RouteGroup) int {
			if a.AutoPriority != b.AutoPriority {
				return a.AutoPriority - b.AutoPriority
			}
			return strings.Compare(a.ID, b.ID)
		})
		autoRouteIDs := make([]string, 0, len(autoCandidates))
		for _, rg := range autoCandidates {
			autoRouteIDs = append(autoRouteIDs, rg.ID)
		}

		var ugList []UserGroup
		if err := lockForUpdate(tx).Find(&ugList).Error; err != nil {
			return err
		}
		ugMap := make(map[string]UserGroup, len(ugList))
		for i := range ugList {
			ugList[i].Normalize()
			ugMap[ugList[i].ID] = ugList[i]
		}
		targetUG := ugMap[targetID]

		var users []User
		if err := lockForUpdate(tx).Select("id", "username", "role", "status", "group", "auth_version").
			Where("id IN ?", ids).Order("id").Find(&users).Error; err != nil {
			return err
		}
		if len(users) != len(ids) {
			if version != "" {
				return ErrGroupPreviewStale
			}
			return common.NewMessage("One or more selected users no longer exist")
		}
		for _, user := range users {
			if actor.Role != common.RoleRootUser && actor.Role <= user.Role {
				return ErrGroupOperator
			}
		}
		now := dbTimestamp(tx)
		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id IN ? AND status = ? AND end_time > ?", ids, "active", now).
			Order("id").Find(&subs).Error; err != nil {
			return err
		}
		var grants []UserRouteGrant
		if err := tx.Where("user_id IN ? AND (expires_at = 0 OR expires_at > ?)", ids, now).
			Order("user_id, route_group_id").Find(&grants).Error; err != nil {
			return err
		}
		var keys []Token
		if err := lockForUpdate(tx).Select("id", "user_id", "name", "status", "group", "auto_groups", "model_limits_enabled", "model_limits").
			Where("user_id IN ?", ids).Order("id").Find(&keys).Error; err != nil {
			return err
		}
		var abilities []Ability
		if err := lockForUpdate(tx).Select("group", "model").Where("enabled = ?", true).Find(&abilities).Error; err != nil {
			return err
		}
		models := make(map[string][]string)
		for _, ability := range abilities {
			models[ability.Group] = append(models[ability.Group], ability.Model)
		}
		for g, names := range models {
			slices.Sort(names)
			models[g] = slices.Compact(names)
		}

		maxAuto := 5
		var maxAutoOpt Option
		if err := tx.Where(tx.Statement.Quote("key")+" = ?", "MaxTokenAutoGroups").Limit(1).Find(&maxAutoOpt).Error; err == nil && maxAutoOpt.Value != "" {
			if parsed, convErr := strconv.Atoi(maxAutoOpt.Value); convErr == nil && parsed > 0 {
				maxAuto = parsed
			}
		}

		preview.Members = make([]UserGroupTransferMember, 0, len(users))
		for _, user := range users {
			var subGroups, grantGroups []string
			for _, sub := range subs {
				if sub.UserId == user.Id {
					sub.HydrateV2Fields()
					if sub.ScopeType == "route_groups" {
						subGroups = append(subGroups, sub.RouteGroups...)
					}
				}
			}
			for _, grant := range grants {
				if grant.UserID == user.Id {
					grantGroups = append(grantGroups, grant.RouteGroupID)
				}
			}
			fromUG, ok := ugMap[user.Group]
			if !ok {
				fromUG = ugMap["default"]
			}
			before, beforeBase, beforeExplicit := buildUserGroupTransferAccess(user, fromUG, routeMap, autoRouteIDs, subGroups, grantGroups, models)
			after, afterBase, afterExplicit := buildUserGroupTransferAccess(user, targetUG, routeMap, autoRouteIDs, subGroups, grantGroups, models)
			row := UserGroupTransferMember{
				ID:       user.Id,
				Username: user.Username,
				From:     user.Group,
				Before:   before,
				After:    after,
				Keys:     []UserGroupTransferKey{},
			}
			for _, key := range keys {
				if key.UserId != user.Id {
					continue
				}
				row.KeyCount++
				from := transferTokenRoutesV2(key, fromUG.DefaultRouteGroupID, autoRouteIDs, maxAuto, beforeBase, beforeExplicit)
				to := transferTokenRoutesV2(key, targetUG.DefaultRouteGroupID, autoRouteIDs, maxAuto, afterBase, afterExplicit)
				if !slices.Equal(from, to) {
					row.Keys = append(row.Keys, UserGroupTransferKey{ID: key.Id, Name: key.Name, Before: from, After: to})
				}
			}
			preview.Members = append(preview.Members, row)
		}

		state, err := common.Marshal(struct {
			ActorID, Role int
			ActorVersion  int64
			Preview       UserGroupTransferPreview
			Users         []User
			Keys          []Token
			Subs          []UserSubscription
			Grants        []UserRouteGrant
			RouteGroups   []RouteGroup
			UserGroups    []UserGroup
		}{actor.Id, actor.Role, actor.AuthVersion, preview, users, keys, subs, grants, routeList, ugList})
		if err != nil {
			return err
		}
		mac := hmac.New(sha256.New, []byte(common.SessionSecret))
		mac.Write(state)
		for _, user := range users {
			mac.Write([]byte("\x00" + strconv.FormatInt(user.AuthVersion, 10)))
		}
		for _, key := range keys {
			mac.Write([]byte("\x00" + key.AutoGroups))
		}
		preview.Version = hex.EncodeToString(mac.Sum(nil))
		if version == "" {
			return nil
		}
		if !hmac.Equal([]byte(preview.Version), []byte(version)) {
			return ErrGroupPreviewStale
		}
		for _, user := range users {
			if user.Group == targetID {
				continue
			}
			if err := tx.Model(&user).Update("group", targetID).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil && version != "" {
		for _, member := range preview.Members {
			if member.From != targetID {
				if refreshErr := PublishUserAuthCache(member.ID); refreshErr != nil {
					common.SysError(refreshErr.Error())
					if err := invalidateUserCache(member.ID); err != nil {
						common.SysError(err.Error())
					}
				}
			}
		}
	}
	return preview, err
}
