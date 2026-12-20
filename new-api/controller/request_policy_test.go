package controller

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func setupRequestPolicyControllerTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	originalDB := model.DB
	originalLanguage := common.DefaultLanguage
	common.OptionMapRWMutex.Lock()
	originalOptionMap := maps.Clone(common.OptionMap)
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMapRWMutex.Unlock()

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&model.Option{}, &model.SystemTask{}))
	model.DB = database

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: "[]",
	}))

	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
		common.DefaultLanguage = originalLanguage
		common.OptionMapRWMutex.Lock()
		common.OptionMap = originalOptionMap
		common.OptionMapRWMutex.Unlock()
		model.DB = originalDB
	})
}

func patchRequestPolicy(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPatch, "/api/option/request_policy", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateRequestPolicy(c)
	return recorder
}

func TestUpdateRequestPolicyBridgesLegacySensitiveWordOptions(t *testing.T) {
	setupRequestPolicyControllerTest(t)
	common.DefaultLanguage = "zh-CN"

	// Seed an existing unrelated request plugin instance and verify it stays intact.
	existing := `[{"id":"rp_keep0001","name":"Keep Redact","plugin":"request-redact","enabled":true,"global":true,"groups":[],"models":[],"config":{"rules":[{"pattern":"secret"}],"replacement":"[REDACTED]","replies":false}}]`
	require.NoError(t, model.UpdateOption(request_plugin_setting.InstancesOption, existing))

	// 1. Enabling sensitive word filtering creates a global request-filter instance while keeping unrelated instances.
	res := patchRequestPolicy(t, `{"options":{"CheckSensitiveEnabled":"true","CheckSensitiveOnPromptEnabled":"true","SensitiveWords":"bad\nworse"}}`)
	require.Equal(t, http.StatusOK, res.Code, res.Body.String())
	assert.True(t, gjson.GetBytes(res.Body.Bytes(), "success").Bool())

	instances := request_plugin_setting.GetInstances()
	require.Len(t, instances, 2)
	assert.Equal(t, "rp_keep0001", instances[0].ID)
	assert.Equal(t, "request-redact", instances[0].Plugin)

	filter := instances[1]
	assert.Regexp(t, `^rp_[a-z2-7]{8}$`, filter.ID)
	assert.Equal(t, "敏感词", filter.Name)
	assert.Equal(t, "request-filter", filter.Plugin)
	assert.True(t, filter.Enabled)
	assert.True(t, filter.Global)
	assert.Empty(t, filter.Groups)
	assert.Empty(t, filter.Models)
	assert.Equal(t, "bad\nworse", gjson.GetBytes(filter.Config, "keywords").Str)
	assert.False(t, gjson.GetBytes(filter.Config, "keywordsCaseSensitive").Bool())
	assert.False(t, gjson.GetBytes(filter.Config, "replies").Bool())

	// 2. Turning CheckSensitiveEnabled off disables the instance while preserving its ID and keywords.
	filterID := filter.ID
	res = patchRequestPolicy(t, `{"options":{"CheckSensitiveEnabled":"false"}}`)
	require.Equal(t, http.StatusOK, res.Code, res.Body.String())

	instances = request_plugin_setting.GetInstances()
	require.Len(t, instances, 2)
	assert.Equal(t, filterID, instances[1].ID)
	assert.False(t, instances[1].Enabled)
	assert.Equal(t, "bad\nworse", gjson.GetBytes(instances[1].Config, "keywords").Str)

	// 3. Re-enabling with CheckSensitiveEnabled alone (single-switch toggle) turns it back on.
	res = patchRequestPolicy(t, `{"options":{"CheckSensitiveEnabled":"true","StopOnSensitiveEnabled":"true"}}`)
	require.Equal(t, http.StatusOK, res.Code, res.Body.String())

	instances = request_plugin_setting.GetInstances()
	require.Len(t, instances, 2)
	assert.Equal(t, filterID, instances[1].ID)
	assert.True(t, instances[1].Enabled)
	assert.True(t, gjson.GetBytes(instances[1].Config, "replies").Bool())
	assert.Equal(t, "bad\nworse", gjson.GetBytes(instances[1].Config, "keywords").Str)
}

func TestUpdateRequestPolicyRejectsUnknownAndInvalidOptions(t *testing.T) {
	setupRequestPolicyControllerTest(t)

	// Unknown option key is still rejected with 400 and "not a request policy option".
	res := patchRequestPolicy(t, `{"options":{"UnknownOption":"true"}}`)
	assert.Equal(t, http.StatusBadRequest, res.Code)
	assert.False(t, gjson.GetBytes(res.Body.Bytes(), "success").Bool())
	assert.Contains(t, gjson.GetBytes(res.Body.Bytes(), "message").Str, "not a request policy option: UnknownOption")
	assert.Empty(t, request_plugin_setting.GetInstances())

	// Mixed payload with an unknown policy option does not write request-filter instances.
	res = patchRequestPolicy(t, `{"options":{"CheckSensitiveEnabled":"true","SensitiveWords":"blocked","UnknownOption":"true"}}`)
	assert.Equal(t, http.StatusBadRequest, res.Code)
	assert.Contains(t, gjson.GetBytes(res.Body.Bytes(), "message").Str, "not a request policy option: UnknownOption")
	assert.Empty(t, request_plugin_setting.GetInstances())

	// Malformed boolean value on legacy sensitive option is rejected cleanly.
	res = patchRequestPolicy(t, `{"options":{"CheckSensitiveEnabled":"not-a-bool"}}`)
	assert.Equal(t, http.StatusBadRequest, res.Code)
	assert.Empty(t, request_plugin_setting.GetInstances())
}
