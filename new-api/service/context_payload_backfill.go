package service

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"golang.org/x/sync/errgroup"
	"gorm.io/gorm"
)

const (
	defaultContextBackfillBatchSize   = 100
	defaultContextBackfillDelay       = 100 * time.Millisecond
	defaultContextBackfillConcurrency = 8
)

// ContextPayloadBackfillOptions controls historical context payload migration
// and repack across database, local disk, and S3/R2 storage backends.
type ContextPayloadBackfillOptions struct {
	FromStorage  string
	ToStorage    string
	Repack       bool
	DeleteSource bool
	Compact      *bool
	BatchSize    int
	Delay        time.Duration
	Concurrency  int
	DryRun       bool
	Limit        int
	StartID      int
	Logf         func(format string, args ...any)
}

// ContextPayloadBackfillResult summarizes progress and outcomes of a backfill run.
type ContextPayloadBackfillResult struct {
	Scanned           int64
	Migrated          int64
	SkippedSmall      int64
	SkippedEmpty      int64
	SkippedConcurrent int64
	Failed            int64
	RawBytes          int64
	EncodedBytes      int64
	LastID            int
}

type resolvedBackfillPlan struct {
	FromStorage string
	ToStorage   string
	Repack      bool
	Compact     bool
}

func resolveBackfillPlan(cfg operation_setting.ContextSetting, opts ContextPayloadBackfillOptions) (resolvedBackfillPlan, error) {
	from := strings.ToLower(strings.TrimSpace(opts.FromStorage))
	to := strings.ToLower(strings.TrimSpace(opts.ToStorage))

	if !opts.Repack && from == "" && to == "" {
		if cfg.EffectiveStorageMode() != "s3" {
			return resolvedBackfillPlan{}, fmt.Errorf("context storage_mode is %q, expected \"s3\"", cfg.EffectiveStorageMode())
		}
		from = "db"
		to = "s3"
	} else if opts.Repack {
		if from == "" && to == "" {
			mode := cfg.EffectiveStorageMode()
			if mode != "s3" && mode != "local" {
				return resolvedBackfillPlan{}, fmt.Errorf("cannot repack context storage_mode %q; specify --migrate-context-from/--migrate-context-to as s3 or local", mode)
			}
			from = mode
			to = mode
		} else if from != "" && to == "" {
			to = from
		} else if from == "" && to != "" {
			from = to
		}
	} else {
		if from == "" {
			from = "db"
		}
		if to == "" {
			mode := cfg.EffectiveStorageMode()
			if mode != "s3" && mode != "local" {
				return resolvedBackfillPlan{}, fmt.Errorf("context storage_mode is %q; specify target storage s3 or local", mode)
			}
			to = mode
		}
	}

	switch from {
	case "db", "s3", "local":
	default:
		return resolvedBackfillPlan{}, fmt.Errorf("unsupported source storage %q (expected db, local, or s3)", from)
	}
	switch to {
	case "s3", "local":
	default:
		return resolvedBackfillPlan{}, fmt.Errorf("unsupported target storage %q (expected local or s3)", to)
	}
	if from == to && !opts.Repack {
		return resolvedBackfillPlan{}, fmt.Errorf("source and target storage are both %q without repack", from)
	}

	compact := cfg.S3CompactStorage
	if opts.Compact != nil {
		compact = *opts.Compact
	}
	return resolvedBackfillPlan{
		FromStorage: from,
		ToStorage:   to,
		Repack:      opts.Repack,
		Compact:     compact,
	}, nil
}

func validateBackfillStorageConfig(storage string, cfg operation_setting.ContextSetting) error {
	switch storage {
	case "db":
		return nil
	case "s3":
		storeCfg, err := contextPayloadStoreConfigFromSetting(cfg)
		if err != nil {
			return err
		}
		return validateContextPayloadStoreConfig(storeCfg)
	case "local":
		_, err := newLocalContextPayloadStore(cfg.EffectiveLocalDir(), cfg.EffectiveS3KeyPrefix())
		return err
	default:
		return fmt.Errorf("unsupported storage %q", storage)
	}
}

// BackfillContextRecordsToS3 migrates historical context_records rows between
// storage backends (defaulting to db -> s3) using keyset pagination and bounded
// concurrency.
func BackfillContextRecordsToS3(ctx context.Context, opts ContextPayloadBackfillOptions) (*ContextPayloadBackfillResult, error) {
	cfg := operation_setting.SnapshotContextSetting()
	plan, err := resolveBackfillPlan(cfg, opts)
	if err != nil {
		return nil, err
	}
	var srcStore ContextPayloadStore
	if plan.FromStorage == "s3" || plan.FromStorage == "local" {
		srcStore, err = currentContextPayloadStoreForStorage(plan.FromStorage)
		if err != nil {
			return nil, err
		}
	}
	dstStore, err := currentContextPayloadStoreForStorage(plan.ToStorage)
	if err != nil {
		return nil, err
	}
	return backfillContextRecordsWithStores(ctx, model.LOG_DB, srcStore, dstStore, cfg, opts)
}

func normalizeBackfillOptions(opts ContextPayloadBackfillOptions) ContextPayloadBackfillOptions {
	if opts.BatchSize <= 0 {
		opts.BatchSize = defaultContextBackfillBatchSize
	}
	if opts.Delay == 0 {
		opts.Delay = defaultContextBackfillDelay
	} else if opts.Delay < 0 {
		opts.Delay = 0
	}
	if opts.Concurrency <= 0 {
		opts.Concurrency = defaultContextBackfillConcurrency
	}
	if opts.StartID < 0 {
		opts.StartID = 0
	}
	if opts.Logf == nil {
		opts.Logf = func(format string, args ...any) {
			common.SysLog(fmt.Sprintf(format, args...))
		}
	}
	return opts
}

func backfillContextRecordsToS3WithDeps(
	ctx context.Context,
	db *gorm.DB,
	store ContextPayloadStore,
	cfg operation_setting.ContextSetting,
	opts ContextPayloadBackfillOptions,
) (*ContextPayloadBackfillResult, error) {
	return backfillContextRecordsWithStores(ctx, db, store, store, cfg, opts)
}

func backfillContextRecordsWithStores(
	ctx context.Context,
	db *gorm.DB,
	srcStore ContextPayloadStore,
	dstStore ContextPayloadStore,
	cfg operation_setting.ContextSetting,
	opts ContextPayloadBackfillOptions,
) (*ContextPayloadBackfillResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if db == nil {
		return nil, fmt.Errorf("log database is not initialized")
	}
	plan, err := resolveBackfillPlan(cfg, opts)
	if err != nil {
		return nil, err
	}
	if err := validateBackfillStorageConfig(plan.FromStorage, cfg); err != nil {
		return nil, err
	}
	if err := validateBackfillStorageConfig(plan.ToStorage, cfg); err != nil {
		return nil, err
	}

	opts = normalizeBackfillOptions(opts)
	if !opts.DryRun {
		if dstStore == nil {
			return nil, fmt.Errorf("target context payload store is nil")
		}
		if err := dstStore.Ping(ctx); err != nil {
			return nil, fmt.Errorf("%s preflight ping failed: %w", plan.ToStorage, err)
		}
		if (plan.FromStorage == "s3" || plan.FromStorage == "local") && srcStore == nil {
			return nil, fmt.Errorf("source context payload store is nil")
		}
		if srcStore != nil && srcStore != dstStore && (plan.FromStorage == "s3" || plan.FromStorage == "local") {
			if err := srcStore.Ping(ctx); err != nil {
				return nil, fmt.Errorf("%s source preflight ping failed: %w", plan.FromStorage, err)
			}
		}
	} else if (plan.FromStorage == "s3" || plan.FromStorage == "local") && srcStore == nil {
		return nil, fmt.Errorf("source context payload store is nil for dry-run")
	}

	result := &ContextPayloadBackfillResult{LastID: opts.StartID}
	lastID := opts.StartID
	inlineMaxBytes := cfg.EffectiveS3InlineMaxBytes()
	compression := cfg.EffectiveS3Compression()
	keyPrefix := cfg.EffectiveS3KeyPrefix()

	for {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		batchLimit := opts.BatchSize
		if opts.Limit > 0 {
			remaining := opts.Limit - int(result.Scanned)
			if remaining <= 0 {
				break
			}
			if batchLimit > remaining {
				batchLimit = remaining
			}
		}

		var batch []*model.ContextRecord
		query := db.WithContext(ctx).Model(&model.ContextRecord{})
		if plan.FromStorage == "db" {
			query = query.Where("id > ? AND payload_storage IN ?", lastID, []string{"", "db"})
		} else {
			query = query.Where("id > ? AND payload_storage = ?", lastID, plan.FromStorage)
		}
		if err := query.Order("id ASC").Limit(batchLimit).Find(&batch).Error; err != nil {
			return result, err
		}
		if len(batch) == 0 {
			break
		}

		workItems := make([]*model.ContextRecord, 0, len(batch))
		for _, rec := range batch {
			if rec == nil {
				continue
			}
			lastID = rec.Id
			result.LastID = rec.Id
			result.Scanned++
			if plan.FromStorage == "db" {
				if rec.Request == "" && rec.Response == "" && rec.ConversationJSON == "" {
					result.SkippedEmpty++
					continue
				}
			} else if strings.TrimSpace(rec.PayloadObjectKey) == "" {
				result.SkippedEmpty++
				continue
			}
			workItems = append(workItems, rec)
		}

		if len(workItems) > 0 {
			group, groupCtx := errgroup.WithContext(ctx)
			group.SetLimit(min(opts.Concurrency, len(workItems)))
			for _, rec := range workItems {
				rec := rec
				group.Go(func() error {
					if err := groupCtx.Err(); err != nil {
						return err
					}
					processBackfillRecordWithStores(
						groupCtx,
						db,
						srcStore,
						dstStore,
						plan,
						rec,
						compression,
						cfg.EncryptAtRest,
						inlineMaxBytes,
						keyPrefix,
						opts.DryRun,
						opts.DeleteSource,
						result,
						opts.Logf,
					)
					return nil
				})
			}
			if err := group.Wait(); err != nil {
				return result, err
			}
		}

		opts.Logf(
			"context storage migration batch done (%s->%s): last_id=%d scanned=%d migrated=%d skipped_small=%d skipped_empty=%d skipped_concurrent=%d failed=%d dry_run=%t",
			plan.FromStorage,
			plan.ToStorage,
			result.LastID,
			result.Scanned,
			result.Migrated,
			result.SkippedSmall,
			result.SkippedEmpty,
			result.SkippedConcurrent,
			result.Failed,
			opts.DryRun,
		)

		if opts.Limit > 0 && int(result.Scanned) >= opts.Limit {
			break
		}
		if len(batch) < batchLimit {
			break
		}
		if opts.Delay > 0 {
			timer := time.NewTimer(opts.Delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return result, ctx.Err()
			case <-timer.C:
			}
		}
	}

	opts.Logf(
		"context storage migration finished (%s->%s): last_id=%d scanned=%d migrated=%d skipped_small=%d skipped_empty=%d skipped_concurrent=%d failed=%d raw_bytes=%d encoded_bytes=%d dry_run=%t; space reclaim hint: PostgreSQL: VACUUM FULL context_records or pg_repack; SQLite: VACUUM",
		plan.FromStorage,
		plan.ToStorage,
		result.LastID,
		result.Scanned,
		result.Migrated,
		result.SkippedSmall,
		result.SkippedEmpty,
		result.SkippedConcurrent,
		result.Failed,
		result.RawBytes,
		result.EncodedBytes,
		opts.DryRun,
	)
	return result, nil
}

// processBackfillRecord preserves the db->s3 helper signature for existing unit tests.
func processBackfillRecord(
	ctx context.Context,
	db *gorm.DB,
	store ContextPayloadStore,
	rec *model.ContextRecord,
	compression string,
	encryptAtRest bool,
	inlineMaxBytes int,
	keyPrefix string,
	dryRun bool,
	result *ContextPayloadBackfillResult,
	logf func(format string, args ...any),
) {
	processBackfillRecordWithStores(
		ctx,
		db,
		store,
		store,
		resolvedBackfillPlan{FromStorage: "db", ToStorage: "s3", Compact: false},
		rec,
		compression,
		encryptAtRest,
		inlineMaxBytes,
		keyPrefix,
		dryRun,
		false,
		result,
		logf,
	)
}

func processBackfillRecordWithStores(
	ctx context.Context,
	db *gorm.DB,
	srcStore ContextPayloadStore,
	dstStore ContextPayloadStore,
	plan resolvedBackfillPlan,
	rec *model.ContextRecord,
	compression string,
	encryptAtRest bool,
	inlineMaxBytes int,
	keyPrefix string,
	dryRun bool,
	deleteSource bool,
	result *ContextPayloadBackfillResult,
	logf func(format string, args ...any),
) {
	oldKey := rec.PayloadObjectKey

	if plan.FromStorage == "db" {
		// Decrypt legacy DB-encrypted rows before sizing and re-encoding so nothing is double-encrypted.
		if rec.Encrypted {
			if err := DecryptContextRecord(rec); err != nil {
				atomic.AddInt64(&result.Failed, 1)
				logf("context backfill failed decrypting record id=%d request_id=%s: %v", rec.Id, rec.RequestId, err)
				return
			}
			rec.Encrypted = false
		}
		rawSize := int64(contextRecordPayloadSize(rec))
		if rawSize <= int64(inlineMaxBytes) {
			atomic.AddInt64(&result.SkippedSmall, 1)
			return
		}
	} else {
		getCtx, getCancel := context.WithTimeout(ctx, 15*time.Second)
		raw, err := srcStore.Get(getCtx, oldKey)
		getCancel()
		if err != nil {
			atomic.AddInt64(&result.Failed, 1)
			logf("context backfill failed reading source object id=%d key=%s: %v", rec.Id, oldKey, err)
			return
		}
		env, err := DecodeContextPayload(raw, rec.PayloadEncoding)
		if err != nil {
			atomic.AddInt64(&result.Failed, 1)
			logf("context backfill failed decoding source object id=%d key=%s: %v", rec.Id, oldKey, err)
			return
		}
		hydratedEnv, err := HydrateContextPayloadEnvelope(ctx, srcStore, plan.FromStorage, rec, env, model.ContextRecordViewFull)
		if err != nil {
			atomic.AddInt64(&result.Failed, 1)
			logf("context backfill failed hydrating source object id=%d key=%s: %v", rec.Id, oldKey, err)
			return
		}
		rec.Request = hydratedEnv.Request
		rec.Response = hydratedEnv.Response
		rec.ConversationJSON = hydratedEnv.ConversationJSON
		rec.Encrypted = false
		if rec.Request == "" && rec.Response == "" && rec.ConversationJSON == "" {
			atomic.AddInt64(&result.SkippedEmpty, 1)
			return
		}
	}

	rawSize := int64(contextRecordPayloadSize(rec))
	if dryRun {
		estimateRec := *rec
		if plan.Compact {
			estimateRec.Response = compactSSEResponse(estimateRec.Response, estimateRec.IsStream)
		}
		encoded, _, err := EncodeContextPayload(&estimateRec, compression, encryptAtRest)
		if err != nil {
			atomic.AddInt64(&result.Failed, 1)
			logf("context backfill dry-run failed encoding record id=%d request_id=%s: %v", rec.Id, rec.RequestId, err)
			return
		}
		atomic.AddInt64(&result.Migrated, 1)
		atomic.AddInt64(&result.RawBytes, rawSize)
		atomic.AddInt64(&result.EncodedBytes, int64(len(encoded)))
		return
	}

	encoded, encoding, err := CompactAndStoreContextPayload(ctx, dstStore, plan.ToStorage, rec, keyPrefix, compression, encryptAtRest, plan.Compact)
	if err != nil {
		atomic.AddInt64(&result.Failed, 1)
		logf("context backfill failed encoding record id=%d request_id=%s: %v", rec.Id, rec.RequestId, err)
		return
	}
	encodedSize := int64(len(encoded))

	keyRec := *rec
	if strings.TrimSpace(keyRec.RequestId) == "" {
		keyRec.RequestId = fmt.Sprintf("id-%d", rec.Id)
	}
	key, err := BuildContextPayloadObjectKey(&keyRec, keyPrefix)
	if err != nil {
		atomic.AddInt64(&result.Failed, 1)
		logf("context backfill failed building object key id=%d: %v", rec.Id, err)
		return
	}

	putCtx, putCancel := context.WithTimeout(ctx, 15*time.Second)
	err = dstStore.Put(putCtx, key, encoded, "application/octet-stream")
	putCancel()
	if err != nil {
		atomic.AddInt64(&result.Failed, 1)
		logf("context backfill failed uploading record id=%d key=%s: %v", rec.Id, key, err)
		return
	}

	query := db.WithContext(ctx).Model(&model.ContextRecord{})
	if plan.FromStorage == "db" {
		query = query.Where("id = ? AND payload_storage IN ?", rec.Id, []string{"", "db"})
	} else if plan.Repack && plan.FromStorage == plan.ToStorage {
		query = query.Where("id = ? AND payload_storage = ? AND payload_object_key = ?", rec.Id, plan.FromStorage, oldKey)
	} else {
		query = query.Where("id = ? AND payload_storage = ?", rec.Id, plan.FromStorage)
	}

	res := query.Updates(map[string]any{
		"payload_storage":    plan.ToStorage,
		"payload_object_key": key,
		"payload_encoding":   encoding,
		"request":            "",
		"response":           "",
		"conversation_json":  "",
		"encrypted":          false,
	})
	if res.Error != nil {
		deleteBackfillOrphanObject(dstStore, key, logf)
		atomic.AddInt64(&result.Failed, 1)
		logf("context backfill failed updating DB record id=%d: %v", rec.Id, res.Error)
		return
	}
	if res.RowsAffected == 0 {
		deleteBackfillOrphanObject(dstStore, key, logf)
		atomic.AddInt64(&result.SkippedConcurrent, 1)
		return
	}

	if oldKey != "" && (plan.FromStorage == "s3" || plan.FromStorage == "local") {
		contextPayloadEnvelopeCacheStore.evict([]string{contextPayloadCacheKey(plan.FromStorage, oldKey)})
		if deleteSource && srcStore != nil && oldKey != key {
			delCtx, delCancel := context.WithTimeout(context.Background(), 10*time.Second)
			if delErr := srcStore.DeleteBatch(delCtx, []string{oldKey}); delErr != nil {
				logf("context backfill warning: failed deleting source object id=%d key=%s: %v", rec.Id, oldKey, delErr)
			}
			delCancel()
		}
	}

	atomic.AddInt64(&result.Migrated, 1)
	atomic.AddInt64(&result.RawBytes, rawSize)
	atomic.AddInt64(&result.EncodedBytes, encodedSize)
}

func deleteBackfillOrphanObject(store ContextPayloadStore, key string, logf func(format string, args ...any)) {
	if store == nil || strings.TrimSpace(key) == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := store.DeleteBatch(ctx, []string{key}); err != nil {
		logf("context backfill failed cleaning up orphan object key=%s: %v", key, err)
	}
}
