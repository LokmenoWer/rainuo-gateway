package controller

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestApplyDefaultPoolChannelSettings(t *testing.T) {
	t.Run("fills priority 10, auto_ban 0, and upstream auto-sync defaults for Sub2API channel when omitted", func(t *testing.T) {
		ch := &model.Channel{Type: constant.ChannelTypeSub2API}
		applyDefaultPoolChannelSettings(ch)
		require.NotNil(t, ch.Priority)
		require.NotNil(t, ch.AutoBan)
		assert.Equal(t, int64(10), *ch.Priority)
		assert.Equal(t, 0, *ch.AutoBan)

		settings := ch.GetOtherSettings()
		assert.True(t, settings.UpstreamModelUpdateCheckEnabled)
		assert.True(t, settings.UpstreamModelUpdateAutoSyncEnabled)
	})

	t.Run("preserves explicit priority, auto_ban, and upstream sync flags when caller specifies them", func(t *testing.T) {
		ch := &model.Channel{
			Type:          constant.ChannelTypeSub2API,
			Priority:      common.GetPointer(int64(25)),
			AutoBan:       common.GetPointer(1),
			OtherSettings: `{"upstream_model_update_check_enabled":false,"upstream_model_update_auto_sync_enabled":false}`,
		}
		applyDefaultPoolChannelSettings(ch)
		assert.Equal(t, int64(25), *ch.Priority)
		assert.Equal(t, 1, *ch.AutoBan)
		settings := ch.GetOtherSettings()
		assert.False(t, settings.UpstreamModelUpdateCheckEnabled)
		assert.False(t, settings.UpstreamModelUpdateAutoSyncEnabled)
	})

	t.Run("ignores non-Sub2API channels", func(t *testing.T) {
		ch := &model.Channel{Type: constant.ChannelTypeOpenAI}
		applyDefaultPoolChannelSettings(ch)
		assert.Nil(t, ch.Priority)
		assert.Nil(t, ch.AutoBan)
	})
}

func TestOverriddenStickySessionHeaders(t *testing.T) {
	assert.Nil(t, OverriddenStickySessionHeaders(nil))
	assert.Nil(t, OverriddenStickySessionHeaders(map[string]any{
		`re:(?i)^(session[-_]id|conversation_id)$`: "",
		"X-Custom-Header":                          "custom",
		"session_id":                               "{client_header:session_id}",
	}))
	assert.Equal(t, []string{"conversation_id", "session_id"}, OverriddenStickySessionHeaders(map[string]any{
		"Session_ID":      "static-session",
		"conversation_id": "{client_header:other_header}",
		"X-Custom-Header": "custom",
	}))
}

func TestChannelOtherSettingsSecretEncryptionAndRedaction(t *testing.T) {
	prevSecret := common.CryptoSecret
	common.CryptoSecret = "pool-secret-test-key"
	t.Cleanup(func() { common.CryptoSecret = prevSecret })

	ch := &model.Channel{
		Type:          constant.ChannelTypeSub2API,
		OtherSettings: `{"sub2api_group_id":2,"sub2api_admin_url":"http://127.0.0.1:8080///","sub2api_admin_api_key":"s2a-admin-secret"}`,
	}
	require.NoError(t, protectChannelOtherSettingsSecrets(ch, nil))

	stored := ch.GetOtherSettings()
	assert.Equal(t, "http://127.0.0.1:8080", stored.Sub2APIAdminURL)
	assert.Empty(t, stored.Sub2APIAdminAPIKey)
	assert.NotEmpty(t, stored.Sub2APIAdminAPIKeyEncrypted)
	assert.NotContains(t, stored.Sub2APIAdminAPIKeyEncrypted, "s2a-admin-secret")
	assert.True(t, stored.Sub2APIAdminAPIKeySet)

	decrypted, err := common.DecryptSecret(stored.Sub2APIAdminAPIKeyEncrypted)
	require.NoError(t, err)
	assert.Equal(t, "s2a-admin-secret", decrypted)

	// Forged client-supplied ciphertext on channel creation must be stripped.
	forgedCreate := &model.Channel{
		Type:          constant.ChannelTypeSub2API,
		OtherSettings: `{"sub2api_admin_api_key_encrypted":"forged-ciphertext","sub2api_admin_api_key_set":true}`,
	}
	require.NoError(t, protectChannelOtherSettingsSecrets(forgedCreate, nil))
	assert.Empty(t, forgedCreate.GetOtherSettings().Sub2APIAdminAPIKeyEncrypted)
	assert.False(t, forgedCreate.GetOtherSettings().Sub2APIAdminAPIKeySet)

	// Updating without resending the secret keeps the encrypted secret from origin
	// and ignores any client-supplied ciphertext replacement attempt.
	updated := &model.Channel{
		Type:          constant.ChannelTypeSub2API,
		OtherSettings: `{"sub2api_group_id":5,"sub2api_admin_url":"http://127.0.0.1:8080/","sub2api_admin_api_key_encrypted":"forged-replacement"}`,
	}
	require.NoError(t, protectChannelOtherSettingsSecrets(updated, ch))
	assert.Equal(t, "http://127.0.0.1:8080", updated.GetOtherSettings().Sub2APIAdminURL)
	assert.Equal(t, stored.Sub2APIAdminAPIKeyEncrypted, updated.GetOtherSettings().Sub2APIAdminAPIKeyEncrypted)

	// clearChannelInfo redacts ciphertext and plaintext while keeping sub2api_admin_api_key_set=true.
	apiCopy := *updated
	clearChannelInfo(&apiCopy)
	redacted := apiCopy.GetOtherSettings()
	assert.Empty(t, redacted.Sub2APIAdminAPIKey)
	assert.Empty(t, redacted.Sub2APIAdminAPIKeyEncrypted)
	assert.True(t, redacted.Sub2APIAdminAPIKeySet)
	assert.Equal(t, int64(5), redacted.Sub2APIGroupID)
}

func setupPoolControllerTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:pool_ctrl_%d?mode=memory&cache=shared", time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Log{}, &model.AuditLog{}, &model.UserSubscription{}, &model.ContextRecord{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Quota: 1000000}).Error)

	origDB := model.DB
	origLogDB := model.LOG_DB
	origRedis := common.RedisEnabled
	model.DB = db
	model.LOG_DB = db
	common.RedisEnabled = false
	t.Cleanup(func() {
		model.DB = origDB
		model.LOG_DB = origLogDB
		common.RedisEnabled = origRedis
	})
	return db
}

func TestSub2APIAutoModelSyncPricingGuard(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupPoolControllerTestDB(t)

	// Ensure "priced-pool-model" has explicit pricing while "unpriced-pool-model-xyz" does not.
	origRatios := ratio_setting.GetModelRatioCopy()
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"priced-pool-model":1.5}`))
	t.Cleanup(func() {
		b, _ := json.Marshal(origRatios)
		_ = ratio_setting.UpdateModelRatioByJSONString(string(b))
	})

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/models", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"priced-pool-model"},{"id":"unpriced-pool-model-xyz"}]}`))
	}))
	defer upstream.Close()

	ch := &model.Channel{
		Name:    "sub2api-sync-test",
		Type:    constant.ChannelTypeSub2API,
		Status:  common.ChannelStatusEnabled,
		Key:     "sk-bridge",
		BaseURL: common.GetPointer(upstream.URL),
		Group:   "default",
		Models:  "",
	}
	applyDefaultPoolChannelSettings(ch)
	require.NoError(t, db.Create(ch).Error)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", ch.Id)}}
	c.Request = httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/pool/channels/%d/sync-models", ch.Id), nil)
	c.Set("id", 1)
	c.Set("role", common.RoleRootUser)

	SyncPoolChannelModels(c)
	require.Equal(t, http.StatusOK, w.Code)

	var resp struct {
		Success bool `json:"success"`
		Data    struct {
			Models          string   `json:"models"`
			AutoAddedModels int      `json:"auto_added_models"`
			UnpricedModels  []string `json:"unpriced_models"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	require.True(t, resp.Success)
	assert.Equal(t, "priced-pool-model", resp.Data.Models)
	assert.Equal(t, 1, resp.Data.AutoAddedModels)
	assert.Equal(t, []string{"unpriced-pool-model-xyz"}, resp.Data.UnpricedModels)

	// Verify DB persisted only the priced model onto channel.Models while keeping
	// the unpriced model in UpstreamModelUpdateLastDetectedModels for review.
	var stored model.Channel
	require.NoError(t, db.First(&stored, ch.Id).Error)
	assert.Equal(t, "priced-pool-model", stored.Models)
	assert.Equal(t, []string{"unpriced-pool-model-xyz"}, stored.GetOtherSettings().UpstreamModelUpdateLastDetectedModels)
}

func TestPoolControllerMultiInstanceAccountActionsAndAudit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupPoolControllerTestDB(t)
	prevSecret := common.CryptoSecret
	common.CryptoSecret = "ctrl-pool-secret"
	t.Cleanup(func() { common.CryptoSecret = prevSecret })

	var testedModels []string
	s2aOne := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			w.WriteHeader(http.StatusOK)
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"pool-inst-1","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[{"id":101,"name":"acc-inst-1","platform":"openai","type":"oauth","status":"error","error_message":"401","schedulable":false,"group_ids":[2]}]}}`))
		case "/api/v1/admin/accounts/usage/batch":
			_, _ = w.Write([]byte(`{"code":0,"data":{"usage":{},"errors":{}}}`))
		case "/api/v1/admin/ops/account-availability":
			_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":false}}`))
		case "/api/v1/admin/accounts/101/clear-error":
			if r.Header.Get("x-api-key") != "key-inst-1" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"id":101,"name":"acc-inst-1","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[2]}}`))
		case "/api/v1/admin/accounts/101/models":
			if r.Header.Get("x-api-key") != "key-inst-1" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":"gpt-image-2","display_name":"GPT Image 2"},{"id":"gpt-6.1-sol","display_name":"GPT 6.1 Sol"},{"id":"gpt-6-astra","display_name":"GPT 6 Astra"},{"id":"gpt-6.1-sol","display_name":"Duplicate"}]}`))
		case "/api/v1/admin/accounts/101/test":
			if r.Header.Get("x-api-key") != "key-inst-1" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			var body struct {
				ModelID string `json:"model_id"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			testedModels = append(testedModels, body.ModelID)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprintf(w, "data: {\"type\":\"test_start\",\"model\":%q}\n\n", body.ModelID)
			_, _ = w.Write([]byte("data: {\"type\":\"content\",\"text\":\"pong\"}\n\n"))
			_, _ = w.Write([]byte("data: {\"type\":\"test_complete\",\"success\":true}\n\n"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer s2aOne.Close()

	s2aTwo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			w.WriteHeader(http.StatusOK)
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":9,"name":"pool-inst-2","platform":"anthropic","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[{"id":202,"name":"acc-inst-2","platform":"anthropic","type":"oauth","status":"active","schedulable":true,"group_ids":[9]}]}}`))
		case "/api/v1/admin/accounts/usage/batch":
			_, _ = w.Write([]byte(`{"code":0,"data":{"usage":{},"errors":{}}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer s2aTwo.Close()

	ch1 := &model.Channel{
		Name:    "pool-ch-1",
		Type:    constant.ChannelTypeSub2API,
		Status:  common.ChannelStatusEnabled,
		BaseURL: common.GetPointer(s2aOne.URL),
	}
	ch2 := &model.Channel{
		Name:    "pool-ch-2",
		Type:    constant.ChannelTypeSub2API,
		Status:  common.ChannelStatusEnabled,
		BaseURL: common.GetPointer(s2aTwo.URL),
	}
	require.NoError(t, db.Create(ch1).Error)
	require.NoError(t, db.Create(ch2).Error)

	// Configure both channels with distinct Sub2API admin instances via UpdatePoolChannelConfig.
	for _, tc := range []struct {
		id       int
		groupID  int64
		adminURL string
		adminKey string
	}{
		{id: ch1.Id, groupID: 2, adminURL: s2aOne.URL, adminKey: "key-inst-1"},
		{id: ch2.Id, groupID: 9, adminURL: s2aTwo.URL, adminKey: "key-inst-2"},
	} {
		body, _ := json.Marshal(map[string]any{
			"sub2api_group_id":      tc.groupID,
			"sub2api_admin_url":     tc.adminURL,
			"sub2api_admin_api_key": tc.adminKey,
		})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", tc.id)}}
		c.Request = httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/pool/channels/%d/config", tc.id), bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", 1)
		c.Set("role", common.RoleRootUser)
		UpdatePoolChannelConfig(c)
		require.Equal(t, http.StatusOK, w.Code)
		// Never echo the admin API key back in the response!
		assert.NotContains(t, w.Body.String(), tc.adminKey)
	}

	// Verify GetPoolStatus groups both Sub2API instances separately.
	wStatus := httptest.NewRecorder()
	cStatus, _ := gin.CreateTestContext(wStatus)
	cStatus.Request = httptest.NewRequest(http.MethodGet, "/api/pool/status", nil)
	GetPoolStatus(cStatus)
	require.Equal(t, http.StatusOK, wStatus.Code)
	var statusResp struct {
		Success bool `json:"success"`
		Data    struct {
			Configured bool                 `json:"configured"`
			Instances  []poolInstanceStatus `json:"instances"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wStatus.Body.Bytes(), &statusResp))
	require.True(t, statusResp.Success)
	assert.True(t, statusResp.Data.Configured)
	require.Len(t, statusResp.Data.Instances, 2)
	assert.Equal(t, "acc-inst-1", statusResp.Data.Instances[0].Accounts[0].Name)
	assert.Equal(t, "acc-inst-2", statusResp.Data.Instances[1].Accounts[0].Name)

	// Execute clear-error on account #101 of instance 1 and verify audit log is written.
	actBody, _ := json.Marshal(map[string]any{"channel_id": ch1.Id})
	wAct := httptest.NewRecorder()
	cAct, _ := gin.CreateTestContext(wAct)
	cAct.Params = gin.Params{
		{Key: "id", Value: "101"},
		{Key: "action", Value: "clear-error"},
	}
	cAct.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/101/clear-error", bytes.NewReader(actBody))
	cAct.Request.Header.Set("Content-Type", "application/json")
	cAct.Set("id", 1)
	cAct.Set("role", common.RoleRootUser)
	PostPoolAccountAction(cAct)
	require.Equal(t, http.StatusOK, wAct.Code)

	var auditCount int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "pool.account_action").Count(&auditCount).Error)
	assert.Equal(t, int64(1), auditCount)

	// Fetch selectable models for account #101 via instance_key routing.
	wModels := httptest.NewRecorder()
	cModels, _ := gin.CreateTestContext(wModels)
	cModels.Params = gin.Params{{Key: "id", Value: "101"}}
	cModels.Request = httptest.NewRequest(http.MethodGet, "/api/pool/accounts/101/models?instance_key="+strings.ToLower(s2aOne.URL), nil)
	cModels.Set("id", 1)
	cModels.Set("role", common.RoleRootUser)
	GetPoolAccountModels(cModels)
	require.Equal(t, http.StatusOK, wModels.Code)

	var modelsResp struct {
		Success bool                          `json:"success"`
		Data    []service.Sub2APIAccountModel `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wModels.Body.Bytes(), &modelsResp))
	require.True(t, modelsResp.Success)
	require.Len(t, modelsResp.Data, 3)
	assert.Equal(t, "gpt-image-2", modelsResp.Data[0].ID)
	assert.Equal(t, "gpt-6.1-sol", modelsResp.Data[1].ID)
	assert.Equal(t, "gpt-6-astra", modelsResp.Data[2].ID)

	// Execute test with an explicit model_id and verify upstream receives it + audit log records it.
	explicitTestBody, _ := json.Marshal(map[string]any{"channel_id": ch1.Id, "model_id": "gpt-6-astra"})
	wExplicitTest := httptest.NewRecorder()
	cExplicitTest, _ := gin.CreateTestContext(wExplicitTest)
	cExplicitTest.Params = gin.Params{
		{Key: "id", Value: "101"},
		{Key: "action", Value: "test"},
	}
	cExplicitTest.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/101/test", bytes.NewReader(explicitTestBody))
	cExplicitTest.Request.Header.Set("Content-Type", "application/json")
	cExplicitTest.Set("id", 1)
	cExplicitTest.Set("role", common.RoleRootUser)
	PostPoolAccountAction(cExplicitTest)
	require.Equal(t, http.StatusOK, wExplicitTest.Code)

	var testActionResp struct {
		Success bool                               `json:"success"`
		Data    service.Sub2APIAccountActionResult `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wExplicitTest.Body.Bytes(), &testActionResp))
	require.True(t, testActionResp.Success)
	assert.True(t, testActionResp.Data.Success)
	assert.Equal(t, "gpt-6-astra", testActionResp.Data.Model)
	assert.Equal(t, "pong", testActionResp.Data.Output)

	var latestAudit model.AuditLog
	require.NoError(t, db.Where("action = ?", "pool.account_action").Order("id DESC").First(&latestAudit).Error)
	require.NotNil(t, latestAudit.Other.Op)
	assert.Equal(t, json.RawMessage(`"gpt-6-astra"`), latestAudit.Other.Op.Params["model_id"])

	// Execute test with empty model_id: should auto-select first non-image text model ("gpt-6.1-sol").
	autoTestBody, _ := json.Marshal(map[string]any{"channel_id": ch1.Id})
	wAutoTest := httptest.NewRecorder()
	cAutoTest, _ := gin.CreateTestContext(wAutoTest)
	cAutoTest.Params = gin.Params{
		{Key: "id", Value: "101"},
		{Key: "action", Value: "test"},
	}
	cAutoTest.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/101/test", bytes.NewReader(autoTestBody))
	cAutoTest.Request.Header.Set("Content-Type", "application/json")
	cAutoTest.Set("id", 1)
	cAutoTest.Set("role", common.RoleRootUser)
	PostPoolAccountAction(cAutoTest)
	require.Equal(t, http.StatusOK, wAutoTest.Code)
	assert.Equal(t, []string{"gpt-6-astra", "gpt-6.1-sol"}, testedModels)
}

func TestRelayPreservesNormalizedSub2APIErrorWhenRetryFindsNoFallback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	if pmCfg, ok := config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting); ok && pmCfg != nil {
		prevEnabled := pmCfg.Enabled
		pmCfg.Enabled = false
		t.Cleanup(func() { pmCfg.Enabled = prevEnabled })
	}
	db := setupPoolControllerTestDB(t)
	service.InitHttpClient()

	prevRetry := common.RetryTimes
	prevMemCache := common.MemoryCacheEnabled
	prevSecret := common.CryptoSecret
	prevModelRatio := ratio_setting.GetModelRatioCopy()
	common.RetryTimes = 1
	common.MemoryCacheEnabled = true
	common.CryptoSecret = "relay-pool-retry-secret"
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"pool-only-model":0}`))
	service.ClearPoolSnapshotsForTest()
	service.ClearPoolCircuitBreakersForTest()
	t.Cleanup(func() {
		common.RetryTimes = prevRetry
		common.MemoryCacheEnabled = prevMemCache
		common.CryptoSecret = prevSecret
		rawRatio, _ := json.Marshal(prevModelRatio)
		_ = ratio_setting.UpdateModelRatioByJSONString(string(rawRatio))
		service.ClearPoolSnapshotsForTest()
		service.ClearPoolCircuitBreakersForTest()
	})

	upstreamHits := 0
	s2a := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/chat/completions":
			upstreamHits++
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Retry-After", "25")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"type":"rate_limit_error","message":"All available accounts are currently rate-limited. Please try again later."}}`))
		case "/health":
			w.WriteHeader(http.StatusOK)
		case "/api/v1/admin/ops/account-availability":
			_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":true,"group":{"7":{"group_id":7,"group_name":"pool-7","total_accounts":2,"available_count":0,"rate_limit_count":2}}}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer s2a.Close()

	poolCh := &model.Channel{
		Name:          "pool-only-ch",
		Type:          constant.ChannelTypeSub2API,
		Key:           "s2a-key",
		Status:        common.ChannelStatusEnabled,
		BaseURL:       common.GetPointer(s2a.URL),
		Models:        "pool-only-model",
		Group:         "default",
		Priority:      common.GetPointer(int64(10)),
		AutoBan:       common.GetPointer(0),
		OtherSettings: fmt.Sprintf(`{"sub2api_group_id":7,"sub2api_admin_url":%q,"sub2api_admin_api_key":"adm-key"}`, s2a.URL),
	}
	require.NoError(t, protectChannelOtherSettingsSecrets(poolCh, nil))
	require.NoError(t, db.Create(poolCh).Error)
	require.NoError(t, poolCh.AddAbilities(db))
	model.InitChannelCache()

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	reqBody := []byte(`{"model":"pool-only-model","messages":[{"role":"user","content":"hi"}]}`)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(reqBody))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(common.RequestIdKey, "req-pool-only-429")
	common.SetContextKey(c, constant.ContextKeyUserId, 1)
	common.SetContextKey(c, constant.ContextKeyTokenUnlimited, true)
	common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
	common.SetContextKey(c, constant.ContextKeyTokenGroup, "default")
	common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "pool-only-model")
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, poolCh, "pool-only-model"))

	Relay(c, types.RelayFormatOpenAI)

	assert.Equal(t, 1, upstreamHits, "reactive snapshot refresh should skip retrying the exhausted pool channel")
	assert.Equal(t, http.StatusTooManyRequests, w.Code)
	assert.Equal(t, "25", w.Header().Get("Retry-After"))
	assert.Contains(t, w.Body.String(), "Upstream model capacity is temporarily rate-limited. Please retry later.")
	assert.NotContains(t, w.Body.String(), "All available accounts are currently rate-limited")
	assert.NotContains(t, w.Body.String(), "get_channel_failed")
}

func TestImportPoolAccountsControllerAndAuditSecurity(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupPoolControllerTestDB(t)
	prevSecret := common.CryptoSecret
	common.CryptoSecret = "ctrl-import-secret"
	t.Cleanup(func() { common.CryptoSecret = prevSecret })

	const (
		secretAccessToken  = "eyJ-secret-access-token-987654321"
		secretRefreshToken = "rt-secret-refresh-token-123456789"
		secretIDToken      = "id-secret-id-token-abcdefg"
	)

	var importCalls int
	var lastForwardedBody map[string]any
	s2a := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			w.WriteHeader(http.StatusOK)
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[{"id":10,"name":"existing@example.com","platform":"openai","type":"oauth","status":"active","schedulable":true,"proxy_id":55,"group_ids":[2]}]}}`))
		case "/api/v1/admin/ops/account-availability":
			_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":false}}`))
		case "/api/v1/admin/accounts/import/codex-session":
			if r.Header.Get("x-api-key") != "adm-import-key" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			importCalls++
			_ = json.NewDecoder(r.Body).Decode(&lastForwardedBody)
			_, _ = w.Write([]byte(`{"code":0,"data":{"total":1,"created":1,"items":[{"index":1,"name":"fresh@example.com","action":"created","account_id":301,"message":"imported ` + secretAccessToken + `"}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer s2a.Close()

	ch := &model.Channel{
		Name:          "pool-import-ch",
		Type:          constant.ChannelTypeSub2API,
		Status:        common.ChannelStatusEnabled,
		BaseURL:       common.GetPointer(s2a.URL),
		OtherSettings: fmt.Sprintf(`{"sub2api_group_id":2,"sub2api_admin_url":%q,"sub2api_admin_api_key":"adm-import-key"}`, s2a.URL),
	}
	require.NoError(t, protectChannelOtherSettingsSecrets(ch, nil))
	require.NoError(t, db.Create(ch).Error)

	// 1. Valid CPA codex + non-codex skip; verify response & audit log never leak tokens.
	reqPayload, _ := json.Marshal(map[string]any{
		"channel_id":      ch.Id,
		"update_existing": true,
		"contents": []string{
			fmt.Sprintf(`{"type":"codex","email":"fresh@example.com","account_id":"acct-fresh","access_token":%q,"refresh_token":%q,"id_token":%q,"expired":"2026-12-31T00:00:00Z"}`, secretAccessToken, secretRefreshToken, secretIDToken),
			`{"type":"gemini","email":"skip@example.com","access_token":"gem-tok"}`,
		},
	})
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/import", bytes.NewReader(reqPayload))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", 1)
	c.Set("role", common.RoleRootUser)
	ImportPoolAccounts(c)

	require.Equal(t, http.StatusOK, w.Code)
	respStr := w.Body.String()
	assert.NotContains(t, respStr, secretAccessToken)
	assert.NotContains(t, respStr, secretRefreshToken)
	assert.NotContains(t, respStr, secretIDToken)

	var resp struct {
		Success bool                     `json:"success"`
		Data    service.PoolImportResult `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	require.True(t, resp.Success)
	assert.Equal(t, 1, importCalls)
	assert.Equal(t, []int64{2}, resp.Data.GroupIDs)
	assert.Equal(t, 2, resp.Data.Total)
	assert.Equal(t, 1, resp.Data.Created)
	assert.Equal(t, 1, resp.Data.Skipped)
	assert.Equal(t, 0, resp.Data.Failed)
	assert.Equal(t, float64(55), lastForwardedBody["proxy_id"])

	var audit model.AuditLog
	require.NoError(t, db.Where("action = ?", "pool.account_import").Order("id DESC").First(&audit).Error)
	auditRaw, _ := json.Marshal(audit)
	auditStr := string(auditRaw)
	assert.NotContains(t, auditStr, secretAccessToken)
	assert.NotContains(t, auditStr, secretRefreshToken)
	assert.NotContains(t, auditStr, secretIDToken)
	require.NotNil(t, audit.Other.Op)
	assert.Equal(t, json.RawMessage(`2`), audit.Other.Op.Params["input_count"])
	assert.Equal(t, json.RawMessage(`1`), audit.Other.Op.Params["created"])
	assert.Equal(t, json.RawMessage(`1`), audit.Other.Op.Params["skipped"])
	assert.Equal(t, json.RawMessage(`true`), audit.Other.Op.Params["success"])
	assert.ElementsMatch(t, []string{"instance", "channel_id", "group_ids", "update_existing", "input_count", "created", "updated", "skipped", "failed", "success"}, func() []string {
		keys := make([]string, 0, len(audit.Other.Op.Params))
		for k := range audit.Other.Op.Params {
			keys = append(keys, k)
		}
		return keys
	}())

	// 2. update_existing=false skips existing account without calling Sub2API.
	prevCalls := importCalls
	dedupPayload, _ := json.Marshal(map[string]any{
		"channel_id":      ch.Id,
		"update_existing": false,
		"group_id":        2,
		"contents": []string{
			fmt.Sprintf(`{"type":"codex","email":"existing@example.com","access_token":%q}`, secretAccessToken),
		},
	})
	wDedup := httptest.NewRecorder()
	cDedup, _ := gin.CreateTestContext(wDedup)
	cDedup.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/import", bytes.NewReader(dedupPayload))
	cDedup.Request.Header.Set("Content-Type", "application/json")
	cDedup.Set("id", 1)
	cDedup.Set("role", common.RoleRootUser)
	ImportPoolAccounts(cDedup)
	require.Equal(t, http.StatusOK, wDedup.Code)
	assert.Equal(t, prevCalls, importCalls)
	assert.NotContains(t, wDedup.Body.String(), secretAccessToken)
	var dedupResp struct {
		Success bool                     `json:"success"`
		Data    service.PoolImportResult `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wDedup.Body.Bytes(), &dedupResp))
	require.True(t, dedupResp.Success)
	assert.Equal(t, 1, dedupResp.Data.Skipped)
	assert.Equal(t, 0, dedupResp.Data.Created)

	// 3. Validation guards: >500 entries and malformed JSON never echo raw token text.
	many := make([]string, service.MaxPoolImportEntries+1)
	for i := range many {
		many[i] = `{"type":"codex","access_token":"tok"}`
	}
	tooManyBody, _ := json.Marshal(map[string]any{"contents": many})
	wMany := httptest.NewRecorder()
	cMany, _ := gin.CreateTestContext(wMany)
	cMany.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/import", bytes.NewReader(tooManyBody))
	cMany.Request.Header.Set("Content-Type", "application/json")
	cMany.Set("id", 1)
	cMany.Set("role", common.RoleRootUser)
	ImportPoolAccounts(cMany)
	assert.Contains(t, wMany.Body.String(), "too many auth entries")

	wBadJSON := httptest.NewRecorder()
	cBadJSON, _ := gin.CreateTestContext(wBadJSON)
	cBadJSON.Request = httptest.NewRequest(http.MethodPost, "/api/pool/accounts/import", strings.NewReader(`{bad "`+secretAccessToken))
	cBadJSON.Request.Header.Set("Content-Type", "application/json")
	cBadJSON.Set("id", 1)
	cBadJSON.Set("role", common.RoleRootUser)
	ImportPoolAccounts(cBadJSON)
	assert.Contains(t, wBadJSON.Body.String(), `"success":false`)
	assert.NotContains(t, wBadJSON.Body.String(), secretAccessToken)
}
