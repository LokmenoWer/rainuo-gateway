package model

import (
	"errors"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	RouteGroupVisibilityPublic  = "public"
	RouteGroupVisibilityPrivate = "private"

	GroupStatusActive   = "active"
	GroupStatusArchived = "archived"

	accessControlBindingLockKey = "binding_lock"
)

// AccessControlMeta stores monotonic lock/revision state for serialized group
// and subscription binding writes across SQLite, MySQL, and PostgreSQL.
type AccessControlMeta struct {
	Key      string `json:"key" gorm:"primaryKey;size:64"`
	Revision int64  `json:"revision" gorm:"not null;default:0"`
}

func (AccessControlMeta) TableName() string {
	return "access_control_meta"
}

// RouteGroup represents a Layer-1 channel routing pool (aligned 1:1 with
// channels.group and abilities.group).
type RouteGroup struct {
	ID               string  `json:"id" gorm:"primaryKey;size:64"`
	DisplayName      string  `json:"display_name" gorm:"size:128;not null;default:''"`
	Description      string  `json:"description" gorm:"size:512;not null;default:''"`
	BaseRatio        float64 `json:"base_ratio" gorm:"type:decimal(12,6);not null"`
	Visibility       string  `json:"visibility" gorm:"size:24;not null;default:'private'"`
	AutoEnabled      bool    `json:"auto_enabled" gorm:"not null"`
	AutoPriority     int     `json:"auto_priority" gorm:"not null;default:0"`
	RateLimitMax     int     `json:"rate_limit_max" gorm:"not null;default:0"`
	RateLimitSuccess int     `json:"rate_limit_success" gorm:"not null;default:0"`
	Status           string  `json:"status" gorm:"size:16;not null;default:'active';index"`
	SortOrder        int     `json:"sort_order" gorm:"not null;default:0"`
	CreatedAt        int64   `json:"created_at" gorm:"bigint"`
	UpdatedAt        int64   `json:"updated_at" gorm:"bigint"`
}

func (RouteGroup) TableName() string {
	return "route_groups"
}

func (r *RouteGroup) Normalize() {
	r.ID = strings.TrimSpace(r.ID)
	r.DisplayName = strings.TrimSpace(r.DisplayName)
	r.Description = strings.TrimSpace(r.Description)
	if r.Visibility != RouteGroupVisibilityPublic && r.Visibility != RouteGroupVisibilityPrivate {
		r.Visibility = RouteGroupVisibilityPrivate
	}
	if r.Status != GroupStatusArchived {
		r.Status = GroupStatusActive
	}
	if r.RateLimitMax < 0 {
		r.RateLimitMax = 0
	}
	if r.RateLimitSuccess < 0 {
		r.RateLimitSuccess = 0
	}
}

func (r *RouteGroup) IsActive() bool {
	return r.Status != GroupStatusArchived
}

// AccessControlSnapshot is an immutable in-memory snapshot of Layer 1 & Layer 2
// configuration used on hot request paths without database locks.
type AccessControlSnapshot struct {
	db                *gorm.DB
	Loaded            bool
	RouteGroups       map[string]RouteGroup
	OrderedRouteList  []RouteGroup
	AutoRouteGroupIDs []string
	UserGroups        map[string]UserGroup
	OrderedUserList   []UserGroup
}

var accessControlSnapshot atomic.Pointer[AccessControlSnapshot]

func init() {
	accessControlSnapshot.Store(&AccessControlSnapshot{
		RouteGroups: map[string]RouteGroup{},
		UserGroups:  map[string]UserGroup{},
	})
}

func isAccessControlV2Active(tx *gorm.DB) bool {
	if tx == nil {
		return false
	}
	if !tx.Migrator().HasTable(&RouteGroup{}) || !tx.Migrator().HasTable(&UserGroup{}) {
		return false
	}
	var count int64
	if err := tx.Model(&RouteGroup{}).Limit(1).Count(&count).Error; err != nil {
		return false
	}
	return count > 0
}

// IsAccessControlV2Active reports whether the v2 route/user group tables are initialized.
func IsAccessControlV2Active() bool {
	snap := accessControlSnapshot.Load()
	if snap != nil && snap.Loaded && snap.db == DB {
		return true
	}
	return isAccessControlV2Active(DB)
}

// GetAccessControlSnapshot returns the current immutable snapshot. If not yet
// loaded and DB is initialized with v2 tables, it refreshes once.
func GetAccessControlSnapshot() *AccessControlSnapshot {
	snap := accessControlSnapshot.Load()
	if snap != nil && snap.Loaded && snap.db == DB {
		return snap
	}
	if DB != nil && isAccessControlV2Active(DB) {
		if err := RefreshAccessControlCache(); err == nil {
			return accessControlSnapshot.Load()
		}
	}
	return &AccessControlSnapshot{
		RouteGroups: map[string]RouteGroup{},
		UserGroups:  map[string]UserGroup{},
	}
}

func seedAccessControlLock(tx *gorm.DB) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&AccessControlMeta{
		Key:      accessControlBindingLockKey,
		Revision: 0,
	}).Error
}

// LockAccessControl serializes configuration and binding mutations across
// transactions on SQLite, MySQL, and PostgreSQL.
func LockAccessControl(tx *gorm.DB) error {
	if tx == nil {
		return errors.New("tx is nil")
	}
	if tx.Migrator().HasTable(&AccessControlMeta{}) {
		res := tx.Model(&AccessControlMeta{}).
			Where(tx.Statement.Quote("key")+" = ?", accessControlBindingLockKey).
			UpdateColumn("revision", gorm.Expr("revision + 1"))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 1 {
			return nil
		}
		if err := seedAccessControlLock(tx); err != nil {
			return err
		}
		res = tx.Model(&AccessControlMeta{}).
			Where(tx.Statement.Quote("key")+" = ?", accessControlBindingLockKey).
			UpdateColumn("revision", gorm.Expr("revision + 1"))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return errors.New("access control binding lock is missing")
		}
		return nil
	}
	return LockGroupBindings(tx)
}

// RefreshAccessControlCache loads route_groups and user_groups from the DB,
// replaces the atomic snapshot, and projects compatibility mirrors to legacy
// setting globals so upstream new-api readers remain consistent.
func RefreshAccessControlCache() error {
	if DB == nil || !isAccessControlV2Active(DB) {
		accessControlSnapshot.Store(&AccessControlSnapshot{
			RouteGroups: map[string]RouteGroup{},
			UserGroups:  map[string]UserGroup{},
		})
		return nil
	}
	var routes []RouteGroup
	if err := DB.Order("sort_order asc, id asc").Find(&routes).Error; err != nil {
		return err
	}
	var users []UserGroup
	if err := DB.Order("sort_order asc, id asc").Find(&users).Error; err != nil {
		return err
	}

	routeMap := make(map[string]RouteGroup, len(routes))
	autoCandidates := make([]RouteGroup, 0, len(routes))
	ratios := make(map[string]float64, len(routes))
	publicGroups := make(map[string]string, len(routes)+1)
	rateLimits := make(map[string][2]int)

	for i := range routes {
		routes[i].Normalize()
		rg := routes[i]
		routeMap[rg.ID] = rg
		ratios[rg.ID] = rg.BaseRatio
		if rg.IsActive() {
			if rg.Visibility == RouteGroupVisibilityPublic {
				desc := rg.Description
				if desc == "" {
					desc = rg.DisplayName
				}
				if desc == "" {
					desc = rg.ID
				}
				publicGroups[rg.ID] = desc
			}
			if rg.AutoEnabled {
				autoCandidates = append(autoCandidates, rg)
			}
		}
		if rg.RateLimitMax > 0 || rg.RateLimitSuccess > 0 {
			rateLimits[rg.ID] = [2]int{rg.RateLimitMax, max(rg.RateLimitSuccess, 1)}
		}
	}

	slices.SortFunc(autoCandidates, func(a, b RouteGroup) int {
		if a.AutoPriority != b.AutoPriority {
			return a.AutoPriority - b.AutoPriority
		}
		if a.SortOrder != b.SortOrder {
			return a.SortOrder - b.SortOrder
		}
		return strings.Compare(a.ID, b.ID)
	})
	autoIDs := make([]string, 0, len(autoCandidates))
	for _, rg := range autoCandidates {
		autoIDs = append(autoIDs, rg.ID)
	}

	userMap := make(map[string]UserGroup, len(users))
	topupRatios := make(map[string]float64, len(users))
	overrides := make(map[string]map[string]float64, len(users))
	specialRules := make(map[string]map[string]string, len(users))

	// Load scalar auto options from DB before projecting special rules so
	// multi-node sync sees latest AutoEnabledForAll values.
	var autoScalarOpts []Option
	if err := DB.Where(DB.Statement.Quote("key")+" IN ?", []string{"DefaultUseAutoGroup", "MaxTokenAutoGroups", "AutoEnabledForAll"}).
		Find(&autoScalarOpts).Error; err == nil {
		for _, opt := range autoScalarOpts {
			switch opt.Key {
			case "DefaultUseAutoGroup":
				setting.SetDefaultUseAutoGroup(opt.Value == "true")
			case "AutoEnabledForAll":
				setting.SetAutoEnabledForAll(opt.Value != "false")
			case "MaxTokenAutoGroups":
				_ = setting.UpdateMaxTokenAutoGroups(opt.Value)
			}
		}
	}

	autoForAll := setting.GetAutoEnabledForAll()
	if autoForAll {
		publicGroups["auto"] = "Auto group"
	}

	for i := range users {
		users[i].Normalize()
		ug := users[i]
		userMap[ug.ID] = ug
		topupRatios[ug.ID] = ug.TopupRatio
		if ov := ug.GetRouteRatioOverrides(); len(ov) > 0 {
			overrides[ug.ID] = ov
		}
		if ug.RateLimitMax > 0 || ug.RateLimitSuccess > 0 {
			if _, exists := rateLimits[ug.ID]; !exists {
				rateLimits[ug.ID] = [2]int{ug.RateLimitMax, max(ug.RateLimitSuccess, 1)}
			}
		}
		if ug.RoutePolicy == UserGroupPolicyWhitelistOnly {
			rules := make(map[string]string)
			for pubID := range publicGroups {
				if pubID == "auto" {
					continue
				}
				rules["-:"+pubID] = ""
			}
			for _, allowedID := range ug.GetAllowedRouteGroups() {
				if rg, ok := routeMap[allowedID]; ok && rg.IsActive() {
					desc := rg.Description
					if desc == "" {
						desc = rg.DisplayName
					}
					if desc == "" {
						desc = rg.ID
					}
					rules["+:"+allowedID] = desc
				}
			}
			if ug.AllowAutoRoute {
				rules["+:auto"] = "Auto group"
			} else if autoForAll {
				rules["-:auto"] = ""
			}
			specialRules[ug.ID] = rules
		} else {
			rules := make(map[string]string)
			for _, extraID := range ug.GetAllowedRouteGroups() {
				if rg, ok := routeMap[extraID]; ok && rg.IsActive() && rg.Visibility != RouteGroupVisibilityPublic {
					desc := rg.Description
					if desc == "" {
						desc = rg.DisplayName
					}
					if desc == "" {
						desc = rg.ID
					}
					rules["+:"+extraID] = desc
				}
			}
			if autoForAll {
				if !ug.AllowAutoRoute {
					rules["-:auto"] = ""
				}
			} else if ug.AllowAutoRoute {
				rules["+:auto"] = "Auto group"
			}
			if len(rules) > 0 {
				specialRules[ug.ID] = rules
			}
		}
	}

	accessControlSnapshot.Store(&AccessControlSnapshot{
		db:                DB,
		Loaded:            true,
		RouteGroups:       routeMap,
		OrderedRouteList:  routes,
		AutoRouteGroupIDs: autoIDs,
		UserGroups:        userMap,
		OrderedUserList:   users,
	})

	// Write-through compatibility projection to legacy globals.
	ratio_setting.ReplaceGroupRatios(ratios)
	ratio_setting.ReplaceGroupGroupRatios(overrides)
	ratio_setting.ReplaceGroupSpecialUsableGroup(specialRules)
	setting.ReplaceUserUsableGroups(publicGroups)
	setting.ReplaceAutoGroups(autoIDs)
	setting.ReplaceModelRequestRateLimitGroup(rateLimits)
	common.ReplaceTopupGroupRatio(topupRatios)
	ratio_setting.InvalidateExposedDataCache()

	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMap["GroupRatio"] = ratio_setting.GroupRatio2JSONString()
	common.OptionMap["GroupGroupRatio"] = ratio_setting.GroupGroupRatio2JSONString()
	common.OptionMap["UserUsableGroups"] = setting.UserUsableGroups2JSONString()
	common.OptionMap["AutoGroups"] = setting.AutoGroups2JsonString()
	common.OptionMap["TopupGroupRatio"] = common.TopupGroupRatio2JSONString()
	common.OptionMap["ModelRequestRateLimitGroup"] = setting.ModelRequestRateLimitGroup2JSONString()
	common.OptionMap["AutoEnabledForAll"] = strconv.FormatBool(setting.GetAutoEnabledForAll())
	common.OptionMap["DefaultUseAutoGroup"] = strconv.FormatBool(setting.GetDefaultUseAutoGroup())
	common.OptionMap["MaxTokenAutoGroups"] = strconv.Itoa(setting.GetMaxTokenAutoGroups())
	common.OptionMap[GroupSpecialRulesOption] = ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.MarshalJSONString()
	common.OptionMapRWMutex.Unlock()
	return nil
}

func validateRouteGroupIDUnique(tx *gorm.DB, id string) error {
	if strings.EqualFold(id, "auto") || !groupIDPattern.MatchString(id) {
		return common.NewMessage("Invalid group identifier or ratio")
	}
	var existing []RouteGroup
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

// ValidateActiveRouteGroups ensures all given non-empty, non-"auto" route group IDs
// exist and are active.
func ValidateActiveRouteGroups(tx *gorm.DB, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	if tx == nil {
		tx = DB
	}
	if !isAccessControlV2Active(tx) {
		return ValidateNewGroupBindings(tx, ids)
	}
	var rows []RouteGroup
	if err := lockForUpdate(tx).Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return err
	}
	byID := make(map[string]RouteGroup, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || id == "auto" {
			return common.NewMessage("Group does not exist")
		}
		rg, ok := byID[id]
		if !ok {
			return common.NewMessage("Group does not exist")
		}
		if !rg.IsActive() {
			return common.NewMessage("This group is archived and cannot accept new bindings")
		}
	}
	return nil
}

func CreateRouteGroup(actorID int, input RouteGroup) (*RouteGroup, error) {
	input.Normalize()
	if input.BaseRatio < 0 || len([]rune(input.DisplayName)) > 128 || len([]rune(input.Description)) > 512 {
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
		if err := validateRouteGroupIDUnique(tx, input.ID); err != nil {
			return err
		}
		if err := tx.Create(&input).Error; err != nil {
			return err
		}
		// Keep legacy GroupProfile in sync for older readers.
		if tx.Migrator().HasTable(&GroupProfile{}) {
			_ = tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "id"}},
				DoUpdates: clause.AssignmentColumns([]string{"display_name", "archived"}),
			}).Create(&GroupProfile{ID: input.ID, DisplayName: input.DisplayName, Archived: false}).Error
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

func UpdateRouteGroup(actorID int, input RouteGroup) (*RouteGroup, error) {
	input.Normalize()
	if input.ID == "" || input.ID == "auto" || input.BaseRatio < 0 || len([]rune(input.DisplayName)) > 128 || len([]rune(input.Description)) > 512 {
		return nil, common.NewMessage("Invalid group identifier or ratio")
	}
	if input.ID == "default" && input.Status == GroupStatusArchived {
		return nil, common.NewMessage("The default group is protected")
	}
	var updated RouteGroup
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
		updated.DisplayName = input.DisplayName
		updated.Description = input.Description
		updated.BaseRatio = input.BaseRatio
		updated.Visibility = input.Visibility
		updated.AutoEnabled = input.AutoEnabled
		updated.AutoPriority = input.AutoPriority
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
		if tx.Migrator().HasTable(&GroupProfile{}) {
			_ = tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "id"}},
				DoUpdates: clause.AssignmentColumns([]string{"display_name", "archived"}),
			}).Create(&GroupProfile{
				ID:          updated.ID,
				DisplayName: updated.DisplayName,
				Archived:    updated.Status == GroupStatusArchived,
			}).Error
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

func SetRouteGroupStatus(actorID int, id string, status string) error {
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
		var rg RouteGroup
		if err := lockForUpdate(tx).Where("id = ?", id).First(&rg).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Group does not exist")
			}
			return err
		}
		if err := tx.Model(&RouteGroup{}).Where("id = ?", id).Updates(map[string]any{
			"status":     status,
			"updated_at": common.GetTimestamp(),
		}).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&GroupProfile{}) {
			_ = tx.Model(&GroupProfile{}).Where("id = ?", id).Update("archived", status == GroupStatusArchived).Error
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return err
	}
	return RefreshAccessControlCache()
}

func ReorderAutoRouteGroups(actorID int, orderedIDs []string, defaultUseAuto bool, maxTokenAuto int, autoEnabledForAll bool) error {
	if maxTokenAuto < 1 {
		return common.NewMessage("MaxTokenAutoGroups must be a positive integer")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		var all []RouteGroup
		if err := lockForUpdate(tx).Find(&all).Error; err != nil {
			return err
		}
		byID := make(map[string]RouteGroup, len(all))
		for _, rg := range all {
			byID[rg.ID] = rg
		}
		priorityMap := make(map[string]int, len(orderedIDs))
		nextPriority := 1
		for _, id := range orderedIDs {
			id = strings.TrimSpace(id)
			if id == "" || id == "auto" {
				continue
			}
			rg, ok := byID[id]
			if !ok {
				return common.NewMessage("Group does not exist")
			}
			if !rg.IsActive() {
				return common.NewMessage("This group is archived and cannot accept new bindings")
			}
			if _, seen := priorityMap[id]; !seen {
				priorityMap[id] = nextPriority
				nextPriority++
			}
		}
		now := common.GetTimestamp()
		for _, rg := range all {
			p, enabled := priorityMap[rg.ID]
			if err := tx.Model(&RouteGroup{}).Where("id = ?", rg.ID).Updates(map[string]any{
				"auto_enabled":  enabled,
				"auto_priority": p,
				"updated_at":    now,
			}).Error; err != nil {
				return err
			}
		}
		scalarOpts := map[string]string{
			"DefaultUseAutoGroup": strconv.FormatBool(defaultUseAuto),
			"MaxTokenAutoGroups":  strconv.Itoa(maxTokenAuto),
			"AutoEnabledForAll":   strconv.FormatBool(autoEnabledForAll),
		}
		for k, v := range scalarOpts {
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "key"}},
				DoUpdates: clause.AssignmentColumns([]string{"value"}),
			}).Create(&Option{Key: k, Value: v}).Error; err != nil {
				return err
			}
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return err
	}
	setting.SetDefaultUseAutoGroup(defaultUseAuto)
	setting.SetAutoEnabledForAll(autoEnabledForAll)
	_ = setting.UpdateMaxTokenAutoGroups(strconv.Itoa(maxTokenAuto))
	return RefreshAccessControlCache()
}

type RouteGroupReferenceItem struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Detail string `json:"detail,omitempty"`
}

type RouteGroupReferenceReport struct {
	UserGroups          int64                     `json:"user_groups"`
	Channels            int64                     `json:"channels"`
	Tokens              int64                     `json:"tokens"`
	Plans               int64                     `json:"plans"`
	ActiveSubscriptions int64                     `json:"active_subscriptions"`
	Grants              int64                     `json:"grants"`
	UserGroupItems      []RouteGroupReferenceItem `json:"user_group_items,omitempty"`
	ChannelItems        []RouteGroupReferenceItem `json:"channel_items,omitempty"`
	TokenItems          []RouteGroupReferenceItem `json:"token_items,omitempty"`
	PlanItems           []RouteGroupReferenceItem `json:"plan_items,omitempty"`
	SubscriptionItems   []RouteGroupReferenceItem `json:"subscription_items,omitempty"`
	GrantItems          []RouteGroupReferenceItem `json:"grant_items,omitempty"`
}

func (r RouteGroupReferenceReport) HasActiveReferences() bool {
	return r.UserGroups > 0 || r.Channels > 0 || r.Tokens > 0 || r.Plans > 0 || r.ActiveSubscriptions > 0 || r.Grants > 0
}

// InspectRouteGroupReferences collects ONLY active/current references to id.
// Historical expired, cancelled, or upgraded subscriptions never block deletion.
func InspectRouteGroupReferences(tx *gorm.DB, id string) (RouteGroupReferenceReport, error) {
	if tx == nil {
		tx = DB
	}
	var report RouteGroupReferenceReport

	var userGroups []UserGroup
	if err := tx.Find(&userGroups).Error; err != nil {
		return report, err
	}
	for _, ug := range userGroups {
		ug.Normalize()
		overrides := ug.GetRouteRatioOverrides()
		_, hasOverride := overrides[id]
		if ug.DefaultRouteGroupID == id || slices.Contains(ug.GetAllowedRouteGroups(), id) || hasOverride {
			report.UserGroups++
			if len(report.UserGroupItems) < 20 {
				label := ug.DisplayName
				if label == "" {
					label = ug.ID
				}
				report.UserGroupItems = append(report.UserGroupItems, RouteGroupReferenceItem{ID: ug.ID, Label: label})
			}
		}
	}

	var channels []Channel
	if err := tx.Select("id", "name", "group").Find(&channels).Error; err != nil {
		return report, err
	}
	for _, ch := range channels {
		if slices.Contains(ch.GetGroups(), id) {
			report.Channels++
			if len(report.ChannelItems) < 20 {
				report.ChannelItems = append(report.ChannelItems, RouteGroupReferenceItem{ID: strconv.Itoa(ch.Id), Label: ch.Name})
			}
		}
	}

	var directTokens []Token
	if err := tx.Select("id", "name", "user_id").Where(clause.Eq{Column: "group", Value: id}).Find(&directTokens).Error; err != nil {
		return report, err
	}
	report.Tokens += int64(len(directTokens))
	for _, tok := range directTokens {
		if len(report.TokenItems) < 20 {
			report.TokenItems = append(report.TokenItems, RouteGroupReferenceItem{ID: strconv.Itoa(tok.Id), Label: tok.Name, Detail: "user#" + strconv.Itoa(tok.UserId)})
		}
	}

	var autoTokens []Token
	if err := tx.Select("id", "name", "user_id", "auto_groups").Where(clause.Eq{Column: "group", Value: "auto"}).Where("auto_groups <> ?", "").Find(&autoTokens).Error; err != nil {
		return report, err
	}
	for _, tok := range autoTokens {
		groups, err := tok.GetAutoGroups()
		if err == nil && slices.Contains(groups, id) {
			report.Tokens++
			if len(report.TokenItems) < 20 {
				report.TokenItems = append(report.TokenItems, RouteGroupReferenceItem{ID: strconv.Itoa(tok.Id), Label: tok.Name, Detail: "auto"})
			}
		}
	}

	var plans []SubscriptionPlan
	if err := tx.Select("id", "title", "scope_type", "route_groups_json", "upgrade_group", "downgrade_group").Find(&plans).Error; err != nil {
		return report, err
	}
	for _, plan := range plans {
		plan.HydrateV2Fields()
		if slices.Contains(plan.RouteGroups, id) {
			report.Plans++
			if len(report.PlanItems) < 20 {
				report.PlanItems = append(report.PlanItems, RouteGroupReferenceItem{ID: strconv.Itoa(plan.Id), Label: plan.Title})
			}
		}
	}

	now := dbTimestamp(tx)
	var subs []UserSubscription
	if err := tx.Select("id", "user_id", "plan_id", "scope_type", "route_groups_json", "upgrade_group").
		Where("status = ? AND end_time > ?", "active", now).
		Find(&subs).Error; err != nil {
		return report, err
	}
	for _, sub := range subs {
		sub.HydrateV2Fields()
		if slices.Contains(sub.RouteGroups, id) {
			report.ActiveSubscriptions++
			if len(report.SubscriptionItems) < 20 {
				report.SubscriptionItems = append(report.SubscriptionItems, RouteGroupReferenceItem{ID: strconv.Itoa(sub.Id), Label: "user#" + strconv.Itoa(sub.UserId)})
			}
		}
	}

	var grants []UserRouteGrant
	if err := tx.Where("route_group_id = ? AND (expires_at = 0 OR expires_at > ?)", id, now).Find(&grants).Error; err != nil {
		return report, err
	}
	report.Grants = int64(len(grants))
	for _, grant := range grants {
		if len(report.GrantItems) < 20 {
			report.GrantItems = append(report.GrantItems, RouteGroupReferenceItem{ID: strconv.Itoa(grant.UserID), Label: "user#" + strconv.Itoa(grant.UserID)})
		}
	}

	return report, nil
}

func DeleteRouteGroup(actorID int, id string) (RouteGroupReferenceReport, error) {
	id = strings.TrimSpace(id)
	var report RouteGroupReferenceReport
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
		var rg RouteGroup
		if err := lockForUpdate(tx).Where("id = ?", id).First(&rg).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewMessage("Group does not exist")
			}
			return err
		}
		var inspectErr error
		report, inspectErr = InspectRouteGroupReferences(tx, id)
		if inspectErr != nil {
			return inspectErr
		}
		if report.HasActiveReferences() {
			return ErrGroupReferenced
		}
		// Clean up expired grants before removing the route group.
		if err := tx.Where("route_group_id = ?", id).Delete(&UserRouteGrant{}).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&GroupGrant{}) {
			_ = tx.Where("group_id = ?", id).Delete(&GroupGrant{}).Error
		}
		if tx.Migrator().HasTable(&GroupProfile{}) {
			_ = tx.Where("id = ?", id).Delete(&GroupProfile{}).Error
		}
		if err := tx.Where("id = ?", id).Delete(&RouteGroup{}).Error; err != nil {
			return err
		}
		return bumpSyncTopic(tx, SyncTopicAccessControl)
	})
	if err != nil {
		return report, err
	}
	return report, RefreshAccessControlCache()
}
