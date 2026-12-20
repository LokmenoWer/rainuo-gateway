package sub2api

import (
	"regexp"
	"strings"
)

const ChannelName = "sub2api"

// ClientRequestIDHeader is the response header carrying the request ID that
// Sub2API writes to its usage log (as "client:<id>").
const ClientRequestIDHeader = "X-Client-Request-ID"

// StickySessionHeaderPattern matches the client session headers read by
// Sub2API's sticky account scheduler.
const StickySessionHeaderPattern = `(?i)^(session[-_]id|conversation_id|x-session-affinity|x-session-id|x-opencode-session|x-conversation-id|x-grok-conv-id)$`

var stickySessionHeaderRegex = regexp.MustCompile(StickySessionHeaderPattern)

// IsStickySessionHeader reports whether headerName is one of the client
// session affinity headers read by Sub2API.
func IsStickySessionHeader(headerName string) bool {
	headerName = strings.TrimSpace(headerName)
	if headerName == "" {
		return false
	}
	return stickySessionHeaderRegex.MatchString(headerName)
}

// ModelList is empty because models are fetched dynamically from upstream /v1/models.
var ModelList = []string{}
