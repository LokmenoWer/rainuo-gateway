package controller

import (
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type mockS3DeleteRequest struct {
	Objects []struct {
		Key string `xml:"Key"`
	} `xml:"Object"`
}

type mockS3DeleteResult struct {
	XMLName xml.Name `xml:"http://s3.amazonaws.com/doc/2006-03-01/ DeleteResult"`
}

type mockS3HTTPServer struct {
	server   *httptest.Server
	mu       sync.Mutex
	objects  map[string][]byte
	getCount map[string]int
	putKeys  []string
	delKeys  []string
}

func newMockS3HTTPServer(t *testing.T, expectedBucket string) *mockS3HTTPServer {
	t.Helper()
	mock := &mockS3HTTPServer{
		objects:  make(map[string][]byte),
		getCount: make(map[string]int),
	}
	bucketPrefix := "/" + strings.Trim(expectedBucket, "/")
	mock.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if !strings.HasPrefix(path, bucketPrefix) {
			http.Error(w, "NoSuchBucket", http.StatusNotFound)
			return
		}
		key := strings.TrimPrefix(path, bucketPrefix)
		key = strings.TrimPrefix(key, "/")

		switch {
		case r.Method == http.MethodPut && key != "":
			body, err := io.ReadAll(r.Body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			mock.mu.Lock()
			mock.objects[key] = body
			mock.putKeys = append(mock.putKeys, key)
			mock.mu.Unlock()
			w.Header().Set("ETag", `"mock-etag"`)
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodGet && key != "":
			mock.mu.Lock()
			mock.getCount[key]++
			body, ok := mock.objects[key]
			mock.mu.Unlock()
			if !ok {
				http.Error(w, "NoSuchKey", http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(body)
		case r.Method == http.MethodPost && r.URL.Query().Has("delete"):
			raw, err := io.ReadAll(r.Body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			var delReq mockS3DeleteRequest
			if err := xml.Unmarshal(raw, &delReq); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			mock.mu.Lock()
			for _, obj := range delReq.Objects {
				delete(mock.objects, obj.Key)
				mock.delKeys = append(mock.delKeys, obj.Key)
			}
			mock.mu.Unlock()
			respBytes, err := xml.Marshal(mockS3DeleteResult{})
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			w.Header().Set("Content-Type", "application/xml")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(respBytes)
		case r.Method == http.MethodDelete && key != "":
			mock.mu.Lock()
			delete(mock.objects, key)
			mock.delKeys = append(mock.delKeys, key)
			mock.mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, "MethodNotAllowed", http.StatusMethodNotAllowed)
		}
	}))
	t.Cleanup(mock.server.Close)
	return mock
}

func (m *mockS3HTTPServer) getCalls(key string) int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.getCount[key]
}

func (m *mockS3HTTPServer) objectCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.objects)
}

func (m *mockS3HTTPServer) putKeyList() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.putKeys...)
}

func (m *mockS3HTTPServer) delKeyList() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.delKeys...)
}

func (m *mockS3HTTPServer) seedObject(key string, data []byte) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.objects[key] = append([]byte(nil), data...)
}

func setupContextStorageControllerTest(t *testing.T) {
	t.Helper()
	db := setupContextControllerTest(t)
	require.NoError(t, db.AutoMigrate(&model.ConversationBlacklist{}))

	prevCrypto := common.CryptoSecret
	common.CryptoSecret = "context-storage-controller-test-secret"

	prevOptionKeys := map[string]string{}
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	trackedKeys := []string{
		operation_setting.ContextStorageModeOptionKey,
		operation_setting.ContextLocalDirOptionKey,
		operation_setting.ContextS3EndpointOptionKey,
		operation_setting.ContextS3RegionOptionKey,
		operation_setting.ContextS3BucketOptionKey,
		operation_setting.ContextS3KeyPrefixOptionKey,
		operation_setting.ContextS3AccessKeyIDOptionKey,
		operation_setting.ContextS3SecretAccessKeyOptionKey,
		operation_setting.ContextS3ForcePathStyleOptionKey,
		operation_setting.ContextS3CompressionOptionKey,
		operation_setting.ContextS3InlineMaxBytesOptionKey,
		operation_setting.ContextS3FallbackToDBOptionKey,
		operation_setting.ContextS3CompactStorageOptionKey,
		operation_setting.ContextEncryptAtRestOptionKey,
	}
	for _, k := range trackedKeys {
		prevOptionKeys[k] = common.OptionMap[k]
	}
	common.OptionMapRWMutex.Unlock()

	service.InvalidateContextSearchCache()
	restoreStore := service.SetContextPayloadStoreForTest(nil)
	t.Cleanup(func() {
		service.InvalidateContextSearchCache()
		restoreStore()
		common.CryptoSecret = prevCrypto
		common.OptionMapRWMutex.Lock()
		for _, k := range trackedKeys {
			if prevOptionKeys[k] == "" {
				delete(common.OptionMap, k)
			} else {
				common.OptionMap[k] = prevOptionKeys[k]
			}
		}
		common.OptionMapRWMutex.Unlock()
	})
}

func TestContextStorageTestEndpointValidationAndDraftPing(t *testing.T) {
	setupContextStorageControllerTest(t)
	mockS3 := newMockS3HTTPServer(t, "test-bucket")

	router := gin.New()
	router.POST("/api/option/context_storage/test", func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "root")
		c.Set("role", common.RoleRootUser)
		c.Next()
	}, TestContextStorage)

	doTestReq := func(body string) (int, map[string]any) {
		req := httptest.NewRequest(http.MethodPost, "/api/option/context_storage/test", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		var resp map[string]any
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
		return w.Code, resp
	}

	// 1. Invalid JSON rejected.
	code, resp := doTestReq(`{invalid`)
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, false, resp["success"])

	// 2. storage_mode=db rejected.
	code, resp = doTestReq(`{"storage_mode":"db"}`)
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, false, resp["success"])
	assert.Contains(t, resp["message"], "s3")

	// 3. Missing required S3 fields rejected.
	code, resp = doTestReq(`{"storage_mode":"s3","s3_endpoint":"","s3_bucket":"","s3_access_key_id":""}`)
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, false, resp["success"])

	// 4. Valid draft succeeds via mock S3 server, cleans up probe object, and never persists draft.
	draftBody := fmt.Sprintf(`{
		"storage_mode":"s3",
		"s3_endpoint":%q,
		"s3_region":"auto",
		"s3_bucket":"test-bucket",
		"s3_key_prefix":"probe-prefix",
		"s3_access_key_id":"ak-test",
		"s3_secret_access_key":"sk-draft-secret",
		"s3_force_path_style":true,
		"s3_compression":"zstd"
	}`, mockS3.server.URL)
	code, resp = doTestReq(draftBody)
	assert.Equal(t, http.StatusOK, code)
	require.Equal(t, true, resp["success"], resp["message"])
	data, ok := resp["data"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, true, data["success"])
	_, hasDuration := data["duration_ms"]
	assert.True(t, hasDuration)
	assert.Equal(t, 0, mockS3.objectCount(), "Ping should delete its probe object")
	putKeys := mockS3.putKeyList()
	delKeys := mockS3.delKeyList()
	require.Len(t, putKeys, 1)
	assert.True(t, strings.HasPrefix(putKeys[0], "probe-prefix/.rainuo-context-ping/"), "got key %q", putKeys[0])
	assert.Equal(t, putKeys, delKeys)
	persistedAfterDraft := operation_setting.SnapshotContextSetting()
	assert.Equal(t, "db", persistedAfterDraft.EffectiveStorageMode())

	// 5. Blank s3_secret_access_key reuses persisted encrypted secret.
	require.NoError(t, model.UpdateOption(operation_setting.ContextS3SecretAccessKeyOptionKey, "sk-persisted-secret"))
	blankSecretDraft := fmt.Sprintf(`{
		"storage_mode":"s3",
		"s3_endpoint":%q,
		"s3_region":"auto",
		"s3_bucket":"test-bucket",
		"s3_access_key_id":"ak-test",
		"s3_secret_access_key":"",
		"s3_force_path_style":true
	}`, mockS3.server.URL)
	code, resp = doTestReq(blankSecretDraft)
	assert.Equal(t, http.StatusOK, code)
	require.Equal(t, true, resp["success"], resp["message"])

	// 6. Local disk draft succeeds in TempDir, cleans up probe file, and rejects traversal.
	localDir := t.TempDir()
	localDraft := fmt.Sprintf(`{
		"storage_mode":"local",
		"local_dir":%q,
		"s3_key_prefix":"local-probe",
		"s3_compression":"zstd",
		"s3_compact_storage":true
	}`, localDir)
	code, resp = doTestReq(localDraft)
	assert.Equal(t, http.StatusOK, code)
	require.Equal(t, true, resp["success"], resp["message"])
	entries, readDirErr := os.ReadDir(localDir)
	require.NoError(t, readDirErr)
	assert.Empty(t, entries, "local Ping should clean up its probe file and empty subdirs")
	persistedAfterLocal := operation_setting.SnapshotContextSetting()
	assert.Equal(t, "db", persistedAfterLocal.EffectiveStorageMode())

	traversalDraft := `{"storage_mode":"local","local_dir":"../escape"}`
	code, resp = doTestReq(traversalDraft)
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, false, resp["success"])
}

func TestContextStorageSecretEncryptionMaskingAndBlankPreserve(t *testing.T) {
	setupContextStorageControllerTest(t)

	// Persist S3 secret via UpdateOption; DB stores enc:v1:... ciphertext.
	require.NoError(t, model.UpdateOption(operation_setting.ContextS3SecretAccessKeyOptionKey, "my-raw-r2-secret"))

	var storedOption model.Option
	require.NoError(t, model.DB.Where("key = ?", operation_setting.ContextS3SecretAccessKeyOptionKey).First(&storedOption).Error)
	assert.True(t, strings.HasPrefix(storedOption.Value, "enc:v1:"), "stored secret must be encrypted")
	assert.NotContains(t, storedOption.Value, "my-raw-r2-secret")
	encryptedFirst := storedOption.Value

	// Blank UpdateOption preserves existing encrypted secret.
	require.NoError(t, model.UpdateOption(operation_setting.ContextS3SecretAccessKeyOptionKey, ""))
	var afterBlankSingle model.Option
	require.NoError(t, model.DB.Where("key = ?", operation_setting.ContextS3SecretAccessKeyOptionKey).First(&afterBlankSingle).Error)
	assert.Equal(t, encryptedFirst, afterBlankSingle.Value)

	// Blank UpdateOptionsBulk preserves existing encrypted secret while updating sibling options.
	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		operation_setting.ContextS3BucketOptionKey:          "bulk-bucket",
		operation_setting.ContextS3SecretAccessKeyOptionKey: "   ",
	}))
	var afterBlankBulk model.Option
	require.NoError(t, model.DB.Where("key = ?", operation_setting.ContextS3SecretAccessKeyOptionKey).First(&afterBlankBulk).Error)
	assert.Equal(t, encryptedFirst, afterBlankBulk.Value)

	// GetOptions never returns s3_secret_access_key, and exposes s3_secret_access_key_configured="true".
	router := gin.New()
	rootMW := func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("role", common.RoleRootUser)
		c.Next()
	}
	router.GET("/api/option/", rootMW, GetOptions)
	router.PUT("/api/option/", rootMW, UpdateOption)

	// HTTP UpdateOption updates secret encrypted and preserves it on blank update.
	putHTTPSecret := httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"context_setting.s3_secret_access_key","value":"http-r2-secret"}`))
	putHTTPSecret.Header.Set("Content-Type", "application/json")
	wPut := httptest.NewRecorder()
	router.ServeHTTP(wPut, putHTTPSecret)
	require.Equal(t, http.StatusOK, wPut.Code)
	assert.Contains(t, wPut.Body.String(), `"success":true`)

	var afterHTTPUpdate model.Option
	require.NoError(t, model.DB.Where("key = ?", operation_setting.ContextS3SecretAccessKeyOptionKey).First(&afterHTTPUpdate).Error)
	assert.True(t, strings.HasPrefix(afterHTTPUpdate.Value, "enc:v1:"))
	assert.NotContains(t, afterHTTPUpdate.Value, "http-r2-secret")

	putHTTPBlank := httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"context_setting.s3_secret_access_key","value":""}`))
	putHTTPBlank.Header.Set("Content-Type", "application/json")
	wPutBlank := httptest.NewRecorder()
	router.ServeHTTP(wPutBlank, putHTTPBlank)
	require.Equal(t, http.StatusOK, wPutBlank.Code)
	var afterHTTPBlank model.Option
	require.NoError(t, model.DB.Where("key = ?", operation_setting.ContextS3SecretAccessKeyOptionKey).First(&afterHTTPBlank).Error)
	assert.Equal(t, afterHTTPUpdate.Value, afterHTTPBlank.Value)

	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/option/", nil))
	require.Equal(t, http.StatusOK, w.Code)

	var resp struct {
		Success bool            `json:"success"`
		Data    []*model.Option `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
	require.True(t, resp.Success)

	byKey := make(map[string]string, len(resp.Data))
	for _, opt := range resp.Data {
		byKey[opt.Key] = opt.Value
	}
	_, leaksRawSecretKey := byKey[operation_setting.ContextS3SecretAccessKeyOptionKey]
	assert.False(t, leaksRawSecretKey, "GetOptions must never emit context_setting.s3_secret_access_key")
	assert.NotContains(t, w.Body.String(), "my-raw-r2-secret")
	assert.NotContains(t, w.Body.String(), "http-r2-secret")
	assert.Equal(t, "true", byKey[operation_setting.ContextS3SecretConfiguredOptionKey])
	assert.Equal(t, "bulk-bucket", byKey[operation_setting.ContextS3BucketOptionKey])
}

func TestContextRecordS3HydrationViewsReviewBlacklistAndExport(t *testing.T) {
	setupContextStorageControllerTest(t)
	mockS3 := newMockS3HTTPServer(t, "ctx-bucket")

	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		operation_setting.ContextStorageModeOptionKey:       "s3",
		operation_setting.ContextS3EndpointOptionKey:        mockS3.server.URL,
		operation_setting.ContextS3RegionOptionKey:          "auto",
		operation_setting.ContextS3BucketOptionKey:          "ctx-bucket",
		operation_setting.ContextS3KeyPrefixOptionKey:        "contexts",
		operation_setting.ContextS3AccessKeyIDOptionKey:     "ak-read",
		operation_setting.ContextS3SecretAccessKeyOptionKey: "sk-read",
		operation_setting.ContextS3ForcePathStyleOptionKey:  "true",
		operation_setting.ContextS3CompressionOptionKey:     "zstd",
		operation_setting.ContextEncryptAtRestOptionKey:     "true",
	}))

	now := common.GetTimestamp()
	seedS3Record := func(reqID string, userID int, createdAt int64, reqBody, respBody, convJSON string) *model.ContextRecord {
		source := &model.ContextRecord{
			Request:          reqBody,
			Response:         respBody,
			ConversationJSON: convJSON,
		}
		encoded, encoding, err := service.EncodeContextPayload(source, "zstd", true)
		require.NoError(t, err)
		objKey := fmt.Sprintf("contexts/2026/12/04/%s.ctx", reqID)
		mockS3.seedObject(objKey, encoded)

		rec := &model.ContextRecord{
			RequestId:        reqID,
			SessionId:        "sess-" + reqID,
			UserId:           userID,
			Username:         fmt.Sprintf("user-%d", userID),
			TokenId:          200 + userID,
			TokenName:        "tok-s3",
			ModelName:        "gpt-4o",
			CreatedAt:        createdAt,
			PreviewText:      "preview " + reqID,
			SearchText:       "search " + reqID,
			RequestBytes:     len(reqBody),
			ResponseBytes:    len(respBody),
			Status:           http.StatusOK,
			RiskLevel:        model.ContextRiskClean,
			ReviewStatus:     model.ContextReviewNone,
			PayloadStorage:   "s3",
			PayloadObjectKey: objKey,
			PayloadEncoding:  encoding,
		}
		require.NoError(t, model.CreateContextRecord(rec))
		return rec
	}

	s3Req := `{"model":"gpt-4o","messages":[{"role":"user","content":"s3 secret prompt"}]}`
	s3Resp := `{"choices":[{"message":{"content":"s3 secret response"}}]}`
	s3Conv := `{"turns":[{"role":"user","text":"s3 secret prompt"},{"role":"assistant","text":"s3 secret response"}]}`
	recS3 := seedS3Record("req-s3-primary", 501, now-10, s3Req, s3Resp, s3Conv)
	recS3Blacklist := seedS3Record("req-s3-blk", 502, now-20, `{"prompt":"blk"}`, `{"resp":"blk"}`, `{"turns":[{"role":"user","text":"blk"}]}`)

	recFailed := &model.ContextRecord{
		RequestId:      "req-failed-1",
		UserId:         503,
		Username:       "user-503",
		ModelName:      "gpt-4o",
		CreatedAt:      now - 30,
		Status:         http.StatusOK,
		PayloadStorage: "failed",
	}
	require.NoError(t, model.CreateContextRecord(recFailed))

	recDB := &model.ContextRecord{
		RequestId:        "req-db-1",
		UserId:           504,
		Username:         "user-504",
		ModelName:        "gpt-4o",
		CreatedAt:        now - 40,
		Request:          `{"prompt":"db prompt"}`,
		Response:         `{"resp":"db resp"}`,
		ConversationJSON: `{"turns":[{"role":"user","text":"db prompt"}]}`,
		Status:           http.StatusOK,
		PayloadStorage:   "db",
	}
	require.NoError(t, model.CreateContextRecord(recDB))

	router := gin.New()
	adminMW := func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "s3-admin")
		c.Set("role", common.RoleAdminUser)
		c.Next()
	}
	router.GET("/api/log/context/:id", adminMW, GetContextRecord)
	router.PATCH("/api/log/context/:id/review", adminMW, ReviewContextRecord)
	router.POST("/api/log/context/:id/blacklist", adminMW, BlacklistContextRecord)
	router.GET("/api/log/context/export", adminMW, ExportContextRecords)

	// 1. Consecutive views against S3 record hit S3 GET only once due to LRU envelope cache.
	wConv := httptest.NewRecorder()
	router.ServeHTTP(wConv, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recS3.Id), nil))
	require.Equal(t, http.StatusOK, wConv.Code)
	var convEnv struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wConv.Body.Bytes(), &convEnv))
	require.True(t, convEnv.Success)
	assert.Equal(t, s3Conv, convEnv.Data["conversation_json"])
	assert.Equal(t, "s3", convEnv.Data["payload_storage"])
	assert.NotContains(t, convEnv.Data, "request")
	assert.Equal(t, 1, mockS3.getCalls(recS3.PayloadObjectKey))

	wRaw := httptest.NewRecorder()
	router.ServeHTTP(wRaw, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=raw", recS3.Id), nil))
	require.Equal(t, http.StatusOK, wRaw.Code)
	var rawEnv struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wRaw.Body.Bytes(), &rawEnv))
	require.True(t, rawEnv.Success)
	assert.Equal(t, s3Req, rawEnv.Data["request"])
	assert.Equal(t, s3Resp, rawEnv.Data["response"])
	assert.Equal(t, 1, mockS3.getCalls(recS3.PayloadObjectKey), "second view must hit LRU cache")

	wFull := httptest.NewRecorder()
	router.ServeHTTP(wFull, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/log/context/%d", recS3.Id), nil))
	require.Equal(t, http.StatusOK, wFull.Code)
	var fullEnv struct {
		Success bool                `json:"success"`
		Data    model.ContextRecord `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wFull.Body.Bytes(), &fullEnv))
	require.True(t, fullEnv.Success)
	assert.Equal(t, s3Req, fullEnv.Data.Request)
	assert.Equal(t, s3Resp, fullEnv.Data.Response)
	assert.Equal(t, s3Conv, fullEnv.Data.ConversationJSON)
	assert.Equal(t, 1, mockS3.getCalls(recS3.PayloadObjectKey), "full view must also hit LRU cache")

	// 2. payload_storage="failed" returns clean metadata without crashing or querying S3.
	wFailed := httptest.NewRecorder()
	router.ServeHTTP(wFailed, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/log/context/%d", recFailed.Id), nil))
	require.Equal(t, http.StatusOK, wFailed.Code)
	var failedEnv struct {
		Success bool                `json:"success"`
		Data    model.ContextRecord `json:"data"`
	}
	require.NoError(t, common.Unmarshal(wFailed.Body.Bytes(), &failedEnv))
	require.True(t, failedEnv.Success)
	assert.Equal(t, "failed", failedEnv.Data.PayloadStorage)
	assert.Empty(t, failedEnv.Data.Request)
	assert.Empty(t, failedEnv.Data.Response)

	// 3. ReviewContextRecord hydrates from S3 and creates a blacklist entry when block_conversation=true.
	wReview := httptest.NewRecorder()
	reviewReq := httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", recS3.Id), strings.NewReader(`{"review_status":"violation","review_note":"s3 leak","block_conversation":true,"block_scope":"user"}`))
	reviewReq.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wReview, reviewReq)
	require.Equal(t, http.StatusOK, wReview.Code)
	assert.Contains(t, wReview.Body.String(), `"blacklist_entry"`)
	assert.Contains(t, wReview.Body.String(), `"s3 secret prompt"`)

	// 4. BlacklistContextRecord hydrates from S3 and creates a blacklist entry.
	wBlk := httptest.NewRecorder()
	blkReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/log/context/%d/blacklist", recS3Blacklist.Id), strings.NewReader(`{"scope":"user","reason":"s3 blacklist"}`))
	blkReq.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wBlk, blkReq)
	require.Equal(t, http.StatusOK, wBlk.Code)
	assert.Contains(t, wBlk.Body.String(), `"success":true`)

	var blkCount int64
	require.NoError(t, model.DB.Model(&model.ConversationBlacklist{}).Where("user_id = ?", 502).Count(&blkCount).Error)
	assert.EqualValues(t, 1, blkCount)

	// 5. ExportContextRecords exports mixed DB + S3 records (including > 32 tail batch) in exact order.
	// Seed 35 additional records alternating DB and S3 to exercise multi-batch hydration.
	for i := range 35 {
		ts := now - int64(100+i)
		reqID := fmt.Sprintf("req-export-batch-%02d", i)
		if i%2 == 0 {
			seedS3Record(reqID, 600+i, ts, fmt.Sprintf(`{"idx":%d,"kind":"s3"}`, i), fmt.Sprintf(`{"resp":%d}`, i), fmt.Sprintf(`{"turns":[{"text":"t-%d"}]}`, i))
		} else {
			require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
				RequestId:        reqID,
				UserId:           600 + i,
				Username:         "user-db",
				ModelName:        "gpt-4o",
				CreatedAt:        ts,
				Request:          fmt.Sprintf(`{"idx":%d,"kind":"db"}`, i),
				Response:         fmt.Sprintf(`{"resp":%d}`, i),
				ConversationJSON: fmt.Sprintf(`{"turns":[{"text":"t-%d"}]}`, i),
				Status:           http.StatusOK,
				PayloadStorage:   "db",
			}))
		}
	}

	// Clear cache so ExportContextRecords must hydrate S3 objects from mockS3.
	service.SetContextPayloadStoreForTest(nil)

	wExport := httptest.NewRecorder()
	router.ServeHTTP(wExport, httptest.NewRequest(http.MethodGet, "/api/log/context/export", nil))
	require.Equal(t, http.StatusOK, wExport.Code)
	lines := strings.Split(strings.TrimSpace(wExport.Body.String()), "\n")
	// 4 initial records + 35 batch records = 39 records + 1 summary line = 40 lines.
	require.Len(t, lines, 40)

	var exported []model.ContextRecord
	for _, line := range lines[:39] {
		var rec model.ContextRecord
		require.NoError(t, common.UnmarshalJsonStr(line, &rec))
		exported = append(exported, rec)
	}
	// Verify descending id order matches StreamContextRecords and payloads are hydrated.
	assert.True(t, sort.SliceIsSorted(exported, func(i, j int) bool {
		return exported[i].Id > exported[j].Id
	}))
	byReqID := make(map[string]model.ContextRecord, len(exported))
	for _, rec := range exported {
		byReqID[rec.RequestId] = rec
	}
	assert.Equal(t, s3Req, byReqID["req-s3-primary"].Request)
	assert.Equal(t, `{"prompt":"db prompt"}`, byReqID["req-db-1"].Request)
	assert.Empty(t, byReqID["req-failed-1"].Request)
	assert.Equal(t, `{"idx":34,"kind":"s3"}`, byReqID["req-export-batch-34"].Request)
	assert.Equal(t, `{"idx":33,"kind":"db"}`, byReqID["req-export-batch-33"].Request)
	assert.Contains(t, lines[39], `"count":39`)
	assert.Equal(t, "39", strconv.Itoa(len(exported)))
}

func TestContextRecordsSearchCacheAndMixedLocalS3BatchHydration(t *testing.T) {
	setupContextStorageControllerTest(t)
	mockS3 := newMockS3HTTPServer(t, "mixed-bucket")
	localDir := t.TempDir()

	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		operation_setting.ContextStorageModeOptionKey:       "s3",
		operation_setting.ContextLocalDirOptionKey:          localDir,
		operation_setting.ContextS3EndpointOptionKey:        mockS3.server.URL,
		operation_setting.ContextS3RegionOptionKey:          "auto",
		operation_setting.ContextS3BucketOptionKey:          "mixed-bucket",
		operation_setting.ContextS3KeyPrefixOptionKey:        "contexts",
		operation_setting.ContextS3AccessKeyIDOptionKey:     "ak-mixed",
		operation_setting.ContextS3SecretAccessKeyOptionKey: "sk-mixed",
		operation_setting.ContextS3ForcePathStyleOptionKey:  "true",
		operation_setting.ContextS3CompressionOptionKey:     "zstd",
		operation_setting.ContextS3CompactStorageOptionKey:  "true",
		operation_setting.ContextEncryptAtRestOptionKey:     "false",
	}))

	now := common.GetTimestamp()

	// Seed 1 S3 record.
	s3Source := &model.ContextRecord{
		Request:          `{"prompt":"from-s3"}`,
		Response:         `{"resp":"from-s3"}`,
		ConversationJSON: `{"turns":[{"text":"from-s3"}]}`,
	}
	s3Encoded, s3Encoding, err := service.EncodeContextPayload(s3Source, "zstd", false)
	require.NoError(t, err)
	s3Key := "contexts/clean/2026/12/04/req-mixed-s3.ctx"
	mockS3.seedObject(s3Key, s3Encoded)
	recS3 := &model.ContextRecord{
		RequestId:        "req-mixed-s3",
		UserId:           701,
		Username:         "user-s3",
		ModelName:        "gpt-4o",
		CreatedAt:        now - 10,
		Status:           http.StatusOK,
		RiskLevel:        model.ContextRiskClean,
		ReviewStatus:     model.ContextReviewNone,
		PayloadStorage:   "s3",
		PayloadObjectKey: s3Key,
		PayloadEncoding:  s3Encoding,
	}
	require.NoError(t, model.CreateContextRecord(recS3))

	// Seed 1 local disk record.
	localSource := &model.ContextRecord{
		Request:          `{"prompt":"from-local"}`,
		Response:         `{"resp":"from-local"}`,
		ConversationJSON: `{"turns":[{"text":"from-local"}]}`,
	}
	localEncoded, localEncoding, err := service.EncodeContextPayload(localSource, "zstd", false)
	require.NoError(t, err)
	localKey := "contexts/clean/2026/12/04/req-mixed-local.ctx"
	localFile := filepath.Join(localDir, filepath.FromSlash(localKey))
	require.NoError(t, os.MkdirAll(filepath.Dir(localFile), 0o755))
	require.NoError(t, os.WriteFile(localFile, localEncoded, 0o600))
	recLocal := &model.ContextRecord{
		RequestId:        "req-mixed-local",
		UserId:           702,
		Username:         "user-local",
		ModelName:        "gpt-4o",
		CreatedAt:        now - 5,
		Status:           http.StatusOK,
		RiskLevel:        model.ContextRiskClean,
		ReviewStatus:     model.ContextReviewNone,
		PayloadStorage:   "local",
		PayloadObjectKey: localKey,
		PayloadEncoding:  localEncoding,
	}
	require.NoError(t, model.CreateContextRecord(recLocal))

	router := gin.New()
	adminMW := func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "cache-admin")
		c.Set("role", common.RoleAdminUser)
		c.Next()
	}
	router.GET("/api/log/context", adminMW, GetContextRecords)
	router.PATCH("/api/log/context/:id/review", adminMW, ReviewContextRecord)
	router.DELETE("/api/log/context/:id", adminMW, DeleteContextRecord)

	doList := func(query string) (*httptest.ResponseRecorder, contextPagePayload) {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/log/context"+query, nil))
		require.Equal(t, http.StatusOK, w.Code)
		var payload contextPagePayload
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &payload))
		require.True(t, payload.Success)
		return w, payload
	}

	// 1. MISS -> HIT -> nocache=1 MISS.
	w1, p1 := doList("?omit_body=1")
	assert.Equal(t, "MISS", w1.Header().Get("X-Cache"))
	assert.Equal(t, 2, p1.Data.Total)

	w2, p2 := doList("?omit_body=1")
	assert.Equal(t, "HIT", w2.Header().Get("X-Cache"))
	assert.Equal(t, 2, p2.Data.Total)

	wNoCache, _ := doList("?omit_body=1&nocache=1")
	assert.Equal(t, "MISS", wNoCache.Header().Get("X-Cache"))

	// 2. Review mutation invalidates cache -> next list is MISS and sees updated review_status.
	wHitBeforeReview, _ := doList("?omit_body=1")
	assert.Equal(t, "HIT", wHitBeforeReview.Header().Get("X-Cache"))

	wReview := httptest.NewRecorder()
	revReq := httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", recLocal.Id), strings.NewReader(`{"review_status":"approved","review_note":"ok"}`))
	revReq.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wReview, revReq)
	require.Equal(t, http.StatusOK, wReview.Code)

	wAfterReview, pAfterReview := doList("?omit_body=1")
	assert.Equal(t, "MISS", wAfterReview.Header().Get("X-Cache"))
	assert.Equal(t, model.ContextReviewApproved, pAfterReview.Data.Items[0].ReviewStatus)

	// 3. Batch hydration when omit_body=0 hydrates both local and s3 records.
	wFull, pFull := doList("?omit_body=0")
	assert.Equal(t, "MISS", wFull.Header().Get("X-Cache"))
	require.Len(t, pFull.Data.Items, 2)
	byID := make(map[string]*model.ContextRecord, 2)
	for _, item := range pFull.Data.Items {
		byID[item.RequestId] = item
	}
	assert.Equal(t, `{"prompt":"from-local"}`, byID["req-mixed-local"].Request)
	assert.Equal(t, `{"resp":"from-local"}`, byID["req-mixed-local"].Response)
	assert.Equal(t, `{"prompt":"from-s3"}`, byID["req-mixed-s3"].Request)
	assert.Equal(t, `{"resp":"from-s3"}`, byID["req-mixed-s3"].Response)

	// 4. Delete mutation invalidates cache -> next list is MISS and total drops to 1.
	wHitBeforeDel, _ := doList("?omit_body=1")
	assert.Equal(t, "HIT", wHitBeforeDel.Header().Get("X-Cache"))

	wDel := httptest.NewRecorder()
	router.ServeHTTP(wDel, httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/log/context/%d", recS3.Id), nil))
	require.Equal(t, http.StatusOK, wDel.Code)

	wAfterDel, pAfterDel := doList("?omit_body=1")
	assert.Equal(t, "MISS", wAfterDel.Header().Get("X-Cache"))
	assert.Equal(t, 1, pAfterDel.Data.Total)
}
