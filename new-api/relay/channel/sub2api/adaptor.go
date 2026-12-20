package sub2api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/newapi"
	relaycommon "github.com/QuantumNous/new-api/relay/common"

	"github.com/gin-gonic/gin"
)

const maxInspectableErrorBodyBytes = 64 * 1024

type Adaptor struct {
	newapi.Adaptor
}

// SetupRequestHeader sets the base New API upstream headers and forwards
// Sub2API's sticky-session headers from the incoming client request by default.
// Channel-level header_override rules run afterwards in DoApiRequest /
// DoFormRequest / DoWssRequest and therefore still take precedence.
func (a *Adaptor) SetupRequestHeader(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) error {
	if err := a.Adaptor.SetupRequestHeader(c, req, info); err != nil {
		return err
	}
	if (info != nil && info.IsChannelTest) || c == nil || c.Request == nil {
		return nil
	}
	names := make([]string, 0, len(c.Request.Header))
	for name := range c.Request.Header {
		if IsStickySessionHeader(name) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		value := strings.TrimSpace(c.Request.Header.Get(name))
		if value != "" {
			req.Set(name, value)
		}
	}
	return nil
}

// DoRequest invokes channel.DoApiRequest with this adaptor as receiver (so the
// overridden SetupRequestHeader is dispatched), records Sub2API's response
// X-Client-Request-ID and Retry-After headers for the current attempt, and
// normalizes Sub2API's pool scheduling failures so pool internals do not leak
// to end users when no fallback channel is available.
//
// Note on inbound X-Client-Request-ID: Sub2API 0.2.21's ClientRequestID
// middleware generates a fresh UUID on every request and ignores any inbound
// X-Client-Request-ID HTTP header, storing "client:<sub2api-uuid>" in its usage
// log. We therefore keep recording the response X-Client-Request-ID header (and
// clear it when absent) so gateway logs continue to join accurately against
// Sub2API usage logs.
func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	if c != nil {
		c.Set(common.UpstreamRequestIdKey, "")
		c.Set(common.UpstreamRetryAfterKey, "")
		c.Set(common.UpstreamTransportErrorKey, nil)
	}
	httpResp, err := channel.DoApiRequest(a, c, info, requestBody)
	if httpResp != nil {
		if c != nil {
			c.Set(common.UpstreamRequestIdKey, httpResp.Header.Get(ClientRequestIDHeader))
			c.Set(common.UpstreamRetryAfterKey, strings.TrimSpace(httpResp.Header.Get("Retry-After")))
		}
		normalizePoolSchedulingErrorResponse(httpResp, info)
	}
	return httpResp, err
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}

type sub2apiErrorEnvelope struct {
	Type    string          `json:"type"`
	Message string          `json:"message"`
	Error   json.RawMessage `json:"error"`
}

type sub2apiInnerError struct {
	Type    string `json:"type"`
	Code    any    `json:"code"`
	Status  string `json:"status"`
	Message string `json:"message"`
}

func normalizePoolSchedulingErrorResponse(httpResp *http.Response, info *relaycommon.RelayInfo) {
	if httpResp == nil || httpResp.Body == nil {
		return
	}
	switch httpResp.StatusCode {
	case http.StatusNotFound, http.StatusTooManyRequests, http.StatusServiceUnavailable:
	default:
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(httpResp.Body, maxInspectableErrorBodyBytes+1))
	_ = httpResp.Body.Close()
	if err != nil || len(rawBody) == 0 || len(rawBody) > maxInspectableErrorBodyBytes {
		httpResp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return
	}

	errType, errMessage, ok := extractSub2APIErrorFields(rawBody)
	if !ok {
		httpResp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return
	}

	normType, normCode, normMessage, matched := classifySub2APISchedulingError(httpResp.StatusCode, errType, errMessage, info)
	if !matched {
		httpResp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return
	}

	rewritten, err := json.Marshal(map[string]any{
		"error": map[string]any{
			"message": normMessage,
			"type":    normType,
			"code":    normCode,
		},
	})
	if err != nil {
		httpResp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return
	}
	httpResp.Body = io.NopCloser(bytes.NewReader(rewritten))
	httpResp.ContentLength = int64(len(rewritten))
	httpResp.Header.Set("Content-Type", "application/json; charset=utf-8")
}

func extractSub2APIErrorFields(rawBody []byte) (errType string, errMessage string, ok bool) {
	var env sub2apiErrorEnvelope
	if err := json.Unmarshal(rawBody, &env); err != nil {
		return "", "", false
	}
	if len(env.Error) > 0 {
		var inner sub2apiInnerError
		if err := json.Unmarshal(env.Error, &inner); err == nil {
			msg := strings.TrimSpace(inner.Message)
			typ := strings.TrimSpace(inner.Type)
			if typ == "" {
				typ = strings.TrimSpace(env.Type)
			}
			if msg != "" || typ != "" {
				return typ, msg, true
			}
		}
		var errStr string
		if err := json.Unmarshal(env.Error, &errStr); err == nil && strings.TrimSpace(errStr) != "" {
			return strings.TrimSpace(env.Type), strings.TrimSpace(errStr), true
		}
	}
	if strings.TrimSpace(env.Message) != "" {
		return strings.TrimSpace(env.Type), strings.TrimSpace(env.Message), true
	}
	return "", "", false
}

func classifySub2APISchedulingError(statusCode int, errType string, errMessage string, info *relaycommon.RelayInfo) (normType string, normCode string, normMessage string, matched bool) {
	lowerType := strings.ToLower(strings.TrimSpace(errType))
	lowerMsg := strings.ToLower(strings.TrimSpace(errMessage))

	switch statusCode {
	case http.StatusServiceUnavailable:
		if lowerMsg == "service temporarily unavailable" ||
			strings.HasPrefix(lowerMsg, "no available ") ||
			strings.Contains(lowerMsg, "no available accounts") {
			return "service_unavailable", "upstream_unavailable", "Upstream model service is temporarily unavailable. Please retry later.", true
		}
	case http.StatusTooManyRequests:
		if strings.Contains(lowerMsg, "all available accounts are currently rate-limited") ||
			(strings.HasPrefix(lowerMsg, "no available ") && strings.Contains(lowerMsg, "rate_limited=")) {
			return "rate_limit_error", "rate_limit_exceeded", "Upstream model capacity is temporarily rate-limited. Please retry later.", true
		}
	case http.StatusNotFound:
		if lowerType == "model_not_found" ||
			strings.Contains(lowerMsg, "is not supported by any configured account in this group") ||
			strings.Contains(lowerMsg, "retired from codex with chatgpt sign-in") {
			modelName := ""
			if info != nil {
				modelName = strings.TrimSpace(info.OriginModelName)
			}
			if modelName != "" {
				return "invalid_request_error", "model_not_found", fmt.Sprintf("Model %q is not available.", modelName), true
			}
			return "invalid_request_error", "model_not_found", "The requested model is not available.", true
		}
	}
	return "", "", "", false
}
