package router

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// accessTokenExemptRoutes are /api routes that never reach dashboard
// authentication, so a personal access token has no rule to satisfy there.
var accessTokenExemptRoutes = []string{
	// Anonymous pages and setup.
	"GET /api/setup",
	"POST /api/setup",
	"GET /api/status",
	"GET /api/uptime/status",
	"GET /api/notice",
	"GET /api/user-agreement",
	"GET /api/privacy-policy",
	"GET /api/about",
	"GET /api/home_page_content",
	"GET /api/ratio_config",
	"GET /api/user/groups",

	// Anonymous account entry points.
	"GET /api/verification",
	"GET /api/reset_password",
	"POST /api/user/reset",
	"POST /api/user/register",
	"GET /api/user/login/encryption-key",
	"POST /api/user/login",
	"POST /api/user/login/2fa",
	"POST /api/user/login/verify",
	"POST /api/user/login/passkey/begin",
	"POST /api/user/login/passkey/finish",
	"POST /api/user/passkey/login/begin",
	"POST /api/user/passkey/login/finish",
	"GET /api/oauth/wechat",
	"GET /api/oauth/telegram/login",
	"GET /api/oauth/telegram/bind/:flow_token",

	// Browser session cookie endpoints.
	"POST /api/user/auth/refresh",
	"POST /api/user/auth/logout",

	// Payment callbacks.
	"POST /api/stripe/webhook",
	"POST /api/creem/webhook",
	"POST /api/waffo/webhook",
	"POST /api/waffo-pancake/webhook/:env",
	"GET /api/user/epay/notify",
	"POST /api/user/epay/notify",
	"GET /api/subscription/epay/notify",
	"POST /api/subscription/epay/notify",
	"GET /api/subscription/epay/return",
	"POST /api/subscription/epay/return",

	// API key authentication (TokenAuthReadOnly).
	"GET /api/usage/token/",
	"GET /api/log/token",
}

// accessTokenHelperRoutes are declared through handlePermissionRoute outside
// channelPermissionRoutes.
var accessTokenHelperRoutes = map[string]authz.Permission{
	"GET /api/task_plugin_options": authz.TaskPluginBind,
	"GET /api/audit":               authz.AuditRead,
}

func newAccessTokenScopeTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// A permission route that is also in the static table panics here.
	require.NotPanics(t, func() {
		SetApiRouter(engine)
		SetDashboardRouter(engine)
		SetRelayRouter(engine)
		SetTaskPluginProtocolRouter(engine)
		SetVideoRouter(engine)
		SetTaskRouter(engine)
	})
	return engine
}

func TestAccessTokenRouteRulesCoverEveryDashboardRoute(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	exempt := map[string]bool{}
	for _, key := range accessTokenExemptRoutes {
		exempt[key] = true
	}
	registered := map[string]bool{}
	panel := map[string]bool{}
	for _, route := range engine.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") && !strings.HasPrefix(route.Path, "/pg/") {
			continue
		}
		key := route.Method + " " + route.Path
		registered[key] = true
		if !exempt[key] {
			panel[key] = true
		}
	}
	for _, key := range accessTokenExemptRoutes {
		assert.True(t, registered[key], "exempt route %s is no longer registered", key)
	}

	declared := map[string]int{}
	for _, key := range middleware.AccessTokenRouteRuleKeys() {
		declared[key]++
	}
	for key := range panel {
		assert.Equal(t, 1, declared[key], "panel route %s must be declared exactly once", key)
	}
	for key := range declared {
		assert.True(t, panel[key], "declared route %s is not a registered panel route", key)
	}

	permissionRoutes := map[string]authz.Permission{}
	for _, route := range channelPermissionRoutes {
		permissionRoutes[route.method+" "+joinPaths("/api/channel", route.path)] = route.permission
	}
	for key, permission := range accessTokenHelperRoutes {
		permissionRoutes[key] = permission
	}
	for key, permission := range permissionRoutes {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		assert.Equal(t, "scope", rule.Kind(), key)
		assert.Equal(t, service.AccessTokenScopeOf(permission), rule.Scope(), key)
	}
}

func TestDashboardPerfMetricsRequiresAdminReadAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.PerfMetric{}))
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role, want  int
	}{
		{"guest", "", 0, http.StatusUnauthorized},
		{"member", "log:read", common.RoleCommonUser, http.StatusForbidden},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden},
		{"admin-log", "log:read", common.RoleAdminUser, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/data/perf-metrics/summary", nil)
			if tc.role != 0 {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, model.DB.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			assert.Equal(t, tc.want, recorder.Code)
			assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
		})
	}
}

func TestAccessTokenCatalogCoversEveryPermission(t *testing.T) {
	catalog := service.AccessTokenCatalog(1, common.RoleRootUser)
	scopes := map[string]bool{}
	resources := map[string]int{}
	for _, group := range catalog {
		for _, resource := range group.Resources {
			resources[resource.Resource]++
			for _, action := range resource.Actions {
				scopes[resource.Resource+":"+action.Action] = true
			}
		}
	}
	for _, permission := range authz.AllPermissions() {
		assert.True(t, scopes[service.AccessTokenScopeOf(permission)], "root catalog lacks %s", service.AccessTokenScopeOf(permission))
	}
	for resource, count := range resources {
		assert.Equal(t, 1, count, "resource %s appears in more than one catalog entry", resource)
	}
}

func TestAccessTokenVerificationScopesAreAllListed(t *testing.T) {
	files, err := filepath.Glob("../service/*.go")
	require.NoError(t, err)
	fileSet := token.NewFileSet()
	var scopes []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fileSet, file, nil, 0)
		require.NoError(t, err)
		for _, declaration := range parsed.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for i, name := range value.Names {
					if !strings.HasPrefix(name.Name, "VerificationScope") || i >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[i].(*ast.BasicLit)
					require.True(t, ok, name.Name)
					scope, err := strconv.Unquote(literal.Value)
					require.NoError(t, err)
					scopes = append(scopes, scope)
				}
			}
		}
	}
	require.NotEmpty(t, scopes)
	for _, scope := range scopes {
		_, listed := service.AccessTokenVerificationScope(scope)
		assert.True(t, listed, "verification scope %s has no access token rule", scope)
	}
}

func TestAdminContextEndpointsAreStrictlyAdminOnly(t *testing.T) {
	prevDB, prevLogDB := model.DB, model.LOG_DB
	prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
	prevRedis := common.RedisEnabled
	prevMem := common.MemoryCacheEnabled
	prevMaster := common.IsMasterNode

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, i18n.Init())
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.UserSession{},
		&model.UserAccessToken{},
		&model.Token{},
		&model.ContextRecord{},
		&model.ConversationBlacklist{},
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
	common.IsMasterNode = true
	require.NoError(t, model.EnsureLegacyAccessTokenRetireAt(time.Now().Unix()))
	require.NoError(t, authz.Init(db))
	t.Cleanup(func() {
		model.DB, model.LOG_DB = prevDB, prevLogDB
		common.SetDatabaseTypes(prevMain, prevLog)
		common.RedisEnabled = prevRedis
		common.MemoryCacheEnabled = prevMem
		common.IsMasterNode = prevMaster
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})

	commonUser := &model.User{
		Username:    "regular_user",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
		AffCode:     "reg1",
	}
	require.NoError(t, db.Create(commonUser).Error)

	adminUser := &model.User{
		Username:    "compliance_admin",
		Role:        common.RoleAdminUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
		AffCode:     "adm1",
	}
	require.NoError(t, db.Create(adminUser).Error)

	userAPIKey := &model.Token{
		UserId:        commonUser.Id,
		Name:          "user-api-key",
		Key:           "user-api-key-secret-0123456789abcdef012345678901",
		Status:        common.TokenStatusEnabled,
		CreatedTime:   common.GetTimestamp(),
		AccessedTime:  common.GetTimestamp(),
		ExpiredTime:   -1,
		RecordContext: "inherit",
	}
	require.NoError(t, db.Create(userAPIKey).Error)

	ctxRecord := &model.ContextRecord{
		RequestId: "req-pat-scope-1",
		UserId:    commonUser.Id,
		Username:  commonUser.Username,
		TokenId:   userAPIKey.Id,
		TokenName: userAPIKey.Name,
		ModelName: "gpt-4o",
		CreatedAt: common.GetTimestamp(),
		Request:   `{"messages":[{"role":"user","content":"hi"}]}`,
		Response:  `{"ok":true}`,
		Status:    200,
	}
	require.NoError(t, db.Create(ctxRecord).Error)

	blacklistEntry := &model.ConversationBlacklist{
		Scope:                 model.ConversationBlacklistScopeUser,
		ScopeKey:              fmt.Sprintf("user:%d", commonUser.Id),
		UserId:                commonUser.Id,
		Username:              commonUser.Username,
		SessionId:             "sess-pat-scope-1",
		Source:                model.ConversationBlacklistSourceContextRecord,
		SourceContextRecordId: ctxRecord.Id,
		SourceRequestId:       ctxRecord.RequestId,
		Status:                model.ConversationBlacklistStatusActive,
		CreatedAt:             common.GetTimestamp(),
	}
	require.NoError(t, db.Create(blacklistEntry).Error)

	mintPAT := func(uid int, scopes ...string) string {
		suffix, genErr := common.GenerateRandomCharsKey(43)
		require.NoError(t, genErr)
		raw := model.AccessTokenPrefix + suffix
		pat := &model.UserAccessToken{
			Name:      "pat",
			TokenHash: model.AccessTokenFingerprint(raw),
			TokenHint: model.AccessTokenHint(raw),
		}
		require.NoError(t, pat.SetScopes(scopes))
		require.NoError(t, model.CreateUserAccessToken(uid, pat, service.AccessTokenMaxPerUser))
		return raw
	}

	userPAT := mintPAT(commonUser.Id, "usage:read", "api_key:read", "api_key:write")
	adminProfileOnlyPAT := mintPAT(adminUser.Id, "profile:read")
	adminReadOnlyPAT := mintPAT(adminUser.Id, "log:read", "user:read")
	adminWritePAT := mintPAT(adminUser.Id, "log:read", "log:write", "user:read", "user:write")

	engine := newAccessTokenScopeTestEngine(t)

	doPATReq := func(method, path, pat, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+pat)
		req.Header.Set("New-Api-User", strconv.Itoa(commonUser.Id))
		if pat == adminProfileOnlyPAT || pat == adminReadOnlyPAT || pat == adminWritePAT {
			req.Header.Set("New-Api-User", strconv.Itoa(adminUser.Id))
		}
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}

	// 1. Removed self-service raw context endpoints must not be accessible:
	//    GET /api/log/context/self/1 and DELETE /api/log/context/self/1 are 404,
	//    and GET/DELETE /api/log/context/self fall into admin-only /api/log/context/:id (403 for users, invalid id for admins).
	for _, spec := range [][2]string{
		{http.MethodGet, "/api/log/context/self/1"},
		{http.MethodDelete, "/api/log/context/self/1"},
	} {
		rec := doPATReq(spec[0], spec[1], userPAT, "")
		assert.Equal(t, http.StatusNotFound, rec.Code, "%s %s must not exist", spec[0], spec[1])
	}
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodGet, "/api/log/context/self", userPAT, "").Code)
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodDelete, "/api/log/context/self", userPAT, "").Code)
	adminSelfGetRec := doPATReq(http.MethodGet, "/api/log/context/self", adminReadOnlyPAT, "")
	assert.Contains(t, adminSelfGetRec.Body.String(), `"success":false`)
	adminSelfDeleteRec := doPATReq(http.MethodDelete, "/api/log/context/self", adminWritePAT, "")
	assert.Contains(t, adminSelfDeleteRec.Body.String(), `"success":false`)

	// 2. Regular user PATs (and sessions) are strictly forbidden (403) on all admin context, blacklist & token-policy routes.
	userSessionBundle, err := service.CreateLoginSession(commonUser.Id, "password", "127.0.0.1", "test-agent")
	require.NoError(t, err)
	for _, bearer := range []string{userPAT, userSessionBundle.AccessToken} {
		for _, spec := range [][3]string{
			{http.MethodGet, "/api/log/context", ""},
			{http.MethodGet, "/api/log/context/export", ""},
			{http.MethodGet, fmt.Sprintf("/api/log/context/%d", ctxRecord.Id), ""},
			{http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", ctxRecord.Id), `{"review_status":"approved"}`},
			{http.MethodDelete, "/api/log/context", ""},
			{http.MethodDelete, "/api/log/context/1", ""},
			{http.MethodGet, "/api/conversation-blacklist", ""},
			{http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d", blacklistEntry.Id), ""},
			{http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts", blacklistEntry.Id), ""},
			{http.MethodGet, fmt.Sprintf("/api/user/%d/tokens", commonUser.Id), ""},
			{http.MethodPut, fmt.Sprintf("/api/user/%d/tokens/%d/record_context", commonUser.Id, userAPIKey.Id), `{"record_context":"enabled"}`},
		} {
			req := httptest.NewRequest(spec[0], spec[1], strings.NewReader(spec[2]))
			req.Header.Set("Authorization", "Bearer "+bearer)
			req.Header.Set("New-Api-User", strconv.Itoa(commonUser.Id))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)
			assert.Equal(t, http.StatusForbidden, rec.Code, "common user must get 403 on %s %s", spec[0], spec[1])
		}
	}

	// 3. Admin PAT with read-only scopes can read context, blacklist contexts, detail, export & user tokens (200), but gets 403 on write routes or missing log:read scope.
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts", blacklistEntry.Id), adminProfileOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, "/api/conversation-blacklist", adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d", blacklistEntry.Id), adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, fmt.Sprintf("/api/conversation-blacklist/%d/contexts", blacklistEntry.Id), adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, "/api/log/context", adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, "/api/log/context/export", adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, fmt.Sprintf("/api/log/context/%d", ctxRecord.Id), adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodGet, fmt.Sprintf("/api/user/%d/tokens", commonUser.Id), adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", ctxRecord.Id), adminReadOnlyPAT, `{"review_status":"approved"}`).Code)
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodDelete, "/api/log/context/1", adminReadOnlyPAT, "").Code)
	assert.Equal(t, http.StatusForbidden, doPATReq(http.MethodPut, fmt.Sprintf("/api/user/%d/tokens/%d/record_context", commonUser.Id, userAPIKey.Id), adminReadOnlyPAT, `{"record_context":"enabled"}`).Code)

	// 4. Admin PAT with log:write and user:write succeeds on compliance write routes.
	rec := doPATReq(http.MethodPut, fmt.Sprintf("/api/user/%d/tokens/%d/record_context", commonUser.Id, userAPIKey.Id), adminWritePAT, `{"record_context":"enabled"}`)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), `"record_context":"enabled"`)
	reviewRec := doPATReq(http.MethodPatch, fmt.Sprintf("/api/log/context/%d/review", ctxRecord.Id), adminWritePAT, `{"review_status":"approved","review_note":"verified"}`)
	require.Equal(t, http.StatusOK, reviewRec.Code)
	assert.Contains(t, reviewRec.Body.String(), `"review_status":"approved"`)
	assert.Equal(t, http.StatusOK, doPATReq(http.MethodDelete, "/api/log/context/1", adminWritePAT, "").Code)
}
