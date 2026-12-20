package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestComputeSub2APIQuotaWindow(t *testing.T) {
	now := time.Date(2026, 11, 12, 12, 0, 0, 0, time.UTC)

	assert.Nil(t, ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, nil, now))

	// Zero utilization: no burn rate -> no predicted exhaustion ETA.
	zeroWin := ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, &Sub2APIRawUsageProgress{
		Utilization:      0,
		RemainingSeconds: 14400,
	}, now)
	require.NotNil(t, zeroWin)
	assert.Nil(t, zeroWin.EstimatedExhaustSeconds)
	assert.False(t, zeroWin.ExhaustsBeforeReset)

	// 50% used in 1h (remaining 4h = 14400s of 5h = 18000s): will exhaust in 1h (3600s) before reset.
	fastBurn := ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, &Sub2APIRawUsageProgress{
		Utilization:      50,
		RemainingSeconds: 14400,
	}, now)
	require.NotNil(t, fastBurn)
	require.NotNil(t, fastBurn.EstimatedExhaustSeconds)
	assert.Equal(t, 3600, *fastBurn.EstimatedExhaustSeconds)
	assert.True(t, fastBurn.ExhaustsBeforeReset)

	// 20% used in 4h (remaining 1h = 3600s of 5h = 18000s): would take 16h (57600s), resets first.
	slowBurn := ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, &Sub2APIRawUsageProgress{
		Utilization:      20,
		RemainingSeconds: 3600,
	}, now)
	require.NotNil(t, slowBurn)
	require.NotNil(t, slowBurn.EstimatedExhaustSeconds)
	assert.Equal(t, 57600, *slowBurn.EstimatedExhaustSeconds)
	assert.False(t, slowBurn.ExhaustsBeforeReset)

	// 100% exhausted with 2h remaining.
	exhausted := ComputeSub2APIQuotaWindow("5h", sub2APIFiveHourWindowSeconds, &Sub2APIRawUsageProgress{
		Utilization:      100,
		RemainingSeconds: 7200,
	}, now)
	require.NotNil(t, exhausted)
	require.NotNil(t, exhausted.EstimatedExhaustSeconds)
	assert.Equal(t, 0, *exhausted.EstimatedExhaustSeconds)
	assert.True(t, exhausted.ExhaustsBeforeReset)
}

func TestFetchSub2APIPoolWithUsageAndGracefulDegradation(t *testing.T) {
	const adminKey = "admin-usage-key"
	failBatch := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"codex-pool","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[
				{"id":11,"name":"oauth-acc","platform":"openai","type":"oauth","status":"active","schedulable":true,"concurrency":5,"current_concurrency":1,"group_ids":[2]},
				{"id":12,"name":"apikey-acc","platform":"openai","type":"apikey","status":"active","schedulable":true,"concurrency":5,"current_concurrency":0,"group_ids":[2]}
			]}}`))
		case "/api/v1/admin/accounts/usage/batch":
			if failBatch {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			var body struct {
				AccountIDs []int64 `json:"account_ids"`
				Force      bool    `json:"force"`
			}
			require.NoError(t, json.NewDecoder(r.Body).Decode(&body))
			assert.Equal(t, []int64{11, 12}, body.AccountIDs)
			_, _ = w.Write([]byte(`{"code":0,"data":{
				"usage":{
					"11":{
						"source":"passive",
						"five_hour":{"utilization":50,"remaining_seconds":14400},
						"seven_day":{"utilization":20,"remaining_seconds":86400}
					}
				},
				"errors":{"12":"account type apikey does not support usage query"}
			}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	pool, err := FetchSub2APIPoolWithUsage(context.Background(), server.URL, adminKey)
	require.NoError(t, err)
	require.Len(t, pool.Accounts, 2)
	require.NotNil(t, pool.Accounts[0].QuotaWindows)
	require.NotNil(t, pool.Accounts[0].QuotaWindows.FiveHour)
	assert.InDelta(t, 50.0, pool.Accounts[0].QuotaWindows.FiveHour.Utilization, 1e-6)
	require.NotNil(t, pool.Accounts[0].QuotaWindows.FiveHour.EstimatedExhaustSeconds)
	assert.Equal(t, 3600, *pool.Accounts[0].QuotaWindows.FiveHour.EstimatedExhaustSeconds)
	assert.True(t, pool.Accounts[0].QuotaWindows.FiveHour.ExhaustsBeforeReset)
	require.NotNil(t, pool.Accounts[0].QuotaWindows.SevenDay)
	assert.False(t, pool.Accounts[0].QuotaWindows.SevenDay.ExhaustsBeforeReset)
	assert.Nil(t, pool.Accounts[1].QuotaWindows)

	// When batch usage endpoint fails, account listing must still succeed gracefully.
	failBatch = true
	degradedPool, err := FetchSub2APIPoolWithUsage(context.Background(), server.URL, adminKey)
	require.NoError(t, err)
	require.Len(t, degradedPool.Accounts, 2)
	assert.Nil(t, degradedPool.Accounts[0].QuotaWindows)
}

func TestReconcileSub2APIPoolWindowAndPersistence(t *testing.T) {
	dsn := fmt.Sprintf("file:pool_reconcile_%d?mode=memory&cache=shared", time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Log{}, &model.PoolCostRecord{}))

	origDB := model.DB
	origLogDB := model.LOG_DB
	origQuotaPerUnit := common.QuotaPerUnit
	model.DB = db
	model.LOG_DB = db
	common.QuotaPerUnit = 500000.0
	t.Cleanup(func() {
		model.DB = origDB
		model.LOG_DB = origLogDB
		common.QuotaPerUnit = origQuotaPerUnit
	})

	const adminKey = "reconcile-admin-key"
	baseUnix := int64(1760000000)
	endUnix := baseUnix + 3600

	usageServerUp := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":2,"name":"openai-pool","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[
				{"id":11,"name":"codex-pro-1","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[2]}
			]}}`))
		case "/api/v1/admin/usage":
			if !usageServerUp {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			tMatched := time.Unix(baseUnix+600, 0).UTC().Format(time.RFC3339)
			tBypass := time.Unix(baseUnix+1200, 0).Format(time.RFC3339)
			tRecentEdge := time.Unix(endUnix-30, 0).UTC().Format(time.RFC3339)
			payload := fmt.Sprintf(`{"code":0,"data":{"pages":1,"items":[
				{"id":503,"account_id":11,"group_id":2,"request_id":"client:req-edge-recent","model":"gpt-4o","input_tokens":10,"output_tokens":10,"total_cost":0.01,"actual_cost":0.01,"created_at":%q},
				{"id":502,"account_id":11,"group_id":2,"request_id":"client:req-bypass","model":"gpt-4o","input_tokens":50,"output_tokens":50,"total_cost":0.025,"actual_cost":0.025,"created_at":%q},
				{"id":501,"account_id":11,"group_id":2,"request_id":"client:req-matched-1","model":"gpt-4o-mini","input_tokens":100,"output_tokens":200,"total_cost":0.04,"actual_cost":0.04,"created_at":%q}
			]}}`, tRecentEdge, tBypass, tMatched)
			_, _ = w.Write([]byte(payload))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	poolCh := &model.Channel{
		Name:    "sub2api-openai",
		Type:    constant.ChannelTypeSub2API,
		Status:  common.ChannelStatusEnabled,
		BaseURL: common.GetPointer(server.URL),
	}
	poolCh.SetOtherSettings(kitdto.ChannelOtherSettings{
		Sub2APIGroupID:     2,
		Sub2APIAdminURL:    server.URL,
		Sub2APIAdminAPIKey: adminKey,
	})
	require.NoError(t, db.Create(poolCh).Error)

	// Seed gateway consume logs:
	// 1) Legacy log without upstream_request_id
	// 2) Matched log (quota 50000 -> $0.10 revenue, cost $0.04 -> $0.06 margin, 60%)
	// 3) Unmatched gateway log (billed user $0.02, no Sub2API usage row)
	logs := []model.Log{
		{
			Type:              model.LogTypeConsume,
			CreatedAt:         baseUnix + 100,
			ChannelId:         poolCh.Id,
			ModelName:         "gpt-4o-mini",
			Quota:             10000,
			UpstreamRequestId: "",
		},
		{
			Type:              model.LogTypeConsume,
			CreatedAt:         baseUnix + 600,
			ChannelId:         poolCh.Id,
			ModelName:         "gpt-4o-mini",
			Quota:             50000,
			PromptTokens:      100,
			CompletionTokens:  200,
			UpstreamRequestId: "req-matched-1",
		},
		{
			Type:              model.LogTypeConsume,
			CreatedAt:         baseUnix + 900,
			ChannelId:         poolCh.Id,
			ModelName:         "gpt-4o",
			Quota:             10000,
			UpstreamRequestId: "req-missing-upstream",
		},
	}
	for i := range logs {
		require.NoError(t, db.Create(&logs[i]).Error)
	}

	// 1. Reconcile with default edge_seconds = 300:
	// req-edge-recent (endUnix - 30) is ignored, req-bypass (baseUnix + 1200) is flagged!
	report, err := ReconcileSub2APIPoolWindow(context.Background(), PoolReconcileOptions{
		Hours:          1,
		StartUnix:      baseUnix,
		EndUnix:        endUnix,
		EdgeSeconds:    300,
		HasEdgeSeconds: true,
		RefreshLive:    true,
	})
	require.NoError(t, err)
	assert.Empty(t, report.PoolError)
	assert.Equal(t, 1, report.Totals.Requests)
	assert.InDelta(t, 0.10, report.Totals.RevenueUSD, 1e-9)
	assert.InDelta(t, 0.04, report.Totals.CostUSD, 1e-9)
	assert.InDelta(t, 0.06, report.Totals.MarginUSD, 1e-9)
	require.NotNil(t, report.Totals.MarginRate)
	assert.InDelta(t, 60.0, *report.Totals.MarginRate, 1e-6)

	assert.Equal(t, 1, report.GatewayLogsWithoutIDCount)
	require.Len(t, report.UnmatchedGatewayLogs, 1)
	assert.Equal(t, "req-missing-upstream", report.UnmatchedGatewayLogs[0].RequestID)

	require.Len(t, report.UnmatchedPoolUsages, 1)
	assert.Equal(t, int64(502), report.UnmatchedPoolUsages[0].ID)
	assert.Equal(t, "req-bypass", report.UnmatchedPoolUsages[0].RequestID)

	require.Len(t, report.ByAccount, 1)
	assert.Equal(t, int64(11), report.ByAccount[0].AccountID)
	assert.Equal(t, "codex-pro-1", report.ByAccount[0].AccountName)

	// Verify pool_cost_records row was persisted in DB.
	var stored []model.PoolCostRecord
	require.NoError(t, db.Find(&stored).Error)
	require.Len(t, stored, 1)
	assert.Equal(t, logs[1].Id, stored[0].LogID)
	assert.Equal(t, "req-matched-1", stored[0].RequestID)
	assert.Equal(t, int64(11), stored[0].AccountID)
	assert.InDelta(t, 0.04, stored[0].Cost, 1e-9)

	// 2. With edge_seconds = 0, req-edge-recent is also flagged immediately.
	reportZeroEdge, err := ReconcileSub2APIPoolWindow(context.Background(), PoolReconcileOptions{
		Hours:          1,
		StartUnix:      baseUnix,
		EndUnix:        endUnix,
		EdgeSeconds:    0,
		HasEdgeSeconds: true,
		RefreshLive:    true,
	})
	require.NoError(t, err)
	require.Len(t, reportZeroEdge.UnmatchedPoolUsages, 2)

	// 3. When Sub2API usage endpoint is temporarily down, persisted pool_cost_records
	// still preserve revenue/cost/margin calculations.
	usageServerUp = false
	degradedReport, err := ReconcileSub2APIPoolWindow(context.Background(), PoolReconcileOptions{
		Hours:          1,
		StartUnix:      baseUnix,
		EndUnix:        endUnix,
		EdgeSeconds:    300,
		HasEdgeSeconds: true,
		RefreshLive:    true,
	})
	require.NoError(t, err)
	assert.NotEmpty(t, degradedReport.PoolError)
	assert.Equal(t, 1, degradedReport.Totals.Requests)
	assert.InDelta(t, 0.06, degradedReport.Totals.MarginUSD, 1e-9)
}

func TestReconcileCleanDeploymentCatchesEarlyBypassAndMultiPageBatchUpsert(t *testing.T) {
	dsn := fmt.Sprintf("file:pool_reconcile_multipage_%d?mode=memory&cache=shared", time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Log{}, &model.PoolCostRecord{}))

	origDB := model.DB
	origLogDB := model.LOG_DB
	origQuotaPerUnit := common.QuotaPerUnit
	model.DB = db
	model.LOG_DB = db
	common.QuotaPerUnit = 500000.0
	t.Cleanup(func() {
		model.DB = origDB
		model.LOG_DB = origLogDB
		common.QuotaPerUnit = origQuotaPerUnit
	})

	const (
		adminKey     = "multipage-admin-key"
		totalMatched = 250
	)
	baseUnix := int64(1770000000)
	endUnix := baseUnix + 3600

	type mockUsageItem struct {
		ID         int64   `json:"id"`
		AccountID  int64   `json:"account_id"`
		GroupID    int64   `json:"group_id"`
		RequestID  string  `json:"request_id"`
		Model      string  `json:"model"`
		TotalCost  float64 `json:"total_cost"`
		ActualCost float64 `json:"actual_cost"`
		CreatedAt  string  `json:"created_at"`
	}
	allUsageItems := make([]mockUsageItem, 0, totalMatched+1)
	// Bypass traffic at baseUnix + 20 BEFORE the first gateway log at baseUnix + 100!
	allUsageItems = append(allUsageItems, mockUsageItem{
		ID:         9000,
		AccountID:  7,
		GroupID:    3,
		RequestID:  "client:req-early-bypass",
		Model:      "gpt-4o",
		TotalCost:  0.05,
		ActualCost: 0.05,
		CreatedAt:  time.Unix(baseUnix+20, 0).UTC().Format(time.RFC3339),
	})
	for i := 0; i < totalMatched; i++ {
		allUsageItems = append(allUsageItems, mockUsageItem{
			ID:         int64(1000 + i),
			AccountID:  7,
			GroupID:    3,
			RequestID:  fmt.Sprintf("client:req-mp-%d", i),
			Model:      "gpt-4o-mini",
			TotalCost:  0.01,
			ActualCost: 0.01,
			CreatedAt:  time.Unix(baseUnix+100+int64(i), 0).UTC().Format(time.RFC3339),
		})
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/groups/all":
			_, _ = w.Write([]byte(`{"code":0,"data":[{"id":3,"name":"pool-3","platform":"openai","status":"active"}]}`))
		case "/api/v1/admin/accounts":
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":1,"items":[{"id":7,"name":"acc-7","platform":"openai","type":"oauth","status":"active","schedulable":true,"group_ids":[3]}]}}`))
		case "/api/v1/admin/usage":
			page := 1
			_, _ = fmt.Sscanf(r.URL.Query().Get("page"), "%d", &page)
			const perPage = 100
			pages := (len(allUsageItems) + perPage - 1) / perPage
			start := (page - 1) * perPage
			end := start + perPage
			if start > len(allUsageItems) {
				start = len(allUsageItems)
			}
			if end > len(allUsageItems) {
				end = len(allUsageItems)
			}
			resp := map[string]any{
				"code": 0,
				"data": map[string]any{
					"pages": pages,
					"items": allUsageItems[start:end],
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	poolCh := &model.Channel{
		Name:    "sub2api-mp",
		Type:    constant.ChannelTypeSub2API,
		Status:  common.ChannelStatusEnabled,
		BaseURL: common.GetPointer(server.URL),
	}
	poolCh.SetOtherSettings(kitdto.ChannelOtherSettings{
		Sub2APIGroupID:     3,
		Sub2APIAdminURL:    server.URL,
		Sub2APIAdminAPIKey: adminKey,
	})
	require.NoError(t, db.Create(poolCh).Error)

	gwLogs := make([]model.Log, 0, totalMatched)
	for i := 0; i < totalMatched; i++ {
		gwLogs = append(gwLogs, model.Log{
			Type:              model.LogTypeConsume,
			CreatedAt:         baseUnix + 100 + int64(i),
			ChannelId:         poolCh.Id,
			ModelName:         "gpt-4o-mini",
			Quota:             10000, // $0.02 revenue vs $0.01 cost
			UpstreamRequestId: fmt.Sprintf("req-mp-%d", i),
		})
	}
	require.NoError(t, db.CreateInBatches(&gwLogs, 100).Error)

	report, err := ReconcileSub2APIPoolWindow(context.Background(), PoolReconcileOptions{
		Hours:          1,
		StartUnix:      baseUnix,
		EndUnix:        endUnix,
		EdgeSeconds:    300,
		HasEdgeSeconds: true,
		RefreshLive:    true,
	})
	require.NoError(t, err)
	assert.Equal(t, totalMatched, report.Totals.Requests)
	assert.Equal(t, totalMatched, report.RecordsUpserted)
	assert.InDelta(t, float64(totalMatched)*0.02, report.Totals.RevenueUSD, 1e-6)
	assert.InDelta(t, float64(totalMatched)*0.01, report.Totals.CostUSD, 1e-6)

	// Early bypass before first gateway log on clean deployment must NOT be hidden.
	require.Len(t, report.UnmatchedPoolUsages, 1)
	assert.Equal(t, "req-early-bypass", report.UnmatchedPoolUsages[0].RequestID)

	var persistedCount int64
	require.NoError(t, db.Model(&model.PoolCostRecord{}).Count(&persistedCount).Error)
	assert.Equal(t, int64(totalMatched), persistedCount)
}
