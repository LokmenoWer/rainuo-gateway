package service

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func configureRequestAutoGroupsTest(t *testing.T) {
	t.Helper()
	originalMax := setting.GetMaxTokenAutoGroups()
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","default","svip"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","svip":"SVIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"svip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMax)))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func newRequestAutoGroupsContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	return ctx
}

func TestGetRequestAutoGroupsInheritedListIsNotLimited(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default", "svip"}, groups)
}

func TestGetRequestAutoGroupsFiltersBeforeApplyingCurrentLimit(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"revoked", "vip", "default", "svip"})
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default"}, groups)
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("1"))
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(ctx, "default"))
}

func TestGetRequestAutoGroupsDoesNotFallBackAfterPermissionChange(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Empty(t, groups)
}

func setupServiceSubscriptionGroupTest(t *testing.T) {
	t.Helper()
	truncate(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserSubscription{}))
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","svip","default"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"svip":2,"auto":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func TestAccountUsableGroupsTrimsAndFiltersSubscriptionGroups(t *testing.T) {
	setupServiceSubscriptionGroupTest(t)
	now := time.Now().Unix()

	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1001,
		UserId:       501,
		PlanId:       1,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "  vip  ",
	}).Error)
	// Universal, auto, and unknown-ratio subscriptions must not grant private groups.
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1002,
		UserId:       501,
		PlanId:       2,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "   ",
	}).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1003,
		UserId:       501,
		PlanId:       3,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: " auto ",
	}).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1004,
		UserId:       501,
		PlanId:       4,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "nonexistent",
	}).Error)
	// Expired subscription must not grant groups.
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1005,
		UserId:       501,
		PlanId:       5,
		Status:       "active",
		StartTime:    now - 120,
		EndTime:      now - 10,
		UpgradeGroup: "svip",
	}).Error)

	usable := AccountUsableGroups(501, "default")
	assert.Contains(t, usable, "default")
	assert.Contains(t, usable, "vip")
	assert.NotContains(t, usable, "auto")
	assert.NotContains(t, usable, "nonexistent")
	assert.NotContains(t, usable, "svip")
	assert.NotContains(t, usable, "")
}

func TestCanUseAccountGroupChecksUsableAndActiveSubscriptions(t *testing.T) {
	setupServiceSubscriptionGroupTest(t)
	now := time.Now().Unix()

	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1101,
		UserId:       502,
		PlanId:       1,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: " vip ",
	}).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1102,
		UserId:       502,
		PlanId:       2,
		Status:       "active",
		StartTime:    now - 120,
		EndTime:      now - 5,
		UpgradeGroup: "svip",
	}).Error)

	assert.True(t, CanUseAccountGroup(0, "default", "default"))
	assert.False(t, CanUseAccountGroup(0, "default", "vip"))
	assert.False(t, CanUseAccountGroup(502, "default", ""))
	assert.False(t, CanUseAccountGroup(502, "default", "auto"))
	assert.False(t, CanUseAccountGroup(502, "default", "unknown-group"))
	assert.True(t, CanUseAccountGroup(502, "default", "vip"))
	assert.False(t, CanUseAccountGroup(502, "default", "svip"))
	assert.False(t, CanUseAccountGroup(999, "default", "vip"))
}

func TestGetRequestAutoGroupsMemoizesPerContextAndGuardsNil(t *testing.T) {
	setupServiceSubscriptionGroupTest(t)
	now := time.Now().Unix()

	// Nil context should not panic and should return global usable auto groups.
	assert.Equal(t, []string{"default"}, GetRequestAutoGroups(nil, "default"))

	require.NoError(t, model.DB.Create(&model.UserSubscription{
		Id:           1201,
		UserId:       503,
		PlanId:       1,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "vip",
	}).Error)

	ctx := newRequestAutoGroupsContext()
	ctx.Set("id", 503)

	// First call populates the per-context memo for {503, "default"}.
	assert.Equal(t, []string{"vip", "default"}, GetRequestAutoGroups(ctx, "default"))

	// Expire the subscription in DB; same context + same {userId, userGroup} must reuse memoized usable groups.
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", 1201).Update("end_time", now-10).Error)
	assert.Equal(t, []string{"vip", "default"}, GetRequestAutoGroups(ctx, "default"))

	// Different userGroup key on same context or a fresh context queries DB again and sees expiration.
	assert.Equal(t, []string{"svip", "default"}, GetRequestAutoGroups(ctx, "svip"))

	freshCtx := newRequestAutoGroupsContext()
	freshCtx.Set("id", 503)
	assert.Equal(t, []string{"default"}, GetRequestAutoGroups(freshCtx, "default"))
}
