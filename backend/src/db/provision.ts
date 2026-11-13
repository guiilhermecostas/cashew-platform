import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './client.js';

/** The two SQL files a human pastes into the Supabase SQL editor; the tools and the tests apply the very same files. */
export const APP_ROLE_FILE = fileURLToPath(new URL('../../../database/app-role.sql', import.meta.url));
export const SCHEMA_FILE = fileURLToPath(new URL('../../../database/schema.sql', import.meta.url));

const PLACEHOLDER = /(app_password\s+text\s*:=\s*)'CHANGE-ME-BEFORE-RUNNING'/;

/** database/app-role.sql with the password filled in (what a human does by editing the line marked CHANGE ME). */
export function appRoleSql(password: string): string {
  const sql = readFileSync(APP_ROLE_FILE, 'utf8');
  if (!PLACEHOLDER.test(sql)) throw new Error('database/app-role.sql: the password placeholder line was not found');
  return sql.replace(PLACEHOLDER, (_m, head: string) => `${head}'${password.replace(/'/g, "''")}'`);
}

export async function appRoleExists(admin: Db): Promise<boolean> {
  return !!(await admin.one("SELECT 1 FROM pg_roles WHERE rolname = 'cashew_app'"));
}
export async function ensureAppRole(admin: Db, password: string): Promise<void> {
  await admin.script(appRoleSql(password));
}

/** True when the public schema already holds tables (db:create refuses to touch such a database). */
export async function hasUserTables(admin: Db): Promise<boolean> {
  return !!(await admin.one("SELECT 1 FROM pg_tables WHERE schemaname = 'public' LIMIT 1"));
}

/** Applies database/schema.sql (the generated file) as the admin role. */
export async function applySchemaFile(admin: Db): Promise<void> {
  await admin.script(readFileSync(SCHEMA_FILE, 'utf8'));
}
