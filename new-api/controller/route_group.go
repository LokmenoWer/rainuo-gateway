package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

type routeGroupSummaryDTO struct {
	model.RouteGroup
	ChannelCount      int64 `json:"channel_count"`
	ModelCount        int   `json:"model_count"`
	GrantCount        int64 `json:"grant_count"`
	SubscriptionCount int64 `json:"subscription_count"`
}

// GetRouteGroups lists all Layer-1 Route Groups with live operational counts
// and global Auto Routing settings.
func GetRouteGroups(c *gin.Context) {
	if !model.IsAccessControlV2Active() {
		if err := model.MigrateAccessAndSubscriptionV2(model.DB); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	var routes []model.RouteGroup
	if err := model.DB.Order("sort_order asc, id asc").Find(&routes).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	now := model.GetDBTimestamp()

	// Channel and distinct enabled model counts per route group
	channelCounts := make(map[string]int64)
	modelCounts := make(map[string]int)
	type abilityCountRow struct {
		Group    string `gorm:"column:grp"`
		ChanCnt  int64  `gorm:"column:chan_cnt"`
		ModelCnt int    `gorm:"column:model_cnt"`
	}
	var chanRows []abilityCountRow
	if err := model.DB.Table("abilities").
		Select(model.DB.Statement.Quote("group")+" AS grp, COUNT(DISTINCT channel_id) AS chan_cnt, COUNT(DISTINCT model) AS model_cnt").
		Where("enabled = ?", true).
		Group(model.DB.Statement.Quote("group")).
		Scan(&chanRows).Error; err == nil {
		for _, r := range chanRows {
			channelCounts[r.Group] = r.ChanCnt
			modelCounts[r.Group] = r.ModelCnt
		}
	}

	// Active direct grant counts
	grantCounts := make(map[string]int64)
	type grantCountRow struct {
		RouteGroupID string `gorm:"column:route_group_id"`
		Cnt          int64  `gorm:"column:cnt"`
	}
	var grantRows []grantCountRow
	if err := model.DB.Model(&model.UserRouteGrant{}).
		Select("route_group_id, COUNT(*) AS cnt").
		Where("expires_at = 0 OR expires_at > ?", now).
		Group("route_group_id").
		Scan(&grantRows).Error; err == nil {
		for _, r := range grantRows {
			grantCounts[r.RouteGroupID] = r.Cnt
		}
	}

	// Active subscription counts referencing each route group
	subCounts := make(map[string]int64)
	var activeSubs []model.UserSubscription
	if err := model.DB.Select("scope_type, route_groups_json, upgrade_group").
		Where("status = ? AND end_time > ?", "active", now).
		Find(&activeSubs).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for i := range activeSubs {
		for _, rg := range activeSubs[i].AssociatedRouteGroups() {
			subCounts[rg]++
		}
	}

	items := make([]routeGroupSummaryDTO, 0, len(routes))
	for i := range routes {
		routes[i].Normalize()
		rg := routes[i]
		items = append(items, routeGroupSummaryDTO{
			RouteGroup:        rg,
			ChannelCount:      channelCounts[rg.ID],
			ModelCount:        modelCounts[rg.ID],
			GrantCount:        grantCounts[rg.ID],
			SubscriptionCount: subCounts[rg.ID],
		})
	}

	snap := model.GetAccessControlSnapshot()
	autoOrder := []string{}
	if snap != nil && snap.AutoRouteGroupIDs != nil {
		autoOrder = snap.AutoRouteGroupIDs
	}

	common.ApiSuccess(c, gin.H{
		"route_groups": items,
		"auto_settings": gin.H{
			"auto_route_order":       autoOrder,
			"default_use_auto_group": setting.GetDefaultUseAutoGroup(),
			"max_token_auto_groups":  setting.GetMaxTokenAutoGroups(),
			"auto_enabled_for_all":   setting.GetAutoEnabledForAll(),
		},
	})
}

func CreateRouteGroup(c *gin.Context) {
	var req model.RouteGroup
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	created, err := model.CreateRouteGroup(c.GetInt("id"), req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, created)
}

func UpdateRouteGroup(c *gin.Context) {
	var req model.RouteGroup
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if id := strings.TrimSpace(c.Param("id")); id != "" {
		req.ID = id
	}
	updated, err := model.UpdateRouteGroup(c.GetInt("id"), req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, updated)
}

type routeGroupStatusRequest struct {
	Status string `json:"status"`
}

func UpdateRouteGroupStatus(c *gin.Context) {
	var req routeGroupStatusRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.SetRouteGroupStatus(c.GetInt("id"), c.Param("id"), req.Status); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": c.Param("id"), "status": req.Status})
}

func GetRouteGroupReferences(c *gin.Context) {
	report, err := model.InspectRouteGroupReferences(model.DB, c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

func DeleteRouteGroup(c *gin.Context) {
	refs, err := model.DeleteRouteGroup(c.GetInt("id"), c.Param("id"))
	if err != nil {
		if errors.Is(err, model.ErrGroupReferenced) {
			c.JSON(http.StatusConflict, gin.H{
				"success": false,
				"message": common.TranslateMessage(c, err.Error()),
				"data":    refs,
			})
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, refs)
}

type reorderAutoRouteGroupsRequest struct {
	OrderedIDs          []string `json:"ordered_ids"`
	DefaultUseAutoGroup bool     `json:"default_use_auto_group"`
	MaxTokenAutoGroups  int      `json:"max_token_auto_groups"`
	AutoEnabledForAll   bool     `json:"auto_enabled_for_all"`
}

func ReorderAutoRouteGroups(c *gin.Context) {
	var req reorderAutoRouteGroupsRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.ReorderAutoRouteGroups(
		c.GetInt("id"),
		req.OrderedIDs,
		req.DefaultUseAutoGroup,
		req.MaxTokenAutoGroups,
		req.AutoEnabledForAll,
	); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"auto_route_order":       model.GetAccessControlSnapshot().AutoRouteGroupIDs,
		"default_use_auto_group": setting.GetDefaultUseAutoGroup(),
		"max_token_auto_groups":  setting.GetMaxTokenAutoGroups(),
		"auto_enabled_for_all":   setting.GetAutoEnabledForAll(),
	})
}

func ListRouteGroupGrants(c *gin.Context) {
	routeGroupID := strings.TrimSpace(c.Param("id"))
	keyword := c.Query("keyword")
	grantedOnly := c.Query("granted_only") == "true" || c.Query("granted_only") == "1"
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	items, total, err := model.ListRouteGroupGrants(routeGroupID, keyword, grantedOnly, page, pageSize)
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

type upsertRouteGrantRequest struct {
	ExpiresAt int64  `json:"expires_at"`
	Note      string `json:"note"`
}

func UpsertRouteGroupGrant(c *gin.Context) {
	routeGroupID := strings.TrimSpace(c.Param("id"))
	userID, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || userID <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req upsertRouteGrantRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.UpsertUserRouteGrant(c.GetInt("id"), userID, routeGroupID, req.ExpiresAt, req.Note); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"route_group_id": routeGroupID,
		"user_id":        userID,
		"expires_at":     req.ExpiresAt,
		"note":           req.Note,
	})
}

func RevokeRouteGroupGrant(c *gin.Context) {
	routeGroupID := strings.TrimSpace(c.Param("id"))
	userID, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || userID <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	if err := model.RevokeUserRouteGrant(c.GetInt("id"), userID, routeGroupID); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"route_group_id": routeGroupID,
		"user_id":        userID,
	})
}
