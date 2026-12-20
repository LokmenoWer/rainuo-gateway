package service

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

type localContextPayloadStore struct {
	rootDir   string
	keyPrefix string
}

func newLocalContextPayloadStore(rootDir string, keyPrefix string) (*localContextPayloadStore, error) {
	trimmed := strings.TrimSpace(rootDir)
	if trimmed == "" {
		return nil, fmt.Errorf("context local storage directory is required")
	}
	if len(trimmed) > 512 {
		return nil, fmt.Errorf("context local storage directory is too long")
	}
	if strings.ContainsRune(trimmed, 0) {
		return nil, fmt.Errorf("context local storage directory contains NUL byte")
	}
	for part := range strings.FieldsFuncSeq(trimmed, func(r rune) bool { return r == '/' || r == '\\' }) {
		if part == ".." {
			return nil, fmt.Errorf("context local storage directory must not contain ..")
		}
	}
	absRoot, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return nil, err
	}
	return &localContextPayloadStore{
		rootDir:   absRoot,
		keyPrefix: strings.Trim(strings.TrimSpace(keyPrefix), "/"),
	}, nil
}

func (store *localContextPayloadStore) resolveKeyPath(key string) (string, error) {
	if store == nil || store.rootDir == "" {
		return "", fmt.Errorf("local context payload store is not initialized")
	}
	if strings.TrimSpace(key) == "" {
		return "", fmt.Errorf("context payload key is empty")
	}
	if strings.ContainsRune(key, 0) || strings.ContainsRune(key, '\\') {
		return "", fmt.Errorf("invalid local context payload key %q", key)
	}
	if strings.HasPrefix(key, "/") || filepath.IsAbs(key) {
		return "", fmt.Errorf("local context payload key must be relative: %q", key)
	}
	for part := range strings.SplitSeq(key, "/") {
		if part == ".." {
			return "", fmt.Errorf("local context payload key must not contain ..: %q", key)
		}
	}
	cleaned := path.Clean(key)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("invalid local context payload key %q", key)
	}
	fullPath := filepath.Join(store.rootDir, filepath.FromSlash(cleaned))
	rel, err := filepath.Rel(store.rootDir, fullPath)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("local context payload key escapes root directory: %q", key)
	}
	return fullPath, nil
}

func (store *localContextPayloadStore) Exists(key string) bool {
	targetPath, err := store.resolveKeyPath(key)
	if err != nil {
		return false
	}
	info, err := os.Stat(targetPath)
	return err == nil && !info.IsDir()
}

func (store *localContextPayloadStore) Put(ctx context.Context, key string, data []byte, _ string) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	targetPath, err := store.resolveKeyPath(key)
	if err != nil {
		return err
	}
	dir := filepath.Dir(targetPath)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".ctx-tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpName)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, targetPath); err != nil {
		return err
	}
	cleanupTmp = false
	return nil
}

func (store *localContextPayloadStore) Get(ctx context.Context, key string) ([]byte, error) {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
	}
	targetPath, err := store.resolveKeyPath(key)
	if err != nil {
		return nil, err
	}
	return os.ReadFile(targetPath)
}

func (store *localContextPayloadStore) DeleteBatch(ctx context.Context, keys []string) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	for _, key := range keys {
		if strings.TrimSpace(key) == "" {
			continue
		}
		targetPath, err := store.resolveKeyPath(key)
		if err != nil {
			return err
		}
		if err := os.Remove(targetPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		prefix := store.rootDir + string(filepath.Separator)
		for parent := filepath.Dir(targetPath); parent != store.rootDir && strings.HasPrefix(parent, prefix); parent = filepath.Dir(parent) {
			if err := os.Remove(parent); err != nil {
				break
			}
		}
	}
	return nil
}

func (store *localContextPayloadStore) Ping(ctx context.Context) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(store.rootDir, 0o750); err != nil {
		return err
	}
	var token [8]byte
	if _, err := rand.Read(token[:]); err != nil {
		return err
	}
	key := buildContextPingObjectKey(store.keyPrefix, hex.EncodeToString(token[:]))
	payload := []byte("rainuo-context-ping")
	if err := store.Put(ctx, key, payload, "application/octet-stream"); err != nil {
		return err
	}
	defer func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = store.DeleteBatch(cleanupCtx, []string{key})
	}()
	read, err := store.Get(ctx, key)
	if err != nil {
		return err
	}
	if !bytes.Equal(payload, read) {
		return fmt.Errorf("local context storage ping returned different bytes")
	}
	return nil
}
