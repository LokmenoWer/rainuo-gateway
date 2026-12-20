package service

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
)

const (
	affiliateWebhookTimeout      = 10 * time.Second
	affiliateWebhookMaxURLLen    = 512
	affiliateWebhookMaxSecretLen = 128
)

// EnterpriseWebhookConfigDTO is returned by GET/PUT /api/affiliate/enterprise/webhook.
// Raw secrets are never returned on GET; NewSecret is populated ONCE on creation/rotation.
type EnterpriseWebhookConfigDTO struct {
	Enabled          bool     `json:"enabled"`
	WebhookEnabled   bool     `json:"webhook_enabled"`
	WebhookURL       string   `json:"webhook_url"`
	SecretConfigured bool     `json:"secret_configured"`
	NewSecret        string   `json:"new_secret,omitempty"`
	Events           []string `json:"events"`
	LastStatus       int      `json:"last_status"`
	LastError        string   `json:"last_error"`
	LastSentAt       int64    `json:"last_sent_at"`
}

// UpdateEnterpriseWebhookRequest is the payload for PUT /api/affiliate/enterprise/webhook.
type UpdateEnterpriseWebhookRequest struct {
	WebhookEnabled *bool    `json:"webhook_enabled"`
	WebhookURL     *string  `json:"webhook_url"`
	WebhookSecret  *string  `json:"webhook_secret"`
	RotateSecret   bool     `json:"rotate_secret"`
	Events         []string `json:"events"`
}

// EnterpriseWebhookTestResult is returned by POST /api/affiliate/enterprise/webhook/test.
type EnterpriseWebhookTestResult struct {
	Delivered  bool   `json:"delivered"`
	StatusCode int    `json:"status_code"`
	Error      string `json:"error,omitempty"`
	DeliveryId string `json:"delivery_id"`
	SentAt     int64  `json:"sent_at"`
}

type enterpriseWebhookEnvelope struct {
	Id          string         `json:"id"`
	Event       string         `json:"event"`
	AgentUserId int            `json:"agent_user_id"`
	Timestamp   int64          `json:"timestamp"`
	Data        map[string]any `json:"data"`
}

var (
	enterpriseWebhookClientMu         sync.RWMutex
	enterpriseWebhookHTTPClient       *http.Client
	enterpriseWebhookURLValidatorHook func(string) error
	enterpriseWebhookWG               sync.WaitGroup
	defaultEnterpriseWebhookOnce      sync.Once
	defaultEnterpriseWebhookClient    *http.Client
)

// WaitEnterpriseWebhooksForTest blocks until all in-flight async webhook
// deliveries finish (including their status DB update).
func WaitEnterpriseWebhooksForTest() {
	enterpriseWebhookWG.Wait()
}

func init() {
	model.RegisterAffiliateEventHook(dispatchEnterpriseWebhookEventAsync)
}

func strictEnterpriseWebhookSSRF() *common.SSRFProtection {
	return &common.SSRFProtection{
		AllowPrivateIp:         false,
		DomainFilterMode:       false,
		DomainList:             nil,
		IpFilterMode:           false,
		IpList:                 nil,
		AllowedPorts:           []int{443},
		ApplyIPFilterForDomain: true,
	}
}

func getEnterpriseWebhookHTTPClient() *http.Client {
	enterpriseWebhookClientMu.RLock()
	custom := enterpriseWebhookHTTPClient
	enterpriseWebhookClientMu.RUnlock()
	if custom != nil {
		return custom
	}
	defaultEnterpriseWebhookOnce.Do(func() {
		netDialer := &net.Dialer{
			Timeout:   8 * time.Second,
			KeepAlive: 15 * time.Second,
		}
		protectedDialer := &protectedFetchDialer{
			resolver:    net.DefaultResolver,
			dialContext: netDialer.DialContext,
			getProtection: func() (*common.SSRFProtection, bool, error) {
				return strictEnterpriseWebhookSSRF(), true, nil
			},
		}
		// Dedicated singleton transport: bypasses global fetch_setting whitelists
		// and TLSInsecureSkipVerify, enforces strict private-IP blocking on resolved
		// IPs at dial time, reuses pooled sockets, and blocks HTTP redirects.
		transport := &http.Transport{
			Proxy:               nil,
			DialContext:         protectedDialer.DialContext,
			MaxIdleConns:        64,
			MaxIdleConnsPerHost: 8,
			IdleConnTimeout:     60 * time.Second,
			TLSHandshakeTimeout: 5 * time.Second,
			ForceAttemptHTTP2:   true,
		}
		defaultEnterpriseWebhookClient = &http.Client{
			Transport: transport,
			Timeout:   affiliateWebhookTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return errors.New("webhook redirects are not permitted")
			},
		}
	})
	return defaultEnterpriseWebhookClient
}

// ValidateEnterpriseWebhookURL strictly enforces HTTPS and SSRF protection
// (rejecting loopback, RFC1918 private, link-local/metadata, CGNAT, and
// non-443 targets even when global fetch SSRF protection is turned off).
func ValidateEnterpriseWebhookURL(rawURL string) error {
	enterpriseWebhookClientMu.RLock()
	hook := enterpriseWebhookURLValidatorHook
	enterpriseWebhookClientMu.RUnlock()
	if hook != nil {
		return hook(rawURL)
	}

	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return common.NewMessage("Webhook URL is required")
	}
	if len(trimmed) > affiliateWebhookMaxURLLen || strings.ContainsAny(trimmed, "\r\n\t ") {
		return common.NewMessage("Webhook URL is invalid or too long")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil {
		return common.NewMessage("Invalid webhook URL format")
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return common.NewMessage("Webhook URL must use HTTPS")
	}
	if parsed.User != nil || parsed.Host == "" || parsed.Hostname() == "" {
		return common.NewMessage("Webhook URL must specify a valid public host without credentials")
	}
	if err := strictEnterpriseWebhookSSRF().ValidateURL(trimmed); err != nil {
		return common.NewMessage("Webhook URL rejected by security policy: {{error}}", map[string]any{
			"error": err.Error(),
		})
	}
	return nil
}

// SignEnterpriseWebhookPayload returns "sha256=<hex>" HMAC-SHA256 over "<timestamp>.<body>".
func SignEnterpriseWebhookPayload(secret string, timestamp int64, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10)))
	mac.Write([]byte("."))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

// ParseWebhookEventsJSON parses and deduplicates subscribed webhook events.
func ParseWebhookEventsJSON(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" || trimmed == "null" {
		return []string{}
	}
	var events []string
	if err := common.UnmarshalJsonStr(trimmed, &events); err != nil {
		return []string{}
	}
	seen := make(map[string]struct{}, len(events))
	out := make([]string, 0, len(events))
	for _, evt := range events {
		e := strings.TrimSpace(evt)
		if !model.IsValidAffiliateWebhookEvent(e) {
			continue
		}
		if _, dup := seen[e]; dup {
			continue
		}
		seen[e] = struct{}{}
		out = append(out, e)
	}
	return out
}

func marshalValidatedWebhookEvents(events []string) (string, []string, error) {
	if len(events) == 0 {
		return "[]", []string{}, nil
	}
	seen := make(map[string]struct{}, len(events))
	cleaned := make([]string, 0, len(events))
	for _, evt := range events {
		e := strings.TrimSpace(evt)
		if e == "" {
			continue
		}
		if !model.IsValidAffiliateWebhookEvent(e) {
			return "", nil, common.NewMessage("Unsupported webhook event: {{event}}", map[string]any{
				"event": e,
			})
		}
		if _, dup := seen[e]; dup {
			continue
		}
		seen[e] = struct{}{}
		cleaned = append(cleaned, e)
	}
	encoded, err := common.Marshal(cleaned)
	if err != nil {
		return "", nil, err
	}
	return string(encoded), cleaned, nil
}

func dispatchEnterpriseWebhookEventAsync(evt model.AffiliateEvent) {
	if evt.AgentUserId <= 0 || strings.TrimSpace(evt.EventType) == "" {
		return
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled || !cfg.EnterpriseWebhookEnabled {
		return
	}
	if model.DB == nil || !model.DB.Migrator().HasTable(&model.AgentProfile{}) {
		return
	}
	profile, err := model.GetAgentProfileByUserId(evt.AgentUserId)
	if err != nil || profile == nil {
		return
	}
	if profile.EffectiveAgentType() != model.AgentTypeEnterprise ||
		profile.Status != model.AgentStatusActive ||
		!profile.WebhookEnabled ||
		strings.TrimSpace(profile.WebhookURL) == "" {
		return
	}
	subscribed := ParseWebhookEventsJSON(profile.WebhookEventsJSON)
	if !slices.Contains(subscribed, evt.EventType) {
		return
	}

	db := model.DB
	profileCopy := *profile
	eventCopy := evt
	enterpriseWebhookWG.Add(1)
	gopool.Go(func() {
		defer enterpriseWebhookWG.Done()
		_, statusCode, deliveryErr := deliverEnterpriseWebhook(&profileCopy, eventCopy, "")
		errText := ""
		if deliveryErr != nil {
			errText = truncateUTF8(deliveryErr.Error(), 255)
		}
		now := common.GetTimestamp()
		if db != nil {
			_ = db.Model(&model.AgentProfile{}).Where("id = ?", profileCopy.Id).Updates(map[string]any{
				"webhook_last_status":  statusCode,
				"webhook_last_error":   errText,
				"webhook_last_sent_at": now,
			}).Error
		}
	})
}

func deliverEnterpriseWebhook(profile *model.AgentProfile, evt model.AffiliateEvent, deliveryId string) (string, int, error) {
	if profile == nil {
		return "", 0, errors.New("agent profile missing")
	}
	targetURL := strings.TrimSpace(profile.WebhookURL)
	if err := ValidateEnterpriseWebhookURL(targetURL); err != nil {
		return "", 0, err
	}
	ts := evt.OccurredAt
	if ts <= 0 {
		ts = common.GetTimestamp()
	}
	if strings.TrimSpace(deliveryId) == "" {
		deliveryId = model.GenerateAffiliateOrderNo("WH")
	}
	envelope := enterpriseWebhookEnvelope{
		Id:          deliveryId,
		Event:       evt.EventType,
		AgentUserId: profile.UserId,
		Timestamp:   ts,
		Data:        evt.Payload,
	}
	body, err := common.Marshal(envelope)
	if err != nil {
		return deliveryId, 0, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), affiliateWebhookTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err != nil {
		return deliveryId, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Rainuo-Affiliate-Webhook/1.0")
	req.Header.Set("X-Rainuo-Event", evt.EventType)
	req.Header.Set("X-Rainuo-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-Rainuo-Delivery", deliveryId)
	if strings.TrimSpace(profile.WebhookSecret) != "" {
		req.Header.Set("X-Rainuo-Signature", SignEnterpriseWebhookPayload(profile.WebhookSecret, ts, body))
	}

	client := getEnterpriseWebhookHTTPClient()
	resp, err := client.Do(req)
	if err != nil {
		return deliveryId, 0, err
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
	}()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return deliveryId, resp.StatusCode, fmt.Errorf("webhook endpoint returned HTTP %d", resp.StatusCode)
	}
	return deliveryId, resp.StatusCode, nil
}

// GetEnterpriseWebhookConfigForActor returns an enterprise owner's webhook configuration.
func GetEnterpriseWebhookConfigForActor(callerId int, requestedAgentId int) (*EnterpriseWebhookConfigDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermWebhookManage)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	return &EnterpriseWebhookConfigDTO{
		Enabled:          cfg.Enabled && cfg.EnterpriseWebhookEnabled,
		WebhookEnabled:   actor.Agent.WebhookEnabled,
		WebhookURL:       actor.Agent.WebhookURL,
		SecretConfigured: strings.TrimSpace(actor.Agent.WebhookSecret) != "",
		Events:           ParseWebhookEventsJSON(actor.Agent.WebhookEventsJSON),
		LastStatus:       actor.Agent.WebhookLastStatus,
		LastError:        actor.Agent.WebhookLastError,
		LastSentAt:       actor.Agent.WebhookLastSentAt,
	}, nil
}

// UpdateEnterpriseWebhookConfigForActor validates and persists enterprise webhook settings.
func UpdateEnterpriseWebhookConfigForActor(callerId int, requestedAgentId int, req UpdateEnterpriseWebhookRequest) (*EnterpriseWebhookConfigDTO, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermWebhookManage)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled || !cfg.EnterpriseWebhookEnabled {
		return nil, common.NewMessage("Enterprise webhooks are currently disabled by administrator")
	}

	now := common.GetTimestamp()
	updates := map[string]any{"updated_at": now}
	profile := *actor.Agent

	if req.WebhookURL != nil {
		trimmed := strings.TrimSpace(*req.WebhookURL)
		if trimmed != "" {
			if err := ValidateEnterpriseWebhookURL(trimmed); err != nil {
				return nil, err
			}
		}
		updates["webhook_url"] = trimmed
		profile.WebhookURL = trimmed
	}
	if req.Events != nil {
		eventsJSON, _, err := marshalValidatedWebhookEvents(req.Events)
		if err != nil {
			return nil, err
		}
		updates["webhook_events_json"] = eventsJSON
		profile.WebhookEventsJSON = eventsJSON
	}
	if req.WebhookEnabled != nil {
		updates["webhook_enabled"] = *req.WebhookEnabled
		profile.WebhookEnabled = *req.WebhookEnabled
	}
	if profile.WebhookEnabled && strings.TrimSpace(profile.WebhookURL) == "" {
		return nil, common.NewMessage("Webhook URL is required before enabling webhooks")
	}

	newSecret := ""
	if req.RotateSecret {
		newSecret = "whsec_" + common.GetRandomString(32)
		updates["webhook_secret"] = newSecret
		profile.WebhookSecret = newSecret
	} else if req.WebhookSecret != nil {
		trimmedSecret := strings.TrimSpace(*req.WebhookSecret)
		if trimmedSecret != "" {
			if utf8.RuneCountInString(trimmedSecret) < 12 || utf8.RuneCountInString(trimmedSecret) > affiliateWebhookMaxSecretLen {
				return nil, common.NewMessage("Webhook secret must be between 12 and 128 characters")
			}
			updates["webhook_secret"] = trimmedSecret
			profile.WebhookSecret = trimmedSecret
		}
	} else if profile.WebhookEnabled && strings.TrimSpace(profile.WebhookSecret) == "" {
		newSecret = "whsec_" + common.GetRandomString(32)
		updates["webhook_secret"] = newSecret
		profile.WebhookSecret = newSecret
	}

	if err := model.DB.Model(&model.AgentProfile{}).Where("id = ?", profile.Id).Updates(updates).Error; err != nil {
		return nil, err
	}

	return &EnterpriseWebhookConfigDTO{
		Enabled:          cfg.Enabled && cfg.EnterpriseWebhookEnabled,
		WebhookEnabled:   profile.WebhookEnabled,
		WebhookURL:       profile.WebhookURL,
		SecretConfigured: strings.TrimSpace(profile.WebhookSecret) != "",
		NewSecret:        newSecret,
		Events:           ParseWebhookEventsJSON(profile.WebhookEventsJSON),
		LastStatus:       profile.WebhookLastStatus,
		LastError:        profile.WebhookLastError,
		LastSentAt:       profile.WebhookLastSentAt,
	}, nil
}

// TestEnterpriseWebhookForActor synchronously sends a signed webhook.ping event.
func TestEnterpriseWebhookForActor(callerId int, requestedAgentId int) (*EnterpriseWebhookTestResult, error) {
	actor, err := ResolveAffiliateActor(callerId, requestedAgentId, AffiliatePermWebhookManage)
	if err != nil {
		return nil, err
	}
	if actor.Agent == nil || actor.Agent.EffectiveAgentType() != model.AgentTypeEnterprise || actor.Agent.Status != model.AgentStatusActive {
		return nil, model.ErrAgentEnterpriseRequired
	}
	cfg := operation_setting.SnapshotAffiliateSetting()
	if !cfg.Enabled || !cfg.EnterpriseWebhookEnabled {
		return nil, common.NewMessage("Enterprise webhooks are currently disabled by administrator")
	}
	if strings.TrimSpace(actor.Agent.WebhookURL) == "" {
		return nil, common.NewMessage("Please configure a webhook URL first")
	}
	now := common.GetTimestamp()
	deliveryId := model.GenerateAffiliateOrderNo("WH")
	deliveryId, statusCode, sendErr := deliverEnterpriseWebhook(actor.Agent, model.AffiliateEvent{
		EventType:   model.AffiliateWebhookEventPing,
		AgentUserId: actor.Agent.UserId,
		OccurredAt:  now,
		Payload: map[string]any{
			"delivery_id": deliveryId,
			"message":     "Rainuo Enterprise Agent webhook connectivity test",
		},
	}, deliveryId)
	errText := ""
	if sendErr != nil {
		errText = truncateUTF8(sendErr.Error(), 255)
	}
	_ = model.DB.Model(&model.AgentProfile{}).Where("id = ?", actor.Agent.Id).Updates(map[string]any{
		"webhook_last_status":  statusCode,
		"webhook_last_error":   errText,
		"webhook_last_sent_at": now,
	}).Error

	return &EnterpriseWebhookTestResult{
		Delivered:  sendErr == nil,
		StatusCode: statusCode,
		Error:      errText,
		DeliveryId: deliveryId,
		SentAt:     now,
	}, nil
}

// SetEnterpriseWebhookTestHooks lets unit tests inject a mock HTTP client and
// URL validator (reset via returned cleanup func). Only for testing.
func SetEnterpriseWebhookTestHooks(client *http.Client, validator func(string) error) func() {
	enterpriseWebhookClientMu.Lock()
	oldClient := enterpriseWebhookHTTPClient
	oldValidator := enterpriseWebhookURLValidatorHook
	enterpriseWebhookHTTPClient = client
	enterpriseWebhookURLValidatorHook = validator
	enterpriseWebhookClientMu.Unlock()
	return func() {
		enterpriseWebhookClientMu.Lock()
		enterpriseWebhookHTTPClient = oldClient
		enterpriseWebhookURLValidatorHook = oldValidator
		enterpriseWebhookClientMu.Unlock()
	}
}

func truncateUTF8(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	return string([]rune(s)[:maxRunes])
}
