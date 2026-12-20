package controller

import (
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

const (
	defaultConversationBlacklistPageSize = 20
	maxConversationBlacklistPageSize     = 100
)

type createConversationBlacklistRequest struct {
	Scope         string `json:"scope"`
	UserId        int    `json:"user_id"`
	TokenId       int    `json:"token_id"`
	SessionId     string `json:"session_id"`
	SampleText    string `json:"sample_text"`
	RequestBody   string `json:"request_body"`
	RelayFormat   string `json:"relay_format"`
	ModelName     string `json:"model_name"`
	Reason        string `json:"reason"`
	CustomMessage string `json:"custom_message"`
	TTLSeconds    *int   `json:"ttl_seconds"`
}

type updateConversationBlacklistRequest struct {
	Status        *int    `json:"status"`
	Reason        *string `json:"reason"`
	CustomMessage *string `json:"custom_message"`
	TTLSeconds    *int    `json:"ttl_seconds"`
	ExpiresAt     *int64  `json:"expires_at"`
}

type batchRevokeConversationBlacklistRequest struct {
	Ids []int `json:"ids"`
}

type blacklistContextRecordRequest struct {
	Scope         string `json:"scope"`
	TTLSeconds    *int   `json:"ttl_seconds"`
	Reason        string `json:"reason"`
	CustomMessage string `json:"custom_message"`
	MarkViolation *bool  `json:"mark_violation"`
}

type conversationBlacklistItem struct {
	*model.ConversationBlacklist
	ContextCount          int64 `json:"context_count"`
	HasContext            bool  `json:"has_context"`
	LatestContextRecordId int   `json:"latest_context_record_id"`
	LatestContextAt       int64 `json:"latest_context_at"`
}

func enrichConversationBlacklistItems(entries []*model.ConversationBlacklist) []*conversationBlacklistItem {
	enriched := make([]*conversationBlacklistItem, 0, len(entries))
	if len(entries) == 0 {
		return enriched
	}
	summaries, err := model.BatchSummarizeContextRecordsForBlacklists(entries)
	if err != nil {
		common.SysError(common.LogText("failed to summarize context records for conversation blacklists: %s", err.Error()))
		summaries = nil
	}
	for _, entry := range entries {
		if entry == nil {
			continue
		}
		summary := summaries[entry.Id]
		enriched = append(enriched, &conversationBlacklistItem{
			ConversationBlacklist: entry,
			ContextCount:          summary.ContextCount,
			HasContext:            summary.HasContext,
			LatestContextRecordId: summary.LatestContextRecordId,
			LatestContextAt:       summary.LatestContextAt,
		})
	}
	return enriched
}

func getConversationBlacklistPageQuery(c *gin.Context) (page int, pageSize int) {
	page, _ = strconv.Atoi(c.Query("p"))
	if page < 1 {
		page = 1
	}
	pageSize, _ = strconv.Atoi(c.Query("page_size"))
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.Query("ps"))
	}
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.Query("size"))
	}
	if pageSize <= 0 {
		pageSize = defaultConversationBlacklistPageSize
	}
	if pageSize > maxConversationBlacklistPageSize {
		pageSize = maxConversationBlacklistPageSize
	}
	return page, pageSize
}

func resolveConversationBlacklistActorNames(userID int, tokenID int) (resolvedUserID int, username string, tokenName string) {
	resolvedUserID = userID
	if tokenID > 0 {
		if token, err := model.GetTokenById(tokenID); err == nil && token != nil {
			tokenName = token.Name
			if resolvedUserID <= 0 && token.UserId > 0 {
				resolvedUserID = token.UserId
			}
		}
	}
	if resolvedUserID > 0 {
		if user, err := model.GetUserById(resolvedUserID, false); err == nil && user != nil {
			username = user.Username
		}
	}
	return resolvedUserID, username, tokenName
}

// GetConversationBlacklists lists conversation blacklist entries with summary stats.
func GetConversationBlacklists(c *gin.Context) {
	page, pageSize := getConversationBlacklistPageQuery(c)
	userID, _ := strconv.Atoi(c.Query("user_id"))
	filter := model.ConversationBlacklistFilter{
		Keyword:   strings.TrimSpace(c.Query("keyword")),
		Status:    strings.TrimSpace(c.Query("status")),
		Scope:     strings.TrimSpace(c.Query("scope")),
		Source:    strings.TrimSpace(c.Query("source")),
		MatchType: strings.TrimSpace(c.Query("match_type")),
		UserId:    userID,
		Username:  strings.TrimSpace(c.Query("username")),
		SessionId: strings.TrimSpace(c.Query("session_id")),
		Sort:      strings.TrimSpace(c.Query("sort")),
	}
	items, total, stats, err := model.ListConversationBlacklists(filter, (page-1)*pageSize, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     enrichConversationBlacklistItems(items),
		"total":     total,
		"page":      page,
		"page_size": pageSize,
		"stats":     stats,
	})
}

// GetConversationBlacklist returns a single conversation blacklist entry by id.
func GetConversationBlacklist(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	entry, err := model.GetConversationBlacklistById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if entry == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Conversation blacklist entry not found"))
		return
	}
	enriched := enrichConversationBlacklistItems([]*model.ConversationBlacklist{entry})
	common.ApiSuccess(c, enriched[0])
}

// GetConversationBlacklistContexts returns paginated raw context records
// correlated with a conversation blacklist entry.
func GetConversationBlacklistContexts(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	entry, err := model.GetConversationBlacklistById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if entry == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Conversation blacklist entry not found"))
		return
	}

	ctxSetting := operation_setting.SnapshotContextSetting()
	page, pageSize := getConversationBlacklistPageQuery(c)
	if maxItems := ctxSetting.ItemLimit(); maxItems > 0 && pageSize > maxItems {
		pageSize = maxItems
	}

	omitBody := true
	if rawOmit := strings.TrimSpace(c.Query("omit_body")); rawOmit != "" {
		omitBody = rawOmit == "1" || strings.EqualFold(rawOmit, "true")
	}

	order := strings.ToLower(strings.TrimSpace(c.Query("order")))
	if order != "asc" {
		order = "desc"
	}

	pageData, err := model.GetContextRecordsForConversationBlacklist(
		entry,
		model.ConversationBlacklistContextQuery{
			OmitBody: omitBody,
			Order:    order,
		},
		(page-1)*pageSize,
		pageSize,
	)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if !omitBody {
		for _, item := range pageData.Items {
			if item == nil || item.ContextRecord == nil {
				continue
			}
			if decErr := service.HydrateContextRecord(c.Request.Context(), item.ContextRecord); decErr != nil {
				common.ApiError(c, decErr)
				return
			}
		}
		if len(pageData.Items) > 0 && pageData.Items[0] != nil && pageData.Items[0].ContextRecord != nil {
			recordManageAudit(c, "log.context_view", map[string]any{
				"id":           pageData.Items[0].Id,
				"request_id":   pageData.Items[0].RequestId,
				"source":       "conversation_blacklist",
				"blacklist_id": entry.Id,
			})
		}
	}

	strategies := pageData.MatchStrategies
	if strategies == nil {
		strategies = []string{}
	}

	common.ApiSuccess(c, gin.H{
		"items":                       pageData.Items,
		"total":                       pageData.Total,
		"page":                        page,
		"page_size":                   pageSize,
		"preferred_context_record_id": pageData.PreferredContextRecordId,
		"match_strategies":            strategies,
		"raw_context_enabled":         ctxSetting.Enabled,
		"raw_context_mode":            ctxSetting.EffectiveMode(),
	})
}

// CreateConversationBlacklist manually creates a session/fingerprint blacklist rule.
func CreateConversationBlacklist(c *gin.Context) {
	var req createConversationBlacklistRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if strings.TrimSpace(req.SessionId) == "" &&
		strings.TrimSpace(req.SampleText) == "" &&
		strings.TrimSpace(req.RequestBody) == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	resolvedUserID, username, tokenName := resolveConversationBlacklistActorNames(req.UserId, req.TokenId)
	entry, _, err := service.CreateOrDeduplicateConversationBlacklist(service.CreateBlacklistInput{
		Scope:         req.Scope,
		UserId:        resolvedUserID,
		Username:      username,
		TokenId:       req.TokenId,
		TokenName:     tokenName,
		SessionId:     req.SessionId,
		SampleText:    req.SampleText,
		RequestBody:   []byte(req.RequestBody),
		RelayFormat:   req.RelayFormat,
		ModelName:     req.ModelName,
		Source:        model.ConversationBlacklistSourceManual,
		Reason:        req.Reason,
		CustomMessage: req.CustomMessage,
		TTLSeconds:    req.TTLSeconds,
		CreatedBy:     c.GetString("username"),
	}, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAudit(c, "conversation_blacklist.create", map[string]any{
		"id":         entry.Id,
		"scope":      entry.Scope,
		"match_type": entry.MatchType,
	})
	common.ApiSuccess(c, entry)
}

// BlacklistContextRecord blacklists the conversation associated with a raw context record.
func BlacklistContextRecord(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	var req blacklistContextRecordRequest
	if c.Request != nil && c.Request.Body != nil {
		raw, readErr := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
		if readErr != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if len(strings.TrimSpace(string(raw))) > 0 {
			if err := common.Unmarshal(raw, &req); err != nil {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
		}
	}

	record, err := model.GetContextRecordById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if record == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Raw context record not found"))
		return
	}
	if err := service.HydrateContextRecord(c.Request.Context(), record); err != nil {
		common.ApiError(c, err)
		return
	}

	scope := strings.TrimSpace(req.Scope)
	if scope == "" {
		scope = model.ConversationBlacklistScopeUser
	}
	if _, err := model.BuildConversationBlacklistScopeKey(scope, record.UserId, record.TokenId); err != nil {
		common.ApiError(c, err)
		return
	}

	markViolation := true
	if req.MarkViolation != nil {
		markViolation = *req.MarkViolation
	}

	adminUser := c.GetString("username")
	entry, alreadyExisted, err := service.BlacklistConversationFromContextRecord(
		record,
		scope,
		req.TTLSeconds,
		req.Reason,
		req.CustomMessage,
		model.ConversationBlacklistSourceContextRecord,
		adminUser,
	)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if markViolation && record.ReviewStatus != model.ContextReviewViolation {
		now := common.GetTimestamp()
		note := record.ReviewNote
		if note == "" && strings.TrimSpace(req.Reason) != "" {
			note = strings.TrimSpace(req.Reason)
		}
		if _, revErr := model.UpdateContextRecordReview(record.Id, model.ContextReviewViolation, note, adminUser, now); revErr != nil {
			common.ApiError(c, revErr)
			return
		}
		record.ReviewStatus = model.ContextReviewViolation
		record.ReviewNote = note
		record.ReviewedBy = adminUser
		record.ReviewedAt = now
	}

	recordManageAudit(c, "log.context_blacklist", map[string]any{
		"context_id":      record.Id,
		"blacklist_id":    entry.Id,
		"already_existed": alreadyExisted,
	})
	common.ApiSuccess(c, gin.H{
		"entry":           entry,
		"already_existed": alreadyExisted,
		"context_record":  record,
	})
}

// UpdateConversationBlacklist updates status, reason, custom message, or expiration.
func UpdateConversationBlacklist(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req updateConversationBlacklistRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	entry, err := model.GetConversationBlacklistById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if entry == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Conversation blacklist entry not found"))
		return
	}

	now := common.GetTimestamp()
	if req.Status != nil {
		switch *req.Status {
		case model.ConversationBlacklistStatusActive:
			entry.Status = model.ConversationBlacklistStatusActive
			entry.RevokedBy = ""
			entry.RevokedAt = 0
		case model.ConversationBlacklistStatusRevoked:
			entry.Status = model.ConversationBlacklistStatusRevoked
			entry.RevokedBy = c.GetString("username")
			entry.RevokedAt = now
		default:
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	if req.Reason != nil {
		entry.Reason = strings.TrimSpace(*req.Reason)
	}
	if req.CustomMessage != nil {
		if len(*req.CustomMessage) > operation_setting.MaxConversationBlacklistMessageBytes {
			common.ApiErrorT(c, "The conversation blacklist message cannot exceed 2048 bytes")
			return
		}
		entry.CustomMessage = strings.TrimSpace(*req.CustomMessage)
	}
	if req.TTLSeconds != nil {
		if *req.TTLSeconds < 0 || *req.TTLSeconds > operation_setting.MaxConversationBlacklistTTLSeconds {
			common.ApiErrorT(c, "The conversation blacklist TTL must be between 0 and 31536000 seconds")
			return
		}
		if *req.TTLSeconds == 0 {
			entry.ExpiresAt = 0
		} else {
			entry.ExpiresAt = now + int64(*req.TTLSeconds)
		}
	} else if req.ExpiresAt != nil {
		if *req.ExpiresAt < 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		entry.ExpiresAt = *req.ExpiresAt
	}

	if err := model.UpdateConversationBlacklist(entry); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "conversation_blacklist.update", map[string]any{
		"id":     entry.Id,
		"status": entry.Status,
	})
	common.ApiSuccess(c, entry)
}

// DeleteConversationBlacklist permanently removes a blacklist entry by id.
func DeleteConversationBlacklist(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	deleted, err := model.DeleteConversationBlacklistById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "conversation_blacklist.delete", map[string]any{
		"id":      id,
		"deleted": deleted,
	})
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// BatchRevokeConversationBlacklists revokes multiple blacklist rules by id.
func BatchRevokeConversationBlacklists(c *gin.Context) {
	var req batchRevokeConversationBlacklistRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	seen := make(map[int]struct{}, len(req.Ids))
	ids := make([]int, 0, len(req.Ids))
	for _, id := range req.Ids {
		if id > 0 {
			if _, ok := seen[id]; !ok {
				seen[id] = struct{}{}
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	revoked, err := model.BatchRevokeConversationBlacklists(ids, c.GetString("username"), common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "conversation_blacklist.batch_revoke", map[string]any{
		"count":   len(ids),
		"revoked": revoked,
	})
	common.ApiSuccess(c, gin.H{"revoked": revoked})
}
