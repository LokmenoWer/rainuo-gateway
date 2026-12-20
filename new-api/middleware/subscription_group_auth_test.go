package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupSubscriptionGroupAuthMiddlewareTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())

	previousDB := model.DB
	previousLogDB := model.LOG_DB
	previousMainType := common.MainDatabaseType()
	previousLogType := common.LogDatabaseType()
	previousSQLitePath := common.SQLitePath
	previousMaster := common.IsMasterNode
	previousRedis := common.RedisEnabled
	previousMemCache := common.MemoryCacheEnabled
	previousUsable := setting.UserUsableGroups2JSONString()
	previousRatios := ratio_setting.GroupRatio2JSONString()

	common.SQLitePath = t.TempDir() + "/subscription_group_auth.db"
	common.IsMasterNode = false
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	t.Setenv("SQL_DSN", "")
	require.NoError(t, model.InitDB())

	db := model.DB
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)

	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Token{},
		&model.UserSubscription{},
		&model.Channel{},
		&model.Ability{},
	))

	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1.5,"svip":2}`))

	t.Cleanup(func() {
		model.DB = previousDB
		model.LOG_DB = previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		common.SQLitePath = previousSQLitePath
		common.IsMasterNode = previousMaster
		common.RedisEnabled = previousRedis
		common.MemoryCacheEnabled = previousMemCache
		_ = setting.UpdateUserUsableGroupsByJSONString(previousUsable)
		_ = ratio_setting.UpdateGroupRatioByJSONString(previousRatios)
		_ = sqlDB.Close()
	})
}

func seedAuthTestUserAndChannel(t *testing.T, userID int, username string, tokenKey string, tokenGroup string) {
	t.Helper()
	user := &model.User{
		Id:       userID,
		Username: username,
		Password: "password-placeholder",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		AffCode:  "aff-" + username,
	}
	require.NoError(t, model.DB.Create(user).Error)

	if tokenKey != "" {
		token := &model.Token{
			UserId:         userID,
			Key:            tokenKey,
			Name:           "test-token-" + username,
			Status:         common.TokenStatusEnabled,
			ExpiredTime:    -1,
			UnlimitedQuota: true,
			Group:          tokenGroup,
		}
		require.NoError(t, model.DB.Create(token).Error)
	}
}

func TestTokenAuthSecondarySubscriptionGroupLifecycle(t *testing.T) {
	setupSubscriptionGroupAuthMiddlewareTest(t)
	now := time.Now().Unix()

	seedAuthTestUserAndChannel(t, 101, "sub-owner", "toksubowner01", "vip")
	seedAuthTestUserAndChannel(t, 102, "other-user", "tokotheruser2", "vip")

	// User 101 has an active secondary subscription granting "vip" (User.Group stays "default").
	sub := &model.UserSubscription{
		Id:           2001,
		UserId:       101,
		PlanId:       1,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "vip",
	}
	require.NoError(t, model.DB.Create(sub).Error)

	engine := gin.New()
	engine.POST("/v1/chat/completions", TokenAuth(), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"using_group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup),
		})
	})

	// 1. Owner with active secondary subscription is allowed.
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	req.Header.Set("Authorization", "Bearer sk-toksubowner01")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), `"using_group":"vip"`)

	// 2. Another user without a "vip" subscription gets 403 Forbidden.
	reqOther := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	reqOther.Header.Set("Authorization", "Bearer sk-tokotheruser2")
	recOther := httptest.NewRecorder()
	engine.ServeHTTP(recOther, reqOther)
	assert.Equal(t, http.StatusForbidden, recOther.Code)

	// 3. Once the owner's subscription expires, TokenAuth returns 403 Forbidden.
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", sub.Id).Update("end_time", now-10).Error)
	reqExpired := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	reqExpired.Header.Set("Authorization", "Bearer sk-toksubowner01")
	recExpired := httptest.NewRecorder()
	engine.ServeHTTP(recExpired, reqExpired)
	assert.Equal(t, http.StatusForbidden, recExpired.Code)
}

func TestPlaygroundDistributeSecondarySubscriptionGroupLifecycle(t *testing.T) {
	setupSubscriptionGroupAuthMiddlewareTest(t)
	now := time.Now().Unix()

	seedAuthTestUserAndChannel(t, 201, "pg-owner", "", "")
	seedAuthTestUserAndChannel(t, 202, "pg-other", "", "")

	// Seed an enabled channel + ability in group "vip" for "gpt-4o" so Distribute succeeds when group is allowed.
	channel := &model.Channel{
		Id:     301,
		Name:   "vip-channel",
		Type:   constant.ChannelTypeOpenAI,
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o",
		Group:  "vip",
	}
	require.NoError(t, model.DB.Create(channel).Error)
	require.NoError(t, model.DB.Create(&model.Ability{
		Group:     "vip",
		Model:     "gpt-4o",
		ChannelId: channel.Id,
		Enabled:   true,
	}).Error)

	sub := &model.UserSubscription{
		Id:           2101,
		UserId:       201,
		PlanId:       1,
		Status:       "active",
		StartTime:    now - 60,
		EndTime:      now + 3600,
		UpgradeGroup: "vip",
	}
	require.NoError(t, model.DB.Create(sub).Error)

	runPlayground := func(userID int) *httptest.ResponseRecorder {
		engine := gin.New()
		engine.POST("/pg/chat/completions", func(c *gin.Context) {
			c.Set("id", userID)
			common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
			c.Next()
		}, Distribute(), func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{
				"using_group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup),
			})
		})
		body := `{"model":"gpt-4o","group":"vip"}`
		req := httptest.NewRequest(http.MethodPost, "/pg/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}

	// 1. Owner with active secondary subscription is allowed and UsingGroup switches to "vip".
	rec := runPlayground(201)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"using_group":"vip"`)

	// 2. Another user without "vip" subscription gets 403 Forbidden.
	recOther := runPlayground(202)
	assert.Equal(t, http.StatusForbidden, recOther.Code)

	// 3. Once the owner's subscription expires, Playground Distribute returns 403 Forbidden.
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", sub.Id).Update("end_time", now-10).Error)
	recExpired := runPlayground(201)
	assert.Equal(t, http.StatusForbidden, recExpired.Code)
}
