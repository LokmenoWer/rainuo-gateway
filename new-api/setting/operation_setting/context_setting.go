package operation_setting

import (
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// Option keys of the raw context recorder, as stored in the options table.
const (
	ContextEnabledOptionKey            = "context_setting.enabled"
	ContextMaxItemsOptionKey           = "context_setting.max_items"
	ContextMaxBytesOptionKey           = "context_setting.max_bytes"
	ContextModeOptionKey               = "context_setting.mode"
	ContextTargetUsersOptionKey        = "context_setting.target_users"
	ContextTargetTokensOptionKey       = "context_setting.target_tokens"
	ContextRecordOnRiskOptionKey       = "context_setting.record_on_risk"
	ContextStripInlineMediaOptionKey   = "context_setting.strip_inline_media"
	ContextEncryptAtRestOptionKey      = "context_setting.encrypt_at_rest"
	ContextDetectSecretLeaksOptionKey  = "context_setting.detect_secret_leaks"
	ContextComplianceKeywordsOptionKey = "context_setting.compliance_keywords"
	ContextStorageModeOptionKey        = "context_setting.storage_mode"
	ContextS3EndpointOptionKey         = "context_setting.s3_endpoint"
	ContextS3RegionOptionKey           = "context_setting.s3_region"
	ContextS3BucketOptionKey           = "context_setting.s3_bucket"
	ContextS3KeyPrefixOptionKey        = "context_setting.s3_key_prefix"
	ContextS3AccessKeyIDOptionKey      = "context_setting.s3_access_key_id"
	ContextS3SecretAccessKeyOptionKey  = "context_setting.s3_secret_access_key"
	ContextS3ForcePathStyleOptionKey   = "context_setting.s3_force_path_style"
	ContextS3CompressionOptionKey      = "context_setting.s3_compression"
	ContextS3InlineMaxBytesOptionKey   = "context_setting.s3_inline_max_bytes"
	ContextS3FallbackToDBOptionKey     = "context_setting.s3_fallback_to_db"
	ContextS3SecretConfiguredOptionKey = "context_setting.s3_secret_access_key_configured"
	ContextLocalDirOptionKey           = "context_setting.local_dir"
	ContextS3CompactStorageOptionKey   = "context_setting.s3_compact_storage"
)

// Recording scope modes and per-entity override values.
const (
	ContextModeAll       = "all"
	ContextModeSelective = "selective"

	RecordContextInherit  = "inherit"
	RecordContextEnabled  = "enabled"
	RecordContextDisabled = "disabled"
)

// Fallbacks used when a stored value is missing or out of range.
const (
	defaultContextMaxItems          = 200
	defaultContextMaxBytes          = 8192
	maxContextTargetListLen         = 16384
	maxContextComplianceKeywordsLen = 32768
	maxComplianceRuleCacheEntries   = 64
	defaultContextStorageMode   = "db"
	defaultContextLocalDir      = "./data/context_records"
	defaultContextS3Region      = "auto"
	defaultContextS3KeyPrefix   = "contexts"
	defaultContextS3Compression = "zstd"
)

// ContextSetting controls the raw context recorder. One record keeps the exact
// request body and the exact response bytes of a single relay request, joined
// to the usage log through the shared request id.
type ContextSetting struct {
	// Enabled turns raw context recording on or off globally.
	Enabled bool `json:"enabled"`
	// MaxItems is the largest page a raw context query returns at once.
	MaxItems int `json:"max_items"`
	// MaxBytes truncates each stored payload. 0 disables truncation and records
	// the complete raw request and response payloads.
	MaxBytes int `json:"max_bytes"`
	// Mode selects whether all traffic is recorded by default ("all") or only
	// targeted API keys and users ("selective").
	Mode string `json:"mode"`
	// TargetUsers is an optional comma/newline-separated list of usernames or
	// user IDs whose raw contexts should be recorded.
	TargetUsers string `json:"target_users"`
	// TargetTokens is an optional comma/newline-separated list of API key names
	// or token IDs whose raw contexts should be recorded.
	TargetTokens string `json:"target_tokens"`
	// RecordOnRisk captures provisional snapshots in selective mode and persists
	// them whenever compliance or plugin risk signals are detected.
	RecordOnRisk bool `json:"record_on_risk"`
	// StripInlineMedia replaces oversized inline base64 media payloads with
	// compact metadata placeholders before truncation.
	StripInlineMedia bool `json:"strip_inline_media"`
	// EncryptAtRest encrypts stored request, response, and conversation JSON
	// payloads using AES-256-GCM before writing to the log database.
	EncryptAtRest bool `json:"encrypt_at_rest"`
	// DetectSecretLeaks flags raw payloads containing API keys or private keys.
	DetectSecretLeaks bool `json:"detect_secret_leaks"`
	// ComplianceKeywords defines newline/comma-separated keyword and regex rules.
	ComplianceKeywords string `json:"compliance_keywords"`
	// StorageMode selects database, local disk, or S3-compatible object storage for payloads.
	StorageMode       string `json:"storage_mode"`
	LocalDir          string `json:"local_dir"`
	S3Endpoint        string `json:"s3_endpoint"`
	S3Region          string `json:"s3_region"`
	S3Bucket          string `json:"s3_bucket"`
	S3KeyPrefix       string `json:"s3_key_prefix"`
	S3AccessKeyId     string `json:"s3_access_key_id"`
	S3SecretAccessKey string `json:"s3_secret_access_key"`
	S3ForcePathStyle  bool   `json:"s3_force_path_style"`
	S3Compression     string `json:"s3_compression"`
	S3InlineMaxBytes  int    `json:"s3_inline_max_bytes"`
	S3FallbackToDb    bool   `json:"s3_fallback_to_db"`
	S3CompactStorage  bool   `json:"s3_compact_storage"`
}

var contextSetting = ContextSetting{
	Enabled:           false,
	MaxItems:          defaultContextMaxItems,
	MaxBytes:          defaultContextMaxBytes,
	Mode:              ContextModeSelective,
	RecordOnRisk:      false,
	StripInlineMedia:  true,
	EncryptAtRest:     true,
	DetectSecretLeaks: true,
	StorageMode:       common.GetEnvOrDefaultString("CONTEXT_STORAGE_MODE", defaultContextStorageMode),
	LocalDir:          common.GetEnvOrDefaultString("CONTEXT_LOCAL_DIR", defaultContextLocalDir),
	S3Endpoint:        common.GetEnvOrDefaultString("CONTEXT_S3_ENDPOINT", ""),
	S3Region:          common.GetEnvOrDefaultString("CONTEXT_S3_REGION", defaultContextS3Region),
	S3Bucket:          common.GetEnvOrDefaultString("CONTEXT_S3_BUCKET", ""),
	S3KeyPrefix:       common.GetEnvOrDefaultString("CONTEXT_S3_KEY_PREFIX", defaultContextS3KeyPrefix),
	S3AccessKeyId:     common.GetEnvOrDefaultString("CONTEXT_S3_ACCESS_KEY_ID", ""),
	S3SecretAccessKey: common.GetEnvOrDefaultString("CONTEXT_S3_SECRET_ACCESS_KEY", ""),
	S3ForcePathStyle:  common.GetEnvOrDefaultBool("CONTEXT_S3_FORCE_PATH_STYLE", true),
	S3Compression:     common.GetEnvOrDefaultString("CONTEXT_S3_COMPRESSION", defaultContextS3Compression),
	S3InlineMaxBytes:  common.GetEnvOrDefault("CONTEXT_S3_INLINE_MAX_BYTES", 0),
	S3FallbackToDb:    common.GetEnvOrDefaultBool("CONTEXT_S3_FALLBACK_TO_DB", true),
	S3CompactStorage:  common.GetEnvOrDefaultBool("CONTEXT_S3_COMPACT_STORAGE", true),
}

func (s *ContextSetting) EffectiveStorageMode() string {
	if s == nil {
		return defaultContextStorageMode
	}
	switch strings.ToLower(strings.TrimSpace(s.StorageMode)) {
	case "s3":
		return "s3"
	case "local":
		return "local"
	default:
		return defaultContextStorageMode
	}
}

func (s *ContextSetting) EffectiveLocalDir() string {
	if s == nil || strings.TrimSpace(s.LocalDir) == "" {
		return defaultContextLocalDir
	}
	return strings.TrimSpace(s.LocalDir)
}

func (s *ContextSetting) UsesExternalStorage() bool {
	mode := s.EffectiveStorageMode()
	return mode == "s3" || mode == "local"
}

func (s *ContextSetting) EffectiveS3Region() string {
	if s == nil || strings.TrimSpace(s.S3Region) == "" {
		return defaultContextS3Region
	}
	return strings.TrimSpace(s.S3Region)
}

func (s *ContextSetting) EffectiveS3KeyPrefix() string {
	if s == nil || strings.TrimSpace(s.S3KeyPrefix) == "" {
		return defaultContextS3KeyPrefix
	}
	return strings.Trim(strings.TrimSpace(s.S3KeyPrefix), "/")
}

func (s *ContextSetting) EffectiveS3Compression() string {
	if s == nil {
		return defaultContextS3Compression
	}
	switch strings.ToLower(strings.TrimSpace(s.S3Compression)) {
	case "none", "gzip", "zstd":
		return strings.ToLower(strings.TrimSpace(s.S3Compression))
	default:
		return defaultContextS3Compression
	}
}

func (s *ContextSetting) EffectiveS3InlineMaxBytes() int {
	if s == nil || s.S3InlineMaxBytes < 0 {
		return 0
	}
	return s.S3InlineMaxBytes
}

func init() {
	config.GlobalConfig.Register("context_setting", &contextSetting)
}

func GetContextSetting() *ContextSetting {
	return &contextSetting
}

// SnapshotContextSetting returns a race-free value copy of the current raw
// context settings under OptionMapRWMutex.
func SnapshotContextSetting() ContextSetting {
	common.OptionMapRWMutex.RLock()
	snapshot := contextSetting
	common.OptionMapRWMutex.RUnlock()
	applyContextStorageEnvironment(&snapshot)
	return snapshot
}

func applyContextStorageEnvironment(setting *ContextSetting) {
	if setting == nil {
		return
	}
	if value := os.Getenv("CONTEXT_STORAGE_MODE"); value != "" {
		setting.StorageMode = value
	}
	if value := os.Getenv("CONTEXT_LOCAL_DIR"); value != "" {
		setting.LocalDir = value
	}
	if value := os.Getenv("CONTEXT_S3_ENDPOINT"); value != "" {
		setting.S3Endpoint = value
	}
	if value := os.Getenv("CONTEXT_S3_REGION"); value != "" {
		setting.S3Region = value
	}
	if value := os.Getenv("CONTEXT_S3_BUCKET"); value != "" {
		setting.S3Bucket = value
	}
	if value := os.Getenv("CONTEXT_S3_KEY_PREFIX"); value != "" {
		setting.S3KeyPrefix = value
	}
	if value := os.Getenv("CONTEXT_S3_ACCESS_KEY_ID"); value != "" {
		setting.S3AccessKeyId = value
	}
	if value := os.Getenv("CONTEXT_S3_SECRET_ACCESS_KEY"); value != "" {
		setting.S3SecretAccessKey = value
	}
	if value := os.Getenv("CONTEXT_S3_FORCE_PATH_STYLE"); value != "" {
		if parsed, err := strconv.ParseBool(value); err == nil {
			setting.S3ForcePathStyle = parsed
		}
	}
	if value := os.Getenv("CONTEXT_S3_COMPRESSION"); value != "" {
		setting.S3Compression = value
	}
	if value := os.Getenv("CONTEXT_S3_INLINE_MAX_BYTES"); value != "" {
		if parsed, err := strconv.Atoi(value); err == nil && parsed >= 0 {
			setting.S3InlineMaxBytes = parsed
		}
	}
	if value := os.Getenv("CONTEXT_S3_FALLBACK_TO_DB"); value != "" {
		if parsed, err := strconv.ParseBool(value); err == nil {
			setting.S3FallbackToDb = parsed
		}
	}
	if value := os.Getenv("CONTEXT_S3_COMPACT_STORAGE"); value != "" {
		if parsed, err := strconv.ParseBool(value); err == nil {
			setting.S3CompactStorage = parsed
		}
	}
}

// ItemLimit returns the effective page cap of raw context queries.
func (s *ContextSetting) ItemLimit() int {
	if s == nil || s.MaxItems <= 0 {
		return defaultContextMaxItems
	}
	return s.MaxItems
}

// ByteLimit returns the effective per-payload truncation length.
// A stored MaxBytes of 0 means unlimited (record full raw context); negative
// values or a nil receiver fall back to defaultContextMaxBytes.
func (s *ContextSetting) ByteLimit() int {
	if s == nil || s.MaxBytes < 0 {
		return defaultContextMaxBytes
	}
	return s.MaxBytes
}

// EffectiveMode returns "selective" when configured, or "all" as the default.
func (s *ContextSetting) EffectiveMode() string {
	if s != nil && strings.EqualFold(strings.TrimSpace(s.Mode), ContextModeSelective) {
		return ContextModeSelective
	}
	return ContextModeAll
}

// NormalizeRecordContextMode normalizes an API key or user recording policy to
// one of "inherit", "enabled", or "disabled".
func NormalizeRecordContextMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case RecordContextEnabled:
		return RecordContextEnabled
	case RecordContextDisabled:
		return RecordContextDisabled
	default:
		return RecordContextInherit
	}
}

// ValidateRecordContextMode checks that mode is empty or one of "inherit",
// "enabled", or "disabled".
func ValidateRecordContextMode(mode string) error {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "", RecordContextInherit, RecordContextEnabled, RecordContextDisabled:
		return nil
	default:
		return common.NewMessage("The raw context recording policy must be inherit, enabled, or disabled")
	}
}

// ShouldRecord decides whether a relay request should capture raw context based
// on the global master switch, per-API-key policy, central target lists,
// per-user policy, and global recording mode.
func (s *ContextSetting) ShouldRecord(
	userId int,
	username string,
	userMode string,
	tokenId int,
	tokenName string,
	tokenMode string,
) bool {
	if s == nil || !s.Enabled {
		return false
	}

	switch NormalizeRecordContextMode(tokenMode) {
	case RecordContextDisabled:
		return false
	case RecordContextEnabled:
		return true
	}

	if matchesContextTargetList(s.TargetTokens, tokenId, tokenName) {
		return true
	}

	switch NormalizeRecordContextMode(userMode) {
	case RecordContextDisabled:
		return false
	case RecordContextEnabled:
		return true
	}

	if matchesContextTargetList(s.TargetUsers, userId, username) {
		return true
	}

	return s.EffectiveMode() != ContextModeSelective
}

// ShouldCapture decides whether a relay request should start raw context
// capture and whether that capture is provisional (retained only when risk or
// compliance signals trigger).
func (s *ContextSetting) ShouldCapture(
	userId int,
	username string,
	userMode string,
	tokenId int,
	tokenName string,
	tokenMode string,
) (record bool, provisional bool) {
	if s == nil || !s.Enabled {
		return false, false
	}
	if s.ShouldRecord(userId, username, userMode, tokenId, tokenName, tokenMode) {
		return true, false
	}
	if s.RecordOnRisk &&
		NormalizeRecordContextMode(tokenMode) != RecordContextDisabled &&
		NormalizeRecordContextMode(userMode) != RecordContextDisabled {
		return true, true
	}
	return false, false
}

// ComplianceRule is one parsed compliance keyword or regular-expression rule.
type ComplianceRule struct {
	Raw          string
	Severity     string
	Keyword      string
	LowerKeyword string
	Pattern      string
	IsRegex      bool
	Regex        *regexp.Regexp
}

var (
	complianceRuleCacheMu sync.RWMutex
	complianceRuleCache   = make(map[string][]ComplianceRule)
)

// GetCompiledComplianceRules parses and compiles ComplianceKeywords rules with
// a thread-safe cache keyed by the raw rule text so hot-path evaluation never
// recompiles unchanged regular expressions.
func GetCompiledComplianceRules(raw string) ([]ComplianceRule, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	complianceRuleCacheMu.RLock()
	if cached, ok := complianceRuleCache[raw]; ok {
		complianceRuleCacheMu.RUnlock()
		return cached, nil
	}
	complianceRuleCacheMu.RUnlock()

	rules, err := compileComplianceRules(raw)
	if err != nil {
		return nil, err
	}

	complianceRuleCacheMu.Lock()
	if existing, ok := complianceRuleCache[raw]; ok {
		complianceRuleCacheMu.Unlock()
		return existing, nil
	}
	if len(complianceRuleCache) >= maxComplianceRuleCacheEntries {
		clear(complianceRuleCache)
	}
	complianceRuleCache[raw] = rules
	complianceRuleCacheMu.Unlock()
	return rules, nil
}

func compileComplianceRules(raw string) ([]ComplianceRule, error) {
	var rules []ComplianceRule
	for rawLine := range strings.SplitSeq(raw, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if line == "" {
			continue
		}
		if isRegexRulePrefix(line) {
			rule, err := parseComplianceRule(line)
			if err != nil {
				return nil, err
			}
			if rule.IsRegex || rule.Keyword != "" {
				rules = append(rules, rule)
			}
			continue
		}
		for part := range strings.SplitSeq(line, ",") {
			token := strings.TrimSpace(part)
			if token == "" {
				continue
			}
			rule, err := parseComplianceRule(token)
			if err != nil {
				return nil, err
			}
			if rule.IsRegex || rule.Keyword != "" {
				rules = append(rules, rule)
			}
		}
	}
	return rules, nil
}

func isRegexRulePrefix(token string) bool {
	if strings.HasPrefix(token, "re:") {
		return true
	}
	prefix, rest, ok := strings.Cut(token, ":")
	if !ok {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(prefix)) {
	case "low", "medium", "high":
		return strings.HasPrefix(strings.TrimSpace(rest), "re:")
	default:
		return false
	}
}

func parseComplianceRule(token string) (ComplianceRule, error) {
	severity := "medium"
	rest := token
	if prefix, after, ok := strings.Cut(token, ":"); ok {
		switch strings.ToLower(strings.TrimSpace(prefix)) {
		case "low", "medium", "high":
			severity = strings.ToLower(strings.TrimSpace(prefix))
			rest = strings.TrimSpace(after)
		}
	}
	if pattern, isRegex := strings.CutPrefix(rest, "re:"); isRegex {
		if pattern == "" {
			return ComplianceRule{}, common.NewMessage("Invalid compliance regular expression")
		}
		compiled, err := regexp.Compile(pattern)
		if err != nil {
			return ComplianceRule{}, common.NewMessage("Invalid compliance regular expression")
		}
		return ComplianceRule{
			Raw:      token,
			Severity: severity,
			Pattern:  pattern,
			IsRegex:  true,
			Regex:    compiled,
		}, nil
	}
	if rest == "" {
		return ComplianceRule{}, nil
	}
	return ComplianceRule{
		Raw:          token,
		Severity:     severity,
		Keyword:      rest,
		LowerKeyword: strings.ToLower(rest),
	}, nil
}

func matchesContextTargetList(rawList string, id int, name string) bool {
	if strings.TrimSpace(rawList) == "" {
		return false
	}
	trimmedName := strings.TrimSpace(name)
	for entry := range strings.FieldsFuncSeq(rawList, func(r rune) bool {
		return r == '\n' || r == '\r' || r == ',' || r == ';'
	}) {
		candidate := strings.TrimSpace(entry)
		if candidate == "" {
			continue
		}
		if trimmedName != "" && candidate == trimmedName {
			return true
		}
		if id <= 0 {
			continue
		}
		rawID := candidate
		if after, ok := strings.CutPrefix(candidate, "#"); ok {
			rawID = strings.TrimSpace(after)
		} else if len(candidate) >= 3 && strings.EqualFold(candidate[:3], "id:") {
			rawID = strings.TrimSpace(candidate[3:])
		}
		if rawID == "" || rawID[0] < '0' || rawID[0] > '9' {
			continue
		}
		if parsedID, err := strconv.Atoi(rawID); err == nil && parsedID == id {
			return true
		}
	}
	return false
}

// ValidateContextSetting checks a stored value before it reaches the in-memory
// setting. Only the recorder's own keys are handled; anything else is ignored.
func ValidateContextSetting(key string, value string) error {
	value = strings.TrimSpace(value)
	switch key {
	case ContextEnabledOptionKey,
		ContextRecordOnRiskOptionKey,
		ContextStripInlineMediaOptionKey,
		ContextEncryptAtRestOptionKey,
		ContextDetectSecretLeaksOptionKey,
		ContextS3ForcePathStyleOptionKey,
		ContextS3FallbackToDBOptionKey,
		ContextS3CompactStorageOptionKey:
		if value != "true" && value != "false" {
			return common.NewMessage("The raw context switch accepts true or false")
		}
	case ContextMaxItemsOptionKey:
		items, err := strconv.Atoi(value)
		if err != nil || items < 1 {
			return common.NewMessage("The raw context item limit must be at least 1")
		}
	case ContextMaxBytesOptionKey:
		maxBytes, err := strconv.Atoi(value)
		if err != nil || maxBytes < 0 {
			return common.NewMessage("The raw context byte limit cannot be negative")
		}
	case ContextStorageModeOptionKey:
		if value != "db" && value != "local" && value != "s3" {
			return common.NewMessage("The context storage mode must be db, local, or s3")
		}
	case ContextLocalDirOptionKey:
		if len(value) > 512 {
			return common.NewMessage("The context local storage directory is too long")
		}
		for _, character := range value {
			if character == 0 || unicode.IsControl(character) {
				return common.NewMessage("The context local storage directory is invalid")
			}
		}
		for part := range strings.FieldsFuncSeq(value, func(r rune) bool { return r == '/' || r == '\\' }) {
			if part == ".." {
				return common.NewMessage("The context local storage directory must not contain ..")
			}
		}
	case ContextS3CompressionOptionKey:
		if value != "none" && value != "gzip" && value != "zstd" {
			return common.NewMessage("The context S3 compression must be none, gzip, or zstd")
		}
	case ContextS3InlineMaxBytesOptionKey:
		inlineBytes, err := strconv.Atoi(value)
		if err != nil || inlineBytes < 0 {
			return common.NewMessage("The context S3 inline limit cannot be negative")
		}
	case ContextS3EndpointOptionKey:
		if value != "" {
			endpoint, err := url.Parse(value)
			if err != nil || endpoint.Host == "" || endpoint.User != nil || endpoint.Opaque != "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || endpoint.RawQuery != "" || endpoint.Fragment != "" {
				return common.NewMessage("The context S3 endpoint must be an absolute HTTP or HTTPS URL")
			}
		}
	case ContextS3RegionOptionKey, ContextS3BucketOptionKey, ContextS3AccessKeyIDOptionKey, ContextS3SecretAccessKeyOptionKey:
		if len(value) > 1024 || value != strings.TrimSpace(value) {
			return common.NewMessage("The context S3 setting is invalid")
		}
		for _, character := range value {
			if unicode.IsControl(character) {
				return common.NewMessage("The context S3 setting is invalid")
			}
		}
	case ContextS3KeyPrefixOptionKey:
		if len(value) > 512 || strings.HasPrefix(value, "/") || strings.Contains(value, "\\") {
			return common.NewMessage("The context S3 key prefix is invalid")
		}
		for part := range strings.SplitSeq(value, "/") {
			if part == "." || part == ".." {
				return common.NewMessage("The context S3 key prefix must not contain dot segments")
			}
		}
	case ContextModeOptionKey:
		if value != ContextModeAll && value != ContextModeSelective {
			return common.NewMessage("The raw context mode must be all or selective")
		}
	case ContextTargetUsersOptionKey, ContextTargetTokensOptionKey:
		if len(value) > maxContextTargetListLen {
			return common.NewMessage("The raw context target list is too long")
		}
	case ContextComplianceKeywordsOptionKey:
		if len(value) > maxContextComplianceKeywordsLen {
			return common.NewMessage("The compliance keywords list is too long")
		}
		if _, err := compileComplianceRules(value); err != nil {
			return err
		}
	}
	return nil
}
