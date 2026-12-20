package operation_setting

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestContextSettingEffectiveLimits verifies the recorder limits fall back to
// the defaults when a stored value is missing or out of range.
func TestContextSettingEffectiveLimits(t *testing.T) {
	setting := GetContextSetting()
	require.NotNil(t, setting)

	// Defaults are privacy-safe opt-in out of the box.
	assert.False(t, setting.Enabled)
	assert.Equal(t, ContextModeSelective, setting.EffectiveMode())
	assert.Equal(t, defaultContextMaxItems, setting.ItemLimit())
	assert.Equal(t, defaultContextMaxBytes, setting.ByteLimit())
	assert.False(t, setting.RecordOnRisk)
	assert.True(t, setting.StripInlineMedia)
	assert.True(t, setting.EncryptAtRest)
	assert.True(t, setting.DetectSecretLeaks)
	assert.Equal(t, "", setting.ComplianceKeywords)

	// Out-of-range stored values fall back to the defaults.
	limited := &ContextSetting{Enabled: true, MaxItems: 0, MaxBytes: -1}
	assert.Equal(t, defaultContextMaxItems, limited.ItemLimit())
	assert.Equal(t, defaultContextMaxBytes, limited.ByteLimit())

	// A nil setting still answers with the defaults.
	var nilSetting *ContextSetting
	assert.Equal(t, defaultContextMaxItems, nilSetting.ItemLimit())
	assert.Equal(t, defaultContextMaxBytes, nilSetting.ByteLimit())

	// Explicit values are kept.
	custom := &ContextSetting{Enabled: false, MaxItems: 5, MaxBytes: 512}
	assert.Equal(t, 5, custom.ItemLimit())
	assert.Equal(t, 512, custom.ByteLimit())

	// Zero byte limit disables truncation so complete raw contexts are stored.
	unlimited := &ContextSetting{Enabled: true, MaxItems: 200, MaxBytes: 0}
	assert.Equal(t, 0, unlimited.ByteLimit())
}

// TestValidateContextSetting checks the option values accepted for the
// recorder keys; unrelated keys are ignored.
func TestValidateContextSetting(t *testing.T) {
	require.NoError(t, ValidateContextSetting(ContextEnabledOptionKey, "true"))
	require.NoError(t, ValidateContextSetting(ContextEnabledOptionKey, " false "))
	assert.Error(t, ValidateContextSetting(ContextEnabledOptionKey, "1"))

	require.NoError(t, ValidateContextSetting(ContextMaxItemsOptionKey, "5"))
	assert.Error(t, ValidateContextSetting(ContextMaxItemsOptionKey, "0"))
	assert.Error(t, ValidateContextSetting(ContextMaxItemsOptionKey, "abc"))

	require.NoError(t, ValidateContextSetting(ContextMaxBytesOptionKey, "512"))
	require.NoError(t, ValidateContextSetting(ContextMaxBytesOptionKey, "0"))
	assert.Error(t, ValidateContextSetting(ContextMaxBytesOptionKey, "-1"))

	require.NoError(t, ValidateContextSetting(ContextModeOptionKey, "all"))
	require.NoError(t, ValidateContextSetting(ContextModeOptionKey, "selective"))
	assert.Error(t, ValidateContextSetting(ContextModeOptionKey, "custom"))

	require.NoError(t, ValidateContextSetting(ContextTargetUsersOptionKey, "alice, bob\n42"))
	require.NoError(t, ValidateContextSetting(ContextTargetTokensOptionKey, "prod-key, id:9"))

	// A foreign key is not the recorder's concern.
	require.NoError(t, ValidateContextSetting("log_setting.max_range_days", "whatever"))
}

func TestContextSettingShouldRecordPrecedence(t *testing.T) {
	disabledGlobal := &ContextSetting{
		Enabled:      false,
		Mode:         ContextModeAll,
		TargetUsers:  "alice",
		TargetTokens: "key-1",
	}
	assert.False(t, disabledGlobal.ShouldRecord(1, "alice", RecordContextEnabled, 10, "key-1", RecordContextEnabled))

	allMode := &ContextSetting{
		Enabled:      true,
		Mode:         ContextModeAll,
		TargetTokens: "forced-token",
	}
	assert.True(t, allMode.ShouldRecord(1, "alice", RecordContextInherit, 10, "normal", RecordContextInherit))
	assert.False(t, allMode.ShouldRecord(1, "alice", RecordContextInherit, 10, "normal", RecordContextDisabled))
	assert.False(t, allMode.ShouldRecord(1, "alice", RecordContextDisabled, 10, "normal", RecordContextInherit))
	// Token-level explicit enable or target-token match overrides user-level disable.
	assert.True(t, allMode.ShouldRecord(1, "alice", RecordContextDisabled, 10, "normal", RecordContextEnabled))
	assert.True(t, allMode.ShouldRecord(1, "alice", RecordContextDisabled, 10, "forced-token", RecordContextInherit))

	selective := &ContextSetting{
		Enabled:      true,
		Mode:         ContextModeSelective,
		TargetUsers:  "vip_user, 77\nid:88; #12, # 13, ID: 14",
		TargetTokens: "debug-key\n99, #34; # 35\nid: 36",
	}
	assert.False(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 20, "app-key", RecordContextEnabled))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextEnabled, 20, "app-key", RecordContextInherit))
	assert.False(t, selective.ShouldRecord(2, "regular", RecordContextEnabled, 20, "app-key", RecordContextDisabled))
	assert.True(t, selective.ShouldRecord(2, "vip_user", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(77, "someone", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(88, "another", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(12, "hash-user", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(13, "spaced-hash-user", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(14, "spaced-id-user", RecordContextInherit, 20, "app-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 20, "debug-key", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 99, "unnamed", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 34, "hash-token", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 35, "spaced-hash-token", RecordContextInherit))
	assert.True(t, selective.ShouldRecord(2, "regular", RecordContextInherit, 36, "spaced-id-token", RecordContextInherit))
	assert.False(t, selective.ShouldRecord(2, "vip_user", RecordContextDisabled, 20, "app-key", RecordContextInherit))

	// Malformed or non-positive ID tokens must not match arbitrary IDs, while an
	// exact name such as "#bad" still matches a literal entity name.
	edgeTargets := &ContextSetting{
		Enabled:      true,
		Mode:         ContextModeSelective,
		TargetUsers:  "#, id:, #+12, #-12, #0",
		TargetTokens: "#bad, #34extra",
	}
	assert.False(t, edgeTargets.ShouldRecord(12, "nobody", RecordContextInherit, 34, "normal", RecordContextInherit))
	assert.False(t, edgeTargets.ShouldRecord(0, "", RecordContextInherit, 0, "normal", RecordContextInherit))
	assert.True(t, edgeTargets.ShouldRecord(2, "nobody", RecordContextInherit, 20, "#bad", RecordContextInherit))
}

func TestContextSettingShouldCaptureAndComplianceRules(t *testing.T) {
	selectiveRisk := &ContextSetting{
		Enabled:      true,
		Mode:         ContextModeSelective,
		TargetUsers:  "vip_user",
		RecordOnRisk: true,
	}

	// Targeted entity records non-provisionally.
	rec, prov := selectiveRisk.ShouldCapture(1, "vip_user", RecordContextInherit, 10, "key", RecordContextInherit)
	assert.True(t, rec)
	assert.False(t, prov)

	// Non-targeted entity records provisionally when RecordOnRisk is enabled.
	rec, prov = selectiveRisk.ShouldCapture(2, "regular", RecordContextInherit, 10, "key", RecordContextInherit)
	assert.True(t, rec)
	assert.True(t, prov)

	// Explicit user or token disable suppresses provisional capture too.
	rec, prov = selectiveRisk.ShouldCapture(2, "regular", RecordContextDisabled, 10, "key", RecordContextInherit)
	assert.False(t, rec)
	assert.False(t, prov)

	rec, prov = selectiveRisk.ShouldCapture(2, "regular", RecordContextInherit, 10, "key", RecordContextDisabled)
	assert.False(t, rec)
	assert.False(t, prov)

	selectiveRisk.RecordOnRisk = false
	rec, prov = selectiveRisk.ShouldCapture(2, "regular", RecordContextInherit, 10, "key", RecordContextInherit)
	assert.False(t, rec)
	assert.False(t, prov)

	// Nil or disabled global setting never captures.
	selectiveRisk.Enabled = false
	selectiveRisk.RecordOnRisk = true
	rec, prov = selectiveRisk.ShouldCapture(1, "vip_user", RecordContextEnabled, 10, "key", RecordContextEnabled)
	assert.False(t, rec)
	assert.False(t, prov)

	var nilSetting *ContextSetting
	rec, prov = nilSetting.ShouldCapture(1, "vip_user", RecordContextEnabled, 10, "key", RecordContextEnabled)
	assert.False(t, rec)
	assert.False(t, prov)

	// Boolean option keys validation.
	for _, key := range []string{
		ContextRecordOnRiskOptionKey,
		ContextStripInlineMediaOptionKey,
		ContextEncryptAtRestOptionKey,
		ContextDetectSecretLeaksOptionKey,
	} {
		require.NoError(t, ValidateContextSetting(key, "true"))
		require.NoError(t, ValidateContextSetting(key, "false"))
		assert.Error(t, ValidateContextSetting(key, "yes"))
	}

	// Compliance keywords validation & compilation cache.
	assert.Error(t, ValidateContextSetting(ContextComplianceKeywordsOptionKey, strings.Repeat("a", maxContextComplianceKeywordsLen+1)))
	assert.Error(t, ValidateContextSetting(ContextComplianceKeywordsOptionKey, "re:[unclosed"))
	assert.Error(t, ValidateContextSetting(ContextComplianceKeywordsOptionKey, "high:re:[unclosed"))
	assert.Error(t, ValidateContextSetting(ContextComplianceKeywordsOptionKey, "re:"))

	rawRules := "confidential, low:internal-note, high:leak_token\nhigh:re:\\d{3,4}-secret\nre:custom_[a-z]+"
	require.NoError(t, ValidateContextSetting(ContextComplianceKeywordsOptionKey, rawRules))

	rules1, err := GetCompiledComplianceRules(rawRules)
	require.NoError(t, err)
	require.Len(t, rules1, 5)
	assert.Equal(t, "medium", rules1[0].Severity)
	assert.Equal(t, "confidential", rules1[0].Keyword)
	assert.Equal(t, "low", rules1[1].Severity)
	assert.Equal(t, "internal-note", rules1[1].Keyword)
	assert.Equal(t, "high", rules1[2].Severity)
	assert.Equal(t, "leak_token", rules1[2].Keyword)
	assert.True(t, rules1[3].IsRegex)
	assert.Equal(t, "high", rules1[3].Severity)
	assert.True(t, rules1[3].Regex.MatchString("123-secret"))
	assert.True(t, rules1[4].IsRegex)
	assert.Equal(t, "medium", rules1[4].Severity)

	// Cached lookup returns the exact compiled regexp pointer without recompiling.
	rules2, err := GetCompiledComplianceRules(rawRules)
	require.NoError(t, err)
	require.Len(t, rules2, 5)
	assert.Same(t, rules1[3].Regex, rules2[3].Regex)
}

func TestValidateContextStorageSettings(t *testing.T) {
	require.NoError(t, ValidateContextSetting(ContextStorageModeOptionKey, "db"))
	require.NoError(t, ValidateContextSetting(ContextStorageModeOptionKey, "local"))
	require.NoError(t, ValidateContextSetting(ContextStorageModeOptionKey, " s3 "))
	assert.Error(t, ValidateContextSetting(ContextStorageModeOptionKey, "r2"))
	assert.Error(t, ValidateContextSetting(ContextStorageModeOptionKey, ""))

	require.NoError(t, ValidateContextSetting(ContextLocalDirOptionKey, "./data/context_records"))
	require.NoError(t, ValidateContextSetting(ContextLocalDirOptionKey, ""))
	for _, invalidDir := range []string{
		"..",
		"data/../escape",
		`data\..\escape`,
		"bad\x00dir",
		strings.Repeat("d", 513),
	} {
		assert.Error(t, ValidateContextSetting(ContextLocalDirOptionKey, invalidDir), invalidDir)
	}

	require.NoError(t, ValidateContextSetting(ContextS3EndpointOptionKey, ""))
	require.NoError(t, ValidateContextSetting(ContextS3EndpointOptionKey, "https://acct.r2.cloudflarestorage.com"))
	require.NoError(t, ValidateContextSetting(ContextS3EndpointOptionKey, "http://127.0.0.1:9000"))
	for _, invalidEndpoint := range []string{
		"ftp://example.com",
		"not-a-url",
		"https://user:pass@example.com",
		"https://example.com?foo=bar",
		"https://example.com#frag",
	} {
		assert.Error(t, ValidateContextSetting(ContextS3EndpointOptionKey, invalidEndpoint), invalidEndpoint)
	}

	for _, key := range []string{
		ContextS3RegionOptionKey,
		ContextS3BucketOptionKey,
		ContextS3AccessKeyIDOptionKey,
		ContextS3SecretAccessKeyOptionKey,
	} {
		require.NoError(t, ValidateContextSetting(key, "valid-value"))
		require.NoError(t, ValidateContextSetting(key, ""))
		assert.Error(t, ValidateContextSetting(key, "bad\nvalue"))
		assert.Error(t, ValidateContextSetting(key, strings.Repeat("x", 1025)))
	}

	require.NoError(t, ValidateContextSetting(ContextS3KeyPrefixOptionKey, ""))
	require.NoError(t, ValidateContextSetting(ContextS3KeyPrefixOptionKey, "contexts/prod"))
	for _, invalidPrefix := range []string{
		"/leading-slash",
		`back\slash`,
		".",
		"..",
		"contexts/../escape",
		strings.Repeat("p", 513),
	} {
		assert.Error(t, ValidateContextSetting(ContextS3KeyPrefixOptionKey, invalidPrefix), invalidPrefix)
	}

	for _, boolKey := range []string{
		ContextS3ForcePathStyleOptionKey,
		ContextS3FallbackToDBOptionKey,
		ContextS3CompactStorageOptionKey,
		ContextEncryptAtRestOptionKey,
	} {
		require.NoError(t, ValidateContextSetting(boolKey, "true"))
		require.NoError(t, ValidateContextSetting(boolKey, " false "))
		assert.Error(t, ValidateContextSetting(boolKey, "1"))
	}

	require.NoError(t, ValidateContextSetting(ContextS3CompressionOptionKey, "none"))
	require.NoError(t, ValidateContextSetting(ContextS3CompressionOptionKey, "gzip"))
	require.NoError(t, ValidateContextSetting(ContextS3CompressionOptionKey, "zstd"))
	assert.Error(t, ValidateContextSetting(ContextS3CompressionOptionKey, "brotli"))

	require.NoError(t, ValidateContextSetting(ContextS3InlineMaxBytesOptionKey, "0"))
	require.NoError(t, ValidateContextSetting(ContextS3InlineMaxBytesOptionKey, "2048"))
	assert.Error(t, ValidateContextSetting(ContextS3InlineMaxBytesOptionKey, "-1"))
	assert.Error(t, ValidateContextSetting(ContextS3InlineMaxBytesOptionKey, "abc"))
}

func TestContextStorageEffectiveHelpersAndEnvOverrides(t *testing.T) {
	var nilSetting *ContextSetting
	assert.Equal(t, defaultContextStorageMode, nilSetting.EffectiveStorageMode())
	assert.Equal(t, defaultContextLocalDir, nilSetting.EffectiveLocalDir())
	assert.False(t, nilSetting.UsesExternalStorage())
	assert.Equal(t, defaultContextS3Region, nilSetting.EffectiveS3Region())
	assert.Equal(t, defaultContextS3KeyPrefix, nilSetting.EffectiveS3KeyPrefix())
	assert.Equal(t, defaultContextS3Compression, nilSetting.EffectiveS3Compression())
	assert.Equal(t, 0, nilSetting.EffectiveS3InlineMaxBytes())

	custom := &ContextSetting{
		StorageMode:      " S3 ",
		LocalDir:         " /var/data/ctx ",
		S3Region:         " us-east-1 ",
		S3KeyPrefix:      " /team-a/contexts/ ",
		S3Compression:    " GZIP ",
		S3InlineMaxBytes: -10,
	}
	assert.Equal(t, "s3", custom.EffectiveStorageMode())
	assert.True(t, custom.UsesExternalStorage())
	assert.Equal(t, "/var/data/ctx", custom.EffectiveLocalDir())
	assert.Equal(t, "us-east-1", custom.EffectiveS3Region())
	assert.Equal(t, "team-a/contexts", custom.EffectiveS3KeyPrefix())
	assert.Equal(t, "gzip", custom.EffectiveS3Compression())
	assert.Equal(t, 0, custom.EffectiveS3InlineMaxBytes())

	localMode := &ContextSetting{StorageMode: " LOCAL "}
	assert.Equal(t, "local", localMode.EffectiveStorageMode())
	assert.True(t, localMode.UsesExternalStorage())
	assert.Equal(t, defaultContextLocalDir, localMode.EffectiveLocalDir())

	invalidCompression := &ContextSetting{S3Compression: "unknown", S3InlineMaxBytes: 4096}
	assert.Equal(t, defaultContextS3Compression, invalidCompression.EffectiveS3Compression())
	assert.Equal(t, 4096, invalidCompression.EffectiveS3InlineMaxBytes())

	t.Setenv("CONTEXT_STORAGE_MODE", "local")
	t.Setenv("CONTEXT_LOCAL_DIR", "/tmp/rainuo-local-ctx")
	t.Setenv("CONTEXT_S3_COMPACT_STORAGE", "false")
	t.Setenv("CONTEXT_S3_ENDPOINT", "https://r2.example.com")
	t.Setenv("CONTEXT_S3_REGION", "auto")
	t.Setenv("CONTEXT_S3_BUCKET", "rainuo-ctx")
	t.Setenv("CONTEXT_S3_KEY_PREFIX", "/env-prefix/")
	t.Setenv("CONTEXT_S3_ACCESS_KEY_ID", "env-ak")
	t.Setenv("CONTEXT_S3_SECRET_ACCESS_KEY", "env-sk")
	t.Setenv("CONTEXT_S3_FORCE_PATH_STYLE", "false")
	t.Setenv("CONTEXT_S3_COMPRESSION", "none")
	t.Setenv("CONTEXT_S3_INLINE_MAX_BYTES", "1024")
	t.Setenv("CONTEXT_S3_FALLBACK_TO_DB", "false")

	snapshot := SnapshotContextSetting()
	assert.Equal(t, "local", snapshot.EffectiveStorageMode())
	assert.True(t, snapshot.UsesExternalStorage())
	assert.Equal(t, "/tmp/rainuo-local-ctx", snapshot.EffectiveLocalDir())
	assert.False(t, snapshot.S3CompactStorage)
	assert.Equal(t, "https://r2.example.com", snapshot.S3Endpoint)
	assert.Equal(t, "auto", snapshot.EffectiveS3Region())
	assert.Equal(t, "rainuo-ctx", snapshot.S3Bucket)
	assert.Equal(t, "env-prefix", snapshot.EffectiveS3KeyPrefix())
	assert.Equal(t, "env-ak", snapshot.S3AccessKeyId)
	assert.Equal(t, "env-sk", snapshot.S3SecretAccessKey)
	assert.False(t, snapshot.S3ForcePathStyle)
	assert.Equal(t, "none", snapshot.EffectiveS3Compression())
	assert.Equal(t, 1024, snapshot.EffectiveS3InlineMaxBytes())
	assert.False(t, snapshot.S3FallbackToDb)
}
