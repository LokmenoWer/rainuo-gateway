package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRequestPluginControllerDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis := common.RedisEnabled
	previousMemCache := common.MemoryCacheEnabled

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, i18n.Init())
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Channel{}, &model.Ability{}))

	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false

	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMain, previousLog)
		common.RedisEnabled = previousRedis
		common.MemoryCacheEnabled = previousMemCache
	})

	return db
}

func TestGetRequestPluginInstancesNormalizesNilGroupsAndModels(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: `[{"id":"rp_null","name":"Null arrays","plugin":"rp-test","enabled":true,"global":true,"groups":null,"models":null,"config":{"k":"v"}}]`,
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
	})

	for _, role := range []int{common.RoleAdminUser, common.RoleRootUser} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/instances", nil)
		c.Set("role", role)
		GetRequestPluginInstances(c)

		require.Equal(t, http.StatusOK, recorder.Code)
		rawBody := recorder.Body.String()
		assert.NotContains(t, rawBody, `"groups":null`)
		assert.NotContains(t, rawBody, `"models":null`)
		assert.Contains(t, rawBody, `"groups":[]`)
		assert.Contains(t, rawBody, `"models":[]`)
	}
}

func TestUpdateRequestPluginInstancesPrunesDeletedChannelBindings(t *testing.T) {
	db := setupRequestPluginControllerDB(t)

	plugin, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "rp-prune-test", name: "Prune Test", version: "1.0.0", author: {name: "Test"}};
export function ingress() { return {action: "continue"}; }`, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })

	initialJSON := `[
		{"id":"pi_keep","name":"Keep","plugin":"rp-prune-test","enabled":true,"global":false,"groups":[],"models":[],"config":{}},
		{"id":"pi_del","name":"Delete Me","plugin":"rp-prune-test","enabled":true,"global":false,"groups":[],"models":[],"config":{}}
	]`
	require.NoError(t, model.UpdateOption(request_plugin_setting.InstancesOption, initialJSON))

	baseURL := "https://example.com"
	setting1 := `{"system_prompt":"keep prompt","proxy":"http://127.0.0.1:7890","request_plugins":["pi_keep","pi_del"]}`
	setting2 := `{"system_prompt":"only deleted","request_plugins":["pi_del"]}`
	setting3 := `{"system_prompt":"untouched"}`
	ch1 := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "ch1", Key: "sk-1", BaseURL: &baseURL, Models: "gpt-4o", Group: "default", Setting: &setting1}
	ch2 := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "ch2", Key: "sk-2", BaseURL: &baseURL, Models: "gpt-4o", Group: "default", Setting: &setting2}
	ch3 := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "ch3", Key: "sk-3", BaseURL: &baseURL, Models: "gpt-4o", Group: "default", Setting: &setting3}
	require.NoError(t, db.Create(&ch1).Error)
	require.NoError(t, db.Create(&ch2).Error)
	require.NoError(t, db.Create(&ch3).Error)

	// Delete pi_del by saving only pi_keep.
	body := `{"instances":[{"id":"pi_keep","name":"Keep","plugin":"rp-prune-test","enabled":true,"global":false,"groups":[],"models":[],"config":{}}]}`
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/instances", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateRequestPluginInstances(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var resp struct {
		Success bool `json:"success"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &resp))
	require.True(t, resp.Success)

	var got1, got2, got3 model.Channel
	require.NoError(t, db.First(&got1, ch1.Id).Error)
	require.NoError(t, db.First(&got2, ch2.Id).Error)
	require.NoError(t, db.First(&got3, ch3.Id).Error)

	assert.Equal(t, []string{"pi_keep"}, got1.GetSetting().RequestPlugins)
	assert.Equal(t, "keep prompt", got1.GetSetting().SystemPrompt)
	assert.Equal(t, "http://127.0.0.1:7890", got1.GetSetting().Proxy)

	assert.Empty(t, got2.GetSetting().RequestPlugins)
	assert.Equal(t, "only deleted", got2.GetSetting().SystemPrompt)
	require.NotNil(t, got2.Setting)
	assert.NotContains(t, *got2.Setting, "request_plugins")

	assert.Equal(t, "untouched", got3.GetSetting().SystemPrompt)
}

func TestUpdateChannelPrunesPreExistingStaleRequestPluginBindings(t *testing.T) {
	db := setupRequestPluginControllerDB(t)

	plugin, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "rp-ch-stale", name: "Stale Check", version: "1.0.0", author: {name: "Test"}};
export function ingress() { return {action: "continue"}; }`, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })

	require.NoError(t, model.UpdateOption(
		request_plugin_setting.InstancesOption,
		`[{"id":"pi_keep","name":"Keep","plugin":"rp-ch-stale","enabled":true,"global":false,"groups":[],"models":[],"config":{}}]`,
	))

	baseURL := "https://example.com"
	staleSetting := `{"system_prompt":"orig","request_plugins":["pi_keep","pi_deleted"]}`
	ch := model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "Before Rename",
		Key:     "sk-secret",
		BaseURL: &baseURL,
		Models:  "gpt-4o",
		Group:   "default",
		Setting: &staleSetting,
	}
	require.NoError(t, db.Create(&ch).Error)

	// Editing an unrelated field while resubmitting the stale pre-existing ID succeeds and prunes pi_deleted.
	updateBody, err := json.Marshal(map[string]any{
		"id":       ch.Id,
		"type":     constant.ChannelTypeOpenAI,
		"name":     "After Rename",
		"base_url": baseURL,
		"models":   "gpt-4o",
		"group":    "default",
		"setting":  staleSetting,
	})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/channel/", strings.NewReader(string(updateBody)))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", 1)
	c.Set("role", common.RoleRootUser)
	UpdateChannel(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var okResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &okResp))
	require.True(t, okResp.Success, "expected stale pre-existing binding to be pruned, got message=%q", okResp.Message)

	var updated model.Channel
	require.NoError(t, db.First(&updated, ch.Id).Error)
	assert.Equal(t, "After Rename", updated.Name)
	assert.Equal(t, []string{"pi_keep"}, updated.GetSetting().RequestPlugins)

	// Submitting a brand-new unknown request plugin ID must still be rejected.
	badSetting := `{"request_plugins":["pi_keep","pi_brand_new_unknown"]}`
	badBody, err := json.Marshal(map[string]any{
		"id":       ch.Id,
		"type":     constant.ChannelTypeOpenAI,
		"name":     "Should Fail",
		"base_url": baseURL,
		"models":   "gpt-4o",
		"group":    "default",
		"setting":  badSetting,
	})
	require.NoError(t, err)
	recorder2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(recorder2)
	c2.Request = httptest.NewRequest(http.MethodPut, "/api/channel/", strings.NewReader(string(badBody)))
	c2.Request.Header.Set("Content-Type", "application/json")
	c2.Set("id", 1)
	c2.Set("role", common.RoleRootUser)
	UpdateChannel(c2)

	var badResp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(recorder2.Body.Bytes(), &badResp))
	assert.False(t, badResp.Success)
	assert.Contains(t, badResp.Message, "pi_brand_new_unknown")
}

func TestUpdateRequestPluginInstancesPrunesDBAddedIDsMissedByMemoryCache(t *testing.T) {
	db := setupRequestPluginControllerDB(t)

	plugin, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "rp-prune-db", name: "Prune DB", version: "1.0.0", author: {name: "Test"}};
export function ingress() { return {action: "continue"}; }`, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })

	// Local memory only knows about pi_keep, while another node wrote pi_remote into DB.
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: `[{"id":"pi_keep","name":"Keep","plugin":"rp-prune-db","enabled":true,"global":false,"groups":[],"models":[],"config":{}}]`,
	}))
	dbOption := model.Option{
		Key: request_plugin_setting.InstancesOption,
		Value: `[
			{"id":"pi_keep","name":"Keep","plugin":"rp-prune-db","enabled":true,"global":false,"groups":[],"models":[],"config":{}},
			{"id":"pi_remote","name":"Remote Node Policy","plugin":"rp-prune-db","enabled":true,"global":false,"groups":[],"models":[],"config":{}}
		]`,
	}
	require.NoError(t, db.Create(&dbOption).Error)

	baseURL := "https://example.com"
	// Include a large integer & nested object to ensure json.RawMessage preserves them verbatim.
	setting := `{"system_prompt":"orig","custom_large_id":9007199254740993,"nested":{"k":1},"request_plugins":["pi_keep","pi_remote"]}`
	ch := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "remote-ch", Key: "sk-1", BaseURL: &baseURL, Models: "gpt-4o", Group: "default", Setting: &setting}
	require.NoError(t, db.Create(&ch).Error)

	body := `{"instances":[{"id":"pi_keep","name":"Keep","plugin":"rp-prune-db","enabled":true,"global":false,"groups":[],"models":[],"config":{}}]}`
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/instances", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateRequestPluginInstances(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var updated model.Channel
	require.NoError(t, db.First(&updated, ch.Id).Error)
	assert.Equal(t, []string{"pi_keep"}, updated.GetSetting().RequestPlugins)
	require.NotNil(t, updated.Setting)
	assert.Contains(t, *updated.Setting, "9007199254740993")
	assert.Contains(t, *updated.Setting, `"nested":{"k":1}`)
}

func TestUpdateChannelNonRootChannelWriteAdminWithStaleRequestPlugin(t *testing.T) {
	db := setupRequestPluginControllerDB(t)
	require.False(t, authz.Can(2, common.RoleAdminUser, authz.ChannelSensitiveWrite))

	plugin, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "rp-nonroot", name: "NonRoot", version: "1.0.0", author: {name: "Test"}};
export function ingress() { return {action: "continue"}; }`, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })

	require.NoError(t, model.UpdateOption(
		request_plugin_setting.InstancesOption,
		`[{"id":"pi_keep","name":"Keep","plugin":"rp-nonroot","enabled":true,"global":false,"groups":[],"models":[],"config":{}}]`,
	))

	baseURL := "https://example.com"
	staleSetting := `{"system_prompt":"orig","request_plugins":["pi_keep","pi_deleted"]}`
	ch := model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "Before NonRoot Rename",
		Key:     "sk-secret",
		BaseURL: &baseURL,
		Models:  "gpt-4o",
		Group:   "default",
		Setting: &staleSetting,
	}
	require.NoError(t, db.Create(&ch).Error)

	// 1. Echoing origin setting verbatim while renaming succeeds for ChannelWrite-only admin.
	renameBody, err := json.Marshal(map[string]any{
		"id":       ch.Id,
		"type":     constant.ChannelTypeOpenAI,
		"name":     "After NonRoot Rename",
		"base_url": baseURL,
		"models":   "gpt-4o",
		"group":    "default",
		"setting":  staleSetting,
	})
	require.NoError(t, err)
	rec1 := httptest.NewRecorder()
	c1, _ := gin.CreateTestContext(rec1)
	c1.Request = httptest.NewRequest(http.MethodPut, "/api/channel/", strings.NewReader(string(renameBody)))
	c1.Request.Header.Set("Content-Type", "application/json")
	c1.Set("id", 2)
	c1.Set("role", common.RoleAdminUser)
	UpdateChannel(c1)

	var resp1 struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(rec1.Body.Bytes(), &resp1))
	require.True(t, resp1.Success, "verbatim echo of origin setting with stale ID must succeed for ChannelWrite-only admin, got message=%q", resp1.Message)

	var afterRename model.Channel
	require.NoError(t, db.First(&afterRename, ch.Id).Error)
	assert.Equal(t, "After NonRoot Rename", afterRename.Name)
	assert.Equal(t, []string{"pi_keep"}, afterRename.GetSetting().RequestPlugins)

	// 2. Modifying setting content (e.g. system_prompt) must still be rejected for ChannelWrite-only admin.
	tamperedSetting := `{"system_prompt":"hacked","request_plugins":["pi_keep"]}`
	tamperedBody, err := json.Marshal(map[string]any{
		"id":       ch.Id,
		"type":     constant.ChannelTypeOpenAI,
		"name":     "Should Reject",
		"base_url": baseURL,
		"models":   "gpt-4o",
		"group":    "default",
		"setting":  tamperedSetting,
	})
	require.NoError(t, err)
	rec2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(rec2)
	c2.Request = httptest.NewRequest(http.MethodPut, "/api/channel/", strings.NewReader(string(tamperedBody)))
	c2.Request.Header.Set("Content-Type", "application/json")
	c2.Set("id", 2)
	c2.Set("role", common.RoleAdminUser)
	UpdateChannel(c2)

	var resp2 struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(rec2.Body.Bytes(), &resp2))
	assert.False(t, resp2.Success)
	assert.Contains(t, resp2.Message, "Unauthorized")
}
