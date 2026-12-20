package controller

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

type contextStorageTestRequest struct {
	StorageMode       *string `json:"storage_mode"`
	LocalDir          *string `json:"local_dir"`
	S3Endpoint        *string `json:"s3_endpoint"`
	S3Region          *string `json:"s3_region"`
	S3Bucket          *string `json:"s3_bucket"`
	S3KeyPrefix       *string `json:"s3_key_prefix"`
	S3AccessKeyID     *string `json:"s3_access_key_id"`
	S3SecretAccessKey *string `json:"s3_secret_access_key"`
	S3ForcePathStyle  *bool   `json:"s3_force_path_style"`
	S3Compression     *string `json:"s3_compression"`
	S3InlineMaxBytes  *int    `json:"s3_inline_max_bytes"`
	S3FallbackToDB    *bool   `json:"s3_fallback_to_db"`
	S3CompactStorage  *bool   `json:"s3_compact_storage"`
}

func validateContextStorageTestDraft(setting operation_setting.ContextSetting) error {
	values := map[string]string{
		operation_setting.ContextStorageModeOptionKey:       setting.StorageMode,
		operation_setting.ContextLocalDirOptionKey:          setting.LocalDir,
		operation_setting.ContextS3EndpointOptionKey:        setting.S3Endpoint,
		operation_setting.ContextS3RegionOptionKey:          setting.S3Region,
		operation_setting.ContextS3BucketOptionKey:          setting.S3Bucket,
		operation_setting.ContextS3KeyPrefixOptionKey:       setting.S3KeyPrefix,
		operation_setting.ContextS3AccessKeyIDOptionKey:     setting.S3AccessKeyId,
		operation_setting.ContextS3SecretAccessKeyOptionKey: setting.S3SecretAccessKey,
		operation_setting.ContextS3ForcePathStyleOptionKey:  strconv.FormatBool(setting.S3ForcePathStyle),
		operation_setting.ContextS3CompressionOptionKey:     setting.S3Compression,
		operation_setting.ContextS3InlineMaxBytesOptionKey:  strconv.Itoa(setting.S3InlineMaxBytes),
		operation_setting.ContextS3FallbackToDBOptionKey:    strconv.FormatBool(setting.S3FallbackToDb),
		operation_setting.ContextS3CompactStorageOptionKey:  strconv.FormatBool(setting.S3CompactStorage),
	}
	for key, value := range values {
		if err := operation_setting.ValidateContextSetting(key, value); err != nil {
			return err
		}
	}
	return nil
}

func applyContextStorageTestDraft(setting *operation_setting.ContextSetting, request contextStorageTestRequest) {
	if setting == nil {
		return
	}
	if request.StorageMode != nil {
		setting.StorageMode = strings.TrimSpace(*request.StorageMode)
	}
	if request.LocalDir != nil {
		setting.LocalDir = strings.TrimSpace(*request.LocalDir)
	}
	if request.S3Endpoint != nil {
		setting.S3Endpoint = strings.TrimSpace(*request.S3Endpoint)
	}
	if request.S3Region != nil {
		setting.S3Region = strings.TrimSpace(*request.S3Region)
	}
	if request.S3Bucket != nil {
		setting.S3Bucket = strings.TrimSpace(*request.S3Bucket)
	}
	if request.S3KeyPrefix != nil {
		setting.S3KeyPrefix = strings.TrimSpace(*request.S3KeyPrefix)
	}
	if request.S3AccessKeyID != nil {
		setting.S3AccessKeyId = strings.TrimSpace(*request.S3AccessKeyID)
	}
	if request.S3SecretAccessKey != nil && strings.TrimSpace(*request.S3SecretAccessKey) != "" {
		setting.S3SecretAccessKey = *request.S3SecretAccessKey
	}
	if request.S3ForcePathStyle != nil {
		setting.S3ForcePathStyle = *request.S3ForcePathStyle
	}
	if request.S3Compression != nil {
		setting.S3Compression = strings.TrimSpace(*request.S3Compression)
	}
	if request.S3InlineMaxBytes != nil {
		setting.S3InlineMaxBytes = *request.S3InlineMaxBytes
	}
	if request.S3FallbackToDB != nil {
		setting.S3FallbackToDb = *request.S3FallbackToDB
	}
	if request.S3CompactStorage != nil {
		setting.S3CompactStorage = *request.S3CompactStorage
	}
}

// TestContextStorage checks a draft S3-compatible or local payload storage
// configuration with a temporary Put/Get/Delete cycle. It never persists the draft.
func TestContextStorage(c *gin.Context) {
	var request contextStorageTestRequest
	if c.Request != nil && c.Request.Body != nil {
		if err := common.DecodeJson(c.Request.Body, &request); err != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	setting := operation_setting.SnapshotContextSetting()
	applyContextStorageTestDraft(&setting, request)
	if err := validateContextStorageTestDraft(setting); err != nil {
		common.ApiError(c, err)
		return
	}
	storageMode := setting.EffectiveStorageMode()
	if storageMode != "s3" && storageMode != "local" {
		common.ApiErrorT(c, "Context storage mode must be s3 or local to test the payload store")
		return
	}
	ctx := context.Background()
	if c.Request != nil {
		ctx = c.Request.Context()
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	started := time.Now()
	if err := service.TestContextPayloadStorage(ctx, setting); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"success":     true,
		"duration_ms": time.Since(started).Milliseconds(),
	})
}
