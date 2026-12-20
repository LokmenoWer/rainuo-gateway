package controller

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
)

func isLegacySensitivePolicyOption(key string) bool {
	switch key {
	case "CheckSensitiveEnabled",
		"CheckSensitiveOnPromptEnabled",
		"SensitiveWords",
		"StopOnSensitiveEnabled",
		"StreamCacheQueueLength":
		return true
	default:
		return false
	}
}

func defaultSensitiveWordInstanceName() string {
	if language := strings.ToLower(strings.TrimSpace(common.DefaultLanguage)); language != "" && !strings.HasPrefix(language, "zh") {
		return "Sensitive words"
	}
	return "敏感词"
}

func findSensitiveWordFilterInstanceIndex(instances []request_plugin_setting.Instance) int {
	isGlobalFilter := func(instance request_plugin_setting.Instance) bool {
		return instance.Plugin == "request-filter" &&
			instance.Global &&
			len(instance.Groups) == 0 &&
			len(instance.Models) == 0
	}
	for i, instance := range instances {
		if isGlobalFilter(instance) && (instance.Name == "敏感词" || instance.Name == "Sensitive words") {
			return i
		}
	}
	for i, instance := range instances {
		if !isGlobalFilter(instance) {
			continue
		}
		var cfg struct {
			Rules []json.RawMessage `json:"rules"`
		}
		if len(instance.Config) == 0 || (common.Unmarshal(instance.Config, &cfg) == nil && len(cfg.Rules) == 0) {
			return i
		}
	}
	for i, instance := range instances {
		if isGlobalFilter(instance) {
			return i
		}
	}
	return -1
}

func buildSensitiveWordPluginInstances(sensitiveOptions map[string]string) ([]byte, error) {
	var (
		hasMaster  bool
		masterBool bool
		hasPrompt  bool
		promptBool bool
		hasStop    bool
		stopBool   bool
	)
	if raw, ok := sensitiveOptions["CheckSensitiveEnabled"]; ok {
		parsed, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid boolean: CheckSensitiveEnabled")
		}
		hasMaster, masterBool = true, parsed
	}
	if raw, ok := sensitiveOptions["CheckSensitiveOnPromptEnabled"]; ok {
		parsed, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid boolean: CheckSensitiveOnPromptEnabled")
		}
		hasPrompt, promptBool = true, parsed
	}
	if raw, ok := sensitiveOptions["StopOnSensitiveEnabled"]; ok {
		parsed, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid boolean: StopOnSensitiveEnabled")
		}
		hasStop, stopBool = true, parsed
	}
	if raw, ok := sensitiveOptions["StreamCacheQueueLength"]; ok {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			return nil, fmt.Errorf("invalid integer: StreamCacheQueueLength")
		}
	}

	instances := slices.Clone(request_plugin_setting.GetInstances())
	targetIdx := findSensitiveWordFilterInstanceIndex(instances)

	configMap := map[string]any{
		"rules":                 []any{},
		"keywords":              "",
		"keywordsCaseSensitive": false,
		"message":               "",
		"replies":               false,
	}
	enabled := false
	if targetIdx >= 0 {
		enabled = instances[targetIdx].Enabled
		if rawCfg := instances[targetIdx].Config; len(rawCfg) > 0 && string(rawCfg) != "null" {
			var existingCfg map[string]any
			if err := common.Unmarshal(rawCfg, &existingCfg); err != nil {
				return nil, fmt.Errorf("invalid existing request-filter config: %w", err)
			}
			maps.Copy(configMap, existingCfg)
		}
	}

	if words, ok := sensitiveOptions["SensitiveWords"]; ok {
		configMap["keywords"] = words
	}
	if hasStop {
		configMap["replies"] = stopBool
	}

	if (hasMaster && !masterBool) || (hasPrompt && !promptBool) {
		enabled = false
	} else if (hasMaster && masterBool) || (hasPrompt && promptBool) {
		enabled = true
	}

	encodedConfig, err := common.Marshal(configMap)
	if err != nil {
		return nil, err
	}

	if targetIdx >= 0 {
		updated := instances[targetIdx]
		updated.Enabled = enabled
		updated.Global = true
		if updated.Groups == nil {
			updated.Groups = []string{}
		}
		if updated.Models == nil {
			updated.Models = []string{}
		}
		updated.Config = encodedConfig
		instances[targetIdx] = updated
	} else {
		instances = append(instances, request_plugin_setting.Instance{
			Name:    defaultSensitiveWordInstanceName(),
			Plugin:  "request-filter",
			Enabled: enabled,
			Global:  true,
			Groups:  []string{},
			Models:  []string{},
			Config:  encodedConfig,
		})
	}

	normalized, err := normalizeRequestPluginInstances(instances)
	if err != nil {
		return nil, err
	}
	encoded, err := common.Marshal(normalized)
	if err != nil {
		return nil, err
	}
	if len(encoded) > maxRequestPluginOptionBytes {
		return nil, common.NewMessage("Request plugin settings must not exceed {{max}} bytes", map[string]any{"max": maxRequestPluginOptionBytes})
	}
	return encoded, nil
}

func GetRequestPolicy(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"options": model.CurrentRequestPolicy().Options}})
}

func UpdateRequestPolicy(c *gin.Context) {
	var request struct {
		Options map[string]string `json:"options"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		return
	}

	var sensitiveOptions map[string]string
	var policyOptions map[string]string
	for key, value := range request.Options {
		if isLegacySensitivePolicyOption(key) {
			if sensitiveOptions == nil {
				sensitiveOptions = make(map[string]string)
			}
			sensitiveOptions[key] = value
		} else {
			if policyOptions == nil {
				policyOptions = make(map[string]string)
			}
			policyOptions[key] = value
		}
	}

	if len(sensitiveOptions) == 0 {
		if err := model.UpdateRequestPolicyOptions(request.Options); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
		GetRequestPolicy(c)
		return
	}

	encodedInstances, err := buildSensitiveWordPluginInstances(sensitiveOptions)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	if len(policyOptions) > 0 {
		if err := model.UpdateRequestPolicyOptions(policyOptions); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
	}
	if err := model.UpdateOption(request_plugin_setting.InstancesOption, string(encodedInstances)); err != nil {
		common.ApiError(c, err)
		return
	}
	GetRequestPolicy(c)
}
