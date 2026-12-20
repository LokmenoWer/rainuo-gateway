package model

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupIsolatedV2ModelDB(t *testing.T) {
	t.Helper()
	previousPath, previousDB, previousLogDB := common.SQLitePath, DB, LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis, previousOptions := common.RedisEnabled, common.OptionMap

	common.SQLitePath = filepath.Join(t.TempDir(), "v2_model.db")
	dsn := os.Getenv("V2_MODEL_TEST_DSN")
	if dsn == "" {
		dsn = "local"
	}
	t.Setenv("V2_MODEL_TEST_DSN", dsn)
	db, databaseType, err := chooseDB("V2_MODEL_TEST_DSN", false)
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)

	DB, LOG_DB = db, db
	common.SetDatabaseTypes(databaseType, databaseType)
	initCol()
	common.RedisEnabled = false
	common.OptionMap = map[string]string{}

	t.Cleanup(func() {
		_ = sqlDB.Close()
		common.SQLitePath, DB, LOG_DB = previousPath, previousDB, previousLogDB
		common.RedisEnabled, common.OptionMap = previousRedis, previousOptions
		common.SetDatabaseTypes(previousMain, previousLog)
		initCol()
		_ = RefreshAccessControlCache()
	})
}

type legacyV1SubscriptionPlan struct {
	Id                      int
	Title                   string
	PriceAmount             float64
	DurationUnit            string
	DurationValue           int
	Enabled                 bool
	UpgradeGroup            string
	DowngradeGroup          string
	TotalAmount             int64
	QuotaResetPeriod        string
	QuotaResetCustomSeconds int64
	AllowWalletOverflow     *bool
	CreatedAt               int64
	UpdatedAt               int64
}

func (legacyV1SubscriptionPlan) TableName() string { return "subscription_plans" }

type legacyV1UserSubscription struct {
	Id                  int
	UserId              int
	PlanId              int
	AmountTotal         int64
	AmountUsed          int64
	PriceAmount         float64
	StartTime           int64
	EndTime             int64
	Status              string
	Source              string
	LastResetTime       int64
	NextResetTime       int64
	UpgradeGroup        string
	PrevUserGroup       string
	DowngradeGroup      string
	AllowWalletOverflow bool
	CreatedAt           int64
	UpdatedAt           int64
}

func (legacyV1UserSubscription) TableName() string { return "user_subscriptions" }

func TestV1ToV2MigrationIdempotencyAndProjections(t *testing.T) {
	setupIsolatedV2ModelDB(t)

	require.NoError(t, DB.AutoMigrate(
		&User{},
		&Token{},
		&Option{},
		&Channel{},
		&Ability{},
		&GroupProfile{},
		&GroupGrant{},
		&legacyV1SubscriptionPlan{},
		&legacyV1UserSubscription{},
		&SubscriptionOrder{},
		&SubscriptionPreConsumeRecord{},
		&SystemTask{},
		&AgentProfile{},
		&InviteCode{},
	))

	// Seed legacy v1 state including dirty "edit_this" override, "+:"/"-:" rules,
	// archived group profile, admin GroupGrant, and a daily-reset subscription.
	root := User{Username: "mig-root", AffCode: "mig-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default"}
	admin := User{Username: "mig-admin", AffCode: "mig-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "vip"}
	regular := User{Username: "mig-user", AffCode: "mig-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "svip"}
	for _, u := range []*User{&root, &admin, &regular} {
		require.NoError(t, DB.Create(u).Error)
	}

	seedOpts := map[string]string{
		"GroupRatio":                 `{"default":1,"vip":1.5,"svip":2,"legacy-arch":3}`,
		"UserUsableGroups":           `{"default":"Standard","vip":"VIP","auto":"Auto"}`,
		"TopupGroupRatio":            `{"default":1,"vip":0.85}`,
		"GroupGroupRatio":            `{"vip":{"edit_this":0.9,"svip":1.2}}`,
		"AutoGroups":                 `["vip","default"]`,
		GroupSpecialRulesOption:      `{"vip":{"+:svip":"Super VIP"}, "svip":{"+:svip":"Only SVIP","-:default":"","-:auto":""}}`,
		"ModelRequestRateLimitGroup": `{"vip":[100,50]}`,
	}
	for k, v := range seedOpts {
		require.NoError(t, DB.Create(&Option{Key: k, Value: v}).Error)
	}
	require.NoError(t, DB.Create(&GroupProfile{ID: "vip", DisplayName: "VIP Route", Archived: false}).Error)
	require.NoError(t, DB.Create(&GroupProfile{ID: "legacy-arch", DisplayName: "Old Archived", Archived: true}).Error)
	require.NoError(t, DB.Create(&GroupGrant{UserID: admin.Id, GroupID: "svip", GrantedBy: root.Id}).Error)

	plan := legacyV1SubscriptionPlan{
		Title:               "Legacy Daily Plan",
		Enabled:             true,
		PriceAmount:         10,
		DurationUnit:        SubscriptionDurationMonth,
		DurationValue:       1,
		UpgradeGroup:        "vip",
		TotalAmount:         500000,
		QuotaResetPeriod:    SubscriptionResetDaily,
		AllowWalletOverflow: common.GetPointer(false),
	}
	require.NoError(t, DB.Create(&plan).Error)
	universalPlan := legacyV1SubscriptionPlan{
		Title:               "Legacy Universal Plan",
		Enabled:             true,
		PriceAmount:         20,
		DurationUnit:        SubscriptionDurationMonth,
		DurationValue:       1,
		UpgradeGroup:        "  ",
		TotalAmount:         1000,
		QuotaResetPeriod:    SubscriptionResetNever,
		AllowWalletOverflow: common.GetPointer(true),
	}
	require.NoError(t, DB.Create(&universalPlan).Error)
	now := time.Now().Unix()
	sub := legacyV1UserSubscription{
		UserId:              regular.Id,
		PlanId:              plan.Id,
		AmountTotal:         500000,
		AmountUsed:          120000,
		StartTime:           now - 3600,
		EndTime:             now + 86400*20,
		Status:              "active",
		UpgradeGroup:        "vip",
		PrevUserGroup:       "default",
		LastResetTime:       now - 1800,
		NextResetTime:       now + 43200,
		AllowWalletOverflow: false,
	}
	require.NoError(t, DB.Create(&sub).Error)
	universalSub := legacyV1UserSubscription{
		UserId:              regular.Id,
		PlanId:              universalPlan.Id,
		AmountTotal:         1000,
		AmountUsed:          200,
		StartTime:           now - 3600,
		EndTime:             now + 86400*20,
		Status:              "active",
		UpgradeGroup:        "  ",
		AllowWalletOverflow: true,
	}
	require.NoError(t, DB.Create(&universalSub).Error)

	// Match the production upgrade order: existing rows receive the new column
	// defaults before the V2 backfill reads them.
	require.NoError(t, DB.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}))
	var scopes []string
	require.NoError(t, DB.Model(&SubscriptionPlan{}).Order("id").Pluck("scope_type", &scopes).Error)
	require.Equal(t, []string{SubscriptionScopeAll, SubscriptionScopeAll}, scopes)

	// Run migration twice to prove idempotency.
	require.NoError(t, MigrateAccessAndSubscriptionV2(DB))
	require.NoError(t, MigrateAccessAndSubscriptionV2(DB))

	snap := GetAccessControlSnapshot()
	require.True(t, snap.Loaded)

	// Verify RouteGroups.
	vipRG, ok := snap.RouteGroups["vip"]
	require.True(t, ok)
	assert.Equal(t, "VIP Route", vipRG.DisplayName)
	assert.Equal(t, RouteGroupVisibilityPublic, vipRG.Visibility)
	assert.True(t, vipRG.AutoEnabled)
	assert.Equal(t, 1, vipRG.AutoPriority)
	assert.Equal(t, 100, vipRG.RateLimitMax)
	assert.Equal(t, 50, vipRG.RateLimitSuccess)

	archRG, ok := snap.RouteGroups["legacy-arch"]
	require.True(t, ok)
	assert.Equal(t, GroupStatusArchived, archRG.Status)
	assert.False(t, archRG.AutoEnabled)

	// Verify UserGroups (dirty "edit_this" stripped; "-:" translated to whitelist_only; users.group untouched).
	vipUG, ok := snap.UserGroups["vip"]
	require.True(t, ok)
	assert.Equal(t, UserGroupPolicyPublicPlusExtra, vipUG.RoutePolicy)
	assert.Contains(t, vipUG.GetAllowedRouteGroups(), "svip")
	assert.InDelta(t, 0.85, vipUG.TopupRatio, 1e-6)
	overrides := vipUG.GetRouteRatioOverrides()
	assert.NotContains(t, overrides, "edit_this")
	assert.InDelta(t, 1.2, overrides["svip"], 1e-6)

	svipUG, ok := snap.UserGroups["svip"]
	require.True(t, ok)
	assert.Equal(t, UserGroupPolicyWhitelistOnly, svipUG.RoutePolicy)
	assert.False(t, svipUG.AllowAutoRoute)
	assert.False(t, setting.GetAutoEnabledForAll())
	assert.True(t, vipUG.AllowAutoRoute)
	assert.NotContains(t, svipUG.GetAllowedRouteGroups(), "default")
	assert.Contains(t, svipUG.GetAllowedRouteGroups(), "svip")

	var reloadedRegular User
	require.NoError(t, DB.First(&reloadedRegular, regular.Id).Error)
	assert.Equal(t, "svip", reloadedRegular.Group)

	// Verify GroupGrant migrated to UserRouteGrant.
	grants, err := ListActiveUserRouteGrants(admin.Id)
	require.NoError(t, err)
	require.Len(t, grants, 1)
	assert.Equal(t, "svip", grants[0].RouteGroupID)

	// Verify subscription & window backfill preserved usage and converted reset period.
	var migratedPlan SubscriptionPlan
	require.NoError(t, DB.First(&migratedPlan, plan.Id).Error)
	migratedPlan.HydrateV2Fields()
	assert.Equal(t, SubscriptionScopeRouteGroups, migratedPlan.ScopeType)
	assert.Equal(t, []string{"vip"}, migratedPlan.RouteGroups)
	assert.Equal(t, SubscriptionExhaustedFallbackSubscriptionOnly, migratedPlan.ExhaustedPolicy)
	assert.EqualValues(t, 0, migratedPlan.TotalAmount)
	require.Len(t, migratedPlan.QuotaWindows, 1)
	assert.Equal(t, SubscriptionWindowDaily, migratedPlan.QuotaWindows[0].WindowType)
	assert.EqualValues(t, 500000, migratedPlan.QuotaWindows[0].QuotaLimit)

	var migratedSub UserSubscription
	require.NoError(t, DB.First(&migratedSub, sub.Id).Error)
	migratedSub.HydrateV2Fields()
	assert.Equal(t, SubscriptionScopeRouteGroups, migratedSub.ScopeType)
	assert.Equal(t, []string{"vip"}, migratedSub.RouteGroups)
	assert.Equal(t, SubscriptionExhaustedFallbackSubscriptionOnly, migratedSub.ExhaustedPolicy)
	assert.EqualValues(t, 120000, migratedSub.AmountUsed)

	var migratedUniversalPlan SubscriptionPlan
	require.NoError(t, DB.First(&migratedUniversalPlan, universalPlan.Id).Error)
	migratedUniversalPlan.HydrateV2Fields()
	assert.Equal(t, SubscriptionScopeAll, migratedUniversalPlan.ScopeType)
	assert.Empty(t, migratedUniversalPlan.RouteGroups)
	var migratedUniversalSub UserSubscription
	require.NoError(t, DB.First(&migratedUniversalSub, universalSub.Id).Error)
	migratedUniversalSub.HydrateV2Fields()
	assert.Equal(t, SubscriptionScopeAll, migratedUniversalSub.ScopeType)
	assert.Empty(t, migratedUniversalSub.RouteGroups)
	assert.EqualValues(t, 200, migratedUniversalSub.AmountUsed)

	var win UserSubscriptionWindow
	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).First(&win).Error)
	assert.EqualValues(t, 120000, win.QuotaUsed)
	assert.EqualValues(t, 500000, win.QuotaLimit)

	// Verify LoadOptionsFromDatabase keeps v2 projections intact instead of restoring stale legacy JSON.
	require.NoError(t, LoadOptionsFromDatabase())
	_, hasEditThis := ratio_setting.GetGroupGroupRatio("vip", "edit_this")
	assert.False(t, hasEditThis)
	svipRatio, ok := ratio_setting.GetGroupGroupRatio("vip", "svip")
	assert.True(t, ok)
	assert.InDelta(t, 1.2, svipRatio, 1e-6)
	assert.Equal(t, []string{"vip", "default"}, setting.GetAutoGroups())
}

func TestLegacySubscriptionScopeRepairV1(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, DB.AutoMigrate(&Option{}, &SystemTask{}, &SubscriptionPlan{}, &UserSubscription{}, &UserSubscriptionWindow{}, &SubscriptionPreConsumeRecord{}))
	for _, table := range []string{"options", "subscription_pre_consume_records", "user_subscription_windows", "user_subscriptions", "subscription_plans"} {
		require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
	}
	require.NoError(t, DB.Create(&Option{Key: accessSubscriptionV2MigratedKey, Value: "1"}).Error)

	plans := []SubscriptionPlan{
		{Title: "Broken free", Enabled: true, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, ScopeType: SubscriptionScopeAll, UpgradeGroup: "free", AllowWalletOverflow: common.GetPointer(false)},
		{Title: "Broken clause", Enabled: true, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, ScopeType: SubscriptionScopeAll, UpgradeGroup: "free-clause"},
		{Title: "Intentional universal", Enabled: true, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, ScopeType: SubscriptionScopeAll, UpgradeGroup: ""},
	}
	for i := range plans {
		require.NoError(t, DB.Create(&plans[i]).Error)
	}
	now := time.Now().Unix()
	subs := []UserSubscription{
		{UserId: 11, PlanId: plans[0].Id, AmountUsed: 10300809, StartTime: now - 3600, EndTime: now + 3600, Status: "active", ScopeType: SubscriptionScopeAll, UpgradeGroup: "free", AllowWalletOverflow: false},
		{UserId: 12, PlanId: plans[1].Id, AmountUsed: 2000, StartTime: now - 3600, EndTime: now + 3600, Status: "active", ScopeType: SubscriptionScopeAll, UpgradeGroup: "free-clause"},
		{UserId: 13, PlanId: plans[2].Id, AmountUsed: 3000, StartTime: now - 3600, EndTime: now + 3600, Status: "active", ScopeType: SubscriptionScopeAll, UpgradeGroup: ""},
	}
	for i := range subs {
		require.NoError(t, DB.Create(&subs[i]).Error)
	}

	require.NoError(t, MigrateAccessAndSubscriptionV2(DB))
	require.NoError(t, MigrateAccessAndSubscriptionV2(DB))

	for i := range plans[:2] {
		var plan SubscriptionPlan
		require.NoError(t, DB.First(&plan, plans[i].Id).Error)
		plan.HydrateV2Fields()
		assert.Equal(t, SubscriptionScopeRouteGroups, plan.ScopeType)
		assert.Equal(t, []string{plans[i].UpgradeGroup}, plan.RouteGroups)
	}
	var repairedFreePlan SubscriptionPlan
	require.NoError(t, DB.First(&repairedFreePlan, plans[0].Id).Error)
	assert.Equal(t, SubscriptionExhaustedFallbackSubscriptionOnly, repairedFreePlan.ExhaustedPolicy)
	var universalPlan SubscriptionPlan
	require.NoError(t, DB.First(&universalPlan, plans[2].Id).Error)
	universalPlan.HydrateV2Fields()
	assert.Equal(t, SubscriptionScopeAll, universalPlan.ScopeType)
	assert.Empty(t, universalPlan.RouteGroups)

	wantUsed := []int64{10300809, 2000, 3000}
	for i := range subs {
		var sub UserSubscription
		require.NoError(t, DB.First(&sub, subs[i].Id).Error)
		sub.HydrateV2Fields()
		assert.EqualValues(t, wantUsed[i], sub.AmountUsed)
		if i < 2 {
			assert.Equal(t, SubscriptionScopeRouteGroups, sub.ScopeType)
			assert.Equal(t, []string{subs[i].UpgradeGroup}, sub.RouteGroups)
		} else {
			assert.Equal(t, SubscriptionScopeAll, sub.ScopeType)
			assert.Empty(t, sub.RouteGroups)
		}
	}
	var repair Option
	require.NoError(t, DB.Where(DB.Statement.Quote("key")+" = ?", accessSubscriptionV2LegacyScopeRepairV1Key).First(&repair).Error)
	assert.Equal(t, "1", repair.Value)
}

func TestV2RouteAndUserGroupLifecycleAndExpiredSubDoesNotBlockDelete(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())

	root := User{Username: "lc-root", AffCode: "lc-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default"}
	member := User{Username: "lc-user", AffCode: "lc-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, DB.Create(&root).Error)
	require.NoError(t, DB.Create(&member).Error)

	rg, err := CreateRouteGroup(root.Id, RouteGroup{
		ID:          "claude-pool",
		DisplayName: "Claude Pool",
		BaseRatio:   1.5,
		Visibility:  RouteGroupVisibilityPrivate,
		AutoEnabled: false,
	})
	require.NoError(t, err)
	assert.Equal(t, "claude-pool", rg.ID)

	// Grant temporary access to a regular user and verify expiry hides it.
	now := GetDBTimestamp()
	require.NoError(t, UpsertUserRouteGrant(root.Id, member.Id, rg.ID, now+3600, "beta tester"))
	activeGrants, err := ListActiveUserRouteGrants(member.Id)
	require.NoError(t, err)
	require.Len(t, activeGrants, 1)

	require.NoError(t, UpsertUserRouteGrant(root.Id, member.Id, rg.ID, now-10, "expired"))
	activeGrants, err = ListActiveUserRouteGrants(member.Id)
	require.NoError(t, err)
	require.Empty(t, activeGrants)

	// Historical expired subscription referencing claude-pool must NOT block deletion.
	require.NoError(t, DB.Create(&UserSubscription{
		UserId:      member.Id,
		PlanId:      1,
		ScopeType:   SubscriptionScopeRouteGroups,
		RouteGroups: []string{rg.ID},
		StartTime:   now - 7200,
		EndTime:     now - 10,
		Status:      "expired",
	}).Error)

	report, err := InspectRouteGroupReferences(DB, rg.ID)
	require.NoError(t, err)
	assert.False(t, report.HasActiveReferences())

	_, err = DeleteRouteGroup(root.Id, rg.ID)
	require.NoError(t, err)
}

func TestV2GroupsPreserveZeroRatiosOnCreate(t *testing.T) {
	setupIsolatedV2ModelDB(t)
	require.NoError(t, migrateDB())
	root := User{Username: "zero-ratio", AffCode: "zero-ratio", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&root).Error)
	_, err := CreateRouteGroup(root.Id, RouteGroup{ID: "free-route", BaseRatio: 0})
	require.NoError(t, err)
	_, err = CreateUserGroup(root.Id, UserGroup{ID: "free-group", DefaultRouteGroupID: "free-route", TopupRatio: 0})
	require.NoError(t, err)
	snap := GetAccessControlSnapshot()
	assert.Zero(t, snap.RouteGroups["free-route"].BaseRatio)
	assert.Zero(t, snap.UserGroups["free-group"].TopupRatio)
}
