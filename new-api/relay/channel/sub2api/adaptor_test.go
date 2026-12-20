package sub2api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetRequestURLAlphaSearch(t *testing.T) {
	adaptor := &Adaptor{}
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: "https://sub2api.example",
		},
		RequestURLPath: "/v1/alpha/search",
		RelayMode:      relayconstant.RelayModeAlphaSearch,
	}

	url, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	assert.Equal(t, "https://sub2api.example/v1/alpha/search", url)
}

func TestAdaptorInheritsNewAPIResponsesCompactSupport(t *testing.T) {
	adaptor := &Adaptor{}
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: "https://sub2api.example",
		},
		RequestURLPath: "/v1/responses/compact",
		RelayMode:      relayconstant.RelayModeResponsesCompact,
	}

	url, err := adaptor.GetRequestURL(info)

	require.NoError(t, err)
	assert.Equal(t, "https://sub2api.example/v1/responses/compact", url)
	assert.Equal(t, "sub2api", adaptor.GetChannelName())
	assert.Empty(t, adaptor.GetModelList())
}

func TestConvertClaudeRequestPreservesAdaptiveThinkingForCompatibleModel(t *testing.T) {
	adaptor := &Adaptor{}
	maxTokens := uint(8192)
	temperature := 0.2
	topP := 0.99
	request := &dto.ClaudeRequest{
		Model:        "gpt-5.6-sol",
		MaxTokens:    &maxTokens,
		Temperature:  &temperature,
		TopP:         &topP,
		Thinking:     &dto.Thinking{Type: "adaptive", Display: "summarized"},
		OutputConfig: json.RawMessage(`{"effort":"xhigh","provider_option":true}`),
		Messages: []dto.ClaudeMessage{
			{Role: "user", Content: "hello"},
		},
	}
	info := &relaycommon.RelayInfo{
		OriginModelName: "gpt-5.6-sol",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType: constant.ChannelTypeSub2API,
		},
	}

	converted, err := adaptor.ConvertClaudeRequest(nil, info, request)

	require.NoError(t, err)
	assert.Same(t, request, converted)
	require.NotNil(t, request.Thinking)
	assert.Equal(t, "adaptive", request.Thinking.Type)
	assert.Equal(t, "summarized", request.Thinking.Display)
	assert.JSONEq(t, `{"effort":"xhigh","provider_option":true}`, string(request.OutputConfig))
	assert.Same(t, &temperature, request.Temperature)
	assert.Same(t, &topP, request.TopP)
	assert.Equal(t, "xhigh", info.ReasoningEffort)
	assert.Equal(t, "gpt-5.6-sol", info.UpstreamModelName)
}

func TestDoRequestRecordsClientRequestIDOfCurrentAttempt(t *testing.T) {
	requestID := "da981374-7b21-46ba-aa48-289ddb00692c"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if requestID != "" {
			w.Header().Set(ClientRequestIDHeader, requestID)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: server.URL,
		},
		RequestURLPath: "/v1/chat/completions",
	}
	adaptor := &Adaptor{}
	attempt := func() {
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))
		resp, err := adaptor.DoRequest(ctx, info, strings.NewReader(`{}`))
		require.NoError(t, err)
		require.NoError(t, resp.(*http.Response).Body.Close())
	}

	attempt()
	assert.Equal(t, requestID, ctx.GetString(common.UpstreamRequestIdKey))

	// A later attempt without the header must not keep the earlier ID.
	requestID = ""
	attempt()
	assert.Empty(t, ctx.GetString(common.UpstreamRequestIdKey))
}

func TestDoRequestForwardsStickySessionHeadersAndRespectsCustomOverride(t *testing.T) {
	var capturedHeaders http.Header
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedHeaders = r.Header.Clone()
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Request.Header.Set("session_id", "sess-client-1")
	ctx.Request.Header.Set("conversation_id", "conv-client-2")
	ctx.Request.Header.Set("X-Session-Affinity", "aff-client-3")
	ctx.Request.Header.Set("X-OpenCode-Session", "oc-client-4")
	ctx.Request.Header.Set("X-Untrusted-Custom", "should-not-forward")

	adaptor := &Adaptor{}
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: server.URL,
			ApiKey:         "sub2api-bridge-key",
		},
		RequestURLPath: "/v1/chat/completions",
	}

	resp, err := adaptor.DoRequest(ctx, info, strings.NewReader(`{}`))
	require.NoError(t, err)
	require.NoError(t, resp.(*http.Response).Body.Close())

	assert.Equal(t, "sess-client-1", capturedHeaders.Get("session_id"))
	assert.Equal(t, "conv-client-2", capturedHeaders.Get("conversation_id"))
	assert.Equal(t, "aff-client-3", capturedHeaders.Get("X-Session-Affinity"))
	assert.Equal(t, "oc-client-4", capturedHeaders.Get("X-OpenCode-Session"))
	assert.Empty(t, capturedHeaders.Get("X-Untrusted-Custom"))

	// Custom channel header_override must win over default sticky passthrough.
	info.HeadersOverride = map[string]any{
		"session_id": "forced-channel-session",
	}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Request.Header.Set("session_id", "sess-client-1")
	ctx.Request.Header.Set("conversation_id", "conv-client-2")

	resp, err = adaptor.DoRequest(ctx, info, strings.NewReader(`{}`))
	require.NoError(t, err)
	require.NoError(t, resp.(*http.Response).Body.Close())

	assert.Equal(t, "forced-channel-session", capturedHeaders.Get("session_id"))
	assert.Equal(t, "conv-client-2", capturedHeaders.Get("conversation_id"))
}

func TestDoRequestNormalizesPoolSchedulingErrorsAndPreservesRetryAfter(t *testing.T) {
	tests := []struct {
		name           string
		statusCode     int
		retryAfter     string
		upstreamBody   string
		originModel    string
		wantNormalized bool
		wantType       string
		wantCode       string
		wantContains   string
		forbidContains string
	}{
		{
			name:           "503 service temporarily unavailable",
			statusCode:     http.StatusServiceUnavailable,
			upstreamBody:   `{"error":{"message":"Service temporarily unavailable","type":"api_error"}}`,
			wantNormalized: true,
			wantType:       "service_unavailable",
			wantCode:       "upstream_unavailable",
			wantContains:   "temporarily unavailable",
		},
		{
			name:           "503 chat completions no available accounts",
			statusCode:     http.StatusServiceUnavailable,
			upstreamBody:   `{"error":{"message":"No available accounts: no available OpenAI accounts supporting model: gpt-4o","type":"api_error"}}`,
			wantNormalized: true,
			wantType:       "service_unavailable",
			wantCode:       "upstream_unavailable",
			wantContains:   "temporarily unavailable",
			forbidContains: "account",
		},
		{
			name:           "429 all accounts rate limited with Retry-After",
			statusCode:     http.StatusTooManyRequests,
			retryAfter:     "19",
			upstreamBody:   `{"type":"error","error":{"type":"rate_limit_error","message":"All available accounts are currently rate-limited. Please retry later."}}`,
			wantNormalized: true,
			wantType:       "rate_limit_error",
			wantCode:       "rate_limit_exceeded",
			wantContains:   "rate-limited",
			forbidContains: "account",
		},
		{
			name:           "404 model not supported in pool group",
			statusCode:     http.StatusNotFound,
			upstreamBody:   `{"error":{"message":"Model \"gpt-5-preview\" is not supported by any configured account in this group","type":"model_not_found"}}`,
			originModel:    "gpt-5-preview",
			wantNormalized: true,
			wantType:       "invalid_request_error",
			wantCode:       "model_not_found",
			wantContains:   `Model "gpt-5-preview" is not available.`,
			forbidContains: "group",
		},
		{
			name:           "404 unrelated upstream resource not found stays untouched",
			statusCode:     http.StatusNotFound,
			upstreamBody:   `{"error":{"message":"Response resp_123 not found","type":"invalid_request_error"}}`,
			wantNormalized: false,
			wantContains:   "Response resp_123 not found",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if tc.retryAfter != "" {
					w.Header().Set("Retry-After", tc.retryAfter)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.statusCode)
				_, _ = w.Write([]byte(tc.upstreamBody))
			}))
			defer server.Close()

			gin.SetMode(gin.TestMode)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))

			adaptor := &Adaptor{}
			info := &relaycommon.RelayInfo{
				OriginModelName: tc.originModel,
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:    constant.ChannelTypeSub2API,
					ChannelBaseUrl: server.URL,
					ApiKey:         "key",
				},
				RequestURLPath: "/v1/chat/completions",
			}

			resp, err := adaptor.DoRequest(ctx, info, strings.NewReader(`{}`))
			require.NoError(t, err)
			httpResp := resp.(*http.Response)
			defer httpResp.Body.Close()

			assert.Equal(t, tc.statusCode, httpResp.StatusCode)
			assert.Equal(t, tc.retryAfter, ctx.GetString(common.UpstreamRetryAfterKey))

			var parsed struct {
				Error struct {
					Message string `json:"message"`
					Type    string `json:"type"`
					Code    string `json:"code"`
				} `json:"error"`
			}
			require.NoError(t, json.NewDecoder(httpResp.Body).Decode(&parsed))
			assert.Contains(t, parsed.Error.Message, tc.wantContains)
			if tc.forbidContains != "" {
				assert.NotContains(t, strings.ToLower(parsed.Error.Message), tc.forbidContains)
			}
			if tc.wantNormalized {
				assert.Equal(t, tc.wantType, parsed.Error.Type)
				assert.Equal(t, tc.wantCode, parsed.Error.Code)
			}
		})
	}
}
