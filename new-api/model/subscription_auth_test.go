package model

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSubscriptionGroupTransitionsPreserveAuthVersionAndSessions(t *testing.T) {
	truncateTables(t)
	setupSubscriptionGroupBindings(t, DB)
	useUserCacheMiniRedis(t)
	now := time.Now().Unix()
	user := User{
		Username:    "subscription-auth-user",
		Password:    "unused-password-hash",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, CreateUserSession(&UserSession{
		SID:             "subscription-auth-session",
		UserID:          user.Id,
		Version:         1,
		UserAuthVersion: 1,
		Status:          UserSessionStatusActive,
		RefreshHash:     "refresh-hash",
		LoginMethod:     "password",
		LastActiveAt:    now,
		ExpiresAt:       now + 3600,
	}))
	require.NoError(t, populateUserCache(user))
	plan := &SubscriptionPlan{
		Title:         "Upgraded",
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   100,
		UpgradeGroup:  "pro",
		Enabled:       true,
	}
	require.NoError(t, DB.Create(plan).Error)

	_, err := AdminBindSubscription(user.Id, plan.Id, "test")
	require.NoError(t, err)
	var subscription UserSubscription
	require.NoError(t, DB.Where("user_id = ?", user.Id).First(&subscription).Error)
	subscription.HydrateV2Fields()
	assert.Equal(t, []string{"pro"}, subscription.RouteGroups)

	// v2: subscriptions never mutate users.group or invalidate sessions/AuthVersion.
	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, "default", updated.Group)
	assert.EqualValues(t, 1, updated.AuthVersion)
	var session UserSession
	require.NoError(t, DB.First(&session, "sid = ?", "subscription-auth-session").Error)
	assert.Equal(t, UserSessionStatusActive, session.Status)
	cached, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, "default", cached.Group)
	assert.EqualValues(t, 1, cached.AuthVersion)

	subGroups, err := ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"pro"}, subGroups)

	_, err = AdminInvalidateUserSubscription(subscription.Id)
	require.NoError(t, err)
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, "default", updated.Group)
	assert.EqualValues(t, 1, updated.AuthVersion)
	require.NoError(t, DB.First(&session, "sid = ?", "subscription-auth-session").Error)
	assert.Equal(t, UserSessionStatusActive, session.Status)
	subGroups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Empty(t, subGroups)
}

func TestSubscriptionGroupCacheRefreshFailureDoesNotChangeCommittedResult(t *testing.T) {
	previousDB, previousLogDB := DB, LOG_DB
	previousMainDatabaseType, previousLogDatabaseType := common.MainDatabaseType(), common.LogDatabaseType()
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	DB, LOG_DB = db, db
	require.NoError(t, db.AutoMigrate(&User{}, &SubscriptionPlan{}, &UserSubscription{}))
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(4)
	t.Cleanup(func() {
		DB, LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMainDatabaseType, previousLogDatabaseType)
		_ = sqlDB.Close()
	})

	setupSubscriptionGroupBindings(t, db)
	user := User{
		Username:    "subscription-cache-failure",
		Password:    "unused-password-hash",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(&user).Error)
	plan := &SubscriptionPlan{
		Title:         "Cache failure plan",
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   100,
		UpgradeGroup:  "pro",
		Enabled:       true,
	}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)

	oldRedisEnabled, oldRDB := common.RedisEnabled, common.RDB
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{
		Dialer: func(context.Context, string, string) (net.Conn, error) {
			return nil, errors.New("forced redis failure")
		},
		MaxRetries: -1,
	})
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RedisEnabled, common.RDB = oldRedisEnabled, oldRDB
	})

	message, err := AdminBindSubscription(user.Id, plan.Id, "test")
	require.NoError(t, err)
	assert.Nil(t, message)

	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, "default", updated.Group)
	assert.EqualValues(t, 1, updated.AuthVersion)
	var subscription UserSubscription
	require.NoError(t, DB.Where("user_id = ?", user.Id).First(&subscription).Error)
	subscription.HydrateV2Fields()
	assert.Equal(t, "active", subscription.Status)
	assert.Equal(t, []string{"pro"}, subscription.RouteGroups)
}

func TestActiveSubscriptionGroupsRedisCacheHitExpiryAndInvalidation(t *testing.T) {
	truncateTables(t)
	setupSubscriptionGroupBindings(t, DB)
	useUserCacheMiniRedis(t)
	require.NoError(t, DB.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}))

	// Guard checks
	groups, err := ActiveSubscriptionGroups(0)
	require.NoError(t, err)
	assert.Empty(t, groups)

	user := User{
		Username: "sub-groups-cache-user",
		Password: "unused-password-hash",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}
	require.NoError(t, DB.Create(&user).Error)

	// Empty slice is also cached in Redis.
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Empty(t, groups)
	raw, err := common.RedisGet(activeSubscriptionGroupsCacheKey(user.Id))
	require.NoError(t, err)
	assert.Equal(t, "[]", raw)

	// Direct DB insert shouldn't show up until cache is invalidated (proves cache hit).
	now := common.GetTimestamp()
	plan := &SubscriptionPlan{
		Id:            8951,
		Title:         "VIP",
		PriceAmount:   10,
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   100,
		UpgradeGroup:  "vip",
		Enabled:       true,
	}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)

	directSub := &UserSubscription{
		Id:           8961,
		UserId:       user.Id,
		PlanId:       plan.Id,
		StartTime:    now - 10,
		EndTime:      now + 3600,
		Status:       "active",
		UpgradeGroup: "vip",
	}
	require.NoError(t, DB.Create(directSub).Error)
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Empty(t, groups)

	// After invalidation, cache refreshes from DB.
	InvalidateActiveSubscriptionGroupsCache(user.Id)
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"vip"}, groups)

	// Immediate expiry filtering, trimming, and deduplication from cached JSON.
	err = common.RedisSet(activeSubscriptionGroupsCacheKey(user.Id),
		fmt.Sprintf(`[{"group":" pro ","end_time":%d},{"group":"pro","end_time":%d},{"group":"expired-g","end_time":%d}]`, now+300, now+400, now-1),
		60*time.Second)
	require.NoError(t, err)
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"pro"}, groups)

	// AdminInvalidateUserSubscription invalidates cache.
	_, err = AdminInvalidateUserSubscription(directSub.Id)
	require.NoError(t, err)
	_, redisErr := common.RedisGet(activeSubscriptionGroupsCacheKey(user.Id))
	assert.Error(t, redisErr)

	// AdminBindSubscription + ExpireDueSubscriptions invalidate cache.
	_, err = AdminBindSubscription(user.Id, plan.Id, "test")
	require.NoError(t, err)
	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Equal(t, []string{"vip"}, groups)

	var bound UserSubscription
	require.NoError(t, DB.Where("user_id = ? AND status = ?", user.Id, "active").First(&bound).Error)
	require.NoError(t, DB.Model(&bound).Update("end_time", now-10).Error)
	expired, err := ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Equal(t, 1, expired)
	_, redisErr = common.RedisGet(activeSubscriptionGroupsCacheKey(user.Id))
	assert.Error(t, redisErr)

	groups, err = ActiveSubscriptionGroups(user.Id)
	require.NoError(t, err)
	assert.Empty(t, groups)
}
