package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const (
	MaxPoolImportEntries   = 500
	MaxPoolImportTotalSize = 5 << 20 // 5 MiB
)

type PoolImportItem struct {
	Index     int    `json:"index"`
	Name      string `json:"name,omitempty"`
	Email     string `json:"email,omitempty"`
	Action    string `json:"action"`
	AccountID int64  `json:"account_id,omitempty"`
	Message   string `json:"message,omitempty"`
}

type PoolImportMessage struct {
	Index   int    `json:"index"`
	Name    string `json:"name,omitempty"`
	Message string `json:"message"`
}

type PoolImportOptions struct {
	GroupIDs       []int64
	UpdateExisting bool
	Concurrency    *int
	Priority       *int
	ProxyID        *int64
	LocalIssues    []PoolImportItem
	EntryIndices   []int
}

type PoolImportResult struct {
	InstanceKey string              `json:"instance_key"`
	GroupIDs    []int64             `json:"group_ids"`
	Total       int                 `json:"total"`
	Created     int                 `json:"created"`
	Updated     int                 `json:"updated"`
	Skipped     int                 `json:"skipped"`
	Failed      int                 `json:"failed"`
	Items       []PoolImportItem    `json:"items"`
	Warnings    []PoolImportMessage `json:"warnings,omitempty"`
	Errors      []PoolImportMessage `json:"errors,omitempty"`
}

// ParseCPAAuthEntries parses CPA auth JSON payloads (single JSON object, JSON
// array, or JSONL) into normalized Codex session import maps, returning valid
// entries and any locally skipped/failed items with 1-based original indices.
func ParseCPAAuthEntries(contents []string) (entries []map[string]any, skipped []PoolImportItem) {
	entries, _, skipped = parseCPAAuthEntriesIndexed(contents)
	return entries, skipped
}

func parseCPAAuthEntriesIndexed(contents []string) ([]map[string]any, []int, []PoolImportItem) {
	entries := make([]map[string]any, 0)
	entryIndices := make([]int, 0)
	issues := make([]PoolImportItem, 0)
	nextIndex := 1

	appendValue := func(val any) {
		normalized, issue := normalizeCPAAuthValue(val, nextIndex)
		if issue != nil {
			issues = append(issues, *issue)
		} else {
			entries = append(entries, normalized)
			entryIndices = append(entryIndices, nextIndex)
		}
		nextIndex++
	}

	for _, raw := range contents {
		s := trimUTF8BOMAndSpace(raw)
		if s == "" {
			continue
		}
		values, err := decodeCPAAuthStream(s)
		if err == nil {
			for _, val := range values {
				appendValue(val)
			}
			continue
		}

		if strings.Contains(s, "\n") {
			for _, line := range strings.Split(s, "\n") {
				trimmedLine := trimUTF8BOMAndSpace(line)
				if trimmedLine == "" {
					continue
				}
				lineValues, lineErr := decodeCPAAuthStream(trimmedLine)
				if lineErr != nil {
					issues = append(issues, PoolImportItem{
						Index:   nextIndex,
						Action:  "failed",
						Message: "invalid JSON entry",
					})
					nextIndex++
					continue
				}
				for _, val := range lineValues {
					appendValue(val)
				}
			}
			continue
		}

		issues = append(issues, PoolImportItem{
			Index:   nextIndex,
			Action:  "failed",
			Message: "invalid JSON entry",
		})
		nextIndex++
	}

	return entries, entryIndices, issues
}

func trimUTF8BOMAndSpace(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "\uFEFF")
	return strings.TrimSpace(s)
}

func decodeCPAAuthStream(content string) ([]any, error) {
	decoder := json.NewDecoder(strings.NewReader(content))
	decoder.UseNumber()
	values := make([]any, 0, 1)
	for {
		var val any
		err := decoder.Decode(&val)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		if arr, ok := val.([]any); ok {
			values = append(values, arr...)
			continue
		}
		values = append(values, val)
	}
	return values, nil
}

func normalizeCPAAuthValue(val any, index int) (map[string]any, *PoolImportItem) {
	obj, ok := val.(map[string]any)
	if !ok || obj == nil {
		return nil, &PoolImportItem{
			Index:   index,
			Action:  "failed",
			Message: "entry must be a JSON object",
		}
	}

	tokensMap, _ := obj["tokens"].(map[string]any)
	email := extractCPAString(obj, tokensMap, "email")
	accountID := extractCPAString(obj, tokensMap, "account_id")
	displayName := email
	if displayName == "" {
		displayName = accountID
	}

	entryType := extractCPAString(obj, nil, "type")
	if entryType != "" && !strings.EqualFold(entryType, "codex") {
		return nil, &PoolImportItem{
			Index:   index,
			Name:    displayName,
			Email:   email,
			Action:  "skipped",
			Message: fmt.Sprintf("skipped unsupported type %q (only codex is supported)", entryType),
		}
	}

	idToken := extractCPAString(obj, tokensMap, "id_token")
	accessToken := extractCPAString(obj, tokensMap, "access_token")
	refreshToken := extractCPAString(obj, tokensMap, "refresh_token")
	expiresAt := firstNonEmptyCPAString(
		extractCPAString(obj, tokensMap, "expires_at"),
		extractCPAString(obj, tokensMap, "expiresAt"),
		extractCPAString(obj, tokensMap, "expired"),
	)

	if accessToken == "" && refreshToken == "" {
		return nil, &PoolImportItem{
			Index:   index,
			Name:    displayName,
			Email:   email,
			Action:  "failed",
			Message: "missing access_token and refresh_token",
		}
	}

	normalized := make(map[string]any, 6)
	if idToken != "" {
		normalized["id_token"] = idToken
	}
	if accessToken != "" {
		normalized["access_token"] = accessToken
	}
	if refreshToken != "" {
		normalized["refresh_token"] = refreshToken
	}
	if accountID != "" {
		normalized["account_id"] = accountID
	}
	if email != "" {
		normalized["email"] = email
	}
	if expiresAt != "" {
		normalized["expires_at"] = expiresAt
	}
	return normalized, nil
}

func extractCPAString(obj map[string]any, tokensMap map[string]any, key string) string {
	if obj != nil {
		if v := cpaValueToTrimmedString(obj[key]); v != "" {
			return v
		}
	}
	if tokensMap != nil {
		if v := cpaValueToTrimmedString(tokensMap[key]); v != "" {
			return v
		}
	}
	return ""
}

func cpaValueToTrimmedString(val any) string {
	switch v := val.(type) {
	case string:
		return strings.TrimSpace(v)
	case json.Number:
		return strings.TrimSpace(v.String())
	case float64:
		return strings.TrimSpace(strconv.FormatFloat(v, 'f', -1, 64))
	case int64:
		return strconv.FormatInt(v, 10)
	case int:
		return strconv.Itoa(v)
	default:
		return ""
	}
}

func firstNonEmptyCPAString(candidates ...string) string {
	for _, c := range candidates {
		if c != "" {
			return c
		}
	}
	return ""
}

// ImportSub2APICodexAccounts imports normalized CPA Codex OAuth accounts into
// Sub2API via POST /api/v1/admin/accounts/import/codex-session. It is strictly
// write-only and never reads or echoes credentials back.
func ImportSub2APICodexAccounts(ctx context.Context, target PoolInstanceTarget, entries []map[string]any, opts PoolImportOptions) (*PoolImportResult, error) {
	target.AdminURL = NormalizeSub2APIURL(target.AdminURL)
	target.AdminAPIKey = strings.TrimSpace(target.AdminAPIKey)
	if target.AdminURL == "" || target.AdminAPIKey == "" {
		return nil, errors.New("Sub2API admin URL or admin API key is not configured")
	}

	instanceKey := strings.TrimSpace(target.InstanceKey)
	if instanceKey == "" {
		instanceKey = Sub2APIInstanceKey(target.AdminURL, target.GatewayURL)
	}

	if len(entries) == 0 && len(opts.LocalIssues) == 0 {
		return nil, errors.New("no accounts to import")
	}

	candidateGroupIDs := collectCandidateGroupIDs(opts.GroupIDs, target.Channels)

	// Empty entries with local issues: do NOT call Sub2API (Sub2API returns 400 on empty contents).
	if len(entries) == 0 {
		return buildPoolImportResult(instanceKey, candidateGroupIDs, nil, nil, nil, nil, opts.LocalIssues, nil, nil, nil, nil), nil
	}

	secrets := collectImportSecrets(entries)
	entryIndices := resolveEntryOriginalIndices(entries, opts)

	var pool *Sub2APIPool
	needPool := (len(opts.GroupIDs) == 0 && len(candidateGroupIDs) > 1) || !opts.UpdateExisting || opts.ProxyID == nil
	if needPool {
		// Best-effort pool inspection; ignore errors so simple mocks without
		// /groups/all or /accounts still work cleanly.
		pool, _ = FetchSub2APIPool(ctx, target.AdminURL, target.AdminAPIKey)
	}

	groupIDs := resolveImportGroupIDs(opts.GroupIDs, candidateGroupIDs, pool)

	var existingNames map[string]struct{}
	if !opts.UpdateExisting && pool != nil {
		existingNames = buildExistingOpenAIOAuthNames(pool)
	}

	forwardEntries := make([]map[string]any, 0, len(entries))
	forwardOrigIndices := make([]int, 0, len(entries))
	forwardEmails := make([]string, 0, len(entries))
	localSkipped := make([]PoolImportItem, 0)

	for i, entry := range entries {
		origIdx := entryIndices[i]
		email := extractEntryEmail(entry)
		if !opts.UpdateExisting && len(existingNames) > 0 {
			if matchesExistingAccountName(entry, existingNames) {
				displayName := email
				if displayName == "" {
					displayName = cpaValueToTrimmedString(entry["account_id"])
				}
				localSkipped = append(localSkipped, PoolImportItem{
					Index:   origIdx,
					Name:    displayName,
					Email:   email,
					Action:  "skipped",
					Message: "account already exists",
				})
				continue
			}
		}
		forwardEntries = append(forwardEntries, entry)
		forwardOrigIndices = append(forwardOrigIndices, origIdx)
		forwardEmails = append(forwardEmails, email)
	}

	if len(forwardEntries) == 0 {
		return buildPoolImportResult(instanceKey, groupIDs, nil, nil, nil, nil, opts.LocalIssues, localSkipped, secrets, nil, nil), nil
	}

	proxyID := opts.ProxyID
	if proxyID == nil {
		proxyID = resolveInheritedProxyID(pool, groupIDs)
	}

	contents := make([]string, 0, len(forwardEntries))
	for _, entry := range forwardEntries {
		encoded, err := common.Marshal(entry)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal import entry: %w", err)
		}
		contents = append(contents, string(encoded))
	}

	payload := map[string]any{
		"contents":        contents,
		"group_ids":       groupIDs,
		"update_existing": opts.UpdateExisting,
	}
	if opts.Concurrency != nil {
		payload["concurrency"] = *opts.Concurrency
	}
	if opts.Priority != nil {
		payload["priority"] = *opts.Priority
	}
	if proxyID != nil && *proxyID > 0 {
		payload["proxy_id"] = *proxyID
	}

	var upstreamResp struct {
		Total    int                 `json:"total"`
		Created  int                 `json:"created"`
		Updated  int                 `json:"updated"`
		Skipped  int                 `json:"skipped"`
		Failed   int                 `json:"failed"`
		Items    []PoolImportItem    `json:"items"`
		Warnings []PoolImportMessage `json:"warnings"`
		Errors   []PoolImportMessage `json:"errors"`
	}

	endpoint := target.AdminURL + "/api/v1/admin/accounts/import/codex-session"
	if err := postSub2APIAdmin(ctx, endpoint, target.AdminAPIKey, payload, &upstreamResp); err != nil {
		return nil, errors.New(scrubImportSecrets(err.Error(), secrets))
	}

	result := buildPoolImportResult(
		instanceKey,
		groupIDs,
		&upstreamCounts{
			Total:   upstreamResp.Total,
			Created: upstreamResp.Created,
			Updated: upstreamResp.Updated,
			Skipped: upstreamResp.Skipped,
			Failed:  upstreamResp.Failed,
		},
		upstreamResp.Items,
		upstreamResp.Warnings,
		upstreamResp.Errors,
		opts.LocalIssues,
		localSkipped,
		secrets,
		forwardOrigIndices,
		forwardEmails,
	)

	if result.Created > 0 || result.Updated > 0 {
		if len(target.Channels) > 0 && target.Channels[0] != nil {
			RefreshPoolSnapshotReactive(target.Channels[0])
		} else if operation_setting.GetPoolSetting().SnapshotEnabled {
			snapCtx, cancel := context.WithTimeout(context.Background(), poolReactiveRefreshTimeout)
			defer cancel()
			ttl := time.Duration(operation_setting.GetPoolSetting().SnapshotTTLSeconds) * time.Second
			snap := CollectSub2APIPoolSnapshot(snapCtx, target.GatewayURL, target.AdminURL, target.AdminAPIKey, ttl)
			SaveSub2APIPoolSnapshot(snap)
		}
	}

	return result, nil
}

type upstreamCounts struct {
	Total   int
	Created int
	Updated int
	Skipped int
	Failed  int
}

func buildPoolImportResult(
	instanceKey string,
	groupIDs []int64,
	counts *upstreamCounts,
	upstreamItems []PoolImportItem,
	upstreamWarnings []PoolImportMessage,
	upstreamErrors []PoolImportMessage,
	localIssues []PoolImportItem,
	localSkipped []PoolImportItem,
	secrets []string,
	forwardOrigIndices []int,
	forwardEmails []string,
) *PoolImportResult {
	if groupIDs == nil {
		groupIDs = make([]int64, 0)
	}

	result := &PoolImportResult{
		InstanceKey: instanceKey,
		GroupIDs:    groupIDs,
		Items:       make([]PoolImportItem, 0, len(localIssues)+len(localSkipped)+len(upstreamItems)),
	}

	if counts != nil {
		result.Created += counts.Created
		result.Updated += counts.Updated
		result.Skipped += counts.Skipped
		result.Failed += counts.Failed
	}

	for _, issue := range localIssues {
		issue.Name = scrubImportSecrets(issue.Name, secrets)
		issue.Message = scrubImportSecrets(issue.Message, secrets)
		result.Items = append(result.Items, issue)
		switch issue.Action {
		case "failed":
			result.Failed++
			if issue.Message != "" {
				result.Errors = append(result.Errors, PoolImportMessage{
					Index:   issue.Index,
					Name:    issue.Name,
					Message: issue.Message,
				})
			}
		case "skipped":
			result.Skipped++
		}
	}

	for _, sk := range localSkipped {
		sk.Name = scrubImportSecrets(sk.Name, secrets)
		sk.Message = scrubImportSecrets(sk.Message, secrets)
		result.Items = append(result.Items, sk)
		result.Skipped++
	}

	for _, item := range upstreamItems {
		subIdx := item.Index
		if subIdx >= 1 && subIdx <= len(forwardOrigIndices) {
			item.Index = forwardOrigIndices[subIdx-1]
			if item.Email == "" && subIdx-1 < len(forwardEmails) {
				item.Email = forwardEmails[subIdx-1]
			}
		}
		item.Name = scrubImportSecrets(item.Name, secrets)
		item.Message = scrubImportSecrets(item.Message, secrets)
		result.Items = append(result.Items, item)
	}

	for _, w := range upstreamWarnings {
		if w.Index >= 1 && w.Index <= len(forwardOrigIndices) {
			w.Index = forwardOrigIndices[w.Index-1]
		}
		w.Name = scrubImportSecrets(w.Name, secrets)
		w.Message = scrubImportSecrets(w.Message, secrets)
		result.Warnings = append(result.Warnings, w)
	}

	for _, e := range upstreamErrors {
		if e.Index >= 1 && e.Index <= len(forwardOrigIndices) {
			e.Index = forwardOrigIndices[e.Index-1]
		}
		e.Name = scrubImportSecrets(e.Name, secrets)
		e.Message = scrubImportSecrets(e.Message, secrets)
		result.Errors = append(result.Errors, e)
	}

	sort.SliceStable(result.Items, func(i, j int) bool {
		return result.Items[i].Index < result.Items[j].Index
	})
	sort.SliceStable(result.Warnings, func(i, j int) bool {
		return result.Warnings[i].Index < result.Warnings[j].Index
	})
	sort.SliceStable(result.Errors, func(i, j int) bool {
		return result.Errors[i].Index < result.Errors[j].Index
	})

	result.Total = len(localIssues) + len(localSkipped) + len(forwardOrigIndices)
	if result.Total == 0 && counts != nil {
		result.Total = counts.Total
	}
	return result
}

func collectCandidateGroupIDs(explicit []int64, channels []*model.Channel) []int64 {
	seen := make(map[int64]struct{})
	out := make([]int64, 0)
	addID := func(gid int64) {
		if gid <= 0 {
			return
		}
		if _, ok := seen[gid]; !ok {
			seen[gid] = struct{}{}
			out = append(out, gid)
		}
	}
	if len(explicit) > 0 {
		for _, gid := range explicit {
			addID(gid)
		}
		return out
	}
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		addID(ch.GetOtherSettings().Sub2APIGroupID)
	}
	return out
}

func resolveImportGroupIDs(explicit []int64, candidateGroupIDs []int64, pool *Sub2APIPool) []int64 {
	if len(explicit) > 0 {
		return collectCandidateGroupIDs(explicit, nil)
	}
	if len(candidateGroupIDs) <= 1 || pool == nil {
		if candidateGroupIDs == nil {
			return make([]int64, 0)
		}
		return candidateGroupIDs
	}

	groupByID := make(map[int64]Sub2APIPoolGroup, len(pool.Groups))
	for _, g := range pool.Groups {
		if g.ID > 0 {
			groupByID[g.ID] = g
		}
	}

	openAIGroups := make([]int64, 0, len(candidateGroupIDs))
	for _, gid := range candidateGroupIDs {
		if g, ok := groupByID[gid]; ok && strings.EqualFold(g.Platform, "openai") {
			openAIGroups = append(openAIGroups, gid)
		}
	}
	filtered := openAIGroups
	if len(filtered) == 0 {
		filtered = candidateGroupIDs
	}
	if len(filtered) > 1 {
		hasAPIKey := make(map[int64]bool)
		for _, acc := range pool.Accounts {
			if !strings.EqualFold(acc.Type, "apikey") {
				continue
			}
			for _, gid := range acc.GroupIDs {
				hasAPIKey[gid] = true
			}
		}
		for _, gid := range filtered {
			if !hasAPIKey[gid] {
				return []int64{gid}
			}
		}
	}
	return filtered
}

func buildExistingOpenAIOAuthNames(pool *Sub2APIPool) map[string]struct{} {
	names := make(map[string]struct{})
	if pool == nil {
		return names
	}
	for _, acc := range pool.Accounts {
		if !strings.EqualFold(acc.Platform, "openai") || !strings.EqualFold(acc.Type, "oauth") {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(acc.Name))
		if name != "" {
			names[name] = struct{}{}
		}
	}
	return names
}

func matchesExistingAccountName(entry map[string]any, existingNames map[string]struct{}) bool {
	if len(existingNames) == 0 {
		return false
	}
	candidates := []string{
		cpaValueToTrimmedString(entry["email"]),
		extractJWTEmailClaim(cpaValueToTrimmedString(entry["id_token"])),
		extractJWTEmailClaim(cpaValueToTrimmedString(entry["access_token"])),
		cpaValueToTrimmedString(entry["account_id"]),
	}
	for _, c := range candidates {
		lower := strings.ToLower(strings.TrimSpace(c))
		if lower != "" {
			if _, ok := existingNames[lower]; ok {
				return true
			}
		}
	}
	return false
}

func extractEntryEmail(entry map[string]any) string {
	if email := cpaValueToTrimmedString(entry["email"]); email != "" {
		return email
	}
	if idTok := cpaValueToTrimmedString(entry["id_token"]); idTok != "" {
		if email := extractJWTEmailClaim(idTok); email != "" {
			return email
		}
	}
	if accessTok := cpaValueToTrimmedString(entry["access_token"]); accessTok != "" {
		if email := extractJWTEmailClaim(accessTok); email != "" {
			return email
		}
	}
	return ""
}

func extractJWTEmailClaim(token string) string {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return ""
	}
	payload, err := decodeJWTSegment(parts[1])
	if err != nil {
		return ""
	}
	var claims struct {
		Email string `json:"email"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		return ""
	}
	return strings.TrimSpace(claims.Email)
}

func decodeJWTSegment(segment string) ([]byte, error) {
	if decoded, err := base64.RawURLEncoding.DecodeString(segment); err == nil {
		return decoded, nil
	}
	if decoded, err := base64.RawStdEncoding.DecodeString(segment); err == nil {
		return decoded, nil
	}
	padded := segment
	if rem := len(padded) % 4; rem > 0 {
		padded += strings.Repeat("=", 4-rem)
	}
	if decoded, err := base64.URLEncoding.DecodeString(padded); err == nil {
		return decoded, nil
	}
	return base64.StdEncoding.DecodeString(padded)
}

func resolveInheritedProxyID(pool *Sub2APIPool, groupIDs []int64) *int64 {
	if pool == nil || len(pool.Accounts) == 0 {
		return nil
	}
	findUniformProxy := func(accounts []Sub2APIPoolAccount) *int64 {
		var candidate int64
		for _, acc := range accounts {
			if !strings.EqualFold(acc.Platform, "openai") || !strings.EqualFold(acc.Type, "oauth") {
				continue
			}
			if acc.ProxyID == nil || *acc.ProxyID <= 0 {
				continue
			}
			if candidate == 0 {
				candidate = *acc.ProxyID
			} else if candidate != *acc.ProxyID {
				return nil
			}
		}
		if candidate > 0 {
			return &candidate
		}
		return nil
	}

	if len(groupIDs) > 0 {
		groupSet := make(map[int64]struct{}, len(groupIDs))
		for _, gid := range groupIDs {
			if gid > 0 {
				groupSet[gid] = struct{}{}
			}
		}
		var inGroup []Sub2APIPoolAccount
		for _, acc := range pool.Accounts {
			if !strings.EqualFold(acc.Platform, "openai") || !strings.EqualFold(acc.Type, "oauth") {
				continue
			}
			for _, gid := range acc.GroupIDs {
				if _, ok := groupSet[gid]; ok {
					inGroup = append(inGroup, acc)
					break
				}
			}
		}
		if len(inGroup) > 0 {
			return findUniformProxy(inGroup)
		}
	}
	return findUniformProxy(pool.Accounts)
}

func resolveEntryOriginalIndices(entries []map[string]any, opts PoolImportOptions) []int {
	if len(opts.EntryIndices) == len(entries) && len(entries) > 0 {
		out := make([]int, len(opts.EntryIndices))
		copy(out, opts.EntryIndices)
		return out
	}
	taken := make(map[int]struct{}, len(opts.LocalIssues))
	for _, issue := range opts.LocalIssues {
		if issue.Index > 0 {
			taken[issue.Index] = struct{}{}
		}
	}
	out := make([]int, len(entries))
	slot := 1
	for i := range entries {
		for {
			if _, used := taken[slot]; !used {
				break
			}
			slot++
		}
		out[i] = slot
		slot++
	}
	return out
}

func collectImportSecrets(entries []map[string]any) []string {
	seen := make(map[string]struct{})
	secrets := make([]string, 0, len(entries)*3)
	for _, entry := range entries {
		for _, key := range []string{"access_token", "refresh_token", "id_token"} {
			val := cpaValueToTrimmedString(entry[key])
			if len(val) > 6 {
				if _, ok := seen[val]; !ok {
					seen[val] = struct{}{}
					secrets = append(secrets, val)
				}
			}
		}
	}
	sort.Slice(secrets, func(i, j int) bool {
		return len(secrets[i]) > len(secrets[j])
	})
	return secrets
}

func scrubImportSecrets(msg string, secrets []string) string {
	if msg == "" || len(secrets) == 0 {
		return msg
	}
	for _, sec := range secrets {
		if len(sec) > 6 && strings.Contains(msg, sec) {
			msg = strings.ReplaceAll(msg, sec, "[REDACTED]")
		}
	}
	return msg
}
