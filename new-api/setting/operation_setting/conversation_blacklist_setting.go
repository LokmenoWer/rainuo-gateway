package operation_setting

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/config"
)

// Option keys for the conversation blacklist policy, stored in the options table.
const (
	ConversationBlacklistEnabledOptionKey                  = "conversation_blacklist_setting.enabled"
	ConversationBlacklistDefaultTTLSecondsOptionKey        = "conversation_blacklist_setting.default_ttl_seconds"
	ConversationBlacklistAutoBlockOnUpstreamCyberOptionKey = "conversation_blacklist_setting.auto_block_on_upstream_cyber"
	ConversationBlacklistAutoBlockOnRequestFilterOptionKey = "conversation_blacklist_setting.auto_block_on_request_filter"
	ConversationBlacklistAutoBlockTTLSecondsOptionKey      = "conversation_blacklist_setting.auto_block_ttl_seconds"
	ConversationBlacklistAutoBlockOnContextViolationKey    = "conversation_blacklist_setting.auto_block_on_context_violation"
	ConversationBlacklistOpenAIMessageOptionKey            = "conversation_blacklist_setting.openai_message"
	ConversationBlacklistClaudeMessageOptionKey            = "conversation_blacklist_setting.claude_message"
	ConversationBlacklistGeminiMessageOptionKey            = "conversation_blacklist_setting.gemini_message"
)

const (
	DefaultConversationBlacklistAutoBlockTTLSeconds = 86400
	MaxConversationBlacklistTTLSeconds              = 31536000
	MaxConversationBlacklistMessageBytes            = 2048
)

const (
	DefaultOpenAIConversationBlacklistMessage = "This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. To get authorized for security work, join the Trusted Access for Cyber program: https://chatgpt.com/cyber."
	DefaultClaudeConversationBlacklistMessage = "This request triggered restrictions on violative cyber content and was blocked under Anthropic's Usage Policy (https://www.anthropic.com/legal/aup). Start a new session to continue."
	DefaultGeminiConversationBlacklistMessage = "Request blocked: this conversation was flagged for potential cybersecurity risk under our safety policies. Please start a new conversation or rephrase your request."
)

// ConversationBlacklistSetting controls session/fingerprint conversation blacklisting
// and the protocol-faithful cyber abuse rejection messages returned to clients.
type ConversationBlacklistSetting struct {
	Enabled                     bool   `json:"enabled"`
	DefaultTTLSeconds           int    `json:"default_ttl_seconds"`
	AutoBlockOnUpstreamCyber    bool   `json:"auto_block_on_upstream_cyber"`
	AutoBlockOnRequestFilter    bool   `json:"auto_block_on_request_filter"`
	AutoBlockTTLSeconds         int    `json:"auto_block_ttl_seconds"`
	AutoBlockOnContextViolation bool   `json:"auto_block_on_context_violation"`
	OpenAIMessage               string `json:"openai_message"`
	ClaudeMessage               string `json:"claude_message"`
	GeminiMessage               string `json:"gemini_message"`
}

var conversationBlacklistSetting = ConversationBlacklistSetting{
	Enabled:                     false,
	DefaultTTLSeconds:           0,
	AutoBlockOnUpstreamCyber:    false,
	AutoBlockOnRequestFilter:    false,
	AutoBlockTTLSeconds:         DefaultConversationBlacklistAutoBlockTTLSeconds,
	AutoBlockOnContextViolation: false,
}

func init() {
	config.GlobalConfig.Register("conversation_blacklist_setting", &conversationBlacklistSetting)
}

func GetConversationBlacklistSetting() *ConversationBlacklistSetting {
	return &conversationBlacklistSetting
}

// SnapshotConversationBlacklistSetting returns a race-free value copy of the
// current conversation blacklist settings under OptionMapRWMutex.
func SnapshotConversationBlacklistSetting() ConversationBlacklistSetting {
	common.OptionMapRWMutex.RLock()
	snapshot := conversationBlacklistSetting
	common.OptionMapRWMutex.RUnlock()
	snapshot.DefaultTTLSeconds = ClampConversationBlacklistTTLSeconds(snapshot.DefaultTTLSeconds, 0)
	snapshot.AutoBlockTTLSeconds = ClampConversationBlacklistTTLSeconds(snapshot.AutoBlockTTLSeconds, DefaultConversationBlacklistAutoBlockTTLSeconds)
	return snapshot
}

// ClampConversationBlacklistTTLSeconds bounds a TTL in seconds to [0, MaxConversationBlacklistTTLSeconds].
func ClampConversationBlacklistTTLSeconds(ttl int, fallback int) int {
	if ttl < 0 {
		return fallback
	}
	if ttl > MaxConversationBlacklistTTLSeconds {
		return MaxConversationBlacklistTTLSeconds
	}
	return ttl
}

// ResolveConversationBlacklistMessage returns the custom override if non-empty,
// otherwise the configured protocol message, or finally the built-in default.
func ResolveConversationBlacklistMessage(relayFormat string, customMessage string) string {
	if trimmed := strings.TrimSpace(customMessage); trimmed != "" {
		return trimmed
	}
	snapshot := SnapshotConversationBlacklistSetting()
	return snapshot.MessageForFormat(relayFormat)
}

// MessageForFormat returns the configured protocol message or the built-in default.
func (s ConversationBlacklistSetting) MessageForFormat(relayFormat string) string {
	switch types.RelayFormat(strings.TrimSpace(relayFormat)) {
	case types.RelayFormatClaude:
		if msg := strings.TrimSpace(s.ClaudeMessage); msg != "" {
			return msg
		}
		return DefaultClaudeConversationBlacklistMessage
	case types.RelayFormatGemini:
		if msg := strings.TrimSpace(s.GeminiMessage); msg != "" {
			return msg
		}
		return DefaultGeminiConversationBlacklistMessage
	default:
		if msg := strings.TrimSpace(s.OpenAIMessage); msg != "" {
			return msg
		}
		return DefaultOpenAIConversationBlacklistMessage
	}
}

// ValidateConversationBlacklistSetting validates option updates for conversation_blacklist_setting.*.
// Unrelated option keys return nil.
func ValidateConversationBlacklistSetting(key string, value string) error {
	switch key {
	case ConversationBlacklistEnabledOptionKey,
		ConversationBlacklistAutoBlockOnUpstreamCyberOptionKey,
		ConversationBlacklistAutoBlockOnRequestFilterOptionKey,
		ConversationBlacklistAutoBlockOnContextViolationKey:
		trimmed := strings.TrimSpace(value)
		if trimmed != "true" && trimmed != "false" {
			return common.NewMessage("The conversation blacklist switch accepts true or false")
		}
	case ConversationBlacklistDefaultTTLSecondsOptionKey,
		ConversationBlacklistAutoBlockTTLSecondsOptionKey:
		ttl, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || ttl < 0 || ttl > MaxConversationBlacklistTTLSeconds {
			return common.NewMessage("The conversation blacklist TTL must be between 0 and 31536000 seconds")
		}
	case ConversationBlacklistOpenAIMessageOptionKey,
		ConversationBlacklistClaudeMessageOptionKey,
		ConversationBlacklistGeminiMessageOptionKey:
		if len(value) > MaxConversationBlacklistMessageBytes {
			return common.NewMessage("The conversation blacklist message cannot exceed 2048 bytes")
		}
	}
	return nil
}
