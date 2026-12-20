package service

import (
	"bytes"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// maxUnlimitedRawContextBytes bounds a single captured payload when MaxBytes is
// set to 0 (unlimited), matching the gateway's default 128 MiB request ceiling.
const maxUnlimitedRawContextBytes = 128 << 20

var (
	sseKeepAlivePingBytes       = []byte(": PING\n\n")
	ssePluginKeepAlivePingBytes = []byte(": PING\n")
)

// RawContextCapture snapshots, per relay request, the request body the gateway
// received and the exact bytes written to the client. It is stored next to the
// usage log and joined through the shared request id.
//
// For HTTP requests the capture wraps the gin response writer; for WebSocket
// sessions it records streamed frames through AppendSocketEvent.
type RawContextCapture struct {
	gin.ResponseWriter
	mu           sync.Mutex
	limit        int
	buf          []byte
	truncated    bool
	provisional  bool
	socket       bool
	socketStatus int
}

func effectiveRawContextLimit(byteLimit int) int {
	if byteLimit == 0 {
		return maxUnlimitedRawContextBytes
	}
	return byteLimit
}

func extractContextActor(c *gin.Context) (userId int, username, userMode string, tokenId int, tokenName, tokenMode string) {
	if c == nil {
		return 0, "", "", 0, "", ""
	}
	userId = c.GetInt("id")
	username = c.GetString("username")
	if userSetting, ok := common.GetContextKeyType[dto.UserSetting](c, constant.ContextKeyUserSetting); ok {
		userMode = userSetting.RecordContext
	}
	tokenId = c.GetInt("token_id")
	tokenName = c.GetString("token_name")
	tokenMode = common.GetContextKeyString(c, constant.ContextKeyTokenRecordContext)
	return userId, username, userMode, tokenId, tokenName, tokenMode
}

// ShouldRecordRawContext checks whether raw context recording applies to the
// current Gin context under the provided ContextSetting snapshot.
func ShouldRecordRawContext(c *gin.Context, setting *operation_setting.ContextSetting) bool {
	if c == nil || setting == nil || !setting.Enabled {
		return false
	}
	userId, username, userMode, tokenId, tokenName, tokenMode := extractContextActor(c)
	return setting.ShouldRecord(userId, username, userMode, tokenId, tokenName, tokenMode)
}

func shouldCaptureRawContext(c *gin.Context, setting *operation_setting.ContextSetting) (record bool, provisional bool) {
	if c == nil || setting == nil || !setting.Enabled {
		return false, false
	}
	userId, username, userMode, tokenId, tokenName, tokenMode := extractContextActor(c)
	return setting.ShouldCapture(userId, username, userMode, tokenId, tokenName, tokenMode)
}

// StartRawContextCapture installs the snapshotting writer and returns the
// capture, or nil when recording is disabled. A nil capture is a valid, no-op
// finisher.
func StartRawContextCapture(c *gin.Context) *RawContextCapture {
	if c == nil || c.Writer == nil {
		return nil
	}
	setting := operation_setting.SnapshotContextSetting()
	record, provisional := shouldCaptureRawContext(c, &setting)
	if !record {
		return nil
	}
	capture := &RawContextCapture{
		ResponseWriter: c.Writer,
		limit:          effectiveRawContextLimit(setting.ByteLimit()),
		provisional:    provisional,
	}
	c.Writer = capture
	return capture
}

// StartRawContextSocketCapture creates a capture handle for WebSocket turns
// without wrapping c.Writer, returning nil when capture is disabled.
func StartRawContextSocketCapture(c *gin.Context) *RawContextCapture {
	if c == nil {
		return nil
	}
	setting := operation_setting.SnapshotContextSetting()
	record, provisional := shouldCaptureRawContext(c, &setting)
	if !record {
		return nil
	}
	return &RawContextCapture{
		limit:        effectiveRawContextLimit(setting.ByteLimit()),
		provisional:  provisional,
		socket:       true,
		socketStatus: http.StatusOK,
	}
}

// AppendSocketEvent appends one WebSocket event frame to the capture buffer.
// Calling it on a nil receiver is a safe no-op.
func (capture *RawContextCapture) AppendSocketEvent(payload []byte) {
	if capture == nil || len(payload) == 0 {
		return
	}
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.appendSnapshotLocked(payload)
	if payload[len(payload)-1] != '\n' {
		capture.appendSnapshotLocked([]byte{'\n'})
	}
}

// SetSocketStatus records the final status code of a WebSocket turn. Calling
// it on a nil receiver is a safe no-op.
func (capture *RawContextCapture) SetSocketStatus(status int) {
	if capture == nil {
		return
	}
	capture.mu.Lock()
	capture.socketStatus = status
	capture.mu.Unlock()
}

// Unwrap keeps the wrapper chain walkable for helpers such as the stream
// flusher, which look through writers to reach the error-aware one underneath.
func (capture *RawContextCapture) Unwrap() http.ResponseWriter {
	if capture == nil {
		return nil
	}
	return capture.ResponseWriter
}

func (capture *RawContextCapture) Write(data []byte) (int, error) {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.appendSnapshotLocked(data)
	return capture.ResponseWriter.Write(data)
}

func (capture *RawContextCapture) WriteString(str string) (int, error) {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.appendSnapshotLocked([]byte(str))
	return capture.ResponseWriter.WriteString(str)
}

func (capture *RawContextCapture) WriteHeader(code int) {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.ResponseWriter.WriteHeader(code)
}

func (capture *RawContextCapture) WriteHeaderNow() {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.ResponseWriter.WriteHeaderNow()
}

func (capture *RawContextCapture) Flush() {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	capture.ResponseWriter.Flush()
}

func (capture *RawContextCapture) Status() int {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	if capture.socket {
		return capture.socketStatus
	}
	if capture.ResponseWriter == nil {
		return 0
	}
	return capture.ResponseWriter.Status()
}

func (capture *RawContextCapture) Size() int {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	if capture.ResponseWriter == nil {
		return len(capture.buf)
	}
	return capture.ResponseWriter.Size()
}

func (capture *RawContextCapture) Written() bool {
	capture.mu.Lock()
	defer capture.mu.Unlock()
	if capture.ResponseWriter == nil {
		return len(capture.buf) > 0
	}
	return capture.ResponseWriter.Written()
}

// appendSnapshotLocked copies the leading bytes of one write into the bounded
// buffer. SSE keep-alive heartbeats are ignored so idle wait periods do not
// pollute or truncate the recorded model response. Caller must hold capture.mu.
func (capture *RawContextCapture) appendSnapshotLocked(data []byte) {
	if len(data) == 0 || bytes.Equal(data, sseKeepAlivePingBytes) || bytes.Equal(data, ssePluginKeepAlivePingBytes) {
		return
	}
	remaining := capture.limit - len(capture.buf)
	if remaining <= 0 {
		capture.truncated = true
		return
	}
	taken := len(data)
	if taken > remaining {
		taken = remaining
		capture.truncated = true
	}
	capture.buf = append(capture.buf, data[:taken]...)
}

func (capture *RawContextCapture) snapshotResponseBytes() ([]byte, bool) {
	capture.mu.Lock()
	raw := make([]byte, len(capture.buf))
	copy(raw, capture.buf)
	truncated := capture.truncated
	capture.mu.Unlock()
	return raw, truncated
}

// FinishRawContext transforms, evaluates compliance, optionally encrypts, and
// enqueues the snapshot into the async batch writer. Call it from a deferred
// statement registered before the response writer, so error bodies are captured
// as well.
func FinishRawContext(c *gin.Context, capture *RawContextCapture, info *relaycommon.RelayInfo) {
	if capture == nil || c == nil {
		return
	}
	setting := operation_setting.SnapshotContextSetting()
	if !setting.Enabled {
		return
	}

	// Extract all request-scoped values synchronously before anything is queued.
	requestID := c.GetString(common.RequestIdKey)
	if requestID == "" {
		requestID = common.NewRequestId()
	}
	upstreamRequestID := c.GetString(common.UpstreamRequestIdKey)
	channelID := common.GetContextKeyInt(c, constant.ContextKeyChannelId)
	ip := ""
	if c.Request != nil {
		ip = c.ClientIP()
	}
	userID := c.GetInt("id")
	username := c.GetString("username")
	tokenID := c.GetInt("token_id")
	tokenName := c.GetString("token_name")
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	status := capture.Status()
	isStream := c.GetBool(string(constant.ContextKeyIsStream))
	if !capture.socket && c.Writer != nil {
		isStream = isStream || strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream")
	}
	relayFormat := ""
	var pluginRecords []relaycommon.RequestPluginRecord
	if info != nil {
		if info.OriginModelName != "" {
			modelName = info.OriginModelName
		}
		if info.IsStream {
			isStream = true
		}
		if userID == 0 {
			userID = info.UserId
		}
		if tokenID == 0 {
			tokenID = info.TokenId
		}
		if channelID == 0 && info.ChannelMeta != nil {
			channelID = info.ChannelId
		}
		if info.RelayFormat != "" {
			relayFormat = string(info.RelayFormat)
		}
		if len(info.RequestPluginRecord) > 0 {
			pluginRecords = make([]relaycommon.RequestPluginRecord, len(info.RequestPluginRecord))
			copy(pluginRecords, info.RequestPluginRecord)
		}
	}

	rawReqBytes, reqOversized := rawContextRequestBytes(c, info, capture.limit, setting.StripInlineMedia)
	compactedReq, mediaStripped := compactInlineMedia(rawReqBytes, setting.StripInlineMedia)
	var reqBody string
	var reqTruncated bool
	if capture.limit > 0 && len(compactedReq) > capture.limit {
		reqBody, reqTruncated = truncateHeadTailUTF8(compactedReq, capture.limit)
	} else {
		reqBody = sanitizeRawContextBytes(compactedReq, reqOversized)
		reqTruncated = reqOversized
	}

	rawRespBytes, respTruncated := capture.snapshotResponseBytes()
	sessionID := common.GetContextKeyString(c, constant.ContextKeyConversationSessionId)
	if sessionID == "" {
		var reqHeaders http.Header
		if c.Request != nil {
			reqHeaders = c.Request.Header
		}
		sessionID, _ = ExtractConversationSessionIDsFromRequest(reqHeaders, rawReqBytes)
	}
	if sessionID == "" {
		if respIDs := ExtractResponseIDsFromPayload(rawRespBytes); len(respIDs) > 0 {
			sessionID = respIDs[0]
		}
	}
	blacklistHit := GetConversationBlacklistHit(c)
	isBlacklisted := IsConversationBlacklistHit(c)
	if sessionID == "" && blacklistHit != nil && blacklistHit.SessionID != "" {
		sessionID = blacklistHit.SessionID
	}

	if setting.StripInlineMedia {
		compactedResp, respMediaStripped := compactInlineMedia(rawRespBytes, true)
		mediaStripped += respMediaStripped
		rawRespBytes = compactedResp
	}
	respBody := sanitizeRawContextBytes(rawRespBytes, respTruncated)

	conv, previewText, searchText, plainText := extractContextConversation(reqBody, respBody, relayFormat, status, isStream)
	convJSON := ""
	if !isConversationEmpty(conv) {
		if encoded, err := common.Marshal(conv); err == nil {
			convJSON = string(encoded)
		}
	}

	eval := evaluateRawContextComplianceWithBlacklist(reqBody, respBody, plainText, status, pluginRecords, &setting, isBlacklisted, blacklistHit)
	if capture.provisional && eval.RiskLevel == model.ContextRiskClean {
		return
	}
	if capture.provisional {
		if eval.RiskTags == "" {
			eval.RiskTags = "auto:risk_captured"
		} else if !strings.Contains(eval.RiskTags, "auto:risk_captured") {
			eval.RiskTags += ",auto:risk_captured"
		}
	}

	requestBytes := len(reqBody)
	responseBytes := len(respBody)
	encrypted := false
	payloadNeedsEncryption := setting.EncryptAtRest && setting.UsesExternalStorage()
	if setting.EncryptAtRest && !payloadNeedsEncryption {
		var encErr error
		if reqBody != "" {
			reqBody, encErr = common.EncryptSecret(reqBody)
		}
		if encErr == nil && respBody != "" {
			respBody, encErr = common.EncryptSecret(respBody)
		}
		if encErr == nil && convJSON != "" {
			convJSON, encErr = common.EncryptSecret(convJSON)
		}
		if encErr != nil {
			common.SysError(common.LogText("failed to encrypt raw context (request_id=%s): %s", requestID, encErr.Error()))
			return
		}
		encrypted = true
	}

	record := &model.ContextRecord{
		RequestId:              requestID,
		UpstreamRequestId:      upstreamRequestID,
		SessionId:              sessionID,
		ChannelId:              channelID,
		Ip:                     ip,
		RelayFormat:            relayFormat,
		UserId:                 userID,
		Username:               username,
		TokenId:                tokenID,
		TokenName:              tokenName,
		ModelName:              modelName,
		CreatedAt:              common.GetTimestamp(),
		Request:                reqBody,
		Response:               respBody,
		ConversationJSON:       convJSON,
		PreviewText:            previewText,
		SearchText:             searchText,
		RequestBytes:           requestBytes,
		ResponseBytes:          responseBytes,
		MediaStripped:          mediaStripped,
		Encrypted:              encrypted,
		PayloadNeedsEncryption: payloadNeedsEncryption,
		Truncated:              reqTruncated || respTruncated,
		Status:                 status,
		IsStream:               isStream,
		RiskLevel:              eval.RiskLevel,
		RiskTags:               eval.RiskTags,
		RiskSummary:            eval.RiskSummary,
		ReviewStatus:           eval.ReviewStatus,
	}
	enqueueRawContextRecord(record)
}

// DecryptContextRecord decrypts Request, Response, and ConversationJSON in-place
// when record.Encrypted is true.
func DecryptContextRecord(record *model.ContextRecord) error {
	return DecryptContextRecordForView(record, model.ContextRecordViewFull)
}

// DecryptContextRecordForView decrypts only the encrypted payload columns
// selected by view in-place when record.Encrypted is true.
func DecryptContextRecordForView(record *model.ContextRecord, view model.ContextRecordView) error {
	if record == nil || !record.Encrypted {
		return nil
	}
	if view != model.ContextRecordViewConversation {
		if record.Request != "" {
			plain, err := common.DecryptSecret(record.Request)
			if err != nil {
				return err
			}
			record.Request = plain
		}
		if record.Response != "" {
			plain, err := common.DecryptSecret(record.Response)
			if err != nil {
				return err
			}
			record.Response = plain
		}
	}
	if view != model.ContextRecordViewRaw && record.ConversationJSON != "" {
		plain, err := common.DecryptSecret(record.ConversationJSON)
		if err != nil {
			return err
		}
		record.ConversationJSON = plain
	}
	return nil
}

type contextConversationTurnProbe struct {
	Role *string `json:"role"`
}

type contextConversationToolDetailProbe struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
	Output    string `json:"output"`
	RawLabel  string `json:"raw_label"`
}

type contextConversationProbe struct {
	System       string                               `json:"system"`
	Turns        []contextConversationTurnProbe       `json:"turns"`
	Reply        string                               `json:"reply"`
	Reasoning    string                               `json:"reasoning"`
	ToolCalls    []string                             `json:"tool_calls"`
	ToolDetails  []contextConversationToolDetailProbe `json:"tool_details"`
	ErrorMessage string                               `json:"error_message"`
}

// InspectContextConversationState performs a lightweight structural validity
// check on stored conversation_json without rebuilding the conversation from
// raw request/response payloads.
func InspectContextConversationState(conversationJSON string) model.ContextConversationState {
	trimmed := strings.TrimSpace(conversationJSON)
	if trimmed == "" {
		return model.ContextConversationStateMissing
	}
	if !strings.HasPrefix(trimmed, "{") {
		return model.ContextConversationStateInvalid
	}
	var probe contextConversationProbe
	if err := common.UnmarshalJsonStr(trimmed, &probe); err != nil {
		return model.ContextConversationStateInvalid
	}
	if strings.TrimSpace(probe.System) != "" ||
		strings.TrimSpace(probe.Reply) != "" ||
		strings.TrimSpace(probe.Reasoning) != "" ||
		strings.TrimSpace(probe.ErrorMessage) != "" ||
		len(probe.ToolCalls) > 0 {
		return model.ContextConversationStateAvailable
	}
	if slices.ContainsFunc(probe.Turns, func(turn contextConversationTurnProbe) bool {
		return turn.Role != nil
	}) {
		return model.ContextConversationStateAvailable
	}
	if slices.ContainsFunc(probe.ToolDetails, func(detail contextConversationToolDetailProbe) bool {
		return detail.ID != "" ||
			detail.Name != "" ||
			detail.Arguments != "" ||
			detail.Output != "" ||
			detail.RawLabel != ""
	}) {
		return model.ContextConversationStateAvailable
	}
	return model.ContextConversationStateInvalid
}

// rawContextRequestBytes reads the inbound body up to limit (or up to 16 MiB
// before inline-media compaction when stripInlineMedia is enabled), without
// materializing oversized disk-backed payloads into memory.
func rawContextRequestBytes(c *gin.Context, info *relaycommon.RelayInfo, limit int, stripInlineMedia bool) ([]byte, bool) {
	if limit <= 0 {
		limit = maxUnlimitedRawContextBytes
	}
	readLimit := limit
	if stripInlineMedia && readLimit < maxInlineMediaCompactBytes {
		readLimit = maxInlineMediaCompactBytes
	}
	if canReadContextBodyStorage(c) {
		if storage, err := common.GetBodyStorage(c); err == nil && storage != nil {
			if stripInlineMedia && storage.Size() > 0 {
				bounded := int(min(storage.Size(), int64(maxInlineMediaCompactBytes)))
				if bounded > limit {
					readLimit = bounded
				} else {
					readLimit = limit
				}
			}
			if reader, rErr := storage.NewReader(); rErr == nil {
				data, readErr := io.ReadAll(io.LimitReader(reader, int64(readLimit)+1))
				_ = reader.Close()
				if readErr == nil {
					oversized := len(data) > readLimit || storage.Size() > int64(readLimit)
					if len(data) > readLimit {
						data = data[:readLimit]
					}
					return data, oversized
				}
			}
		}
	}
	if info != nil && info.Request != nil {
		raw := []byte(common.GetJsonString(info.Request))
		oversized := len(raw) > readLimit
		if oversized {
			raw = raw[:readLimit]
		}
		return raw, oversized
	}
	return nil, false
}

func canReadContextBodyStorage(c *gin.Context) bool {
	if c == nil {
		return false
	}
	if v, exists := c.Get(common.KeyBodyStorage); exists && v != nil {
		return true
	}
	if v, exists := c.Get(common.KeyRequestBody); exists && v != nil {
		return true
	}
	return c.Request != nil && c.Request.Body != nil
}

// sanitizeRawContextBytes ensures the stored text is valid UTF-8 and free of
// NUL bytes (which PostgreSQL TEXT columns reject), while cleanly trimming any
// trailing multi-byte UTF-8 rune cut in half by byte-limit truncation.
func sanitizeRawContextBytes(data []byte, truncated bool) string {
	if len(data) == 0 {
		return ""
	}
	if truncated {
		data = trimIncompleteTrailingRune(data)
	}
	if bytes.IndexByte(data, 0) == -1 && utf8.Valid(data) {
		return string(data)
	}
	withoutNul := bytes.ReplaceAll(data, []byte{0}, nil)
	if utf8.Valid(withoutNul) {
		return string(withoutNul)
	}
	return strings.ToValidUTF8(string(withoutNul), "\uFFFD")
}

func trimIncompleteTrailingRune(data []byte) []byte {
	n := len(data)
	if n == 0 || data[n-1] < utf8.RuneSelf {
		return data
	}
	// Walk back at most utf8.UTFMax-1 continuation bytes (10xxxxxx) to locate
	// the start of the last multi-byte sequence.
	start := n - 1
	for start > 0 && n-start < utf8.UTFMax && (data[start]&0xC0) == 0x80 {
		start--
	}
	if (data[start]&0xC0) == 0xC0 && !utf8.FullRune(data[start:]) {
		return data[:start]
	}
	return data
}
