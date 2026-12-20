package service

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupContextSearchCacheTestDB(t *testing.T) {
	t.Helper()
	truncate(t)
	require.NoError(t, model.DB.AutoMigrate(&model.ContextRecord{}))
	InvalidateContextSearchCache()
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM context_records")
		InvalidateContextSearchCache()
	})
}

func seedSearchCacheRecords(t *testing.T, count int) {
	t.Helper()
	batch := make([]*model.ContextRecord, 0, count)
	for i := range count {
		batch = append(batch, &model.ContextRecord{
			RequestId:        fmt.Sprintf("req-cache-%03d", i),
			UserId:           10,
			Username:         "cache-user",
			ModelName:        "gpt-4o",
			CreatedAt:        int64(1700000000 + i),
			PreviewText:      fmt.Sprintf("preview-%03d", i),
			SearchText:       fmt.Sprintf("search-%03d", i),
			Request:          fmt.Sprintf(`{"prompt":%d}`, i),
			Response:         fmt.Sprintf(`{"resp":%d}`, i),
			ConversationJSON: fmt.Sprintf(`{"turns":[{"text":"t-%d"}]}`, i),
			Status:           http.StatusOK,
			RiskLevel:        model.ContextRiskClean,
			ReviewStatus:     model.ContextReviewNone,
		})
	}
	require.NoError(t, model.CreateContextRecordsBatch(batch))
}

func countSQLCountQueries(t *testing.T, db *gorm.DB) *atomic.Int64 {
	t.Helper()
	var counter atomic.Int64
	callbackName := "test:count_queries_" + t.Name()
	require.NoError(t, db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement != nil && strings.Contains(strings.ToLower(tx.Statement.SQL.String()), "count(") {
			counter.Add(1)
		}
	}))
	t.Cleanup(func() {
		_ = db.Callback().Query().Remove(callbackName)
	})
	return &counter
}

func TestContextSearchCachePageHitMissAndPaginationSkipsCount(t *testing.T) {
	setupContextSearchCacheTestDB(t)
	seedSearchCacheRecords(t, 5)
	countQueries := countSQLCountQueries(t, model.LOG_DB)

	filter := model.ContextRecordFilter{UserId: 10, OmitBody: true}

	// Page 1 initial fetch: cache MISS, executes COUNT(*).
	recs1, total1, hit1, err := GetContextRecordsCached(context.Background(), filter, 0, 2, false)
	require.NoError(t, err)
	assert.False(t, hit1)
	assert.EqualValues(t, 5, total1)
	assert.Len(t, recs1, 2)
	assert.EqualValues(t, 1, countQueries.Load())

	// Page 1 repeat fetch: cache HIT, zero additional COUNT(*).
	recs1Again, total1Again, hit1Again, err := GetContextRecordsCached(context.Background(), filter, 0, 2, false)
	require.NoError(t, err)
	assert.True(t, hit1Again)
	assert.EqualValues(t, 5, total1Again)
	assert.Len(t, recs1Again, 2)
	assert.Equal(t, recs1[0].RequestId, recs1Again[0].RequestId)
	assert.EqualValues(t, 1, countQueries.Load())

	// Page 2 first fetch: page MISS, count HIT -> uses GetContextRecordsPageOnly (still only 1 COUNT(*)).
	recs2, total2, hit2, err := GetContextRecordsCached(context.Background(), filter, 2, 2, false)
	require.NoError(t, err)
	assert.False(t, hit2)
	assert.EqualValues(t, 5, total2)
	assert.Len(t, recs2, 2)
	assert.NotEqual(t, recs1[0].Id, recs2[0].Id)
	assert.EqualValues(t, 1, countQueries.Load(), "pagination should skip COUNT(*) via count cache hit")

	// Page 2 repeat fetch: cache HIT.
	_, total2Again, hit2Again, err := GetContextRecordsCached(context.Background(), filter, 2, 2, false)
	require.NoError(t, err)
	assert.True(t, hit2Again)
	assert.EqualValues(t, 5, total2Again)
	assert.EqualValues(t, 1, countQueries.Load())

	// OmitBody=false never reads/writes page cache, though it can still reuse count cache.
	fullFilter := model.ContextRecordFilter{UserId: 10, OmitBody: false}
	recsFull, totalFull, hitFull, err := GetContextRecordsCached(context.Background(), fullFilter, 0, 2, false)
	require.NoError(t, err)
	assert.False(t, hitFull)
	assert.EqualValues(t, 5, totalFull)
	assert.NotEmpty(t, recsFull[0].Request)
	_, _, hitFull2, err := GetContextRecordsCached(context.Background(), fullFilter, 0, 2, false)
	require.NoError(t, err)
	assert.False(t, hitFull2, "OmitBody=false must not serve from page cache")
}

func TestContextSearchCacheBypassInvalidateAndImmutability(t *testing.T) {
	setupContextSearchCacheTestDB(t)
	seedSearchCacheRecords(t, 3)

	filter := model.ContextRecordFilter{UserId: 10, OmitBody: true}
	recs, total, hit, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.False(t, hit)
	assert.EqualValues(t, 3, total)

	// Mutating returned record must not corrupt cached entries.
	originalReqID := recs[0].RequestId
	recs[0].RequestId = "mutated-by-caller"
	recs[0].PreviewText = "mutated-preview"

	recsHit, _, hit2, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.True(t, hit2)
	assert.Equal(t, originalReqID, recsHit[0].RequestId)
	assert.NotEqual(t, "mutated-preview", recsHit[0].PreviewText)

	// Insert new record directly in DB; normal query still sees stale cached count=3.
	seedSearchCacheRecords(t, 1)
	_, staleTotal, staleHit, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.True(t, staleHit)
	assert.EqualValues(t, 3, staleTotal)

	// bypassCache=true skips cache lookup, returns count=4, and refreshes cache.
	_, freshTotal, bypassHit, err := GetContextRecordsCached(context.Background(), filter, 0, 10, true)
	require.NoError(t, err)
	assert.False(t, bypassHit)
	assert.EqualValues(t, 4, freshTotal)

	// Insert another record and call InvalidateContextSearchCache; next fetch misses and observes count=5.
	seedSearchCacheRecords(t, 1)
	InvalidateContextSearchCache()
	_, invalidatedTotal, afterInvHit, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.False(t, afterInvHit)
	assert.EqualValues(t, 5, invalidatedTotal)
}

func TestContextSearchCacheLRUBoundedEviction(t *testing.T) {
	pageLRU := newContextSearchLRU[[]byte](contextSearchPageMaxEntries, contextSearchPageTTL)
	for i := range contextSearchPageMaxEntries + 10 {
		pageLRU.set(fmt.Sprintf("pg-%d", i), []byte("payload"))
	}
	_, okOldestPage := pageLRU.get("pg-0")
	assert.False(t, okOldestPage, "oldest page entry beyond 128 must be evicted")
	_, okNewestPage := pageLRU.get(fmt.Sprintf("pg-%d", contextSearchPageMaxEntries+9))
	assert.True(t, okNewestPage)

	countLRU := newContextSearchLRU[int64](contextSearchCountMaxEntries, contextSearchCountTTL)
	for i := range contextSearchCountMaxEntries + 10 {
		countLRU.set(fmt.Sprintf("cnt-%d", i), int64(i))
	}
	_, okOldestCount := countLRU.get("cnt-0")
	assert.False(t, okOldestCount, "oldest count entry beyond 256 must be evicted")
	valNewest, okNewestCount := countLRU.get(fmt.Sprintf("cnt-%d", contextSearchCountMaxEntries+9))
	assert.True(t, okNewestCount)
	assert.EqualValues(t, contextSearchCountMaxEntries+9, valNewest)
}

func TestContextSearchCacheWithRedisAndVersionInvalidation(t *testing.T) {
	setupContextSearchCacheTestDB(t)
	seedSearchCacheRecords(t, 2)

	mr, err := miniredis.Run()
	require.NoError(t, err)
	defer mr.Close()

	prevRedis := common.RedisEnabled
	prevRDB := common.RDB
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RDB = prevRDB
		common.RedisEnabled = prevRedis
	})

	filter := model.ContextRecordFilter{UserId: 10, OmitBody: true}
	_, total, hit, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.False(t, hit)
	assert.EqualValues(t, 2, total)

	// Clear only in-memory LRU to prove Redis L2 serves the hit!
	contextSearchCountCache.clear()
	contextSearchPageCache.clear()

	recsRedis, totalRedis, hitRedis, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.True(t, hitRedis)
	assert.EqualValues(t, 2, totalRedis)
	assert.Len(t, recsRedis, 2)

	// InvalidateContextSearchCache bumps Redis version key so subsequent query misses.
	InvalidateContextSearchCache()
	verVal, err := mr.Get(contextSearchVersionRedisKey)
	require.NoError(t, err)
	assert.Equal(t, "1", verVal)

	seedSearchCacheRecords(t, 1)
	_, totalAfterInv, hitAfterInv, err := GetContextRecordsCached(context.Background(), filter, 0, 10, false)
	require.NoError(t, err)
	assert.False(t, hitAfterInv)
	assert.EqualValues(t, 3, totalAfterInv)
}
