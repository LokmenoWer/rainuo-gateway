package service

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const (
	BillingSourceWallet       = "wallet"
	BillingSourceSubscription = "subscription"
)

var billingRebindSeq atomic.Uint64

func buildRebindSubRequestID(baseRequestID string, usingGroup string) string {
	base := strings.TrimSpace(baseRequestID)
	if base == "" {
		base = "rebind"
	}
	seq := billingRebindSeq.Add(1)
	candidate := fmt.Sprintf("%s:grp:%s:%d", base, usingGroup, seq)
	if len(candidate) <= 64 {
		return candidate
	}
	// Keep within SubscriptionPreConsumeRecord.RequestId varchar(64).
	sum := sha256.Sum256([]byte(candidate))
	return fmt.Sprintf("grp:%x:%d", sum[:20], seq)
}

// rebindBillingForGroupIfNeeded synchronously refunds an incompatible
// group-bound subscription session when a retry switches to a different group
// and binds a new billing session for the target group.
func rebindBillingForGroupIfNeeded(c *gin.Context, relayInfo *relaycommon.RelayInfo, targetQuota int) (bool, *types.NewAPIError) {
	if relayInfo == nil || relayInfo.Billing == nil {
		return false, nil
	}
	session, ok := relayInfo.Billing.(*BillingSession)
	if !ok {
		return false, nil
	}
	usingGroup := resolveBillingGroup(c, relayInfo)
	if session.matchesBillingGroup(usingGroup) {
		return false, nil
	}
	session.refundSync(c)
	relayInfo.Billing = nil
	if targetQuota <= 0 && (relayInfo.PriceData.FreeModel || (relayInfo.TieredBillingSnapshot != nil && relayInfo.TieredBillingSnapshot.GroupRatio == 0)) {
		return true, nil
	}
	subReqID := buildRebindSubRequestID(relayInfo.RequestId, usingGroup)
	newSession, apiErr := newBillingSessionWithSubRequestId(c, relayInfo, targetQuota, subReqID)
	if apiErr != nil {
		return true, apiErr
	}
	relayInfo.Billing = newSession
	return true, nil
}

// PreConsumeBilling 根据用户计费偏好创建 BillingSession 并执行预扣费。
// 会话存储在 relayInfo.Billing 上，供后续 Settle / Refund 使用。
// 会话已存在时（任务重试换到另一个渠道）把预扣补到 preConsumedQuota，
// 和首次预扣一样必须由余额覆盖。
func PreConsumeBilling(c *gin.Context, preConsumedQuota int, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	if relayInfo != nil && relayInfo.QuotaClamp != nil {
		return types.NewErrorWithStatusCode(
			relayInfo.QuotaClamp,
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if preConsumedQuota < 0 {
		return types.NewErrorWithStatusCode(
			fmt.Errorf("pre-consume quota cannot be negative: %d", preConsumedQuota),
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if relayInfo != nil && relayInfo.Billing != nil {
		if rebound, apiErr := rebindBillingForGroupIfNeeded(c, relayInfo, preConsumedQuota); rebound {
			return apiErr
		}
		if err := relayInfo.Billing.ReserveBeforeSubmit(preConsumedQuota); err != nil {
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return nil
	}
	session, apiErr := NewBillingSession(c, relayInfo, preConsumedQuota)
	if apiErr != nil {
		return apiErr
	}
	relayInfo.Billing = session
	return nil
}

// ---------------------------------------------------------------------------
// SettleBilling — 后结算辅助函数
// ---------------------------------------------------------------------------

// SettleBilling 执行计费结算。如果 RelayInfo 上有 BillingSession 则通过 session 结算，
// 否则回退到旧的 PostConsumeQuota 路径（兼容按次计费等场景）。
func SettleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int) error {
	if relayInfo.Billing != nil {
		preConsumed := relayInfo.Billing.GetPreConsumedQuota()
		delta := actualQuota - preConsumed

		if delta > 0 {
			logger.LogInfo(ctx, common.LogText("charging the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else if delta < 0 {
			logger.LogInfo(ctx, common.LogText("refunding the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(-delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else {
			logger.LogInfo(ctx, common.LogText("pre-consumed quota matches the actual quota, no adjustment: %s (per-request billing)",
				logger.FormatQuota(actualQuota),
			))
		}

		if err := relayInfo.Billing.Settle(actualQuota); err != nil {
			return err
		}

		// 发送额度通知（订阅计费使用订阅剩余额度）
		if actualQuota != 0 {
			if relayInfo.BillingSource == BillingSourceSubscription {
				checkAndSendSubscriptionQuotaNotify(relayInfo)
			} else {
				checkAndSendQuotaNotify(relayInfo, actualQuota-preConsumed, preConsumed)
			}
		}
		return nil
	}

	// 回退：无 BillingSession 时使用旧路径
	quotaDelta := actualQuota - relayInfo.FinalPreConsumedQuota
	if quotaDelta != 0 {
		return PostConsumeQuota(relayInfo, quotaDelta, relayInfo.FinalPreConsumedQuota, true)
	}
	return nil
}
