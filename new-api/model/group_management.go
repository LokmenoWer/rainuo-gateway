package model

import (
	"errors"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	GroupSpecialRulesOption = "group_ratio_setting.group_special_usable_group"
	groupRatioAlias         = "group_ratio_setting.group_ratio"
	groupGroupRatioAlias    = "group_ratio_setting.group_group_ratio"
)

var (
	groupIDPattern     = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,64}$`)
	groupOptionApplyMu sync.Mutex
	groupOptions       = []string{"AutoGroups", "DefaultUseAutoGroup", "GroupGroupRatio", "GroupRatio", "MaxTokenAutoGroups", "TopupGroupRatio", "UserUsableGroups", GroupSpecialRulesOption}
	ErrGroupReferenced = common.NewMessage("Remove all group references before deleting this group")
	ErrGroupOperator   = common.NewMessage("Unauthorized, insufficient privileges")
)

// GroupProfile decorates the stable identifier used by routing and billing.
// The empty ID is reserved for the lock shared by configuration and binding writes.
type GroupProfile struct {
	ID          string `json:"id" gorm:"primaryKey;size:64"`
	DisplayName string `json:"display_name" gorm:"size:128;not null;default:''"`
	Archived    bool   `json:"archived" gorm:"not null;default:false"`
	Revision    int64  `json:"-" gorm:"not null;default:0"`
}

func GroupProfiles() (map[string]GroupProfile, error) {
	var rows []GroupProfile
	if err := DB.Where("id <> ?", "").Find(&rows).Error; err != nil {
		return nil, err
	}
	profiles := make(map[string]GroupProfile, len(rows))
	for _, row := range rows {
		profiles[row.ID] = row
	}
	return profiles, nil
}

func seedGroupBindingLock(tx *gorm.DB) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&GroupProfile{}).Error
}

// Take the lock before reading or writing group bindings when possible. The
// UPDATE serializes writers on server DBs and takes a writer lock on SQLite.
func LockGroupBindings(tx *gorm.DB) error {
	if tx != nil && tx.Migrator().HasTable(&AccessControlMeta{}) {
		return LockAccessControl(tx)
	}
	result := tx.Model(&GroupProfile{}).Where("id = ?", "").UpdateColumn("revision", gorm.Expr("revision + 1"))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("group binding lock is missing")
	}
	return nil
}

func RequireGroupOperator(tx *gorm.DB, actorID, minRole int) error {
	var actor User
	err := lockForUpdate(tx).Select("id", "role", "status").First(&actor, actorID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || err == nil && (actor.Role < minRole || actor.Status != common.UserStatusEnabled) {
		return ErrGroupOperator
	}
	return err
}

type GroupConfiguration struct {
	Ratios      map[string]float64
	Overrides   map[string]map[string]float64
	Public      map[string]string
	Rules       map[string]map[string]string
	Auto        []string
	MaxAuto     int
	Topup       map[string]float64
	DefaultAuto bool
}

func canonicalGroupOption(key string) string {
	switch key {
	case groupRatioAlias:
		return "GroupRatio"
	case groupGroupRatioAlias:
		return "GroupGroupRatio"
	default:
		return key
	}
}

func IsGroupOption(key string) bool {
	return slices.Contains(groupOptions, canonicalGroupOption(key))
}

// IsManagedLegacyGroupOption reports whether key is one of the legacy JSON group
// options superseded by the v2 route_groups and user_groups tables.
func IsManagedLegacyGroupOption(key string) bool {
	switch canonicalGroupOption(key) {
	case "GroupRatio", "GroupGroupRatio", "UserUsableGroups", "TopupGroupRatio", "AutoGroups", GroupSpecialRulesOption:
		return true
	default:
		return false
	}
}

func readGroupOptionValues(tx *gorm.DB) (map[string]string, error) {
	var rows []Option
	keys := append(slices.Clone(groupOptions), groupRatioAlias, groupGroupRatioAlias)
	if err := tx.Where(tx.Statement.Quote("key")+" IN ?", keys).Find(&rows).Error; err != nil {
		return nil, err
	}
	values := map[string]string{
		"GroupRatio":            ratio_setting.GroupRatio2JSONString(),
		"GroupGroupRatio":       ratio_setting.GroupGroupRatio2JSONString(),
		"UserUsableGroups":      setting.UserUsableGroups2JSONString(),
		"TopupGroupRatio":       common.TopupGroupRatio2JSONString(),
		"AutoGroups":            setting.AutoGroups2JsonString(),
		"MaxTokenAutoGroups":    strconv.Itoa(setting.GetMaxTokenAutoGroups()),
		"DefaultUseAutoGroup":   strconv.FormatBool(setting.GetDefaultUseAutoGroup()),
		GroupSpecialRulesOption: ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.MarshalJSONString(),
	}
	for _, row := range rows {
		if key := canonicalGroupOption(row.Key); key != row.Key {
			values[key] = row.Value
		}
	}
	for _, row := range rows {
		if canonicalGroupOption(row.Key) == row.Key {
			values[row.Key] = row.Value
		}
	}
	return values, nil
}

func decodeGroupConfiguration(values map[string]string) (GroupConfiguration, error) {
	cfg := GroupConfiguration{}
	for key, dest := range map[string]any{
		"GroupRatio": &cfg.Ratios, "GroupGroupRatio": &cfg.Overrides, "UserUsableGroups": &cfg.Public,
		"AutoGroups": &cfg.Auto, "TopupGroupRatio": &cfg.Topup, GroupSpecialRulesOption: &cfg.Rules,
	} {
		if err := common.UnmarshalJsonStr(values[key], dest); err != nil {
			return cfg, common.NewMessage("Invalid group configuration for {{option}}", map[string]any{"option": key})
		}
	}
	var err error
	cfg.MaxAuto, err = strconv.Atoi(values["MaxTokenAutoGroups"])
	if err != nil || cfg.MaxAuto < 1 {
		return cfg, common.NewMessage("MaxTokenAutoGroups must be a positive integer")
	}
	cfg.DefaultAuto, err = strconv.ParseBool(values["DefaultUseAutoGroup"])
	if err != nil {
		return cfg, common.NewMessage("Invalid group configuration for {{option}}", map[string]any{"option": "DefaultUseAutoGroup"})
	}
	return cfg, nil
}

func ReadGroupConfiguration(tx *gorm.DB) (GroupConfiguration, error) {
	values, err := readGroupOptionValues(tx)
	if err != nil {
		return GroupConfiguration{}, err
	}
	return decodeGroupConfiguration(values)
}

// AddedGroups compares identifiers, allowing archived bindings to be retained,
// reordered, or removed without allowing them to be newly attached.
func AddedGroups(before, after []string) []string {
	added := make([]string, 0, len(after))
	for _, group := range after {
		if group != "" && !slices.Contains(before, group) && !slices.Contains(added, group) {
			added = append(added, group)
		}
	}
	return added
}

func IsNewGroupAvailable(tx *gorm.DB, group string, cfg GroupConfiguration) error {
	if group == "" || group == "auto" {
		return common.NewMessage("Group does not exist")
	}
	if _, ok := cfg.Ratios[group]; !ok {
		return common.NewMessage("Group does not exist")
	}
	var profile GroupProfile
	err := lockForUpdate(tx).Where("id = ?", group).Take(&profile).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if profile.Archived {
		return common.NewMessage("This group is archived and cannot accept new bindings")
	}
	return nil
}

func ValidateNewGroupBindings(tx *gorm.DB, groups []string) error {
	if len(groups) == 0 {
		return nil
	}
	if isAccessControlV2Active(tx) {
		return ValidateActiveRouteGroups(tx, groups)
	}
	// Use current reads even if the caller checked the order or account before
	// taking the binding lock (MySQL REPEATABLE READ may have an older snapshot).
	cfg, err := ReadGroupConfiguration(lockForUpdate(tx))
	if err != nil {
		return err
	}
	for _, group := range groups {
		if err := IsNewGroupAvailable(tx, group, cfg); err != nil {
			return err
		}
	}
	return nil
}

// GuardNewGroupBindings obtains the lifecycle lock before validating new
// identifiers. Keep the write in the same transaction as this check.
func GuardNewGroupBindings(tx *gorm.DB, groups []string) error {
	if len(groups) == 0 {
		return nil
	}
	if err := LockGroupBindings(tx); err != nil {
		return err
	}
	return ValidateNewGroupBindings(tx, groups)
}

// ResolveGroupRules is the preexisting account-group entitlement: start with
// public groups, apply this account group's rules, and retain membership.
func ResolveGroupRules(public, rules map[string]string, membership string) map[string]string {
	groups := make(map[string]string, len(public)+len(rules)+1)
	maps.Copy(groups, public)
	for key, description := range rules {
		if !strings.HasPrefix(key, "-:") {
			groups[groupRuleID(key)] = description
		}
	}
	for key := range rules {
		if group, remove := strings.CutPrefix(key, "-:"); remove {
			delete(groups, group)
		}
	}
	if membership != "" {
		if _, ok := groups[membership]; !ok {
			groups[membership] = "User group"
		}
	}
	return groups
}

func groupRuleID(key string) string {
	if strings.HasPrefix(key, "+:") || strings.HasPrefix(key, "-:") {
		return key[2:]
	}
	return key
}

// configReferences uses reference sites as keys. Moving a reference to a new
// rule therefore counts as a new binding, even if its target occurs elsewhere.
func (cfg GroupConfiguration) configReferences() map[[3]string][]string {
	refs := make(map[[3]string][]string)
	for _, group := range cfg.Auto {
		refs[[3]string{"auto", group}] = []string{group}
	}
	for group := range cfg.Public {
		if group != "auto" {
			refs[[3]string{"public", group}] = []string{group}
		}
	}
	for group := range cfg.Topup {
		refs[[3]string{"topup", group}] = []string{group}
	}
	for from, targets := range cfg.Overrides {
		for group := range targets {
			refs[[3]string{"overrides", from, group}] = []string{from, group}
		}
	}
	for from, targets := range cfg.Rules {
		for key := range targets {
			group := groupRuleID(key)
			if group == "auto" {
				refs[[3]string{"rules", from, key}] = []string{from}
			} else {
				refs[[3]string{"rules", from, key}] = []string{from, group}
			}
		}
	}
	return refs
}

func persistGroupOptions(tx *gorm.DB, values map[string]string) error {
	for _, key := range groupOptions {
		if value, ok := values[key]; ok {
			row := Option{Key: key, Value: value}
			if err := tx.Clauses(clause.OnConflict{
				Columns: []clause.Column{{Name: "key"}}, DoUpdates: clause.AssignmentColumns([]string{"value"}),
			}).Create(&row).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func applyCommittedGroupOptions() error {
	groupOptionApplyMu.Lock()
	defer groupOptionApplyMu.Unlock()
	values, err := readGroupOptionValues(DB)
	if err != nil {
		return err
	}
	for _, key := range groupOptions {
		if err := updateOptionMap(key, values[key]); err != nil {
			return err
		}
	}
	BumpSyncTopic(SyncTopicOptions)
	return nil
}

func UpdateGroupSettings(actorID int, requested map[string]string) error {
	updates := make(map[string]string, len(requested))
	for key, value := range requested {
		if !IsGroupOption(key) {
			return common.NewMessage("Invalid group configuration for {{option}}", map[string]any{"option": key})
		}
		key = canonicalGroupOption(key)
		if _, exists := updates[key]; exists {
			return common.NewMessage("Invalid group configuration for {{option}}", map[string]any{"option": key})
		}
		updates[key] = value
	}
	if len(updates) == 0 {
		return nil
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockGroupBindings(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if isAccessControlV2Active(tx) {
			for key := range updates {
				if IsManagedLegacyGroupOption(key) {
					return common.NewMessage("Manage groups and ratios in Group Management")
				}
			}
		}
		values, err := readGroupOptionValues(tx)
		if err != nil {
			return err
		}
		before, err := decodeGroupConfiguration(values)
		if err != nil {
			return err
		}
		maps.Copy(values, updates)
		after, err := decodeGroupConfiguration(values)
		if err != nil {
			return err
		}
		for group := range before.Ratios {
			if _, ok := after.Ratios[group]; !ok {
				return common.NewMessage("Delete groups from Group Management")
			}
		}
		for group, ratio := range after.Ratios {
			if _, exists := before.Ratios[group]; !exists && !validNewGroupID(group, before.Ratios) || ratio < 0 {
				return common.NewMessage("Invalid group identifier or ratio")
			}
		}
		for _, ratio := range after.Topup {
			if ratio < 0 {
				return common.NewMessage("Invalid group identifier or ratio")
			}
		}
		for _, targets := range after.Overrides {
			for _, ratio := range targets {
				if ratio < 0 {
					return common.NewMessage("Invalid group identifier or ratio")
				}
			}
		}
		oldRefs := before.configReferences()
		for key, groups := range after.configReferences() {
			if _, exists := oldRefs[key]; exists {
				continue
			}
			for _, group := range groups {
				if err := IsNewGroupAvailable(tx, group, after); err != nil {
					return err
				}
			}
		}
		return persistGroupOptions(tx, updates)
	}); err != nil {
		return err
	}
	return applyCommittedGroupOptions()
}

func validNewGroupID(group string, ratios map[string]float64) bool {
	if strings.EqualFold(group, "auto") || !groupIDPattern.MatchString(group) {
		return false
	}
	for current := range ratios {
		if strings.EqualFold(current, group) {
			return false
		}
	}
	return true
}

func SaveGroupProfile(actorID int, profile GroupProfile, ratio float64, create bool) error {
	profile.DisplayName = strings.TrimSpace(profile.DisplayName)
	if profile.ID == "" || profile.ID == "auto" || len([]rune(profile.DisplayName)) > 128 || ratio < 0 {
		return common.NewMessage("Invalid group identifier or ratio")
	}
	if profile.ID == "default" && profile.Archived {
		return common.NewMessage("The default group is protected")
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockGroupBindings(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if isAccessControlV2Active(tx) {
			return common.NewMessage("Manage groups and ratios in Group Management")
		}
		cfg, err := ReadGroupConfiguration(tx)
		if err != nil {
			return err
		}
		if create {
			if profile.Archived || !validNewGroupID(profile.ID, cfg.Ratios) {
				return common.NewMessage("Invalid group identifier or ratio")
			}
		} else if _, exists := cfg.Ratios[profile.ID]; !exists {
			return common.NewMessage("Group does not exist")
		}
		if cfg.Ratios == nil {
			cfg.Ratios = make(map[string]float64)
		}
		cfg.Ratios[profile.ID] = ratio
		encoded, err := common.Marshal(cfg.Ratios)
		if err != nil {
			return err
		}
		if err := persistGroupOptions(tx, map[string]string{"GroupRatio": string(encoded)}); err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "id"}}, DoUpdates: clause.AssignmentColumns([]string{"display_name", "archived"}),
		}).Create(&profile).Error
	}); err != nil {
		return err
	}
	return applyCommittedGroupOptions()
}

type GroupReferenceCounts struct {
	Users         int64 `json:"users"`
	Keys          int64 `json:"keys"`
	Channels      int64 `json:"channels"`
	Plans         int64 `json:"plans"`
	Subscriptions int64 `json:"subscriptions"`
	Auto          int64 `json:"auto"`
	Grants        int64 `json:"grants"`
	Rules         int64 `json:"rules"`
	Invitations   int64 `json:"invitations"`
}

func (r GroupReferenceCounts) HasReferences() bool { return r != (GroupReferenceCounts{}) }

func ReadGroupReferences(tx *gorm.DB, group string, cfg GroupConfiguration) (GroupReferenceCounts, error) {
	var refs GroupReferenceCounts
	if err := tx.Model(&User{}).Where(clause.Eq{Column: "group", Value: group}).Count(&refs.Users).Error; err != nil {
		return refs, err
	}
	if err := tx.Model(&GroupGrant{}).Where("group_id = ?", group).Count(&refs.Grants).Error; err != nil {
		return refs, err
	}
	if err := tx.Model(&Token{}).Where(clause.Eq{Column: "group", Value: group}).Count(&refs.Keys).Error; err != nil {
		return refs, err
	}
	var autoKeys []Token
	if err := tx.Select("auto_groups").Where(clause.Eq{Column: "group", Value: "auto"}).Where("auto_groups <> ?", "").Find(&autoKeys).Error; err != nil {
		return refs, err
	}
	for _, token := range autoKeys {
		groups, err := token.GetAutoGroups()
		if err != nil {
			return refs, err
		}
		if slices.Contains(groups, group) {
			refs.Auto++
		}
	}
	var channels []Channel
	if err := tx.Select("group").Find(&channels).Error; err != nil {
		return refs, err
	}
	for _, channel := range channels {
		if slices.Contains(channel.GetGroups(), group) {
			refs.Channels++
		}
	}
	if err := tx.Model(&SubscriptionPlan{}).Where("upgrade_group = ? OR downgrade_group = ?", group, group).Count(&refs.Plans).Error; err != nil {
		return refs, err
	}
	if err := tx.Model(&UserSubscription{}).Where("upgrade_group = ? OR downgrade_group = ? OR prev_user_group = ?", group, group, group).Count(&refs.Subscriptions).Error; err != nil {
		return refs, err
	}
	for _, query := range []*gorm.DB{
		tx.Model(&AgentProfile{}).Where("default_invitee_group = ?", group),
		tx.Model(&InviteCode{}).Where("invitee_group = ? AND status <> ?", group, InviteCodeStatusRevoked),
	} {
		var count int64
		if err := query.Count(&count).Error; err != nil {
			return refs, err
		}
		refs.Invitations += count
	}
	for key, groups := range cfg.configReferences() {
		if !slices.Contains(groups, group) {
			continue
		}
		if key[0] == "auto" {
			refs.Auto++
		} else {
			refs.Rules++
		}
	}
	return refs, nil
}

func DeleteGroup(actorID int, group string) (GroupReferenceCounts, error) {
	var refs GroupReferenceCounts
	if group == "default" || group == "" || group == "auto" {
		return refs, common.NewMessage("The default group is protected")
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockGroupBindings(tx); err != nil {
			return err
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		if isAccessControlV2Active(tx) {
			return common.NewMessage("Manage groups and ratios in Group Management")
		}
		cfg, err := ReadGroupConfiguration(tx)
		if err != nil {
			return err
		}
		if _, ok := cfg.Ratios[group]; !ok {
			return common.NewMessage("Group does not exist")
		}
		refs, err = ReadGroupReferences(tx, group, cfg)
		if err != nil {
			return err
		}
		if refs.HasReferences() {
			return ErrGroupReferenced
		}
		delete(cfg.Ratios, group)
		encoded, err := common.Marshal(cfg.Ratios)
		if err != nil {
			return err
		}
		if err := persistGroupOptions(tx, map[string]string{"GroupRatio": string(encoded)}); err != nil {
			return err
		}
		return tx.Where("id = ?", group).Delete(&GroupProfile{}).Error
	}); err != nil {
		return refs, err
	}
	return refs, applyCommittedGroupOptions()
}
