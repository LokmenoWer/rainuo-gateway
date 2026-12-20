package model

import (
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

type legacyPromptTestToken struct {
	Id                 int    `gorm:"primaryKey"`
	UserId             int    `gorm:"index"`
	Key                string `gorm:"type:varchar(128);uniqueIndex"`
	Status             int    `gorm:"default:1"`
	Name               string `gorm:"index"`
	UnlimitedQuota     bool
	ModelLimitsEnabled bool
	ModelLimits        string `gorm:"type:text"`
	AutoGroups         string `gorm:"type:text"`
}

func (legacyPromptTestToken) TableName() string {
	return "tokens"
}

func TestTokenPromptValidationAndNormalization(t *testing.T) {
	assert.Equal(t, "", NormalizeTokenSystemPromptMode(""))
	assert.Equal(t, "", NormalizeTokenSystemPromptMode("   "))
	assert.Equal(t, "fallback", NormalizeTokenSystemPromptMode("fallback"))
	assert.Equal(t, "prepend", NormalizeTokenSystemPromptMode(" PREPEND "))
	assert.Equal(t, "append", NormalizeTokenSystemPromptMode("Append"))
	assert.Equal(t, "replace", NormalizeTokenSystemPromptMode("replace"))
	assert.Equal(t, "fallback", NormalizeTokenSystemPromptMode("bogus"))

	require.NoError(t, ValidateTokenSystemPrompt("", ""))
	require.NoError(t, ValidateTokenSystemPrompt("You are concise.", " PREPEND "))
	require.NoError(t, ValidateTokenSystemPrompt(strings.Repeat("中", MaxTokenSystemPromptRunes), "append"))

	err := ValidateTokenSystemPrompt(strings.Repeat("中", MaxTokenSystemPromptRunes+1), "fallback")
	require.Error(t, err)

	err = ValidateTokenSystemPrompt("ok", "invalid-mode")
	require.Error(t, err)

	err = ValidateTokenSystemPrompt("bad\x00prompt", "prepend")
	require.Error(t, err)

	err = ValidateTokenSystemPrompt("ok", "pre\x00pend")
	require.Error(t, err)
}

func TestTokenPromptDialectSchemaTags(t *testing.T) {
	parsed, err := schema.Parse(&Token{}, &sync.Map{}, schema.NamingStrategy{})
	require.NoError(t, err)

	promptField := parsed.LookUpField("SystemPrompt")
	require.NotNil(t, promptField)
	assert.False(t, promptField.HasDefaultValue, "TEXT column SystemPrompt must not have a gorm default")

	modeField := parsed.LookUpField("SystemPromptMode")
	require.NotNil(t, modeField)
	assert.False(t, modeField.HasDefaultValue)

	dialectors := map[string]gorm.Dialector{
		"sqlite": sqlite.Open(":memory:"),
		"mysql": mysql.Dialector{
			Config: &mysql.Config{SkipInitializeWithVersion: true},
		},
		"postgres": postgres.Dialector{
			Config: &postgres.Config{PreferSimpleProtocol: true},
		},
	}

	for name, dialector := range dialectors {
		t.Run(name, func(t *testing.T) {
			promptType := strings.ToLower(dialector.DataTypeOf(promptField))
			assert.Contains(t, promptType, "text")

			modeType := strings.ToLower(dialector.DataTypeOf(modeField))
			assert.Contains(t, modeType, "varchar(16)")
		})
	}
}

func TestTokenPromptSQLiteMigrationAndUpdateRoundTrip(t *testing.T) {
	prevDB := DB
	t.Cleanup(func() {
		DB = prevDB
	})

	t.Run("fresh AutoMigrate and CRUD clear", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
		require.NoError(t, err)
		DB = db

		require.NoError(t, db.AutoMigrate(&Token{}))
		require.NoError(t, db.AutoMigrate(&Token{}))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt_mode"))

		tok := &Token{
			UserId:           1,
			Key:              "sk-prompt-roundtrip-1",
			Name:             "prompt-token",
			Status:           common.TokenStatusEnabled,
			SystemPrompt:     "Be brief.",
			SystemPromptMode: "prepend",
		}
		require.NoError(t, tok.Insert())

		loaded, err := GetTokenByKey(tok.Key, false)
		require.NoError(t, err)
		assert.Equal(t, "Be brief.", loaded.SystemPrompt)
		assert.Equal(t, "prepend", loaded.SystemPromptMode)

		loaded.SystemPrompt = "Be thorough."
		loaded.SystemPromptMode = "replace"
		require.NoError(t, loaded.Update())

		updated, err := GetTokenByIds(loaded.Id, loaded.UserId)
		require.NoError(t, err)
		assert.Equal(t, "Be thorough.", updated.SystemPrompt)
		assert.Equal(t, "replace", updated.SystemPromptMode)

		updated.SystemPrompt = ""
		updated.SystemPromptMode = ""
		require.NoError(t, updated.Update())

		cleared, err := GetTokenByIds(loaded.Id, loaded.UserId)
		require.NoError(t, err)
		assert.Equal(t, "", cleared.SystemPrompt)
		assert.Equal(t, "", cleared.SystemPromptMode)
	})

	t.Run("legacy table upgrade and double AutoMigrate", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
		require.NoError(t, err)
		DB = db

		require.NoError(t, db.AutoMigrate(&legacyPromptTestToken{}))
		assert.False(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))
		require.NoError(t, db.Create(&legacyPromptTestToken{
			UserId: 7,
			Key:    "sk-legacy-token-1",
			Name:   "legacy",
		}).Error)

		require.NoError(t, db.AutoMigrate(&Token{}))
		require.NoError(t, db.AutoMigrate(&Token{}))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt_mode"))

		loaded, err := GetTokenByKey("sk-legacy-token-1", false)
		require.NoError(t, err)
		assert.Equal(t, "", loaded.SystemPrompt)
		assert.Equal(t, "", loaded.SystemPromptMode)
	})
}

func TestTokenPromptPostgresMigrationCompatibility(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_POSTGRES_DSN"))
	if dsn == "" {
		t.Skip("TEST_POSTGRES_DSN is not configured")
	}

	openWithSchema := func(t *testing.T, schemaName string) *gorm.DB {
		t.Helper()
		adminDB, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
		require.NoError(t, err)
		require.NoError(t, adminDB.Exec("CREATE SCHEMA "+schemaName).Error)
		t.Cleanup(func() {
			_ = adminDB.Exec("DROP SCHEMA IF EXISTS " + schemaName + " CASCADE").Error
		})

		db, err := gorm.Open(postgres.New(postgres.Config{
			DSN:                  dsn,
			PreferSimpleProtocol: true,
		}), &gorm.Config{})
		require.NoError(t, err)
		require.NoError(t, db.Exec("SET search_path TO "+schemaName).Error)
		return db
	}

	t.Run("fresh AutoMigrate", func(t *testing.T) {
		db := openWithSchema(t, fmt.Sprintf("token_prompt_fresh_%d", time.Now().UnixNano()))
		require.NoError(t, db.AutoMigrate(&Token{}))
		require.NoError(t, db.AutoMigrate(&Token{}))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt_mode"))
	})

	t.Run("legacy table upgrade", func(t *testing.T) {
		db := openWithSchema(t, fmt.Sprintf("token_prompt_legacy_%d", time.Now().UnixNano()))
		require.NoError(t, db.AutoMigrate(&legacyPromptTestToken{}))
		assert.False(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))

		require.NoError(t, db.AutoMigrate(&Token{}))
		require.NoError(t, db.AutoMigrate(&Token{}))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt"))
		assert.True(t, db.Migrator().HasColumn(&Token{}, "system_prompt_mode"))
	})
}

func TestTokenPromptCacheMACAndRedisRoundTrip(t *testing.T) {
	useUserCacheMiniRedis(t)

	tokA := Token{
		Id:               11,
		UserId:           3,
		Key:              "sk-cache-mac-prompt",
		Name:             "cached-prompt",
		Status:           common.TokenStatusEnabled,
		SystemPrompt:     "Always answer in JSON.",
		SystemPromptMode: " PREPEND ",
		CacheExpiresAt:   time.Now().Add(time.Minute).UnixMilli(),
	}
	tokB := tokA
	tokB.SystemPromptMode = "prepend"

	macA, err := tokA.cacheMAC()
	require.NoError(t, err)
	macB, err := tokB.cacheMAC()
	require.NoError(t, err)
	assert.Equal(t, macA, macB, "normalized modes must yield identical MACs")

	tokEmptyA := tokA
	tokEmptyA.SystemPromptMode = ""
	tokEmptyB := tokA
	tokEmptyB.SystemPromptMode = "   "
	macEmptyA, err := tokEmptyA.cacheMAC()
	require.NoError(t, err)
	macEmptyB, err := tokEmptyB.cacheMAC()
	require.NoError(t, err)
	assert.Equal(t, macEmptyA, macEmptyB)

	tokChanged := tokB
	tokChanged.SystemPrompt = "Tampered prompt"
	macChanged, err := tokChanged.cacheMAC()
	require.NoError(t, err)
	assert.NotEqual(t, macA, macChanged)

	tokModeChanged := tokB
	tokModeChanged.SystemPromptMode = "replace"
	macModeChanged, err := tokModeChanged.cacheMAC()
	require.NoError(t, err)
	assert.NotEqual(t, macA, macModeChanged)

	require.NoError(t, cacheSetTokenForTest(tokA))
	cached, err := cacheGetTokenByKey(tokA.Key)
	require.NoError(t, err)
	assert.Equal(t, "Always answer in JSON.", cached.SystemPrompt)
	assert.Equal(t, "prepend", cached.SystemPromptMode)

	cacheKey := getTokenCacheKey(tokA.Key)
	require.NoError(t, common.RDB.HSet(t.Context(), cacheKey, "SystemPrompt", "Forged prompt").Err())
	_, err = cacheGetTokenByKey(tokA.Key)
	require.Error(t, err, "tampering SystemPrompt in Redis must fail cache MAC check")

	require.NoError(t, cacheSetTokenForTest(tokA))
	require.NoError(t, common.RDB.HSet(t.Context(), cacheKey, "SystemPromptMode", "replace").Err())
	_, err = cacheGetTokenByKey(tokA.Key)
	require.Error(t, err, "tampering SystemPromptMode in Redis must fail cache MAC check")
}
