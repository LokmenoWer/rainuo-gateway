package controller

import (
	"errors"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

func GetSystemReleases(c *gin.Context) {
	refresh := c.Query("refresh") == "1" || strings.EqualFold(c.Query("refresh"), "true")
	releases, err := service.GetSystemReleases(c.Request.Context(), refresh)
	if err != nil {
		code := service.SystemUpdateErrorNetwork
		var updateErr *service.SystemUpdateError
		if errors.As(err, &updateErr) && updateErr.Code != "" {
			code = updateErr.Code
		}
		c.JSON(http.StatusOK, gin.H{
			"success":    false,
			"message":    err.Error(),
			"error_code": code,
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"releases": releases,
		},
	})
}
