package operation_setting

import (
	"os"
	"strconv"

	"github.com/QuantumNous/new-api/setting/config"
)

type PoolSetting struct {
	SnapshotEnabled           bool    `json:"snapshot_enabled"`
	SnapshotIntervalSeconds   int     `json:"snapshot_interval_seconds"`
	SnapshotTTLSeconds        int     `json:"snapshot_ttl_seconds"`
	CircuitBreakerEnabled     bool    `json:"circuit_breaker_enabled"`
	CircuitBreakerThreshold   int     `json:"circuit_breaker_threshold"`
	CircuitBreakerWindowSec   int     `json:"circuit_breaker_window_seconds"`
	CircuitBreakerOpenSec     int     `json:"circuit_breaker_open_seconds"`
	ReconcileEnabled          bool    `json:"reconcile_enabled"`
	ReconcileIntervalMinutes  int     `json:"reconcile_interval_minutes"`
	ReconcileLookbackMinutes  int     `json:"reconcile_lookback_minutes"`
	AlertEnabled              bool    `json:"alert_enabled"`
	AlertMinAvailableAccounts int     `json:"alert_min_available_accounts"`
	AlertCooldownSeconds      int     `json:"alert_cooldown_seconds"`
	BridgeMinBalance          float64 `json:"bridge_min_balance"`
	BridgeTargetBalance       float64 `json:"bridge_target_balance"`
}

const (
	DefaultPoolSnapshotIntervalSeconds   = 15
	DefaultPoolSnapshotTTLSeconds        = 60
	DefaultPoolCircuitBreakerThreshold   = 3
	DefaultPoolCircuitBreakerWindowSec   = 30
	DefaultPoolCircuitBreakerOpenSec     = 30
	DefaultPoolReconcileIntervalMinutes  = 5
	DefaultPoolReconcileLookbackMinutes  = 60
	DefaultPoolAlertMinAvailableAccounts = 1
	DefaultPoolAlertCooldownSeconds      = 600
	DefaultPoolBridgeMinBalance          = 100_000_000.0
	DefaultPoolBridgeTargetBalance       = 1_000_000_000.0
)

var poolSetting = PoolSetting{
	SnapshotEnabled:           true,
	SnapshotIntervalSeconds:   DefaultPoolSnapshotIntervalSeconds,
	SnapshotTTLSeconds:        DefaultPoolSnapshotTTLSeconds,
	CircuitBreakerEnabled:     true,
	CircuitBreakerThreshold:   DefaultPoolCircuitBreakerThreshold,
	CircuitBreakerWindowSec:   DefaultPoolCircuitBreakerWindowSec,
	CircuitBreakerOpenSec:     DefaultPoolCircuitBreakerOpenSec,
	ReconcileEnabled:          true,
	ReconcileIntervalMinutes:  DefaultPoolReconcileIntervalMinutes,
	ReconcileLookbackMinutes:  DefaultPoolReconcileLookbackMinutes,
	AlertEnabled:              true,
	AlertMinAvailableAccounts: DefaultPoolAlertMinAvailableAccounts,
	AlertCooldownSeconds:      DefaultPoolAlertCooldownSeconds,
	BridgeMinBalance:          DefaultPoolBridgeMinBalance,
	BridgeTargetBalance:       DefaultPoolBridgeTargetBalance,
}

func init() {
	config.GlobalConfig.Register("pool_setting", &poolSetting)
}

func GetPoolSetting() *PoolSetting {
	s := poolSetting
	if v, ok := lookupEnvInt("POOL_SNAPSHOT_INTERVAL_SECONDS"); ok {
		s.SnapshotIntervalSeconds = v
	}
	if v, ok := lookupEnvInt("POOL_SNAPSHOT_TTL_SECONDS"); ok {
		s.SnapshotTTLSeconds = v
	}
	if v, ok := lookupEnvBool("POOL_SNAPSHOT_ENABLED"); ok {
		s.SnapshotEnabled = v
	}
	if v, ok := lookupEnvBool("POOL_CIRCUIT_BREAKER_ENABLED"); ok {
		s.CircuitBreakerEnabled = v
	}
	if v, ok := lookupEnvInt("POOL_CIRCUIT_BREAKER_THRESHOLD"); ok {
		s.CircuitBreakerThreshold = v
	}
	if v, ok := lookupEnvInt("POOL_CIRCUIT_BREAKER_WINDOW_SECONDS"); ok {
		s.CircuitBreakerWindowSec = v
	}
	if v, ok := lookupEnvInt("POOL_CIRCUIT_BREAKER_OPEN_SECONDS"); ok {
		s.CircuitBreakerOpenSec = v
	}
	if v, ok := lookupEnvBool("POOL_RECONCILE_ENABLED"); ok {
		s.ReconcileEnabled = v
	}
	if v, ok := lookupEnvInt("POOL_RECONCILE_INTERVAL_MINUTES"); ok {
		s.ReconcileIntervalMinutes = v
	}

	if s.SnapshotIntervalSeconds < 5 {
		s.SnapshotIntervalSeconds = 5
	} else if s.SnapshotIntervalSeconds > 300 {
		s.SnapshotIntervalSeconds = 300
	}
	if s.SnapshotTTLSeconds < s.SnapshotIntervalSeconds*2 {
		s.SnapshotTTLSeconds = s.SnapshotIntervalSeconds * 2
	}
	if s.CircuitBreakerThreshold < 1 {
		s.CircuitBreakerThreshold = DefaultPoolCircuitBreakerThreshold
	} else if s.CircuitBreakerThreshold > 50 {
		s.CircuitBreakerThreshold = 50
	}
	if s.CircuitBreakerWindowSec < 5 {
		s.CircuitBreakerWindowSec = DefaultPoolCircuitBreakerWindowSec
	} else if s.CircuitBreakerWindowSec > 600 {
		s.CircuitBreakerWindowSec = 600
	}
	if s.CircuitBreakerOpenSec < 5 {
		s.CircuitBreakerOpenSec = DefaultPoolCircuitBreakerOpenSec
	} else if s.CircuitBreakerOpenSec > 600 {
		s.CircuitBreakerOpenSec = 600
	}
	if s.ReconcileIntervalMinutes < 1 {
		s.ReconcileIntervalMinutes = DefaultPoolReconcileIntervalMinutes
	}
	if s.ReconcileLookbackMinutes < 5 {
		s.ReconcileLookbackMinutes = DefaultPoolReconcileLookbackMinutes
	}
	if s.AlertMinAvailableAccounts < 0 {
		s.AlertMinAvailableAccounts = 0
	}
	if s.AlertCooldownSeconds < 30 {
		s.AlertCooldownSeconds = 30
	}
	if s.BridgeMinBalance <= 0 {
		s.BridgeMinBalance = DefaultPoolBridgeMinBalance
	}
	if s.BridgeTargetBalance <= s.BridgeMinBalance {
		s.BridgeTargetBalance = DefaultPoolBridgeTargetBalance
	}
	return &s
}

func lookupEnvInt(key string) (int, bool) {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return 0, false
	}
	parsed, err := strconv.Atoi(raw)
	if err != nil {
		return 0, false
	}
	return parsed, true
}

func lookupEnvBool(key string) (bool, bool) {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return false, false
	}
	parsed, err := strconv.ParseBool(raw)
	if err != nil {
		return false, false
	}
	return parsed, true
}
