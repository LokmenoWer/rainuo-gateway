package controller

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// logFilterFromQuery reads the log search shared by the log list and the log
// export. Username and channel are read only for administrators.
func logFilterFromQuery(c *gin.Context, admin bool) model.LogFilter {
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	filter := model.LogFilter{
		Type:              logType,
		StartTimestamp:    startTimestamp,
		EndTimestamp:      endTimestamp,
		ModelName:         c.Query("model_name"),
		TokenName:         c.Query("token_name"),
		Group:             c.Query("group"),
		RequestId:         c.Query("request_id"),
		UpstreamRequestId: c.Query("upstream_request_id"),
	}
	if admin {
		filter.Username = c.Query("username")
		filter.Channel, _ = strconv.Atoi(c.Query("channel"))
	}
	return filter
}

// limitLogTimeRange returns the start of a log or dashboard search kept within
// the longest log time range. A missing start reaches back the whole range, and
// time after now does not count toward it.
func limitLogTimeRange(startTimestamp int64, endTimestamp int64) (int64, error) {
	maxRange := operation_setting.GetLogSetting().MaxRangeSeconds()
	end := common.GetTimestamp()
	if endTimestamp != 0 {
		end = min(end, endTimestamp)
	}
	if startTimestamp == 0 {
		return end - maxRange, nil
	}
	if end-startTimestamp > maxRange {
		return 0, common.NewMessage("The time range cannot exceed {{days}} days", map[string]any{"days": maxRange / (24 * 60 * 60)})
	}
	return startTimestamp, nil
}

func GetAllLogs(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	logs, total, err := model.GetAllLogs(logFilterFromQuery(c, true), pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if c.GetInt("role") < common.RoleRootUser {
		model.FormatAdminLogs(logs)
	} else {
		model.FormatRootLogs(logs)
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(logs)
	common.ApiSuccess(c, pageInfo)
	return
}

func GetUserLogs(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	filter := logFilterFromQuery(c, false)
	if c.GetInt("role") < common.RoleAdminUser {
		startTimestamp, err := limitLogTimeRange(filter.StartTimestamp, filter.EndTimestamp)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		filter.StartTimestamp = startTimestamp
	}
	logs, total, err := model.GetUserLogs(c.GetInt("id"), filter, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(logs)
	common.ApiSuccess(c, pageInfo)
	return
}

// ExportAllLogs streams every user's logs matching the search.
func ExportAllLogs(c *gin.Context) {
	exportLogs(c, true)
}

// ExportUserLogs streams the caller's own logs matching the search.
func ExportUserLogs(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser && !operation_setting.GetLogSetting().UserExportEnabled {
		common.ApiErrorT(c, "Log export is disabled")
		return
	}
	exportLogs(c, false)
}

// exportLogs writes one JSON log per line, newest first, and ends with an API
// response object: success with the log count, or the failure. Each user runs
// one export at a time, and every export stays within the longest log time
// range.
func exportLogs(c *gin.Context, all bool) {
	filter := logFilterFromQuery(c, all)
	startTimestamp, err := limitLogTimeRange(filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	filter.StartTimestamp = startTimestamp

	userId := c.GetInt("id")
	release, ok, err := service.AcquireLogExportLock(userId)
	if err != nil {
		common.SysError(common.LogText("failed to lock log export: %s", err.Error()))
		common.ApiErrorT(c, "Failed to export logs")
		return
	}
	if !ok {
		common.ApiErrorT(c, "Another log export is running. Try again after it finishes.")
		return
	}
	defer release()

	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	count := 0
	writeLog := func(log *model.Log) error {
		line, err := common.Marshal(log)
		if err != nil {
			return err
		}
		if _, err := c.Writer.Write(append(line, '\n')); err != nil {
			return err
		}
		count++
		return nil
	}
	ctx := c.Request.Context()
	if all {
		err = model.StreamAllLogs(ctx, filter, c.GetInt("role"), writeLog)
	} else {
		err = model.StreamUserLogs(ctx, userId, filter, writeLog)
	}
	if ctx.Err() != nil {
		return
	}
	// The status is already sent, so the result object becomes the last line.
	if err != nil {
		common.SysError(common.LogText("failed to export logs: %s", err.Error()))
		common.ApiErrorT(c, "Failed to export logs")
		return
	}
	common.ApiSuccess(c, gin.H{"count": count})
}

// contextRecordFilterFromQuery reads the raw context search parameters for
// compliance administrators.
func parseContextEntityIDPrefix(raw string) (int, bool) {
	trimmed := strings.TrimSpace(raw)
	var rawID string
	if after, ok := strings.CutPrefix(trimmed, "#"); ok {
		rawID = strings.TrimSpace(after)
	} else if len(trimmed) >= 3 && strings.EqualFold(trimmed[:3], "id:") {
		rawID = strings.TrimSpace(trimmed[3:])
	} else {
		return 0, false
	}
	if rawID == "" || rawID[0] < '0' || rawID[0] > '9' {
		return 0, false
	}
	if id, err := strconv.Atoi(rawID); err == nil && id > 0 {
		return id, true
	}
	return 0, false
}

func contextRecordFilterFromQuery(c *gin.Context) model.ContextRecordFilter {
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	tokenId, _ := strconv.Atoi(c.Query("token_id"))
	tokenName := strings.TrimSpace(c.Query("token_name"))
	if tokenId == 0 {
		if parsedId, ok := parseContextEntityIDPrefix(tokenName); ok {
			tokenId = parsedId
			tokenName = ""
		}
	}
	userId, _ := strconv.Atoi(c.Query("user_id"))
	username := strings.TrimSpace(c.Query("username"))
	if userId == 0 {
		if parsedId, ok := parseContextEntityIDPrefix(username); ok {
			userId = parsedId
			username = ""
		}
	}
	channelId, _ := strconv.Atoi(c.Query("channel_id"))
	var truncated *bool
	switch strings.ToLower(strings.TrimSpace(c.Query("truncated"))) {
	case "true":
		v := true
		truncated = &v
	case "false":
		v := false
		truncated = &v
	}
	omitBodyRaw := strings.TrimSpace(c.Query("omit_body"))
	omitBody := omitBodyRaw == "1" || strings.EqualFold(omitBodyRaw, "true")

	return model.ContextRecordFilter{
		RequestId:         strings.TrimSpace(c.Query("request_id")),
		UpstreamRequestId: strings.TrimSpace(c.Query("upstream_request_id")),
		SessionId:         strings.TrimSpace(c.Query("session_id")),
		ChannelId:         channelId,
		Ip:                strings.TrimSpace(c.Query("ip")),
		Keyword:           strings.TrimSpace(c.Query("keyword")),
		RiskLevel:         strings.TrimSpace(c.Query("risk_level")),
		ReviewStatus:      strings.TrimSpace(c.Query("review_status")),
		Status:            strings.TrimSpace(c.Query("status")),
		Truncated:         truncated,
		OmitBody:          omitBody,
		UserId:            userId,
		Username:          username,
		TokenId:           tokenId,
		TokenName:         tokenName,
		ModelName:         strings.TrimSpace(c.Query("model_name")),
		StartTimestamp:    startTimestamp,
		EndTimestamp:      endTimestamp,
	}
}

func getContextPageQuery(c *gin.Context) *common.PageInfo {
	setting := operation_setting.SnapshotContextSetting()
	maxItems := setting.ItemLimit()

	page, _ := strconv.Atoi(c.Query("p"))
	if page < 1 {
		page = 1
	}

	pageSize, _ := strconv.Atoi(c.Query("page_size"))
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.Query("ps"))
	}
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.Query("size"))
	}
	if pageSize <= 0 {
		pageSize = common.ItemsPerPage
	}
	if pageSize > maxItems {
		pageSize = maxItems
	}

	return &common.PageInfo{
		Page:     page,
		PageSize: pageSize,
	}
}

// writeContextRecordPage answers one raw context page.
func writeContextRecordPage(c *gin.Context, filter model.ContextRecordFilter, pageInfo *common.PageInfo) {
	bypassCache := c.Query("nocache") == "1" || c.Query("refresh") == "1"
	ctx := context.Background()
	if c.Request != nil {
		ctx = c.Request.Context()
	}
	records, total, cacheHit, err := service.GetContextRecordsCached(ctx, filter, pageInfo.GetStartIdx(), pageInfo.GetPageSize(), bypassCache)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if cacheHit {
		c.Header("X-Cache", "HIT")
	} else {
		c.Header("X-Cache", "MISS")
	}
	if !filter.OmitBody {
		if decErr := service.HydrateContextRecordsBatch(ctx, records, 8); decErr != nil {
			common.ApiError(c, decErr)
			return
		}
		if filter.RequestId != "" && len(records) > 0 {
			recordManageAudit(c, "log.context_view", map[string]any{
				"id":         records[0].Id,
				"request_id": records[0].RequestId,
				"source":     "request_id",
			})
		}
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(records)
	common.ApiSuccess(c, pageInfo)
}

// GetContextRecords lists recorded raw contexts for administrators.
func GetContextRecords(c *gin.Context) {
	pageInfo := getContextPageQuery(c)
	filter := contextRecordFilterFromQuery(c)
	writeContextRecordPage(c, filter, pageInfo)
}

type contextRecordMetadata struct {
	Id                int    `json:"id"`
	RequestId         string `json:"request_id"`
	UpstreamRequestId string `json:"upstream_request_id"`
	SessionId         string `json:"session_id"`
	ChannelId         int    `json:"channel_id"`
	Ip                string `json:"ip"`
	RelayFormat       string `json:"relay_format"`
	UserId            int    `json:"user_id"`
	Username          string `json:"username"`
	TokenId           int    `json:"token_id"`
	TokenName         string `json:"token_name"`
	ModelName         string `json:"model_name"`
	CreatedAt         int64  `json:"created_at"`
	PreviewText       string `json:"preview_text"`
	RequestBytes      int    `json:"request_bytes"`
	ResponseBytes     int    `json:"response_bytes"`
	MediaStripped     int    `json:"media_stripped"`
	Encrypted         bool   `json:"encrypted"`
	Truncated         bool   `json:"truncated"`
	Status            int    `json:"status"`
	IsStream          bool   `json:"is_stream"`
	RiskLevel         string `json:"risk_level"`
	RiskTags          string `json:"risk_tags"`
	RiskSummary       string `json:"risk_summary"`
	ReviewStatus      string `json:"review_status"`
	ReviewedBy        string `json:"reviewed_by"`
	ReviewedAt        int64  `json:"reviewed_at"`
	ReviewNote        string `json:"review_note"`
	PayloadStorage    string `json:"payload_storage"`
	PayloadObjectKey  string `json:"payload_object_key"`
	PayloadEncoding   string `json:"payload_encoding"`
}

type contextRecordConversationResponse struct {
	contextRecordMetadata
	View              model.ContextRecordView        `json:"view"`
	ConversationState model.ContextConversationState `json:"conversation_state"`
	ConversationJSON  string                         `json:"conversation_json"`
}

type contextRecordRawResponse struct {
	contextRecordMetadata
	View     model.ContextRecordView `json:"view"`
	Request  string                  `json:"request"`
	Response string                  `json:"response"`
}

func contextRecordMetadataFromModel(record *model.ContextRecord) contextRecordMetadata {
	return contextRecordMetadata{
		Id:                record.Id,
		RequestId:         record.RequestId,
		UpstreamRequestId: record.UpstreamRequestId,
		SessionId:         record.SessionId,
		ChannelId:         record.ChannelId,
		Ip:                record.Ip,
		RelayFormat:       record.RelayFormat,
		UserId:            record.UserId,
		Username:          record.Username,
		TokenId:           record.TokenId,
		TokenName:         record.TokenName,
		ModelName:         record.ModelName,
		CreatedAt:         record.CreatedAt,
		PreviewText:       record.PreviewText,
		RequestBytes:      record.RequestBytes,
		ResponseBytes:     record.ResponseBytes,
		MediaStripped:     record.MediaStripped,
		Encrypted:         record.Encrypted,
		Truncated:         record.Truncated,
		Status:            record.Status,
		IsStream:          record.IsStream,
		RiskLevel:         record.RiskLevel,
		RiskTags:          record.RiskTags,
		RiskSummary:       record.RiskSummary,
		ReviewStatus:      record.ReviewStatus,
		ReviewedBy:        record.ReviewedBy,
		ReviewedAt:        record.ReviewedAt,
		ReviewNote:        record.ReviewNote,
		PayloadStorage:    record.PayloadStorage,
		PayloadObjectKey:  record.PayloadObjectKey,
		PayloadEncoding:   record.PayloadEncoding,
	}
}

// GetContextRecord returns a single decrypted raw context record by id (administrator).
// When the optional view query parameter is "conversation" or "raw", only the
// columns required for that view are queried, decrypted, and returned.
func GetContextRecord(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var view model.ContextRecordView
	rawView, hasView := c.GetQuery("view")
	if hasView && rawView != "" {
		switch rawView {
		case string(model.ContextRecordViewConversation):
			view = model.ContextRecordViewConversation
		case string(model.ContextRecordViewRaw):
			view = model.ContextRecordViewRaw
		default:
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}

	ctx := context.Background()
	if c.Request != nil {
		ctx = c.Request.Context()
	}
	record, err := model.GetContextRecordByIdWithView(ctx, id, view)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(ctx.Err(), context.Canceled) {
			c.AbortWithStatus(499)
			return
		}
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			common.ApiErrorStatus(c, http.StatusRequestTimeout, err)
			return
		}
		common.ApiError(c, err)
		return
	}
	if record == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Raw context record not found"))
		return
	}
	if err := service.HydrateContextRecordForView(ctx, record, view); err != nil {
		common.ApiError(c, err)
		return
	}

	auditParams := map[string]any{
		"id":         record.Id,
		"request_id": record.RequestId,
	}
	if view != model.ContextRecordViewFull {
		auditParams["view"] = string(view)
	}
	recordManageAudit(c, "log.context_view", auditParams)

	switch view {
	case model.ContextRecordViewConversation:
		common.ApiSuccess(c, contextRecordConversationResponse{
			contextRecordMetadata: contextRecordMetadataFromModel(record),
			View:                  model.ContextRecordViewConversation,
			ConversationState:     service.InspectContextConversationState(record.ConversationJSON),
			ConversationJSON:      record.ConversationJSON,
		})
	case model.ContextRecordViewRaw:
		common.ApiSuccess(c, contextRecordRawResponse{
			contextRecordMetadata: contextRecordMetadataFromModel(record),
			View:                  model.ContextRecordViewRaw,
			Request:               record.Request,
			Response:              record.Response,
		})
	default:
		common.ApiSuccess(c, record)
	}
}

type reviewContextRecordRequest struct {
	ReviewStatus       string `json:"review_status"`
	ReviewNote         string `json:"review_note"`
	BlockConversation  *bool  `json:"block_conversation"`
	BlockScope         string `json:"block_scope"`
	BlockTTLSeconds    *int   `json:"block_ttl_seconds"`
	BlockReason        string `json:"block_reason"`
	BlockCustomMessage string `json:"block_custom_message"`
}

// ReviewContextRecord updates the compliance review status and note of a raw context record (administrator).
func ReviewContextRecord(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var req reviewContextRecordRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	status := strings.TrimSpace(req.ReviewStatus)
	switch status {
	case model.ContextReviewPending, model.ContextReviewApproved, model.ContextReviewViolation:
	default:
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	note := strings.TrimSpace(req.ReviewNote)
	if len(note) > 512 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if len(req.BlockCustomMessage) > operation_setting.MaxConversationBlacklistMessageBytes {
		common.ApiErrorT(c, "The conversation blacklist message cannot exceed 2048 bytes")
		return
	}
	if req.BlockTTLSeconds != nil && (*req.BlockTTLSeconds < 0 || *req.BlockTTLSeconds > operation_setting.MaxConversationBlacklistTTLSeconds) {
		common.ApiErrorT(c, "The conversation blacklist TTL must be between 0 and 31536000 seconds")
		return
	}
	if blockScope := strings.TrimSpace(req.BlockScope); blockScope != "" {
		switch blockScope {
		case model.ConversationBlacklistScopeGlobal, model.ConversationBlacklistScopeUser, model.ConversationBlacklistScopeToken:
		default:
			common.ApiErrorT(c, "Conversation blacklist scope must be global, user, or token")
			return
		}
	}

	reviewedBy := c.GetString("username")
	reviewedAt := common.GetTimestamp()
	updated, err := model.UpdateContextRecordReview(id, status, note, reviewedBy, reviewedAt)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if updated == 0 {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Raw context record not found"))
		return
	}
	service.InvalidateContextSearchCache()

	record, err := model.GetContextRecordById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if record == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Raw context record not found"))
		return
	}
	if decErr := service.HydrateContextRecord(c.Request.Context(), record); decErr != nil {
		common.ApiError(c, decErr)
		return
	}

	settings := operation_setting.SnapshotConversationBlacklistSetting()
	shouldBlock := false
	blockSource := model.ConversationBlacklistSourceAutoViolation
	if req.BlockConversation != nil {
		shouldBlock = *req.BlockConversation
		if shouldBlock {
			blockSource = model.ConversationBlacklistSourceContextRecord
		}
	} else if status == model.ContextReviewViolation && settings.AutoBlockOnContextViolation {
		shouldBlock = true
		blockSource = model.ConversationBlacklistSourceAutoViolation
	}

	var blacklistEntry *model.ConversationBlacklist
	if shouldBlock {
		reason := strings.TrimSpace(req.BlockReason)
		if reason == "" {
			reason = note
		}
		if reason == "" {
			if blockSource == model.ConversationBlacklistSourceAutoViolation {
				reason = "Auto-blocked on context violation review"
			} else {
				reason = "Blocked from context record review"
			}
		}
		ttlSeconds := req.BlockTTLSeconds
		if ttlSeconds == nil && blockSource == model.ConversationBlacklistSourceAutoViolation {
			autoTTL := settings.AutoBlockTTLSeconds
			ttlSeconds = &autoTTL
		}
		entry, _, blkErr := service.BlacklistConversationFromContextRecord(
			record,
			req.BlockScope,
			ttlSeconds,
			reason,
			req.BlockCustomMessage,
			blockSource,
			reviewedBy,
		)
		if blkErr == nil {
			blacklistEntry = entry
		}
	}

	recordManageAudit(c, "log.context_review", map[string]any{
		"id":            id,
		"review_status": status,
		"updated":       updated,
	})
	resp := gin.H{
		"success": true,
		"message": "",
		"data":    record,
	}
	if blacklistEntry != nil {
		resp["blacklist_entry"] = blacklistEntry
	}
	c.JSON(http.StatusOK, resp)
}

const exportHydrateBatchSize = 32

func flushExportContextRecordsBatch(c *gin.Context, ctx context.Context, batch []*model.ContextRecord, count *int) error {
	if len(batch) == 0 {
		return nil
	}
	if decErr := service.HydrateContextRecordsBatch(ctx, batch, 8); decErr != nil {
		return decErr
	}
	for _, record := range batch {
		line, marshalErr := common.Marshal(record)
		if marshalErr != nil {
			return marshalErr
		}
		if _, writeErr := c.Writer.Write(append(line, '\n')); writeErr != nil {
			return writeErr
		}
		*count++
	}
	return nil
}

// ExportContextRecords streams decrypted raw context records matching query filters as NDJSON (administrator).
func ExportContextRecords(c *gin.Context) {
	filter := contextRecordFilterFromQuery(c)
	filter.OmitBody = false
	startTimestamp, err := limitLogTimeRange(filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	filter.StartTimestamp = startTimestamp

	userId := c.GetInt("id")
	release, ok, err := service.AcquireLogExportLock(userId)
	if err != nil {
		common.SysError(common.LogText("failed to lock context export: %s", err.Error()))
		common.ApiErrorT(c, "Failed to export logs")
		return
	}
	if !ok {
		common.ApiErrorT(c, "Another log export is running. Try again after it finishes.")
		return
	}
	defer release()

	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	count := 0
	ctx := c.Request.Context()
	batch := make([]*model.ContextRecord, 0, exportHydrateBatchSize)
	err = model.StreamContextRecords(ctx, filter, func(record *model.ContextRecord) error {
		batch = append(batch, record)
		if len(batch) < exportHydrateBatchSize {
			return nil
		}
		flushErr := flushExportContextRecordsBatch(c, ctx, batch, &count)
		clear(batch)
		batch = batch[:0]
		return flushErr
	})
	if err == nil && len(batch) > 0 {
		err = flushExportContextRecordsBatch(c, ctx, batch, &count)
	}
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		common.SysError(common.LogText("failed to export context records: %s", err.Error()))
		common.ApiErrorT(c, "Failed to export logs")
		return
	}
	recordManageAudit(c, "log.context_export", map[string]any{
		"count": count,
	})
	common.ApiSuccess(c, gin.H{"count": count})
}

// DeleteContextRecord deletes one raw context snapshot by id (administrator).
func DeleteContextRecord(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	deleted, err := model.DeleteContextRecordById(id, 0)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if deleted > 0 {
		service.InvalidateContextSearchCache()
	}
	recordManageAudit(c, "log.context_delete", map[string]any{
		"id":      id,
		"deleted": deleted,
	})
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// DeleteContextRecords deletes raw context snapshots matching query filters (administrator).
func DeleteContextRecords(c *gin.Context) {
	filter := contextRecordFilterFromQuery(c)
	deleted, err := model.DeleteContextRecords(filter)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if deleted > 0 {
		service.InvalidateContextSearchCache()
	}
	auditParams := map[string]any{
		"deleted": deleted,
	}
	if filter.RequestId != "" {
		auditParams["request_id"] = filter.RequestId
	}
	if filter.UpstreamRequestId != "" {
		auditParams["upstream_request_id"] = filter.UpstreamRequestId
	}
	if filter.ChannelId != 0 {
		auditParams["channel_id"] = filter.ChannelId
	}
	if filter.Ip != "" {
		auditParams["ip"] = filter.Ip
	}
	if filter.Keyword != "" {
		auditParams["keyword"] = filter.Keyword
	}
	if filter.RiskLevel != "" {
		auditParams["risk_level"] = filter.RiskLevel
	}
	if filter.ReviewStatus != "" {
		auditParams["review_status"] = filter.ReviewStatus
	}
	if filter.Status != "" {
		auditParams["status"] = filter.Status
	}
	if filter.Truncated != nil {
		auditParams["truncated"] = *filter.Truncated
	}
	if filter.UserId != 0 {
		auditParams["user_id"] = filter.UserId
	}
	if filter.Username != "" {
		auditParams["username"] = filter.Username
	}
	if filter.TokenId != 0 {
		auditParams["token_id"] = filter.TokenId
	}
	if filter.TokenName != "" {
		auditParams["token_name"] = filter.TokenName
	}
	if filter.ModelName != "" {
		auditParams["model_name"] = filter.ModelName
	}
	if filter.StartTimestamp != 0 {
		auditParams["start_timestamp"] = filter.StartTimestamp
	}
	if filter.EndTimestamp != 0 {
		auditParams["end_timestamp"] = filter.EndTimestamp
	}
	recordManageAudit(c, "log.context_clear", auditParams)
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// Deprecated: SearchAllLogs 已废弃，前端未使用该接口。
func SearchAllLogs(c *gin.Context) {
	common.ApiErrorT(c, "This API is deprecated")
}

// Deprecated: SearchUserLogs 已废弃，前端未使用该接口。
func SearchUserLogs(c *gin.Context) {
	common.ApiErrorT(c, "This API is deprecated")
}

func GetLogByKey(c *gin.Context) {
	tokenId := c.GetInt("token_id")
	if tokenId == 0 {
		common.ApiErrorI18n(c, i18n.MsgTokenInvalid)
		return
	}
	logs, err := model.GetLogByTokenId(tokenId)
	if err != nil {
		c.JSON(200, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	c.JSON(200, gin.H{
		"success": true,
		"message": "",
		"data":    logs,
	})
}

func GetLogsStat(c *gin.Context) {
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	tokenName := c.Query("token_name")
	username := c.Query("username")
	modelName := c.Query("model_name")
	channel, _ := strconv.Atoi(c.Query("channel"))
	group := c.Query("group")
	stat, err := model.SumUsedQuota(logType, startTimestamp, endTimestamp, modelName, username, tokenName, channel, group)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	//tokenNum := model.SumUsedToken(logType, startTimestamp, endTimestamp, modelName, username, "")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"quota": stat.Quota,
			"rpm":   stat.Rpm,
			"tpm":   stat.Tpm,
		},
	})
	return
}

func GetLogsSelfStat(c *gin.Context) {
	username := c.GetString("username")
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	if c.GetInt("role") < common.RoleAdminUser {
		var err error
		if startTimestamp, err = limitLogTimeRange(startTimestamp, endTimestamp); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	tokenName := c.Query("token_name")
	modelName := c.Query("model_name")
	channel, _ := strconv.Atoi(c.Query("channel"))
	group := c.Query("group")
	quotaNum, err := model.SumUsedQuota(logType, startTimestamp, endTimestamp, modelName, username, tokenName, channel, group)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	//tokenNum := model.SumUsedToken(logType, startTimestamp, endTimestamp, modelName, username, tokenName)
	c.JSON(200, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"quota": quotaNum.Quota,
			"rpm":   quotaNum.Rpm,
			"tpm":   quotaNum.Tpm,
			//"token": tokenNum,
		},
	})
	return
}
