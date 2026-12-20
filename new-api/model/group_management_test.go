package model

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGroupManagementDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := "local"
			switch dialect {
			case "mysql":
				dsn = os.Getenv("TEST_GROUP_MYSQL_DSN")
			case "postgres":
				dsn = os.Getenv("TEST_GROUP_POSTGRES_DSN")
			}
			if dsn == "" {
				t.Skip("group matrix DSN is not configured")
			}
			t.Setenv("GROUP_MATRIX_DSN", dsn)
			previousPath, previousDB, previousLogDB := common.SQLitePath, DB, LOG_DB
			previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis, previousOptions := common.RedisEnabled, common.OptionMap
			common.SQLitePath = filepath.Join(t.TempDir(), "groups.db")
			db, databaseType, err := chooseDB("GROUP_MATRIX_DSN", false)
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
			})

			// The test takes ownership only of a dedicated, empty schema.
			tables, err := db.Migrator().GetTables()
			require.NoError(t, err)
			require.Empty(t, tables, "use an empty database for the group matrix")
			t.Cleanup(func() {
				if dialect == "sqlite" {
					return
				}
				owned, err := db.Migrator().GetTables()
				if err != nil {
					t.Error(err)
					return
				}
				assert.NoError(t, db.Migrator().DropTable(ownedToModels(owned)...))
			})
			require.NoError(t, db.AutoMigrate(&User{}, &Token{}, &Option{}))
			options, err := readGroupOptionValues(db)
			require.NoError(t, err)
			t.Cleanup(func() {
				for _, key := range groupOptions {
					assert.NoError(t, updateOptionMap(key, options[key]))
				}
			})
			root := User{Username: "matrix-root", AffCode: "matrix-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
			admin := User{Username: "matrix-admin", AffCode: "matrix-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
			first := User{Username: "matrix-first", AffCode: "matrix-first", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
			second := User{Username: "matrix-second", AffCode: "matrix-second", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
			for _, user := range []*User{&root, &admin, &first, &second} {
				require.NoError(t, db.Create(user).Error)
			}
			oldKey := Token{UserId: root.Id, Name: "old key", Key: "test-matrix-token", Group: "private"}
			require.NoError(t, db.Create(&oldKey).Error)
			require.NoError(t, db.Create(&Option{Key: "GroupRatio", Value: `{"default":1,"private":2}`}).Error)
			require.NoError(t, migrateDB())
			require.NoError(t, migrateDB())
			var preserved Token
			require.NoError(t, db.First(&preserved, oldKey.Id).Error)
			assert.Equal(t, oldKey.Group, preserved.Group)
			assert.Equal(t, oldKey.Key, preserved.Key)

			// Legacy raw option writes to managed keys are blocked once v2 is active.
			require.ErrorContains(t, UpdateGroupSettings(root.Id, map[string]string{"GroupRatio": `{"default":1,"private":3}`}), "Group Management")

			// Update route group display name & verify grants work for both admins and regular users.
			privateRG, err := UpdateRouteGroup(root.Id, RouteGroup{
				ID:          "private",
				DisplayName: "Internal",
				BaseRatio:   2,
				Visibility:  RouteGroupVisibilityPrivate,
			})
			require.NoError(t, err)
			assert.Equal(t, "Internal", privateRG.DisplayName)

			require.ErrorIs(t, UpsertUserRouteGrant(admin.Id, admin.Id, privateRG.ID, 0, ""), ErrGroupOperator)
			require.NoError(t, UpsertUserRouteGrant(root.Id, admin.Id, privateRG.ID, 0, "admin grant"))
			require.NoError(t, UpsertUserRouteGrant(root.Id, first.Id, privateRG.ID, 0, "user grant"))
			grants, err := ListActiveUserRouteGrants(admin.Id)
			require.NoError(t, err)
			require.Len(t, grants, 1)
			require.Equal(t, privateRG.ID, grants[0].RouteGroupID)
			require.NoError(t, RevokeUserRouteGrant(root.Id, admin.Id, privateRG.ID))
			require.NoError(t, RevokeUserRouteGrant(root.Id, first.Id, privateRG.ID))
			grants, err = ListActiveUserRouteGrants(admin.Id)
			require.NoError(t, err)
			require.Empty(t, grants)

			ids := []int{first.Id, second.Id}
			preview, err := TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, "")
			require.NoError(t, err)
			require.Len(t, preview.Members, 2)
			require.Equal(t, "default", preview.Members[0].Before.DefaultRouteGroup)
			// Mutating a route group invalidates an existing transfer preview.
			_, err = UpdateRouteGroup(root.Id, RouteGroup{
				ID:          "private",
				DisplayName: "Internal",
				BaseRatio:   3,
				Visibility:  RouteGroupVisibilityPrivate,
			})
			require.NoError(t, err)
			_, err = TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, preview.Version)
			require.ErrorIs(t, err, ErrGroupPreviewStale)
			preview, err = TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, "")
			require.NoError(t, err)

			failure := errors.New("second group write failed")
			const failHook = "test:group-transfer-rollback"
			require.NoError(t, db.Callback().Update().Before("gorm:update").Register(failHook, func(tx *gorm.DB) {
				user, ok := tx.Statement.Model.(*User)
				if ok && user.Id == second.Id {
					_ = tx.AddError(failure)
				}
			}))
			_, err = TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, preview.Version)
			require.NoError(t, db.Callback().Update().Remove(failHook))
			require.ErrorIs(t, err, failure)
			var moved int64
			require.NoError(t, db.Model(&User{}).Where("id IN ?", ids).Where(map[string]any{"group": privateRG.ID}).Count(&moved).Error)
			require.Zero(t, moved)
			_, err = TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, preview.Version)
			require.NoError(t, err)
			require.NoError(t, db.Model(&User{}).Where("id IN ?", ids).Where(map[string]any{"group": privateRG.ID}).Count(&moved).Error)
			require.EqualValues(t, 2, moved)

			plan := SubscriptionPlan{
				Title: "Private subscription", Enabled: true, DurationUnit: SubscriptionDurationMonth,
				DurationValue: 1, ScopeType: SubscriptionScopeRouteGroups, RouteGroups: []string{privateRG.ID},
			}
			require.NoError(t, db.Create(&plan).Error)
			pending := SubscriptionOrder{
				UserId: first.Id, PlanId: plan.Id, TradeNo: "accepted-before-archive", PaymentProvider: PaymentProviderStripe,
				PaymentMethod: "stripe", Status: common.TopUpStatusPending,
			}
			require.NoError(t, pending.InsertForCheckout())

			require.NoError(t, SetRouteGroupStatus(root.Id, privateRG.ID, GroupStatusArchived))
			later := SubscriptionOrder{UserId: second.Id, PlanId: plan.Id, TradeNo: "new-after-archive", Status: common.TopUpStatusPending}
			require.ErrorContains(t, later.InsertForCheckout(), "archived")
			_, err = AdminBindSubscription(second.Id, plan.Id, "test")
			require.ErrorContains(t, err, "archived")
			require.ErrorContains(t, PurchaseSubscriptionWithBalance(second.Id, plan.Id), "archived")
			require.NoError(t, CompleteSubscriptionOrder(pending.TradeNo, "", pending.PaymentProvider, pending.PaymentMethod))
			var subscription UserSubscription
			require.NoError(t, db.Where("user_id = ?", first.Id).First(&subscription).Error)
			subscription.HydrateV2Fields()
			require.Equal(t, []string{privateRG.ID}, subscription.RouteGroups)
			require.Error(t, UpsertUserRouteGrant(root.Id, admin.Id, privateRG.ID, 0, ""))
			_, err = TransferUsersToUserGroup(admin.Id, ids, privateRG.ID, "")
			require.Error(t, err)
			refs, err := DeleteRouteGroup(root.Id, privateRG.ID)
			require.ErrorIs(t, err, ErrGroupReferenced)
			require.EqualValues(t, 1, refs.UserGroups)
			require.EqualValues(t, 1, refs.Tokens)
			require.EqualValues(t, 1, refs.Plans)
			require.EqualValues(t, 1, refs.ActiveSubscriptions)

			// Move users back, remove active refs; historical cancelled subscription does NOT block deletion.
			preview, err = TransferUsersToUserGroup(admin.Id, ids, "default", "")
			require.NoError(t, err)
			_, err = TransferUsersToUserGroup(admin.Id, ids, "default", preview.Version)
			require.NoError(t, err)
			_, err = AdminInvalidateUserSubscription(subscription.Id)
			require.NoError(t, err)
			_, err = UpdateUserGroup(root.Id, UserGroup{
				ID:                  "private",
				DisplayName:         "Private UG",
				DefaultRouteGroupID: "default",
				RoutePolicy:         UserGroupPolicyPublicPlusExtra,
				TopupRatio:          1,
			})
			require.NoError(t, err)
			require.NoError(t, db.Delete(&preserved).Error)
			require.NoError(t, db.Delete(&plan).Error)
			_, err = DeleteRouteGroup(root.Id, privateRG.ID)
			require.NoError(t, err)
			_, err = DeleteRouteGroup(root.Id, "default")
			require.Error(t, err)
		})
	}
}

func ownedToModels(tables []string) []any {
	out := make([]any, len(tables))
	for i := range tables {
		out[i] = tables[i]
	}
	return out
}
