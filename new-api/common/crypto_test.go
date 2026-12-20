package common

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEncryptAndDecryptSecret(t *testing.T) {
	prevCrypto := CryptoSecret
	prevSession := SessionSecret
	CryptoSecret = "unit-test-crypto-secret"
	SessionSecret = "unit-test-session-secret"
	t.Cleanup(func() {
		CryptoSecret = prevCrypto
		SessionSecret = prevSession
	})

	t.Run("empty input returns empty string", func(t *testing.T) {
		enc, err := EncryptSecret("")
		require.NoError(t, err)
		assert.Equal(t, "", enc)

		dec, err := DecryptSecret("")
		require.NoError(t, err)
		assert.Equal(t, "", dec)

		decSpace, err := DecryptSecret("   ")
		require.NoError(t, err)
		assert.Equal(t, "", decSpace)
	})

	t.Run("encrypts with random nonce and round-trips", func(t *testing.T) {
		plain := "s2a-admin-key-12345"
		enc1, err := EncryptSecret(plain)
		require.NoError(t, err)
		enc2, err := EncryptSecret(plain)
		require.NoError(t, err)

		assert.True(t, strings.HasPrefix(enc1, encryptedSecretPrefix))
		assert.NotEqual(t, enc1, enc2)
		assert.NotContains(t, enc1, plain)

		dec1, err := DecryptSecret(enc1)
		require.NoError(t, err)
		assert.Equal(t, plain, dec1)

		dec2, err := DecryptSecret(enc2)
		require.NoError(t, err)
		assert.Equal(t, plain, dec2)
	})

	t.Run("unconditionally encrypts plaintext starting with enc:v1: prefix", func(t *testing.T) {
		for _, plain := range []string{
			encryptedSecretPrefix,
			encryptedSecretPrefix + "forged-unencrypted-payload",
			"enc:v1:literal-api-key",
		} {
			enc, err := EncryptSecret(plain)
			require.NoError(t, err)
			assert.NotEqual(t, plain, enc)
			assert.True(t, strings.HasPrefix(enc, encryptedSecretPrefix))

			dec, err := DecryptSecret(enc)
			require.NoError(t, err)
			assert.Equal(t, plain, dec)
		}

		firstLayer, err := EncryptSecret("nested-secret")
		require.NoError(t, err)
		secondLayer, err := EncryptSecret(firstLayer)
		require.NoError(t, err)
		assert.NotEqual(t, firstLayer, secondLayer)

		unwrappedOnce, err := DecryptSecret(secondLayer)
		require.NoError(t, err)
		assert.Equal(t, firstLayer, unwrappedOnce)
	})

	t.Run("rejects invalid or tampered ciphertexts", func(t *testing.T) {
		enc, err := EncryptSecret("sensitive-secret")
		require.NoError(t, err)

		_, err = DecryptSecret("not-prefixed")
		require.Error(t, err)

		_, err = DecryptSecret(encryptedSecretPrefix + "%%%invalid-base64%%%")
		require.Error(t, err)

		_, err = DecryptSecret(encryptedSecretPrefix + "YQ")
		require.Error(t, err)

		// Wrong key fails authentication.
		CryptoSecret = "different-crypto-secret"
		_, err = DecryptSecret(enc)
		require.Error(t, err)
	})
}
