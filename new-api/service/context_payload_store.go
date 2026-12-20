package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/klauspost/compress/zstd"
	"golang.org/x/sync/errgroup"
)

const (
	contextPayloadEncodingNone      = "none"
	contextPayloadEncodingGzip      = "gzip"
	contextPayloadEncodingZstd      = "zstd"
	contextPayloadEncodingAES       = "+aesgcm"
	contextPayloadCacheTTL          = 10 * time.Minute
	contextPayloadCacheEntries      = 256
	contextPayloadCacheMaxSize      = 4 << 20
	contextPayloadCacheMaxItemBytes = contextPayloadCacheMaxSize
	contextPayloadCacheMaxBytes     = 64 << 20
	contextPayloadDeleteBatch       = 1000
)

// ContextPayloadBlobRef identifies a deduplicated CAS blob or conversation chunk
// referenced by a v2 ContextPayloadEnvelope.
type ContextPayloadBlobRef struct {
	Key      string `json:"key"`
	Encoding string `json:"encoding"`
}

// ContextPayloadEnvelope is the single object stored for one context record.
// Keeping all payloads in one versioned envelope makes reads and deletes one
// object operation each while leaving room for future envelope revisions.
type ContextPayloadEnvelope struct {
	Version          int                              `json:"v"`
	Request          string                           `json:"request,omitempty"`
	Response         string                           `json:"response,omitempty"`
	ConversationJSON string                           `json:"conversation_json,omitempty"`
	BlobRefs         map[string]ContextPayloadBlobRef `json:"blob_refs,omitempty"`
	ArrayField       string                           `json:"array_field,omitempty"`
	ChunkRefs        []ContextPayloadBlobRef          `json:"chunk_refs,omitempty"`
}

// ContextPayloadStore is the object storage boundary used by context records.
type ContextPayloadStore interface {
	Put(ctx context.Context, key string, data []byte, contentType string) error
	Get(ctx context.Context, key string) ([]byte, error)
	DeleteBatch(ctx context.Context, keys []string) error
	Ping(ctx context.Context) error
}

type contextPayloadStoreConfig struct {
	Endpoint        string
	Region          string
	Bucket          string
	KeyPrefix       string
	AccessKeyID     string
	SecretAccessKey string
	ForcePathStyle  bool
}

type s3ContextPayloadStore struct {
	client    *s3.Client
	bucket    string
	keyPrefix string
}

var (
	contextPayloadStoreMu            sync.Mutex
	contextPayloadStoreKey           string
	contextPayloadStore              *s3ContextPayloadStore
	contextLocalStoreKey             string
	contextLocalStore                *localContextPayloadStore
	contextPayloadStoreTestOverride  ContextPayloadStore
	contextPayloadEnvelopeCacheStore = newContextPayloadCache()
)

func contextPayloadCacheKey(storage string, key string) string {
	return strings.ToLower(strings.TrimSpace(storage)) + ":" + key
}

func sealContextPayloadBytes(plain []byte, compression string, encrypt bool) ([]byte, string, error) {
	compressed, normalizedCompression, err := compressContextPayload(plain, compression)
	if err != nil {
		return nil, "", err
	}
	encoding := normalizedCompression
	if encrypt {
		sealed, err := common.EncryptSecret(string(compressed))
		if err != nil {
			return nil, "", err
		}
		compressed = []byte(sealed)
		encoding += contextPayloadEncodingAES
	}
	return compressed, encoding, nil
}

func unsealContextPayloadBytes(raw []byte, encoding string) ([]byte, error) {
	encoding = strings.TrimSpace(strings.ToLower(encoding))
	if encoding == "" {
		encoding = contextPayloadEncodingNone
	}
	encrypt := strings.HasSuffix(encoding, contextPayloadEncodingAES)
	if encrypt {
		encoding = strings.TrimSuffix(encoding, contextPayloadEncodingAES)
		plain, err := common.DecryptSecret(string(raw))
		if err != nil {
			return nil, err
		}
		raw = []byte(plain)
	}
	return decompressContextPayload(raw, encoding)
}

func encodeContextEnvelope(envelope ContextPayloadEnvelope, compression string, encrypt bool) ([]byte, string, error) {
	plain, err := json.Marshal(envelope)
	if err != nil {
		return nil, "", err
	}
	return sealContextPayloadBytes(plain, compression, encrypt)
}

// EncodeContextPayload serializes, compresses, and optionally encrypts a
// context record. Compression always precedes encryption.
func EncodeContextPayload(record *model.ContextRecord, compression string, encrypt bool) ([]byte, string, error) {
	if record == nil {
		return nil, "", fmt.Errorf("context record is nil")
	}
	envelope := ContextPayloadEnvelope{
		Version:          1,
		Request:          record.Request,
		Response:         record.Response,
		ConversationJSON: record.ConversationJSON,
	}
	return encodeContextEnvelope(envelope, compression, encrypt)
}

// DecodeContextPayload reverses the encoding recorded in payload_encoding.
func DecodeContextPayload(raw []byte, encoding string) (*ContextPayloadEnvelope, error) {
	plain, err := unsealContextPayloadBytes(raw, encoding)
	if err != nil {
		return nil, err
	}
	var envelope ContextPayloadEnvelope
	if err := json.Unmarshal(plain, &envelope); err != nil {
		return nil, err
	}
	if envelope.Version != 1 && envelope.Version != 2 {
		return nil, fmt.Errorf("unsupported context payload version %d", envelope.Version)
	}
	return &envelope, nil
}

func compressContextPayload(plain []byte, compression string) ([]byte, string, error) {
	compression = strings.ToLower(strings.TrimSpace(compression))
	if compression == "" {
		compression = contextPayloadEncodingNone
	}
	switch compression {
	case contextPayloadEncodingNone:
		return plain, compression, nil
	case contextPayloadEncodingGzip:
		var output bytes.Buffer
		writer := gzip.NewWriter(&output)
		if _, err := writer.Write(plain); err != nil {
			return nil, "", err
		}
		if err := writer.Close(); err != nil {
			return nil, "", err
		}
		return output.Bytes(), compression, nil
	case contextPayloadEncodingZstd:
		var output bytes.Buffer
		writer, err := zstd.NewWriter(&output, zstd.WithEncoderLevel(zstd.EncoderLevelFromZstd(6)))
		if err != nil {
			return nil, "", err
		}
		if _, err := writer.Write(plain); err != nil {
			_ = writer.Close()
			return nil, "", err
		}
		if err := writer.Close(); err != nil {
			return nil, "", err
		}
		return output.Bytes(), compression, nil
	default:
		return nil, "", fmt.Errorf("unsupported context payload compression %q", compression)
	}
}

func decompressContextPayload(raw []byte, compression string) ([]byte, error) {
	switch compression {
	case contextPayloadEncodingNone:
		return raw, nil
	case contextPayloadEncodingGzip:
		reader, err := gzip.NewReader(bytes.NewReader(raw))
		if err != nil {
			return nil, err
		}
		decompressed, readErr := io.ReadAll(reader)
		closeErr := reader.Close()
		if readErr != nil {
			return nil, readErr
		}
		return decompressed, closeErr
	case contextPayloadEncodingZstd:
		reader, err := zstd.NewReader(bytes.NewReader(raw))
		if err != nil {
			return nil, err
		}
		decompressed, readErr := io.ReadAll(reader)
		reader.Close()
		return decompressed, readErr
	default:
		return nil, fmt.Errorf("unsupported context payload encoding %q", compression)
	}
}

// BuildContextPayloadObjectKey returns the stable date-partitioned object key
// for a newly captured record. The random suffix prevents accidental overwrite
// when a request id is reused by a retry or test.
func BuildContextPayloadObjectKey(record *model.ContextRecord, prefix string) (string, error) {
	if record == nil {
		return "", fmt.Errorf("context record is nil")
	}
	requestID := sanitizeContextPayloadKeyPart(record.RequestId)
	if requestID == "" {
		requestID = "unknown"
	}
	var suffix [4]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", err
	}
	prefix = strings.Trim(strings.TrimSpace(prefix), "/")
	tier := "clean"
	if strings.TrimSpace(record.RiskLevel) != "" && !strings.EqualFold(strings.TrimSpace(record.RiskLevel), model.ContextRiskClean) {
		tier = "flagged"
	}
	date := time.Unix(record.CreatedAt, 0).UTC()
	key := fmt.Sprintf("%s/%04d/%02d/%02d/%s-%s.ctx", tier, date.Year(), date.Month(), date.Day(), requestID, hex.EncodeToString(suffix[:]))
	if prefix != "" {
		key = prefix + "/" + key
	}
	return key, nil
}

func sanitizeContextPayloadKeyPart(value string) string {
	var builder strings.Builder
	for _, character := range value {
		switch {
		case character >= 'a' && character <= 'z', character >= 'A' && character <= 'Z', character >= '0' && character <= '9', character == '-', character == '_', character == '.':
			builder.WriteRune(character)
		default:
			builder.WriteByte('_')
		}
	}
	return strings.Trim(builder.String(), "._")
}

func newS3ContextPayloadStore(config contextPayloadStoreConfig) (*s3ContextPayloadStore, error) {
	if err := validateContextPayloadStoreConfig(config); err != nil {
		return nil, err
	}
	transport := &http.Transport{
		MaxIdleConns:        64,
		MaxIdleConnsPerHost: 32,
		IdleConnTimeout:     90 * time.Second,
		TLSHandshakeTimeout: 10 * time.Second,
	}
	httpClient := &http.Client{Transport: transport, Timeout: 10 * time.Second}
	client := s3.New(s3.Options{
		Region:                     config.Region,
		BaseEndpoint:               aws.String(config.Endpoint),
		Credentials:                credentials.NewStaticCredentialsProvider(config.AccessKeyID, config.SecretAccessKey, ""),
		UsePathStyle:               config.ForcePathStyle,
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
		HTTPClient:                 httpClient,
		RetryMaxAttempts:           2,
	})
	return &s3ContextPayloadStore{
		client:    client,
		bucket:    config.Bucket,
		keyPrefix: strings.Trim(strings.TrimSpace(config.KeyPrefix), "/"),
	}, nil
}

func validateContextPayloadStoreConfig(config contextPayloadStoreConfig) error {
	endpoint, err := url.Parse(config.Endpoint)
	if err != nil || endpoint.Host == "" || endpoint.User != nil || endpoint.Opaque != "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || endpoint.RawQuery != "" || endpoint.Fragment != "" {
		return fmt.Errorf("context S3 endpoint must be an absolute HTTP or HTTPS URL")
	}
	if strings.TrimSpace(config.Region) == "" {
		return fmt.Errorf("context S3 region is required")
	}
	if strings.TrimSpace(config.Bucket) == "" {
		return fmt.Errorf("context S3 bucket is required")
	}
	if strings.TrimSpace(config.AccessKeyID) == "" || strings.TrimSpace(config.SecretAccessKey) == "" {
		return fmt.Errorf("context S3 credentials are required")
	}
	return nil
}

func (store *s3ContextPayloadStore) Put(ctx context.Context, key string, data []byte, contentType string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("context payload object key is empty")
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	_, err := store.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(store.bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(data),
		ContentType: aws.String(contentType),
	})
	return err
}

func (store *s3ContextPayloadStore) Get(ctx context.Context, key string) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	result, err := store.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(store.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, err
	}
	defer result.Body.Close()
	return io.ReadAll(result.Body)
}

func (store *s3ContextPayloadStore) DeleteBatch(ctx context.Context, keys []string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	for start := 0; start < len(keys); start += contextPayloadDeleteBatch {
		end := min(start+contextPayloadDeleteBatch, len(keys))
		objects := make([]types.ObjectIdentifier, 0, end-start)
		for _, key := range keys[start:end] {
			if strings.TrimSpace(key) == "" {
				continue
			}
			objects = append(objects, types.ObjectIdentifier{Key: aws.String(key)})
		}
		if len(objects) == 0 {
			continue
		}
		result, err := store.client.DeleteObjects(ctx, &s3.DeleteObjectsInput{
			Bucket: aws.String(store.bucket),
			Delete: &types.Delete{Objects: objects, Quiet: aws.Bool(true)},
		})
		if err != nil {
			return err
		}
		if len(result.Errors) > 0 {
			return fmt.Errorf("context S3 delete failed for %d objects: %s", len(result.Errors), aws.ToString(result.Errors[0].Message))
		}
	}
	return nil
}

func buildContextPingObjectKey(keyPrefix string, hexToken string) string {
	prefix := strings.Trim(strings.TrimSpace(keyPrefix), "/")
	token := strings.Trim(strings.TrimSpace(hexToken), "/")
	if prefix == "" {
		return ".rainuo-context-ping/" + token
	}
	return prefix + "/.rainuo-context-ping/" + token
}

func (store *s3ContextPayloadStore) Ping(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	var token [8]byte
	if _, err := rand.Read(token[:]); err != nil {
		return err
	}
	key := buildContextPingObjectKey(store.keyPrefix, hex.EncodeToString(token[:]))
	payload := []byte("rainuo-context-ping")
	if err := store.Put(ctx, key, payload, "application/octet-stream"); err != nil {
		return err
	}
	defer func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = store.DeleteBatch(cleanupCtx, []string{key})
	}()
	read, err := store.Get(ctx, key)
	if err != nil {
		return err
	}
	if !bytes.Equal(payload, read) {
		return fmt.Errorf("context S3 ping returned different bytes")
	}
	return nil
}

func contextPayloadStoreConfigFromSetting(setting operation_setting.ContextSetting) (contextPayloadStoreConfig, error) {
	secret := strings.TrimSpace(setting.S3SecretAccessKey)
	if strings.HasPrefix(secret, "enc:v1:") {
		decrypted, err := common.DecryptSecret(secret)
		if err != nil {
			return contextPayloadStoreConfig{}, err
		}
		secret = decrypted
	}
	return contextPayloadStoreConfig{
		Endpoint:        strings.TrimSpace(setting.S3Endpoint),
		Region:          setting.EffectiveS3Region(),
		Bucket:          strings.TrimSpace(setting.S3Bucket),
		KeyPrefix:       setting.EffectiveS3KeyPrefix(),
		AccessKeyID:     strings.TrimSpace(setting.S3AccessKeyId),
		SecretAccessKey: secret,
		ForcePathStyle:  setting.S3ForcePathStyle,
	}, nil
}

func contextPayloadStoreFingerprint(config contextPayloadStoreConfig) string {
	hash := sha256.Sum256([]byte(config.SecretAccessKey))
	return strings.Join([]string{
		config.Endpoint,
		config.Region,
		config.Bucket,
		config.KeyPrefix,
		config.AccessKeyID,
		hex.EncodeToString(hash[:]),
		fmt.Sprintf("%t", config.ForcePathStyle),
	}, "|")
}

func currentContextPayloadStore() (ContextPayloadStore, error) {
	return currentContextPayloadStoreForStorage("s3")
}

func currentContextPayloadStoreForStorage(storage string) (ContextPayloadStore, error) {
	contextPayloadStoreMu.Lock()
	defer contextPayloadStoreMu.Unlock()
	if contextPayloadStoreTestOverride != nil {
		return contextPayloadStoreTestOverride, nil
	}
	setting := operation_setting.SnapshotContextSetting()
	switch strings.ToLower(strings.TrimSpace(storage)) {
	case "s3":
		config, err := contextPayloadStoreConfigFromSetting(setting)
		if err != nil {
			return nil, err
		}
		fingerprint := contextPayloadStoreFingerprint(config)
		if contextPayloadStore != nil && contextPayloadStoreKey == fingerprint {
			return contextPayloadStore, nil
		}
		store, err := newS3ContextPayloadStore(config)
		if err != nil {
			return nil, err
		}
		contextPayloadStoreKey = fingerprint
		contextPayloadStore = store
		contextPayloadEnvelopeCacheStore.clear()
		contextCompactBlobCacheStore.clear()
		contextCompactKnownBlobs.clear()
		return store, nil
	case "local":
		localDir := setting.EffectiveLocalDir()
		keyPrefix := setting.EffectiveS3KeyPrefix()
		fingerprint := localDir + "|" + keyPrefix
		if contextLocalStore != nil && contextLocalStoreKey == fingerprint {
			return contextLocalStore, nil
		}
		store, err := newLocalContextPayloadStore(localDir, keyPrefix)
		if err != nil {
			return nil, err
		}
		contextLocalStoreKey = fingerprint
		contextLocalStore = store
		contextPayloadEnvelopeCacheStore.clear()
		contextCompactBlobCacheStore.clear()
		contextCompactKnownBlobs.clear()
		return store, nil
	default:
		return nil, fmt.Errorf("unsupported context payload storage %q", storage)
	}
}

// TestContextPayloadStorage verifies Put, Get, and Delete against the supplied
// draft settings without persisting them.
func TestContextPayloadStorage(ctx context.Context, setting operation_setting.ContextSetting) error {
	switch setting.EffectiveStorageMode() {
	case "s3":
		config, err := contextPayloadStoreConfigFromSetting(setting)
		if err != nil {
			return err
		}
		store, err := newS3ContextPayloadStore(config)
		if err != nil {
			return err
		}
		return store.Ping(ctx)
	case "local":
		store, err := newLocalContextPayloadStore(setting.EffectiveLocalDir(), setting.EffectiveS3KeyPrefix())
		if err != nil {
			return err
		}
		return store.Ping(ctx)
	default:
		return fmt.Errorf("context storage mode must be local or s3")
	}
}

// SetContextPayloadStoreForTest replaces the process store for tests and
// returns a restore function. Production code never calls this function.
func SetContextPayloadStoreForTest(store ContextPayloadStore) func() {
	contextPayloadStoreMu.Lock()
	previous := contextPayloadStoreTestOverride
	contextPayloadStoreTestOverride = store
	contextPayloadEnvelopeCacheStore.clear()
	contextCompactBlobCacheStore.clear()
	contextCompactKnownBlobs.clear()
	contextPayloadStoreMu.Unlock()
	return func() {
		contextPayloadStoreMu.Lock()
		contextPayloadStoreTestOverride = previous
		contextPayloadEnvelopeCacheStore.clear()
		contextCompactBlobCacheStore.clear()
		contextCompactKnownBlobs.clear()
		contextPayloadStoreMu.Unlock()
	}
}

type contextPayloadCacheEntry struct {
	envelope  ContextPayloadEnvelope
	expiresAt time.Time
	size      int
}

type contextPayloadEnvelopeCache struct {
	mu         sync.Mutex
	entries    map[string]contextPayloadCacheEntry
	order      []string
	totalBytes int
	maxEntries int
	maxBytes   int
}

func newContextPayloadCache() *contextPayloadEnvelopeCache {
	return newContextPayloadCacheWithLimits(contextPayloadCacheEntries, contextPayloadCacheMaxBytes)
}

func newContextPayloadCacheWithLimits(maxEntries int, maxBytes int) *contextPayloadEnvelopeCache {
	if maxEntries <= 0 {
		maxEntries = contextPayloadCacheEntries
	}
	if maxBytes <= 0 {
		maxBytes = contextPayloadCacheMaxBytes
	}
	return &contextPayloadEnvelopeCache{
		entries:    make(map[string]contextPayloadCacheEntry),
		maxEntries: maxEntries,
		maxBytes:   maxBytes,
	}
}

func (cache *contextPayloadEnvelopeCache) removeFromOrder(key string) {
	for index, candidate := range cache.order {
		if candidate != key {
			continue
		}
		copy(cache.order[index:], cache.order[index+1:])
		cache.order = cache.order[:len(cache.order)-1]
		return
	}
}

func (cache *contextPayloadEnvelopeCache) clear() {
	cache.mu.Lock()
	cache.entries = make(map[string]contextPayloadCacheEntry)
	cache.order = nil
	cache.totalBytes = 0
	cache.mu.Unlock()
}

func (cache *contextPayloadEnvelopeCache) evict(keys []string) {
	if len(keys) == 0 {
		return
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	for _, key := range keys {
		if entry, ok := cache.entries[key]; ok {
			cache.totalBytes -= entry.size
			delete(cache.entries, key)
			cache.removeFromOrder(key)
		}
	}
	if cache.totalBytes < 0 {
		cache.totalBytes = 0
	}
}

func (cache *contextPayloadEnvelopeCache) get(key string) (ContextPayloadEnvelope, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	entry, ok := cache.entries[key]
	if !ok {
		return ContextPayloadEnvelope{}, false
	}
	if time.Now().After(entry.expiresAt) {
		cache.totalBytes -= entry.size
		if cache.totalBytes < 0 {
			cache.totalBytes = 0
		}
		delete(cache.entries, key)
		cache.removeFromOrder(key)
		return ContextPayloadEnvelope{}, false
	}
	// Keep recently used entries at the end so eviction is true LRU.
	cache.removeFromOrder(key)
	cache.order = append(cache.order, key)
	return entry.envelope, true
}

func (cache *contextPayloadEnvelopeCache) set(key string, envelope ContextPayloadEnvelope) {
	size := len(envelope.Request) + len(envelope.Response) + len(envelope.ConversationJSON)
	if size > contextPayloadCacheMaxItemBytes || size > cache.maxBytes {
		return
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if existing, ok := cache.entries[key]; ok {
		cache.totalBytes -= existing.size
		cache.removeFromOrder(key)
	}
	cache.order = append(cache.order, key)
	cache.entries[key] = contextPayloadCacheEntry{envelope: envelope, expiresAt: time.Now().Add(contextPayloadCacheTTL), size: size}
	cache.totalBytes += size
	for len(cache.order) > 0 && (len(cache.entries) > cache.maxEntries || cache.totalBytes > cache.maxBytes) {
		oldest := cache.order[0]
		cache.order = cache.order[1:]
		if victim, ok := cache.entries[oldest]; ok {
			cache.totalBytes -= victim.size
			delete(cache.entries, oldest)
		}
	}
	if cache.totalBytes < 0 {
		cache.totalBytes = 0
	}
}

func loadContextPayloadEnvelope(ctx context.Context, record *model.ContextRecord, view model.ContextRecordView) (*ContextPayloadEnvelope, error) {
	if record == nil || strings.TrimSpace(record.PayloadObjectKey) == "" {
		return nil, fmt.Errorf("context payload object key is missing")
	}
	storageType := strings.ToLower(strings.TrimSpace(record.PayloadStorage))
	cacheKey := contextPayloadCacheKey(storageType, record.PayloadObjectKey)
	if cached, ok := contextPayloadEnvelopeCacheStore.get(cacheKey); ok {
		if cached.Version == 2 && view != model.ContextRecordViewRaw && strings.TrimSpace(cached.ConversationJSON) == "" {
			hydrated, err := HydrateContextPayloadEnvelope(ctx, nil, storageType, record, &cached, view)
			if err != nil {
				return nil, err
			}
			contextPayloadEnvelopeCacheStore.set(cacheKey, *hydrated)
			return hydrated, nil
		}
		return &cached, nil
	}
	store, err := currentContextPayloadStoreForStorage(storageType)
	if err != nil {
		return nil, err
	}
	raw, err := store.Get(ctx, record.PayloadObjectKey)
	if err != nil {
		return nil, err
	}
	envelope, err := DecodeContextPayload(raw, record.PayloadEncoding)
	if err != nil {
		return nil, err
	}
	hydrated, err := HydrateContextPayloadEnvelope(ctx, store, storageType, record, envelope, view)
	if err != nil {
		return nil, err
	}
	contextPayloadEnvelopeCacheStore.set(cacheKey, *hydrated)
	return hydrated, nil
}

// HydrateContextRecord fills all payload fields from the appropriate backend.
func HydrateContextRecord(ctx context.Context, record *model.ContextRecord) error {
	return HydrateContextRecordForView(ctx, record, model.ContextRecordViewFull)
}

// HydrateContextRecordForView fills only the payload fields needed by view.
func HydrateContextRecordForView(ctx context.Context, record *model.ContextRecord, view model.ContextRecordView) error {
	if record == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	switch strings.ToLower(strings.TrimSpace(record.PayloadStorage)) {
	case "", "db":
		return DecryptContextRecordForView(record, view)
	case "failed":
		return nil
	case "s3", "local":
		envelope, err := loadContextPayloadEnvelope(ctx, record, view)
		if err != nil {
			return err
		}
		if view != model.ContextRecordViewConversation {
			record.Request = envelope.Request
			record.Response = envelope.Response
		}
		if view != model.ContextRecordViewRaw {
			record.ConversationJSON = envelope.ConversationJSON
		}
		return nil
	default:
		return fmt.Errorf("unsupported context payload storage %q", record.PayloadStorage)
	}
}

// HydrateContextRecordsBatch hydrates records in-place, fetching remote S3
// payloads with bounded worker concurrency while preserving slice order.
func HydrateContextRecordsBatch(ctx context.Context, records []*model.ContextRecord, concurrency int) error {
	if len(records) == 0 {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	targets := make([]*model.ContextRecord, 0, len(records))
	for _, record := range records {
		if record == nil {
			continue
		}
		if !record.UsesObjectStorage() {
			if err := DecryptContextRecord(record); err != nil {
				return err
			}
			continue
		}
		if strings.TrimSpace(record.PayloadObjectKey) == "" {
			continue
		}
		targets = append(targets, record)
	}
	if len(targets) == 0 {
		return nil
	}
	if concurrency <= 0 {
		concurrency = 8
	}
	if concurrency > len(targets) {
		concurrency = len(targets)
	}
	group, groupCtx := errgroup.WithContext(ctx)
	group.SetLimit(concurrency)
	for _, record := range targets {
		record := record
		group.Go(func() error {
			if err := groupCtx.Err(); err != nil {
				return err
			}
			return HydrateContextRecord(groupCtx, record)
		})
	}
	return group.Wait()
}

func deleteContextPayloadObjects(_ context.Context, refs []model.ContextPayloadObjectRef) {
	if len(refs) == 0 {
		return
	}
	byStorage := make(map[string][]string)
	cacheKeys := make([]string, 0, len(refs))
	for _, ref := range refs {
		key := strings.TrimSpace(ref.Key)
		if key == "" {
			continue
		}
		storage := strings.ToLower(strings.TrimSpace(ref.Storage))
		if storage == "" {
			storage = "s3"
		}
		byStorage[storage] = append(byStorage[storage], key)
		cacheKeys = append(cacheKeys, contextPayloadCacheKey(storage, key))
	}
	if len(cacheKeys) == 0 {
		return
	}
	contextPayloadEnvelopeCacheStore.evict(cacheKeys)
	go func() {
		deleteCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		for storage, keys := range byStorage {
			store, err := currentContextPayloadStoreForStorage(storage)
			if err != nil {
				common.SysError(common.LogText("failed to initialize context payload store (%s) for deletion: %s", storage, err.Error()))
				continue
			}
			if err := store.DeleteBatch(deleteCtx, keys); err != nil {
				common.SysError(common.LogText("failed to delete context payload objects (%s): %s", storage, err.Error()))
			}
		}
	}()
}

func init() {
	model.RegisterContextRecordPayloadDeleteHook(deleteContextPayloadObjects)
}
