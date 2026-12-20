package model

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

const (
	ConversationBlacklistScopeGlobal = "global"
	ConversationBlacklistScopeUser   = "user"
	ConversationBlacklistScopeToken  = "token"

	ConversationBlacklistMatchDual        = "dual"
	ConversationBlacklistMatchExact       = "exact"
	ConversationBlacklistMatchFingerprint = "fingerprint"

	ConversationBlacklistSourceManual            = "manual"
	ConversationBlacklistSourceContextRecord     = "context_record"
	ConversationBlacklistSourceAutoUpstreamCyber = "auto_upstream_cyber"
	ConversationBlacklistSourceAutoViolation     = "auto_violation"
	ConversationBlacklistSourceAutoRequestFilter = "auto_request_filter"

	ConversationBlacklistStatusActive  = 1
	ConversationBlacklistStatusRevoked = 2
)

var (
	conversationBlacklistChangeHookMu sync.RWMutex
	conversationBlacklistChangeHook   func()
)

// RegisterConversationBlacklistChangeHook registers a callback invoked after
// mutations so the in-memory compiled index and Redis version stay synchronized.
func RegisterConversationBlacklistChangeHook(fn func()) {
	conversationBlacklistChangeHookMu.Lock()
	conversationBlacklistChangeHook = fn
	conversationBlacklistChangeHookMu.Unlock()
}

func invokeConversationBlacklistChangeHook() {
	conversationBlacklistChangeHookMu.RLock()
	fn := conversationBlacklistChangeHook
	conversationBlacklistChangeHookMu.RUnlock()
	if fn != nil {
		fn()
	}
}

// ConversationBlacklist stores session-level and transcript-fingerprint-level
// conversation blocks across global, user, and API token scopes.
//
// Long-form text columns (TranscriptFingerprints, PreviewText, Reason,
// CustomMessage) omit `type:text` and `default:”` for MySQL/PostgreSQL/SQLite
// cross-database compatibility.
type ConversationBlacklist struct {
	Id                     int    `json:"id" gorm:"primaryKey"`
	Scope                  string `json:"scope" gorm:"type:varchar(16);index;default:'user'"`
	ScopeKey               string `json:"scope_key" gorm:"type:varchar(64);index:idx_cb_scope_status,priority:1;default:''"`
	UserId                 int    `json:"user_id" gorm:"index;default:0"`
	Username               string `json:"username" gorm:"type:varchar(64);index;default:''"`
	TokenId                int    `json:"token_id" gorm:"index;default:0"`
	TokenName              string `json:"token_name" gorm:"type:varchar(255);default:''"`
	MatchType              string `json:"match_type" gorm:"type:varchar(16);index;default:'exact'"`
	SessionId              string `json:"session_id" gorm:"type:varchar(255);default:''"`
	SessionKeyHash         string `json:"session_key_hash" gorm:"type:varchar(64);index:idx_cb_session_hash;default:''"`
	TranscriptFingerprint  string `json:"transcript_fingerprint" gorm:"type:varchar(64);index:idx_cb_transcript_fp;default:''"`
	TranscriptPrefixLen    int    `json:"transcript_prefix_len" gorm:"default:0"`
	TranscriptFingerprints string `json:"-" gorm:"column:transcript_fingerprints"`
	RelayFormat            string `json:"relay_format" gorm:"type:varchar(32);default:''"`
	ModelName              string `json:"model_name" gorm:"type:varchar(255);default:''"`
	Source                 string `json:"source" gorm:"type:varchar(32);index;default:'manual'"`
	SourceContextRecordId  int    `json:"source_context_record_id" gorm:"index;default:0"`
	SourceRequestId        string `json:"source_request_id" gorm:"type:varchar(64);default:''"`
	PreviewText            string `json:"preview_text"`
	Reason                 string `json:"reason"`
	CustomMessage          string `json:"custom_message"`
	Status                 int    `json:"status" gorm:"index:idx_cb_scope_status,priority:2;default:1"`
	ExpiresAt              int64  `json:"expires_at" gorm:"bigint;index;default:0"`
	HitCount               int64  `json:"hit_count" gorm:"bigint;default:0"`
	LastHitAt              int64  `json:"last_hit_at" gorm:"bigint;default:0"`
	CreatedBy              string `json:"created_by" gorm:"type:varchar(64);default:''"`
	CreatedAt              int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt              int64  `json:"updated_at" gorm:"bigint"`
	RevokedBy              string `json:"revoked_by" gorm:"type:varchar(64);default:''"`
	RevokedAt              int64  `json:"revoked_at" gorm:"bigint;default:0"`
}

func (ConversationBlacklist) TableName() string {
	return "conversation_blacklists"
}

// ConversationBlacklistFilter narrows admin queries over conversation_blacklists.
type ConversationBlacklistFilter struct {
	Keyword   string
	Status    string
	Scope     string
	Source    string
	MatchType string
	UserId    int
	Username  string
	SessionId string
	Sort      string
}

// ConversationBlacklistStats aggregates summary counters for the blacklist console.
type ConversationBlacklistStats struct {
	TotalCount       int64 `json:"total_count"`
	ActiveCount      int64 `json:"active_count"`
	RevokedCount     int64 `json:"revoked_count"`
	ExpiredCount     int64 `json:"expired_count"`
	TotalHits        int64 `json:"total_hits"`
	AutoBlockedCount int64 `json:"auto_blocked_count"`
}

// HashConversationSessionID hashes an explicit session/conversation identifier
// using SHA-256 hex for indexed exact lookups.
func HashConversationSessionID(sessionID string) string {
	trimmed := strings.TrimSpace(sessionID)
	if trimmed == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(trimmed))
	return hex.EncodeToString(sum[:])
}

// BuildConversationBlacklistScopeKey validates scope and returns its canonical scope_key.
func BuildConversationBlacklistScopeKey(scope string, userID int, tokenID int) (string, error) {
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case ConversationBlacklistScopeGlobal:
		return ConversationBlacklistScopeGlobal, nil
	case ConversationBlacklistScopeUser:
		if userID <= 0 {
			return "", common.NewMessage("User ID is required for user-scoped conversation blacklist")
		}
		return fmt.Sprintf("user:%d", userID), nil
	case ConversationBlacklistScopeToken:
		if tokenID <= 0 {
			return "", common.NewMessage("Token ID is required for token-scoped conversation blacklist")
		}
		return fmt.Sprintf("token:%d", tokenID), nil
	default:
		return "", common.NewMessage("Conversation blacklist scope must be global, user, or token")
	}
}

func normalizeConversationBlacklist(entry *ConversationBlacklist) {
	now := common.GetTimestamp()
	if entry.CreatedAt == 0 {
		entry.CreatedAt = now
	}
	if entry.UpdatedAt == 0 {
		entry.UpdatedAt = entry.CreatedAt
	}
	if entry.Status != ConversationBlacklistStatusActive && entry.Status != ConversationBlacklistStatusRevoked {
		entry.Status = ConversationBlacklistStatusActive
	}
	if entry.Scope == "" {
		switch {
		case entry.TokenId > 0:
			entry.Scope = ConversationBlacklistScopeToken
		case entry.UserId > 0:
			entry.Scope = ConversationBlacklistScopeUser
		default:
			entry.Scope = ConversationBlacklistScopeGlobal
		}
	}
	if scopeKey, err := BuildConversationBlacklistScopeKey(entry.Scope, entry.UserId, entry.TokenId); err == nil {
		entry.ScopeKey = scopeKey
	}
	if entry.Source == "" {
		entry.Source = ConversationBlacklistSourceManual
	}
	if entry.SessionId != "" && entry.SessionKeyHash == "" {
		entry.SessionKeyHash = HashConversationSessionID(entry.SessionId)
	}
	hasExact := entry.SessionKeyHash != ""
	hasFP := entry.TranscriptFingerprint != ""
	switch {
	case hasExact && hasFP:
		entry.MatchType = ConversationBlacklistMatchDual
	case hasExact:
		entry.MatchType = ConversationBlacklistMatchExact
	case hasFP:
		entry.MatchType = ConversationBlacklistMatchFingerprint
	}
	entry.Scope = clampUTF8Bytes(entry.Scope, 16)
	entry.ScopeKey = clampUTF8Bytes(entry.ScopeKey, 64)
	entry.Username = clampUTF8Bytes(entry.Username, 64)
	entry.TokenName = clampUTF8Bytes(entry.TokenName, 255)
	entry.MatchType = clampUTF8Bytes(entry.MatchType, 16)
	entry.SessionId = clampUTF8Bytes(entry.SessionId, 255)
	entry.SessionKeyHash = clampUTF8Bytes(entry.SessionKeyHash, 64)
	entry.TranscriptFingerprint = clampUTF8Bytes(entry.TranscriptFingerprint, 64)
	entry.RelayFormat = clampUTF8Bytes(entry.RelayFormat, 32)
	entry.ModelName = clampUTF8Bytes(entry.ModelName, 255)
	entry.Source = clampUTF8Bytes(entry.Source, 32)
	entry.SourceRequestId = clampUTF8Bytes(entry.SourceRequestId, 64)
	entry.CreatedBy = clampUTF8Bytes(entry.CreatedBy, 64)
	entry.RevokedBy = clampUTF8Bytes(entry.RevokedBy, 64)
}

// CreateConversationBlacklist inserts a new blacklist entry and notifies the cache.
func CreateConversationBlacklist(entry *ConversationBlacklist) error {
	if entry == nil || DB == nil {
		return nil
	}
	normalizeConversationBlacklist(entry)
	if err := DB.Create(entry).Error; err != nil {
		return err
	}
	invokeConversationBlacklistChangeHook()
	return nil
}

// GetConversationBlacklistById fetches one blacklist entry by primary key.
func GetConversationBlacklistById(id int) (*ConversationBlacklist, error) {
	if id <= 0 || DB == nil {
		return nil, nil
	}
	var entry ConversationBlacklist
	res := DB.Where("id = ?", id).Limit(1).Find(&entry)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, nil
	}
	return &entry, nil
}

// UpdateConversationBlacklist persists changes to an existing blacklist entry and notifies the cache.
func UpdateConversationBlacklist(entry *ConversationBlacklist) error {
	if entry == nil || entry.Id <= 0 || DB == nil {
		return nil
	}
	entry.UpdatedAt = common.GetTimestamp()
	normalizeConversationBlacklist(entry)
	if err := DB.Save(entry).Error; err != nil {
		return err
	}
	invokeConversationBlacklistChangeHook()
	return nil
}

// DeleteConversationBlacklistById deletes a blacklist entry by id and notifies the cache.
func DeleteConversationBlacklistById(id int) (int64, error) {
	if id <= 0 || DB == nil {
		return 0, nil
	}
	res := DB.Where("id = ?", id).Delete(&ConversationBlacklist{})
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected > 0 {
		invokeConversationBlacklistChangeHook()
	}
	return res.RowsAffected, nil
}

// BatchRevokeConversationBlacklists revokes all non-revoked entries matching ids.
func BatchRevokeConversationBlacklists(ids []int, revokedBy string, now int64) (int64, error) {
	if len(ids) == 0 || DB == nil {
		return 0, nil
	}
	if now <= 0 {
		now = common.GetTimestamp()
	}
	revokedBy = clampUTF8Bytes(strings.TrimSpace(revokedBy), 64)
	res := DB.Model(&ConversationBlacklist{}).
		Where("id IN ? AND status <> ?", ids, ConversationBlacklistStatusRevoked).
		Updates(map[string]any{
			"status":     ConversationBlacklistStatusRevoked,
			"revoked_by": revokedBy,
			"revoked_at": now,
			"updated_at": now,
		})
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected > 0 {
		invokeConversationBlacklistChangeHook()
	}
	return res.RowsAffected, nil
}

// IncrementConversationBlacklistHit atomically increments hit_count and updates last_hit_at.
func IncrementConversationBlacklistHit(id int, hitAt int64) error {
	return IncrementConversationBlacklistHitWithDB(DB, id, hitAt)
}

// IncrementConversationBlacklistHitWithDB atomically increments hit_count against the supplied DB handle.
func IncrementConversationBlacklistHitWithDB(db *gorm.DB, id int, hitAt int64) error {
	if id <= 0 || db == nil {
		return nil
	}
	if hitAt <= 0 {
		hitAt = common.GetTimestamp()
	}
	return db.Model(&ConversationBlacklist{}).Where("id = ?", id).Updates(map[string]any{
		"hit_count":   gorm.Expr("hit_count + 1"),
		"last_hit_at": hitAt,
	}).Error
}

// GetActiveConversationBlacklists returns all active, non-expired blacklist entries.
func GetActiveConversationBlacklists(now int64) ([]*ConversationBlacklist, error) {
	if DB == nil {
		return nil, nil
	}
	if now <= 0 {
		now = common.GetTimestamp()
	}
	entries := make([]*ConversationBlacklist, 0)
	err := DB.Model(&ConversationBlacklist{}).
		Where("status = ? AND (expires_at = 0 OR expires_at > ?)", ConversationBlacklistStatusActive, now).
		Order("id desc").
		Find(&entries).Error
	if err != nil {
		if !DB.Migrator().HasTable(&ConversationBlacklist{}) {
			return nil, nil
		}
		return nil, err
	}
	return entries, nil
}

// FindActiveDuplicateConversationBlacklist finds an existing active, non-expired
// entry in the same scope matching any supplied session hash or transcript fingerprint.
func FindActiveDuplicateConversationBlacklist(
	scopeKey string,
	sessionHashes []string,
	transcriptFingerprint string,
	now int64,
) (*ConversationBlacklist, error) {
	if DB == nil || scopeKey == "" {
		return nil, nil
	}
	if now <= 0 {
		now = common.GetTimestamp()
	}
	var condClauses []string
	var condArgs []any
	if len(sessionHashes) > 0 {
		condClauses = append(condClauses, "session_key_hash IN ?")
		condArgs = append(condArgs, sessionHashes)
	}
	if transcriptFingerprint != "" {
		condClauses = append(condClauses, "transcript_fingerprint = ?")
		condArgs = append(condArgs, transcriptFingerprint)
	}
	if len(condClauses) == 0 {
		return nil, nil
	}

	var existing ConversationBlacklist
	res := DB.Model(&ConversationBlacklist{}).
		Where("scope_key = ? AND status = ? AND (expires_at = 0 OR expires_at > ?)", scopeKey, ConversationBlacklistStatusActive, now).
		Where("("+strings.Join(condClauses, " OR ")+")", condArgs...).
		Order("id desc").
		Limit(1).
		Find(&existing)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, nil
	}
	return &existing, nil
}

func applyConversationBlacklistFilters(tx *gorm.DB, filter ConversationBlacklistFilter, now int64) *gorm.DB {
	switch strings.ToLower(strings.TrimSpace(filter.Status)) {
	case "active":
		tx = tx.Where("status = ? AND (expires_at = 0 OR expires_at > ?)", ConversationBlacklistStatusActive, now)
	case "revoked":
		tx = tx.Where("status = ?", ConversationBlacklistStatusRevoked)
	case "expired":
		tx = tx.Where("status = ? AND expires_at > 0 AND expires_at <= ?", ConversationBlacklistStatusActive, now)
	}
	if scope := strings.ToLower(strings.TrimSpace(filter.Scope)); scope != "" && scope != "all" {
		tx = tx.Where("scope = ?", scope)
	}
	if src := strings.ToLower(strings.TrimSpace(filter.Source)); src != "" && src != "all" {
		tx = tx.Where("source = ?", src)
	}
	if mt := strings.ToLower(strings.TrimSpace(filter.MatchType)); mt != "" && mt != "all" {
		tx = tx.Where("match_type = ?", mt)
	}
	if filter.UserId > 0 {
		tx = tx.Where("user_id = ?", filter.UserId)
	}
	if username := strings.TrimSpace(filter.Username); username != "" {
		tx = tx.Where("username = ?", username)
	}
	if sessionID := strings.TrimSpace(filter.SessionId); sessionID != "" {
		sessionHash := HashConversationSessionID(sessionID)
		tx = tx.Where("(session_id = ? OR session_key_hash = ?)", sessionID, sessionHash)
	}
	if kw := strings.TrimSpace(filter.Keyword); kw != "" {
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(kw))
		pattern := "%" + escaped + "%"
		tx = tx.Where(
			"(LOWER(session_id) LIKE ? ESCAPE '!' OR LOWER(session_key_hash) LIKE ? ESCAPE '!' OR LOWER(transcript_fingerprint) LIKE ? ESCAPE '!' OR LOWER(username) LIKE ? ESCAPE '!' OR LOWER(token_name) LIKE ? ESCAPE '!' OR LOWER(model_name) LIKE ? ESCAPE '!' OR LOWER(preview_text) LIKE ? ESCAPE '!' OR LOWER(reason) LIKE ? ESCAPE '!' OR LOWER(source_request_id) LIKE ? ESCAPE '!')",
			pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern,
		)
	}
	return tx
}

func conversationBlacklistOrderClause(sort string) string {
	switch strings.ToLower(strings.TrimSpace(sort)) {
	case "created_at_asc":
		return "id asc"
	case "hit_count_desc":
		return "hit_count desc, last_hit_at desc, id desc"
	case "last_hit_at_desc":
		return "last_hit_at desc, hit_count desc, id desc"
	case "expires_at_asc":
		return "CASE WHEN expires_at > 0 THEN 0 ELSE 1 END asc, expires_at asc, id desc"
	default:
		return "id desc"
	}
}

// GetConversationBlacklistStats computes aggregate summary counts across all blacklist entries.
func GetConversationBlacklistStats(now int64) (ConversationBlacklistStats, error) {
	var stats ConversationBlacklistStats
	if DB == nil {
		return stats, nil
	}
	if now <= 0 {
		now = common.GetTimestamp()
	}
	err := DB.Model(&ConversationBlacklist{}).
		Select(
			"COUNT(*) AS total_count, "+
				"COALESCE(SUM(CASE WHEN status = ? AND (expires_at = 0 OR expires_at > ?) THEN 1 ELSE 0 END), 0) AS active_count, "+
				"COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END), 0) AS revoked_count, "+
				"COALESCE(SUM(CASE WHEN status = ? AND expires_at > 0 AND expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired_count, "+
				"COALESCE(SUM(hit_count), 0) AS total_hits, "+
				"COALESCE(SUM(CASE WHEN source IN (?, ?, ?) THEN 1 ELSE 0 END), 0) AS auto_blocked_count",
			ConversationBlacklistStatusActive, now,
			ConversationBlacklistStatusRevoked,
			ConversationBlacklistStatusActive, now,
			ConversationBlacklistSourceAutoUpstreamCyber,
			ConversationBlacklistSourceAutoViolation,
			ConversationBlacklistSourceAutoRequestFilter,
		).
		Scan(&stats).Error
	return stats, err
}

// ListConversationBlacklists returns paginated entries, total count, and summary stats.
func ListConversationBlacklists(filter ConversationBlacklistFilter, start, limit int) ([]*ConversationBlacklist, int64, ConversationBlacklistStats, error) {
	items := make([]*ConversationBlacklist, 0)
	var stats ConversationBlacklistStats
	if DB == nil {
		return items, 0, stats, nil
	}
	now := common.GetTimestamp()
	var err error
	stats, err = GetConversationBlacklistStats(now)
	if err != nil {
		return nil, 0, stats, err
	}
	tx := applyConversationBlacklistFilters(DB.Model(&ConversationBlacklist{}), filter, now)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, stats, err
	}
	orderClause := conversationBlacklistOrderClause(filter.Sort)
	if err := tx.Order(orderClause).Offset(start).Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, stats, err
	}
	return items, total, stats, nil
}
