import { m0001 } from './0001_init.js';
import { m0002 } from './0002_admin_console.js';

/** Append-only. Never edit a migration that has shipped — add a new one. */
export const migrations: { id: string; sql: string }[] = [
  { id: '0001_init', sql: m0001 },
  { id: '0002_admin_console', sql: m0002 },
];
