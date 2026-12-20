package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

const (
	maxInlineMediaCompactBytes = 16 << 20
	minInlineMediaBase64Chars  = 512
	maxPreviewRunes            = 500
	maxSearchTextBytes         = 16 << 10
)

var (
	inlineDataURLPattern = regexp.MustCompile(`data:([A-Za-z0-9.+_-]+/[A-Za-z0-9.+_-]+);base64,([A-Za-z0-9+/=_-]{512,})`)

	secretOpenAIPattern = regexp.MustCompile(`sk-[A-Za-z0-9_-]{20,}`)
	secretBearerPattern = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{12,}`)
	secretAWSPattern    = regexp.MustCompile(`AKIA[0-9A-Z]{16}`)
	secretPEMPattern    = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)`)
)

func decodeBase64Payload(encoded string) ([]byte, bool) {
	cleaned := strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == ' ' || r == '\t' {
			return -1
		}
		return r
	}, encoded)
	if len(cleaned) < minInlineMediaBase64Chars {
		return nil, false
	}
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		if decoded, err := enc.DecodeString(cleaned); err == nil {
			return decoded, true
		}
	}
	return nil, false
}

func formatCompactedMediaMarker(mime string, decoded []byte) string {
	mime = strings.TrimSpace(mime)
	if mime == "" {
		mime = "application/octet-stream"
	}
	sum := sha256.Sum256(decoded)
	return fmt.Sprintf("[media:%s bytes=%d sha256=%s]", mime, len(decoded), hex.EncodeToString(sum[:])[:12])
}

func compactDataURLString(val string) (string, int) {
	if !strings.Contains(val, ";base64,") || len(val) < minInlineMediaBase64Chars {
		return val, 0
	}
	stripped := 0
	replaced := inlineDataURLPattern.ReplaceAllStringFunc(val, func(match string) string {
		parts := inlineDataURLPattern.FindStringSubmatch(match)
		if len(parts) != 3 {
			return match
		}
		decoded, ok := decodeBase64Payload(parts[2])
		if !ok {
			return match
		}
		stripped++
		return formatCompactedMediaMarker(parts[1], decoded)
	})
	return replaced, stripped
}

func compactBase64Field(val string, mime string) (string, bool) {
	if len(val) < minInlineMediaBase64Chars {
		return val, false
	}
	if strings.HasPrefix(val, "data:") {
		replaced, n := compactDataURLString(val)
		return replaced, n > 0
	}
	decoded, ok := decodeBase64Payload(val)
	if !ok {
		return val, false
	}
	return formatCompactedMediaMarker(mime, decoded), true
}

func detectObjectMediaMime(obj map[string]any, parentKey string) string {
	for _, key := range []string{"media_type", "mime_type", "mimeType"} {
		if raw, ok := obj[key].(string); ok && strings.TrimSpace(raw) != "" {
			return strings.TrimSpace(raw)
		}
	}
	if parentKey == "input_audio" {
		if format, ok := obj["format"].(string); ok && strings.TrimSpace(format) != "" {
			return "audio/" + strings.TrimSpace(format)
		}
		return "audio/unknown"
	}
	return "application/octet-stream"
}

func walkCompactMediaJSON(node any, parentKey string) (any, int) {
	switch v := node.(type) {
	case string:
		return compactDataURLString(v)
	case []any:
		total := 0
		for i, item := range v {
			updated, n := walkCompactMediaJSON(item, parentKey)
			if n > 0 {
				v[i] = updated
				total += n
			}
		}
		return v, total
	case map[string]any:
		total := 0
		for k, val := range v {
			switch k {
			case "data":
				if parentKey == "source" || parentKey == "inlineData" || parentKey == "inline_data" || parentKey == "input_audio" {
					if str, ok := val.(string); ok {
						if marker, replaced := compactBase64Field(str, detectObjectMediaMime(v, parentKey)); replaced {
							v[k] = marker
							total++
							continue
						}
					}
				}
			case "file_data":
				if str, ok := val.(string); ok {
					if marker, replaced := compactBase64Field(str, detectObjectMediaMime(v, k)); replaced {
						v[k] = marker
						total++
						continue
					}
				}
			}
			updated, n := walkCompactMediaJSON(val, k)
			if n > 0 {
				v[k] = updated
				total += n
			}
		}
		return v, total
	default:
		return node, 0
	}
}

// compactInlineMedia replaces inline base64 data URLs and provider media data
// fields (>= 512 base64 chars) with compact sha256 metadata placeholders.
func compactInlineMedia(raw []byte, strip bool) ([]byte, int) {
	if !strip || len(raw) == 0 || len(raw) > maxInlineMediaCompactBytes {
		return raw, 0
	}
	var doc any
	if err := common.Unmarshal(raw, &doc); err == nil {
		updated, count := walkCompactMediaJSON(doc, "")
		if count == 0 {
			return raw, 0
		}
		compacted, marshalErr := common.Marshal(updated)
		if marshalErr == nil {
			return compacted, count
		}
	}
	if !bytes.Contains(raw, []byte(";base64,")) {
		return raw, 0
	}
	replaced, count := compactDataURLString(string(raw))
	if count == 0 {
		return raw, 0
	}
	return []byte(replaced), count
}

func trimIncompleteLeadingRune(data []byte) []byte {
	n := len(data)
	if n == 0 || data[0] < utf8.RuneSelf {
		return data
	}
	// Skip leading UTF-8 continuation bytes (10xxxxxx) created by cutting in the middle of a rune.
	offset := 0
	for offset < n && offset < utf8.UTFMax && (data[offset]&0xC0) == 0x80 {
		offset++
	}
	return data[offset:]
}

// truncateHeadTailUTF8 keeps the leading 35% and trailing 65% of oversized
// payloads around a truncation marker, preserving valid UTF-8 boundaries at
// both cut points. For small limits (< 128), it falls back to prefix truncation.
func truncateHeadTailUTF8(data []byte, limit int) (string, bool) {
	if len(data) == 0 {
		return "", false
	}
	if limit <= 0 || len(data) <= limit {
		return sanitizeRawContextBytes(data, false), false
	}
	if limit < 128 {
		return sanitizeRawContextBytes(data[:limit], true), true
	}

	maxMarkerLen := len(fmt.Sprintf("\n/* ... [truncated %d bytes] ... */\n", len(data)))
	avail := limit - maxMarkerLen
	if avail < 32 {
		return sanitizeRawContextBytes(data[:limit], true), true
	}

	headBudget := avail * 35 / 100
	tailBudget := avail - headBudget
	head := trimIncompleteTrailingRune(data[:headBudget])
	tail := trimIncompleteLeadingRune(data[len(data)-tailBudget:])
	omitted := len(data) - len(head) - len(tail)
	marker := fmt.Sprintf("\n/* ... [truncated %d bytes] ... */\n", omitted)

	headStr := sanitizeRawContextBytes(head, false)
	tailStr := sanitizeRawContextBytes(tail, false)
	return headStr + marker + tailStr, true
}

func maskSecrets(text string) string {
	if text == "" {
		return ""
	}
	masked := secretPEMPattern.ReplaceAllString(text, "[SECRET]")
	masked = secretOpenAIPattern.ReplaceAllString(masked, "[SECRET]")
	masked = secretBearerPattern.ReplaceAllString(masked, "Bearer [SECRET]")
	masked = secretAWSPattern.ReplaceAllString(masked, "[SECRET]")
	return masked
}

func normalizeWhitespace(s string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	var b strings.Builder
	count := 0
	for _, r := range s {
		if count >= maxRunes-3 {
			b.WriteString("...")
			break
		}
		b.WriteRune(r)
		count++
	}
	return b.String()
}

func truncateBytesUTF8(s string, maxBytes int) string {
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s
	}
	end := maxBytes
	for end > 0 && !utf8.RuneStart(s[end]) {
		end--
	}
	return s[:end]
}

func appendUniqueString(dst []string, item string) []string {
	item = strings.TrimSpace(item)
	if item == "" || slices.Contains(dst, item) {
		return dst
	}
	return append(dst, item)
}

func stringifyStructuredValue(v any) string {
	if v == nil {
		return ""
	}
	switch val := v.(type) {
	case string:
		return strings.TrimSpace(val)
	default:
		if encoded, err := common.Marshal(val); err == nil {
			return strings.TrimSpace(string(encoded))
		}
		return strings.TrimSpace(fmt.Sprint(val))
	}
}

func hasNonEmptyStructuredValue(v any) bool {
	if v == nil {
		return false
	}
	switch val := v.(type) {
	case string:
		return strings.TrimSpace(val) != ""
	case map[string]any:
		return len(val) > 0
	case []any:
		return len(val) > 0
	default:
		return true
	}
}

func stringField(obj map[string]any, key string) string {
	if s, ok := obj[key].(string); ok {
		return strings.TrimSpace(s)
	}
	return ""
}

func jsonIntField(obj map[string]any, key string, fallback int) int {
	switch v := obj[key].(type) {
	case float64:
		return int(v)
	case int:
		return v
	case int64:
		return int(v)
	default:
		return fallback
	}
}

type extractedContent struct {
	Text               string
	Reasoning          string
	ToolCalls          []string
	ToolDetails        []ContextToolDetail
	ToolResults        []ContextToolDetail
	FuncResponses      []ContextToolDetail
	MediaCount         int
	HasOrdinaryContent bool
	HasThinking        bool
	HasToolUse         bool
}

func extractStructuredContent(raw any) extractedContent {
	switch v := raw.(type) {
	case string:
		return extractedContent{
			Text:               v,
			HasOrdinaryContent: strings.TrimSpace(v) != "",
		}
	case []any:
		var (
			parts              []string
			reasoningParts     []string
			toolCalls          []string
			toolDetails        []ContextToolDetail
			toolResults        []ContextToolDetail
			funcResponses      []ContextToolDetail
			mediaCount         int
			hasOrdinaryContent bool
			hasThinking        bool
			hasToolUse         bool
		)
		for _, item := range v {
			obj, ok := item.(map[string]any)
			if !ok {
				if s, isStr := item.(string); isStr && s != "" {
					parts = append(parts, s)
					hasOrdinaryContent = true
				}
				continue
			}
			partType, _ := obj["type"].(string)
			switch partType {
			case "text", "input_text", "output_text":
				if t, ok := obj["text"].(string); ok && t != "" {
					parts = append(parts, t)
					hasOrdinaryContent = true
				}
			case "thinking":
				t, _ := obj["thinking"].(string)
				if t == "" {
					t, _ = obj["text"].(string)
				}
				if t != "" {
					reasoningParts = append(reasoningParts, t)
					hasThinking = true
				}
			case "image_url", "input_image", "image", "input_audio", "input_file", "document", "file":
				mediaCount++
				hasOrdinaryContent = true
			case "tool_use":
				id := stringField(obj, "id")
				name := stringField(obj, "name")
				args := stringifyStructuredValue(obj["input"])
				if name != "" {
					toolCalls = appendUniqueString(toolCalls, name)
				}
				if name != "" || id != "" || args != "" {
					toolDetails = append(toolDetails, ContextToolDetail{
						ID:        id,
						Name:      name,
						Arguments: args,
					})
				}
				hasToolUse = true
			case "tool_result":
				toolUseID := stringField(obj, "tool_use_id")
				isError, _ := obj["is_error"].(bool)
				outText, subTools, subMedia := extractStructuredOutput(obj["content"])
				if outText != "" {
					parts = append(parts, outText)
				}
				for _, tc := range subTools {
					toolCalls = appendUniqueString(toolCalls, tc)
				}
				mediaCount += subMedia
				toolResults = append(toolResults, ContextToolDetail{
					ID:      toolUseID,
					Output:  outText,
					IsError: isError,
				})
			default:
				isThought, _ := obj["thought"].(bool)
				if t, ok := obj["text"].(string); ok && t != "" {
					if isThought {
						reasoningParts = append(reasoningParts, t)
						hasThinking = true
					} else {
						parts = append(parts, t)
						hasOrdinaryContent = true
					}
				}
				if _, hasInline := obj["inlineData"]; hasInline {
					mediaCount++
					hasOrdinaryContent = true
				} else if _, hasInlineSnake := obj["inline_data"]; hasInlineSnake {
					mediaCount++
					hasOrdinaryContent = true
				} else if _, hasFileData := obj["fileData"]; hasFileData {
					mediaCount++
					hasOrdinaryContent = true
				} else if _, hasFileSnake := obj["file_data"]; hasFileSnake {
					mediaCount++
					hasOrdinaryContent = true
				}
				if fc, ok := obj["functionCall"].(map[string]any); ok {
					id := stringField(fc, "id")
					name := stringField(fc, "name")
					args := stringifyStructuredValue(fc["args"])
					if name != "" {
						toolCalls = appendUniqueString(toolCalls, name)
					}
					if name != "" || id != "" || args != "" {
						toolDetails = append(toolDetails, ContextToolDetail{
							ID:        id,
							Name:      name,
							Arguments: args,
						})
					}
					hasToolUse = true
				}
				if fr, ok := obj["functionResponse"].(map[string]any); ok {
					id := stringField(fr, "id")
					name := stringField(fr, "name")
					resp := stringifyStructuredValue(fr["response"])
					if resp != "" {
						parts = append(parts, resp)
					}
					funcResponses = append(funcResponses, ContextToolDetail{
						ID:     id,
						Name:   name,
						Output: resp,
					})
				}
			}
		}
		return extractedContent{
			Text:               strings.Join(parts, "\n"),
			Reasoning:          strings.Join(reasoningParts, "\n"),
			ToolCalls:          toolCalls,
			ToolDetails:        toolDetails,
			ToolResults:        toolResults,
			FuncResponses:      funcResponses,
			MediaCount:         mediaCount,
			HasOrdinaryContent: hasOrdinaryContent,
			HasThinking:        hasThinking,
			HasToolUse:         hasToolUse,
		}
	default:
		return extractedContent{}
	}
}

func extractStructuredOutput(raw any) (text string, toolCalls []string, mediaCount int) {
	if raw == nil {
		return "", nil, 0
	}
	switch v := raw.(type) {
	case string:
		return v, nil, 0
	case []any:
		ec := extractStructuredContent(v)
		if ec.Text != "" || ec.MediaCount > 0 || len(ec.ToolCalls) > 0 {
			return ec.Text, ec.ToolCalls, ec.MediaCount
		}
		return stringifyStructuredValue(v), nil, 0
	case map[string]any:
		partType, _ := v["type"].(string)
		if partType == "text" || partType == "input_text" || partType == "output_text" {
			if t, ok := v["text"].(string); ok && t != "" {
				return t, nil, 0
			}
		}
		return stringifyStructuredValue(v), nil, 0
	default:
		return stringifyStructuredValue(v), nil, 0
	}
}

func extractReasoningText(fields ...any) string {
	var parts []string
	for _, raw := range fields {
		if raw == nil {
			continue
		}
		ec := extractStructuredContent(raw)
		if ec.Text != "" {
			parts = append(parts, ec.Text)
		}
		if ec.Reasoning != "" && ec.Reasoning != ec.Text {
			parts = append(parts, ec.Reasoning)
		}
		if ec.Text == "" && ec.Reasoning == "" {
			if s := stringifyStructuredValue(raw); s != "" {
				parts = append(parts, s)
			}
		}
	}
	return strings.Join(parts, "\n")
}

func extractRequestConversation(reqBody string, conv *ContextConversation) {
	if strings.TrimSpace(reqBody) == "" {
		return
	}
	var root map[string]any
	if err := common.UnmarshalJsonStr(reqBody, &root); err != nil || root == nil {
		return
	}

	var sysParts []string
	if inst, ok := root["instructions"].(string); ok && strings.TrimSpace(inst) != "" {
		sysParts = append(sysParts, strings.TrimSpace(inst))
	}
	if sys := root["system"]; sys != nil {
		if sysText := strings.TrimSpace(extractStructuredContent(sys).Text); sysText != "" {
			sysParts = append(sysParts, sysText)
		}
	}
	for _, key := range []string{"systemInstruction", "system_instruction"} {
		if sysObj, ok := root[key].(map[string]any); ok {
			if sysText := strings.TrimSpace(extractStructuredContent(sysObj["parts"]).Text); sysText != "" {
				sysParts = append(sysParts, sysText)
			}
		}
	}

	// OpenAI Chat & Claude messages
	if msgs, ok := root["messages"].([]any); ok {
		for _, item := range msgs {
			msg, ok := item.(map[string]any)
			if !ok {
				continue
			}
			role := strings.ToLower(stringField(msg, "role"))
			ec := extractStructuredContent(msg["content"])
			text := ec.Text
			tools := ec.ToolCalls
			toolDetails := ec.ToolDetails

			var reasoningParts []string
			if rc, ok := msg["reasoning_content"].(string); ok && rc != "" {
				reasoningParts = append(reasoningParts, rc)
			}
			if r, ok := msg["reasoning"].(string); ok && r != "" && !slices.Contains(reasoningParts, r) {
				reasoningParts = append(reasoningParts, r)
			}
			if ec.Reasoning != "" {
				reasoningParts = append(reasoningParts, ec.Reasoning)
			}
			reasoning := strings.Join(reasoningParts, "\n")

			if rawToolCalls, ok := msg["tool_calls"].([]any); ok {
				for _, rtc := range rawToolCalls {
					tcObj, ok := rtc.(map[string]any)
					if !ok {
						continue
					}
					id := stringField(tcObj, "id")
					var name, args string
					if fn, ok := tcObj["function"].(map[string]any); ok {
						name = stringField(fn, "name")
						args = stringifyStructuredValue(fn["arguments"])
					} else {
						name = stringField(tcObj, "name")
						args = stringifyStructuredValue(tcObj["arguments"])
						if args == "" {
							args = stringifyStructuredValue(tcObj["input"])
						}
					}
					if name != "" {
						tools = appendUniqueString(tools, name)
					}
					if name != "" || id != "" || args != "" {
						toolDetails = append(toolDetails, ContextToolDetail{
							ID:        id,
							Name:      name,
							Arguments: args,
						})
					}
				}
			}
			if role == "system" || role == "developer" {
				if strings.TrimSpace(text) != "" {
					sysParts = append(sysParts, strings.TrimSpace(text))
				}
				continue
			}
			if role == "" {
				role = "user"
			}

			var toolCallID, toolName string
			var isError bool
			if role == "tool" || role == "function" {
				role = "tool"
				toolCallID = stringField(msg, "tool_call_id")
				toolName = stringField(msg, "name")
				if text == "" && ec.MediaCount == 0 && msg["content"] != nil {
					if m, ok := msg["content"].(map[string]any); ok {
						text = stringifyStructuredValue(m)
					}
				}
			} else if role == "user" && len(ec.ToolResults) > 0 && !ec.HasOrdinaryContent && !ec.HasThinking && !ec.HasToolUse {
				role = "tool"
				if len(ec.ToolResults) == 1 {
					toolCallID = ec.ToolResults[0].ID
					isError = ec.ToolResults[0].IsError
					text = ec.ToolResults[0].Output
				} else {
					toolDetails = append(toolDetails, ec.ToolResults...)
					for _, tr := range ec.ToolResults {
						if tr.IsError {
							isError = true
							break
						}
					}
				}
			} else if len(ec.ToolResults) > 0 {
				toolDetails = append(toolDetails, ec.ToolResults...)
			}

			if text != "" || reasoning != "" || len(tools) > 0 || len(toolDetails) > 0 || ec.MediaCount > 0 || toolCallID != "" || toolName != "" {
				conv.Turns = append(conv.Turns, ContextTurn{
					Role:        role,
					Text:        text,
					Reasoning:   reasoning,
					ToolCalls:   tools,
					ToolDetails: toolDetails,
					ToolCallID:  toolCallID,
					ToolName:    toolName,
					IsError:     isError,
					MediaCount:  ec.MediaCount,
				})
			}
		}
	}

	// OpenAI Responses input
	if input := root["input"]; input != nil && len(conv.Turns) == 0 {
		switch v := input.(type) {
		case string:
			if strings.TrimSpace(v) != "" {
				conv.Turns = append(conv.Turns, ContextTurn{Role: "user", Text: v})
			}
		case []any:
			for _, item := range v {
				obj, ok := item.(map[string]any)
				if !ok {
					continue
				}
				itemType, _ := obj["type"].(string)
				switch itemType {
				case "function_call":
					callID := stringField(obj, "call_id")
					if callID == "" {
						callID = stringField(obj, "id")
					}
					name := stringField(obj, "name")
					args := stringifyStructuredValue(obj["arguments"])
					if name != "" || callID != "" || args != "" {
						var tools []string
						if name != "" {
							tools = []string{name}
						}
						conv.Turns = append(conv.Turns, ContextTurn{
							Role:      "assistant",
							ToolCalls: tools,
							ToolDetails: []ContextToolDetail{{
								ID:        callID,
								Name:      name,
								Arguments: args,
							}},
						})
					}
				case "function_call_output":
					callID := stringField(obj, "call_id")
					outText, _, outMedia := extractStructuredOutput(obj["output"])
					if outText != "" || callID != "" || outMedia > 0 {
						conv.Turns = append(conv.Turns, ContextTurn{
							Role:       "tool",
							ToolCallID: callID,
							Text:       outText,
							MediaCount: outMedia,
						})
					}
				case "reasoning":
					if rText := extractReasoningText(obj["summary"], obj["content"]); rText != "" {
						conv.Turns = append(conv.Turns, ContextTurn{
							Role:      "assistant",
							Reasoning: rText,
						})
					}
				default:
					role := strings.ToLower(stringField(obj, "role"))
					ec := extractStructuredContent(obj["content"])
					if role == "system" || role == "developer" {
						if strings.TrimSpace(ec.Text) != "" {
							sysParts = append(sysParts, strings.TrimSpace(ec.Text))
						}
						continue
					}
					if role == "" {
						role = "user"
					}
					reasoning := ec.Reasoning
					if rc, ok := obj["reasoning_content"].(string); ok && rc != "" {
						if reasoning != "" {
							reasoning = rc + "\n" + reasoning
						} else {
							reasoning = rc
						}
					}
					if ec.Text != "" || reasoning != "" || len(ec.ToolCalls) > 0 || len(ec.ToolDetails) > 0 || ec.MediaCount > 0 {
						conv.Turns = append(conv.Turns, ContextTurn{
							Role:        role,
							Text:        ec.Text,
							Reasoning:   reasoning,
							ToolCalls:   ec.ToolCalls,
							ToolDetails: ec.ToolDetails,
							MediaCount:  ec.MediaCount,
						})
					}
				}
			}
		}
	}

	// Gemini contents
	if contents, ok := root["contents"].([]any); ok && len(conv.Turns) == 0 {
		for _, item := range contents {
			cObj, ok := item.(map[string]any)
			if !ok {
				continue
			}
			role := strings.ToLower(stringField(cObj, "role"))
			if role == "model" {
				role = "assistant"
			} else if role == "" {
				role = "user"
			}
			ec := extractStructuredContent(cObj["parts"])
			text := ec.Text
			tools := ec.ToolCalls
			toolDetails := ec.ToolDetails
			var toolCallID, toolName string
			if len(ec.FuncResponses) > 0 && !ec.HasOrdinaryContent && !ec.HasThinking && !ec.HasToolUse {
				role = "tool"
				if len(ec.FuncResponses) == 1 {
					toolCallID = ec.FuncResponses[0].ID
					toolName = ec.FuncResponses[0].Name
					text = ec.FuncResponses[0].Output
				} else {
					toolDetails = append(toolDetails, ec.FuncResponses...)
				}
			} else if len(ec.FuncResponses) > 0 {
				toolDetails = append(toolDetails, ec.FuncResponses...)
			}
			if text != "" || ec.Reasoning != "" || len(tools) > 0 || len(toolDetails) > 0 || ec.MediaCount > 0 || toolName != "" || toolCallID != "" {
				conv.Turns = append(conv.Turns, ContextTurn{
					Role:        role,
					Text:        text,
					Reasoning:   ec.Reasoning,
					ToolCalls:   tools,
					ToolDetails: toolDetails,
					ToolCallID:  toolCallID,
					ToolName:    toolName,
					MediaCount:  ec.MediaCount,
				})
			}
		}
	}

	// Legacy completion / image / video prompt fallback
	if len(conv.Turns) == 0 {
		if prompt, ok := root["prompt"].(string); ok && strings.TrimSpace(prompt) != "" {
			conv.Turns = append(conv.Turns, ContextTurn{Role: "user", Text: prompt})
		} else if promptArr, ok := root["prompt"].([]any); ok {
			var lines []string
			for _, p := range promptArr {
				if s, ok := p.(string); ok && s != "" {
					lines = append(lines, s)
				}
			}
			if len(lines) > 0 {
				conv.Turns = append(conv.Turns, ContextTurn{Role: "user", Text: strings.Join(lines, "\n")})
			}
		}
	}

	if len(sysParts) > 0 {
		conv.System = strings.Join(sysParts, "\n")
	}
}

func extractErrorTextFromMap(obj map[string]any) string {
	if errVal, ok := obj["error"]; ok && errVal != nil {
		switch e := errVal.(type) {
		case string:
			return strings.TrimSpace(e)
		case map[string]any:
			if msg, ok := e["message"].(string); ok && strings.TrimSpace(msg) != "" {
				return strings.TrimSpace(msg)
			}
			if code, ok := e["code"].(string); ok && strings.TrimSpace(code) != "" {
				return strings.TrimSpace(code)
			}
		}
	}
	return ""
}

type responseToolEntry struct {
	key    string
	itemID string
	callID string
	name   string
	args   strings.Builder
}

type responseAccumulator struct {
	reply     strings.Builder
	reasoning strings.Builder
	toolCalls []string
	tools     []*responseToolEntry
	toolByKey map[string]*responseToolEntry
	errMsg    string
}

func (a *responseAccumulator) getOrCreateByKey(key string) *responseToolEntry {
	if a.toolByKey == nil {
		a.toolByKey = make(map[string]*responseToolEntry)
	}
	if e, ok := a.toolByKey[key]; ok {
		return e
	}
	e := &responseToolEntry{key: key}
	a.tools = append(a.tools, e)
	a.toolByKey[key] = e
	return e
}

func (a *responseAccumulator) findResponsesTool(callID, itemID string) *responseToolEntry {
	if callID != "" {
		for _, t := range a.tools {
			if t.callID == callID {
				return t
			}
		}
	}
	if itemID != "" {
		for _, t := range a.tools {
			if t.itemID == itemID {
				return t
			}
		}
	}
	return nil
}

func (a *responseAccumulator) mergeResponsesTool(callID, itemID, name, args string, replaceArgs bool) {
	e := a.findResponsesTool(callID, itemID)
	if e == nil {
		e = &responseToolEntry{}
		a.tools = append(a.tools, e)
	}
	if callID != "" && e.callID == "" {
		e.callID = callID
	}
	if itemID != "" && e.itemID == "" {
		e.itemID = itemID
	}
	if name != "" {
		e.name = name
		a.toolCalls = appendUniqueString(a.toolCalls, name)
	}
	if args != "" {
		if replaceArgs {
			e.args.Reset()
			e.args.WriteString(args)
		} else if e.args.Len() == 0 {
			e.args.WriteString(args)
		}
	}
}

func (a *responseAccumulator) appendResponsesToolDelta(callID, itemID, delta string) {
	e := a.findResponsesTool(callID, itemID)
	if e == nil {
		e = &responseToolEntry{callID: callID, itemID: itemID}
		a.tools = append(a.tools, e)
	}
	if delta != "" {
		e.args.WriteString(delta)
	}
}

func (a *responseAccumulator) toToolDetails() []ContextToolDetail {
	var details []ContextToolDetail
	for _, t := range a.tools {
		id := t.callID
		if id == "" {
			id = t.itemID
		}
		args := strings.TrimSpace(t.args.String())
		if id == "" && t.name == "" && args == "" {
			continue
		}
		if t.name != "" {
			a.toolCalls = appendUniqueString(a.toolCalls, t.name)
		}
		details = append(details, ContextToolDetail{
			ID:        id,
			Name:      t.name,
			Arguments: args,
		})
	}
	return details
}

func (a *responseAccumulator) consumePayloadObject(obj map[string]any) {
	if obj == nil {
		return
	}
	if extractedErr := extractErrorTextFromMap(obj); extractedErr != "" && a.errMsg == "" {
		a.errMsg = extractedErr
	}

	// OpenAI Responses & Claude streaming events
	if eventType, ok := obj["type"].(string); ok && eventType != "" {
		switch eventType {
		case "response.output_text.delta":
			if delta, ok := obj["delta"].(string); ok {
				a.reply.WriteString(delta)
			}
			return
		case "response.reasoning_summary_text.delta", "response.reasoning_text.delta":
			if delta, ok := obj["delta"].(string); ok {
				a.reasoning.WriteString(delta)
			}
			return
		case "response.output_item.added":
			if item, ok := obj["item"].(map[string]any); ok {
				if t, _ := item["type"].(string); t == "function_call" {
					a.mergeResponsesTool(
						stringField(item, "call_id"),
						stringField(item, "id"),
						stringField(item, "name"),
						stringifyStructuredValue(item["arguments"]),
						false,
					)
				}
			}
			return
		case "response.function_call_arguments.delta":
			if delta, ok := obj["delta"].(string); ok {
				a.appendResponsesToolDelta(
					stringField(obj, "call_id"),
					stringField(obj, "item_id"),
					delta,
				)
			}
			return
		case "response.function_call_arguments.done":
			a.mergeResponsesTool(
				stringField(obj, "call_id"),
				stringField(obj, "item_id"),
				stringField(obj, "name"),
				stringifyStructuredValue(obj["arguments"]),
				true,
			)
			return
		case "response.output_item.done":
			if item, ok := obj["item"].(map[string]any); ok {
				if t, _ := item["type"].(string); t == "function_call" {
					a.mergeResponsesTool(
						stringField(item, "call_id"),
						stringField(item, "id"),
						stringField(item, "name"),
						stringifyStructuredValue(item["arguments"]),
						true,
					)
				}
			}
			return
		case "response.completed", "response.done":
			if respObj, ok := obj["response"].(map[string]any); ok {
				if extractedErr := extractErrorTextFromMap(respObj); extractedErr != "" && a.errMsg == "" {
					a.errMsg = extractedErr
				}
				a.consumeResponsesOutput(respObj, a.reply.Len() == 0, a.reasoning.Len() == 0)
			}
			return
		case "response.failed":
			if respObj, ok := obj["response"].(map[string]any); ok {
				if extractedErr := extractErrorTextFromMap(respObj); extractedErr != "" {
					a.errMsg = extractedErr
				}
			}
			return
		case "content_block_start":
			if cb, ok := obj["content_block"].(map[string]any); ok {
				if t, _ := cb["type"].(string); t == "tool_use" {
					blockIdx := jsonIntField(obj, "index", 0)
					entry := a.getOrCreateByKey(fmt.Sprintf("claude:%d", blockIdx))
					if id := stringField(cb, "id"); id != "" {
						entry.callID = id
					}
					if name := stringField(cb, "name"); name != "" {
						entry.name = name
						a.toolCalls = appendUniqueString(a.toolCalls, name)
					}
					if hasNonEmptyStructuredValue(cb["input"]) && entry.args.Len() == 0 {
						entry.args.WriteString(stringifyStructuredValue(cb["input"]))
					}
				}
			}
			return
		case "content_block_delta":
			if delta, ok := obj["delta"].(map[string]any); ok {
				deltaType, _ := delta["type"].(string)
				switch deltaType {
				case "text_delta":
					if text, ok := delta["text"].(string); ok {
						a.reply.WriteString(text)
					}
				case "thinking_delta":
					if thinking, ok := delta["thinking"].(string); ok {
						a.reasoning.WriteString(thinking)
					}
				case "input_json_delta":
					if pj, ok := delta["partial_json"].(string); ok && pj != "" {
						blockIdx := jsonIntField(obj, "index", 0)
						entry := a.getOrCreateByKey(fmt.Sprintf("claude:%d", blockIdx))
						entry.args.WriteString(pj)
					}
				}
			}
			return
		case "error":
			if a.errMsg == "" {
				if msg := stringField(obj, "message"); msg != "" {
					a.errMsg = msg
				}
			}
			return
		}
	}

	// OpenAI Chat choices (streaming delta or non-streaming message)
	if choices, ok := obj["choices"].([]any); ok && len(choices) > 0 {
		for sliceIdx, ch := range choices {
			choiceObj, ok := ch.(map[string]any)
			if !ok {
				continue
			}
			choiceIdx := jsonIntField(choiceObj, "index", sliceIdx)
			if delta, ok := choiceObj["delta"].(map[string]any); ok {
				a.consumeOpenAIChatPart(delta, choiceIdx, true)
			}
			if msg, ok := choiceObj["message"].(map[string]any); ok {
				a.consumeOpenAIChatPart(msg, choiceIdx, false)
			}
			if text, ok := choiceObj["text"].(string); ok {
				a.reply.WriteString(text)
			}
		}
		return
	}

	// OpenAI Responses non-streaming object
	if _, hasOutput := obj["output"]; hasOutput {
		a.consumeResponsesOutput(obj, true, true)
		return
	}
	if outText, ok := obj["output_text"].(string); ok && outText != "" {
		a.reply.WriteString(outText)
		return
	}

	// Claude non-streaming message
	if contentArr, ok := obj["content"].([]any); ok {
		for idx, item := range contentArr {
			block, ok := item.(map[string]any)
			if !ok {
				continue
			}
			bType, _ := block["type"].(string)
			switch bType {
			case "text":
				if text, ok := block["text"].(string); ok {
					a.reply.WriteString(text)
				}
			case "thinking":
				if thinking, ok := block["thinking"].(string); ok {
					a.reasoning.WriteString(thinking)
				}
			case "tool_use":
				id := stringField(block, "id")
				name := stringField(block, "name")
				args := stringifyStructuredValue(block["input"])
				key := fmt.Sprintf("claude_msg:%d", idx)
				if id != "" {
					key = "claude_msg:" + id
				}
				entry := a.getOrCreateByKey(key)
				if id != "" {
					entry.callID = id
				}
				if name != "" {
					entry.name = name
					a.toolCalls = appendUniqueString(a.toolCalls, name)
				}
				if args != "" {
					entry.args.Reset()
					entry.args.WriteString(args)
				}
			}
		}
		return
	}

	// Gemini candidates (both streaming and non-streaming)
	if candidates, ok := obj["candidates"].([]any); ok && len(candidates) > 0 {
		for _, cand := range candidates {
			candObj, ok := cand.(map[string]any)
			if !ok {
				continue
			}
			contentObj, ok := candObj["content"].(map[string]any)
			if !ok {
				continue
			}
			parts, ok := contentObj["parts"].([]any)
			if !ok {
				continue
			}
			for _, p := range parts {
				pObj, ok := p.(map[string]any)
				if !ok {
					continue
				}
				isThought, _ := pObj["thought"].(bool)
				if text, ok := pObj["text"].(string); ok && text != "" {
					if isThought {
						a.reasoning.WriteString(text)
					} else {
						a.reply.WriteString(text)
					}
				}
				if fc, ok := pObj["functionCall"].(map[string]any); ok {
					id := stringField(fc, "id")
					name := stringField(fc, "name")
					args := stringifyStructuredValue(fc["args"])
					if name != "" || args != "" || id != "" {
						key := fmt.Sprintf("gemini:%d", len(a.tools))
						if id != "" {
							key = "gemini:" + id
						}
						entry := a.getOrCreateByKey(key)
						if id != "" {
							entry.callID = id
						}
						if name != "" {
							entry.name = name
							a.toolCalls = appendUniqueString(a.toolCalls, name)
						}
						if args != "" {
							entry.args.Reset()
							entry.args.WriteString(args)
						}
					}
				}
			}
		}
	}
}

func (a *responseAccumulator) consumeOpenAIChatPart(part map[string]any, choiceIdx int, isDelta bool) {
	if content, ok := part["content"].(string); ok {
		a.reply.WriteString(content)
	} else if part["content"] != nil {
		ec := extractStructuredContent(part["content"])
		a.reply.WriteString(ec.Text)
		if ec.Reasoning != "" {
			a.reasoning.WriteString(ec.Reasoning)
		}
		for _, tc := range ec.ToolCalls {
			a.toolCalls = appendUniqueString(a.toolCalls, tc)
		}
		for idx, td := range ec.ToolDetails {
			key := fmt.Sprintf("openai_content:%d:%d", choiceIdx, idx)
			if td.ID != "" {
				key = "openai_content:" + td.ID
			}
			entry := a.getOrCreateByKey(key)
			if td.ID != "" {
				entry.callID = td.ID
			}
			if td.Name != "" {
				entry.name = td.Name
			}
			if td.Arguments != "" {
				entry.args.Reset()
				entry.args.WriteString(td.Arguments)
			}
		}
	}
	for _, rKey := range []string{"reasoning_content", "reasoning"} {
		if rText, ok := part[rKey].(string); ok {
			a.reasoning.WriteString(rText)
		}
	}
	if tcs, ok := part["tool_calls"].([]any); ok {
		for tcPos, rtc := range tcs {
			tcObj, ok := rtc.(map[string]any)
			if !ok {
				continue
			}
			id := stringField(tcObj, "id")
			var key string
			if isDelta {
				tcIdx := jsonIntField(tcObj, "index", tcPos)
				key = fmt.Sprintf("openai:%d:%d", choiceIdx, tcIdx)
			} else {
				key = fmt.Sprintf("openai_msg:%d:%d", choiceIdx, tcPos)
				if id != "" {
					key = "openai_msg:" + id
				}
			}
			entry := a.getOrCreateByKey(key)
			if id != "" {
				entry.callID = id
			}
			if fn, ok := tcObj["function"].(map[string]any); ok {
				if name := stringField(fn, "name"); name != "" {
					entry.name = name
					a.toolCalls = appendUniqueString(a.toolCalls, name)
				}
				if isDelta {
					if args, ok := fn["arguments"].(string); ok && args != "" {
						entry.args.WriteString(args)
					} else if fn["arguments"] != nil && entry.args.Len() == 0 {
						entry.args.WriteString(stringifyStructuredValue(fn["arguments"]))
					}
				} else if args := stringifyStructuredValue(fn["arguments"]); args != "" {
					entry.args.Reset()
					entry.args.WriteString(args)
				}
			} else {
				if name := stringField(tcObj, "name"); name != "" {
					entry.name = name
					a.toolCalls = appendUniqueString(a.toolCalls, name)
				}
				if isDelta {
					if args, ok := tcObj["arguments"].(string); ok && args != "" {
						entry.args.WriteString(args)
					} else if tcObj["arguments"] != nil && entry.args.Len() == 0 {
						entry.args.WriteString(stringifyStructuredValue(tcObj["arguments"]))
					}
				} else if args := stringifyStructuredValue(tcObj["arguments"]); args != "" {
					entry.args.Reset()
					entry.args.WriteString(args)
				}
			}
		}
	}
}

func (a *responseAccumulator) consumeResponsesOutput(obj map[string]any, includeReply bool, includeReasoning bool) {
	outputs, ok := obj["output"].([]any)
	if !ok {
		return
	}
	for _, outItem := range outputs {
		item, ok := outItem.(map[string]any)
		if !ok {
			continue
		}
		itemType, _ := item["type"].(string)
		switch itemType {
		case "message":
			ec := extractStructuredContent(item["content"])
			if includeReply && ec.Text != "" {
				a.reply.WriteString(ec.Text)
			}
			if includeReasoning && ec.Reasoning != "" {
				a.reasoning.WriteString(ec.Reasoning)
			}
			for _, tc := range ec.ToolCalls {
				a.toolCalls = appendUniqueString(a.toolCalls, tc)
			}
			for _, td := range ec.ToolDetails {
				a.mergeResponsesTool(td.ID, "", td.Name, td.Arguments, true)
			}
		case "reasoning":
			if includeReasoning {
				if rText := extractReasoningText(item["summary"], item["content"]); rText != "" {
					a.reasoning.WriteString(rText)
				}
			}
		case "function_call":
			a.mergeResponsesTool(
				stringField(item, "call_id"),
				stringField(item, "id"),
				stringField(item, "name"),
				stringifyStructuredValue(item["arguments"]),
				true,
			)
		}
	}
}

func extractResponseConversation(respBody string, conv *ContextConversation) {
	trimmed := strings.TrimSpace(respBody)
	if trimmed == "" {
		return
	}
	var acc responseAccumulator

	// Try single JSON object first when it isn't SSE / multi-line NDJSON.
	if strings.HasPrefix(trimmed, "{") && !strings.Contains(trimmed, "\n") {
		var obj map[string]any
		if err := common.UnmarshalJsonStr(trimmed, &obj); err == nil && obj != nil {
			acc.consumePayloadObject(obj)
			conv.Reply = acc.reply.String()
			conv.Reasoning = acc.reasoning.String()
			conv.ToolDetails = acc.toToolDetails()
			conv.ToolCalls = acc.toolCalls
			conv.ErrorMessage = acc.errMsg
			return
		}
	}

	// Parse SSE lines or NDJSON WebSocket frames.
	parsedAnyLine := false
	for rawLine := range strings.SplitSeq(trimmed, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if line == "" || strings.HasPrefix(line, ":") || strings.HasPrefix(line, "event:") {
			continue
		}
		if after, ok := strings.CutPrefix(line, "data:"); ok {
			line = strings.TrimSpace(after)
		}
		if line == "" || line == "[DONE]" || !strings.HasPrefix(line, "{") {
			continue
		}
		var obj map[string]any
		if err := common.UnmarshalJsonStr(line, &obj); err != nil || obj == nil {
			continue
		}
		parsedAnyLine = true
		acc.consumePayloadObject(obj)
	}

	if !parsedAnyLine && strings.HasPrefix(trimmed, "{") {
		var obj map[string]any
		if err := common.UnmarshalJsonStr(trimmed, &obj); err == nil && obj != nil {
			acc.consumePayloadObject(obj)
		}
	}

	conv.Reply = acc.reply.String()
	conv.Reasoning = acc.reasoning.String()
	conv.ToolDetails = acc.toToolDetails()
	conv.ToolCalls = acc.toolCalls
	conv.ErrorMessage = acc.errMsg
}

func isConversationEmpty(conv ContextConversation) bool {
	return conv.System == "" &&
		len(conv.Turns) == 0 &&
		conv.Reply == "" &&
		conv.Reasoning == "" &&
		len(conv.ToolCalls) == 0 &&
		len(conv.ToolDetails) == 0 &&
		conv.ErrorMessage == ""
}

// extractContextConversation parses provider request/response payloads into a
// structured conversation, a masked preview string (<= 500 runes), a masked
// search index string (<= 16 KiB), and the unmasked extracted text for
// compliance evaluation.
func extractContextConversation(reqBody, respBody, _ string, _ int, _ bool) (ContextConversation, string, string, string) {
	var conv ContextConversation
	extractRequestConversation(reqBody, &conv)
	extractResponseConversation(respBody, &conv)

	lastUserText := ""
	for i := len(conv.Turns) - 1; i >= 0; i-- {
		if conv.Turns[i].Role == "user" && strings.TrimSpace(conv.Turns[i].Text) != "" {
			lastUserText = conv.Turns[i].Text
			break
		}
	}

	var previewParts []string
	if lastUserText != "" {
		previewParts = append(previewParts, normalizeWhitespace(lastUserText))
	}
	if conv.Reply != "" {
		previewParts = append(previewParts, normalizeWhitespace(conv.Reply))
	} else if conv.ErrorMessage != "" {
		previewParts = append(previewParts, normalizeWhitespace(conv.ErrorMessage))
	}
	if len(previewParts) == 0 && conv.System != "" {
		previewParts = append(previewParts, normalizeWhitespace(conv.System))
	}
	previewRaw := strings.Join(previewParts, " | ")
	previewText := truncateRunes(maskSecrets(previewRaw), maxPreviewRunes)

	var searchParts []string
	if conv.System != "" {
		searchParts = append(searchParts, conv.System)
	}
	for _, turn := range conv.Turns {
		if turn.Reasoning != "" {
			searchParts = append(searchParts, turn.Reasoning)
		}
		if turn.Text != "" {
			searchParts = append(searchParts, turn.Text)
		}
		if turn.ToolName != "" {
			searchParts = append(searchParts, turn.ToolName)
		}
		if len(turn.ToolCalls) > 0 {
			searchParts = append(searchParts, strings.Join(turn.ToolCalls, " "))
		}
		for _, td := range turn.ToolDetails {
			if td.Name != "" {
				searchParts = append(searchParts, td.Name)
			}
			if td.Arguments != "" {
				searchParts = append(searchParts, td.Arguments)
			}
			if td.Output != "" {
				searchParts = append(searchParts, td.Output)
			}
		}
	}
	if conv.Reasoning != "" {
		searchParts = append(searchParts, conv.Reasoning)
	}
	if conv.Reply != "" {
		searchParts = append(searchParts, conv.Reply)
	}
	if len(conv.ToolCalls) > 0 {
		searchParts = append(searchParts, strings.Join(conv.ToolCalls, " "))
	}
	for _, td := range conv.ToolDetails {
		if td.Name != "" {
			searchParts = append(searchParts, td.Name)
		}
		if td.Arguments != "" {
			searchParts = append(searchParts, td.Arguments)
		}
		if td.Output != "" {
			searchParts = append(searchParts, td.Output)
		}
	}
	if conv.ErrorMessage != "" {
		searchParts = append(searchParts, conv.ErrorMessage)
	}
	unmaskedPlainText := strings.TrimSpace(strings.Join(searchParts, "\n"))
	searchSource := unmaskedPlainText
	if searchSource == "" {
		searchSource = strings.TrimSpace(reqBody + "\n" + respBody)
	}
	searchText := truncateBytesUTF8(normalizeWhitespace(maskSecrets(searchSource)), maxSearchTextBytes)

	return conv, previewText, searchText, unmaskedPlainText
}
