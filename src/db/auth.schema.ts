import {
  pgTable,
  serial,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const roles = pgTable("roles", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 50 }).notNull().unique(), // admin, cashier, accountant, warehouse_keeper
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  isSystem: boolean("is_system").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const permissions = pgTable("permissions", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 80 }).notNull().unique(), // pos.sell, inventory.view, treasury.manage, closing.manage, ai.view, backup.manage, settings.manage, users.manage
  name: varchar("name", { length: 120 }).notNull(),
  module: varchar("module", { length: 50 }).notNull(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    id: serial("id").primaryKey(),
    roleId: integer("role_id")
      .references(() => roles.id, { onDelete: "cascade" })
      .notNull(),
    permissionId: integer("permission_id")
      .references(() => permissions.id, { onDelete: "cascade" })
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_role_permission").on(table.roleId, table.permissionId),
  ]
);

export const userAuditLogs = pgTable(
  "user_audit_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id"),
    username: varchar("username", { length: 60 }).notNull(),
    action: varchar("action", { length: 80 }).notNull(), // login_success, login_failed, session_locked, backup_restore, etc.
    details: text("details"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_user_audit_logs_created_at").on(table.createdAt),
  ]
);
