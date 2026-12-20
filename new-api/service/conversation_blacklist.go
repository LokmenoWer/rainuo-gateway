package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	conversationBlacklistVersionRedisKey = "conversation_blacklist:version"
	conversationBlacklistFallbackTTL     = 5 * time.Second
	conversationBlacklistRedisTimeout    = 300 * time.Millisecond
	maxBlacklistBodyInspectBytes         = 4 << 20
)

var explicitSessionHeaderKeys = []string{
	"session_id",
	"session-id",
	"conversation_id",
	"x-session-id",
	"x-conversation-id",
	"x-opencode-session",
	"x-session-affinity",
	"x-grok-conv-id",
}

// ConversationBlacklistHit records the matched rule and match track on a Gin context.
type ConversationBlacklistHit struct {
	Entry     *model.ConversationBlacklist
	MatchedBy string // "session" or "fingerprint"
	SessionID string
}

// ConversationBlacklistCheckInput carries the request metadata needed to evaluate
// Track A (explicit session IDs) and Track B (canonical transcript prefix hashes).
type ConversationBlacklistCheckInput struct {
	UserId      int
	TokenId     int
	RelayFormat string
	Headers     http.Header
	Body        []byte
}

type blacklistFingerprintMetadata struct {
	FullHash           string   `json:"full_hash,omitempty"`
	FullLen            int      `json:"full_len,omitempty"`
	UserHash           string   `json:"user_hash,omitempty"`
	UserLen            int      `json:"user_len,omitempty"`
	ExtraSessionHashes []string `json:"extra_session_hashes,omitempty"`
}

type canonicalTranscriptTurn struct {
	Role    string
	Content string
}

type compiledBlacklistRule struct {
	entry     *model.ConversationBlacklist
	scopeRank int
}

type scopedSessionKey struct {
	scopeKey string
	hash     string
}

type scopedFingerprintKey struct {
	scopeKey  string
	hash      string
	prefixLen int
}

type conversationBlacklistIndex struct {
	builtAt      time.Time
	redisVersion string
	localVersion uint64
	empty        bool
	sessionRules map[scopedSessionKey][]*compiledBlacklistRule
	fullRules    map[scopedFingerprintKey][]*compiledBlacklistRule
	userRules    map[scopedFingerprintKey][]*compiledBlacklistRule
	fullLens     []int
	userLens     []int
}

var (
	blacklistIndexPtr atomic.Pointer[conversationBlacklistIndex]
	blacklistLocalVer atomic.Uint64
	blacklistReloadMu sync.Mutex
	blacklistHitWG    sync.WaitGroup
)

func init() {
	model.RegisterConversationBlacklistChangeHook(InvalidateConversationBlacklistCache)
}

// InvalidateConversationBlacklistCache marks the in-memory compiled index stale
// and increments the Redis sync version if Redis is enabled.
func InvalidateConversationBlacklistCache() {
	blacklistLocalVer.Add(1)
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), conversationBlacklistRedisTimeout)
		_, _ = common.RDB.Incr(ctx, conversationBlacklistVersionRedisKey).Result()
		cancel()
	}
}

// ResetConversationBlacklistCacheForTest clears the compiled index pointer in tests.
func ResetConversationBlacklistCacheForTest() {
	blacklistIndexPtr.Store(nil)
	blacklistLocalVer.Add(1)
}

// FlushConversationBlacklistHits waits for any in-flight async hit updates to finish.
func FlushConversationBlacklistHits() {
	blacklistHitWG.Wait()
}

// RequestFilterRejection records details of a request-filter plugin rejection or stop
// so the relay layer can emit a protocol-faithful Cyber Abuse response and auto-blacklist.
type RequestFilterRejection struct {
	InstanceID    string
	PluginName    string
	RuleID        string
	Stage         string
	CustomMessage string
}

// SetRequestFilterRejection stores a request-filter rejection on the Gin context.
func SetRequestFilterRejection(c *gin.Context, rej *RequestFilterRejection) {
	if c == nil || rej == nil {
		return
	}
	common.SetContextKey(c, constant.ContextKeyRequestFilterRejection, rej)
}

// GetRequestFilterRejection returns the request-filter rejection recorded on c, if any.
func GetRequestFilterRejection(c *gin.Context) *RequestFilterRejection {
	if c == nil {
		return nil
	}
	rej, ok := common.GetContextKeyType[*RequestFilterRejection](c, constant.ContextKeyRequestFilterRejection)
	if ok && rej != nil {
		return rej
	}
	return nil
}

// IsConversationBlacklistHit reports whether the request already matched a local blacklist rule.
func IsConversationBlacklistHit(c *gin.Context) bool {
	if c == nil {
		return false
	}
	v, exists := c.Get(string(constant.ContextKeyConversationBlacklistHit))
	if !exists || v == nil {
		return false
	}
	switch typed := v.(type) {
	case bool:
		return typed
	case *ConversationBlacklistHit:
		return typed != nil
	default:
		return true
	}
}

// GetConversationBlacklistHit extracts the typed blacklist hit from the Gin context if present.
func GetConversationBlacklistHit(c *gin.Context) *ConversationBlacklistHit {
	if c == nil {
		return nil
	}
	hit, ok := common.GetContextKeyType[*ConversationBlacklistHit](c, constant.ContextKeyConversationBlacklistHit)
	if ok && hit != nil {
		return hit
	}
	return nil
}

func currentBlacklistRedisVersion() (string, bool) {
	if !common.RedisEnabled || common.RDB == nil {
		return "", false
	}
	ctx, cancel := context.WithTimeout(context.Background(), conversationBlacklistRedisTimeout)
	defer cancel()
	val, err := common.RDB.Get(ctx, conversationBlacklistVersionRedisKey).Result()
	if err != nil {
		return "", false
	}
	return val, true
}

func getCompiledConversationBlacklistIndex() *conversationBlacklistIndex {
	idx := blacklistIndexPtr.Load()
	localVer := blacklistLocalVer.Load()
	redisVer, hasRedisVer := currentBlacklistRedisVersion()

	if idx != nil && idx.localVersion == localVer && time.Since(idx.builtAt) < conversationBlacklistFallbackTTL {
		if !hasRedisVer || redisVer == idx.redisVersion {
			return idx
		}
	}

	blacklistReloadMu.Lock()
	defer blacklistReloadMu.Unlock()

	idx = blacklistIndexPtr.Load()
	localVer = blacklistLocalVer.Load()
	redisVer, hasRedisVer = currentBlacklistRedisVersion()
	if idx != nil && idx.localVersion == localVer && time.Since(idx.builtAt) < conversationBlacklistFallbackTTL {
		if !hasRedisVer || redisVer == idx.redisVersion {
			return idx
		}
	}

	built := compileConversationBlacklistIndex(localVer, redisVer)
	blacklistIndexPtr.Store(built)
	return built
}

func scopePriorityRank(scope string) int {
	switch scope {
	case model.ConversationBlacklistScopeToken:
		return 3
	case model.ConversationBlacklistScopeUser:
		return 2
	case model.ConversationBlacklistScopeGlobal:
		return 1
	default:
		return 0
	}
}

func compileConversationBlacklistIndex(localVer uint64, redisVer string) *conversationBlacklistIndex {
	now := common.GetTimestamp()
	entries, err := model.GetActiveConversationBlacklists(now)
	if err != nil {
		common.SysError(common.LogText("failed to load active conversation blacklists: %s", err.Error()))
		if existing := blacklistIndexPtr.Load(); existing != nil {
			return existing
		}
		return &conversationBlacklistIndex{
			builtAt:      time.Now(),
			redisVersion: redisVer,
			localVersion: localVer,
			empty:        true,
		}
	}

	idx := &conversationBlacklistIndex{
		builtAt:      time.Now(),
		redisVersion: redisVer,
		localVersion: localVer,
		empty:        len(entries) == 0,
		sessionRules: make(map[scopedSessionKey][]*compiledBlacklistRule),
		fullRules:    make(map[scopedFingerprintKey][]*compiledBlacklistRule),
		userRules:    make(map[scopedFingerprintKey][]*compiledBlacklistRule),
	}
	if len(entries) == 0 {
		return idx
	}

	fullLenSet := make(map[int]struct{})
	userLenSet := make(map[int]struct{})

	for _, entry := range entries {
		if entry == nil || entry.ScopeKey == "" {
			continue
		}
		rule := &compiledBlacklistRule{
			entry:     entry,
			scopeRank: scopePriorityRank(entry.Scope),
		}

		// Track A: primary session hash + any extra session hashes (e.g. resp_...).
		seenHashes := make([]string, 0, 2)
		if entry.SessionKeyHash != "" {
			seenHashes = append(seenHashes, entry.SessionKeyHash)
		}
		var meta blacklistFingerprintMetadata
		if strings.TrimSpace(entry.TranscriptFingerprints) != "" {
			_ = common.UnmarshalJsonStr(entry.TranscriptFingerprints, &meta)
		}
		for _, extraHash := range meta.ExtraSessionHashes {
			if extraHash != "" && !slices.Contains(seenHashes, extraHash) {
				seenHashes = append(seenHashes, extraHash)
			}
		}
		for _, h := range seenHashes {
			k := scopedSessionKey{scopeKey: entry.ScopeKey, hash: h}
			idx.sessionRules[k] = append(idx.sessionRules[k], rule)
		}

		// Track B: full non-system prefix & user-only prefix hashes.
		addedFull := false
		if meta.FullHash != "" && meta.FullLen > 0 {
			k := scopedFingerprintKey{scopeKey: entry.ScopeKey, hash: meta.FullHash, prefixLen: meta.FullLen}
			idx.fullRules[k] = append(idx.fullRules[k], rule)
			fullLenSet[meta.FullLen] = struct{}{}
			addedFull = true
		}
		if !addedFull && entry.TranscriptFingerprint != "" && entry.TranscriptPrefixLen > 0 {
			k := scopedFingerprintKey{scopeKey: entry.ScopeKey, hash: entry.TranscriptFingerprint, prefixLen: entry.TranscriptPrefixLen}
			idx.fullRules[k] = append(idx.fullRules[k], rule)
			fullLenSet[entry.TranscriptPrefixLen] = struct{}{}
		}
		if meta.UserHash != "" && meta.UserLen > 0 {
			k := scopedFingerprintKey{scopeKey: entry.ScopeKey, hash: meta.UserHash, prefixLen: meta.UserLen}
			idx.userRules[k] = append(idx.userRules[k], rule)
			userLenSet[meta.UserLen] = struct{}{}
		}
	}

	if len(fullLenSet) > 0 {
		idx.fullLens = make([]int, 0, len(fullLenSet))
		for l := range fullLenSet {
			idx.fullLens = append(idx.fullLens, l)
		}
		slices.Sort(idx.fullLens)
	}
	if len(userLenSet) > 0 {
		idx.userLens = make([]int, 0, len(userLenSet))
		for l := range userLenSet {
			idx.userLens = append(idx.userLens, l)
		}
		slices.Sort(idx.userLens)
	}
	if len(idx.sessionRules) == 0 && len(idx.fullRules) == 0 && len(idx.userRules) == 0 {
		idx.empty = true
	}
	return idx
}

func extractAnthropicMetadataSessionID(userID string) string {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return ""
	}
	if strings.HasPrefix(uid, "{") {
		if sid := strings.TrimSpace(gjson.Get(uid, "session_id").String()); sid != "" {
			return sid
		}
		if cid := strings.TrimSpace(gjson.Get(uid, "conversation_id").String()); cid != "" {
			return cid
		}
	}
	if _, after, ok := strings.Cut(uid, "_session_"); ok {
		after = strings.TrimSpace(after)
		if after != "" {
			return after
		}
	}
	if after, ok := strings.CutPrefix(uid, "session_"); ok {
		after = strings.TrimSpace(after)
		if after != "" {
			return after
		}
	}
	if after, ok := strings.CutPrefix(uid, "session:"); ok {
		after = strings.TrimSpace(after)
		if after != "" {
			return after
		}
	}
	return ""
}

// ExtractConversationSessionIDsFromRequest extracts explicit session/conversation
// identifiers from HTTP headers and request JSON body in priority order.
func ExtractConversationSessionIDsFromRequest(headers http.Header, body []byte) (primary string, all []string) {
	addCandidate := func(val string) {
		trimmed := strings.TrimSpace(val)
		if trimmed == "" || slices.Contains(all, trimmed) {
			return
		}
		if primary == "" {
			primary = trimmed
		}
		all = append(all, trimmed)
	}

	if headers != nil {
		for _, key := range explicitSessionHeaderKeys {
			addCandidate(headers.Get(key))
		}
	}

	trimmedBody := strings.TrimSpace(string(body))
	if len(trimmedBody) > 0 && strings.HasPrefix(trimmedBody, "{") && gjson.ValidBytes(body) {
		parsed := gjson.ParseBytes(body)
		if conv := parsed.Get("conversation"); conv.Exists() {
			if conv.Type == gjson.String {
				addCandidate(conv.String())
			} else if convID := conv.Get("id"); convID.Exists() && convID.Type == gjson.String {
				addCandidate(convID.String())
			}
		}
		for _, path := range []string{
			"session_id",
			"conversation_id",
			"previous_response_id",
			"prompt_cache_key",
		} {
			if field := parsed.Get(path); field.Exists() && field.Type == gjson.String {
				addCandidate(field.String())
			}
		}
		if metaUID := parsed.Get("metadata.user_id"); metaUID.Exists() && metaUID.Type == gjson.String {
			addCandidate(extractAnthropicMetadataSessionID(metaUID.String()))
		}
	}

	return primary, all
}

// ExtractResponseIDsFromPayload extracts OpenAI Responses IDs (resp_...) from
// JSON objects or SSE/WebSocket response lines.
func ExtractResponseIDsFromPayload(respBody []byte) []string {
	if len(respBody) == 0 {
		return nil
	}
	var ids []string
	addRespID := func(candidate string) {
		trimmed := strings.TrimSpace(candidate)
		if !strings.HasPrefix(trimmed, "resp_") {
			return
		}
		if !slices.Contains(ids, trimmed) {
			ids = append(ids, trimmed)
		}
	}
	inspectJSON := func(raw []byte) {
		if !gjson.ValidBytes(raw) {
			return
		}
		parsed := gjson.ParseBytes(raw)
		if rID := parsed.Get("response.id"); rID.Exists() && rID.Type == gjson.String {
			addRespID(rID.String())
		}
		if id := parsed.Get("id"); id.Exists() && id.Type == gjson.String {
			addRespID(id.String())
		}
	}

	trimmed := strings.TrimSpace(string(respBody))
	if strings.HasPrefix(trimmed, "{") && !strings.Contains(trimmed, "\n") {
		inspectJSON([]byte(trimmed))
		return ids
	}

	for rawLine := range strings.SplitSeq(trimmed, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if after, ok := strings.CutPrefix(line, "data:"); ok {
			line = strings.TrimSpace(after)
		}
		if !strings.HasPrefix(line, "{") {
			continue
		}
		inspectJSON([]byte(line))
	}
	return ids
}

func normalizeCanonicalText(s string) string {
	replaced := strings.ReplaceAll(s, "\r\n", "\n")
	return strings.TrimSpace(replaced)
}

func normalizeCanonicalRole(role string) string {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "", "user":
		return "user"
	case "assistant", "model":
		return "assistant"
	case "system":
		return "system"
	case "developer":
		return "developer"
	case "tool":
		return "tool"
	case "function":
		return "function"
	default:
		return strings.ToLower(strings.TrimSpace(role))
	}
}

func isSystemOrDeveloperRole(role string) bool {
	return role == "system" || role == "developer"
}

func canonicalizeJSONResult(res gjson.Result) string {
	if !res.Exists() {
		return ""
	}
	switch res.Type {
	case gjson.String:
		return res.String()
	default:
		var v any
		if err := common.UnmarshalJsonStr(res.Raw, &v); err == nil {
			if encoded, mErr := common.Marshal(v); mErr == nil {
				return string(encoded)
			}
		}
		return strings.TrimSpace(res.Raw)
	}
}

func extractCanonicalMediaMarker(prefix string, obj gjson.Result) string {
	if url := strings.TrimSpace(obj.Get("url").String()); url != "" {
		if strings.HasPrefix(url, "data:") {
			sum := sha256.Sum256([]byte(url))
			return fmt.Sprintf("[%s:data:%s]", prefix, hex.EncodeToString(sum[:])[:16])
		}
		return fmt.Sprintf("[%s:%s]", prefix, url)
	}
	if uri := strings.TrimSpace(obj.Get("fileUri").String()); uri != "" {
		return fmt.Sprintf("[%s:%s]", prefix, uri)
	}
	if uri := strings.TrimSpace(obj.Get("file_uri").String()); uri != "" {
		return fmt.Sprintf("[%s:%s]", prefix, uri)
	}
	if data := obj.Get("data").String(); data != "" {
		sum := sha256.Sum256([]byte(data))
		return fmt.Sprintf("[%s:sha256:%s]", prefix, hex.EncodeToString(sum[:])[:16])
	}
	if src := obj.Get("source"); src.Exists() {
		if srcURL := strings.TrimSpace(src.Get("url").String()); srcURL != "" {
			return fmt.Sprintf("[%s:%s]", prefix, srcURL)
		}
		if srcData := src.Get("data").String(); srcData != "" {
			sum := sha256.Sum256([]byte(srcData))
			return fmt.Sprintf("[%s:sha256:%s]", prefix, hex.EncodeToString(sum[:])[:16])
		}
	}
	return fmt.Sprintf("[%s]", prefix)
}

func extractCanonicalPartsContent(content gjson.Result) string {
	if !content.Exists() {
		return ""
	}
	if content.Type == gjson.String {
		return normalizeCanonicalText(content.String())
	}
	if !content.IsArray() {
		return ""
	}
	var segments []string
	content.ForEach(func(_, item gjson.Result) bool {
		if item.Type == gjson.String {
			if t := normalizeCanonicalText(item.String()); t != "" {
				segments = append(segments, t)
			}
			return true
		}
		if !item.IsObject() {
			return true
		}
		// Skip Gemini thinking parts or Anthropic thinking/redacted_thinking blocks.
		if item.Get("thought").Bool() {
			return true
		}
		partType := strings.ToLower(strings.TrimSpace(item.Get("type").String()))
		switch partType {
		case "thinking", "redacted_thinking":
			return true
		case "text", "input_text", "output_text":
			if t := normalizeCanonicalText(item.Get("text").String()); t != "" {
				segments = append(segments, t)
			}
		case "image_url", "input_image":
			if img := item.Get("image_url"); img.Exists() {
				if img.Type == gjson.String {
					segments = append(segments, "[image:"+strings.TrimSpace(img.String())+"]")
				} else {
					segments = append(segments, extractCanonicalMediaMarker("image", img))
				}
			} else {
				segments = append(segments, extractCanonicalMediaMarker("image", item))
			}
		case "image":
			segments = append(segments, extractCanonicalMediaMarker("image", item))
		case "input_audio":
			segments = append(segments, extractCanonicalMediaMarker("audio", item.Get("input_audio")))
		case "file", "input_file", "document":
			segments = append(segments, extractCanonicalMediaMarker("file", item))
		case "tool_use":
			name := strings.TrimSpace(item.Get("name").String())
			input := canonicalizeJSONResult(item.Get("input"))
			segments = append(segments, "tool_call:"+name+"("+input+")")
		case "tool_result":
			out := extractCanonicalPartsContent(item.Get("content"))
			if out == "" {
				out = normalizeCanonicalText(item.Get("output").String())
			}
			segments = append(segments, "tool_output:"+out)
		default:
			// Gemini parts often omit "type" and have text/inlineData/fileData/functionCall/functionResponse.
			if t := normalizeCanonicalText(item.Get("text").String()); t != "" {
				segments = append(segments, t)
				return true
			}
			if inline := item.Get("inlineData"); inline.Exists() {
				segments = append(segments, extractCanonicalMediaMarker("media", inline))
				return true
			}
			if inline := item.Get("inline_data"); inline.Exists() {
				segments = append(segments, extractCanonicalMediaMarker("media", inline))
				return true
			}
			if fileData := item.Get("fileData"); fileData.Exists() {
				segments = append(segments, extractCanonicalMediaMarker("file", fileData))
				return true
			}
			if fileData := item.Get("file_data"); fileData.Exists() {
				segments = append(segments, extractCanonicalMediaMarker("file", fileData))
				return true
			}
			if fc := item.Get("functionCall"); fc.Exists() {
				segments = append(segments, "tool_call:"+strings.TrimSpace(fc.Get("name").String())+"("+canonicalizeJSONResult(fc.Get("args"))+")")
				return true
			}
			if fc := item.Get("function_call"); fc.Exists() {
				segments = append(segments, "tool_call:"+strings.TrimSpace(fc.Get("name").String())+"("+canonicalizeJSONResult(fc.Get("args"))+")")
				return true
			}
			if fr := item.Get("functionResponse"); fr.Exists() {
				segments = append(segments, "tool_output:"+strings.TrimSpace(fr.Get("name").String())+":"+canonicalizeJSONResult(fr.Get("response")))
				return true
			}
			if fr := item.Get("function_response"); fr.Exists() {
				segments = append(segments, "tool_output:"+strings.TrimSpace(fr.Get("name").String())+":"+canonicalizeJSONResult(fr.Get("response")))
				return true
			}
		}
		return true
	})
	return strings.Join(segments, "\n")
}

func extractCanonicalTurnsFromMessages(messages gjson.Result) []canonicalTranscriptTurn {
	if !messages.IsArray() {
		return nil
	}
	var turns []canonicalTranscriptTurn
	leading := true
	messages.ForEach(func(_, msg gjson.Result) bool {
		if !msg.IsObject() {
			return true
		}
		role := normalizeCanonicalRole(msg.Get("role").String())
		if leading && isSystemOrDeveloperRole(role) {
			return true
		}
		leading = false

		var parts []string
		if text := extractCanonicalPartsContent(msg.Get("content")); text != "" {
			parts = append(parts, text)
		}
		if toolCalls := msg.Get("tool_calls"); toolCalls.Exists() && toolCalls.IsArray() {
			toolCalls.ForEach(func(_, tc gjson.Result) bool {
				fn := tc.Get("function")
				name := strings.TrimSpace(fn.Get("name").String())
				if name == "" {
					name = strings.TrimSpace(tc.Get("name").String())
				}
				args := canonicalizeJSONResult(fn.Get("arguments"))
				if args == "" {
					args = canonicalizeJSONResult(tc.Get("arguments"))
				}
				parts = append(parts, "tool_call:"+name+"("+args+")")
				return true
			})
		}
		if fc := msg.Get("function_call"); fc.Exists() && fc.IsObject() {
			name := strings.TrimSpace(fc.Get("name").String())
			args := canonicalizeJSONResult(fc.Get("arguments"))
			parts = append(parts, "tool_call:"+name+"("+args+")")
		}
		joined := strings.Join(parts, "\n")
		if joined == "" {
			return true
		}
		turns = append(turns, canonicalTranscriptTurn{
			Role:    role,
			Content: joined,
		})
		return true
	})
	return turns
}

func extractCanonicalTurnsFromResponsesInput(input gjson.Result) []canonicalTranscriptTurn {
	if !input.Exists() {
		return nil
	}
	if input.Type == gjson.String {
		if t := normalizeCanonicalText(input.String()); t != "" {
			return []canonicalTranscriptTurn{{Role: "user", Content: t}}
		}
		return nil
	}
	if !input.IsArray() {
		return nil
	}
	var turns []canonicalTranscriptTurn
	leading := true
	input.ForEach(func(_, item gjson.Result) bool {
		if item.Type == gjson.String {
			if t := normalizeCanonicalText(item.String()); t != "" {
				leading = false
				turns = append(turns, canonicalTranscriptTurn{Role: "user", Content: t})
			}
			return true
		}
		if !item.IsObject() {
			return true
		}
		itemType := strings.ToLower(strings.TrimSpace(item.Get("type").String()))
		switch itemType {
		case "reasoning", "item_reference":
			return true
		case "function_call":
			leading = false
			name := strings.TrimSpace(item.Get("name").String())
			args := canonicalizeJSONResult(item.Get("arguments"))
			turns = append(turns, canonicalTranscriptTurn{
				Role:    "assistant",
				Content: "tool_call:" + name + "(" + args + ")",
			})
			return true
		case "function_call_output":
			leading = false
			out := extractCanonicalPartsContent(item.Get("output"))
			if out == "" {
				out = normalizeCanonicalText(item.Get("output").String())
			}
			if out != "" {
				turns = append(turns, canonicalTranscriptTurn{
					Role:    "tool",
					Content: "tool_output:" + out,
				})
			}
			return true
		case "input_text", "text":
			if t := normalizeCanonicalText(item.Get("text").String()); t != "" {
				leading = false
				turns = append(turns, canonicalTranscriptTurn{Role: "user", Content: t})
			}
			return true
		}

		role := normalizeCanonicalRole(item.Get("role").String())
		if leading && isSystemOrDeveloperRole(role) {
			return true
		}
		leading = false
		content := extractCanonicalPartsContent(item.Get("content"))
		if content == "" {
			content = normalizeCanonicalText(item.Get("text").String())
		}
		if content == "" {
			return true
		}
		turns = append(turns, canonicalTranscriptTurn{
			Role:    role,
			Content: content,
		})
		return true
	})
	return turns
}

func extractCanonicalTurnsFromGeminiContents(contents gjson.Result) []canonicalTranscriptTurn {
	if !contents.IsArray() {
		return nil
	}
	var turns []canonicalTranscriptTurn
	leading := true
	contents.ForEach(func(_, content gjson.Result) bool {
		if !content.IsObject() {
			return true
		}
		role := normalizeCanonicalRole(content.Get("role").String())
		if leading && isSystemOrDeveloperRole(role) {
			return true
		}
		leading = false
		text := extractCanonicalPartsContent(content.Get("parts"))
		if text == "" {
			return true
		}
		turns = append(turns, canonicalTranscriptTurn{
			Role:    role,
			Content: text,
		})
		return true
	})
	return turns
}

// extractCanonicalTranscriptTurns parses OpenAI Chat, OpenAI Responses, Anthropic,
// or Gemini request JSON into normalized non-system conversation turns.
func extractCanonicalTranscriptTurns(relayFormat string, body []byte) []canonicalTranscriptTurn {
	trimmed := strings.TrimSpace(string(body))
	if trimmed == "" || !strings.HasPrefix(trimmed, "{") || !gjson.ValidBytes(body) {
		return nil
	}
	parsed := gjson.ParseBytes(body)

	switch types.RelayFormat(strings.TrimSpace(relayFormat)) {
	case types.RelayFormatGemini:
		if turns := extractCanonicalTurnsFromGeminiContents(parsed.Get("contents")); len(turns) > 0 {
			return turns
		}
	case types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction:
		if turns := extractCanonicalTurnsFromResponsesInput(parsed.Get("input")); len(turns) > 0 {
			return turns
		}
	case types.RelayFormatClaude, types.RelayFormatOpenAI:
		if turns := extractCanonicalTurnsFromMessages(parsed.Get("messages")); len(turns) > 0 {
			return turns
		}
	}

	// Fallback auto-detection when relayFormat is unspecified or mismatched.
	if msgs := parsed.Get("messages"); msgs.Exists() {
		if turns := extractCanonicalTurnsFromMessages(msgs); len(turns) > 0 {
			return turns
		}
	}
	if input := parsed.Get("input"); input.Exists() {
		if turns := extractCanonicalTurnsFromResponsesInput(input); len(turns) > 0 {
			return turns
		}
	}
	if contents := parsed.Get("contents"); contents.Exists() {
		if turns := extractCanonicalTurnsFromGeminiContents(contents); len(turns) > 0 {
			return turns
		}
	}
	return nil
}

func hashCanonicalTurnPrefixes(turns []canonicalTranscriptTurn, lengths []int) map[int]string {
	if len(turns) == 0 || len(lengths) == 0 {
		return nil
	}
	maxLen := 0
	targetSet := make(map[int]struct{}, len(lengths))
	for _, l := range lengths {
		if l > 0 && l <= len(turns) {
			targetSet[l] = struct{}{}
			if l > maxLen {
				maxLen = l
			}
		}
	}
	if maxLen == 0 {
		return nil
	}

	result := make(map[int]string, len(targetSet))
	h := sha256.New()
	for i := range maxLen {
		turn := turns[i]
		_, _ = fmt.Fprintf(h, "%d:%s\x00%d:%s\x1f", len(turn.Role), turn.Role, len(turn.Content), turn.Content)
		prefixLen := i + 1
		if _, ok := targetSet[prefixLen]; ok {
			result[prefixLen] = hex.EncodeToString(h.Sum(nil))
		}
	}
	return result
}

func filterUserTurns(turns []canonicalTranscriptTurn) []canonicalTranscriptTurn {
	var userTurns []canonicalTranscriptTurn
	for _, t := range turns {
		if t.Role == "user" {
			userTurns = append(userTurns, t)
		}
	}
	return userTurns
}

func computeConversationFingerprints(turns []canonicalTranscriptTurn) blacklistFingerprintMetadata {
	var meta blacklistFingerprintMetadata
	if len(turns) > 0 {
		hashes := hashCanonicalTurnPrefixes(turns, []int{len(turns)})
		meta.FullHash = hashes[len(turns)]
		meta.FullLen = len(turns)
	}
	userTurns := filterUserTurns(turns)
	if len(userTurns) > 0 {
		hashes := hashCanonicalTurnPrefixes(userTurns, []int{len(userTurns)})
		meta.UserHash = hashes[len(userTurns)]
		meta.UserLen = len(userTurns)
	}
	return meta
}

func computeSampleTextFingerprints(sampleText string) blacklistFingerprintMetadata {
	normalized := normalizeCanonicalText(sampleText)
	if normalized == "" {
		return blacklistFingerprintMetadata{}
	}
	return computeConversationFingerprints([]canonicalTranscriptTurn{{
		Role:    "user",
		Content: normalized,
	}})
}

func buildPreviewTextFromTurns(turns []canonicalTranscriptTurn, fallback string) string {
	for i := len(turns) - 1; i >= 0; i-- {
		if turns[i].Role == "user" && turns[i].Content != "" {
			return truncatePreviewRunes(turns[i].Content, 240)
		}
	}
	for _, t := range turns {
		if t.Content != "" {
			return truncatePreviewRunes(t.Content, 240)
		}
	}
	return truncatePreviewRunes(strings.TrimSpace(fallback), 240)
}

func truncatePreviewRunes(s string, maxRunes int) string {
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

func candidateScopeKeys(userId int, tokenId int) []string {
	keys := make([]string, 0, 3)
	if tokenId > 0 {
		keys = append(keys, fmt.Sprintf("token:%d", tokenId))
	}
	if userId > 0 {
		keys = append(keys, fmt.Sprintf("user:%d", userId))
	}
	keys = append(keys, model.ConversationBlacklistScopeGlobal)
	return keys
}

func pickActiveRule(rules []*compiledBlacklistRule, now int64) *compiledBlacklistRule {
	for _, r := range rules {
		if r == nil || r.entry == nil {
			continue
		}
		if r.entry.Status != model.ConversationBlacklistStatusActive {
			continue
		}
		if r.entry.ExpiresAt > 0 && r.entry.ExpiresAt <= now {
			continue
		}
		return r
	}
	return nil
}

func recordBlacklistHitAsync(entryID int, hitAt int64) {
	db := model.DB
	if db == nil || entryID <= 0 {
		return
	}
	blacklistHitWG.Go(func() {
		defer func() {
			_ = recover()
		}()
		_ = model.IncrementConversationBlacklistHitWithDB(db, entryID, hitAt)
	})
}

// CheckConversationBlacklist evaluates Track A (explicit session IDs) and Track B
// (canonical transcript prefix fingerprints) against the atomic in-memory index.
// Returns nil when disabled, index is empty, or no active rule matches.
func CheckConversationBlacklist(c *gin.Context, input ConversationBlacklistCheckInput) *ConversationBlacklistHit {
	cfg := operation_setting.SnapshotConversationBlacklistSetting()
	if !cfg.Enabled {
		return nil
	}

	primarySessionID, allSessionIDs := ExtractConversationSessionIDsFromRequest(input.Headers, input.Body)
	if c != nil && primarySessionID != "" {
		common.SetContextKey(c, constant.ContextKeyConversationSessionId, primarySessionID)
	}

	idx := getCompiledConversationBlacklistIndex()
	if idx == nil || idx.empty {
		return nil
	}

	now := common.GetTimestamp()
	scopeKeys := candidateScopeKeys(input.UserId, input.TokenId)

	// Track A: explicit session ID lookup.
	if len(allSessionIDs) > 0 && len(idx.sessionRules) > 0 {
		for _, scopeKey := range scopeKeys {
			for _, sid := range allSessionIDs {
				hash := model.HashConversationSessionID(sid)
				if hash == "" {
					continue
				}
				if matched := pickActiveRule(idx.sessionRules[scopedSessionKey{scopeKey: scopeKey, hash: hash}], now); matched != nil {
					hit := &ConversationBlacklistHit{
						Entry:     matched.entry,
						MatchedBy: "session",
						SessionID: sid,
					}
					if c != nil {
						common.SetContextKey(c, constant.ContextKeyConversationBlacklistHit, hit)
					}
					recordBlacklistHitAsync(matched.entry.Id, now)
					return hit
				}
			}
		}
	}

	// Track B: canonical transcript prefix fingerprint lookup.
	if len(idx.fullLens) > 0 || len(idx.userLens) > 0 {
		turns := extractCanonicalTranscriptTurns(input.RelayFormat, input.Body)
		if len(turns) > 0 {
			fullHashes := hashCanonicalTurnPrefixes(turns, idx.fullLens)
			if len(fullHashes) > 0 {
				for _, scopeKey := range scopeKeys {
					for _, prefixLen := range idx.fullLens {
						h := fullHashes[prefixLen]
						if h == "" {
							continue
						}
						if matched := pickActiveRule(idx.fullRules[scopedFingerprintKey{scopeKey: scopeKey, hash: h, prefixLen: prefixLen}], now); matched != nil {
							hit := &ConversationBlacklistHit{
								Entry:     matched.entry,
								MatchedBy: "fingerprint",
								SessionID: primarySessionID,
							}
							if c != nil {
								common.SetContextKey(c, constant.ContextKeyConversationBlacklistHit, hit)
							}
							recordBlacklistHitAsync(matched.entry.Id, now)
							return hit
						}
					}
				}
			}

			if len(idx.userLens) > 0 {
				userTurns := filterUserTurns(turns)
				userHashes := hashCanonicalTurnPrefixes(userTurns, idx.userLens)
				if len(userHashes) > 0 {
					for _, scopeKey := range scopeKeys {
						for _, prefixLen := range idx.userLens {
							h := userHashes[prefixLen]
							if h == "" {
								continue
							}
							if matched := pickActiveRule(idx.userRules[scopedFingerprintKey{scopeKey: scopeKey, hash: h, prefixLen: prefixLen}], now); matched != nil {
								hit := &ConversationBlacklistHit{
									Entry:     matched.entry,
									MatchedBy: "fingerprint",
									SessionID: primarySessionID,
								}
								if c != nil {
									common.SetContextKey(c, constant.ContextKeyConversationBlacklistHit, hit)
								}
								recordBlacklistHitAsync(matched.entry.Id, now)
								return hit
							}
						}
					}
				}
			}
		}
	}

	return nil
}

// ReadInspectableRequestBody reads up to maxBlacklistBodyInspectBytes from the
// request's cached BodyStorage without consuming or displacing it for downstream readers.
func ReadInspectableRequestBody(c *gin.Context) []byte {
	if c == nil || !canReadContextBodyStorage(c) {
		return nil
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil || storage == nil {
		return nil
	}
	if storage.Size() > 0 && storage.Size() <= maxBlacklistBodyInspectBytes {
		data, bErr := storage.Bytes()
		if bErr == nil {
			return data
		}
	}
	reader, rErr := storage.NewReader()
	if rErr != nil {
		return nil
	}
	defer reader.Close()
	data, _ := io.ReadAll(io.LimitReader(reader, maxBlacklistBodyInspectBytes))
	return data
}

// CheckConversationBlacklistForContext inspects headers and request body from Gin context.
func CheckConversationBlacklistForContext(c *gin.Context, relayFormat types.RelayFormat) *ConversationBlacklistHit {
	if c == nil {
		return nil
	}
	var headers http.Header
	if c.Request != nil {
		headers = c.Request.Header
	}
	body := ReadInspectableRequestBody(c)
	return CheckConversationBlacklist(c, ConversationBlacklistCheckInput{
		UserId:      c.GetInt("id"),
		TokenId:     c.GetInt("token_id"),
		RelayFormat: string(relayFormat),
		Headers:     headers,
		Body:        body,
	})
}

// CheckConversationBlacklistFromBytes inspects headers from Gin context and an explicit body slice.
func CheckConversationBlacklistFromBytes(c *gin.Context, relayFormat types.RelayFormat, body []byte) *ConversationBlacklistHit {
	if c == nil {
		return nil
	}
	var headers http.Header
	if c.Request != nil {
		headers = c.Request.Header
	}
	return CheckConversationBlacklist(c, ConversationBlacklistCheckInput{
		UserId:      c.GetInt("id"),
		TokenId:     c.GetInt("token_id"),
		RelayFormat: string(relayFormat),
		Headers:     headers,
		Body:        body,
	})
}

// CreateBlacklistInput encapsulates parameters for creating or deduplicating a blacklist entry.
type CreateBlacklistInput struct {
	Scope                 string
	UserId                int
	Username              string
	TokenId               int
	TokenName             string
	SessionId             string
	ExtraSessionIds       []string
	SampleText            string
	RequestBody           []byte
	ResponseBody          []byte
	FallbackTurns         []canonicalTranscriptTurn
	FallbackPreview       string
	RelayFormat           string
	ModelName             string
	Source                string
	SourceContextRecordId int
	SourceRequestId       string
	Reason                string
	CustomMessage         string
	TTLSeconds            *int
	CreatedBy             string
}

func buildCreateBlacklistEntry(input CreateBlacklistInput) (*model.ConversationBlacklist, []string, error) {
	scope := strings.ToLower(strings.TrimSpace(input.Scope))
	if scope == "" {
		switch {
		case input.TokenId > 0:
			scope = model.ConversationBlacklistScopeToken
		case input.UserId > 0:
			scope = model.ConversationBlacklistScopeUser
		default:
			scope = model.ConversationBlacklistScopeGlobal
		}
	}
	scopeKey, err := model.BuildConversationBlacklistScopeKey(scope, input.UserId, input.TokenId)
	if err != nil {
		return nil, nil, err
	}

	if len(input.CustomMessage) > operation_setting.MaxConversationBlacklistMessageBytes {
		return nil, nil, common.NewMessage("The conversation blacklist message cannot exceed 2048 bytes")
	}

	// Collect Track A session IDs.
	var allSessionIDs []string
	addSID := func(s string) {
		trimmed := strings.TrimSpace(s)
		if trimmed != "" && !slices.Contains(allSessionIDs, trimmed) {
			allSessionIDs = append(allSessionIDs, trimmed)
		}
	}
	addSID(input.SessionId)
	_, bodySessionIDs := ExtractConversationSessionIDsFromRequest(nil, input.RequestBody)
	for _, sid := range bodySessionIDs {
		addSID(sid)
	}
	for _, sid := range input.ExtraSessionIds {
		addSID(sid)
	}
	for _, respID := range ExtractResponseIDsFromPayload(input.ResponseBody) {
		addSID(respID)
	}

	primarySessionID := ""
	primarySessionHash := ""
	var allSessionHashes []string
	var extraSessionHashes []string
	for i, sid := range allSessionIDs {
		h := model.HashConversationSessionID(sid)
		if h == "" {
			continue
		}
		if i == 0 {
			primarySessionID = sid
			primarySessionHash = h
		} else {
			extraSessionHashes = append(extraSessionHashes, h)
		}
		allSessionHashes = append(allSessionHashes, h)
	}

	// Collect Track B fingerprints.
	var fpMeta blacklistFingerprintMetadata
	turns := extractCanonicalTranscriptTurns(input.RelayFormat, input.RequestBody)
	if len(turns) > 0 {
		fpMeta = computeConversationFingerprints(turns)
	} else if strings.TrimSpace(input.SampleText) != "" {
		fpMeta = computeSampleTextFingerprints(input.SampleText)
	} else if len(input.FallbackTurns) > 0 {
		fpMeta = computeConversationFingerprints(input.FallbackTurns)
	} else if strings.TrimSpace(input.FallbackPreview) != "" {
		fpMeta = computeSampleTextFingerprints(input.FallbackPreview)
	}
	fpMeta.ExtraSessionHashes = extraSessionHashes

	primaryFP := fpMeta.FullHash
	primaryPrefixLen := fpMeta.FullLen
	if primaryFP == "" {
		primaryFP = fpMeta.UserHash
		primaryPrefixLen = fpMeta.UserLen
	}

	if primarySessionHash == "" && primaryFP == "" {
		return nil, nil, common.NewMessage("At least one valid session_id or conversation transcript/sample_text is required")
	}

	fpJSON := ""
	if fpMeta.FullHash != "" || fpMeta.UserHash != "" || len(fpMeta.ExtraSessionHashes) > 0 {
		if encoded, mErr := common.Marshal(fpMeta); mErr == nil {
			fpJSON = string(encoded)
		}
	}

	settings := operation_setting.SnapshotConversationBlacklistSetting()
	effectiveTTL := settings.DefaultTTLSeconds
	if input.Source == model.ConversationBlacklistSourceAutoUpstreamCyber ||
		input.Source == model.ConversationBlacklistSourceAutoViolation ||
		input.Source == model.ConversationBlacklistSourceAutoRequestFilter {
		effectiveTTL = settings.AutoBlockTTLSeconds
	}
	if input.TTLSeconds != nil {
		if *input.TTLSeconds < 0 || *input.TTLSeconds > operation_setting.MaxConversationBlacklistTTLSeconds {
			return nil, nil, common.NewMessage("The conversation blacklist TTL must be between 0 and 31536000 seconds")
		}
		effectiveTTL = *input.TTLSeconds
	}

	now := common.GetTimestamp()
	var expiresAt int64
	if effectiveTTL > 0 {
		expiresAt = now + int64(effectiveTTL)
	}

	preview := buildPreviewTextFromTurns(turns, input.SampleText)
	if preview == "" {
		preview = buildPreviewTextFromTurns(input.FallbackTurns, input.FallbackPreview)
	}
	if preview == "" {
		preview = truncatePreviewRunes(primarySessionID, 240)
	}

	modelName := strings.TrimSpace(input.ModelName)
	if modelName == "" && len(input.RequestBody) > 0 && gjson.ValidBytes(input.RequestBody) {
		modelName = strings.TrimSpace(gjson.GetBytes(input.RequestBody, "model").String())
	}

	entry := &model.ConversationBlacklist{
		Scope:                  scope,
		ScopeKey:               scopeKey,
		UserId:                 input.UserId,
		Username:               strings.TrimSpace(input.Username),
		TokenId:                input.TokenId,
		TokenName:              strings.TrimSpace(input.TokenName),
		SessionId:              primarySessionID,
		SessionKeyHash:         primarySessionHash,
		TranscriptFingerprint:  primaryFP,
		TranscriptPrefixLen:    primaryPrefixLen,
		TranscriptFingerprints: fpJSON,
		RelayFormat:            strings.TrimSpace(input.RelayFormat),
		ModelName:              modelName,
		Source:                 input.Source,
		SourceContextRecordId:  input.SourceContextRecordId,
		SourceRequestId:        strings.TrimSpace(input.SourceRequestId),
		PreviewText:            preview,
		Reason:                 strings.TrimSpace(input.Reason),
		CustomMessage:          strings.TrimSpace(input.CustomMessage),
		Status:                 model.ConversationBlacklistStatusActive,
		ExpiresAt:              expiresAt,
		CreatedBy:              strings.TrimSpace(input.CreatedBy),
		CreatedAt:              now,
		UpdatedAt:              now,
	}
	return entry, allSessionHashes, nil
}

// CreateOrDeduplicateConversationBlacklist creates a blacklist rule or returns
// an active duplicate entry in the same scope if one already matches.
func CreateOrDeduplicateConversationBlacklist(input CreateBlacklistInput, deduplicate bool) (*model.ConversationBlacklist, bool, error) {
	candidate, allSessionHashes, err := buildCreateBlacklistEntry(input)
	if err != nil {
		return nil, false, err
	}
	if deduplicate {
		existing, findErr := model.FindActiveDuplicateConversationBlacklist(
			candidate.ScopeKey,
			allSessionHashes,
			candidate.TranscriptFingerprint,
			common.GetTimestamp(),
		)
		if findErr != nil {
			return nil, false, findErr
		}
		if existing != nil {
			// Enrich existing rule if a newly observed session ID or fingerprint was missing.
			updated := false
			if existing.SessionKeyHash == "" && candidate.SessionKeyHash != "" {
				existing.SessionId = candidate.SessionId
				existing.SessionKeyHash = candidate.SessionKeyHash
				updated = true
			}
			if existing.TranscriptFingerprint == "" && candidate.TranscriptFingerprint != "" {
				existing.TranscriptFingerprint = candidate.TranscriptFingerprint
				existing.TranscriptPrefixLen = candidate.TranscriptPrefixLen
				existing.TranscriptFingerprints = candidate.TranscriptFingerprints
				updated = true
			}
			if updated {
				_ = model.UpdateConversationBlacklist(existing)
			}
			return existing, true, nil
		}
	}
	if err := model.CreateConversationBlacklist(candidate); err != nil {
		return nil, false, err
	}
	return candidate, false, nil
}

// AutoBlacklistConversationFromRequest creates a deduplicated blacklist entry
// from an active relay request/response when upstream cyber abuse is detected.
func AutoBlacklistConversationFromRequest(
	c *gin.Context,
	relayFormat string,
	modelName string,
	requestBody []byte,
	responseBody []byte,
	reason string,
) (*model.ConversationBlacklist, bool, error) {
	if c == nil {
		return nil, false, nil
	}
	userID := c.GetInt("id")
	username := c.GetString("username")
	tokenID := c.GetInt("token_id")
	tokenName := c.GetString("token_name")
	if modelName == "" {
		modelName = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	var headers http.Header
	if c.Request != nil {
		headers = c.Request.Header
	}
	primarySID, allSIDs := ExtractConversationSessionIDsFromRequest(headers, requestBody)

	scope := model.ConversationBlacklistScopeUser
	if userID <= 0 {
		if tokenID > 0 {
			scope = model.ConversationBlacklistScopeToken
		} else {
			scope = model.ConversationBlacklistScopeGlobal
		}
	}

	return CreateOrDeduplicateConversationBlacklist(CreateBlacklistInput{
		Scope:           scope,
		UserId:          userID,
		Username:        username,
		TokenId:         tokenID,
		TokenName:       tokenName,
		SessionId:       primarySID,
		ExtraSessionIds: allSIDs,
		RequestBody:     requestBody,
		ResponseBody:    responseBody,
		RelayFormat:     relayFormat,
		ModelName:       modelName,
		Source:          model.ConversationBlacklistSourceAutoUpstreamCyber,
		SourceRequestId: c.GetString(common.RequestIdKey),
		Reason:          reason,
		CreatedBy:       "system:auto_upstream_cyber",
	}, true)
}

// AutoBlacklistConversationFromRequestFilter creates a deduplicated blacklist entry
// when a request-filter plugin instance rejects a request or stops a reply.
func AutoBlacklistConversationFromRequestFilter(
	c *gin.Context,
	relayFormat string,
	modelName string,
	reqBody []byte,
	rej *RequestFilterRejection,
) (*model.ConversationBlacklist, bool, error) {
	if c == nil {
		return nil, false, nil
	}
	if !operation_setting.SnapshotConversationBlacklistSetting().AutoBlockOnRequestFilter {
		return nil, false, nil
	}
	userID := c.GetInt("id")
	username := c.GetString("username")
	tokenID := c.GetInt("token_id")
	tokenName := c.GetString("token_name")
	if modelName == "" {
		modelName = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	var headers http.Header
	if c.Request != nil {
		headers = c.Request.Header
	}
	primarySID, allSIDs := ExtractConversationSessionIDsFromRequest(headers, reqBody)

	scope := model.ConversationBlacklistScopeGlobal
	if userID > 0 {
		scope = model.ConversationBlacklistScopeUser
	}

	var ruleOrStage, customMessage string
	if rej != nil {
		customMessage = rej.CustomMessage
		if trimmed := strings.TrimSpace(rej.RuleID); trimmed != "" {
			ruleOrStage = trimmed
		} else if trimmed := strings.TrimSpace(rej.Stage); trimmed != "" {
			ruleOrStage = trimmed
		}
	}
	if ruleOrStage == "" {
		ruleOrStage = "rule"
	}

	return CreateOrDeduplicateConversationBlacklist(CreateBlacklistInput{
		Scope:           scope,
		UserId:          userID,
		Username:        username,
		TokenId:         tokenID,
		TokenName:       tokenName,
		SessionId:       primarySID,
		ExtraSessionIds: allSIDs,
		RequestBody:     reqBody,
		RelayFormat:     relayFormat,
		ModelName:       modelName,
		Source:          model.ConversationBlacklistSourceAutoRequestFilter,
		SourceRequestId: c.GetString(common.RequestIdKey),
		Reason:          fmt.Sprintf("Auto-blocked on request-filter (%s)", ruleOrStage),
		CustomMessage:   customMessage,
		CreatedBy:       "system:auto_request_filter",
	}, true)
}

// BlacklistConversationFromContextRecord creates or deduplicates a blacklist entry
// from a decrypted raw ContextRecord.
func BlacklistConversationFromContextRecord(
	record *model.ContextRecord,
	scope string,
	ttlSeconds *int,
	reason string,
	customMessage string,
	source string,
	createdBy string,
) (*model.ConversationBlacklist, bool, error) {
	if record == nil {
		return nil, false, common.NewMessage("Raw context record not found")
	}
	if strings.TrimSpace(scope) == "" {
		if record.UserId > 0 {
			scope = model.ConversationBlacklistScopeUser
		} else if record.TokenId > 0 {
			scope = model.ConversationBlacklistScopeToken
		} else {
			scope = model.ConversationBlacklistScopeGlobal
		}
	}
	if source == "" {
		source = model.ConversationBlacklistSourceContextRecord
	}

	var fallbackTurns []canonicalTranscriptTurn
	if strings.TrimSpace(record.ConversationJSON) != "" {
		var conv ContextConversation
		if err := common.UnmarshalJsonStr(record.ConversationJSON, &conv); err == nil {
			for _, t := range conv.Turns {
				role := normalizeCanonicalRole(t.Role)
				if isSystemOrDeveloperRole(role) {
					continue
				}
				text := normalizeCanonicalText(t.Text)
				if text != "" {
					fallbackTurns = append(fallbackTurns, canonicalTranscriptTurn{Role: role, Content: text})
				}
			}
		}
	}

	return CreateOrDeduplicateConversationBlacklist(CreateBlacklistInput{
		Scope:                 scope,
		UserId:                record.UserId,
		Username:              record.Username,
		TokenId:               record.TokenId,
		TokenName:             record.TokenName,
		SessionId:             record.SessionId,
		RequestBody:           []byte(record.Request),
		ResponseBody:          []byte(record.Response),
		FallbackTurns:         fallbackTurns,
		FallbackPreview:       record.PreviewText,
		RelayFormat:           record.RelayFormat,
		ModelName:             record.ModelName,
		Source:                source,
		SourceContextRecordId: record.Id,
		SourceRequestId:       record.RequestId,
		Reason:                reason,
		CustomMessage:         customMessage,
		TTLSeconds:            ttlSeconds,
		CreatedBy:             createdBy,
	}, true)
}
