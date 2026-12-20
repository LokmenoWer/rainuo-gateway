package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
)

const (
	PoolCircuitStateClosed   = "closed"
	PoolCircuitStateOpen     = "open"
	PoolCircuitStateHalfOpen = "half_open"

	poolCircuitRedisPrefix      = "pool:cb:"
	poolCircuitProbeRedisPrefix = "pool:cb:probe:"
	poolCircuitRedisTimeout     = 200 * time.Millisecond
	poolCircuitRedisRefresh     = time.Second
	poolProbeLeaseDuration      = 15 * time.Second
	ginKeyPoolProbeChannels     = "pool_probe_channel_ids"
)

type PoolCircuitState struct {
	ChannelID           int       `json:"channel_id"`
	ConsecutiveFailures int       `json:"consecutive_failures"`
	FirstFailureAt      time.Time `json:"first_failure_at,omitempty"`
	LastFailureAt       time.Time `json:"last_failure_at,omitempty"`
	OpenUntil           time.Time `json:"open_until,omitempty"`
	TrippedByDialError  bool      `json:"tripped_by_dial_error,omitempty"`
	ProbeInFlight       bool      `json:"probe_in_flight,omitempty"`
	ProbeExpiresAt      time.Time `json:"probe_expires_at,omitempty"`
	LastError           string    `json:"last_error,omitempty"`
}

var (
	poolCircuitMu  sync.Mutex
	poolCircuitMap = map[int]*PoolCircuitState{}
	// When each channel's local state was last read from or written to Redis.
	poolCircuitSyncedAt = map[int]time.Time{}

	poolCircuitOpenHooks []func(channelID int, channelName string, reason string)
)

func poolCircuitRedisKey(channelID int) string {
	return fmt.Sprintf("%s%d", poolCircuitRedisPrefix, channelID)
}

func poolCircuitProbeRedisKey(channelID int) string {
	return fmt.Sprintf("%s%d", poolCircuitProbeRedisPrefix, channelID)
}

// ClearPoolCircuitBreakersForTest resets all circuit breaker states.
func ClearPoolCircuitBreakersForTest() {
	poolCircuitMu.Lock()
	poolCircuitMap = map[int]*PoolCircuitState{}
	poolCircuitSyncedAt = map[int]time.Time{}
	poolCircuitMu.Unlock()
}

// loadPoolCircuitStateLocked returns the circuit state of channelID. Channel
// selection calls this on every request, so the local copy is served as long
// as it was synced with Redis within poolCircuitRedisRefresh; a circuit opened
// by another gateway process is therefore seen at most that much later.
func loadPoolCircuitStateLocked(channelID int) *PoolCircuitState {
	st := poolCircuitMap[channelID]
	redisReady := common.RedisEnabled && common.RDB != nil
	if redisReady && (st == nil || time.Since(poolCircuitSyncedAt[channelID]) >= poolCircuitRedisRefresh) {
		ctx, cancel := context.WithTimeout(context.Background(), poolCircuitRedisTimeout)
		raw, err := common.RDB.Get(ctx, poolCircuitRedisKey(channelID)).Result()
		cancel()
		// A failed read also counts as a sync, so a slow Redis is not retried
		// by every request while the lock is held.
		poolCircuitSyncedAt[channelID] = time.Now()
		if err == nil && raw != "" {
			var loaded PoolCircuitState
			if common.UnmarshalJsonStr(raw, &loaded) == nil {
				loaded.ChannelID = channelID
				st = &loaded
			}
		} else if errors.Is(err, redis.Nil) {
			st = nil
		}
	}
	if st == nil {
		st = &PoolCircuitState{ChannelID: channelID}
	}
	poolCircuitMap[channelID] = st
	return st
}

func releasePoolProbeLeaseLocked(channelID int) {
	if !common.RedisEnabled || common.RDB == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), poolCircuitRedisTimeout)
	_ = common.RDB.Del(ctx, poolCircuitProbeRedisKey(channelID)).Err()
	cancel()
}

func persistPoolCircuitStateLocked(st *PoolCircuitState) {
	if st == nil || !common.RedisEnabled || common.RDB == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), poolCircuitRedisTimeout)
	defer cancel()
	poolCircuitSyncedAt[st.ChannelID] = time.Now()
	if st.ConsecutiveFailures == 0 && st.OpenUntil.IsZero() && !st.ProbeInFlight {
		_ = common.RDB.Del(ctx, poolCircuitRedisKey(st.ChannelID)).Err()
		return
	}
	ttl := 10 * time.Minute
	if encoded, err := common.Marshal(st); err == nil {
		_ = common.RDB.Set(ctx, poolCircuitRedisKey(st.ChannelID), string(encoded), ttl).Err()
	}
}

func markGinContextProbeClaimed(c *gin.Context, channelID int) {
	if c == nil {
		return
	}
	var ids []int
	if raw, exists := c.Get(ginKeyPoolProbeChannels); exists {
		ids, _ = raw.([]int)
	}
	c.Set(ginKeyPoolProbeChannels, append(ids, channelID))
}

// GetPoolCircuitStatus returns ("closed" | "open" | "half_open", openUntil).
func GetPoolCircuitStatus(channelID int, now time.Time) (string, time.Time) {
	if !operation_setting.GetPoolSetting().CircuitBreakerEnabled {
		return PoolCircuitStateClosed, time.Time{}
	}
	poolCircuitMu.Lock()
	defer poolCircuitMu.Unlock()

	st := loadPoolCircuitStateLocked(channelID)
	if st.OpenUntil.IsZero() {
		return PoolCircuitStateClosed, time.Time{}
	}
	if now.Before(st.OpenUntil) {
		return PoolCircuitStateOpen, st.OpenUntil
	}
	return PoolCircuitStateHalfOpen, st.OpenUntil
}

// AllowPoolCircuitBreaker reports whether channelID may receive a request at
// now. When the circuit is half-open, only one concurrent probe request is
// admitted; other concurrent requests skip to fallback channels.
func AllowPoolCircuitBreaker(c *gin.Context, channelID int, now time.Time) bool {
	if !operation_setting.GetPoolSetting().CircuitBreakerEnabled {
		return true
	}
	poolCircuitMu.Lock()
	defer poolCircuitMu.Unlock()

	st := loadPoolCircuitStateLocked(channelID)
	if st.OpenUntil.IsZero() {
		return true
	}
	if now.Before(st.OpenUntil) {
		return false
	}
	// Half-open: allow if this gin.Context already claimed the probe, or if no
	// unexpired probe is currently in flight.
	if c != nil {
		if raw, exists := c.Get(ginKeyPoolProbeChannels); exists {
			if ids, ok := raw.([]int); ok {
				for _, id := range ids {
					if id == channelID {
						return true
					}
				}
			}
		}
	}
	// A probe known to be in flight needs no Redis round trip to be refused.
	if st.ProbeInFlight && now.Before(st.ProbeExpiresAt) {
		return false
	}
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), poolCircuitRedisTimeout)
		acquired, rErr := common.RDB.SetNX(ctx, poolCircuitProbeRedisKey(channelID), "1", poolProbeLeaseDuration).Result()
		cancel()
		if rErr == nil {
			if !acquired {
				return false
			}
			st.ProbeInFlight = true
			st.ProbeExpiresAt = now.Add(poolProbeLeaseDuration)
			persistPoolCircuitStateLocked(st)
			markGinContextProbeClaimed(c, channelID)
			return true
		}
	}
	st.ProbeInFlight = true
	st.ProbeExpiresAt = now.Add(poolProbeLeaseDuration)
	persistPoolCircuitStateLocked(st)
	markGinContextProbeClaimed(c, channelID)
	return true
}

// IsPoolChannelRoutable combines the pool availability snapshot check (Item 7)
// and passive circuit breaker check (Item 8) for a Type=59 channel.
func IsPoolChannelRoutable(c *gin.Context, ch *model.Channel, now time.Time) bool {
	if ch == nil {
		return false
	}
	if ch.Type != constant.ChannelTypeSub2API {
		return true
	}
	if !IsPoolChannelAvailableBySnapshot(ch, now) {
		return false
	}
	return AllowPoolCircuitBreaker(c, ch.Id, now)
}

// PromoteDialTrippedPoolCircuitToHalfOpen lets a dial-tripped circuit recover
// immediately once a scheduled snapshot confirms Sub2API /health is back up.
func PromoteDialTrippedPoolCircuitToHalfOpen(channelID int) {
	poolCircuitMu.Lock()
	defer poolCircuitMu.Unlock()

	st := loadPoolCircuitStateLocked(channelID)
	if st == nil || !st.TrippedByDialError {
		return
	}
	now := time.Now()
	if now.Before(st.OpenUntil) {
		st.OpenUntil = now
		st.ProbeInFlight = false
		st.ProbeExpiresAt = time.Time{}
		releasePoolProbeLeaseLocked(channelID)
		persistPoolCircuitStateLocked(st)
	}
}

// RecordPoolChannelSuccess closes an open/half-open circuit and resets failure
// counters after a successful relay response from a Type=59 channel.
func RecordPoolChannelSuccess(channelID int, channelType int) {
	if channelType != constant.ChannelTypeSub2API || channelID <= 0 {
		return
	}
	poolCircuitMu.Lock()
	defer poolCircuitMu.Unlock()

	st := loadPoolCircuitStateLocked(channelID)
	if st.ConsecutiveFailures == 0 && st.OpenUntil.IsZero() && !st.ProbeInFlight {
		return
	}
	st.ConsecutiveFailures = 0
	st.FirstFailureAt = time.Time{}
	st.LastFailureAt = time.Time{}
	st.OpenUntil = time.Time{}
	st.TrippedByDialError = false
	st.ProbeInFlight = false
	st.ProbeExpiresAt = time.Time{}
	st.LastError = ""
	releasePoolProbeLeaseLocked(channelID)
	persistPoolCircuitStateLocked(st)
}

func isPoolCircuitBreakerFailure(apiErr *types.NewAPIError) (countable bool, dialFailure bool) {
	if apiErr == nil {
		return false, false
	}
	if apiErr.GetErrorCode() == types.ErrorCodeDoRequestFailed {
		// The client giving up says nothing about the pool.
		if errors.Is(apiErr, context.Canceled) {
			return false, false
		}
		// Only a refused or unreachable connection means Sub2API is down and
		// trips the circuit at once; timeouts and resets count toward the
		// threshold like any other failure.
		var opErr *net.OpError
		return true, errors.As(apiErr, &opErr) && opErr.Op == "dial"
	}
	switch apiErr.StatusCode {
	case http.StatusBadGateway, http.StatusServiceUnavailable:
		return true, false
	default:
		return false, false
	}
}

func shouldTriggerReactiveSnapshotRefresh(apiErr *types.NewAPIError) bool {
	if apiErr == nil {
		return false
	}
	countable, _ := isPoolCircuitBreakerFailure(apiErr)
	return countable || apiErr.StatusCode == http.StatusTooManyRequests
}

// RecordPoolChannelFailure updates the passive circuit breaker and reactive
// pool snapshot when a Type=59 channel fails during relay.
func RecordPoolChannelFailure(c *gin.Context, channelError types.ChannelError, apiErr *types.NewAPIError, _ *relaycommon.RelayInfo) {
	if channelError.ChannelType != constant.ChannelTypeSub2API || channelError.ChannelId <= 0 || apiErr == nil {
		return
	}
	// The relay error hides the transport error behind a fixed message, so the
	// breaker classifies the transport error the request left on the context.
	if c != nil && apiErr.GetErrorCode() == types.ErrorCodeDoRequestFailed {
		if transportErr, ok := c.Get(common.UpstreamTransportErrorKey); ok {
			if cause, isErr := transportErr.(error); isErr && cause != nil {
				apiErr = types.NewError(cause, types.ErrorCodeDoRequestFailed)
			}
		}
	}

	if shouldTriggerReactiveSnapshotRefresh(apiErr) {
		if ch, err := model.CacheGetChannel(channelError.ChannelId); err == nil && ch != nil {
			RefreshPoolSnapshotReactive(ch)
		} else if model.DB != nil {
			if dbCh, dbErr := model.GetChannelById(channelError.ChannelId, true); dbErr == nil && dbCh != nil {
				RefreshPoolSnapshotReactive(dbCh)
			}
		}
	}

	RecordPoolChannelFailureAt(channelError.ChannelId, channelError.ChannelName, apiErr, time.Now())
}

// RecordPoolChannelFailureAt records a failure at an explicit timestamp (used
// directly by unit tests for deterministic window/cooldown testing).
func RecordPoolChannelFailureAt(channelID int, channelName string, apiErr *types.NewAPIError, now time.Time) {
	cfg := operation_setting.GetPoolSetting()
	if !cfg.CircuitBreakerEnabled || channelID <= 0 || apiErr == nil {
		return
	}

	countable, dialFailure := isPoolCircuitBreakerFailure(apiErr)
	poolCircuitMu.Lock()
	st := loadPoolCircuitStateLocked(channelID)

	wasHalfOpen := !st.OpenUntil.IsZero() && !now.Before(st.OpenUntil)
	if !countable {
		// Release any half-open probe lease on non-circuit errors (e.g. 400).
		if st.ProbeInFlight || wasHalfOpen {
			st.ProbeInFlight = false
			st.ProbeExpiresAt = time.Time{}
			releasePoolProbeLeaseLocked(channelID)
			persistPoolCircuitStateLocked(st)
		}
		poolCircuitMu.Unlock()
		return
	}

	window := time.Duration(cfg.CircuitBreakerWindowSec) * time.Second
	openDuration := time.Duration(cfg.CircuitBreakerOpenSec) * time.Second

	if !st.LastFailureAt.IsZero() && now.Sub(st.LastFailureAt) > window {
		st.ConsecutiveFailures = 0
		st.FirstFailureAt = time.Time{}
	}
	if st.ConsecutiveFailures == 0 {
		st.FirstFailureAt = now
	}
	st.ConsecutiveFailures++
	st.LastFailureAt = now
	st.LastError = apiErr.Error()
	st.ProbeInFlight = false
	st.ProbeExpiresAt = time.Time{}
	releasePoolProbeLeaseLocked(channelID)

	justOpened := false
	if wasHalfOpen || dialFailure || st.ConsecutiveFailures >= cfg.CircuitBreakerThreshold {
		justOpened = st.OpenUntil.IsZero() || !now.Before(st.OpenUntil)
		st.OpenUntil = now.Add(openDuration)
		st.TrippedByDialError = dialFailure
	}
	persistPoolCircuitStateLocked(st)
	reason := st.LastError
	poolCircuitMu.Unlock()

	if justOpened {
		logger.LogWarn(context.Background(), common.LogText(
			"pool circuit breaker opened for channel #%d (%s) for %ds: %s",
			channelID, channelName, cfg.CircuitBreakerOpenSec, common.LocalLogPreview(reason),
		))
		for _, hook := range poolCircuitOpenHooks {
			hook(channelID, channelName, reason)
		}
	}
}

// GetPoolCircuitSummary returns the current passive circuit breaker state
// ("closed", "open", or "half_open") for UI diagnostics.
func GetPoolCircuitSummary(channelID int, now time.Time) (state string, openUntil *time.Time, lastError string) {
	if channelID <= 0 || !operation_setting.GetPoolSetting().CircuitBreakerEnabled {
		return "closed", nil, ""
	}
	poolCircuitMu.Lock()
	defer poolCircuitMu.Unlock()
	st := loadPoolCircuitStateLocked(channelID)
	if st == nil || st.OpenUntil.IsZero() {
		return "closed", nil, ""
	}
	if now.Before(st.OpenUntil) {
		until := st.OpenUntil
		return "open", &until, st.LastError
	}
	return "half_open", nil, st.LastError
}
