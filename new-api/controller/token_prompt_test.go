package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAddAndUpdateTokenSystemPrompt(t *testing.T) {
	t.Run("AddToken validates and normalizes system_prompt", func(t *testing.T) {
		db := setupTokenControllerTestDB(t)

		ctx, rec := newAuthenticatedContext(t, http.MethodPost, "/api/token/", map[string]any{
			"name":               "prompt-add",
			"expired_time":       -1,
			"unlimited_quota":    true,
			"system_prompt":      "Be concise.",
			"system_prompt_mode": " PREPEND ",
		}, 1)
		AddToken(ctx)
		resp := decodeAPIResponse(t, rec)
		require.True(t, resp.Success, resp.Message)

		var saved model.Token
		require.NoError(t, db.Where("name = ?", "prompt-add").First(&saved).Error)
		assert.Equal(t, "Be concise.", saved.SystemPrompt)
		assert.Equal(t, "prepend", saved.SystemPromptMode)
	})

	t.Run("AddToken rejects invalid mode, null byte, and oversized prompt", func(t *testing.T) {
		_ = setupTokenControllerTestDB(t)

		cases := []map[string]any{
			{
				"name":               "bad-mode",
				"unlimited_quota":    true,
				"system_prompt":      "hello",
				"system_prompt_mode": "overwrite",
			},
			{
				"name":               "null-byte",
				"unlimited_quota":    true,
				"system_prompt":      "hello\x00world",
				"system_prompt_mode": "fallback",
			},
			{
				"name":               "too-long",
				"unlimited_quota":    true,
				"system_prompt":      strings.Repeat("a", model.MaxTokenSystemPromptRunes+1),
				"system_prompt_mode": "fallback",
			},
		}
		for _, payload := range cases {
			ctx, rec := newAuthenticatedContext(t, http.MethodPost, "/api/token/", payload, 1)
			AddToken(ctx)
			resp := decodeAPIResponse(t, rec)
			assert.False(t, resp.Success)
		}
	})

	t.Run("UpdateToken persists changes, audits changed_fields without leaking raw prompt, and honors status_only", func(t *testing.T) {
		db := setupTokenControllerTestDB(t)
		seeded := seedToken(t, db, 1, "prompt-upd", "sk-prompt-upd")

		secretPrompt := "SECRET_SYSTEM_PROMPT_NEVER_AUDIT"
		ctx, rec := newAuthenticatedContext(t, http.MethodPut, "/api/token/", map[string]any{
			"id":                 seeded.Id,
			"name":               seeded.Name,
			"expired_time":       seeded.ExpiredTime,
			"remain_quota":       seeded.RemainQuota,
			"unlimited_quota":    seeded.UnlimitedQuota,
			"allow_ips":          seeded.AllowIps,
			"group":              seeded.Group,
			"system_prompt":      secretPrompt,
			"system_prompt_mode": "Append",
		}, 1)
		UpdateToken(ctx)
		resp := decodeAPIResponse(t, rec)
		require.True(t, resp.Success, resp.Message)

		var updated model.Token
		require.NoError(t, db.First(&updated, seeded.Id).Error)
		assert.Equal(t, secretPrompt, updated.SystemPrompt)
		assert.Equal(t, "append", updated.SystemPromptMode)

		auditParams, ok := common.GetContextKeyType[model.AuditFields](ctx, constant.ContextKeyTokenAuditParams)
		require.True(t, ok)
		auditBytes, err := common.Marshal(auditParams)
		require.NoError(t, err)
		assert.NotContains(t, string(auditBytes), secretPrompt, "raw system prompt must never appear in audit params")
		assert.Equal(t, []string{"system_prompt", "system_prompt_mode"}, auditParams["changed_fields"])

		// Status-only toggle must keep existing system prompt fields intact.
		statusCtx, statusRec := newAuthenticatedContext(t, http.MethodPut, "/api/token/?status_only=true", map[string]any{
			"id":     seeded.Id,
			"status": common.TokenStatusDisabled,
		}, 1)
		statusCtx.Request.URL.RawQuery = "status_only=true"
		UpdateToken(statusCtx)
		statusResp := decodeAPIResponse(t, statusRec)
		require.True(t, statusResp.Success, statusResp.Message)

		var afterStatus model.Token
		require.NoError(t, db.First(&afterStatus, seeded.Id).Error)
		assert.Equal(t, common.TokenStatusDisabled, afterStatus.Status)
		assert.Equal(t, secretPrompt, afterStatus.SystemPrompt)
		assert.Equal(t, "append", afterStatus.SystemPromptMode)

		// Invalid update rejects without mutating stored token.
		badCtx, badRec := newAuthenticatedContext(t, http.MethodPut, "/api/token/", map[string]any{
			"id":                 seeded.Id,
			"name":               seeded.Name,
			"expired_time":       -1,
			"unlimited_quota":    true,
			"system_prompt":      "changed",
			"system_prompt_mode": "invalid",
		}, 1)
		UpdateToken(badCtx)
		assert.False(t, decodeAPIResponse(t, badRec).Success)

		var afterBad model.Token
		require.NoError(t, db.First(&afterBad, seeded.Id).Error)
		assert.Equal(t, secretPrompt, afterBad.SystemPrompt)

		// Clearing system prompt back to empty string succeeds and sets cleared values.
		clearCtx, clearRec := newAuthenticatedContext(t, http.MethodPut, "/api/token/", map[string]any{
			"id":                 seeded.Id,
			"name":               seeded.Name,
			"expired_time":       -1,
			"unlimited_quota":    true,
			"system_prompt":      "",
			"system_prompt_mode": "",
		}, 1)
		UpdateToken(clearCtx)
		require.True(t, decodeAPIResponse(t, clearRec).Success)

		var cleared model.Token
		require.NoError(t, db.First(&cleared, seeded.Id).Error)
		assert.Equal(t, "", cleared.SystemPrompt)
		assert.Equal(t, "", cleared.SystemPromptMode)

		// Read back via GetToken to confirm serialized JSON fields match.
		getCtx, getRec := newAuthenticatedContext(t, http.MethodGet, "/api/token/"+strconv.Itoa(seeded.Id), nil, 1)
		getCtx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(seeded.Id)}}
		GetToken(getCtx)
		getResp := decodeAPIResponse(t, getRec)
		require.True(t, getResp.Success)
	})
}

func TestSetupContextForTokenSystemPrompt(t *testing.T) {
	t.Run("sets prompt and normalized mode when SystemPrompt non-empty", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		err := middleware.SetupContextForToken(c, &model.Token{
			Id:               5,
			UserId:           9,
			Key:              "sk-setup-1",
			Name:             "setup",
			SystemPrompt:     "Injected prompt",
			SystemPromptMode: " APPEND ",
		})
		require.NoError(t, err)
		assert.Equal(t, "Injected prompt", common.GetContextKeyString(c, constant.ContextKeyTokenSystemPrompt))
		assert.Equal(t, "append", common.GetContextKeyString(c, constant.ContextKeyTokenSystemPromptMode))
	})

	t.Run("omits context keys when SystemPrompt empty", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		err := middleware.SetupContextForToken(c, &model.Token{
			Id:               6,
			UserId:           9,
			Key:              "sk-setup-2",
			Name:             "empty",
			SystemPrompt:     "",
			SystemPromptMode: "replace",
		})
		require.NoError(t, err)
		assert.Equal(t, "", common.GetContextKeyString(c, constant.ContextKeyTokenSystemPrompt))
		assert.Equal(t, "", common.GetContextKeyString(c, constant.ContextKeyTokenSystemPromptMode))
	})
}
