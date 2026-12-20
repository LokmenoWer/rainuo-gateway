package controller

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// maxRequestPluginOptionBytes bounds the stored instance list. It fits a
// full keyword list, and stays under MySQL's default max_allowed_packet of
// 4 MiB.
const maxRequestPluginOptionBytes = 3 << 20

// Bounds of an instance's models.
const (
	maxRequestPluginModels     = 100
	maxRequestPluginModelRunes = 128
)

// maxRequestPluginDryRunReplyBytes bounds the sample answer of a dry run.
const maxRequestPluginDryRunReplyBytes = 16 << 10

type requestPluginInstancesRequest struct {
	Instances []request_plugin_setting.Instance `json:"instances"`
}

func GetRequestPluginInstances(c *gin.Context) {
	stored := request_plugin_setting.GetInstances()
	instances := make([]request_plugin_setting.Instance, len(stored))
	hideConfig := c.GetInt("role") < common.RoleRootUser
	for i, instance := range stored {
		if instance.Groups == nil {
			instance.Groups = []string{}
		}
		if instance.Models == nil {
			instance.Models = []string{}
		}
		// Binding an instance to a channel needs no config, and a config may
		// hold the key of a service the root user set up.
		if hideConfig {
			instance.Config = nil
		}
		instances[i] = instance
	}
	common.ApiSuccess(c, gin.H{"instances": instances})
}

// lockRowsForUpdate mirrors model.lockForUpdate: adds SELECT ... FOR UPDATE on
// MySQL/PostgreSQL while skipping it on SQLite (where FOR UPDATE is invalid syntax).
func lockRowsForUpdate(tx *gorm.DB) *gorm.DB {
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return tx
	}
	return tx.Clauses(clause.Locking{Strength: "UPDATE"})
}

// syncRequestPluginInstancesInMemory updates the local option cache and typed
// config struct after the DB transaction commits, avoiding a second DB write.
func syncRequestPluginInstancesInMemory(encoded string) error {
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMap[request_plugin_setting.InstancesOption] = encoded
	err := config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: encoded,
	})
	common.OptionMapRWMutex.Unlock()
	return err
}

// pruneDeletedRequestPluginBindings removes deleted request-plugin instance IDs
// from every channel's setting JSON inside tx, locking matching rows in
// deterministic id order on MySQL/PostgreSQL and preserving all other keys.
func pruneDeletedRequestPluginBindings(tx *gorm.DB, removedIDs map[string]bool) (int, error) {
	if tx == nil || len(removedIDs) == 0 || !tx.Migrator().HasTable(&model.Channel{}) {
		return 0, nil
	}
	var channels []model.Channel
	if err := lockRowsForUpdate(tx).
		Select("id", "setting").
		Where("setting IS NOT NULL AND setting LIKE ?", "%request_plugins%").
		Order("id ASC").
		Find(&channels).Error; err != nil {
		return 0, err
	}
	updatedCount := 0
	for _, ch := range channels {
		if ch.Setting == nil || strings.TrimSpace(*ch.Setting) == "" {
			continue
		}
		prunedSetting, changed := stripRequestPluginIDsFromSettingJSON(*ch.Setting, removedIDs)
		if !changed {
			continue
		}
		if err := tx.Model(&model.Channel{}).Where("id = ?", ch.Id).Update("setting", prunedSetting).Error; err != nil {
			return updatedCount, err
		}
		updatedCount++
	}
	return updatedCount, nil
}

// stripRequestPluginIDsFromSettingJSON removes any ID present in removeIDs from
// the top-level "request_plugins" array of a channel setting JSON string while
// preserving all other fields verbatim via json.RawMessage.
func stripRequestPluginIDsFromSettingJSON(rawSetting string, removeIDs map[string]bool) (string, bool) {
	if len(removeIDs) == 0 || strings.TrimSpace(rawSetting) == "" {
		return rawSetting, false
	}
	var settingMap map[string]json.RawMessage
	if err := common.Unmarshal([]byte(rawSetting), &settingMap); err != nil || settingMap == nil {
		return rawSetting, false
	}
	rawPlugins, exists := settingMap["request_plugins"]
	if !exists || len(rawPlugins) == 0 {
		return rawSetting, false
	}
	var rawSlice []json.RawMessage
	if err := common.Unmarshal(rawPlugins, &rawSlice); err != nil {
		return rawSetting, false
	}
	kept := make([]json.RawMessage, 0, len(rawSlice))
	changed := false
	for _, item := range rawSlice {
		var id string
		if err := common.Unmarshal(item, &id); err == nil && removeIDs[id] {
			changed = true
			continue
		}
		kept = append(kept, item)
	}
	if !changed {
		return rawSetting, false
	}
	if len(kept) == 0 {
		delete(settingMap, "request_plugins")
	} else {
		encodedKept, err := common.Marshal(kept)
		if err != nil {
			return rawSetting, false
		}
		settingMap["request_plugins"] = json.RawMessage(encodedKept)
	}
	encoded, err := common.Marshal(settingMap)
	if err != nil {
		return rawSetting, false
	}
	return string(encoded), true
}

// UpdateRequestPluginInstances replaces the instance list whole, in the order
// given. Each config is saved as the plugin validated it, with its defaults.
// Previously saved instances (read under lock inside the transaction, unioned
// with the in-memory fallback) that are absent from the new list have their
// channel bindings pruned transactionally alongside the option write so
// subsequent channel edits are never blocked by dangling references.
func UpdateRequestPluginInstances(c *gin.Context) {
	var request requestPluginInstancesRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	inMemoryPrevious := request_plugin_setting.GetInstances()
	instances, err := normalizeRequestPluginInstances(request.Instances)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	encoded, err := common.Marshal(instances)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(encoded) > maxRequestPluginOptionBytes {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Request plugin settings must not exceed {{max}} bytes", map[string]any{"max": maxRequestPluginOptionBytes}))
		return
	}
	nextIDs := make(map[string]bool, len(instances))
	for _, instance := range instances {
		nextIDs[instance.ID] = true
	}
	prunedChannels := 0
	if model.DB != nil {
		if err = model.DB.Transaction(func(tx *gorm.DB) error {
			var option model.Option
			optionErr := lockRowsForUpdate(tx).
				Where(&model.Option{Key: request_plugin_setting.InstancesOption}).
				Take(&option).Error
			if errors.Is(optionErr, gorm.ErrRecordNotFound) {
				option = model.Option{Key: request_plugin_setting.InstancesOption}
				if err := tx.FirstOrCreate(&option, model.Option{Key: request_plugin_setting.InstancesOption}).Error; err != nil {
					return err
				}
				if err := lockRowsForUpdate(tx).
					Where(&model.Option{Key: request_plugin_setting.InstancesOption}).
					Take(&option).Error; err != nil {
					return err
				}
			} else if optionErr != nil {
				return optionErr
			}

			removedIDs := make(map[string]bool)
			if strings.TrimSpace(option.Value) != "" {
				var dbPrevious request_plugin_setting.Instances
				if err := common.Unmarshal([]byte(option.Value), &dbPrevious); err == nil {
					for _, prev := range dbPrevious {
						if prev.ID != "" && !nextIDs[prev.ID] {
							removedIDs[prev.ID] = true
						}
					}
				}
			}
			for _, prev := range inMemoryPrevious {
				if prev.ID != "" && !nextIDs[prev.ID] {
					removedIDs[prev.ID] = true
				}
			}

			if len(removedIDs) > 0 {
				var pruneErr error
				prunedChannels, pruneErr = pruneDeletedRequestPluginBindings(tx, removedIDs)
				if pruneErr != nil {
					return pruneErr
				}
			}
			option.Value = string(encoded)
			return tx.Save(&option).Error
		}); err != nil {
			common.ApiError(c, err)
			return
		}
		if err = syncRequestPluginInstancesInMemory(string(encoded)); err != nil {
			common.ApiError(c, err)
			return
		}
		model.BumpSyncTopic(model.SyncTopicOptions)
	} else if err = syncRequestPluginInstancesInMemory(string(encoded)); err != nil {
		common.ApiError(c, err)
		return
	}
	if prunedChannels > 0 {
		model.BumpSyncTopic(model.SyncTopicChannels)
		if common.MemoryCacheEnabled {
			model.InitChannelCache()
		}
	}
	common.ApiSuccess(c, gin.H{"instances": instances})
}

// normalizeRequestPluginInstances checks an instance list and returns it as
// it is saved: ids filled in, names trimmed and configs validated. An enabled
// instance needs an available plugin; a disabled one may keep a plugin that
// was removed or switched off, so the rest of the list can still be saved.
func normalizeRequestPluginInstances(instances []request_plugin_setting.Instance) ([]request_plugin_setting.Instance, error) {
	normalized := make([]request_plugin_setting.Instance, 0, len(instances))
	ids := make(map[string]bool, len(instances))
	savedScopes := map[string]*request_plugin_setting.Scope{}
	for _, saved := range request_plugin_setting.GetInstances() {
		if saved.PluginScope != nil {
			savedScopes[saved.ID] = saved.PluginScope
		}
	}
	for _, instance := range instances {
		if instance.ID != "" {
			if ids[instance.ID] {
				return nil, common.NewMessage("Request plugin instance id {{id}} is used more than once", map[string]any{"id": instance.ID})
			}
			ids[instance.ID] = true
		}
	}
	for _, instance := range instances {
		instance.Name = strings.TrimSpace(instance.Name)
		if instance.Name == "" || utf8.RuneCountInString(instance.Name) > 64 {
			return nil, common.NewMessage("Request plugin instance names must be 1 to 64 characters")
		}
		if instance.ID == "" {
			for instance.ID == "" || ids[instance.ID] {
				instance.ID = "rp_" + strings.ToLower(rand.Text()[:8])
			}
			ids[instance.ID] = true
		}
		if instance.Groups == nil {
			instance.Groups = []string{}
		}
		if instance.Plugin == "prompt-inject" {
			groups := make([]string, 0, len(instance.Groups))
			for _, group := range instance.Groups {
				group = strings.TrimSpace(group)
				if group == "" {
					return nil, common.NewMessage("Request plugin instance {{name}} has an empty group", map[string]any{"name": instance.Name})
				}
				if !slices.Contains(groups, group) {
					groups = append(groups, group)
				}
			}
			instance.Groups = groups
			if len(instance.Groups) > 0 {
				instance.Global = false
			}
		} else {
			for _, group := range instance.Groups {
				if strings.TrimSpace(group) == "" {
					return nil, common.NewMessage("Request plugin instance {{name}} has an empty group", map[string]any{"name": instance.Name})
				}
			}
		}
		models := make([]string, 0, len(instance.Models))
		for _, name := range instance.Models {
			name = strings.TrimSpace(name)
			if name == "" {
				return nil, common.NewMessage("Request plugin instance {{name}} has an empty model name", map[string]any{"name": instance.Name})
			}
			if utf8.RuneCountInString(name) > maxRequestPluginModelRunes {
				return nil, common.NewMessage("Request plugin instance {{name}} has a model name longer than {{max}} characters", map[string]any{"name": instance.Name, "max": maxRequestPluginModelRunes})
			}
			if !slices.Contains(models, name) {
				models = append(models, name)
			}
		}
		if len(models) > maxRequestPluginModels {
			return nil, common.NewMessage("Request plugin instance {{name}} lists more than {{max}} models", map[string]any{"name": instance.Name, "max": maxRequestPluginModels})
		}
		instance.Models = models
		if len(instance.Config) == 0 || string(instance.Config) == "null" {
			instance.Config = json.RawMessage("{}")
		}
		// Request processing does not follow the plugin master switch.
		plugin, ok := jsplugin.DefaultRegistry.GetIgnoringMasterSwitch(instance.Plugin)
		if ok && !plugin.Meta.HasTransformPart() {
			return nil, common.NewMessage("Plugin {{plugin}} has no request processing hooks", map[string]any{"plugin": instance.Plugin})
		}
		if instance.PluginScope != nil {
			// The confirmed scope is the plugin's current one, sent back as
			// the administrator saw it. A saved instance may keep the scope
			// it confirmed before, so other edits of the list still save.
			var declared *jsplugin.TransformScope
			if ok {
				declared = plugin.Meta.Scope
			}
			saved := savedScopes[instance.ID]
			confirmsDeclared := declared != nil && instance.PluginScope.Equal(declared.Models, declared.ChannelTypes)
			keepsSaved := saved != nil && saved.Equal(instance.PluginScope.Models, instance.PluginScope.ChannelTypes)
			if !confirmsDeclared && !keepsSaved {
				return nil, common.NewMessage("Plugin {{plugin}} changed where it runs; review it again before saving", map[string]any{"plugin": instance.Plugin})
			}
			instance.Global, instance.Groups, instance.Models = false, []string{}, []string{}
			instance.PluginScope = instance.PluginScope.Clone()
		}
		if !ok {
			if instance.Enabled {
				return nil, common.NewMessage("Plugin {{plugin}} is not installed or is turned off", map[string]any{"plugin": instance.Plugin})
			}
			normalized = append(normalized, instance)
			continue
		}
		config, err := plugin.ValidateConfig(instance.Config)
		if err != nil {
			return nil, common.NewMessage("Request plugin instance {{name}} has an invalid config: {{error}}", map[string]any{"name": instance.Name, "error": err.Error()})
		}
		instance.Config = config
		normalized = append(normalized, instance)
	}
	return normalized, nil
}

type requestPluginDryRunRequest struct {
	Format    string          `json:"format"`
	Path      string          `json:"path"`
	Model     string          `json:"model"`
	Group     string          `json:"group"`
	ChannelID int             `json:"channel_id"`
	Body      json.RawMessage `json:"body"`
	// Reply is an answer text to run the reply checks on.
	Reply *string `json:"reply"`
	// Instance is an unsaved instance to run alone instead of the saved ones.
	Instance *request_plugin_setting.Instance `json:"instance"`
}

// DryRunRequestPlugins runs the saved instances on a request body as a relay
// request would, with a channel's bindings, without sending or charging it.
// Given an unsaved instance, it runs that one alone, as the editor tries it.
func DryRunRequestPlugins(c *gin.Context) {
	var request requestPluginDryRunRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var body map[string]any
	if request.Format == "" || request.Model == "" || common.Unmarshal(request.Body, &body) != nil || body == nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("A dry run needs a format, a model and a JSON object body"))
		return
	}
	if request.Reply != nil && len(*request.Reply) > maxRequestPluginDryRunReplyBytes {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("A dry run reply must not exceed {{max}} bytes", map[string]any{"max": maxRequestPluginDryRunReplyBytes}))
		return
	}
	input := requestplugin.DryRunInput{
		Format:         request.Format,
		Path:           request.Path,
		Model:          request.Model,
		Group:          request.Group,
		Body:           request.Body,
		ModifierEffort: helper.ModelModifierEffort(request.Model),
		User:           jsplugin.TransformUser{ID: c.GetInt("id"), Username: c.GetString("username")},
		Reply:          request.Reply,
	}
	if request.Instance != nil {
		instance := *request.Instance
		instance.Enabled = true
		if strings.TrimSpace(instance.Name) == "" {
			instance.Name = instance.Plugin
		}
		normalized, err := normalizeRequestPluginInstances([]request_plugin_setting.Instance{instance})
		if err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, err)
			return
		}
		input.Instance = &normalized[0]
	}
	if request.ChannelID > 0 {
		channel, err := model.GetChannelById(request.ChannelID, false)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Channel does not exist"))
			return
		}
		if err != nil {
			common.ApiError(c, err)
			return
		}
		input.Channel = &jsplugin.TransformChannel{ID: channel.Id, Type: channel.Type}
		input.Bound = channel.GetSetting().RequestPlugins
	}
	common.ApiSuccess(c, requestplugin.DryRun(c.Request.Context(), input))
}
