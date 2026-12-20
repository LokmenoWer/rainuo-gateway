package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const (
	poolAlertRedisPrefix       = "pool:alert:cd:"
	bridgeBalanceCheckInterval = 60 * time.Second
)

var (
	poolAlertMu       sync.Mutex
	poolAlertCooldown = map[string]time.Time{}

	bridgeBalanceCheckMu   sync.Mutex
	bridgeBalanceLastCheck = map[string]time.Time{}

	poolAlertDispatchFn = func(subject string, content string) {
		if modelDBUnavailable() {
			return
		}
		NotifyChannelWatchers(dto.NotifyTypeChannelUpdate, func(_ string) (string, string) {
			return subject, content
		})
	}
)

func init() {
	poolSnapshotHooks = append(poolSnapshotHooks, handlePoolSnapshotOpsHook)
	poolCircuitOpenHooks = append(poolCircuitOpenHooks, handlePoolCircuitOpenAlert)
	poolReconcileHooks = append(poolReconcileHooks, handlePoolReconcileAlert)
}

func modelDBUnavailable() bool {
	return model.DB == nil
}

// ClearPoolOpsStateForTest resets alert cooldowns and bridge-balance throttle timestamps.
func ClearPoolOpsStateForTest() {
	poolAlertMu.Lock()
	poolAlertCooldown = map[string]time.Time{}
	poolAlertMu.Unlock()

	bridgeBalanceCheckMu.Lock()
	bridgeBalanceLastCheck = map[string]time.Time{}
	bridgeBalanceCheckMu.Unlock()
}

func poolAlertRedisKey(alertKey string) string {
	sum := sha256.Sum256([]byte(alertKey))
	return poolAlertRedisPrefix + hex.EncodeToString(sum[:10])
}

func shouldEmitPoolAlert(alertKey string, now time.Time) bool {
	cfg := operation_setting.GetPoolSetting()
	if !cfg.AlertEnabled {
		return false
	}
	cooldown := time.Duration(cfg.AlertCooldownSeconds) * time.Second
	if cooldown < 10*time.Second {
		cooldown = 10 * time.Second
	}

	poolAlertMu.Lock()
	until, exists := poolAlertCooldown[alertKey]
	if exists && now.Before(until) {
		poolAlertMu.Unlock()
		return false
	}
	poolAlertCooldown[alertKey] = now.Add(cooldown)
	poolAlertMu.Unlock()

	if common.RedisEnabled && common.RDB != nil {
		ok, err := common.RDB.SetNX(context.Background(), poolAlertRedisKey(alertKey), "1", cooldown).Result()
		if err == nil && !ok {
			return false
		}
	}
	return true
}

func emitPoolAlert(alertKey string, now time.Time, subject string, content string) {
	if !shouldEmitPoolAlert(alertKey, now) {
		return
	}
	logger.LogWarn(context.Background(), common.LogText("pool alert [%s]: %s - %s", alertKey, subject, content))
	if poolAlertDispatchFn != nil {
		poolAlertDispatchFn(subject, content)
	}
}

func handlePoolSnapshotOpsHook(ctx context.Context, target PoolInstanceTarget, prev *Sub2APIPoolSnapshot, curr *Sub2APIPoolSnapshot) {
	if curr == nil {
		return
	}
	now := time.Now()
	cfg := operation_setting.GetPoolSetting()

	if curr.Healthy && target.AdminURL != "" && target.AdminAPIKey != "" {
		bridgeBalanceCheckMu.Lock()
		lastCheck := bridgeBalanceLastCheck[target.InstanceKey]
		shouldCheckBridge := now.Sub(lastCheck) >= bridgeBalanceCheckInterval
		if shouldCheckBridge {
			bridgeBalanceLastCheck[target.InstanceKey] = now
		}
		bridgeBalanceCheckMu.Unlock()

		if shouldCheckBridge {
			if toppedUp, err := EnsureSub2APIBridgeUserBalances(ctx, target); err != nil {
				logger.LogWarn(ctx, common.LogText("Sub2API bridge balance check failed (%s): %v", target.InstanceKey, err))
			} else if toppedUp > 0 {
				logger.LogInfo(ctx, common.LogText("Sub2API bridge balance topped up for %d user(s) on %s", toppedUp, target.InstanceKey))
			}
		}
	}

	if !cfg.AlertEnabled {
		return
	}

	// 1. Account entered "error" status.
	prevStatusByID := make(map[int64]string)
	if prev != nil {
		for _, a := range prev.Accounts {
			prevStatusByID[a.ID] = a.Status
		}
	}
	for _, acc := range curr.Accounts {
		if acc.Status != "error" {
			continue
		}
		if prev != nil && prevStatusByID[acc.ID] == "error" {
			continue
		}
		key := fmt.Sprintf("account_error:%s:%d", curr.InstanceKey, acc.ID)
		subject := fmt.Sprintf("[Rainuo Pool] Account #%d (%s) entered error state", acc.ID, acc.Name)
		content := fmt.Sprintf(
			"Sub2API pool instance: %s\nAccount: %s (#%d)\nError: %s",
			curr.InstanceKey, acc.Name, acc.ID, acc.ErrorMessage,
		)
		emitPoolAlert(key, now, subject, content)
	}

	// 2. Group schedulable accounts below threshold.
	if curr.Healthy && curr.HasGroupInventory && cfg.AlertMinAvailableAccounts > 0 {
		watchedGroups := make(map[int64]struct{})
		for _, ch := range target.Channels {
			if ch == nil {
				continue
			}
			if gid := ch.GetOtherSettings().Sub2APIGroupID; gid > 0 {
				watchedGroups[gid] = struct{}{}
			}
		}
		groupsToEvaluate := make(map[int64]Sub2APIGroupAvailability, len(curr.Groups)+len(watchedGroups))
		for gid, g := range curr.Groups {
			groupsToEvaluate[gid] = g
		}
		for gid := range watchedGroups {
			if _, exists := groupsToEvaluate[gid]; !exists {
				groupsToEvaluate[gid] = Sub2APIGroupAvailability{
					GroupID:        gid,
					AvailableCount: 0,
					TotalAccounts:  0,
				}
			}
		}
		for gid, g := range groupsToEvaluate {
			_, explicitlyMapped := watchedGroups[gid]
			if !explicitlyMapped && (len(watchedGroups) > 0 || g.TotalAccounts <= 0) {
				continue
			}
			if g.AvailableCount >= int64(cfg.AlertMinAvailableAccounts) {
				continue
			}
			// Avoid duplicate noise if the previous snapshot was already below threshold.
			if prev != nil && prev.HasGroupInventory {
				prevAvail := int64(0)
				if prevG, ok := prev.Groups[gid]; ok {
					prevAvail = prevG.AvailableCount
				}
				if prevAvail < int64(cfg.AlertMinAvailableAccounts) {
					continue
				}
			}
			key := fmt.Sprintf("group_low_avail:%s:%d", curr.InstanceKey, gid)
			groupLabel := g.GroupName
			if groupLabel == "" {
				groupLabel = fmt.Sprintf("#%d", gid)
			}
			subject := fmt.Sprintf("[Rainuo Pool] Group %s available accounts low (%d/%d)", groupLabel, g.AvailableCount, g.TotalAccounts)
			content := fmt.Sprintf(
				"Sub2API pool instance: %s\nGroup: %s (#%d)\nAvailable accounts: %d / %d (threshold: %d)",
				curr.InstanceKey, groupLabel, gid, g.AvailableCount, g.TotalAccounts, cfg.AlertMinAvailableAccounts,
			)
			emitPoolAlert(key, now, subject, content)
		}
	}
}

func handlePoolCircuitOpenAlert(channelID int, channelName string, reason string) {
	now := time.Now()
	key := fmt.Sprintf("channel_cb_open:%d", channelID)
	subject := fmt.Sprintf("[Rainuo Pool] Channel %s (#%d) circuit breaker opened", channelName, channelID)
	content := fmt.Sprintf(
		"Pool channel #%d (%s) entered passive circuit-breaker protection.\nReason: %s",
		channelID, channelName, reason,
	)
	emitPoolAlert(key, now, subject, content)
}

func handlePoolReconcileAlert(ctx context.Context, report *PoolReconcileReport) {
	if report == nil {
		return
	}
	unmatchedGw := len(report.UnmatchedGatewayLogs)
	unmatchedPool := len(report.UnmatchedPoolUsages)
	if unmatchedGw == 0 && unmatchedPool == 0 {
		return
	}
	now := time.Now()
	key := "reconcile_unmatched"
	subject := fmt.Sprintf("[Rainuo Pool] Cost reconciliation detected unmatched requests (gateway=%d, pool=%d)", unmatchedGw, unmatchedPool)
	content := fmt.Sprintf(
		"Window: %d .. %d\nGateway logs missing pool usage: %d\nPool usages missing gateway log (possible bypass or unbilled traffic): %d",
		report.WindowStart, report.WindowEnd, unmatchedGw, unmatchedPool,
	)
	emitPoolAlert(key, now, subject, content)
}

// EnsureSub2APIBridgeUserBalances checks the balance of Sub2API bridge users
// backing target.Channels and tops any user below BridgeMinBalance up to
// BridgeTargetBalance so long-running pools never hit virtual-balance 402s.
func EnsureSub2APIBridgeUserBalances(ctx context.Context, target PoolInstanceTarget) (int, error) {
	adminURL := NormalizeSub2APIURL(target.AdminURL)
	adminAPIKey := strings.TrimSpace(target.AdminAPIKey)
	if adminURL == "" || adminAPIKey == "" {
		return 0, nil
	}
	cfg := operation_setting.GetPoolSetting()
	minBal := cfg.BridgeMinBalance
	targetBal := cfg.BridgeTargetBalance
	if minBal <= 0 || targetBal <= 0 || targetBal < minBal {
		return 0, nil
	}

	lowKeys := make(map[string]struct{})
	checkedKeys := make(map[string]struct{})
	for _, ch := range target.Channels {
		if ch == nil {
			continue
		}
		gwURL := NormalizeSub2APIURL(ch.GetBaseURL())
		if gwURL == "" {
			gwURL = NormalizeSub2APIURL(target.GatewayURL)
		}
		if gwURL == "" {
			gwURL = adminURL
		}
		for _, rawKey := range ch.GetKeys() {
			key := strings.TrimSpace(rawKey)
			if key == "" {
				continue
			}
			if _, seen := checkedKeys[key]; seen {
				continue
			}
			checkedKeys[key] = struct{}{}

			bal, hasFiniteBal, err := fetchSub2APIKeyWalletBalance(ctx, gwURL, key)
			if err != nil {
				// Fall through to admin user check if /v1/usage couldn't be read.
				lowKeys[key] = struct{}{}
				continue
			}
			if hasFiniteBal && bal < minBal {
				lowKeys[key] = struct{}{}
			}
		}
	}

	if len(lowKeys) == 0 {
		return 0, nil
	}

	type adminUser struct {
		ID      int64   `json:"id"`
		Role    string  `json:"role"`
		Balance float64 `json:"balance"`
	}
	var allUsers []adminUser
	for page := 1; page <= sub2APIAdminMaxPages; page++ {
		var userList struct {
			Items []adminUser `json:"items"`
			Pages int         `json:"pages"`
		}
		if err := getSub2APIAdmin(ctx, fmt.Sprintf("%s/api/v1/admin/users?page=%d&page_size=%d", adminURL, page, sub2APIAdminPageSize), adminAPIKey, &userList); err != nil {
			return 0, err
		}
		allUsers = append(allUsers, userList.Items...)
		if page >= userList.Pages || len(userList.Items) == 0 {
			break
		}
	}

	usersToTopUp := make(map[int64]float64)
	for _, u := range allUsers {
		if u.ID <= 0 || u.Balance >= minBal {
			continue
		}
		matchedUser := false
		for page := 1; page <= sub2APIAdminMaxPages && !matchedUser; page++ {
			var keyList struct {
				Items []struct {
					Key string `json:"key"`
				} `json:"items"`
				Pages int `json:"pages"`
			}
			err := getSub2APIAdmin(ctx, fmt.Sprintf("%s/api/v1/admin/users/%d/api-keys?page=%d&page_size=%d", adminURL, u.ID, page, sub2APIAdminPageSize), adminAPIKey, &keyList)
			if err != nil {
				break
			}
			for _, k := range keyList.Items {
				if _, match := lowKeys[strings.TrimSpace(k.Key)]; match {
					usersToTopUp[u.ID] = u.Balance
					matchedUser = true
					break
				}
			}
			if page >= keyList.Pages || len(keyList.Items) == 0 {
				break
			}
		}
	}

	toppedUp := 0
	for uid := range usersToTopUp {
		payload := map[string]any{
			"balance":   targetBal,
			"operation": "set",
			"notes":     "Bridge user automatic top-up by Rainuo gateway",
		}
		var out map[string]any
		if err := postSub2APIAdmin(ctx, fmt.Sprintf("%s/api/v1/admin/users/%d/balance", adminURL, uid), adminAPIKey, payload, &out); err != nil {
			return toppedUp, err
		}
		toppedUp++
	}
	return toppedUp, nil
}

func fetchSub2APIKeyWalletBalance(ctx context.Context, gatewayURL string, apiKey string) (balance float64, finite bool, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, gatewayURL+"/v1/usage", nil)
	if err != nil {
		return 0, false, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := sub2APIHealthClient.Do(req)
	if err != nil {
		return 0, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, resp.Body)
		return 0, false, fmt.Errorf("/v1/usage returned status %d", resp.StatusCode)
	}
	var usage struct {
		Balance      *float64 `json:"balance"`
		Remaining    *float64 `json:"remaining"`
		Subscription *struct {
			DailyLimitUSD   *float64 `json:"daily_limit_usd"`
			WeeklyLimitUSD  *float64 `json:"weekly_limit_usd"`
			MonthlyLimitUSD *float64 `json:"monthly_limit_usd"`
		} `json:"subscription"`
	}
	if err := common.DecodeJson(resp.Body, &usage); err != nil {
		return 0, false, err
	}
	if usage.Subscription != nil &&
		usage.Subscription.DailyLimitUSD == nil &&
		usage.Subscription.WeeklyLimitUSD == nil &&
		usage.Subscription.MonthlyLimitUSD == nil {
		// Subscription group without finite quota limit does not consume wallet balance.
		return 0, false, nil
	}
	if usage.Balance != nil {
		return *usage.Balance, true, nil
	}
	if usage.Remaining != nil {
		return *usage.Remaining, true, nil
	}
	return 0, false, nil
}
