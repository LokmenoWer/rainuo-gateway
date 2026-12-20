package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type backfillMemoryStore struct {
	*memoryContextPayloadStore
	pingErr error
}

func (s *backfillMemoryStore) Ping(context.Context) error {
	return s.pingErr
}

func setupBackfillTestDB(t *testing.T) {
	t.Helper()
	setupRawContextTestDB(t)
	sqlDB, err := model.LOG_DB.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
}

func testBackfillS3Setting(inlineMaxBytes int) operation_setting.ContextSetting {
	return operation_setting.ContextSetting{
		Enabled:          true,
		StorageMode:      "s3",
		EncryptAtRest:    true,
		S3Endpoint:       "https://example.r2.cloudflarestorage.com",
		S3Region:         "auto",
		S3Bucket:         "rainuo-test",
		S3KeyPrefix:      "contexts",
		S3AccessKeyId:    "test-ak",
		S3SecretAccessKey: "test-sk",
		S3ForcePathStyle: true,
		S3Compression:    "zstd",
		S3InlineMaxBytes: inlineMaxBytes,
	}
}

func TestBackfillContextRecordsToS3PlainAndLegacyEncryptedRoundtrip(t *testing.T) {
	setupBackfillTestDB(t)
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-backfill-test-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	store := &backfillMemoryStore{memoryContextPayloadStore: newMemoryContextPayloadStore()}
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	cfg := testBackfillS3Setting(20)
	// 1. Empty payload -> skipped_empty
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:             1,
		RequestId:      "empty-row",
		CreatedAt:      1_735_900_000,
		PayloadStorage: "",
	}))
	// 2. Small payload (<= 20 bytes) -> skipped_small
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:             2,
		RequestId:      "small-row",
		Request:        "short",
		CreatedAt:      1_735_900_001,
		PayloadStorage: "db",
	}))
	// 3. Plaintext large payload -> migrated
	plainReq := strings.Repeat("plain-request-", 20)
	plainResp := strings.Repeat("plain-response-", 20)
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:               3,
		RequestId:        "plain-large",
		Request:          plainReq,
		Response:         plainResp,
		ConversationJSON: `{"turns":[{"role":"user","text":"hi"}]}`,
		CreatedAt:        1_735_900_002,
		PayloadStorage:   "",
	}))
	// 4. Legacy DB-encrypted large payload -> decrypted first, then compressed + encrypted once (no double encryption)
	legacyPlainReq := strings.Repeat("legacy-secret-request-", 15)
	legacyPlainResp := strings.Repeat("legacy-secret-response-", 15)
	encReq, err := common.EncryptSecret(legacyPlainReq)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(legacyPlainResp)
	require.NoError(t, err)
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:             4,
		RequestId:      "",
		Request:        encReq,
		Response:       encResp,
		Encrypted:      true,
		CreatedAt:      1_735_900_003,
		PayloadStorage: "db",
	}))
	// 5. Already on S3 -> ignored by query
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:               5,
		RequestId:        "already-s3",
		CreatedAt:        1_735_900_004,
		PayloadStorage:   "s3",
		PayloadObjectKey: "contexts/already.ctx",
	}))

	// Dry-run first: must encode & measure without uploading or changing DB.
	var logLines []string
	dryRes, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{
		BatchSize: 2,
		Delay:     -1,
		DryRun:    true,
		Logf:      func(format string, args ...any) { logLines = append(logLines, fmt.Sprintf(format, args...)) },
	})
	require.NoError(t, err)
	assert.EqualValues(t, 4, dryRes.Scanned)
	assert.EqualValues(t, 2, dryRes.Migrated)
	assert.EqualValues(t, 1, dryRes.SkippedSmall)
	assert.EqualValues(t, 1, dryRes.SkippedEmpty)
	assert.Equal(t, 0, store.objectCount())
	assert.Greater(t, dryRes.RawBytes, dryRes.EncodedBytes)
	assert.True(t, strings.Contains(logLines[len(logLines)-1], "VACUUM FULL context_records"))

	rec3Before, err := model.GetContextRecordById(3)
	require.NoError(t, err)
	assert.Equal(t, "", rec3Before.PayloadStorage)
	assert.Equal(t, plainReq, rec3Before.Request)

	// Real run.
	res, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{
		BatchSize:   2,
		Delay:       -1,
		Concurrency: 2,
		Logf:        func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 4, res.Scanned)
	assert.EqualValues(t, 2, res.Migrated)
	assert.EqualValues(t, 1, res.SkippedSmall)
	assert.EqualValues(t, 1, res.SkippedEmpty)
	assert.EqualValues(t, 0, res.Failed)
	assert.Equal(t, 4, res.LastID)
	assert.Equal(t, 2, store.objectCount())

	rec3, err := model.GetContextRecordById(3)
	require.NoError(t, err)
	assert.Equal(t, "s3", rec3.PayloadStorage)
	assert.Equal(t, "zstd+aesgcm", rec3.PayloadEncoding)
	assert.False(t, rec3.Encrypted)
	assert.Empty(t, rec3.Request)
	assert.Empty(t, rec3.Response)
	assert.Empty(t, rec3.ConversationJSON)
	require.NoError(t, HydrateContextRecord(context.Background(), rec3))
	assert.Equal(t, plainReq, rec3.Request)
	assert.Equal(t, plainResp, rec3.Response)
	assert.Equal(t, `{"turns":[{"role":"user","text":"hi"}]}`, rec3.ConversationJSON)

	rec4, err := model.GetContextRecordById(4)
	require.NoError(t, err)
	assert.Equal(t, "s3", rec4.PayloadStorage)
	assert.Contains(t, rec4.PayloadObjectKey, "id-4-")
	assert.False(t, rec4.Encrypted)
	assert.Empty(t, rec4.Request)
	require.NoError(t, HydrateContextRecord(context.Background(), rec4))
	// Must restore exact plaintext (not enc:v1:... ciphertext!).
	assert.Equal(t, legacyPlainReq, rec4.Request)
	assert.Equal(t, legacyPlainResp, rec4.Response)

	// Idempotent second run: only the previously skipped empty/small rows remain in ('', 'db'), and 0 rows are migrated.
	res2, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{
		Delay: -1,
		Logf:  func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 2, res2.Scanned)
	assert.EqualValues(t, 0, res2.Migrated)
	assert.EqualValues(t, 1, res2.SkippedSmall)
	assert.EqualValues(t, 1, res2.SkippedEmpty)
}

func TestBackfillContextRecordsToS3LimitStartIDAndOrphanCleanup(t *testing.T) {
	setupBackfillTestDB(t)
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-backfill-limit-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	store := &backfillMemoryStore{memoryContextPayloadStore: newMemoryContextPayloadStore()}
	cfg := testBackfillS3Setting(0)

	for id := 1; id <= 4; id++ {
		require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
			Id:        id,
			RequestId: fmt.Sprintf("req-%d", id),
			Request:   strings.Repeat("payload-", 10),
			CreatedAt: 1_735_900_000 + int64(id),
		}))
	}

	// Migrate only Limit=1 starting from StartID=1 (processes id=2).
	res1, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{
		BatchSize: 10,
		Delay:     -1,
		Limit:     1,
		StartID:   1,
		Logf:      func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, res1.Scanned)
	assert.EqualValues(t, 1, res1.Migrated)
	assert.Equal(t, 2, res1.LastID)

	rec1, err := model.GetContextRecordById(1)
	require.NoError(t, err)
	assert.Equal(t, "", rec1.PayloadStorage)
	rec2, err := model.GetContextRecordById(2)
	require.NoError(t, err)
	assert.Equal(t, "s3", rec2.PayloadStorage)

	// Simulate concurrent migration/deletion causing DB CAS RowsAffected == 0 -> orphan S3 object deleted.
	rec3, err := model.GetContextRecordById(3)
	require.NoError(t, err)
	// Run processBackfillRecord against a record that was already transitioned to "s3" in DB.
	require.NoError(t, model.LOG_DB.Model(&model.ContextRecord{}).Where("id = ?", 3).Update("payload_storage", "s3").Error)

	orphanStore := &backfillMemoryStore{memoryContextPayloadStore: newMemoryContextPayloadStore()}
	orphanRes := &ContextPayloadBackfillResult{}
	processBackfillRecord(context.Background(), model.LOG_DB, orphanStore, rec3, "zstd", true, 0, "contexts", false, orphanRes, func(string, ...any) {})
	assert.EqualValues(t, 1, orphanRes.SkippedConcurrent)
	assert.Equal(t, 0, orphanStore.objectCount())
	assert.Equal(t, 1, orphanStore.deleteCallCount())
}

func TestBackfillContextRecordsToS3ValidationAndPingPreflight(t *testing.T) {
	setupBackfillTestDB(t)
	store := &backfillMemoryStore{memoryContextPayloadStore: newMemoryContextPayloadStore()}

	// Reject storage_mode != "s3".
	badMode := testBackfillS3Setting(0)
	badMode.StorageMode = "db"
	_, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, badMode, ContextPayloadBackfillOptions{Delay: -1})
	require.Error(t, err)

	// Reject incomplete S3 config.
	badCfg := testBackfillS3Setting(0)
	badCfg.S3Bucket = ""
	_, err = backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, badCfg, ContextPayloadBackfillOptions{Delay: -1})
	require.Error(t, err)

	// Preflight ping failure aborts real run, while dry-run succeeds without pinging.
	store.pingErr = errors.New("ping denied")
	cfg := testBackfillS3Setting(0)
	_, err = backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{Delay: -1, DryRun: false})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "preflight ping")

	res, err := backfillContextRecordsToS3WithDeps(context.Background(), model.LOG_DB, store, cfg, ContextPayloadBackfillOptions{Delay: -1, DryRun: true, Logf: func(string, ...any) {}})
	require.NoError(t, err)
	assert.EqualValues(t, 0, res.Scanned)
}

func TestBackfillCrossStorageAndRepack(t *testing.T) {
	setupBackfillTestDB(t)
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-backfill-universal-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	localDir := t.TempDir()
	cfg := testBackfillS3Setting(0)
	cfg.LocalDir = localDir
	cfg.S3CompactStorage = true

	localStore, err := newLocalContextPayloadStore(localDir, cfg.EffectiveS3KeyPrefix())
	require.NoError(t, err)
	s3Store := &backfillMemoryStore{memoryContextPayloadStore: newMemoryContextPayloadStore()}

	// 1. Migrate db -> local
	reqText := fmt.Sprintf(`{"model":"gpt-5","messages":[{"role":"user","content":%q}]}`, strings.Repeat("hello-local-", 20))
	sseResp := "data: {\"id\":\"1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"ok\"}}]}\ndata: [DONE]\n"
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:             10,
		RequestId:      "u-10",
		Request:        reqText,
		Response:       sseResp,
		IsStream:       true,
		CreatedAt:      1_735_900_010,
		PayloadStorage: "db",
	}))

	resLocal, err := backfillContextRecordsWithStores(context.Background(), model.LOG_DB, nil, localStore, cfg, ContextPayloadBackfillOptions{
		FromStorage: "db",
		ToStorage:   "local",
		Delay:       -1,
		Logf:        func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, resLocal.Migrated)

	rec10, err := model.GetContextRecordById(10)
	require.NoError(t, err)
	assert.Equal(t, "local", rec10.PayloadStorage)
	oldLocalKey := rec10.PayloadObjectKey
	assert.True(t, localStore.Exists(oldLocalKey))

	// 2. Migrate local -> s3 with DeleteSource=true
	resToS3, err := backfillContextRecordsWithStores(context.Background(), model.LOG_DB, localStore, s3Store, cfg, ContextPayloadBackfillOptions{
		FromStorage:  "local",
		ToStorage:    "s3",
		DeleteSource: true,
		Delay:        -1,
		Logf:         func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, resToS3.Migrated)
	assert.False(t, localStore.Exists(oldLocalKey))

	rec10, err = model.GetContextRecordById(10)
	require.NoError(t, err)
	assert.Equal(t, "s3", rec10.PayloadStorage)
	v1OrV2Key := rec10.PayloadObjectKey
	assert.True(t, s3Store.hasObject(v1OrV2Key))

	// 3. Repack s3 -> s3 (v1 uncompacted -> v2 compacted) with DeleteSource=true
	v1Raw, encodingV1, err := EncodeContextPayload(&model.ContextRecord{
		Request:  reqText,
		Response: sseResp,
		IsStream: true,
	}, "none", false)
	require.NoError(t, err)
	v1Key := "contexts/clean/2025/01/03/legacy-v1.ctx"
	require.NoError(t, s3Store.Put(context.Background(), v1Key, v1Raw, "application/octet-stream"))
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
		Id:               11,
		RequestId:        "u-11",
		IsStream:         true,
		CreatedAt:        1_735_900_011,
		PayloadStorage:   "s3",
		PayloadObjectKey: v1Key,
		PayloadEncoding:  encodingV1,
	}))

	compactOn := true
	resRepack, err := backfillContextRecordsWithStores(context.Background(), model.LOG_DB, s3Store, s3Store, cfg, ContextPayloadBackfillOptions{
		FromStorage:  "s3",
		ToStorage:    "s3",
		Repack:       true,
		DeleteSource: true,
		Compact:      &compactOn,
		StartID:      10,
		Delay:        -1,
		Logf:         func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, resRepack.Migrated)
	assert.False(t, s3Store.hasObject(v1Key))

	rec11, err := model.GetContextRecordById(11)
	require.NoError(t, err)
	assert.Equal(t, "s3", rec11.PayloadStorage)
	assert.Equal(t, "zstd+aesgcm", rec11.PayloadEncoding)
	assert.NotEqual(t, v1Key, rec11.PayloadObjectKey)

	restore := SetContextPayloadStoreForTest(s3Store)
	defer restore()
	require.NoError(t, HydrateContextRecord(context.Background(), rec11))
	assert.Contains(t, rec11.Request, "hello-local-")
	assert.Contains(t, rec11.ConversationJSON, "ok")

	// 4. Migrate s3 -> local
	resBackLocal, err := backfillContextRecordsWithStores(context.Background(), model.LOG_DB, s3Store, localStore, cfg, ContextPayloadBackfillOptions{
		FromStorage:  "s3",
		ToStorage:    "local",
		DeleteSource: true,
		Delay:        -1,
		Logf:         func(string, ...any) {},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 2, resBackLocal.Migrated)
	rec11, err = model.GetContextRecordById(11)
	require.NoError(t, err)
	assert.Equal(t, "local", rec11.PayloadStorage)
	assert.True(t, localStore.Exists(rec11.PayloadObjectKey))
}
