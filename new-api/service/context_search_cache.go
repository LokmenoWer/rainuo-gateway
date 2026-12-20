package service

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/go-redis/redis/v8"
)

const (
	contextSearchVersionRedisKey = "context_search:ver"
	contextSearchCountTTL        = 60 * time.Second
	contextSearchPageTTL         = 45 * time.Second
	contextSearchCountMaxEntries = 256
	contextSearchPageMaxEntries  = 128
	contextSearchRedisTimeout    = 1 * time.Second
)

type contextSearchLRUEntry[V any] struct {
	key       string
	value     V
	expiresAt time.Time
}

type contextSearchLRU[V any] struct {
	mu         sync.Mutex
	maxEntries int
	ttl        time.Duration
	list       *list.List
	items      map[string]*list.Element
}

func newContextSearchLRU[V any](maxEntries int, ttl time.Duration) *contextSearchLRU[V] {
	return &contextSearchLRU[V]{
		maxEntries: maxEntries,
		ttl:        ttl,
		list:       list.New(),
		items:      make(map[string]*list.Element),
	}
}

func (c *contextSearchLRU[V]) get(key string) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	elem, ok := c.items[key]
	if !ok {
		var zero V
		return zero, false
	}
	entry := elem.Value.(*contextSearchLRUEntry[V])
	if time.Now().After(entry.expiresAt) {
		c.list.Remove(elem)
		delete(c.items, key)
		var zero V
		return zero, false
	}
	c.list.MoveToFront(elem)
	return entry.value, true
}

func (c *contextSearchLRU[V]) set(key string, value V) {
	c.mu.Lock()
	defer c.mu.Unlock()
	expiresAt := time.Now().Add(c.ttl)
	if elem, ok := c.items[key]; ok {
		entry := elem.Value.(*contextSearchLRUEntry[V])
		entry.value = value
		entry.expiresAt = expiresAt
		c.list.MoveToFront(elem)
		return
	}
	entry := &contextSearchLRUEntry[V]{
		key:       key,
		value:     value,
		expiresAt: expiresAt,
	}
	elem := c.list.PushFront(entry)
	c.items[key] = elem
	for c.list.Len() > c.maxEntries {
		tail := c.list.Back()
		if tail == nil {
			break
		}
		tailEntry := tail.Value.(*contextSearchLRUEntry[V])
		delete(c.items, tailEntry.key)
		c.list.Remove(tail)
	}
}

func (c *contextSearchLRU[V]) clear() {
	c.mu.Lock()
	c.list.Init()
	c.items = make(map[string]*list.Element)
	c.mu.Unlock()
}

var (
	contextSearchLocalVersion atomic.Uint64
	contextSearchCountCache   = newContextSearchLRU[int64](contextSearchCountMaxEntries, contextSearchCountTTL)
	contextSearchPageCache    = newContextSearchLRU[[]byte](contextSearchPageMaxEntries, contextSearchPageTTL)
)

// InvalidateContextSearchCache bumps the local and Redis search cache versions
// and clears in-memory LRU entries so subsequent queries observe fresh DB state.
func InvalidateContextSearchCache() {
	contextSearchLocalVersion.Add(1)
	contextSearchCountCache.clear()
	contextSearchPageCache.clear()
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		_, _ = common.RDB.Incr(rCtx, contextSearchVersionRedisKey).Result()
		cancel()
	}
}

func currentContextSearchVersion() string {
	localVer := contextSearchLocalVersion.Load()
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		val, err := common.RDB.Get(rCtx, contextSearchVersionRedisKey).Result()
		cancel()
		if err == nil {
			return fmt.Sprintf("%d-%s", localVer, val)
		}
		if errors.Is(err, redis.Nil) {
			return fmt.Sprintf("%d-0", localVer)
		}
	}
	return strconv.FormatUint(localVer, 10)
}

type contextSearchFilterKey struct {
	UserId            int    `json:"user_id"`
	Username          string `json:"username"`
	TokenId           int    `json:"token_id"`
	TokenName         string `json:"token_name"`
	ModelName         string `json:"model_name"`
	RequestId         string `json:"request_id"`
	UpstreamRequestId string `json:"upstream_request_id"`
	SessionId         string `json:"session_id"`
	ChannelId         int    `json:"channel_id"`
	Ip                string `json:"ip"`
	Keyword           string `json:"keyword"`
	RiskLevel         string `json:"risk_level"`
	ReviewStatus      string `json:"review_status"`
	Status            string `json:"status"`
	Truncated         string `json:"truncated"`
	StartTimestamp    int64  `json:"start_timestamp"`
	EndTimestamp      int64  `json:"end_timestamp"`
}

func hashContextRecordFilter(filter model.ContextRecordFilter) string {
	truncated := "nil"
	if filter.Truncated != nil {
		if *filter.Truncated {
			truncated = "true"
		} else {
			truncated = "false"
		}
	}
	canonical := contextSearchFilterKey{
		UserId:            filter.UserId,
		Username:          filter.Username,
		TokenId:           filter.TokenId,
		TokenName:         filter.TokenName,
		ModelName:         filter.ModelName,
		RequestId:         filter.RequestId,
		UpstreamRequestId: filter.UpstreamRequestId,
		SessionId:         filter.SessionId,
		ChannelId:         filter.ChannelId,
		Ip:                filter.Ip,
		Keyword:           filter.Keyword,
		RiskLevel:         filter.RiskLevel,
		ReviewStatus:      filter.ReviewStatus,
		Status:            filter.Status,
		Truncated:         truncated,
		StartTimestamp:    filter.StartTimestamp,
		EndTimestamp:      filter.EndTimestamp,
	}
	encoded, _ := json.Marshal(canonical)
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:16])
}

func getCachedContextSearchCount(key string) (int64, bool) {
	if total, ok := contextSearchCountCache.get(key); ok {
		return total, true
	}
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		raw, err := common.RDB.Get(rCtx, key).Result()
		cancel()
		if err == nil {
			if parsed, parseErr := strconv.ParseInt(raw, 10, 64); parseErr == nil {
				contextSearchCountCache.set(key, parsed)
				return parsed, true
			}
		}
	}
	return 0, false
}

func setCachedContextSearchCount(key string, total int64) {
	contextSearchCountCache.set(key, total)
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		_ = common.RDB.Set(rCtx, key, strconv.FormatInt(total, 10), contextSearchCountTTL).Err()
		cancel()
	}
}

func unmarshalContextSearchPage(raw []byte) ([]*model.ContextRecord, error) {
	var records []*model.ContextRecord
	if err := json.Unmarshal(raw, &records); err != nil {
		return nil, err
	}
	if records == nil {
		records = make([]*model.ContextRecord, 0)
	}
	return records, nil
}

func getCachedContextSearchPage(key string) ([]*model.ContextRecord, bool) {
	if raw, ok := contextSearchPageCache.get(key); ok {
		if records, err := unmarshalContextSearchPage(raw); err == nil {
			return records, true
		}
	}
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		raw, err := common.RDB.Get(rCtx, key).Bytes()
		cancel()
		if err == nil {
			if records, unmarshalErr := unmarshalContextSearchPage(raw); unmarshalErr == nil {
				contextSearchPageCache.set(key, raw)
				return records, true
			}
		}
	}
	return nil, false
}

func setCachedContextSearchPage(key string, records []*model.ContextRecord) {
	if records == nil {
		records = make([]*model.ContextRecord, 0)
	}
	raw, err := json.Marshal(records)
	if err != nil {
		return
	}
	contextSearchPageCache.set(key, raw)
	if common.RedisEnabled && common.RDB != nil {
		rCtx, cancel := context.WithTimeout(context.Background(), contextSearchRedisTimeout)
		_ = common.RDB.Set(rCtx, key, raw, contextSearchPageTTL).Err()
		cancel()
	}
}

// GetContextRecordsCached returns paginated context records and total count using
// Redis + bounded in-memory LRU caching. Only OmitBody=true list pages are cached;
// count hits during pagination skip COUNT(*) via model.GetContextRecordsPageOnly.
func GetContextRecordsCached(
	ctx context.Context,
	filter model.ContextRecordFilter,
	start int,
	limit int,
	bypassCache bool,
) (records []*model.ContextRecord, total int64, cacheHit bool, err error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, 0, false, err
	}

	ver := currentContextSearchVersion()
	filterHash := hashContextRecordFilter(filter)
	cntKey := fmt.Sprintf("ctx_search:v%s:cnt:%s", ver, filterHash)
	pgKey := fmt.Sprintf("ctx_search:v%s:pg:%s:%d:%d:%t", ver, filterHash, start, limit, filter.OmitBody)

	if bypassCache {
		records, total, err = model.GetContextRecords(filter, start, limit)
		if err != nil {
			return nil, 0, false, err
		}
		setCachedContextSearchCount(cntKey, total)
		if filter.OmitBody {
			setCachedContextSearchPage(pgKey, records)
		}
		return records, total, false, nil
	}

	cachedTotal, countHit := getCachedContextSearchCount(cntKey)
	if filter.OmitBody && countHit {
		if cachedRecords, pageHit := getCachedContextSearchPage(pgKey); pageHit {
			return cachedRecords, cachedTotal, true, nil
		}
	}

	if countHit {
		records, err = model.GetContextRecordsPageOnly(filter, start, limit)
		if err != nil {
			return nil, 0, false, err
		}
		total = cachedTotal
	} else {
		records, total, err = model.GetContextRecords(filter, start, limit)
		if err != nil {
			return nil, 0, false, err
		}
		setCachedContextSearchCount(cntKey, total)
	}

	if filter.OmitBody {
		setCachedContextSearchPage(pgKey, records)
	}
	return records, total, false, nil
}
