package controller

import (
	"cmp"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type userGroupSummaryDTO struct {
	model.UserGroup
	UserCount         int64 `json:"user_count"`
	InviteCodeCount   int64 `json:"invite_code_count"`
	AgentDefaultCount int64 `json:"agent_default_count"`
}

func ListUserGroups(c *gin.Context) {
	if !model.IsAccessControlV2Active() {
		if err := model.MigrateAccessAndSubscriptionV2(model.DB); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	var userGroups []model.UserGroup
	if err := model.DB.Order("sort_order asc, id asc").Find(&userGroups).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	userCounts := make(map[string]int64)
	type groupCountRow struct {
		Group string `gorm:"column:grp"`
		Cnt   int64  `gorm:"column:cnt"`
	}
	var uRows []groupCountRow
	if err := model.DB.Model(&model.User{}).
		Select(model.DB.Statement.Quote("group")+" AS grp, COUNT(*) AS cnt").
		Where("deleted_at IS NULL").
		Group(model.DB.Statement.Quote("group")).
		Scan(&uRows).Error; err == nil {
		for _, r := range uRows {
			userCounts[r.Group] = r.Cnt
		}
	}

	inviteCounts := make(map[string]int64)
	if model.DB.Migrator().HasTable(&model.InviteCode{}) {
		var iRows []groupCountRow
		if err := model.DB.Model(&model.InviteCode{}).
			Select("invitee_group AS grp, COUNT(*) AS cnt").
			Group("invitee_group").
			Scan(&iRows).Error; err == nil {
			for _, r := range iRows {
				inviteCounts[r.Group] = r.Cnt
			}
		}
	}

	agentCounts := make(map[string]int64)
	if model.DB.Migrator().HasTable(&model.AgentProfile{}) {
		var aRows []groupCountRow
		if err := model.DB.Model(&model.AgentProfile{}).
			Select("default_invitee_group AS grp, COUNT(*) AS cnt").
			Group("default_invitee_group").
			Scan(&aRows).Error; err == nil {
			for _, r := range aRows {
				agentCounts[r.Group] = r.Cnt
			}
		}
	}

	items := make([]userGroupSummaryDTO, 0, len(userGroups))
	for i := range userGroups {
		userGroups[i].Normalize()
		ug := userGroups[i]
		items = append(items, userGroupSummaryDTO{
			UserGroup:         ug,
			UserCount:         userCounts[ug.ID],
			InviteCodeCount:   inviteCounts[ug.ID],
			AgentDefaultCount: agentCounts[ug.ID],
		})
	}
	common.ApiSuccess(c, items)
}

func CreateUserGroup(c *gin.Context) {
	var req model.UserGroup
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	created, err := model.CreateUserGroup(c.GetInt("id"), req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, created)
}

func UpdateUserGroup(c *gin.Context) {
	var req model.UserGroup
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if id := strings.TrimSpace(c.Param("id")); id != "" {
		req.ID = id
	}
	updated, err := model.UpdateUserGroup(c.GetInt("id"), req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, updated)
}

type userGroupStatusRequest struct {
	Status string `json:"status"`
}

func UpdateUserGroupStatus(c *gin.Context) {
	var req userGroupStatusRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.SetUserGroupStatus(c.GetInt("id"), c.Param("id"), req.Status); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": c.Param("id"), "status": req.Status})
}

func GetUserGroupReferences(c *gin.Context) {
	report, err := model.InspectUserGroupReferences(model.DB, c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

func DeleteUserGroup(c *gin.Context) {
	refs, err := model.DeleteUserGroup(c.GetInt("id"), c.Param("id"))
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

type userGroupTransferRequest struct {
	UserIDs           []int  `json:"user_ids"`
	TargetUserGroupID string `json:"target_user_group_id"`
	Version           string `json:"version"`
}

func TransferUserGroupMembers(c *gin.Context) {
	var req userGroupTransferRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	preview, err := model.TransferUsersToUserGroup(c.GetInt("id"), req.UserIDs, req.TargetUserGroupID, req.Version)
	if err != nil {
		if errors.Is(err, model.ErrGroupPreviewStale) {
			c.JSON(http.StatusConflict, gin.H{
				"success": false,
				"message": common.TranslateMessage(c, err.Error()),
				"data":    preview,
			})
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, preview)
}

func GetUserDirectRouteGrants(c *gin.Context) {
	userID, err := strconv.Atoi(c.Param("id"))
	if err != nil || userID <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	grants, err := model.ListUserDirectRouteGrants(userID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, grants)
}

type replaceUserRouteGrantsRequest struct {
	Grants []model.UserRouteGrantInput `json:"grants"`
}

func ReplaceUserDirectRouteGrants(c *gin.Context) {
	userID, err := strconv.Atoi(c.Param("id"))
	if err != nil || userID <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req replaceUserRouteGrantsRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.ReplaceUserRouteGrants(c.GetInt("id"), userID, req.Grants); err != nil {
		common.ApiError(c, err)
		return
	}
	grants, err := model.ListUserDirectRouteGrants(userID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, grants)
}

// GetSelfEntitlement returns the signed-in user's complete effective permissions
// (user group tier, default route, topup ratio, allowed routes with effective
// multipliers & sources, auto eligibility, and active subscriptions with windows).
func GetSelfEntitlement(c *gin.Context) {
	userID := c.GetInt("id")
	user, err := model.GetUserById(userID, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	ent, err := service.ResolveUserEntitlement(user.Id, user.Role, cmp.Or(user.Group, "default"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, ent)
}
