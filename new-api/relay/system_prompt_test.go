package relay

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/codex"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func newTokenIngressContext(t *testing.T, method, path, contentType, body, tokenPrompt, tokenMode string) *gin.Context {
	t.Helper()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	c.Request = req
	if body != "" {
		storage, err := common.CreateBodyStorage([]byte(body))
		require.NoError(t, err)
		c.Set(common.KeyBodyStorage, storage)
		t.Cleanup(func() {
			if st, ok := c.Get(common.KeyBodyStorage); ok {
				if bs, ok := st.(common.BodyStorage); ok {
					_ = bs.Close()
				}
			}
		})
	}
	if tokenPrompt != "" {
		common.SetContextKey(c, constant.ContextKeyTokenSystemPrompt, tokenPrompt)
	}
	if tokenMode != "" {
		common.SetContextKey(c, constant.ContextKeyTokenSystemPromptMode, tokenMode)
	}
	return c
}

func readStoredBody(t *testing.T, c *gin.Context) []byte {
	t.Helper()
	storage, err := common.GetBodyStorage(c)
	require.NoError(t, err)
	data, err := storage.Bytes()
	require.NoError(t, err)
	return data
}

func TestChannelSettingsEffectiveSystemPromptMode(t *testing.T) {
	assert.Equal(t, dto.SystemPromptModeFallback, (dto.ChannelSettings{}).EffectiveSystemPromptMode())
	assert.Equal(t, dto.SystemPromptModePrepend, (dto.ChannelSettings{SystemPromptOverride: true}).EffectiveSystemPromptMode())
	assert.Equal(t, dto.SystemPromptModeAppend, (dto.ChannelSettings{SystemPromptMode: " Append "}).EffectiveSystemPromptMode())
	assert.Equal(t, dto.SystemPromptModeReplace, (dto.ChannelSettings{SystemPromptMode: "replace", SystemPromptOverride: false}).EffectiveSystemPromptMode())
	assert.Equal(t, dto.SystemPromptModeFallback, (dto.ChannelSettings{SystemPromptMode: "fallback", SystemPromptOverride: true}).EffectiveSystemPromptMode())
	assert.Equal(t, dto.SystemPromptModePrepend, (dto.ChannelSettings{SystemPromptMode: "invalid", SystemPromptOverride: true}).EffectiveSystemPromptMode())
}

func TestRenderPromptTemplateSinglePass(t *testing.T) {
	rendered := RenderPromptTemplate(
		"date={{date}} dt={{ datetime }} model={{model}} up={{upstream_model}} grp={{group}} uid={{user_id}} uname={{username}} tid={{token_id}} tname={{token_name}} cid={{channel_id}} unk={{unknown_var}}",
		PromptTemplateVars{
			Date:          "2026-11-14",
			DateTime:      "2026-11-14T08:00:00Z",
			Model:         "gpt-4o",
			UpstreamModel: "gpt-4o-2024",
			Group:         "vip",
			UserID:        42,
			Username:      "{{model}}-{{date}}",
			TokenID:       7,
			TokenName:     "prod-{{unknown_var}}",
			ChannelID:     99,
		},
	)
	assert.Equal(t,
		"date=2026-11-14 dt=2026-11-14T08:00:00Z model=gpt-4o up=gpt-4o-2024 grp=vip uid=42 uname={{model}}-{{date}} tid=7 tname=prod-{{unknown_var}} cid=99 unk={{unknown_var}}",
		rendered,
	)

	defaults := RenderPromptTemplate("{{date}}|{{datetime}}", PromptTemplateVars{})
	parts := strings.Split(defaults, "|")
	require.Len(t, parts, 2)
	assert.Regexp(t, regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`), parts[0])
	assert.Regexp(t, regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`), parts[1])
}

func TestApplyTokenSystemPromptIngressAllProtocolsAndModes(t *testing.T) {
	t.Run("OpenAI chat modes, developer role, content arrays, and Kimi tool preservation", func(t *testing.T) {
		// Fallback inserts before Kimi K3 tool-loading message and skips non-empty client prompt.
		kimiBody := `{"model":"kimi-k3","messages":[{"role":"system","tools":[{"type":"function","function":{"name":"search"}}]},{"role":"user","content":"hi"}]}`
		c := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "application/json", kimiBody, "Token Kimi rule", dto.SystemPromptModeFallback)
		changed, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		require.True(t, changed)
		patched := readStoredBody(t, c)
		assert.Equal(t, "system", gjson.GetBytes(patched, "messages.0.role").String())
		assert.Equal(t, "Token Kimi rule", gjson.GetBytes(patched, "messages.0.content").String())
		assert.False(t, gjson.GetBytes(patched, "messages.1.content").Exists(), "Kimi tool message must not gain content")
		assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyTokenSystemPromptApplied))
		assert.Equal(t, []string{"token"}, common.GetContextKeyStringSlice(c, constant.ContextKeyPromptInjectSources))

		// Fallback leaves existing developer message untouched.
		devBody := `{"model":"o3","messages":[{"role":"developer","content":"Client dev"},{"role":"user","content":"hi"}]}`
		cDev := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "application/json", devBody, "Should skip", dto.SystemPromptModeFallback)
		changed, apiErr = ApplyTokenSystemPromptIngress(cDev, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		assert.False(t, changed)
		assert.Empty(t, common.GetContextKeyStringSlice(cDev, constant.ContextKeyPromptInjectSources))

		// Prepend on content array preserves cache_control.
		arrBody := `{"model":"gpt-4o","messages":[{"role":"system","content":[{"type":"text","text":"Client rule","cache_control":{"type":"ephemeral"}}]},{"role":"user","content":"hi"}]}`
		cArr := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "application/json", arrBody, "Token prefix", dto.SystemPromptModePrepend)
		changed, apiErr = ApplyTokenSystemPromptIngress(cArr, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		require.True(t, changed)
		assert.True(t, common.GetContextKeyBool(cArr, constant.ContextKeyTokenSystemPromptApplied))
		patchedArr := readStoredBody(t, cArr)
		assert.Equal(t, "Token prefix", gjson.GetBytes(patchedArr, "messages.0.content.0.text").String())
		assert.Equal(t, "ephemeral", gjson.GetBytes(patchedArr, "messages.0.content.1.cache_control.type").String())

		// Replace drops extra non-tool system/developer messages while preserving Kimi tool message.
		multiBody := `{"model":"kimi-k3","messages":[{"role":"system","content":"Old 1"},{"role":"system","tools":[{"type":"function"}]},{"role":"developer","content":"Old 2"},{"role":"user","content":"hi"}]}`
		cRep := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "application/json", multiBody, "Replaced!", dto.SystemPromptModeReplace)
		changed, apiErr = ApplyTokenSystemPromptIngress(cRep, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		require.True(t, changed)
		assert.True(t, common.GetContextKeyBool(cRep, constant.ContextKeyTokenSystemPromptApplied))
		patchedRep := readStoredBody(t, cRep)
		require.Len(t, gjson.GetBytes(patchedRep, "messages").Array(), 3)
		assert.Equal(t, "Replaced!", gjson.GetBytes(patchedRep, "messages.0.content").String())
		assert.False(t, gjson.GetBytes(patchedRep, "messages.1.content").Exists())
		assert.Equal(t, "user", gjson.GetBytes(patchedRep, "messages.2.role").String())
	})

	t.Run("Responses instructions modes and compact skip", func(t *testing.T) {
		c := newTokenIngressContext(t, http.MethodPost, "/v1/responses", "application/json", `{"model":"gpt-5","instructions":"Client inst"}`, "Token inst", dto.SystemPromptModeAppend)
		changed, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatOpenAIResponses)
		require.Nil(t, apiErr)
		require.True(t, changed)
		assert.Equal(t, "Client inst\nToken inst", gjson.GetBytes(readStoredBody(t, c), "instructions").String())
		assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyTokenSystemPromptApplied))

		cCompact := newTokenIngressContext(t, http.MethodPost, "/v1/responses/compact", "application/json", `{"model":"gpt-5"}`, "Token inst", dto.SystemPromptModeReplace)
		changed, apiErr = ApplyTokenSystemPromptIngress(cCompact, types.RelayFormatOpenAIResponses)
		require.Nil(t, apiErr)
		assert.False(t, changed)
	})

	t.Run("Claude block array preserves cache_control on prepend and append", func(t *testing.T) {
		body := `{"model":"claude-sonnet-4","system":[{"type":"text","text":"Cached system","cache_control":{"type":"ephemeral"}}],"messages":[{"role":"user","content":"hi"}]}`
		c := newTokenIngressContext(t, http.MethodPost, "/v1/messages", "application/json", body, "Token header", dto.SystemPromptModePrepend)
		changed, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatClaude)
		require.Nil(t, apiErr)
		require.True(t, changed)
		patched := readStoredBody(t, c)
		assert.Equal(t, "Token header", gjson.GetBytes(patched, "system.0.text").String())
		assert.Equal(t, "ephemeral", gjson.GetBytes(patched, "system.1.cache_control.type").String())

		cApp := newTokenIngressContext(t, http.MethodPost, "/v1/messages", "application/json", body, "Token footer", dto.SystemPromptModeAppend)
		changed, apiErr = ApplyTokenSystemPromptIngress(cApp, types.RelayFormatClaude)
		require.Nil(t, apiErr)
		require.True(t, changed)
		patchedApp := readStoredBody(t, cApp)
		assert.Equal(t, "ephemeral", gjson.GetBytes(patchedApp, "system.0.cache_control.type").String())
		assert.Equal(t, "Token footer", gjson.GetBytes(patchedApp, "system.1.text").String())
	})

	t.Run("Gemini snake_case and camelCase systemInstruction", func(t *testing.T) {
		snakeBody := `{"system_instruction":{"parts":[{"text":"Client gem"}]},"contents":[{"role":"user","parts":[{"text":"hi"}]}]}`
		c := newTokenIngressContext(t, http.MethodPost, "/v1beta/models/gemini-2.5-flash:generateContent", "application/json", snakeBody, "Token gem", dto.SystemPromptModePrepend)
		changed, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatGemini)
		require.Nil(t, apiErr)
		require.True(t, changed)
		patched := readStoredBody(t, c)
		assert.Equal(t, "Token gem\nClient gem", gjson.GetBytes(patched, "system_instruction.parts.0.text").String())
		assert.False(t, gjson.GetBytes(patched, "systemInstruction").Exists())

		noInstBody := `{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}`
		c2 := newTokenIngressContext(t, http.MethodPost, "/v1beta/models/gemini-2.5-flash:generateContent", "application/json", noInstBody, "Default camel for {{model}}", dto.SystemPromptModeFallback)
		changed, apiErr = ApplyTokenSystemPromptIngress(c2, types.RelayFormatGemini)
		require.Nil(t, apiErr)
		require.True(t, changed)
		assert.Equal(t, "Default camel for gemini-2.5-flash", gjson.GetBytes(readStoredBody(t, c2), "systemInstruction.parts.0.text").String())
	})

	t.Run("skips multipart and enforces 413 body limit", func(t *testing.T) {
		cMulti := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "multipart/form-data; boundary=abc", `{"model":"gpt-4o","messages":[{"role":"user","content":"hi"}]}`, "Prompt", dto.SystemPromptModeFallback)
		changed, apiErr := ApplyTokenSystemPromptIngress(cMulti, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		assert.False(t, changed)

		prevMax := constant.MaxRequestBodyMB
		constant.MaxRequestBodyMB = 1
		t.Cleanup(func() {
			constant.MaxRequestBodyMB = prevMax
		})
		oversizedPrompt := strings.Repeat("x", (1<<20)+100)
		cLarge := newTokenIngressContext(t, http.MethodPost, "/v1/chat/completions", "application/json", `{"model":"gpt-4o","messages":[{"role":"user","content":"hi"}]}`, oversizedPrompt, dto.SystemPromptModeFallback)
		changed, apiErr = ApplyTokenSystemPromptIngress(cLarge, types.RelayFormatOpenAI)
		assert.False(t, changed)
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusRequestEntityTooLarge, apiErr.StatusCode)
	})
}

func TestApplyChannelSystemPromptMultiProtocolAndComposition(t *testing.T) {
	t.Run("Responses HTTP PrepareResponsesRequest & Codex avoids double injection", func(t *testing.T) {
		c := newTokenIngressContext(t, http.MethodPost, "/v1/responses", "application/json", `{"model":"gpt-5","input":"hi"}`, "Token rule {{model}}", dto.SystemPromptModeFallback)
		changed, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatOpenAIResponses)
		require.Nil(t, apiErr)
		require.True(t, changed)

		var req dto.OpenAIResponsesRequest
		require.NoError(t, common.Unmarshal(readStoredBody(t, c), &req))

		// Simulate distributor resetting ContextKeySystemPromptOverride on retry.
		common.SetContextKey(c, constant.ContextKeySystemPromptOverride, false)
		common.SetContextKey(c, constant.ContextKeyChannelId, 77)
		common.SetContextKey(c, constant.ContextKeyChannelModelMapping, `{"gpt-5":"gpt-5-codex"}`)
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			SystemPrompt:     "Channel {{upstream_model}} cid={{channel_id}}",
			SystemPromptMode: dto.SystemPromptModePrepend,
		})
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeCodex)

		info := &relaycommon.RelayInfo{
			OriginModelName: "gpt-5",
			RelayMode:       relayconstant.RelayModeResponses,
		}
		_, bodyReader, closer, prepErr := PrepareResponsesRequest(c, info, &req)
		require.Nil(t, prepErr)
		if closer != nil {
			t.Cleanup(func() { _ = closer.Close() })
		}
		outbound, err := io.ReadAll(bodyReader)
		require.NoError(t, err)
		assert.Equal(t, "Channel gpt-5-codex cid=77\nToken rule gpt-5", gjson.GetBytes(outbound, "instructions").String())
		assert.True(t, common.GetContextKeyBool(c, constant.ContextKeySystemPromptOverride))
		assert.Equal(t, []string{"token", "channel"}, common.GetContextKeyStringSlice(c, constant.ContextKeyPromptInjectSources))

		// Verify codex Adaptor itself keeps compact instructions fallback without double injecting.
		codexAdaptor := &codex.Adaptor{}
		compactOut, err := codexAdaptor.ConvertOpenAIResponsesRequest(c, &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelSetting: dto.ChannelSettings{
					SystemPrompt:     "Should not inject on compact",
					SystemPromptMode: dto.SystemPromptModeReplace,
				},
			},
			RelayMode: relayconstant.RelayModeResponsesCompact,
		}, dto.OpenAIResponsesRequest{Model: "gpt-5"})
		require.NoError(t, err)
		convertedCompact, ok := compactOut.(dto.OpenAIResponsesRequest)
		require.True(t, ok)
		assert.Equal(t, json.RawMessage(`""`), convertedCompact.Instructions)
	})

	t.Run("Claude & Gemini Channel modes preserve cache_control and composition", func(t *testing.T) {
		cClaude, _ := gin.CreateTestContext(httptest.NewRecorder())
		claudeReq := &dto.ClaudeRequest{
			Model: "claude-sonnet-4",
			System: []dto.ClaudeMediaMessage{
				{
					Type:         dto.ContentTypeText,
					Text:         strPtr("Existing block"),
					CacheControl: json.RawMessage(`{"type":"ephemeral"}`),
				},
			},
		}
		infoClaude := &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:         12,
				UpstreamModelName: "claude-upstream",
				ChannelSetting: dto.ChannelSettings{
					SystemPrompt:     "Channel append {{upstream_model}}",
					SystemPromptMode: dto.SystemPromptModeAppend,
				},
			},
			OriginModelName: "claude-sonnet-4",
		}
		ApplyChannelSystemPromptClaude(cClaude, infoClaude, claudeReq)
		blocks := claudeReq.ParseSystem()
		require.Len(t, blocks, 2)
		assert.Equal(t, json.RawMessage(`{"type":"ephemeral"}`), blocks[0].CacheControl)
		assert.Equal(t, "Channel append claude-upstream", blocks[1].GetText())
		assert.True(t, common.GetContextKeyBool(cClaude, constant.ContextKeySystemPromptOverride))

		cGem, _ := gin.CreateTestContext(httptest.NewRecorder())
		gemReq := &dto.GeminiChatRequest{
			SystemInstructions: &dto.GeminiChatContent{
				Parts: []dto.GeminiPart{{Text: "Existing gem"}},
			},
		}
		infoGem := &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelSetting: dto.ChannelSettings{
					SystemPrompt:     "Replaced gem",
					SystemPromptMode: dto.SystemPromptModeReplace,
				},
			},
		}
		ApplyChannelSystemPromptGemini(cGem, infoGem, gemReq)
		require.Len(t, gemReq.SystemInstructions.Parts, 1)
		assert.Equal(t, "Replaced gem", gemReq.SystemInstructions.Parts[0].Text)
		assert.True(t, common.GetContextKeyBool(cGem, constant.ContextKeySystemPromptOverride))
	})

	t.Run("Chat Completions to Claude channel applies ChannelSystemPrompt before ConvertOpenAIRequest", func(t *testing.T) {
		prevDB, prevLogDB, prevRedis := model.DB, model.LOG_DB, common.RedisEnabled
		db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
		require.NoError(t, err)
		require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Log{}, &model.Channel{}))
		model.DB = db
		model.LOG_DB = db
		common.RedisEnabled = false
		t.Cleanup(func() {
			model.DB = prevDB
			model.LOG_DB = prevLogDB
			common.RedisEnabled = prevRedis
		})

		user := &model.User{Username: "relay-prompt-user", Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100000, AffCode: "relay-prompt-aff"}
		require.NoError(t, db.Create(user).Error)
		tok := &model.Token{UserId: user.Id, Key: "sk-relay-prompt-claude", Name: "tok", Status: common.TokenStatusEnabled, UnlimitedQuota: true}
		require.NoError(t, db.Create(tok).Error)

		var capturedBody []byte
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var rErr error
			capturedBody, rErr = io.ReadAll(r.Body)
			if rErr != nil {
				http.Error(w, rErr.Error(), http.StatusBadRequest)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"msg_1","type":"message","role":"assistant","model":"claude-3-5-sonnet-20241022","content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":2}}`))
		}))
		defer server.Close()

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		common.SetContextKey(c, constant.ContextKeyChannelId, 88)
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeAnthropic)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-anthropic-key")
		common.SetContextKey(c, constant.ContextKeyChannelModelMapping, `{"gpt-4o":"claude-3-5-sonnet-20241022"}`)
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			SystemPrompt:     "Claude channel {{upstream_model}}",
			SystemPromptMode: dto.SystemPromptModeFallback,
		})

		info := &relaycommon.RelayInfo{
			UserId:          user.Id,
			TokenId:         tok.Id,
			RelayMode:       relayconstant.RelayModeChatCompletions,
			RelayFormat:     types.RelayFormatOpenAI,
			OriginModelName: "gpt-4o",
			Request: &dto.GeneralOpenAIRequest{
				Model: "gpt-4o",
				Messages: []dto.Message{
					{Role: "user", Content: "hello"},
				},
			},
		}
		apiErr := TextHelper(c, info)
		require.Nil(t, apiErr)
		assert.Equal(t, "Claude channel claude-3-5-sonnet-20241022", gjson.GetBytes(capturedBody, "system.0.text").String())
		assert.Equal(t, []string{"channel"}, common.GetContextKeyStringSlice(c, constant.ContextKeyPromptInjectSources))
	})

	t.Run("GenerateTextOtherInfo records token overwrite and prompt_inject_sources", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		common.SetContextKey(c, constant.ContextKeySystemPromptOverride, false)
		common.SetContextKey(c, constant.ContextKeyTokenSystemPromptApplied, true)
		common.SetContextKey(c, constant.ContextKeyPromptInjectSources, []string{"token", "channel"})

		other := service.GenerateTextOtherInfo(c, &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{}}, 1, 1, 1, 0, 0, 0, 1)
		snap := other.Snapshot()
		assert.Equal(t, true, snap["is_system_prompt_overwritten"])
		assert.Equal(t, []string{"token", "channel"}, snap["prompt_inject_sources"])
	})

	t.Run("Responses WebSocket ingress + reloadResponsesWSCreate preserves token instructions", func(t *testing.T) {
		body := `{"model":"gpt-5","input":"hi","instructions":"WS client"}`
		c := newTokenIngressContext(t, http.MethodGet, "/v1/responses", "application/json", body, "WS token", dto.SystemPromptModePrepend)
		tokenChanged, apiErr := ApplyTokenSystemPromptIngress(c, types.RelayFormatOpenAIResponses)
		require.Nil(t, apiErr)
		require.True(t, tokenChanged)

		var create responsesWSCreateRequest
		require.Nil(t, reloadResponsesWSCreate(c, &create))
		var inst string
		require.NoError(t, common.Unmarshal(create.Request.Instructions, &inst))
		assert.Equal(t, "WS token\nWS client", inst)
	})
}

func strPtr(s string) *string {
	return &s
}
