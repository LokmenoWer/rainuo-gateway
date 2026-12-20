package controller

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func setupContextControllerTest(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	prevDB, prevLogDB := model.DB, model.LOG_DB
	prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
	prevRedis := common.RedisEnabled
	prevMemCache := common.MemoryCacheEnabled
	prevContextSetting := operation_setting.SnapshotContextSetting()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.MigrateGroupManagement(db))
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Token{},
		&model.Channel{},
		&model.Ability{},
		&model.ContextRecord{},
		&model.Log{},
		&model.AuditLog{},
		&model.Option{},
		&model.CasbinRule{},
		&model.AuthzRole{},
	))
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false
	require.NoError(t, authz.Init(db))

	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetContextSetting() = prevContextSetting
		common.OptionMapRWMutex.Unlock()
		model.DB, model.LOG_DB = prevDB, prevLogDB
		common.SetDatabaseTypes(prevMain, prevLog)
		common.RedisEnabled = prevRedis
		common.MemoryCacheEnabled = prevMemCache
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

type contextPagePayload struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
	Data    struct {
		Page     int                    `json:"page"`
		PageSize int                    `json:"page_size"`
		Total    int                    `json:"total"`
		Items    []*model.ContextRecord `json:"items"`
	} `json:"data"`
}

func TestContextRecordsPaginationFiltersAndDeletes(t *testing.T) {
	setupContextControllerTest(t)

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 0,
		Mode:     operation_setting.ContextModeAll,
	}
	common.OptionMapRWMutex.Unlock()

	now := common.GetTimestamp()
	veryOld := int64(1000) // Far older than default log_setting.max_range_days

	for i := range 150 {
		created := now - int64(i)
		userId := 1
		username := "alice"
		if i == 149 {
			created = veryOld
			userId = 2
			username := "bob"
			require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
				RequestId: fmt.Sprintf("req-%d", i),
				UserId:    userId,
				Username:  username,
				TokenId:   10 + userId,
				TokenName: fmt.Sprintf("key-%s", username),
				ModelName: "gpt-4o",
				CreatedAt: created,
				Request:   fmt.Sprintf(`{"idx":%d}`, i),
				Response:  `{"ok":true}`,
				Status:    200,
			}))
			continue
		}
		require.NoError(t, model.CreateContextRecord(&model.ContextRecord{
			RequestId: fmt.Sprintf("req-%d", i),
			UserId:    userId,
			Username:  username,
			TokenId:   10 + userId,
			TokenName: fmt.Sprintf("key-%s", username),
			ModelName: "gpt-4o",
			CreatedAt: created,
			Request:   fmt.Sprintf(`{"idx":%d}`, i),
			Response:  `{"ok":true}`,
			Status:    200,
		}))
	}

	router := gin.New()
	router.GET("/admin/context", func(c *gin.Context) {
		c.Set("id", 99)
		c.Set("role", common.RoleRootUser)
		GetContextRecords(c)
	})
	router.DELETE("/admin/context/:id", func(c *gin.Context) {
		c.Set("id", 99)
		c.Set("role", common.RoleRootUser)
		DeleteContextRecord(c)
	})
	router.DELETE("/admin/context", func(c *gin.Context) {
		c.Set("id", 99)
		c.Set("role", common.RoleRootUser)
		DeleteContextRecords(c)
	})

	// 1. Admin page_size=150 honors MaxItems=200 (not clamped at 100) and includes historical records.
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?p=1&page_size=150", nil))
	require.Equal(t, http.StatusOK, w.Code)
	var adminPage contextPagePayload
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &adminPage))
	assert.True(t, adminPage.Success)
	assert.Equal(t, 150, adminPage.Data.Total)
	assert.Len(t, adminPage.Data.Items, 150)

	// 2. Admin can filter by username and token_id (including #id and id: prefix forms).
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?username=bob&token_id=12", nil))
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &adminPage))
	assert.Equal(t, 1, adminPage.Data.Total)
	require.Len(t, adminPage.Data.Items, 1)
	bobRecordID := adminPage.Data.Items[0].Id
	assert.Equal(t, "req-149", adminPage.Data.Items[0].RequestId)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?username=id:2&token_name=%2312", nil))
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &adminPage))
	assert.Equal(t, 1, adminPage.Data.Total)
	require.Len(t, adminPage.Data.Items, 1)
	assert.Equal(t, "req-149", adminPage.Data.Items[0].RequestId)

	// 2b. Signed prefixes (#+12 / id:+2) must remain literal entity names rather than
	//     aliasing token_id=12 / user_id=2 and deleting another entity's records.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?token_name=%23%2B12", nil))
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &adminPage))
	assert.Equal(t, 0, adminPage.Data.Total)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, "/admin/context?username=id%3A%2B2&token_name=%23%2B12", nil))
	assert.Contains(t, w.Body.String(), `"deleted":0`)

	// 3. Common user PAT catalog does not expose usage:write (context deletion is admin-only).
	_, scopeErr := service.NormalizeAccessTokenScopes(2, common.RoleCommonUser, []string{"usage:write"})
	assert.Error(t, scopeErr)

	// 4. Admin can delete single and filtered records.
	records, _, err := model.GetContextRecords(model.ContextRecordFilter{UserId: 1}, 0, 1)
	require.NoError(t, err)
	require.Len(t, records, 1)
	aliceRecordID := records[0].Id

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/admin/context/%d", bobRecordID), nil))
	assert.Contains(t, w.Body.String(), `"deleted":1`)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/admin/context/%d", aliceRecordID), nil))
	assert.Contains(t, w.Body.String(), `"deleted":1`)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, "/admin/context?username=alice", nil))
	assert.Contains(t, w.Body.String(), `"deleted":148`)

	// 5. Compliance context deletions record structured operation audit logs with deleted counts and filters.
	var deleteAudits []model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action IN ?", []string{"log.context_delete", "log.context_clear"}).Order("id asc").Find(&deleteAudits).Error)
	require.Len(t, deleteAudits, 4)

	paramsJSON := func(a model.AuditLog) string {
		require.NotNil(t, a.Other.Op)
		raw, mErr := common.Marshal(a.Other.Op.Params)
		require.NoError(t, mErr)
		return string(raw)
	}

	assert.Equal(t, "log.context_clear", deleteAudits[0].Action)
	assert.JSONEq(t, `{"deleted":0,"username":"id:+2","token_name":"#+12"}`, paramsJSON(deleteAudits[0]))

	assert.Equal(t, "log.context_delete", deleteAudits[1].Action)
	assert.JSONEq(t, fmt.Sprintf(`{"id":%d,"deleted":1}`, bobRecordID), paramsJSON(deleteAudits[1]))
	assert.Contains(t, deleteAudits[1].Content, fmt.Sprintf("Deleted raw context record #%d (1 removed)", bobRecordID))

	assert.Equal(t, "log.context_delete", deleteAudits[2].Action)
	assert.JSONEq(t, fmt.Sprintf(`{"id":%d,"deleted":1}`, aliceRecordID), paramsJSON(deleteAudits[2]))

	assert.Equal(t, "log.context_clear", deleteAudits[3].Action)
	assert.JSONEq(t, `{"deleted":148,"username":"alice"}`, paramsJSON(deleteAudits[3]))
	assert.Contains(t, deleteAudits[3].Content, "Cleared 148 raw context records")
}

func TestComplianceRecordContextIsAdminOnlyAndHiddenFromUsers(t *testing.T) {
	setupContextControllerTest(t)

	router := gin.New()
	router.POST("/admin/user", func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "root")
		c.Set("role", common.RoleRootUser)
		CreateUser(c)
	})
	router.PUT("/admin/user", func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("username", "root")
		c.Set("role", common.RoleRootUser)
		UpdateUser(c)
	})
	router.GET("/admin/user/:id/tokens", func(c *gin.Context) {
		role := common.RoleRootUser
		if c.GetHeader("X-Test-Role") == "admin" {
			role = common.RoleAdminUser
		}
		c.Set("id", 1)
		c.Set("username", "operator")
		c.Set("role", role)
		AdminGetUserTokens(c)
	})
	router.PUT("/admin/user/:id/tokens/:token_id/record_context", func(c *gin.Context) {
		role := common.RoleRootUser
		if c.GetHeader("X-Test-Role") == "admin" {
			role = common.RoleAdminUser
		}
		c.Set("id", 1)
		c.Set("username", "operator")
		c.Set("role", role)
		AdminUpdateUserTokenRecordContext(c)
	})

	// 1. Admin creates user with record_context=enabled.
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/admin/user", strings.NewReader(`{"username":"ctxuser","password":"Password123!","role":1,"record_context":"enabled"}`)))
	require.Contains(t, w.Body.String(), `"success":true`)

	var createdUser model.User
	require.NoError(t, model.DB.Where("username = ?", "ctxuser").First(&createdUser).Error)
	assert.Equal(t, "enabled", createdUser.GetSetting().RecordContext)

	// 2. GetSelf / buildSelfUserData must NOT leak record_context inside user setting JSON!
	router.GET("/self/user", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("role", common.RoleCommonUser)
		GetSelf(c)
	})
	router.PUT("/self/user", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("role", common.RoleCommonUser)
		UpdateSelf(c)
	})
	router.PUT("/self/setting", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("role", common.RoleCommonUser)
		UpdateUserSetting(c)
	})

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/self/user", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.NotContains(t, w.Body.String(), "record_context", "GetSelf must not disclose compliance record_context to the user")

	// UpdateSelf and UpdateUserSetting must preserve admin-configured record_context.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/self/user", strings.NewReader(`{"display_name":"New Name","record_context":"disabled","setting":"{\"record_context\":\"disabled\"}"}`)))
	assert.Contains(t, w.Body.String(), `"success":true`)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/self/setting", strings.NewReader(`{"notify_type":"email","quota_warning_threshold":10,"record_context":"disabled"}`)))
	assert.Contains(t, w.Body.String(), `"success":true`)

	var reloadedUser model.User
	require.NoError(t, model.DB.First(&reloadedUser, createdUser.Id).Error)
	assert.Equal(t, "New Name", reloadedUser.DisplayName)
	assert.Equal(t, "enabled", reloadedUser.GetSetting().RecordContext)

	// 3. Regular user creates an API key: user-supplied record_context="disabled" MUST be ignored,
	//    and user token endpoints MUST NOT return record_context in responses.
	router.POST("/self/token", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("group", "default")
		AddToken(c)
	})
	router.GET("/self/token", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("group", "default")
		GetAllTokens(c)
	})
	router.PUT("/self/token", func(c *gin.Context) {
		c.Set("id", createdUser.Id)
		c.Set("group", "default")
		UpdateToken(c)
	})

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/self/token", strings.NewReader(`{"name":"user-key","unlimited_quota":true,"record_context":"disabled"}`)))
	require.Contains(t, w.Body.String(), `"success":true`)

	tokens, err := model.GetAllUserTokens(createdUser.Id, 0, 10)
	require.NoError(t, err)
	require.Len(t, tokens, 1)
	assert.Equal(t, "inherit", tokens[0].RecordContext, "User AddToken must not allow disabling compliance recording")

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/self/token", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.NotContains(t, w.Body.String(), "record_context", "User GetAllTokens must not leak record_context")

	// 4. Admin lists user's tokens (masked key only, never full key) and sets record_context=enabled on the API key.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/user/%d/tokens", createdUser.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), `"name":"user-key"`)
	assert.Contains(t, w.Body.String(), `"record_context":"inherit"`)
	assert.NotContains(t, w.Body.String(), tokens[0].Key, "Admin token listing must mask raw secret keys")

	// Reject invalid record_context mode on admin endpoint.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, fmt.Sprintf("/admin/user/%d/tokens/%d/record_context", createdUser.Id, tokens[0].Id), strings.NewReader(`{"record_context":"bogus"}`)))
	assert.Contains(t, w.Body.String(), `"success":false`)

	// Valid update by admin to "enabled".
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, fmt.Sprintf("/admin/user/%d/tokens/%d/record_context", createdUser.Id, tokens[0].Id), strings.NewReader(`{"record_context":"enabled"}`)))
	require.Contains(t, w.Body.String(), `"success":true`)
	assert.Contains(t, w.Body.String(), `"record_context":"enabled"`)

	updatedTok, err := model.GetTokenById(tokens[0].Id)
	require.NoError(t, err)
	assert.Equal(t, "enabled", updatedTok.RecordContext)

	// 5. User subsequently edits their API key name/quota: admin's record_context="enabled" MUST survive
	//    even if user sends record_context="disabled", and response still omits record_context!
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/self/token", strings.NewReader(fmt.Sprintf(`{"id":%d,"name":"renamed-key","unlimited_quota":true,"record_context":"disabled"}`, tokens[0].Id))))
	require.Contains(t, w.Body.String(), `"success":true`)
	assert.NotContains(t, w.Body.String(), "record_context")

	updatedTok, err = model.GetTokenById(tokens[0].Id)
	require.NoError(t, err)
	assert.Equal(t, "renamed-key", updatedTok.Name)
	assert.Equal(t, "enabled", updatedTok.RecordContext, "User UpdateToken must preserve admin-set record_context")

	// 6. Peer administrator cannot inspect or modify another administrator's API key compliance policy,
	//    nor read self/peer/root record_context via GetAllUsers or SearchUsers.
	peerAdmin := model.User{
		Username:    "peeradmin",
		DisplayName: "Peer Admin",
		Role:        common.RoleAdminUser,
		Status:      common.UserStatusEnabled,
		AffCode:     "peer1",
		Setting:     `{"notify_type":"email","record_context":"enabled"}`,
	}
	require.NoError(t, model.DB.Create(&peerAdmin).Error)

	rootAccount := model.User{
		Username:    "rootaccount",
		DisplayName: "Root Account",
		Role:        common.RoleRootUser,
		Status:      common.UserStatusEnabled,
		AffCode:     "root1",
		Setting:     `{"record_context":"enabled"}`,
	}
	require.NoError(t, model.DB.Create(&rootAccount).Error)

	peerAdminToken := model.Token{
		UserId:        peerAdmin.Id,
		Name:          "peer-admin-key",
		Key:           "peer-admin-secret-key-0123456789abcdef0123456789",
		Status:        common.TokenStatusEnabled,
		CreatedTime:   common.GetTimestamp(),
		AccessedTime:  common.GetTimestamp(),
		ExpiredTime:   -1,
		RecordContext: "enabled",
	}
	require.NoError(t, model.DB.Create(&peerAdminToken).Error)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/user/%d/tokens", peerAdmin.Id), nil)
	req.Header.Set("X-Test-Role", "admin")
	w = httptest.NewRecorder()
	router.ServeHTTP(w, req)
	assert.Contains(t, w.Body.String(), `"success":false`)

	req = httptest.NewRequest(http.MethodPut, fmt.Sprintf("/admin/user/%d/tokens/%d/record_context", peerAdmin.Id, tokens[0].Id), strings.NewReader(`{"record_context":"disabled"}`))
	req.Header.Set("X-Test-Role", "admin")
	w = httptest.NewRecorder()
	router.ServeHTTP(w, req)
	assert.Contains(t, w.Body.String(), `"success":false`)

	router.GET("/admin/users", func(c *gin.Context) {
		role := common.RoleRootUser
		callerID := rootAccount.Id
		if c.GetHeader("X-Test-Role") == "admin" {
			role = common.RoleAdminUser
			callerID = peerAdmin.Id
		}
		c.Set("id", callerID)
		c.Set("role", role)
		GetAllUsers(c)
	})
	router.GET("/admin/users/search", func(c *gin.Context) {
		role := common.RoleRootUser
		callerID := rootAccount.Id
		if c.GetHeader("X-Test-Role") == "admin" {
			role = common.RoleAdminUser
			callerID = peerAdmin.Id
		}
		c.Set("id", callerID)
		c.Set("role", role)
		SearchUsers(c)
	})

	type userListResp struct {
		Success bool `json:"success"`
		Data    struct {
			Items []map[string]any `json:"items"`
		} `json:"data"`
	}

	for _, listURL := range []string{"/admin/users?p=1&page_size=50", "/admin/users/search?keyword=admin&p=1&page_size=50", "/admin/users/search?keyword=ctxuser&p=1&page_size=50"} {
		req = httptest.NewRequest(http.MethodGet, listURL, nil)
		req.Header.Set("X-Test-Role", "admin")
		w = httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, http.StatusOK, w.Code)
		var adminList userListResp
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &adminList))
		require.True(t, adminList.Success)
		for _, item := range adminList.Data.Items {
			uname, _ := item["username"].(string)
			settingStr, _ := item["setting"].(string)
			switch uname {
			case "ctxuser":
				assert.Equal(t, "enabled", item["record_context"], "Admin should see record_context on manageable common users")
			case "peeradmin", "rootaccount":
				_, hasRecordContext := item["record_context"]
				assert.False(t, hasRecordContext, "Non-root admin must not see top-level record_context for %s on %s", uname, listURL)
				assert.NotContains(t, settingStr, "record_context", "Non-root admin must not see setting.record_context for %s on %s", uname, listURL)
			}
		}
	}

	// Root still sees record_context across all roles in GetAllUsers.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/users?p=1&page_size=50", nil))
	require.Equal(t, http.StatusOK, w.Code)
	var rootList userListResp
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &rootList))
	seenByRoot := map[string]any{}
	for _, item := range rootList.Data.Items {
		if uname, ok := item["username"].(string); ok {
			seenByRoot[uname] = item["record_context"]
		}
	}
	assert.Equal(t, "enabled", seenByRoot["ctxuser"])
	assert.Equal(t, "enabled", seenByRoot["peeradmin"])
	assert.Equal(t, "enabled", seenByRoot["rootaccount"])

	// 6b. AdminGetUserTokens supports #id and id: lookup for owned tokens and never leaks another user's token.
	for _, kw := range []string{fmt.Sprintf("%%23%d", tokens[0].Id), fmt.Sprintf("id:%d", tokens[0].Id)} {
		w = httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/user/%d/tokens?keyword=%s", createdUser.Id, kw), nil))
		require.Equal(t, http.StatusOK, w.Code)
		assert.Contains(t, w.Body.String(), `"total":1`)
		assert.Contains(t, w.Body.String(), `"name":"renamed-key"`)
	}
	// Searching peerAdmin's token ID under createdUser returns 0 items.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/user/%d/tokens?keyword=%%23%d", createdUser.Id, peerAdminToken.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), `"total":0`)
	assert.NotContains(t, w.Body.String(), "peer-admin-key")

	// 7. Cross-user token_id mismatch is rejected.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, fmt.Sprintf("/admin/user/%d/tokens/%d/record_context", peerAdmin.Id, tokens[0].Id), strings.NewReader(`{"record_context":"disabled"}`)))
	assert.Contains(t, w.Body.String(), `"success":false`)

	// 8. Ensure GetOptions returns context_setting.target_tokens unmasked for Root.
	model.InitOptionMap()
	require.NoError(t, model.UpdateOption(operation_setting.ContextTargetTokensOptionKey, "prod-key, 42"))
	router.GET("/admin/option", GetOptions)
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/option", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), `"key":"context_setting.target_tokens"`)
	assert.Contains(t, w.Body.String(), `"value":"prod-key, 42"`)
}

func TestRelayTaskPluginEndpointCapturesRawContextWhenClaimed(t *testing.T) {
	setupContextControllerTest(t)

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 0,
		Mode:     operation_setting.ContextModeAll,
	}
	common.OptionMapRWMutex.Unlock()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"plugin-model","input":"hello"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(common.RequestIdKey, "req-plugin-claimed")
	c.Set("id", 7)
	c.Set("username", "plugin_user")
	c.Set("token_id", 19)
	c.Set("token_name", "plugin_key")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "plugin-model")
	c.Set(jsplugin.ContextKeyPinnedEndpoint, jsplugin.PinnedEndpoint{
		Generation: &jsplugin.RoutingGeneration{},
		Plugin:     &jsplugin.LoadedPlugin{},
		Protocol:   "openai_responses",
		Operation:  jsplugin.HostProtocolOperation{Name: "create"},
	})

	RelayTaskPluginEndpoint(c, func(c *gin.Context) {
		t.Fatal("fallback must not be called")
	})

	record, err := model.GetContextRecordByRequestId("req-plugin-claimed", 7)
	require.NoError(t, err)
	require.NotNil(t, record)
	assert.Equal(t, "plugin_user", record.Username)
	assert.Equal(t, 19, record.TokenId)
	assert.Equal(t, "plugin_key", record.TokenName)
	assert.Equal(t, "plugin-model", record.ModelName)
	assert.Contains(t, record.Request, `"input":"hello"`)
	assert.NotEmpty(t, record.Response)
}

func TestRelayTaskCapturesRawContextOnVideoAndTaskSubmissions(t *testing.T) {
	setupContextControllerTest(t)

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:      true,
		MaxItems:     200,
		MaxBytes:     0,
		Mode:         operation_setting.ContextModeSelective,
		TargetTokens: "# 27",
	}
	common.OptionMapRWMutex.Unlock()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(`{"model":"sora-2","prompt":"sunset over ocean"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(common.RequestIdKey, "req-video-task-1")
	c.Set("id", 8)
	c.Set("username", "video_user")
	c.Set("token_id", 27)
	c.Set("token_name", "")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "sora-2")
	common.SetContextKey(c, constant.ContextKeyTokenGroup, "default")

	RelayTaskPluginEndpoint(c, RelayTask)

	record, err := model.GetContextRecordByRequestId("req-video-task-1", 8)
	require.NoError(t, err)
	require.NotNil(t, record)
	assert.Equal(t, "video_user", record.Username)
	assert.Equal(t, 27, record.TokenId)
	assert.Equal(t, "sora-2", record.ModelName)
	assert.Contains(t, record.Request, `"prompt":"sunset over ocean"`)
	assert.NotEmpty(t, record.Response)
	assert.False(t, record.Truncated)
}

func TestContextRecordsOmitBodyDetailReviewAndExport(t *testing.T) {
	setupContextControllerTest(t)

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:  true,
		MaxItems: 200,
		MaxBytes: 0,
		Mode:     operation_setting.ContextModeAll,
	}
	common.OptionMapRWMutex.Unlock()

	now := common.GetTimestamp()
	encReq, err := common.EncryptSecret(`{"messages":[{"role":"user","content":"secret prompt"}]}`)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(`{"choices":[{"message":{"role":"assistant","content":"secret answer"}}]}`)
	require.NoError(t, err)
	encConv, err := common.EncryptSecret(`{"turns":[{"role":"user","text":"secret prompt"}],"reply":"secret answer"}`)
	require.NoError(t, err)

	recHigh := &model.ContextRecord{
		RequestId:        "req-enc-high",
		UserId:           11,
		Username:         "alice",
		TokenId:          21,
		TokenName:        "key-alice",
		ModelName:        "gpt-4o",
		CreatedAt:        now,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: encConv,
		PreviewText:      "secret prompt",
		SearchText:       "secret prompt secret answer",
		RequestBytes:     54,
		ResponseBytes:    68,
		Encrypted:        true,
		Status:           http.StatusOK,
		RiskLevel:        model.ContextRiskHigh,
		RiskTags:         "rule:keyword:secret",
		RiskSummary:      `[{"source":"keyword","severity":"high","rule":"rule:keyword:secret"}]`,
		ReviewStatus:     model.ContextReviewPending,
	}
	recClean := &model.ContextRecord{
		RequestId:    "req-clean",
		UserId:       12,
		Username:     "bob",
		TokenId:      22,
		TokenName:    "key-bob",
		ModelName:    "gpt-4o-mini",
		CreatedAt:    now - 10,
		Request:      `{"messages":[{"role":"user","content":"hello"}]}`,
		Response:     `{"choices":[{"message":{"role":"assistant","content":"hi"}}]}`,
		PreviewText:  "hello",
		SearchText:   "hello hi",
		Status:       http.StatusOK,
		RiskLevel:    model.ContextRiskClean,
		ReviewStatus: model.ContextReviewNone,
	}
	require.NoError(t, model.CreateContextRecordsBatch([]*model.ContextRecord{recHigh, recClean}))

	router := gin.New()
	adminMiddleware := func(c *gin.Context) {
		c.Set("id", 99)
		c.Set("username", "compliance_admin")
		c.Set("role", common.RoleAdminUser)
		c.Next()
	}
	router.GET("/admin/context", adminMiddleware, GetContextRecords)
	router.GET("/admin/context/export", adminMiddleware, ExportContextRecords)
	router.GET("/admin/context/:id", adminMiddleware, GetContextRecord)
	router.PATCH("/admin/context/:id/review", adminMiddleware, ReviewContextRecord)

	// 1. List with omit_body=1 strips payloads while preserving sizes and risk metadata, and writes NO view audit log.
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?omit_body=1&risk_level=flagged", nil))
	require.Equal(t, http.StatusOK, w.Code)
	var listPage contextPagePayload
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &listPage))
	require.True(t, listPage.Success)
	require.Equal(t, 1, listPage.Data.Total)
	require.Len(t, listPage.Data.Items, 1)
	assert.Equal(t, recHigh.Id, listPage.Data.Items[0].Id)
	assert.Empty(t, listPage.Data.Items[0].Request)
	assert.Empty(t, listPage.Data.Items[0].Response)
	assert.Empty(t, listPage.Data.Items[0].ConversationJSON)
	assert.Equal(t, 54, listPage.Data.Items[0].RequestBytes)
	assert.Equal(t, 68, listPage.Data.Items[0].ResponseBytes)
	assert.True(t, listPage.Data.Items[0].Encrypted)

	var viewAuditCount int64
	require.NoError(t, model.LOG_DB.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&viewAuditCount).Error)
	assert.Equal(t, int64(0), viewAuditCount)

	// 2. Detail endpoint decrypts encrypted payloads and records a log.context_view audit log.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/context/%d", recHigh.Id), nil))
	require.Equal(t, http.StatusOK, w.Code)
	var detailResp struct {
		Success bool                 `json:"success"`
		Data    *model.ContextRecord `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &detailResp))
	require.True(t, detailResp.Success)
	require.NotNil(t, detailResp.Data)
	assert.Contains(t, detailResp.Data.Request, `"secret prompt"`)
	assert.Contains(t, detailResp.Data.Response, `"secret answer"`)
	assert.Contains(t, detailResp.Data.ConversationJSON, `"reply":"secret answer"`)

	var viewAudit model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ?", "log.context_view").Order("id desc").First(&viewAudit).Error)
	assert.Contains(t, viewAudit.Content, fmt.Sprintf("Viewed raw context record #%d (request req-enc-high)", recHigh.Id))

	// Missing id returns 404.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context/999999", nil))
	assert.Equal(t, http.StatusNotFound, w.Code)
	assert.Contains(t, w.Body.String(), `"success":false`)

	// 3. Querying by request_id without omit_body decrypts and logs log.context_view.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context?request_id=req-enc-high", nil))
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &listPage))
	require.Len(t, listPage.Data.Items, 1)
	assert.Contains(t, listPage.Data.Items[0].Request, `"secret prompt"`)
	require.NoError(t, model.LOG_DB.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&viewAuditCount).Error)
	assert.Equal(t, int64(2), viewAuditCount)

	// 4. Review endpoint validates status and records log.context_review audit log.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/admin/context/%d/review", recHigh.Id), strings.NewReader(`{"review_status":"bogus"}`)))
	assert.Contains(t, w.Body.String(), `"success":false`)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/admin/context/%d/review", recHigh.Id), strings.NewReader(`{"review_status":"violation","review_note":"confirmed leak"}`)))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), `"review_status":"violation"`)
	assert.Contains(t, w.Body.String(), `"reviewed_by":"compliance_admin"`)

	reloaded, err := model.GetContextRecordById(recHigh.Id)
	require.NoError(t, err)
	require.NotNil(t, reloaded)
	assert.Equal(t, model.ContextReviewViolation, reloaded.ReviewStatus)
	assert.Equal(t, "confirmed leak", reloaded.ReviewNote)
	assert.Equal(t, "compliance_admin", reloaded.ReviewedBy)

	var reviewAudit model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ?", "log.context_review").Order("id desc").First(&reviewAudit).Error)
	assert.Contains(t, reviewAudit.Content, fmt.Sprintf("Reviewed raw context record #%d as violation", recHigh.Id))

	// 5. Export endpoint streams decrypted NDJSON records and logs log.context_export.
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/context/export?risk_level=high", nil))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "application/x-ndjson")
	lines := strings.Split(strings.TrimSpace(w.Body.String()), "\n")
	require.Len(t, lines, 2)

	var exportedRecord model.ContextRecord
	require.NoError(t, common.UnmarshalJsonStr(lines[0], &exportedRecord))
	assert.Equal(t, recHigh.Id, exportedRecord.Id)
	assert.Contains(t, exportedRecord.Request, `"secret prompt"`)
	assert.Contains(t, exportedRecord.Response, `"secret answer"`)
	assert.Contains(t, lines[1], `"success":true`)
	assert.Contains(t, lines[1], `"count":1`)

	var exportAudit model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ?", "log.context_export").Order("id desc").First(&exportAudit).Error)
	assert.Contains(t, exportAudit.Content, "Exported 1 raw context records")
}

func TestRelayIngressPluginRejectionCapturesRawContext(t *testing.T) {
	setupContextControllerTest(t)

	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:      true,
		MaxItems:     200,
		MaxBytes:     0,
		Mode:         operation_setting.ContextModeAll,
		RecordOnRisk: true,
	}
	common.OptionMapRWMutex.Unlock()

	const rejectPluginSrc = `export const meta = {apiVersion: 1, key: "rp-ctx-ingress", name: "Ingress Reject", version: "1.0.0", author: {name: "Test"}};
export function ingress(ctx, req) {
  return {action: "reject", code: "blocked.ingress", message: "Blocked by ingress policy"};
}`
	plugin, err := jsplugin.DefaultRegistry.Register(rejectPluginSrc, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: `[{"id":"ctx-ingress","name":"Ingress Reject","plugin":"rp-ctx-ingress","enabled":true,"global":true}]`,
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
	})

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"blocked prompt"}]}`))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(common.RequestIdKey, "req-ingress-reject-1")
	c.Set("id", 31)
	c.Set("username", "ingress_user")
	c.Set("token_id", 41)
	c.Set("token_name", "ingress_key")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-4o")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })

	Relay(c, types.RelayFormatOpenAI)

	assert.Equal(t, http.StatusBadRequest, recorder.Code)
	record, err := model.GetContextRecordByRequestId("req-ingress-reject-1", 31)
	require.NoError(t, err)
	require.NotNil(t, record)
	assert.Equal(t, http.StatusBadRequest, record.Status)
	assert.Equal(t, model.ContextRiskBlocked, record.RiskLevel)
	assert.Equal(t, model.ContextReviewPending, record.ReviewStatus)
	assert.Contains(t, record.RiskTags, "plugin:rp-ctx-ingress:rejected")
	assert.Contains(t, record.RiskSummary, `"source":"plugin"`)
	assert.Contains(t, record.Request, `"blocked prompt"`)
	assert.Contains(t, record.Response, "Blocked by ingress policy")
}

func TestResponsesWebSocketCapturesRawContextTurns(t *testing.T) {
	prevContextSetting := operation_setting.SnapshotContextSetting()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetContextSetting() = prevContextSetting
		common.OptionMapRWMutex.Unlock()
	})
	common.OptionMapRWMutex.Lock()
	*operation_setting.GetContextSetting() = operation_setting.ContextSetting{
		Enabled:      true,
		MaxItems:     200,
		MaxBytes:     0,
		Mode:         operation_setting.ContextModeAll,
		RecordOnRisk: true,
	}
	common.OptionMapRWMutex.Unlock()

	require.NoError(t, i18n.Init())
	plugin, err := jsplugin.DefaultRegistry.Register(wsPlugin, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		request_plugin_setting.InstancesOption: `[{"id":"ws","name":"WS","plugin":"rp-ws","enabled":true,"global":true}]`,
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			request_plugin_setting.InstancesOption: "[]",
		}))
	})

	usage := `"usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15}`
	fixture := newResponsesWSBillingTest(t, `tier("request", fixed(0.002))`, func(ws *websocket.Conn, _ *http.Request) {
		for index := 1; ; index++ {
			_, create, readErr := ws.ReadMessage()
			if readErr != nil {
				return
			}
			id := fmt.Sprintf("resp_ctx_%d", index)
			if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"`+id+`","status":"in_progress"}}`)); err != nil {
				return
			}
			_ = create
			if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.output_text.delta","item_id":"msg_1","output_index":0,"content_index":0,"delta":"ws reply"}`)); err != nil {
				return
			}
			if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"`+id+`","status":"completed","output":[{"type":"message","id":"msg_1","role":"assistant","content":[{"type":"output_text","text":"ws reply"}]}],`+usage+`}}`)); err != nil {
				return
			}
		}
	})
	require.NoError(t, model.LOG_DB.AutoMigrate(&model.ContextRecord{}))
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"perf_metrics_setting.enabled": "false",
	}))
	t.Cleanup(func() {
		_ = model.LOG_DB.Where("token_id = ?", fixture.token.Id).Delete(&model.ContextRecord{}).Error
	})

	client := fixture.client

	// Turn 1: rejected at SocketIngress.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"ws-billing","input":"a forbidden question"}`)))
	rejected := readResponsesWSTestEvent(t, client)
	assert.Equal(t, "error", rejected["type"])

	// Turn 2: normal streamed response.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"ws-billing","input":"hello ws"}`)))
	assert.Equal(t, "response.created", readResponsesWSTestEvent(t, client)["type"])
	assert.Equal(t, "response.output_text.delta", readResponsesWSTestEvent(t, client)["type"])
	assert.Equal(t, "response.completed", readResponsesWSTestEvent(t, client)["type"])

	fixture.closeAndWait(t)

	records, total, err := model.GetContextRecords(model.ContextRecordFilter{TokenId: fixture.token.Id}, 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Len(t, records, 2)

	byReq := map[string]*model.ContextRecord{}
	for _, r := range records {
		byReq[r.RequestId] = r
	}

	turn1 := byReq["responses-ws-billing-ws-0"]
	require.NotNil(t, turn1)
	assert.Equal(t, http.StatusBadRequest, turn1.Status)
	assert.Equal(t, model.ContextRiskBlocked, turn1.RiskLevel)
	assert.Contains(t, turn1.RiskTags, "plugin:rp-ws:rejected")
	assert.Contains(t, turn1.Request, "a forbidden question")
	assert.Contains(t, turn1.Response, "request_rejected")

	turn2 := byReq["responses-ws-billing-ws-1"]
	require.NotNil(t, turn2)
	assert.Equal(t, http.StatusOK, turn2.Status)
	assert.True(t, turn2.IsStream)
	assert.Equal(t, string(types.RelayFormatOpenAIResponses), turn2.RelayFormat)
	assert.Contains(t, turn2.Request, "hello ws")
	assert.Contains(t, turn2.Response, "response.output_text.delta")
	assert.Contains(t, turn2.Response, "response.completed")
	assert.Equal(t, "ws reply", gjson.Get(turn2.ConversationJSON, "reply").Str)
}

func TestContextRecordsDetailViewsAuthAuditAndCompatibility(t *testing.T) {
	db := setupContextControllerTest(t)
	require.NoError(t, db.AutoMigrate(&model.UserAccessToken{}, &model.ConversationBlacklist{}))

	commonUser := &model.User{
		Username: "ctx_view_user",
		Password: "secret",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		AffCode:  "cvu1",
	}
	adminUser := &model.User{
		Username: "ctx_view_admin",
		Password: "secret",
		Role:     common.RoleAdminUser,
		Status:   common.UserStatusEnabled,
		AffCode:  "cva1",
	}
	require.NoError(t, db.Create(commonUser).Error)
	require.NoError(t, db.Create(adminUser).Error)

	mintPAT := func(uid int, scopes ...string) string {
		suffix, genErr := common.GenerateRandomCharsKey(43)
		require.NoError(t, genErr)
		raw := model.AccessTokenPrefix + suffix
		pat := &model.UserAccessToken{
			Name:      "ctx-view-pat",
			TokenHash: model.AccessTokenFingerprint(raw),
			TokenHint: model.AccessTokenHint(raw),
		}
		require.NoError(t, pat.SetScopes(scopes))
		require.NoError(t, model.CreateUserAccessToken(uid, pat, service.AccessTokenMaxPerUser))
		return raw
	}
	userPAT := mintPAT(commonUser.Id, "log:read")
	adminNoLogScopePAT := mintPAT(adminUser.Id, "profile:read")
	adminLogReadPAT := mintPAT(adminUser.Id, "log:read", "log:write")

	now := common.GetTimestamp()
	plainReq := `{"messages":[{"role":"user","content":"plain prompt"}]}`
	plainResp := `{"choices":[{"message":{"role":"assistant","content":"plain answer"}}]}`
	plainConv := `{"turns":[{"role":"user","text":"plain prompt"}],"reply":"plain answer"}`

	encReq, err := common.EncryptSecret(`{"messages":[{"role":"user","content":"enc prompt"}]}`)
	require.NoError(t, err)
	encResp, err := common.EncryptSecret(`{"choices":[{"message":{"role":"assistant","content":"enc answer"}}]}`)
	require.NoError(t, err)
	encConv, err := common.EncryptSecret(`{"turns":[{"role":"user","text":"enc prompt"}],"reply":"enc answer"}`)
	require.NoError(t, err)

	recPlain := &model.ContextRecord{
		RequestId:         "req-view-plain",
		UpstreamRequestId: "up-view-plain",
		SessionId:         "sess-view-plain",
		ChannelId:         3,
		Ip:                "198.51.100.10",
		RelayFormat:       "openai",
		UserId:            commonUser.Id,
		Username:          commonUser.Username,
		TokenId:           101,
		TokenName:         "tok-plain",
		ModelName:         "gpt-4o",
		CreatedAt:         now,
		Request:           plainReq,
		Response:          plainResp,
		ConversationJSON:  plainConv,
		PreviewText:       "plain prompt | plain answer",
		SearchText:        "plain search text",
		RequestBytes:      len(plainReq),
		ResponseBytes:     len(plainResp),
		MediaStripped:     1,
		Encrypted:         false,
		Truncated:         false,
		Status:            http.StatusOK,
		IsStream:          true,
		RiskLevel:         model.ContextRiskLow,
		RiskTags:          "rule:sample",
		RiskSummary:       `[{"source":"keyword","severity":"low","rule":"rule:sample"}]`,
		ReviewStatus:      model.ContextReviewPending,
		ReviewedBy:        "reviewer_a",
		ReviewedAt:        now - 5,
		ReviewNote:        "initial note",
	}
	recEncFull := &model.ContextRecord{
		RequestId:        "req-view-enc-full",
		SessionId:        "sess-view-enc",
		UserId:           commonUser.Id,
		Username:         commonUser.Username,
		ModelName:        "gpt-4o",
		CreatedAt:        now - 1,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: encConv,
		RequestBytes:     51,
		ResponseBytes:    65,
		Encrypted:        true,
		Status:           http.StatusOK,
	}
	// Encrypted record with corrupt raw blobs proves ?view=conversation never queries or decrypts request/response.
	recEncConvOnly := &model.ContextRecord{
		RequestId:        "req-view-enc-conv-only",
		UserId:           commonUser.Id,
		Username:         commonUser.Username,
		ModelName:        "gpt-4o",
		CreatedAt:        now - 2,
		Request:          "enc:v1:unreadable-req",
		Response:         "enc:v1:unreadable-resp",
		ConversationJSON: encConv,
		RequestBytes:     120,
		ResponseBytes:    40,
		Encrypted:        true,
		Status:           http.StatusOK,
	}
	// Encrypted record with corrupt conversation blob proves ?view=raw never queries or decrypts conversation_json.
	recEncRawOnly := &model.ContextRecord{
		RequestId:        "req-view-enc-raw-only",
		UserId:           commonUser.Id,
		Username:         commonUser.Username,
		ModelName:        "gpt-4o",
		CreatedAt:        now - 3,
		Request:          encReq,
		Response:         encResp,
		ConversationJSON: "enc:v1:unreadable-conv",
		RequestBytes:     51,
		ResponseBytes:    65,
		Encrypted:        true,
		Status:           http.StatusOK,
	}
	recMissingConv := &model.ContextRecord{
		RequestId:     "req-view-missing-conv",
		UserId:        commonUser.Id,
		Username:      commonUser.Username,
		ModelName:     "gpt-4o",
		CreatedAt:     now - 4,
		Request:       plainReq,
		Response:      plainResp,
		RequestBytes:  len(plainReq),
		ResponseBytes: len(plainResp),
		Status:        http.StatusOK,
	}
	recInvalidConv := &model.ContextRecord{
		RequestId:        "req-view-invalid-conv",
		UserId:           commonUser.Id,
		Username:         commonUser.Username,
		ModelName:        "gpt-4o",
		CreatedAt:        now - 5,
		Request:          plainReq,
		Response:         plainResp,
		ConversationJSON: `{"turns":[broken`,
		RequestBytes:     len(plainReq),
		ResponseBytes:    len(plainResp),
		Status:           http.StatusOK,
	}
	recEmptyRaw := &model.ContextRecord{
		RequestId: "req-view-empty-raw",
		UserId:    commonUser.Id,
		Username:  commonUser.Username,
		ModelName: "gpt-4o",
		CreatedAt: now - 6,
		Request:   "",
		Response:  "",
		Status:    http.StatusOK,
	}
	require.NoError(t, model.CreateContextRecordsBatch([]*model.ContextRecord{
		recPlain, recEncFull, recEncConvOnly, recEncRawOnly, recMissingConv, recInvalidConv, recEmptyRaw,
	}))

	router := gin.New()
	apiLog := router.Group("/api/log")
	apiLog.GET("/context/:id", middleware.AdminAuth(), GetContextRecord)
	apiLog.PATCH("/context/:id/review", middleware.AdminAuth(), ReviewContextRecord)
	apiLog.POST("/context/:id/blacklist", middleware.AdminAuth(), BlacklistContextRecord)
	apiLog.GET("/context/export", middleware.AdminAuth(), ExportContextRecords)
	apiLog.DELETE("/context/:id", middleware.AdminAuth(), DeleteContextRecord)

	doReq := func(ctx context.Context, method, path, pat string, userID int, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx)
		req.Header.Set("Authorization", "Bearer "+pat)
		req.Header.Set("New-Api-User", strconv.Itoa(userID))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	parseDataMap := func(t *testing.T, body []byte) map[string]any {
		t.Helper()
		var envelope struct {
			Success bool           `json:"success"`
			Message string         `json:"message"`
			Data    map[string]any `json:"data"`
		}
		require.NoError(t, common.Unmarshal(body, &envelope))
		require.True(t, envelope.Success, "unexpected failure body: %s", string(body))
		require.NotNil(t, envelope.Data)
		return envelope.Data
	}

	// 1. Admin restriction & PAT log:read scope enforced on both new views.
	for _, viewQuery := range []string{"?view=conversation", "?view=raw"} {
		path := fmt.Sprintf("/api/log/context/%d%s", recPlain.Id, viewQuery)
		assert.Equal(t, http.StatusForbidden, doReq(context.Background(), http.MethodGet, path, userPAT, commonUser.Id, "").Code)
		assert.Equal(t, http.StatusForbidden, doReq(context.Background(), http.MethodGet, path, adminNoLogScopePAT, adminUser.Id, "").Code)
	}

	// 2. Legacy no-view (and empty view=) response preserves exact backward-compatible schema.
	for _, suffix := range []string{"", "?view="} {
		w := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d%s", recPlain.Id, suffix), adminLogReadPAT, adminUser.Id, "")
		require.Equal(t, http.StatusOK, w.Code)
		data := parseDataMap(t, w.Body.Bytes())
		assert.Equal(t, plainReq, data["request"])
		assert.Equal(t, plainResp, data["response"])
		assert.Equal(t, plainConv, data["conversation_json"])
		assert.NotContains(t, data, "view")
		assert.NotContains(t, data, "conversation_state")
		assert.NotContains(t, data, "search_text")
	}

	// 3. ?view=conversation omits request/response/search_text and returns metadata + conversation_state.
	w := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recPlain.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	convData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, "conversation", convData["view"])
	assert.Equal(t, "available", convData["conversation_state"])
	assert.Equal(t, plainConv, convData["conversation_json"])
	assert.Equal(t, float64(len(plainReq)), convData["request_bytes"])
	assert.Equal(t, float64(len(plainResp)), convData["response_bytes"])
	assert.Equal(t, recPlain.UpstreamRequestId, convData["upstream_request_id"])
	assert.Equal(t, recPlain.SessionId, convData["session_id"])
	assert.Equal(t, recPlain.ReviewNote, convData["review_note"])
	assert.NotContains(t, convData, "request")
	assert.NotContains(t, convData, "response")
	assert.NotContains(t, convData, "search_text")

	// Missing and invalid conversation states keep conversation_json key as string while omitting raw keys.
	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recMissingConv.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	missingConvData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, "missing", missingConvData["conversation_state"])
	assert.Contains(t, missingConvData, "conversation_json")
	assert.Equal(t, "", missingConvData["conversation_json"])
	assert.NotContains(t, missingConvData, "request")
	assert.NotContains(t, missingConvData, "response")

	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recInvalidConv.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	invalidConvData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, "invalid", invalidConvData["conversation_state"])
	assert.Equal(t, `{"turns":[broken`, invalidConvData["conversation_json"])
	assert.NotContains(t, invalidConvData, "request")
	assert.NotContains(t, invalidConvData, "response")

	// Encrypted selective decryption: ?view=conversation succeeds even when raw blobs are unreadable.
	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recEncConvOnly.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	encConvData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, "available", encConvData["conversation_state"])
	assert.Equal(t, `{"turns":[{"role":"user","text":"enc prompt"}],"reply":"enc answer"}`, encConvData["conversation_json"])
	assert.Equal(t, true, encConvData["encrypted"])
	assert.NotContains(t, encConvData, "request")
	assert.NotContains(t, encConvData, "response")

	// 4. ?view=raw omits conversation_json/conversation_state/search_text and matches legacy payloads.
	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=raw", recPlain.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	rawData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, "raw", rawData["view"])
	assert.Equal(t, plainReq, rawData["request"])
	assert.Equal(t, plainResp, rawData["response"])
	assert.NotContains(t, rawData, "conversation_json")
	assert.NotContains(t, rawData, "conversation_state")
	assert.NotContains(t, rawData, "search_text")

	// Genuinely empty raw payloads still serialize explicit "" string keys.
	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=raw", recEmptyRaw.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	emptyRawData := parseDataMap(t, w.Body.Bytes())
	assert.Contains(t, emptyRawData, "request")
	assert.Contains(t, emptyRawData, "response")
	assert.Equal(t, "", emptyRawData["request"])
	assert.Equal(t, "", emptyRawData["response"])

	// Encrypted selective decryption: ?view=raw succeeds even when conversation_json is unreadable.
	w = doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=raw", recEncRawOnly.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, w.Code)
	encRawData := parseDataMap(t, w.Body.Bytes())
	assert.Equal(t, `{"messages":[{"role":"user","content":"enc prompt"}]}`, encRawData["request"])
	assert.Equal(t, `{"choices":[{"message":{"role":"assistant","content":"enc answer"}}]}`, encRawData["response"])
	assert.NotContains(t, encRawData, "conversation_json")

	// Full encrypted record parity between legacy, conversation, and raw views.
	wLegacy := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d", recEncFull.Id), adminLogReadPAT, adminUser.Id, "")
	wConv := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recEncFull.Id), adminLogReadPAT, adminUser.Id, "")
	wRaw := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=raw", recEncFull.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, wLegacy.Code)
	require.Equal(t, http.StatusOK, wConv.Code)
	require.Equal(t, http.StatusOK, wRaw.Code)
	legacyFullData := parseDataMap(t, wLegacy.Body.Bytes())
	convFullData := parseDataMap(t, wConv.Body.Bytes())
	rawFullData := parseDataMap(t, wRaw.Body.Bytes())
	assert.Equal(t, legacyFullData["conversation_json"], convFullData["conversation_json"])
	assert.Equal(t, legacyFullData["request"], rawFullData["request"])
	assert.Equal(t, legacyFullData["response"], rawFullData["response"])

	// 5. Audit logs recorded for successful views; NOT recorded for invalid view, 404, or canceled context.
	var auditBeforeInvalid int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&auditBeforeInvalid).Error)
	assert.Equal(t, int64(12), auditBeforeInvalid)

	for _, badView := range []string{"invalid", "CONVERSATION", "%20"} {
		wBad := doReq(context.Background(), http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=%s", recPlain.Id, badView), adminLogReadPAT, adminUser.Id, "")
		assert.Equal(t, http.StatusBadRequest, wBad.Code, "view=%s", badView)
		assert.Contains(t, wBad.Body.String(), `"success":false`)
		assert.Contains(t, wBad.Body.String(), `"message_key":"Invalid parameters"`)
	}
	for _, suffix := range []string{"", "?view=conversation", "?view=raw"} {
		wMissing := doReq(context.Background(), http.MethodGet, "/api/log/context/999999"+suffix, adminLogReadPAT, adminUser.Id, "")
		assert.Equal(t, http.StatusNotFound, wMissing.Code)
		assert.Contains(t, wMissing.Body.String(), `"message_key":"Raw context record not found"`)
	}
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	wCanceled := doReq(canceledCtx, http.MethodGet, fmt.Sprintf("/api/log/context/%d?view=conversation", recPlain.Id), adminLogReadPAT, adminUser.Id, "")
	assert.Equal(t, 499, wCanceled.Code)
	assert.Empty(t, wCanceled.Body.String())

	var auditAfterErrors int64
	require.NoError(t, db.Model(&model.AuditLog{}).Where("action = ?", "log.context_view").Count(&auditAfterErrors).Error)
	assert.Equal(t, auditBeforeInvalid, auditAfterErrors)

	// 6. Compatibility: review update, blacklist creation, export, and delete remain intact.
	wReview := doReq(context.Background(), http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", recPlain.Id), adminLogReadPAT, adminUser.Id, `{"review_status":"approved","review_note":"verified ok"}`)
	require.Equal(t, http.StatusOK, wReview.Code)
	assert.Contains(t, wReview.Body.String(), `"review_status":"approved"`)

	wBlacklist := doReq(context.Background(), http.MethodPost, fmt.Sprintf("/api/log/context/%d/blacklist", recPlain.Id), adminLogReadPAT, adminUser.Id, `{"scope":"user","reason":"view compat check"}`)
	require.Equal(t, http.StatusOK, wBlacklist.Code)
	assert.Contains(t, wBlacklist.Body.String(), `"success":true`)

	wExport := doReq(context.Background(), http.MethodGet, "/api/log/context/export?request_id=req-view-plain", adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, wExport.Code)
	assert.Contains(t, wExport.Body.String(), `"request_id":"req-view-plain"`)
	assert.Contains(t, wExport.Body.String(), `"count":1`)

	wDelete := doReq(context.Background(), http.MethodDelete, fmt.Sprintf("/api/log/context/%d", recEmptyRaw.Id), adminLogReadPAT, adminUser.Id, "")
	require.Equal(t, http.StatusOK, wDelete.Code)
	assert.Contains(t, wDelete.Body.String(), `"deleted":1`)
}
