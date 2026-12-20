package service

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type memoryContextPayloadStore struct {
	mu          sync.Mutex
	objects     map[string][]byte
	putErr      func(string) error
	getCount    int
	deleteCalls [][]string
}

func newMemoryContextPayloadStore() *memoryContextPayloadStore {
	return &memoryContextPayloadStore{objects: make(map[string][]byte)}
}

func (store *memoryContextPayloadStore) Put(_ context.Context, key string, data []byte, _ string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.putErr != nil {
		if err := store.putErr(key); err != nil {
			return err
		}
	}
	store.objects[key] = append([]byte(nil), data...)
	return nil
}

func (store *memoryContextPayloadStore) Get(_ context.Context, key string) ([]byte, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.getCount++
	data, ok := store.objects[key]
	if !ok {
		return nil, errors.New("object not found")
	}
	return append([]byte(nil), data...), nil
}

func (store *memoryContextPayloadStore) DeleteBatch(_ context.Context, keys []string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.deleteCalls = append(store.deleteCalls, append([]string(nil), keys...))
	for _, key := range keys {
		delete(store.objects, key)
	}
	return nil
}

func (store *memoryContextPayloadStore) Ping(context.Context) error { return nil }

func (store *memoryContextPayloadStore) hasObject(key string) bool {
	store.mu.Lock()
	defer store.mu.Unlock()
	_, ok := store.objects[key]
	return ok
}

func (store *memoryContextPayloadStore) objectCount() int {
	store.mu.Lock()
	defer store.mu.Unlock()
	return len(store.objects)
}

func (store *memoryContextPayloadStore) deleteCallCount() int {
	store.mu.Lock()
	defer store.mu.Unlock()
	return len(store.deleteCalls)
}

func TestContextPayloadEncodeDecodeSupportsCompressionAndEncryption(t *testing.T) {
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-payload-test-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	record := &model.ContextRecord{
		Request:          `{"model":"gpt-test","messages":[{"role":"user","content":"hello"}]}`,
		Response:         `data: {"choices":[{"delta":{"content":"world"}}]}\n\n`,
		ConversationJSON: `{"turns":[{"role":"user","text":"hello"}]}`,
	}

	for _, compression := range []string{"none", "gzip", "zstd"} {
		for _, encrypted := range []bool{false, true} {
			t.Run(compression+"/encrypted="+strings.ToLower(strconvBool(encrypted)), func(t *testing.T) {
				encoded, encoding, err := EncodeContextPayload(record, compression, encrypted)
				require.NoError(t, err)
				assert.Equal(t, compression, strings.TrimSuffix(encoding, contextPayloadEncodingAES))
				assert.Equal(t, encrypted, strings.HasSuffix(encoding, contextPayloadEncodingAES))

				decoded, err := DecodeContextPayload(encoded, encoding)
				require.NoError(t, err)
				assert.Equal(t, 1, decoded.Version)
				assert.Equal(t, record.Request, decoded.Request)
				assert.Equal(t, record.Response, decoded.Response)
				assert.Equal(t, record.ConversationJSON, decoded.ConversationJSON)
			})
		}
	}

	_, _, err := EncodeContextPayload(record, "brotli", false)
	assert.Error(t, err)
}

func strconvBool(value bool) string {
	if value {
		return "true"
	}
	return "false"
}

func TestHydrateContextRecordUsesEnvelopeCacheAcrossViews(t *testing.T) {
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-payload-cache-test-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	store := newMemoryContextPayloadStore()
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	payload := &model.ContextRecord{
		Request:          `{"request":true}`,
		Response:         `{"response":true}`,
		ConversationJSON: `{"turns":[{"role":"user","text":"hello"}]}`,
	}
	encoded, encoding, err := EncodeContextPayload(payload, "zstd", true)
	require.NoError(t, err)
	store.objects["contexts/cache-key.ctx"] = encoded

	record := &model.ContextRecord{
		PayloadStorage:   "s3",
		PayloadObjectKey: "contexts/cache-key.ctx",
		PayloadEncoding:  encoding,
	}
	require.NoError(t, HydrateContextRecordForView(context.Background(), record, model.ContextRecordViewConversation))
	assert.Empty(t, record.Request)
	assert.Empty(t, record.Response)
	assert.Equal(t, payload.ConversationJSON, record.ConversationJSON)

	require.NoError(t, HydrateContextRecordForView(context.Background(), record, model.ContextRecordViewRaw))
	assert.Equal(t, payload.Request, record.Request)
	assert.Equal(t, payload.Response, record.Response)
	assert.Equal(t, payload.ConversationJSON, record.ConversationJSON)
	assert.Equal(t, 1, store.getCount)

	failed := &model.ContextRecord{PayloadStorage: "failed"}
	require.NoError(t, HydrateContextRecord(context.Background(), failed))
	assert.Empty(t, failed.Request)
	assert.Equal(t, 1, store.getCount)
}

func TestPrepareContextRecordsForStorageUploadsAndHandlesFailures(t *testing.T) {
	setupRawContextTestDB(t)
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-payload-writer-test-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	setting := operation_setting.ContextSetting{
		Enabled:          true,
		StorageMode:      "s3",
		EncryptAtRest:    true,
		S3Compression:    "gzip",
		S3InlineMaxBytes: 0,
		S3FallbackToDb:   true,
		S3KeyPrefix:      "contexts",
	}
	setTestContextSetting(setting)

	store := newMemoryContextPayloadStore()
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	record := &model.ContextRecord{
		RequestId:        "writer-success",
		Request:          strings.Repeat("request-", 100),
		Response:         strings.Repeat("response-", 100),
		ConversationJSON: `{"turns":[{"role":"user","text":"hello"}]}`,
		CreatedAt:        1_735_900_000,
	}
	uploaded, usedStore := prepareContextRecordsForStorage(context.Background(), []*model.ContextRecord{record})
	require.Same(t, store, usedStore)
	require.Len(t, uploaded, 1)
	assert.Equal(t, "s3", record.PayloadStorage)
	assert.Empty(t, record.Request)
	assert.False(t, record.Encrypted)
	assert.True(t, strings.HasSuffix(record.PayloadEncoding, contextPayloadEncodingAES))
	assert.True(t, store.hasObject(record.PayloadObjectKey))

	restored := &model.ContextRecord{
		PayloadStorage:   record.PayloadStorage,
		PayloadObjectKey: record.PayloadObjectKey,
		PayloadEncoding:  record.PayloadEncoding,
	}
	require.NoError(t, HydrateContextRecord(context.Background(), restored))
	assert.Equal(t, strings.Repeat("request-", 100), restored.Request)
	assert.Equal(t, strings.Repeat("response-", 100), restored.Response)

	store.putErr = func(key string) error {
		if strings.Contains(key, "upload-fails") {
			return errors.New("simulated upload failure")
		}
		return nil
	}
	fallback := &model.ContextRecord{
		RequestId: "upload-fails",
		Request:   strings.Repeat("fallback-", 100),
	}
	_, _ = prepareContextRecordsForStorage(context.Background(), []*model.ContextRecord{fallback})
	assert.Equal(t, "db", fallback.PayloadStorage)
	assert.True(t, fallback.Encrypted)
	plain, err := common.DecryptSecret(fallback.Request)
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("fallback-", 100), plain)

	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:        true,
		StorageMode:    "s3",
		EncryptAtRest:  true,
		S3Compression:  "zstd",
		S3FallbackToDb: false,
	})
	failed := &model.ContextRecord{
		RequestId: "upload-fails",
		Request:   strings.Repeat("unavailable-", 100),
	}
	_, _ = prepareContextRecordsForStorage(context.Background(), []*model.ContextRecord{failed})
	assert.Equal(t, "failed", failed.PayloadStorage)
	assert.Empty(t, failed.Request)
	assert.False(t, failed.Encrypted)
}

func TestPersistRawContextBatchDeletesUploadedObjectsAfterDatabaseFailure(t *testing.T) {
	setupRawContextTestDB(t)
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-payload-compensation-test-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })
	setTestContextSetting(operation_setting.ContextSetting{
		Enabled:          true,
		StorageMode:      "s3",
		EncryptAtRest:    true,
		S3Compression:    "zstd",
		S3FallbackToDb:   true,
		S3InlineMaxBytes: 0,
	})

	store := newMemoryContextPayloadStore()
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	duplicateID := 17
	require.NoError(t, model.CreateContextRecord(&model.ContextRecord{Id: duplicateID, RequestId: "existing"}))
	candidate := &model.ContextRecord{
		Id:        duplicateID,
		RequestId: "compensate-me",
		Request:   strings.Repeat("payload-", 100),
		CreatedAt: 1_735_900_000,
	}
	err := persistRawContextBatch(context.Background(), []*model.ContextRecord{candidate})
	require.Error(t, err)
	assert.Equal(t, 0, store.objectCount())
	assert.GreaterOrEqual(t, store.deleteCallCount(), 1)
}

func TestContextPayloadEnvelopeCacheByteCapEvictionAndInvalidation(t *testing.T) {
	assert.Equal(t, 64<<20, contextPayloadCacheMaxBytes)

	cache := newContextPayloadCacheWithLimits(10, 100)
	// Reject oversized single entry > 4 MiB or > maxBytes.
	cache.set("too-big-max-bytes", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("x", 101)})
	assert.Equal(t, 0, cache.totalBytes)
	assert.Empty(t, cache.entries)

	cache.set("too-big-item", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("x", contextPayloadCacheMaxItemBytes+1)})
	assert.Equal(t, 0, cache.totalBytes)

	// Add two 40-byte entries (total 80 <= 100).
	cache.set("k1", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("a", 40)})
	cache.set("k2", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("b", 40)})
	assert.Equal(t, 80, cache.totalBytes)

	// Touch k1 so k2 becomes LRU tail.
	_, ok := cache.get("k1")
	require.True(t, ok)

	// Overwrite k1 from 40 -> 50 bytes (delta +10 -> total 90 <= 100).
	cache.set("k1", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("a", 50)})
	assert.Equal(t, 90, cache.totalBytes)

	// Add k3 (40 bytes -> 130 > 100) => evicts k2 (40 bytes) => 90 <= 100.
	cache.set("k3", ContextPayloadEnvelope{Version: 1, Request: strings.Repeat("c", 40)})
	assert.Equal(t, 90, cache.totalBytes)
	_, ok = cache.get("k2")
	assert.False(t, ok)
	_, ok = cache.get("k1")
	assert.True(t, ok)
	_, ok = cache.get("k3")
	assert.True(t, ok)

	// Explicit evict decrements totalBytes and removes keys.
	cache.evict([]string{"k1", "nonexistent"})
	assert.Equal(t, 40, cache.totalBytes)
	_, ok = cache.get("k1")
	assert.False(t, ok)

	// Expired entry cleanup on get decrements totalBytes.
	cache.mu.Lock()
	entry := cache.entries["k3"]
	entry.expiresAt = time.Now().Add(-time.Second)
	cache.entries["k3"] = entry
	cache.mu.Unlock()
	_, ok = cache.get("k3")
	assert.False(t, ok)
	assert.Equal(t, 0, cache.totalBytes)

	// deleteContextPayloadObjects evicts from global cache and deletes from store.
	store := newMemoryContextPayloadStore()
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	encoded, encoding, err := EncodeContextPayload(&model.ContextRecord{Request: `{"del":1}`}, "none", false)
	require.NoError(t, err)
	store.objects["contexts/del-evict.ctx"] = encoded

	rec := &model.ContextRecord{PayloadStorage: "s3", PayloadObjectKey: "contexts/del-evict.ctx", PayloadEncoding: encoding}
	require.NoError(t, HydrateContextRecord(context.Background(), rec))
	_, cachedBefore := contextPayloadEnvelopeCacheStore.get(contextPayloadCacheKey("s3", "contexts/del-evict.ctx"))
	require.True(t, cachedBefore)

	deleteContextPayloadObjects(context.Background(), []model.ContextPayloadObjectRef{{Storage: "s3", Key: "contexts/del-evict.ctx"}})
	_, cachedAfter := contextPayloadEnvelopeCacheStore.get(contextPayloadCacheKey("s3", "contexts/del-evict.ctx"))
	assert.False(t, cachedAfter)
	require.Eventually(t, func() bool {
		return !store.hasObject("contexts/del-evict.ctx")
	}, 2*time.Second, 10*time.Millisecond)
}

func TestS3ContextPayloadStorePingUsesNormalizedKeyPrefix(t *testing.T) {
	assert.Equal(t, ".rainuo-context-ping/abc", buildContextPingObjectKey("", "abc"))
	assert.Equal(t, ".rainuo-context-ping/abc", buildContextPingObjectKey(" / ", "abc"))
	assert.Equal(t, "contexts/.rainuo-context-ping/abc", buildContextPingObjectKey("/contexts/", "abc"))
	assert.Equal(t, "team/prod/.rainuo-context-ping/abc", buildContextPingObjectKey("/team/prod/", "abc"))

	type s3DeleteRequest struct {
		Objects []struct {
			Key string `xml:"Key"`
		} `xml:"Object"`
	}

	var mu sync.Mutex
	objects := make(map[string][]byte)
	var seenKeys []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Query().Has("delete") {
			body, err := io.ReadAll(r.Body)
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			var del s3DeleteRequest
			if err := xml.Unmarshal(body, &del); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			mu.Lock()
			for _, obj := range del.Objects {
				delete(objects, obj.Key)
			}
			mu.Unlock()
			w.Header().Set("Content-Type", "application/xml")
			_, _ = w.Write([]byte(`<DeleteResult></DeleteResult>`))
			return
		}
		// Path-style URL: /<bucket>/<key...>
		trimmed := strings.TrimPrefix(r.URL.Path, "/")
		_, key, ok := strings.Cut(trimmed, "/")
		if !ok {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch r.Method {
		case http.MethodPut:
			body, err := io.ReadAll(r.Body)
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			mu.Lock()
			objects[key] = body
			seenKeys = append(seenKeys, key)
			mu.Unlock()
			w.WriteHeader(http.StatusOK)
		case http.MethodGet:
			mu.Lock()
			data, exists := objects[key]
			mu.Unlock()
			if !exists {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			_, _ = w.Write(data)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	defer srv.Close()

	for _, tc := range []struct {
		name       string
		prefix     string
		wantPrefix string
	}{
		{name: "with prefix", prefix: "/rainuo/contexts/", wantPrefix: "rainuo/contexts/.rainuo-context-ping/"},
		{name: "without prefix", prefix: "", wantPrefix: ".rainuo-context-ping/"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mu.Lock()
			seenKeys = nil
			mu.Unlock()

			store, err := newS3ContextPayloadStore(contextPayloadStoreConfig{
				Endpoint:        srv.URL,
				Region:          "auto",
				Bucket:          "test-bucket",
				KeyPrefix:       tc.prefix,
				AccessKeyID:     "ak",
				SecretAccessKey: "sk",
				ForcePathStyle:  true,
			})
			require.NoError(t, err)
			require.NoError(t, store.Ping(context.Background()))

			mu.Lock()
			require.Len(t, seenKeys, 1)
			assert.True(t, strings.HasPrefix(seenKeys[0], tc.wantPrefix), "got key %q", seenKeys[0])
			assert.Empty(t, objects)
			mu.Unlock()
		})
	}
}

type batchHydrateTestStore struct {
	*memoryContextPayloadStore
	inFlight    atomic.Int32
	maxInFlight atomic.Int32
	delay       time.Duration
	failKey     string
}

func (s *batchHydrateTestStore) Get(ctx context.Context, key string) ([]byte, error) {
	cur := s.inFlight.Add(1)
	for {
		prev := s.maxInFlight.Load()
		if cur <= prev || s.maxInFlight.CompareAndSwap(prev, cur) {
			break
		}
	}
	defer s.inFlight.Add(-1)

	if s.delay > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(s.delay):
		}
	}
	if s.failKey != "" && key == s.failKey {
		return nil, errors.New("boom hydrate failure")
	}
	return s.memoryContextPayloadStore.Get(ctx, key)
}

func TestHydrateContextRecordsBatchBoundedConcurrencyAndErrors(t *testing.T) {
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-batch-hydrate-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	baseStore := newMemoryContextPayloadStore()
	store := &batchHydrateTestStore{
		memoryContextPayloadStore: baseStore,
		delay:                     15 * time.Millisecond,
	}
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	const s3Count = 10
	records := make([]*model.ContextRecord, 0, s3Count+4)
	// Include nil, DB encrypted, failed, and S3 with empty key in mixed slice.
	records = append(records, nil)
	encReq, err := common.EncryptSecret("db-req")
	require.NoError(t, err)
	records = append(records, &model.ContextRecord{Id: 100, PayloadStorage: "db", Encrypted: true, Request: encReq})
	records = append(records, &model.ContextRecord{Id: 101, PayloadStorage: "failed"})
	records = append(records, &model.ContextRecord{Id: 102, PayloadStorage: "s3", PayloadObjectKey: ""})

	for i := range s3Count {
		key := fmt.Sprintf("contexts/batch-%d.ctx", i)
		encoded, encoding, encErr := EncodeContextPayload(&model.ContextRecord{
			Request:  fmt.Sprintf("req-%d", i),
			Response: fmt.Sprintf("resp-%d", i),
		}, "zstd", true)
		require.NoError(t, encErr)
		baseStore.objects[key] = encoded
		records = append(records, &model.ContextRecord{
			Id:               200 + i,
			PayloadStorage:   "s3",
			PayloadObjectKey: key,
			PayloadEncoding:  encoding,
		})
	}

	require.NoError(t, HydrateContextRecordsBatch(context.Background(), records, 3))
	assert.LessOrEqual(t, store.maxInFlight.Load(), int32(3))
	assert.GreaterOrEqual(t, store.maxInFlight.Load(), int32(1))
	assert.Equal(t, "db-req", records[1].Request)
	assert.Empty(t, records[2].Request)
	assert.Empty(t, records[3].Request)
	for i := range s3Count {
		rec := records[4+i]
		assert.Equal(t, 200+i, rec.Id)
		assert.Equal(t, fmt.Sprintf("req-%d", i), rec.Request)
		assert.Equal(t, fmt.Sprintf("resp-%d", i), rec.Response)
	}

	// Clear cache and verify default concurrency + first error cancellation.
	contextPayloadEnvelopeCacheStore.clear()
	store.failKey = "contexts/batch-2.ctx"
	records[1].Request = encReq
	for i := range s3Count {
		records[4+i].Request = ""
		records[4+i].Response = ""
	}
	err = HydrateContextRecordsBatch(context.Background(), records, 0)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "boom hydrate failure")
}

func TestBuildContextPayloadObjectKeyRiskTiers(t *testing.T) {
	cleanKey, err := BuildContextPayloadObjectKey(&model.ContextRecord{
		RequestId: "req-1",
		CreatedAt: 1_735_900_000,
		RiskLevel: model.ContextRiskClean,
	}, "/contexts/")
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(cleanKey, "contexts/clean/2025/01/03/req-1-"), cleanKey)

	flaggedKey, err := BuildContextPayloadObjectKey(&model.ContextRecord{
		RequestId: "req-2",
		CreatedAt: 1_735_900_000,
		RiskLevel: model.ContextRiskHigh,
	}, "contexts")
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(flaggedKey, "contexts/flagged/2025/01/03/req-2-"), flaggedKey)
}

func TestLocalContextPayloadStoreOperationsAndPathConfinement(t *testing.T) {
	rootDir := t.TempDir()
	_, err := newLocalContextPayloadStore("", "contexts")
	require.Error(t, err)
	_, err = newLocalContextPayloadStore(rootDir+"/../escape", "contexts")
	require.Error(t, err)

	store, err := newLocalContextPayloadStore(rootDir, "contexts")
	require.NoError(t, err)
	require.NoError(t, store.Ping(context.Background()))

	// Reject path traversal and unsafe keys.
	for _, emptyKey := range []string{"", " "} {
		assert.Error(t, store.Put(context.Background(), emptyKey, []byte("x"), ""), emptyKey)
		_, getErr := store.Get(context.Background(), emptyKey)
		assert.Error(t, getErr, emptyKey)
		assert.False(t, store.Exists(emptyKey), emptyKey)
	}
	for _, badKey := range []string{"../escape.ctx", "a/../../escape.ctx", "/abs/path.ctx", `win\path.ctx`, "bad\x00key.ctx"} {
		assert.Error(t, store.Put(context.Background(), badKey, []byte("x"), ""), badKey)
		_, getErr := store.Get(context.Background(), badKey)
		assert.Error(t, getErr, badKey)
		assert.Error(t, store.DeleteBatch(context.Background(), []string{badKey}), badKey)
		assert.False(t, store.Exists(badKey), badKey)
	}

	key := "contexts/clean/2025/01/03/item-1.ctx"
	require.False(t, store.Exists(key))
	require.NoError(t, store.Put(context.Background(), key, []byte("hello-local"), "application/octet-stream"))
	require.True(t, store.Exists(key))
	got, err := store.Get(context.Background(), key)
	require.NoError(t, err)
	assert.Equal(t, []byte("hello-local"), got)

	// Delete removes file and prunes empty parent subdirs without removing rootDir.
	require.NoError(t, store.DeleteBatch(context.Background(), []string{key, "contexts/clean/missing.ctx"}))
	assert.False(t, store.Exists(key))
	_, err = os.Stat(filepath.Join(rootDir, "contexts"))
	assert.True(t, errors.Is(err, os.ErrNotExist))
	info, err := os.Stat(rootDir)
	require.NoError(t, err)
	assert.True(t, info.IsDir())

	// TestContextPayloadStorage supports local mode.
	require.NoError(t, TestContextPayloadStorage(context.Background(), operation_setting.ContextSetting{
		StorageMode: "local",
		LocalDir:    rootDir,
		S3KeyPrefix: "contexts",
	}))
}
