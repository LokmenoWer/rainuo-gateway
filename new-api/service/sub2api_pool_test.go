package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestFetchSub2APIPool(t *testing.T) {
	const adminKey = "admin-test-key"
	var accountPages []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			page := r.URL.Query().Get("page")
			accountPages = append(accountPages, page)
			if page == "1" {
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"id":3,"name":"a","platform":"openai","type":"oauth","status":"active","schedulable":true,"concurrency":10,"current_concurrency":4,"group_ids":[2],"credentials":{"access_token":"secret"}}]}}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"id":4,"name":"b","platform":"openai","type":"oauth","status":"error","error_message":"Authentication failed (401)","schedulable":false,"rate_limit_reset_at":"2026-11-12T10:00:00+08:00"}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	pool, err := FetchSub2APIPool(context.Background(), server.URL+"/", adminKey)
	require.NoError(t, err)

	assert.Equal(t, []string{"1", "2"}, accountPages)
	require.Len(t, pool.Groups, 1)
	assert.Equal(t, "openai-pool", pool.Groups[0].Name)
	require.Len(t, pool.Accounts, 2)
	assert.Equal(t, int64(3), pool.Accounts[0].ID)
	assert.Equal(t, 4, pool.Accounts[0].CurrentConcurrency)
	assert.Equal(t, []int64{2}, pool.Accounts[0].GroupIDs)
	assert.Equal(t, "error", pool.Accounts[1].Status)
	assert.False(t, pool.Accounts[1].Schedulable)
	require.NotNil(t, pool.Accounts[1].RateLimitResetAt)

	_, err = FetchSub2APIPool(context.Background(), server.URL, "wrong-key")
	require.ErrorContains(t, err, "status 401")

	_, err = FetchSub2APIPool(context.Background(), server.URL, "")
	require.ErrorContains(t, err, "not configured")
}

func TestCollectSub2APIPoolSnapshotOpsAndFallback(t *testing.T) {
	const adminKey = "admin-test-key"
	healthStatus := http.StatusOK
	opsEnabled := true
	opsStatus := http.StatusOK
	futureTime := time.Now().Add(10 * time.Minute).Format(time.RFC3339)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.WriteHeader(healthStatus)
			_, _ = w.Write([]byte(`{"status":"ok"}`))
			return
		}
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/ops/account-availability":
			w.WriteHeader(opsStatus)
			if opsStatus != http.StatusOK {
				return
			}
			if !opsEnabled {
				_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":false,"group":{},"account":{}}}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":true,"group":{"2":{"group_id":2,"group_name":"openai-pool","platform":"openai","total_accounts":3,"available_count":2}}}}`))
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"},{"id":5,"name":"empty-pool","platform":"gemini","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(fmt.Sprintf(`{"code":0,"data":{"pages":1,"items":[
				{"id":1,"name":"ok-acc","platform":"openai","status":"active","schedulable":true,"group_ids":[2]},
				{"id":2,"name":"rl-acc","platform":"openai","status":"active","schedulable":true,"rate_limit_reset_at":%q,"group_ids":[2]},
				{"id":3,"name":"paused-acc","platform":"openai","status":"active","schedulable":false,"group_ids":[2]}
			]}}`, futureTime)))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	// 1. Primary path: /health + /ops/account-availability
	snap := CollectSub2APIPoolSnapshot(context.Background(), server.URL, server.URL, adminKey, time.Minute)
	require.True(t, snap.Healthy)
	assert.Equal(t, "ops_realtime", snap.Source)
	assert.Equal(t, int64(2), snap.Groups[2].AvailableCount)

	// 2. Fallback path when ops monitoring is disabled (enabled=false)
	opsEnabled = false
	snap = CollectSub2APIPoolSnapshot(context.Background(), server.URL, server.URL, adminKey, time.Minute)
	require.True(t, snap.Healthy)
	assert.Equal(t, "accounts_fallback", snap.Source)
	assert.Equal(t, int64(3), snap.Groups[2].TotalAccounts)
	assert.Equal(t, int64(1), snap.Groups[2].AvailableCount)
	assert.Equal(t, int64(0), snap.Groups[5].AvailableCount)

	// 3. Fallback path when ops endpoint returns 503
	opsStatus = http.StatusServiceUnavailable
	snap = CollectSub2APIPoolSnapshot(context.Background(), server.URL, server.URL, adminKey, time.Minute)
	require.True(t, snap.Healthy)
	assert.Equal(t, "accounts_fallback", snap.Source)
	assert.Equal(t, int64(1), snap.Groups[2].AvailableCount)

	// 4. Unhealthy instance when /health fails
	healthStatus = http.StatusServiceUnavailable
	snap = CollectSub2APIPoolSnapshot(context.Background(), server.URL, server.URL, adminKey, time.Minute)
	assert.False(t, snap.Healthy)
}

func TestPoolAwareChannelSelectAndCircuitBreaker(t *testing.T) {
	originalDB := model.DB
	originalMemCache := common.MemoryCacheEnabled
	originalRedis := common.RedisEnabled

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))

	model.DB = db
	common.MemoryCacheEnabled = true
	common.RedisEnabled = false
	ClearPoolSnapshotsForTest()
	ClearPoolCircuitBreakersForTest()

	t.Cleanup(func() {
		ClearPoolSnapshotsForTest()
		ClearPoolCircuitBreakersForTest()
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemCache
		common.RedisEnabled = originalRedis
		if originalMemCache && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})

	poolBaseURL := "http://127.0.0.1:18081"
	fallbackBaseURL := "http://127.0.0.1:18082"
	poolPrio := int64(10)
	fallbackPrio := int64(0)
	autoBanOff := 0

	poolCh := &model.Channel{
		Name:     "sub2api-pool",
		Type:     constant.ChannelTypeSub2API,
		Status:   common.ChannelStatusEnabled,
		Key:      "sk-pool",
		BaseURL:  &poolBaseURL,
		Models:   "gpt-4o-mini",
		Group:    "default",
		Priority: &poolPrio,
		AutoBan:  &autoBanOff,
	}
	poolCh.SetOtherSettings(kitdto.ChannelOtherSettings{
		Sub2APIGroupID:  2,
		Sub2APIAdminURL: poolBaseURL,
	})
	require.NoError(t, db.Create(poolCh).Error)
	require.NoError(t, poolCh.AddAbilities(db))

	fallbackCh := &model.Channel{
		Name:     "direct-fallback",
		Type:     constant.ChannelTypeOpenAI,
		Status:   common.ChannelStatusEnabled,
		Key:      "sk-direct",
		BaseURL:  &fallbackBaseURL,
		Models:   "gpt-4o-mini",
		Group:    "default",
		Priority: &fallbackPrio,
	}
	require.NoError(t, db.Create(fallbackCh).Error)
	require.NoError(t, fallbackCh.AddAbilities(db))
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	selectOnce := func() (*model.Channel, *gin.Context) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		ch, _, selErr := CacheGetRandomSatisfiedChannel(&RetryParam{
			Ctx:        c,
			TokenGroup: "default",
			ModelName:  "gpt-4o-mini",
			Retry:      common.GetPointer(0),
		})
		require.NoError(t, selErr)
		require.NotNil(t, ch)
		return ch, c
	}

	// 1. Missing snapshot fails open -> selects pool channel (priority 10).
	chosen, _ := selectOnce()
	assert.Equal(t, poolCh.Id, chosen.Id)

	// 2. Snapshot reports group 2 has 0 available accounts -> skips pool channel on attempt 0.
	now := time.Now()
	SaveSub2APIPoolSnapshot(&Sub2APIPoolSnapshot{
		InstanceKey:       Sub2APIInstanceKey(poolBaseURL, poolBaseURL),
		AdminURL:          poolBaseURL,
		Healthy:           true,
		HasGroupInventory: true,
		Groups: map[int64]Sub2APIGroupAvailability{
			2: {GroupID: 2, TotalAccounts: 2, AvailableCount: 0},
		},
		TotalGroups:            1,
		TotalAvailableAccounts: 0,
		CollectedAt:            now,
		ExpiresAt:              now.Add(time.Minute),
	})
	chosen, _ = selectOnce()
	assert.Equal(t, fallbackCh.Id, chosen.Id)

	// 3. Expired snapshot fails open -> routes back to pool channel.
	SaveSub2APIPoolSnapshot(&Sub2APIPoolSnapshot{
		InstanceKey: Sub2APIInstanceKey(poolBaseURL, poolBaseURL),
		AdminURL:    poolBaseURL,
		Healthy:     false,
		CollectedAt: now.Add(-2 * time.Minute),
		ExpiresAt:   now.Add(-1 * time.Second),
	})
	// Force ExpiresAt in memory to be in the past without SaveSub2APIPoolSnapshot extending it.
	poolSnapshotMu.Lock()
	poolSnapshotMemCache[Sub2APIInstanceKey(poolBaseURL, poolBaseURL)] = sub2APISnapshotCacheEntry{
		snapshot: &Sub2APIPoolSnapshot{
			InstanceKey: Sub2APIInstanceKey(poolBaseURL, poolBaseURL),
			Healthy:     false,
			ExpiresAt:   time.Now().Add(-time.Second),
		},
		redisSyncedAt: time.Now(),
	}
	poolSnapshotMu.Unlock()
	chosen, _ = selectOnce()
	assert.Equal(t, poolCh.Id, chosen.Id)

	// 4. Passive circuit breaker: 3 consecutive 503s open the circuit for 30s.
	ClearPoolSnapshotsForTest()
	err503 := types.NewErrorWithStatusCode(errors.New("upstream 503"), types.ErrorCodeBadResponseStatusCode, http.StatusServiceUnavailable)
	base := time.Now()
	RecordPoolChannelFailureAt(poolCh.Id, poolCh.Name, err503, base)
	chosen, _ = selectOnce()
	assert.Equal(t, poolCh.Id, chosen.Id)

	RecordPoolChannelFailureAt(poolCh.Id, poolCh.Name, err503, base.Add(time.Second))
	RecordPoolChannelFailureAt(poolCh.Id, poolCh.Name, err503, base.Add(2*time.Second))

	state, _ := GetPoolCircuitStatus(poolCh.Id, base.Add(3*time.Second))
	assert.Equal(t, PoolCircuitStateOpen, state)
	chosen, _ = selectOnce()
	assert.Equal(t, fallbackCh.Id, chosen.Id)

	// 5. Transition to half-open: only one concurrent probe request is admitted.
	poolCircuitMu.Lock()
	poolCircuitMap[poolCh.Id].OpenUntil = time.Now().Add(-time.Millisecond)
	poolCircuitMu.Unlock()

	probeChosen, _ := selectOnce()
	assert.Equal(t, poolCh.Id, probeChosen.Id)
	secondConcurrentChosen, _ := selectOnce()
	assert.Equal(t, fallbackCh.Id, secondConcurrentChosen.Id)

	// 6. Probe success closes the circuit so subsequent requests all use poolCh.
	RecordPoolChannelSuccess(poolCh.Id, constant.ChannelTypeSub2API)
	state, _ = GetPoolCircuitStatus(poolCh.Id, time.Now())
	assert.Equal(t, PoolCircuitStateClosed, state)
	chosen, _ = selectOnce()
	assert.Equal(t, poolCh.Id, chosen.Id)

	// 7. The relay hides the transport error behind a fixed message; the breaker
	// classifies the one left on the request context.
	relayFailure := func(transportErr error) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set(common.UpstreamTransportErrorKey, transportErr)
		hidden := types.NewError(transportErr, types.ErrorCodeDoRequestFailed, types.ErrOptionWithHideErrMsg("upstream error: do request failed"))
		RecordPoolChannelFailure(c, *types.NewChannelError(poolCh.Id, poolCh.Type, poolCh.Name, false, "", false), hidden, nil)
	}
	poolURL := poolBaseURL + "/v1/chat/completions"
	relayFailure(&url.Error{Op: "Post", URL: poolURL, Err: context.Canceled})
	state, _ = GetPoolCircuitStatus(poolCh.Id, time.Now())
	assert.Equal(t, PoolCircuitStateClosed, state, "a client disconnect must not open the circuit")

	relayFailure(&url.Error{Op: "Post", URL: poolURL, Err: &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED}})
	state, _ = GetPoolCircuitStatus(poolCh.Id, time.Now())
	assert.Equal(t, PoolCircuitStateOpen, state, "a refused connection opens the circuit at once")
}

func TestPoolCircuitBreakerMultiProcessRedisSyncAndConcurrentHalfOpenProbe(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })

	origRedisEnabled := common.RedisEnabled
	origRDB := common.RDB
	common.RedisEnabled = true
	common.RDB = rdb
	ClearPoolCircuitBreakersForTest()
	t.Cleanup(func() {
		common.RedisEnabled = origRedisEnabled
		common.RDB = origRDB
		ClearPoolCircuitBreakersForTest()
	})

	const chID = 77
	now := time.Now()

	// Process A checks healthy channel first, populating its local memory map with closed state.
	assert.True(t, AllowPoolCircuitBreaker(nil, chID, now))

	// Process B records 3 consecutive 503s in Redis.
	err503 := types.NewErrorWithStatusCode(errors.New("upstream 503"), types.ErrorCodeBadResponseStatusCode, http.StatusServiceUnavailable)
	RecordPoolChannelFailureAt(chID, "pool-ch", err503, now)
	RecordPoolChannelFailureAt(chID, "pool-ch", err503, now.Add(time.Second))
	RecordPoolChannelFailureAt(chID, "pool-ch", err503, now.Add(2*time.Second))

	// Simulate Process A still holding a stale closed entry in its in-memory map:
	// once its local copy is older than the Redis refresh interval, Process A
	// reloads from Redis and sees the open circuit.
	poolCircuitMu.Lock()
	poolCircuitMap[chID] = &PoolCircuitState{ChannelID: chID}
	poolCircuitSyncedAt[chID] = time.Now().Add(-2 * poolCircuitRedisRefresh)
	poolCircuitMu.Unlock()

	st, _ := GetPoolCircuitStatus(chID, now.Add(3*time.Second))
	assert.Equal(t, PoolCircuitStateOpen, st)
	assert.False(t, AllowPoolCircuitBreaker(nil, chID, now.Add(3*time.Second)))

	// Dial-tripped promotion on another process with empty in-memory map must load from Redis.
	const dialChID = 78
	dialErr := types.NewError(&net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED}, types.ErrorCodeDoRequestFailed)
	RecordPoolChannelFailureAt(dialChID, "dial-ch", dialErr, now)
	dialState, _ := GetPoolCircuitStatus(dialChID, now.Add(time.Second))
	assert.Equal(t, PoolCircuitStateOpen, dialState, "a refused connection opens the circuit at once")

	// A client that disconnects before the response says nothing about the pool.
	const cancelChID = 79
	cancelErr := types.NewError(&url.Error{Op: "Post", URL: "http://127.0.0.1:8080/v1/responses", Err: context.Canceled}, types.ErrorCodeDoRequestFailed)
	for i := range 5 {
		RecordPoolChannelFailureAt(cancelChID, "cancel-ch", cancelErr, now.Add(time.Duration(i)*time.Second))
	}
	cancelState, _ := GetPoolCircuitStatus(cancelChID, now.Add(5*time.Second))
	assert.Equal(t, PoolCircuitStateClosed, cancelState)

	// An upstream timeout counts toward the threshold instead of tripping at once.
	const timeoutChID = 80
	timeoutErr := types.NewError(&url.Error{Op: "Post", URL: "http://127.0.0.1:8080/v1/responses", Err: context.DeadlineExceeded}, types.ErrorCodeDoRequestFailed)
	RecordPoolChannelFailureAt(timeoutChID, "timeout-ch", timeoutErr, now)
	timeoutState, _ := GetPoolCircuitStatus(timeoutChID, now.Add(time.Second))
	assert.Equal(t, PoolCircuitStateClosed, timeoutState)
	RecordPoolChannelFailureAt(timeoutChID, "timeout-ch", timeoutErr, now.Add(time.Second))
	RecordPoolChannelFailureAt(timeoutChID, "timeout-ch", timeoutErr, now.Add(2*time.Second))
	timeoutState, _ = GetPoolCircuitStatus(timeoutChID, now.Add(3*time.Second))
	assert.Equal(t, PoolCircuitStateOpen, timeoutState)

	ClearPoolCircuitBreakersForTest()
	PromoteDialTrippedPoolCircuitToHalfOpen(dialChID)
	dialState, _ = GetPoolCircuitStatus(dialChID, time.Now().Add(time.Millisecond))
	assert.Equal(t, PoolCircuitStateHalfOpen, dialState)

	// Force chID into half-open in Redis and race 25 concurrent goroutines:
	// atomic SetNX must admit exactly 1 probe.
	halfOpenState := &PoolCircuitState{
		ChannelID:           chID,
		ConsecutiveFailures: 3,
		OpenUntil:           now.Add(-time.Second),
	}
	poolCircuitMu.Lock()
	persistPoolCircuitStateLocked(halfOpenState)
	poolCircuitMap = map[int]*PoolCircuitState{}
	poolCircuitMu.Unlock()

	const workers = 25
	var admitted atomic.Int32
	var wg sync.WaitGroup
	startGate := make(chan struct{})
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			if AllowPoolCircuitBreaker(c, chID, time.Now()) {
				admitted.Add(1)
			}
		}()
	}
	close(startGate)
	wg.Wait()
	assert.Equal(t, int32(1), admitted.Load(), "exactly one concurrent half-open probe must be admitted")

	// When Process B closes the circuit on probe success, Process A holding a
	// stale open entry observes redis.Nil on its next refresh and allows traffic.
	RecordPoolChannelSuccess(chID, constant.ChannelTypeSub2API)
	poolCircuitMu.Lock()
	poolCircuitMap[chID] = &PoolCircuitState{
		ChannelID: chID,
		OpenUntil: time.Now().Add(30 * time.Second),
	}
	poolCircuitSyncedAt[chID] = time.Now().Add(-2 * poolCircuitRedisRefresh)
	poolCircuitMu.Unlock()
	assert.True(t, AllowPoolCircuitBreaker(nil, chID, time.Now()))
}

func TestListPoolInstanceTargetsURLNormalizationAndExplicitKeyPrecedence(t *testing.T) {
	t.Setenv("SUB2API_ADMIN_URL", "http://127.0.0.1:8080/")
	t.Setenv("SUB2API_ADMIN_API_KEY", "stale-env-admin-key")

	chEnvFallback := &model.Channel{
		Id:      1,
		Name:    "pool-env-fallback",
		Type:    constant.ChannelTypeSub2API,
		BaseURL: common.GetPointer("http://127.0.0.1:8080"),
	}
	chExplicitRotated := &model.Channel{
		Id:      2,
		Name:    "pool-explicit-rotated",
		Type:    constant.ChannelTypeSub2API,
		BaseURL: common.GetPointer("HTTP://127.0.0.1:8080///"),
	}
	chExplicitRotated.SetOtherSettings(kitdto.ChannelOtherSettings{
		Sub2APIAdminURL:    "http://127.0.0.1:8080///",
		Sub2APIAdminAPIKey: "rotated-explicit-key",
	})
	chSecondInstance := &model.Channel{
		Id:      3,
		Name:    "pool-second-instance",
		Type:    constant.ChannelTypeSub2API,
		BaseURL: common.GetPointer("http://127.0.0.1:9090/"),
	}
	chSecondInstance.SetOtherSettings(kitdto.ChannelOtherSettings{
		Sub2APIAdminURL:    "http://127.0.0.1:9090///",
		Sub2APIAdminAPIKey: "second-instance-key",
	})

	// Explicit per-channel key must win regardless of channel ordering.
	targetsA := ListPoolInstanceTargets([]*model.Channel{chEnvFallback, chExplicitRotated, chSecondInstance})
	require.Len(t, targetsA, 2)
	assert.Equal(t, "http://127.0.0.1:8080", targetsA[0].InstanceKey)
	assert.Equal(t, "rotated-explicit-key", targetsA[0].AdminAPIKey)
	assert.Len(t, targetsA[0].Channels, 2)
	assert.Equal(t, "http://127.0.0.1:9090", targetsA[1].InstanceKey)
	assert.Equal(t, "second-instance-key", targetsA[1].AdminAPIKey)

	targetsB := ListPoolInstanceTargets([]*model.Channel{chExplicitRotated, chEnvFallback})
	require.Len(t, targetsB, 1)
	assert.Equal(t, "rotated-explicit-key", targetsB[0].AdminAPIKey)
}

func makeTestJWTWithEmail(email string) string {
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	payloadBytes, _ := json.Marshal(map[string]any{"email": email, "sub": "user-123"})
	payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	return header + "." + payload + ".sig"
}

func TestParseCPAAuthEntries(t *testing.T) {
	t.Run("single JSON object with BOM, nested tokens fallback, and expired->expires_at", func(t *testing.T) {
		raw := "\uFEFF" + `{
			"type": "Codex",
			"email": " alice@example.com ",
			"expired": "2026-12-01T00:00:00Z",
			"last_refresh": "2026-11-01T00:00:00Z",
			"disabled": false,
			"tokens": {
				"id_token": " id-tok-1 ",
				"access_token": " acc-tok-1 ",
				"refresh_token": " ref-tok-1 ",
				"account_id": " acct-1 "
			}
		}`
		entries, issues := ParseCPAAuthEntries([]string{"", "   ", raw})
		require.Empty(t, issues)
		require.Len(t, entries, 1)
		assert.Equal(t, map[string]any{
			"id_token":      "id-tok-1",
			"access_token":  "acc-tok-1",
			"refresh_token": "ref-tok-1",
			"account_id":    "acct-1",
			"email":         "alice@example.com",
			"expires_at":    "2026-12-01T00:00:00Z",
		}, entries[0])
	})

	t.Run("JSON array with non-codex skip, non-object fail, and missing tokens fail", func(t *testing.T) {
		raw := `[
			{"type":"gemini","email":"gem@example.com","access_token":"gem-tok"},
			{"type":"codex","email":"notok@example.com"},
			"not-an-object",
			{"type":"codex","refresh_token":"ref-only","expires_at":"2026-12-02T00:00:00Z","expiresAt":"2026-12-03T00:00:00Z","expired":"2026-12-04T00:00:00Z"}
		]`
		entries, issues := ParseCPAAuthEntries([]string{raw})
		require.Len(t, entries, 1)
		assert.Equal(t, map[string]any{
			"refresh_token": "ref-only",
			"expires_at":    "2026-12-02T00:00:00Z",
		}, entries[0])

		require.Len(t, issues, 3)
		assert.Equal(t, 1, issues[0].Index)
		assert.Equal(t, "skipped", issues[0].Action)
		assert.Equal(t, "gem@example.com", issues[0].Email)
		assert.Equal(t, `skipped unsupported type "gemini" (only codex is supported)`, issues[0].Message)

		assert.Equal(t, 2, issues[1].Index)
		assert.Equal(t, "failed", issues[1].Action)
		assert.Equal(t, "missing access_token and refresh_token", issues[1].Message)

		assert.Equal(t, 3, issues[2].Index)
		assert.Equal(t, "failed", issues[2].Action)
		assert.Equal(t, "entry must be a JSON object", issues[2].Message)
	})

	t.Run("JSONL with blank lines and invalid JSON line never echoes secret", func(t *testing.T) {
		secret := "super-secret-access-token-xyz"
		raw := "\n" +
			`{"type":"codex","access_token":"tok-a","expiresAt":"2026-12-05T00:00:00Z","expired":"2026-12-06T00:00:00Z"}` + "\n" +
			"\n" +
			`{broken json with "` + secret + `"` + "\n" +
			`{"access_token":"tok-b"}` + "\n"
		entries, issues := ParseCPAAuthEntries([]string{raw})
		require.Len(t, entries, 2)
		assert.Equal(t, "2026-12-05T00:00:00Z", entries[0]["expires_at"])
		assert.Equal(t, "tok-b", entries[1]["access_token"])

		require.Len(t, issues, 1)
		assert.Equal(t, 2, issues[0].Index)
		assert.Equal(t, "failed", issues[0].Action)
		assert.NotContains(t, issues[0].Message, secret)
	})
}

func TestImportSub2APICodexAccountsBehavior(t *testing.T) {
	t.Run("empty entries with local issues skips Sub2API call", func(t *testing.T) {
		called := false
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called = true
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		entries, issues := ParseCPAAuthEntries([]string{
			`{"type":"claude","email":"c@example.com","access_token":"c-tok"}`,
			`{"type":"codex","email":"bad@example.com"}`,
		})
		require.Empty(t, entries)
		res, err := ImportSub2APICodexAccounts(context.Background(), PoolInstanceTarget{
			InstanceKey: Sub2APIInstanceKey(srv.URL, ""),
			AdminURL:    srv.URL,
			AdminAPIKey: "adm-key",
		}, entries, PoolImportOptions{LocalIssues: issues})
		require.NoError(t, err)
		assert.False(t, called)
		assert.Equal(t, 2, res.Total)
		assert.Equal(t, 1, res.Skipped)
		assert.Equal(t, 1, res.Failed)
		assert.NotNil(t, res.GroupIDs)
		require.Len(t, res.Errors, 1)
		assert.Equal(t, 2, res.Errors[0].Index)
	})

	t.Run("multi-channel group resolution, proxy_id inheritance, forwarding, and secret scrubbing", func(t *testing.T) {
		var capturedBody map[string]any
		var importCalls int
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/health":
				w.WriteHeader(http.StatusOK)
			case "/api/v1/admin/groups/all":
				_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-oauth","platform":"openai","status":"active"},{"id":3,"name":"openai-apikey","platform":"openai","status":"active"},{"id":4,"name":"anthropic-pool","platform":"anthropic","status":"active"}]}`))
			case "/api/v1/admin/accounts":
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[
					{"id":10,"name":"existing@example.com","platform":"openai","type":"oauth","status":"active","schedulable":true,"proxy_id":77,"group_ids":[2]},
					{"id":11,"name":"existing2@example.com","platform":"openai","type":"oauth","status":"active","schedulable":true,"proxy_id":77,"group_ids":[2]},
					{"id":12,"name":"api-acc","platform":"openai","type":"apikey","status":"active","schedulable":true,"group_ids":[3]}
				]}}`))
			case "/api/v1/admin/ops/account-availability":
				_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":false}}`))
			case "/api/v1/admin/accounts/import/codex-session":
				importCalls++
				raw, _ := io.ReadAll(r.Body)
				_ = json.Unmarshal(raw, &capturedBody)
				_, _ = w.Write([]byte(`{"code":0,"data":{"total":1,"created":1,"items":[{"index":1,"name":"new@example.com","action":"created","account_id":99,"message":"ok token-secret-value-12345"}],"warnings":[{"index":1,"name":"new@example.com","message":"warn token-secret-value-12345"}]}}`))
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer srv.Close()

		chAnthropic := &model.Channel{Type: constant.ChannelTypeSub2API}
		chAnthropic.SetOtherSettings(kitdto.ChannelOtherSettings{Sub2APIGroupID: 4, Sub2APIAdminURL: srv.URL})
		chOpenAIAPIKey := &model.Channel{Type: constant.ChannelTypeSub2API}
		chOpenAIAPIKey.SetOtherSettings(kitdto.ChannelOtherSettings{Sub2APIGroupID: 3, Sub2APIAdminURL: srv.URL})
		chOpenAIOAuth := &model.Channel{Type: constant.ChannelTypeSub2API}
		chOpenAIOAuth.SetOtherSettings(kitdto.ChannelOtherSettings{Sub2APIGroupID: 2, Sub2APIAdminURL: srv.URL})

		entries, issues := ParseCPAAuthEntries([]string{
			`{"type":"gemini","email":"skip@example.com","access_token":"gem"}`,
			`{"type":"codex","email":"new@example.com","access_token":"token-secret-value-12345","refresh_token":"refresh-secret-value-999"}`,
		})
		conc := 5
		prio := 20
		res, err := ImportSub2APICodexAccounts(context.Background(), PoolInstanceTarget{
			InstanceKey: Sub2APIInstanceKey(srv.URL, ""),
			AdminURL:    srv.URL,
			AdminAPIKey: "adm-key",
			Channels:    []*model.Channel{chAnthropic, chOpenAIAPIKey, chOpenAIOAuth},
		}, entries, PoolImportOptions{
			UpdateExisting: true,
			Concurrency:    &conc,
			Priority:       &prio,
			LocalIssues:    issues,
		})
		require.NoError(t, err)
		assert.Equal(t, 1, importCalls)
		assert.Equal(t, []int64{2}, res.GroupIDs)
		assert.Equal(t, 2, res.Total)
		assert.Equal(t, 1, res.Created)
		assert.Equal(t, 1, res.Skipped)
		require.Len(t, res.Items, 2)
		assert.Equal(t, 1, res.Items[0].Index)
		assert.Equal(t, "skipped", res.Items[0].Action)
		assert.Equal(t, 2, res.Items[1].Index)
		assert.Equal(t, "created", res.Items[1].Action)
		assert.Equal(t, "new@example.com", res.Items[1].Email)
		assert.NotContains(t, res.Items[1].Message, "token-secret-value-12345")
		require.Len(t, res.Warnings, 1)
		assert.Equal(t, 2, res.Warnings[0].Index)
		assert.NotContains(t, res.Warnings[0].Message, "token-secret-value-12345")

		// Verify forwarded payload to Sub2API
		assert.Equal(t, []any{float64(2)}, capturedBody["group_ids"])
		assert.Equal(t, float64(77), capturedBody["proxy_id"])
		assert.Equal(t, float64(5), capturedBody["concurrency"])
		assert.Equal(t, float64(20), capturedBody["priority"])
		assert.Equal(t, true, capturedBody["update_existing"])
	})

	t.Run("update_existing=false deduplicates by email, JWT email claim, and account_id", func(t *testing.T) {
		importCalled := false
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v1/admin/groups/all":
				_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"}]}`))
			case "/api/v1/admin/accounts":
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[
					{"id":10,"name":"alice@example.com","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[2]},
					{"id":11,"name":"jwtuser@example.com","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[2]},
					{"id":12,"name":"acct-xyz","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[2]}
				]}}`))
			case "/api/v1/admin/accounts/import/codex-session":
				importCalled = true
				_, _ = w.Write([]byte(`{"code":0,"data":{"total":0}}`))
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer srv.Close()

		jwtTok := makeTestJWTWithEmail("JWTUser@example.com")
		entries, issues := ParseCPAAuthEntries([]string{
			`{"type":"codex","email":"ALICE@example.com","access_token":"tok-1"}`,
			fmt.Sprintf(`{"type":"codex","id_token":%q,"access_token":"tok-2"}`, jwtTok),
			`{"type":"codex","account_id":"ACCT-XYZ","access_token":"tok-3"}`,
		})
		res, err := ImportSub2APICodexAccounts(context.Background(), PoolInstanceTarget{
			InstanceKey: Sub2APIInstanceKey(srv.URL, ""),
			AdminURL:    srv.URL,
			AdminAPIKey: "adm-key",
		}, entries, PoolImportOptions{
			GroupIDs:       []int64{2},
			UpdateExisting: false,
			LocalIssues:    issues,
		})
		require.NoError(t, err)
		assert.False(t, importCalled)
		assert.Equal(t, 3, res.Total)
		assert.Equal(t, 3, res.Skipped)
		assert.Equal(t, 0, res.Created)
		for _, item := range res.Items {
			assert.Equal(t, "skipped", item.Action)
			assert.Equal(t, "account already exists", item.Message)
		}
	})

	t.Run("mixed proxy_id does not inherit and simple mock serializes non-nil group_ids", func(t *testing.T) {
		var rawPayload string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v1/admin/groups/all":
				_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"}]}`))
			case "/api/v1/admin/accounts":
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[
					{"id":1,"name":"a","platform":"openai","type":"oauth","proxy_id":10,"group_ids":[2]},
					{"id":2,"name":"b","platform":"openai","type":"oauth","proxy_id":20,"group_ids":[2]}
				]}}`))
			case "/api/v1/admin/accounts/import/codex-session":
				b, _ := io.ReadAll(r.Body)
				rawPayload = string(b)
				_, _ = w.Write([]byte(`{"code":0,"data":{"total":1,"created":1,"items":[{"index":1,"name":"c@example.com","action":"created","account_id":5}]}}`))
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer srv.Close()

		entries, _ := ParseCPAAuthEntries([]string{`{"type":"codex","email":"c@example.com","access_token":"tok-c"}`})
		res, err := ImportSub2APICodexAccounts(context.Background(), PoolInstanceTarget{
			InstanceKey: Sub2APIInstanceKey(srv.URL, ""),
			AdminURL:    srv.URL,
			AdminAPIKey: "adm-key",
		}, entries, PoolImportOptions{UpdateExisting: true})
		require.NoError(t, err)
		assert.Equal(t, 1, res.Created)
		assert.NotNil(t, res.GroupIDs)
		assert.Contains(t, rawPayload, `"group_ids":[]`)
		assert.NotContains(t, rawPayload, `"proxy_id"`)
	})
}
