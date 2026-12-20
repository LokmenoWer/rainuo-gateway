package controller

import (
	"net/http"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func GetGroups(c *gin.Context) {
	if model.IsAccessControlV2Active() {
		snap := model.GetAccessControlSnapshot()
		groupNames := make([]string, 0, len(snap.OrderedRouteList))
		for _, rg := range snap.OrderedRouteList {
			if rg.IsActive() {
				groupNames = append(groupNames, rg.ID)
			}
		}
		slices.Sort(groupNames)
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
			"data":    groupNames,
		})
		return
	}
	groupNames := make([]string, 0)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		groupNames = append(groupNames, groupName)
	}
	slices.Sort(groupNames)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    groupNames,
	})
}

type selectableGroup struct {
	Ratio    any    `json:"ratio"`
	Desc     string `json:"desc"`
	Name     string `json:"name,omitempty"`
	Source   string `json:"source"`
	Archived bool   `json:"archived,omitempty"`
}

func selectableGroups(access service.AccountGroupAccess, userGroup string, profiles map[string]model.GroupProfile) map[string]selectableGroup {
	groups := make(map[string]selectableGroup, len(access.Explicit))
	var snap *model.AccessControlSnapshot
	if model.IsAccessControlV2Active() {
		snap = model.GetAccessControlSnapshot()
	}
	for group, desc := range access.Explicit {
		var ratio any = "auto"
		if group != "auto" {
			if effective, ok := service.EffectiveGroupRatio(userGroup, group); ok {
				ratio = effective
			} else {
				ratio = service.GetUserGroupRatio(userGroup, group)
			}
		}
		name := profiles[group].DisplayName
		archived := profiles[group].Archived
		if snap != nil {
			if rg, ok := snap.RouteGroups[group]; ok {
				if rg.DisplayName != "" {
					name = rg.DisplayName
				}
				archived = !rg.IsActive()
			}
		}
		groups[group] = selectableGroup{Ratio: ratio, Desc: desc, Source: access.Sources[group], Name: name, Archived: archived}
	}
	return groups
}

func GetUserGroups(c *gin.Context) {
	common.ApiSuccess(c, selectableGroups(service.ResolveAccountGroupAccess(0, "", 0), "", nil))
}

func GetSelfGroups(c *gin.Context) {
	userGroup := c.GetString("group")
	profiles, err := model.GroupProfiles()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, selectableGroups(service.RequestGroupAccess(c, userGroup), userGroup, profiles))
}
