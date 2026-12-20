package controller

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func setupConversationBlacklistControllerTest(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)

	prevDB, prevLogDB := model.DB, model.LOG_DB
	prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
	prevRedis := common.RedisEnabled
	prevRDB := common.RDB
	prevMaster, prevMemCache, prevSQLite := common.IsMasterNode, common.MemoryCacheEnabled, common.SQLitePath
	prevBatchUpdate := common.BatchUpdateEnabled
	prevBlacklistSetting := operation_setting.SnapshotConversationBlacklistSetting()
	prevContextSetting := operation_setting.SnapshotContextSetting()
	prevModelPrice := ratio_setting.ModelPrice2JSONString()
	prevGroupRatio := ratio_setting.GroupRatio2JSONString()
	common.OptionMapRWMutex.RLock()
	prevOptionMap := maps.Clone(common.OptionMap)
	common.OptionMapRWMutex.RUnlock()
	savedConfig := make(map[string]string)
	_ = config.GlobalConfig.SaveToDB(func(key, value string) error {
		switch key {
		case "group_ratio_setting.group_ratio", "perf_metrics_setting.enabled":
			savedConfig[key] = value
		}
		return nil
	})

	t.Setenv("SQL_DSN", "")
	t.Setenv("LOG_SQL_DSN", "")
	common.IsMasterNode = false
	common.RedisEnabled = false
	common.RDB = nil
	common.MemoryCacheEnabled = false
	common.BatchUpdateEnabled = false
	common.SQLitePath = filepath.Join(t.TempDir(), "conversation_blacklist.db")

	require.NoError(t, i18n.Init())
	require.NoError(t, model.InitDB())
	db := model.DB
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, model.InitLogDB())
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Token{},
		&model.Channel{},
		&model.Ability{},
		&model.ContextRecord{},
		&model.Log{},
		&model.AuditLog{},
		&model.Option{},
		&model.SystemTask{},
		&model.SystemTaskLock{},
		&model.CasbinRule{},
		&model.AuthzRole{},
		&model.UserSubscription{},
		&model.SubscriptionPlan{},
		&model.SubscriptionPreConsumeRecord{},
		&model.ConversationBlacklist{},
	))

	require.NoError(t, authz.Init(db))
	model.InitOptionMap()
	service.ResetConversationBlacklistCacheForTest()

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetConversationBlacklistSetting() = operation_setting.ConversationBlacklistSetting{
		Enabled:                     true,
		DefaultTTLSeconds:           0,
		AutoBlockOnUpstreamCyber:    false,
		AutoBlockOnRequestFilter:    true,
		AutoBlockTTLSeconds:         operation_setting.DefaultConversationBlacklistAutoBlockTTLSeconds,
		AutoBlockOnContextViolation: false,
	}
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 0,
		Mode:     operation_setting.ContextModeAll,
	}
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		flushCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = service.FlushRawContextWriter(flushCtx)
		service.StopRawContextWriter(flushCtx)
		service.FlushConversationBlacklistHits()
		service.ResetConversationBlacklistCacheForTest()
		_ = config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		})
		_ = ratio_setting.UpdateModelPriceByJSONString(prevModelPrice)
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevGroupRatio)
		_ = config.GlobalConfig.LoadFromDB(savedConfig)
		common.OptionMapRWMutex.Lock()
		common.OptionMap = prevOptionMap
		*operation_setting.GetConversationBlacklistSetting() = prevBlacklistSetting
		*operation_setting.GetContextSetting() = prevContextSetting
		common.OptionMapRWMutex.Unlock()
		model.DB, model.LOG_DB = prevDB, prevLogDB
		common.SetDatabaseTypes(prevMain, prevLog)
		common.RedisEnabled = prevRedis
		common.RDB = prevRDB
		common.IsMasterNode, common.MemoryCacheEnabled, common.SQLitePath = prevMaster, prevMemCache, prevSQLite
		common.BatchUpdateEnabled = prevBatchUpdate
		_ = sqlDB.Close()
	})
	return db
}

func newConversationBlacklistAdminRouter() *gin.Engine {
	r := gin.New()
	adminMW := func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "root_admin")
		c.Set("role", common.RoleRootUser)
		c.Next()
	}
	r.GET("/api/conversation-blacklist", adminMW, GetConversationBlacklists)
	r.GET("/api/conversation-blacklist/:id", adminMW, GetConversationBlacklist)
	r.GET("/api/conversation-blacklist/:id/contexts", adminMW, GetConversationBlacklistContexts)
	r.POST("/api/conversation-blacklist", adminMW, CreateConversationBlacklist)
	r.PATCH("/api/conversation-blacklist/:id", adminMW, UpdateConversationBlacklist)
	r.DELETE("/api/conversation-blacklist/:id", adminMW, DeleteConversationBlacklist)
	r.POST("/api/conversation-blacklist/batch-revoke", adminMW, BatchRevokeConversationBlacklists)
	r.GET("/api/log/context", adminMW, GetContextRecords)
	r.PATCH("/api/log/context/:id/review", adminMW, ReviewContextRecord)
	r.POST("/api/log/context/:id/blacklist", adminMW, BlacklistContextRecord)
	r.PUT("/api/option/", adminMW, UpdateOption)
	return r
}

func TestConversationBlacklistAdminCRUDBatchAndContextIntegration(t *testing.T) {
	db := setupConversationBlacklistControllerTest(t)
	router := newConversationBlacklistAdminRouter()

	user := &model.User{Username: "alice", Password: "hashedpassword", DisplayName: "Alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000}
	require.NoError(t, db.Create(user).Error)
	token := &model.Token{UserId: user.Id, Key: "1234567890abcdef1234567890abcdef", Name: "alice-key", Status: common.TokenStatusEnabled, RemainQuota: 50000}
	require.NoError(t, db.Create(token).Error)

	// 1. Validation: reject empty payload and user scope without user_id.
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/conversation-blacklist", strings.NewReader(`{"scope":"global"}`)))
	assert.Contains(t, w.Body.String(), `"success":false`)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/conversation-blacklist", strings.NewReader(`{"scope":"user","session_id":"s1"}`)))
	assert.Contains(t, w.Body.String(), `"success":false`)

	// 2. Create manual rule (dual: session_id + sample_text).
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/conversation-blacklist", strings.NewReader(fmt.Sprintf(
		`{"scope":"user","user_id":%d,"session_id":"sess-manual-1","sample_text":"malware request","reason":"manual block","ttl_seconds":3600}`,
		user.Id,
	))))
	require.Equal(t, http.StatusOK, w.Code)
	require.True(t, gjson.GetBytes(w.Body.Bytes(), "success").Bool())
	createdID := int(gjson.GetBytes(w.Body.Bytes(), "data.id").Int())
	assert.Equal(t, "dual", gjson.GetBytes(w.Body.Bytes(), "data.match_type").String())
	assert.Equal(t, "alice", gjson.GetBytes(w.Body.Bytes(), "data.username").String())
	assert.Greater(t, gjson.GetBytes(w.Body.Bytes(), "data.expires_at").Int(), int64(0))

	// 3. Get by id & 404.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d", createdID), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "sess-manual-1", gjson.GetBytes(w.Body.Bytes(), "data.session_id").String())

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist/999999", nil))
	assert.Equal(t, http.StatusNotFound, w.Code)

	// 4. PATCH ttl_seconds=0 clears expiration; status=2 revokes.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/conversation-blacklist/%d", createdID), strings.NewReader(`{"ttl_seconds":0,"reason":"permanent now","custom_message":"custom cyber msg"}`)))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(0), gjson.GetBytes(w.Body.Bytes(), "data.expires_at").Int())
	assert.Equal(t, "permanent now", gjson.GetBytes(w.Body.Bytes(), "data.reason").String())
	assert.Equal(t, "custom cyber msg", gjson.GetBytes(w.Body.Bytes(), "data.custom_message").String())

	// 5. Encrypted ContextRecord -> session_id filter + POST /api/log/context/:id/blacklist + dedup.
	encReq, err := common.EncryptSecret(`{"model":"gpt-4o","session_id":"sess-ctx-99","messages":[{"role":"user","content":"exploit payload"}]}`)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(`{"id":"resp_ctx_88","choices":[{"message":{"role":"assistant","content":"blocked"}}]}`)
	require.NoError(t, err)
	ctxRec := &model.ContextRecord{
		RequestId:   "req-ctx-1",
		SessionId:   "sess-ctx-99",
		RelayFormat: string(types.RelayFormatOpenAI),
		UserId:      user.Id,
		Username:    user.Username,
		TokenId:     token.Id,
		TokenName:   token.Name,
		ModelName:   "gpt-4o",
		CreatedAt:   common.GetTimestamp(),
		Request:     encReq,
		Response:    encResp,
		Encrypted:   true,
		Status:      200,
	}
	require.NoError(t, model.CreateContextRecord(ctxRec))

	// GET /api/log/context?session_id=sess-ctx-99
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/log/context?session_id=sess-ctx-99&omit_body=1", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), gjson.GetBytes(w.Body.Bytes(), "data.total").Int())
	assert.Equal(t, "sess-ctx-99", gjson.GetBytes(w.Body.Bytes(), "data.items.0.session_id").String())

	// POST /api/log/context/:id/blacklist
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/log/context/%d/blacklist", ctxRec.Id), strings.NewReader(`{"scope":"user","reason":"from context"}`)))
	require.Equal(t, http.StatusOK, w.Code)
	require.True(t, gjson.GetBytes(w.Body.Bytes(), "success").Bool())
	assert.False(t, gjson.GetBytes(w.Body.Bytes(), "data.already_existed").Bool())
	ctxBlacklistID := int(gjson.GetBytes(w.Body.Bytes(), "data.entry.id").Int())
	assert.Equal(t, "context_record", gjson.GetBytes(w.Body.Bytes(), "data.entry.source").String())
	assert.Equal(t, model.ContextReviewViolation, gjson.GetBytes(w.Body.Bytes(), "data.context_record.review_status").String())

	// Second call deduplicates cleanly.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/log/context/%d/blacklist", ctxRec.Id), strings.NewReader(`{"scope":"user"}`)))
	require.Equal(t, http.StatusOK, w.Code)
	assert.True(t, gjson.GetBytes(w.Body.Bytes(), "data.already_existed").Bool())
	assert.Equal(t, int64(ctxBlacklistID), gjson.GetBytes(w.Body.Bytes(), "data.entry.id").Int())

	// 6. PATCH /api/log/context/:id/review with auto_block_on_context_violation=true and token scope record.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"conversation_blacklist_setting.auto_block_on_context_violation","value":true}`)))
	require.Equal(t, http.StatusOK, w.Code)
	assert.True(t, gjson.GetBytes(w.Body.Bytes(), "success").Bool())

	// Invalid option value rejected.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"conversation_blacklist_setting.default_ttl_seconds","value":-5}`)))
	assert.False(t, gjson.GetBytes(w.Body.Bytes(), "success").Bool())

	ctxRec2 := &model.ContextRecord{
		RequestId:   "req-ctx-2",
		SessionId:   "sess-ctx-auto-2",
		RelayFormat: string(types.RelayFormatClaude),
		UserId:      user.Id,
		Username:    user.Username,
		TokenId:     token.Id,
		TokenName:   token.Name,
		ModelName:   "claude-sonnet-4-5",
		CreatedAt:   common.GetTimestamp(),
		Request:     `{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"second violation"}]}`,
		Status:      200,
	}
	require.NoError(t, model.CreateContextRecord(ctxRec2))

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", ctxRec2.Id), strings.NewReader(`{"review_status":"violation","review_note":"flagged in review"}`)))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, model.ContextReviewViolation, gjson.GetBytes(w.Body.Bytes(), "data.review_status").String())
	assert.Equal(t, "auto_violation", gjson.GetBytes(w.Body.Bytes(), "blacklist_entry.source").String())
	autoViolationID := int(gjson.GetBytes(w.Body.Bytes(), "blacklist_entry.id").Int())

	// 7. List with filters & stats.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?status=active&session_id=sess-ctx-99", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), gjson.GetBytes(w.Body.Bytes(), "data.total").Int())
	assert.Equal(t, int64(3), gjson.GetBytes(w.Body.Bytes(), "data.stats.active_count").Int())
	assert.Equal(t, int64(1), gjson.GetBytes(w.Body.Bytes(), "data.stats.auto_blocked_count").Int())

	// 8. Batch revoke & delete.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/conversation-blacklist/batch-revoke", strings.NewReader(fmt.Sprintf(`{"ids":[%d,%d]}`, createdID, autoViolationID))))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(2), gjson.GetBytes(w.Body.Bytes(), "data.revoked").Int())

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/conversation-blacklist/%d", createdID), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), gjson.GetBytes(w.Body.Bytes(), "data.deleted").Int())
}

func TestConversationBlacklistRelayInterceptionZeroBillingZeroUpstreamAndAutoBlock(t *testing.T) {
	db := setupConversationBlacklistControllerTest(t)
	prevStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = prevStreamingTimeout })

	// Setup user, token, channel, and pricing so non-blocked requests actually bill & call upstream.
	user := &model.User{Username: "relayuser", Password: "hashedpassword", DisplayName: "Relay User", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000, AuthVersion: 1}
	require.NoError(t, db.Create(user).Error)
	tokenKey := "abcdef0123456789abcdef0123456789"
	token := &model.Token{UserId: user.Id, Key: tokenKey, Name: "relay-key", Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 50000}
	require.NoError(t, db.Create(token).Error)

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"group_ratio_setting.group_ratio": `{"default":1}`,
		"perf_metrics_setting.enabled":    "false",
	}))
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-4o":0.01,"claude-sonnet-4-5":0.01,"gemini-2.5-pro":0.01,"gpt-5":0.01}`))

	var upstreamHits atomic.Int32
	var upstreamMode atomic.Value
	upstreamMode.Store("ok")

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamHits.Add(1)
		if websocket.IsWebSocketUpgrade(r) {
			t.Error("blacklisted WebSocket must not dial upstream")
			return
		}
		mode := upstreamMode.Load().(string)
		switch mode {
		case "cyber_chat":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"This content was flagged for possible cybersecurity risk.","type":"invalid_request_error","param":null,"code":"cyber_policy"}}`))
		case "cyber_responses_sse":
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_upstream_777\",\"status\":\"in_progress\"}}\n\n"))
			_, _ = w.Write([]byte("event: response.failed\ndata: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_upstream_777\",\"status\":\"failed\",\"error\":{\"code\":\"cyber_policy\",\"message\":\"cyber flagged\"}}}\n\n"))
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"chatcmpl-ok","object":"chat.completion","model":"gpt-4o","choices":[{"index":0,"message":{"role":"assistant","content":"safe ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}`))
		}
	}))
	t.Cleanup(upstream.Close)

	channel := &model.Channel{
		Name:   "test-upstream",
		Key:    "sk-upstream",
		Status: common.ChannelStatusEnabled,
		Type:   constant.ChannelTypeOpenAI,
		Group:  "default",
		Models: "gpt-4o,claude-sonnet-4-5,gemini-2.5-pro,gpt-5",
	}
	channel.BaseURL = &upstream.URL
	channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true})
	require.NoError(t, db.Create(channel).Error)
	for _, m := range []string{"gpt-4o", "claude-sonnet-4-5", "gemini-2.5-pro", "gpt-5"} {
		require.NoError(t, db.Create(&model.Ability{ChannelId: channel.Id, Model: m, Group: "default", Enabled: true}).Error)
	}

	engine := gin.New()
	engine.Use(middleware.DecompressRequestMiddleware(), middleware.BodyStorageCleanup())
	engine.GET("/v1/responses", middleware.TokenAuth(), ResponsesWebSocket)
	relayGroup := engine.Group("/v1", middleware.TokenAuth(), middleware.Distribute())
	{
		relayGroup.POST("/chat/completions", func(c *gin.Context) { Relay(c, types.RelayFormatOpenAI) })
		relayGroup.POST("/responses", func(c *gin.Context) { Relay(c, types.RelayFormatOpenAIResponses) })
		relayGroup.POST("/messages", func(c *gin.Context) { Relay(c, types.RelayFormatClaude) })
	}
	geminiGroup := engine.Group("/v1beta", middleware.TokenAuth(), middleware.Distribute())
	{
		geminiGroup.POST("/models/*path", func(c *gin.Context) { Relay(c, types.RelayFormatGemini) })
	}
	gw := httptest.NewServer(engine)
	t.Cleanup(gw.Close)

	// Pre-create a user-scoped rule matching both session "sess-blocked-http" and prompt "blocked cyber prompt".
	entry, _, err := service.CreateOrDeduplicateConversationBlacklist(service.CreateBlacklistInput{
		Scope:       model.ConversationBlacklistScopeUser,
		UserId:      user.Id,
		Username:    user.Username,
		SessionId:   "sess-blocked-http",
		SampleText:  "blocked cyber prompt",
		Reason:      "test block",
		Source:      model.ConversationBlacklistSourceManual,
		RelayFormat: string(types.RelayFormatOpenAI),
	}, false)
	require.NoError(t, err)

	sendRelay := func(path string, headers map[string]string, body string) *http.Response {
		req, reqErr := http.NewRequest(http.MethodPost, gw.URL+path, strings.NewReader(body))
		require.NoError(t, reqErr)
		req.Header.Set("Authorization", "Bearer sk-"+tokenKey)
		req.Header.Set("Content-Type", "application/json")
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		resp, doErr := gw.Client().Do(req)
		require.NoError(t, doErr)
		return resp
	}

	// 1. OpenAI Chat blocked: 400 cyber_policy, no request_id watermark, 0 upstream calls, 0 quota change.
	resp := sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-blocked-http"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}]}`)
	rawResp := readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(rawResp, "error.code").String())
	assert.NotContains(t, string(rawResp), "request id")
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 2. OpenAI Responses SSE blocked: 200 SSE response.created + response.failed, 0 upstream calls.
	resp = sendRelay("/v1/responses", nil, `{"model":"gpt-5","stream":true,"input":"blocked cyber prompt"}`)
	rawResp = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Contains(t, string(rawResp), "event: response.created\n")
	assert.Contains(t, string(rawResp), "event: response.failed\n")
	assert.Contains(t, string(rawResp), `"code":"cyber_policy"`)
	assert.NotContains(t, string(rawResp), "request id")
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 3. Claude /v1/messages blocked: 400 Claude error JSON, 0 upstream calls.
	resp = sendRelay("/v1/messages", nil, `{"model":"claude-sonnet-4-5","max_tokens":64,"messages":[{"role":"user","content":"blocked cyber prompt"}]}`)
	rawResp = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "error", gjson.GetBytes(rawResp, "type").String())
	assert.Equal(t, "invalid_request_error", gjson.GetBytes(rawResp, "error.type").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 4. Gemini blocked: 400 Gemini INVALID_ARGUMENT JSON, 0 upstream calls.
	resp = sendRelay("/v1beta/models/gemini-2.5-pro:generateContent", nil, `{"contents":[{"role":"user","parts":[{"text":"blocked cyber prompt"}]}]}`)
	rawResp = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, int64(400), gjson.GetBytes(rawResp, "error.code").Int())
	assert.Equal(t, "INVALID_ARGUMENT", gjson.GetBytes(rawResp, "error.status").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 5. Responses WebSocket blocked: authentic response.failed frame preserving stream_id, 0 upstream calls.
	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	wsClient, _, err := websocket.DefaultDialer.Dial(wsURL, http.Header{"Authorization": []string{"Bearer sk-" + tokenKey}})
	require.NoError(t, err)
	require.NoError(t, wsClient.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","stream_id":"ws_stream_1","model":"gpt-5","input":"blocked cyber prompt"}`)))
	_, wsMsg, err := wsClient.ReadMessage()
	require.NoError(t, err)
	_ = wsClient.Close()
	assert.Equal(t, "response.failed", gjson.GetBytes(wsMsg, "type").String())
	assert.Equal(t, "ws_stream_1", gjson.GetBytes(wsMsg, "stream_id").String())
	assert.Equal(t, "cyber_policy", gjson.GetBytes(wsMsg, "response.error.code").String())
	assert.NotContains(t, string(wsMsg), "request id")
	assert.Equal(t, int32(0), upstreamHits.Load())

	// Verify ZERO quota deducted across all 5 blocked requests.
	var reloadedUser model.User
	require.NoError(t, db.First(&reloadedUser, user.Id).Error)
	assert.Equal(t, 100000, reloadedUser.Quota)

	service.FlushConversationBlacklistHits()
	reloadedEntry, err := model.GetConversationBlacklistById(entry.Id)
	require.NoError(t, err)
	assert.Equal(t, int64(5), reloadedEntry.HitCount)

	// Verify Raw Context recorded the blocked session with blacklist:conversation risk tag.
	require.NoError(t, service.FlushRawContextWriter(t.Context()))
	records, total, err := model.GetContextRecords(model.ContextRecordFilter{SessionId: "sess-blocked-http"}, 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	assert.Equal(t, model.ContextRiskBlocked, records[0].RiskLevel)
	assert.Contains(t, records[0].RiskTags, "blacklist:conversation")

	// 6. Auto-block on upstream cyber_policy WITH raw context recording DISABLED!
	common.OptionMapRWMutex.Lock()
	operation_setting.GetContextSetting().Enabled = false
	operation_setting.GetConversationBlacklistSetting().AutoBlockOnUpstreamCyber = true
	common.OptionMapRWMutex.Unlock()

	upstreamMode.Store("cyber_responses_sse")
	resp = sendRelay("/v1/responses", map[string]string{"x-session-id": "sess-auto-cyber-1"}, `{"model":"gpt-5","stream":true,"input":"trigger upstream cyber"}`)
	_ = readBodyAndClose(t, resp)
	assert.Equal(t, int32(1), upstreamHits.Load())

	// Follow-up turn using previous_response_id (resp_upstream_777) MUST be blocked locally with 0 new upstream hits!
	resp = sendRelay("/v1/responses", nil, `{"model":"gpt-5","previous_response_id":"resp_upstream_777","input":"continue after cyber block"}`)
	rawResp = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(rawResp, "error.code").String())
	assert.Equal(t, int32(1), upstreamHits.Load(), "follow-up turn must be blocked without hitting upstream")
}

func TestConversationBlacklistRequestFilterMergeAndProtocolMimicry(t *testing.T) {
	db := setupConversationBlacklistControllerTest(t)
	prevStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = prevStreamingTimeout })

	user := &model.User{Username: "rfmergeuser", Password: "hashedpassword", DisplayName: "RF Merge User", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000, AuthVersion: 1}
	require.NoError(t, db.Create(user).Error)
	tokenKey := "11112222333344445555666677778888"
	token := &model.Token{UserId: user.Id, Key: tokenKey, Name: "rf-merge-key", Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 50000}
	require.NoError(t, db.Create(token).Error)

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"group_ratio_setting.group_ratio":      `{"default":1}`,
		"perf_metrics_setting.enabled":         "false",
		request_plugin_setting.InstancesOption: `[{"id":"rf_merge_1","name":"Filter","plugin":"request-filter","enabled":true,"global":true,"config":{"keywords":"forbidden_cyber_kw","replies":true}}]`,
	}))
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-4o":0.01,"claude-sonnet-4-5":0.01,"gemini-2.5-pro":0.01,"gpt-5":0.01}`))

	var upstreamHits atomic.Int32
	var replyMode atomic.Value
	replyMode.Store("ok")

	wsUpgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamHits.Add(1)
		if websocket.IsWebSocketUpgrade(r) {
			conn, err := wsUpgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			for {
				_, msg, err := conn.ReadMessage()
				if err != nil {
					return
				}
				if gjson.GetBytes(msg, "type").Str == "response.create" {
					_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"resp_ws_rf_1","status":"in_progress"}}`))
					_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.output_text.delta","item_id":"msg_1","output_index":0,"content_index":0,"delta":"contains forbidden_cyber_kw"}`))
					_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"resp_ws_rf_1","status":"completed","output":[{"type":"message","id":"msg_1","role":"assistant","content":[{"type":"output_text","text":"contains forbidden_cyber_kw"}]}]}}`))
				}
			}
		}
		mode := replyMode.Load().(string)
		switch mode {
		case "chat_reply_bad":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"chatcmpl-bad","object":"chat.completion","model":"gpt-4o","choices":[{"index":0,"message":{"role":"assistant","content":"reply with forbidden_cyber_kw"},"finish_reason":"stop"}]}`))
		case "chat_sse_reply_bad":
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("data: {\"id\":\"chatcmpl-sse\",\"object\":\"chat.completion.chunk\",\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"leak forbidden_cyber_kw here\"}}]}\n\n"))
			_, _ = w.Write([]byte("data: [DONE]\n\n"))
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"chatcmpl-ok","object":"chat.completion","model":"gpt-4o","choices":[{"index":0,"message":{"role":"assistant","content":"safe ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}`))
		}
	}))
	t.Cleanup(upstream.Close)

	channel := &model.Channel{
		Name:   "rf-merge-upstream",
		Key:    "sk-upstream",
		Status: common.ChannelStatusEnabled,
		Type:   constant.ChannelTypeOpenAI,
		Group:  "default",
		Models: "gpt-4o,claude-sonnet-4-5,gemini-2.5-pro,gpt-5",
	}
	channel.BaseURL = &upstream.URL
	channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true})
	require.NoError(t, db.Create(channel).Error)
	for _, m := range []string{"gpt-4o", "claude-sonnet-4-5", "gemini-2.5-pro", "gpt-5"} {
		require.NoError(t, db.Create(&model.Ability{ChannelId: channel.Id, Model: m, Group: "default", Enabled: true}).Error)
	}

	engine := gin.New()
	engine.Use(middleware.DecompressRequestMiddleware(), middleware.BodyStorageCleanup())
	adminMW := func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "root_admin")
		c.Set("role", common.RoleRootUser)
		c.Next()
	}
	engine.PUT("/api/option/", adminMW, UpdateOption)
	engine.GET("/api/conversation-blacklist", adminMW, GetConversationBlacklists)
	engine.GET("/v1/responses", middleware.TokenAuth(), ResponsesWebSocket)
	relayGroup := engine.Group("/v1", middleware.TokenAuth(), middleware.Distribute())
	{
		relayGroup.POST("/chat/completions", func(c *gin.Context) { Relay(c, types.RelayFormatOpenAI) })
		relayGroup.POST("/responses", func(c *gin.Context) { Relay(c, types.RelayFormatOpenAIResponses) })
		relayGroup.POST("/messages", func(c *gin.Context) { Relay(c, types.RelayFormatClaude) })
	}
	geminiGroup := engine.Group("/v1beta", middleware.TokenAuth(), middleware.Distribute())
	{
		geminiGroup.POST("/models/*path", func(c *gin.Context) { Relay(c, types.RelayFormatGemini) })
	}
	gw := httptest.NewServer(engine)
	t.Cleanup(gw.Close)

	sendRelay := func(path string, headers map[string]string, body string) *http.Response {
		req, reqErr := http.NewRequest(http.MethodPost, gw.URL+path, strings.NewReader(body))
		require.NoError(t, reqErr)
		req.Header.Set("Authorization", "Bearer sk-"+tokenKey)
		req.Header.Set("Content-Type", "application/json")
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		resp, doErr := gw.Client().Do(req)
		require.NoError(t, doErr)
		return resp
	}

	// 1. OpenAI Chat: Turn 1 keyword match -> 400 cyber_policy, 0 watermark, 0 upstream, auto-blacklists session;
	// Turn 2 WITHOUT keyword sharing session_id -> ALSO blocked with 400 cyber_policy!
	resp := sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-chat"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"explain forbidden_cyber_kw"}]}`)
	raw := readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.Equal(t, operation_setting.DefaultOpenAIConversationBlacklistMessage, gjson.GetBytes(raw, "error.message").String())
	assert.NotContains(t, string(raw), "request id")
	assert.Equal(t, int32(0), upstreamHits.Load())

	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-chat"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"follow up safe question"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 2. OpenAI Responses (non-stream): Turn 1 keyword match -> 400 cyber_policy; Turn 2 sharing transcript prefix -> ALSO blocked!
	resp = sendRelay("/v1/responses", nil, `{"model":"gpt-5","input":"use forbidden_cyber_kw"}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.NotContains(t, string(raw), "request id")

	resp = sendRelay("/v1/responses", nil, `{"model":"gpt-5","input":[{"role":"user","content":"use forbidden_cyber_kw"},{"role":"assistant","content":"ok"},{"role":"user","content":"next benign turn"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 3. OpenAI Responses (SSE stream): Turn 1 keyword -> SSE response.created + response.failed cyber_policy; Turn 2 -> ALSO blocked!
	resp = sendRelay("/v1/responses", map[string]string{"x-session-id": "sess-rf-resp-sse"}, `{"model":"gpt-5","stream":true,"input":"stream forbidden_cyber_kw"}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Contains(t, string(raw), "event: response.created\n")
	assert.Contains(t, string(raw), "event: response.failed\n")
	assert.Contains(t, string(raw), `"code":"cyber_policy"`)
	assert.NotContains(t, string(raw), "request id")

	resp = sendRelay("/v1/responses", map[string]string{"x-session-id": "sess-rf-resp-sse"}, `{"model":"gpt-5","stream":true,"input":"benign follow up"}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Contains(t, string(raw), "event: response.failed\n")
	assert.Contains(t, string(raw), `"code":"cyber_policy"`)
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 4. Claude: Turn 1 keyword -> 400 Claude invalid_request_error; Turn 2 sharing metadata session -> ALSO blocked!
	resp = sendRelay("/v1/messages", nil, `{"model":"claude-sonnet-4-5","max_tokens":64,"metadata":{"user_id":"user_1_account_1_session_sess-rf-claude"},"messages":[{"role":"user","content":"test forbidden_cyber_kw"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "error", gjson.GetBytes(raw, "type").String())
	assert.Equal(t, "invalid_request_error", gjson.GetBytes(raw, "error.type").String())
	assert.Equal(t, operation_setting.DefaultClaudeConversationBlacklistMessage, gjson.GetBytes(raw, "error.message").String())
	assert.NotContains(t, string(raw), "request id")

	resp = sendRelay("/v1/messages", nil, `{"model":"claude-sonnet-4-5","max_tokens":64,"metadata":{"user_id":"user_1_account_1_session_sess-rf-claude"},"messages":[{"role":"user","content":"benign second turn"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "error", gjson.GetBytes(raw, "type").String())
	assert.Equal(t, "invalid_request_error", gjson.GetBytes(raw, "error.type").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 5. Gemini: Turn 1 keyword -> 400 Gemini INVALID_ARGUMENT; Turn 2 sharing session -> ALSO blocked!
	resp = sendRelay("/v1beta/models/gemini-2.5-pro:generateContent", map[string]string{"x-session-id": "sess-rf-gemini"}, `{"contents":[{"role":"user","parts":[{"text":"gemini forbidden_cyber_kw"}]}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, int64(400), gjson.GetBytes(raw, "error.code").Int())
	assert.Equal(t, "INVALID_ARGUMENT", gjson.GetBytes(raw, "error.status").String())
	assert.Equal(t, operation_setting.DefaultGeminiConversationBlacklistMessage, gjson.GetBytes(raw, "error.message").String())
	assert.NotContains(t, string(raw), "request id")

	resp = sendRelay("/v1beta/models/gemini-2.5-pro:generateContent", map[string]string{"x-session-id": "sess-rf-gemini"}, `{"contents":[{"role":"user","parts":[{"text":"benign gemini turn"}]}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, int64(400), gjson.GetBytes(raw, "error.code").Int())
	assert.Equal(t, "INVALID_ARGUMENT", gjson.GetBytes(raw, "error.status").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// 6. Responses WebSocket: Turn 1 keyword -> response.failed cyber_policy preserving stream_id; Turn 2 prefix -> ALSO blocked!
	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	wsClient, _, err := websocket.DefaultDialer.Dial(wsURL, http.Header{"Authorization": []string{"Bearer sk-" + tokenKey}})
	require.NoError(t, err)
	require.NoError(t, wsClient.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","stream_id":"ws_rf_1","model":"gpt-5","input":"ws forbidden_cyber_kw"}`)))
	_, wsMsg, err := wsClient.ReadMessage()
	require.NoError(t, err)
	assert.Equal(t, "response.failed", gjson.GetBytes(wsMsg, "type").String())
	assert.Equal(t, "ws_rf_1", gjson.GetBytes(wsMsg, "stream_id").String())
	assert.Equal(t, "cyber_policy", gjson.GetBytes(wsMsg, "response.error.code").String())
	assert.NotContains(t, string(wsMsg), "request id")

	require.NoError(t, wsClient.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","stream_id":"ws_rf_2","model":"gpt-5","input":[{"role":"user","content":"ws forbidden_cyber_kw"},{"role":"assistant","content":"ok"},{"role":"user","content":"benign ws turn"}]}`)))
	_, wsMsg2, err := wsClient.ReadMessage()
	require.NoError(t, err)
	assert.Equal(t, "response.failed", gjson.GetBytes(wsMsg2, "type").String())
	assert.Equal(t, "ws_rf_2", gjson.GetBytes(wsMsg2, "stream_id").String())
	assert.Equal(t, "cyber_policy", gjson.GetBytes(wsMsg2, "response.error.code").String())
	assert.Equal(t, int32(0), upstreamHits.Load())

	// Zero quota deducted across all ingress-blocked and Turn-2 blacklist-blocked requests!
	var reloadedUser model.User
	require.NoError(t, db.First(&reloadedUser, user.Id).Error)
	assert.Equal(t, 100000, reloadedUser.Quota)

	// WS reply-stage stop: benign input reaches upstream, upstream replies with keyword -> request-filter stops -> response.failed cyber_policy + auto-blacklists!
	require.NoError(t, wsClient.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","stream_id":"ws_rf_reply","session_id":"sess-rf-ws-reply","model":"gpt-5","input":"benign ws reply trigger"}`)))
	// Expect response.created then response.failed (since reply check holds text until completed/limit).
	for {
		_, wsReplyMsg, readErr := wsClient.ReadMessage()
		require.NoError(t, readErr)
		msgType := gjson.GetBytes(wsReplyMsg, "type").Str
		if msgType == "response.created" {
			continue
		}
		assert.Equal(t, "response.failed", msgType)
		assert.Equal(t, "ws_rf_reply", gjson.GetBytes(wsReplyMsg, "stream_id").Str)
		assert.Equal(t, "cyber_policy", gjson.GetBytes(wsReplyMsg, "response.error.code").Str)
		assert.NotContains(t, string(wsReplyMsg), "request id")
		break
	}
	wsHitsAfterReply := upstreamHits.Load()
	require.Equal(t, int32(1), wsHitsAfterReply)

	require.NoError(t, wsClient.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","stream_id":"ws_rf_reply_2","session_id":"sess-rf-ws-reply","model":"gpt-5","input":"second benign ws turn"}`)))
	_, wsMsg3, err := wsClient.ReadMessage()
	require.NoError(t, err)
	assert.Equal(t, "response.failed", gjson.GetBytes(wsMsg3, "type").Str)
	assert.Equal(t, "ws_rf_reply_2", gjson.GetBytes(wsMsg3, "stream_id").Str)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(wsMsg3, "response.error.code").Str)
	assert.Equal(t, wsHitsAfterReply, upstreamHits.Load())
	_ = wsClient.Close()

	// 7. Reply-stage stops (non-stream + SSE stream) emit Cyber Abuse prompt without watermark and auto-blacklist.
	replyMode.Store("chat_reply_bad")
	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-reply-whole"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"benign prompt"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.NotContains(t, string(raw), "request id")
	hitsAfterWhole := upstreamHits.Load()
	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-reply-whole"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"second benign turn"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.Equal(t, hitsAfterWhole, upstreamHits.Load())

	replyMode.Store("chat_sse_reply_bad")
	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-reply-sse"}, `{"model":"gpt-4o","stream":true,"messages":[{"role":"user","content":"benign stream prompt"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Contains(t, string(raw), `"code":"cyber_policy"`)
	assert.Contains(t, string(raw), "data: [DONE]\n\n")
	assert.NotContains(t, string(raw), "request id")

	// 8. Admin filter & stats recognize auto_request_filter.
	adminRec := httptest.NewRecorder()
	engine.ServeHTTP(adminRec, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?source=auto_request_filter", nil))
	require.Equal(t, http.StatusOK, adminRec.Code)
	assert.GreaterOrEqual(t, gjson.GetBytes(adminRec.Body.Bytes(), "data.total").Int(), int64(5))
	assert.Equal(t, gjson.GetBytes(adminRec.Body.Bytes(), "data.stats.auto_blocked_count").Int(), gjson.GetBytes(adminRec.Body.Bytes(), "data.total").Int())

	// 9. Toggle conversation_blacklist_setting.auto_block_on_request_filter = false:
	// Turn 1 with keyword STILL returns mimicked Cyber Abuse prompt, Turn 2 without keyword SUCCEEDS!
	optRec := httptest.NewRecorder()
	engine.ServeHTTP(optRec, httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"conversation_blacklist_setting.auto_block_on_request_filter","value":false}`)))
	require.Equal(t, http.StatusOK, optRec.Code)
	require.True(t, gjson.GetBytes(optRec.Body.Bytes(), "success").Bool())
	assert.False(t, operation_setting.SnapshotConversationBlacklistSetting().AutoBlockOnRequestFilter)

	replyMode.Store("ok")
	hitsBeforeToggleOff := upstreamHits.Load()
	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-toggle-off"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"blocked by forbidden_cyber_kw"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "cyber_policy", gjson.GetBytes(raw, "error.code").String())
	assert.NotContains(t, string(raw), "request id")
	assert.Equal(t, hitsBeforeToggleOff, upstreamHits.Load())

	resp = sendRelay("/v1/chat/completions", map[string]string{"x-session-id": "sess-rf-toggle-off"}, `{"model":"gpt-4o","messages":[{"role":"user","content":"clean follow up"}]}`)
	raw = readBodyAndClose(t, resp)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "safe ok", gjson.GetBytes(raw, "choices.0.message.content").String())
	assert.Equal(t, hitsBeforeToggleOff+1, upstreamHits.Load())
}

func TestConversationBlacklistContextsListEnrichmentSortingAndScopeFilters(t *testing.T) {
	db := setupConversationBlacklistControllerTest(t)
	router := newConversationBlacklistAdminRouter()

	now := common.GetTimestamp()
	userA := &model.User{Username: "ctx_alice", Password: "hashedpassword", DisplayName: "Alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000, AffCode: "ctxA1"}
	require.NoError(t, db.Create(userA).Error)
	userB := &model.User{Username: "ctx_bob", Password: "hashedpassword", DisplayName: "Bob", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000, AffCode: "ctxB2"}
	require.NoError(t, db.Create(userB).Error)

	// Create encrypted source context record + prior turn + follow-up hit for userA, plus another user's record sharing the same session_id.
	encReq, err := common.EncryptSecret(`{"model":"gpt-4o","messages":[{"role":"user","content":"secret prompt"}]}`)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(`{"error":{"code":"cyber_policy"}}`)
	require.NoError(t, err)
	encConv, err := common.EncryptSecret(`{"turns":[{"role":"user","text":"secret prompt"}]}`)
	require.NoError(t, err)

	ctxTurn1 := &model.ContextRecord{
		RequestId:   "req-cb-1",
		SessionId:   "sess-multi",
		UserId:      userA.Id,
		Username:    userA.Username,
		TokenId:     11,
		ModelName:   "gpt-4o",
		CreatedAt:   now - 300,
		Request:     `{"messages":[{"role":"user","content":"hello"}]}`,
		PreviewText: "hello",
		Status:      200,
		RiskLevel:   model.ContextRiskClean,
	}
	ctxSource := &model.ContextRecord{
		RequestId:        "req-cb-2",
		SessionId:        "sess-multi",
		UserId:           userA.Id,
		Username:         userA.Username,
		TokenId:          11,
		ModelName:        "gpt-4o",
		CreatedAt:        now - 200,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: encConv,
		PreviewText:      "secret prompt",
		Encrypted:        true,
		Status:           400,
		RiskLevel:        model.ContextRiskBlocked,
	}
	ctxOtherUser := &model.ContextRecord{
		RequestId: "req-cb-other",
		SessionId: "sess-multi",
		UserId:    userB.Id,
		Username:  userB.Username,
		TokenId:   22,
		ModelName: "gpt-4o",
		CreatedAt: now - 150,
		Status:    200,
		RiskLevel: model.ContextRiskClean,
	}
	require.NoError(t, model.CreateContextRecord(ctxTurn1))
	require.NoError(t, model.CreateContextRecord(ctxSource))
	require.NoError(t, model.CreateContextRecord(ctxOtherUser))

	// Entry 1: active user-scoped rule with source_context_record_id + session_id + hits + soon expiration.
	entryActiveUser := &model.ConversationBlacklist{
		Scope:                 model.ConversationBlacklistScopeUser,
		UserId:                userA.Id,
		Username:              userA.Username,
		SessionId:             "sess-multi",
		Source:                model.ConversationBlacklistSourceContextRecord,
		SourceContextRecordId: ctxSource.Id,
		SourceRequestId:       ctxSource.RequestId,
		Status:                model.ConversationBlacklistStatusActive,
		ExpiresAt:             now + 3600,
		HitCount:              5,
		LastHitAt:             now - 30,
		CreatedAt:             now - 200,
	}
	require.NoError(t, model.CreateConversationBlacklist(entryActiveUser))

	// Follow-up fingerprint hit (no session_id) referencing entryActiveUser.Id.
	ctxHitFP := &model.ContextRecord{
		RequestId:   "req-cb-3",
		SessionId:   "",
		UserId:      userA.Id,
		Username:    userA.Username,
		TokenId:     11,
		ModelName:   "gpt-4o",
		CreatedAt:   now - 30,
		Request:     `{"messages":[{"role":"user","content":"retry fp"}]}`,
		PreviewText: "retry fp",
		Status:      400,
		RiskLevel:   model.ContextRiskBlocked,
		RiskTags:    "blacklist:conversation",
		RiskSummary: fmt.Sprintf(`[{"source":"blacklist","severity":"blocked","rule":"blacklist:conversation","detail":"rule=%d matched_by=fingerprint"}]`, entryActiveUser.Id),
	}
	require.NoError(t, model.CreateContextRecord(ctxHitFP))

	// Entry 2: revoked global permanent rule with higher hit_count.
	entryRevokedGlobal := &model.ConversationBlacklist{
		Scope:     model.ConversationBlacklistScopeGlobal,
		SessionId: "sess-no-ctx",
		Source:    model.ConversationBlacklistSourceManual,
		Status:    model.ConversationBlacklistStatusRevoked,
		ExpiresAt: 0,
		HitCount:  12,
		LastHitAt: now - 10,
		CreatedAt: now - 100,
	}
	require.NoError(t, model.CreateConversationBlacklist(entryRevokedGlobal))

	// Entry 3: expired token auto-blocked rule with earlier expiration.
	entryExpiredToken := &model.ConversationBlacklist{
		Scope:     model.ConversationBlacklistScopeToken,
		UserId:    userB.Id,
		Username:  userB.Username,
		TokenId:   22,
		SessionId: "sess-expired",
		Source:    model.ConversationBlacklistSourceAutoUpstreamCyber,
		Status:    model.ConversationBlacklistStatusActive,
		ExpiresAt: now - 60,
		HitCount:  2,
		LastHitAt: now - 120,
		CreatedAt: now - 50,
	}
	require.NoError(t, model.CreateConversationBlacklist(entryExpiredToken))

	// 1. List with expanded stats & batched context metadata.
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?sort=hit_count_desc", nil))
	require.Equal(t, http.StatusOK, w.Code)
	body := w.Body.Bytes()
	assert.Equal(t, int64(3), gjson.GetBytes(body, "data.stats.total_count").Int())
	assert.Equal(t, int64(1), gjson.GetBytes(body, "data.stats.active_count").Int())
	assert.Equal(t, int64(1), gjson.GetBytes(body, "data.stats.revoked_count").Int())
	assert.Equal(t, int64(1), gjson.GetBytes(body, "data.stats.expired_count").Int())
	assert.Equal(t, int64(19), gjson.GetBytes(body, "data.stats.total_hits").Int())
	assert.Equal(t, int64(1), gjson.GetBytes(body, "data.stats.auto_blocked_count").Int())
	// hit_count_desc order: revokedGlobal (12), activeUser (5), expiredToken (2).
	assert.Equal(t, int64(entryRevokedGlobal.Id), gjson.GetBytes(body, "data.items.0.id").Int())
	assert.Equal(t, int64(0), gjson.GetBytes(body, "data.items.0.context_count").Int())
	assert.False(t, gjson.GetBytes(body, "data.items.0.has_context").Bool())
	assert.Equal(t, int64(entryActiveUser.Id), gjson.GetBytes(body, "data.items.1.id").Int())
	assert.Equal(t, int64(3), gjson.GetBytes(body, "data.items.1.context_count").Int())
	assert.True(t, gjson.GetBytes(body, "data.items.1.has_context").Bool())
	assert.Equal(t, int64(ctxHitFP.Id), gjson.GetBytes(body, "data.items.1.latest_context_record_id").Int())
	assert.Equal(t, int64(ctxHitFP.CreatedAt), gjson.GetBytes(body, "data.items.1.latest_context_at").Int())

	// 2. Scope filter & expires_at_asc sorting (non-zero expires_at first ascending, permanent 0 last).
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?scope=token", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), gjson.GetBytes(w.Body.Bytes(), "data.total").Int())
	assert.Equal(t, int64(entryExpiredToken.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.0.id").Int())

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?sort=expires_at_asc", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(entryExpiredToken.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.0.id").Int())
	assert.Equal(t, int64(entryActiveUser.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.1.id").Int())
	assert.Equal(t, int64(entryRevokedGlobal.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.2.id").Int())

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?sort=last_hit_at_desc", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(entryRevokedGlobal.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.0.id").Int())
	assert.Equal(t, int64(entryActiveUser.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.1.id").Int())
	assert.Equal(t, int64(entryExpiredToken.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.2.id").Int())

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist?sort=created_at_asc", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(entryActiveUser.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.0.id").Int())
	assert.Equal(t, int64(entryRevokedGlobal.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.1.id").Int())
	assert.Equal(t, int64(entryExpiredToken.Id), gjson.GetBytes(w.Body.Bytes(), "data.items.2.id").Int())

	// 3. Single detail endpoint also carries enriched context metadata.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d", entryActiveUser.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(3), gjson.GetBytes(w.Body.Bytes(), "data.context_count").Int())
	assert.True(t, gjson.GetBytes(w.Body.Bytes(), "data.has_context").Bool())
	assert.Equal(t, int64(ctxHitFP.Id), gjson.GetBytes(w.Body.Bytes(), "data.latest_context_record_id").Int())

	// 4. GET /api/conversation-blacklist/:id/contexts (default omit_body=1, order=desc) does NOT emit context_view audit.
	var auditCountBefore int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&auditCountBefore).Error)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts", entryActiveUser.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	ctxBody := w.Body.Bytes()
	assert.Equal(t, int64(3), gjson.GetBytes(ctxBody, "data.total").Int())
	assert.Equal(t, int64(ctxSource.Id), gjson.GetBytes(ctxBody, "data.preferred_context_record_id").Int())
	assert.True(t, gjson.GetBytes(ctxBody, "data.raw_context_enabled").Bool())
	assert.Equal(t, "all", gjson.GetBytes(ctxBody, "data.raw_context_mode").String())
	assert.Equal(t, int64(ctxHitFP.Id), gjson.GetBytes(ctxBody, "data.items.0.id").Int())
	assert.Empty(t, gjson.GetBytes(ctxBody, "data.items.0.request").String())
	assert.True(t, gjson.GetBytes(ctxBody, "data.items.0.is_blacklist_hit").Bool())
	assert.Equal(t, int64(ctxSource.Id), gjson.GetBytes(ctxBody, "data.items.1.id").Int())
	assert.True(t, gjson.GetBytes(ctxBody, "data.items.1.is_source").Bool())
	assert.Empty(t, gjson.GetBytes(ctxBody, "data.items.1.request").String())
	assert.Equal(t, int64(ctxTurn1.Id), gjson.GetBytes(ctxBody, "data.items.2.id").Int())

	var auditCountAfterOmit int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&auditCountAfterOmit).Error)
	assert.Equal(t, auditCountBefore, auditCountAfterOmit)

	// 5. omit_body=0 decrypts encrypted records, respects order=asc, and records log.context_view audit.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts?omit_body=0&order=asc", entryActiveUser.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	decBody := w.Body.Bytes()
	assert.Equal(t, int64(ctxTurn1.Id), gjson.GetBytes(decBody, "data.items.0.id").Int())
	assert.Equal(t, int64(ctxSource.Id), gjson.GetBytes(decBody, "data.items.1.id").Int())
	assert.Contains(t, gjson.GetBytes(decBody, "data.items.1.request").String(), "secret prompt")
	assert.Contains(t, gjson.GetBytes(decBody, "data.items.1.response").String(), "cyber_policy")
	assert.Contains(t, gjson.GetBytes(decBody, "data.items.1.conversation_json").String(), "secret prompt")

	var auditCountAfterFull int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&auditCountAfterFull).Error)
	assert.Equal(t, auditCountBefore+1, auditCountAfterFull)

	// 6. Empty state reflects context_setting.Enabled=false & selective mode cleanly.
	common.OptionMapRWMutex.Lock()
	operation_setting.GetContextSetting().Enabled = false
	operation_setting.GetContextSetting().Mode = operation_setting.ContextModeSelective
	common.OptionMapRWMutex.Unlock()

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts", entryRevokedGlobal.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(0), gjson.GetBytes(w.Body.Bytes(), "data.total").Int())
	assert.Equal(t, int64(0), gjson.GetBytes(w.Body.Bytes(), "data.preferred_context_record_id").Int())
	assert.False(t, gjson.GetBytes(w.Body.Bytes(), "data.raw_context_enabled").Bool())
	assert.Equal(t, "selective", gjson.GetBytes(w.Body.Bytes(), "data.raw_context_mode").String())

	// 7. 404 & invalid id handling.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist/999999/contexts", nil))
	assert.Equal(t, http.StatusNotFound, w.Code)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/conversation-blacklist/abc/contexts", nil))
	assert.False(t, gjson.GetBytes(w.Body.Bytes(), "success").Bool())
}

func readBodyAndClose(t *testing.T, resp *http.Response) []byte {
	t.Helper()
	defer resp.Body.Close()
	buf := new(strings.Builder)
	tmp := make([]byte, 4096)
	for {
		n, err := resp.Body.Read(tmp)
		if n > 0 {
			buf.Write(tmp[:n])
		}
		if err != nil {
			break
		}
	}
	return []byte(buf.String())
}
