package plugins_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func getPromptInjectPlugin(t *testing.T) *jsplugin.LoadedPlugin {
	t.Helper()
	plugin, ok := jsplugin.DefaultRegistry.Generation().Get("prompt-inject")
	require.True(t, ok, "prompt-inject must be registered in DefaultRegistry")
	return plugin
}

func runPromptInject(t *testing.T, tctx jsplugin.TransformContext, body string) (jsplugin.TransformResult, string) {
	t.Helper()
	plugin := getPromptInjectPlugin(t)
	if len(tctx.Config) == 0 {
		tctx.Config = json.RawMessage(`{}`)
	}
	normalized, err := plugin.ValidateConfig(tctx.Config)
	require.NoError(t, err)
	tctx.Config = normalized
	if tctx.Stage == "" {
		tctx.Stage = "ingress"
	}
	if tctx.Instance.ID == "" {
		tctx.Instance.ID = "pi-test"
		tctx.Instance.Name = "Prompt Inject"
	}

	result, err := plugin.CallTransform(context.Background(), tctx, jsplugin.TransformRequest{
		Body: json.RawMessage(body),
	})
	require.NoError(t, err)
	require.Equal(t, "continue", result.Action)

	if len(result.Effects) == 0 {
		return result, body
	}
	patched, _ := applyEffects(t, body, result)
	return result, patched
}

func setTestRequestPluginInstances(t *testing.T, instances []request_plugin_setting.Instance) {
	t.Helper()
	require.NoError(t, i18n.Init())
	raw, err := common.Marshal(instances)
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: string(raw),
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
	})
}

func TestPromptInjectValidateConfig(t *testing.T) {
	plugin := getPromptInjectPlugin(t)

	t.Run("nil and empty object normalize with defaults", func(t *testing.T) {
		for _, raw := range []json.RawMessage{nil, json.RawMessage(`{}`)} {
			normalized, err := plugin.ValidateConfig(raw)
			require.NoError(t, err)
			var cfg map[string]any
			require.NoError(t, common.Unmarshal(normalized, &cfg))
			assert.Equal(t, "system", cfg["target"])
			assert.Equal(t, "prepend", cfg["mode"])
			assert.Equal(t, "", cfg["content"])
			assert.Equal(t, "\n\n", cfg["separator"])
			assert.Equal(t, true, cfg["templateVariables"])
			assert.Equal(t, "", cfg["modelPattern"])
			assert.Equal(t, []any{}, cfg["groups"])
			assert.Equal(t, []any{}, cfg["tokenIds"])
			assert.Equal(t, []any{}, cfg["userIds"])
			assert.Equal(t, "", cfg["notice"])
			assert.Equal(t, []any{}, cfg["rules"])
		}
	})

	t.Run("explicit empty separator is preserved and omitted sub-rule inheritance fields stay omitted", func(t *testing.T) {
		normalized, err := plugin.ValidateConfig(json.RawMessage(`{
			"target": "user_prefix",
			"mode": "append",
			"separator": "",
			"templateVariables": false,
			"tokenIds": [10, 20, 10],
			"rules": [
				{"content": "Inherited", "groups": ["vip"]},
				{"content": "Explicit", "target": "system", "mode": "replace", "separator": "", "templateVariables": true}
			]
		}`))
		require.NoError(t, err)
		var cfg struct {
			Target            string           `json:"target"`
			Mode              string           `json:"mode"`
			Separator         string           `json:"separator"`
			TemplateVariables bool             `json:"templateVariables"`
			TokenIds          []int            `json:"tokenIds"`
			Rules             []map[string]any `json:"rules"`
		}
		require.NoError(t, common.Unmarshal(normalized, &cfg))
		assert.Equal(t, "user_prefix", cfg.Target)
		assert.Equal(t, "append", cfg.Mode)
		assert.Equal(t, "", cfg.Separator)
		assert.False(t, cfg.TemplateVariables)
		require.Len(t, cfg.Rules, 2)

		assert.Equal(t, true, cfg.Rules[0]["enabled"])
		assert.NotContains(t, cfg.Rules[0], "target")
		assert.NotContains(t, cfg.Rules[0], "mode")
		assert.NotContains(t, cfg.Rules[0], "separator")
		assert.NotContains(t, cfg.Rules[0], "templateVariables")

		assert.Equal(t, "system", cfg.Rules[1]["target"])
		assert.Equal(t, "replace", cfg.Rules[1]["mode"])
		assert.Equal(t, "", cfg.Rules[1]["separator"])
		assert.Equal(t, true, cfg.Rules[1]["templateVariables"])
	})

	invalidConfigs := []struct {
		name string
		raw  string
	}{
		{"invalid top-level regex", `{"modelPattern": "[unclosed"}`},
		{"invalid rule regex", `{"rules": [{"content": "x", "modelPattern": "(abc"}]}`},
		{"null byte in content", `{"content": "hello\u0000world"}`},
		{"null byte in rule name", `{"rules": [{"name": "a\u0000b", "content": "x"}]}`},
		{"non-positive token id", `{"tokenIds": [0]}`},
		{"non-positive user id", `{"userIds": [-3]}`},
		{"notice too long", `{"notice": "` + strings.Repeat("a", 121) + `"}`},
		{"invalid target", `{"target": "assistant"}`},
		{"invalid mode", `{"mode": "overwrite"}`},
	}
	for _, tc := range invalidConfigs {
		t.Run("rejects "+tc.name, func(t *testing.T) {
			_, err := plugin.ValidateConfig(json.RawMessage(tc.raw))
			require.Error(t, err)
		})
	}
}

func TestPromptInjectOpenAIChat(t *testing.T) {
	const userOnly = `{"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]}`
	const withSystem = `{"model": "gpt-4o", "messages": [{"role": "system", "content": "Base"}, {"role": "user", "content": "Hello"}]}`

	t.Run("system fallback injects only when absent or empty", func(t *testing.T) {
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "fallback", "content": "Default sys"}`),
		}, userOnly)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [{"role": "system", "content": "Default sys"}, {"role": "user", "content": "Hello"}]
		}`, patched)

		res, skipped := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "fallback", "content": "Default sys", "notice": "applied"}`),
		}, withSystem)
		assert.Empty(t, res.Notice)
		assert.JSONEq(t, withSystem, skipped)

		devExisting := `{"model": "o3", "messages": [{"role": "developer", "content": "Dev rules"}, {"role": "user", "content": "Hi"}]}`
		res2, skipped2 := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "fallback", "content": "Default sys"}`),
		}, devExisting)
		assert.Empty(t, res2.Effects)
		assert.JSONEq(t, devExisting, skipped2)
	})

	t.Run("system prepend and append respect separator and developer role", func(t *testing.T) {
		_, prepended := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "prepend", "content": "Top", "separator": "\n---\n", "notice": "prompt injected"}`),
		}, withSystem)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [{"role": "system", "content": "Top\n---\nBase"}, {"role": "user", "content": "Hello"}]
		}`, prepended)

		const devBody = `{"model": "o3", "messages": [{"role": "developer", "content": "Dev"}, {"role": "user", "content": "Hi"}]}`
		res, appended := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "append", "content": "Tail", "notice": "appended"}`),
		}, devBody)
		assert.Equal(t, jsplugin.LocalizedText{"en": "appended"}, res.Notice)
		assert.JSONEq(t, `{
			"model": "o3",
			"messages": [{"role": "developer", "content": "Dev\n\nTail"}, {"role": "user", "content": "Hi"}]
		}`, appended)
	})

	t.Run("system replace removes duplicate non-tool system and developer messages cleanly", func(t *testing.T) {
		const multiSys = `{
			"model": "gpt-4o",
			"messages": [
				{"role": "system", "content": "Sys1"},
				{"role": "developer", "content": "Dev2"},
				{"role": "system", "content": "Sys3"},
				{"role": "user", "content": "Hello"}
			]
		}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "replace", "content": "Only sys"}`),
		}, multiSys)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [
				{"role": "system", "content": "Only sys"},
				{"role": "user", "content": "Hello"}
			]
		}`, patched)
	})

	t.Run("Kimi K3 tool-loading system message is never overwritten or removed", func(t *testing.T) {
		const kimiBody = `{
			"model": "kimi-k3",
			"messages": [
				{"role": "system", "tools": [{"type": "function", "function": {"name": "search"}}]},
				{"role": "user", "content": "Search news"}
			]
		}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "replace", "content": "Custom sys"}`),
		}, kimiBody)
		assert.JSONEq(t, `{
			"model": "kimi-k3",
			"messages": [
				{"role": "system", "content": "Custom sys"},
				{"role": "system", "tools": [{"type": "function", "function": {"name": "search"}}]},
				{"role": "user", "content": "Search news"}
			]
		}`, patched)

		const kimiWithSys = `{
			"model": "kimi-k3",
			"messages": [
				{"role": "system", "tools": [{"type": "function", "function": {"name": "calc"}}]},
				{"role": "system", "content": "Old sys"},
				{"role": "system", "content": "Extra sys"},
				{"role": "user", "content": "1+1"}
			]
		}`
		_, patched2 := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "system", "mode": "replace", "content": "New sys"}`),
		}, kimiWithSys)
		assert.JSONEq(t, `{
			"model": "kimi-k3",
			"messages": [
				{"role": "system", "tools": [{"type": "function", "function": {"name": "calc"}}]},
				{"role": "system", "content": "New sys"},
				{"role": "user", "content": "1+1"}
			]
		}`, patched2)
	})

	t.Run("user_prefix and user_suffix target first and last user turns or append new user message", func(t *testing.T) {
		const multiUser = `{
			"model": "gpt-4o",
			"messages": [
				{"role": "user", "content": "First"},
				{"role": "assistant", "content": "Mid"},
				{"role": "user", "content": "Last"}
			]
		}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "user_prefix", "content": "[Pre]", "separator": " "},
					{"target": "user_suffix", "content": "[Suf]", "separator": " "}
				]
			}`),
		}, multiUser)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [
				{"role": "user", "content": "[Pre] First"},
				{"role": "assistant", "content": "Mid"},
				{"role": "user", "content": "Last [Suf]"}
			]
		}`, patched)

		const assistantOnly = `{"model": "gpt-4o", "messages": [{"role": "assistant", "content": "Ready"}]}`
		_, appended := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "user_suffix", "content": "Go"}`),
		}, assistantOnly)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [{"role": "assistant", "content": "Ready"}, {"role": "user", "content": "Go"}]
		}`, appended)
	})
}

func TestPromptInjectAnthropicClaude(t *testing.T) {
	t.Run("preserves system blocks and cache_control breakpoints on prepend and append", func(t *testing.T) {
		const claudeBody = `{
			"model": "claude-sonnet-4-5",
			"system": [
				{"type": "text", "text": "Core policy", "cache_control": {"type": "ephemeral"}}
			],
			"messages": [
				{"role": "user", "content": [{"type": "image", "source": {"type": "base64", "data": "[media:0]"}}, {"type": "text", "text": "Analyze"}]}
			]
		}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "claude",
			Path:   "/v1/messages",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "prepend", "content": "Header"},
					{"target": "system", "mode": "append", "content": "Footer"},
					{"target": "user_prefix", "content": "Prefix:"},
					{"target": "user_suffix", "content": ":Suffix"}
				]
			}`),
		}, claudeBody)
		assert.JSONEq(t, `{
			"model": "claude-sonnet-4-5",
			"system": [
				{"type": "text", "text": "Header"},
				{"type": "text", "text": "Core policy", "cache_control": {"type": "ephemeral"}},
				{"type": "text", "text": "Footer"}
			],
			"messages": [
				{"role": "user", "content": [
					{"type": "text", "text": "Prefix:"},
					{"type": "image", "source": {"type": "base64", "data": "[media:0]"}},
					{"type": "text", "text": "Analyze"},
					{"type": "text", "text": ":Suffix"}
				]}
			]
		}`, patched)
	})

	t.Run("system fallback and replace on string system", func(t *testing.T) {
		const noSys = `{"model": "claude-3-7-sonnet", "messages": [{"role": "user", "content": "Hi"}]}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "claude",
			Config: json.RawMessage(`{"target": "system", "mode": "fallback", "content": "Be brief"}`),
		}, noSys)
		assert.JSONEq(t, `{
			"model": "claude-3-7-sonnet",
			"system": "Be brief",
			"messages": [{"role": "user", "content": "Hi"}]
		}`, patched)

		const withSys = `{"model": "claude-3-7-sonnet", "system": "Old", "messages": [{"role": "user", "content": "Hi"}]}`
		_, replaced := runPromptInject(t, jsplugin.TransformContext{
			Format: "claude",
			Config: json.RawMessage(`{"target": "system", "mode": "replace", "content": "New"}`),
		}, withSys)
		assert.JSONEq(t, `{
			"model": "claude-3-7-sonnet",
			"system": "New",
			"messages": [{"role": "user", "content": "Hi"}]
		}`, replaced)
	})
}

func TestPromptInjectResponsesAndGemini(t *testing.T) {
	t.Run("OpenAI Responses instructions and string or array input with media", func(t *testing.T) {
		const respStr = `{"model": "gpt-4.1", "instructions": "Existing", "input": "Explain this"}`
		_, patchedStr := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai_responses",
			Path:   "/v1/responses",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "append", "content": "Cite sources", "separator": " "},
					{"target": "user_prefix", "content": "[Task]", "separator": " "}
				]
			}`),
		}, respStr)
		assert.JSONEq(t, `{"model": "gpt-4.1", "instructions": "Existing Cite sources", "input": "[Task] Explain this"}`, patchedStr)

		const respArr = `{
			"model": "gpt-4.1",
			"input": [
				{"type": "message", "role": "user", "content": [{"type": "input_image", "image_url": "[media:0]"}, {"type": "input_text", "text": "Read"}]}
			]
		}`
		_, patchedArr := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai_responses",
			Path:   "/v1/responses",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "fallback", "content": "OCR expert"},
					{"target": "user_suffix", "content": "Return JSON."}
				]
			}`),
		}, respArr)
		assert.JSONEq(t, `{
			"model": "gpt-4.1",
			"instructions": "OCR expert",
			"input": [
				{"type": "message", "role": "user", "content": [
					{"type": "input_image", "image_url": "[media:0]"},
					{"type": "input_text", "text": "Read"},
					{"type": "input_text", "text": "Return JSON."}
				]}
			]
		}`, patchedArr)
	})

	t.Run("Google Gemini systemInstruction and system_instruction plus contents user turns", func(t *testing.T) {
		const geminiCamel = `{
			"contents": [
				{"parts": [{"inline_data": {"mime_type": "image/png", "data": "[media:0]"}}, {"text": "Describe"}]}
			]
		}`
		_, patchedCamel := runPromptInject(t, jsplugin.TransformContext{
			Format: "gemini",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "prepend", "content": "Vision helper"},
					{"target": "user_prefix", "content": "Look closely"}
				]
			}`),
		}, geminiCamel)
		assert.JSONEq(t, `{
			"systemInstruction": {"parts": [{"text": "Vision helper"}]},
			"contents": [
				{"parts": [{"text": "Look closely"}, {"inline_data": {"mime_type": "image/png", "data": "[media:0]"}}, {"text": "Describe"}]}
			]
		}`, patchedCamel)

		const geminiSnake = `{
			"system_instruction": {"parts": [{"text": "Initial"}]},
			"contents": [{"role": "user", "parts": [{"text": "Q1"}]}]
		}`
		_, patchedSnake := runPromptInject(t, jsplugin.TransformContext{
			Format: "gemini",
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "append", "content": "Extra"},
					{"target": "user_suffix", "content": "Be terse"}
				]
			}`),
		}, geminiSnake)
		assert.JSONEq(t, `{
			"system_instruction": {"parts": [{"text": "Initial"}, {"text": "Extra"}]},
			"contents": [{"role": "user", "parts": [{"text": "Q1"}, {"text": "Be terse"}]}]
		}`, patchedSnake)
	})
}

func TestPromptInjectMediaGuardAndSkippedRequests(t *testing.T) {
	t.Run("OpenAI user array content with [media:0] adds text block without rewriting media placeholder", func(t *testing.T) {
		const mediaChat = `{
			"model": "gpt-4o",
			"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "[media:0]"}}, {"type": "text", "text": "What is this?"}]}]
		}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "user_prefix", "content": "Describe briefly:"}`),
		}, mediaChat)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [{"role": "user", "content": [
				{"type": "text", "text": "Describe briefly:"},
				{"type": "image_url", "image_url": {"url": "[media:0]"}},
				{"type": "text", "text": "What is this?"}
			]}]
		}`, patched)
	})

	t.Run("string containing [media:0] and non-chat endpoints are skipped cleanly", func(t *testing.T) {
		const rawMediaString = `{"model": "gpt-4o", "messages": [{"role": "user", "content": "See [media:0]"}]}`
		res, unchanged := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Config: json.RawMessage(`{"target": "user_prefix", "content": "Notice"}`),
		}, rawMediaString)
		assert.Empty(t, res.Effects)
		assert.JSONEq(t, rawMediaString, unchanged)

		for _, tc := range []struct {
			format string
			path   string
			body   string
		}{
			{"openai_responses", "/v1/responses/compact", `{"model": "gpt-4.1", "input": "hello"}`},
			{"openai_embedding", "/v1/embeddings", `{"model": "text-embedding-3-small", "input": "hello"}`},
			{"openai_image", "/v1/images/generations", `{"model": "gpt-image-1", "prompt": "cat"}`},
			{"openai_audio", "/v1/audio/speech", `{"model": "tts-1", "input": "hi"}`},
			{"rerank", "/v1/rerank", `{"model": "bge-reranker", "query": "q"}`},
			{"mj_proxy", "/mj/submit/imagine", `{"prompt": "sunset"}`},
		} {
			r, out := runPromptInject(t, jsplugin.TransformContext{
				Format: tc.format,
				Path:   tc.path,
				Config: json.RawMessage(`{"target": "system", "content": "Should not inject"}`),
			}, tc.body)
			assert.Empty(t, r.Effects, tc.format)
			assert.JSONEq(t, tc.body, out, tc.format)
		}
	})
}

func TestPromptInjectTemplatesFilteringAndSequentialRules(t *testing.T) {
	t.Run("single-pass template substitution preserves unknown tags and avoids re-expansion", func(t *testing.T) {
		const body = `{"model": "gpt-4o", "messages": [{"role": "user", "content": "Ping"}]}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format:        "openai",
			Model:         "gpt-4o",
			UpstreamModel: "gpt-4o-2024-11-20",
			Group:         "vip",
			Channel:       &jsplugin.TransformChannel{ID: 42, Type: 1},
			User:          jsplugin.TransformUser{ID: 7, Username: "{{model}}"},
			Token:         &jsplugin.TransformToken{ID: 99, Name: "prod-{{group}}"},
			Config: json.RawMessage(`{
				"target": "system",
				"content": "d={{date}} dt={{datetime}} m={{model}} up={{upstream_model}} g={{group}} uid={{user_id}} u={{username}} tid={{token_id}} tn={{token_name}} ch={{channel_id}} keep={{unknown_var}}"
			}`),
		}, body)

		var parsed struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		require.NoError(t, common.Unmarshal([]byte(patched), &parsed))
		require.Len(t, parsed.Messages, 2)
		now := time.Now().UTC()
		sysText := parsed.Messages[0].Content
		assert.Contains(t, sysText, "d="+now.Format("2006-01-02"))
		assert.Contains(t, sysText, "dt="+now.Format("2006-01-02")+"T")
		assert.Contains(t, sysText, " m=gpt-4o up=gpt-4o-2024-11-20 g=vip uid=7 u={{model}} tid=99 tn=prod-{{group}} ch=42 keep={{unknown_var}}")
	})

	t.Run("templateVariables false leaves placeholders literal", func(t *testing.T) {
		const body = `{"model": "gpt-4o", "messages": [{"role": "user", "content": "Ping"}]}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Model:  "gpt-4o",
			Config: json.RawMessage(`{"target": "system", "content": "Literal {{model}}", "templateVariables": false}`),
		}, body)
		assert.Contains(t, patched, "Literal {{model}}")
	})

	t.Run("instance pre-filters, rule filters, and sequential multi-rule composition", func(t *testing.T) {
		const cfg = `{
			"modelPattern": "^gpt-",
			"tokenIds": [10],
			"userIds": [5],
			"notice": "rules applied",
			"rules": [
				{"id": "disabled", "enabled": false, "target": "system", "content": "Skip me"},
				{"id": "wrong-group", "groups": ["admin"], "target": "system", "content": "Admin only"},
				{"id": "prepend-first", "groups": ["default"], "models": ["gpt-4o-up"], "target": "system", "mode": "prepend", "content": "First"},
				{"id": "append-second", "modelPattern": "4o-up$", "tokenIds": [10], "userIds": [5], "target": "system", "mode": "append", "separator": "\n", "content": "Second"}
			]
		}`
		const body = `{"model": "gpt-alias", "messages": [{"role": "user", "content": "Hi"}]}`

		// Blocked by instance pre-filter when token ID does not match.
		blockedRes, blockedBody := runPromptInject(t, jsplugin.TransformContext{
			Format:        "openai",
			Model:         "gpt-alias",
			UpstreamModel: "gpt-4o-up",
			Group:         "default",
			User:          jsplugin.TransformUser{ID: 5},
			Token:         &jsplugin.TransformToken{ID: 11},
			Config:        json.RawMessage(cfg),
		}, body)
		assert.Empty(t, blockedRes.Effects)
		assert.Empty(t, blockedRes.Notice)
		assert.JSONEq(t, body, blockedBody)

		// Matching pre-filter evaluates matching rules sequentially.
		res, patched := runPromptInject(t, jsplugin.TransformContext{
			Format:        "openai",
			Model:         "gpt-alias",
			UpstreamModel: "gpt-4o-up",
			Group:         "default",
			User:          jsplugin.TransformUser{ID: 5},
			Token:         &jsplugin.TransformToken{ID: 10},
			Config:        json.RawMessage(cfg),
		}, body)
		assert.Equal(t, jsplugin.LocalizedText{"en": "rules applied"}, res.Notice)
		assert.JSONEq(t, `{
			"model": "gpt-alias",
			"messages": [{"role": "system", "content": "First\nSecond"}, {"role": "user", "content": "Hi"}]
		}`, patched)
	})

	t.Run("sub-rules inherit omitted target, mode, empty separator, and templateVariables from parent policy", func(t *testing.T) {
		const chatBody = `{
			"model": "gpt-4o",
			"messages": [
				{"role": "system", "content": "Base"},
				{"role": "user", "content": "UserMsg"}
			]
		}`
		_, topEmptySep := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Model:  "gpt-4o",
			Config: json.RawMessage(`{"target": "system", "mode": "prepend", "separator": "", "content": "Top:"}`),
		}, chatBody)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [
				{"role": "system", "content": "Top:Base"},
				{"role": "user", "content": "UserMsg"}
			]
		}`, topEmptySep)

		_, inherited := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai",
			Model:  "gpt-4o",
			Config: json.RawMessage(`{
				"target": "user_prefix",
				"mode": "append",
				"separator": "",
				"templateVariables": false,
				"rules": [
					{"content": "[{{model}}]"},
					{"content": "::{{model}}", "target": "system", "templateVariables": true}
				]
			}`),
		}, chatBody)
		assert.JSONEq(t, `{
			"model": "gpt-4o",
			"messages": [
				{"role": "system", "content": "Base::gpt-4o"},
				{"role": "user", "content": "[{{model}}]UserMsg"}
			]
		}`, inherited)
	})
}

func TestPromptInjectRealtimeAndRelayPipeline(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("Realtime ClientEvent skips conversation.item.create and handles session.update and response.create", func(t *testing.T) {
		setTestRequestPluginInstances(t, []request_plugin_setting.Instance{{
			ID:      "pi-rt",
			Name:    "Realtime Inject",
			Plugin:  "prompt-inject",
			Enabled: true,
			Global:  true,
			Config: json.RawMessage(`{
				"rules": [
					{"target": "system", "mode": "prepend", "content": "Voice sys"},
					{"target": "user_suffix", "content": "Speak clearly"}
				]
			}`),
		}})

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/realtime", nil)
		c.Set("group", "default")
		c.Set("id", 1)
		c.Set("token_id", 2)
		c.Set(common.RequestIdKey, "req-rt")
		requestplugin.StartRealtime(c)
		info := &relaycommon.RelayInfo{
			UsingGroup:      "default",
			OriginModelName: "gpt-realtime",
			UserId:          1,
			TokenId:         2,
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:   3,
				ChannelType: 1,
			},
		}
		rt := requestplugin.NewRealtime(c, info, func([]byte) {}, func([]byte) {})
		require.NotNil(t, rt)

		// 1) conversation.item.create must be skipped untouched.
		itemCreate := []byte(`{"type":"conversation.item.create","item":{"type":"message","role":"user","content":[{"type":"input_text","text":"Hello"}]}}`)
		patchedItem, dropped := rt.ClientEvent("conversation.item.create", itemCreate)
		assert.False(t, dropped)
		assert.Nil(t, patchedItem)

		// 2) session.update only injects system instructions (never user_suffix).
		sessionUpdate := []byte(`{"type":"session.update","session":{"instructions":"Existing"}}`)
		patchedSess, dropped := rt.ClientEvent("session.update", sessionUpdate)
		require.False(t, dropped)
		require.NotNil(t, patchedSess)
		assert.JSONEq(t, `{"type":"session.update","session":{"instructions":"Voice sys\n\nExisting"}}`, string(patchedSess))

		// 3) response.create applies system instructions and user_suffix onto array input.
		respCreate := []byte(`{
			"type":"response.create",
			"response":{
				"instructions":"Answer user",
				"input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"Hi"}]}]
			}
		}`)
		patchedResp, dropped := rt.ClientEvent("response.create", respCreate)
		require.False(t, dropped)
		require.NotNil(t, patchedResp)
		assert.JSONEq(t, `{
			"type":"response.create",
			"response":{
				"instructions":"Voice sys\n\nAnswer user",
				"input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"Hi"},{"type":"input_text","text":"Speak clearly"}]}]
			}
		}`, string(patchedResp))
	})

	t.Run("Realtime response.create never changes non-array input type", func(t *testing.T) {
		const raw = `{"instructions": "Sys", "input": "raw string"}`
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Format: "openai_responses",
			Path:   "/v1/realtime",
			Config: json.RawMessage(`{"target": "user_suffix", "content": "Ignored"}`),
		}, raw)
		assert.JSONEq(t, raw, patched)
	})

	t.Run("requestplugin.Ingress and DryRun execute prompt-inject cleanly", func(t *testing.T) {
		setTestRequestPluginInstances(t, []request_plugin_setting.Instance{{
			ID:      "pi-ingress",
			Name:    "Global Prompt",
			Plugin:  "prompt-inject",
			Enabled: true,
			Global:  true,
			Config:  json.RawMessage(`{"target": "system", "mode": "prepend", "content": "Policy {{group}}", "notice": "injected"}`),
		}})

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"Hello"}]}`))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("group", "vip")

		steps, record, apiErr := requestplugin.Ingress(c, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		require.Len(t, steps, 1)
		require.Len(t, record, 1)
		assert.Equal(t, map[string]string{"en": "injected"}, record[0].Notice)

		storage, err := common.GetBodyStorage(c)
		require.NoError(t, err)
		bodyBytes, err := storage.Bytes()
		require.NoError(t, err)
		assert.JSONEq(t, `{"model":"gpt-4o","messages":[{"role":"system","content":"Policy vip"},{"role":"user","content":"Hello"}]}`, string(bodyBytes))

		dry := requestplugin.DryRun(context.Background(), requestplugin.DryRunInput{
			Format: "claude",
			Path:   "/v1/messages",
			Model:  "claude-sonnet-4-5",
			Group:  "pro",
			Body:   []byte(`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Hi"}]}`),
		})
		assert.Nil(t, dry.Rejected)
		assert.Nil(t, dry.Failed)
		assert.JSONEq(t, `{"model":"claude-sonnet-4-5","system":"Policy pro","messages":[{"role":"user","content":"Hi"}]}`, string(dry.Body))
	})
}

func TestPromptInjectGroupScopeIsolation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
	})

	t.Run("LoadFromDB normalizes legacy prompt-inject global+groups while preserving other plugins", func(t *testing.T) {
		raw := `[
			{"id":"pi-legacy","name":"Legacy Group","plugin":"prompt-inject","enabled":true,"global":true,"groups":[" vip ","vip","pro"],"config":{"target":"system","mode":"prepend","content":"VIP"}},
			{"id":"other-keep","name":"Generic","plugin":"other-plugin","enabled":true,"global":true,"groups":["vip"],"config":{}}
		]`
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: raw,
		}))
		instances := request_plugin_setting.GetInstances()
		require.Len(t, instances, 2)
		assert.False(t, instances[0].Global)
		assert.Equal(t, []string{" vip ", "vip", "pro"}, instances[0].Groups)
		assert.True(t, instances[1].Global)
		assert.Equal(t, []string{"vip"}, instances[1].Groups)
	})

	t.Run("ingress runs only for matching groups even when stored JSON had global=true", func(t *testing.T) {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: `[{"id":"pi-vip","name":"VIP Policy","plugin":"prompt-inject","enabled":true,"global":true,"groups":["vip"],"config":{"target":"system","mode":"prepend","content":"VIP ONLY"}}]`,
		}))
		origBody := `{"model":"gpt-4o","messages":[{"role":"user","content":"Hello"}]}`

		cOther, _ := gin.CreateTestContext(httptest.NewRecorder())
		cOther.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(origBody))
		cOther.Request.Header.Set("Content-Type", "application/json")
		cOther.Set(string(constant.ContextKeyUsingGroup), "default")
		steps, record, apiErr := requestplugin.Ingress(cOther, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		assert.Empty(t, steps)
		assert.Empty(t, record)
		if storage, err := common.GetBodyStorage(cOther); err == nil {
			raw, err := storage.Bytes()
			require.NoError(t, err)
			assert.JSONEq(t, origBody, string(raw))
		} else {
			raw, err := io.ReadAll(cOther.Request.Body)
			require.NoError(t, err)
			assert.JSONEq(t, origBody, string(raw))
		}

		cVIP, _ := gin.CreateTestContext(httptest.NewRecorder())
		cVIP.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(origBody))
		cVIP.Request.Header.Set("Content-Type", "application/json")
		cVIP.Set(string(constant.ContextKeyUsingGroup), "vip")
		steps, record, apiErr = requestplugin.Ingress(cVIP, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		require.Len(t, steps, 1)
		require.Len(t, record, 1)
		storage, err := common.GetBodyStorage(cVIP)
		require.NoError(t, err)
		bodyBytes, err := storage.Bytes()
		require.NoError(t, err)
		assert.JSONEq(t, `{"model":"gpt-4o","messages":[{"role":"system","content":"VIP ONLY"},{"role":"user","content":"Hello"}]}`, string(bodyBytes))
	})

	t.Run("channel-bound and auto group late ingress enforce group isolation", func(t *testing.T) {
		setTestRequestPluginInstances(t, []request_plugin_setting.Instance{{
			ID:      "pi-bound-vip",
			Name:    "Bound VIP",
			Plugin:  "prompt-inject",
			Enabled: true,
			Global:  false,
			Groups:  []string{"vip"},
			Config:  json.RawMessage(`{"target":"system","mode":"prepend","content":"VIP BOUND"}`),
		}})
		origBody := `{"model":"gpt-4o","messages":[{"role":"user","content":"Hello"}]}`

		// Key in auto group: early ingress skips; attempt on channel bound to pi-bound-vip
		// must skip when auto settles on default and inject when auto settles on vip.
		cAuto, _ := gin.CreateTestContext(httptest.NewRecorder())
		cAuto.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(origBody))
		cAuto.Request.Header.Set("Content-Type", "application/json")
		cAuto.Set(string(constant.ContextKeyUsingGroup), "auto")
		steps, record, apiErr := requestplugin.Ingress(cAuto, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		assert.Empty(t, steps)
		assert.Empty(t, record)

		info := &relaycommon.RelayInfo{
			RelayFormat:     types.RelayFormatOpenAI,
			OriginModelName: "gpt-4o",
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:         3,
				ChannelType:       1,
				UpstreamModelName: "gpt-4o",
				ChannelSetting:    dto.ChannelSettings{RequestPlugins: []string{"pi-bound-vip"}},
			},
		}
		cAuto.Set(string(constant.ContextKeyAutoGroup), "default")
		outDefault, apiErr := requestplugin.Outbound(cAuto, info, []byte(origBody))
		require.Nil(t, apiErr)
		assert.JSONEq(t, origBody, string(outDefault))

		cAuto.Set(string(constant.ContextKeyAutoGroup), "vip")
		outVIP, apiErr := requestplugin.Outbound(cAuto, info, []byte(origBody))
		require.Nil(t, apiErr)
		assert.JSONEq(t, `{"model":"gpt-4o","messages":[{"role":"system","content":"VIP BOUND"},{"role":"user","content":"Hello"}]}`, string(outVIP))

		// Key directly in unselected group routed onto a channel bound to pi-bound-vip must skip.
		cDefault, _ := gin.CreateTestContext(httptest.NewRecorder())
		cDefault.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(origBody))
		cDefault.Request.Header.Set("Content-Type", "application/json")
		cDefault.Set(string(constant.ContextKeyUsingGroup), "default")
		steps, record, apiErr = requestplugin.Ingress(cDefault, types.RelayFormatOpenAI)
		require.Nil(t, apiErr)
		assert.Empty(t, steps)
		assert.Empty(t, record)
		outBoundDefault, apiErr := requestplugin.Outbound(cDefault, info, []byte(origBody))
		require.Nil(t, apiErr)
		assert.JSONEq(t, origBody, string(outBoundDefault))
	})

	t.Run("cross-protocol late ingress detects final format over client path", func(t *testing.T) {
		setTestRequestPluginInstances(t, []request_plugin_setting.Instance{{
			ID:      "pi-cross-vip",
			Name:    "Cross Protocol VIP",
			Plugin:  "prompt-inject",
			Enabled: true,
			Global:  false,
			Groups:  []string{"vip"},
			Config:  json.RawMessage(`{"target":"system","mode":"prepend","content":"VIP RESPONSES"}`),
		}})
		clientBody := `{"model":"gpt-4o","max_tokens":64,"messages":[{"role":"user","content":"Hi"}]}`
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(clientBody))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set(string(constant.ContextKeyUsingGroup), "auto")
		_, _, apiErr := requestplugin.Ingress(c, types.RelayFormatClaude)
		require.Nil(t, apiErr)

		c.Set(string(constant.ContextKeyAutoGroup), "vip")
		info := &relaycommon.RelayInfo{
			RelayFormat:             types.RelayFormatClaude,
			FinalRequestRelayFormat: types.RelayFormatOpenAIResponses,
			OriginModelName:         "gpt-4o",
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:         5,
				ChannelType:       1,
				UpstreamModelName: "gpt-4o",
			},
		}
		upstreamBody := `{"model":"gpt-4o","input":[{"role":"user","content":"Hi"}]}`
		out, apiErr := requestplugin.Outbound(c, info, []byte(upstreamBody))
		require.Nil(t, apiErr)
		assert.JSONEq(t, `{"model":"gpt-4o","instructions":"VIP RESPONSES","input":[{"role":"user","content":"Hi"}]}`, string(out))
	})

	t.Run("DryRun respects unsaved instance groups and models even if global is set", func(t *testing.T) {
		plugin := getPromptInjectPlugin(t)
		validated, err := plugin.ValidateConfig(json.RawMessage(`{"target":"system","mode":"prepend","content":"VIP GPT"}`))
		require.NoError(t, err)
		draft := &request_plugin_setting.Instance{
			ID:      "pi-draft",
			Name:    "VIP GPT",
			Plugin:  "prompt-inject",
			Enabled: false,
			Global:  true,
			Groups:  []string{"vip"},
			Models:  []string{"gpt-4o"},
			Config:  validated,
		}
		openAIBody := []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"Hi"}]}`)
		claudeBody := []byte(`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"Hi"}]}`)

		hit := requestplugin.DryRun(context.Background(), requestplugin.DryRunInput{
			Format:   "openai",
			Path:     "/v1/chat/completions",
			Model:    "gpt-4o",
			Group:    "vip",
			Body:     openAIBody,
			Instance: draft,
		})
		require.Nil(t, hit.Rejected)
		require.Nil(t, hit.Failed)
		assert.JSONEq(t, `{"model":"gpt-4o","messages":[{"role":"system","content":"VIP GPT"},{"role":"user","content":"Hi"}]}`, string(hit.Body))

		wrongGroup := requestplugin.DryRun(context.Background(), requestplugin.DryRunInput{
			Format:   "openai",
			Path:     "/v1/chat/completions",
			Model:    "gpt-4o",
			Group:    "default",
			Body:     openAIBody,
			Instance: draft,
		})
		require.Nil(t, wrongGroup.Rejected)
		require.Nil(t, wrongGroup.Failed)
		assert.JSONEq(t, string(openAIBody), string(wrongGroup.Body))

		wrongModel := requestplugin.DryRun(context.Background(), requestplugin.DryRunInput{
			Format:   "claude",
			Path:     "/v1/messages",
			Model:    "claude-sonnet-4-5",
			Group:    "vip",
			Body:     claudeBody,
			Instance: draft,
		})
		require.Nil(t, wrongModel.Rejected)
		require.Nil(t, wrongModel.Failed)
		assert.JSONEq(t, string(claudeBody), string(wrongModel.Body))
	})

	t.Run("Realtime session enforces group isolation", func(t *testing.T) {
		setTestRequestPluginInstances(t, []request_plugin_setting.Instance{{
			ID:      "pi-rt-vip",
			Name:    "Realtime VIP Inject",
			Plugin:  "prompt-inject",
			Enabled: true,
			Global:  false,
			Groups:  []string{"vip"},
			Config:  json.RawMessage(`{"target":"system","mode":"prepend","content":"Voice vip"}`),
		}})

		cDefault, _ := gin.CreateTestContext(httptest.NewRecorder())
		cDefault.Request = httptest.NewRequest(http.MethodGet, "/v1/realtime", nil)
		cDefault.Set(string(constant.ContextKeyUsingGroup), "default")
		cDefault.Set("id", 1)
		cDefault.Set("token_id", 2)
		cDefault.Set(common.RequestIdKey, "req-rt-default")
		requestplugin.StartRealtime(cDefault)
		rtDefault := requestplugin.NewRealtime(cDefault, &relaycommon.RelayInfo{
			UsingGroup:      "default",
			OriginModelName: "gpt-realtime",
			UserId:          1,
			TokenId:         2,
			ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: 3, ChannelType: 1},
		}, func([]byte) {}, func([]byte) {})
		assert.Nil(t, rtDefault)

		cVIP, _ := gin.CreateTestContext(httptest.NewRecorder())
		cVIP.Request = httptest.NewRequest(http.MethodGet, "/v1/realtime", nil)
		cVIP.Set(string(constant.ContextKeyUsingGroup), "vip")
		cVIP.Set("id", 1)
		cVIP.Set("token_id", 2)
		cVIP.Set(common.RequestIdKey, "req-rt-vip")
		requestplugin.StartRealtime(cVIP)
		rtVIP := requestplugin.NewRealtime(cVIP, &relaycommon.RelayInfo{
			UsingGroup:      "vip",
			OriginModelName: "gpt-realtime",
			UserId:          1,
			TokenId:         2,
			ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: 3, ChannelType: 1},
		}, func([]byte) {}, func([]byte) {})
		require.NotNil(t, rtVIP)
		patchedSess, dropped := rtVIP.ClientEvent("session.update", []byte(`{"type":"session.update","session":{"instructions":"Existing"}}`))
		require.False(t, dropped)
		require.NotNil(t, patchedSess)
		assert.JSONEq(t, `{"type":"session.update","session":{"instructions":"Voice vip\n\nExisting"}}`, string(patchedSess))
	})

	t.Run("primary content and matching rules both apply in order", func(t *testing.T) {
		_, patched := runPromptInject(t, jsplugin.TransformContext{
			Config: json.RawMessage(`{
				"target": "system",
				"mode": "append",
				"content": "Primary",
				"rules": [
					{"id": "r1", "enabled": true, "content": "Secondary"}
				]
			}`),
			Format: "openai",
			Path:   "/v1/chat/completions",
			Model:  "gpt-4o",
			Group:  "vip",
		}, `{"model":"gpt-4o","messages":[{"role":"user","content":"Hi"}]}`)
		assert.JSONEq(t, `{"model":"gpt-4o","messages":[{"role":"system","content":"Primary\n\nSecondary"},{"role":"user","content":"Hi"}]}`, patched)
	})
}

func TestPromptInjectGlobAndRegexModelPatterns(t *testing.T) {
	plugin := getPromptInjectPlugin(t)

	t.Run("validateConfig accepts glob patterns and still rejects invalid regex", func(t *testing.T) {
		for _, pattern := range []string{"*", "*-mini", "*.*", "*.?", "gpt-*", "gpt-*.*", "gpt-4.1-*", "gpt-***-mini", "claude-?-sonnet", "?-mini", "^gpt-4.*", `gpt-4\.1`, "gpt-4o?", "claude-3-?5-sonnet", "gpt-4*?", "gpt-(4|5)", "[a-z]+"} {
			cfgJSON, err := json.Marshal(map[string]any{"modelPattern": pattern, "content": "ok"})
			require.NoError(t, err)
			validated, err := plugin.ValidateConfig(cfgJSON)
			require.NoError(t, err, "pattern %q should validate", pattern)
			var cfg map[string]any
			require.NoError(t, json.Unmarshal(validated, &cfg))
			assert.Equal(t, pattern, cfg["modelPattern"])
		}
		for _, invalid := range []string{"[unclosed", "(abc", "a++"} {
			cfgJSON, err := json.Marshal(map[string]any{"modelPattern": invalid, "content": "ok"})
			require.NoError(t, err)
			_, err = plugin.ValidateConfig(cfgJSON)
			require.Error(t, err, "invalid pattern %q should fail validation", invalid)
		}
	})

	t.Run("glob and regex patterns match expected models accurately", func(t *testing.T) {
		cases := []struct {
			name    string
			pattern string
			model   string
			matched bool
		}{
			{"wildcard all", "*", "anything-v1", true},
			{"suffix glob matches", "*-mini", "gpt-4o-mini", true},
			{"suffix glob misses", "*-mini", "gpt-4o", false},
			{"dot glob *.* matches dotted model", "*.*", "gpt-4.1", true},
			{"dot glob *.* misses undotted model", "*.*", "gpt-4o", false},
			{"dot qmark glob *.? matches single char after dot", "*.?", "gpt-4.1", true},
			{"dot qmark glob *.? rejects multi char after dot", "*.?", "gpt-4.10", false},
			{"prefix glob matches", "gpt-*", "gpt-5", true},
			{"prefix glob misses", "gpt-*", "claude-4-sonnet", false},
			{"prefix dot glob gpt-*.* matches", "gpt-*.*", "gpt-4.1-mini", true},
			{"prefix dot glob gpt-*.* does not match chatgpt", "gpt-*.*", "chatgpt", false},
			{"repeated stars collapsed in glob", "gpt-***-mini", "gpt-4o-mini", true},
			{"dot escaped in glob matches literal dot", "gpt-4.1-*", "gpt-4.1-mini", true},
			{"dot escaped in glob rejects non-dot", "gpt-4.1-*", "gpt-4X1-mini", false},
			{"delimiter-bounded question mark matches single char", "claude-?-sonnet", "claude-4-sonnet", true},
			{"delimiter-bounded question mark rejects multi char", "claude-?-sonnet", "claude-45-sonnet", false},
			{"leading question mark glob matches", "?-mini", "o-mini", true},
			{"leading question mark glob rejects multi char", "?-mini", "o3-mini", false},
			{"regex optional char gpt-4o? matches gpt-4", "gpt-4o?", "gpt-4", true},
			{"regex optional char gpt-4o? matches gpt-4o", "gpt-4o?", "gpt-4o", true},
			{"regex optional hyphen claude-3-?5-sonnet matches hyphenated", "claude-3-?5-sonnet", "claude-3-5-sonnet", true},
			{"regex optional hyphen claude-3-?5-sonnet matches unhyphenated", "claude-3-?5-sonnet", "claude-35-sonnet", true},
			{"regex lazy quantifier gpt-4*? matches gpt-", "gpt-4*?", "gpt-5", true},
			{"regex escaped dot gpt-4\\.1 matches literal dot", `gpt-4\.1`, "gpt-4.1", true},
			{"regex escaped dot gpt-4\\.1 rejects non-dot", `gpt-4\.1`, "gpt-4X1", false},
			{"regex anchored ^gpt-4.* matches", "^gpt-4.*", "gpt-4o-mini", true},
			{"regex anchored ^gpt-4.* rejects mid-string", "^gpt-4.*", "my-gpt-4o", false},
			{"regex char class [a-z]+ matches", "[a-z]+", "gpt-4o", true},
			{"regex alternation still works", "gpt-(4|5)", "gpt-5-preview", true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				cfgJSON, err := json.Marshal(map[string]any{
					"target":       "system",
					"mode":         "prepend",
					"content":      "Injected",
					"modelPattern": tc.pattern,
				})
				require.NoError(t, err)
				res, _ := runPromptInject(t, jsplugin.TransformContext{
					Config: cfgJSON,
					Format: "openai",
					Path:   "/v1/chat/completions",
					Model:  tc.model,
				}, `{"model":"`+tc.model+`","messages":[{"role":"user","content":"Hi"}]}`)
				if tc.matched {
					assert.NotEmpty(t, res.Effects, "expected pattern %q to match %q", tc.pattern, tc.model)
				} else {
					assert.Empty(t, res.Effects, "expected pattern %q not to match %q", tc.pattern, tc.model)
				}
			})
		}
	})
}
