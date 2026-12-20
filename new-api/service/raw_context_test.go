package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRawContextTestDB(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	prevDB := model.LOG_DB
	prevType := common.LogDatabaseType()
	model.LOG_DB = db
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	require.NoError(t, model.MigrateContextRecords())

	prevSetting := operation_setting.SnapshotContextSetting()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetContextSetting() = prevSetting
		common.OptionMapRWMutex.Unlock()
		model.LOG_DB = prevDB
		common.SetLogDatabaseType(prevType)
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})
}

func setTestContextSetting(s operation_setting.ContextSetting) {
	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = s
	common.OptionMapRWMutex.Unlock()
}

func TestRawContextUnlimitedFullCaptureAndPingIgnore(t *testing.T) {
	setupRawContextTestDB(t)
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 0, // Unlimited: capture ALL raw context
		Mode:     operation_setting.ContextModeAll,
	})

	largePrompt := `{"model":"gpt-4o","messages":[{"role":"user","content":"` + strings.Repeat("完整的原始上下文测试-", 1500) + `"}]}`
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(largePrompt))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(common.RequestIdKey, "req-unlimited-1")
	c.Set("id", 7)
	c.Set("username", "zimu")
	c.Set("token_id", 42)
	c.Set("token_name", "prod-api-key")

	capture := StartRawContextCapture(c)
	require.NotNil(t, capture)

	// Simulate concurrent SSE keep-alive pings alongside large streaming chunks.
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for range 10 {
			_, _ = capture.Write([]byte(": PING\n\n"))
		}
	}()
	largeStream := "data: " + strings.Repeat("stream-chunk-payload-", 1200) + "\n\ndata: [DONE]\n\n"
	_, err := capture.WriteString(largeStream)
	require.NoError(t, err)
	wg.Wait()

	FinishRawContext(c, capture, &relaycommon.RelayInfo{
		OriginModelName: "gpt-4o",
		IsStream:        true,
	})

	stored, err := model.GetContextRecordByRequestId("req-unlimited-1", 7)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Equal(t, "zimu", stored.Username)
	assert.Equal(t, 42, stored.TokenId)
	assert.Equal(t, "prod-api-key", stored.TokenName)
	assert.Equal(t, "gpt-4o", stored.ModelName)
	assert.True(t, stored.IsStream)
	assert.False(t, stored.Truncated)
	assert.Equal(t, largePrompt, stored.Request)
	assert.Equal(t, largeStream, stored.Response)
	assert.NotContains(t, stored.Response, ": PING")
}

func TestRawContextUTF8MultiByteTruncationAndBinarySanitization(t *testing.T) {
	setupRawContextTestDB(t)
	// Limit 11 cuts right inside a 3-byte Chinese character ("你好世界" = 12 bytes).
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 11,
		Mode:     operation_setting.ContextModeAll,
	})

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader("你好世界！"))
	c.Set(common.RequestIdKey, "req-utf8-cut")
	c.Set("id", 3)

	capture := StartRawContextCapture(c)
	require.NotNil(t, capture)
	// Binary response with NUL bytes and invalid UTF-8 sequences.
	_, _ = capture.Write([]byte{'o', 'k', 0x00, 0xff, 0xfe, '!'})
	FinishRawContext(c, capture, nil)

	stored, err := model.GetContextRecordByRequestId("req-utf8-cut", 3)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.True(t, stored.Truncated, "request truncation alone must mark Truncated=true")
	assert.True(t, utf8.ValidString(stored.Request))
	assert.Equal(t, "你好世", stored.Request)
	assert.NotContains(t, stored.Request, "\uFFFD")

	assert.True(t, utf8.ValidString(stored.Response))
	assert.Equal(t, -1, bytes.IndexByte([]byte(stored.Response), 0), "NUL bytes must be stripped for PostgreSQL TEXT")
	assert.Contains(t, stored.Response, "ok")
}

func TestRawContextSelectivePerTokenAndPerUserControls(t *testing.T) {
	setupRawContextTestDB(t)
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:      true,
		MaxItems:     200,
		MaxBytes:     1024,
		Mode:         operation_setting.ContextModeSelective,
		TargetUsers:  "audited_user",
		TargetTokens: "audited_key",
	})

	newCtx := func(username, userMode, tokenName, tokenMode string) *gin.Context {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))
		c.Set("id", 10)
		c.Set("username", username)
		c.Set("token_id", 20)
		c.Set("token_name", tokenName)
		common.SetContextKey(c, constant.ContextKeyUserSetting, dto.UserSetting{RecordContext: userMode})
		common.SetContextKey(c, constant.ContextKeyTokenRecordContext, tokenMode)
		return c
	}

	assert.Nil(t, StartRawContextCapture(newCtx("normal_user", "inherit", "normal_key", "inherit")))
	assert.NotNil(t, StartRawContextCapture(newCtx("normal_user", "inherit", "normal_key", "enabled")))
	assert.NotNil(t, StartRawContextCapture(newCtx("normal_user", "enabled", "normal_key", "inherit")))
	assert.NotNil(t, StartRawContextCapture(newCtx("audited_user", "inherit", "normal_key", "inherit")))
	assert.NotNil(t, StartRawContextCapture(newCtx("normal_user", "inherit", "audited_key", "inherit")))
	assert.Nil(t, StartRawContextCapture(newCtx("audited_user", "inherit", "normal_key", "disabled")))
}

func TestRawContextCaptureConcurrentFlushAndStateInspection(t *testing.T) {
	setupRawContextTestDB(t)
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 4096,
		Mode:     operation_setting.ContextModeAll,
	})

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"stream":true}`))
	c.Set(common.RequestIdKey, "req-concurrent-flush")
	c.Set("id", 5)

	capture := StartRawContextCapture(c)
	require.NotNil(t, capture)

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for range 50 {
			_, _ = capture.Write([]byte(": PING\n\n"))
			capture.Flush()
		}
	}()
	go func() {
		defer wg.Done()
		for range 50 {
			_ = capture.Written()
			_ = capture.Size()
			_ = capture.Status()
		}
	}()
	capture.WriteHeader(http.StatusOK)
	capture.WriteHeaderNow()
	_, err := capture.WriteString("data: {\"type\":\"message_stop\"}\n\n")
	require.NoError(t, err)
	wg.Wait()

	FinishRawContext(c, capture, nil)
	stored, err := model.GetContextRecordByRequestId("req-concurrent-flush", 5)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Equal(t, "data: {\"type\":\"message_stop\"}\n\n", stored.Response)
}

func TestRunLogCleanupTaskPrunesContextRecordsWhenLogsTableIsEmpty(t *testing.T) {
	setupRawContextTestDB(t)
	prevMainDB := model.DB
	prevMainType := common.MainDatabaseType()
	model.DB = model.LOG_DB
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB = prevMainDB
		common.SetMainDatabaseType(prevMainType)
	})
	require.NoError(t, model.DB.AutoMigrate(&model.Log{}, &model.SystemTask{}, &model.SystemTaskLock{}))

	for i := range 7 {
		require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
			RequestId: fmt.Sprintf("cleanup-old-%d", i),
			UserId:    1,
			CreatedAt: 10 + int64(i),
			Request:   "{}",
			Response:  "{}",
		}))
	}
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		RequestId: "cleanup-fresh",
		UserId:    1,
		CreatedAt: 500,
		Request:   "{}",
		Response:  "{}",
	}))

	created, err := model.CreateSystemTask(
		model.SystemTaskTypeLogCleanup,
		LogCleanupPayload{TargetTimestamp: 100, BatchSize: 3},
		LogCleanupState{},
	)
	require.NoError(t, err)

	claimed, acquired, err := model.ClaimSystemTask(created.ID, model.SystemTaskTypeLogCleanup, "runner-ctx", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, acquired)
	require.NotNil(t, claimed)
	assert.Equal(t, created.TaskID, claimed.TaskID)

	runLogCleanupTask(context.Background(), claimed, "runner-ctx")

	finished, err := model.GetSystemTaskByTaskID(created.TaskID)
	require.NoError(t, err)
	require.NotNil(t, finished)
	assert.Equal(t, model.SystemTaskStatusSucceeded, finished.Status)

	var result LogCleanupResult
	require.NoError(t, common.UnmarshalJsonStr(finished.Result, &result))
	assert.EqualValues(t, 7, result.DeletedCount)

	records, total, err := model.GetContextRecords(model.ContextRecordFilter{}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, records, 1)
	assert.Equal(t, "cleanup-fresh", records[0].RequestId)
}

func TestRawContextIgnoresSingleNewlinePluginPingAndPersistsOnClientCancel(t *testing.T) {
	setupRawContextTestDB(t)
	streamChunk := "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hi\"}\n\n"
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: len(streamChunk),
		Mode:     operation_setting.ContextModeAll,
	})

	reqCtx, cancelReq := context.WithCancel(context.Background())
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, "/v1/responses", strings.NewReader(`{"stream":true}`))
	require.NoError(t, err)
	c.Request = req
	c.Set(common.RequestIdKey, "req-plugin-ping-abort")
	c.Set("id", 9)
	c.Set("username", "stream_user")
	c.Set("token_id", 31)

	capture := StartRawContextCapture(c)
	require.NotNil(t, capture)

	// Task-plugin SSE heartbeats emit single-newline ": PING\n" frames; they must
	// not pollute the buffer or consume MaxBytes before real SSE chunks arrive.
	for range 10 {
		_, writeErr := capture.Write([]byte(": PING\n"))
		require.NoError(t, writeErr)
	}
	_, err = capture.WriteString(streamChunk)
	require.NoError(t, err)

	// Simulate mid-stream client disconnect before FinishRawContext runs in defer.
	cancelReq()
	FinishRawContext(c, capture, &relaycommon.RelayInfo{
		OriginModelName: "plugin-stream-model",
		IsStream:        true,
	})

	stored, err := model.GetContextRecordByRequestId("req-plugin-ping-abort", 9)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Equal(t, streamChunk, stored.Response)
	assert.False(t, stored.Truncated, "plugin keep-alive pings must not count toward MaxBytes")
	assert.True(t, stored.IsStream)
}

func TestRawContextCompactInlineMediaAndHeadTailUTF8(t *testing.T) {
	setupRawContextTestDB(t)
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:          true,
		MaxItems:         200,
		MaxBytes:         512,
		Mode:             operation_setting.ContextModeAll,
		StripInlineMedia: true,
	})

	rawImg := bytes.Repeat([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A}, 400)
	b64Img := base64.StdEncoding.EncodeToString(rawImg)
	sum := sha256.Sum256(rawImg)
	expectedMarker := fmt.Sprintf("[media:image/png bytes=%d sha256=%s]", len(rawImg), hex.EncodeToString(sum[:])[:12])

	reqJSON := fmt.Sprintf(
		`{"model":"gpt-4o","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/png;base64,%s"}},{"type":"text","text":"describe trailing text"}]}]}`,
		b64Img,
	)

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(reqJSON))
	c.Set(common.RequestIdKey, "req-media-compact")
	c.Set("id", 7)

	capture := StartRawContextCapture(c)
	require.NotNil(t, capture)
	_, _ = capture.WriteString(`{"choices":[{"message":{"content":"a cat"}}]}`)
	FinishRawContext(c, capture, nil)

	stored, err := model.GetContextRecordByRequestId("req-media-compact", 7)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Equal(t, 1, stored.MediaStripped)
	assert.False(t, stored.Truncated, "stripping large inline image before truncation keeps trailing user prompt under MaxBytes")
	assert.Contains(t, stored.Request, expectedMarker)
	assert.Contains(t, stored.Request, "describe trailing text")

	// Also test provider-specific media fields & short base64 preservation.
	shortB64 := base64.StdEncoding.EncodeToString([]byte("short-data"))
	multiProvider := fmt.Sprintf(`{
		"source":{"type":"base64","media_type":"image/jpeg","data":%q},
		"inlineData":{"mimeType":"image/webp","data":%q},
		"inline_data":{"mime_type":"audio/mp3","data":%q},
		"input_audio":{"format":"wav","data":%q},
		"file_data":%q,
		"short":{"source":{"media_type":"text/plain","data":%q}}
	}`, b64Img, b64Img, b64Img, b64Img, b64Img, shortB64)
	compacted, count := compactInlineMedia([]byte(multiProvider), true)
	assert.Equal(t, 5, count)
	assert.Contains(t, string(compacted), shortB64)
	assert.NotContains(t, string(compacted), b64Img)

	// Head+tail UTF-8 truncation preserves valid rune boundaries on both ends.
	headTailInput := []byte(strings.Repeat("汉", 150) + strings.Repeat("字", 150))
	truncatedStr, didTrunc := truncateHeadTailUTF8(headTailInput, 220)
	assert.True(t, didTrunc)
	assert.True(t, utf8.ValidString(truncatedStr))
	assert.Contains(t, truncatedStr, "/* ... [truncated ")
	assert.True(t, strings.HasPrefix(truncatedStr, "汉"))
	assert.True(t, strings.HasSuffix(truncatedStr, "字"))
}

func TestRawContextConversationExtractionAcrossProtocols(t *testing.T) {
	// 1. OpenAI Chat SSE with reasoning, tool_calls, and secret masking.
	chatReq := `{"model":"gpt-4o","messages":[{"role":"system","content":"You are helpful."},{"role":"user","content":"Check sk-1234567890abcdefghijklmnop and AKIAIOSFODNN7EXAMPLE"}]}`
	chatResp := strings.Join([]string{
		`data: {"choices":[{"delta":{"reasoning_content":"thinking..."}}]}`,
		`data: {"choices":[{"delta":{"content":"Found Bearer tok_abcdefghij123456"}}]}`,
		`data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"lookup_user"}}]}}]}`,
		`data: [DONE]`,
	}, "\n\n")
	conv, preview, search, plain := extractContextConversation(chatReq, chatResp, string(types.RelayFormatOpenAI), 200, true)
	assert.Equal(t, "You are helpful.", conv.System)
	require.Len(t, conv.Turns, 1)
	assert.Equal(t, "user", conv.Turns[0].Role)
	assert.Equal(t, "Found Bearer tok_abcdefghij123456", conv.Reply)
	assert.Equal(t, "thinking...", conv.Reasoning)
	assert.Equal(t, []string{"lookup_user"}, conv.ToolCalls)
	assert.Equal(t, []ContextToolDetail{{Name: "lookup_user"}}, conv.ToolDetails)
	assert.NotContains(t, preview, "sk-1234567890")
	assert.NotContains(t, search, "AKIAIOSFODNN7EXAMPLE")
	assert.NotContains(t, search, "tok_abcdefghij123456")
	assert.Contains(t, preview, "[SECRET]")
	assert.Contains(t, plain, "sk-1234567890abcdefghijklmnop")

	// 2. OpenAI Responses SSE.
	respReq := `{"instructions":"Be concise","input":[{"role":"user","content":[{"type":"input_text","text":"hi responses"}]}]}`
	respSSE := "data: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"step1\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hello back\"}\n\n"
	conv2, _, _, _ := extractContextConversation(respReq, respSSE, string(types.RelayFormatOpenAIResponses), 200, true)
	assert.Equal(t, "Be concise", conv2.System)
	require.Len(t, conv2.Turns, 1)
	assert.Equal(t, "hi responses", conv2.Turns[0].Text)
	assert.Equal(t, "step1", conv2.Reasoning)
	assert.Equal(t, "hello back", conv2.Reply)

	// 3. Claude SSE.
	claudeReq := `{"system":"Claude sys","messages":[{"role":"user","content":"ping claude"}]}`
	claudeSSE := "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"ponder\"}}\n\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"pong claude\"}}\n\n"
	conv3, _, _, _ := extractContextConversation(claudeReq, claudeSSE, string(types.RelayFormatClaude), 200, true)
	assert.Equal(t, "Claude sys", conv3.System)
	assert.Equal(t, "ponder", conv3.Reasoning)
	assert.Equal(t, "pong claude", conv3.Reply)

	// 4. Gemini non-stream.
	geminiReq := `{"systemInstruction":{"parts":[{"text":"Gem sys"}]},"contents":[{"role":"user","parts":[{"text":"hi gem"}]}]}`
	geminiResp := `{"candidates":[{"content":{"parts":[{"text":"gem thought","thought":true},{"text":"gem answer"}]}}]}`
	conv4, _, _, _ := extractContextConversation(geminiReq, geminiResp, string(types.RelayFormatGemini), 200, false)
	assert.Equal(t, "Gem sys", conv4.System)
	assert.Equal(t, "gem thought", conv4.Reasoning)
	assert.Equal(t, "gem answer", conv4.Reply)

	// 5. OpenAI Chat streamed tool argument assembly + request tool/function turns.
	chatToolReq := `{
		"messages":[
			{"role":"user","content":"Check weather in Tokyo"},
			{"role":"assistant","reasoning_content":"need weather tool","tool_calls":[{"id":"call_1","type":"function","function":{"name":"get_weather","arguments":"{\"city\":\"Tokyo\"}"}}]},
			{"role":"tool","tool_call_id":"call_1","name":"get_weather","content":"{\"temp\":\"22C\"}"},
			{"role":"function","name":"legacy_fn","content":"legacy ok"}
		]
	}`
	chatToolSSE := strings.Join([]string{
		`data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_2","type":"function","function":{"name":"get_forecast","arguments":"{\"city\":"}}]}}]}`,
		`data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"Tokyo\",\"days\":3}"}}]}}]}`,
		`data: [DONE]`,
	}, "\n\n")
	conv5, preview5, search5, plain5 := extractContextConversation(chatToolReq, chatToolSSE, string(types.RelayFormatOpenAI), 200, true)
	require.Len(t, conv5.Turns, 4)
	assert.Equal(t, "assistant", conv5.Turns[1].Role)
	assert.Equal(t, "need weather tool", conv5.Turns[1].Reasoning)
	assert.Empty(t, conv5.Turns[1].Text)
	assert.Equal(t, []string{"get_weather"}, conv5.Turns[1].ToolCalls)
	assert.Equal(t, []ContextToolDetail{{ID: "call_1", Name: "get_weather", Arguments: `{"city":"Tokyo"}`}}, conv5.Turns[1].ToolDetails)
	assert.Equal(t, "tool", conv5.Turns[2].Role)
	assert.Equal(t, "call_1", conv5.Turns[2].ToolCallID)
	assert.Equal(t, "get_weather", conv5.Turns[2].ToolName)
	assert.Equal(t, `{"temp":"22C"}`, conv5.Turns[2].Text)
	assert.Equal(t, "tool", conv5.Turns[3].Role)
	assert.Equal(t, "legacy_fn", conv5.Turns[3].ToolName)
	assert.Equal(t, []string{"get_forecast"}, conv5.ToolCalls)
	assert.Equal(t, []ContextToolDetail{{ID: "call_2", Name: "get_forecast", Arguments: `{"city":"Tokyo","days":3}`}}, conv5.ToolDetails)
	assert.Contains(t, preview5, "Check weather in Tokyo")
	assert.Contains(t, search5, `"days":3`)
	assert.Contains(t, plain5, "need weather tool")

	// 6. Claude streamed tool_use assembly, thinking separation, and tool_result-only user normalization.
	claudeToolReq := `{
		"messages":[
			{"role":"user","content":"What is the policy?"},
			{"role":"assistant","content":[{"type":"thinking","thinking":"check policy"},{"type":"text","text":"Let me look."},{"type":"tool_use","id":"toolu_1","name":"lookup_policy","input":{"topic":"safety"}}]},
			{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","is_error":true,"content":[{"type":"text","text":"access denied"}]}]},
			{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_2","content":"part A"},{"type":"tool_result","tool_use_id":"toolu_3","is_error":true,"content":"part B"}]}
		]
	}`
	claudeToolSSE := strings.Join([]string{
		`data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_resp_1","name":"retry_lookup","input":{}}}`,
		`data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"topic\":"}}`,
		`data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"fallback\"}"}}`,
	}, "\n\n")
	conv6, preview6, search6, _ := extractContextConversation(claudeToolReq, claudeToolSSE, string(types.RelayFormatClaude), 200, true)
	require.Len(t, conv6.Turns, 4)
	assert.Equal(t, "assistant", conv6.Turns[1].Role)
	assert.Equal(t, "check policy", conv6.Turns[1].Reasoning)
	assert.Equal(t, "Let me look.", conv6.Turns[1].Text)
	assert.NotContains(t, conv6.Turns[1].Text, "check policy")
	assert.Equal(t, []ContextToolDetail{{ID: "toolu_1", Name: "lookup_policy", Arguments: `{"topic":"safety"}`}}, conv6.Turns[1].ToolDetails)
	// Single tool_result user message normalized to role="tool".
	assert.Equal(t, "tool", conv6.Turns[2].Role)
	assert.Equal(t, "toolu_1", conv6.Turns[2].ToolCallID)
	assert.True(t, conv6.Turns[2].IsError)
	assert.Equal(t, "access denied", conv6.Turns[2].Text)
	// Multi tool_result user message normalized to role="tool" with ToolDetails.
	assert.Equal(t, "tool", conv6.Turns[3].Role)
	assert.True(t, conv6.Turns[3].IsError)
	assert.Equal(t, []ContextToolDetail{
		{ID: "toolu_2", Output: "part A"},
		{ID: "toolu_3", Output: "part B", IsError: true},
	}, conv6.Turns[3].ToolDetails)
	// preview_text must pick the real user turn, not tool outputs.
	assert.Equal(t, "What is the policy?", preview6)
	assert.NotContains(t, preview6, "access denied")
	assert.NotContains(t, preview6, "part B")
	assert.Equal(t, []string{"retry_lookup"}, conv6.ToolCalls)
	assert.Equal(t, []ContextToolDetail{{ID: "toolu_resp_1", Name: "retry_lookup", Arguments: `{"topic":"fallback"}`}}, conv6.ToolDetails)
	assert.Contains(t, search6, `"topic":"fallback"`)
	assert.Contains(t, search6, "check policy")

	// 7. OpenAI Responses array function_call_output, reasoning input items, and streamed tool call dedup/merge.
	respToolReq := `{
		"input":[
			{"role":"user","content":"Find user 42"},
			{"type":"reasoning","id":"rs_1","summary":[{"type":"summary_text","text":"need db lookup"}],"content":[{"type":"reasoning_text","text":"checking schema"}]},
			{"type":"function_call","id":"fc_in_1","call_id":"call_in_1","name":"find_user","arguments":"{\"id\":42}"},
			{"type":"function_call_output","call_id":"call_in_1","output":[{"type":"input_text","text":"Alice"},{"type":"input_text","text":"Admin"}]}
		]
	}`
	respToolSSE := strings.Join([]string{
		`data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_out_1","type":"function_call","call_id":"call_out_1","name":"audit_user","arguments":""}}`,
		`data: {"type":"response.function_call_arguments.delta","item_id":"fc_out_1","output_index":0,"delta":"{\"id\":"}`,
		`data: {"type":"response.function_call_arguments.delta","item_id":"fc_out_1","output_index":0,"delta":"42}"}`,
		`data: {"type":"response.output_item.done","output_index":0,"item":{"id":"fc_out_1","type":"function_call","call_id":"call_out_1","name":"audit_user","arguments":"{\"id\":42}"}}`,
		`data: {"type":"response.completed","response":{"output":[{"id":"fc_out_1","type":"function_call","call_id":"call_out_1","name":"audit_user","arguments":"{\"id\":42}"}]}}`,
	}, "\n\n")
	conv7, _, search7, _ := extractContextConversation(respToolReq, respToolSSE, string(types.RelayFormatOpenAIResponses), 200, true)
	require.Len(t, conv7.Turns, 4)
	assert.Equal(t, "assistant", conv7.Turns[1].Role)
	assert.Equal(t, "need db lookup\nchecking schema", conv7.Turns[1].Reasoning)
	assert.Empty(t, conv7.Turns[1].Text)
	assert.Equal(t, "assistant", conv7.Turns[2].Role)
	assert.Equal(t, []string{"find_user"}, conv7.Turns[2].ToolCalls)
	assert.Equal(t, []ContextToolDetail{{ID: "call_in_1", Name: "find_user", Arguments: `{"id":42}`}}, conv7.Turns[2].ToolDetails)
	assert.Equal(t, "tool", conv7.Turns[3].Role)
	assert.Equal(t, "call_in_1", conv7.Turns[3].ToolCallID)
	assert.Equal(t, "Alice\nAdmin", conv7.Turns[3].Text)
	// Deduped/merged into a single ToolDetail.
	assert.Equal(t, []string{"audit_user"}, conv7.ToolCalls)
	assert.Equal(t, []ContextToolDetail{{ID: "call_out_1", Name: "audit_user", Arguments: `{"id":42}`}}, conv7.ToolDetails)
	assert.Contains(t, search7, "checking schema")

	// 8. Gemini thought, functionCall, and functionResponse normalization.
	gemToolReq := `{
		"contents":[
			{"role":"user","parts":[{"text":"Weather in Paris?"}]},
			{"role":"model","parts":[{"text":"gem internal thought","thought":true},{"functionCall":{"name":"get_weather","args":{"city":"Paris"}}}]},
			{"role":"user","parts":[{"functionResponse":{"name":"get_weather","response":{"temp":"18C"}}}]}
		]
	}`
	gemToolResp := `{"candidates":[{"content":{"parts":[{"functionCall":{"name":"format_reply","args":{"unit":"C"}}}]}}]}`
	conv8, preview8, search8, _ := extractContextConversation(gemToolReq, gemToolResp, string(types.RelayFormatGemini), 200, false)
	require.Len(t, conv8.Turns, 3)
	assert.Equal(t, "assistant", conv8.Turns[1].Role)
	assert.Equal(t, "gem internal thought", conv8.Turns[1].Reasoning)
	assert.Empty(t, conv8.Turns[1].Text)
	assert.Equal(t, []string{"get_weather"}, conv8.Turns[1].ToolCalls)
	assert.Equal(t, []ContextToolDetail{{Name: "get_weather", Arguments: `{"city":"Paris"}`}}, conv8.Turns[1].ToolDetails)
	assert.Equal(t, "tool", conv8.Turns[2].Role)
	assert.Equal(t, "get_weather", conv8.Turns[2].ToolName)
	assert.Equal(t, `{"temp":"18C"}`, conv8.Turns[2].Text)
	assert.Equal(t, "Weather in Paris?", preview8)
	assert.Equal(t, []string{"format_reply"}, conv8.ToolCalls)
	assert.Equal(t, []ContextToolDetail{{Name: "format_reply", Arguments: `{"unit":"C"}`}}, conv8.ToolDetails)
	assert.Contains(t, search8, `"unit":"C"`)
	assert.False(t, isConversationEmpty(ContextConversation{ToolDetails: []ContextToolDetail{{Name: "only_detail"}}}))
}

func TestRawContextComplianceProvisionalEncryptionAndSocket(t *testing.T) {
	setupRawContextTestDB(t)
	prevCrypto := common.CryptoSecret
	common.CryptoSecret = "unit-test-crypto-secret"
	t.Cleanup(func() { common.CryptoSecret = prevCrypto })

	require.NoError(t, operation_setting.ValidateContextSetting(operation_setting.ContextComplianceKeywordsOptionKey, "high:forbidden_phrase"))
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:            true,
		MaxItems:           200,
		MaxBytes:           4096,
		Mode:               operation_setting.ContextModeSelective,
		RecordOnRisk:       true,
		StripInlineMedia:   true,
		EncryptAtRest:      true,
		DetectSecretLeaks:  true,
		ComplianceKeywords: "high:forbidden_phrase",
	})

	// 1. Clean request under selective+RecordOnRisk is provisional and discarded.
	rec1 := httptest.NewRecorder()
	c1, _ := gin.CreateTestContext(rec1)
	c1.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"messages":[{"role":"user","content":"harmless question"}]}`))
	c1.Set(common.RequestIdKey, "req-prov-clean")
	c1.Set("id", 5)
	cap1 := StartRawContextCapture(c1)
	require.NotNil(t, cap1)
	_, _ = cap1.WriteString(`{"choices":[{"message":{"content":"harmless answer"}}]}`)
	FinishRawContext(c1, cap1, nil)

	storedClean, err := model.GetContextRecordByRequestId("req-prov-clean", 5)
	require.NoError(t, err)
	assert.Nil(t, storedClean)

	// 2. Risky request (plugin rejection + keyword + secret) is retained, tagged, encrypted, and decrypted cleanly.
	rec2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(rec2)
	c2.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"messages":[{"role":"user","content":"forbidden_phrase sk-1234567890abcdefghijklmnop"}]}`))
	c2.Request.RemoteAddr = "192.0.2.10:12345"
	c2.Set(common.RequestIdKey, "req-prov-risk")
	c2.Set(common.UpstreamRequestIdKey, "up-req-99")
	common.SetContextKey(c2, constant.ContextKeyChannelId, 77)
	c2.Set("id", 5)

	cap2 := StartRawContextCapture(c2)
	require.NotNil(t, cap2)
	cap2.WriteHeader(http.StatusForbidden)
	_, _ = cap2.WriteString(`{"error":{"code":"content_policy_violation","message":"blocked"}}`)
	FinishRawContext(c2, cap2, &relaycommon.RelayInfo{
		OriginModelName: "gpt-4o",
		RelayFormat:     types.RelayFormatOpenAI,
		RequestPluginRecord: []relaycommon.RequestPluginRecord{
			{
				Plugin:   "guardrail",
				Rejected: &relaycommon.RequestPluginRejected{Code: "blocked_input"},
				Findings: []relaycommon.RequestPluginCount{{Category: "pii", Count: 1}},
				Masked:   2,
			},
		},
	})

	storedRisk, err := model.GetContextRecordByRequestId("req-prov-risk", 5)
	require.NoError(t, err)
	require.NotNil(t, storedRisk)
	assert.Equal(t, "up-req-99", storedRisk.UpstreamRequestId)
	assert.Equal(t, 77, storedRisk.ChannelId)
	assert.Equal(t, "192.0.2.10", storedRisk.Ip)
	assert.Equal(t, "openai", storedRisk.RelayFormat)
	assert.Equal(t, model.ContextRiskBlocked, storedRisk.RiskLevel)
	assert.Equal(t, model.ContextReviewPending, storedRisk.ReviewStatus)
	assert.Contains(t, storedRisk.RiskTags, "auto:risk_captured")
	assert.Contains(t, storedRisk.RiskTags, "plugin:guardrail:rejected")
	assert.Contains(t, storedRisk.RiskTags, "upstream:policy_violation")
	assert.Contains(t, storedRisk.RiskTags, "rule:secret_leak")
	assert.True(t, storedRisk.Encrypted)
	assert.True(t, strings.HasPrefix(storedRisk.Request, "enc:v1:"))
	assert.True(t, strings.HasPrefix(storedRisk.Response, "enc:v1:"))
	assert.True(t, strings.HasPrefix(storedRisk.ConversationJSON, "enc:v1:"))
	assert.Greater(t, storedRisk.RequestBytes, 0)
	assert.Greater(t, storedRisk.ResponseBytes, 0)

	var hits []ContextRiskHit
	require.NoError(t, common.UnmarshalJsonStr(storedRisk.RiskSummary, &hits))
	assert.NotEmpty(t, hits)

	require.NoError(t, DecryptContextRecord(storedRisk))
	assert.True(t, storedRisk.Encrypted, "Encrypted badge stays true after decryption for UI visibility")
	assert.Contains(t, storedRisk.Request, "forbidden_phrase")
	assert.Contains(t, storedRisk.Response, "content_policy_violation")
	assert.Contains(t, storedRisk.ConversationJSON, "blocked")

	// 3. WebSocket capture (plus nil safety).
	var nilCap *RawContextCapture
	nilCap.AppendSocketEvent([]byte("ignored"))
	nilCap.SetSocketStatus(500)

	wsRec := httptest.NewRecorder()
	wsCtx, _ := gin.CreateTestContext(wsRec)
	wsCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", strings.NewReader(`{"model":"gpt-4o","input":"ws hello forbidden_phrase"}`))
	wsCtx.Set(common.RequestIdKey, "req-ws-risk")
	wsCtx.Set("id", 6)

	wsCap := StartRawContextSocketCapture(wsCtx)
	require.NotNil(t, wsCap)
	wsCap.AppendSocketEvent([]byte(`{"type":"response.output_text.delta","delta":"ws "}`))
	wsCap.AppendSocketEvent([]byte(`{"type":"response.output_text.delta","delta":"reply"}`))
	wsCap.SetSocketStatus(http.StatusOK)
	FinishRawContext(wsCtx, wsCap, &relaycommon.RelayInfo{
		OriginModelName: "gpt-4o",
		RelayFormat:     types.RelayFormatOpenAIResponses,
		IsStream:        true,
	})

	wsStored, err := model.GetContextRecordByRequestId("req-ws-risk", 6)
	require.NoError(t, err)
	require.NotNil(t, wsStored)
	assert.Equal(t, http.StatusOK, wsStored.Status)
	assert.True(t, wsStored.IsStream)
	require.NoError(t, DecryptContextRecord(wsStored))
	assert.Contains(t, wsStored.ConversationJSON, "ws reply")

	// 4. Writer flush & stop work cleanly and can resume on subsequent writes.
	flushCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	require.NoError(t, FlushRawContextWriter(flushCtx))
	StopRawContextWriter(flushCtx)
}

func TestRawContextSelectiveDecryptAndConversationState(t *testing.T) {
	encReq, err := common.EncryptSecret(`{"messages":[{"role":"user","content":"plain req"}]}`)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(`{"choices":[{"message":{"role":"assistant","content":"plain resp"}}]}`)
	require.NoError(t, err)
	encConv, err := common.EncryptSecret(`{"turns":[{"role":"user","text":"plain req"}],"reply":"plain resp"}`)
	require.NoError(t, err)

	// Conversation view decrypts ONLY ConversationJSON and ignores unreadable Request/Response.
	convOnly := &model.ContextRecord{
		Encrypted:        true,
		Request:          "enc:v1:corrupted-request-ciphertext",
		Response:         "enc:v1:corrupted-response-ciphertext",
		ConversationJSON: encConv,
	}
	require.NoError(t, DecryptContextRecordForView(convOnly, model.ContextRecordViewConversation))
	assert.Equal(t, `{"turns":[{"role":"user","text":"plain req"}],"reply":"plain resp"}`, convOnly.ConversationJSON)
	assert.Equal(t, "enc:v1:corrupted-request-ciphertext", convOnly.Request)
	assert.Equal(t, "enc:v1:corrupted-response-ciphertext", convOnly.Response)

	// Raw view decrypts ONLY Request/Response and ignores unreadable ConversationJSON.
	rawOnly := &model.ContextRecord{
		Encrypted:        true,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: "enc:v1:corrupted-conversation-ciphertext",
	}
	require.NoError(t, DecryptContextRecordForView(rawOnly, model.ContextRecordViewRaw))
	assert.Equal(t, `{"messages":[{"role":"user","content":"plain req"}]}`, rawOnly.Request)
	assert.Equal(t, `{"choices":[{"message":{"role":"assistant","content":"plain resp"}}]}`, rawOnly.Response)
	assert.Equal(t, "enc:v1:corrupted-conversation-ciphertext", rawOnly.ConversationJSON)

	// Full view decrypts all three fields.
	full := &model.ContextRecord{
		Encrypted:        true,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: encConv,
	}
	require.NoError(t, DecryptContextRecordForView(full, model.ContextRecordViewFull))
	assert.Contains(t, full.Request, "plain req")
	assert.Contains(t, full.Response, "plain resp")
	assert.Contains(t, full.ConversationJSON, "plain resp")

	// Corrupt ciphertext on the queried field returns an error.
	badConv := &model.ContextRecord{Encrypted: true, ConversationJSON: "enc:v1:broken"}
	assert.Error(t, DecryptContextRecordForView(badConv, model.ContextRecordViewConversation))
	badRaw := &model.ContextRecord{Encrypted: true, Request: "enc:v1:broken"}
	assert.Error(t, DecryptContextRecordForView(badRaw, model.ContextRecordViewRaw))

	// Encrypted record with empty ConversationJSON is a safe no-op.
	emptyEncConv := &model.ContextRecord{Encrypted: true, ConversationJSON: ""}
	require.NoError(t, DecryptContextRecordForView(emptyEncConv, model.ContextRecordViewConversation))
	assert.Empty(t, emptyEncConv.ConversationJSON)

	// Unencrypted record passes through untouched for every view.
	plainRec := &model.ContextRecord{
		Encrypted:        false,
		Request:          "raw-req",
		Response:         "raw-resp",
		ConversationJSON: `{"reply":"hi"}`,
	}
	for _, view := range []model.ContextRecordView{model.ContextRecordViewFull, model.ContextRecordViewConversation, model.ContextRecordViewRaw} {
		require.NoError(t, DecryptContextRecordForView(plainRec, view))
	}
	assert.Equal(t, "raw-req", plainRec.Request)
	assert.Equal(t, "raw-resp", plainRec.Response)
	assert.Equal(t, `{"reply":"hi"}`, plainRec.ConversationJSON)

	// Lightweight conversation_state inspection table.
	cases := []struct {
		name  string
		input string
		want  model.ContextConversationState
	}{
		{name: "empty", input: "", want: model.ContextConversationStateMissing},
		{name: "whitespace", input: "  \n\t ", want: model.ContextConversationStateMissing},
		{name: "valid_turns", input: `{"turns":[{"role":"user","text":"hi"}]}`, want: model.ContextConversationStateAvailable},
		{name: "valid_reply_only", input: `{"reply":"hello"}`, want: model.ContextConversationStateAvailable},
		{name: "valid_system_only", input: `{"system":"be helpful"}`, want: model.ContextConversationStateAvailable},
		{name: "valid_reasoning_only", input: `{"reasoning":"step 1"}`, want: model.ContextConversationStateAvailable},
		{name: "valid_tool_calls_only", input: `{"tool_calls":["search({})"]}`, want: model.ContextConversationStateAvailable},
		{name: "valid_tool_details_only", input: `{"tool_details":[{"name":"search","arguments":"{}"}]}`, want: model.ContextConversationStateAvailable},
		{name: "valid_error_message_only", input: `{"error_message":"rate limited"}`, want: model.ContextConversationStateAvailable},
		{name: "malformed_json", input: `{"turns":[{"role":"user"`, want: model.ContextConversationStateInvalid},
		{name: "trailing_garbage", input: `{"reply":"ok"} trailing`, want: model.ContextConversationStateInvalid},
		{name: "json_array", input: `[{"role":"user"}]`, want: model.ContextConversationStateInvalid},
		{name: "json_string", input: `"hello"`, want: model.ContextConversationStateInvalid},
		{name: "json_null", input: `null`, want: model.ContextConversationStateInvalid},
		{name: "empty_object", input: `{}`, want: model.ContextConversationStateInvalid},
		{name: "empty_turns_array", input: `{"turns":[]}`, want: model.ContextConversationStateInvalid},
		{name: "whitespace_reply_only", input: `{"reply":"   "}`, want: model.ContextConversationStateInvalid},
		{name: "turn_missing_role", input: `{"turns":[{"text":"no role"}]}`, want: model.ContextConversationStateInvalid},
		{name: "empty_tool_detail_object", input: `{"tool_details":[{}]}`, want: model.ContextConversationStateInvalid},
		{name: "wrong_turns_type", input: `{"turns":"invalid"}`, want: model.ContextConversationStateInvalid},
		{name: "wrong_turn_role_type", input: `{"turns":[{"role":123}]}`, want: model.ContextConversationStateInvalid},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, InspectContextConversationState(tc.input))
		})
	}
}
