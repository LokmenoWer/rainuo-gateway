package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExecuteSub2APIAccountActionsAndSSETest(t *testing.T) {
	ClearPoolSnapshotsForTest()
	const adminKey = "ops-admin-key"
	sseFail := false

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if r.Header.Get("x-api-key") != adminKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/admin/ops/account-availability":
			_, _ = w.Write([]byte(`{"code":0,"data":{"enabled":true,"group":{"2":{"group_id":2,"group_name":"pool","total_accounts":1,"available_count":1}}}}`))
		case "/api/v1/admin/accounts/7/clear-error":
			_, _ = w.Write([]byte(`{"code":0,"data":{"id":7,"name":"acc-7","status":"active","schedulable":true}}`))
		case "/api/v1/admin/accounts/7/clear-rate-limit":
			_, _ = w.Write([]byte(`{"code":0,"data":{"id":7,"name":"acc-7","status":"active","schedulable":true}}`))
		case "/api/v1/admin/accounts/7/schedulable":
			var body struct {
				Schedulable bool `json:"schedulable"`
			}
			require.NoError(t, json.NewDecoder(r.Body).Decode(&body))
			_, _ = w.Write([]byte(fmt.Sprintf(`{"code":0,"data":{"id":7,"name":"acc-7","status":"active","schedulable":%v}}`, body.Schedulable)))
		case "/api/v1/admin/accounts/7/refresh":
			_, _ = w.Write([]byte(`{"code":0,"data":{"account":{"id":7,"name":"acc-7","status":"active","schedulable":true},"message":"Token refreshed"}}`))
		case "/api/v1/admin/accounts/7/test":
			w.Header().Set("Content-Type", "text/event-stream")
			if sseFail {
				_, _ = w.Write([]byte("data: {\"type\":\"test_start\",\"model\":\"gpt-5.4\"}\n\ndata: {\"type\":\"error\",\"error\":\"token expired\"}\n\n"))
				return
			}
			_, _ = w.Write([]byte("data: {\"type\":\"test_start\",\"model\":\"gpt-5.4\"}\n\ndata: {\"type\":\"content\",\"text\":\"Hello \"}\n\ndata: {\"type\":\"content\",\"text\":\"world\"}\n\ndata: {\"type\":\"test_complete\",\"success\":true}\n\n"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	ctx := context.Background()

	// 1. clear-error
	res, err := ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "clear-error", nil, "")
	require.NoError(t, err)
	assert.True(t, res.Success)
	require.NotNil(t, res.Account)
	assert.Equal(t, "active", res.Account.Status)

	// 2. clear-rate-limit
	res, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "clear-rate-limit", nil, "")
	require.NoError(t, err)
	assert.True(t, res.Success)

	// 3. schedulable pause
	pause := false
	res, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "schedulable", &pause, "")
	require.NoError(t, err)
	require.NotNil(t, res.Account)
	assert.False(t, res.Account.Schedulable)

	// 4. refresh (wrapped response)
	res, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "refresh", nil, "")
	require.NoError(t, err)
	assert.Equal(t, "Token refreshed", res.Message)
	require.NotNil(t, res.Account)

	// 5. test (SSE success)
	res, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "test", nil, "gpt-5.4")
	require.NoError(t, err)
	assert.True(t, res.Success)
	assert.Equal(t, "gpt-5.4", res.Model)
	assert.Equal(t, "Hello world", res.Output)

	// 6. test (SSE error event)
	sseFail = true
	res, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, "test", nil, "")
	require.NoError(t, err)
	assert.False(t, res.Success)
	assert.Equal(t, "token expired", res.Message)

	// 7. Forbidden / credential endpoints must NEVER be proxied.
	for _, forbidden := range []string{"credentials", "export", "apply-oauth-credentials", "../users"} {
		_, err = ExecuteSub2APIAccountAction(ctx, server.URL, server.URL, adminKey, 7, forbidden, nil, "")
		require.ErrorContains(t, err, "unsupported pool account action")
	}
}

func TestPoolAlertsAndCooldownDeduplication(t *testing.T) {
	ClearPoolOpsStateForTest()
	ClearPoolCircuitBreakersForTest()

	type capturedAlert struct {
		subject string
		content string
	}
	var alerts []capturedAlert
	origDispatch := poolAlertDispatchFn
	poolAlertDispatchFn = func(subject string, content string) {
		alerts = append(alerts, capturedAlert{subject: subject, content: content})
	}
	t.Cleanup(func() {
		poolAlertDispatchFn = origDispatch
		ClearPoolOpsStateForTest()
		ClearPoolCircuitBreakersForTest()
	})

	ch := &model.Channel{
		Id:   42,
		Name: "sub2api-main",
		Type: constant.ChannelTypeSub2API,
	}
	ch.SetOtherSettings(kitdto.ChannelOtherSettings{Sub2APIGroupID: 2})
	target := PoolInstanceTarget{
		InstanceKey: "http://127.0.0.1:8080",
		Channels:    []*model.Channel{ch},
	}

	prev := &Sub2APIPoolSnapshot{
		InstanceKey:       "http://127.0.0.1:8080",
		Healthy:           true,
		HasGroupInventory: true,
		Groups: map[int64]Sub2APIGroupAvailability{
			2: {GroupID: 2, GroupName: "openai-pool", TotalAccounts: 2, AvailableCount: 2},
		},
		Accounts: []Sub2APIAccountStatusBrief{
			{ID: 3, Name: "acc-3", Status: "active"},
		},
	}
	curr := &Sub2APIPoolSnapshot{
		InstanceKey:       "http://127.0.0.1:8080",
		Healthy:           true,
		HasGroupInventory: true,
		Groups: map[int64]Sub2APIGroupAvailability{
			2: {GroupID: 2, GroupName: "openai-pool", TotalAccounts: 2, AvailableCount: 0},
		},
		Accounts: []Sub2APIAccountStatusBrief{
			{ID: 3, Name: "acc-3", Status: "error", ErrorMessage: "OAuth 401"},
		},
	}

	// 1. Account error + low available group accounts trigger 2 alerts.
	handlePoolSnapshotOpsHook(context.Background(), target, prev, curr)
	require.Len(t, alerts, 2)
	assert.Contains(t, alerts[0].subject, "entered error state")
	assert.Contains(t, alerts[1].subject, "available accounts low")

	// Repeating within cooldown window (even with nil prev) must be suppressed.
	handlePoolSnapshotOpsHook(context.Background(), target, nil, curr)
	assert.Len(t, alerts, 2)

	// 2. Passive circuit breaker opening triggers alert once within cooldown.
	dialErr := types.NewError(&net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED}, types.ErrorCodeDoRequestFailed)
	RecordPoolChannelFailureAt(ch.Id, ch.Name, dialErr, time.Now())
	require.Len(t, alerts, 3)
	assert.Contains(t, alerts[2].subject, "circuit breaker opened")

	// 3. Reconciliation unmatched requests trigger alert once within cooldown.
	handlePoolReconcileAlert(context.Background(), &PoolReconcileReport{
		WindowStart:         100,
		WindowEnd:           200,
		UnmatchedPoolUsages: []UnmatchedPoolUsageItem{{ID: 99, RequestID: "bypass-1"}},
	})
	require.Len(t, alerts, 4)
	assert.Contains(t, alerts[3].subject, "unmatched requests")

	handlePoolReconcileAlert(context.Background(), &PoolReconcileReport{
		WindowStart:         100,
		WindowEnd:           200,
		UnmatchedPoolUsages: []UnmatchedPoolUsageItem{{ID: 99, RequestID: "bypass-1"}},
	})
	assert.Len(t, alerts, 4)
}

func TestEnsureSub2APIBridgeUserBalances(t *testing.T) {
	ClearPoolOpsStateForTest()
	const adminKey = "bridge-admin-key"
	var currentBalance atomic.Int64
	currentBalance.Store(5_000_000) // Below BridgeMinBalance (100_000_000)
	var topUpCalls atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/usage":
			assert.Equal(t, "Bearer sk-bridge-openai", r.Header.Get("Authorization"))
			bal := currentBalance.Load()
			_, _ = w.Write([]byte(fmt.Sprintf(`{"balance":%d,"remaining":%d,"isValid":true}`, bal, bal)))
		case "/api/v1/admin/users":
			if r.Header.Get("x-api-key") != adminKey {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			bal := currentBalance.Load()
			_, _ = w.Write([]byte(fmt.Sprintf(`{"code":0,"data":{"pages":1,"items":[
				{"id":1,"role":"admin","balance":%d},
				{"id":2,"role":"user","balance":10}
			]}}`, bal)))
		case "/api/v1/admin/users/1/api-keys":
			_, _ = w.Write([]byte(`{"code":0,"data":{"items":[{"key":"sk-bridge-openai"}]}}`))
		case "/api/v1/admin/users/2/api-keys":
			_, _ = w.Write([]byte(`{"code":0,"data":{"items":[{"key":"sk-unrelated-user"}]}}`))
		case "/api/v1/admin/users/1/balance":
			var req struct {
				Balance   float64 `json:"balance"`
				Operation string  `json:"operation"`
			}
			require.NoError(t, json.NewDecoder(r.Body).Decode(&req))
			assert.Equal(t, "set", req.Operation)
			assert.InDelta(t, 1_000_000_000.0, req.Balance, 1.0)
			currentBalance.Store(int64(req.Balance))
			topUpCalls.Add(1)
			_, _ = w.Write([]byte(`{"code":0,"data":{"id":1}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	ch := &model.Channel{
		Id:      10,
		Name:    "sub2api-openai",
		Type:    constant.ChannelTypeSub2API,
		Key:     "sk-bridge-openai",
		BaseURL: common.GetPointer(server.URL),
	}
	target := PoolInstanceTarget{
		InstanceKey: Sub2APIInstanceKey(server.URL, server.URL),
		GatewayURL:  server.URL,
		AdminURL:    server.URL,
		AdminAPIKey: adminKey,
		Channels:    []*model.Channel{ch},
	}

	// First pass: balance is 5M (< 100M) -> tops up user #1 (and NOT unrelated user #2) to 1B!
	toppedUp, err := EnsureSub2APIBridgeUserBalances(context.Background(), target)
	require.NoError(t, err)
	assert.Equal(t, 1, toppedUp)
	assert.Equal(t, int32(1), topUpCalls.Load())
	assert.Equal(t, int64(1_000_000_000), currentBalance.Load())

	// Second pass: balance is now 1B (>= 100M) -> zero mutations!
	toppedUp, err = EnsureSub2APIBridgeUserBalances(context.Background(), target)
	require.NoError(t, err)
	assert.Equal(t, 0, toppedUp)
	assert.Equal(t, int32(1), topUpCalls.Load())

	_ = time.Now()
}

func TestEmptyWatchedGroupUnderOpsRealtimeAndPaginatedMultiKeyBridgeTopUp(t *testing.T) {
	ClearPoolOpsStateForTest()
	var alerts []string
	origDispatch := poolAlertDispatchFn
	poolAlertDispatchFn = func(subject string, _ string) {
		alerts = append(alerts, subject)
	}
	t.Cleanup(func() {
		poolAlertDispatchFn = origDispatch
		ClearPoolOpsStateForTest()
	})

	ch := &model.Channel{
		Id:   55,
		Name: "sub2api-empty-group",
		Type: constant.ChannelTypeSub2API,
		Key:  "sk-key-healthy\nsk-key-low-page2",
	}
	ch.SetOtherSettings(kitdto.ChannelOtherSettings{Sub2APIGroupID: 9})
	target := PoolInstanceTarget{
		InstanceKey: "http://127.0.0.1:8080",
		Channels:    []*model.Channel{ch},
	}

	// Sub2API ops_realtime omits groups with 0 accounts from Groups map:
	// explicitly mapped group #9 must still trigger a low-availability alert.
	prev := &Sub2APIPoolSnapshot{
		InstanceKey:       "http://127.0.0.1:8080",
		Healthy:           true,
		HasGroupInventory: true,
		Groups: map[int64]Sub2APIGroupAvailability{
			9: {GroupID: 9, GroupName: "group-9", TotalAccounts: 1, AvailableCount: 1},
		},
	}
	curr := &Sub2APIPoolSnapshot{
		InstanceKey:       "http://127.0.0.1:8080",
		Healthy:           true,
		HasGroupInventory: true,
		Source:            "ops_realtime",
		Groups:            map[int64]Sub2APIGroupAvailability{},
	}
	handlePoolSnapshotOpsHook(context.Background(), target, prev, curr)
	require.Len(t, alerts, 1)
	assert.Contains(t, alerts[0], "Group #9 available accounts low (0/0)")

	// Multi-key channel + page 2 user + page 2 API key top-up verification.
	const adminKey = "page2-admin-key"
	var toppedUpUser atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/usage":
			if r.Header.Get("Authorization") == "Bearer sk-key-healthy" {
				_, _ = w.Write([]byte(`{"balance":500000000,"remaining":500000000,"isValid":true}`))
				return
			}
			_, _ = w.Write([]byte(`{"balance":1000,"remaining":1000,"isValid":true}`))
		case "/api/v1/admin/users":
			if r.URL.Query().Get("page") == "1" {
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"id":10,"role":"user","balance":999999999}]}}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"id":202,"role":"admin","balance":1000}]}}`))
		case "/api/v1/admin/users/202/api-keys":
			if r.URL.Query().Get("page") == "1" {
				_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"key":"sk-other-key"}]}}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"pages":2,"items":[{"key":"sk-key-low-page2"}]}}`))
		case "/api/v1/admin/users/202/balance":
			toppedUpUser.Store(202)
			_, _ = w.Write([]byte(`{"code":0,"data":{"id":202}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	ch.BaseURL = common.GetPointer(server.URL)
	target.GatewayURL = server.URL
	target.AdminURL = server.URL
	target.AdminAPIKey = adminKey
	topped, err := EnsureSub2APIBridgeUserBalances(context.Background(), target)
	require.NoError(t, err)
	assert.Equal(t, 1, topped)
	assert.Equal(t, int64(202), toppedUpUser.Load())
}
