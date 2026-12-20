package controller

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

type subscriptionCheckoutPreviewRequest struct {
	PlanId               int    `json:"plan_id"`
	ActionType           string `json:"action_type"`
	TargetSubscriptionId int    `json:"target_subscription_id"`
}

func normalizeAndValidatePlanInput(plan *model.SubscriptionPlan) error {
	if plan == nil {
		return common.NewMessage("Invalid parameters")
	}
	plan.NormalizeDefaults()
	if plan.ScopeType == model.SubscriptionScopeAll {
		plan.UpgradeGroup = ""
		plan.DowngradeGroup = ""
		plan.RouteGroups = []string{}
	}
	if plan.MaxActivePerUser < 0 {
		return common.NewMessage("Purchase limit cannot be negative")
	}
	if plan.BillingRatioOverride != nil && *plan.BillingRatioOverride < 0 {
		return common.NewMessage("Invalid group identifier or ratio")
	}
	specs, err := model.NormalizeQuotaWindowSpecs(plan.QuotaWindows)
	if err != nil {
		return err
	}
	plan.QuotaWindows = specs
	plan.SerializeV2Fields()
	return nil
}

// prepareSubscriptionCheckout builds a verified checkout preview & payable amount
// for both balance checkout and external payment providers (Stripe/Epay/Creem/Waffo).
func prepareSubscriptionCheckout(userId int, planId int, actionType string, targetSubId int, upgradeFromSubId int) (*model.SubscriptionCheckoutPreview, int64, error) {
	if targetSubId <= 0 && upgradeFromSubId > 0 {
		targetSubId = upgradeFromSubId
		if strings.TrimSpace(actionType) == "" {
			actionType = model.SubscriptionActionUpgrade
		}
	}
	preview, err := model.PreviewSubscriptionCheckout(userId, planId, actionType, targetSubId)
	if err != nil {
		return nil, 0, err
	}
	return preview, int64(preview.BalanceQuota), nil
}

func SubscriptionCheckoutPreview(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	var req subscriptionCheckoutPreviewRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	preview, err := model.PreviewSubscriptionCheckout(c.GetInt("id"), req.PlanId, req.ActionType, req.TargetSubscriptionId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, preview)
}

func SubscriptionCheckoutBalance(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	var req subscriptionCheckoutPreviewRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	userId := c.GetInt("id")
	if err := model.PurchaseSubscriptionWithBalanceV2(userId, req.PlanId, req.ActionType, req.TargetSubscriptionId); err != nil {
		common.ApiError(c, err)
		return
	}
	model.BumpSyncTopic(model.SyncTopicAccessControl)
	common.ApiSuccess(c, gin.H{"plan_id": req.PlanId, "action_type": req.ActionType})
}

func AdminListAllUserSubscriptions(c *gin.Context) {
	keyword := c.Query("keyword")
	planId, _ := strconv.Atoi(c.DefaultQuery("plan_id", "0"))
	status := c.Query("status")
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	items, total, err := model.AdminListAllUserSubscriptions(keyword, planId, status, c.Query("route_group_id"), page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     items,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
	})
}

type adminExtendUserSubscriptionRequest struct {
	DurationUnit  string `json:"duration_unit"`
	DurationValue int    `json:"duration_value"`
	CustomSeconds int64  `json:"custom_seconds"`
}

func AdminExtendUserSubscription(c *gin.Context) {
	subId, err := strconv.Atoi(c.Param("id"))
	if err != nil || subId <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req adminExtendUserSubscriptionRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	updated, err := model.AdminExtendUserSubscription(subId, req.DurationUnit, req.DurationValue, req.CustomSeconds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, updated)
}

type adminResetUserSubscriptionWindowsRequest struct {
	WindowKeys       []string `json:"window_keys"`
	AdvanceResetTime bool     `json:"advance_reset_time"`
}

func AdminResetUserSubscriptionWindows(c *gin.Context) {
	subId, err := strconv.Atoi(c.Param("id"))
	if err != nil || subId <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req adminResetUserSubscriptionWindowsRequest
	if c.Request.ContentLength != 0 {
		if err := common.DecodeJson(c.Request.Body, &req); err != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	updated, err := model.AdminResetUserSubscriptionWindows(subId, req.WindowKeys, req.AdvanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, updated)
}
