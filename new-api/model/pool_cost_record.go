package model

import (
	"github.com/QuantumNous/new-api/constant"

	"gorm.io/gorm/clause"
)

// PoolCostRecord stores the reconciled upstream Sub2API usage cost and account
// attribution for one New API consume log row on a Sub2API (Type=59) channel.
type PoolCostRecord struct {
	ID              int64   `json:"id" gorm:"primaryKey;autoIncrement"`
	LogID           int     `json:"log_id" gorm:"uniqueIndex:idx_pool_cost_records_log_id;not null"`
	RequestID       string  `json:"request_id" gorm:"type:varchar(128);index:idx_pool_cost_records_request_id;not null"`
	UpstreamUsageID int64   `json:"upstream_usage_id" gorm:"index"`
	InstanceKey     string  `json:"instance_key" gorm:"type:varchar(255);index"`
	ChannelID       int     `json:"channel_id" gorm:"index"`
	AccountID       int64   `json:"account_id" gorm:"index"`
	AccountName     string  `json:"account_name" gorm:"type:varchar(128);default:''"`
	GroupID         int64   `json:"group_id" gorm:"index"`
	Model           string  `json:"model" gorm:"type:varchar(128);index"`
	Cost            float64 `json:"cost"`
	ActualCost      float64 `json:"actual_cost"`
	InputTokens     int     `json:"input_tokens"`
	OutputTokens    int     `json:"output_tokens"`
	UsageCreatedAt  int64   `json:"usage_created_at" gorm:"index"`
	ReconciledAt    int64   `json:"reconciled_at" gorm:"index"`
}

func (PoolCostRecord) TableName() string {
	return "pool_cost_records"
}

const poolCostUpsertBatchSize = 200

// UpsertPoolCostRecords inserts or updates reconciled pool cost records keyed by log_id.
func UpsertPoolCostRecords(records []PoolCostRecord) error {
	if DB == nil || len(records) == 0 {
		return nil
	}
	updateCols := []string{
		"request_id",
		"upstream_usage_id",
		"instance_key",
		"channel_id",
		"account_id",
		"account_name",
		"group_id",
		"model",
		"cost",
		"actual_cost",
		"input_tokens",
		"output_tokens",
		"usage_created_at",
		"reconciled_at",
	}
	for start := 0; start < len(records); start += poolCostUpsertBatchSize {
		end := start + poolCostUpsertBatchSize
		if end > len(records) {
			end = len(records)
		}
		batch := records[start:end]
		if err := DB.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "log_id"}},
			DoUpdates: clause.AssignmentColumns(updateCols),
		}).Create(&batch).Error; err != nil {
			return err
		}
	}
	return nil
}

// GetPoolCostRecordsByLogIDs fetches persisted PoolCostRecord entries keyed by LogID.
func GetPoolCostRecordsByLogIDs(logIDs []int) (map[int]PoolCostRecord, error) {
	result := make(map[int]PoolCostRecord, len(logIDs))
	if DB == nil || len(logIDs) == 0 {
		return result, nil
	}
	const chunkSize = 500
	for start := 0; start < len(logIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(logIDs) {
			end = len(logIDs)
		}
		var rows []PoolCostRecord
		if err := DB.Where("log_id IN ?", logIDs[start:end]).Find(&rows).Error; err != nil {
			return nil, err
		}
		for _, row := range rows {
			result[row.LogID] = row
		}
	}
	return result, nil
}

// GetAllSub2APIChannels returns all Sub2API (Type=59) channels regardless of status
// so historical consume logs on disabled channels still participate in cost reconciliation.
func GetAllSub2APIChannels() ([]*Channel, error) {
	if DB == nil {
		return nil, nil
	}
	var channels []*Channel
	if err := DB.Where("type = ?", constant.ChannelTypeSub2API).Order("id asc").Find(&channels).Error; err != nil {
		return nil, err
	}
	return channels, nil
}

// GetConsumeLogsOnChannels returns gateway consume logs on the given channels within [startUnix, endUnix].
func GetConsumeLogsOnChannels(channelIDs []int, startUnix int64, endUnix int64) ([]Log, error) {
	logDB := LOG_DB
	if logDB == nil {
		logDB = DB
	}
	if logDB == nil || len(channelIDs) == 0 {
		return nil, nil
	}
	var logs []Log
	if err := logDB.Where(
		"type = ? AND channel_id IN ? AND created_at >= ? AND created_at <= ?",
		LogTypeConsume, channelIDs, startUnix, endUnix,
	).Order("id asc").Find(&logs).Error; err != nil {
		return nil, err
	}
	return logs, nil
}

// GetGatewayUpstreamRequestIDsInWindow returns the set of non-empty upstream_request_id
// values logged by the gateway within [startUnix, endUnix].
func GetGatewayUpstreamRequestIDsInWindow(startUnix int64, endUnix int64) (map[string]struct{}, error) {
	logDB := LOG_DB
	if logDB == nil {
		logDB = DB
	}
	out := make(map[string]struct{})
	if logDB == nil {
		return out, nil
	}
	var ids []string
	if err := logDB.Model(&Log{}).
		Where("type = ? AND upstream_request_id <> '' AND created_at >= ? AND created_at <= ?", LogTypeConsume, startUnix, endUnix).
		Pluck("upstream_request_id", &ids).Error; err != nil {
		return nil, err
	}
	for _, id := range ids {
		if id != "" {
			out[id] = struct{}{}
		}
	}
	return out, nil
}

// GetMinGatewayUpstreamRequestIDTimestamp returns the earliest created_at of a
// consume log that recorded an upstream_request_id.
func GetMinGatewayUpstreamRequestIDTimestamp() (int64, bool, error) {
	logDB := LOG_DB
	if logDB == nil {
		logDB = DB
	}
	if logDB == nil {
		return 0, false, nil
	}
	var minTs *int64
	if err := logDB.Model(&Log{}).
		Where("type = ? AND upstream_request_id <> ''", LogTypeConsume).
		Select("MIN(created_at)").
		Scan(&minTs).Error; err != nil {
		return 0, false, err
	}
	if minTs == nil || *minTs <= 0 {
		return 0, false, nil
	}
	return *minTs, true, nil
}

// HasSub2APIGatewayLogsWithoutRequestID reports whether any Sub2API channel has
// historical consume logs recorded before upstream_request_id tracking existed.
func HasSub2APIGatewayLogsWithoutRequestID(channelIDs []int) (bool, error) {
	logDB := LOG_DB
	if logDB == nil {
		logDB = DB
	}
	if logDB == nil || len(channelIDs) == 0 {
		return false, nil
	}
	var count int64
	if err := logDB.Model(&Log{}).
		Where("type = ? AND channel_id IN ? AND upstream_request_id = ''", LogTypeConsume, channelIDs).
		Limit(1).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}
