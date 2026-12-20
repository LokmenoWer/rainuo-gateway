package model

import (
	"context"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/clickhouse"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func newContextRecordLogDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	previous := LOG_DB
	LOG_DB = db
	previousType := common.LogDatabaseType()
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		LOG_DB = previous
		common.SetLogDatabaseType(previousType)
		sqlDB, err := db.DB()
		if err == nil {
			assert.NoError(t, sqlDB.Close())
		}
	})
	require.NoError(t, MigrateContextRecords())
	require.NoError(t, db.AutoMigrate(&Log{}))
}

// TestContextRecordQueryIsScopedByUser verifies the stored snapshots stay
// separable per token and per user, which is what the log detail viewer reads.
func TestContextRecordQueryIsScopedByUser(t *testing.T) {
	newContextRecordLogDB(t)

	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId: "req-1", UserId: 1, TokenName: "alpha", ModelName: "gpt-test",
		CreatedAt: 100, Request: `{"model":"gpt-test"}`, Response: `{"id":"1"}`,
	}))
	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId: "req-2", UserId: 2, TokenName: "beta", ModelName: "gpt-test",
		CreatedAt: 200, Request: "second", Response: "answer", Truncated: true, Status: 200,
	}))

	records, total, err := GetContextRecords(ContextRecordFilter{UserId: 1}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, int64(1), total)
	require.Len(t, records, 1)
	assert.Equal(t, "req-1", records[0].RequestId)
	assert.Equal(t, `{"model":"gpt-test"}`, records[0].Request)
	assert.False(t, records[0].Truncated)

	records, total, err = GetContextRecords(ContextRecordFilter{TokenName: "beta"}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, records, 1)
	assert.True(t, records[0].Truncated)

	record, err := GetContextRecordByRequestId("req-2", 2)
	require.NoError(t, err)
	require.NotNil(t, record)
	assert.Equal(t, "answer", record.Response)

	// Another user's request id stays invisible in the scoped view.
	record, err = GetContextRecordByRequestId("req-2", 1)
	require.NoError(t, err)
	assert.Nil(t, record)
}

// TestContextRecordsShareLogRetention verifies the raw context table is pruned
// with the same window as the usage logs.
func TestContextRecordsShareLogRetention(t *testing.T) {
	newContextRecordLogDB(t)

	require.NoError(t, CreateContextRecord(&ContextRecord{RequestId: "old", UserId: 1, CreatedAt: 10}))
	require.NoError(t, CreateContextRecord(&ContextRecord{RequestId: "new", UserId: 1, CreatedAt: 500}))
	require.NoError(t, createLog(&Log{UserId: 1, CreatedAt: 10, Type: LogTypeConsume}))
	require.NoError(t, createLog(&Log{UserId: 1, CreatedAt: 500, Type: LogTypeConsume}))

	oldTotal, err := CountOldLog(context.Background(), 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(2), oldTotal)

	affected, err := DeleteOldLogBatch(context.Background(), 100, 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(2), affected)

	records, total, err := GetContextRecords(ContextRecordFilter{}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, int64(1), total)
	require.Len(t, records, 1)
	assert.Equal(t, "new", records[0].RequestId)
}

func TestContextRecordRetentionWhenUsageLogsAreEmpty(t *testing.T) {
	newContextRecordLogDB(t)

	require.NoError(t, CreateContextRecord(&ContextRecord{RequestId: "orphan-old", UserId: 1, CreatedAt: 20}))
	require.NoError(t, CreateContextRecord(&ContextRecord{RequestId: "orphan-new", UserId: 1, CreatedAt: 600}))

	oldTotal, err := CountOldLog(context.Background(), 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(1), oldTotal, "CountOldLog must include old context_records so cleanup tasks run when logs is empty")

	affected, err := DeleteOldLogBatch(context.Background(), 100, 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(1), affected, "DeleteOldLogBatch must report deleted context_records so cleanup tasks make progress")

	records, total, err := GetContextRecords(ContextRecordFilter{}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, int64(1), total)
	require.Len(t, records, 1)
	assert.Equal(t, "orphan-new", records[0].RequestId)
}

func TestContextRecordBatchedRetentionCleanup(t *testing.T) {
	newContextRecordLogDB(t)

	for i := range 25 {
		require.NoError(t, CreateContextRecord(&ContextRecord{
			RequestId: fmt.Sprintf("ctx-old-%d", i),
			UserId:    1,
			CreatedAt: 10 + int64(i),
		}))
	}
	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId: "ctx-fresh",
		UserId:    1,
		CreatedAt: 900,
	}))

	oldTotal, err := CountOldLog(context.Background(), 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(25), oldTotal)

	var batches []int64
	for {
		affected, batchErr := DeleteOldLogBatch(context.Background(), 100, 10)
		require.NoError(t, batchErr)
		if affected == 0 {
			break
		}
		assert.LessOrEqual(t, affected, int64(10))
		batches = append(batches, affected)
	}
	assert.Equal(t, []int64{10, 10, 5}, batches)

	remaining, err := CountOldLog(context.Background(), 100)
	require.NoError(t, err)
	assert.EqualValues(t, int64(0), remaining)
}

func TestContextRecordDialectColumnTypesAndLargePayloads(t *testing.T) {
	parsed, err := schema.Parse(&ContextRecord{}, &sync.Map{}, schema.NamingStrategy{})
	require.NoError(t, err)

	reqField := parsed.LookUpField("Request")
	respField := parsed.LookUpField("Response")
	require.NotNil(t, reqField)
	require.NotNil(t, respField)

	mysqlDialector := mysql.Dialector{Config: &mysql.Config{}}
	assert.Equal(t, "longtext", mysqlDialector.DataTypeOf(reqField), "MySQL must use LONGTEXT so >64 KiB raw contexts do not fail")
	assert.Equal(t, "longtext", mysqlDialector.DataTypeOf(respField))

	pgDialector := postgres.Dialector{Config: &postgres.Config{}}
	assert.Equal(t, "text", pgDialector.DataTypeOf(reqField))
	assert.Equal(t, "text", pgDialector.DataTypeOf(respField))

	sqliteDialector := sqlite.Dialector{}
	assert.Equal(t, "text", sqliteDialector.DataTypeOf(reqField))
	assert.Equal(t, "text", sqliteDialector.DataTypeOf(respField))

	for _, longFieldName := range []string{"Request", "Response", "ConversationJSON", "SearchText", "RiskSummary"} {
		f := parsed.LookUpField(longFieldName)
		require.NotNil(t, f, longFieldName)
		assert.Equal(t, "longtext", mysqlDialector.DataTypeOf(f), longFieldName)
		assert.Equal(t, "text", pgDialector.DataTypeOf(f), longFieldName)
		assert.Equal(t, "text", sqliteDialector.DataTypeOf(f), longFieldName)
		assert.False(t, f.HasDefaultValue, "%s must not have default value for MySQL Error 1101", longFieldName)
	}
	for _, varcharFieldName := range []string{"TokenName", "ModelName"} {
		f := parsed.LookUpField(varcharFieldName)
		require.NotNil(t, f, varcharFieldName)
		assert.Contains(t, mysqlDialector.DataTypeOf(f), "varchar", varcharFieldName)
	}
	for _, boolFieldName := range []string{"Encrypted", "Truncated", "IsStream"} {
		f := parsed.LookUpField(boolFieldName)
		require.NotNil(t, f, boolFieldName)
		assert.False(t, f.HasDefaultValue, "%s must not have gorm default", boolFieldName)
	}

	// Round-trip >64 KiB payloads (> MySQL TEXT 65,535-byte ceiling).
	newContextRecordLogDB(t)
	hugeReq := strings.Repeat("R", 100*1024)
	hugeResp := strings.Repeat("S", 100*1024)
	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId: "req-100k",
		UserId:    5,
		CreatedAt: 500,
		Request:   hugeReq,
		Response:  hugeResp,
	}))
	stored, err := GetContextRecordByRequestId("req-100k", 5)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Len(t, stored.Request, 100*1024)
	assert.Len(t, stored.Response, 100*1024)
}

func TestClickHouseContextRecordDDLAndUniqueJSSafeIDs(t *testing.T) {
	withoutTTL := clickHouseContextRecordCreateTableSQL(0)
	assert.Contains(t, withoutTTL, "CREATE TABLE IF NOT EXISTS context_records")
	assert.Contains(t, withoutTTL, "username String DEFAULT ''")
	assert.Contains(t, withoutTTL, "token_id Int64 DEFAULT 0")
	assert.Contains(t, withoutTTL, "upstream_request_id String DEFAULT ''")
	assert.Contains(t, withoutTTL, "conversation_json String DEFAULT ''")
	assert.Contains(t, withoutTTL, "risk_level String DEFAULT 'clean'")
	assert.Contains(t, withoutTTL, "review_status String DEFAULT 'none'")
	assert.NotContains(t, withoutTTL, "TTL ")

	withTTL := clickHouseContextRecordCreateTableSQL(30)
	assert.Contains(t, withTTL, "ORDER BY (created_at, request_id)")
	assert.Contains(t, withTTL, "TTL toDateTime(created_at) + INTERVAL 30 DAY DELETE")

	prev := 0
	for range 1500 {
		id := nextClickHouseContextRecordID()
		assert.Greater(t, id, prev)
		assert.LessOrEqual(t, int64(id), maxJSSafeContextRecordID)
		prev = id
	}
}

func TestContextRecordNilLogDBAndEmptySliceAndDelete(t *testing.T) {
	previous := LOG_DB
	LOG_DB = nil
	t.Cleanup(func() { LOG_DB = previous })

	require.NoError(t, MigrateContextRecords())
	require.NoError(t, CreateContextRecord(&ContextRecord{RequestId: "noop"}))
	records, total, err := GetContextRecords(ContextRecordFilter{}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 0, total)
	assert.NotNil(t, records)
	assert.Empty(t, records)
	rec, err := GetContextRecordByRequestId("noop", 1)
	require.NoError(t, err)
	assert.Nil(t, rec)
	deleted, err := DeleteContextRecordById(1, 1)
	require.NoError(t, err)
	assert.EqualValues(t, 0, deleted)
	deleted, err = DeleteContextRecords(ContextRecordFilter{UserId: 1})
	require.NoError(t, err)
	assert.EqualValues(t, 0, deleted)

	newContextRecordLogDB(t)
	empty, emptyTotal, err := GetContextRecords(ContextRecordFilter{UserId: 99}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 0, emptyTotal)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	r1 := &ContextRecord{RequestId: "r1", UserId: 10, Username: "alice", TokenId: 101, TokenName: "k1", ModelName: "m1", CreatedAt: 100}
	r2 := &ContextRecord{RequestId: "r2", UserId: 20, Username: "bob", TokenId: 202, TokenName: "k2", ModelName: "m2", CreatedAt: 200}
	require.NoError(t, CreateContextRecord(r1))
	require.NoError(t, CreateContextRecord(r2))

	byUser, cnt, err := GetContextRecords(ContextRecordFilter{Username: "alice", TokenId: 101}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, cnt)
	require.Len(t, byUser, 1)
	assert.Equal(t, "r1", byUser[0].RequestId)

	// User 10 cannot delete user 20's record.
	deleted, err = DeleteContextRecordById(r2.Id, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 0, deleted)

	deleted, err = DeleteContextRecordById(r1.Id, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, deleted)

	deleted, err = DeleteContextRecords(ContextRecordFilter{})
	require.NoError(t, err)
	assert.EqualValues(t, 1, deleted)
}

func TestTokenCacheMACNormalizesRecordContext(t *testing.T) {
	base := Token{Id: 1, UserId: 2, Key: "abc123456", Name: "key", Status: 1, CacheExpiresAt: 12345}
	macEmpty, err := base.cacheMAC()
	require.NoError(t, err)

	withInherit := base
	withInherit.RecordContext = "inherit"
	macInherit, err := withInherit.cacheMAC()
	require.NoError(t, err)
	assert.Equal(t, macEmpty, macInherit)

	withEnabled := base
	withEnabled.RecordContext = "enabled"
	macEnabled, err := withEnabled.cacheMAC()
	require.NoError(t, err)
	assert.NotEqual(t, macInherit, macEnabled)
}

func TestContextRecordComplianceFiltersBatchStreamReviewAndFlushHook(t *testing.T) {
	newContextRecordLogDB(t)

	var hookCalls int
	RegisterContextRecordFlushHook(func() {
		hookCalls++
	})
	t.Cleanup(func() {
		RegisterContextRecordFlushHook(nil)
	})

	batch := []*ContextRecord{
		{
			RequestId:         "req-c1",
			UpstreamRequestId: "up-1",
			ChannelId:         11,
			Ip:                "10.0.0.1",
			RelayFormat:       "openai",
			UserId:            1,
			Username:          "alice",
			TokenId:           10,
			TokenName:         "key-a",
			ModelName:         "gpt-4o",
			CreatedAt:         1000,
			Request:           `{"messages":[{"role":"user","content":"normal hello"}]}`,
			Response:          `{"choices":[{"message":{"content":"hi"}}]}`,
			ConversationJSON:  `{"reply":"hi"}`,
			PreviewText:       "normal hello",
			SearchText:        "normal hello hi",
			RequestBytes:      55,
			ResponseBytes:     40,
			Status:            200,
			RiskLevel:         ContextRiskClean,
			ReviewStatus:      ContextReviewNone,
		},
		{
			RequestId:         "req-c2",
			UpstreamRequestId: "up-2",
			ChannelId:         12,
			Ip:                "10.0.0.2",
			RelayFormat:       "claude",
			UserId:            2,
			Username:          "bob",
			TokenId:           20,
			TokenName:         "key-b",
			ModelName:         "claude-sonnet",
			CreatedAt:         2000,
			Request:           `{"messages":[{"role":"user","content":"100% secret_token"}]}`,
			Response:          `{"error":{"code":"content_policy_violation"}}`,
			ConversationJSON:  `{"error_message":"blocked"}`,
			PreviewText:       "100% secret_token",
			SearchText:        "100% secret_token blocked",
			RequestBytes:      58,
			ResponseBytes:     44,
			MediaStripped:     1,
			Encrypted:         true,
			Truncated:         true,
			Status:            403,
			IsStream:          true,
			RiskLevel:         ContextRiskBlocked,
			RiskTags:          "upstream:policy_violation",
			RiskSummary:       `[{"source":"upstream","severity":"blocked","rule":"upstream:policy_violation"}]`,
			ReviewStatus:      ContextReviewPending,
		},
		{
			RequestId:    "req-c3",
			ChannelId:    12,
			UserId:       2,
			Username:     "bob",
			CreatedAt:    3000,
			PreviewText:  "check budget",
			SearchText:   "check budget warning",
			Status:       502,
			RiskLevel:    ContextRiskMedium,
			ReviewStatus: ContextReviewPending,
		},
	}
	require.NoError(t, CreateContextRecordsBatch(batch))

	// OmitBody omits large payload fields while preserving byte sizes and metadata.
	omitted, total, err := GetContextRecords(ContextRecordFilter{OmitBody: true}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 3, total)
	require.Len(t, omitted, 3)
	assert.Equal(t, "req-c3", omitted[0].RequestId)
	assert.Empty(t, omitted[1].Request)
	assert.Empty(t, omitted[1].Response)
	assert.Empty(t, omitted[1].ConversationJSON)
	assert.Equal(t, 58, omitted[1].RequestBytes)
	assert.Equal(t, 1, omitted[1].MediaStripped)
	assert.True(t, omitted[1].Encrypted)

	// RiskLevel="flagged" excludes clean records.
	flagged, flaggedTotal, err := GetContextRecords(ContextRecordFilter{RiskLevel: "flagged"}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 2, flaggedTotal)
	assert.Len(t, flagged, 2)

	// Status range ("4xx", "5xx") and exact ("200"), Truncated, ChannelId, Ip, UpstreamRequestId.
	truncTrue := true
	byFilters, fTotal, err := GetContextRecords(ContextRecordFilter{
		UpstreamRequestId: "up-2",
		ChannelId:         12,
		Ip:                "10.0.0.2",
		Status:            "4xx",
		Truncated:         &truncTrue,
		Keyword:           "100% SECRET_token",
	}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, fTotal)
	require.Len(t, byFilters, 1)
	assert.Equal(t, "req-c2", byFilters[0].RequestId)

	// Wildcard characters in Keyword must be escaped, not act as SQL wildcards.
	noMatch, noMatchTotal, err := GetContextRecords(ContextRecordFilter{Keyword: "100%_nope"}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 0, noMatchTotal)
	assert.Empty(t, noMatch)

	// GetContextRecordById & UpdateContextRecordReview.
	byID, err := GetContextRecordById(byFilters[0].Id)
	require.NoError(t, err)
	require.NotNil(t, byID)
	assert.Equal(t, "req-c2", byID.RequestId)

	nilRec, err := GetContextRecordById(999999)
	require.NoError(t, err)
	assert.Nil(t, nilRec)

	updated, err := UpdateContextRecordReview(byID.Id, ContextReviewViolation, "confirmed leak", "secops", 9000)
	require.NoError(t, err)
	assert.EqualValues(t, 1, updated)

	afterReview, err := GetContextRecordById(byID.Id)
	require.NoError(t, err)
	require.NotNil(t, afterReview)
	assert.Equal(t, ContextReviewViolation, afterReview.ReviewStatus)
	assert.Equal(t, "confirmed leak", afterReview.ReviewNote)
	assert.Equal(t, "secops", afterReview.ReviewedBy)
	assert.EqualValues(t, 9000, afterReview.ReviewedAt)

	// StreamContextRecords streams newest-first.
	var streamed []string
	err = StreamContextRecords(context.Background(), ContextRecordFilter{ChannelId: 12}, func(rec *ContextRecord) error {
		streamed = append(streamed, rec.RequestId)
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, []string{"req-c3", "req-c2"}, streamed)

	// DeleteContextRecords honors new filters.
	deleted, err := DeleteContextRecords(ContextRecordFilter{Status: "5xx", ReviewStatus: ContextReviewPending})
	require.NoError(t, err)
	assert.EqualValues(t, 1, deleted)

	assert.GreaterOrEqual(t, hookCalls, 7)
}

func TestBlacklistContextCorrelationDeduplicationScopeAndClickHouseSQL(t *testing.T) {
	newContextRecordLogDB(t)

	var flushCalls int
	RegisterContextRecordFlushHook(func() {
		flushCalls++
	})
	t.Cleanup(func() {
		RegisterContextRecordFlushHook(nil)
	})

	longSession := strings.Repeat("s", 140)
	clampedLongSession := clampUTF8Bytes(longSession, 128)

	// Insert records spanning multiple users, tokens, sessions, and blacklist hits.
	recUser10Turn1 := &ContextRecord{
		RequestId:        "req-u10-t1",
		SessionId:        "shared-sess",
		UserId:           10,
		TokenId:          100,
		ModelName:        "gpt-4o",
		CreatedAt:        1000,
		Request:          `{"messages":[{"role":"user","content":"turn 1"}]}`,
		Response:         `{"choices":[{"message":{"content":"ok 1"}}]}`,
		ConversationJSON: `{"reply":"ok 1"}`,
		PreviewText:      "turn 1",
		Status:           200,
		RiskLevel:        ContextRiskClean,
	}
	recUser10Source := &ContextRecord{
		RequestId:        "req-u10-t2",
		SessionId:        "shared-sess",
		UserId:           10,
		TokenId:          100,
		ModelName:        "gpt-4o",
		CreatedAt:        2000,
		Request:          `{"messages":[{"role":"user","content":"trigger"}]}`,
		Response:         `{"error":{"code":"cyber_policy"}}`,
		ConversationJSON: `{"error_message":"cyber_policy"}`,
		PreviewText:      "trigger",
		Status:           400,
		RiskLevel:        ContextRiskBlocked,
		RiskTags:         "upstream:cyber_policy",
		RiskSummary:      `[{"source":"upstream","severity":"blocked","rule":"upstream:cyber_policy","detail":"cyber_policy"}]`,
	}
	recUser10HitSameSession := &ContextRecord{
		RequestId:   "req-u10-t3",
		SessionId:   "shared-sess",
		UserId:      10,
		TokenId:     100,
		ModelName:   "gpt-4o",
		CreatedAt:   3000,
		Request:     `{"messages":[{"role":"user","content":"blocked via session"}]}`,
		PreviewText: "blocked via session",
		Status:      400,
		RiskLevel:   ContextRiskBlocked,
		RiskTags:    "blacklist:conversation",
		RiskSummary: `[{"source":"blacklist","severity":"blocked","rule":"blacklist:conversation","detail":"rule=1 matched_by=session"}]`,
	}
	recUser10HitFingerprintNoSession := &ContextRecord{
		RequestId:   "req-u10-t4",
		SessionId:   "",
		UserId:      10,
		TokenId:     100,
		ModelName:   "gpt-4o",
		CreatedAt:   4000,
		Request:     `{"messages":[{"role":"user","content":"blocked via fp"}]}`,
		PreviewText: "blocked via fp",
		Status:      400,
		RiskLevel:   ContextRiskBlocked,
		RiskTags:    "blacklist:conversation",
		RiskSummary: `[{"source":"blacklist","severity":"blocked","rule":"blacklist:conversation","detail":"rule=1 matched_by=fingerprint"}]`,
	}
	// Same user (10), different token (101), same session_id -> matches user/global scope, NOT token:100 scope.
	recUser10OtherToken := &ContextRecord{
		RequestId: "req-u10-tok101",
		SessionId: "shared-sess",
		UserId:    10,
		TokenId:   101,
		CreatedAt: 2500,
		Status:    200,
		RiskLevel: ContextRiskClean,
	}
	// Different user (20), same session_id -> matches global scope ONLY, NOT user:10 or token:100.
	recUser20SameSession := &ContextRecord{
		RequestId: "req-u20-same",
		SessionId: "shared-sess",
		UserId:    20,
		TokenId:   200,
		CreatedAt: 3500,
		Status:    200,
		RiskLevel: ContextRiskClean,
	}
	// Rule 10 & Rule 21 hits must NEVER collide with Rule 1!
	recRule10Source := &ContextRecord{
		RequestId: "req-rule10-src",
		SessionId: "",
		UserId:    30,
		TokenId:   300,
		CreatedAt: 4100,
		Status:    400,
		RiskLevel: ContextRiskBlocked,
	}
	recRule10Hit := &ContextRecord{
		RequestId:   "req-rule10-hit",
		SessionId:   "",
		UserId:      30,
		TokenId:     300,
		CreatedAt:   4200,
		Status:      400,
		RiskLevel:   ContextRiskBlocked,
		RiskTags:    "blacklist:conversation",
		RiskSummary: `[{"source":"blacklist","severity":"blocked","rule":"blacklist:conversation","detail":"rule=10 matched_by=fingerprint"}]`,
	}
	recRule21Hit := &ContextRecord{
		RequestId:   "req-rule21-hit",
		SessionId:   "",
		UserId:      30,
		TokenId:     300,
		CreatedAt:   4300,
		Status:      400,
		RiskLevel:   ContextRiskBlocked,
		RiskTags:    "blacklist:conversation",
		RiskSummary: `[{"source":"blacklist","severity":"blocked","rule":"blacklist:conversation","detail":"rule=21 matched_by=fingerprint"}]`,
	}
	// >128-byte session_id clamped record.
	recLongSession := &ContextRecord{
		RequestId: "req-long-sess",
		SessionId: longSession,
		UserId:    40,
		TokenId:   400,
		CreatedAt: 5000,
		Status:    200,
		RiskLevel: ContextRiskClean,
	}

	allRecs := []*ContextRecord{
		recUser10Turn1,
		recUser10Source,
		recUser10HitSameSession,
		recUser10HitFingerprintNoSession,
		recUser10OtherToken,
		recUser20SameSession,
		recRule10Source,
		recRule10Hit,
		recRule21Hit,
		recLongSession,
	}
	for _, r := range allRecs {
		require.NoError(t, CreateContextRecord(r))
	}
	assert.Equal(t, clampedLongSession, recLongSession.SessionId)

	// Entry 1: token-scoped rule with ALL 4 tracks overlapping (source_record + source_request + session + blacklist_hit).
	entryToken := &ConversationBlacklist{
		Id:                    1,
		Scope:                 ConversationBlacklistScopeToken,
		UserId:                10,
		TokenId:               100,
		SessionId:             "shared-sess",
		SourceContextRecordId: recUser10Source.Id,
		SourceRequestId:       recUser10Source.RequestId,
		CreatedAt:             2000,
	}
	// Entry 2: user-scoped rule sharing session_id="shared-sess" (should include token 100 & 101 of user 10, exclude user 20).
	entryUser := &ConversationBlacklist{
		Id:        2,
		Scope:     ConversationBlacklistScopeUser,
		UserId:    10,
		SessionId: "shared-sess",
		CreatedAt: 2000,
	}
	// Entry 3: global-scoped rule sharing session_id="shared-sess" (includes user 10 + user 20).
	entryGlobal := &ConversationBlacklist{
		Id:        3,
		Scope:     ConversationBlacklistScopeGlobal,
		SessionId: "shared-sess",
		CreatedAt: 2000,
	}
	// Entry 10: auto-blocked fingerprint-only rule (source_context_record_id=0, source_request_id set, session_id="", plus rule=10 hit).
	entryRule10 := &ConversationBlacklist{
		Id:              10,
		Scope:           ConversationBlacklistScopeUser,
		UserId:          30,
		SourceRequestId: recRule10Source.RequestId,
		CreatedAt:       4100,
	}
	// Entry 11: manual fingerprint-only rule with 0 matching records.
	entryEmpty := &ConversationBlacklist{
		Id:        11,
		Scope:     ConversationBlacklistScopeGlobal,
		CreatedAt: 4500,
	}
	// Entry 12: manual rule with >128-byte session_id (must match clamped ContextRecord.SessionId).
	entryLongSess := &ConversationBlacklist{
		Id:        12,
		Scope:     ConversationBlacklistScopeUser,
		UserId:    40,
		SessionId: longSession,
		CreatedAt: 5000,
	}

	entries := []*ConversationBlacklist{entryToken, entryUser, entryGlobal, entryRule10, entryEmpty, entryLongSess}
	summaries, err := BatchSummarizeContextRecordsForBlacklists(entries)
	require.NoError(t, err)
	assert.Greater(t, flushCalls, 0)

	// Entry 1 (token:100): Turn1, Source, HitSameSession, HitFingerprintNoSession = 4 exact (no double counting, excludes token 101 & user 20 & rule=10/21).
	assert.Equal(t, int64(4), summaries[entryToken.Id].ContextCount)
	assert.True(t, summaries[entryToken.Id].HasContext)
	assert.Equal(t, recUser10HitFingerprintNoSession.Id, summaries[entryToken.Id].LatestContextRecordId)
	assert.Equal(t, int64(4000), summaries[entryToken.Id].LatestContextAt)

	// Entry 2 (user:10): Turn1, Source, HitSameSession, OtherToken = 4 (excludes user 20 & fingerprint-only hit of rule 1).
	assert.Equal(t, int64(4), summaries[entryUser.Id].ContextCount)
	assert.True(t, summaries[entryUser.Id].HasContext)
	assert.Equal(t, recUser10HitSameSession.Id, summaries[entryUser.Id].LatestContextRecordId)
	assert.Equal(t, int64(3000), summaries[entryUser.Id].LatestContextAt)

	// Entry 3 (global): Turn1, Source, HitSameSession, OtherToken, User20SameSession = 5.
	assert.Equal(t, int64(5), summaries[entryGlobal.Id].ContextCount)
	assert.True(t, summaries[entryGlobal.Id].HasContext)
	assert.Equal(t, recUser20SameSession.Id, summaries[entryGlobal.Id].LatestContextRecordId)
	assert.Equal(t, int64(3500), summaries[entryGlobal.Id].LatestContextAt)

	// Entry 10: SourceRequest + Rule10Hit = 2 (no collision with rule=1 or rule=21).
	assert.Equal(t, int64(2), summaries[entryRule10.Id].ContextCount)
	assert.True(t, summaries[entryRule10.Id].HasContext)
	assert.Equal(t, recRule10Hit.Id, summaries[entryRule10.Id].LatestContextRecordId)
	assert.Equal(t, int64(4200), summaries[entryRule10.Id].LatestContextAt)

	// Entry 11: 0 records.
	assert.Equal(t, int64(0), summaries[entryEmpty.Id].ContextCount)
	assert.False(t, summaries[entryEmpty.Id].HasContext)
	assert.Equal(t, 0, summaries[entryEmpty.Id].LatestContextRecordId)

	// Entry 12: >128-byte session_id matches clamped ContextRecord.SessionId.
	assert.Equal(t, int64(1), summaries[entryLongSess.Id].ContextCount)
	assert.Equal(t, recLongSession.Id, summaries[entryLongSess.Id].LatestContextRecordId)

	// Verify BatchSummarize agrees 100% with GetContextRecordsForConversationBlacklist for every entry!
	for _, e := range entries {
		page, qErr := GetContextRecordsForConversationBlacklist(e, ConversationBlacklistContextQuery{OmitBody: true, Order: "desc"}, 0, 20)
		require.NoError(t, qErr)
		assert.Equal(t, summaries[e.Id].ContextCount, page.Total, "entry %d count mismatch between batch and detail", e.Id)
		if page.Total > 0 {
			assert.Equal(t, summaries[e.Id].LatestContextRecordId, page.Items[0].Id, "entry %d latest_id mismatch", e.Id)
		}
	}

	// Verify exact classification, OmitBody, Order=asc vs desc, and preferred_context_record_id on Entry 1.
	pageDesc, err := GetContextRecordsForConversationBlacklist(entryToken, ConversationBlacklistContextQuery{OmitBody: true, Order: "desc"}, 0, 10)
	require.NoError(t, err)
	require.Len(t, pageDesc.Items, 4)
	assert.Equal(t, recUser10Source.Id, pageDesc.PreferredContextRecordId)
	assert.Equal(t, []string{ContextMatchReasonSourceRecord, ContextMatchReasonSourceReq, ContextMatchReasonSession, ContextMatchReasonBlacklistHit}, pageDesc.MatchStrategies)
	// Newest first: t4 (fp hit), t3 (session+hit), t2 (source), t1 (session).
	assert.Equal(t, recUser10HitFingerprintNoSession.Id, pageDesc.Items[0].Id)
	assert.Empty(t, pageDesc.Items[0].Request)
	assert.True(t, pageDesc.Items[0].IsBlacklistHit)
	assert.False(t, pageDesc.Items[0].IsSource)
	assert.Equal(t, []string{ContextMatchReasonBlacklistHit}, pageDesc.Items[0].MatchReasons)

	assert.Equal(t, recUser10HitSameSession.Id, pageDesc.Items[1].Id)
	assert.True(t, pageDesc.Items[1].IsBlacklistHit)
	assert.False(t, pageDesc.Items[1].IsSource)
	assert.Equal(t, []string{ContextMatchReasonSession, ContextMatchReasonBlacklistHit}, pageDesc.Items[1].MatchReasons)

	assert.Equal(t, recUser10Source.Id, pageDesc.Items[2].Id)
	assert.True(t, pageDesc.Items[2].IsSource)
	assert.False(t, pageDesc.Items[2].IsBlacklistHit)
	assert.Equal(t, []string{ContextMatchReasonSourceRecord, ContextMatchReasonSourceReq, ContextMatchReasonSession}, pageDesc.Items[2].MatchReasons)

	assert.Equal(t, recUser10Turn1.Id, pageDesc.Items[3].Id)
	assert.False(t, pageDesc.Items[3].IsSource)
	assert.False(t, pageDesc.Items[3].IsBlacklistHit)
	assert.Equal(t, []string{ContextMatchReasonSession}, pageDesc.Items[3].MatchReasons)

	// Ascending chronological order + OmitBody=false + pagination keeps preferred_context_record_id stable even on page 2.
	pageAsc2, err := GetContextRecordsForConversationBlacklist(entryToken, ConversationBlacklistContextQuery{OmitBody: false, Order: "asc"}, 2, 2)
	require.NoError(t, err)
	assert.Equal(t, int64(4), pageAsc2.Total)
	require.Len(t, pageAsc2.Items, 2)
	assert.Equal(t, recUser10HitSameSession.Id, pageAsc2.Items[0].Id)
	assert.NotEmpty(t, pageAsc2.Items[0].Request)
	assert.Equal(t, recUser10HitFingerprintNoSession.Id, pageAsc2.Items[1].Id)
	assert.Equal(t, recUser10Source.Id, pageAsc2.PreferredContextRecordId)

	// Entry 10 (no SourceContextRecordId, only SourceRequestId): preferred resolves to recRule10Source!
	pageRule10, err := GetContextRecordsForConversationBlacklist(entryRule10, ConversationBlacklistContextQuery{OmitBody: true, Order: "desc"}, 0, 10)
	require.NoError(t, err)
	assert.Equal(t, recRule10Source.Id, pageRule10.PreferredContextRecordId)

	// Entry 2 (no source_record, no source_request): preferred falls back to newest matched record even with order=asc!
	pageUserAsc, err := GetContextRecordsForConversationBlacklist(entryUser, ConversationBlacklistContextQuery{OmitBody: true, Order: "asc"}, 0, 2)
	require.NoError(t, err)
	assert.Equal(t, recUser10HitSameSession.Id, pageUserAsc.PreferredContextRecordId)

	// Verify ClickHouse SQL builder avoids ESCAPE '!' and adds created_at floor for partition pruning.
	chWhere, chArgs, _ := buildBlacklistContextMatchWhere(entryRule10, true)
	assert.NotContains(t, chWhere, "ESCAPE")
	assert.Contains(t, chWhere, "created_at >= ?")
	assert.Contains(t, chArgs, `%"rule=10 matched\_by=%`)
}

func extractSQLSelectColumns(query string) []string {
	upper := strings.ToUpper(query)
	selIdx := strings.Index(upper, "SELECT ")
	fromIdx := strings.Index(upper, " FROM ")
	if selIdx < 0 || fromIdx <= selIdx+7 {
		return nil
	}
	rawList := query[selIdx+7 : fromIdx]
	var cols []string
	for part := range strings.SplitSeq(rawList, ",") {
		col := strings.TrimSpace(part)
		if dot := strings.LastIndex(col, "."); dot >= 0 {
			col = col[dot+1:]
		}
		col = strings.Trim(col, "`\" ")
		if col != "" {
			cols = append(cols, col)
		}
	}
	return cols
}

func TestContextRecordViewProjectionAndCancellation(t *testing.T) {
	type dbTarget struct {
		name      string
		dbType    common.DatabaseType
		envVar    string
		dialector func(dsn string) gorm.Dialector
	}
	targets := []dbTarget{
		{
			name:   "sqlite",
			dbType: common.DatabaseTypeSQLite,
			dialector: func(string) gorm.Dialector {
				return sqlite.Open(":memory:")
			},
		},
		{
			name:   "mysql",
			dbType: common.DatabaseTypeMySQL,
			envVar: "TEST_MYSQL_DSN",
			dialector: func(dsn string) gorm.Dialector {
				return mysql.Open(dsn)
			},
		},
		{
			name:   "postgres",
			dbType: common.DatabaseTypePostgreSQL,
			envVar: "TEST_POSTGRES_DSN",
			dialector: func(dsn string) gorm.Dialector {
				return postgres.Open(dsn)
			},
		},
		{
			name:   "clickhouse",
			dbType: common.DatabaseTypeClickHouse,
			envVar: "TEST_CLICKHOUSE_DSN",
			dialector: func(dsn string) gorm.Dialector {
				return clickhouse.Open(normalizeClickHouseDSN(dsn))
			},
		},
	}

	for _, target := range targets {
		t.Run(target.name, func(t *testing.T) {
			dsn := ""
			if target.envVar != "" {
				dsn = strings.TrimSpace(os.Getenv(target.envVar))
				if dsn == "" {
					t.Skipf("%s is not configured", target.envVar)
				}
			}

			db, err := gorm.Open(target.dialector(dsn), &gorm.Config{})
			require.NoError(t, err)
			previousDB := LOG_DB
			previousType := common.LogDatabaseType()
			LOG_DB = db
			common.SetLogDatabaseType(target.dbType)
			t.Cleanup(func() {
				LOG_DB = previousDB
				common.SetLogDatabaseType(previousType)
				if sqlDB, closeErr := db.DB(); closeErr == nil {
					assert.NoError(t, sqlDB.Close())
				}
			})

			versionSQL := "SELECT version()"
			if target.dbType == common.DatabaseTypeSQLite {
				versionSQL = "SELECT sqlite_version()"
			}
			var dbVersion string
			require.NoError(t, db.Raw(versionSQL).Scan(&dbVersion).Error)
			t.Logf("%s version: %s", target.name, dbVersion)

			require.NoError(t, MigrateContextRecords())

			rec := &ContextRecord{
				RequestId:         "req-view-proj-" + target.name,
				UpstreamRequestId: "up-view-proj-1",
				SessionId:         "sess-view-proj-1",
				ChannelId:         7,
				Ip:                "198.51.100.1",
				RelayFormat:       "openai",
				UserId:            15,
				Username:          "alice",
				TokenId:           25,
				TokenName:         "key-alice",
				ModelName:         "gpt-4o",
				CreatedAt:         1700000100,
				Request:           `{"messages":[{"role":"user","content":"hello raw request"}]}`,
				Response:          `{"choices":[{"message":{"role":"assistant","content":"hello raw response"}}]}`,
				ConversationJSON:  `{"turns":[{"role":"user","text":"hello raw request"}],"reply":"hello raw response"}`,
				PreviewText:       "hello raw request | hello raw response",
				SearchText:        "secret search index text",
				RequestBytes:      60,
				ResponseBytes:     78,
				MediaStripped:     2,
				Encrypted:         false,
				Truncated:         true,
				Status:            200,
				IsStream:          true,
				RiskLevel:         ContextRiskMedium,
				RiskTags:          "rule:test",
				RiskSummary:       `[{"source":"keyword","severity":"medium","rule":"rule:test"}]`,
				ReviewStatus:      ContextReviewPending,
				ReviewedBy:        "reviewer",
				ReviewedAt:        1700000200,
				ReviewNote:        "check me",
			}
			require.NoError(t, CreateContextRecord(rec))
			require.Greater(t, rec.Id, 0)
			t.Cleanup(func() {
				_, _ = DeleteContextRecordById(rec.Id, 0)
			})

			var executedSQL []string
			callbackName := "test:capture_context_view_sql_" + target.name
			require.NoError(t, LOG_DB.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				if tx.Statement != nil {
					executedSQL = append(executedSQL, tx.Statement.SQL.String())
				}
			}))
			t.Cleanup(func() {
				_ = LOG_DB.Callback().Query().Remove(callbackName)
			})

			// 1. Conversation view: SQL projection strictly excludes request, response, search_text, and *.
			executedSQL = nil
			convRec, err := GetContextRecordByIdWithView(context.Background(), rec.Id, ContextRecordViewConversation)
			require.NoError(t, err)
			require.NotNil(t, convRec)
			require.Len(t, executedSQL, 1)
			convCols := extractSQLSelectColumns(executedSQL[0])
			assert.NotContains(t, convCols, "*")
			assert.NotContains(t, convCols, "request")
			assert.NotContains(t, convCols, "response")
			assert.NotContains(t, convCols, "search_text")
			assert.True(t, slices.Contains(convCols, "conversation_json"))
			assert.True(t, slices.Contains(convCols, "request_bytes"))
			assert.True(t, slices.Contains(convCols, "response_bytes"))
			assert.Empty(t, convRec.Request)
			assert.Empty(t, convRec.Response)
			assert.Empty(t, convRec.SearchText)
			assert.Equal(t, rec.ConversationJSON, convRec.ConversationJSON)
			assert.Equal(t, rec.RequestBytes, convRec.RequestBytes)
			assert.Equal(t, rec.ResponseBytes, convRec.ResponseBytes)
			assert.Equal(t, rec.UpstreamRequestId, convRec.UpstreamRequestId)
			assert.Equal(t, rec.SessionId, convRec.SessionId)
			assert.Equal(t, rec.ReviewNote, convRec.ReviewNote)

			// 2. Raw view: SQL projection strictly excludes conversation_json, search_text, and *.
			executedSQL = nil
			rawRec, err := GetContextRecordByIdWithView(context.Background(), rec.Id, ContextRecordViewRaw)
			require.NoError(t, err)
			require.NotNil(t, rawRec)
			require.Len(t, executedSQL, 1)
			rawCols := extractSQLSelectColumns(executedSQL[0])
			assert.NotContains(t, rawCols, "*")
			assert.NotContains(t, rawCols, "conversation_json")
			assert.NotContains(t, rawCols, "search_text")
			assert.True(t, slices.Contains(rawCols, "request"))
			assert.True(t, slices.Contains(rawCols, "response"))
			assert.Empty(t, rawRec.ConversationJSON)
			assert.Empty(t, rawRec.SearchText)
			assert.Equal(t, rec.Request, rawRec.Request)
			assert.Equal(t, rec.Response, rawRec.Response)
			assert.Equal(t, rec.RequestBytes, rawRec.RequestBytes)
			assert.Equal(t, rec.ResponseBytes, rawRec.ResponseBytes)

			// 3. Full (legacy) view: includes request, response, conversation_json and still omits search_text.
			executedSQL = nil
			fullRec, err := GetContextRecordByIdWithView(context.Background(), rec.Id, ContextRecordViewFull)
			require.NoError(t, err)
			require.NotNil(t, fullRec)
			require.Len(t, executedSQL, 1)
			fullCols := extractSQLSelectColumns(executedSQL[0])
			assert.NotContains(t, fullCols, "*")
			assert.NotContains(t, fullCols, "search_text")
			assert.True(t, slices.Contains(fullCols, "request"))
			assert.True(t, slices.Contains(fullCols, "response"))
			assert.True(t, slices.Contains(fullCols, "conversation_json"))
			assert.Equal(t, rec.Request, fullRec.Request)
			assert.Equal(t, rec.Response, fullRec.Response)
			assert.Equal(t, rec.ConversationJSON, fullRec.ConversationJSON)
			assert.Empty(t, fullRec.SearchText)

			// 4. Missing record returns (nil, nil) for every view.
			for _, view := range []ContextRecordView{ContextRecordViewFull, ContextRecordViewConversation, ContextRecordViewRaw} {
				missing, missingErr := GetContextRecordByIdWithView(context.Background(), 999999, view)
				require.NoError(t, missingErr)
				assert.Nil(t, missing)
			}

			// 5. Pre-canceled context returns context.Canceled without running flush hook or SQL query.
			flushCalls := 0
			RegisterContextRecordFlushHook(func() {
				flushCalls++
			})
			t.Cleanup(func() {
				RegisterContextRecordFlushHook(nil)
			})
			executedSQL = nil
			preCanceled, cancelPre := context.WithCancel(context.Background())
			cancelPre()
			canceledRec, err := GetContextRecordByIdWithView(preCanceled, rec.Id, ContextRecordViewConversation)
			assert.ErrorIs(t, err, context.Canceled)
			assert.Nil(t, canceledRec)
			assert.Equal(t, 0, flushCalls)
			assert.Empty(t, executedSQL)

			// 6. Mid-flush cancellation aborts before executing SQL.
			midCtx, cancelMid := context.WithCancel(context.Background())
			RegisterContextRecordFlushHook(func() {
				flushCalls++
				cancelMid()
			})
			executedSQL = nil
			midRec, err := GetContextRecordByIdWithView(midCtx, rec.Id, ContextRecordViewRaw)
			assert.ErrorIs(t, err, context.Canceled)
			assert.Nil(t, midRec)
			assert.Equal(t, 1, flushCalls)
			assert.Empty(t, executedSQL)
		})
	}
}
