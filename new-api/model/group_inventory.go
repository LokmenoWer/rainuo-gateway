package model

import (
	"database/sql"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// RootGroupKeyImpact contains identifiers only. It never loads API key secrets.
type RootGroupKeyImpact struct {
	KeyID  int    `json:"key_id"`
	UserID int    `json:"user_id"`
	Group  string `json:"group"`
}

// InventoryRootGroupKeys reads the previous schema as well as the current
// schema, so operators can identify enabled keys before deploying the change.
func InventoryRootGroupKeys() ([]RootGroupKeyImpact, error) {
	db, _, err := chooseDB("SQL_DSN", false)
	if err != nil {
		return nil, err
	}
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	defer pool.Close()
	impact := []RootGroupKeyImpact{}
	err = db.Transaction(func(tx *gorm.DB) error {
		cfg, err := ReadGroupConfiguration(tx)
		if err != nil {
			return err
		}
		var roots []User
		if err := tx.Select("id", "group").Where("role = ? AND status = ?", common.RoleRootUser, common.UserStatusEnabled).Order("id").Find(&roots).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		for _, root := range roots {
			baseline := ResolveGroupRules(cfg.Public, cfg.Rules[root.Group], root.Group)
			var subscriptions []string
			if err := tx.Model(&UserSubscription{}).Where("user_id = ? AND status = ? AND end_time > ?", root.Id, "active", now).Pluck("upgrade_group", &subscriptions).Error; err != nil {
				return err
			}
			for _, group := range subscriptions {
				baseline[strings.TrimSpace(group)] = ""
			}
			var keys []Token
			column := tx.Statement.Quote("group")
			if err := tx.Select("id", "group").Where("user_id = ? AND status = ?", root.Id, common.TokenStatusEnabled).
				Where("(expired_time = -1 OR expired_time > ?) AND (unlimited_quota = ? OR remain_quota > 0)", now, true).
				Where(column+" NOT IN ?", []string{"", "auto"}).Order("id").Find(&keys).Error; err != nil {
				return err
			}
			for _, key := range keys {
				_, configured := cfg.Ratios[key.Group]
				_, previouslyAllowed := baseline[key.Group]
				if configured && !previouslyAllowed {
					impact = append(impact, RootGroupKeyImpact{KeyID: key.Id, UserID: root.Id, Group: key.Group})
				}
			}
		}
		return nil
	}, &sql.TxOptions{ReadOnly: true})
	return impact, err
}
