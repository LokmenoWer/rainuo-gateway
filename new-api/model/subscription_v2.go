package model

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	SubscriptionScopeAll         = "all"
	SubscriptionScopeRouteGroups = "route_groups"

	SubscriptionRenewalExtend = "extend"
	SubscriptionRenewalStack  = "stack"

	SubscriptionExhaustedFallbackNextOrWallet     = "fallback_next_or_wallet"
	SubscriptionExhaustedFallbackSubscriptionOnly = "fallback_subscription_only"
	SubscriptionExhaustedBlock                    = "block"

	SubscriptionWindowRolling5h = "rolling_5h"
	SubscriptionWindowDaily     = "daily"
	SubscriptionWindowWeekly    = "weekly"
	SubscriptionWindowMonthly   = "monthly"
	SubscriptionWindowCustom    = "custom"

	SubscriptionWindowResetFromFirstUse  = "from_first_use"
	SubscriptionWindowResetCalendar      = "calendar"
	SubscriptionWindowResetFixedInterval = "fixed_interval"

	SubscriptionActionPurchase = "purchase"
	SubscriptionActionRenew    = "renew"
	SubscriptionActionUpgrade  = "upgrade"

	rolling5hSeconds int64 = 5 * 3600
	maxQuotaWindows        = 6
)

type QuotaWindowSpec struct {
	Key             string `json:"key"`
	Label           string `json:"label,omitempty"`
	WindowType      string `json:"window_type"`
	ResetMode       string `json:"reset_mode"`
	DurationSeconds int64  `json:"duration_seconds"`
	QuotaLimit      int64  `json:"quota_limit"`
}

type UserSubscriptionWindow struct {
	Id                 int    `json:"id"`
	UserSubscriptionId int    `json:"user_subscription_id" gorm:"uniqueIndex:idx_sub_win,priority:1;index;not null"`
	WindowKey          string `json:"window_key" gorm:"type:varchar(32);uniqueIndex:idx_sub_win,priority:2;not null"`
	Label              string `json:"label" gorm:"type:varchar(64);not null;default:''"`
	WindowType         string `json:"window_type" gorm:"type:varchar(24);not null"`
	ResetMode          string `json:"reset_mode" gorm:"type:varchar(24);not null"`
	DurationSeconds    int64  `json:"duration_seconds" gorm:"type:bigint;not null;default:0"`
	QuotaLimit         int64  `json:"quota_limit" gorm:"type:bigint;not null;default:0"`
	QuotaUsed          int64  `json:"quota_used" gorm:"type:bigint;not null;default:0"`
	WindowStartAt      int64  `json:"window_start_at" gorm:"type:bigint;not null;default:0"`
	WindowResetAt      int64  `json:"window_reset_at" gorm:"type:bigint;not null;default:0;index"`
	ResetRevision      int64  `json:"-" gorm:"type:bigint;not null;default:0"`
	UpdatedAt          int64  `json:"updated_at" gorm:"type:bigint;not null;default:0"`
}

func (UserSubscriptionWindow) TableName() string {
	return "user_subscription_windows"
}

type SubscriptionPreConsumeWindowSnapshot struct {
	WindowKey     string `json:"window_key"`
	WindowStartAt int64  `json:"window_start_at"`
	ResetRevision int64  `json:"reset_revision,omitempty"`
}

type SubscriptionPreConsumeResultV2 struct {
	UserSubscriptionId   int
	PreConsumed          int64
	AmountTotal          int64
	AmountUsedBefore     int64
	AmountUsedAfter      int64
	ScopeType            string
	RouteGroups          []string
	AllowedModels        []string
	BillingRatioOverride *float64
	PlanId               int
	PlanTitle            string
}

type SubscriptionPreConsumeError struct {
	Reason              string
	Message             string
	ExhaustedPolicy     string
	BlockedByWindowKey  string
	BlockedByWindowName string
	NextResetAt         int64
	AllowWalletFallback bool
	Underlying          error
}

func (e *SubscriptionPreConsumeError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	if e.Underlying != nil {
		return e.Underlying.Error()
	}
	return "subscription quota insufficient"
}

func (e *SubscriptionPreConsumeError) Unwrap() error {
	return e.Underlying
}

type SubscriptionCheckoutPreview struct {
	ActionType           string            `json:"action_type"`
	TargetPlanId         int               `json:"target_plan_id"`
	TargetPlanTitle      string            `json:"target_plan_title"`
	TargetPrice          float64           `json:"target_price"`
	TargetSubscriptionId int               `json:"target_subscription_id,omitempty"`
	SourceSubscriptionId int               `json:"source_subscription_id,omitempty"`
	SourcePlanId         int               `json:"source_plan_id,omitempty"`
	SourcePlanTitle      string            `json:"source_plan_title,omitempty"`
	SourcePrice          float64           `json:"source_price,omitempty"`
	RemainingTimeRatio   float64           `json:"remaining_time_ratio,omitempty"`
	RemainingQuotaRatio  float64           `json:"remaining_quota_ratio,omitempty"`
	EffectiveRatio       float64           `json:"effective_ratio,omitempty"`
	CreditAmount         float64           `json:"credit_amount"`
	PayableAmount        float64           `json:"payable_amount"`
	BalanceQuota         int               `json:"balance_quota"`
	CurrentEndTime       int64             `json:"current_end_time,omitempty"`
	NewEndTime           int64             `json:"new_end_time,omitempty"`
	ScopeType            string            `json:"scope_type"`
	RouteGroups          []string          `json:"route_groups"`
	AllowedModels        []string          `json:"allowed_models"`
	QuotaWindows         []QuotaWindowSpec `json:"quota_windows"`
}

func NormalizeSubscriptionScopeType(v string) string {
	if strings.TrimSpace(v) == SubscriptionScopeRouteGroups {
		return SubscriptionScopeRouteGroups
	}
	return SubscriptionScopeAll
}

func NormalizeSubscriptionRenewalMode(v string) string {
	if strings.TrimSpace(v) == SubscriptionRenewalStack {
		return SubscriptionRenewalStack
	}
	return SubscriptionRenewalExtend
}

func NormalizeSubscriptionExhaustedPolicy(v string) string {
	switch strings.TrimSpace(v) {
	case SubscriptionExhaustedBlock:
		return SubscriptionExhaustedBlock
	case SubscriptionExhaustedFallbackSubscriptionOnly:
		return SubscriptionExhaustedFallbackSubscriptionOnly
	default:
		return SubscriptionExhaustedFallbackNextOrWallet
	}
}

func NormalizeStringList(items []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		trimmed := strings.TrimSpace(item)
		if trimmed != "" && !slices.Contains(out, trimmed) {
			out = append(out, trimmed)
		}
	}
	return out
}

func NormalizeQuotaWindowSpecs(specs []QuotaWindowSpec) ([]QuotaWindowSpec, error) {
	if len(specs) > maxQuotaWindows {
		return nil, common.NewMessage("Too many quota windows configured")
	}
	out := make([]QuotaWindowSpec, 0, len(specs))
	seen := make(map[string]struct{}, len(specs))
	for _, spec := range specs {
		spec.Key = strings.TrimSpace(spec.Key)
		spec.Label = strings.TrimSpace(spec.Label)
		spec.WindowType = strings.TrimSpace(spec.WindowType)
		spec.ResetMode = strings.TrimSpace(spec.ResetMode)
		if spec.Key == "" {
			spec.Key = spec.WindowType
		}
		if spec.Key == "" || len([]rune(spec.Key)) > 32 || len([]rune(spec.Label)) > 64 {
			return nil, common.NewMessage("Invalid quota window configuration")
		}
		if _, dup := seen[spec.Key]; dup {
			return nil, common.NewMessage("Duplicate quota window key")
		}
		seen[spec.Key] = struct{}{}
		if spec.QuotaLimit <= 0 {
			return nil, common.NewMessage("Window quota limit must be positive")
		}
		switch spec.WindowType {
		case SubscriptionWindowRolling5h:
			spec.DurationSeconds = rolling5hSeconds
			if spec.ResetMode == "" {
				spec.ResetMode = SubscriptionWindowResetFromFirstUse
			}
			if spec.ResetMode != SubscriptionWindowResetFromFirstUse && spec.ResetMode != SubscriptionWindowResetFixedInterval {
				return nil, common.NewMessage("Invalid quota window configuration")
			}
		case SubscriptionWindowDaily, SubscriptionWindowWeekly, SubscriptionWindowMonthly:
			if spec.ResetMode == "" {
				spec.ResetMode = SubscriptionWindowResetCalendar
			}
			if spec.ResetMode != SubscriptionWindowResetCalendar && spec.ResetMode != SubscriptionWindowResetFromFirstUse && spec.ResetMode != SubscriptionWindowResetFixedInterval {
				return nil, common.NewMessage("Invalid quota window configuration")
			}
			if spec.ResetMode != SubscriptionWindowResetCalendar && spec.DurationSeconds <= 0 {
				switch spec.WindowType {
				case SubscriptionWindowDaily:
					spec.DurationSeconds = 24 * 3600
				case SubscriptionWindowWeekly:
					spec.DurationSeconds = 7 * 24 * 3600
				case SubscriptionWindowMonthly:
					spec.DurationSeconds = 30 * 24 * 3600
				}
			}
		case SubscriptionWindowCustom:
			if spec.DurationSeconds <= 0 {
				return nil, common.NewMessage("Custom reset cycle must be greater than 0 seconds")
			}
			if spec.ResetMode == "" {
				spec.ResetMode = SubscriptionWindowResetFixedInterval
			}
			if spec.ResetMode != SubscriptionWindowResetFromFirstUse && spec.ResetMode != SubscriptionWindowResetFixedInterval {
				return nil, common.NewMessage("Invalid quota window configuration")
			}
		default:
			return nil, common.NewMessage("Invalid quota window configuration")
		}
		out = append(out, spec)
	}
	return out, nil
}

func SubscriptionMatchesScope(scopeType string, routeGroups []string, allowedModels []string, targetGroup string, targetModel string) bool {
	if NormalizeSubscriptionScopeType(scopeType) == SubscriptionScopeRouteGroups {
		if targetGroup == "" || !slices.Contains(routeGroups, targetGroup) {
			return false
		}
	}
	if len(allowedModels) == 0 {
		return true
	}
	if strings.TrimSpace(targetModel) == "" {
		return true
	}
	candidates := []string{strings.ToLower(strings.TrimSpace(targetModel))}
	if normalized := strings.ToLower(strings.TrimSpace(ratio_setting.RoutingMatchModelName(targetModel))); normalized != "" && normalized != candidates[0] {
		candidates = append(candidates, normalized)
	}
	for _, pattern := range allowedModels {
		p := strings.ToLower(strings.TrimSpace(pattern))
		if p == "" {
			continue
		}
		if p == "*" {
			return true
		}
		if prefix, isWildcard := strings.CutSuffix(p, "*"); isWildcard {
			for _, cand := range candidates {
				if strings.HasPrefix(cand, prefix) {
					return true
				}
			}
			continue
		}
		for _, cand := range candidates {
			if cand == p {
				return true
			}
		}
	}
	return false
}

func calendarWindowBounds(windowType string, ts time.Time) (int64, int64) {
	loc := ts.Location()
	switch windowType {
	case SubscriptionWindowDaily:
		start := time.Date(ts.Year(), ts.Month(), ts.Day(), 0, 0, 0, 0, loc)
		return start.Unix(), start.AddDate(0, 0, 1).Unix()
	case SubscriptionWindowWeekly:
		weekday := int(ts.Weekday())
		if weekday == 0 {
			weekday = 7
		}
		start := time.Date(ts.Year(), ts.Month(), ts.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, -(weekday - 1))
		return start.Unix(), start.AddDate(0, 0, 7).Unix()
	case SubscriptionWindowMonthly:
		start := time.Date(ts.Year(), ts.Month(), 1, 0, 0, 0, 0, loc)
		return start.Unix(), start.AddDate(0, 1, 0).Unix()
	default:
		return ts.Unix(), ts.Unix() + 24*3600
	}
}

// maybeResetSubscriptionWindow advances w if its current window has expired.
// Returns true when w was mutated.
func maybeResetSubscriptionWindow(w *UserSubscriptionWindow, now int64) bool {
	if w == nil {
		return false
	}
	switch w.ResetMode {
	case SubscriptionWindowResetFromFirstUse:
		if w.WindowResetAt > 0 && w.WindowResetAt <= now {
			w.QuotaUsed = 0
			w.WindowStartAt = 0
			w.WindowResetAt = 0
			w.UpdatedAt = now
			return true
		}
		return false
	case SubscriptionWindowResetCalendar:
		start, end := calendarWindowBounds(w.WindowType, time.Unix(now, 0))
		if w.WindowStartAt == 0 || w.WindowResetAt <= now {
			w.QuotaUsed = 0
			w.WindowStartAt = start
			w.WindowResetAt = end
			w.UpdatedAt = now
			return true
		}
		return false
	case SubscriptionWindowResetFixedInterval:
		dur := w.DurationSeconds
		if dur <= 0 {
			return false
		}
		if w.WindowStartAt == 0 {
			w.WindowStartAt = now
			w.WindowResetAt = now + dur
			w.QuotaUsed = 0
			w.UpdatedAt = now
			return true
		}
		if w.WindowResetAt <= now {
			elapsed := now - w.WindowStartAt
			steps := elapsed/dur + 1
			if steps < 1 {
				steps = 1
			}
			w.WindowStartAt = w.WindowStartAt + (steps-1)*dur
			w.WindowResetAt = w.WindowStartAt + dur
			w.QuotaUsed = 0
			w.UpdatedAt = now
			return true
		}
		return false
	default:
		return false
	}
}

func initWindowsForSubscriptionTx(tx *gorm.DB, sub *UserSubscription, specs []QuotaWindowSpec, now int64) error {
	if tx == nil || sub == nil || len(specs) == 0 {
		return nil
	}
	for _, spec := range specs {
		win := UserSubscriptionWindow{
			UserSubscriptionId: sub.Id,
			WindowKey:          spec.Key,
			Label:              spec.Label,
			WindowType:         spec.WindowType,
			ResetMode:          spec.ResetMode,
			DurationSeconds:    spec.DurationSeconds,
			QuotaLimit:         spec.QuotaLimit,
			QuotaUsed:          0,
			UpdatedAt:          now,
		}
		switch spec.ResetMode {
		case SubscriptionWindowResetCalendar:
			win.WindowStartAt, win.WindowResetAt = calendarWindowBounds(spec.WindowType, time.Unix(now, 0))
		case SubscriptionWindowResetFixedInterval:
			win.WindowStartAt = now
			win.WindowResetAt = now + spec.DurationSeconds
		case SubscriptionWindowResetFromFirstUse:
			win.WindowStartAt = 0
			win.WindowResetAt = 0
		}
		if err := tx.Create(&win).Error; err != nil {
			return err
		}
	}
	return nil
}

func subscriptionScopeSpecificity(sub *UserSubscription) int {
	score := 0
	if NormalizeSubscriptionScopeType(sub.ScopeType) == SubscriptionScopeRouteGroups {
		score += 2
	}
	if len(sub.AllowedModels) > 0 {
		score += 1
	}
	return score
}

func hydrateSubscriptionWindowsReadOnly(subs []UserSubscription, now int64) map[int][]UserSubscriptionWindow {
	if len(subs) == 0 || DB == nil || !DB.Migrator().HasTable(&UserSubscriptionWindow{}) {
		return map[int][]UserSubscriptionWindow{}
	}
	ids := make([]int, 0, len(subs))
	for _, sub := range subs {
		ids = append(ids, sub.Id)
	}
	var windows []UserSubscriptionWindow
	if err := DB.Where("user_subscription_id IN ?", ids).Order("id asc").Find(&windows).Error; err != nil {
		return map[int][]UserSubscriptionWindow{}
	}
	bySub := make(map[int][]UserSubscriptionWindow, len(subs))
	for i := range windows {
		w := windows[i]
		maybeResetSubscriptionWindow(&w, now)
		bySub[w.UserSubscriptionId] = append(bySub[w.UserSubscriptionId], w)
	}
	return bySub
}

// SubscriptionReservationPrice preserves the request estimate before its route multiplier.
// Subscription selection uses this estimate when a matching plan overrides that multiplier.
type SubscriptionReservationPrice struct {
	BeforeGroup float64
	Round       bool
}

func PreConsumeUserSubscriptionV2(requestId string, userId int, modelName, routeGroup string, amount int64) (*SubscriptionPreConsumeResultV2, error) {
	return PreConsumePricedSubscription(requestId, userId, modelName, routeGroup, amount, nil)
}

// PreConsumePricedSubscription atomically reserves quota from the highest-priority
// active subscription whose route_groups & allowed_models cover (routeGroup, modelName)
// and whose cycle total & all quota windows have sufficient remaining capacity.
func PreConsumePricedSubscription(requestId string, userId int, modelName, routeGroup string, amount int64, price *SubscriptionReservationPrice) (*SubscriptionPreConsumeResultV2, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	requestId = strings.TrimSpace(requestId)
	if requestId == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return nil, errors.New("amount must be > 0")
	}
	now := GetDBTimestamp()
	result := &SubscriptionPreConsumeResultV2{}

	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing SubscriptionPreConsumeRecord
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.UserId != userId {
				return errors.New("subscription pre-consume request owner mismatch")
			}
			if existing.Status == "refunded" {
				return errors.New("subscription pre-consume already refunded")
			}
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.UserSubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			sub.HydrateV2Fields()
			if !SubscriptionMatchesScope(sub.ScopeType, sub.RouteGroups, sub.AllowedModels, routeGroup, modelName) {
				return ErrNoActiveSubscriptionForGroup
			}
			result.UserSubscriptionId = sub.Id
			result.PreConsumed = existing.PreConsumed
			result.AmountTotal = sub.AmountTotal
			result.AmountUsedBefore = sub.AmountUsed
			result.AmountUsedAfter = sub.AmountUsed
			result.ScopeType = sub.ScopeType
			result.RouteGroups = sub.RouteGroups
			result.AllowedModels = sub.AllowedModels
			result.BillingRatioOverride = sub.BillingRatioOverride
			result.PlanId = sub.PlanId
			return nil
		}

		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
			Order("id asc").
			Find(&subs).Error; err != nil {
			return err
		}
		if len(subs) == 0 {
			return &SubscriptionPreConsumeError{
				Reason:              "no_active_subscription",
				AllowWalletFallback: true,
				Underlying:          ErrNoActiveSubscription,
			}
		}

		var matching []*UserSubscription
		for i := range subs {
			subs[i].HydrateV2Fields()
			if SubscriptionMatchesScope(subs[i].ScopeType, subs[i].RouteGroups, subs[i].AllowedModels, routeGroup, modelName) {
				matching = append(matching, &subs[i])
			}
		}
		if len(matching) == 0 {
			return &SubscriptionPreConsumeError{
				Reason:              "no_matching_subscription",
				AllowWalletFallback: true,
				Underlying:          ErrNoActiveSubscriptionForGroup,
			}
		}

		// Sort matching subscriptions: more specific scope first, then soonest expiry.
		sort.SliceStable(matching, func(i, j int) bool {
			si := subscriptionScopeSpecificity(matching[i])
			sj := subscriptionScopeSpecificity(matching[j])
			if si != sj {
				return si > sj
			}
			if matching[i].EndTime != matching[j].EndTime {
				return matching[i].EndTime < matching[j].EndTime
			}
			return matching[i].Id < matching[j].Id
		})

		hasWindowsTable := tx.Migrator().HasTable(&UserSubscriptionWindow{})
		anyBlockedWallet := false
		var bestErr *SubscriptionPreConsumeError

		for _, sub := range matching {
			reservation := amount
			if price != nil && sub.BillingRatioOverride != nil {
				quota := price.BeforeGroup * *sub.BillingRatioOverride
				var adjusted int
				var err error
				if price.Round {
					adjusted, err = common.QuotaRoundStrict(quota)
				} else {
					adjusted, err = common.QuotaFromFloatStrict(quota)
				}
				if err != nil {
					return err
				}
				if adjusted < 0 {
					return errors.New("subscription reservation cannot be negative")
				}
				reservation = int64(adjusted)
			}
			var windows []UserSubscriptionWindow
			if hasWindowsTable {
				if err := lockForUpdate(tx).
					Where("user_subscription_id = ?", sub.Id).
					Order("window_key asc").
					Find(&windows).Error; err != nil {
					return err
				}
			}

			if len(windows) > 0 {
				for i := range windows {
					if maybeResetSubscriptionWindow(&windows[i], now) {
						if err := tx.Save(&windows[i]).Error; err != nil {
							return err
						}
					}
				}
			} else {
				// Legacy v1 subscription without window rows: keep legacy reset hook.
				if plan, planErr := getSubscriptionPlanByIdTx(tx, sub.PlanId); planErr == nil && plan != nil {
					if err := maybeResetUserSubscriptionWithPlanTx(tx, sub, plan, now); err != nil {
						return err
					}
				}
			}

			usedBefore := sub.AmountUsed
			totalExhausted := reservation > 0 && sub.AmountTotal > 0 && (sub.AmountTotal-usedBefore) < reservation
			var exhaustedWin *UserSubscriptionWindow
			if reservation > 0 && !totalExhausted {
				for i := range windows {
					if windows[i].QuotaLimit > 0 && (windows[i].QuotaLimit-windows[i].QuotaUsed) < reservation {
						exhaustedWin = &windows[i]
						break
					}
				}
			}

			if totalExhausted || exhaustedWin != nil {
				policy := NormalizeSubscriptionExhaustedPolicy(sub.ExhaustedPolicy)
				candErr := &SubscriptionPreConsumeError{
					ExhaustedPolicy: policy,
					Underlying:      ErrSubscriptionQuotaInsufficient,
				}
				if totalExhausted {
					candErr.Reason = "quota_exhausted"
					candErr.Message = fmt.Sprintf("%s, need=%d", ErrSubscriptionQuotaInsufficient.Error(), reservation)
				} else {
					candErr.Reason = "window_exhausted"
					candErr.BlockedByWindowKey = exhaustedWin.WindowKey
					candErr.BlockedByWindowName = exhaustedWin.Label
					if candErr.BlockedByWindowName == "" {
						candErr.BlockedByWindowName = exhaustedWin.WindowKey
					}
					candErr.NextResetAt = exhaustedWin.WindowResetAt
					candErr.Message = fmt.Sprintf("subscription window %s quota insufficient, need=%d", candErr.BlockedByWindowName, reservation)
				}
				if policy == SubscriptionExhaustedBlock {
					candErr.AllowWalletFallback = false
					return candErr
				}
				if policy == SubscriptionExhaustedFallbackSubscriptionOnly {
					anyBlockedWallet = true
				}
				if bestErr == nil {
					bestErr = candErr
				}
				continue
			}

			// Candidate has sufficient quota across total and all windows.
			snapshots := make([]SubscriptionPreConsumeWindowSnapshot, 0, len(windows))
			for i := range windows {
				if reservation > 0 && windows[i].ResetMode == SubscriptionWindowResetFromFirstUse && windows[i].WindowStartAt == 0 {
					windows[i].WindowStartAt = now
					windows[i].WindowResetAt = now + windows[i].DurationSeconds
				}
				windows[i].QuotaUsed += reservation
				windows[i].UpdatedAt = now
				if err := tx.Save(&windows[i]).Error; err != nil {
					return err
				}
				snapshots = append(snapshots, SubscriptionPreConsumeWindowSnapshot{
					WindowKey:     windows[i].WindowKey,
					WindowStartAt: windows[i].WindowStartAt,
					ResetRevision: windows[i].ResetRevision,
				})
			}

			snapBytes, err := common.Marshal(snapshots)
			if err != nil {
				return err
			}
			record := &SubscriptionPreConsumeRecord{
				RequestId:           requestId,
				UserId:              userId,
				UserSubscriptionId:  sub.Id,
				PreConsumed:         reservation,
				Status:              "consumed",
				WindowSnapshotsJSON: string(snapBytes),
			}
			if err := tx.Create(record).Error; err != nil {
				return err
			}

			sub.AmountUsed += reservation
			if err := tx.Save(sub).Error; err != nil {
				return err
			}

			result.UserSubscriptionId = sub.Id
			result.PreConsumed = reservation
			result.AmountTotal = sub.AmountTotal
			result.AmountUsedBefore = usedBefore
			result.AmountUsedAfter = sub.AmountUsed
			result.ScopeType = sub.ScopeType
			result.RouteGroups = sub.RouteGroups
			result.AllowedModels = sub.AllowedModels
			result.BillingRatioOverride = sub.BillingRatioOverride
			result.PlanId = sub.PlanId
			return nil
		}

		if bestErr == nil {
			bestErr = &SubscriptionPreConsumeError{
				Reason:     "quota_exhausted",
				Underlying: ErrSubscriptionQuotaInsufficient,
				Message:    fmt.Sprintf("%s, need=%d", ErrSubscriptionQuotaInsufficient.Error(), amount),
			}
		}
		bestErr.AllowWalletFallback = !anyBlockedWallet
		return bestErr
	})
	if err != nil {
		return nil, err
	}
	if result.PlanId > 0 {
		if info, err := GetSubscriptionPlanInfoByUserSubscriptionId(result.UserSubscriptionId); err == nil && info != nil {
			result.PlanTitle = info.PlanTitle
		}
	}
	return result, nil
}

func adjustSubscriptionAndWindowsTx(tx *gorm.DB, requestId string, userSubscriptionId int, delta int64, enforceLimit bool) error {
	if tx == nil || userSubscriptionId <= 0 {
		return errors.New("invalid subscription adjustment args")
	}
	if delta == 0 {
		return nil
	}
	var sub UserSubscription
	if err := lockForUpdate(tx).Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return err
	}
	newUsed := max(sub.AmountUsed+delta, 0)
	if enforceLimit && delta > 0 && sub.AmountTotal > 0 && newUsed > sub.AmountTotal {
		return &SubscriptionPreConsumeError{Reason: "quota_exhausted", Underlying: ErrSubscriptionQuotaInsufficient}
	}
	sub.AmountUsed = newUsed
	if err := tx.Save(&sub).Error; err != nil {
		return err
	}

	if !tx.Migrator().HasTable(&UserSubscriptionWindow{}) {
		return nil
	}
	var snapshots []SubscriptionPreConsumeWindowSnapshot
	if strings.TrimSpace(requestId) != "" {
		var rec SubscriptionPreConsumeRecord
		if err := tx.Select("window_snapshots_json").Where("request_id = ? AND user_subscription_id = ?", requestId, userSubscriptionId).Limit(1).Find(&rec).Error; err != nil {
			return err
		}
		if rec.WindowSnapshotsJSON != "" {
			if err := common.UnmarshalJsonStr(rec.WindowSnapshotsJSON, &snapshots); err != nil {
				return err
			}
		}
	}

	var windows []UserSubscriptionWindow
	if err := lockForUpdate(tx).
		Where("user_subscription_id = ?", userSubscriptionId).
		Order("window_key asc").
		Find(&windows).Error; err != nil {
		return err
	}
	if len(windows) == 0 {
		return nil
	}
	snapshotByKey := make(map[string]SubscriptionPreConsumeWindowSnapshot, len(snapshots))
	for _, snap := range snapshots {
		snapshotByKey[snap.WindowKey] = snap
	}
	now := dbTimestamp(tx)
	for i := range windows {
		w := &windows[i]
		if len(snapshots) > 0 {
			snapshot, ok := snapshotByKey[w.WindowKey]
			if !ok || w.WindowStartAt != snapshot.WindowStartAt || w.ResetRevision != snapshot.ResetRevision {
				if enforceLimit && delta > 0 {
					return &SubscriptionPreConsumeError{Reason: "window_exhausted", Underlying: ErrSubscriptionQuotaInsufficient,
						BlockedByWindowKey: w.WindowKey, BlockedByWindowName: w.Label, NextResetAt: w.WindowResetAt}
				}
				continue
			}
		}
		nextWinUsed := max(w.QuotaUsed+delta, 0)
		if enforceLimit && delta > 0 && w.QuotaLimit > 0 && nextWinUsed > w.QuotaLimit {
			return &SubscriptionPreConsumeError{Reason: "window_exhausted", Underlying: ErrSubscriptionQuotaInsufficient,
				BlockedByWindowKey: w.WindowKey, BlockedByWindowName: w.Label, NextResetAt: w.WindowResetAt}
		}
		w.QuotaUsed = nextWinUsed
		w.UpdatedAt = now
		if err := tx.Save(w).Error; err != nil {
			return err
		}
	}
	return nil
}

// ReserveSubscriptionV2Delta strictly reserves additional quota before upstream submission.
func ReserveSubscriptionV2Delta(requestId string, userSubscriptionId int, delta int64) error {
	if delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return adjustSubscriptionAndWindowsTx(tx, requestId, userSubscriptionId, delta, true)
	})
}

// SettleSubscriptionV2Delta settles actual upstream usage (permitting slight
// streaming overage above window cap so billing is never lost, while zeroing remaining).
func SettleSubscriptionV2Delta(requestId string, userSubscriptionId int, delta int64) error {
	if delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return adjustSubscriptionAndWindowsTx(tx, requestId, userSubscriptionId, delta, false)
	})
}

func RefundSubscriptionPreConsumeV2(requestId string) error {
	requestId = strings.TrimSpace(requestId)
	if requestId == "" {
		return errors.New("requestId is empty")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var record SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).Where("request_id = ?", requestId).First(&record).Error; err != nil {
			return err
		}
		if record.Status == "refunded" {
			return nil
		}
		if record.PreConsumed > 0 {
			if err := adjustSubscriptionAndWindowsTx(tx, requestId, record.UserSubscriptionId, -record.PreConsumed, false); err != nil {
				return err
			}
		}
		record.Status = "refunded"
		return tx.Save(&record).Error
	})
}

func CheckPlanPrerequisitesTx(tx *gorm.DB, userId int, plan *SubscriptionPlan) error {
	if plan == nil {
		return nil
	}
	if err := plan.CheckPurchasePrerequisite(tx, userId); err != nil {
		return err
	}
	reqKey := strings.TrimSpace(plan.RequiredPlanGroupKey)
	if reqKey == "" {
		return nil
	}
	if tx == nil {
		tx = DB
	}
	now := dbTimestamp(tx)
	var count int64
	if err := tx.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_group_key = ? AND status = ? AND end_time > ?", userId, reqKey, "active", now).
		Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return common.NewMessage("Requires an active plan in series {{series}}", map[string]any{"series": reqKey})
	}
	return nil
}

func checkPlanActiveLimitTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, excludeSubId int) error {
	if plan == nil || plan.MaxActivePerUser <= 0 {
		return nil
	}
	now := dbTimestamp(tx)
	query := tx.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", now)
	if excludeSubId > 0 {
		query = query.Where("id <> ?", excludeSubId)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return err
	}
	if count >= int64(plan.MaxActivePerUser) {
		return common.NewMessage("Active subscription limit for this plan has been reached")
	}
	return nil
}

func canUpgradeBetweenPlans(sourcePlan *SubscriptionPlan, targetPlan *SubscriptionPlan, sourcePrice float64) bool {
	if targetPlan == nil || targetPlan.PriceAmount < 0 {
		return false
	}
	srcKey := ""
	if sourcePlan != nil {
		srcKey = strings.TrimSpace(sourcePlan.PlanGroupKey)
	}
	tgtKey := strings.TrimSpace(targetPlan.PlanGroupKey)
	if tgtKey != "" && srcKey == tgtKey && targetPlan.TierLevel > sourcePlan.TierLevel {
		return targetPlan.PriceAmount >= sourcePrice
	}
	return sourcePrice > 0 && targetPlan.PriceAmount > sourcePrice
}

func PreviewSubscriptionCheckout(userId int, planId int, requestedAction string, targetSubId int) (*SubscriptionCheckoutPreview, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid parameters")
	}
	plan, err := GetSubscriptionPlanById(planId)
	if err != nil {
		return nil, err
	}
	now := GetDBTimestamp()
	return previewSubscriptionCheckoutTx(DB, userId, plan, requestedAction, targetSubId, now, false)
}

func previewSubscriptionCheckoutTx(tx *gorm.DB, userId int, targetPlan *SubscriptionPlan, requestedAction string, targetSubId int, now int64, acceptedOrder bool) (*SubscriptionCheckoutPreview, error) {
	if tx == nil {
		tx = DB
	}
	if now <= 0 {
		now = dbTimestamp(tx)
	}
	if userId <= 0 || targetPlan == nil || targetPlan.Id <= 0 {
		return nil, errors.New("invalid parameters")
	}
	targetPlan.NormalizeDefaults()
	targetPlan.HydrateV2Fields()
	if !targetPlan.Enabled && !acceptedOrder {
		return nil, common.NewMessage("Subscription plan is not enabled")
	}
	if targetPlan.PriceAmount < 0 {
		return nil, common.NewMessage("Price cannot be negative")
	}

	action := strings.TrimSpace(requestedAction)
	if action == "" {
		if targetSubId > 0 {
			var candidate UserSubscription
			if err := tx.Where("id = ? AND user_id = ? AND status = ? AND end_time > ?", targetSubId, userId, "active", now).
				Limit(1).Find(&candidate).Error; err == nil && candidate.Id > 0 {
				if candidate.PlanId == targetPlan.Id {
					action = SubscriptionActionRenew
				} else {
					action = SubscriptionActionUpgrade
				}
			}
		}
		if action == "" && NormalizeSubscriptionRenewalMode(targetPlan.RenewalMode) == SubscriptionRenewalExtend {
			var existing UserSubscription
			if err := tx.Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, targetPlan.Id, "active", now).
				Order("end_time desc, id desc").Limit(1).Find(&existing).Error; err == nil && existing.Id > 0 {
				action = SubscriptionActionRenew
				targetSubId = existing.Id
			}
		}
		if action == "" {
			action = SubscriptionActionPurchase
		}
	}

	preview := &SubscriptionCheckoutPreview{
		ActionType:      action,
		TargetPlanId:    targetPlan.Id,
		TargetPlanTitle: targetPlan.Title,
		TargetPrice:     targetPlan.PriceAmount,
		ScopeType:       targetPlan.ScopeType,
		RouteGroups:     targetPlan.RouteGroups,
		AllowedModels:   targetPlan.AllowedModels,
		QuotaWindows:    targetPlan.QuotaWindows,
	}

	switch action {
	case SubscriptionActionRenew:
		if NormalizeSubscriptionRenewalMode(targetPlan.RenewalMode) != SubscriptionRenewalExtend {
			return nil, common.NewMessage("This plan stacks as a separate subscription rather than extending")
		}
		var targetSub UserSubscription
		q := tx.Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, targetPlan.Id, "active", now)
		if targetSubId > 0 {
			q = q.Where("id = ?", targetSubId)
		}
		if err := q.Order("end_time desc, id desc").First(&targetSub).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, common.NewMessage("No active subscription found to renew")
			}
			return nil, err
		}
		if err := checkPlanMaxPurchaseTx(tx, userId, targetPlan); err != nil {
			return nil, err
		}
		newEnd, err := calcPlanEndTime(time.Unix(targetSub.EndTime, 0), targetPlan)
		if err != nil {
			return nil, err
		}
		balanceQuota, err := calcSubscriptionBalanceQuota(targetPlan.PriceAmount)
		if err != nil {
			return nil, err
		}
		preview.TargetSubscriptionId = targetSub.Id
		preview.PayableAmount = targetPlan.PriceAmount
		preview.BalanceQuota = balanceQuota
		preview.CurrentEndTime = targetSub.EndTime
		preview.NewEndTime = newEnd
		return preview, nil

	case SubscriptionActionUpgrade:
		if targetSubId <= 0 {
			return nil, common.NewMessage("Source subscription not found")
		}
		if !acceptedOrder {
			if err := CheckPlanPrerequisitesTx(tx, userId, targetPlan); err != nil {
				return nil, err
			}
		}
		if err := checkPlanMaxPurchaseTx(tx, userId, targetPlan); err != nil {
			return nil, err
		}
		var sourceSub UserSubscription
		if err := tx.Where("id = ? AND user_id = ?", targetSubId, userId).First(&sourceSub).Error; err != nil {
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
		if !canUpgradeBetweenPlans(sourcePlan, targetPlan, sourcePrice) {
			return nil, common.NewMessage("Target plan is not eligible for upgrade from current subscription")
		}
		timeRatio, quotaRatio, effectiveRatio, creditDec, payableDec := calculateSubscriptionUpgradeQuote(&sourceSub, sourcePrice, targetPlan.PriceAmount, now)
		payableFloat := payableDec.InexactFloat64()
		balanceQuota, err := calcSubscriptionBalanceQuota(payableFloat)
		if err != nil {
			return nil, err
		}
		newEnd, _ := calcPlanEndTime(time.Unix(now, 0), targetPlan)
		preview.TargetSubscriptionId = sourceSub.Id
		preview.SourceSubscriptionId = sourceSub.Id
		preview.SourcePlanId = sourcePlan.Id
		preview.SourcePlanTitle = sourcePlan.Title
		preview.SourcePrice = sourcePrice
		preview.RemainingTimeRatio = timeRatio.InexactFloat64()
		preview.RemainingQuotaRatio = quotaRatio.InexactFloat64()
		preview.EffectiveRatio = effectiveRatio.InexactFloat64()
		preview.CreditAmount = creditDec.InexactFloat64()
		preview.PayableAmount = payableFloat
		preview.BalanceQuota = balanceQuota
		preview.CurrentEndTime = sourceSub.EndTime
		preview.NewEndTime = newEnd
		return preview, nil

	case SubscriptionActionPurchase:
		if !acceptedOrder {
			if err := CheckPlanPrerequisitesTx(tx, userId, targetPlan); err != nil {
				return nil, err
			}
		}
		if err := checkPlanMaxPurchaseTx(tx, userId, targetPlan); err != nil {
			return nil, err
		}
		if err := checkPlanActiveLimitTx(tx, userId, targetPlan, 0); err != nil {
			return nil, err
		}
		newEnd, err := calcPlanEndTime(time.Unix(now, 0), targetPlan)
		if err != nil {
			return nil, err
		}
		balanceQuota, err := calcSubscriptionBalanceQuota(targetPlan.PriceAmount)
		if err != nil {
			return nil, err
		}
		preview.PayableAmount = targetPlan.PriceAmount
		preview.BalanceQuota = balanceQuota
		preview.NewEndTime = newEnd
		return preview, nil

	default:
		return nil, common.NewMessage("Invalid parameters")
	}
}

func createUserSubscriptionV2FromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string, checkEligibility bool) (*UserSubscription, error) {
	if tx == nil {
		return nil, errors.New("tx is nil")
	}
	if plan == nil || plan.Id == 0 || userId <= 0 {
		return nil, errors.New("invalid parameters")
	}
	plan.NormalizeDefaults()
	plan.HydrateV2Fields()
	if plan.ScopeType == SubscriptionScopeRouteGroups {
		if source == "order" {
			// Fulfill pre-checkout orders even if a bound route group was archived afterwards,
			// as long as the route group still exists.
			if isAccessControlV2Active(tx) && len(plan.RouteGroups) > 0 {
				var count int64
				if err := tx.Model(&RouteGroup{}).Where("id IN ?", plan.RouteGroups).Count(&count).Error; err != nil {
					return nil, err
				}
				if int(count) != len(plan.RouteGroups) {
					return nil, common.NewMessage("Group does not exist")
				}
			}
		} else if err := ValidateActiveRouteGroups(tx, plan.RouteGroups); err != nil {
			return nil, err
		}
	}
	if checkEligibility {
		if err := CheckPlanPrerequisitesTx(tx, userId, plan); err != nil {
			return nil, err
		}
		if err := checkPlanActiveLimitTx(tx, userId, plan, 0); err != nil {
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
	nextReset := int64(0)
	lastReset := int64(0)
	if len(plan.QuotaWindows) == 0 {
		nextReset = calcNextResetTime(now, plan, endUnix)
		if nextReset > 0 {
			lastReset = nowUnix
		}
	}
	sub := &UserSubscription{
		UserId:               userId,
		PlanId:               plan.Id,
		PlanGroupKey:         strings.TrimSpace(plan.PlanGroupKey),
		TierLevel:            plan.TierLevel,
		ScopeType:            plan.ScopeType,
		RouteGroups:          plan.RouteGroups,
		AllowedModels:        plan.AllowedModels,
		ExhaustedPolicy:      plan.ExhaustedPolicy,
		BillingRatioOverride: plan.BillingRatioOverride,
		AmountTotal:          plan.TotalAmount,
		AmountUsed:           0,
		PriceAmount:          plan.PriceAmount,
		StartTime:            nowUnix,
		EndTime:              endUnix,
		Status:               "active",
		Source:               source,
		LastResetTime:        lastReset,
		NextResetTime:        nextReset,
		AllowWalletOverflow:  plan.ExhaustedPolicy == SubscriptionExhaustedFallbackNextOrWallet,
		CreatedAt:            nowUnix,
		UpdatedAt:            nowUnix,
	}
	sub.SerializeV2Fields()
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	if tx.Migrator().HasTable(&UserSubscriptionWindow{}) && len(plan.QuotaWindows) > 0 {
		if err := initWindowsForSubscriptionTx(tx, sub, plan.QuotaWindows, nowUnix); err != nil {
			return nil, err
		}
	}
	return sub, nil
}

func renewUserSubscriptionTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, targetSubId int, source string) (*UserSubscription, error) {
	nowUnix := dbTimestamp(tx)
	var target UserSubscription
	q := lockForUpdate(tx).Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", nowUnix)
	if targetSubId > 0 {
		q = q.Where("id = ?", targetSubId)
	}
	err := q.Order("end_time desc, id desc").First(&target).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// Gracefully fall back to creating a fresh active subscription if the target expired
		// between checkout start and payment callback.
		return createUserSubscriptionV2FromPlanTx(tx, userId, plan, source, false)
	}
	if err != nil {
		return nil, err
	}
	if err := checkPlanMaxPurchaseTx(tx, userId, plan); err != nil {
		return nil, err
	}
	newEnd, err := calcPlanEndTime(time.Unix(target.EndTime, 0), plan)
	if err != nil {
		return nil, err
	}
	target.EndTime = newEnd
	if plan.TotalAmount > 0 && target.AmountTotal > 0 {
		target.AmountTotal += plan.TotalAmount
	}
	target.UpdatedAt = nowUnix
	if err := tx.Save(&target).Error; err != nil {
		return nil, err
	}
	return &target, nil
}

func PurchaseSubscriptionWithBalanceV2(userId int, planId int, actionType string, targetSubId int) error {
	if userId <= 0 || planId <= 0 || targetSubId < 0 {
		return errors.New("invalid parameters")
	}
	var logPlanTitle string
	var logMoney float64
	var chargedQuota int
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		plan, err := loadSubscriptionPlan(tx, planId)
		if err != nil {
			return err
		}
		plan.NormalizeDefaults()
		plan.HydrateV2Fields()
		if !plan.Enabled {
			return common.NewMessage("Subscription plan is not enabled")
		}
		if plan.AllowBalancePay != nil && !*plan.AllowBalancePay {
			return common.NewMessage("This plan does not allow balance redemption")
		}
		var user User
		if err := lockForUpdate(tx).Where("id = ?", userId).First(&user).Error; err != nil {
			return err
		}
		now := dbTimestamp(tx)
		_, _, _, err = expireUserDueSubscriptionsTx(tx, userId, now, targetSubId)
		if err != nil {
			return err
		}
		preview, err := previewSubscriptionCheckoutTx(tx, userId, plan, actionType, targetSubId, now, false)
		if err != nil {
			return err
		}
		requiredQuota := preview.BalanceQuota
		if requiredQuota > 0 && user.Quota < requiredQuota {
			return common.NewMessage("Insufficient balance")
		}
		if requiredQuota > 0 {
			if err := tx.Model(&User{}).Where("id = ?", userId).Update("quota", gorm.Expr("quota - ?", requiredQuota)).Error; err != nil {
				return err
			}
		}

		switch preview.ActionType {
		case SubscriptionActionRenew:
			if _, err := renewUserSubscriptionTx(tx, userId, plan, preview.TargetSubscriptionId, PaymentMethodBalance); err != nil {
				return err
			}
		case SubscriptionActionUpgrade:
			if err := tx.Model(&UserSubscription{}).Where("id = ?", preview.SourceSubscriptionId).Updates(map[string]any{
				"status":     "upgraded",
				"end_time":   now,
				"updated_at": now,
			}).Error; err != nil {
				return err
			}
			if _, err := createUserSubscriptionV2FromPlanTx(tx, userId, plan, PaymentMethodBalance, false); err != nil {
				return err
			}
		default:
			if _, err := createUserSubscriptionV2FromPlanTx(tx, userId, plan, PaymentMethodBalance, true); err != nil {
				return err
			}
		}

		orderTime := common.GetTimestamp()
		tradeNo := fmt.Sprintf("SUBBALUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().UnixNano())
		order := &SubscriptionOrder{
			UserId:                    userId,
			PlanId:                    plan.Id,
			Money:                     preview.PayableAmount,
			ActionType:                preview.ActionType,
			TargetSubscriptionId:      preview.TargetSubscriptionId,
			UpgradeFromSubscriptionId: preview.SourceSubscriptionId,
			UpgradeCreditAmount:       preview.CreditAmount,
			TradeNo:                   tradeNo,
			PaymentMethod:             PaymentMethodBalance,
			PaymentProvider:           PaymentProviderBalance,
			Status:                    common.TopUpStatusSuccess,
			CreateTime:                orderTime,
			CompleteTime:              orderTime,
			ProviderPayload:           fmt.Sprintf("charged_quota=%d", requiredQuota),
		}
		if err := tx.Create(order).Error; err != nil {
			return err
		}
		logPlanTitle = plan.Title
		logMoney = preview.PayableAmount
		chargedQuota = requiredQuota
		return nil
	})
	if err != nil {
		return err
	}
	if chargedQuota > 0 {
		if err := cacheDecrUserQuota(userId, int64(chargedQuota)); err != nil {
			common.SysLog(common.LogText("failed to decrease user quota cache after subscription balance purchase: %s", err.Error()))
		}
	}
	InvalidateActiveSubscriptionGroupsCache(userId)
	RecordLog(userId, LogTypeTopup, common.NewMessage("Subscription purchased with balance, plan: {{plan}}, payment amount: {{amount}}, quota deducted: {{quota}}", map[string]any{
		"plan":   logPlanTitle,
		"amount": fmt.Sprintf("%.2f", logMoney),
		"quota":  chargedQuota,
	}))
	return nil
}

func CompleteSubscriptionOrderV2(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var logUserId int
	var logPlanTitle string
	var logMoney float64
	var logPaymentMethod string
	var fallbackQuota int
	var isFallback bool
	var commissionNotices []SettledCommissionNotice

	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockAccessControl(tx); err != nil {
			return err
		}
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			return ErrSubscriptionOrderNotFound
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == common.TopUpStatusSuccess {
			return nil
		}
		if order.Status != common.TopUpStatusPending {
			return ErrSubscriptionOrderStatusInvalid
		}
		plan, err := loadSubscriptionPlan(tx, order.PlanId)
		if err != nil {
			return err
		}
		plan.NormalizeDefaults()
		plan.HydrateV2Fields()

		var userRow User
		if err := lockForUpdate(tx).Select("id").Where("id = ?", order.UserId).First(&userRow).Error; err != nil {
			return err
		}
		now := dbTimestamp(tx)
		sourceSubId := order.UpgradeFromSubscriptionId
		if sourceSubId == 0 && order.ActionType == SubscriptionActionUpgrade {
			sourceSubId = order.TargetSubscriptionId
		}
		if _, _, _, err := expireUserDueSubscriptionsTx(tx, order.UserId, now, sourceSubId); err != nil {
			return err
		}

		action := strings.TrimSpace(order.ActionType)
		if sourceSubId > 0 && (action == "" || action == SubscriptionActionPurchase) {
			action = SubscriptionActionUpgrade
		}
		if action == "" {
			action = SubscriptionActionPurchase
		}

		targetSubID := order.TargetSubscriptionId
		if action == SubscriptionActionUpgrade {
			targetSubID = sourceSubId
		}
		if targetSubID > 0 && (action == SubscriptionActionUpgrade || action == SubscriptionActionRenew) {
			// Keep billing or admin mutations from changing the quote during fulfillment.
			var target UserSubscription
			if err := lockForUpdate(tx).Select("id").Where("id = ? AND user_id = ?", targetSubID, order.UserId).Find(&target).Error; err != nil {
				return err
			}
		}
		// Checkout already accepted the plan and its prerequisites. Recheck current
		// capacity and targets now that fulfillment is serialized.
		preview, eligibilityErr := previewSubscriptionCheckoutTx(tx, order.UserId, plan, action, targetSubID, now, true)
		fallbackReason := ""
		if eligibilityErr != nil {
			var message *common.Message
			if !errors.As(eligibilityErr, &message) {
				return eligibilityErr
			}
			switch message.Key {
			case "Source subscription not found", "Source subscription is not active":
				fallbackReason = "source_subscription_unavailable"
			case "No active subscription found to renew":
				fallbackReason = "renewal_target_unavailable"
			default:
				fallbackReason = "checkout_no_longer_eligible"
			}
		} else if action == SubscriptionActionUpgrade {
			priceDelta := decimal.NewFromFloat(preview.PayableAmount).Round(2).Sub(decimal.NewFromFloat(order.Money).Round(2)).Abs()
			creditDelta := decimal.NewFromFloat(preview.CreditAmount).Round(2).Sub(decimal.NewFromFloat(order.UpgradeCreditAmount).Round(2)).Abs()
			if creditDelta.GreaterThan(decimal.NewFromFloat(0.01)) || priceDelta.GreaterThan(decimal.NewFromFloat(0.01)) {
				fallbackReason = "upgrade_quote_changed"
			}
		}

		if fallbackReason != "" {
			isFallback = true
			if order.Money > 0 {
				fallbackQuota, err = calcSubscriptionBalanceQuota(order.Money)
				if err != nil {
					return err
				}
				if fallbackQuota > 0 {
					if err := creditTopUpQuota(tx, order.UserId, fallbackQuota, nil); err != nil {
						return err
					}
				}
			}
		} else {
			switch action {
			case SubscriptionActionUpgrade:
				if err := tx.Model(&UserSubscription{}).Where("id = ?", preview.SourceSubscriptionId).Updates(map[string]any{
					"status":     "upgraded",
					"end_time":   now,
					"updated_at": now,
				}).Error; err != nil {
					return err
				}
				if _, err := createUserSubscriptionV2FromPlanTx(tx, order.UserId, plan, "order", false); err != nil {
					return err
				}
			case SubscriptionActionRenew:
				if _, err := renewUserSubscriptionTx(tx, order.UserId, plan, preview.TargetSubscriptionId, "order"); err != nil {
					return err
				}
			default:
				if _, err := createUserSubscriptionV2FromPlanTx(tx, order.UserId, plan, "order", false); err != nil {
					return err
				}
			}
		}

		if err := upsertSubscriptionTopUpWithAmountTx(tx, &order, int64(fallbackQuota)); err != nil {
			return err
		}
		order.Status = common.TopUpStatusSuccess
		order.CompleteTime = common.GetTimestamp()
		if providerPayload != "" {
			order.ProviderPayload = providerPayload
		}
		if isFallback {
			fallbackKind := "checkout_fallback"
			if action == SubscriptionActionUpgrade {
				fallbackKind = "upgrade_fallback"
			}
			note := fmt.Sprintf("%s=wallet_credit;reason=%s;target_sub=%d;credited_quota=%d", fallbackKind, fallbackReason, targetSubID, fallbackQuota)
			order.ProviderPayload = strings.TrimSpace(order.ProviderPayload + "\n" + note)
		}
		if actualPaymentMethod != "" && order.PaymentMethod != actualPaymentMethod {
			order.PaymentMethod = actualPaymentMethod
		}
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		if order.PaymentProvider != PaymentProviderBalance && order.PaymentMethod != PaymentMethodBalance && order.Money > 0 {
			if baseQuota, quotaErr := calcSubscriptionBalanceQuota(order.Money); quotaErr == nil && baseQuota > 0 {
				var commErr error
				commissionNotices, commErr = SettleTopUpCommissionTx(tx, TopUpCommissionRequest{
					EventKey:     "subscription:" + order.TradeNo,
					SourceUserId: order.UserId,
					SourceType:   AffiliateSourceSubscription,
					SourceRef:    order.TradeNo,
					BaseQuota:    baseQuota,
				})
				if commErr != nil {
					return commErr
				}
			}
		}
		logUserId = order.UserId
		logPlanTitle = plan.Title
		logMoney = order.Money
		logPaymentMethod = order.PaymentMethod
		return nil
	})
	if err != nil {
		return err
	}
	if logUserId > 0 {
		InvalidateActiveSubscriptionGroupsCache(logUserId)
	}
	if isFallback && fallbackQuota > 0 && logUserId > 0 {
		syncCreditUserQuotaCache(logUserId, fallbackQuota, common.LogText("subscription checkout fallback"))
	}
	RecordSettledCommissionLogs(commissionNotices)
	if logUserId > 0 {
		if isFallback {
			RecordLog(logUserId, LogTypeTopup, common.NewMessage("Subscription checkout could not be fulfilled, credited {{quota}} quota to wallet balance (plan: {{plan}}, payment amount: {{amount}}, payment method: {{method}})", map[string]any{
				"quota":  fallbackQuota,
				"plan":   logPlanTitle,
				"amount": fmt.Sprintf("%.2f", logMoney),
				"method": logPaymentMethod,
			}))
		} else {
			RecordLog(logUserId, LogTypeTopup, common.NewMessage("Subscription purchased, plan: {{plan}}, payment amount: {{amount}}, payment method: {{method}}", map[string]any{
				"plan":   logPlanTitle,
				"amount": fmt.Sprintf("%.2f", logMoney),
				"method": logPaymentMethod,
			}))
		}
	}
	return nil
}

func AdminExtendUserSubscription(subId int, durationUnit string, durationValue int, customSeconds int64) (*UserSubscription, error) {
	if subId <= 0 {
		return nil, common.NewMessage("Invalid subscription ID")
	}
	tempPlan := &SubscriptionPlan{
		DurationUnit:  strings.TrimSpace(durationUnit),
		DurationValue: durationValue,
		CustomSeconds: customSeconds,
	}
	var updated UserSubscription
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Where("id = ?", subId).First(&updated).Error; err != nil {
			return err
		}
		now := dbTimestamp(tx)
		base := updated.EndTime
		if base < now {
			base = now
		}
		newEnd, err := calcPlanEndTime(time.Unix(base, 0), tempPlan)
		if err != nil {
			return err
		}
		updated.EndTime = newEnd
		if updated.Status == "expired" {
			updated.Status = "active"
		}
		updated.UpdatedAt = now
		return tx.Save(&updated).Error
	})
	if err != nil {
		return nil, err
	}
	InvalidateActiveSubscriptionGroupsCache(updated.UserId)
	updated.HydrateV2Fields()
	return &updated, nil
}

func AdminResetUserSubscriptionWindows(subId int, windowKeys []string, advanceResetTime bool) (*UserSubscription, error) {
	if subId <= 0 {
		return nil, common.NewMessage("Invalid subscription ID")
	}
	var updated UserSubscription
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Where("id = ?", subId).First(&updated).Error; err != nil {
			return err
		}
		now := dbTimestamp(tx)
		if len(windowKeys) == 0 {
			updated.AmountUsed = 0
			if advanceResetTime {
				if plan, err := getSubscriptionPlanByIdTx(tx, updated.PlanId); err == nil && plan != nil {
					nextReset := calcNextResetTime(time.Unix(now, 0), plan, updated.EndTime)
					updated.NextResetTime = nextReset
					if nextReset > 0 {
						updated.LastResetTime = now
					} else {
						updated.LastResetTime = 0
					}
				}
			}
			updated.UpdatedAt = now
			if err := tx.Save(&updated).Error; err != nil {
				return err
			}
		}
		if tx.Migrator().HasTable(&UserSubscriptionWindow{}) {
			q := lockForUpdate(tx).Where("user_subscription_id = ?", subId)
			if len(windowKeys) > 0 {
				q = q.Where("window_key IN ?", windowKeys)
			}
			var windows []UserSubscriptionWindow
			if err := q.Order("window_key asc").Find(&windows).Error; err != nil {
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
	})
	if err != nil {
		return nil, err
	}
	updated.HydrateV2Fields()
	if DB.Migrator().HasTable(&UserSubscriptionWindow{}) {
		_ = DB.Where("user_subscription_id = ?", updated.Id).Order("id asc").Find(&updated.Windows).Error
	}
	return &updated, nil
}

type AdminUserSubscriptionItem struct {
	Subscription UserSubscription `json:"subscription"`
	Username     string           `json:"username"`
	UserEmail    string           `json:"user_email"`
	PlanTitle    string           `json:"plan_title"`
	PlanPrice    float64          `json:"plan_price"`
}

// AssociatedRouteGroups returns the subscription's explicit group associations
// for admin counts and filters. Legacy subscriptions recorded their association
// in UpgradeGroup, even if migration gave them universal billing scope.
func (s *UserSubscription) AssociatedRouteGroups() []string {
	s.HydrateV2Fields()
	if s.ScopeType == SubscriptionScopeRouteGroups {
		return s.RouteGroups
	}
	if group := strings.TrimSpace(s.UpgradeGroup); group != "" {
		return []string{group}
	}
	return nil
}

func listSubscriptionsForRoute(query *gorm.DB, routeGroupID string, page, pageSize int) ([]UserSubscription, int64, error) {
	rows, err := query.Order("id desc").Rows()
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	subs := make([]UserSubscription, 0, pageSize)
	var total int64
	for rows.Next() {
		var sub UserSubscription
		if err := query.ScanRows(rows, &sub); err != nil {
			return nil, 0, err
		}
		if slices.Contains(sub.AssociatedRouteGroups(), routeGroupID) {
			if total/int64(pageSize)+1 == int64(page) {
				subs = append(subs, sub)
			}
			total++
		}
	}
	return subs, total, rows.Err()
}

func AdminListAllUserSubscriptions(keyword string, planId int, status, routeGroupID string, page, pageSize int) ([]AdminUserSubscriptionItem, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 100 {
		pageSize = 20
	}
	now := GetDBTimestamp()
	query := DB.Model(&UserSubscription{})
	if planId > 0 {
		query = query.Where("plan_id = ?", planId)
	}
	switch strings.TrimSpace(status) {
	case "active":
		query = query.Where("status = ? AND end_time > ?", "active", now)
	case "expired":
		query = query.Where("(status = ? OR (status = ? AND end_time <= ?))", "expired", "active", now)
	case "cancelled", "upgraded":
		query = query.Where("status = ?", strings.TrimSpace(status))
	}
	if kw := strings.TrimSpace(keyword); kw != "" {
		var userIDs []int
		pattern := "%" + strings.ToLower(strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(kw)) + "%"
		if err := DB.Model(&User{}).
			Where("LOWER(username) LIKE ? ESCAPE '!' OR LOWER(email) LIKE ? ESCAPE '!'", pattern, pattern).
			Pluck("id", &userIDs).Error; err != nil {
			return nil, 0, err
		}
		if len(userIDs) == 0 {
			return []AdminUserSubscriptionItem{}, 0, nil
		}
		query = query.Where("user_id IN ?", userIDs)
	}

	var total int64
	var subs []UserSubscription
	if routeGroupID = strings.TrimSpace(routeGroupID); routeGroupID != "" {
		// Scope is stored as a text snapshot, including a legacy fallback. Scan
		// in ID order so exact matching, totals, and pagination work on every DB.
		var err error
		subs, total, err = listSubscriptionsForRoute(query, routeGroupID, page, pageSize)
		if err != nil {
			return nil, 0, err
		}
	} else {
		if err := query.Count(&total).Error; err != nil {
			return nil, 0, err
		}
		if err := query.Order("id desc").Offset((page - 1) * pageSize).Limit(pageSize).Find(&subs).Error; err != nil {
			return nil, 0, err
		}
	}
	if len(subs) == 0 {
		return []AdminUserSubscriptionItem{}, total, nil
	}

	userIDSet := make([]int, 0, len(subs))
	for _, s := range subs {
		if !slices.Contains(userIDSet, s.UserId) {
			userIDSet = append(userIDSet, s.UserId)
		}
	}
	var users []User
	_ = DB.Select("id", "username", "email").Where("id IN ?", userIDSet).Find(&users).Error
	userMap := make(map[int]User, len(users))
	for _, u := range users {
		userMap[u.Id] = u
	}

	windowsBySub := hydrateSubscriptionWindowsReadOnly(subs, now)
	planCache := make(map[int]*SubscriptionPlan)
	items := make([]AdminUserSubscriptionItem, 0, len(subs))
	for i := range subs {
		subs[i].HydrateV2Fields()
		subs[i].Windows = windowsBySub[subs[i].Id]
		item := AdminUserSubscriptionItem{
			Subscription: subs[i],
		}
		if u, ok := userMap[subs[i].UserId]; ok {
			item.Username = u.Username
			item.UserEmail = u.Email
		}
		plan, cached := planCache[subs[i].PlanId]
		if !cached {
			if loaded, err := getSubscriptionPlanByIdTx(nil, subs[i].PlanId); err == nil {
				plan = loaded
			}
			planCache[subs[i].PlanId] = plan
		}
		if plan != nil {
			item.PlanTitle = plan.Title
			item.PlanPrice = plan.PriceAmount
		}
		items = append(items, item)
	}
	return items, total, nil
}

func ResetDueSubscriptionWindowsTx(limit int) (int, error) {
	if DB == nil || !DB.Migrator().HasTable(&UserSubscriptionWindow{}) {
		return 0, nil
	}
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var due []UserSubscriptionWindow
	if err := DB.Where("window_reset_at > 0 AND window_reset_at <= ?", now).
		Order("window_reset_at asc, id asc").
		Limit(limit).
		Find(&due).Error; err != nil {
		return 0, err
	}
	if len(due) == 0 {
		return 0, nil
	}
	resetCount := 0
	for _, item := range due {
		err := DB.Transaction(func(tx *gorm.DB) error {
			var locked UserSubscriptionWindow
			if err := lockForUpdate(tx).
				Where("id = ? AND window_reset_at > 0 AND window_reset_at <= ?", item.Id, now).
				First(&locked).Error; err != nil {
				return nil
			}
			if maybeResetSubscriptionWindow(&locked, now) {
				if err := tx.Save(&locked).Error; err != nil {
					return err
				}
				resetCount++
			}
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// ListActiveUserSubscriptionsWithWindows returns the user's non-expired active
// subscriptions with v2 fields and virtual-reset quota windows hydrated.
func ListActiveUserSubscriptionsWithWindows(userId int) ([]UserSubscription, error) {
	if DB == nil || userId <= 0 || !DB.Migrator().HasTable(&UserSubscription{}) {
		return nil, nil
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	for i := range subs {
		subs[i].HydrateV2Fields()
	}
	windowsBySub := hydrateSubscriptionWindowsReadOnly(subs, now)
	for i := range subs {
		subs[i].Windows = windowsBySub[subs[i].Id]
	}
	return subs, nil
}
