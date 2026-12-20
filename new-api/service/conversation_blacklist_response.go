package service

import (
	"bytes"
	"net/http"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	maxCyberSnifferBufferBytes = 64 << 10
	maxCyberSnifferLineBytes   = 64 << 10
)

var anthropicCyberSafeguardPhrases = []string{
	"violative cyber content",
	"restrictions on violative cyber",
	"cyber safeguards",
	"cybersecurity risk",
	"trusted access for cyber",
}

func isCyberPolicyErrorCode(code string) bool {
	return strings.EqualFold(strings.TrimSpace(code), "cyber_policy")
}

func matchesAnthropicCyberSafeguardPhrase(msg string) bool {
	lower := strings.ToLower(strings.TrimSpace(msg))
	if lower == "" {
		return false
	}
	if strings.Contains(lower, "cyber_policy") {
		return true
	}
	for _, phrase := range anthropicCyberSafeguardPhrases {
		if strings.Contains(lower, phrase) {
			return true
		}
	}
	return false
}

func inspectJSONPayloadForCyberAbuse(raw []byte) (detected bool, detail string) {
	if len(raw) == 0 || !gjson.ValidBytes(raw) {
		return false, ""
	}
	parsed := gjson.ParseBytes(raw)

	for _, path := range []string{"error.code", "response.error.code", "code"} {
		if code := parsed.Get(path); code.Exists() && isCyberPolicyErrorCode(code.String()) {
			return true, "cyber_policy"
		}
	}

	// Only evaluate phrase matching on actual error payloads / failed responses so
	// ordinary assistant text discussing cybersecurity never triggers a false positive.
	isErrorEnvelope := parsed.Get("error").Exists() ||
		parsed.Get("response.error").Exists() ||
		strings.EqualFold(parsed.Get("type").String(), "error") ||
		strings.EqualFold(parsed.Get("type").String(), "response.failed") ||
		strings.EqualFold(parsed.Get("status").String(), "failed") ||
		strings.EqualFold(parsed.Get("response.status").String(), "failed")
	if !isErrorEnvelope {
		return false, ""
	}

	for _, msgPath := range []string{"error.message", "response.error.message", "message"} {
		if msg := parsed.Get(msgPath); msg.Exists() && matchesAnthropicCyberSafeguardPhrase(msg.String()) {
			return true, "cyber_safeguards"
		}
	}
	return false, ""
}

// DetectUpstreamCyberAbuse checks JSON, SSE, or WebSocket payloads (and optional error message)
// for OpenAI cyber_policy codes or Anthropic cyber safeguard rejection phrases.
func DetectUpstreamCyberAbuse(respBody []byte, errMessage string) (bool, string) {
	if matchesAnthropicCyberSafeguardPhrase(errMessage) {
		return true, "cyber_policy"
	}

	trimmed := strings.TrimSpace(string(respBody))
	if trimmed == "" {
		return false, ""
	}

	if strings.HasPrefix(trimmed, "{") && !strings.Contains(trimmed, "\n") {
		return inspectJSONPayloadForCyberAbuse([]byte(trimmed))
	}

	for rawLine := range strings.SplitSeq(trimmed, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if after, ok := strings.CutPrefix(line, "data:"); ok {
			line = strings.TrimSpace(after)
		}
		if !strings.HasPrefix(line, "{") {
			continue
		}
		if detected, detail := inspectJSONPayloadForCyberAbuse([]byte(line)); detected {
			return true, detail
		}
	}
	return false, ""
}

// DetectUpstreamCyberAbuseFromError inspects both the captured response bytes and
// a gateway NewAPIError for upstream cyber abuse signals.
func DetectUpstreamCyberAbuseFromError(respBody []byte, apiErr *types.NewAPIError) (bool, string) {
	if apiErr != nil {
		if isCyberPolicyErrorCode(string(apiErr.GetErrorCode())) {
			return true, "cyber_policy"
		}
		if matchesAnthropicCyberSafeguardPhrase(apiErr.Error()) {
			return true, "cyber_policy"
		}
	}
	return DetectUpstreamCyberAbuse(respBody, "")
}

// CyberAbuseResponseSniffer is a lightweight bounded ResponseWriter wrapper used
// when auto_block_on_upstream_cyber is enabled so upstream cyber rejections and
// response IDs (resp_...) are detected even when raw context recording is off.
type CyberAbuseResponseSniffer struct {
	gin.ResponseWriter
	mu             sync.Mutex
	headBuf        []byte
	lineCarry      []byte
	capturedRespID string
	detected       bool
	detail         string
}

// StartCyberAbuseSniffer wraps c.Writer when auto_block_on_upstream_cyber is enabled.
func StartCyberAbuseSniffer(c *gin.Context) *CyberAbuseResponseSniffer {
	if c == nil || c.Writer == nil {
		return nil
	}
	if !operation_setting.SnapshotConversationBlacklistSetting().AutoBlockOnUpstreamCyber {
		return nil
	}
	sniffer := &CyberAbuseResponseSniffer{ResponseWriter: c.Writer}
	c.Writer = sniffer
	return sniffer
}

func (s *CyberAbuseResponseSniffer) Unwrap() http.ResponseWriter {
	if s == nil {
		return nil
	}
	return s.ResponseWriter
}

func (s *CyberAbuseResponseSniffer) Write(data []byte) (int, error) {
	s.observeBytes(data)
	return s.ResponseWriter.Write(data)
}

func (s *CyberAbuseResponseSniffer) WriteString(str string) (int, error) {
	s.observeBytes([]byte(str))
	return s.ResponseWriter.WriteString(str)
}

func (s *CyberAbuseResponseSniffer) Flush() {
	s.ResponseWriter.Flush()
}

func (s *CyberAbuseResponseSniffer) observeBytes(data []byte) {
	if s == nil || len(data) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	if rem := maxCyberSnifferBufferBytes - len(s.headBuf); rem > 0 {
		take := min(len(data), rem)
		s.headBuf = append(s.headBuf, data[:take]...)
	}

	// Scan line-by-line incrementally so cyber_policy at the tail of a large SSE stream
	// is still detected without buffering unbounded memory.
	combined := append(s.lineCarry, data...)
	s.lineCarry = nil
	for {
		idx := bytes.IndexByte(combined, '\n')
		if idx < 0 {
			if len(combined) > maxCyberSnifferLineBytes {
				combined = combined[len(combined)-maxCyberSnifferLineBytes:]
			}
			s.lineCarry = append(s.lineCarry[:0], combined...)
			break
		}
		line := combined[:idx]
		s.observeLineLocked(line)
		combined = combined[idx+1:]
	}
}

func (s *CyberAbuseResponseSniffer) observeLineLocked(rawLine []byte) {
	line := strings.TrimSpace(strings.TrimSuffix(string(rawLine), "\r"))
	if after, ok := strings.CutPrefix(line, "data:"); ok {
		line = strings.TrimSpace(after)
	}
	if !strings.HasPrefix(line, "{") {
		return
	}
	lineBytes := []byte(line)
	if s.capturedRespID == "" {
		if ids := ExtractResponseIDsFromPayload(lineBytes); len(ids) > 0 {
			s.capturedRespID = ids[0]
		}
	}
	if !s.detected {
		if ok, detail := inspectJSONPayloadForCyberAbuse(lineBytes); ok {
			s.detected = true
			s.detail = detail
		}
	}
}

// Result finalizes any trailing partial line and returns the captured head bytes,
// captured resp_... ID (if any), and detection result.
func (s *CyberAbuseResponseSniffer) Result() (head []byte, respID string, detected bool, detail string) {
	if s == nil {
		return nil, "", false, ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.lineCarry) > 0 {
		s.observeLineLocked(s.lineCarry)
		s.lineCarry = nil
	}
	head = make([]byte, len(s.headBuf))
	copy(head, s.headBuf)
	return head, s.capturedRespID, s.detected, s.detail
}

// HandleUpstreamCyberAbuseAfterRelay checks whether an HTTP relay response triggered
// upstream cyber abuse and auto-blacklists the conversation if enabled.
func HandleUpstreamCyberAbuseAfterRelay(
	c *gin.Context,
	sniffer *CyberAbuseResponseSniffer,
	info *relaycommon.RelayInfo,
	apiErr *types.NewAPIError,
) {
	if c == nil || IsConversationBlacklistHit(c) || GetRequestFilterRejection(c) != nil {
		return
	}
	cfg := operation_setting.SnapshotConversationBlacklistSetting()
	if !cfg.AutoBlockOnUpstreamCyber {
		return
	}

	headBytes, respID, snifferDetected, snifferDetail := sniffer.Result()
	detected := snifferDetected
	detail := snifferDetail
	if !detected {
		detected, detail = DetectUpstreamCyberAbuseFromError(headBytes, apiErr)
	}
	if !detected {
		return
	}

	relayFormat := ""
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if info != nil {
		if info.RelayFormat != "" {
			relayFormat = string(info.RelayFormat)
		}
		if info.OriginModelName != "" {
			modelName = info.OriginModelName
		}
	}

	reqBody := ReadInspectableRequestBody(c)
	respPayload := headBytes
	if respID != "" && len(ExtractResponseIDsFromPayload(respPayload)) == 0 {
		// Preserve captured resp_... ID even if response.created fell past headBuf.
		if synthetic, err := common.Marshal(map[string]any{"id": respID}); err == nil {
			respPayload = synthetic
		}
	}
	reason := "Auto-blocked on upstream cyber policy"
	if detail != "" {
		reason = "Auto-blocked on upstream " + detail
	}
	_, _, _ = AutoBlacklistConversationFromRequest(c, relayFormat, modelName, reqBody, respPayload, reason)
}

type blacklistedOpenAIErrorPayload struct {
	Error blacklistedOpenAIErrorBody `json:"error"`
}

type blacklistedOpenAIErrorBody struct {
	Message string  `json:"message"`
	Type    string  `json:"type"`
	Param   *string `json:"param"`
	Code    string  `json:"code"`
}

type blacklistedClaudeErrorPayload struct {
	Type  string                       `json:"type"`
	Error blacklistedClaudeErrorDetail `json:"error"`
}

type blacklistedClaudeErrorDetail struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

type blacklistedGeminiErrorPayload struct {
	Error blacklistedGeminiErrorDetail `json:"error"`
}

type blacklistedGeminiErrorDetail struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Status  string `json:"status"`
}

type blacklistedResponsesError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type blacklistedResponsesObject struct {
	ID        string                     `json:"id"`
	Object    string                     `json:"object"`
	CreatedAt int64                      `json:"created_at"`
	Status    string                     `json:"status"`
	Model     string                     `json:"model,omitempty"`
	Output    []any                      `json:"output"`
	Error     *blacklistedResponsesError `json:"error"`
}

type blacklistedResponsesStreamEvent struct {
	Type           string                     `json:"type"`
	SequenceNumber int                        `json:"sequence_number,omitempty"`
	EventID        string                     `json:"event_id,omitempty"`
	StreamID       string                     `json:"stream_id,omitempty"`
	Response       blacklistedResponsesObject `json:"response"`
}

func newSyntheticResponseID() string {
	return "resp_" + strings.ReplaceAll(common.GetUUID(), "-", "")
}

func writeJSONResponseBytes(c *gin.Context, statusCode int, payload any) {
	encoded, err := common.Marshal(payload)
	if err != nil {
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}
	c.Header("Content-Type", "application/json; charset=utf-8")
	c.Status(statusCode)
	_, _ = c.Writer.Write(encoded)
	c.Writer.Flush()
}

func writeRawSSEFrameToWriter(w gin.ResponseWriter, eventName string, payload any) {
	if w == nil {
		return
	}
	encoded, err := common.Marshal(payload)
	if err != nil {
		return
	}
	if eventName != "" {
		_, _ = w.WriteString("event: " + eventName + "\n")
	}
	_, _ = w.WriteString("data: " + string(encoded) + "\n\n")
	w.Flush()
}

func writeRawSSEFrame(c *gin.Context, eventName string, payload any) {
	writeRawSSEFrameToWriter(c.Writer, eventName, payload)
}

func cyberAbuseErrorPayload(relayFormat types.RelayFormat, msg string) any {
	switch relayFormat {
	case types.RelayFormatClaude:
		return blacklistedClaudeErrorPayload{
			Type: "error",
			Error: blacklistedClaudeErrorDetail{
				Type:    "invalid_request_error",
				Message: msg,
			},
		}
	case types.RelayFormatGemini:
		return blacklistedGeminiErrorPayload{
			Error: blacklistedGeminiErrorDetail{
				Code:    http.StatusBadRequest,
				Message: msg,
				Status:  "INVALID_ARGUMENT",
			},
		}
	default:
		return blacklistedOpenAIErrorPayload{
			Error: blacklistedOpenAIErrorBody{
				Message: msg,
				Type:    "invalid_request_error",
				Param:   nil,
				Code:    "cyber_policy",
			},
		}
	}
}

// BuildCyberAbuseErrorJSON builds a protocol-faithful non-streaming Cyber Abuse
// JSON body without any gateway watermark.
func BuildCyberAbuseErrorJSON(relayFormat types.RelayFormat, customMessage string) ([]byte, error) {
	msg := operation_setting.ResolveConversationBlacklistMessage(string(relayFormat), customMessage)
	return common.Marshal(cyberAbuseErrorPayload(relayFormat, msg))
}

// WriteCyberAbuseStreamStopResponse writes a protocol-faithful Cyber Abuse error
// frame onto an already-committed SSE stream when request-filter stops a reply mid-stream.
func WriteCyberAbuseStreamStopResponse(
	w gin.ResponseWriter,
	relayFormat types.RelayFormat,
	modelName string,
	customMessage string,
) {
	if w == nil {
		return
	}
	msg := operation_setting.ResolveConversationBlacklistMessage(string(relayFormat), customMessage)
	switch relayFormat {
	case types.RelayFormatOpenAIResponses:
		failed := blacklistedResponsesStreamEvent{
			Type: "response.failed",
			Response: blacklistedResponsesObject{
				ID:        newSyntheticResponseID(),
				Object:    "response",
				CreatedAt: common.GetTimestamp(),
				Status:    "failed",
				Model:     strings.TrimSpace(modelName),
				Output:    []any{},
				Error: &blacklistedResponsesError{
					Code:    "cyber_policy",
					Message: msg,
				},
			},
		}
		writeRawSSEFrameToWriter(w, "response.failed", failed)
	case types.RelayFormatClaude:
		writeRawSSEFrameToWriter(w, "error", cyberAbuseErrorPayload(types.RelayFormatClaude, msg))
	case types.RelayFormatGemini:
		writeRawSSEFrameToWriter(w, "", cyberAbuseErrorPayload(types.RelayFormatGemini, msg))
	default:
		writeRawSSEFrameToWriter(w, "", cyberAbuseErrorPayload(types.RelayFormatOpenAI, msg))
		_, _ = w.WriteString("data: [DONE]\n\n")
		w.Flush()
	}
}

// WriteConversationBlacklistedResponse writes a protocol-faithful cyber abuse
// error response directly to the client with zero gateway watermark, zero billing,
// and zero upstream call.
func WriteConversationBlacklistedResponse(
	c *gin.Context,
	relayFormat types.RelayFormat,
	reqBody []byte,
	modelName string,
	customMessage string,
) {
	if c == nil || c.Writer == nil {
		return
	}

	if modelName == "" {
		modelName = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	if modelName == "" && len(reqBody) > 0 && gjson.ValidBytes(reqBody) {
		modelName = strings.TrimSpace(gjson.GetBytes(reqBody, "model").String())
	}

	msg := operation_setting.ResolveConversationBlacklistMessage(string(relayFormat), customMessage)
	alreadySSE := c.Writer.Written() && strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream")

	switch relayFormat {
	case types.RelayFormatClaude:
		payload := cyberAbuseErrorPayload(types.RelayFormatClaude, msg)
		if alreadySSE {
			writeRawSSEFrame(c, "error", payload)
			return
		}
		writeJSONResponseBytes(c, http.StatusBadRequest, payload)

	case types.RelayFormatGemini:
		payload := cyberAbuseErrorPayload(types.RelayFormatGemini, msg)
		if alreadySSE {
			writeRawSSEFrame(c, "", payload)
			return
		}
		writeJSONResponseBytes(c, http.StatusBadRequest, payload)

	case types.RelayFormatOpenAIResponses:
		isStream := common.GetContextKeyBool(c, constant.ContextKeyIsStream)
		if !isStream && len(reqBody) > 0 && gjson.ValidBytes(reqBody) {
			isStream = gjson.GetBytes(reqBody, "stream").Bool()
		}
		if isStream || alreadySSE {
			if !alreadySSE {
				c.Header("Content-Type", "text/event-stream; charset=utf-8")
				c.Header("Cache-Control", "no-cache")
				c.Header("Connection", "keep-alive")
				c.Header("X-Accel-Buffering", "no")
				c.Status(http.StatusOK)
			}
			now := common.GetTimestamp()
			respID := newSyntheticResponseID()
			created := blacklistedResponsesStreamEvent{
				Type:           "response.created",
				SequenceNumber: 0,
				Response: blacklistedResponsesObject{
					ID:        respID,
					Object:    "response",
					CreatedAt: now,
					Status:    "in_progress",
					Model:     modelName,
					Output:    []any{},
					Error:     nil,
				},
			}
			failed := blacklistedResponsesStreamEvent{
				Type:           "response.failed",
				SequenceNumber: 1,
				Response: blacklistedResponsesObject{
					ID:        respID,
					Object:    "response",
					CreatedAt: now,
					Status:    "failed",
					Model:     modelName,
					Output:    []any{},
					Error: &blacklistedResponsesError{
						Code:    "cyber_policy",
						Message: msg,
					},
				},
			}
			writeRawSSEFrame(c, "response.created", created)
			writeRawSSEFrame(c, "response.failed", failed)
			return
		}
		writeJSONResponseBytes(c, http.StatusBadRequest, cyberAbuseErrorPayload(types.RelayFormatOpenAIResponses, msg))

	default:
		payload := cyberAbuseErrorPayload(types.RelayFormatOpenAI, msg)
		if alreadySSE {
			writeRawSSEFrame(c, "", payload)
			_, _ = c.Writer.WriteString("data: [DONE]\n\n")
			c.Writer.Flush()
			return
		}
		writeJSONResponseBytes(c, http.StatusBadRequest, payload)
	}
}

// BuildConversationBlacklistedResponsesWSFrame builds an authentic Responses WebSocket
// response.failed JSON frame preserving stream_id if present.
func BuildConversationBlacklistedResponsesWSFrame(streamID, eventID, modelName, message string) ([]byte, error) {
	if strings.TrimSpace(message) == "" {
		message = operation_setting.ResolveConversationBlacklistMessage(string(types.RelayFormatOpenAIResponses), "")
	}
	frame := blacklistedResponsesStreamEvent{
		Type:     "response.failed",
		EventID:  strings.TrimSpace(eventID),
		StreamID: strings.TrimSpace(streamID),
		Response: blacklistedResponsesObject{
			ID:        newSyntheticResponseID(),
			Object:    "response",
			CreatedAt: common.GetTimestamp(),
			Status:    "failed",
			Model:     strings.TrimSpace(modelName),
			Output:    []any{},
			Error: &blacklistedResponsesError{
				Code:    "cyber_policy",
				Message: message,
			},
		},
	}
	return common.Marshal(frame)
}
