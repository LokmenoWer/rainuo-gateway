package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// GroupGrant gives an ordinary administrator access to a concrete group with
// their own credentials. It is read from the primary database on each request.
type GroupGrant struct {
	UserID    int    `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	GroupID   string `json:"group" gorm:"primaryKey;size:64;index"`
	GrantedBy int    `json:"granted_by"`
	CreatedAt int64  `json:"created_at"`
}

func UserGroupGrants(userID int) ([]string, error) {
	var groups []string
	err := DB.Model(&GroupGrant{}).Where("user_id = ?", userID).Pluck("group_id", &groups).Error
	return groups, err
}

func ClearUserGroupGrants(tx *gorm.DB, userID int) error {
	return tx.Where("user_id = ?", userID).Delete(&GroupGrant{}).Error
}

func SetGroupGrant(actorID, userID int, group string, grant bool) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockGroupBindings(tx); err != nil {
			return err
		}
		if grant {
			if err := ValidateNewGroupBindings(tx, []string{group}); err != nil {
				return err
			}
		}
		if err := RequireGroupOperator(tx, actorID, common.RoleRootUser); err != nil {
			return err
		}
		entry := GroupGrant{UserID: userID, GroupID: group, GrantedBy: actorID}
		if !grant {
			return tx.Delete(&entry).Error
		}
		var target User
		if err := lockForUpdate(tx).Select("id", "role", "status").First(&target, userID).Error; err != nil {
			return err
		}
		if target.Role != common.RoleAdminUser || target.Status != common.UserStatusEnabled {
			return common.NewMessage("Only enabled administrators can receive group access")
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry).Error
	})
}

// MigrateGroupManagement is additive. Existing identifiers and bindings remain
// in their original tables; no group or API key is rewritten during migration.
func MigrateGroupManagement(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&GroupProfile{}, &GroupGrant{}); err != nil {
		return err
	}
	return seedGroupBindingLock(tx)
}
