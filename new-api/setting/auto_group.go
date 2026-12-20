package setting

import (
	"fmt"
	"slices"
	"strconv"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
)

const DefaultMaxTokenAutoGroups = 5

var autoGroups atomic.Pointer[[]string]
var defaultUseAutoGroup atomic.Bool
var autoEnabledForAll atomic.Bool
var maxTokenAutoGroups atomic.Int64

func init() {
	autoGroups.Store(&[]string{"default"})
	autoEnabledForAll.Store(true)
	maxTokenAutoGroups.Store(DefaultMaxTokenAutoGroups)
}

func GetDefaultUseAutoGroup() bool        { return defaultUseAutoGroup.Load() }
func SetDefaultUseAutoGroup(enabled bool) { defaultUseAutoGroup.Store(enabled) }
func GetAutoEnabledForAll() bool          { return autoEnabledForAll.Load() }
func SetAutoEnabledForAll(enabled bool)   { autoEnabledForAll.Store(enabled) }

func ContainsAutoGroup(group string) bool {
	return slices.Contains(*autoGroups.Load(), group)
}

func UpdateAutoGroupsByJsonString(jsonString string) error {
	var groups []string
	if err := common.UnmarshalJsonStr(jsonString, &groups); err != nil {
		return err
	}
	autoGroups.Store(&groups)
	return nil
}

func ReplaceAutoGroups(groups []string) {
	cloned := slices.Clone(groups)
	if cloned == nil {
		cloned = []string{}
	}
	autoGroups.Store(&cloned)
}

func AutoGroups2JsonString() string {
	jsonBytes, err := common.Marshal(*autoGroups.Load())
	if err != nil {
		return "[]"
	}
	return string(jsonBytes)
}

func GetAutoGroups() []string {
	return slices.Clone(*autoGroups.Load())
}

func GetMaxTokenAutoGroups() int {
	return int(maxTokenAutoGroups.Load())
}

func ValidateMaxTokenAutoGroups(value string) error {
	maxCount, err := strconv.Atoi(value)
	if err != nil || maxCount <= 0 {
		return fmt.Errorf("MaxTokenAutoGroups must be a positive integer")
	}
	return nil
}

func UpdateMaxTokenAutoGroups(value string) error {
	if err := ValidateMaxTokenAutoGroups(value); err != nil {
		return err
	}
	maxCount, _ := strconv.Atoi(value)
	maxTokenAutoGroups.Store(int64(maxCount))
	return nil
}
