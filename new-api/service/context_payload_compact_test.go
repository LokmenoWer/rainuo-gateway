package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCompactSSEResponseAcrossProvidersAndFallbacks(t *testing.T) {
	t.Run("openai responses SSE", func(t *testing.T) {
		sse := strings.Join([]string{
			`event: response.output_text.delta`,
			`data: {"type":"response.output_text.delta","delta":"Hello "}`,
			``,
			`event: response.output_text.delta`,
			`data: {"type":"response.output_text.delta","delta":"world"}`,
			``,
			`event: response.completed`,
			`data: {"type":"response.completed","response":{"id":"resp_1","object":"response","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Hello world"}]}]}}`,
			``,
			`data: [DONE]`,
		}, "\n")

		compacted := compactSSEResponse(sse, true)
		assert.NotEqual(t, sse, compacted)
		assert.Less(t, len(compacted), len(sse))

		var expected, actual ContextConversation
		extractResponseConversation(sse, &expected)
		extractResponseConversation(compacted, &actual)
		assert.Equal(t, expected, actual)
		assert.Equal(t, "Hello world", actual.Reply)
	})

	t.Run("openai chat completions SSE with tool call and reasoning", func(t *testing.T) {
		sse := strings.Join([]string{
			`data: {"id":"chatcmpl-1","created":1700000000,"model":"gpt-5","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"Think "}}]}`,
			`data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"reasoning_content":"more","content":"Hi "}}]}`,
			`data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"content":"there","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"lookup","arguments":"{\"q\":"}}]}}]}`,
			`data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"go\"}"}}]},"finish_reason":"tool_calls"}]}`,
			`data: [DONE]`,
		}, "\n")

		compacted := compactSSEResponse(sse, true)
		assert.NotEqual(t, sse, compacted)

		var expected, actual ContextConversation
		extractResponseConversation(sse, &expected)
		extractResponseConversation(compacted, &actual)
		assert.Equal(t, expected, actual)
		assert.Equal(t, "Hi there", actual.Reply)
		assert.Equal(t, "Think more", actual.Reasoning)
		require.Len(t, actual.ToolDetails, 1)
		assert.Equal(t, "lookup", actual.ToolDetails[0].Name)
		assert.Equal(t, `{"q":"go"}`, actual.ToolDetails[0].Arguments)
	})

	t.Run("claude messages SSE with thinking, text, and tool_use", func(t *testing.T) {
		sse := strings.Join([]string{
			`event: message_start`,
			`data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet"}}`,
			`event: content_block_start`,
			`data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`,
			`event: content_block_delta`,
			`data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"step 1"}}`,
			`event: content_block_start`,
			`data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}`,
			`event: content_block_delta`,
			`data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Answer!"}}`,
			`event: content_block_start`,
			`data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"search","input":{}}}`,
			`event: content_block_delta`,
			`data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"k\":\"v\"}"}}`,
			`event: message_delta`,
			`data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}`,
		}, "\n")

		compacted := compactSSEResponse(sse, true)
		assert.NotEqual(t, sse, compacted)

		var expected, actual ContextConversation
		extractResponseConversation(sse, &expected)
		extractResponseConversation(compacted, &actual)
		assert.Equal(t, expected, actual)
		assert.Equal(t, "Answer!", actual.Reply)
		assert.Equal(t, "step 1", actual.Reasoning)
		require.Len(t, actual.ToolDetails, 1)
		assert.Equal(t, "search", actual.ToolDetails[0].Name)
		assert.Equal(t, `{"k":"v"}`, actual.ToolDetails[0].Arguments)
	})

	t.Run("fallbacks preserve verbatim payload", func(t *testing.T) {
		// Non-streaming returns verbatim.
		plain := `{"id":"1"}`
		assert.Equal(t, plain, compactSSEResponse(plain, false))

		// Empty returns verbatim.
		assert.Equal(t, "", compactSSEResponse("", true))

		// Error event falls back verbatim.
		errSSE := "data: {\"type\":\"error\",\"message\":\"upstream failed\"}\n"
		assert.Equal(t, errSSE, compactSSEResponse(errSSE, true))

		// Unrecognized format falls back verbatim.
		unknown := "data: {\"custom\":123}\n"
		assert.Equal(t, unknown, compactSSEResponse(unknown, true))
	})
}

func TestCompactAndStoreDeduplicatesAndReconstructsByteIdentical(t *testing.T) {
	previousCrypto := common.CryptoSecret
	common.CryptoSecret = "context-compact-v2-secret"
	t.Cleanup(func() { common.CryptoSecret = previousCrypto })

	rootDir := t.TempDir()
	store, err := newLocalContextPayloadStore(rootDir, "contexts")
	require.NoError(t, err)
	restore := SetContextPayloadStoreForTest(store)
	defer restore()

	largeTools := fmt.Sprintf(`[{"type":"function","name":"tool_a","description":%q}]`, strings.Repeat("describe-", 150))
	largeInstructions := fmt.Sprintf("%q", strings.Repeat("system-guideline-", 80))

	buildInput := func(count int) string {
		items := make([]string, 0, count)
		for i := range count {
			role := "user"
			if i%2 == 1 {
				role = "assistant"
			}
			items = append(items, fmt.Sprintf(`{"role":%q,"content":"turn-%02d-%s"}`, role, i, strings.Repeat("x", 16)))
		}
		return "[" + strings.Join(items, ",") + "]"
	}

	// Turn 1: 18 items -> first 16 packed into 1 immutable chunk, trailing 2 inline; tools + instructions -> blobs.
	req1 := fmt.Sprintf(`{"instructions":%s,"input":%s,"model":"gpt-5","tools":%s}`, largeInstructions, buildInput(18), largeTools)
	resp1 := strings.Join([]string{
		`data: {"id":"c1","choices":[{"index":0,"delta":{"role":"assistant","content":"Reply 1"}}]}`,
		`data: [DONE]`,
	}, "\n")
	rec1 := &model.ContextRecord{
		RequestId:        "turn-1",
		RelayFormat:      "openai",
		IsStream:         true,
		CreatedAt:        1_735_900_000,
		Request:          req1,
		Response:         resp1,
		ConversationJSON: `{"turns":[{"role":"user","text":"turn-00"}],"reply":"Reply 1"}`,
	}

	encoded1, encoding1, err := CompactAndStoreContextPayload(context.Background(), store, "local", rec1, "contexts", "zstd", true, true)
	require.NoError(t, err)
	assert.Equal(t, "zstd+aesgcm", encoding1)

	env1, err := DecodeContextPayload(encoded1, encoding1)
	require.NoError(t, err)
	assert.Equal(t, 2, env1.Version)
	assert.Empty(t, env1.ConversationJSON) // not stored redundantly in v2
	assert.Contains(t, env1.BlobRefs, "tools")
	assert.Contains(t, env1.BlobRefs, "instructions")
	assert.Equal(t, "input", env1.ArrayField)
	require.Len(t, env1.ChunkRefs, 1)

	// Hydrate raw view first (leaves ConversationJSON empty), then conversation view (reconstructs on-the-fly).
	rec1Key := "contexts/clean/2025/01/03/turn-1.ctx"
	require.NoError(t, store.Put(context.Background(), rec1Key, encoded1, "application/octet-stream"))

	viewRaw := &model.ContextRecord{
		PayloadStorage:   "local",
		PayloadObjectKey: rec1Key,
		PayloadEncoding:  encoding1,
		RelayFormat:      "openai",
		IsStream:         true,
	}
	require.NoError(t, HydrateContextRecordForView(context.Background(), viewRaw, model.ContextRecordViewRaw))
	assert.Empty(t, viewRaw.ConversationJSON)

	// Top-level fields and all array items reconstruct identically.
	var origTop, restoredTop map[string]json.RawMessage
	require.NoError(t, json.Unmarshal([]byte(req1), &origTop))
	require.NoError(t, json.Unmarshal([]byte(viewRaw.Request), &restoredTop))
	assert.Equal(t, string(origTop["tools"]), string(restoredTop["tools"]))
	assert.Equal(t, string(origTop["instructions"]), string(restoredTop["instructions"]))
	assert.JSONEq(t, string(origTop["input"]), string(restoredTop["input"]))

	viewConv := &model.ContextRecord{
		PayloadStorage:   "local",
		PayloadObjectKey: rec1Key,
		PayloadEncoding:  encoding1,
		RelayFormat:      "openai",
		IsStream:         true,
	}
	require.NoError(t, HydrateContextRecordForView(context.Background(), viewConv, model.ContextRecordViewConversation))
	assert.Contains(t, viewConv.ConversationJSON, "Reply 1")

	// Turn 2: 20 items sharing identical tools, instructions, and chunk 0 (items 0..15).
	memStore := newMemoryContextPayloadStore()
	restoreMem := SetContextPayloadStoreForTest(memStore)
	defer restoreMem()

	req2 := fmt.Sprintf(`{"instructions":%s,"input":%s,"model":"gpt-5","tools":%s}`, largeInstructions, buildInput(20), largeTools)
	rec2 := &model.ContextRecord{RequestId: "turn-2", Request: req2, Response: resp1, IsStream: true}
	_, _, err = CompactAndStoreContextPayload(context.Background(), memStore, "s3", rec1, "contexts", "zstd", false, true)
	require.NoError(t, err)
	assert.Equal(t, 3, memStore.objectCount()) // 2 blobs + 1 chunk

	// Turn 2 shares all 2 blobs + chunk 0 -> zero new CAS uploads!
	encoded2, encoding2, err := CompactAndStoreContextPayload(context.Background(), memStore, "s3", rec2, "contexts", "zstd", false, true)
	require.NoError(t, err)
	assert.Equal(t, 3, memStore.objectCount())

	env2, err := DecodeContextPayload(encoded2, encoding2)
	require.NoError(t, err)
	hydrated2, err := HydrateContextPayloadEnvelope(context.Background(), memStore, "s3", rec2, env2, model.ContextRecordViewFull)
	require.NoError(t, err)
	var origTop2, restoredTop2 map[string]json.RawMessage
	require.NoError(t, json.Unmarshal([]byte(req2), &origTop2))
	require.NoError(t, json.Unmarshal([]byte(hydrated2.Request), &restoredTop2))
	assert.Equal(t, string(origTop2["tools"]), string(restoredTop2["tools"]))
	assert.JSONEq(t, string(origTop2["input"]), string(restoredTop2["input"]))

	// Deleting rec1 key must NOT delete shared blobs/chunks in local store.
	deleteContextPayloadObjects(context.Background(), []model.ContextPayloadObjectRef{{Storage: "local", Key: rec1Key}})
	assert.True(t, store.Exists(env1.BlobRefs["tools"].Key))
	assert.True(t, store.Exists(env1.ChunkRefs[0].Key))
}
