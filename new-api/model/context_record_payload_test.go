package model

import (
	"context"
	"fmt"
	"sort"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestContextRecordDeletionNotifiesPayloadObjectKeys(t *testing.T) {
	newContextRecordLogDB(t)

	var mu sync.Mutex
	var notified []string
	RegisterContextRecordObjectDeleteHook(func(_ context.Context, keys []string) {
		mu.Lock()
		notified = append(notified, keys...)
		mu.Unlock()
	})
	t.Cleanup(func() { RegisterContextRecordObjectDeleteHook(nil) })

	const recordCount = 1005
	records := make([]*ContextRecord, 0, recordCount)
	for index := range recordCount {
		records = append(records, &ContextRecord{
			RequestId:        fmt.Sprintf("payload-delete-%d", index),
			UserId:           1,
			CreatedAt:        int64(index + 1),
			PayloadStorage:   "s3",
			PayloadObjectKey: fmt.Sprintf("contexts/delete-%04d.ctx", index),
		})
	}
	require.NoError(t, CreateContextRecordsBatch(records))

	deleted, err := DeleteContextRecords(ContextRecordFilter{UserId: 1})
	require.NoError(t, err)
	assert.EqualValues(t, recordCount, deleted)

	mu.Lock()
	keys := append([]string(nil), notified...)
	mu.Unlock()
	sort.Strings(keys)
	expected := make([]string, 0, recordCount)
	for index := range recordCount {
		expected = append(expected, fmt.Sprintf("contexts/delete-%04d.ctx", index))
	}
	sort.Strings(expected)
	assert.Equal(t, expected, keys)

	remaining, total, err := GetContextRecords(ContextRecordFilter{}, 0, 10)
	require.NoError(t, err)
	assert.Empty(t, remaining)
	assert.Zero(t, total)
}

func TestContextRecordRetentionNotifiesExpiredPayloadKeys(t *testing.T) {
	newContextRecordLogDB(t)

	var notified []string
	RegisterContextRecordObjectDeleteHook(func(_ context.Context, keys []string) {
		notified = append(notified, keys...)
	})
	t.Cleanup(func() { RegisterContextRecordObjectDeleteHook(nil) })

	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId:        "expired-s3",
		CreatedAt:        10,
		PayloadStorage:   "s3",
		PayloadObjectKey: "contexts/expired.ctx",
	}))
	require.NoError(t, CreateContextRecord(&ContextRecord{
		RequestId:      "fresh-db",
		CreatedAt:      100,
		PayloadStorage: "db",
	}))

	deleted, err := DeleteOldLogBatch(context.Background(), 50, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 1, deleted)
	assert.Equal(t, []string{"contexts/expired.ctx"}, notified)

	record, err := GetContextRecordByRequestId("fresh-db", 0)
	require.NoError(t, err)
	require.NotNil(t, record)
	assert.Equal(t, "fresh-db", record.RequestId)
}

func TestContextRecordUsesObjectStorage(t *testing.T) {
	var nilRec *ContextRecord
	assert.False(t, nilRec.UsesObjectStorage())
	assert.False(t, nilRec.UsesExternalStorage())
	assert.False(t, (&ContextRecord{PayloadStorage: ""}).UsesObjectStorage())
	assert.False(t, (&ContextRecord{PayloadStorage: "db"}).UsesObjectStorage())
	assert.False(t, (&ContextRecord{PayloadStorage: "failed"}).UsesObjectStorage())
	assert.True(t, (&ContextRecord{PayloadStorage: "s3"}).UsesObjectStorage())
	assert.True(t, (&ContextRecord{PayloadStorage: " S3 "}).UsesObjectStorage())
	assert.True(t, (&ContextRecord{PayloadStorage: "local"}).UsesExternalStorage())
	assert.True(t, (&ContextRecord{PayloadStorage: " LOCAL "}).UsesObjectStorage())
}

func TestContextRecordPayloadDeleteHookAndPageOnly(t *testing.T) {
	newContextRecordLogDB(t)

	var mu sync.Mutex
	var gotRefs []ContextPayloadObjectRef
	RegisterContextRecordPayloadDeleteHook(func(_ context.Context, refs []ContextPayloadObjectRef) {
		mu.Lock()
		gotRefs = append(gotRefs, refs...)
		mu.Unlock()
	})
	t.Cleanup(func() { RegisterContextRecordPayloadDeleteHook(nil) })

	require.NoError(t, CreateContextRecordsBatch([]*ContextRecord{
		{RequestId: "r-db", UserId: 7, CreatedAt: 10, Request: "db-body", PayloadStorage: "db"},
		{RequestId: "r-local", UserId: 7, CreatedAt: 20, PayloadStorage: "local", PayloadObjectKey: "contexts/clean/local.ctx"},
		{RequestId: "r-s3", UserId: 7, CreatedAt: 30, PayloadStorage: "s3", PayloadObjectKey: "contexts/clean/s3.ctx"},
	}))

	page, err := GetContextRecordsPageOnly(ContextRecordFilter{UserId: 7, OmitBody: true}, 0, 2)
	require.NoError(t, err)
	require.Len(t, page, 2)
	assert.Equal(t, "r-s3", page[0].RequestId)
	assert.Equal(t, "r-local", page[1].RequestId)

	deleted, err := DeleteContextRecords(ContextRecordFilter{UserId: 7})
	require.NoError(t, err)
	assert.EqualValues(t, 3, deleted)

	mu.Lock()
	sort.Slice(gotRefs, func(i, j int) bool { return gotRefs[i].Storage < gotRefs[j].Storage })
	require.Len(t, gotRefs, 2)
	assert.Equal(t, ContextPayloadObjectRef{Storage: "local", Key: "contexts/clean/local.ctx"}, gotRefs[0])
	assert.Equal(t, ContextPayloadObjectRef{Storage: "s3", Key: "contexts/clean/s3.ctx"}, gotRefs[1])
	mu.Unlock()
}
