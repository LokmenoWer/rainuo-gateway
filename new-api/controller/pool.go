package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/sub2api"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// Settings a Sub2API channel needs to work as a pool channel. Session headers
// are forwarded by sub2api.Adaptor by default; the pool page reports channels
// whose priority/auto_ban differ or whose custom header_override overrides a
// sticky session header.
const (
	// Above the default priority 0, so ordinary channels act as fallback.
	poolChannelPriority = 10
	poolChannelListSize = 200
)

type poolChannelStatus struct {
	Id      int    `json:"id"`
	Name    string `json:"name"`
	Status  int    `json:"status"`
	BaseURL string `json:"base_url"`
	// SessionPassthrough reports whether built-in sticky session header
	// passthrough is intact (false only when overridden by a custom header_override rule).
	SessionPassthrough       bool       `json:"session_passthrough"`
	SessionHeaderOverridden  bool       `json:"session_header_overridden"`
	OverriddenSessionHeaders []string   `json:"overridden_session_headers,omitempty"`
	Priority                 int64      `json:"priority"`
	AutoBan                  bool       `json:"auto_ban"`
	Sub2APIGroupID           int64      `json:"sub2api_group_id,omitempty"`
	Sub2APIAdminURL          string     `json:"sub2api_admin_url,omitempty"`
	Sub2APIAdminAPIKeySet    bool       `json:"sub2api_admin_api_key_set"`
	InstanceKey              string     `json:"instance_key,omitempty"`
	CircuitState             string     `json:"circuit_state,omitempty"`
	CircuitOpenUntil         *time.Time `json:"circuit_open_until,omitempty"`
	AvailableAccounts        *int64     `json:"available_accounts,omitempty"`
	TotalAccounts            *int64     `json:"total_accounts,omitempty"`
	PendingUnpricedModels    []string   `json:"pending_unpriced_models,omitempty"`
}

type poolInstanceStatus struct {
	InstanceKey string                       `json:"instance_key"`
	AdminURL    string                       `json:"admin_url"`
	GatewayURL  string                       `json:"gateway_url,omitempty"`
	Configured  bool                         `json:"configured"`
	PoolError   string                       `json:"pool_error"`
	Channels    []poolChannelStatus          `json:"channels"`
	Groups      []service.Sub2APIPoolGroup   `json:"groups"`
	Accounts    []service.Sub2APIPoolAccount `json:"accounts"`
}

func applyDefaultPoolChannelSettings(ch *model.Channel) {
	if ch == nil || ch.Type != constant.ChannelTypeSub2API {
		return
	}
	if ch.Priority == nil {
		ch.Priority = common.GetPointer(int64(poolChannelPriority))
	}
	if ch.AutoBan == nil {
		ch.AutoBan = common.GetPointer(0)
	}

	raw := strings.TrimSpace(ch.OtherSettings)
	var rawMap map[string]json.RawMessage
	if raw != "" {
		_ = common.Unmarshal([]byte(raw), &rawMap)
	}
	settings := ch.GetOtherSettings()
	changed := false
	if _, hasCheck := rawMap["upstream_model_update_check_enabled"]; !hasCheck {
		settings.UpstreamModelUpdateCheckEnabled = true
		changed = true
	}
	if _, hasAutoSync := rawMap["upstream_model_update_auto_sync_enabled"]; !hasAutoSync {
		settings.UpstreamModelUpdateAutoSyncEnabled = true
		changed = true
	}
	if changed {
		ch.SetOtherSettings(settings)
	}
}

// OverriddenStickySessionHeaders returns the sorted lowercase names of Sub2API
// sticky-session headers that are overridden by custom non-passthrough rules in
// headerOverride. Rules that forward the same client header via
// "{client_header:<name>}" or regex/wildcard passthrough keys are not overrides.
func OverriddenStickySessionHeaders(headerOverride map[string]any) []string {
	if len(headerOverride) == 0 {
		return nil
	}
	seen := make(map[string]struct{})
	for rawKey, rawVal := range headerOverride {
		if relaychannel.IsHeaderPassthroughRuleKey(rawKey) {
			continue
		}
		key := strings.TrimSpace(rawKey)
		if !sub2api.IsStickySessionHeader(key) {
			continue
		}
		if strVal, ok := rawVal.(string); ok {
			trimmed := strings.TrimSpace(strVal)
			if trimmed == "" {
				continue
			}
			const prefix = "{client_header:"
			if strings.HasPrefix(trimmed, prefix) && strings.HasSuffix(trimmed, "}") {
				sourceHeader := strings.TrimSpace(trimmed[len(prefix) : len(trimmed)-1])
				if strings.EqualFold(sourceHeader, key) {
					continue
				}
			}
		} else if rawVal == nil {
			continue
		} else {
			_ = fmt.Sprint(rawVal)
		}
		seen[strings.ToLower(key)] = struct{}{}
	}
	if len(seen) == 0 {
		return nil
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func buildPoolChannelStatus(ch *model.Channel, now time.Time, groupAvailMap map[int64]service.Sub2APIGroupAvailability) poolChannelStatus {
	overridden := OverriddenStickySessionHeaders(ch.GetHeaderOverride())
	otherSettings := ch.GetOtherSettings()
	instanceKey, _, _, _ := service.ResolveSub2APIChannelInstance(ch)
	cbState, cbUntil, _ := service.GetPoolCircuitSummary(ch.Id, now)
	hasCustomKey := strings.TrimSpace(otherSettings.Sub2APIAdminAPIKeyEncrypted) != "" ||
		strings.TrimSpace(otherSettings.Sub2APIAdminAPIKey) != "" ||
		otherSettings.Sub2APIAdminAPIKeySet

	st := poolChannelStatus{
		Id:                       ch.Id,
		Name:                     ch.Name,
		Status:                   ch.Status,
		BaseURL:                  ch.GetBaseURL(),
		SessionPassthrough:       len(overridden) == 0,
		SessionHeaderOverridden:  len(overridden) > 0,
		OverriddenSessionHeaders: overridden,
		Priority:                 ch.GetPriority(),
		AutoBan:                  ch.GetAutoBan(),
		Sub2APIGroupID:           otherSettings.Sub2APIGroupID,
		Sub2APIAdminURL:          strings.TrimSpace(otherSettings.Sub2APIAdminURL),
		Sub2APIAdminAPIKeySet:    hasCustomKey,
		InstanceKey:              instanceKey,
		CircuitState:             cbState,
		CircuitOpenUntil:         cbUntil,
		PendingUnpricedModels:    normalizeModelNames(otherSettings.UpstreamModelUpdateLastDetectedModels),
	}

	if groupAvailMap != nil {
		if otherSettings.Sub2APIGroupID > 0 {
			if ga, ok := groupAvailMap[otherSettings.Sub2APIGroupID]; ok {
				avail := ga.AvailableCount
				total := ga.TotalAccounts
				st.AvailableAccounts = &avail
				st.TotalAccounts = &total
			}
		} else if len(groupAvailMap) > 0 {
			var avail, total int64
			for _, ga := range groupAvailMap {
				avail += ga.AvailableCount
				total += ga.TotalAccounts
			}
			st.AvailableAccounts = &avail
			st.TotalAccounts = &total
		}
	}
	return st
}

// GetPoolStatus returns the Sub2API channels of this gateway and, grouped per
// Sub2API instance, the pool's groups and accounts (with 5h/7d quota windows).
func GetPoolStatus(c *gin.Context) {
	channels, err := model.GetChannelsByType(0, poolChannelListSize, false, constant.ChannelTypeSub2API)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	now := time.Now()
	targets := service.ListPoolInstanceTargets(channels)

	groupAvailByInstance := make(map[string]map[int64]service.Sub2APIGroupAvailability, len(targets))
	instances := make([]poolInstanceStatus, 0, len(targets))
	allGroups := make([]service.Sub2APIPoolGroup, 0)
	allAccounts := make([]service.Sub2APIPoolAccount, 0)
	var poolErrors []string
	anyConfigured := false

	for _, target := range targets {
		configured := target.AdminURL != "" && target.AdminAPIKey != ""
		if configured {
			anyConfigured = true
		}
		inst := poolInstanceStatus{
			InstanceKey: target.InstanceKey,
			AdminURL:    target.AdminURL,
			GatewayURL:  target.GatewayURL,
			Configured:  configured,
			Channels:    []poolChannelStatus{},
			Groups:      []service.Sub2APIPoolGroup{},
			Accounts:    []service.Sub2APIPoolAccount{},
		}
		if configured {
			pool, pErr := service.FetchSub2APIPoolWithUsage(c.Request.Context(), target.AdminURL, target.AdminAPIKey)
			if pErr != nil {
				inst.PoolError = pErr.Error()
				poolErrors = append(poolErrors, pErr.Error())
			} else if pool != nil {
				inst.Groups = pool.Groups
				inst.Accounts = pool.Accounts
				allGroups = append(allGroups, pool.Groups...)
				allAccounts = append(allAccounts, pool.Accounts...)
				groupAvailByInstance[target.InstanceKey] = service.ComputeGroupAvailabilityFromPool(pool, now)
			}
		}
		for _, ch := range target.Channels {
			if ch == nil {
				continue
			}
			inst.Channels = append(inst.Channels, buildPoolChannelStatus(ch, now, groupAvailByInstance[target.InstanceKey]))
		}
		instances = append(instances, inst)
	}

	channelStatuses := make([]poolChannelStatus, 0, len(channels))
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		instKey, _, _, _ := service.ResolveSub2APIChannelInstance(ch)
		channelStatuses = append(channelStatuses, buildPoolChannelStatus(ch, now, groupAvailByInstance[instKey]))
	}

	data := gin.H{
		"configured": anyConfigured,
		"channels":   channelStatuses,
		"recommended_channel_settings": gin.H{
			"priority": poolChannelPriority,
			"auto_ban": 0,
		},
		"pool_error": strings.Join(poolErrors, "; "),
		"groups":     allGroups,
		"accounts":   allAccounts,
		"instances":  instances,
	}
	common.ApiSuccess(c, data)
}

// GetPoolReconcile returns reconciled revenue, upstream pool cost, gross margin
// breakdowns, and unmatched request diagnostics across Sub2API channels.
func GetPoolReconcile(c *gin.Context) {
	hours := service.DefaultPoolReconcileHours
	if raw := strings.TrimSpace(c.Query("hours")); raw != "" {
		parsed, err := strconv.ParseFloat(raw, 64)
		if err != nil || parsed <= 0 {
			common.ApiErrorMsg(c, "invalid hours parameter")
			return
		}
		hours = parsed
	}

	opts := service.PoolReconcileOptions{
		Hours:       hours,
		RefreshLive: true,
	}
	if rawEdge := strings.TrimSpace(c.Query("edge_seconds")); rawEdge != "" {
		parsed, err := strconv.Atoi(rawEdge)
		if err != nil || parsed < 0 {
			common.ApiErrorMsg(c, "invalid edge_seconds parameter")
			return
		}
		opts.EdgeSeconds = parsed
		opts.HasEdgeSeconds = true
	}
	if rawRefresh := strings.TrimSpace(c.Query("refresh")); rawRefresh != "" {
		parsed, err := strconv.ParseBool(rawRefresh)
		if err != nil {
			common.ApiErrorMsg(c, "invalid refresh parameter")
			return
		}
		opts.RefreshLive = parsed
	}

	report, err := service.ReconcileSub2APIPoolWindow(c.Request.Context(), opts)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

type poolAccountActionRequest struct {
	Schedulable *bool  `json:"schedulable"`
	ModelID     string `json:"model_id"`
	InstanceKey string `json:"instance_key"`
	ChannelID   int    `json:"channel_id"`
}

func resolvePoolAdminTarget(instanceKey string, channelID int) (service.PoolInstanceTarget, error) {
	if channelID > 0 {
		ch, err := model.GetChannelById(channelID, true)
		if err != nil {
			return service.PoolInstanceTarget{}, err
		}
		if ch.Type != constant.ChannelTypeSub2API {
			return service.PoolInstanceTarget{}, fmt.Errorf("channel #%d is not a Sub2API pool channel", channelID)
		}
		instKey, gwURL, adminURL, adminKey := service.ResolveSub2APIChannelInstance(ch)
		return service.PoolInstanceTarget{
			InstanceKey: instKey,
			GatewayURL:  gwURL,
			AdminURL:    adminURL,
			AdminAPIKey: adminKey,
			Channels:    []*model.Channel{ch},
		}, nil
	}

	channels, _ := model.GetAllSub2APIChannels()
	targets := service.ListPoolInstanceTargets(channels)
	wantKey := strings.ToLower(strings.TrimSpace(instanceKey))
	for _, t := range targets {
		if wantKey == "" || t.InstanceKey == wantKey {
			if t.AdminURL != "" && t.AdminAPIKey != "" {
				return t, nil
			}
		}
	}
	if len(targets) > 0 {
		return targets[0], nil
	}
	return service.PoolInstanceTarget{}, fmt.Errorf("Sub2API admin connection is not configured")
}

// GetPoolAccountModels lists the upstream models available to a Sub2API pool
// account for interactive connectivity testing.
func GetPoolAccountModels(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		common.ApiErrorMsg(c, "invalid account ID")
		return
	}

	instanceKey := strings.TrimSpace(c.Query("instance_key"))
	var channelID int
	if rawCh := strings.TrimSpace(c.Query("channel_id")); rawCh != "" {
		parsed, err := strconv.Atoi(rawCh)
		if err != nil || parsed < 0 {
			common.ApiErrorMsg(c, "invalid channel_id parameter")
			return
		}
		channelID = parsed
	}

	target, err := resolvePoolAdminTarget(instanceKey, channelID)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	models, err := service.FetchSub2APIAccountModels(
		c.Request.Context(),
		target.AdminURL,
		target.AdminAPIKey,
		accountID,
	)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, models)
}

type importPoolAccountsRequest struct {
	InstanceKey    string   `json:"instance_key"`
	ChannelID      int      `json:"channel_id"`
	GroupID        int64    `json:"group_id"`
	Contents       []string `json:"contents"`
	UpdateExisting bool     `json:"update_existing"`
	Concurrency    *int     `json:"concurrency"`
	Priority       *int     `json:"priority"`
}

// ImportPoolAccounts imports CPA Codex OAuth accounts into a Sub2API pool
// instance (write-only; never returns or logs tokens).
func ImportPoolAccounts(c *gin.Context) {
	if c.Request != nil && c.Request.Body != nil {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.MaxPoolImportTotalSize+(1<<20))
	}

	var req importPoolAccountsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			common.ApiErrorMsg(c, "import payload exceeds maximum size")
			return
		}
		common.ApiErrorMsg(c, "invalid request payload")
		return
	}

	if len(req.Contents) == 0 {
		common.ApiErrorMsg(c, "contents is required")
		return
	}
	totalBytes := 0
	for _, item := range req.Contents {
		totalBytes += len(item)
		if totalBytes > service.MaxPoolImportTotalSize {
			common.ApiErrorMsg(c, "import content exceeds 5 MiB limit")
			return
		}
	}
	if req.ChannelID < 0 {
		common.ApiErrorMsg(c, "channel_id must be >= 0")
		return
	}
	if req.GroupID < 0 {
		common.ApiErrorMsg(c, "group_id must be >= 0")
		return
	}
	if req.Concurrency != nil && *req.Concurrency < 0 {
		common.ApiErrorMsg(c, "concurrency must be >= 0")
		return
	}
	if req.Priority != nil && *req.Priority < 0 {
		common.ApiErrorMsg(c, "priority must be >= 0")
		return
	}

	entries, issues := service.ParseCPAAuthEntries(req.Contents)
	totalParsed := len(entries) + len(issues)
	if totalParsed == 0 {
		common.ApiErrorMsg(c, "no auth entries found in contents")
		return
	}
	if totalParsed > service.MaxPoolImportEntries {
		common.ApiErrorMsg(c, fmt.Sprintf("too many auth entries (%d > %d)", totalParsed, service.MaxPoolImportEntries))
		return
	}

	target, err := resolvePoolAdminTarget(req.InstanceKey, req.ChannelID)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	opts := service.PoolImportOptions{
		UpdateExisting: req.UpdateExisting,
		Concurrency:    req.Concurrency,
		Priority:       req.Priority,
		LocalIssues:    issues,
	}
	if req.GroupID > 0 {
		opts.GroupIDs = []int64{req.GroupID}
	}

	result, importErr := service.ImportSub2APICodexAccounts(c.Request.Context(), target, entries, opts)

	auditGroupIDs := make([]int64, 0)
	var created, updated, skipped, failed int
	if result != nil {
		if result.GroupIDs != nil {
			auditGroupIDs = result.GroupIDs
		}
		created = result.Created
		updated = result.Updated
		skipped = result.Skipped
		failed = result.Failed
	} else if len(opts.GroupIDs) > 0 {
		auditGroupIDs = opts.GroupIDs
	}

	recordManageAudit(c, "pool.account_import", map[string]any{
		"instance":        target.InstanceKey,
		"channel_id":      req.ChannelID,
		"group_ids":       auditGroupIDs,
		"update_existing": req.UpdateExisting,
		"input_count":     totalParsed,
		"created":         created,
		"updated":         updated,
		"skipped":         skipped,
		"failed":          failed,
		"success":         importErr == nil,
	})

	if importErr != nil {
		common.ApiErrorMsg(c, importErr.Error())
		return
	}
	common.ApiSuccess(c, result)
}

// PostPoolAccountAction executes an allowlisted operational action on a Sub2API
// pool account (clear-error, clear-rate-limit, schedulable, test, refresh).
func PostPoolAccountAction(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		common.ApiErrorMsg(c, "invalid account ID")
		return
	}
	action := strings.ToLower(strings.TrimSpace(c.Param("action")))

	var req poolAccountActionRequest
	if err := c.ShouldBindJSON(&req); err != nil && err != io.EOF {
		common.ApiErrorMsg(c, "invalid request payload: "+err.Error())
		return
	}

	target, err := resolvePoolAdminTarget(req.InstanceKey, req.ChannelID)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	result, execErr := service.ExecuteSub2APIAccountAction(
		c.Request.Context(),
		target.AdminURL,
		target.GatewayURL,
		target.AdminAPIKey,
		accountID,
		action,
		req.Schedulable,
		req.ModelID,
	)
	auditParams := map[string]any{
		"action":     action,
		"account_id": accountID,
		"instance":   target.InstanceKey,
		"success":    execErr == nil && (result == nil || result.Success),
	}
	if req.Schedulable != nil {
		auditParams["schedulable"] = *req.Schedulable
	}
	if trimmedModel := strings.TrimSpace(req.ModelID); trimmedModel != "" {
		auditParams["model_id"] = trimmedModel
	}
	recordManageAudit(c, "pool.account_action", auditParams)

	if execErr != nil {
		common.ApiErrorMsg(c, execErr.Error())
		return
	}
	common.ApiSuccess(c, result)
}

type updatePoolChannelConfigRequest struct {
	Sub2APIGroupID          *int64  `json:"sub2api_group_id"`
	Sub2APIAdminURL         *string `json:"sub2api_admin_url"`
	Sub2APIAdminAPIKey      *string `json:"sub2api_admin_api_key"`
	Sub2APIAdminAPIKeyClear bool    `json:"sub2api_admin_api_key_clear"`
}

// UpdatePoolChannelConfig updates a Type=59 channel's Sub2API group mapping and
// optional per-channel Sub2API admin instance credentials (encrypted at rest,
// never echoed back).
func UpdatePoolChannelConfig(c *gin.Context) {
	channelID, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelID <= 0 {
		common.ApiErrorMsg(c, "invalid channel ID")
		return
	}
	var req updatePoolChannelConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "invalid request payload: "+err.Error())
		return
	}

	ch, err := model.GetChannelById(channelID, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if ch.Type != constant.ChannelTypeSub2API {
		common.ApiErrorMsg(c, "channel is not a Sub2API pool channel")
		return
	}

	settings := ch.GetOtherSettings()
	if req.Sub2APIGroupID != nil {
		if *req.Sub2APIGroupID < 0 {
			common.ApiErrorMsg(c, "sub2api_group_id must be >= 0")
			return
		}
		settings.Sub2APIGroupID = *req.Sub2APIGroupID
	}
	if req.Sub2APIAdminURL != nil {
		settings.Sub2APIAdminURL = service.NormalizeSub2APIURL(*req.Sub2APIAdminURL)
	}
	if req.Sub2APIAdminAPIKeyClear {
		settings.Sub2APIAdminAPIKey = ""
		settings.Sub2APIAdminAPIKeyEncrypted = ""
		settings.Sub2APIAdminAPIKeySet = false
		settings.Sub2APIAdminAPIKeyClear = false
	} else if req.Sub2APIAdminAPIKey != nil && strings.TrimSpace(*req.Sub2APIAdminAPIKey) != "" {
		enc, encErr := common.EncryptSecret(strings.TrimSpace(*req.Sub2APIAdminAPIKey))
		if encErr != nil {
			common.ApiError(c, encErr)
			return
		}
		settings.Sub2APIAdminAPIKey = ""
		settings.Sub2APIAdminAPIKeyEncrypted = enc
		settings.Sub2APIAdminAPIKeySet = true
		settings.Sub2APIAdminAPIKeyClear = false
	} else {
		settings.Sub2APIAdminAPIKeySet = strings.TrimSpace(settings.Sub2APIAdminAPIKeyEncrypted) != ""
	}

	ch.SetOtherSettings(settings)
	if err := model.DB.Model(ch).Update("settings", ch.OtherSettings).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	refreshChannelRuntimeCache()

	// Refresh the target instance's snapshot immediately so pool-aware routing
	// picks up the new group mapping / admin endpoint right away.
	_, gwURL, adminURL, adminKey := service.ResolveSub2APIChannelInstance(ch)
	if adminURL != "" && adminKey != "" {
		snapCtx, cancel := context.WithTimeout(c.Request.Context(), 4*time.Second)
		ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
		snap := service.CollectSub2APIPoolSnapshot(snapCtx, gwURL, adminURL, adminKey, ttl)
		cancel()
		service.SaveSub2APIPoolSnapshot(snap)
	}

	recordManageAudit(c, "pool.channel_config", map[string]any{
		"id":       ch.Id,
		"name":     ch.Name,
		"group_id": settings.Sub2APIGroupID,
	})

	common.ApiSuccess(c, buildPoolChannelStatus(ch, time.Now(), nil))
}

// SyncPoolChannelModels triggers immediate upstream model discovery + auto-sync
// (mounting priced models and staging unpriced models for review) on a Type=59 channel.
func SyncPoolChannelModels(c *gin.Context) {
	channelID, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelID <= 0 {
		common.ApiErrorMsg(c, "invalid channel ID")
		return
	}
	ch, err := model.GetChannelById(channelID, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if ch.Type != constant.ChannelTypeSub2API {
		common.ApiErrorMsg(c, "channel is not a Sub2API pool channel")
		return
	}

	settings := ch.GetOtherSettings()
	settings.UpstreamModelUpdateCheckEnabled = true
	settings.UpstreamModelUpdateAutoSyncEnabled = true

	modelsChanged, autoAdded, err := checkAndPersistChannelUpstreamModelUpdates(ch, &settings, true, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if modelsChanged {
		refreshChannelRuntimeCache()
	}

	unpriced := normalizeModelNames(settings.UpstreamModelUpdateLastDetectedModels)
	recordManageAudit(c, "pool.channel_sync_models", map[string]any{
		"id":       ch.Id,
		"name":     ch.Name,
		"added":    autoAdded,
		"unpriced": len(unpriced),
	})

	common.ApiSuccess(c, gin.H{
		"channel_id":        ch.Id,
		"models":            ch.Models,
		"auto_added_models": autoAdded,
		"unpriced_models":   unpriced,
		"remove_models":     normalizeModelNames(settings.UpstreamModelUpdateLastRemovedModels),
	})
}
