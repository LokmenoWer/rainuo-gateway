package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/cachex"
	"github.com/samber/hot"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Subscription duration units
const (
	SubscriptionDurationYear   = "year"
	SubscriptionDurationMonth  = "month"
	SubscriptionDurationDay    = "day"
	SubscriptionDurationHour   = "hour"
	SubscriptionDurationCustom = "custom"
)

// Subscription quota reset period
const (
	SubscriptionResetNever   = "never"
	SubscriptionResetDaily   = "daily"
	SubscriptionResetWeekly  = "weekly"
	SubscriptionResetMonthly = "monthly"
	SubscriptionResetCustom  = "custom"
)

var (
	ErrSubscriptionOrderNotFound      = errors.New("subscription order not found")
	ErrSubscriptionOrderStatusInvalid = errors.New("subscription order status invalid")
	ErrNoActiveSubscription           = errors.New("no active subscription")
	ErrNoActiveSubscriptionForGroup   = errors.New("no active subscription for group")
	ErrSubscriptionQuotaInsufficient  = errors.New("subscription quota insufficient")
)

const (
	subscriptionPlanCacheNamespace     = "new-api:subscription_plan:v1"
	subscriptionPlanInfoCacheNamespace = "new-api:subscription_plan_info:v1"
)

var (
	subscriptionPlanCacheOnce     sync.Once
	subscriptionPlanInfoCacheOnce sync.Once

	subscriptionPlanCache     *cachex.HybridCache[SubscriptionPlan]
	subscriptionPlanInfoCache *cachex.HybridCache[SubscriptionPlanInfo]
)

func subscriptionPlanCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_TTL", 300)
	if ttlSeconds <= 0 {
		ttlSeconds = 300
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanInfoCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_TTL", 120)
	if ttlSeconds <= 0 {
		ttlSeconds = 120
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_CAP", 5000)
	if capacity <= 0 {
		capacity = 5000
	}
	return capacity
}

func subscriptionPlanInfoCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_CAP", 10000)
	if capacity <= 0 {
		capacity = 10000
	}
	return capacity
}

func getSubscriptionPlanCache() *cachex.HybridCache[SubscriptionPlan] {
	subscriptionPlanCacheOnce.Do(func() {
		ttl := subscriptionPlanCacheTTL()
		subscriptionPlanCache = cachex.NewHybridCache[SubscriptionPlan](cachex.HybridCacheConfig[SubscriptionPlan]{
			Namespace: cachex.Namespace(subscriptionPlanCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlan]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlan] {
				return hot.NewHotCache[string, SubscriptionPlan](hot.LRU, subscriptionPlanCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanCache
}

func getSubscriptionPlanInfoCache() *cachex.HybridCache[SubscriptionPlanInfo] {
	subscriptionPlanInfoCacheOnce.Do(func() {
		ttl := subscriptionPlanInfoCacheTTL()
		subscriptionPlanInfoCache = cachex.NewHybridCache[SubscriptionPlanInfo](cachex.HybridCacheConfig[SubscriptionPlanInfo]{
			Namespace: cachex.Namespace(subscriptionPlanInfoCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlanInfo]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlanInfo] {
				return hot.NewHotCache[string, SubscriptionPlanInfo](hot.LRU, subscriptionPlanInfoCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanInfoCache
}

func subscriptionPlanCacheKey(id int) string {
	if id <= 0 {
		return ""
	}
	return strconv.Itoa(id)
}

// InvalidateSubscriptionPlanCache drops a plan written on this node from the
// cache and tells the other nodes to drop their copies.
func InvalidateSubscriptionPlanCache(planId int) {
	if planId <= 0 {
		return
	}
	cache := getSubscriptionPlanCache()
	_, _ = cache.DeleteMany([]string{subscriptionPlanCacheKey(planId)})
	infoCache := getSubscriptionPlanInfoCache()
	_ = infoCache.Purge()
	BumpSyncTopic(SyncTopicSubscriptionPlans)
}

// PurgeSubscriptionPlanCache drops every cached plan, so the next reads load
// them from the database.
func PurgeSubscriptionPlanCache() error {
	if err := getSubscriptionPlanCache().Purge(); err != nil {
		return err
	}
	return getSubscriptionPlanInfoCache().Purge()
}

// Subscription plan
type SubscriptionPlan struct {
	Id int `json:"id"`

	Title    string `json:"title" gorm:"type:varchar(128);not null"`
	Subtitle string `json:"subtitle" gorm:"type:varchar(255);default:''"`

	// Display money amount (follow existing code style: float64 for money)
	PriceAmount float64 `json:"price_amount" gorm:"type:decimal(10,6);not null;default:0"`
	Currency    string  `json:"currency" gorm:"type:varchar(8);not null;default:'USD'"`

	DurationUnit  string `json:"duration_unit" gorm:"type:varchar(16);not null;default:'month'"`
	DurationValue int    `json:"duration_value" gorm:"type:int;not null;default:1"`
	CustomSeconds int64  `json:"custom_seconds" gorm:"type:bigint;not null;default:0"`

	Enabled   bool `json:"enabled" gorm:"default:true"`
	SortOrder int  `json:"sort_order" gorm:"type:int;default:0"`

	AllowBalancePay *bool `json:"allow_balance_pay"`

	// Allow falling back to wallet balance after subscription quota is exhausted (empty = true)
	AllowWalletOverflow *bool `json:"allow_wallet_overflow"`

	StripePriceId         string `json:"stripe_price_id" gorm:"type:varchar(128);default:''"`
	CreemProductId        string `json:"creem_product_id" gorm:"type:varchar(128);default:''"`
	WaffoPancakeProductId string `json:"waffo_pancake_product_id" gorm:"type:varchar(128);default:''"`

	RequiredPlanId int `json:"required_plan_id" gorm:"not null;default:0"`

	// Max purchases per user (0 = unlimited)
	MaxPurchasePerUser int `json:"max_purchase_per_user" gorm:"type:int;default:0"`

	// Upgrade user group after purchase (empty = no change)
	UpgradeGroup string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`

	// Downgrade user group on expiry (empty = revert to the group held before purchase)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Total quota (amount in quota units, 0 = unlimited)
	TotalAmount int64 `json:"total_amount" gorm:"type:bigint;not null;default:0"`

	// Quota reset period for plan
	QuotaResetPeriod        string `json:"quota_reset_period" gorm:"type:varchar(16);default:'never'"`
	QuotaResetCustomSeconds int64  `json:"quota_reset_custom_seconds" gorm:"type:bigint;default:0"`

	// v2 fields: series/tier, multi-route/model scope, multi-window quotas, renewal & overflow policies
	PlanGroupKey         string            `json:"plan_group_key" gorm:"type:varchar(64);default:'';index"`
	TierLevel            int               `json:"tier_level" gorm:"type:int;not null;default:0"`
	ScopeType            string            `json:"scope_type" gorm:"type:varchar(24);not null;default:'all'"`
	RouteGroupsJSON      string            `json:"-" gorm:"column:route_groups_json;type:text"`
	RouteGroups          []string          `json:"route_groups" gorm:"-"`
	AllowedModelsJSON    string            `json:"-" gorm:"column:allowed_models_json;type:text"`
	AllowedModels        []string          `json:"allowed_models" gorm:"-"`
	QuotaWindowsJSON     string            `json:"-" gorm:"column:quota_windows_json;type:text"`
	QuotaWindows         []QuotaWindowSpec `json:"quota_windows" gorm:"-"`
	RenewalMode          string            `json:"renewal_mode" gorm:"type:varchar(16);not null;default:'extend'"`
	MaxActivePerUser     int               `json:"max_active_per_user" gorm:"type:int;not null;default:0"`
	ExhaustedPolicy      string            `json:"exhausted_policy" gorm:"type:varchar(32);not null;default:'fallback_next_or_wallet'"`
	RequiredPlanGroupKey string            `json:"required_plan_group_key" gorm:"type:varchar(64);default:''"`
	BillingRatioOverride *float64          `json:"billing_ratio_override" gorm:"type:decimal(12,6)"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (p *SubscriptionPlan) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	p.CreatedAt = now
	p.UpdatedAt = now
	p.NormalizeDefaults()
	p.SerializeV2Fields()
	return nil
}

func (p *SubscriptionPlan) BeforeUpdate(tx *gorm.DB) error {
	p.UpdatedAt = common.GetTimestamp()
	p.SerializeV2Fields()
	return nil
}

func (p *SubscriptionPlan) NormalizeDefaults() {
	if p.AllowBalancePay == nil {
		p.AllowBalancePay = common.GetPointer(true)
	}
	if p.AllowWalletOverflow == nil {
		p.AllowWalletOverflow = common.GetPointer(true)
	}
	if strings.TrimSpace(p.ScopeType) == "" {
		if strings.TrimSpace(p.UpgradeGroup) != "" {
			p.ScopeType = SubscriptionScopeRouteGroups
		} else {
			p.ScopeType = SubscriptionScopeAll
		}
	} else {
		p.ScopeType = NormalizeSubscriptionScopeType(p.ScopeType)
	}
	p.RenewalMode = NormalizeSubscriptionRenewalMode(p.RenewalMode)
	if strings.TrimSpace(p.ExhaustedPolicy) == "" {
		if p.AllowWalletOverflow != nil && !*p.AllowWalletOverflow {
			p.ExhaustedPolicy = SubscriptionExhaustedFallbackSubscriptionOnly
		} else {
			p.ExhaustedPolicy = SubscriptionExhaustedFallbackNextOrWallet
		}
	} else {
		p.ExhaustedPolicy = NormalizeSubscriptionExhaustedPolicy(p.ExhaustedPolicy)
	}
}

func (p *SubscriptionPlan) HydrateV2Fields() {
	if p == nil {
		return
	}
	if p.RouteGroups == nil {
		if strings.TrimSpace(p.RouteGroupsJSON) != "" {
			var groups []string
			if err := common.UnmarshalJsonStr(p.RouteGroupsJSON, &groups); err == nil {
				p.RouteGroups = NormalizeStringList(groups)
			}
		}
		if p.RouteGroups == nil {
			if ug := strings.TrimSpace(p.UpgradeGroup); ug != "" {
				p.RouteGroups = []string{ug}
			} else {
				p.RouteGroups = []string{}
			}
		}
	}
	if len(p.RouteGroups) > 0 && p.ScopeType == "" {
		p.ScopeType = SubscriptionScopeRouteGroups
	}
	if p.AllowedModels == nil {
		if strings.TrimSpace(p.AllowedModelsJSON) != "" {
			var models []string
			if err := common.UnmarshalJsonStr(p.AllowedModelsJSON, &models); err == nil {
				p.AllowedModels = NormalizeStringList(models)
			}
		}
		if p.AllowedModels == nil {
			p.AllowedModels = []string{}
		}
	}
	if p.QuotaWindows == nil {
		if strings.TrimSpace(p.QuotaWindowsJSON) != "" {
			var wins []QuotaWindowSpec
			if err := common.UnmarshalJsonStr(p.QuotaWindowsJSON, &wins); err == nil {
				p.QuotaWindows = wins
			}
		}
		if p.QuotaWindows == nil {
			p.QuotaWindows = []QuotaWindowSpec{}
		}
	}
}

func (p *SubscriptionPlan) SerializeV2Fields() {
	if p == nil {
		return
	}
	p.NormalizeDefaults()
	if p.RouteGroups != nil {
		p.RouteGroups = NormalizeStringList(p.RouteGroups)
		if encoded, err := common.Marshal(p.RouteGroups); err == nil {
			p.RouteGroupsJSON = string(encoded)
		}
	} else if strings.TrimSpace(p.RouteGroupsJSON) == "" {
		if ug := strings.TrimSpace(p.UpgradeGroup); ug != "" {
			if encoded, err := common.Marshal([]string{ug}); err == nil {
				p.RouteGroupsJSON = string(encoded)
			}
		} else {
			p.RouteGroupsJSON = "[]"
		}
	}
	if p.AllowedModels != nil {
		p.AllowedModels = NormalizeStringList(p.AllowedModels)
		if encoded, err := common.Marshal(p.AllowedModels); err == nil {
			p.AllowedModelsJSON = string(encoded)
		}
	} else if strings.TrimSpace(p.AllowedModelsJSON) == "" {
		p.AllowedModelsJSON = "[]"
	}
	if p.QuotaWindows != nil {
		if encoded, err := common.Marshal(p.QuotaWindows); err == nil {
			p.QuotaWindowsJSON = string(encoded)
		}
	} else if strings.TrimSpace(p.QuotaWindowsJSON) == "" {
		p.QuotaWindowsJSON = "[]"
	}
}

// Subscription order (payment -> webhook -> create UserSubscription)
type SubscriptionOrder struct {
	Id                        int     `json:"id"`
	UserId                    int     `json:"user_id" gorm:"index"`
	PlanId                    int     `json:"plan_id" gorm:"index"`
	Money                     float64 `json:"money"`
	UpgradeFromSubscriptionId int     `json:"upgrade_from_subscription_id" gorm:"index;default:0"`
	UpgradeCreditAmount       float64 `json:"upgrade_credit_amount" gorm:"type:decimal(10,6);not null;default:0"`
	ActionType                string  `json:"action_type" gorm:"type:varchar(16);not null;default:'purchase'"`
	TargetSubscriptionId      int     `json:"target_subscription_id" gorm:"index;not null;default:0"`

	TradeNo         string `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod   string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider string `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Status          string `json:"status"`
	CreateTime      int64  `json:"create_time"`
	CompleteTime    int64  `json:"complete_time"`

	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
}

func (o *SubscriptionOrder) Insert() error {
	if o.CreateTime == 0 {
		o.CreateTime = common.GetTimestamp()
	}
	return DB.Create(o).Error
}

// InsertForCheckout commits the new order while the access control lock is held.
// Fulfillment honors orders accepted before archiving.
func (o *SubscriptionOrder) InsertForCheckout() error {
	if o.CreateTime == 0 {
		o.CreateTime = common.GetTimestamp()
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		var plan SubscriptionPlan
		if err := tx.Select("id", "scope_type", "route_groups_json", "upgrade_group", "downgrade_group").First(&plan, o.PlanId).Error; err != nil {
			return err
		}
		plan.HydrateV2Fields()
		if err := ValidateActiveRouteGroups(tx, plan.GroupBindings()); err != nil {
			return err
		}
		return tx.Create(o).Error
	})
}

func (o *SubscriptionOrder) Update() error {
	return DB.Save(o).Error
}

func GetSubscriptionOrderByTradeNo(tradeNo string) *SubscriptionOrder {
	if tradeNo == "" {
		return nil
	}
	var order SubscriptionOrder
	if err := DB.Where("trade_no = ?", tradeNo).First(&order).Error; err != nil {
		return nil
	}
	return &order
}

// User subscription instance
type UserSubscription struct {
	Id     int `json:"id"`
	UserId int `json:"user_id" gorm:"index;index:idx_user_sub_active,priority:1"`
	PlanId int `json:"plan_id" gorm:"index"`

	AmountTotal int64 `json:"amount_total" gorm:"type:bigint;not null;default:0"`
	AmountUsed  int64 `json:"amount_used" gorm:"type:bigint;not null;default:0"`
	// Price paid when this subscription was created. Older rows may be zero and
	// fall back to the current plan price during upgrade preview.
	PriceAmount float64 `json:"price_amount" gorm:"type:decimal(10,6);not null;default:0"`

	StartTime int64  `json:"start_time" gorm:"bigint"`
	EndTime   int64  `json:"end_time" gorm:"bigint;index;index:idx_user_sub_active,priority:3"`
	Status    string `json:"status" gorm:"type:varchar(32);index;index:idx_user_sub_active,priority:2"` // active/expired/cancelled

	Source string `json:"source" gorm:"type:varchar(32);default:'order'"` // order/admin

	LastResetTime int64 `json:"last_reset_time" gorm:"type:bigint;default:0"`
	NextResetTime int64 `json:"next_reset_time" gorm:"type:bigint;default:0;index"`

	UpgradeGroup  string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`
	PrevUserGroup string `json:"prev_user_group" gorm:"type:varchar(64);default:''"`

	// Downgrade target group on expiry (snapshot from plan; empty = revert to PrevUserGroup)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Whether wallet fallback is allowed after this subscription's quota is exhausted (snapshot from plan)
	AllowWalletOverflow bool `json:"allow_wallet_overflow"`

	// v2 entitlement & multi-window snapshots
	PlanGroupKey         string                   `json:"plan_group_key" gorm:"type:varchar(64);default:'';index"`
	TierLevel            int                      `json:"tier_level" gorm:"type:int;not null;default:0"`
	ScopeType            string                   `json:"scope_type" gorm:"type:varchar(24);not null;default:'all'"`
	RouteGroupsJSON      string                   `json:"-" gorm:"column:route_groups_json;type:text"`
	RouteGroups          []string                 `json:"route_groups" gorm:"-"`
	AllowedModelsJSON    string                   `json:"-" gorm:"column:allowed_models_json;type:text"`
	AllowedModels        []string                 `json:"allowed_models" gorm:"-"`
	ExhaustedPolicy      string                   `json:"exhausted_policy" gorm:"type:varchar(32);not null;default:'fallback_next_or_wallet'"`
	BillingRatioOverride *float64                 `json:"billing_ratio_override" gorm:"type:decimal(12,6)"`
	Windows              []UserSubscriptionWindow `json:"windows,omitempty" gorm:"-"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (s *UserSubscription) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	s.CreatedAt = now
	s.UpdatedAt = now
	s.SerializeV2Fields()
	return nil
}

func (s *UserSubscription) BeforeUpdate(tx *gorm.DB) error {
	s.UpdatedAt = common.GetTimestamp()
	s.SerializeV2Fields()
	return nil
}

func (s *UserSubscription) HydrateV2Fields() {
	if s == nil {
		return
	}
	if s.RouteGroups == nil {
		if strings.TrimSpace(s.RouteGroupsJSON) != "" {
			var groups []string
			if err := common.UnmarshalJsonStr(s.RouteGroupsJSON, &groups); err == nil {
				s.RouteGroups = NormalizeStringList(groups)
			}
		}
		if s.RouteGroups == nil {
			if ug := strings.TrimSpace(s.UpgradeGroup); ug != "" {
				s.RouteGroups = []string{ug}
			} else {
				s.RouteGroups = []string{}
			}
		}
	}
	if strings.TrimSpace(s.ScopeType) == "" {
		if len(s.RouteGroups) > 0 || strings.TrimSpace(s.UpgradeGroup) != "" {
			s.ScopeType = SubscriptionScopeRouteGroups
		} else {
			s.ScopeType = SubscriptionScopeAll
		}
	} else {
		s.ScopeType = NormalizeSubscriptionScopeType(s.ScopeType)
	}
	if s.AllowedModels == nil {
		if strings.TrimSpace(s.AllowedModelsJSON) != "" {
			var models []string
			if err := common.UnmarshalJsonStr(s.AllowedModelsJSON, &models); err == nil {
				s.AllowedModels = NormalizeStringList(models)
			}
		}
		if s.AllowedModels == nil {
			s.AllowedModels = []string{}
		}
	}
	if strings.TrimSpace(s.ExhaustedPolicy) == "" {
		if !s.AllowWalletOverflow {
			s.ExhaustedPolicy = SubscriptionExhaustedFallbackSubscriptionOnly
		} else {
			s.ExhaustedPolicy = SubscriptionExhaustedFallbackNextOrWallet
		}
	} else {
		s.ExhaustedPolicy = NormalizeSubscriptionExhaustedPolicy(s.ExhaustedPolicy)
	}
}

func (s *UserSubscription) SerializeV2Fields() {
	if s == nil {
		return
	}
	s.HydrateV2Fields()
	if encoded, err := common.Marshal(NormalizeStringList(s.RouteGroups)); err == nil {
		s.RouteGroupsJSON = string(encoded)
	}
	if encoded, err := common.Marshal(NormalizeStringList(s.AllowedModels)); err == nil {
		s.AllowedModelsJSON = string(encoded)
	}
}

type SubscriptionSummary struct {
	Subscription *UserSubscription `json:"subscription"`
	PlanTitle    string            `json:"plan_title,omitempty"`
	PlanPrice    float64           `json:"plan_price,omitempty"`
}

type SubscriptionUpgradePreview struct {
	TargetPlanId         int     `json:"target_plan_id"`
	TargetPlanTitle      string  `json:"target_plan_title"`
	TargetPrice          float64 `json:"target_price"`
	SourceSubscriptionId int     `json:"source_subscription_id"`
	SourcePlanId         int     `json:"source_plan_id"`
	SourcePlanTitle      string  `json:"source_plan_title"`
	SourcePrice          float64 `json:"source_price"`
	RemainingTimeRatio   float64 `json:"remaining_time_ratio"`
	RemainingQuotaRatio  float64 `json:"remaining_quota_ratio"`
	EffectiveRatio       float64 `json:"effective_ratio"`
	CreditAmount         float64 `json:"credit_amount"`
	PayableAmount        float64 `json:"payable_amount"`
	BalanceQuota         int     `json:"balance_quota"`
}

type SubscriptionResetResult struct {
	PlanId           int    `json:"plan_id"`
	MatchedCount     int    `json:"matched_count"`
	ResetCount       int    `json:"reset_count"`
	UserCount        int    `json:"user_count"`
	AdvanceResetTime bool   `json:"advance_reset_time"`
	PlanTitle        string `json:"-"`
	AffectedUserIds  []int  `json:"-"`
}

func calcPlanEndTime(start time.Time, plan *SubscriptionPlan) (int64, error) {
	if plan == nil {
		return 0, errors.New("plan is nil")
	}
	if plan.DurationValue <= 0 && plan.DurationUnit != SubscriptionDurationCustom {
		return 0, errors.New("duration_value must be > 0")
	}
	switch plan.DurationUnit {
	case SubscriptionDurationYear:
		return start.AddDate(plan.DurationValue, 0, 0).Unix(), nil
	case SubscriptionDurationMonth:
		return start.AddDate(0, plan.DurationValue, 0).Unix(), nil
	case SubscriptionDurationDay:
		return start.Add(time.Duration(plan.DurationValue) * 24 * time.Hour).Unix(), nil
	case SubscriptionDurationHour:
		return start.Add(time.Duration(plan.DurationValue) * time.Hour).Unix(), nil
	case SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 {
			return 0, errors.New("custom_seconds must be > 0")
		}
		return start.Add(time.Duration(plan.CustomSeconds) * time.Second).Unix(), nil
	default:
		return 0, fmt.Errorf("invalid duration_unit: %s", plan.DurationUnit)
	}
}

func NormalizeResetPeriod(period string) string {
	switch strings.TrimSpace(period) {
	case SubscriptionResetDaily, SubscriptionResetWeekly, SubscriptionResetMonthly, SubscriptionResetCustom:
		return strings.TrimSpace(period)
	default:
		return SubscriptionResetNever
	}
}

func calcNextResetTime(base time.Time, plan *SubscriptionPlan, endUnix int64) int64 {
	if plan == nil {
		return 0
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	if period == SubscriptionResetNever {
		return 0
	}
	var next time.Time
	switch period {
	case SubscriptionResetDaily:
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, 1)
	case SubscriptionResetWeekly:
		// Align to next Monday 00:00
		weekday := int(base.Weekday()) // Sunday=0
		// Convert to Monday=1..Sunday=7
		if weekday == 0 {
			weekday = 7
		}
		daysUntil := 8 - weekday
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, daysUntil)
	case SubscriptionResetMonthly:
		// Align to first day of next month 00:00
		next = time.Date(base.Year(), base.Month(), 1, 0, 0, 0, 0, base.Location()).
			AddDate(0, 1, 0)
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 {
			return 0
		}
		next = base.Add(time.Duration(plan.QuotaResetCustomSeconds) * time.Second)
	default:
		return 0
	}
	if endUnix > 0 && next.Unix() > endUnix {
		return 0
	}
	return next.Unix()
}

func GetSubscriptionPlanById(id int) (*SubscriptionPlan, error) {
	return getSubscriptionPlanByIdTx(nil, id)
}

func getSubscriptionPlanByIdTx(tx *gorm.DB, id int) (*SubscriptionPlan, error) {
	if id <= 0 {
		return nil, errors.New("invalid plan id")
	}
	key := subscriptionPlanCacheKey(id)
	if key != "" {
		if cached, found, err := getSubscriptionPlanCache().Get(key); err == nil && found {
			cached.NormalizeDefaults()
			cached.HydrateV2Fields()
			return &cached, nil
		}
	}
	if tx == nil {
		tx = DB
	}
	plan, err := loadSubscriptionPlan(tx, id)
	if err != nil {
		return nil, err
	}
	_ = getSubscriptionPlanCache().SetWithTTL(key, *plan, subscriptionPlanCacheTTL())
	return plan, nil
}

// Binding transactions read the plan directly while holding the group lock.
// A cache entry can outlive a concurrent update to a plan's groups.
func loadSubscriptionPlan(tx *gorm.DB, id int) (*SubscriptionPlan, error) {
	var plan SubscriptionPlan
	if err := tx.First(&plan, id).Error; err != nil {
		return nil, err
	}
	plan.NormalizeDefaults()
	plan.HydrateV2Fields()
	return &plan, nil
}

// ValidatePrerequisite runs in the plan write transaction. Lock plans in ID order
// so concurrent edits cannot create a cycle across two previously valid paths.
func (p *SubscriptionPlan) ValidatePrerequisite(tx *gorm.DB) error {
	if p.RequiredPlanId == 0 {
		return nil
	}
	var plans []SubscriptionPlan
	if err := lockForUpdate(tx).Select("id", "required_plan_id").Order("id").Find(&plans).Error; err != nil {
		return err
	}
	parents := make(map[int]int, len(plans))
	for _, plan := range plans {
		parents[plan.Id] = plan.RequiredPlanId
	}
	seen := map[int]bool{p.Id: true}
	for id := p.RequiredPlanId; id != 0; {
		next, exists := parents[id]
		if !exists || seen[id] {
			return common.NewMessage("Invalid prerequisite plan")
		}
		seen[id] = true
		id = next
	}
	return nil
}

func (p *SubscriptionPlan) GroupBindings() []string {
	if p == nil {
		return nil
	}
	p.HydrateV2Fields()
	if NormalizeSubscriptionScopeType(p.ScopeType) == SubscriptionScopeRouteGroups && len(p.RouteGroups) > 0 {
		return AddedGroups([]string{"default"}, p.RouteGroups)
	}
	return AddedGroups([]string{"default"}, []string{strings.TrimSpace(p.UpgradeGroup), strings.TrimSpace(p.DowngradeGroup)})
}

// CheckPurchasePrerequisite checks eligibility when the user starts checkout.
// An already paid order must still be fulfilled if its prerequisite has since expired.
func (p *SubscriptionPlan) CheckPurchasePrerequisite(tx *gorm.DB, userId int) error {
	if p == nil || p.RequiredPlanId == 0 {
		return nil
	}
	if tx == nil {
		tx = DB
	}
	now := dbTimestamp(tx)
	var count int64
	if err := tx.Model(&UserSubscription{}).Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, p.RequiredPlanId, "active", now).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		label := fmt.Sprintf("#%d", p.RequiredPlanId)
		if reqPlan, err := getSubscriptionPlanByIdTx(tx, p.RequiredPlanId); err == nil && reqPlan != nil && strings.TrimSpace(reqPlan.Title) != "" {
			label = strings.TrimSpace(reqPlan.Title)
		}
		return common.NewMessage("Requires active plan {{plan}}", map[string]any{"plan": label})
	}
	return nil
}

const activeSubscriptionGroupsCacheTTL = 60 * time.Second

type activeSubscriptionGroupGrant struct {
	Group   string `json:"group"`
	EndTime int64  `json:"end_time"`
}

func activeSubscriptionGroupsCacheKey(userId int) string {
	return fmt.Sprintf("user_sub_groups:%d", userId)
}

func InvalidateActiveSubscriptionGroupsCache(userId int) {
	if userId <= 0 || !common.RedisEnabled || common.RDB == nil {
		return
	}
	if err := common.RedisDelKey(activeSubscriptionGroupsCacheKey(userId)); err != nil {
		common.SysLog(common.LogText("failed to invalidate active subscription groups cache for user %d: %s", userId, err.Error()))
	}
}

func extractActiveSubscriptionGroups(grants []activeSubscriptionGroupGrant, now int64) []string {
	if len(grants) == 0 {
		return []string{}
	}
	seen := make(map[string]struct{}, len(grants))
	groups := make([]string, 0, len(grants))
	for _, grant := range grants {
		if grant.EndTime <= now {
			continue
		}
		group := strings.TrimSpace(grant.Group)
		if group == "" {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		groups = append(groups, group)
	}
	return groups
}

func ActiveSubscriptionGroups(userId int) ([]string, error) {
	if userId <= 0 || DB == nil {
		return []string{}, nil
	}
	now := common.GetTimestamp()
	if common.RedisEnabled && common.RDB != nil {
		if raw, err := common.RedisGet(activeSubscriptionGroupsCacheKey(userId)); err == nil {
			var grants []activeSubscriptionGroupGrant
			if jsonErr := json.Unmarshal([]byte(raw), &grants); jsonErr == nil {
				return extractActiveSubscriptionGroups(grants, now), nil
			}
		}
	}
	var subs []UserSubscription
	if err := DB.Model(&UserSubscription{}).
		Select("scope_type, route_groups_json, upgrade_group, end_time").
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Find(&subs).Error; err != nil {
		return nil, err
	}
	maxEndByGroup := make(map[string]int64, len(subs))
	order := make([]string, 0, len(subs))
	for i := range subs {
		subs[i].HydrateV2Fields()
		if subs[i].EndTime <= now || subs[i].ScopeType != SubscriptionScopeRouteGroups {
			continue
		}
		for _, group := range subs[i].RouteGroups {
			group = strings.TrimSpace(group)
			if group == "" {
				continue
			}
			if prevEnd, exists := maxEndByGroup[group]; !exists {
				order = append(order, group)
				maxEndByGroup[group] = subs[i].EndTime
			} else if subs[i].EndTime > prevEnd {
				maxEndByGroup[group] = subs[i].EndTime
			}
		}
	}
	grants := make([]activeSubscriptionGroupGrant, 0, len(order))
	groups := make([]string, 0, len(order))
	for _, group := range order {
		grants = append(grants, activeSubscriptionGroupGrant{
			Group:   group,
			EndTime: maxEndByGroup[group],
		})
		groups = append(groups, group)
	}
	if common.RedisEnabled && common.RDB != nil {
		if encoded, err := json.Marshal(grants); err == nil {
			if setErr := common.RedisSet(activeSubscriptionGroupsCacheKey(userId), string(encoded), activeSubscriptionGroupsCacheTTL); setErr != nil {
				common.SysLog(common.LogText("failed to cache active subscription groups for user %d: %s", userId, setErr.Error()))
			}
		}
	}
	return groups, nil
}

func CountUserSubscriptionsByPlan(userId int, planId int) (int64, error) {
	if userId <= 0 || planId <= 0 {
		return 0, errors.New("invalid userId or planId")
	}
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, planId).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func getUserGroupByIdTx(tx *gorm.DB, userId int) (string, error) {
	if userId <= 0 {
		return "", errors.New("invalid userId")
	}
	if tx == nil {
		tx = DB
	}
	var group string
	if err := lockForUpdate(tx).Model(&User{}).Where("id = ?", userId).Select(commonGroupCol).Find(&group).Error; err != nil {
		return "", err
	}
	return group, nil
}

func downgradeUserGroupForSubscriptionTx(tx *gorm.DB, sub *UserSubscription) (string, error) {
	if tx == nil || sub == nil {
		return "", errors.New("invalid downgrade args")
	}
	if sub.Status != "active" {
		return "", nil
	}
	downgradeGroup := strings.TrimSpace(sub.DowngradeGroup)
	upgradeGroup := strings.TrimSpace(sub.UpgradeGroup)
	prevGroup := strings.TrimSpace(sub.PrevUserGroup)
	// Nothing to do if neither an explicit downgrade target nor an upgrade snapshot exists.
	if downgradeGroup == "" && upgradeGroup == "" {
		return "", nil
	}
	currentGroup, err := getUserGroupByIdTx(tx, sub.UserId)
	if err != nil {
		return "", err
	}
	currentGroup = strings.TrimSpace(currentGroup)
	// Remove this grant from the chain in purchase order. If a newer grant
	// replaced it, transfer the fallback instead of changing the current group.
	var successor UserSubscription
	remaining := tx.Model(&UserSubscription{}).Where("user_id = ? AND status = ? AND upgrade_group <> ''", sub.UserId, "active")
	res := remaining.Session(&gorm.Session{}).Where("id > ?", sub.Id).Order("id asc").Limit(1).Find(&successor)
	if res.Error != nil {
		return "", res.Error
	}
	target := downgradeGroup
	if target == "" {
		target = prevGroup
		if target == "" {
			target = upgradeGroup
		} // The user already held this group at purchase.
	}
	if res.RowsAffected > 0 {
		succPrev := strings.TrimSpace(successor.PrevUserGroup)
		succUpgrade := strings.TrimSpace(successor.UpgradeGroup)
		if upgradeGroup != "" && (succPrev == upgradeGroup || (succPrev == "" && succUpgrade == upgradeGroup)) {
			return "", tx.Model(&successor).Update("prev_user_group", target).Error
		}
		return "", nil
	}
	if currentGroup != upgradeGroup && downgradeGroup == "" {
		return "", nil
	}
	var previous UserSubscription
	res = remaining.Session(&gorm.Session{}).Where("id < ?", sub.Id).Order("id desc").Limit(1).Find(&previous)
	if res.Error != nil {
		return "", res.Error
	}
	if res.RowsAffected > 0 {
		if currentGroup != upgradeGroup {
			return "", nil
		}
		prevUpgrade := strings.TrimSpace(previous.UpgradeGroup)
		if prevGroup == prevUpgrade || (prevGroup == "" && upgradeGroup == prevUpgrade) {
			target = prevUpgrade
		}
	}
	if target == "" || target == currentGroup {
		return "", nil
	}
	if err := tx.Model(&User{}).Where("id = ?", sub.UserId).
		Update("group", target).Error; err != nil {
		return "", err
	}
	return target, nil
}

// expireUserDueSubscriptionsTx expires all due active subscriptions for userId
// (excluding excludeSubId if > 0) and splices group downgrades in expiry order.
// Caller must already hold the users row lock for userId.
func expireUserDueSubscriptionsTx(tx *gorm.DB, userId int, now int64, excludeSubId int) (expiredCount int, cacheGroup string, hadUpgradeGroup bool, err error) {
	if tx == nil {
		return 0, "", false, errors.New("tx is nil")
	}
	if userId <= 0 {
		return 0, "", false, errors.New("invalid userId")
	}
	var activeSubs []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND status = ?", userId, "active").
		Order("id asc").
		Find(&activeSubs).Error; err != nil {
		return 0, "", false, err
	}
	var due []UserSubscription
	for _, sub := range activeSubs {
		if excludeSubId > 0 && sub.Id == excludeSubId {
			continue
		}
		if sub.EndTime > 0 && sub.EndTime <= now {
			due = append(due, sub)
		}
	}
	if len(due) == 0 {
		return 0, "", false, nil
	}
	sort.Slice(due, func(i, j int) bool {
		if due[i].EndTime != due[j].EndTime {
			return due[i].EndTime < due[j].EndTime
		}
		return due[i].Id < due[j].Id
	})
	for _, item := range due {
		var freshSub UserSubscription
		if err := tx.Where("id = ?", item.Id).First(&freshSub).Error; err != nil {
			return expiredCount, cacheGroup, hadUpgradeGroup, err
		}
		if freshSub.Status != "active" {
			continue
		}
		freshSub.HydrateV2Fields()
		if len(freshSub.RouteGroups) > 0 || strings.TrimSpace(freshSub.UpgradeGroup) != "" {
			hadUpgradeGroup = true
		}
		if err := tx.Model(&freshSub).Update("status", "expired").Error; err != nil {
			return expiredCount, cacheGroup, hadUpgradeGroup, err
		}
		expiredCount++
	}
	return expiredCount, cacheGroup, hadUpgradeGroup, nil
}

func checkPlanMaxPurchaseTx(tx *gorm.DB, userId int, plan *SubscriptionPlan) error {
	if plan == nil || plan.MaxPurchasePerUser <= 0 {
		return nil
	}
	var count int64
	if err := tx.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, plan.Id).
		Count(&count).Error; err != nil {
		return err
	}
	if count >= int64(plan.MaxPurchasePerUser) {
		return common.NewMessage("Purchase limit for this plan has been reached")
	}
	return nil
}

// The caller holds the group binding lock before acquiring account or subscription locks.
func createUserSubscriptionFromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string, checkPrerequisite bool) (*UserSubscription, error) {
	if tx == nil {
		return nil, errors.New("tx is nil")
	}
	if plan == nil || plan.Id == 0 {
		return nil, errors.New("invalid plan")
	}
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	if groups := plan.GroupBindings(); len(groups) > 0 {
		if source == "order" {
			cfg, err := ReadGroupConfiguration(lockForUpdate(tx))
			if err != nil {
				return nil, err
			}
			for _, group := range groups {
				if _, exists := cfg.Ratios[group]; !exists {
					return nil, common.NewMessage("Group does not exist")
				}
			}
		} else if err := ValidateNewGroupBindings(tx, groups); err != nil {
			return nil, err
		}
	}
	if checkPrerequisite {
		if err := plan.CheckPurchasePrerequisite(tx, userId); err != nil {
			return nil, err
		}
	}
	if err := checkPlanMaxPurchaseTx(tx, userId, plan); err != nil {
		return nil, err
	}
	nowUnix := dbTimestamp(tx)
	now := time.Unix(nowUnix, 0)
	endUnix, err := calcPlanEndTime(now, plan)
	if err != nil {
		return nil, err
	}
	resetBase := now
	nextReset := calcNextResetTime(resetBase, plan, endUnix)
	lastReset := int64(0)
	if nextReset > 0 {
		lastReset = now.Unix()
	}
	upgradeGroup := strings.TrimSpace(plan.UpgradeGroup)
	prevGroup := ""
	if upgradeGroup != "" {
		currentGroup, err := getUserGroupByIdTx(tx, userId)
		if err != nil {
			return nil, err
		}
		if currentGroup != upgradeGroup {
			prevGroup = currentGroup
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", upgradeGroup).Error; err != nil {
				return nil, err
			}
		}
	}
	allowWalletOverflow := true
	if plan.AllowWalletOverflow != nil {
		allowWalletOverflow = *plan.AllowWalletOverflow
	}
	sub := &UserSubscription{
		UserId:              userId,
		PlanId:              plan.Id,
		AmountTotal:         plan.TotalAmount,
		AmountUsed:          0,
		PriceAmount:         plan.PriceAmount,
		StartTime:           now.Unix(),
		EndTime:             endUnix,
		Status:              "active",
		Source:              source,
		LastResetTime:       lastReset,
		NextResetTime:       nextReset,
		UpgradeGroup:        upgradeGroup,
		PrevUserGroup:       prevGroup,
		DowngradeGroup:      strings.TrimSpace(plan.DowngradeGroup),
		AllowWalletOverflow: allowWalletOverflow,
		CreatedAt:           common.GetTimestamp(),
		UpdatedAt:           common.GetTimestamp(),
	}
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	return sub, nil
}

func refreshSubscriptionUserGroupCache(userId int, operation string) {
	if err := RefreshUserGroupCache(userId); err != nil {
		common.SysError(common.LogText("failed to refresh user group cache after %s for user %d: %v", operation, userId, err))
	}
}

// Complete a subscription order (idempotent). Creates a UserSubscription snapshot from the plan.
// expectedPaymentProvider guards against cross-gateway callback attacks (empty skips the check).
// actualPaymentMethod updates the order's PaymentMethod to reflect the real payment type used (empty skips update).
func CompleteSubscriptionOrder(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string) error {
	return CompleteSubscriptionOrderV2(tradeNo, providerPayload, expectedPaymentProvider, actualPaymentMethod)
}

func upsertSubscriptionTopUpWithAmountTx(tx *gorm.DB, order *SubscriptionOrder, amount int64) error {
	if tx == nil || order == nil {
		return errors.New("invalid subscription order")
	}
	now := common.GetTimestamp()
	var topup TopUp
	if err := tx.Where("trade_no = ?", order.TradeNo).First(&topup).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			topup = TopUp{
				UserId:        order.UserId,
				Amount:        amount,
				Money:         order.Money,
				TradeNo:       order.TradeNo,
				PaymentMethod: order.PaymentMethod,
				CreateTime:    order.CreateTime,
				CompleteTime:  now,
				Status:        common.TopUpStatusSuccess,
			}
			return tx.Create(&topup).Error
		}
		return err
	}
	topup.Money = order.Money
	if amount > 0 {
		topup.Amount = amount
	}
	if topup.PaymentMethod == "" {
		topup.PaymentMethod = order.PaymentMethod
	} else if topup.PaymentMethod != order.PaymentMethod {
		return ErrPaymentMethodMismatch
	}
	if topup.CreateTime == 0 {
		topup.CreateTime = order.CreateTime
	}
	topup.CompleteTime = now
	topup.Status = common.TopUpStatusSuccess
	return tx.Save(&topup).Error
}

func ExpireSubscriptionOrder(tradeNo string, expectedPaymentProvider string) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			return ErrSubscriptionOrderNotFound
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status != common.TopUpStatusPending {
			return nil
		}
		order.Status = common.TopUpStatusExpired
		order.CompleteTime = common.GetTimestamp()
		return tx.Save(&order).Error
	})
}

// Admin bind (no payment). Creates a UserSubscription from a plan without mutating users.group.
func AdminBindSubscription(userId int, planId int, sourceNote string) (*common.Message, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		plan, err := loadSubscriptionPlan(tx, planId)
		if err != nil {
			return err
		}
		var userRow User
		if err := lockForUpdate(tx).Select("id").Where("id = ?", userId).First(&userRow).Error; err != nil {
			return err
		}
		now := dbTimestamp(tx)
		if _, _, _, err := expireUserDueSubscriptionsTx(tx, userId, now, 0); err != nil {
			return err
		}
		_, err = createUserSubscriptionV2FromPlanTx(tx, userId, plan, "admin", false)
		return err
	})
	if err != nil {
		return nil, err
	}
	InvalidateActiveSubscriptionGroupsCache(userId)
	return nil, nil
}

func calcSubscriptionBalanceQuota(priceAmount float64) (int, error) {
	if priceAmount <= 0 {
		return 0, nil
	}
	if common.QuotaPerUnit <= 0 {
		return 0, common.NewMessage("Quota unit is misconfigured")
	}
	quota := decimal.NewFromFloat(priceAmount).
		Mul(decimal.NewFromFloat(common.QuotaPerUnit)).
		Ceil()
	return common.WalletQuotaFromDecimalStrict(quota)
}

func clampDecimalRatio(v decimal.Decimal) decimal.Decimal {
	one := decimal.NewFromInt(1)
	if v.IsNegative() {
		return decimal.Zero
	}
	if v.GreaterThan(one) {
		return one
	}
	return v
}

func calculateSubscriptionUpgradeQuote(sourceSub *UserSubscription, sourcePrice float64, targetPrice float64, now int64) (timeRatio decimal.Decimal, quotaRatio decimal.Decimal, effectiveRatio decimal.Decimal, credit decimal.Decimal, payable decimal.Decimal) {
	timeRatio = decimal.Zero
	totalDuration := sourceSub.EndTime - sourceSub.StartTime
	if totalDuration > 0 {
		remainingTime := sourceSub.EndTime - now
		if remainingTime > 0 {
			timeRatio = clampDecimalRatio(decimal.NewFromInt(remainingTime).Div(decimal.NewFromInt(totalDuration)))
		}
	}

	quotaRatio = decimal.NewFromInt(1)
	effectiveRatio = timeRatio
	if sourceSub.AmountTotal > 0 {
		remainingQuota := max(sourceSub.AmountTotal-sourceSub.AmountUsed, 0)
		quotaRatio = clampDecimalRatio(decimal.NewFromInt(remainingQuota).Div(decimal.NewFromInt(sourceSub.AmountTotal)))
		effectiveRatio = decimal.Min(timeRatio, quotaRatio)
	}

	sourcePriceDec := decimal.NewFromFloat(sourcePrice)
	targetPriceDec := decimal.NewFromFloat(targetPrice)
	credit = sourcePriceDec.Mul(effectiveRatio).RoundFloor(2)
	if credit.IsNegative() {
		credit = decimal.Zero
	}
	if credit.GreaterThan(sourcePriceDec) {
		credit = sourcePriceDec
	}
	if credit.GreaterThan(targetPriceDec) {
		credit = targetPriceDec
	}
	payable = targetPriceDec.Sub(credit)
	if payable.IsNegative() {
		payable = decimal.Zero
	}
	return
}

func PreviewSubscriptionUpgrade(userId int, targetPlanId int, sourceSubscriptionId int) (*SubscriptionUpgradePreview, error) {
	if userId <= 0 || targetPlanId <= 0 || sourceSubscriptionId <= 0 {
		return nil, errors.New("invalid parameters")
	}
	targetPlan, err := GetSubscriptionPlanById(targetPlanId)
	if err != nil {
		return nil, err
	}
	now := GetDBTimestamp()
	return PreviewSubscriptionUpgradeTx(DB, userId, targetPlan, sourceSubscriptionId, now)
}

func PreviewSubscriptionUpgradeTx(tx *gorm.DB, userId int, targetPlan *SubscriptionPlan, sourceSubscriptionId int, now int64) (*SubscriptionUpgradePreview, error) {
	if tx == nil {
		tx = DB
	}
	if now <= 0 {
		now = dbTimestamp(tx)
	}
	if userId <= 0 || sourceSubscriptionId <= 0 {
		return nil, errors.New("invalid parameters")
	}
	if targetPlan == nil || targetPlan.Id <= 0 {
		return nil, errors.New("invalid plan")
	}
	if !targetPlan.Enabled {
		return nil, common.NewMessage("Subscription plan is not enabled")
	}
	if targetPlan.PriceAmount < 0 {
		return nil, common.NewMessage("Price cannot be negative")
	}
	if err := targetPlan.CheckPurchasePrerequisite(tx, userId); err != nil {
		return nil, err
	}
	if err := checkPlanMaxPurchaseTx(tx, userId, targetPlan); err != nil {
		return nil, err
	}
	var sourceSub UserSubscription
	if err := tx.Where("id = ? AND user_id = ?", sourceSubscriptionId, userId).First(&sourceSub).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.NewMessage("Source subscription not found")
		}
		return nil, err
	}
	if sourceSub.Status != "active" || sourceSub.EndTime <= now {
		return nil, common.NewMessage("Source subscription is not active")
	}
	if sourceSub.PlanId == targetPlan.Id {
		return nil, common.NewMessage("Cannot upgrade to the same subscription plan")
	}
	sourcePlan, err := getSubscriptionPlanByIdTx(tx, sourceSub.PlanId)
	if err != nil {
		return nil, err
	}
	sourcePrice := sourceSub.PriceAmount
	if sourcePrice <= 0 {
		sourcePrice = sourcePlan.PriceAmount
	}
	if sourcePrice <= 0 || targetPlan.PriceAmount <= sourcePrice {
		return nil, common.NewMessage("Target plan price must be higher than current subscription plan")
	}

	timeRatio, quotaRatio, effectiveRatio, creditDec, payableDec := calculateSubscriptionUpgradeQuote(&sourceSub, sourcePrice, targetPlan.PriceAmount, now)
	payableFloat := payableDec.InexactFloat64()
	balanceQuota, err := calcSubscriptionBalanceQuota(payableFloat)
	if err != nil {
		return nil, err
	}

	return &SubscriptionUpgradePreview{
		TargetPlanId:         targetPlan.Id,
		TargetPlanTitle:      targetPlan.Title,
		TargetPrice:          targetPlan.PriceAmount,
		SourceSubscriptionId: sourceSub.Id,
		SourcePlanId:         sourcePlan.Id,
		SourcePlanTitle:      sourcePlan.Title,
		SourcePrice:          sourcePrice,
		RemainingTimeRatio:   timeRatio.InexactFloat64(),
		RemainingQuotaRatio:  quotaRatio.InexactFloat64(),
		EffectiveRatio:       effectiveRatio.InexactFloat64(),
		CreditAmount:         creditDec.InexactFloat64(),
		PayableAmount:        payableFloat,
		BalanceQuota:         balanceQuota,
	}, nil
}

// PurchaseSubscriptionWithBalance creates a subscription by deducting the user's wallet quota.
func PurchaseSubscriptionWithBalance(userId int, planId int) error {
	return PurchaseSubscriptionWithBalanceUpgrade(userId, planId, 0)
}

// PurchaseSubscriptionWithBalanceUpgrade purchases a subscription with wallet quota,
// optionally upgrading from an existing active subscription with prorated credit.
func PurchaseSubscriptionWithBalanceUpgrade(userId int, planId int, upgradeFromSubscriptionId int) error {
	action := ""
	if upgradeFromSubscriptionId > 0 {
		action = SubscriptionActionUpgrade
	}
	return PurchaseSubscriptionWithBalanceV2(userId, planId, action, upgradeFromSubscriptionId)
}

// GetAllActiveUserSubscriptions returns all active subscriptions for a user.
func GetAllActiveUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var subs []UserSubscription
	err := DB.Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

// SubscriptionMatchesGroup reports whether a subscription bound to upgradeGroup
// matches requestGroup. Empty upgradeGroup matches any group.
func SubscriptionMatchesGroup(upgradeGroup string, requestGroup string) bool {
	subGroup := strings.TrimSpace(upgradeGroup)
	if subGroup == "" {
		return true
	}
	return strings.TrimSpace(requestGroup) == subGroup
}

// HasActiveUserSubscription returns whether the user has any active subscription.
// This is a lightweight existence check to avoid heavy pre-consume transactions.
func HasActiveUserSubscription(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// HasActiveUserSubscriptionForGroup returns whether the user has an active
// subscription whose upgrade_group matches group (or is universal).
func HasActiveUserSubscriptionForGroup(userId int, group string) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var subs []UserSubscription
	if err := DB.Model(&UserSubscription{}).
		Select("scope_type, route_groups_json, allowed_models_json, upgrade_group").
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Find(&subs).Error; err != nil {
		return false, err
	}
	for i := range subs {
		subs[i].HydrateV2Fields()
		if SubscriptionMatchesScope(subs[i].ScopeType, subs[i].RouteGroups, nil, group, "") {
			return true, nil
		}
	}
	return false, nil
}

// UserActiveSubscriptionsAllowWalletOverflow returns whether wallet balance may be used
// after the user's subscription quota is exhausted. A single active subscription that
// disallows wallet overflow (allow_wallet_overflow = false) blocks the fallback.
func UserActiveSubscriptionsAllowWalletOverflow(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var strictCount int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND status = ? AND end_time > ? AND allow_wallet_overflow = ?",
			userId, "active", now, false).
		Count(&strictCount).Error; err != nil {
		return false, err
	}
	return strictCount == 0, nil
}

// UserActiveSubscriptionsAllowWalletOverflowForGroup returns whether wallet balance
// may be used after subscription quota is exhausted for requests using group.
// Only active subscriptions matching group are considered.
func UserActiveSubscriptionsAllowWalletOverflowForGroup(userId int, group string) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var subs []UserSubscription
	if err := DB.Model(&UserSubscription{}).
		Select("scope_type, route_groups_json, upgrade_group, exhausted_policy, allow_wallet_overflow").
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Find(&subs).Error; err != nil {
		return false, err
	}
	for i := range subs {
		subs[i].HydrateV2Fields()
		if subs[i].ExhaustedPolicy == SubscriptionExhaustedFallbackNextOrWallet {
			continue
		}
		if SubscriptionMatchesScope(subs[i].ScopeType, subs[i].RouteGroups, nil, group, "") {
			return false, nil
		}
	}
	return true, nil
}

// GetAllUserSubscriptions returns all subscriptions (active and expired) for a user.
func GetAllUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	var subs []UserSubscription
	err := DB.Where("user_id = ?", userId).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

func buildSubscriptionSummaries(subs []UserSubscription) []SubscriptionSummary {
	if len(subs) == 0 {
		return []SubscriptionSummary{}
	}
	windowsBySub := hydrateSubscriptionWindowsReadOnly(subs, common.GetTimestamp())
	planCache := make(map[int]*SubscriptionPlan, len(subs))
	result := make([]SubscriptionSummary, 0, len(subs))
	for _, sub := range subs {
		subCopy := sub
		subCopy.HydrateV2Fields()
		subCopy.Windows = windowsBySub[subCopy.Id]
		summary := SubscriptionSummary{
			Subscription: &subCopy,
		}
		if sub.PlanId > 0 {
			plan, cached := planCache[sub.PlanId]
			if !cached {
				if loaded, err := getSubscriptionPlanByIdTx(nil, sub.PlanId); err == nil && loaded != nil {
					plan = loaded
				}
				planCache[sub.PlanId] = plan
			}
			if plan != nil {
				summary.PlanTitle = plan.Title
				summary.PlanPrice = plan.PriceAmount
			}
		}
		result = append(result, summary)
	}
	return result
}

// AdminInvalidateUserSubscription marks a user subscription as cancelled and ends it immediately without mutating users.group.
func AdminInvalidateUserSubscription(userSubscriptionId int) (*common.Message, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	var lookup UserSubscription
	if err := DB.Select("id", "user_id").Where("id = ?", userSubscriptionId).First(&lookup).Error; err != nil {
		return nil, err
	}
	userId := lookup.UserId
	err := DB.Transaction(func(tx *gorm.DB) error {
		now := dbTimestamp(tx)
		if userId > 0 {
			if _, err := getUserGroupByIdTx(tx, userId); err != nil {
				return err
			}
			if _, _, _, err := expireUserDueSubscriptionsTx(tx, userId, now, userSubscriptionId); err != nil {
				return err
			}
		}
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		if sub.Status != "active" {
			return nil
		}
		return tx.Model(&UserSubscription{}).Where("id = ?", sub.Id).Updates(map[string]any{
			"status":     "cancelled",
			"end_time":   now,
			"updated_at": now,
		}).Error
	})
	if err != nil {
		return nil, err
	}
	if userId > 0 {
		InvalidateActiveSubscriptionGroupsCache(userId)
	}
	return nil, nil
}

// AdminDeleteUserSubscription hard-deletes a user subscription and its windows without mutating users.group.
func AdminDeleteUserSubscription(userSubscriptionId int) (*common.Message, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	var lookup UserSubscription
	if err := DB.Select("id", "user_id").Where("id = ?", userSubscriptionId).First(&lookup).Error; err != nil {
		return nil, err
	}
	userId := lookup.UserId
	err := DB.Transaction(func(tx *gorm.DB) error {
		now := dbTimestamp(tx)
		if userId > 0 {
			if _, err := getUserGroupByIdTx(tx, userId); err != nil {
				return err
			}
			if _, _, _, err := expireUserDueSubscriptionsTx(tx, userId, now, userSubscriptionId); err != nil {
				return err
			}
		}
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&UserSubscriptionWindow{}) {
			if err := tx.Where("user_subscription_id = ?", userSubscriptionId).Delete(&UserSubscriptionWindow{}).Error; err != nil {
				return err
			}
		}
		return tx.Where("id = ?", userSubscriptionId).Delete(&UserSubscription{}).Error
	})
	if err != nil {
		return nil, err
	}
	if userId > 0 {
		InvalidateActiveSubscriptionGroupsCache(userId)
	}
	return nil, nil
}

func resetUserSubscriptionTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, advanceResetTime bool) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	sub.AmountUsed = 0
	if advanceResetTime {
		nextReset := calcNextResetTime(time.Unix(now, 0), plan, sub.EndTime)
		sub.NextResetTime = nextReset
		if nextReset > 0 {
			sub.LastResetTime = now
		} else {
			sub.LastResetTime = 0
		}
	}
	if err := tx.Save(sub).Error; err != nil {
		return err
	}
	if tx.Migrator().HasTable(&UserSubscriptionWindow{}) {
		var windows []UserSubscriptionWindow
		if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Order("window_key asc").Find(&windows).Error; err != nil {
			return err
		}
		for i := range windows {
			w := &windows[i]
			w.QuotaUsed = 0
			w.ResetRevision++
			if advanceResetTime {
				switch w.ResetMode {
				case SubscriptionWindowResetFromFirstUse:
					w.WindowStartAt = 0
					w.WindowResetAt = 0
				case SubscriptionWindowResetCalendar:
					w.WindowStartAt, w.WindowResetAt = calendarWindowBounds(w.WindowType, time.Unix(now, 0))
				case SubscriptionWindowResetFixedInterval:
					w.WindowStartAt = now
					w.WindowResetAt = now + w.DurationSeconds
				}
			}
			w.UpdatedAt = now
			if err := tx.Save(w).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func buildSubscriptionResetResult(plan *SubscriptionPlan, subs []UserSubscription, advanceResetTime bool) *SubscriptionResetResult {
	userIds := make([]int, 0, len(subs))
	seenUsers := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if _, ok := seenUsers[sub.UserId]; ok {
			continue
		}
		seenUsers[sub.UserId] = struct{}{}
		userIds = append(userIds, sub.UserId)
	}
	return &SubscriptionResetResult{
		PlanId:           plan.Id,
		MatchedCount:     len(subs),
		ResetCount:       len(subs),
		UserCount:        len(userIds),
		AdvanceResetTime: advanceResetTime,
		PlanTitle:        plan.Title,
		AffectedUserIds:  userIds,
	}
}

func adminResetUserSubscriptionsByPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return nil, common.NewMessage("This user has no active subscription to this plan")
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func adminResetPlanSubscriptionsTx(tx *gorm.DB, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("plan_id = ? AND status = ? AND end_time > ?", plan.Id, "active", now).
		Order("user_id asc, end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func AdminResetUserSubscriptionsByPlan(userId int, planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetUserSubscriptionsByPlanTx(tx, userId, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func AdminResetPlanSubscriptions(planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if planId <= 0 {
		return nil, errors.New("invalid planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetPlanSubscriptionsTx(tx, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

type SubscriptionPreConsumeResult struct {
	UserSubscriptionId int
	PreConsumed        int64
	AmountTotal        int64
	AmountUsedBefore   int64
	AmountUsedAfter    int64
	UpgradeGroup       string
}

// ExpireDueSubscriptions marks expired subscriptions and handles group downgrade.
func ExpireDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("status = ? AND end_time > 0 AND end_time <= ?", "active", now).
		Order("end_time asc, id asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	expiredCount := 0
	userIds := make([]int, 0, len(subs))
	seenUsers := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if sub.UserId > 0 {
			if _, ok := seenUsers[sub.UserId]; !ok {
				seenUsers[sub.UserId] = struct{}{}
				userIds = append(userIds, sub.UserId)
			}
		}
	}
	for _, userId := range userIds {
		cacheGroup := ""
		hadUpgradeGroup := false
		userExpired := 0
		err := DB.Transaction(func(tx *gorm.DB) error {
			if _, err := getUserGroupByIdTx(tx, userId); err != nil {
				return err
			}
			var txErr error
			userExpired, cacheGroup, hadUpgradeGroup, txErr = expireUserDueSubscriptionsTx(tx, userId, now, 0)
			return txErr
		})
		if err != nil {
			return expiredCount, err
		}
		expiredCount += userExpired
		if cacheGroup != "" {
			refreshSubscriptionUserGroupCache(userId, common.LogText("subscription expiration"))
		}
		if hadUpgradeGroup {
			InvalidateActiveSubscriptionGroupsCache(userId)
		}
	}
	return expiredCount, nil
}

// SubscriptionPreConsumeRecord stores idempotent pre-consume operations per request.
type SubscriptionPreConsumeRecord struct {
	Id                  int    `json:"id"`
	RequestId           string `json:"request_id" gorm:"type:varchar(64);uniqueIndex"`
	UserId              int    `json:"user_id" gorm:"index"`
	UserSubscriptionId  int    `json:"user_subscription_id" gorm:"index"`
	PreConsumed         int64  `json:"pre_consumed" gorm:"type:bigint;not null;default:0"`
	Status              string `json:"status" gorm:"type:varchar(32);index"` // consumed/refunded
	WindowSnapshotsJSON string `json:"-" gorm:"column:window_snapshots_json;type:text"`
	CreatedAt           int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt           int64  `json:"updated_at" gorm:"bigint;index"`
}

func (r *SubscriptionPreConsumeRecord) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	r.CreatedAt = now
	r.UpdatedAt = now
	return nil
}

func (r *SubscriptionPreConsumeRecord) BeforeUpdate(tx *gorm.DB) error {
	r.UpdatedAt = common.GetTimestamp()
	return nil
}

func maybeResetUserSubscriptionWithPlanTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	if sub.NextResetTime > 0 && sub.NextResetTime > now {
		return nil
	}
	if NormalizeResetPeriod(plan.QuotaResetPeriod) == SubscriptionResetNever {
		return nil
	}
	baseUnix := sub.LastResetTime
	if baseUnix <= 0 {
		baseUnix = sub.StartTime
	}
	base := time.Unix(baseUnix, 0)
	next := calcNextResetTime(base, plan, sub.EndTime)
	advanced := false
	for next > 0 && next <= now {
		advanced = true
		base = time.Unix(next, 0)
		next = calcNextResetTime(base, plan, sub.EndTime)
	}
	if !advanced {
		if sub.NextResetTime == 0 && next > 0 {
			sub.NextResetTime = next
			sub.LastResetTime = base.Unix()
			return tx.Save(sub).Error
		}
		return nil
	}
	sub.AmountUsed = 0
	sub.LastResetTime = base.Unix()
	sub.NextResetTime = next
	return tx.Save(sub).Error
}

// PreConsumeUserSubscription pre-consumes from an active subscription matching group.
func PreConsumeUserSubscription(requestId string, userId int, modelName string, group string, quotaType int, amount int64) (*SubscriptionPreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return nil, errors.New("amount must be > 0")
	}
	now := GetDBTimestamp()

	returnValue := &SubscriptionPreConsumeResult{}

	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing SubscriptionPreConsumeRecord
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.Status == "refunded" {
				return errors.New("subscription pre-consume already refunded")
			}
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.UserSubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = existing.PreConsumed
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = sub.AmountUsed
			returnValue.AmountUsedAfter = sub.AmountUsed
			returnValue.UpgradeGroup = strings.TrimSpace(sub.UpgradeGroup)
			return nil
		}

		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return ErrNoActiveSubscription
		}
		if len(subs) == 0 {
			return ErrNoActiveSubscription
		}
		matchedGroup := false
		for _, candidate := range subs {
			if !SubscriptionMatchesGroup(candidate.UpgradeGroup, group) {
				continue
			}
			matchedGroup = true
			sub := candidate
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &sub, plan, now); err != nil {
				return err
			}
			usedBefore := sub.AmountUsed
			if sub.AmountTotal > 0 {
				remain := sub.AmountTotal - usedBefore
				if remain < amount {
					continue
				}
			}
			record := &SubscriptionPreConsumeRecord{
				RequestId:          requestId,
				UserId:             userId,
				UserSubscriptionId: sub.Id,
				PreConsumed:        amount,
				Status:             "consumed",
			}
			if err := tx.Create(record).Error; err != nil {
				var dup SubscriptionPreConsumeRecord
				if err2 := tx.Where("request_id = ?", requestId).First(&dup).Error; err2 == nil {
					if dup.Status == "refunded" {
						return errors.New("subscription pre-consume already refunded")
					}
					returnValue.UserSubscriptionId = sub.Id
					returnValue.PreConsumed = dup.PreConsumed
					returnValue.AmountTotal = sub.AmountTotal
					returnValue.AmountUsedBefore = sub.AmountUsed
					returnValue.AmountUsedAfter = sub.AmountUsed
					returnValue.UpgradeGroup = strings.TrimSpace(sub.UpgradeGroup)
					return nil
				}
				return err
			}
			sub.AmountUsed += amount
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = amount
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = usedBefore
			returnValue.AmountUsedAfter = sub.AmountUsed
			returnValue.UpgradeGroup = strings.TrimSpace(sub.UpgradeGroup)
			return nil
		}
		if !matchedGroup {
			return ErrNoActiveSubscriptionForGroup
		}
		return fmt.Errorf("%w, need=%d", ErrSubscriptionQuotaInsufficient, amount)
	})
	if err != nil {
		return nil, err
	}
	return returnValue, nil
}

// RefundSubscriptionPreConsume is idempotent and refunds pre-consumed subscription quota by requestId.
func RefundSubscriptionPreConsume(requestId string) error {
	if strings.TrimSpace(requestId) == "" {
		return errors.New("requestId is empty")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var record SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("request_id = ?", requestId).First(&record).Error; err != nil {
			return err
		}
		if record.Status == "refunded" {
			return nil
		}
		if record.PreConsumed <= 0 {
			record.Status = "refunded"
			return tx.Save(&record).Error
		}
		if err := postConsumeUserSubscriptionDeltaTx(tx, record.UserSubscriptionId, -record.PreConsumed); err != nil {
			return err
		}
		record.Status = "refunded"
		return tx.Save(&record).Error
	})
}

// ResetDueSubscriptions resets subscriptions whose next_reset_time has passed,
// as well as any due v2 subscription windows.
func ResetDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	winReset, winErr := ResetDueSubscriptionWindowsTx(limit)
	if winErr != nil {
		return winReset, winErr
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("next_reset_time > 0 AND next_reset_time <= ? AND status = ?", now, "active").
		Order("next_reset_time asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return winReset, err
	}
	if len(subs) == 0 {
		return winReset, nil
	}
	resetCount := winReset
	for _, sub := range subs {
		subCopy := sub
		plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		err = DB.Transaction(func(tx *gorm.DB) error {
			var locked UserSubscription
			if err := lockForUpdate(tx).
				Where("id = ? AND next_reset_time > 0 AND next_reset_time <= ?", subCopy.Id, now).
				First(&locked).Error; err != nil {
				return nil
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &locked, plan, now); err != nil {
				return err
			}
			resetCount++
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// CleanupSubscriptionPreConsumeRecords removes old idempotency records to keep table small.
func CleanupSubscriptionPreConsumeRecords(olderThanSeconds int64) (int64, error) {
	if olderThanSeconds <= 0 {
		olderThanSeconds = 7 * 24 * 3600
	}
	cutoff := GetDBTimestamp() - olderThanSeconds
	res := DB.Where("updated_at < ?", cutoff).Delete(&SubscriptionPreConsumeRecord{})
	return res.RowsAffected, res.Error
}

type SubscriptionPlanInfo struct {
	PlanId    int
	PlanTitle string
}

func GetSubscriptionPlanInfoByUserSubscriptionId(userSubscriptionId int) (*SubscriptionPlanInfo, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	cacheKey := fmt.Sprintf("sub:%d", userSubscriptionId)
	if cached, found, err := getSubscriptionPlanInfoCache().Get(cacheKey); err == nil && found {
		return &cached, nil
	}
	var sub UserSubscription
	if err := DB.Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return nil, err
	}
	plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
	if err != nil {
		return nil, err
	}
	info := &SubscriptionPlanInfo{
		PlanId:    sub.PlanId,
		PlanTitle: plan.Title,
	}
	_ = getSubscriptionPlanInfoCache().SetWithTTL(cacheKey, *info, subscriptionPlanInfoCacheTTL())
	return info, nil
}

func postConsumeUserSubscriptionDeltaTx(tx *gorm.DB, userSubscriptionId int, delta int64) error {
	if tx == nil {
		return errors.New("tx is nil")
	}
	if userSubscriptionId <= 0 {
		return errors.New("invalid userSubscriptionId")
	}
	if delta == 0 {
		return nil
	}
	var sub UserSubscription
	if err := lockForUpdate(tx).
		Where("id = ?", userSubscriptionId).
		First(&sub).Error; err != nil {
		return err
	}
	newUsed := max(sub.AmountUsed+delta, 0)
	if sub.AmountTotal > 0 && newUsed > sub.AmountTotal {
		return fmt.Errorf("subscription used exceeds total, used=%d total=%d", newUsed, sub.AmountTotal)
	}
	sub.AmountUsed = newUsed
	return tx.Save(&sub).Error
}

// Update subscription used amount by delta (positive consume more, negative refund).
func PostConsumeUserSubscriptionDelta(userSubscriptionId int, delta int64) error {
	if userSubscriptionId <= 0 {
		return errors.New("invalid userSubscriptionId")
	}
	if delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return postConsumeUserSubscriptionDeltaTx(tx, userSubscriptionId, delta)
	})
}
