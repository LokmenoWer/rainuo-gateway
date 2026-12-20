package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// Sub2APIQuotaWindow describes one subscription quota window (e.g. 5h or 7d)
// and its predicted exhaustion ETA at the current burn rate.
type Sub2APIQuotaWindow struct {
	Window                  string     `json:"window"`
	Utilization             float64    `json:"utilization"`
	ResetsAt                *time.Time `json:"resets_at,omitempty"`
	RemainingSeconds        int        `json:"remaining_seconds"`
	EstimatedExhaustSeconds *int       `json:"estimated_exhaust_seconds,omitempty"`
	EstimatedExhaustAt      *time.Time `json:"estimated_exhaust_at,omitempty"`
	ExhaustsBeforeReset     bool       `json:"exhausts_before_reset"`
	UsedRequests            int64      `json:"used_requests,omitempty"`
	LimitRequests           int64      `json:"limit_requests,omitempty"`
}

type Sub2APIAccountQuotaWindows struct {
	Source    string              `json:"source,omitempty"`
	UpdatedAt *time.Time          `json:"updated_at,omitempty"`
	FiveHour  *Sub2APIQuotaWindow `json:"five_hour,omitempty"`
	SevenDay  *Sub2APIQuotaWindow `json:"seven_day,omitempty"`
}

// Sub2APIPoolAccount is one upstream account of the Sub2API account pool, as
// shown on the pool page. Credential read endpoints are never exposed or
// proxied; CPA Codex import is strictly write-only and never reads or echoes
// credentials.
type Sub2APIPoolAccount struct {
	ID                      int64                       `json:"id"`
	InstanceKey             string                      `json:"instance_key,omitempty"`
	Name                    string                      `json:"name"`
	Platform                string                      `json:"platform"`
	Type                    string                      `json:"type"`
	Status                  string                      `json:"status"`
	ErrorMessage            string                      `json:"error_message"`
	Schedulable             bool                        `json:"schedulable"`
	Concurrency             int                         `json:"concurrency"`
	CurrentConcurrency      int                         `json:"current_concurrency"`
	Priority                int                         `json:"priority"`
	ProxyID                 *int64                      `json:"proxy_id,omitempty"`
	GroupIDs                []int64                     `json:"group_ids"`
	LastUsedAt              *time.Time                  `json:"last_used_at"`
	RateLimitResetAt        *time.Time                  `json:"rate_limit_reset_at"`
	OverloadUntil           *time.Time                  `json:"overload_until"`
	TempUnschedulableUntil  *time.Time                  `json:"temp_unschedulable_until"`
	TempUnschedulableReason string                      `json:"temp_unschedulable_reason"`
	QuotaWindows            *Sub2APIAccountQuotaWindows `json:"quota_windows,omitempty"`
}

type Sub2APIPoolGroup struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Platform string `json:"platform"`
	Status   string `json:"status"`
}

type Sub2APIPool struct {
	Groups   []Sub2APIPoolGroup   `json:"groups"`
	Accounts []Sub2APIPoolAccount `json:"accounts"`
}

type Sub2APIGroupAvailability struct {
	GroupID        int64  `json:"group_id"`
	GroupName      string `json:"group_name"`
	Platform       string `json:"platform"`
	TotalAccounts  int64  `json:"total_accounts"`
	AvailableCount int64  `json:"available_count"`
	RateLimitCount int64  `json:"rate_limit_count"`
	ErrorCount     int64  `json:"error_count"`
}

type Sub2APIAccountStatusBrief struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	Status       string `json:"status"`
	ErrorMessage string `json:"error_message,omitempty"`
}

type Sub2APIPoolSnapshot struct {
	InstanceKey            string                             `json:"instance_key"`
	AdminURL               string                             `json:"admin_url"`
	Healthy                bool                               `json:"healthy"`
	HealthError            string                             `json:"health_error,omitempty"`
	HasGroupInventory      bool                               `json:"has_group_inventory"`
	Source                 string                             `json:"source"`
	Groups                 map[int64]Sub2APIGroupAvailability `json:"groups"`
	TotalGroups            int                                `json:"total_groups"`
	TotalAvailableAccounts int64                              `json:"total_available_accounts"`
	Accounts               []Sub2APIAccountStatusBrief        `json:"accounts,omitempty"`
	CollectedAt            time.Time                          `json:"collected_at"`
	ExpiresAt              time.Time                          `json:"expires_at"`
}

type sub2APISnapshotCacheEntry struct {
	snapshot      *Sub2APIPoolSnapshot
	redisSyncedAt time.Time
}

const (
	sub2APIAdminTimeout  = 10 * time.Second
	sub2APIHealthTimeout = 3 * time.Second
	sub2APIAdminPageSize = 100
	// Bounds the account listing if Sub2API keeps reporting more pages.
	sub2APIAdminMaxPages = 50

	poolSnapshotRedisPrefix     = "pool:snapshot:"
	poolSnapshotL1RedisRefresh  = 3 * time.Second
	poolReactiveRefreshCooldown = 1 * time.Second
	poolReactiveRefreshTimeout  = 1500 * time.Millisecond
)

var (
	sub2APIAdminClient  = &http.Client{Timeout: sub2APIAdminTimeout}
	sub2APIHealthClient = &http.Client{Timeout: sub2APIHealthTimeout}

	poolSnapshotMu       sync.RWMutex
	poolSnapshotMemCache = map[string]sub2APISnapshotCacheEntry{}

	poolReactiveRefreshMu   sync.Mutex
	poolReactiveLastRefresh = map[string]time.Time{}
)

// NormalizeSub2APIURL trims whitespace and trailing slashes from a Sub2API URL.
func NormalizeSub2APIURL(raw string) string {
	return strings.TrimRight(strings.TrimSpace(raw), "/")
}

// Sub2APIInstanceKey returns the canonical cache key for a Sub2API instance.
func Sub2APIInstanceKey(adminURL string, gatewayURL string) string {
	target := NormalizeSub2APIURL(adminURL)
	if target == "" {
		target = NormalizeSub2APIURL(gatewayURL)
	}
	return strings.ToLower(target)
}

// ResolveSub2APIChannelInstance resolves the Sub2API instance URL and admin API
// key for a Type=59 channel, falling back to SUB2API_ADMIN_URL /
// SUB2API_ADMIN_API_KEY environment defaults.
func ResolveSub2APIChannelInstance(ch *model.Channel) (instanceKey string, gatewayURL string, adminURL string, adminAPIKey string) {
	instanceKey, gatewayURL, adminURL, adminAPIKey, _ = resolveSub2APIChannelInstanceDetailed(ch)
	return instanceKey, gatewayURL, adminURL, adminAPIKey
}

func resolveSub2APIChannelInstanceDetailed(ch *model.Channel) (instanceKey string, gatewayURL string, adminURL string, adminAPIKey string, hasCustomKey bool) {
	envAdminURL := NormalizeSub2APIURL(common.GetEnvOrDefaultString("SUB2API_ADMIN_URL", ""))
	envAdminKey := strings.TrimSpace(common.GetEnvOrDefaultString("SUB2API_ADMIN_API_KEY", ""))

	var chAdminURL, chAdminKey string
	if ch != nil {
		gatewayURL = NormalizeSub2APIURL(ch.GetBaseURL())
		settings := ch.GetOtherSettings()
		chAdminURL = NormalizeSub2APIURL(settings.Sub2APIAdminURL)
		if enc := strings.TrimSpace(settings.Sub2APIAdminAPIKeyEncrypted); enc != "" {
			if plain, err := common.DecryptSecret(enc); err == nil {
				chAdminKey = strings.TrimSpace(plain)
			}
		} else if plain := strings.TrimSpace(settings.Sub2APIAdminAPIKey); plain != "" {
			chAdminKey = plain
		}
	}

	adminURL = chAdminURL
	if adminURL == "" {
		adminURL = envAdminURL
	}
	if chAdminKey != "" {
		adminAPIKey = chAdminKey
		hasCustomKey = true
	} else if chAdminURL == "" || strings.EqualFold(chAdminURL, envAdminURL) {
		adminAPIKey = envAdminKey
	}
	instanceKey = Sub2APIInstanceKey(adminURL, gatewayURL)
	return instanceKey, gatewayURL, adminURL, adminAPIKey, hasCustomKey
}

// FetchSub2APIPool reads the groups and accounts of a Sub2API instance through
// its admin API, authenticated with a Sub2API admin API key.
func FetchSub2APIPool(ctx context.Context, baseURL string, adminAPIKey string) (*Sub2APIPool, error) {
	baseURL = NormalizeSub2APIURL(baseURL)
	if baseURL == "" || adminAPIKey == "" {
		return nil, errors.New("Sub2API admin URL or admin API key is not configured")
	}

	pool := &Sub2APIPool{Accounts: []Sub2APIPoolAccount{}}
	if err := getSub2APIAdmin(ctx, baseURL+"/api/v1/admin/groups/all", adminAPIKey, &pool.Groups); err != nil {
		return nil, err
	}
	for page := 1; page <= sub2APIAdminMaxPages; page++ {
		var list struct {
			Items []Sub2APIPoolAccount `json:"items"`
			Pages int                  `json:"pages"`
		}
		url := fmt.Sprintf("%s/api/v1/admin/accounts?page=%d&page_size=%d", baseURL, page, sub2APIAdminPageSize)
		if err := getSub2APIAdmin(ctx, url, adminAPIKey, &list); err != nil {
			return nil, err
		}
		pool.Accounts = append(pool.Accounts, list.Items...)
		if page >= list.Pages {
			break
		}
	}
	return pool, nil
}

const (
	sub2APIFiveHourWindowSeconds = 5 * 3600
	sub2APISevenDayWindowSeconds = 7 * 24 * 3600
	sub2APIBatchUsageChunkSize   = 100
)

type Sub2APIRawUsageProgress struct {
	Utilization      float64    `json:"utilization"`
	ResetsAt         *time.Time `json:"resets_at"`
	RemainingSeconds int        `json:"remaining_seconds"`
	UsedRequests     int64      `json:"used_requests,omitempty"`
	LimitRequests    int64      `json:"limit_requests,omitempty"`
}

// ComputeSub2APIQuotaWindow enriches one Sub2API UsageProgress window with the
// predicted exhaustion time based on current window burn rate.
func ComputeSub2APIQuotaWindow(windowName string, durationSeconds int, raw *Sub2APIRawUsageProgress, now time.Time) *Sub2APIQuotaWindow {
	if raw == nil {
		return nil
	}
	remaining := raw.RemainingSeconds
	if remaining <= 0 && raw.ResetsAt != nil && raw.ResetsAt.After(now) {
		remaining = int(raw.ResetsAt.Sub(now).Seconds())
	}
	if remaining < 0 {
		remaining = 0
	}
	w := &Sub2APIQuotaWindow{
		Window:           windowName,
		Utilization:      raw.Utilization,
		ResetsAt:         raw.ResetsAt,
		RemainingSeconds: remaining,
		UsedRequests:     raw.UsedRequests,
		LimitRequests:    raw.LimitRequests,
	}
	if raw.Utilization >= 100 {
		zero := 0
		exhaustAt := now
		w.EstimatedExhaustSeconds = &zero
		w.EstimatedExhaustAt = &exhaustAt
		w.ExhaustsBeforeReset = remaining > 0
		return w
	}
	if raw.Utilization > 0 && durationSeconds > 0 && remaining > 0 && remaining < durationSeconds {
		elapsed := float64(durationSeconds - remaining)
		burnRatePerSec := raw.Utilization / elapsed
		if burnRatePerSec > 0 {
			secToExhaust := int(math.Round((100.0 - raw.Utilization) / burnRatePerSec))
			if secToExhaust < 0 {
				secToExhaust = 0
			}
			exhaustAt := now.Add(time.Duration(secToExhaust) * time.Second)
			w.EstimatedExhaustSeconds = &secToExhaust
			w.EstimatedExhaustAt = &exhaustAt
			w.ExhaustsBeforeReset = secToExhaust < remaining
		}
	}
	return w
}

// FetchSub2APIAccountsBatchUsage fetches 5h / 7d subscription quota windows for
// the given account IDs via POST /api/v1/admin/accounts/usage/batch.
func FetchSub2APIAccountsBatchUsage(ctx context.Context, baseURL string, adminAPIKey string, accountIDs []int64, now time.Time) (map[int64]*Sub2APIAccountQuotaWindows, error) {
	baseURL = NormalizeSub2APIURL(baseURL)
	if baseURL == "" || adminAPIKey == "" {
		return nil, errors.New("Sub2API admin URL or admin API key is not configured")
	}
	out := make(map[int64]*Sub2APIAccountQuotaWindows, len(accountIDs))
	if len(accountIDs) == 0 {
		return out, nil
	}

	for start := 0; start < len(accountIDs); start += sub2APIBatchUsageChunkSize {
		end := start + sub2APIBatchUsageChunkSize
		if end > len(accountIDs) {
			end = len(accountIDs)
		}
		var resp struct {
			Usage map[string]*struct {
				Source    string                   `json:"source"`
				UpdatedAt *time.Time               `json:"updated_at"`
				FiveHour  *Sub2APIRawUsageProgress `json:"five_hour"`
				SevenDay  *Sub2APIRawUsageProgress `json:"seven_day"`
			} `json:"usage"`
			Errors map[string]string `json:"errors"`
		}
		payload := map[string]any{
			"account_ids": accountIDs[start:end],
			"force":       false,
		}
		if err := postSub2APIAdmin(ctx, baseURL+"/api/v1/admin/accounts/usage/batch", adminAPIKey, payload, &resp); err != nil {
			return out, err
		}
		for rawID, info := range resp.Usage {
			if info == nil {
				continue
			}
			aid, err := strconv.ParseInt(rawID, 10, 64)
			if err != nil || aid <= 0 {
				continue
			}
			fh := ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, info.FiveHour, now)
			sd := ComputeSub2APIQuotaWindow("7d", sub2APISevenDayWindowSeconds, info.SevenDay, now)
			if fh == nil && sd == nil {
				continue
			}
			out[aid] = &Sub2APIAccountQuotaWindows{
				Source:    info.Source,
				UpdatedAt: info.UpdatedAt,
				FiveHour:  fh,
				SevenDay:  sd,
			}
		}
	}
	return out, nil
}

// FetchSub2APIPoolWithUsage reads groups, accounts, and best-effort 5h / 7d
// subscription quota windows for the pool page.
func FetchSub2APIPoolWithUsage(ctx context.Context, baseURL string, adminAPIKey string) (*Sub2APIPool, error) {
	pool, err := FetchSub2APIPool(ctx, baseURL, adminAPIKey)
	if err != nil {
		return nil, err
	}
	instanceKey := Sub2APIInstanceKey(baseURL, "")
	accountIDs := make([]int64, 0, len(pool.Accounts))
	for i := range pool.Accounts {
		pool.Accounts[i].InstanceKey = instanceKey
		if pool.Accounts[i].ID > 0 {
			accountIDs = append(accountIDs, pool.Accounts[i].ID)
		}
	}
	if len(accountIDs) == 0 {
		return pool, nil
	}
	now := time.Now()
	usageByID, usageErr := FetchSub2APIAccountsBatchUsage(ctx, baseURL, adminAPIKey, accountIDs, now)
	if usageErr != nil {
		logger.LogWarn(ctx, common.LogText("Sub2API batch account usage fetch degraded (%s): %v", instanceKey, usageErr))
		return pool, nil
	}
	for i := range pool.Accounts {
		if qw, ok := usageByID[pool.Accounts[i].ID]; ok {
			pool.Accounts[i].QuotaWindows = qw
		}
	}
	return pool, nil
}

func getSub2APIAdmin(ctx context.Context, url string, adminAPIKey string, data any) error {
	return doSub2APIAdminRequest(ctx, http.MethodGet, url, adminAPIKey, nil, data)
}

func postSub2APIAdmin(ctx context.Context, url string, adminAPIKey string, reqPayload any, respData any) error {
	return doSub2APIAdminRequest(ctx, http.MethodPost, url, adminAPIKey, reqPayload, respData)
}

func doSub2APIAdminRequest(ctx context.Context, method string, url string, adminAPIKey string, reqPayload any, respData any) error {
	var bodyReader io.Reader
	if reqPayload != nil {
		encoded, err := common.Marshal(reqPayload)
		if err != nil {
			return fmt.Errorf("failed to marshal Sub2API admin payload: %w", err)
		}
		bodyReader = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("x-api-key", adminAPIKey)
	if reqPayload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := sub2APIAdminClient.Do(req)
	if err != nil {
		return fmt.Errorf("Sub2API admin request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, resp.Body)
		return fmt.Errorf("Sub2API admin request failed with status %d", resp.StatusCode)
	}
	envelope := struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    any    `json:"data"`
	}{Data: respData}
	if err := common.DecodeJson(resp.Body, &envelope); err != nil {
		return fmt.Errorf("Sub2API admin response is not valid JSON: %w", err)
	}
	if envelope.Code != 0 {
		msg := strings.TrimSpace(envelope.Message)
		if msg == "" {
			msg = fmt.Sprintf("code %d", envelope.Code)
		}
		return fmt.Errorf("Sub2API admin returned error: %s", msg)
	}
	return nil
}

// CheckSub2APIHealth checks GET <baseURL>/health.
func CheckSub2APIHealth(ctx context.Context, baseURL string) error {
	baseURL = NormalizeSub2APIURL(baseURL)
	if baseURL == "" {
		return errors.New("Sub2API URL is empty")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/health", nil)
	if err != nil {
		return err
	}
	resp, err := sub2APIHealthClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Sub2API health returned status %d", resp.StatusCode)
	}
	return nil
}

// IsSub2APIAccountSchedulableNow applies Sub2API's availability predicate to an
// account fetched from /api/v1/admin/accounts.
func IsSub2APIAccountSchedulableNow(acc Sub2APIPoolAccount, now time.Time) bool {
	if acc.Status != "active" || !acc.Schedulable {
		return false
	}
	if acc.RateLimitResetAt != nil && now.Before(*acc.RateLimitResetAt) {
		return false
	}
	if acc.OverloadUntil != nil && now.Before(*acc.OverloadUntil) {
		return false
	}
	if acc.TempUnschedulableUntil != nil && now.Before(*acc.TempUnschedulableUntil) {
		return false
	}
	return true
}

// ComputeGroupAvailabilityFromPool computes per-group availability from groups
// and accounts when /api/v1/admin/ops/account-availability is unavailable or
// disabled.
func ComputeGroupAvailabilityFromPool(pool *Sub2APIPool, now time.Time) map[int64]Sub2APIGroupAvailability {
	result := make(map[int64]Sub2APIGroupAvailability)
	if pool == nil {
		return result
	}
	for _, g := range pool.Groups {
		if g.ID <= 0 {
			continue
		}
		result[g.ID] = Sub2APIGroupAvailability{
			GroupID:   g.ID,
			GroupName: g.Name,
			Platform:  g.Platform,
		}
	}
	for _, acc := range pool.Accounts {
		available := IsSub2APIAccountSchedulableNow(acc, now)
		hasError := acc.Status == "error"
		isRateLimited := !hasError && acc.RateLimitResetAt != nil && now.Before(*acc.RateLimitResetAt)
		for _, gid := range acc.GroupIDs {
			if gid <= 0 {
				continue
			}
			entry := result[gid]
			entry.GroupID = gid
			entry.TotalAccounts++
			if available {
				entry.AvailableCount++
			}
			if isRateLimited {
				entry.RateLimitCount++
			}
			if hasError {
				entry.ErrorCount++
			}
			result[gid] = entry
		}
	}
	return result
}

// CollectSub2APIPoolSnapshot fetches /health and per-group account availability
// (falling back to FetchSub2APIPool when ops realtime availability fails or is
// disabled).
func CollectSub2APIPoolSnapshot(ctx context.Context, gatewayURL string, adminURL string, adminAPIKey string, ttl time.Duration) *Sub2APIPoolSnapshot {
	now := time.Now()
	if ttl <= 0 {
		ttl = time.Duration(operation_setting.DefaultPoolSnapshotTTLSeconds) * time.Second
	}
	instanceKey := Sub2APIInstanceKey(adminURL, gatewayURL)
	healthTarget := NormalizeSub2APIURL(adminURL)
	if healthTarget == "" {
		healthTarget = NormalizeSub2APIURL(gatewayURL)
	}

	snap := &Sub2APIPoolSnapshot{
		InstanceKey: instanceKey,
		AdminURL:    NormalizeSub2APIURL(adminURL),
		Groups:      map[int64]Sub2APIGroupAvailability{},
		CollectedAt: now,
		ExpiresAt:   now.Add(ttl),
	}

	if err := CheckSub2APIHealth(ctx, healthTarget); err != nil {
		snap.Healthy = false
		snap.HealthError = err.Error()
		snap.Source = "health"
		return snap
	}
	snap.Healthy = true

	adminURL = NormalizeSub2APIURL(adminURL)
	adminAPIKey = strings.TrimSpace(adminAPIKey)
	if adminURL == "" || adminAPIKey == "" {
		snap.Source = "health_only"
		return snap
	}

	var opsAvail struct {
		Enabled bool                                `json:"enabled"`
		Group   map[string]Sub2APIGroupAvailability `json:"group"`
		Account map[string]struct {
			AccountID    int64  `json:"account_id"`
			AccountName  string `json:"account_name"`
			Status       string `json:"status"`
			HasError     bool   `json:"has_error"`
			ErrorMessage string `json:"error_message"`
		} `json:"account"`
	}
	if err := getSub2APIAdmin(ctx, adminURL+"/api/v1/admin/ops/account-availability", adminAPIKey, &opsAvail); err == nil && opsAvail.Enabled {
		snap.HasGroupInventory = true
		snap.Source = "ops_realtime"
		for rawID, g := range opsAvail.Group {
			gid := g.GroupID
			if gid <= 0 {
				gid, _ = strconv.ParseInt(rawID, 10, 64)
			}
			if gid <= 0 {
				continue
			}
			g.GroupID = gid
			snap.Groups[gid] = g
			snap.TotalAvailableAccounts += g.AvailableCount
		}
		snap.TotalGroups = len(snap.Groups)
		for rawID, acc := range opsAvail.Account {
			aid := acc.AccountID
			if aid <= 0 {
				aid, _ = strconv.ParseInt(rawID, 10, 64)
			}
			status := acc.Status
			if acc.HasError && status == "" {
				status = "error"
			}
			snap.Accounts = append(snap.Accounts, Sub2APIAccountStatusBrief{
				ID:           aid,
				Name:         acc.AccountName,
				Status:       status,
				ErrorMessage: acc.ErrorMessage,
			})
		}
		return snap
	}

	pool, err := FetchSub2APIPool(ctx, adminURL, adminAPIKey)
	if err != nil {
		// /health succeeded, admin query failed: keep Healthy=true and
		// HasGroupInventory=false so routing fails open for group counts.
		snap.Source = "health_only"
		return snap
	}
	snap.HasGroupInventory = true
	snap.Source = "accounts_fallback"
	snap.Groups = ComputeGroupAvailabilityFromPool(pool, now)
	snap.TotalGroups = len(snap.Groups)
	for _, g := range snap.Groups {
		snap.TotalAvailableAccounts += g.AvailableCount
	}
	for _, acc := range pool.Accounts {
		snap.Accounts = append(snap.Accounts, Sub2APIAccountStatusBrief{
			ID:           acc.ID,
			Name:         acc.Name,
			Status:       acc.Status,
			ErrorMessage: acc.ErrorMessage,
		})
	}
	return snap
}

func poolSnapshotRedisKey(instanceKey string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(instanceKey))))
	return poolSnapshotRedisPrefix + hex.EncodeToString(sum[:8])
}

// SaveSub2APIPoolSnapshot stores a snapshot in Redis (when enabled) and in the
// local process memory cache.
func SaveSub2APIPoolSnapshot(snap *Sub2APIPoolSnapshot) {
	if snap == nil || snap.InstanceKey == "" {
		return
	}
	now := time.Now()
	ttl := time.Until(snap.ExpiresAt)
	if ttl <= 0 {
		ttl = time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
		snap.ExpiresAt = now.Add(ttl)
	}

	poolSnapshotMu.Lock()
	poolSnapshotMemCache[snap.InstanceKey] = sub2APISnapshotCacheEntry{
		snapshot:      snap,
		redisSyncedAt: now,
	}
	poolSnapshotMu.Unlock()

	if common.RedisEnabled && common.RDB != nil {
		if encoded, err := common.Marshal(snap); err == nil {
			_ = common.RDB.Set(context.Background(), poolSnapshotRedisKey(snap.InstanceKey), string(encoded), ttl).Err()
		}
	}
}

// ClearPoolSnapshotsForTest resets the in-memory snapshot cache (used in tests).
func ClearPoolSnapshotsForTest() {
	poolSnapshotMu.Lock()
	poolSnapshotMemCache = map[string]sub2APISnapshotCacheEntry{}
	poolSnapshotMu.Unlock()
	poolReactiveRefreshMu.Lock()
	poolReactiveLastRefresh = map[string]time.Time{}
	poolReactiveRefreshMu.Unlock()
}

// GetSub2APIPoolSnapshot returns a non-expired snapshot for instanceKey, or
// (nil, false) when missing/expired so callers fail open.
func GetSub2APIPoolSnapshot(instanceKey string, now time.Time) (*Sub2APIPoolSnapshot, bool) {
	instanceKey = strings.ToLower(strings.TrimSpace(instanceKey))
	if instanceKey == "" {
		return nil, false
	}

	poolSnapshotMu.RLock()
	entry, ok := poolSnapshotMemCache[instanceKey]
	poolSnapshotMu.RUnlock()

	if ok && entry.snapshot != nil && now.Before(entry.snapshot.ExpiresAt) {
		if !common.RedisEnabled || common.RDB == nil || now.Sub(entry.redisSyncedAt) < poolSnapshotL1RedisRefresh {
			return entry.snapshot, true
		}
	}

	if common.RedisEnabled && common.RDB != nil {
		raw, err := common.RDB.Get(context.Background(), poolSnapshotRedisKey(instanceKey)).Result()
		if err == nil && raw != "" {
			var snap Sub2APIPoolSnapshot
			if jsonErr := common.Unmarshal([]byte(raw), &snap); jsonErr == nil && now.Before(snap.ExpiresAt) {
				poolSnapshotMu.Lock()
				poolSnapshotMemCache[instanceKey] = sub2APISnapshotCacheEntry{
					snapshot:      &snap,
					redisSyncedAt: now,
				}
				poolSnapshotMu.Unlock()
				return &snap, true
			}
		}
	}

	if ok && entry.snapshot != nil && now.Before(entry.snapshot.ExpiresAt) {
		return entry.snapshot, true
	}
	return nil, false
}

// IsPoolChannelAvailableBySnapshot checks whether ch's Sub2API instance is
// healthy and its mapped group has at least one schedulable account. Missing or
// expired snapshots fail open (return true).
func IsPoolChannelAvailableBySnapshot(ch *model.Channel, now time.Time) bool {
	if ch == nil {
		return false
	}
	if !operation_setting.GetPoolSetting().SnapshotEnabled {
		return true
	}
	instanceKey, _, _, _ := ResolveSub2APIChannelInstance(ch)
	if instanceKey == "" {
		return true
	}
	snap, ok := GetSub2APIPoolSnapshot(instanceKey, now)
	if !ok || snap == nil {
		// Fail-open when snapshot is missing or expired.
		return true
	}
	if !snap.Healthy {
		return false
	}
	if !snap.HasGroupInventory {
		return true
	}
	groupID := ch.GetOtherSettings().Sub2APIGroupID
	if groupID > 0 {
		groupAvail, exists := snap.Groups[groupID]
		if !exists {
			return false
		}
		return groupAvail.AvailableCount > 0
	}
	// If sub2api_group_id has not been bound yet, only skip when the entire
	// Sub2API instance has groups configured and zero available accounts across all of them.
	if snap.TotalGroups > 0 && snap.TotalAvailableAccounts <= 0 {
		return false
	}
	return true
}

// HasConfiguredPoolChannels reports whether any enabled Type=59 channel exists.
func HasConfiguredPoolChannels() bool {
	return len(model.GetEnabledSub2APIChannels()) > 0
}

type PoolInstanceTarget struct {
	InstanceKey string
	GatewayURL  string
	AdminURL    string
	AdminAPIKey string
	Channels    []*model.Channel
}

// ListPoolInstanceTargets groups all Sub2API channels by their target Sub2API instance.
func ListPoolInstanceTargets(channels []*model.Channel) []PoolInstanceTarget {
	byKey := make(map[string]*PoolInstanceTarget)
	hasCustomKeyByTarget := make(map[string]bool)
	order := make([]string, 0)
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		instanceKey, gatewayURL, adminURL, adminAPIKey, hasCustomKey := resolveSub2APIChannelInstanceDetailed(ch)
		if instanceKey == "" {
			continue
		}
		target, exists := byKey[instanceKey]
		if !exists {
			target = &PoolInstanceTarget{
				InstanceKey: instanceKey,
				GatewayURL:  gatewayURL,
				AdminURL:    adminURL,
				AdminAPIKey: adminAPIKey,
			}
			byKey[instanceKey] = target
			hasCustomKeyByTarget[instanceKey] = hasCustomKey
			order = append(order, instanceKey)
		} else {
			if target.AdminURL == "" && adminURL != "" {
				target.AdminURL = adminURL
			}
			if adminAPIKey != "" && (target.AdminAPIKey == "" || (hasCustomKey && !hasCustomKeyByTarget[instanceKey])) {
				target.AdminAPIKey = adminAPIKey
				hasCustomKeyByTarget[instanceKey] = hasCustomKey
			}
			if target.GatewayURL == "" && gatewayURL != "" {
				target.GatewayURL = gatewayURL
			}
		}
		target.Channels = append(target.Channels, ch)
	}

	if len(order) == 0 {
		envAdminURL := NormalizeSub2APIURL(common.GetEnvOrDefaultString("SUB2API_ADMIN_URL", ""))
		envAdminKey := strings.TrimSpace(common.GetEnvOrDefaultString("SUB2API_ADMIN_API_KEY", ""))
		if envAdminURL != "" && envAdminKey != "" {
			key := Sub2APIInstanceKey(envAdminURL, "")
			return []PoolInstanceTarget{{
				InstanceKey: key,
				AdminURL:    envAdminURL,
				AdminAPIKey: envAdminKey,
			}}
		}
	}

	out := make([]PoolInstanceTarget, 0, len(order))
	for _, k := range order {
		out = append(out, *byKey[k])
	}
	return out
}

// RefreshPoolSnapshotReactive refreshes the snapshot of ch's Sub2API instance
// immediately (throttled per instance) when a relay attempt hits a pool
// scheduling exhaustion or connection failure, so the very next request can
// route around an exhausted/down pool without waiting for the periodic tick.
func RefreshPoolSnapshotReactive(ch *model.Channel) {
	if ch == nil || !operation_setting.GetPoolSetting().SnapshotEnabled {
		return
	}
	instanceKey, gatewayURL, adminURL, adminAPIKey := ResolveSub2APIChannelInstance(ch)
	if instanceKey == "" {
		return
	}
	now := time.Now()
	poolReactiveRefreshMu.Lock()
	last := poolReactiveLastRefresh[instanceKey]
	if now.Sub(last) < poolReactiveRefreshCooldown {
		poolReactiveRefreshMu.Unlock()
		return
	}
	poolReactiveLastRefresh[instanceKey] = now
	poolReactiveRefreshMu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), poolReactiveRefreshTimeout)
	defer cancel()
	ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
	snap := CollectSub2APIPoolSnapshot(ctx, gatewayURL, adminURL, adminAPIKey, ttl)
	SaveSub2APIPoolSnapshot(snap)
}

type PoolSnapshotTaskSummary struct {
	InstancesChecked int   `json:"instances_checked"`
	HealthyInstances int   `json:"healthy_instances"`
	TotalAvailable   int64 `json:"total_available_accounts"`
}

// RunPoolSnapshotTaskOnce executes one scheduled pool snapshot pass across all
// enabled Sub2API channels.
func RunPoolSnapshotTaskOnce(ctx context.Context) PoolSnapshotTaskSummary {
	channels := model.GetEnabledSub2APIChannels()
	targets := ListPoolInstanceTargets(channels)
	ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
	summary := PoolSnapshotTaskSummary{InstancesChecked: len(targets)}

	for _, target := range targets {
		if ctx.Err() != nil {
			break
		}
		prevSnap, _ := GetSub2APIPoolSnapshot(target.InstanceKey, time.Now())
		snap := CollectSub2APIPoolSnapshot(ctx, target.GatewayURL, target.AdminURL, target.AdminAPIKey, ttl)
		SaveSub2APIPoolSnapshot(snap)
		if snap.Healthy {
			summary.HealthyInstances++
			summary.TotalAvailable += snap.TotalAvailableAccounts
			// If a channel's circuit was opened due to a Sub2API transport dial
			// outage and /health is now back up, allow a probe / clear dial-open.
			for _, ch := range target.Channels {
				if ch != nil && IsPoolChannelAvailableBySnapshot(ch, time.Now()) {
					PromoteDialTrippedPoolCircuitToHalfOpen(ch.Id)
				}
			}
		} else {
			logger.LogWarn(ctx, common.LogText("Sub2API pool instance unhealthy (%s): %s", target.InstanceKey, snap.HealthError))
		}
		onPoolSnapshotUpdated(ctx, target, prevSnap, snap)
	}
	return summary
}

// onPoolSnapshotUpdated is extended in Phase 4 for bridge balance top-up and
// admin alerts; keeping a clean hook avoids coupling CollectSub2APIPoolSnapshot.
var poolSnapshotHooks []func(ctx context.Context, target PoolInstanceTarget, prev *Sub2APIPoolSnapshot, curr *Sub2APIPoolSnapshot)

func onPoolSnapshotUpdated(ctx context.Context, target PoolInstanceTarget, prev *Sub2APIPoolSnapshot, curr *Sub2APIPoolSnapshot) {
	for _, hook := range poolSnapshotHooks {
		hook(ctx, target, prev, curr)
	}
}

type Sub2APIAccountModel struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name,omitempty"`
	Type        string `json:"type,omitempty"`
	OwnedBy     string `json:"owned_by,omitempty"`
}

type Sub2APIAccountActionResult struct {
	Action      string              `json:"action"`
	AccountID   int64               `json:"account_id"`
	InstanceKey string              `json:"instance_key,omitempty"`
	Success     bool                `json:"success"`
	Message     string              `json:"message,omitempty"`
	Model       string              `json:"model,omitempty"`
	Output      string              `json:"output,omitempty"`
	Account     *Sub2APIPoolAccount `json:"account,omitempty"`
}

const sub2APIAccountTestTimeout = 45 * time.Second

// FetchSub2APIAccountModels fetches the upstream models available to a single
// Sub2API pool account via GET /api/v1/admin/accounts/:id/models.
func FetchSub2APIAccountModels(ctx context.Context, adminURL string, adminAPIKey string, accountID int64) ([]Sub2APIAccountModel, error) {
	adminURL = NormalizeSub2APIURL(adminURL)
	adminAPIKey = strings.TrimSpace(adminAPIKey)
	if adminURL == "" || adminAPIKey == "" {
		return nil, errors.New("Sub2API admin URL or admin API key is not configured")
	}
	if accountID <= 0 {
		return nil, errors.New("invalid account ID")
	}
	var raw []Sub2APIAccountModel
	endpoint := fmt.Sprintf("%s/api/v1/admin/accounts/%d/models", adminURL, accountID)
	if err := getSub2APIAdmin(ctx, endpoint, adminAPIKey, &raw); err != nil {
		return nil, err
	}
	seen := make(map[string]struct{}, len(raw))
	out := make([]Sub2APIAccountModel, 0, len(raw))
	for _, item := range raw {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		item.ID = id
		item.DisplayName = strings.TrimSpace(item.DisplayName)
		out = append(out, item)
	}
	return out, nil
}

func isLikelyNonTextSub2APIModel(modelID string) bool {
	lower := strings.ToLower(strings.TrimSpace(modelID))
	return strings.HasPrefix(lower, "gpt-image-") ||
		strings.HasPrefix(lower, "grok-imagine") ||
		strings.HasPrefix(lower, "grok-video") ||
		(strings.HasPrefix(lower, "gemini-") && strings.Contains(lower, "image"))
}

func pickDefaultSub2APITestModel(models []Sub2APIAccountModel) string {
	if len(models) == 0 {
		return ""
	}
	textModels := make([]Sub2APIAccountModel, 0, len(models))
	for _, m := range models {
		if !isLikelyNonTextSub2APIModel(m.ID) {
			textModels = append(textModels, m)
		}
	}
	candidates := textModels
	if len(candidates) == 0 {
		candidates = models
	}
	if strings.HasPrefix(strings.ToLower(candidates[0].ID), "claude-") {
		for _, m := range candidates {
			if strings.Contains(strings.ToLower(m.ID), "sonnet") {
				return m.ID
			}
		}
	}
	return candidates[0].ID
}

// ExecuteSub2APIAccountAction invokes one allowlisted operational action on a
// Sub2API upstream account (never exposing or proxying credential read
// endpoints; CPA Codex import is strictly write-only and never reads or echoes
// credentials) and refreshes the instance's pool snapshot.
func ExecuteSub2APIAccountAction(
	ctx context.Context,
	adminURL string,
	gatewayURL string,
	adminAPIKey string,
	accountID int64,
	action string,
	schedulable *bool,
	modelID string,
) (*Sub2APIAccountActionResult, error) {
	adminURL = NormalizeSub2APIURL(adminURL)
	adminAPIKey = strings.TrimSpace(adminAPIKey)
	if adminURL == "" || adminAPIKey == "" {
		return nil, errors.New("Sub2API admin URL or admin API key is not configured")
	}
	if accountID <= 0 {
		return nil, errors.New("invalid account ID")
	}
	action = strings.ToLower(strings.TrimSpace(action))
	instanceKey := Sub2APIInstanceKey(adminURL, gatewayURL)

	result := &Sub2APIAccountActionResult{
		Action:      action,
		AccountID:   accountID,
		InstanceKey: instanceKey,
		Success:     true,
	}

	switch action {
	case "clear-error", "clear-rate-limit":
		var acc Sub2APIPoolAccount
		endpoint := fmt.Sprintf("%s/api/v1/admin/accounts/%d/%s", adminURL, accountID, action)
		if err := postSub2APIAdmin(ctx, endpoint, adminAPIKey, map[string]any{}, &acc); err != nil {
			return nil, err
		}
		acc.InstanceKey = instanceKey
		result.Account = &acc

	case "schedulable":
		if schedulable == nil {
			return nil, errors.New("schedulable boolean is required")
		}
		var acc Sub2APIPoolAccount
		endpoint := fmt.Sprintf("%s/api/v1/admin/accounts/%d/schedulable", adminURL, accountID)
		if err := postSub2APIAdmin(ctx, endpoint, adminAPIKey, map[string]any{"schedulable": *schedulable}, &acc); err != nil {
			return nil, err
		}
		acc.InstanceKey = instanceKey
		result.Account = &acc

	case "refresh":
		var raw json.RawMessage
		endpoint := fmt.Sprintf("%s/api/v1/admin/accounts/%d/refresh", adminURL, accountID)
		if err := postSub2APIAdmin(ctx, endpoint, adminAPIKey, map[string]any{}, &raw); err != nil {
			return nil, err
		}
		// Sub2API /refresh returns either the account object directly or
		// {"account": {...}, "message": "...", "warning": "..."}.
		var wrapped struct {
			Account *Sub2APIPoolAccount `json:"account"`
			Message string              `json:"message"`
		}
		if err := common.Unmarshal(raw, &wrapped); err == nil && wrapped.Account != nil && wrapped.Account.ID > 0 {
			wrapped.Account.InstanceKey = instanceKey
			result.Account = wrapped.Account
			result.Message = wrapped.Message
		} else {
			var acc Sub2APIPoolAccount
			if err := common.Unmarshal(raw, &acc); err == nil && acc.ID > 0 {
				acc.InstanceKey = instanceKey
				result.Account = &acc
			}
		}

	case "test":
		testRes, err := executeSub2APIAccountTestSSE(ctx, adminURL, adminAPIKey, accountID, modelID)
		if err != nil {
			return nil, err
		}
		testRes.InstanceKey = instanceKey
		result = testRes

	default:
		return nil, fmt.Errorf("unsupported pool account action: %s", action)
	}

	// Immediately refresh the pool snapshot so routing reflects the action.
	snapCtx, cancel := context.WithTimeout(context.Background(), sub2APIHealthTimeout+2*time.Second)
	defer cancel()
	ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
	snap := CollectSub2APIPoolSnapshot(snapCtx, gatewayURL, adminURL, adminAPIKey, ttl)
	SaveSub2APIPoolSnapshot(snap)

	return result, nil
}

func executeSub2APIAccountTestSSE(
	ctx context.Context,
	adminURL string,
	adminAPIKey string,
	accountID int64,
	modelID string,
) (*Sub2APIAccountActionResult, error) {
	testCtx, cancel := context.WithTimeout(ctx, sub2APIAccountTestTimeout)
	defer cancel()

	modelID = strings.TrimSpace(modelID)
	if modelID == "" {
		if models, err := FetchSub2APIAccountModels(testCtx, adminURL, adminAPIKey, accountID); err == nil {
			modelID = pickDefaultSub2APITestModel(models)
		}
	}

	payload := map[string]any{}
	if modelID != "" {
		payload["model_id"] = modelID
	}
	encoded, err := common.Marshal(payload)
	if err != nil {
		return nil, err
	}
	endpoint := fmt.Sprintf("%s/api/v1/admin/accounts/%d/test", adminURL, accountID)
	req, err := http.NewRequestWithContext(testCtx, http.MethodPost, endpoint, bytes.NewReader(encoded))
	if err != nil {
		return nil, err
	}
	req.Header.Set("x-api-key", adminAPIKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream, application/json")

	client := &http.Client{Timeout: sub2APIAccountTestTimeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Sub2API account test request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil, fmt.Errorf("Sub2API account test failed with status %d", resp.StatusCode)
	}

	res := &Sub2APIAccountActionResult{
		Action:    "test",
		AccountID: accountID,
		Success:   false,
	}
	var outputBuf strings.Builder
	// Raised limit accommodates base64 data URLs emitted by image-model tests.
	scanner := bufio.NewScanner(io.LimitReader(resp.Body, 12<<20))
	scanner.Buffer(make([]byte, 0, 64<<10), 10<<20)
	sawEvent := false
	sawImage := false
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		rawEvent := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if rawEvent == "" || rawEvent == "[DONE]" {
			continue
		}
		var ev struct {
			Type    string `json:"type"`
			Model   string `json:"model"`
			Text    string `json:"text"`
			Success *bool  `json:"success"`
			Error   string `json:"error"`
		}
		if common.Unmarshal([]byte(rawEvent), &ev) != nil {
			continue
		}
		sawEvent = true
		switch ev.Type {
		case "test_start":
			if ev.Model != "" {
				res.Model = ev.Model
			}
		case "content":
			outputBuf.WriteString(ev.Text)
		case "image":
			sawImage = true
		case "test_complete":
			if ev.Success != nil {
				res.Success = *ev.Success
			} else {
				res.Success = true
			}
		case "error":
			res.Success = false
			res.Message = ev.Error
		}
	}
	if err := scanner.Err(); err != nil && !sawEvent {
		return nil, fmt.Errorf("failed to read Sub2API account test stream: %w", err)
	}
	res.Output = strings.TrimSpace(outputBuf.String())
	if res.Output == "" && sawImage {
		res.Output = "[image generated]"
	}
	if !sawEvent {
		return nil, errors.New("Sub2API account test returned no SSE events")
	}
	return res, nil
}

// BuildChannelPoolCapacity returns the live Sub2API pool capacity summary for an
// internal pool channel (when Sub2API admin access is configured), or nil for
// non-pool channels.
func BuildChannelPoolCapacity(ch *model.Channel, refreshIfMissing bool) *model.ChannelPoolCapacity {
	if ch == nil {
		return nil
	}
	instanceKey, gatewayURL, adminURL, adminAPIKey := ResolveSub2APIChannelInstance(ch)
	if adminURL == "" || adminAPIKey == "" || instanceKey == "" {
		return nil
	}
	now := time.Now()
	snap, ok := GetSub2APIPoolSnapshot(instanceKey, now)
	if (!ok || snap == nil) && refreshIfMissing {
		ctx, cancel := context.WithTimeout(context.Background(), sub2APIHealthTimeout+2*time.Second)
		defer cancel()
		ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
		snap = CollectSub2APIPoolSnapshot(ctx, gatewayURL, adminURL, adminAPIKey, ttl)
		SaveSub2APIPoolSnapshot(snap)
		ok = snap != nil
	}

	groupID := ch.GetOtherSettings().Sub2APIGroupID
	capInfo := &model.ChannelPoolCapacity{
		IsPool:  true,
		Healthy: true,
		GroupID: groupID,
	}
	if !ok || snap == nil {
		return capInfo
	}
	capInfo.Healthy = snap.Healthy
	if !snap.HasGroupInventory {
		return capInfo
	}
	if groupID > 0 {
		if g, exists := snap.Groups[groupID]; exists {
			capInfo.GroupName = g.GroupName
			capInfo.AvailableAccounts = g.AvailableCount
			capInfo.TotalAccounts = g.TotalAccounts
			return capInfo
		}
		return capInfo
	}
	for _, g := range snap.Groups {
		capInfo.AvailableAccounts += g.AvailableCount
		capInfo.TotalAccounts += g.TotalAccounts
	}
	return capInfo
}
