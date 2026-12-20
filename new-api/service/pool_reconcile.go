package service

import (
	"context"
	"fmt"
	"math"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const (
	DefaultPoolReconcileEdgeSeconds = 300
	DefaultPoolReconcileHours       = 24.0
	sub2APIUsageMaxPages            = 200
)

type Sub2APIUsageQueryFilter struct {
	RequestID string
	GroupID   int64
	AccountID int64
}

type Sub2APIUsageRecord struct {
	ID           int64     `json:"id"`
	AccountID    *int64    `json:"account_id"`
	GroupID      *int64    `json:"group_id"`
	RequestID    string    `json:"request_id"`
	Model        string    `json:"model"`
	InputTokens  int       `json:"input_tokens"`
	OutputTokens int       `json:"output_tokens"`
	TotalCost    float64   `json:"total_cost"`
	ActualCost   float64   `json:"actual_cost"`
	CreatedAt    time.Time `json:"created_at"`
	InstanceKey  string    `json:"instance_key,omitempty"`
}

type PoolMarginRow struct {
	ChannelID   int      `json:"channel_id,omitempty"`
	ChannelName string   `json:"channel_name,omitempty"`
	Model       string   `json:"model,omitempty"`
	AccountID   int64    `json:"account_id,omitempty"`
	AccountName string   `json:"account_name,omitempty"`
	InstanceKey string   `json:"instance_key,omitempty"`
	Requests    int      `json:"requests"`
	RevenueUSD  float64  `json:"revenue_usd"`
	CostUSD     float64  `json:"cost_usd"`
	MarginUSD   float64  `json:"margin_usd"`
	MarginRate  *float64 `json:"margin_rate"`
}

type UnmatchedGatewayLogItem struct {
	ID           int     `json:"id"`
	CreatedAt    int64   `json:"created_at"`
	ChannelID    int     `json:"channel_id"`
	ChannelName  string  `json:"channel_name"`
	ModelName    string  `json:"model_name"`
	RequestID    string  `json:"request_id"`
	RevenueUSD   float64 `json:"revenue_usd"`
	PromptTokens int     `json:"prompt_tokens"`
	OutputTokens int     `json:"completion_tokens"`
}

type UnmatchedPoolUsageItem struct {
	ID           int64   `json:"id"`
	CreatedAt    int64   `json:"created_at"`
	RequestID    string  `json:"request_id"`
	AccountID    int64   `json:"account_id,omitempty"`
	AccountName  string  `json:"account_name,omitempty"`
	GroupID      int64   `json:"group_id,omitempty"`
	Model        string  `json:"model"`
	CostUSD      float64 `json:"cost_usd"`
	InputTokens  int     `json:"input_tokens"`
	OutputTokens int     `json:"output_tokens"`
	InstanceKey  string  `json:"instance_key,omitempty"`
}

type PoolReconcileReport struct {
	WindowStart               int64                     `json:"window_start"`
	WindowEnd                 int64                     `json:"window_end"`
	Hours                     float64                   `json:"hours"`
	EdgeSeconds               int                       `json:"edge_seconds"`
	QuotaPerUnit              float64                   `json:"quota_per_unit"`
	PoolError                 string                    `json:"pool_error,omitempty"`
	Totals                    PoolMarginRow             `json:"totals"`
	ByChannelModel            []PoolMarginRow           `json:"by_channel_model"`
	ByChannel                 []PoolMarginRow           `json:"by_channel"`
	ByModel                   []PoolMarginRow           `json:"by_model"`
	ByAccount                 []PoolMarginRow           `json:"by_account"`
	GatewayLogsWithoutIDCount int                       `json:"gateway_logs_without_id_count"`
	UnmatchedGatewayLogs      []UnmatchedGatewayLogItem `json:"unmatched_gateway_logs"`
	UnmatchedPoolUsages       []UnmatchedPoolUsageItem  `json:"unmatched_pool_usages"`
	RecordsUpserted           int                       `json:"records_upserted"`
}

type PoolReconcileOptions struct {
	Hours          float64
	StartUnix      int64
	EndUnix        int64
	EdgeSeconds    int
	HasEdgeSeconds bool
	RefreshLive    bool
}

type PoolReconcileTaskSummary struct {
	WindowStart          int64   `json:"window_start"`
	WindowEnd            int64   `json:"window_end"`
	MatchedRequests      int     `json:"matched_requests"`
	RecordsUpserted      int     `json:"records_upserted"`
	RevenueUSD           float64 `json:"revenue_usd"`
	CostUSD              float64 `json:"cost_usd"`
	MarginUSD            float64 `json:"margin_usd"`
	UnmatchedGatewayLogs int     `json:"unmatched_gateway_logs"`
	UnmatchedPoolUsages  int     `json:"unmatched_pool_usages"`
	PoolError            string  `json:"pool_error,omitempty"`
}

var (
	poolReconcileStateMu       sync.Mutex
	poolLastReconciledEndUnix  int64
	poolReconcileHooks         []func(ctx context.Context, report *PoolReconcileReport)
)

// FetchSub2APIUsageWindow paginates GET /api/v1/admin/usage for [startUnix, endUnix] in UTC.
func FetchSub2APIUsageWindow(
	ctx context.Context,
	baseURL string,
	adminAPIKey string,
	instanceKey string,
	startUnix int64,
	endUnix int64,
	filter Sub2APIUsageQueryFilter,
) ([]Sub2APIUsageRecord, error) {
	baseURL = NormalizeSub2APIURL(baseURL)
	if baseURL == "" || adminAPIKey == "" {
		return nil, fmt.Errorf("Sub2API admin URL or admin API key is not configured")
	}
	if endUnix < startUnix {
		endUnix = startUnix
	}
	startDate := time.Unix(startUnix, 0).UTC().Format("2006-01-02")
	endDate := time.Unix(endUnix, 0).UTC().Format("2006-01-02")

	records := make([]Sub2APIUsageRecord, 0)
	for page := 1; page <= sub2APIUsageMaxPages; page++ {
		q := url.Values{}
		q.Set("page", strconv.Itoa(page))
		q.Set("page_size", strconv.Itoa(sub2APIAdminPageSize))
		q.Set("start_date", startDate)
		q.Set("end_date", endDate)
		q.Set("timezone", "UTC")
		q.Set("exact_total", "true")
		q.Set("sort_by", "created_at")
		q.Set("sort_order", "desc")
		if strings.TrimSpace(filter.RequestID) != "" {
			q.Set("request_id", strings.TrimSpace(filter.RequestID))
		}
		if filter.GroupID > 0 {
			q.Set("group_id", strconv.FormatInt(filter.GroupID, 10))
		}
		if filter.AccountID > 0 {
			q.Set("account_id", strconv.FormatInt(filter.AccountID, 10))
		}

		var list struct {
			Items []Sub2APIUsageRecord `json:"items"`
			Pages int                  `json:"pages"`
		}
		endpoint := fmt.Sprintf("%s/api/v1/admin/usage?%s", baseURL, q.Encode())
		if err := getSub2APIAdmin(ctx, endpoint, adminAPIKey, &list); err != nil {
			return nil, err
		}
		if len(list.Items) == 0 {
			break
		}
		for _, item := range list.Items {
			ts := item.CreatedAt.Unix()
			if ts >= startUnix && ts <= endUnix {
				item.InstanceKey = instanceKey
				records = append(records, item)
			}
		}
		lastTs := list.Items[len(list.Items)-1].CreatedAt.Unix()
		if page >= list.Pages || lastTs < startUnix {
			break
		}
	}
	return records, nil
}

func finalizePoolMarginRow(row *PoolMarginRow) {
	row.MarginUSD = row.RevenueUSD - row.CostUSD
	if row.RevenueUSD > 0 {
		rate := (row.MarginUSD / row.RevenueUSD) * 100.0
		row.MarginRate = &rate
	} else {
		row.MarginRate = nil
	}
}

func derefOptInt64(v *int64) int64 {
	if v == nil {
		return 0
	}
	return *v
}

// ReconcileSub2APIPoolWindow reconciles gateway consume logs on Type=59 channels
// with Sub2API usage records (live and/or persisted in pool_cost_records) and
// returns full gross-margin breakdowns plus unmatched request diagnostics.
func ReconcileSub2APIPoolWindow(ctx context.Context, opts PoolReconcileOptions) (*PoolReconcileReport, error) {
	nowUnix := time.Now().Unix()
	endUnix := opts.EndUnix
	if endUnix <= 0 {
		endUnix = nowUnix
	}
	hours := opts.Hours
	if hours <= 0 {
		hours = DefaultPoolReconcileHours
	}
	if hours > 24*90 {
		hours = 24 * 90
	}
	startUnix := opts.StartUnix
	if startUnix <= 0 {
		startUnix = endUnix - int64(math.Round(hours*3600))
	}
	if startUnix > endUnix {
		startUnix = endUnix
	}

	edgeSeconds := DefaultPoolReconcileEdgeSeconds
	if opts.HasEdgeSeconds {
		edgeSeconds = opts.EdgeSeconds
	}
	if edgeSeconds < 0 {
		edgeSeconds = 0
	}

	fetchPad := int64(edgeSeconds)
	if fetchPad < DefaultPoolReconcileEdgeSeconds {
		fetchPad = DefaultPoolReconcileEdgeSeconds
	}

	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 {
		quotaPerUnit = 500000.0
	}

	report := &PoolReconcileReport{
		WindowStart:          startUnix,
		WindowEnd:            endUnix,
		Hours:                hours,
		EdgeSeconds:          edgeSeconds,
		QuotaPerUnit:         quotaPerUnit,
		ByChannelModel:       []PoolMarginRow{},
		ByChannel:            []PoolMarginRow{},
		ByModel:              []PoolMarginRow{},
		ByAccount:            []PoolMarginRow{},
		UnmatchedGatewayLogs: []UnmatchedGatewayLogItem{},
		UnmatchedPoolUsages:  []UnmatchedPoolUsageItem{},
	}

	channels, err := model.GetAllSub2APIChannels()
	if err != nil {
		return nil, err
	}
	channelByID := make(map[int]*model.Channel, len(channels))
	channelIDs := make([]int, 0, len(channels))
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		channelByID[ch.Id] = ch
		channelIDs = append(channelIDs, ch.Id)
	}

	gatewayLogs, err := model.GetConsumeLogsOnChannels(channelIDs, startUnix, endUnix)
	if err != nil {
		return nil, err
	}
	logIDs := make([]int, 0, len(gatewayLogs))
	for _, l := range gatewayLogs {
		logIDs = append(logIDs, l.Id)
	}
	persistedByLogID, err := model.GetPoolCostRecordsByLogIDs(logIDs)
	if err != nil {
		return nil, err
	}
	extendedGatewayIDs, err := model.GetGatewayUpstreamRequestIDsInWindow(startUnix-fetchPad, endUnix+fetchPad)
	if err != nil {
		return nil, err
	}

	type accountKey struct {
		instanceKey string
		accountID   int64
	}
	accountNames := make(map[accountKey]string)
	poolByRequestID := make(map[string]Sub2APIUsageRecord)
	liveUsageFetched := false

	if opts.RefreshLive {
		targets := ListPoolInstanceTargets(channels)
		var poolErrs []string
		for _, target := range targets {
			if target.AdminURL == "" || target.AdminAPIKey == "" {
				continue
			}
			if poolInfo, pErr := FetchSub2APIPool(ctx, target.AdminURL, target.AdminAPIKey); pErr == nil && poolInfo != nil {
				for _, acc := range poolInfo.Accounts {
					accountNames[accountKey{instanceKey: target.InstanceKey, accountID: acc.ID}] = acc.Name
				}
			}
			usages, uErr := FetchSub2APIUsageWindow(
				ctx,
				target.AdminURL,
				target.AdminAPIKey,
				target.InstanceKey,
				startUnix-fetchPad,
				endUnix+fetchPad,
				Sub2APIUsageQueryFilter{},
			)
			if uErr != nil {
				poolErrs = append(poolErrs, fmt.Sprintf("%s: %v", target.InstanceKey, uErr))
				continue
			}
			liveUsageFetched = true
			for _, u := range usages {
				if !strings.HasPrefix(u.RequestID, "client:") {
					continue
				}
				reqID := strings.TrimPrefix(u.RequestID, "client:")
				if reqID == "" {
					continue
				}
				poolByRequestID[reqID] = u
			}
		}
		if len(poolErrs) > 0 {
			report.PoolError = strings.Join(poolErrs, "; ")
		}
	}

	type chModelKey struct {
		channelID   int
		channelName string
		model       string
	}
	byChModel := make(map[chModelKey]*PoolMarginRow)
	byChannel := make(map[int]*PoolMarginRow)
	byModel := make(map[string]*PoolMarginRow)
	byAccount := make(map[accountKey]*PoolMarginRow)

	matchedRequestIDs := make(map[string]struct{})
	recordsToUpsert := make([]model.PoolCostRecord, 0)

	addMatchedMargin := func(gwLog model.Log, chName string, costUSD float64, instanceKey string, accountID int64, accountName string) {
		revenueUSD := float64(gwLog.Quota) / quotaPerUnit
		report.Totals.Requests++
		report.Totals.RevenueUSD += revenueUSD
		report.Totals.CostUSD += costUSD

		cmKey := chModelKey{channelID: gwLog.ChannelId, channelName: chName, model: gwLog.ModelName}
		cmRow := byChModel[cmKey]
		if cmRow == nil {
			cmRow = &PoolMarginRow{
				ChannelID:   gwLog.ChannelId,
				ChannelName: chName,
				Model:       gwLog.ModelName,
			}
			byChModel[cmKey] = cmRow
		}
		cmRow.Requests++
		cmRow.RevenueUSD += revenueUSD
		cmRow.CostUSD += costUSD

		chRow := byChannel[gwLog.ChannelId]
		if chRow == nil {
			chRow = &PoolMarginRow{
				ChannelID:   gwLog.ChannelId,
				ChannelName: chName,
			}
			byChannel[gwLog.ChannelId] = chRow
		}
		chRow.Requests++
		chRow.RevenueUSD += revenueUSD
		chRow.CostUSD += costUSD

		mRow := byModel[gwLog.ModelName]
		if mRow == nil {
			mRow = &PoolMarginRow{
				Model: gwLog.ModelName,
			}
			byModel[gwLog.ModelName] = mRow
		}
		mRow.Requests++
		mRow.RevenueUSD += revenueUSD
		mRow.CostUSD += costUSD

		ak := accountKey{instanceKey: instanceKey, accountID: accountID}
		if accountName == "" {
			accountName = accountNames[ak]
		}
		aRow := byAccount[ak]
		if aRow == nil {
			aRow = &PoolMarginRow{
				AccountID:   accountID,
				AccountName: accountName,
				InstanceKey: instanceKey,
			}
			byAccount[ak] = aRow
		} else if aRow.AccountName == "" && accountName != "" {
			aRow.AccountName = accountName
		}
		aRow.Requests++
		aRow.RevenueUSD += revenueUSD
		aRow.CostUSD += costUSD
	}

	for _, gwLog := range gatewayLogs {
		chName := fmt.Sprintf("#%d", gwLog.ChannelId)
		if ch, ok := channelByID[gwLog.ChannelId]; ok && ch != nil && ch.Name != "" {
			chName = ch.Name
		}
		reqID := strings.TrimSpace(gwLog.UpstreamRequestId)
		if reqID == "" {
			report.GatewayLogsWithoutIDCount++
			continue
		}

		if u, ok := poolByRequestID[reqID]; ok {
			matchedRequestIDs[reqID] = struct{}{}
			aid := derefOptInt64(u.AccountID)
			gid := derefOptInt64(u.GroupID)
			accName := accountNames[accountKey{instanceKey: u.InstanceKey, accountID: aid}]
			modelName := gwLog.ModelName
			if modelName == "" {
				modelName = u.Model
			}
			rec := model.PoolCostRecord{
				LogID:           gwLog.Id,
				RequestID:       reqID,
				UpstreamUsageID: u.ID,
				InstanceKey:     u.InstanceKey,
				ChannelID:       gwLog.ChannelId,
				AccountID:       aid,
				AccountName:     accName,
				GroupID:         gid,
				Model:           modelName,
				Cost:            u.TotalCost,
				ActualCost:      u.ActualCost,
				InputTokens:     u.InputTokens,
				OutputTokens:    u.OutputTokens,
				UsageCreatedAt:  u.CreatedAt.Unix(),
				ReconciledAt:    nowUnix,
			}
			recordsToUpsert = append(recordsToUpsert, rec)
			addMatchedMargin(gwLog, chName, u.TotalCost, u.InstanceKey, aid, accName)
			continue
		}

		if persisted, ok := persistedByLogID[gwLog.Id]; ok {
			matchedRequestIDs[reqID] = struct{}{}
			accName := persisted.AccountName
			if accName == "" {
				accName = accountNames[accountKey{instanceKey: persisted.InstanceKey, accountID: persisted.AccountID}]
			}
			addMatchedMargin(gwLog, chName, persisted.Cost, persisted.InstanceKey, persisted.AccountID, accName)
			continue
		}

		report.UnmatchedGatewayLogs = append(report.UnmatchedGatewayLogs, UnmatchedGatewayLogItem{
			ID:           gwLog.Id,
			CreatedAt:    gwLog.CreatedAt,
			ChannelID:    gwLog.ChannelId,
			ChannelName:  chName,
			ModelName:    gwLog.ModelName,
			RequestID:    reqID,
			RevenueUSD:   float64(gwLog.Quota) / quotaPerUnit,
			PromptTokens: gwLog.PromptTokens,
			OutputTokens: gwLog.CompletionTokens,
		})
	}

	if len(recordsToUpsert) > 0 {
		if err := model.UpsertPoolCostRecords(recordsToUpsert); err != nil {
			logger.LogWarn(ctx, common.LogText("failed to persist pool_cost_records: %v", err))
		} else {
			report.RecordsUpserted = len(recordsToUpsert)
		}
	}

	if liveUsageFetched {
		trackingStart := startUnix
		hasLegacyWithoutID, _ := model.HasSub2APIGatewayLogsWithoutRequestID(channelIDs)
		if hasLegacyWithoutID || report.GatewayLogsWithoutIDCount > 0 {
			firstIDTs, hasFirstID, _ := model.GetMinGatewayUpstreamRequestIDTimestamp()
			if hasFirstID {
				if firstIDTs > trackingStart {
					trackingStart = firstIDTs
				}
			} else {
				trackingStart = endUnix
			}
		}

		upperBound := endUnix - int64(edgeSeconds)
		for reqID, u := range poolByRequestID {
			if _, matched := matchedRequestIDs[reqID]; matched {
				continue
			}
			if _, inExtended := extendedGatewayIDs[reqID]; inExtended {
				continue
			}
			uTs := u.CreatedAt.Unix()
			if uTs < trackingStart || uTs > upperBound {
				continue
			}
			aid := derefOptInt64(u.AccountID)
			gid := derefOptInt64(u.GroupID)
			accName := accountNames[accountKey{instanceKey: u.InstanceKey, accountID: aid}]
			report.UnmatchedPoolUsages = append(report.UnmatchedPoolUsages, UnmatchedPoolUsageItem{
				ID:           u.ID,
				CreatedAt:    uTs,
				RequestID:    reqID,
				AccountID:    aid,
				AccountName:  accName,
				GroupID:      gid,
				Model:        u.Model,
				CostUSD:      u.TotalCost,
				InputTokens:  u.InputTokens,
				OutputTokens: u.OutputTokens,
				InstanceKey:  u.InstanceKey,
			})
		}
	}

	finalizePoolMarginRow(&report.Totals)

	for _, row := range byChModel {
		finalizePoolMarginRow(row)
		report.ByChannelModel = append(report.ByChannelModel, *row)
	}
	sort.Slice(report.ByChannelModel, func(i, j int) bool {
		if report.ByChannelModel[i].ChannelName != report.ByChannelModel[j].ChannelName {
			return report.ByChannelModel[i].ChannelName < report.ByChannelModel[j].ChannelName
		}
		return report.ByChannelModel[i].Model < report.ByChannelModel[j].Model
	})

	for _, row := range byChannel {
		finalizePoolMarginRow(row)
		report.ByChannel = append(report.ByChannel, *row)
	}
	sort.Slice(report.ByChannel, func(i, j int) bool {
		return report.ByChannel[i].ChannelName < report.ByChannel[j].ChannelName
	})

	for _, row := range byModel {
		finalizePoolMarginRow(row)
		report.ByModel = append(report.ByModel, *row)
	}
	sort.Slice(report.ByModel, func(i, j int) bool {
		return report.ByModel[i].Model < report.ByModel[j].Model
	})

	for _, row := range byAccount {
		finalizePoolMarginRow(row)
		report.ByAccount = append(report.ByAccount, *row)
	}
	sort.Slice(report.ByAccount, func(i, j int) bool {
		if report.ByAccount[i].InstanceKey != report.ByAccount[j].InstanceKey {
			return report.ByAccount[i].InstanceKey < report.ByAccount[j].InstanceKey
		}
		return report.ByAccount[i].AccountID < report.ByAccount[j].AccountID
	})

	sort.Slice(report.UnmatchedGatewayLogs, func(i, j int) bool {
		if report.UnmatchedGatewayLogs[i].CreatedAt != report.UnmatchedGatewayLogs[j].CreatedAt {
			return report.UnmatchedGatewayLogs[i].CreatedAt > report.UnmatchedGatewayLogs[j].CreatedAt
		}
		return report.UnmatchedGatewayLogs[i].ID > report.UnmatchedGatewayLogs[j].ID
	})
	sort.Slice(report.UnmatchedPoolUsages, func(i, j int) bool {
		if report.UnmatchedPoolUsages[i].CreatedAt != report.UnmatchedPoolUsages[j].CreatedAt {
			return report.UnmatchedPoolUsages[i].CreatedAt > report.UnmatchedPoolUsages[j].CreatedAt
		}
		return report.UnmatchedPoolUsages[i].ID > report.UnmatchedPoolUsages[j].ID
	})

	return report, nil
}

// RunPoolReconcileTaskOnce runs one scheduled Sub2API pool cost reconciliation pass.
func RunPoolReconcileTaskOnce(ctx context.Context) (PoolReconcileTaskSummary, error) {
	nowUnix := time.Now().Unix()
	setting := operation_setting.GetPoolSetting()
	lookbackSec := int64(setting.ReconcileLookbackMinutes) * 60
	if lookbackSec < 300 {
		lookbackSec = 3600
	}

	poolReconcileStateMu.Lock()
	lastEnd := poolLastReconciledEndUnix
	poolReconcileStateMu.Unlock()

	var startUnix int64
	if lastEnd <= 0 {
		// On initial cold start after process boot, backfill the last 24h so any
		// traffic while the task was offline is persisted into pool_cost_records.
		startUnix = nowUnix - 24*3600
	} else {
		startUnix = nowUnix - lookbackSec
		// Overlap at least 10 minutes before the previous checkpoint so delayed rows
		// near the window edge are never missed.
		checkpointOverlap := lastEnd - 600
		if checkpointOverlap < startUnix {
			startUnix = checkpointOverlap
		}
	}
	hours := float64(nowUnix-startUnix) / 3600.0

	report, err := ReconcileSub2APIPoolWindow(ctx, PoolReconcileOptions{
		Hours:          hours,
		StartUnix:      startUnix,
		EndUnix:        nowUnix,
		EdgeSeconds:    DefaultPoolReconcileEdgeSeconds,
		HasEdgeSeconds: true,
		RefreshLive:    true,
	})
	if err != nil {
		return PoolReconcileTaskSummary{}, err
	}

	if report.PoolError == "" {
		poolReconcileStateMu.Lock()
		poolLastReconciledEndUnix = nowUnix
		poolReconcileStateMu.Unlock()
	}

	for _, hook := range poolReconcileHooks {
		hook(ctx, report)
	}

	return PoolReconcileTaskSummary{
		WindowStart:          report.WindowStart,
		WindowEnd:            report.WindowEnd,
		MatchedRequests:      report.Totals.Requests,
		RecordsUpserted:      report.RecordsUpserted,
		RevenueUSD:           report.Totals.RevenueUSD,
		CostUSD:              report.Totals.CostUSD,
		MarginUSD:            report.Totals.MarginUSD,
		UnmatchedGatewayLogs: len(report.UnmatchedGatewayLogs),
		UnmatchedPoolUsages:  len(report.UnmatchedPoolUsages),
		PoolError:            report.PoolError,
	}, nil
}
