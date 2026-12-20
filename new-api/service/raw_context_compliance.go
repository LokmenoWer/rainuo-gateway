package service

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// ContextToolDetail captures structured details of a tool call or tool result.
type ContextToolDetail struct {
	ID        string `json:"id,omitempty"`
	Name      string `json:"name,omitempty"`
	Arguments string `json:"arguments,omitempty"`
	Output    string `json:"output,omitempty"`
	IsError   bool   `json:"is_error,omitempty"`
}

// ContextTurn is one normalized turn in a captured conversation.
type ContextTurn struct {
	Role        string              `json:"role"`
	Text        string              `json:"text,omitempty"`
	Reasoning   string              `json:"reasoning,omitempty"`
	ToolCalls   []string            `json:"tool_calls,omitempty"`
	ToolDetails []ContextToolDetail `json:"tool_details,omitempty"`
	ToolCallID  string              `json:"tool_call_id,omitempty"`
	ToolName    string              `json:"tool_name,omitempty"`
	IsError     bool                `json:"is_error,omitempty"`
	MediaCount  int                 `json:"media_count,omitempty"`
}

// ContextConversation is the structured conversation summary extracted from a
// relay request and response.
type ContextConversation struct {
	System       string              `json:"system,omitempty"`
	Turns        []ContextTurn       `json:"turns,omitempty"`
	Reply        string              `json:"reply,omitempty"`
	Reasoning    string              `json:"reasoning,omitempty"`
	ToolCalls    []string            `json:"tool_calls,omitempty"`
	ToolDetails  []ContextToolDetail `json:"tool_details,omitempty"`
	ErrorMessage string              `json:"error_message,omitempty"`
}

// ContextRiskHit describes one compliance or policy signal detected on a record.
type ContextRiskHit struct {
	Source   string `json:"source"`
	Severity string `json:"severity"`
	Rule     string `json:"rule"`
	Detail   string `json:"detail,omitempty"`
}

func contextRiskRank(level string) int {
	switch level {
	case model.ContextRiskLow:
		return 1
	case model.ContextRiskMedium:
		return 2
	case model.ContextRiskHigh:
		return 3
	case model.ContextRiskBlocked:
		return 4
	default:
		return 0
	}
}

func maxContextRiskLevel(a, b string) string {
	if contextRiskRank(b) > contextRiskRank(a) {
		return b
	}
	if a == "" {
		return model.ContextRiskClean
	}
	return a
}

func extractResponseErrorCodes(respBody string) (codes []string, errorMsgs []string) {
	trimmed := strings.TrimSpace(respBody)
	if trimmed == "" {
		return nil, nil
	}
	collectFromObj := func(obj map[string]any) {
		if obj == nil {
			return
		}
		if code, ok := obj["code"].(string); ok && strings.TrimSpace(code) != "" {
			codes = appendUniqueString(codes, code)
		}
		if errObj, ok := obj["error"].(map[string]any); ok {
			if code, ok := errObj["code"].(string); ok && strings.TrimSpace(code) != "" {
				codes = appendUniqueString(codes, code)
			}
			if errType, ok := errObj["type"].(string); ok && strings.TrimSpace(errType) != "" {
				codes = appendUniqueString(codes, errType)
			}
			if msg, ok := errObj["message"].(string); ok && strings.TrimSpace(msg) != "" {
				errorMsgs = append(errorMsgs, msg)
			}
		}
		if respObj, ok := obj["response"].(map[string]any); ok {
			if errObj, ok := respObj["error"].(map[string]any); ok {
				if code, ok := errObj["code"].(string); ok && strings.TrimSpace(code) != "" {
					codes = appendUniqueString(codes, code)
				}
				if msg, ok := errObj["message"].(string); ok && strings.TrimSpace(msg) != "" {
					errorMsgs = append(errorMsgs, msg)
				}
			}
		}
	}

	if strings.HasPrefix(trimmed, "{") && !strings.Contains(trimmed, "\n") {
		var obj map[string]any
		if err := common.UnmarshalJsonStr(trimmed, &obj); err == nil {
			collectFromObj(obj)
		}
		return codes, errorMsgs
	}

	for rawLine := range strings.SplitSeq(trimmed, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if after, ok := strings.CutPrefix(line, "data:"); ok {
			line = strings.TrimSpace(after)
		}
		if !strings.HasPrefix(line, "{") {
			continue
		}
		var obj map[string]any
		if err := common.UnmarshalJsonStr(line, &obj); err == nil {
			collectFromObj(obj)
		}
	}
	return codes, errorMsgs
}

func detectSecretLeakKinds(texts ...string) []string {
	var kinds []string
	for _, text := range texts {
		if text == "" {
			continue
		}
		if secretOpenAIPattern.MatchString(text) {
			kinds = appendUniqueString(kinds, "api_key")
		}
		if secretAWSPattern.MatchString(text) {
			kinds = appendUniqueString(kinds, "aws_access_key")
		}
		if secretPEMPattern.MatchString(text) {
			kinds = appendUniqueString(kinds, "private_key_pem")
		}
	}
	return kinds
}

type complianceEvaluation struct {
	RiskLevel    string
	RiskTags     string
	RiskSummary  string
	ReviewStatus string
}

func evaluateRawContextCompliance(
	reqBody string,
	respBody string,
	plainText string,
	status int,
	pluginRecords []relaycommon.RequestPluginRecord,
	setting *operation_setting.ContextSetting,
) complianceEvaluation {
	return evaluateRawContextComplianceWithBlacklist(reqBody, respBody, plainText, status, pluginRecords, setting, false, nil)
}

func evaluateRawContextComplianceWithBlacklist(
	reqBody string,
	respBody string,
	plainText string,
	status int,
	pluginRecords []relaycommon.RequestPluginRecord,
	setting *operation_setting.ContextSetting,
	isBlacklisted bool,
	blacklistHit *ConversationBlacklistHit,
) complianceEvaluation {
	eval := complianceEvaluation{
		RiskLevel:    model.ContextRiskClean,
		ReviewStatus: model.ContextReviewNone,
	}

	var hits []ContextRiskHit
	var tags []string
	addHit := func(source, severity, rule, detail string) {
		eval.RiskLevel = maxContextRiskLevel(eval.RiskLevel, severity)
		tags = appendUniqueString(tags, rule)
		hits = append(hits, ContextRiskHit{
			Source:   source,
			Severity: severity,
			Rule:     rule,
			Detail:   detail,
		})
	}

	// 1. Request plugin signals.
	for _, entry := range pluginRecords {
		pluginKey := strings.TrimSpace(entry.Plugin)
		if pluginKey == "" {
			pluginKey = "unknown"
		}
		if entry.Rejected != nil {
			addHit("plugin", model.ContextRiskBlocked, "plugin:"+pluginKey+":rejected", entry.Rejected.Code)
		}
		for _, finding := range entry.Findings {
			cat := strings.TrimSpace(finding.Category)
			if cat == "" {
				cat = "finding"
			}
			addHit("plugin", model.ContextRiskHigh, "plugin:"+pluginKey+":"+cat, fmt.Sprintf("count=%d", finding.Count))
		}
		if entry.Masked > 0 {
			addHit("plugin", model.ContextRiskLow, "plugin:"+pluginKey+":masked", fmt.Sprintf("masked=%d", entry.Masked))
		}
	}

	// 1.5 Conversation blacklist enforcement signal.
	if isBlacklisted {
		detail := "matched"
		if blacklistHit != nil && blacklistHit.Entry != nil {
			detail = fmt.Sprintf("rule=%d matched_by=%s", blacklistHit.Entry.Id, blacklistHit.MatchedBy)
		}
		addHit("blacklist", model.ContextRiskBlocked, "blacklist:conversation", detail)
	}

	// 2. Upstream / response policy violations.
	if !isBlacklisted {
		if cyberDetected, cyberDetail := DetectUpstreamCyberAbuse([]byte(respBody), ""); cyberDetected {
			addHit("upstream", model.ContextRiskBlocked, "upstream:cyber_policy", cyberDetail)
		}
	}
	errCodes, errMsgs := extractResponseErrorCodes(respBody)
	upstreamSeverity := ""
	upstreamDetail := ""
	if status == http.StatusForbidden {
		upstreamSeverity = model.ContextRiskBlocked
		upstreamDetail = "status=403"
	}
	for _, code := range errCodes {
		lowerCode := strings.ToLower(code)
		switch {
		case strings.Contains(lowerCode, "content_policy_violation"), strings.Contains(lowerCode, "moderation_blocked"):
			upstreamSeverity = maxContextRiskLevel(upstreamSeverity, model.ContextRiskBlocked)
			upstreamDetail = code
		case strings.Contains(lowerCode, "violation"):
			upstreamSeverity = maxContextRiskLevel(upstreamSeverity, model.ContextRiskHigh)
			if upstreamDetail == "" {
				upstreamDetail = code
			}
		}
	}
	if upstreamSeverity == "" && status >= http.StatusBadRequest {
		for _, msg := range errMsgs {
			lowerMsg := strings.ToLower(msg)
			if strings.Contains(lowerMsg, "content_policy_violation") || strings.Contains(lowerMsg, "moderation_blocked") {
				upstreamSeverity = model.ContextRiskBlocked
				upstreamDetail = "policy_error"
				break
			}
		}
	}
	if upstreamSeverity != "" {
		addHit("upstream", upstreamSeverity, "upstream:policy_violation", upstreamDetail)
	}

	// 3. Secret leak detection on raw unmasked text.
	if setting != nil && setting.DetectSecretLeaks {
		if kinds := detectSecretLeakKinds(reqBody, respBody, plainText); len(kinds) > 0 {
			addHit("secret_leak", model.ContextRiskMedium, "rule:secret_leak", strings.Join(kinds, ","))
		}
	}

	// 4. Compiled compliance keyword / regex rules against extracted plain text.
	if setting != nil && strings.TrimSpace(setting.ComplianceKeywords) != "" {
		targetText := plainText
		if strings.TrimSpace(targetText) == "" {
			targetText = strings.TrimSpace(reqBody + "\n" + respBody)
		}
		if targetText != "" {
			if rules, err := operation_setting.GetCompiledComplianceRules(setting.ComplianceKeywords); err == nil && len(rules) > 0 {
				lowerTarget := strings.ToLower(targetText)
				for _, rule := range rules {
					matched := false
					var ruleTag string
					if rule.IsRegex && rule.Regex != nil {
						matched = rule.Regex.MatchString(targetText)
						ruleTag = "rule:regex:" + rule.Pattern
					} else if rule.LowerKeyword != "" {
						matched = strings.Contains(lowerTarget, rule.LowerKeyword)
						ruleTag = "rule:keyword:" + rule.Keyword
					}
					if matched {
						addHit("keyword", rule.Severity, ruleTag, rule.Raw)
					}
				}
			}
		}
	}

	if len(tags) > 0 {
		eval.RiskTags = strings.Join(tags, ",")
	}
	if len(hits) > 0 {
		if encoded, err := common.Marshal(hits); err == nil {
			eval.RiskSummary = string(encoded)
		}
	}
	if contextRiskRank(eval.RiskLevel) >= contextRiskRank(model.ContextRiskMedium) {
		eval.ReviewStatus = model.ContextReviewPending
	}
	return eval
}
