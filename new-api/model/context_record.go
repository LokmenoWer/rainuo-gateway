package model

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

const (
	ContextRiskClean   = "clean"
	ContextRiskLow     = "low"
	ContextRiskMedium  = "medium"
	ContextRiskHigh    = "high"
	ContextRiskBlocked = "blocked"

	ContextReviewNone      = "none"
	ContextReviewPending   = "pending"
	ContextReviewApproved  = "approved"
	ContextReviewViolation = "violation"
)

// ContextRecordView selects which payload columns are projected when loading a
// single raw context snapshot.
type ContextRecordView string

const (
	ContextRecordViewFull         ContextRecordView = ""
	ContextRecordViewConversation ContextRecordView = "conversation"
	ContextRecordViewRaw          ContextRecordView = "raw"
)

// ContextConversationState summarizes whether a record's stored
// conversation_json can be rendered directly without falling back to raw data.
type ContextConversationState string

const (
	ContextConversationStateAvailable ContextConversationState = "available"
	ContextConversationStateMissing   ContextConversationState = "missing"
	ContextConversationStateInvalid   ContextConversationState = "invalid"
)

const (
	maxJSSafeContextRecordID int64 = (1 << 53) - 1
	contextRecordBatchSize         = 64
	contextRecordStreamBatch       = 200
)

var (
	lastClickHouseContextRecordID  atomic.Int64
	contextRecordFlushHookMu       sync.RWMutex
	contextRecordFlushHook         func()
	contextRecordObjectDeleteHook  func(ctx context.Context, keys []string)
	contextRecordPayloadDeleteHook func(ctx context.Context, refs []ContextPayloadObjectRef)
)

// ContextPayloadObjectRef identifies one externally stored context payload object.
type ContextPayloadObjectRef struct {
	Storage string
	Key     string
}

// RegisterContextRecordFlushHook registers a callback invoked before reading or
// deleting context records so queued records become immediately visible.
func RegisterContextRecordFlushHook(fn func()) {
	contextRecordFlushHookMu.Lock()
	contextRecordFlushHook = fn
	contextRecordFlushHookMu.Unlock()
}

// RegisterContextRecordObjectDeleteHook registers a callback invoked after
// context rows carrying S3 payloads have been deleted. The model package keeps
// the callback abstract so storage implementations do not create a dependency
// cycle.
func RegisterContextRecordObjectDeleteHook(fn func(ctx context.Context, keys []string)) {
	contextRecordFlushHookMu.Lock()
	contextRecordObjectDeleteHook = fn
	contextRecordFlushHookMu.Unlock()
}

// RegisterContextRecordPayloadDeleteHook registers a callback invoked after
// context rows carrying external ("s3" or "local") payloads have been deleted.
func RegisterContextRecordPayloadDeleteHook(fn func(ctx context.Context, refs []ContextPayloadObjectRef)) {
	contextRecordFlushHookMu.Lock()
	contextRecordPayloadDeleteHook = fn
	contextRecordFlushHookMu.Unlock()
}

func invokeContextRecordPayloadDeleteHook(ctx context.Context, refs []ContextPayloadObjectRef) {
	if len(refs) == 0 {
		return
	}
	contextRecordFlushHookMu.RLock()
	payloadFn := contextRecordPayloadDeleteHook
	legacyFn := contextRecordObjectDeleteHook
	contextRecordFlushHookMu.RUnlock()
	if payloadFn != nil {
		payloadFn(ctx, refs)
	}
	if legacyFn != nil {
		var s3Keys []string
		for _, ref := range refs {
			if strings.EqualFold(strings.TrimSpace(ref.Storage), "s3") && strings.TrimSpace(ref.Key) != "" {
				s3Keys = append(s3Keys, ref.Key)
			}
		}
		if len(s3Keys) > 0 {
			legacyFn(ctx, s3Keys)
		}
	}
}

func invokeContextRecordFlushHook() {
	contextRecordFlushHookMu.RLock()
	fn := contextRecordFlushHook
	contextRecordFlushHookMu.RUnlock()
	if fn != nil {
		fn()
	}
}

func nextClickHouseContextRecordID() int {
	nowBase := time.Now().UnixMilli() * 1000
	for {
		prev := lastClickHouseContextRecordID.Load()
		next := nowBase
		if next <= prev {
			next = prev + 1
		}
		if next > maxJSSafeContextRecordID {
			next = (next % maxJSSafeContextRecordID) + 1
		}
		if lastClickHouseContextRecordID.CompareAndSwap(prev, next) {
			return int(next)
		}
	}
}

// ContextRecord keeps the raw payloads, extracted conversation summary, and
// compliance metadata of one relay request. Request holds the body as received
// by the gateway, Response holds the bytes written to the client (a JSON
// object, or concatenated SSE/WebSocket frames).
//
// Long-form text columns (Request, Response, ConversationJSON, SearchText,
// RiskSummary) omit `type:text` and `default:”` so MySQL maps them to LONGTEXT
// (avoiding Error 1101) while PostgreSQL and SQLite map them to TEXT.
type ContextRecord struct {
	Id                     int    `json:"id" gorm:"primaryKey"`
	RequestId              string `json:"request_id" gorm:"type:varchar(64);index:idx_context_request_id"`
	UpstreamRequestId      string `json:"upstream_request_id" gorm:"type:varchar(128);index:idx_context_upstream_req_id;default:''"`
	SessionId              string `json:"session_id" gorm:"type:varchar(128);index:idx_context_session_id;default:''"`
	ChannelId              int    `json:"channel_id" gorm:"index;default:0"`
	Ip                     string `json:"ip" gorm:"type:varchar(64);index;default:''"`
	RelayFormat            string `json:"relay_format" gorm:"type:varchar(32);default:''"`
	UserId                 int    `json:"user_id" gorm:"index"`
	Username               string `json:"username" gorm:"type:varchar(64);index;default:''"`
	TokenId                int    `json:"token_id" gorm:"index;default:0"`
	TokenName              string `json:"token_name" gorm:"type:varchar(255);default:''"`
	ModelName              string `json:"model_name" gorm:"type:varchar(255);default:''"`
	CreatedAt              int64  `json:"created_at" gorm:"bigint;index"`
	Request                string `json:"request"`
	Response               string `json:"response"`
	ConversationJSON       string `json:"conversation_json"`
	PreviewText            string `json:"preview_text" gorm:"type:varchar(512);default:''"`
	SearchText             string `json:"-" gorm:"column:search_text"`
	RequestBytes           int    `json:"request_bytes" gorm:"default:0"`
	ResponseBytes          int    `json:"response_bytes" gorm:"default:0"`
	MediaStripped          int    `json:"media_stripped" gorm:"default:0"`
	Encrypted              bool   `json:"encrypted"`
	Truncated              bool   `json:"truncated"`
	Status                 int    `json:"status" gorm:"index;default:0"`
	IsStream               bool   `json:"is_stream"`
	RiskLevel              string `json:"risk_level" gorm:"type:varchar(16);index;default:'clean'"`
	RiskTags               string `json:"risk_tags" gorm:"type:varchar(512);default:''"`
	RiskSummary            string `json:"risk_summary"`
	ReviewStatus           string `json:"review_status" gorm:"type:varchar(16);index;default:'none'"`
	ReviewedBy             string `json:"reviewed_by" gorm:"type:varchar(64);default:''"`
	ReviewedAt             int64  `json:"reviewed_at" gorm:"bigint;default:0"`
	ReviewNote             string `json:"review_note" gorm:"type:varchar(512);default:''"`
	PayloadStorage         string `json:"payload_storage" gorm:"type:varchar(16);index;default:''"`
	PayloadObjectKey       string `json:"payload_object_key" gorm:"type:varchar(512);default:''"`
	PayloadEncoding        string `json:"payload_encoding" gorm:"type:varchar(32);default:''"`
	PayloadNeedsEncryption bool   `json:"-" gorm:"-"`
}

// TableName keeps the GORM name in sync with the ClickHouse DDL below.
func (ContextRecord) TableName() string {
	return "context_records"
}

// UsesExternalStorage reports whether the record's payloads are stored in external storage ("s3" or "local").
func (r *ContextRecord) UsesExternalStorage() bool {
	if r == nil {
		return false
	}
	storage := strings.ToLower(strings.TrimSpace(r.PayloadStorage))
	return storage == "s3" || storage == "local"
}

// UsesObjectStorage reports whether the record's payloads are stored in external object/file storage.
func (r *ContextRecord) UsesObjectStorage() bool {
	return r.UsesExternalStorage()
}

// ContextRecordFilter narrows a raw context query. UserId 0 means every user,
// which only the administrator scope may request.
type ContextRecordFilter struct {
	UserId            int
	Username          string
	TokenId           int
	TokenName         string
	ModelName         string
	RequestId         string
	UpstreamRequestId string
	SessionId         string
	ChannelId         int
	Ip                string
	Keyword           string
	RiskLevel         string
	ReviewStatus      string
	Status            string
	Truncated         *bool
	OmitBody          bool
	StartTimestamp    int64
	EndTimestamp      int64
}

func clickHouseContextRecordCreateTableSQL(ttlDays int) string {
	return fmt.Sprintf(`CREATE TABLE IF NOT EXISTS context_records (
		id Int64 DEFAULT 0, request_id String DEFAULT '', upstream_request_id String DEFAULT '',
		session_id String DEFAULT '', channel_id Int64 DEFAULT 0, ip String DEFAULT '', relay_format String DEFAULT '',
		user_id Int64 DEFAULT 0, username String DEFAULT '', token_id Int64 DEFAULT 0,
		token_name String DEFAULT '', model_name String DEFAULT '', created_at Int64 DEFAULT 0,
		request String DEFAULT '', response String DEFAULT '', conversation_json String DEFAULT '',
		preview_text String DEFAULT '', search_text String DEFAULT '',
		request_bytes Int32 DEFAULT 0, response_bytes Int32 DEFAULT 0, media_stripped Int32 DEFAULT 0,
		encrypted UInt8 DEFAULT 0, truncated UInt8 DEFAULT 0,
		status Int32 DEFAULT 0, is_stream UInt8 DEFAULT 0,
		risk_level String DEFAULT 'clean', risk_tags String DEFAULT '', risk_summary String DEFAULT '',
		review_status String DEFAULT 'none', reviewed_by String DEFAULT '', reviewed_at Int64 DEFAULT 0,
		review_note String DEFAULT '', payload_storage String DEFAULT '',
		payload_object_key String DEFAULT '', payload_encoding String DEFAULT ''
	) ENGINE = MergeTree()
	PARTITION BY toYYYYMM(toDateTime(created_at))
	ORDER BY (created_at, request_id)%s`, clickHouseLogTTLClause(ttlDays))
}

// MigrateContextRecords also supports an independently configured ClickHouse
// log store. Retention follows the usage logs through DeleteOldLogBatch and
// ClickHouse table TTL.
func MigrateContextRecords() error {
	if LOG_DB == nil {
		return nil
	}
	if !common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		if err := LOG_DB.AutoMigrate(&ContextRecord{}); err != nil {
			return err
		}
		if common.UsingLogDatabase(common.DatabaseTypePostgreSQL) {
			ensurePostgreSQLContextRecordTrgmIndexes(LOG_DB)
		}
		return nil
	}
	ttlDays := clickHouseLogTTLDays()
	if err := LOG_DB.Exec(clickHouseContextRecordCreateTableSQL(ttlDays)).Error; err != nil {
		return err
	}
	for _, stmt := range []string{
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS upstream_request_id String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS session_id String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS channel_id Int64 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS ip String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS relay_format String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS username String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS token_id Int64 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS conversation_json String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS preview_text String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS search_text String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS request_bytes Int32 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS response_bytes Int32 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS media_stripped Int32 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS encrypted UInt8 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS risk_level String DEFAULT 'clean'",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS risk_tags String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS risk_summary String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS review_status String DEFAULT 'none'",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS reviewed_by String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS reviewed_at Int64 DEFAULT 0",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS review_note String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS payload_storage String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS payload_object_key String DEFAULT ''",
		"ALTER TABLE context_records ADD COLUMN IF NOT EXISTS payload_encoding String DEFAULT ''",
	} {
		if err := LOG_DB.Exec(stmt).Error; err != nil {
			return err
		}
	}
	return syncClickHouseTableTTL("context_records", ttlDays)
}

func ensurePostgreSQLContextRecordTrgmIndexes(db *gorm.DB) {
	if db == nil {
		return
	}
	for _, stmt := range []string{
		"CREATE EXTENSION IF NOT EXISTS pg_trgm",
		"CREATE INDEX IF NOT EXISTS idx_context_records_search_text_trgm ON context_records USING gin (lower(search_text) gin_trgm_ops)",
		"CREATE INDEX IF NOT EXISTS idx_context_records_preview_text_trgm ON context_records USING gin (lower(preview_text) gin_trgm_ops)",
	} {
		if err := db.Exec(stmt).Error; err != nil {
			common.SysLog(common.LogText("warning: PostgreSQL pg_trgm index setup failed (%s): %v", stmt, err))
		}
	}
}

func clampUTF8Bytes(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	end := maxBytes
	for end > 0 && !utf8.RuneStart(s[end]) {
		end--
	}
	return s[:end]
}

func normalizeContextRecord(record *ContextRecord) {
	if record.CreatedAt == 0 {
		record.CreatedAt = common.GetTimestamp()
	}
	if record.RiskLevel == "" {
		record.RiskLevel = ContextRiskClean
	}
	if record.ReviewStatus == "" {
		record.ReviewStatus = ContextReviewNone
	}
	record.RequestId = clampUTF8Bytes(record.RequestId, 64)
	record.UpstreamRequestId = clampUTF8Bytes(record.UpstreamRequestId, 128)
	record.SessionId = clampUTF8Bytes(record.SessionId, 128)
	record.Ip = clampUTF8Bytes(record.Ip, 64)
	record.RelayFormat = clampUTF8Bytes(record.RelayFormat, 32)
	record.Username = clampUTF8Bytes(record.Username, 64)
	record.TokenName = clampUTF8Bytes(record.TokenName, 255)
	record.ModelName = clampUTF8Bytes(record.ModelName, 255)
	record.PreviewText = clampUTF8Bytes(record.PreviewText, 512)
	record.RiskLevel = clampUTF8Bytes(record.RiskLevel, 16)
	record.RiskTags = clampUTF8Bytes(record.RiskTags, 512)
	record.ReviewStatus = clampUTF8Bytes(record.ReviewStatus, 16)
	record.ReviewedBy = clampUTF8Bytes(record.ReviewedBy, 64)
	record.ReviewNote = clampUTF8Bytes(record.ReviewNote, 512)
	record.PayloadStorage = clampUTF8Bytes(record.PayloadStorage, 16)
	record.PayloadObjectKey = clampUTF8Bytes(record.PayloadObjectKey, 512)
	record.PayloadEncoding = clampUTF8Bytes(record.PayloadEncoding, 32)
}

// CreateContextRecordsBatch stores a slice of raw context snapshots in batches.
func CreateContextRecordsBatch(records []*ContextRecord) error {
	if LOG_DB == nil || len(records) == 0 {
		return nil
	}
	isClickHouse := common.UsingLogDatabase(common.DatabaseTypeClickHouse)
	batch := make([]*ContextRecord, 0, len(records))
	for _, record := range records {
		if record == nil {
			continue
		}
		normalizeContextRecord(record)
		if isClickHouse && record.Id <= 0 {
			record.Id = nextClickHouseContextRecordID()
		}
		batch = append(batch, record)
	}
	if len(batch) == 0 {
		return nil
	}
	err := LOG_DB.CreateInBatches(batch, contextRecordBatchSize).Error
	if err != nil && !isClickHouse && !LOG_DB.Migrator().HasTable(&ContextRecord{}) {
		if migErr := LOG_DB.AutoMigrate(&ContextRecord{}); migErr == nil {
			return LOG_DB.CreateInBatches(batch, contextRecordBatchSize).Error
		}
	}
	return err
}

// CreateContextRecord stores one raw context snapshot.
func CreateContextRecord(record *ContextRecord) error {
	if record == nil || LOG_DB == nil {
		return nil
	}
	return CreateContextRecordsBatch([]*ContextRecord{record})
}

func buildContextRecordConditions(filter ContextRecordFilter, isClickHouse bool) ([]string, []any) {
	var clauses []string
	var args []any

	if filter.RequestId != "" {
		clauses = append(clauses, "request_id = ?")
		args = append(args, filter.RequestId)
	}
	if filter.UpstreamRequestId != "" {
		clauses = append(clauses, "upstream_request_id = ?")
		args = append(args, filter.UpstreamRequestId)
	}
	if filter.SessionId != "" {
		clauses = append(clauses, "session_id = ?")
		args = append(args, filter.SessionId)
	}
	if filter.ChannelId != 0 {
		clauses = append(clauses, "channel_id = ?")
		args = append(args, filter.ChannelId)
	}
	if filter.Ip != "" {
		clauses = append(clauses, "ip = ?")
		args = append(args, filter.Ip)
	}
	if filter.UserId != 0 {
		clauses = append(clauses, "user_id = ?")
		args = append(args, filter.UserId)
	}
	if filter.Username != "" {
		clauses = append(clauses, "username = ?")
		args = append(args, filter.Username)
	}
	if filter.TokenId != 0 {
		clauses = append(clauses, "token_id = ?")
		args = append(args, filter.TokenId)
	}
	if filter.TokenName != "" {
		clauses = append(clauses, "token_name = ?")
		args = append(args, filter.TokenName)
	}
	if filter.ModelName != "" {
		clauses = append(clauses, "model_name = ?")
		args = append(args, filter.ModelName)
	}
	if risk := strings.ToLower(strings.TrimSpace(filter.RiskLevel)); risk != "" && risk != "all" {
		if risk == "flagged" {
			clauses = append(clauses, "risk_level <> '' AND risk_level <> ?")
			args = append(args, ContextRiskClean)
		} else {
			clauses = append(clauses, "risk_level = ?")
			args = append(args, risk)
		}
	}
	if review := strings.ToLower(strings.TrimSpace(filter.ReviewStatus)); review != "" && review != "all" {
		clauses = append(clauses, "review_status = ?")
		args = append(args, review)
	}
	if status := strings.ToLower(strings.TrimSpace(filter.Status)); status != "" && status != "all" {
		if len(status) == 3 && status[1:] == "xx" && status[0] >= '1' && status[0] <= '5' {
			base := int(status[0]-'0') * 100
			clauses = append(clauses, "status >= ? AND status < ?")
			args = append(args, base, base+100)
		} else if code, err := strconv.Atoi(status); err == nil && code > 0 {
			clauses = append(clauses, "status = ?")
			args = append(args, code)
		}
	}
	if filter.Truncated != nil {
		if isClickHouse {
			val := 0
			if *filter.Truncated {
				val = 1
			}
			clauses = append(clauses, "truncated = ?")
			args = append(args, val)
		} else {
			clauses = append(clauses, "truncated = ?")
			args = append(args, *filter.Truncated)
		}
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		lowerKW := strings.ToLower(kw)
		if isClickHouse {
			escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(lowerKW)
			pattern := "%" + escaped + "%"
			clauses = append(clauses, "(LOWER(search_text) LIKE ? OR LOWER(preview_text) LIKE ?)")
			args = append(args, pattern, pattern)
		} else {
			escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(lowerKW)
			pattern := "%" + escaped + "%"
			clauses = append(clauses, "(LOWER(search_text) LIKE ? ESCAPE '!' OR LOWER(preview_text) LIKE ? ESCAPE '!')")
			args = append(args, pattern, pattern)
		}
	}
	if filter.StartTimestamp != 0 {
		clauses = append(clauses, "created_at >= ?")
		args = append(args, filter.StartTimestamp)
	}
	if filter.EndTimestamp != 0 {
		clauses = append(clauses, "created_at <= ?")
		args = append(args, filter.EndTimestamp)
	}
	return clauses, args
}

func applyContextRecordFilters(tx *gorm.DB, filter ContextRecordFilter) *gorm.DB {
	clauses, args := buildContextRecordConditions(filter, common.UsingLogDatabase(common.DatabaseTypeClickHouse))
	if len(clauses) == 0 {
		return tx
	}
	return tx.Where(strings.Join(clauses, " AND "), args...)
}

func findContextRecordsPage(tx *gorm.DB, omitBody bool, start, limit int) ([]*ContextRecord, error) {
	records := make([]*ContextRecord, 0)
	order := "id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = "created_at desc, request_id desc"
	}
	queryTx := tx
	if omitBody {
		queryTx = queryTx.Omit("request", "response", "conversation_json", "search_text")
	}
	if err := queryTx.Order(order).Offset(start).Limit(limit).Find(&records).Error; err != nil {
		return nil, err
	}
	return records, nil
}

// GetContextRecords lists raw context snapshots newest first.
func GetContextRecords(filter ContextRecordFilter, start, limit int) ([]*ContextRecord, int64, error) {
	invokeContextRecordFlushHook()
	records := make([]*ContextRecord, 0)
	if LOG_DB == nil {
		return records, 0, nil
	}
	tx := applyContextRecordFilters(LOG_DB.Model(&ContextRecord{}), filter)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	records, err := findContextRecordsPage(tx, filter.OmitBody, start, limit)
	if err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

// GetContextRecordsPageOnly lists raw context snapshots newest first without executing COUNT(*).
func GetContextRecordsPageOnly(filter ContextRecordFilter, start, limit int) ([]*ContextRecord, error) {
	invokeContextRecordFlushHook()
	records := make([]*ContextRecord, 0)
	if LOG_DB == nil {
		return records, nil
	}
	tx := applyContextRecordFilters(LOG_DB.Model(&ContextRecord{}), filter)
	return findContextRecordsPage(tx, filter.OmitBody, start, limit)
}

// GetContextRecordById returns a single raw context snapshot by primary id.
func GetContextRecordById(id int) (*ContextRecord, error) {
	return GetContextRecordByIdWithView(context.Background(), id, ContextRecordViewFull)
}

// GetContextRecordByIdWithView returns a single raw context snapshot by primary
// id using SQL column projection matching view, and propagates ctx so callers
// can cancel in-flight database reads.
func GetContextRecordByIdWithView(ctx context.Context, id int, view ContextRecordView) (*ContextRecord, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	invokeContextRecordFlushHook()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if id <= 0 || LOG_DB == nil {
		return nil, nil
	}
	var record ContextRecord
	tx := LOG_DB.WithContext(ctx).Model(&ContextRecord{})
	switch view {
	case ContextRecordViewConversation:
		tx = tx.Omit("request", "response", "search_text")
	case ContextRecordViewRaw:
		tx = tx.Omit("conversation_json", "search_text")
	default:
		tx = tx.Omit("search_text")
	}
	result := tx.Where("id = ?", id).Limit(1).Find(&record)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, nil
	}
	return &record, nil
}

// GetContextRecordByRequestId returns the newest snapshot of one request.
func GetContextRecordByRequestId(requestId string, userId int) (*ContextRecord, error) {
	invokeContextRecordFlushHook()
	if LOG_DB == nil {
		return nil, nil
	}
	order := "id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = "created_at desc, request_id desc"
	}
	var record ContextRecord
	tx := applyContextRecordFilters(LOG_DB.Model(&ContextRecord{}), ContextRecordFilter{
		RequestId: requestId,
		UserId:    userId,
	}).Order(order).Limit(1)
	result := tx.Find(&record)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, nil
	}
	return &record, nil
}

// UpdateContextRecordReview updates the compliance review fields of one snapshot.
func UpdateContextRecordReview(id int, reviewStatus, reviewNote, reviewedBy string, reviewedAt int64) (int64, error) {
	invokeContextRecordFlushHook()
	if id <= 0 || LOG_DB == nil {
		return 0, nil
	}
	if reviewedAt == 0 {
		reviewedAt = common.GetTimestamp()
	}
	reviewStatus = clampUTF8Bytes(reviewStatus, 16)
	reviewNote = clampUTF8Bytes(reviewNote, 512)
	reviewedBy = clampUTF8Bytes(reviewedBy, 64)

	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		var count int64
		if err := LOG_DB.Model(&ContextRecord{}).Where("id = ?", id).Count(&count).Error; err != nil || count == 0 {
			return 0, err
		}
		err := LOG_DB.Exec(
			"ALTER TABLE context_records UPDATE review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? SETTINGS mutations_sync = 1",
			reviewStatus, reviewNote, reviewedBy, reviewedAt, id,
		).Error
		return count, err
	}

	result := LOG_DB.Model(&ContextRecord{}).Where("id = ?", id).Updates(map[string]any{
		"review_status": reviewStatus,
		"review_note":   reviewNote,
		"reviewed_by":   reviewedBy,
		"reviewed_at":   reviewedAt,
	})
	return result.RowsAffected, result.Error
}

// StreamContextRecords iterates matching snapshots newest-first in bounded batches.
func StreamContextRecords(ctx context.Context, filter ContextRecordFilter, writeFn func(*ContextRecord) error) error {
	invokeContextRecordFlushHook()
	if LOG_DB == nil || writeFn == nil {
		return nil
	}
	isClickHouse := common.UsingLogDatabase(common.DatabaseTypeClickHouse)
	if isClickHouse {
		offset := 0
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			var batch []*ContextRecord
			tx := applyContextRecordFilters(LOG_DB.WithContext(ctx).Model(&ContextRecord{}), filter)
			if filter.OmitBody {
				tx = tx.Omit("request", "response", "conversation_json", "search_text")
			}
			if err := tx.Order("created_at desc, request_id desc").Offset(offset).Limit(contextRecordStreamBatch).Find(&batch).Error; err != nil {
				return err
			}
			if len(batch) == 0 {
				return nil
			}
			for _, item := range batch {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := writeFn(item); err != nil {
					return err
				}
			}
			if len(batch) < contextRecordStreamBatch {
				return nil
			}
			offset += len(batch)
		}
	}

	lastID := 0
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		var batch []*ContextRecord
		tx := applyContextRecordFilters(LOG_DB.WithContext(ctx).Model(&ContextRecord{}), filter)
		if filter.OmitBody {
			tx = tx.Omit("request", "response", "conversation_json", "search_text")
		}
		if lastID > 0 {
			tx = tx.Where("id < ?", lastID)
		}
		if err := tx.Order("id desc").Limit(contextRecordStreamBatch).Find(&batch).Error; err != nil {
			return err
		}
		if len(batch) == 0 {
			return nil
		}
		for _, item := range batch {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := writeFn(item); err != nil {
				return err
			}
		}
		if len(batch) < contextRecordStreamBatch {
			return nil
		}
		lastID = batch[len(batch)-1].Id
	}
}

func contextRecordPayloadObjectRefs(tx *gorm.DB) ([]ContextPayloadObjectRef, error) {
	if tx == nil {
		return nil, nil
	}
	type refRow struct {
		PayloadStorage   string
		PayloadObjectKey string
	}
	var rows []refRow
	// GORM can reuse the statement on a DB value after it has been initialized.
	// Clone the query before adding the payload predicate so the caller can use
	// its original filters for the subsequent row deletion.
	keyQuery := tx.Session(&gorm.Session{Context: tx.Statement.Context})
	if err := keyQuery.
		Select("payload_storage, payload_object_key").
		Where("payload_storage IN ? AND payload_object_key <> ?", []string{"s3", "local"}, "").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	refs := make([]ContextPayloadObjectRef, 0, len(rows))
	for _, row := range rows {
		if strings.TrimSpace(row.PayloadObjectKey) == "" {
			continue
		}
		refs = append(refs, ContextPayloadObjectRef{
			Storage: strings.ToLower(strings.TrimSpace(row.PayloadStorage)),
			Key:     row.PayloadObjectKey,
		})
	}
	return refs, nil
}

func notifyContextRecordPayloadDeletion(refs []ContextPayloadObjectRef) {
	if len(refs) == 0 {
		return
	}
	invokeContextRecordPayloadDeleteHook(context.Background(), refs)
}

// DeleteContextRecordById deletes a single raw context snapshot. When userId is
// non-zero, only a record owned by that user may be deleted.
func DeleteContextRecordById(id int, userId int) (int64, error) {
	invokeContextRecordFlushHook()
	if id <= 0 || LOG_DB == nil {
		return 0, nil
	}
	keyQuery := LOG_DB.Model(&ContextRecord{}).Where("id = ?", id)
	if userId != 0 {
		keyQuery = keyQuery.Where("user_id = ?", userId)
	}
	refs, err := contextRecordPayloadObjectRefs(keyQuery)
	if err != nil {
		return 0, err
	}
	deleteTx := LOG_DB.Model(&ContextRecord{}).Where("id = ?", id)
	if userId != 0 {
		deleteTx = deleteTx.Where("user_id = ?", userId)
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		var count int64
		if err := deleteTx.Count(&count).Error; err != nil || count == 0 {
			return 0, err
		}
		clauses := []string{"id = ?"}
		args := []any{id}
		if userId != 0 {
			clauses = append(clauses, "user_id = ?")
			args = append(args, userId)
		}
		err = LOG_DB.Exec("ALTER TABLE context_records DELETE WHERE "+strings.Join(clauses, " AND ")+" SETTINGS mutations_sync = 1", args...).Error
		if err == nil {
			notifyContextRecordPayloadDeletion(refs)
		}
		return count, err
	}
	result := deleteTx.Delete(&ContextRecord{})
	if result.Error == nil {
		notifyContextRecordPayloadDeletion(refs)
	}
	return result.RowsAffected, result.Error
}

// DeleteContextRecords deletes all raw context snapshots matching filter.
func DeleteContextRecords(filter ContextRecordFilter) (int64, error) {
	invokeContextRecordFlushHook()
	if LOG_DB == nil {
		return 0, nil
	}
	keyQuery := applyContextRecordFilters(LOG_DB.Model(&ContextRecord{}), filter)
	refs, err := contextRecordPayloadObjectRefs(keyQuery)
	if err != nil {
		return 0, err
	}
	deleteTx := applyContextRecordFilters(LOG_DB.Where("1 = 1"), filter)
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		var count int64
		if err := deleteTx.Count(&count).Error; err != nil || count == 0 {
			return 0, err
		}
		clauses, args := buildContextRecordConditions(filter, true)
		if len(clauses) == 0 {
			clauses = []string{"1 = 1"}
		}
		stmt := "ALTER TABLE context_records DELETE WHERE " + strings.Join(clauses, " AND ") + " SETTINGS mutations_sync = 1"
		err = LOG_DB.Exec(stmt, args...).Error
		if err == nil {
			notifyContextRecordPayloadDeletion(refs)
		}
		return count, err
	}
	result := deleteTx.Delete(&ContextRecord{})
	if result.Error == nil {
		notifyContextRecordPayloadDeletion(refs)
	}
	return result.RowsAffected, result.Error
}

func countOldContextRecords(ctx context.Context, targetTimestamp int64) (int64, error) {
	if LOG_DB == nil {
		return 0, nil
	}
	var total int64
	err := LOG_DB.WithContext(ctx).Model(&ContextRecord{}).Where("created_at < ?", targetTimestamp).Count(&total).Error
	if err != nil {
		if !common.UsingLogDatabase(common.DatabaseTypeClickHouse) && !LOG_DB.Migrator().HasTable(&ContextRecord{}) {
			return 0, nil
		}
		return 0, err
	}
	return total, nil
}

// deleteOldContextRecordsBatch keeps the raw context table within the same
// retention window as the usage logs. ClickHouse rewrites data parts per
// mutation, so the whole window is removed in one synchronous statement; SQL
// stores delete bounded primary-key batches for cross-dialect portability.
func deleteOldContextRecordsBatch(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if LOG_DB == nil || limit <= 0 {
		return 0, nil
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		total, err := countOldContextRecords(ctx, targetTimestamp)
		if err != nil || total == 0 {
			return 0, err
		}
		refs, err := contextRecordPayloadObjectRefs(
			LOG_DB.WithContext(ctx).Model(&ContextRecord{}).Where("created_at < ?", targetTimestamp),
		)
		if err != nil {
			return 0, err
		}
		err = LOG_DB.WithContext(ctx).Exec(
			"ALTER TABLE context_records DELETE WHERE created_at < ? SETTINGS mutations_sync = 1",
			targetTimestamp,
		).Error
		if err != nil {
			return 0, err
		}
		invokeContextRecordPayloadDeleteHook(ctx, refs)
		return total, nil
	}
	var ids []int
	err := LOG_DB.WithContext(ctx).
		Model(&ContextRecord{}).
		Where("created_at < ?", targetTimestamp).
		Order("id asc").
		Limit(limit).
		Pluck("id", &ids).Error
	if err != nil {
		if !LOG_DB.Migrator().HasTable(&ContextRecord{}) {
			return 0, nil
		}
		return 0, err
	}
	if len(ids) == 0 {
		return 0, nil
	}
	refs, err := contextRecordPayloadObjectRefs(
		LOG_DB.WithContext(ctx).Model(&ContextRecord{}).Where("id IN ?", ids),
	)
	if err != nil {
		return 0, err
	}
	result := LOG_DB.WithContext(ctx).Where("id IN ?", ids).Delete(&ContextRecord{})
	if result.Error == nil {
		invokeContextRecordPayloadDeleteHook(ctx, refs)
	}
	return result.RowsAffected, result.Error
}

const (
	ContextMatchReasonSourceRecord = "source_record"
	ContextMatchReasonSourceReq    = "source_request"
	ContextMatchReasonSession      = "session"
	ContextMatchReasonBlacklistHit = "blacklist_hit"

	blacklistHitBatchChunkSize = 25
)

// ConversationBlacklistContextSummary holds lightweight aggregated context
// availability metadata for one conversation blacklist rule.
type ConversationBlacklistContextSummary struct {
	ContextCount          int64 `json:"context_count"`
	HasContext            bool  `json:"has_context"`
	LatestContextRecordId int   `json:"latest_context_record_id"`
	LatestContextAt       int64 `json:"latest_context_at"`
}

// MatchedContextRecord wraps a ContextRecord with correlation metadata
// explaining how it links to a conversation blacklist entry.
type MatchedContextRecord struct {
	*ContextRecord
	IsSource       bool     `json:"is_source"`
	IsBlacklistHit bool     `json:"is_blacklist_hit"`
	MatchReasons   []string `json:"match_reasons"`
}

// ConversationBlacklistContextQuery configures body omission and sort order
// when listing context records correlated to a blacklist entry.
type ConversationBlacklistContextQuery struct {
	OmitBody bool
	Order    string
}

// ConversationBlacklistContextPage holds one paginated slice of matched context
// records for a conversation blacklist entry.
type ConversationBlacklistContextPage struct {
	Items                    []*MatchedContextRecord
	Total                    int64
	PreferredContextRecordId int
	MatchStrategies          []string
}

func clampedBlacklistSessionID(entry *ConversationBlacklist) string {
	if entry == nil {
		return ""
	}
	return clampUTF8Bytes(strings.TrimSpace(entry.SessionId), 128)
}

func blacklistHitSummaryNeedle(entryID int) string {
	return fmt.Sprintf("\"rule=%d matched_by=", entryID)
}

func blacklistHitSummaryLikeClause(entryID int, isClickHouse bool) (string, string) {
	if isClickHouse {
		return "risk_summary LIKE ?", fmt.Sprintf("%%\"rule=%d matched\\_by=%%", entryID)
	}
	return "risk_summary LIKE ? ESCAPE '!'", fmt.Sprintf("%%\"rule=%d matched!_by=%%", entryID)
}

func matchesBlacklistSessionScope(entry *ConversationBlacklist, sessionID string, userID int, tokenID int) bool {
	if entry == nil {
		return false
	}
	targetSession := clampedBlacklistSessionID(entry)
	if targetSession == "" || sessionID != targetSession {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(entry.Scope)) {
	case ConversationBlacklistScopeToken:
		if entry.TokenId > 0 && tokenID != entry.TokenId {
			return false
		}
		if entry.UserId > 0 && userID != entry.UserId {
			return false
		}
		return true
	case ConversationBlacklistScopeUser:
		if entry.UserId > 0 && userID != entry.UserId {
			return false
		}
		return true
	default:
		return true
	}
}

func buildBlacklistSessionScopeClause(entry *ConversationBlacklist, coalesceNulls bool) (string, []any) {
	targetSession := clampedBlacklistSessionID(entry)
	if targetSession == "" {
		return "", nil
	}
	colSession := "session_id"
	colUser := "user_id"
	colToken := "token_id"
	if coalesceNulls {
		colSession = "COALESCE(session_id, '')"
		colUser = "COALESCE(user_id, 0)"
		colToken = "COALESCE(token_id, 0)"
	}

	clauses := []string{colSession + " = ?"}
	args := []any{targetSession}
	switch strings.ToLower(strings.TrimSpace(entry.Scope)) {
	case ConversationBlacklistScopeToken:
		if entry.TokenId > 0 {
			clauses = append(clauses, colToken+" = ?")
			args = append(args, entry.TokenId)
		}
		if entry.UserId > 0 {
			clauses = append(clauses, colUser+" = ?")
			args = append(args, entry.UserId)
		}
	case ConversationBlacklistScopeUser:
		if entry.UserId > 0 {
			clauses = append(clauses, colUser+" = ?")
			args = append(args, entry.UserId)
		}
	}
	return "(" + strings.Join(clauses, " AND ") + ")", args
}

func buildBlacklistHitCondition(entry *ConversationBlacklist, isClickHouse bool) (string, []any) {
	if entry == nil || entry.Id <= 0 {
		return "", nil
	}
	likeClause, likePattern := blacklistHitSummaryLikeClause(entry.Id, isClickHouse)
	clauses := []string{"risk_level = ?", likeClause}
	args := []any{ContextRiskBlocked, likePattern}
	if isClickHouse && entry.CreatedAt > 300 {
		clauses = append(clauses, "created_at >= ?")
		args = append(args, entry.CreatedAt-300)
	}
	return "(" + strings.Join(clauses, " AND ") + ")", args
}

func matchesBlacklistHitRecord(entry *ConversationBlacklist, riskLevel string, riskSummary string, createdAt int64, isClickHouse bool) bool {
	if entry == nil || entry.Id <= 0 || riskLevel != ContextRiskBlocked {
		return false
	}
	if isClickHouse && entry.CreatedAt > 300 && createdAt < entry.CreatedAt-300 {
		return false
	}
	return strings.Contains(riskSummary, blacklistHitSummaryNeedle(entry.Id))
}

func buildBlacklistContextMatchWhere(entry *ConversationBlacklist, isClickHouse bool) (string, []any, []string) {
	if entry == nil || entry.Id <= 0 {
		return "", nil, nil
	}
	var orClauses []string
	var args []any
	var strategies []string

	if entry.SourceContextRecordId > 0 {
		orClauses = append(orClauses, "id = ?")
		args = append(args, entry.SourceContextRecordId)
		strategies = append(strategies, ContextMatchReasonSourceRecord)
	}
	if reqID := strings.TrimSpace(entry.SourceRequestId); reqID != "" {
		orClauses = append(orClauses, "request_id = ?")
		args = append(args, reqID)
		strategies = append(strategies, ContextMatchReasonSourceReq)
	}
	if sessionClause, sessionArgs := buildBlacklistSessionScopeClause(entry, false); sessionClause != "" {
		orClauses = append(orClauses, sessionClause)
		args = append(args, sessionArgs...)
		strategies = append(strategies, ContextMatchReasonSession)
	}
	if hitClause, hitArgs := buildBlacklistHitCondition(entry, isClickHouse); hitClause != "" {
		orClauses = append(orClauses, hitClause)
		args = append(args, hitArgs...)
		strategies = append(strategies, ContextMatchReasonBlacklistHit)
	}
	if len(orClauses) == 0 {
		return "", nil, nil
	}
	return "(" + strings.Join(orClauses, " OR ") + ")", args, strategies
}

func classifyMatchedContextRecord(entry *ConversationBlacklist, record *ContextRecord, isClickHouse bool) *MatchedContextRecord {
	reasons := make([]string, 0, 4)
	isSource := false
	isHit := false

	if entry != nil && record != nil {
		if entry.SourceContextRecordId > 0 && record.Id == entry.SourceContextRecordId {
			reasons = append(reasons, ContextMatchReasonSourceRecord)
			isSource = true
		}
		if reqID := strings.TrimSpace(entry.SourceRequestId); reqID != "" && record.RequestId == reqID {
			reasons = append(reasons, ContextMatchReasonSourceReq)
			isSource = true
		}
		if matchesBlacklistSessionScope(entry, record.SessionId, record.UserId, record.TokenId) {
			reasons = append(reasons, ContextMatchReasonSession)
		}
		if matchesBlacklistHitRecord(entry, record.RiskLevel, record.RiskSummary, record.CreatedAt, isClickHouse) {
			reasons = append(reasons, ContextMatchReasonBlacklistHit)
			isHit = true
		}
	}
	return &MatchedContextRecord{
		ContextRecord:  record,
		IsSource:       isSource,
		IsBlacklistHit: isHit,
		MatchReasons:   reasons,
	}
}

func mergeContextSummary(summary *ConversationBlacklistContextSummary, count int64, latestID int, latestAt int64) {
	if summary == nil || count <= 0 {
		return
	}
	summary.ContextCount += count
	summary.HasContext = summary.ContextCount > 0
	if latestAt > summary.LatestContextAt || (latestAt == summary.LatestContextAt && latestID > summary.LatestContextRecordId) {
		summary.LatestContextAt = latestAt
		summary.LatestContextRecordId = latestID
	}
}

// BatchSummarizeContextRecordsForBlacklists computes exact, deduplicated
// lightweight context availability summaries for a page of blacklist entries
// without N+1 queries and without reading TOASTed payload columns.
func BatchSummarizeContextRecordsForBlacklists(entries []*ConversationBlacklist) (map[int]ConversationBlacklistContextSummary, error) {
	invokeContextRecordFlushHook()
	result := make(map[int]ConversationBlacklistContextSummary, len(entries))
	if LOG_DB == nil || len(entries) == 0 {
		return result, nil
	}

	uniqueEntries := make([]*ConversationBlacklist, 0, len(entries))
	seenEntryIDs := make(map[int]struct{}, len(entries))
	sourceIDSet := make(map[int]struct{})
	sourceReqSet := make(map[string]struct{})
	sessionIDSet := make(map[string]struct{})

	for _, e := range entries {
		if e == nil || e.Id <= 0 {
			continue
		}
		if _, dup := seenEntryIDs[e.Id]; dup {
			continue
		}
		seenEntryIDs[e.Id] = struct{}{}
		uniqueEntries = append(uniqueEntries, e)
		result[e.Id] = ConversationBlacklistContextSummary{}

		if e.SourceContextRecordId > 0 {
			sourceIDSet[e.SourceContextRecordId] = struct{}{}
		}
		if reqID := strings.TrimSpace(e.SourceRequestId); reqID != "" {
			sourceReqSet[reqID] = struct{}{}
		}
		if sid := clampedBlacklistSessionID(e); sid != "" {
			sessionIDSet[sid] = struct{}{}
		}
	}
	if len(uniqueEntries) == 0 {
		return result, nil
	}

	isClickHouse := common.UsingLogDatabase(common.DatabaseTypeClickHouse)
	handleMissingTable := func(err error) bool {
		return err != nil && !isClickHouse && !LOG_DB.Migrator().HasTable(&ContextRecord{})
	}

	type sessionAggRow struct {
		SessionId string
		UserId    int
		TokenId   int
		Cnt       int64
		LatestId  int
		LatestAt  int64
	}
	type lightSourceRow struct {
		Id        int
		RequestId string
		SessionId string
		UserId    int
		TokenId   int
		CreatedAt int64
	}

	// Partition matching records into 3 strictly disjoint sets per entry:
	//   S1 = Track 3 (scoped session_id)
	//   S2 = (Track 1 U Track 2) \ S1 (source record / source request outside session bucket)
	//   S3 = Track 4 \ (S1 U Track 1 U Track 2) (blacklist enforcement hits outside S1/S2)

	// 1. S1: Grouped session counts (at most 1 indexed query per page).
	if len(sessionIDSet) > 0 {
		sessionIDs := make([]string, 0, len(sessionIDSet))
		for sid := range sessionIDSet {
			sessionIDs = append(sessionIDs, sid)
		}
		var sessionRows []sessionAggRow
		err := LOG_DB.Model(&ContextRecord{}).
			Select("session_id, user_id, token_id, COUNT(*) AS cnt, MAX(id) AS latest_id, MAX(created_at) AS latest_at").
			Where("session_id IN ?", sessionIDs).
			Group("session_id, user_id, token_id").
			Scan(&sessionRows).Error
		if err != nil {
			if handleMissingTable(err) {
				return result, nil
			}
			return nil, err
		}
		bySession := make(map[string][]sessionAggRow, len(sessionIDs))
		for _, row := range sessionRows {
			bySession[row.SessionId] = append(bySession[row.SessionId], row)
		}
		for _, e := range uniqueEntries {
			sid := clampedBlacklistSessionID(e)
			if sid == "" {
				continue
			}
			summary := result[e.Id]
			for _, row := range bySession[sid] {
				if matchesBlacklistSessionScope(e, row.SessionId, row.UserId, row.TokenId) {
					mergeContextSummary(&summary, row.Cnt, row.LatestId, row.LatestAt)
				}
			}
			result[e.Id] = summary
		}
	}

	// 2. S2: Source records by primary key and source_request_id (compact columns only).
	sourceByID := make(map[int]lightSourceRow, len(sourceIDSet))
	if len(sourceIDSet) > 0 {
		ids := make([]int, 0, len(sourceIDSet))
		for id := range sourceIDSet {
			ids = append(ids, id)
		}
		var rows []lightSourceRow
		err := LOG_DB.Model(&ContextRecord{}).
			Select("id, request_id, session_id, user_id, token_id, created_at").
			Where("id IN ?", ids).
			Scan(&rows).Error
		if err != nil {
			if handleMissingTable(err) {
				return result, nil
			}
			return nil, err
		}
		for _, row := range rows {
			sourceByID[row.Id] = row
		}
	}

	sourceByReq := make(map[string][]lightSourceRow, len(sourceReqSet))
	if len(sourceReqSet) > 0 {
		reqIDs := make([]string, 0, len(sourceReqSet))
		for reqID := range sourceReqSet {
			reqIDs = append(reqIDs, reqID)
		}
		var rows []lightSourceRow
		err := LOG_DB.Model(&ContextRecord{}).
			Select("id, request_id, session_id, user_id, token_id, created_at").
			Where("request_id IN ?", reqIDs).
			Scan(&rows).Error
		if err != nil {
			if handleMissingTable(err) {
				return result, nil
			}
			return nil, err
		}
		for _, row := range rows {
			sourceByReq[row.RequestId] = append(sourceByReq[row.RequestId], row)
		}
	}

	if len(sourceByID) > 0 || len(sourceByReq) > 0 {
		for _, e := range uniqueEntries {
			seenRecIDs := make(map[int]struct{}, 2)
			summary := result[e.Id]
			considerSource := func(row lightSourceRow) {
				if row.Id <= 0 {
					return
				}
				if _, seen := seenRecIDs[row.Id]; seen {
					return
				}
				seenRecIDs[row.Id] = struct{}{}
				if matchesBlacklistSessionScope(e, row.SessionId, row.UserId, row.TokenId) {
					return
				}
				mergeContextSummary(&summary, 1, row.Id, row.CreatedAt)
			}
			if e.SourceContextRecordId > 0 {
				if row, ok := sourceByID[e.SourceContextRecordId]; ok {
					considerSource(row)
				}
			}
			if reqID := strings.TrimSpace(e.SourceRequestId); reqID != "" {
				for _, row := range sourceByReq[reqID] {
					considerSource(row)
				}
			}
			result[e.Id] = summary
		}
	}

	// 3. S3: Single-pass grouped blacklist enforcement hits outside S1 U S2.
	// Chunked into small batches so SQL CASE/OR depth stays bounded even at page_size=100.
	type hitAggRow struct {
		EntryId  int
		Cnt      int64
		LatestId int
		LatestAt int64
	}
	for chunkStart := 0; chunkStart < len(uniqueEntries); chunkStart += blacklistHitBatchChunkSize {
		chunkEnd := min(chunkStart+blacklistHitBatchChunkSize, len(uniqueEntries))
		chunk := uniqueEntries[chunkStart:chunkEnd]

		var caseParts []string
		var caseArgs []any
		var whereOrParts []string
		var whereOrArgs []any

		for _, e := range chunk {
			likeClause, likePattern := blacklistHitSummaryLikeClause(e.Id, isClickHouse)
			caseParts = append(caseParts, fmt.Sprintf("WHEN %s THEN %d", likeClause, e.Id))
			caseArgs = append(caseArgs, likePattern)

			branchParts := []string{likeClause}
			branchArgs := []any{likePattern}
			if isClickHouse && e.CreatedAt > 300 {
				branchParts = append(branchParts, "created_at >= ?")
				branchArgs = append(branchArgs, e.CreatedAt-300)
			}
			if sessionClause, sessionArgs := buildBlacklistSessionScopeClause(e, true); sessionClause != "" {
				branchParts = append(branchParts, "NOT "+sessionClause)
				branchArgs = append(branchArgs, sessionArgs...)
			}
			if e.SourceContextRecordId > 0 {
				branchParts = append(branchParts, "id <> ?")
				branchArgs = append(branchArgs, e.SourceContextRecordId)
			}
			if reqID := strings.TrimSpace(e.SourceRequestId); reqID != "" {
				branchParts = append(branchParts, "COALESCE(request_id, '') <> ?")
				branchArgs = append(branchArgs, reqID)
			}
			whereOrParts = append(whereOrParts, "("+strings.Join(branchParts, " AND ")+")")
			whereOrArgs = append(whereOrArgs, branchArgs...)
		}

		sql := fmt.Sprintf(
			"SELECT CASE %s ELSE 0 END AS entry_id, COUNT(*) AS cnt, MAX(id) AS latest_id, MAX(created_at) AS latest_at "+
				"FROM context_records WHERE risk_level = ? AND (%s) GROUP BY entry_id",
			strings.Join(caseParts, " "),
			strings.Join(whereOrParts, " OR "),
		)
		args := make([]any, 0, len(caseArgs)+1+len(whereOrArgs))
		args = append(args, caseArgs...)
		args = append(args, ContextRiskBlocked)
		args = append(args, whereOrArgs...)

		var hitRows []hitAggRow
		err := LOG_DB.Raw(sql, args...).Scan(&hitRows).Error
		if err != nil {
			if handleMissingTable(err) {
				return result, nil
			}
			return nil, err
		}
		for _, row := range hitRows {
			if row.EntryId <= 0 || row.Cnt <= 0 {
				continue
			}
			summary := result[row.EntryId]
			mergeContextSummary(&summary, row.Cnt, row.LatestId, row.LatestAt)
			result[row.EntryId] = summary
		}
	}

	return result, nil
}

// GetContextRecordsForConversationBlacklist lists paginated, deduplicated
// ContextRecord rows correlated with a conversation blacklist entry across all
// 4 match tracks (source_record, source_request, scoped session, blacklist_hit).
func GetContextRecordsForConversationBlacklist(
	entry *ConversationBlacklist,
	query ConversationBlacklistContextQuery,
	start int,
	limit int,
) (*ConversationBlacklistContextPage, error) {
	invokeContextRecordFlushHook()
	isClickHouse := common.UsingLogDatabase(common.DatabaseTypeClickHouse)
	whereSQL, whereArgs, strategies := buildBlacklistContextMatchWhere(entry, isClickHouse)
	page := &ConversationBlacklistContextPage{
		Items:           make([]*MatchedContextRecord, 0),
		MatchStrategies: strategies,
	}
	if LOG_DB == nil || entry == nil || entry.Id <= 0 || whereSQL == "" {
		return page, nil
	}

	handleMissingTable := func(err error) bool {
		return err != nil && !isClickHouse && !LOG_DB.Migrator().HasTable(&ContextRecord{})
	}

	baseTx := LOG_DB.Model(&ContextRecord{}).Where(whereSQL, whereArgs...)
	var total int64
	if err := baseTx.Count(&total).Error; err != nil {
		if handleMissingTable(err) {
			return page, nil
		}
		return nil, err
	}
	page.Total = total
	if total == 0 {
		return page, nil
	}

	orderDir := "desc"
	if strings.EqualFold(strings.TrimSpace(query.Order), "asc") {
		orderDir = "asc"
	}
	orderClause := "created_at " + orderDir + ", id " + orderDir
	descOrderClause := "created_at desc, id desc"

	listTx := LOG_DB.Model(&ContextRecord{}).Where(whereSQL, whereArgs...)
	if query.OmitBody {
		listTx = listTx.Omit("request", "response", "conversation_json", "search_text")
	}
	var records []*ContextRecord
	if err := listTx.Order(orderClause).Offset(start).Limit(limit).Find(&records).Error; err != nil {
		return nil, err
	}

	items := make([]*MatchedContextRecord, 0, len(records))
	var inPageSourceByID int
	var inPageSourceByReq *ContextRecord
	sourceReqID := strings.TrimSpace(entry.SourceRequestId)
	for _, rec := range records {
		items = append(items, classifyMatchedContextRecord(entry, rec, isClickHouse))
		if entry.SourceContextRecordId > 0 && rec.Id == entry.SourceContextRecordId {
			inPageSourceByID = rec.Id
		}
		if sourceReqID != "" && rec.RequestId == sourceReqID {
			if inPageSourceByReq == nil || rec.CreatedAt > inPageSourceByReq.CreatedAt || (rec.CreatedAt == inPageSourceByReq.CreatedAt && rec.Id > inPageSourceByReq.Id) {
				inPageSourceByReq = rec
			}
		}
	}
	page.Items = items

	// Resolve preferred_context_record_id:
	// 1. Existing source_context_record_id
	// 2. Existing record matching source_request_id
	// 3. Newest matched record
	preferredID := inPageSourceByID
	if preferredID == 0 && entry.SourceContextRecordId > 0 {
		var foundID int
		if err := LOG_DB.Model(&ContextRecord{}).Select("id").Where("id = ?", entry.SourceContextRecordId).Limit(1).Scan(&foundID).Error; err != nil {
			return nil, err
		}
		preferredID = foundID
	}
	if preferredID == 0 && inPageSourceByReq != nil {
		preferredID = inPageSourceByReq.Id
	}
	if preferredID == 0 && sourceReqID != "" {
		var foundID int
		if err := LOG_DB.Model(&ContextRecord{}).Select("id").Where("request_id = ?", sourceReqID).Order(descOrderClause).Limit(1).Scan(&foundID).Error; err != nil {
			return nil, err
		}
		preferredID = foundID
	}
	if preferredID == 0 {
		if orderDir == "desc" && start == 0 && len(records) > 0 {
			preferredID = records[0].Id
		} else {
			var foundID int
			if err := LOG_DB.Model(&ContextRecord{}).Select("id").Where(whereSQL, whereArgs...).Order(descOrderClause).Limit(1).Scan(&foundID).Error; err != nil {
				return nil, err
			}
			preferredID = foundID
		}
	}
	page.PreferredContextRecordId = preferredID
	return page, nil
}
