package service

import (
	"context"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"golang.org/x/sync/errgroup"
)

const (
	rawContextMaxQueuedRecords = 1024
	rawContextMaxQueuedBytes   = 64 << 20
	rawContextBatchSize        = 64
	rawContextFlushInterval    = 200 * time.Millisecond
)

type rawContextWriter struct {
	mu          sync.Mutex
	lifecycleMu sync.Mutex
	flushMu     sync.Mutex

	queue       []*model.ContextRecord
	queuedBytes int

	running  bool
	stopping bool
	notifyCh chan struct{}
	flushCh  chan chan error
	stopCh   chan struct{}
	doneCh   chan struct{}
}

var defaultRawContextWriter = &rawContextWriter{}

func init() {
	model.RegisterContextRecordFlushHook(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = FlushRawContextWriter(ctx)
	})
}

func estimateContextRecordBytes(record *model.ContextRecord) int {
	if record == nil {
		return 0
	}
	return 256 +
		len(record.Request) +
		len(record.Response) +
		len(record.ConversationJSON) +
		len(record.SearchText) +
		len(record.PreviewText) +
		len(record.RiskSummary)
}

func enqueueRawContextRecord(record *model.ContextRecord) {
	if record == nil {
		return
	}
	defaultRawContextWriter.enqueue(record)
}

func (w *rawContextWriter) enqueue(record *model.ContextRecord) {
	recBytes := estimateContextRecordBytes(record)

	w.mu.Lock()
	if w.stopping {
		w.mu.Unlock()
		if err := persistRawContextBatch(context.Background(), []*model.ContextRecord{record}); err != nil {
			common.SysError(common.LogText("failed to record raw context (request_id=%s): %s", record.RequestId, err.Error()))
		}
		return
	}
	if len(w.queue) == 0 && recBytes > rawContextMaxQueuedBytes {
		w.mu.Unlock()
		if err := persistRawContextBatch(context.Background(), []*model.ContextRecord{record}); err != nil {
			common.SysError(common.LogText("failed to record raw context (request_id=%s): %s", record.RequestId, err.Error()))
		}
		return
	}
	if len(w.queue) >= rawContextMaxQueuedRecords || (len(w.queue) > 0 && w.queuedBytes+recBytes > rawContextMaxQueuedBytes) {
		w.mu.Unlock()
		common.SysError(common.LogText("raw context writer queue full; dropping snapshot (request_id=%s)", record.RequestId))
		return
	}

	w.queue = append(w.queue, record)
	w.queuedBytes += recBytes

	if !w.running {
		w.running = true
		w.notifyCh = make(chan struct{}, 1)
		w.flushCh = make(chan chan error)
		w.stopCh = make(chan struct{})
		w.doneCh = make(chan struct{})
		go w.run(w.notifyCh, w.flushCh, w.stopCh, w.doneCh)
	}
	notifyCh := w.notifyCh
	shouldNotify := len(w.queue) >= rawContextBatchSize
	w.mu.Unlock()

	if shouldNotify && notifyCh != nil {
		select {
		case notifyCh <- struct{}{}:
		default:
		}
	}
}

func (w *rawContextWriter) popBatchLocked() []*model.ContextRecord {
	if len(w.queue) == 0 {
		return nil
	}
	n := min(len(w.queue), rawContextBatchSize)
	batch := make([]*model.ContextRecord, n)
	copy(batch, w.queue[:n])
	clear(w.queue[:n])
	w.queue = w.queue[n:]
	if len(w.queue) == 0 {
		w.queue = nil
		w.queuedBytes = 0
	} else {
		for _, item := range batch {
			w.queuedBytes -= estimateContextRecordBytes(item)
		}
		if w.queuedBytes < 0 {
			w.queuedBytes = 0
		}
	}
	return batch
}

func encryptContextRecordForDatabase(record *model.ContextRecord) error {
	if record == nil {
		return nil
	}
	if record.Encrypted {
		record.PayloadStorage = "db"
		record.PayloadObjectKey = ""
		record.PayloadEncoding = ""
		record.PayloadNeedsEncryption = false
		return nil
	}
	if record.PayloadNeedsEncryption {
		var err error
		if record.Request != "" {
			record.Request, err = common.EncryptSecret(record.Request)
		}
		if err == nil && record.Response != "" {
			record.Response, err = common.EncryptSecret(record.Response)
		}
		if err == nil && record.ConversationJSON != "" {
			record.ConversationJSON, err = common.EncryptSecret(record.ConversationJSON)
		}
		if err != nil {
			return err
		}
		record.Encrypted = true
	}
	record.PayloadStorage = "db"
	record.PayloadObjectKey = ""
	record.PayloadEncoding = ""
	record.PayloadNeedsEncryption = false
	return nil
}

func markContextRecordStorageFailure(record *model.ContextRecord) {
	if record == nil {
		return
	}
	record.Request = ""
	record.Response = ""
	record.ConversationJSON = ""
	record.PayloadStorage = "failed"
	record.PayloadObjectKey = ""
	record.PayloadEncoding = ""
	record.Encrypted = false
	record.PayloadNeedsEncryption = false
}

func contextRecordPayloadSize(record *model.ContextRecord) int {
	if record == nil {
		return 0
	}
	return len(record.Request) + len(record.Response) + len(record.ConversationJSON)
}

func prepareContextRecordsForStorage(ctx context.Context, batch []*model.ContextRecord) ([]string, ContextPayloadStore) {
	if ctx == nil {
		ctx = context.Background()
	}
	setting := operation_setting.SnapshotContextSetting()
	for _, record := range batch {
		if record != nil {
			record.PayloadStorage = "db"
			if !record.Encrypted {
				record.PayloadNeedsEncryption = setting.EncryptAtRest
			}
		}
	}
	if !setting.UsesExternalStorage() {
		for _, record := range batch {
			if err := encryptContextRecordForDatabase(record); err != nil {
				common.SysError(common.LogText("failed to encrypt raw context for database (request_id=%s): %s", record.RequestId, err.Error()))
				markContextRecordStorageFailure(record)
			}
		}
		return nil, nil
	}

	storageType := setting.EffectiveStorageMode()
	store, storeErr := currentContextPayloadStoreForStorage(storageType)
	if storeErr != nil {
		for _, record := range batch {
			if record == nil || contextRecordPayloadSize(record) <= setting.EffectiveS3InlineMaxBytes() {
				if record != nil {
					if err := encryptContextRecordForDatabase(record); err != nil {
						common.SysError(common.LogText("failed to prepare inline raw context (request_id=%s): %s", record.RequestId, err.Error()))
						markContextRecordStorageFailure(record)
					}
				}
				continue
			}
			if setting.S3FallbackToDb {
				if err := encryptContextRecordForDatabase(record); err != nil {
					common.SysError(common.LogText("failed to fall back raw context to database (request_id=%s): %s", record.RequestId, err.Error()))
					markContextRecordStorageFailure(record)
				}
			} else {
				markContextRecordStorageFailure(record)
				common.SysError(common.LogText("context payload store unavailable; dropping payload (request_id=%s): %s", record.RequestId, storeErr.Error()))
			}
		}
		return nil, nil
	}

	uploadedKeys := make([]string, 0, len(batch))
	var uploadedMu sync.Mutex
	group, groupCtx := errgroup.WithContext(ctx)
	semaphore := make(chan struct{}, 12)
	for _, record := range batch {
		record := record
		if record == nil || record.Encrypted || contextRecordPayloadSize(record) <= setting.EffectiveS3InlineMaxBytes() {
			if record != nil {
				if err := encryptContextRecordForDatabase(record); err != nil {
					common.SysError(common.LogText("failed to prepare inline raw context (request_id=%s): %s", record.RequestId, err.Error()))
					markContextRecordStorageFailure(record)
				}
			}
			continue
		}
		group.Go(func() error {
			select {
			case semaphore <- struct{}{}:
			case <-groupCtx.Done():
				if setting.S3FallbackToDb {
					if fallbackErr := encryptContextRecordForDatabase(record); fallbackErr != nil {
						markContextRecordStorageFailure(record)
					}
				} else {
					markContextRecordStorageFailure(record)
				}
				return nil
			}
			defer func() { <-semaphore }()

			encoded, encoding, err := CompactAndStoreContextPayload(
				groupCtx,
				store,
				storageType,
				record,
				setting.EffectiveS3KeyPrefix(),
				setting.EffectiveS3Compression(),
				setting.EncryptAtRest,
				setting.S3CompactStorage,
			)
			if err == nil {
				key, keyErr := BuildContextPayloadObjectKey(record, setting.EffectiveS3KeyPrefix())
				err = keyErr
				if err == nil {
					putCtx, cancel := context.WithTimeout(groupCtx, 8*time.Second)
					err = store.Put(putCtx, key, encoded, "application/octet-stream")
					cancel()
				}
				if err == nil {
					record.Request = ""
					record.Response = ""
					record.ConversationJSON = ""
					record.PayloadStorage = storageType
					record.PayloadObjectKey = key
					record.PayloadEncoding = encoding
					record.Encrypted = false
					record.PayloadNeedsEncryption = false
					uploadedMu.Lock()
					uploadedKeys = append(uploadedKeys, key)
					uploadedMu.Unlock()
					return nil
				}
			}
			if setting.S3FallbackToDb {
				if fallbackErr := encryptContextRecordForDatabase(record); fallbackErr != nil {
					common.SysError(common.LogText("failed to fall back raw context to database (request_id=%s): %s", record.RequestId, fallbackErr.Error()))
					markContextRecordStorageFailure(record)
				} else {
					common.SysError(common.LogText("context payload upload failed; used database fallback (request_id=%s): %s", record.RequestId, err.Error()))
				}
			} else {
				markContextRecordStorageFailure(record)
				common.SysError(common.LogText("context payload upload failed; dropped payload (request_id=%s): %s", record.RequestId, err.Error()))
			}
			return nil
		})
	}
	_ = group.Wait()
	return uploadedKeys, store
}

func deleteUploadedContextPayloads(store ContextPayloadStore, keys []string) {
	if store == nil || len(keys) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := store.DeleteBatch(ctx, keys); err != nil {
		common.SysError(common.LogText("failed to delete uploaded context payloads after database failure: %s", err.Error()))
	}
}

func persistRawContextBatch(ctx context.Context, batch []*model.ContextRecord) error {
	uploadedKeys, store := prepareContextRecordsForStorage(ctx, batch)
	if err := model.CreateContextRecordsBatch(batch); err != nil {
		deleteUploadedContextPayloads(store, uploadedKeys)
		return err
	}
	return nil
}

func (w *rawContextWriter) flushAll(ctx context.Context) error {
	w.flushMu.Lock()
	defer w.flushMu.Unlock()
	if ctx == nil {
		ctx = context.Background()
	}

	var firstErr error
	for {
		w.mu.Lock()
		batch := w.popBatchLocked()
		w.mu.Unlock()
		if len(batch) == 0 {
			return firstErr
		}
		if err := persistRawContextBatch(ctx, batch); err != nil {
			if firstErr == nil {
				firstErr = err
			}
			common.SysError(common.LogText("failed to flush raw context batch (%d records): %s", len(batch), err.Error()))
		}
	}
}

func (w *rawContextWriter) run(
	notifyCh <-chan struct{},
	flushCh <-chan chan error,
	stopCh <-chan struct{},
	doneCh chan struct{},
) {
	ticker := time.NewTicker(rawContextFlushInterval)
	defer func() {
		ticker.Stop()
		_ = w.flushAll(context.Background())
		w.mu.Lock()
		w.running = false
		w.stopping = false
		w.mu.Unlock()
		close(doneCh)
	}()

	for {
		select {
		case <-notifyCh:
			_ = w.flushAll(context.Background())
		case <-ticker.C:
			_ = w.flushAll(context.Background())
		case resp := <-flushCh:
			resp <- w.flushAll(context.Background())
		case <-stopCh:
			return
		}
	}
}

// FlushRawContextWriter synchronously drains all queued raw context records to
// the log database.
func FlushRawContextWriter(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	return defaultRawContextWriter.flush(ctx)
}

func (w *rawContextWriter) flush(ctx context.Context) error {
	w.mu.Lock()
	if !w.running {
		hasQueued := len(w.queue) > 0
		w.mu.Unlock()
		if !hasQueued {
			return nil
		}
		return w.flushAll(ctx)
	}
	flushCh := w.flushCh
	doneCh := w.doneCh
	w.mu.Unlock()

	resp := make(chan error, 1)
	select {
	case flushCh <- resp:
	case <-doneCh:
		return w.flushAll(ctx)
	case <-ctx.Done():
		return ctx.Err()
	}

	select {
	case err := <-resp:
		return err
	case <-doneCh:
		return w.flushAll(ctx)
	case <-ctx.Done():
		return ctx.Err()
	}
}

// StopRawContextWriter flushes any buffered raw context records and stops the
// background worker cleanly during server shutdown.
func StopRawContextWriter(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	defaultRawContextWriter.stop(ctx)
}

func (w *rawContextWriter) stop(ctx context.Context) {
	w.lifecycleMu.Lock()
	defer w.lifecycleMu.Unlock()

	w.mu.Lock()
	if !w.running {
		hasQueued := len(w.queue) > 0
		w.mu.Unlock()
		if hasQueued {
			_ = w.flushAll(context.Background())
		}
		return
	}
	w.stopping = true
	stopCh := w.stopCh
	doneCh := w.doneCh
	w.mu.Unlock()

	close(stopCh)

	select {
	case <-doneCh:
	case <-ctx.Done():
	}
}
