package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
)

const (
	SystemReleasesUpstreamURL = "https://api.github.com/repos/QuantumNous/new-api/releases?per_page=100"

	SystemUpdateErrorNetwork   = "network"
	SystemUpdateErrorRateLimit = "rate-limit"
	SystemUpdateErrorTimeout   = "timeout"
	SystemUpdateErrorPayload   = "payload"

	systemReleasesCacheTTL        = 15 * time.Minute
	systemReleasesRefreshCooldown = 15 * time.Second
	systemReleasesHTTPTimeout     = 8 * time.Second
	systemReleasesMaxBodyBytes    = 4 << 20
)

// SystemUpdateError classifies upstream release lookup failures for admin API callers.
type SystemUpdateError struct {
	Code string
	Err  error
}

func (e *SystemUpdateError) Error() string {
	if e == nil {
		return ""
	}
	if e.Err != nil {
		return e.Err.Error()
	}
	return e.Code
}

func (e *SystemUpdateError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

// SystemReleaseItem is the subset of GitHub release fields exposed to the admin update checker.
type SystemReleaseItem struct {
	TagName     string  `json:"tag_name"`
	Name        *string `json:"name,omitempty"`
	Body        *string `json:"body,omitempty"`
	PublishedAt *string `json:"published_at,omitempty"`
	Prerelease  bool    `json:"prerelease"`
	Draft       bool    `json:"draft"`
}

type systemReleaseCache struct {
	mu         sync.Mutex
	fetchMu    sync.Mutex
	client     *http.Client
	releaseURL string
	now        func() time.Time

	releases  []SystemReleaseItem
	fetchedAt time.Time
	hasCache  bool
}

var defaultSystemReleaseCache = newSystemReleaseCache(
	&http.Client{Timeout: systemReleasesHTTPTimeout},
	SystemReleasesUpstreamURL,
	time.Now,
)

func newSystemReleaseCache(client *http.Client, releaseURL string, now func() time.Time) *systemReleaseCache {
	if client == nil {
		client = &http.Client{Timeout: systemReleasesHTTPTimeout}
	}
	if strings.TrimSpace(releaseURL) == "" {
		releaseURL = SystemReleasesUpstreamURL
	}
	if now == nil {
		now = time.Now
	}
	return &systemReleaseCache{
		client:     client,
		releaseURL: releaseURL,
		now:        now,
	}
}

// GetSystemReleases returns cached upstream GitHub releases or fetches fresh ones when needed.
func GetSystemReleases(ctx context.Context, forceRefresh bool) ([]SystemReleaseItem, error) {
	return defaultSystemReleaseCache.get(ctx, forceRefresh)
}

func (c *systemReleaseCache) get(ctx context.Context, forceRefresh bool) ([]SystemReleaseItem, error) {
	if cached, ok := c.cachedIfFresh(forceRefresh); ok {
		return cached, nil
	}

	c.fetchMu.Lock()
	defer c.fetchMu.Unlock()

	if cached, ok := c.cachedIfFresh(forceRefresh); ok {
		return cached, nil
	}

	items, err := c.fetchUpstream(ctx)
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	c.releases = cloneSystemReleases(items)
	c.fetchedAt = c.now()
	c.hasCache = true
	c.mu.Unlock()

	return cloneSystemReleases(items), nil
}

func (c *systemReleaseCache) cachedIfFresh(forceRefresh bool) ([]SystemReleaseItem, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if !c.hasCache {
		return nil, false
	}

	age := c.now().Sub(c.fetchedAt)
	if age < 0 {
		return nil, false
	}
	if forceRefresh {
		if age < systemReleasesRefreshCooldown {
			return cloneSystemReleases(c.releases), true
		}
		return nil, false
	}
	if age < systemReleasesCacheTTL {
		return cloneSystemReleases(c.releases), true
	}
	return nil, false
}

func (c *systemReleaseCache) fetchUpstream(ctx context.Context) ([]SystemReleaseItem, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.releaseURL, nil)
	if err != nil {
		return nil, &SystemUpdateError{Code: SystemUpdateErrorNetwork, Err: err}
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "new-api")
	if token := strings.TrimSpace(os.Getenv("GITHUB_TOKEN")); token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, classifySystemUpdateRequestErr(ctx, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return nil, &SystemUpdateError{
			Code: SystemUpdateErrorRateLimit,
			Err:  fmt.Errorf("upstream releases rate-limited with status %d", resp.StatusCode),
		}
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, &SystemUpdateError{
			Code: SystemUpdateErrorNetwork,
			Err:  fmt.Errorf("upstream releases returned status %d", resp.StatusCode),
		}
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, systemReleasesMaxBodyBytes+1))
	if err != nil {
		return nil, classifySystemUpdateRequestErr(ctx, err)
	}
	if len(body) > systemReleasesMaxBodyBytes {
		return nil, &SystemUpdateError{
			Code: SystemUpdateErrorPayload,
			Err:  fmt.Errorf("upstream releases payload exceeds %d bytes", systemReleasesMaxBodyBytes),
		}
	}

	return parseSystemReleasesPayload(body)
}

func classifySystemUpdateRequestErr(ctx context.Context, err error) error {
	if ctxErr := ctx.Err(); ctxErr != nil {
		if !errors.Is(err, ctxErr) {
			err = ctxErr
		}
		if errors.Is(ctxErr, context.DeadlineExceeded) {
			return &SystemUpdateError{Code: SystemUpdateErrorTimeout, Err: err}
		}
		return &SystemUpdateError{Code: SystemUpdateErrorNetwork, Err: err}
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return &SystemUpdateError{Code: SystemUpdateErrorTimeout, Err: err}
	}
	return &SystemUpdateError{Code: SystemUpdateErrorNetwork, Err: err}
}

func parseSystemReleasesPayload(body []byte) ([]SystemReleaseItem, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return nil, &SystemUpdateError{
			Code: SystemUpdateErrorPayload,
			Err:  errors.New("upstream releases payload must be a JSON array"),
		}
	}

	var raw []map[string]any
	if err := common.Unmarshal(trimmed, &raw); err != nil {
		return nil, &SystemUpdateError{Code: SystemUpdateErrorPayload, Err: err}
	}

	var items []SystemReleaseItem
	if err := common.Unmarshal(trimmed, &items); err != nil {
		return nil, &SystemUpdateError{Code: SystemUpdateErrorPayload, Err: err}
	}
	if len(items) == 0 {
		return []SystemReleaseItem{}, nil
	}

	for i := range items {
		if strings.TrimSpace(items[i].TagName) != "" {
			return items, nil
		}
	}
	return nil, &SystemUpdateError{
		Code: SystemUpdateErrorPayload,
		Err:  errors.New("upstream releases payload missing valid tag_name"),
	}
}

func cloneSystemReleases(items []SystemReleaseItem) []SystemReleaseItem {
	if len(items) == 0 {
		return []SystemReleaseItem{}
	}
	return slices.Clone(items)
}
