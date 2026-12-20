package service

import (
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

func GetUserUsableGroups(userGroup string) map[string]string {
	rules, _ := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
	return model.ResolveGroupRules(setting.GetUserUsableGroupsCopy(), rules, userGroup)
}

// AccountUsableGroups adds only the concrete groups granted by this account's
// active subscriptions. A universal quota is not a grant to private groups.
func AccountUsableGroups(userId int, userGroup string) map[string]string {
	usable := GetUserUsableGroups(userGroup)
	if userId <= 0 {
		return usable
	}
	groups, err := model.ActiveSubscriptionGroups(userId)
	if err != nil {
		common.SysError(err.Error())
		return usable
	}
	for _, group := range groups {
		group = strings.TrimSpace(group)
		if group != "" && group != "auto" && ratio_setting.ContainsGroupRatio(group) {
			if _, exists := usable[group]; !exists {
				usable[group] = "User group"
			}
		}
	}
	return usable
}

// AccountGroupAccess keeps inherited Auto on the preexisting eligibility rules
// while allowing account-scoped access to explicitly selected concrete groups.
type AccountGroupAccess struct {
	Baseline map[string]string
	Explicit map[string]string
	Sources  map[string]string
}

func ResolveAccountGroupAccess(userID int, userGroup string, role int) AccountGroupAccess {
	if model.IsAccessControlV2Active() {
		if ent, err := ResolveUserEntitlement(userID, role, userGroup); err == nil && ent != nil {
			return AccountGroupAccess{
				Baseline: ent.BaselineDescriptions(),
				Explicit: ent.ExplicitDescriptions(),
				Sources:  ent.PrimarySources(),
			}
		}
	}
	return extendAccountGroupAccess(AccountUsableGroups(userID, userGroup), userID, userGroup, role)
}

func extendAccountGroupAccess(baseline map[string]string, userID int, userGroup string, role int) AccountGroupAccess {
	access := AccountGroupAccess{Baseline: baseline, Explicit: make(map[string]string), Sources: make(map[string]string)}
	public, rules := setting.GetUserUsableGroupsCopy(), GetUserUsableGroups(userGroup)
	for group, desc := range baseline {
		if group != "auto" && !IsUserSelectableGroup(baseline, group) {
			continue
		}
		access.Explicit[group] = desc
		_, hasRule := rules[group]
		_, isPublic := public[group]
		switch {
		case group == userGroup:
			access.Sources[group] = "membership"
		case !hasRule:
			access.Sources[group] = "subscription"
		case isPublic:
			access.Sources[group] = "public"
		default:
			access.Sources[group] = "rule"
		}
	}
	if userID <= 0 {
		return access
	}
	if role == common.RoleRootUser {
		for group := range ratio_setting.GetGroupRatioCopy() {
			access.addExplicit(group, "root")
		}
	} else if role == common.RoleAdminUser {
		groups, err := model.UserGroupGrants(userID)
		if err != nil {
			common.SysError(err.Error())
			return access
		}
		for _, group := range groups {
			access.addExplicit(group, "grant")
		}
	}
	return access
}

func (access AccountGroupAccess) addExplicit(group, source string) {
	if group == "" || group == "auto" || !ratio_setting.ContainsGroupRatio(group) {
		return
	}
	if _, exists := access.Explicit[group]; !exists {
		access.Explicit[group] = group
		access.Sources[group] = source
	}
}

func (access AccountGroupAccess) Allows(group string) bool {
	if group == "auto" {
		_, enabled := access.Baseline[group]
		return enabled
	}
	return IsUserSelectableGroup(access.Explicit, group)
}

func CanUseAccountGroup(userId int, userGroup, target string) bool {
	return ResolveAccountGroupAccess(userId, userGroup, common.RoleCommonUser).Allows(target)
}

func IsUserSelectableGroup(usable map[string]string, group string) bool {
	_, ok := usable[group]
	return ok && group != "" && group != "auto" && ratio_setting.ContainsGroupRatio(group)
}

// RealtimeGroupAllowed checks the concrete route of an already-open WebSocket.
// Realtime sessions cannot change their upstream group in place, including Auto
// sessions whose remaining authorized candidates may have changed.
func RealtimeGroupAllowed(userID, tokenID int, routeGroup string) bool {
	var owner model.User
	if err := model.DB.Select("id", "role", "status", "group").First(&owner, userID).Error; err != nil || owner.Status != common.UserStatusEnabled {
		return false
	}
	token, err := model.GetTokenByIds(tokenID, userID)
	if err != nil || token.Status != common.TokenStatusEnabled ||
		(token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp()) ||
		(!token.UnlimitedQuota && token.RemainQuota <= 0) {
		return false
	}
	if token.Group == "" {
		if model.IsAccessControlV2Active() {
			if ent, err := ResolveUserEntitlement(userID, owner.Role, owner.Group); err == nil && ent != nil {
				return ent.Explicit[routeGroup]
			}
			return false
		}
		return owner.Group == routeGroup
	}
	access := ResolveAccountGroupAccess(userID, owner.Group, owner.Role)
	if !access.Allows(token.Group) {
		return false
	}
	if token.Group != "auto" {
		return token.Group == routeGroup
	}
	if token.AutoGroups == "" {
		return slices.Contains(GetUserAutoGroup(access.Baseline), routeGroup)
	}
	groups, err := token.GetAutoGroups()
	return err == nil && slices.Contains(FilterUserTokenAutoGroups(access.Explicit, groups), routeGroup)
}

// GetUserAutoGroup 根据用户分组获取自动分组设置
func GetUserAutoGroup(usable map[string]string) []string {
	autoGroups := make([]string, 0)
	seen := make(map[string]struct{})
	for _, group := range setting.GetAutoGroups() {
		if !IsUserSelectableGroup(usable, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		autoGroups = append(autoGroups, group)
	}
	return autoGroups
}

// FilterUserTokenAutoGroups applies current permissions before the current
// per-token limit. It intentionally does not fall back to the global Auto list.
func FilterUserTokenAutoGroups(usable map[string]string, groups []string) []string {
	maxCount := setting.GetMaxTokenAutoGroups()
	filtered := make([]string, 0, min(len(groups), maxCount))
	seen := make(map[string]struct{})
	for _, group := range groups {
		if !IsUserSelectableGroup(usable, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		filtered = append(filtered, group)
		if len(filtered) == maxCount {
			break
		}
	}
	return filtered
}

const accountUsableGroupsContextKey = "service.account_usable_groups"

type accountUsableGroupsMemoKey struct {
	userId    int
	userGroup string
}

type accountUsableGroupsMemo struct {
	mu      sync.RWMutex
	entries map[accountUsableGroupsMemoKey]map[string]string
	access  map[accountUsableGroupsMemoKey]AccountGroupAccess
}

func getMemoizedAccountUsableGroups(c *gin.Context, userId int, userGroup string) map[string]string {
	if c == nil || userId <= 0 {
		return AccountUsableGroups(userId, userGroup)
	}
	key := accountUsableGroupsMemoKey{userId: userId, userGroup: userGroup}
	var memo *accountUsableGroupsMemo
	if raw, ok := c.Get(accountUsableGroupsContextKey); ok {
		if existing, ok := raw.(*accountUsableGroupsMemo); ok && existing != nil {
			memo = existing
		}
	}
	if memo == nil {
		memo = &accountUsableGroupsMemo{
			entries: make(map[accountUsableGroupsMemoKey]map[string]string),
		}
		c.Set(accountUsableGroupsContextKey, memo)
	}
	memo.mu.RLock()
	usable, ok := memo.entries[key]
	memo.mu.RUnlock()
	if ok {
		return usable
	}
	usable = AccountUsableGroups(userId, userGroup)
	memo.mu.Lock()
	if existing, exists := memo.entries[key]; exists {
		memo.mu.Unlock()
		return existing
	}
	memo.entries[key] = usable
	memo.mu.Unlock()
	return usable
}

// RequestGroupAccess uses the authenticated owner of the current request. The
// result is scoped to this HTTP request or WebSocket round, never to a node or
// to the lifetime of a socket.
func RequestGroupAccess(c *gin.Context, userGroup string) AccountGroupAccess {
	if model.IsAccessControlV2Active() {
		ent := ResolveRequestEntitlement(c, 0, 0, userGroup)
		if ent != nil {
			return AccountGroupAccess{
				Baseline: ent.BaselineDescriptions(),
				Explicit: ent.ExplicitDescriptions(),
				Sources:  ent.PrimarySources(),
			}
		}
	}
	userID := c.GetInt("id")
	baseline := getMemoizedAccountUsableGroups(c, userID, userGroup)
	if userID <= 0 {
		return extendAccountGroupAccess(baseline, 0, userGroup, 0)
	}
	raw, _ := c.Get(accountUsableGroupsContextKey)
	memo := raw.(*accountUsableGroupsMemo)
	key := accountUsableGroupsMemoKey{userId: userID, userGroup: userGroup}
	memo.mu.Lock()
	defer memo.mu.Unlock()
	if memo.access == nil {
		memo.access = make(map[accountUsableGroupsMemoKey]AccountGroupAccess)
	}
	if access, ok := memo.access[key]; ok {
		return access
	}
	access := extendAccountGroupAccess(baseline, userID, userGroup, c.GetInt("role"))
	memo.access[key] = access
	return access
}

// GetRequestAutoGroups resolves the ordered Auto groups for the current token.
// The absence of the context value means that the token inherits the complete
// global Auto list; a present (even empty) value is an explicit token snapshot.
func GetRequestAutoGroups(c *gin.Context, userGroup string) []string {
	if model.IsAccessControlV2Active() {
		ent := ResolveRequestEntitlement(c, 0, 0, userGroup)
		if ent == nil {
			return []string{}
		}
		if c == nil {
			return slices.Clone(ent.AutoOrder)
		}
		value, ok := common.GetContextKey(c, constant.ContextKeyTokenAutoGroups)
		if !ok {
			return slices.Clone(ent.AutoOrder)
		}
		groups, ok := value.([]string)
		if !ok {
			return []string{}
		}
		return FilterUserTokenAutoGroups(ent.ExplicitDescriptions(), groups)
	}
	if c == nil {
		return GetUserAutoGroup(AccountUsableGroups(0, userGroup))
	}
	usable := getMemoizedAccountUsableGroups(c, c.GetInt("id"), userGroup)
	value, ok := common.GetContextKey(c, constant.ContextKeyTokenAutoGroups)
	if !ok {
		return GetUserAutoGroup(usable)
	}
	groups, ok := value.([]string)
	if !ok {
		return []string{}
	}
	return FilterUserTokenAutoGroups(RequestGroupAccess(c, userGroup).Explicit, groups)
}

// GetGroupsEnabledModels 按 groups 顺序获取各分组启用的模型并去重
func GetGroupsEnabledModels(groups []string) []string {
	seen := make(map[string]struct{})
	models := make([]string, 0)
	for _, group := range groups {
		for _, modelName := range model.GetGroupEnabledModels(group) {
			if _, ok := seen[modelName]; !ok {
				seen[modelName] = struct{}{}
				models = append(models, modelName)
			}
		}
	}
	return models
}

// GetUserGroupRatio 获取用户使用某个分组的倍率
// userGroup 用户分组
// group 需要获取倍率的分组
func GetUserGroupRatio(userGroup, group string) float64 {
	ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
	if ok {
		return ratio
	}
	return ratio_setting.GetGroupRatio(group)
}
