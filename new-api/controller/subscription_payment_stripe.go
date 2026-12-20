package controller

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"github.com/stripe/stripe-go/v81"
	"github.com/stripe/stripe-go/v81/checkout/session"
	"github.com/thanhpk/randstr"
)

type SubscriptionStripePayRequest struct {
	PlanId                    int    `json:"plan_id"`
	ActionType                string `json:"action_type"`
	TargetSubscriptionId      int    `json:"target_subscription_id"`
	UpgradeFromSubscriptionId int    `json:"upgrade_from_subscription_id"`
}

func SubscriptionRequestStripePay(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	var req SubscriptionStripePayRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 || req.UpgradeFromSubscriptionId < 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	plan, err := model.GetSubscriptionPlanById(req.PlanId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !plan.Enabled {
		common.ApiErrorT(c, "Subscription plan is not enabled")
		return
	}
	if req.TargetSubscriptionId <= 0 && req.UpgradeFromSubscriptionId > 0 {
		req.TargetSubscriptionId = req.UpgradeFromSubscriptionId
	}
	if req.ActionType == "" && req.UpgradeFromSubscriptionId > 0 {
		req.ActionType = model.SubscriptionActionUpgrade
	}
	if req.ActionType != model.SubscriptionActionUpgrade && plan.StripePriceId == "" {
		common.ApiErrorT(c, "StripePriceId is not configured for this plan")
		return
	}
	if !strings.HasPrefix(setting.StripeApiSecret, "sk_") && !strings.HasPrefix(setting.StripeApiSecret, "rk_") {
		common.ApiErrorT(c, "Stripe is not configured or key is invalid")
		return
	}
	if setting.StripeWebhookSecret == "" {
		common.ApiErrorT(c, "Stripe webhook is not configured")
		return
	}

	userId := c.GetInt("id")
	user, err := model.GetUserById(userId, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if user == nil {
		common.ApiErrorT(c, "User does not exist")
		return
	}

	if err := plan.CheckPurchasePrerequisite(model.DB, userId); err != nil {
		common.ApiError(c, err)
		return
	}
	if plan.MaxPurchasePerUser > 0 {
		count, err := model.CountUserSubscriptionsByPlan(userId, plan.Id)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if count >= int64(plan.MaxPurchasePerUser) {
			common.ApiErrorT(c, "Purchase limit for this plan has been reached")
			return
		}
	}

	preview, _, err := prepareSubscriptionCheckout(userId, plan.Id, req.ActionType, req.TargetSubscriptionId, req.UpgradeFromSubscriptionId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	payableAmount := preview.PayableAmount
	creditAmount := preview.CreditAmount
	if payableAmount < 0.50 {
		common.ApiErrorT(c, "Upgrade difference is too low for Stripe, please use another payment method")
		return
	}
	upgradeFromID := 0
	if preview.ActionType == model.SubscriptionActionUpgrade {
		upgradeFromID = preview.TargetSubscriptionId
	}
	reference := fmt.Sprintf("sub-stripe-ref-%d-%d-%s", user.Id, time.Now().UnixMilli(), randstr.String(4))
	referenceId := "sub_ref_" + common.Sha1([]byte(reference))

	var payLink string
	if preview.ActionType == model.SubscriptionActionUpgrade || plan.StripePriceId == "" {
		payLink, err = genStripeSubscriptionUpgradeLink(referenceId, user.StripeCustomer, user.Email, plan.Title, plan.Currency, payableAmount)
	} else {
		payLink, err = genStripeSubscriptionLink(referenceId, user.StripeCustomer, user.Email, plan.StripePriceId)
	}
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Stripe failed to create subscription payment link trade_no=%s plan_id=%d error=%q", referenceId, plan.Id, err.Error()))
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}

	order := &model.SubscriptionOrder{
		UserId:                    userId,
		PlanId:                    plan.Id,
		Money:                     payableAmount,
		TradeNo:                   referenceId,
		PaymentMethod:             model.PaymentMethodStripe,
		PaymentProvider:           model.PaymentProviderStripe,
		CreateTime:                time.Now().Unix(),
		Status:                    common.TopUpStatusPending,
		ActionType:                preview.ActionType,
		TargetSubscriptionId:      preview.TargetSubscriptionId,
		UpgradeFromSubscriptionId: upgradeFromID,
		UpgradeCreditAmount:       creditAmount,
	}
	if err := order.InsertForCheckout(); err != nil {
		paymentError(c, common.NewMessage("Failed to create order"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "success",
		"data": gin.H{
			"pay_link": payLink,
		},
	})
}

func applyStripeSubscriptionCustomer(params *stripe.CheckoutSessionParams, customerId string, email string) {
	if customerId == "" {
		if email != "" {
			params.CustomerEmail = stripe.String(email)
		}
		params.CustomerCreation = stripe.String(string(stripe.CheckoutSessionCustomerCreationAlways))
		return
	}
	params.Customer = stripe.String(customerId)
}

func genStripeSubscriptionLink(referenceId string, customerId string, email string, priceId string) (string, error) {
	stripe.Key = setting.StripeApiSecret

	params := &stripe.CheckoutSessionParams{
		ClientReferenceID: stripe.String(referenceId),
		SuccessURL:        stripe.String(paymentReturnPath("/wallet")),
		CancelURL:         stripe.String(paymentReturnPath("/wallet")),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				Price:    stripe.String(priceId),
				Quantity: stripe.Int64(1),
			},
		},
		Mode: stripe.String(string(stripe.CheckoutSessionModeSubscription)),
	}
	applyStripeSubscriptionCustomer(params, customerId, email)

	result, err := session.New(params)
	if err != nil {
		return "", err
	}
	return result.URL, nil
}

func genStripeSubscriptionUpgradeLink(referenceId string, customerId string, email string, planTitle string, currency string, payableAmount float64) (string, error) {
	stripe.Key = setting.StripeApiSecret

	productName := strings.TrimSpace(planTitle)
	if productName == "" {
		productName = "Subscription Upgrade"
	}
	normalizedCurrency := strings.ToLower(strings.TrimSpace(currency))
	if normalizedCurrency == "" {
		normalizedCurrency = "usd"
	}
	unitAmountCents := decimal.NewFromFloat(payableAmount).Mul(decimal.NewFromInt(100)).Round(0).IntPart()

	params := &stripe.CheckoutSessionParams{
		ClientReferenceID: stripe.String(referenceId),
		SuccessURL:        stripe.String(paymentReturnPath("/wallet")),
		CancelURL:         stripe.String(paymentReturnPath("/wallet")),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				PriceData: &stripe.CheckoutSessionLineItemPriceDataParams{
					Currency: stripe.String(normalizedCurrency),
					ProductData: &stripe.CheckoutSessionLineItemPriceDataProductDataParams{
						Name: stripe.String(productName),
					},
					UnitAmount: stripe.Int64(unitAmountCents),
				},
				Quantity: stripe.Int64(1),
			},
		},
		Mode: stripe.String(string(stripe.CheckoutSessionModePayment)),
	}
	applyStripeSubscriptionCustomer(params, customerId, email)

	result, err := session.New(params)
	if err != nil {
		return "", err
	}
	return result.URL, nil
}
