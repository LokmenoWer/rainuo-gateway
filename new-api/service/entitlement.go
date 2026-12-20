package service

import (
	"cmp"
	"slices"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

type RouteEntitlement struct {
	RouteGroupID     string   `json:"route_group_id"`
	DisplayName      string   `json:"display_name"`
	Description      string   `json:"description,omitempty"`
	BaseRatio        float64  `json:"base_ratio"`
	EffectiveRatio   float64  `json:"effective_ratio"`
	Visibility       string   `json:"visibility"`
	Status           string   `json:"status"`
	AutoEnabled      bool     `json:"auto_enabled"`
	RateLimitMax     int      `json:"rate_limit_max"`
	RateLimitSuccess int      `json:"rate_limit_success"`
	SortOrder        int      `json:"sort_order"`
	Sources          []string `json:"sources"`
	PrimarySource    string   `json:"primary_source"`
	GrantExpiresAt   int64    `json:"grant_expires_at,omitempty"`
	CoveredBySubIDs  []int    `json:"covered_by_sub_ids,omitempty"`
}

type ResolvedEntitlement struct {
	UserID              int                         `json:"user_id"`
	UserRole            int                         `json:"user_role"`
	UserGroupID         string                      `json:"user_group_id"`
	UserGroupName       string                      `json:"user_group_name"`
	RoutePolicy         string                      `json:"route_policy"`
	DefaultRouteGroupID string                      `json:"default_route_group_id"`
	TopupRatio          float64                     `json:"topup_ratio"`
	AllowAutoRoute      bool                        `json:"allow_auto_route"`
	Routes              map[string]RouteEntitlement `json:"routes"`
	OrderedRoutes       []RouteEntitlement          `json:"ordered_routes"`
	AutoOrder           []string                    `json:"auto_order"`
	Baseline            map[string]bool             `json:"-"`
	Explicit            map[string]bool             `json:"-"`
	ActiveSubscriptions []model.UserSubscription    `json:"active_subscriptions"`
}

type cachedEntitlementEntry struct {
	userID    int
	userRole  int
	userGroup string
	value     *ResolvedEntitlement
}

func (e *ResolvedEntitlement) Allows(group string) bool {
	if e == nil {
		return false
	}
	group = strings.TrimSpace(group)
	if group == "" {
		return false
	}
	if group == "auto" {
		return e.AllowAutoRoute
	}
	return e.Explicit[group]
}

func (e *ResolvedEntitlement) EffectiveRatio(routeGroupID string) (float64, bool) {
	if e != nil {
		if entry, ok := e.Routes[routeGroupID]; ok {
			return entry.EffectiveRatio, true
		}
	}
	return EffectiveGroupRatio(func() string {
		if e == nil {
			return ""
		}
		return e.UserGroupID
	}(), routeGroupID)
}

func autoGroupDisplayName() string {
	if desc := strings.TrimSpace(setting.GetUserUsableGroupsCopy()["auto"]); desc != "" {
		return desc
	}
	return "Auto"
}

func (e *ResolvedEntitlement) BaselineDescriptions() map[string]string {
	out := make(map[string]string)
	if e == nil {
		return out
	}
	for id, allowed := range e.Baseline {
		if !allowed {
			continue
		}
		if id == "auto" {
			out["auto"] = autoGroupDisplayName()
			continue
		}
		if route, ok := e.Routes[id]; ok {
			out[id] = route.DisplayName
		}
	}
	if e.AllowAutoRoute {
		out["auto"] = autoGroupDisplayName()
	}
	return out
}

func (e *ResolvedEntitlement) ExplicitDescriptions() map[string]string {
	out := make(map[string]string)
	if e == nil {
		return out
	}
	for id, allowed := range e.Explicit {
		if !allowed {
			continue
		}
		if id == "auto" {
			out["auto"] = autoGroupDisplayName()
			continue
		}
		if route, ok := e.Routes[id]; ok {
			out[id] = route.DisplayName
		}
	}
	if e.AllowAutoRoute {
		out["auto"] = autoGroupDisplayName()
	}
	return out
}

func (e *ResolvedEntitlement) PrimarySources() map[string]string {
	out := make(map[string]string)
	if e == nil {
		return out
	}
	for id, route := range e.Routes {
		out[id] = route.PrimarySource
	}
	if e.AllowAutoRoute {
		out["auto"] = "auto"
	}
	return out
}

func addRouteSource(routes map[string]RouteEntitlement, rg model.RouteGroup, effectiveRatio float64, source string, grantExpiresAt int64) {
	entry, ok := routes[rg.ID]
	if !ok {
		entry = RouteEntitlement{
			RouteGroupID:     rg.ID,
			DisplayName:      cmp.Or(rg.DisplayName, rg.ID),
			Description:      rg.Description,
			BaseRatio:        rg.BaseRatio,
			EffectiveRatio:   effectiveRatio,
			Visibility:       rg.Visibility,
			Status:           rg.Status,
			AutoEnabled:      rg.AutoEnabled,
			RateLimitMax:     rg.RateLimitMax,
			RateLimitSuccess: rg.RateLimitSuccess,
			SortOrder:        rg.SortOrder,
			PrimarySource:    source,
		}
	}
	if !slices.Contains(entry.Sources, source) {
		entry.Sources = append(entry.Sources, source)
	}
	if grantExpiresAt > 0 && (entry.GrantExpiresAt == 0 || grantExpiresAt > entry.GrantExpiresAt) {
		entry.GrantExpiresAt = grantExpiresAt
	}
	routes[rg.ID] = entry
}

func resolveEffectiveRatioWithUG(ug model.UserGroup, hasUG bool, rg model.RouteGroup) float64 {
	if hasUG {
		if ov, ok := ug.GetRouteRatioOverrides()[rg.ID]; ok {
			return ov
		}
	}
	return rg.BaseRatio
}

// EffectiveGroupRatio returns the effective multiplier for (userGroupID, routeGroupID),
// preserving explicit 0.0 ratios in both v2 and legacy modes.
func EffectiveGroupRatio(userGroupID, routeGroupID string) (float64, bool) {
	routeGroupID = strings.TrimSpace(routeGroupID)
	if routeGroupID == "" {
		return 1, false
	}
	if model.IsAccessControlV2Active() {
		snap := model.GetAccessControlSnapshot()
		if snap != nil && snap.Loaded {
			ug, hasUG := snap.UserGroups[userGroupID]
			if !hasUG {
				ug, hasUG = snap.UserGroups["default"]
			}
			if rg, ok := snap.RouteGroups[routeGroupID]; ok {
				return resolveEffectiveRatioWithUG(ug, hasUG, rg), true
			}
			if hasUG {
				if ov, ok := ug.GetRouteRatioOverrides()[routeGroupID]; ok {
					return ov, true
				}
			}
		}
	}
	if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroupID, routeGroupID); ok {
		return ratio, true
	}
	if ratio_setting.ContainsGroupRatio(routeGroupID) {
		return ratio_setting.GetGroupRatio(routeGroupID), true
	}
	return 1, false
}

// ResolveUserEntitlement computes a user's complete effective permissions
// across UserGroup membership, direct grants, and active subscriptions.
func ResolveUserEntitlement(userID, userRole int, userGroupID string) (*ResolvedEntitlement, error) {
	userGroupID = strings.TrimSpace(userGroupID)
	if !model.IsAccessControlV2Active() {
		return resolveLegacyEntitlement(userID, userRole, userGroupID)
	}
	snap := model.GetAccessControlSnapshot()
	ug, hasUG := snap.UserGroups[userGroupID]
	if !hasUG {
		if defUG, ok := snap.UserGroups["default"]; ok {
			ug = defUG
			hasUG = true
		}
	}
	if !hasUG {
		ug = model.UserGroup{
			ID:                  cmp.Or(userGroupID, "default"),
			DisplayName:         cmp.Or(userGroupID, "Default"),
			DefaultRouteGroupID: "default",
			RoutePolicy:         model.UserGroupPolicyPublicPlusExtra,
			TopupRatio:          1,
			AllowAutoRoute:      true,
			Status:              model.GroupStatusActive,
		}
	}
	ug.Normalize()

	ent := &ResolvedEntitlement{
		UserID:              userID,
		UserRole:            userRole,
		UserGroupID:         ug.ID,
		UserGroupName:       cmp.Or(ug.DisplayName, ug.ID),
		RoutePolicy:         ug.RoutePolicy,
		DefaultRouteGroupID: ug.DefaultRouteGroupID,
		TopupRatio:          ug.TopupRatio,
		AllowAutoRoute:      ug.AllowAutoRoute || setting.GetAutoEnabledForAll() || userRole == common.RoleRootUser,
		Routes:              make(map[string]RouteEntitlement),
		Baseline:            make(map[string]bool),
		Explicit:            make(map[string]bool),
	}

	if defRG, ok := snap.RouteGroups[ug.DefaultRouteGroupID]; ok && defRG.IsActive() {
		ent.Baseline[defRG.ID] = true
		ent.Explicit[defRG.ID] = true
		addRouteSource(ent.Routes, defRG, resolveEffectiveRatioWithUG(ug, true, defRG), "default", 0)
	}

	if ug.RoutePolicy != model.UserGroupPolicyWhitelistOnly {
		for _, rg := range snap.RouteGroups {
			if rg.IsActive() && rg.Visibility == model.RouteGroupVisibilityPublic {
				ent.Baseline[rg.ID] = true
				ent.Explicit[rg.ID] = true
				addRouteSource(ent.Routes, rg, resolveEffectiveRatioWithUG(ug, true, rg), "public", 0)
			}
		}
	}

	for _, allowedID := range ug.GetAllowedRouteGroups() {
		if rg, ok := snap.RouteGroups[allowedID]; ok && rg.IsActive() {
			ent.Baseline[rg.ID] = true
			ent.Explicit[rg.ID] = true
			addRouteSource(ent.Routes, rg, resolveEffectiveRatioWithUG(ug, true, rg), "user_group", 0)
		}
	}

	if userID > 0 {
		if grants, err := model.ListActiveUserRouteGrants(userID); err == nil {
			for _, grant := range grants {
				if rg, ok := snap.RouteGroups[grant.RouteGroupID]; ok && rg.IsActive() {
					ent.Baseline[rg.ID] = true
					ent.Explicit[rg.ID] = true
					addRouteSource(ent.Routes, rg, resolveEffectiveRatioWithUG(ug, true, rg), "direct_grant", grant.ExpiresAt)
				}
			}
		}
		if subs, err := model.ListActiveUserSubscriptionsWithWindows(userID); err == nil {
			ent.ActiveSubscriptions = subs
			for _, sub := range subs {
				if model.NormalizeSubscriptionScopeType(sub.ScopeType) == model.SubscriptionScopeRouteGroups {
					for _, rgID := range sub.RouteGroups {
						if rg, ok := snap.RouteGroups[rgID]; ok && rg.IsActive() {
							ent.Baseline[rg.ID] = true
							ent.Explicit[rg.ID] = true
							addRouteSource(ent.Routes, rg, resolveEffectiveRatioWithUG(ug, true, rg), "subscription", 0)
						}
					}
				}
			}
			for id, entry := range ent.Routes {
				for _, sub := range subs {
					if model.SubscriptionMatchesScope(sub.ScopeType, sub.RouteGroups, nil, id, "") {
						entry.CoveredBySubIDs = append(entry.CoveredBySubIDs, sub.Id)
					}
				}
				ent.Routes[id] = entry
			}
		}
	}

	if userRole == common.RoleRootUser {
		for _, rg := range snap.RouteGroups {
			if rg.IsActive() {
				ent.Explicit[rg.ID] = true
				addRouteSource(ent.Routes, rg, resolveEffectiveRatioWithUG(ug, true, rg), "root", 0)
			}
		}
	}

	if ent.AllowAutoRoute {
		for _, rgID := range snap.AutoRouteGroupIDs {
			if ent.Baseline[rgID] {
				ent.AutoOrder = append(ent.AutoOrder, rgID)
			}
		}
	}

	ordered := make([]RouteEntitlement, 0, len(ent.Routes))
	for _, entry := range ent.Routes {
		ordered = append(ordered, entry)
	}
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].RouteGroupID == ent.DefaultRouteGroupID && ordered[j].RouteGroupID != ent.DefaultRouteGroupID {
			return true
		}
		if ordered[j].RouteGroupID == ent.DefaultRouteGroupID && ordered[i].RouteGroupID != ent.DefaultRouteGroupID {
			return false
		}
		if ordered[i].SortOrder != ordered[j].SortOrder {
			return ordered[i].SortOrder < ordered[j].SortOrder
		}
		return ordered[i].RouteGroupID < ordered[j].RouteGroupID
	})
	ent.OrderedRoutes = ordered

	return ent, nil
}

func resolveLegacyEntitlement(userID, userRole int, userGroupID string) (*ResolvedEntitlement, error) {
	access := ResolveAccountGroupAccess(userID, userGroupID, userRole)
	groupName := cmp.Or(userGroupID, "default")
	ent := &ResolvedEntitlement{
		UserID:              userID,
		UserRole:            userRole,
		UserGroupID:         groupName,
		UserGroupName:       groupName,
		RoutePolicy:         model.UserGroupPolicyPublicPlusExtra,
		DefaultRouteGroupID: groupName,
		TopupRatio:          1,
		AllowAutoRoute:      access.Allows("auto"),
		Routes:              make(map[string]RouteEntitlement),
		Baseline:            make(map[string]bool),
		Explicit:            make(map[string]bool),
	}
	for g := range access.Baseline {
		if g == "auto" {
			continue
		}
		ent.Baseline[g] = true
	}
	for g, desc := range access.Explicit {
		if g == "auto" {
			continue
		}
		ent.Explicit[g] = true
		ratio := ratio_setting.GetGroupRatio(g)
		if ov, ok := ratio_setting.GetGroupGroupRatio(userGroupID, g); ok {
			ratio = ov
		}
		src := access.Sources[g]
		if src == "" {
			src = "public"
		}
		ent.Routes[g] = RouteEntitlement{
			RouteGroupID:   g,
			DisplayName:    cmp.Or(desc, g),
			BaseRatio:      ratio_setting.GetGroupRatio(g),
			EffectiveRatio: ratio,
			Visibility:     model.RouteGroupVisibilityPublic,
			Status:         model.GroupStatusActive,
			Sources:        []string{src},
			PrimarySource:  src,
		}
	}
	if ent.AllowAutoRoute {
		for _, g := range setting.GetAutoGroups() {
			if ent.Baseline[g] {
				ent.AutoOrder = append(ent.AutoOrder, g)
			}
		}
	}
	if userID > 0 {
		if subs, err := model.ListActiveUserSubscriptionsWithWindows(userID); err == nil {
			ent.ActiveSubscriptions = subs
		}
	}
	ordered := make([]RouteEntitlement, 0, len(ent.Routes))
	for _, entry := range ent.Routes {
		ordered = append(ordered, entry)
	}
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].RouteGroupID == ent.DefaultRouteGroupID && ordered[j].RouteGroupID != ent.DefaultRouteGroupID {
			return true
		}
		if ordered[j].RouteGroupID == ent.DefaultRouteGroupID && ordered[i].RouteGroupID != ent.DefaultRouteGroupID {
			return false
		}
		return ordered[i].RouteGroupID < ordered[j].RouteGroupID
	})
	ent.OrderedRoutes = ordered
	return ent, nil
}

// ResolveRequestEntitlement memoizes ResolveUserEntitlement per Gin request context.
func ResolveRequestEntitlement(c *gin.Context, userID, userRole int, userGroupID string) *ResolvedEntitlement {
	if c != nil {
		if userID == 0 {
			userID = c.GetInt("id")
		}
		if userRole == 0 {
			userRole = c.GetInt("role")
		}
		if userGroupID == "" {
			userGroupID = common.GetContextKeyString(c, constant.ContextKeyUserGroup)
		}
		if cached, ok := common.GetContextKeyType[*cachedEntitlementEntry](c, constant.ContextKeyEntitlement); ok && cached != nil {
			if cached.userID == userID && cached.userRole == userRole && cached.userGroup == userGroupID && cached.value != nil {
				return cached.value
			}
		}
	}
	ent, err := ResolveUserEntitlement(userID, userRole, userGroupID)
	if err != nil || ent == nil {
		ent, _ = resolveLegacyEntitlement(userID, userRole, userGroupID)
	}
	if c != nil && ent != nil {
		common.SetContextKey(c, constant.ContextKeyEntitlement, &cachedEntitlementEntry{
			userID:    userID,
			userRole:  userRole,
			userGroup: userGroupID,
			value:     ent,
		})
	}
	return ent
}

func subscriptionHasRemainingQuota(sub model.UserSubscription) bool {
	if sub.AmountTotal > 0 && sub.AmountUsed >= sub.AmountTotal {
		return false
	}
	for _, w := range sub.Windows {
		if w.QuotaLimit > 0 && w.QuotaUsed >= w.QuotaLimit {
			return false
		}
	}
	return true
}

// ResolveSmartRouteCandidates selects ordered concrete route group candidates
// for Smart Default tokens (token.Group == ""). Active subscriptions with remaining
// quota covering the target model take priority (DefaultRouteGroup first when covered),
// followed by DefaultRouteGroup and eligible Auto pools.
func ResolveSmartRouteCandidates(c *gin.Context, modelName, userGroupID string) []string {
	ent := ResolveRequestEntitlement(c, 0, 0, userGroupID)
	if ent == nil {
		return nil
	}

	candidates := make([]string, 0, 4)
	addCandidate := func(rgID string) {
		rgID = strings.TrimSpace(rgID)
		if rgID == "" || rgID == "auto" {
			return
		}
		if !ent.Explicit[rgID] {
			return
		}
		if !slices.Contains(candidates, rgID) {
			candidates = append(candidates, rgID)
		}
	}

	// Sort active matching subscriptions by specificity then tier/ratio.
	type subRouteCandidate struct {
		routeGroup  string
		specificity int
		tierLevel   int
		ratio       float64
		subID       int
	}
	var subRoutes []subRouteCandidate
	defaultHasSub := false

	for _, sub := range ent.ActiveSubscriptions {
		if !subscriptionHasRemainingQuota(sub) {
			continue
		}
		scope := model.NormalizeSubscriptionScopeType(sub.ScopeType)
		if scope == model.SubscriptionScopeAll {
			if ent.DefaultRouteGroupID != "" && model.SubscriptionMatchesScope(scope, sub.RouteGroups, sub.AllowedModels, ent.DefaultRouteGroupID, modelName) {
				defaultHasSub = true
			}
			continue
		}
		specificity := 1
		if len(sub.AllowedModels) > 0 {
			specificity = 2
		}
		for _, rgID := range sub.RouteGroups {
			if !ent.Explicit[rgID] {
				continue
			}
			if !model.SubscriptionMatchesScope(scope, sub.RouteGroups, sub.AllowedModels, rgID, modelName) {
				continue
			}
			if rgID == ent.DefaultRouteGroupID {
				defaultHasSub = true
			}
			ratio := 1.0
			if r, ok := ent.Routes[rgID]; ok {
				ratio = r.EffectiveRatio
			}
			if sub.BillingRatioOverride != nil {
				ratio = *sub.BillingRatioOverride
			}
			subRoutes = append(subRoutes, subRouteCandidate{
				routeGroup:  rgID,
				specificity: specificity,
				tierLevel:   sub.TierLevel,
				ratio:       ratio,
				subID:       sub.Id,
			})
		}
	}

	if defaultHasSub && ent.DefaultRouteGroupID != "" {
		addCandidate(ent.DefaultRouteGroupID)
	}
	sort.SliceStable(subRoutes, func(i, j int) bool {
		if subRoutes[i].specificity != subRoutes[j].specificity {
			return subRoutes[i].specificity > subRoutes[j].specificity
		}
		if subRoutes[i].tierLevel != subRoutes[j].tierLevel {
			return subRoutes[i].tierLevel > subRoutes[j].tierLevel
		}
		if subRoutes[i].ratio != subRoutes[j].ratio {
			return subRoutes[i].ratio < subRoutes[j].ratio
		}
		return subRoutes[i].subID < subRoutes[j].subID
	})
	for _, sr := range subRoutes {
		addCandidate(sr.routeGroup)
	}

	if ent.DefaultRouteGroupID != "" {
		addCandidate(ent.DefaultRouteGroupID)
	}
	for _, group := range ent.AutoOrder {
		addCandidate(group)
	}
	return candidates
}
