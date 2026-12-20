package console_setting

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDefaultRainuoConsoleAndLegalContent(t *testing.T) {
	require.NoError(t, ValidateConsoleSettings(DefaultRainuoAnnouncementsJSON, "Announcements"))
	require.NoError(t, ValidateConsoleSettings(DefaultRainuoFAQJSON, "FAQ"))

	announcements := GetAnnouncements()
	assert.Len(t, announcements, 5)
	for i, item := range announcements {
		id, ok := item["id"].(float64)
		assert.True(t, ok, "announcement #%d id must be numeric", i+1)
		assert.Greater(t, id, 0.0)
	}

	faqs := GetFAQ()
	assert.Len(t, faqs, 12)
	for i, item := range faqs {
		id, ok := item["id"].(float64)
		assert.True(t, ok, "faq #%d id must be numeric", i+1)
		assert.Greater(t, id, 0.0)
	}
	assert.Contains(t, faqs[10]["answer"], "/docs#referral-agent")
	assert.Contains(t, faqs[11]["answer"], "/docs#referral-enterprise")

	legal := system_setting.GetLegalSettings()
	assert.NotEmpty(t, legal.UserAgreement)
	assert.NotEmpty(t, legal.PrivacyPolicy)
	assert.Contains(t, legal.UserAgreement, "Rainuo")
	assert.Contains(t, legal.PrivacyPolicy, "Rainuo")
}
