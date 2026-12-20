package model

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	accessSubscriptionV2MigratedKey            = "AccessSubscriptionV2Migrated"
	accessSubscriptionV2LegacyScopeRepairV1Key = "AccessSubscriptionV2LegacyScopeRepairV1"
)

// MigrateAccessAndSubscriptionV2 ensures the v2 group & subscription tables exist
// and performs a one-time idempotent migration from legacy options and v1 tables.
func MigrateAccessAndSubscriptionV2(db *gorm.DB) error {
	if db == nil {
		return nil
	}
	if err := db.AutoMigrate(
		&AccessControlMeta{},
		&RouteGroup{},
		&UserGroup{},
		&UserRouteGrant{},
		&UserSubscriptionWindow{},
	); err != nil {
		return err
	}
	if err := seedAccessControlLock(db); err != nil {
		return err
	}

	var sentinel Option
	err := db.Where(db.Statement.Quote("key")+" = ?", accessSubscriptionV2MigratedKey).Limit(1).Find(&sentinel).Error
	if err != nil {
		return err
	}
	if sentinel.Value != "1" {
		if err := db.Transaction(func(tx *gorm.DB) error {
			// Serialize the initial backfill even before the sentinel row exists.
			if err := LockAccessControl(tx); err != nil {
				return err
			}
			var check Option
			if err := lockForUpdate(tx).Where(tx.Statement.Quote("key")+" = ?", accessSubscriptionV2MigratedKey).Limit(1).Find(&check).Error; err != nil {
				return err
			}
			if check.Value == "1" {
				return nil
			}
			if err := backfillRouteAndUserGroupsTx(tx); err != nil {
				return err
			}
			if err := backfillSubscriptionsV2Tx(tx); err != nil {
				return err
			}
			return tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "key"}},
				DoUpdates: clause.AssignmentColumns([]string{"value"}),
			}).Create(&Option{
				Key:   accessSubscriptionV2MigratedKey,
				Value: "1",
			}).Error
		}); err != nil {
			return err
		}
	}

	if err := repairLegacySubscriptionScopesV1(db); err != nil {
		return err
	}
	return RefreshAccessControlCache()
}

func legacySubscriptionScope(upgradeGroup string) (string, []string) {
	group := strings.TrimSpace(upgradeGroup)
	if group == "" {
		return SubscriptionScopeAll, []string{}
	}
	return SubscriptionScopeRouteGroups, []string{group}
}

func legacySubscriptionExhaustedPolicy(allowWalletOverflow bool) string {
	if !allowWalletOverflow {
		return SubscriptionExhaustedFallbackSubscriptionOnly
	}
	return SubscriptionExhaustedFallbackNextOrWallet
}

func repairLegacySubscriptionScopesV1(db *gorm.DB) error {
	var sentinel Option
	if err := db.Where(db.Statement.Quote("key")+" = ?", accessSubscriptionV2LegacyScopeRepairV1Key).Limit(1).Find(&sentinel).Error; err != nil {
		return err
	}
	if sentinel.Value == "1" {
		return nil
	}

	var planIDs, subscriptionIDs, userIDs []int
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		var check Option
		if err := lockForUpdate(tx).Where(tx.Statement.Quote("key")+" = ?", accessSubscriptionV2LegacyScopeRepairV1Key).Limit(1).Find(&check).Error; err != nil {
			return err
		}
		if check.Value == "1" {
			return nil
		}

		var plans []SubscriptionPlan
		if err := tx.Where("scope_type = ?", SubscriptionScopeAll).Find(&plans).Error; err != nil {
			return err
		}
		for i := range plans {
			group := strings.TrimSpace(plans[i].UpgradeGroup)
			if group == "" {
				continue
			}
			encoded, err := common.Marshal([]string{group})
			if err != nil {
				return err
			}
			if err := tx.Model(&SubscriptionPlan{}).Where("id = ?", plans[i].Id).Updates(map[string]any{
				"scope_type":        SubscriptionScopeRouteGroups,
				"route_groups_json": string(encoded),
				"exhausted_policy":  legacySubscriptionExhaustedPolicy(plans[i].AllowWalletOverflow == nil || *plans[i].AllowWalletOverflow),
			}).Error; err != nil {
				return err
			}
			planIDs = append(planIDs, plans[i].Id)
		}

		var subscriptions []UserSubscription
		if err := tx.Where("scope_type = ?", SubscriptionScopeAll).Find(&subscriptions).Error; err != nil {
			return err
		}
		seenUsers := make(map[int]struct{})
		for i := range subscriptions {
			group := strings.TrimSpace(subscriptions[i].UpgradeGroup)
			if group == "" {
				continue
			}
			encoded, err := common.Marshal([]string{group})
			if err != nil {
				return err
			}
			if err := tx.Model(&UserSubscription{}).Where("id = ?", subscriptions[i].Id).Updates(map[string]any{
				"scope_type":        SubscriptionScopeRouteGroups,
				"route_groups_json": string(encoded),
				"exhausted_policy":  legacySubscriptionExhaustedPolicy(subscriptions[i].AllowWalletOverflow),
			}).Error; err != nil {
				return err
			}
			subscriptionIDs = append(subscriptionIDs, subscriptions[i].Id)
			if _, exists := seenUsers[subscriptions[i].UserId]; !exists {
				seenUsers[subscriptions[i].UserId] = struct{}{}
				userIDs = append(userIDs, subscriptions[i].UserId)
			}
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "key"}},
			DoUpdates: clause.AssignmentColumns([]string{"value"}),
		}).Create(&Option{Key: accessSubscriptionV2LegacyScopeRepairV1Key, Value: "1"}).Error
	})
	if err != nil {
		return err
	}
	if len(planIDs) == 0 && len(subscriptionIDs) == 0 {
		return nil
	}
	for _, planID := range planIDs {
		InvalidateSubscriptionPlanCache(planID)
	}
	for _, userID := range userIDs {
		InvalidateActiveSubscriptionGroupsCache(userID)
	}
	BumpSyncTopic(SyncTopicAccessControl)
	common.SysLog(fmt.Sprintf("repaired legacy subscription scopes: plan_ids=%v subscription_ids=%v user_ids=%v", planIDs, subscriptionIDs, userIDs))
	return nil
}

func backfillRouteAndUserGroupsTx(tx *gorm.DB) error {
	cfg, err := ReadGroupConfiguration(tx)
	if err != nil {
		return err
	}

	rateLimitJSON := setting.ModelRequestRateLimitGroup2JSONString()
	var rateOpt Option
	if err := tx.Where(tx.Statement.Quote("key")+" = ?", "ModelRequestRateLimitGroup").Limit(1).Find(&rateOpt).Error; err != nil {
		return err
	}
	if strings.TrimSpace(rateOpt.Value) != "" {
		rateLimitJSON = rateOpt.Value
	}
	rateLimits := make(map[string][2]int)
	_ = common.UnmarshalJsonStr(rateLimitJSON, &rateLimits)

	profileMap := make(map[string]GroupProfile)
	if tx.Migrator().HasTable(&GroupProfile{}) {
		var profiles []GroupProfile
		if err := tx.Where("id <> ?", "").Find(&profiles).Error; err != nil {
			return err
		}
		for _, p := range profiles {
			profileMap[p.ID] = p
		}
	}

	routeIDs := make([]string, 0, len(cfg.Ratios)+len(profileMap)+1)
	routeSet := make(map[string]struct{})
	addRouteID := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" || id == "auto" {
			return
		}
		if _, ok := routeSet[id]; !ok {
			routeSet[id] = struct{}{}
			routeIDs = append(routeIDs, id)
		}
	}
	addRouteID("default")
	for id := range cfg.Ratios {
		addRouteID(id)
	}
	for id := range profileMap {
		addRouteID(id)
	}
	slices.Sort(routeIDs)

	autoIndex := make(map[string]int, len(cfg.Auto))
	for i, id := range cfg.Auto {
		if _, exists := autoIndex[id]; !exists {
			autoIndex[id] = i + 1
		}
	}

	now := dbTimestamp(tx)
	for idx, id := range routeIDs {
		ratio, hasRatio := cfg.Ratios[id]
		if !hasRatio || ratio < 0 {
			ratio = 1
		}
		profile := profileMap[id]
		visibility := RouteGroupVisibilityPrivate
		desc := ""
		if pubDesc, isPub := cfg.Public[id]; isPub {
			visibility = RouteGroupVisibilityPublic
			desc = pubDesc
		}
		status := GroupStatusActive
		if profile.Archived && id != "default" {
			status = GroupStatusArchived
		}
		prio, autoEnabled := autoIndex[id]
		if status == GroupStatusArchived {
			autoEnabled = false
		}
		rl := rateLimits[id]
		rg := RouteGroup{
			ID:               id,
			DisplayName:      strings.TrimSpace(profile.DisplayName),
			Description:      strings.TrimSpace(desc),
			BaseRatio:        ratio,
			Visibility:       visibility,
			AutoEnabled:      autoEnabled,
			AutoPriority:     prio,
			RateLimitMax:     rl[0],
			RateLimitSuccess: rl[1],
			Status:           status,
			SortOrder:        idx * 10,
			CreatedAt:        now,
			UpdatedAt:        now,
		}
		rg.Normalize()
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rg).Error; err != nil {
			return err
		}
	}

	userGroupSet := make(map[string]struct{})
	userGroupIDs := make([]string, 0, len(routeIDs)+8)
	addUserGroupID := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" || id == "auto" {
			return
		}
		if _, ok := userGroupSet[id]; !ok {
			userGroupSet[id] = struct{}{}
			userGroupIDs = append(userGroupIDs, id)
		}
	}
	addUserGroupID("default")
	for _, id := range routeIDs {
		addUserGroupID(id)
	}
	for id := range cfg.Topup {
		addUserGroupID(id)
	}
	for id := range cfg.Overrides {
		addUserGroupID(id)
	}
	for id := range cfg.Rules {
		addUserGroupID(id)
	}
	var distinctUserGroups []string
	if err := tx.Model(&User{}).Distinct().Pluck(tx.Statement.Quote("group"), &distinctUserGroups).Error; err != nil {
		return err
	}
	for _, id := range distinctUserGroups {
		addUserGroupID(id)
	}
	slices.Sort(userGroupIDs)

	_, autoForAll := cfg.Public["auto"]
	for idx, id := range userGroupIDs {
		profile := profileMap[id]
		defaultRoute := "default"
		if _, ok := routeSet[id]; ok {
			defaultRoute = id
		}
		rules := cfg.Rules[id]
		hasDeny := false
		for key := range rules {
			if strings.HasPrefix(key, "-:") && key != "-:auto" {
				hasDeny = true
				break
			}
		}

		policy := UserGroupPolicyPublicPlusExtra
		allowed := make([]string, 0)
		resolved := ResolveGroupRules(cfg.Public, rules, id)
		_, allowAuto := resolved["auto"]
		if !allowAuto {
			autoForAll = false
		}
		if hasDeny {
			policy = UserGroupPolicyWhitelistOnly
			for g := range resolved {
				if g == "auto" {
					continue
				}
				if _, ok := routeSet[g]; ok {
					allowed = append(allowed, g)
				}
			}
		} else {
			for key := range rules {
				gid := groupRuleID(key)
				if gid == "auto" {
					continue
				}
				if _, ok := routeSet[gid]; ok && !slices.Contains(allowed, gid) {
					allowed = append(allowed, gid)
				}
			}
			if _, ok := routeSet[id]; ok {
				if _, isPub := cfg.Public[id]; !isPub && !slices.Contains(allowed, id) {
					allowed = append(allowed, id)
				}
			}

		}
		slices.Sort(allowed)

		topupRatio := 1.0
		if tr, ok := cfg.Topup[id]; ok && tr >= 0 {
			topupRatio = tr
		}

		cleanOverrides := make(map[string]float64)
		for targetRG, val := range cfg.Overrides[id] {
			if val < 0 {
				continue
			}
			// Drop dirty placeholder keys (e.g. "edit_this") that do not map to any real route group.
			if _, ok := routeSet[targetRG]; ok {
				cleanOverrides[targetRG] = val
			}
		}

		status := GroupStatusActive
		if profile.Archived && id != "default" {
			status = GroupStatusArchived
		}

		ug := UserGroup{
			ID:                  id,
			DisplayName:         strings.TrimSpace(profile.DisplayName),
			DefaultRouteGroupID: defaultRoute,
			RoutePolicy:         policy,
			AllowAutoRoute:      allowAuto,
			TopupRatio:          topupRatio,
			Status:              status,
			SortOrder:           idx * 10,
			CreatedAt:           now,
			UpdatedAt:           now,
		}
		ug.SetAllowedRouteGroups(allowed)
		ug.SetRouteRatioOverrides(cleanOverrides)
		ug.Normalize()
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ug).Error; err != nil {
			return err
		}
	}

	if tx.Migrator().HasTable(&GroupGrant{}) {
		var legacyGrants []GroupGrant
		if err := tx.Find(&legacyGrants).Error; err != nil {
			return err
		}
		for _, g := range legacyGrants {
			if _, ok := routeSet[g.GroupID]; !ok {
				continue
			}
			entry := UserRouteGrant{
				UserID:       g.UserID,
				RouteGroupID: g.GroupID,
				ExpiresAt:    0,
				GrantedBy:    g.GrantedBy,
				CreatedAt:    g.CreatedAt,
			}
			if entry.CreatedAt == 0 {
				entry.CreatedAt = now
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry).Error; err != nil {
				return err
			}
		}
	}

	// The global setting overrides individual groups. Keep it off if a legacy
	// group explicitly excluded Auto so its migrated policy is still enforced.
	if err := tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value"}),
	}).Create(&Option{
		Key:   "AutoEnabledForAll",
		Value: common.Interface2String(autoForAll),
	}).Error; err != nil {
		return err
	}

	return nil
}

func legacyResetPeriodToWindowSpec(plan *SubscriptionPlan) (QuotaWindowSpec, bool) {
	if plan == nil || plan.TotalAmount <= 0 {
		return QuotaWindowSpec{}, false
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	switch period {
	case SubscriptionResetDaily:
		return QuotaWindowSpec{
			Key:        "daily",
			WindowType: SubscriptionWindowDaily,
			ResetMode:  SubscriptionWindowResetCalendar,
			QuotaLimit: plan.TotalAmount,
		}, true
	case SubscriptionResetWeekly:
		return QuotaWindowSpec{
			Key:        "weekly",
			WindowType: SubscriptionWindowWeekly,
			ResetMode:  SubscriptionWindowResetCalendar,
			QuotaLimit: plan.TotalAmount,
		}, true
	case SubscriptionResetMonthly:
		return QuotaWindowSpec{
			Key:        "monthly",
			WindowType: SubscriptionWindowMonthly,
			ResetMode:  SubscriptionWindowResetCalendar,
			QuotaLimit: plan.TotalAmount,
		}, true
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 {
			return QuotaWindowSpec{}, false
		}
		return QuotaWindowSpec{
			Key:             "custom",
			WindowType:      SubscriptionWindowCustom,
			ResetMode:       SubscriptionWindowResetFixedInterval,
			DurationSeconds: plan.QuotaResetCustomSeconds,
			QuotaLimit:      plan.TotalAmount,
		}, true
	default:
		return QuotaWindowSpec{}, false
	}
}

func backfillSubscriptionsV2Tx(tx *gorm.DB) error {
	var plans []SubscriptionPlan
	if err := tx.Find(&plans).Error; err != nil {
		return err
	}
	planByID := make(map[int]SubscriptionPlan, len(plans))
	migratedWindowSpecByPlan := make(map[int]QuotaWindowSpec)
	for i := range plans {
		p := &plans[i]
		p.ScopeType, p.RouteGroups = legacySubscriptionScope(p.UpgradeGroup)
		p.NormalizeDefaults()
		p.ExhaustedPolicy = legacySubscriptionExhaustedPolicy(p.AllowWalletOverflow == nil || *p.AllowWalletOverflow)
		p.HydrateV2Fields()
		if len(p.QuotaWindows) == 0 {
			if spec, ok := legacyResetPeriodToWindowSpec(p); ok {
				p.QuotaWindows = []QuotaWindowSpec{spec}
				p.TotalAmount = 0
				migratedWindowSpecByPlan[p.Id] = spec
			}
		}
		p.SerializeV2Fields()
		if err := tx.Model(&SubscriptionPlan{}).Where("id = ?", p.Id).Updates(map[string]any{
			"scope_type":          p.ScopeType,
			"route_groups_json":   p.RouteGroupsJSON,
			"allowed_models_json": p.AllowedModelsJSON,
			"quota_windows_json":  p.QuotaWindowsJSON,
			"renewal_mode":        p.RenewalMode,
			"exhausted_policy":    p.ExhaustedPolicy,
			"total_amount":        p.TotalAmount,
		}).Error; err != nil {
			return err
		}
		planByID[p.Id] = *p
	}

	var subs []UserSubscription
	if err := tx.Find(&subs).Error; err != nil {
		return err
	}
	now := dbTimestamp(tx)
	for i := range subs {
		s := &subs[i]
		s.ScopeType, s.RouteGroups = legacySubscriptionScope(s.UpgradeGroup)
		s.ExhaustedPolicy = legacySubscriptionExhaustedPolicy(s.AllowWalletOverflow)
		s.HydrateV2Fields()
		s.SerializeV2Fields()
		updates := map[string]any{
			"scope_type":          s.ScopeType,
			"route_groups_json":   s.RouteGroupsJSON,
			"allowed_models_json": s.AllowedModelsJSON,
			"exhausted_policy":    s.ExhaustedPolicy,
		}
		if spec, hasWin := migratedWindowSpecByPlan[s.PlanId]; hasWin && s.Status == "active" {
			var existingWinCount int64
			_ = tx.Model(&UserSubscriptionWindow{}).Where("user_subscription_id = ?", s.Id).Count(&existingWinCount).Error
			if existingWinCount == 0 {
				startAt := s.LastResetTime
				if startAt <= 0 {
					startAt = s.StartTime
				}
				resetAt := s.NextResetTime
				if resetAt <= 0 {
					plan := planByID[s.PlanId]
					baseTs := startAt
					if baseTs <= 0 {
						baseTs = now
					}
					resetAt = calcNextResetTime(time.Unix(baseTs, 0), &plan, s.EndTime)
				}
				win := UserSubscriptionWindow{
					UserSubscriptionId: s.Id,
					WindowKey:          spec.Key,
					Label:              spec.Label,
					WindowType:         spec.WindowType,
					ResetMode:          spec.ResetMode,
					DurationSeconds:    spec.DurationSeconds,
					QuotaLimit:         spec.QuotaLimit,
					QuotaUsed:          s.AmountUsed,
					WindowStartAt:      startAt,
					WindowResetAt:      resetAt,
					UpdatedAt:          now,
				}
				if err := tx.Create(&win).Error; err != nil {
					return err
				}
			}
			updates["amount_total"] = int64(0)
			updates["next_reset_time"] = int64(0)
		}
		if err := tx.Model(&UserSubscription{}).Where("id = ?", s.Id).Updates(updates).Error; err != nil {
			return err
		}
	}
	return nil
}
