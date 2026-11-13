import { m0001 } from './0001_init.js';

/** Append-only. Never edit a migration that has shipped — add a new one. */
export const migrations: { id: string; sql: string }[] = [{ id: '0001_init', sql: m0001 }];
