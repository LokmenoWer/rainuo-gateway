package service

import (
	"cmp"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func formatWindowResetTime(ts int64) string {
	if ts <= 0 {
		return ""
	}
	return time.Unix(ts, 0).UTC().Format(time.RFC3339)
}

func mapSubscriptionPreConsumeError(c *gin.Context, lang string, err error) *types.NewAPIError {
	if err == nil {
		return nil
	}
	var subErr *model.SubscriptionPreConsumeError
	if errors.As(err, &subErr) {
		if subErr.Reason == "window_exhausted" {
			windowName := cmp.Or(subErr.BlockedByWindowName, subErr.BlockedByWindowKey, "quota window")
			resetAt := formatWindowResetTime(subErr.NextResetAt)
			msg := fmt.Sprintf("subscription quota window '%s' exhausted", windowName)
			if resetAt != "" {
				msg = fmt.Sprintf("%s, resets at %s", msg, resetAt)
			}
			return types.NewErrorWithStatusCode(
				errors.New(msg),
				types.ErrorCodeInsufficientUserQuota,
				http.StatusTooManyRequests,
				types.ErrOptionWithSkipRetry(),
				types.ErrOptionWithNoRecordErrorLog(),
			)
		}
		errMsg := subErr.Error()
		msg := translateSubscriptionInsufficient(c, lang, errMsg)
		return types.NewErrorWithStatusCode(
			errors.New(msg),
			types.ErrorCodeInsufficientUserQuota,
			http.StatusForbidden,
			types.ErrOptionWithSkipRetry(),
			types.ErrOptionWithNoRecordErrorLog(),
		)
	}
	errMsg := err.Error()
	if errors.Is(err, model.ErrNoActiveSubscription) ||
		errors.Is(err, model.ErrNoActiveSubscriptionForGroup) ||
		errors.Is(err, model.ErrSubscriptionQuotaInsufficient) ||
		strings.Contains(errMsg, "no active subscription") ||
		strings.Contains(errMsg, "subscription quota insufficient") {
		return types.NewErrorWithStatusCode(
			errors.New(translateSubscriptionInsufficient(c, lang, errMsg)),
			types.ErrorCodeInsufficientUserQuota,
			http.StatusForbidden,
			types.ErrOptionWithSkipRetry(),
			types.ErrOptionWithNoRecordErrorLog(),
		)
	}
	return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
}

func translateSubscriptionInsufficient(c *gin.Context, lang, errMsg string) string {
	params := map[string]any{"Error": errMsg}
	if c != nil {
		return i18n.T(c, i18n.MsgQuotaSubscriptionInsufficient, params)
	}
	if lang != "" {
		return i18n.Translate(lang, i18n.MsgQuotaSubscriptionInsufficient, params)
	}
	return errMsg
}
