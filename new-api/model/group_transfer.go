package model

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

var ErrGroupPreviewStale = common.NewMessage("Group transfer has changed. Preview it again before submitting.")

type GroupTransferRoute struct {
	Group  string   `json:"group"`
	Ratio  float64  `json:"ratio"`
	Models []string `json:"models"`
}

type GroupTransferAccess struct {
	Routes             []GroupTransferRoute `json:"routes"`
	SubscriptionGroups []string             `json:"subscription_groups"`
}

type GroupTransferKey struct {
	ID     int      `json:"id"`
	Name   string   `json:"name"`
	Before []string `json:"before"`
	After  []string `json:"after"`
}

type GroupTransferMember struct {
	ID       int                 `json:"id"`
	Username string              `json:"username"`
	From     string              `json:"from"`
	Before   GroupTransferAccess `json:"before"`
	After    GroupTransferAccess `json:"after"`
	Keys     []GroupTransferKey  `json:"keys"`
	KeyCount int                 `json:"key_count"`
}

type GroupTransferPreview struct {
	Members []GroupTransferMember `json:"members"`
	Target  string                `json:"target"`
	Version string                `json:"version"`
}

func (cfg GroupConfiguration) transferAccess(user User, group string, subscriptions, grants []string, models map[string][]string) (GroupTransferAccess, map[string]bool, map[string]bool) {
	baseline := make(map[string]bool)
	for group := range ResolveGroupRules(cfg.Public, cfg.Rules[group], group) {
		baseline[group] = true
	}
	active := make([]string, 0, len(subscriptions))
	for _, g := range subscriptions {
		if _, ok := cfg.Ratios[g]; ok && !slices.Contains(active, g) {
			active = append(active, g)
			baseline[g] = true
		}
	}
	for g := range baseline {
		if _, ok := cfg.Ratios[g]; !ok && g != "auto" {
			delete(baseline, g)
		}
	}
	slices.Sort(active)
	explicit := maps.Clone(baseline)
	if user.Role == common.RoleRootUser {
		for g := range cfg.Ratios {
			explicit[g] = true
		}
	} else if user.Role == common.RoleAdminUser {
		for _, g := range grants {
			if _, ok := cfg.Ratios[g]; ok {
				explicit[g] = true
			}
		}
	}
	access := GroupTransferAccess{Routes: []GroupTransferRoute{}, SubscriptionGroups: active}
	for _, g := range slices.Sorted(maps.Keys(explicit)) {
		if g == "auto" {
			continue
		}
		ratio := cfg.Ratios[g]
		if override, ok := cfg.Overrides[group][g]; ok {
			ratio = override
		}
		access.Routes = append(access.Routes, GroupTransferRoute{Group: g, Ratio: ratio, Models: models[g]})
	}
	return access, baseline, explicit
}

func (cfg GroupConfiguration) transferTokenRoutes(token Token, group string, baseline, explicit map[string]bool) []string {
	result := []string{}
	switch token.Group {
	case "":
		return append(result, group)
	case "auto":
		if !baseline["auto"] {
			return result
		}
		groups, allowed, limit := cfg.Auto, baseline, len(cfg.Auto)
		if token.AutoGroups != "" {
			groups, _ = token.GetAutoGroups()
			allowed, limit = explicit, cfg.MaxAuto
		}
		for _, candidate := range groups {
			if candidate != "auto" && allowed[candidate] && !slices.Contains(result, candidate) {
				result = append(result, candidate)
				if len(result) == limit {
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

// TransferGroup runs preview and commit through the same snapshot checks. The
// binding lock serializes edits to group rules and references. Member rows are
// locked in order, including when the actor's privileges are revalidated.
func TransferGroup(actorID int, ids []int, target, version string) (GroupTransferPreview, error) {
	preview := GroupTransferPreview{Target: target}
	if len(ids) == 0 || len(ids) > 100 {
		return preview, common.NewMessage("Select between 1 and 100 users")
	}
	ids = slices.Clone(ids)
	slices.Sort(ids)
	if ids[0] <= 0 || len(slices.Compact(slices.Clone(ids))) != len(ids) {
		return preview, common.NewMessage("Invalid parameters")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockGroupBindings(tx); err != nil {
			return err
		}
		var actor User
		if err := lockForUpdate(tx).Select("id", "role", "status", "auth_version").First(&actor, actorID).Error; err != nil {
			return err
		}
		if actor.Role < common.RoleAdminUser || actor.Status != common.UserStatusEnabled {
			return ErrGroupOperator
		}
		cfg, err := ReadGroupConfiguration(tx)
		if err != nil {
			return err
		}
		if err := IsNewGroupAvailable(tx, target, cfg); err != nil {
			return err
		}
		var users []User
		if err := lockForUpdate(tx).Select("id", "username", "role", "status", "group", "auth_version").Where("id IN ?", ids).Order("id").Find(&users).Error; err != nil {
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
		var subs []UserSubscription
		if err := lockForUpdate(tx).Select("id", "user_id", "upgrade_group", "end_time").
			Where("user_id IN ? AND status = ? AND end_time > ? AND upgrade_group <> ?", ids, "active", common.GetTimestamp(), "").Order("id").Find(&subs).Error; err != nil {
			return err
		}
		var grants []GroupGrant
		if err := tx.Where("user_id IN ?", ids).Order("user_id, group_id").Find(&grants).Error; err != nil {
			return err
		}
		var keys []Token
		if err := lockForUpdate(tx).Select("id", "user_id", "name", "status", "group", "auto_groups", "model_limits_enabled", "model_limits").
			Where("user_id IN ?", ids).Order("id").Find(&keys).Error; err != nil {
			return err
		}
		var abilities []Ability
		if err := lockForUpdate(tx).Select("group", "model", "channel_id").Where("enabled = ?", true).Find(&abilities).Error; err != nil {
			return err
		}
		models := make(map[string][]string)
		for _, ability := range abilities {
			models[ability.Group] = append(models[ability.Group], ability.Model)
		}
		for group, names := range models {
			slices.Sort(names)
			models[group] = slices.Compact(names)
		}
		preview.Members = make([]GroupTransferMember, 0, len(users))
		for _, user := range users {
			var subGroups, grantGroups []string
			for _, sub := range subs {
				if sub.UserId == user.Id {
					subGroups = append(subGroups, strings.TrimSpace(sub.UpgradeGroup))
				}
			}
			for _, grant := range grants {
				if grant.UserID == user.Id {
					grantGroups = append(grantGroups, grant.GroupID)
				}
			}
			before, beforeBase, beforeExplicit := cfg.transferAccess(user, user.Group, subGroups, grantGroups, models)
			after, afterBase, afterExplicit := cfg.transferAccess(user, target, subGroups, grantGroups, models)
			row := GroupTransferMember{ID: user.Id, Username: user.Username, From: user.Group, Before: before, After: after, Keys: []GroupTransferKey{}}
			for _, key := range keys {
				if key.UserId != user.Id {
					continue
				}
				row.KeyCount++
				from := cfg.transferTokenRoutes(key, user.Group, beforeBase, beforeExplicit)
				to := cfg.transferTokenRoutes(key, target, afterBase, afterExplicit)
				if !slices.Equal(from, to) {
					row.Keys = append(row.Keys, GroupTransferKey{ID: key.Id, Name: key.Name, Before: from, After: to})
				}
			}
			preview.Members = append(preview.Members, row)
		}
		// Include inputs that may stay visually equivalent. The actor is bound
		// to the signature so a preview cannot be replayed by another admin.
		state, err := common.Marshal(struct {
			ActorID, Role int
			ActorVersion  int64
			Preview       GroupTransferPreview
			Users         []User
			Keys          []Token
			Subs          []UserSubscription
			Grants        []GroupGrant
			Config        GroupConfiguration
		}{actor.Id, actor.Role, actor.AuthVersion, preview, users, keys, subs, grants, cfg})
		if err != nil {
			return err
		}
		// Token.AutoGroups and User.AuthVersion are intentionally hidden in JSON;
		// bind their raw values separately so hidden edits invalidate previews.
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
			if user.Group == target {
				continue
			}
			if err := tx.Model(&user).Update("group", target).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil && version != "" {
		for _, member := range preview.Members {
			if member.From != target {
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
