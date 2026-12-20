package controller

import (
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type managedGroup struct {
	model.GroupProfile
	Ratio        float64  `json:"ratio"`
	Members      int64    `json:"members"`
	Models       []string `json:"models"`
	CanUse       bool     `json:"can_use"`
	AccessSource string   `json:"access_source,omitempty"`
}

func ListManagedGroups(c *gin.Context) {
	cfg, err := model.ReadGroupConfiguration(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	profiles, err := model.GroupProfiles()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var counts []struct {
		Group string
		Count int64
	}
	groupColumn := model.DB.Statement.Quote("group")
	if err := model.DB.Model(&model.User{}).Select(groupColumn + ", COUNT(*) AS count").Group(groupColumn).Scan(&counts).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	members := make(map[string]int64, len(counts))
	for _, row := range counts {
		members[row.Group] = row.Count
	}
	access := service.RequestGroupAccess(c, c.GetString("group"))
	groups := make([]managedGroup, 0, len(cfg.Ratios))
	for id, ratio := range cfg.Ratios {
		if id == "auto" || id == "" {
			continue
		}
		profile := profiles[id]
		profile.ID = id
		models := service.GetGroupsEnabledModels([]string{id})
		slices.Sort(models)
		groups = append(groups, managedGroup{
			GroupProfile: profile, Ratio: ratio, Models: models, Members: members[id],
			CanUse: access.Allows(id), AccessSource: access.Sources[id],
		})
	}
	slices.SortFunc(groups, func(a, b managedGroup) int { return strings.Compare(a.ID, b.ID) })
	common.ApiSuccess(c, groups)
}

type saveManagedGroupRequest struct {
	ID          string  `json:"id"`
	DisplayName string  `json:"display_name"`
	Archived    bool    `json:"archived"`
	Ratio       float64 `json:"ratio"`
}

func SaveManagedGroup(c *gin.Context) {
	var req saveManagedGroupRequest
	if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil {
		common.ApiError(c, err)
		return
	}
	create := c.Request.Method == http.MethodPost
	profile := model.GroupProfile{ID: req.ID, DisplayName: req.DisplayName, Archived: req.Archived}
	if err := model.SaveGroupProfile(c.GetInt("id"), profile, req.Ratio, create); err != nil {
		groupManagementError(c, err)
		return
	}
	recordManageAudit(c, "group.save", map[string]any{"group": req.ID, "created": create, "archived": req.Archived})
	common.ApiSuccess(c, nil)
}

func GetGroupReferences(c *gin.Context) {
	group := c.Query("group")
	cfg, err := model.ReadGroupConfiguration(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if _, exists := cfg.Ratios[group]; !exists {
		common.ApiErrorT(c, "Group does not exist")
		return
	}
	refs, err := model.ReadGroupReferences(model.DB, group, cfg)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, refs)
}

func RemoveManagedGroup(c *gin.Context) {
	group := c.Query("group")
	refs, err := model.DeleteGroup(c.GetInt("id"), group)
	if errors.Is(err, model.ErrGroupReferenced) {
		common.ApiErrorStatus(c, http.StatusConflict, err, gin.H{"references": refs})
		return
	}
	if err != nil {
		groupManagementError(c, err)
		return
	}
	recordManageAudit(c, "group.delete", map[string]any{"group": group})
	common.ApiSuccess(c, nil)
}

func UpdateGroupSettings(c *gin.Context) {
	var options map[string]string
	if err := common.DecodeJsonBody(c.Request.Body, &options); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateGroupSettings(c.GetInt("id"), options); err != nil {
		groupManagementError(c, err)
		return
	}
	recordManageAudit(c, "group.settings", map[string]any{"option_count": len(options)})
	common.ApiSuccess(c, nil)
}

type groupGrantAdmin struct {
	ID          int    `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Status      int    `json:"status"`
	Granted     bool   `json:"granted"`
}

func ListGroupGrantAdmins(c *gin.Context) {
	group := c.Query("group")
	cfg, err := model.ReadGroupConfiguration(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if _, exists := cfg.Ratios[group]; !exists || group == "auto" {
		common.ApiErrorT(c, "Group does not exist")
		return
	}
	query := model.DB.Model(&model.User{}).Where("role = ?", common.RoleAdminUser)
	if keyword := strings.TrimSpace(c.Query("q")); keyword != "" {
		pattern := "%" + strings.ToLower(strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)) + "%"
		query = query.Where("LOWER(username) LIKE ? ESCAPE '!' OR LOWER(display_name) LIKE ? ESCAPE '!'", pattern, pattern)
	}
	if c.Query("granted") == "true" {
		query = query.Where("id IN (?)", model.DB.Model(&model.GroupGrant{}).Select("user_id").Where("group_id = ?", group))
	}
	page := common.GetPageQuery(c)
	var total int64
	if err := query.Count(&total).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	var rows []groupGrantAdmin
	if err := query.Select("id", "username", "display_name", "status").Order("id DESC").Offset(page.GetStartIdx()).Limit(page.GetPageSize()).Scan(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	ids := make([]int, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	var granted []int
	if err := model.DB.Model(&model.GroupGrant{}).Where("group_id = ? AND user_id IN ?", group, ids).Pluck("user_id", &granted).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for i := range rows {
		rows[i].Granted = slices.Contains(granted, rows[i].ID)
	}
	page.SetItems(rows)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func ChangeGroupGrant(c *gin.Context) {
	var req struct {
		Group  string `json:"group"`
		UserID int    `json:"user_id"`
		Grant  *bool  `json:"grant"`
	}
	if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil || req.UserID <= 0 || req.Group == "" || req.Group == "auto" || req.Grant == nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.SetGroupGrant(c.GetInt("id"), req.UserID, req.Group, *req.Grant); err != nil {
		groupManagementError(c, err)
		return
	}
	recordManageAuditFor(c, req.UserID, "group.grant", map[string]any{"group": req.Group, "grant": *req.Grant})
	common.ApiSuccess(c, nil)
}

func TransferUserGroups(c *gin.Context) {
	var req struct {
		IDs     []int  `json:"ids"`
		Group   string `json:"group"`
		Version string `json:"version"`
	}
	commit := c.FullPath() == "/api/user/group-transfer/commit"
	if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil || commit && len(req.Version) != 64 || !commit && req.Version != "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	result, err := model.TransferGroup(c.GetInt("id"), req.IDs, req.Group, req.Version)
	if err != nil {
		groupManagementError(c, err)
		return
	}
	if commit {
		for _, member := range result.Members {
			if member.From != result.Target {
				recordManageAuditFor(c, member.ID, "user.group_transfer", map[string]any{"old_group": member.From, "new_group": result.Target})
			}
		}
	}
	common.ApiSuccess(c, result)
}

func groupManagementError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrGroupOperator):
		common.ApiErrorStatus(c, http.StatusForbidden, err)
	case errors.Is(err, model.ErrGroupPreviewStale):
		common.ApiErrorStatus(c, http.StatusConflict, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Record not found"))
	default:
		common.ApiError(c, err)
	}
}
