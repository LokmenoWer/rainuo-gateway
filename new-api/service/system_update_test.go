package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSystemReleases_CacheAndForceRefresh(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		assert.Equal(t, "application/vnd.github+json", r.Header.Get("Accept"))
		assert.Equal(t, "new-api", r.Header.Get("User-Agent"))
		w.Header().Set("Content-Type", "application/json")
		if n == 1 {
			_, _ = w.Write([]byte(`[{"tag_name":"v1.0.0-rc.50","name":"RC 50","body":"notes","published_at":"2026-11-13T00:00:00Z","prerelease":true,"draft":false}]`))
			return
		}
		_, _ = w.Write([]byte(`[{"tag_name":"v1.0.0-rc.51","name":"RC 51","prerelease":true,"draft":false}]`))
	}))
	defer server.Close()

	now := time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC)
	cache := newSystemReleaseCache(server.Client(), server.URL, func() time.Time { return now })

	first, err := cache.get(context.Background(), false)
	require.NoError(t, err)
	require.Len(t, first, 1)
	assert.Equal(t, "v1.0.0-rc.50", first[0].TagName)
	assert.Equal(t, int32(1), calls.Load())

	// Within 15m TTL: returns cached without hitting upstream.
	now = now.Add(5 * time.Minute)
	second, err := cache.get(context.Background(), false)
	require.NoError(t, err)
	require.Len(t, second, 1)
	assert.Equal(t, "v1.0.0-rc.50", second[0].TagName)
	assert.Equal(t, int32(1), calls.Load())

	// After 15s cooldown: forceRefresh=true bypasses 15m cache.
	now = now.Add(5 * time.Second) // 5m5s after first fetch
	third, err := cache.get(context.Background(), true)
	require.NoError(t, err)
	require.Len(t, third, 1)
	assert.Equal(t, "v1.0.0-rc.51", third[0].TagName)
	assert.Equal(t, int32(2), calls.Load())

	// Within 15s anti-hammer cooldown: forceRefresh=true returns cached.
	now = now.Add(10 * time.Second)
	fourth, err := cache.get(context.Background(), true)
	require.NoError(t, err)
	require.Len(t, fourth, 1)
	assert.Equal(t, "v1.0.0-rc.51", fourth[0].TagName)
	assert.Equal(t, int32(2), calls.Load())

	// After 15s cooldown elapses: forceRefresh=true fetches again.
	now = now.Add(6 * time.Second)
	fifth, err := cache.get(context.Background(), true)
	require.NoError(t, err)
	require.Len(t, fifth, 1)
	assert.Equal(t, int32(3), calls.Load())

	// After 15m TTL expires: normal request fetches again.
	now = now.Add(15 * time.Minute)
	sixth, err := cache.get(context.Background(), false)
	require.NoError(t, err)
	require.Len(t, sixth, 1)
	assert.Equal(t, int32(4), calls.Load())
}

func TestSystemReleases_ErrorMapping(t *testing.T) {
	t.Run("rate-limit on 403 and 429", func(t *testing.T) {
		for _, status := range []int{http.StatusForbidden, http.StatusTooManyRequests} {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(status)
			}))
			cache := newSystemReleaseCache(server.Client(), server.URL, nil)
			_, err := cache.get(context.Background(), false)
			server.Close()

			require.Error(t, err)
			var updateErr *SystemUpdateError
			require.ErrorAs(t, err, &updateErr)
			assert.Equal(t, SystemUpdateErrorRateLimit, updateErr.Code)
		}
	})

	t.Run("timeout on client timeout", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-time.After(200 * time.Millisecond):
			case <-r.Context().Done():
			}
			w.WriteHeader(http.StatusOK)
		}))
		defer server.Close()

		client := &http.Client{Timeout: 30 * time.Millisecond}
		cache := newSystemReleaseCache(client, server.URL, nil)
		_, err := cache.get(context.Background(), false)

		require.Error(t, err)
		var updateErr *SystemUpdateError
		require.ErrorAs(t, err, &updateErr)
		assert.Equal(t, SystemUpdateErrorTimeout, updateErr.Code)
	})

	t.Run("timeout preserves caller deadline exceeded", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-time.After(200 * time.Millisecond):
			case <-r.Context().Done():
			}
		}))
		defer server.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
		defer cancel()

		cache := newSystemReleaseCache(&http.Client{Timeout: 8 * time.Second}, server.URL, nil)
		_, err := cache.get(ctx, false)

		require.Error(t, err)
		var updateErr *SystemUpdateError
		require.ErrorAs(t, err, &updateErr)
		assert.Equal(t, SystemUpdateErrorTimeout, updateErr.Code)
		assert.True(t, errors.Is(err, context.DeadlineExceeded))
	})

	t.Run("network on 500", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer server.Close()

		cache := newSystemReleaseCache(server.Client(), server.URL, nil)
		_, err := cache.get(context.Background(), false)

		require.Error(t, err)
		var updateErr *SystemUpdateError
		require.ErrorAs(t, err, &updateErr)
		assert.Equal(t, SystemUpdateErrorNetwork, updateErr.Code)
	})

	t.Run("malformed payloads map to payload", func(t *testing.T) {
		cases := []struct {
			name string
			body string
		}{
			{name: "not json", body: "not json"},
			{name: "object instead of array", body: "{}"},
			{name: "tag_name wrong type", body: `[{"tag_name": 42}]`},
			{name: "empty tag_name items", body: `[{}]`},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					_, _ = w.Write([]byte(tc.body))
				}))
				cache := newSystemReleaseCache(server.Client(), server.URL, nil)
				_, err := cache.get(context.Background(), false)
				server.Close()

				require.Error(t, err)
				var updateErr *SystemUpdateError
				require.ErrorAs(t, err, &updateErr)
				assert.Equal(t, SystemUpdateErrorPayload, updateErr.Code)
			})
		}
	})

	t.Run("empty array is valid", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`[]`))
		}))
		defer server.Close()

		cache := newSystemReleaseCache(server.Client(), server.URL, nil)
		items, err := cache.get(context.Background(), false)
		require.NoError(t, err)
		require.NotNil(t, items)
		assert.Empty(t, items)
	})
}

func TestSystemReleases_GitHubTokenHeader(t *testing.T) {
	var authHeader string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"tag_name":"v1.0.0-rc.50","prerelease":true,"draft":false}]`))
	}))
	defer server.Close()

	t.Setenv("GITHUB_TOKEN", "  ghp_test_token_123  ")
	cache := newSystemReleaseCache(server.Client(), server.URL, nil)
	items, err := cache.get(context.Background(), false)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, "Bearer ghp_test_token_123", authHeader)
}
