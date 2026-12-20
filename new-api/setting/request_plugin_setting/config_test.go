package request_plugin_setting

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestInstancesUnmarshalNormalizesNilGroupsAndModels(t *testing.T) {
	raw := `[
		{"id":"pi_1","name":"Null slices","plugin":"prompt-inject","enabled":true,"global":true,"groups":null,"models":null,"config":{}},
		{"id":"pi_2","name":"Omitted slices","plugin":"prompt-inject","enabled":true,"global":false,"config":{}},
		{"id":"pi_3","name":"Legacy group global","plugin":"prompt-inject","enabled":true,"global":true,"groups":["vip"],"config":{}}
	]`
	var instances Instances
	require.NoError(t, json.Unmarshal([]byte(raw), &instances))
	require.Len(t, instances, 3)

	assert.NotNil(t, instances[0].Groups)
	assert.Empty(t, instances[0].Groups)
	assert.NotNil(t, instances[0].Models)
	assert.Empty(t, instances[0].Models)
	assert.True(t, instances[0].Global)

	assert.NotNil(t, instances[1].Groups)
	assert.Empty(t, instances[1].Groups)
	assert.NotNil(t, instances[1].Models)
	assert.Empty(t, instances[1].Models)

	assert.False(t, instances[2].Global)
	assert.Equal(t, []string{"vip"}, instances[2].Groups)
	assert.NotNil(t, instances[2].Models)
	assert.Empty(t, instances[2].Models)

	reencoded, err := json.Marshal(instances)
	require.NoError(t, err)
	assert.NotContains(t, string(reencoded), `"groups":null`)
	assert.NotContains(t, string(reencoded), `"models":null`)
}
