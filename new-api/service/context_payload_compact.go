package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"golang.org/x/sync/errgroup"
)

const (
	contextCompactMinBlobBytes      = 1024
	contextCompactChunkMaxItems     = 16
	contextCompactChunkMaxBytes     = 64 * 1024
	contextCompactKnownBlobsMaxKeys = 16384
	contextCompactBlobCacheEntries  = 1024
	contextCompactBlobCacheMaxBytes = 32 << 20
	contextCompactBlobCacheMaxItem  = 4 << 20
	contextCompactBlobCacheTTL      = 30 * time.Minute
)

var (
	contextCompactTopLevelBlobFields = []string{"tools", "instructions", "system"}
	contextCompactArrayFields        = []string{"input", "messages"}
)

type contextBlobExistsStore interface {
	Exists(key string) bool
}

type contextKnownBlobSet struct {
	mu      sync.Mutex
	entries map[string]struct{}
	order   []string
	maxKeys int
}

func newContextKnownBlobSet(maxKeys int) *contextKnownBlobSet {
	if maxKeys <= 0 {
		maxKeys = contextCompactKnownBlobsMaxKeys
	}
	return &contextKnownBlobSet{
		entries: make(map[string]struct{}),
		maxKeys: maxKeys,
	}
}

func (s *contextKnownBlobSet) clear() {
	s.mu.Lock()
	s.entries = make(map[string]struct{})
	s.order = nil
	s.mu.Unlock()
}

func (s *contextKnownBlobSet) has(key string) bool {
	s.mu.Lock()
	_, ok := s.entries[key]
	s.mu.Unlock()
	return ok
}

func (s *contextKnownBlobSet) add(key string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.entries[key]; ok {
		return
	}
	s.entries[key] = struct{}{}
	s.order = append(s.order, key)
	for len(s.order) > s.maxKeys {
		oldest := s.order[0]
		s.order = s.order[1:]
		delete(s.entries, oldest)
	}
}

type contextBlobByteCacheEntry struct {
	data      []byte
	expiresAt time.Time
}

type contextBlobByteCache struct {
	mu         sync.Mutex
	entries    map[string]contextBlobByteCacheEntry
	order      []string
	totalBytes int
	maxEntries int
	maxBytes   int
	ttl        time.Duration
}

func newContextBlobByteCache(maxEntries, maxBytes int, ttl time.Duration) *contextBlobByteCache {
	if maxEntries <= 0 {
		maxEntries = contextCompactBlobCacheEntries
	}
	if maxBytes <= 0 {
		maxBytes = contextCompactBlobCacheMaxBytes
	}
	if ttl <= 0 {
		ttl = contextCompactBlobCacheTTL
	}
	return &contextBlobByteCache{
		entries:    make(map[string]contextBlobByteCacheEntry),
		maxEntries: maxEntries,
		maxBytes:   maxBytes,
		ttl:        ttl,
	}
}

func (c *contextBlobByteCache) clear() {
	c.mu.Lock()
	c.entries = make(map[string]contextBlobByteCacheEntry)
	c.order = nil
	c.totalBytes = 0
	c.mu.Unlock()
}

func (c *contextBlobByteCache) removeFromOrder(key string) {
	for idx, candidate := range c.order {
		if candidate != key {
			continue
		}
		copy(c.order[idx:], c.order[idx+1:])
		c.order = c.order[:len(c.order)-1]
		return
	}
}

func (c *contextBlobByteCache) get(key string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	if time.Now().After(entry.expiresAt) {
		c.totalBytes -= len(entry.data)
		if c.totalBytes < 0 {
			c.totalBytes = 0
		}
		delete(c.entries, key)
		c.removeFromOrder(key)
		return nil, false
	}
	c.removeFromOrder(key)
	c.order = append(c.order, key)
	return append([]byte(nil), entry.data...), true
}

func (c *contextBlobByteCache) set(key string, data []byte) {
	size := len(data)
	if size > contextCompactBlobCacheMaxItem || size > c.maxBytes {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if existing, ok := c.entries[key]; ok {
		c.totalBytes -= len(existing.data)
		c.removeFromOrder(key)
	}
	c.order = append(c.order, key)
	c.entries[key] = contextBlobByteCacheEntry{
		data:      append([]byte(nil), data...),
		expiresAt: time.Now().Add(c.ttl),
	}
	c.totalBytes += size
	for len(c.order) > 0 && (len(c.entries) > c.maxEntries || c.totalBytes > c.maxBytes) {
		oldest := c.order[0]
		c.order = c.order[1:]
		if victim, ok := c.entries[oldest]; ok {
			c.totalBytes -= len(victim.data)
			delete(c.entries, oldest)
		}
	}
	if c.totalBytes < 0 {
		c.totalBytes = 0
	}
}

var (
	contextCompactKnownBlobs     = newContextKnownBlobSet(contextCompactKnownBlobsMaxKeys)
	contextCompactBlobCacheStore = newContextBlobByteCache(contextCompactBlobCacheEntries, contextCompactBlobCacheMaxBytes, contextCompactBlobCacheTTL)
)

func buildCompactCASKey(prefix string, kind string, raw []byte) string {
	sum := sha256.Sum256(raw)
	hexSum := hex.EncodeToString(sum[:])
	ext := ".blob"
	if kind == "chunks" {
		ext = ".chunk"
	}
	key := fmt.Sprintf("%s/%s/%s/%s%s", kind, hexSum[:2], hexSum[2:4], hexSum, ext)
	trimmedPrefix := strings.Trim(strings.TrimSpace(prefix), "/")
	if trimmedPrefix != "" {
		return trimmedPrefix + "/" + key
	}
	return key
}

func ensureCompactBlobStored(
	ctx context.Context,
	store ContextPayloadStore,
	storageType string,
	key string,
	raw []byte,
	compression string,
	encrypt bool,
) (string, error) {
	if store == nil {
		return "", fmt.Errorf("context payload store is nil")
	}
	sealed, encoding, err := sealContextPayloadBytes(raw, compression, encrypt)
	if err != nil {
		return "", err
	}
	knownKey := strings.ToLower(strings.TrimSpace(storageType)) + ":" + key + ":" + encoding
	if contextCompactKnownBlobs.has(knownKey) {
		return encoding, nil
	}
	if existsStore, ok := store.(contextBlobExistsStore); ok && existsStore.Exists(key) {
		contextCompactKnownBlobs.add(knownKey)
		return encoding, nil
	}
	putCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	err = store.Put(putCtx, key, sealed, "application/octet-stream")
	cancel()
	if err != nil {
		return "", err
	}
	contextCompactKnownBlobs.add(knownKey)
	return encoding, nil
}

// CompactAndStoreContextPayload compresses, optionally encrypts, and (when compact
// is enabled) deduplicates SSE streams, large top-level fields, and immutable
// conversation prefix chunks into CAS objects.
func CompactAndStoreContextPayload(
	ctx context.Context,
	store ContextPayloadStore,
	storageType string,
	record *model.ContextRecord,
	prefix string,
	compression string,
	encrypt bool,
	compact bool,
) ([]byte, string, error) {
	if record == nil {
		return nil, "", fmt.Errorf("context record is nil")
	}
	if !compact {
		return EncodeContextPayload(record, compression, encrypt)
	}
	if ctx == nil {
		ctx = context.Background()
	}

	compactedResp := compactSSEResponse(record.Response, record.IsStream)
	trimmedReq := record.Request
	var blobRefs map[string]ContextPayloadBlobRef
	var arrayField string
	var chunkRefs []ContextPayloadBlobRef

	if strings.TrimSpace(record.Request) != "" {
		var topMap map[string]json.RawMessage
		if err := json.Unmarshal([]byte(record.Request), &topMap); err == nil && topMap != nil {
			for _, field := range contextCompactTopLevelBlobFields {
				rawVal, ok := topMap[field]
				if !ok || len(rawVal) < contextCompactMinBlobBytes {
					continue
				}
				key := buildCompactCASKey(prefix, "blobs", rawVal)
				enc, putErr := ensureCompactBlobStored(ctx, store, storageType, key, rawVal, compression, encrypt)
				if putErr != nil {
					return nil, "", putErr
				}
				if blobRefs == nil {
					blobRefs = make(map[string]ContextPayloadBlobRef)
				}
				blobRefs[field] = ContextPayloadBlobRef{Key: key, Encoding: enc}
				delete(topMap, field)
			}

			for _, candidate := range contextCompactArrayFields {
				rawArr, ok := topMap[candidate]
				if !ok || len(rawArr) == 0 {
					continue
				}
				var items []json.RawMessage
				if err := json.Unmarshal(rawArr, &items); err != nil || len(items) == 0 {
					continue
				}
				arrayField = candidate
				cursor := 0
				for cursor < len(items) {
					chunkBytes := 0
					end := cursor
					for end < len(items) {
						chunkBytes += len(items[end])
						end++
						if end-cursor >= contextCompactChunkMaxItems || chunkBytes >= contextCompactChunkMaxBytes {
							break
						}
					}
					if end-cursor < contextCompactChunkMaxItems && chunkBytes < contextCompactChunkMaxBytes {
						break
					}
					chunkJSON, marshalErr := json.Marshal(items[cursor:end])
					if marshalErr != nil {
						return nil, "", marshalErr
					}
					key := buildCompactCASKey(prefix, "chunks", chunkJSON)
					enc, putErr := ensureCompactBlobStored(ctx, store, storageType, key, chunkJSON, compression, encrypt)
					if putErr != nil {
						return nil, "", putErr
					}
					chunkRefs = append(chunkRefs, ContextPayloadBlobRef{Key: key, Encoding: enc})
					cursor = end
				}
				if len(chunkRefs) > 0 {
					if cursor < len(items) {
						trailingJSON, marshalErr := json.Marshal(items[cursor:])
						if marshalErr != nil {
							return nil, "", marshalErr
						}
						topMap[candidate] = trailingJSON
					} else {
						delete(topMap, candidate)
					}
				} else {
					arrayField = ""
				}
				break
			}

			if len(blobRefs) > 0 || len(chunkRefs) > 0 {
				if marshaledReq, err := json.Marshal(topMap); err == nil {
					trimmedReq = string(marshaledReq)
				}
			}
		}
	}

	envelope := ContextPayloadEnvelope{
		Version:          2,
		Request:          trimmedReq,
		Response:         compactedResp,
		ConversationJSON: "",
		BlobRefs:         blobRefs,
		ArrayField:       arrayField,
		ChunkRefs:        chunkRefs,
	}
	return encodeContextEnvelope(envelope, compression, encrypt)
}

func loadCompactCASBlob(
	ctx context.Context,
	store ContextPayloadStore,
	storageType string,
	ref ContextPayloadBlobRef,
) ([]byte, error) {
	if strings.TrimSpace(ref.Key) == "" {
		return nil, fmt.Errorf("compact blob key is empty")
	}
	cacheKey := contextPayloadCacheKey(storageType, ref.Key)
	if cached, ok := contextCompactBlobCacheStore.get(cacheKey); ok {
		return cached, nil
	}
	if store == nil {
		return nil, fmt.Errorf("context payload store is nil")
	}
	raw, err := store.Get(ctx, ref.Key)
	if err != nil {
		return nil, err
	}
	plain, err := unsealContextPayloadBytes(raw, ref.Encoding)
	if err != nil {
		return nil, err
	}
	contextCompactBlobCacheStore.set(cacheKey, plain)
	return plain, nil
}

// HydrateContextPayloadEnvelope resolves v2 CAS blob/chunk references and
// reconstructs ConversationJSON on the fly when needed by view.
func HydrateContextPayloadEnvelope(
	ctx context.Context,
	store ContextPayloadStore,
	storageType string,
	record *model.ContextRecord,
	envelope *ContextPayloadEnvelope,
	view model.ContextRecordView,
) (*ContextPayloadEnvelope, error) {
	if envelope == nil {
		return nil, fmt.Errorf("context payload envelope is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if envelope.Version == 1 {
		return envelope, nil
	}
	if envelope.Version != 2 {
		return nil, fmt.Errorf("unsupported context payload version %d", envelope.Version)
	}

	out := *envelope
	if len(envelope.BlobRefs) > 0 || len(envelope.ChunkRefs) > 0 {
		var blobMu sync.Mutex
		resolvedBlobs := make(map[string][]byte, len(envelope.BlobRefs))
		resolvedChunks := make([][]byte, len(envelope.ChunkRefs))

		group, groupCtx := errgroup.WithContext(ctx)
		group.SetLimit(8)

		for field, ref := range envelope.BlobRefs {
			field := field
			ref := ref
			group.Go(func() error {
				data, err := loadCompactCASBlob(groupCtx, store, storageType, ref)
				if err != nil {
					return err
				}
				blobMu.Lock()
				resolvedBlobs[field] = data
				blobMu.Unlock()
				return nil
			})
		}

		for idx, ref := range envelope.ChunkRefs {
			idx := idx
			ref := ref
			group.Go(func() error {
				data, err := loadCompactCASBlob(groupCtx, store, storageType, ref)
				if err != nil {
					return err
				}
				resolvedChunks[idx] = data
				return nil
			})
		}

		if err := group.Wait(); err != nil {
			return nil, err
		}

		topMap := make(map[string]json.RawMessage)
		if strings.TrimSpace(out.Request) != "" {
			if err := json.Unmarshal([]byte(out.Request), &topMap); err != nil {
				return nil, fmt.Errorf("failed to unmarshal compact request envelope: %w", err)
			}
		}
		for field, data := range resolvedBlobs {
			topMap[field] = json.RawMessage(data)
		}
		if out.ArrayField != "" && len(resolvedChunks) > 0 {
			allItems := make([]json.RawMessage, 0, len(resolvedChunks)*contextCompactChunkMaxItems)
			for _, chunkBytes := range resolvedChunks {
				var chunkItems []json.RawMessage
				if err := json.Unmarshal(chunkBytes, &chunkItems); err != nil {
					return nil, fmt.Errorf("failed to unmarshal compact chunk: %w", err)
				}
				allItems = append(allItems, chunkItems...)
			}
			if trailingRaw, ok := topMap[out.ArrayField]; ok && len(trailingRaw) > 0 {
				var trailingItems []json.RawMessage
				if err := json.Unmarshal(trailingRaw, &trailingItems); err != nil {
					return nil, fmt.Errorf("failed to unmarshal trailing compact items: %w", err)
				}
				allItems = append(allItems, trailingItems...)
			}
			mergedArray, err := json.Marshal(allItems)
			if err != nil {
				return nil, err
			}
			topMap[out.ArrayField] = json.RawMessage(mergedArray)
		}
		reassembled, err := json.Marshal(topMap)
		if err != nil {
			return nil, err
		}
		out.Request = string(reassembled)
		out.BlobRefs = nil
		out.ArrayField = ""
		out.ChunkRefs = nil
	}

	if view != model.ContextRecordViewRaw && strings.TrimSpace(out.ConversationJSON) == "" {
		relayFormat := ""
		status := 0
		isStream := false
		if record != nil {
			relayFormat = record.RelayFormat
			status = record.Status
			isStream = record.IsStream
		}
		conv, _, _, _ := extractContextConversation(out.Request, out.Response, relayFormat, status, isStream)
		if !isConversationEmpty(conv) {
			if encoded, err := common.Marshal(conv); err == nil {
				out.ConversationJSON = string(encoded)
			}
		}
	}
	return &out, nil
}

// compactSSEResponse collapses recognizable streaming SSE delta frames for
// OpenAI Responses, OpenAI Chat Completions, and Claude Messages into a single
// canonical JSON response object. Unrecognized, empty, or error streams fall
// back to resp verbatim.
func compactSSEResponse(resp string, isStream bool) string {
	if !isStream || strings.TrimSpace(resp) == "" {
		return resp
	}
	events, ok := parseSSEPayloadObjects(resp)
	if !ok || len(events) == 0 {
		return resp
	}

	for _, ev := range events {
		if t, _ := ev["type"].(string); t == "error" {
			return resp
		}
		if errVal, hasErr := ev["error"]; hasErr && errVal != nil {
			return resp
		}
	}

	if compacted, matched := compactResponsesSSE(events); matched {
		return compacted
	}
	if compacted, matched := compactClaudeSSE(events); matched {
		return compacted
	}
	if compacted, matched := compactOpenAIChatSSE(events); matched {
		return compacted
	}
	return resp
}

func parseSSEPayloadObjects(resp string) ([]map[string]any, bool) {
	events := make([]map[string]any, 0, 16)
	sawData := false
	for rawLine := range strings.SplitSeq(resp, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(rawLine, "\r"))
		if line == "" || strings.HasPrefix(line, ":") || strings.HasPrefix(line, "event:") {
			continue
		}
		after, hasData := strings.CutPrefix(line, "data:")
		if !hasData {
			return nil, false
		}
		sawData = true
		payload := strings.TrimSpace(after)
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var obj map[string]any
		if err := common.UnmarshalJsonStr(payload, &obj); err != nil || obj == nil {
			return nil, false
		}
		events = append(events, obj)
	}
	if !sawData || len(events) == 0 {
		return nil, false
	}
	return events, true
}

func compactResponsesSSE(events []map[string]any) (string, bool) {
	var terminalResp map[string]any
	for _, ev := range events {
		eventType, _ := ev["type"].(string)
		switch eventType {
		case "response.completed", "response.done", "response.incomplete", "response.failed":
			if respObj, ok := ev["response"].(map[string]any); ok && respObj != nil {
				terminalResp = respObj
			}
		}
	}
	if terminalResp == nil {
		return "", false
	}
	_, hasOutput := terminalResp["output"]
	_, hasError := terminalResp["error"]
	if !hasOutput && !hasError {
		return "", false
	}
	encoded, err := json.Marshal(terminalResp)
	if err != nil {
		return "", false
	}
	return string(encoded), true
}

type compactClaudeBlock struct {
	raw           map[string]any
	textBuf       strings.Builder
	thinkingBuf   strings.Builder
	signatureBuf  strings.Builder
	inputJSONBuf  strings.Builder
	hasTextDelta  bool
	hasThinkDelta bool
	hasInputDelta bool
}

func compactClaudeSSE(events []map[string]any) (string, bool) {
	isClaude := false
	var msg map[string]any
	blocks := make(map[int]*compactClaudeBlock)

	for _, ev := range events {
		eventType, _ := ev["type"].(string)
		switch eventType {
		case "message_start":
			isClaude = true
			if m, ok := ev["message"].(map[string]any); ok && m != nil {
				msg = make(map[string]any, len(m))
				maps.Copy(msg, m)
			}
		case "content_block_start":
			isClaude = true
			idx := jsonIntField(ev, "index", 0)
			if cb, ok := ev["content_block"].(map[string]any); ok && cb != nil {
				cloned := make(map[string]any, len(cb))
				maps.Copy(cloned, cb)
				b := &compactClaudeBlock{raw: cloned}
				if t, ok := cloned["text"].(string); ok && t != "" {
					b.textBuf.WriteString(t)
				}
				if th, ok := cloned["thinking"].(string); ok && th != "" {
					b.thinkingBuf.WriteString(th)
				}
				blocks[idx] = b
			}
		case "content_block_delta":
			isClaude = true
			idx := jsonIntField(ev, "index", 0)
			b := blocks[idx]
			if b == nil {
				b = &compactClaudeBlock{raw: map[string]any{"type": "text"}}
				blocks[idx] = b
			}
			delta, _ := ev["delta"].(map[string]any)
			if delta == nil {
				continue
			}
			deltaType, _ := delta["type"].(string)
			switch deltaType {
			case "text_delta":
				if t, ok := delta["text"].(string); ok {
					b.textBuf.WriteString(t)
					b.hasTextDelta = true
				}
			case "thinking_delta":
				if th, ok := delta["thinking"].(string); ok {
					b.thinkingBuf.WriteString(th)
					b.hasThinkDelta = true
				}
			case "signature_delta":
				if sig, ok := delta["signature"].(string); ok {
					b.signatureBuf.WriteString(sig)
				}
			case "input_json_delta":
				if pj, ok := delta["partial_json"].(string); ok {
					b.inputJSONBuf.WriteString(pj)
					b.hasInputDelta = true
				}
			}
		case "message_delta":
			isClaude = true
			if msg == nil {
				msg = make(map[string]any)
			}
			if delta, ok := ev["delta"].(map[string]any); ok {
				for k, v := range delta {
					msg[k] = v
				}
			}
			if usage, ok := ev["usage"]; ok {
				msg["usage"] = usage
			}
		}
	}
	if !isClaude || (msg == nil && len(blocks) == 0) {
		return "", false
	}
	if msg == nil {
		msg = make(map[string]any)
	}
	indices := make([]int, 0, len(blocks))
	for idx := range blocks {
		indices = append(indices, idx)
	}
	sort.Ints(indices)
	content := make([]any, 0, len(indices))
	for _, idx := range indices {
		b := blocks[idx]
		blockType, _ := b.raw["type"].(string)
		if b.hasTextDelta || blockType == "text" {
			b.raw["text"] = b.textBuf.String()
		}
		if b.hasThinkDelta || blockType == "thinking" {
			b.raw["thinking"] = b.thinkingBuf.String()
			if b.signatureBuf.Len() > 0 {
				b.raw["signature"] = b.signatureBuf.String()
			}
		}
		if b.hasInputDelta && b.inputJSONBuf.Len() > 0 {
			var parsed any
			if err := json.Unmarshal([]byte(b.inputJSONBuf.String()), &parsed); err != nil {
				return "", false
			}
			b.raw["input"] = parsed
		}
		content = append(content, b.raw)
	}
	msg["type"] = "message"
	if _, ok := msg["role"]; !ok {
		msg["role"] = "assistant"
	}
	msg["content"] = content
	encoded, err := json.Marshal(msg)
	if err != nil {
		return "", false
	}
	return string(encoded), true
}

type compactChatToolCall struct {
	id   string
	typ  string
	name strings.Builder
	args strings.Builder
}

type compactChatChoice struct {
	role         string
	content      strings.Builder
	reasoning    strings.Builder
	finishReason string
	tools        map[int]*compactChatToolCall
}

func compactOpenAIChatSSE(events []map[string]any) (string, bool) {
	choicesMap := make(map[int]*compactChatChoice)
	meta := make(map[string]any)
	sawDelta := false

	for _, ev := range events {
		if _, hasType := ev["type"]; hasType {
			return "", false
		}
		for _, k := range []string{"id", "created", "model", "system_fingerprint", "usage"} {
			if v, ok := ev[k]; ok && v != nil {
				meta[k] = v
			}
		}
		choices, ok := ev["choices"].([]any)
		if !ok {
			continue
		}
		for sliceIdx, chRaw := range choices {
			ch, ok := chRaw.(map[string]any)
			if !ok {
				continue
			}
			choiceIdx := jsonIntField(ch, "index", sliceIdx)
			acc := choicesMap[choiceIdx]
			if acc == nil {
				acc = &compactChatChoice{tools: make(map[int]*compactChatToolCall)}
				choicesMap[choiceIdx] = acc
			}
			if fr, ok := ch["finish_reason"].(string); ok && fr != "" {
				acc.finishReason = fr
			}
			delta, ok := ch["delta"].(map[string]any)
			if !ok {
				continue
			}
			sawDelta = true
			if role, ok := delta["role"].(string); ok && role != "" && acc.role == "" {
				acc.role = role
			}
			if content, ok := delta["content"].(string); ok {
				acc.content.WriteString(content)
			}
			if reasoning, ok := delta["reasoning_content"].(string); ok {
				acc.reasoning.WriteString(reasoning)
			} else if reasoning, ok := delta["reasoning"].(string); ok {
				acc.reasoning.WriteString(reasoning)
			}
			if tcArr, ok := delta["tool_calls"].([]any); ok {
				for tcSliceIdx, tcRaw := range tcArr {
					tc, ok := tcRaw.(map[string]any)
					if !ok {
						continue
					}
					tcIdx := jsonIntField(tc, "index", tcSliceIdx)
					tool := acc.tools[tcIdx]
					if tool == nil {
						tool = &compactChatToolCall{typ: "function"}
						acc.tools[tcIdx] = tool
					}
					if id, ok := tc["id"].(string); ok && id != "" {
						tool.id = id
					}
					if typ, ok := tc["type"].(string); ok && typ != "" {
						tool.typ = typ
					}
					if fn, ok := tc["function"].(map[string]any); ok {
						if name, ok := fn["name"].(string); ok {
							tool.name.WriteString(name)
						}
						if args, ok := fn["arguments"].(string); ok {
							tool.args.WriteString(args)
						}
					}
				}
			}
		}
	}
	if !sawDelta || len(choicesMap) == 0 {
		return "", false
	}

	choiceIndices := make([]int, 0, len(choicesMap))
	for idx := range choicesMap {
		choiceIndices = append(choiceIndices, idx)
	}
	sort.Ints(choiceIndices)

	outChoices := make([]map[string]any, 0, len(choiceIndices))
	for _, idx := range choiceIndices {
		acc := choicesMap[idx]
		role := acc.role
		if role == "" {
			role = "assistant"
		}
		message := map[string]any{
			"role":    role,
			"content": acc.content.String(),
		}
		if acc.reasoning.Len() > 0 {
			message["reasoning_content"] = acc.reasoning.String()
		}
		if len(acc.tools) > 0 {
			tcIndices := make([]int, 0, len(acc.tools))
			for tcIdx := range acc.tools {
				tcIndices = append(tcIndices, tcIdx)
			}
			sort.Ints(tcIndices)
			toolCalls := make([]map[string]any, 0, len(tcIndices))
			for _, tcIdx := range tcIndices {
				t := acc.tools[tcIdx]
				toolCalls = append(toolCalls, map[string]any{
					"id":   t.id,
					"type": t.typ,
					"function": map[string]any{
						"name":      t.name.String(),
						"arguments": t.args.String(),
					},
				})
			}
			message["tool_calls"] = toolCalls
		}
		choiceObj := map[string]any{
			"index":   idx,
			"message": message,
		}
		if acc.finishReason != "" {
			choiceObj["finish_reason"] = acc.finishReason
		}
		outChoices = append(outChoices, choiceObj)
	}

	meta["object"] = "chat.completion"
	meta["choices"] = outChoices
	encoded, err := json.Marshal(meta)
	if err != nil {
		return "", false
	}
	return string(encoded), true
}
