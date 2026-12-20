package relay

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/requestpatch"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const (
	PromptInjectSourceToken   = "token"
	PromptInjectSourceChannel = "channel"
)

// PromptTemplateVars supplies single-pass substitution values for prompt templates.
type PromptTemplateVars struct {
	Date          string
	DateTime      string
	Model         string
	UpstreamModel string
	Group         string
	UserID        int
	Username      string
	TokenID       int
	TokenName     string
	ChannelID     int
}

var promptTemplatePattern = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_]+)\s*\}\}`)

// RenderPromptTemplate expands supported {{var}} placeholders in a single pass.
// Substituted values are never re-scanned, and unknown placeholders stay literal.
func RenderPromptTemplate(raw string, vars PromptTemplateVars) string {
	if !strings.Contains(raw, "{{") {
		return raw
	}
	nowUTC := time.Now().UTC()
	dateVal := vars.Date
	if dateVal == "" {
		dateVal = nowUTC.Format("2006-01-02")
	}
	dateTimeVal := vars.DateTime
	if dateTimeVal == "" {
		dateTimeVal = nowUTC.Format("2006-01-02T15:04:05Z")
	}

	return promptTemplatePattern.ReplaceAllStringFunc(raw, func(match string) string {
		key := strings.TrimSpace(match[2 : len(match)-2])
		switch key {
		case "date":
			return dateVal
		case "datetime":
			return dateTimeVal
		case "model":
			return vars.Model
		case "upstream_model":
			return vars.UpstreamModel
		case "group":
			return vars.Group
		case "user_id":
			return formatPositiveTemplateInt(vars.UserID)
		case "username":
			return vars.Username
		case "token_id":
			return formatPositiveTemplateInt(vars.TokenID)
		case "token_name":
			return vars.TokenName
		case "channel_id":
			return formatPositiveTemplateInt(vars.ChannelID)
		default:
			return match
		}
	})
}

func formatPositiveTemplateInt(v int) string {
	if v <= 0 {
		return ""
	}
	return strconv.Itoa(v)
}

func buildPromptTemplateVars(c *gin.Context, info *relaycommon.RelayInfo, fallbackModel string) PromptTemplateVars {
	var vars PromptTemplateVars
	if info != nil {
		vars.Model = info.OriginModelName
		vars.UpstreamModel = info.UpstreamModelName
		vars.Group = info.UsingGroup
		vars.UserID = info.UserId
		vars.TokenID = info.TokenId
		vars.ChannelID = info.ChannelId
	}
	if c != nil {
		if vars.Model == "" {
			vars.Model = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
		}
		if vars.Group == "" {
			vars.Group = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		}
		if vars.UserID <= 0 {
			vars.UserID = common.GetContextKeyInt(c, constant.ContextKeyUserId)
		}
		vars.Username = common.GetContextKeyString(c, constant.ContextKeyUserName)
		if vars.TokenID <= 0 {
			vars.TokenID = common.GetContextKeyInt(c, constant.ContextKeyTokenId)
		}
		vars.TokenName = c.GetString("token_name")
		if vars.ChannelID <= 0 {
			vars.ChannelID = common.GetContextKeyInt(c, constant.ContextKeyChannelId)
		}
	}
	if vars.Model == "" {
		vars.Model = fallbackModel
	}
	if vars.UpstreamModel == "" {
		vars.UpstreamModel = vars.Model
	}
	return vars
}

func recordPromptInjectSource(c *gin.Context, source string) {
	if c == nil || source == "" {
		return
	}
	existing := common.GetContextKeyStringSlice(c, constant.ContextKeyPromptInjectSources)
	if slices.Contains(existing, source) {
		return
	}
	updated := make([]string, 0, len(existing)+1)
	updated = append(updated, existing...)
	updated = append(updated, source)
	common.SetContextKey(c, constant.ContextKeyPromptInjectSources, updated)
}

func normalizeRuntimePromptMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case dto.SystemPromptModeFallback, "":
		return dto.SystemPromptModeFallback
	case dto.SystemPromptModePrepend:
		return dto.SystemPromptModePrepend
	case dto.SystemPromptModeAppend:
		return dto.SystemPromptModeAppend
	case dto.SystemPromptModeReplace:
		return dto.SystemPromptModeReplace
	default:
		return dto.SystemPromptModeFallback
	}
}

func isTokenPromptSupportedFormat(format types.RelayFormat) bool {
	switch format {
	case types.RelayFormatOpenAI,
		types.RelayFormatOpenAIResponses,
		types.RelayFormatClaude,
		types.RelayFormatGemini:
		return true
	default:
		return false
	}
}

func extractGeminiModelFromPath(path string) string {
	idx := strings.LastIndex(path, "/models/")
	if idx < 0 {
		return ""
	}
	rest := path[idx+len("/models/"):]
	if colon := strings.IndexByte(rest, ':'); colon >= 0 {
		return rest[:colon]
	}
	return strings.TrimSuffix(rest, "/")
}

func replacePromptStoredBody(c *gin.Context, body []byte) *types.NewAPIError {
	if int64(len(body)) > requestpatch.MaxBodyBytes() {
		return types.NewErrorWithStatusCode(common.ErrRequestBodyTooLarge, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
	}
	stored, err := common.CreateBodyStorage(body)
	if err != nil {
		return types.NewError(err, types.ErrorCodeReadRequestBodyFailed, types.ErrOptionWithSkipRetry())
	}
	if previous, ok := c.Get(common.KeyBodyStorage); ok {
		if storage, ok := previous.(common.BodyStorage); ok {
			_ = storage.Close()
		}
	}
	c.Set(common.KeyBodyStorage, stored)
	c.Set(common.KeyRequestBody, nil)
	if c.Request != nil {
		c.Request.Body = io.NopCloser(stored)
		c.Request.ContentLength = int64(len(body))
		c.Request.MultipartForm = nil
	}
	return nil
}

// ApplyTokenSystemPromptIngress injects a token-configured system prompt into the
// raw stored JSON body before request parsing on supported chat relay formats.
func ApplyTokenSystemPromptIngress(c *gin.Context, format types.RelayFormat) (bool, *types.NewAPIError) {
	if c == nil || !isTokenPromptSupportedFormat(format) {
		return false, nil
	}
	tokenPrompt := common.GetContextKeyString(c, constant.ContextKeyTokenSystemPrompt)
	if strings.TrimSpace(tokenPrompt) == "" {
		return false, nil
	}
	if c.Request != nil {
		if c.Request.URL != nil && strings.HasSuffix(strings.TrimSuffix(c.Request.URL.Path, "/"), "/responses/compact") {
			return false, nil
		}
		if ct := strings.ToLower(c.Request.Header.Get("Content-Type")); strings.HasPrefix(ct, "multipart/") {
			return false, nil
		}
	}

	storage, err := common.GetBodyStorage(c)
	if err != nil || storage == nil {
		return false, nil
	}
	raw, err := storage.Bytes()
	if err != nil {
		return false, nil
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' || !gjson.ValidBytes(raw) {
		return false, nil
	}

	fallbackModel := gjson.GetBytes(raw, "model").String()
	if fallbackModel == "" && format == types.RelayFormatGemini && c.Request != nil && c.Request.URL != nil {
		fallbackModel = extractGeminiModelFromPath(c.Request.URL.Path)
	}
	vars := buildPromptTemplateVars(c, nil, fallbackModel)
	rendered := RenderPromptTemplate(tokenPrompt, vars)
	if strings.TrimSpace(rendered) == "" {
		return false, nil
	}
	mode := normalizeRuntimePromptMode(common.GetContextKeyString(c, constant.ContextKeyTokenSystemPromptMode))

	var (
		patched     []byte
		applied     bool
		overwritten bool
	)
	switch format {
	case types.RelayFormatOpenAI:
		reasoningEffort := gjson.GetBytes(raw, "reasoning_effort").String()
		systemRole := (&dto.GeneralOpenAIRequest{Model: vars.Model, ReasoningEffort: reasoningEffort}).GetSystemRoleName()
		patched, applied, overwritten, err = applyOpenAISystemPromptJSON(raw, rendered, mode, systemRole)
	case types.RelayFormatOpenAIResponses:
		patched, applied, overwritten, err = applyResponsesSystemPromptJSON(raw, rendered, mode)
	case types.RelayFormatClaude:
		patched, applied, overwritten, err = applyClaudeSystemPromptJSON(raw, rendered, mode)
	case types.RelayFormatGemini:
		patched, applied, overwritten, err = applyGeminiSystemPromptJSON(raw, rendered, mode)
	}
	if err != nil {
		return false, types.NewError(err, types.ErrorCodeReadRequestBodyFailed, types.ErrOptionWithSkipRetry())
	}
	if !applied {
		return false, nil
	}
	if apiErr := replacePromptStoredBody(c, patched); apiErr != nil {
		return false, apiErr
	}
	recordPromptInjectSource(c, PromptInjectSourceToken)
	if overwritten {
		common.SetContextKey(c, constant.ContextKeyTokenSystemPromptApplied, true)
	}
	return true, nil
}

func isRawOpenAISystemRole(role string) bool {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "system", "developer":
		return true
	default:
		return false
	}
}

func isRawOpenAIToolLoadingMessage(msg gjson.Result) bool {
	if !isRawOpenAISystemRole(msg.Get("role").String()) {
		return false
	}
	tools := msg.Get("tools")
	content := msg.Get("content")
	return tools.IsArray() && len(tools.Array()) > 0 && (!content.Exists() || content.Type == gjson.Null)
}

func rawOpenAIMessageHasContent(msg gjson.Result) bool {
	content := msg.Get("content")
	if !content.Exists() || content.Type == gjson.Null {
		return false
	}
	if content.Type == gjson.String {
		return strings.TrimSpace(content.String()) != ""
	}
	if content.IsArray() {
		for _, el := range content.Array() {
			typ := el.Get("type").String()
			if typ == "" || typ == dto.ContentTypeText {
				if strings.TrimSpace(el.Get("text").String()) != "" {
					return true
				}
			} else {
				return true
			}
		}
		return false
	}
	return strings.TrimSpace(content.Raw) != ""
}

func prependRawJSONArrayElem(arrRaw string, newElem any) ([]byte, error) {
	var elems []json.RawMessage
	if err := common.Unmarshal([]byte(arrRaw), &elems); err != nil {
		return nil, err
	}
	elemBytes, err := common.Marshal(newElem)
	if err != nil {
		return nil, err
	}
	merged := make([]json.RawMessage, 0, len(elems)+1)
	merged = append(merged, elemBytes)
	merged = append(merged, elems...)
	return common.Marshal(merged)
}

func appendRawJSONArrayElem(arrRaw string, newElem any) ([]byte, error) {
	var elems []json.RawMessage
	if err := common.Unmarshal([]byte(arrRaw), &elems); err != nil {
		return nil, err
	}
	elemBytes, err := common.Marshal(newElem)
	if err != nil {
		return nil, err
	}
	elems = append(elems, elemBytes)
	return common.Marshal(elems)
}

func applyOpenAISystemPromptJSON(raw []byte, prompt, mode, systemRole string) ([]byte, bool, bool, error) {
	msgsRes := gjson.GetBytes(raw, "messages")
	if !msgsRes.Exists() || !msgsRes.IsArray() {
		return raw, false, false, nil
	}
	msgs := msgsRes.Array()

	var sysIndices []int
	firstNonEmptyIdx := -1
	lastNonEmptyIdx := -1
	for i, msg := range msgs {
		if !isRawOpenAISystemRole(msg.Get("role").String()) || isRawOpenAIToolLoadingMessage(msg) {
			continue
		}
		sysIndices = append(sysIndices, i)
		if rawOpenAIMessageHasContent(msg) {
			if firstNonEmptyIdx == -1 {
				firstNonEmptyIdx = i
			}
			lastNonEmptyIdx = i
		}
	}

	hasExisting := firstNonEmptyIdx != -1
	if mode == dto.SystemPromptModeFallback && hasExisting {
		return raw, false, false, nil
	}

	if !hasExisting {
		if len(sysIndices) > 0 {
			patched, err := sjson.SetBytes(raw, fmt.Sprintf("messages.%d.content", sysIndices[0]), prompt)
			if err != nil {
				return raw, false, false, err
			}
			if mode == dto.SystemPromptModeReplace && len(sysIndices) > 1 {
				for i := len(sysIndices) - 1; i >= 1; i-- {
					patched, err = sjson.DeleteBytes(patched, fmt.Sprintf("messages.%d", sysIndices[i]))
					if err != nil {
						return raw, false, false, err
					}
				}
			}
			return patched, true, false, nil
		}
		newMsg := struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		}{Role: systemRole, Content: prompt}
		mergedArr, err := prependRawJSONArrayElem(msgsRes.Raw, newMsg)
		if err != nil {
			return raw, false, false, err
		}
		patched, err := sjson.SetRawBytes(raw, "messages", mergedArr)
		return patched, err == nil, false, err
	}

	switch mode {
	case dto.SystemPromptModeReplace:
		targetIdx := sysIndices[0]
		patched, err := sjson.SetBytes(raw, fmt.Sprintf("messages.%d.content", targetIdx), prompt)
		if err != nil {
			return raw, false, false, err
		}
		for i := len(sysIndices) - 1; i >= 1; i-- {
			patched, err = sjson.DeleteBytes(patched, fmt.Sprintf("messages.%d", sysIndices[i]))
			if err != nil {
				return raw, false, false, err
			}
		}
		return patched, true, true, nil

	case dto.SystemPromptModePrepend, dto.SystemPromptModeAppend:
		targetIdx := firstNonEmptyIdx
		if mode == dto.SystemPromptModeAppend {
			targetIdx = lastNonEmptyIdx
		}
		content := msgs[targetIdx].Get("content")
		if content.Type == gjson.String {
			mergedText := prompt + "\n" + content.String()
			if mode == dto.SystemPromptModeAppend {
				mergedText = content.String() + "\n" + prompt
			}
			patched, err := sjson.SetBytes(raw, fmt.Sprintf("messages.%d.content", targetIdx), mergedText)
			return patched, err == nil, true, err
		}
		if content.IsArray() {
			textBlock := struct {
				Type string `json:"type"`
				Text string `json:"text"`
			}{Type: dto.ContentTypeText, Text: prompt}
			var (
				mergedArr []byte
				err       error
			)
			if mode == dto.SystemPromptModePrepend {
				mergedArr, err = prependRawJSONArrayElem(content.Raw, textBlock)
			} else {
				mergedArr, err = appendRawJSONArrayElem(content.Raw, textBlock)
			}
			if err != nil {
				return raw, false, false, err
			}
			patched, err := sjson.SetRawBytes(raw, fmt.Sprintf("messages.%d.content", targetIdx), mergedArr)
			return patched, err == nil, true, err
		}
		return raw, false, false, nil
	}

	return raw, false, false, nil
}

func applyResponsesSystemPromptJSON(raw []byte, prompt, mode string) ([]byte, bool, bool, error) {
	inst := gjson.GetBytes(raw, "instructions")
	hasExisting := false
	existingStr := ""
	isString := false
	if inst.Exists() && inst.Type != gjson.Null {
		if inst.Type == gjson.String {
			isString = true
			existingStr = inst.String()
			hasExisting = strings.TrimSpace(existingStr) != ""
		} else {
			hasExisting = true
		}
	}

	if mode == dto.SystemPromptModeFallback && hasExisting {
		return raw, false, false, nil
	}

	if !hasExisting {
		patched, err := sjson.SetBytes(raw, "instructions", prompt)
		return patched, err == nil, false, err
	}

	switch mode {
	case dto.SystemPromptModePrepend:
		if !isString {
			patched, err := sjson.SetBytes(raw, "instructions", prompt)
			return patched, err == nil, true, err
		}
		patched, err := sjson.SetBytes(raw, "instructions", prompt+"\n"+existingStr)
		return patched, err == nil, true, err
	case dto.SystemPromptModeAppend:
		if !isString {
			patched, err := sjson.SetBytes(raw, "instructions", prompt)
			return patched, err == nil, true, err
		}
		patched, err := sjson.SetBytes(raw, "instructions", existingStr+"\n"+prompt)
		return patched, err == nil, true, err
	case dto.SystemPromptModeReplace:
		patched, err := sjson.SetBytes(raw, "instructions", prompt)
		return patched, err == nil, true, err
	}
	return raw, false, false, nil
}

func rawClaudeBlocksHaveContent(sys gjson.Result) bool {
	if !sys.IsArray() {
		return false
	}
	for _, el := range sys.Array() {
		typ := el.Get("type").String()
		if typ == "" || typ == dto.ContentTypeText {
			if strings.TrimSpace(el.Get("text").String()) != "" {
				return true
			}
		} else {
			return true
		}
	}
	return false
}

func applyClaudeSystemPromptJSON(raw []byte, prompt, mode string) ([]byte, bool, bool, error) {
	sys := gjson.GetBytes(raw, "system")
	hasExisting := false
	if sys.Exists() && sys.Type != gjson.Null {
		switch {
		case sys.Type == gjson.String:
			hasExisting = strings.TrimSpace(sys.String()) != ""
		case sys.IsArray():
			hasExisting = rawClaudeBlocksHaveContent(sys)
		default:
			hasExisting = true
		}
	}

	if mode == dto.SystemPromptModeFallback && hasExisting {
		return raw, false, false, nil
	}

	if !hasExisting {
		patched, err := sjson.SetBytes(raw, "system", prompt)
		return patched, err == nil, false, err
	}

	switch mode {
	case dto.SystemPromptModeReplace:
		patched, err := sjson.SetBytes(raw, "system", prompt)
		return patched, err == nil, true, err
	case dto.SystemPromptModePrepend, dto.SystemPromptModeAppend:
		if sys.Type == gjson.String {
			merged := prompt + "\n" + sys.String()
			if mode == dto.SystemPromptModeAppend {
				merged = sys.String() + "\n" + prompt
			}
			patched, err := sjson.SetBytes(raw, "system", merged)
			return patched, err == nil, true, err
		}
		if sys.IsArray() {
			block := struct {
				Type string `json:"type"`
				Text string `json:"text"`
			}{Type: dto.ContentTypeText, Text: prompt}
			var (
				mergedArr []byte
				err       error
			)
			if mode == dto.SystemPromptModePrepend {
				mergedArr, err = prependRawJSONArrayElem(sys.Raw, block)
			} else {
				mergedArr, err = appendRawJSONArrayElem(sys.Raw, block)
			}
			if err != nil {
				return raw, false, false, err
			}
			patched, err := sjson.SetRawBytes(raw, "system", mergedArr)
			return patched, err == nil, true, err
		}
		return raw, false, false, nil
	}
	return raw, false, false, nil
}

func applyGeminiSystemPromptJSON(raw []byte, prompt, mode string) ([]byte, bool, bool, error) {
	key := "systemInstruction"
	inst := gjson.GetBytes(raw, key)
	if !inst.Exists() {
		snake := gjson.GetBytes(raw, "system_instruction")
		if snake.Exists() {
			key = "system_instruction"
			inst = snake
		}
	}

	partsRes := inst.Get("parts")
	var parts []gjson.Result
	firstTextIdx := -1
	lastTextIdx := -1
	hasExisting := false
	if inst.Exists() && inst.Type != gjson.Null && partsRes.IsArray() {
		parts = partsRes.Array()
		for i, p := range parts {
			if strings.TrimSpace(p.Get("text").String()) != "" {
				if firstTextIdx == -1 {
					firstTextIdx = i
				}
				lastTextIdx = i
				hasExisting = true
			} else if len(p.Map()) > 0 && !(len(p.Map()) == 1 && p.Get("text").Exists()) {
				hasExisting = true
			}
		}
	}

	if mode == dto.SystemPromptModeFallback && hasExisting {
		return raw, false, false, nil
	}

	partObj := []struct {
		Text string `json:"text"`
	}{{Text: prompt}}

	if !hasExisting || mode == dto.SystemPromptModeReplace {
		partsJSON, err := common.Marshal(partObj)
		if err != nil {
			return raw, false, false, err
		}
		if !inst.Exists() || inst.Type != gjson.JSON {
			newInst := struct {
				Parts json.RawMessage `json:"parts"`
			}{Parts: partsJSON}
			patched, err := sjson.SetBytes(raw, key, newInst)
			return patched, err == nil, hasExisting, err
		}
		patched, err := sjson.SetRawBytes(raw, key+".parts", partsJSON)
		return patched, err == nil, hasExisting, err
	}

	switch mode {
	case dto.SystemPromptModePrepend:
		if firstTextIdx >= 0 {
			merged := prompt + "\n" + parts[firstTextIdx].Get("text").String()
			patched, err := sjson.SetBytes(raw, fmt.Sprintf("%s.parts.%d.text", key, firstTextIdx), merged)
			return patched, err == nil, true, err
		}
		mergedArr, err := prependRawJSONArrayElem(partsRes.Raw, partObj[0])
		if err != nil {
			return raw, false, false, err
		}
		patched, err := sjson.SetRawBytes(raw, key+".parts", mergedArr)
		return patched, err == nil, true, err

	case dto.SystemPromptModeAppend:
		if lastTextIdx >= 0 {
			merged := parts[lastTextIdx].Get("text").String() + "\n" + prompt
			patched, err := sjson.SetBytes(raw, fmt.Sprintf("%s.parts.%d.text", key, lastTextIdx), merged)
			return patched, err == nil, true, err
		}
		mergedArr, err := appendRawJSONArrayElem(partsRes.Raw, partObj[0])
		if err != nil {
			return raw, false, false, err
		}
		patched, err := sjson.SetRawBytes(raw, key+".parts", mergedArr)
		return patched, err == nil, true, err
	}

	return raw, false, false, nil
}

func isOpenAIToolLoadingMessage(msg dto.Message) bool {
	return isRawOpenAISystemRole(msg.Role) && len(msg.Tools) > 0 && msg.Content == nil
}

func openAIMessageHasContent(msg dto.Message) bool {
	if msg.IsStringContent() {
		return strings.TrimSpace(msg.StringContent()) != ""
	}
	if msg.Content == nil {
		return false
	}
	for _, p := range msg.ParseContent() {
		if p.Type == "" || p.Type == dto.ContentTypeText {
			if strings.TrimSpace(p.Text) != "" {
				return true
			}
		} else {
			return true
		}
	}
	return false
}

// ApplyChannelSystemPromptOpenAI applies channel-level system prompt rules on OpenAI chat requests.
func ApplyChannelSystemPromptOpenAI(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeneralOpenAIRequest) {
	if info == nil || request == nil || strings.TrimSpace(info.ChannelSetting.SystemPrompt) == "" {
		return
	}
	rendered := RenderPromptTemplate(info.ChannelSetting.SystemPrompt, buildPromptTemplateVars(c, info, request.Model))
	if strings.TrimSpace(rendered) == "" {
		return
	}
	mode := info.ChannelSetting.EffectiveSystemPromptMode()
	systemRole := request.GetSystemRoleName()

	var sysIndices []int
	firstNonEmptyIdx := -1
	lastNonEmptyIdx := -1
	for i, msg := range request.Messages {
		if !isRawOpenAISystemRole(msg.Role) || isOpenAIToolLoadingMessage(msg) {
			continue
		}
		sysIndices = append(sysIndices, i)
		if openAIMessageHasContent(msg) {
			if firstNonEmptyIdx == -1 {
				firstNonEmptyIdx = i
			}
			lastNonEmptyIdx = i
		}
	}

	hasExisting := firstNonEmptyIdx != -1
	if mode == dto.SystemPromptModeFallback && hasExisting {
		return
	}

	overwritten := false
	if !hasExisting {
		if len(sysIndices) > 0 {
			request.Messages[sysIndices[0]].SetStringContent(rendered)
			if mode == dto.SystemPromptModeReplace && len(sysIndices) > 1 {
				removeSet := make(map[int]struct{}, len(sysIndices)-1)
				for _, idx := range sysIndices[1:] {
					removeSet[idx] = struct{}{}
				}
				filtered := make([]dto.Message, 0, len(request.Messages)-len(removeSet))
				for idx, msg := range request.Messages {
					if _, drop := removeSet[idx]; !drop {
						filtered = append(filtered, msg)
					}
				}
				request.Messages = filtered
			}
		} else {
			systemMessage := dto.Message{
				Role:    systemRole,
				Content: rendered,
			}
			request.Messages = append([]dto.Message{systemMessage}, request.Messages...)
		}
	} else {
		overwritten = true
		switch mode {
		case dto.SystemPromptModeReplace:
			targetIdx := sysIndices[0]
			request.Messages[targetIdx].SetStringContent(rendered)
			if len(sysIndices) > 1 {
				removeSet := make(map[int]struct{}, len(sysIndices)-1)
				for _, idx := range sysIndices[1:] {
					removeSet[idx] = struct{}{}
				}
				filtered := make([]dto.Message, 0, len(request.Messages)-len(removeSet))
				for idx, msg := range request.Messages {
					if _, drop := removeSet[idx]; !drop {
						filtered = append(filtered, msg)
					}
				}
				request.Messages = filtered
			}
		case dto.SystemPromptModePrepend, dto.SystemPromptModeAppend:
			targetIdx := firstNonEmptyIdx
			if mode == dto.SystemPromptModeAppend {
				targetIdx = lastNonEmptyIdx
			}
			if request.Messages[targetIdx].IsStringContent() {
				existing := request.Messages[targetIdx].StringContent()
				if mode == dto.SystemPromptModePrepend {
					request.Messages[targetIdx].SetStringContent(rendered + "\n" + existing)
				} else {
					request.Messages[targetIdx].SetStringContent(existing + "\n" + rendered)
				}
			} else {
				contents := request.Messages[targetIdx].ParseContent()
				newPart := dto.MediaContent{
					Type: dto.ContentTypeText,
					Text: rendered,
				}
				if mode == dto.SystemPromptModePrepend {
					contents = append([]dto.MediaContent{newPart}, contents...)
				} else {
					contents = append(contents, newPart)
				}
				request.Messages[targetIdx].Content = contents
			}
		}
	}

	if c != nil {
		recordPromptInjectSource(c, PromptInjectSourceChannel)
		if overwritten {
			common.SetContextKey(c, constant.ContextKeySystemPromptOverride, true)
		}
	}
}

// ApplyChannelSystemPromptResponses applies channel-level system prompt rules on OpenAI Responses requests.
func ApplyChannelSystemPromptResponses(c *gin.Context, info *relaycommon.RelayInfo, request *dto.OpenAIResponsesRequest) {
	if info == nil || request == nil || strings.TrimSpace(info.ChannelSetting.SystemPrompt) == "" {
		return
	}
	rendered := RenderPromptTemplate(info.ChannelSetting.SystemPrompt, buildPromptTemplateVars(c, info, request.Model))
	if strings.TrimSpace(rendered) == "" {
		return
	}
	mode := info.ChannelSetting.EffectiveSystemPromptMode()

	rawInst := bytes.TrimSpace(request.Instructions)
	hasExisting := false
	existing := ""
	isString := false
	if len(rawInst) > 0 && string(rawInst) != "null" {
		if err := common.Unmarshal(rawInst, &existing); err == nil {
			isString = true
			hasExisting = strings.TrimSpace(existing) != ""
		} else {
			hasExisting = true
		}
	}

	if mode == dto.SystemPromptModeFallback && hasExisting {
		return
	}

	finalPrompt := rendered
	overwritten := hasExisting
	if hasExisting {
		switch mode {
		case dto.SystemPromptModePrepend:
			if isString {
				finalPrompt = rendered + "\n" + existing
			}
		case dto.SystemPromptModeAppend:
			if isString {
				finalPrompt = existing + "\n" + rendered
			}
		case dto.SystemPromptModeReplace:
			finalPrompt = rendered
		}
	}

	encoded, err := common.Marshal(finalPrompt)
	if err != nil {
		return
	}
	request.Instructions = encoded

	if c != nil {
		recordPromptInjectSource(c, PromptInjectSourceChannel)
		if overwritten {
			common.SetContextKey(c, constant.ContextKeySystemPromptOverride, true)
		}
	}
}

func claudeBlocksHaveContent(blocks []dto.ClaudeMediaMessage) bool {
	for _, b := range blocks {
		if b.Type == "" || b.Type == dto.ContentTypeText {
			if strings.TrimSpace(b.GetText()) != "" {
				return true
			}
		} else {
			return true
		}
	}
	return false
}

// ApplyChannelSystemPromptClaude applies channel-level system prompt rules on Claude Messages requests.
func ApplyChannelSystemPromptClaude(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ClaudeRequest) {
	if info == nil || request == nil || strings.TrimSpace(info.ChannelSetting.SystemPrompt) == "" {
		return
	}
	rendered := RenderPromptTemplate(info.ChannelSetting.SystemPrompt, buildPromptTemplateVars(c, info, request.Model))
	if strings.TrimSpace(rendered) == "" {
		return
	}
	mode := info.ChannelSetting.EffectiveSystemPromptMode()

	hasExisting := false
	isString := request.IsStringSystem()
	var systemBlocks []dto.ClaudeMediaMessage
	if request.System != nil {
		if isString {
			hasExisting = strings.TrimSpace(request.GetStringSystem()) != ""
		} else {
			systemBlocks = request.ParseSystem()
			hasExisting = claudeBlocksHaveContent(systemBlocks)
		}
	}

	if mode == dto.SystemPromptModeFallback && hasExisting {
		return
	}

	overwritten := hasExisting
	if !hasExisting || mode == dto.SystemPromptModeReplace {
		request.SetStringSystem(rendered)
	} else if isString {
		existing := request.GetStringSystem()
		switch mode {
		case dto.SystemPromptModePrepend:
			request.SetStringSystem(rendered + "\n" + existing)
		case dto.SystemPromptModeAppend:
			request.SetStringSystem(existing + "\n" + rendered)
		}
	} else {
		newSystem := dto.ClaudeMediaMessage{Type: dto.ContentTypeText}
		newSystem.SetText(rendered)
		switch mode {
		case dto.SystemPromptModePrepend:
			request.System = append([]dto.ClaudeMediaMessage{newSystem}, systemBlocks...)
		case dto.SystemPromptModeAppend:
			request.System = append(systemBlocks, newSystem)
		}
	}

	if c != nil {
		recordPromptInjectSource(c, PromptInjectSourceChannel)
		if overwritten {
			common.SetContextKey(c, constant.ContextKeySystemPromptOverride, true)
		}
	}
}

func geminiContentHasParts(inst *dto.GeminiChatContent) (hasExisting bool, firstTextIdx int, lastTextIdx int) {
	firstTextIdx = -1
	lastTextIdx = -1
	if inst == nil || len(inst.Parts) == 0 {
		return false, -1, -1
	}
	for i, part := range inst.Parts {
		if strings.TrimSpace(part.Text) != "" {
			if firstTextIdx == -1 {
				firstTextIdx = i
			}
			lastTextIdx = i
			hasExisting = true
		} else if part.InlineData != nil || part.FileData != nil || part.FunctionCall != nil || part.FunctionResponse != nil {
			hasExisting = true
		}
	}
	return hasExisting, firstTextIdx, lastTextIdx
}

// ApplyChannelSystemPromptGemini applies channel-level system prompt rules on Gemini chat requests.
func ApplyChannelSystemPromptGemini(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeminiChatRequest) {
	if info == nil || request == nil || strings.TrimSpace(info.ChannelSetting.SystemPrompt) == "" {
		return
	}
	rendered := RenderPromptTemplate(info.ChannelSetting.SystemPrompt, buildPromptTemplateVars(c, info, ""))
	if strings.TrimSpace(rendered) == "" {
		return
	}
	mode := info.ChannelSetting.EffectiveSystemPromptMode()

	hasExisting, firstTextIdx, lastTextIdx := geminiContentHasParts(request.SystemInstructions)
	if mode == dto.SystemPromptModeFallback && hasExisting {
		return
	}

	overwritten := hasExisting
	if !hasExisting || mode == dto.SystemPromptModeReplace {
		if request.SystemInstructions == nil {
			request.SystemInstructions = &dto.GeminiChatContent{}
		}
		request.SystemInstructions.Parts = []dto.GeminiPart{{Text: rendered}}
	} else {
		switch mode {
		case dto.SystemPromptModePrepend:
			if firstTextIdx >= 0 {
				request.SystemInstructions.Parts[firstTextIdx].Text = rendered + "\n" + request.SystemInstructions.Parts[firstTextIdx].Text
			} else {
				request.SystemInstructions.Parts = append([]dto.GeminiPart{{Text: rendered}}, request.SystemInstructions.Parts...)
			}
		case dto.SystemPromptModeAppend:
			if lastTextIdx >= 0 {
				request.SystemInstructions.Parts[lastTextIdx].Text = request.SystemInstructions.Parts[lastTextIdx].Text + "\n" + rendered
			} else {
				request.SystemInstructions.Parts = append(request.SystemInstructions.Parts, dto.GeminiPart{Text: rendered})
			}
		}
	}

	if c != nil {
		recordPromptInjectSource(c, PromptInjectSourceChannel)
		if overwritten {
			common.SetContextKey(c, constant.ContextKeySystemPromptOverride, true)
		}
	}
}
