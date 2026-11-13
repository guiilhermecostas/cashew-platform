/**
 * Applies the pending migrations with the ADMIN role.
 *   npm run migrate              apply them to DATABASE_ADMIN_URL
 *   npm run migrate -- --print   print the pending SQL (paste it into the Supabase SQL editor) and change nothing
 * The server itself never migrates (its role has no DDL rights).
 */
import { migrate, pendingMigrations, MIGRATIONS_TABLE_SQL } from './migrate.js';
import { migrations } from './migrations/index.js';
import { adminDbFromEnv } from './admin.js';

const db = adminDbFromEnv();
try {
  if (process.argv.includes('--print')) {
    const pending = await pendingMigrations(db);
    if (!pending.length) console.log('-- Database is up to date.');
    else {
      console.log(`${MIGRATIONS_TABLE_SQL};\nBEGIN;`);
      for (const m of migrations.filter((x) => pending.includes(x.id)))
        console.log(
          `\n-- ${m.id}\n${m.sql.trim()}\nINSERT INTO schema_migrations (id, applied_at) VALUES ('${m.id}', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (id) DO NOTHING;`,
        );
      console.log('\nCOMMIT;');
    }
  } else {
    const applied = await migrate(db);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
  }
} finally {
  await db.close();
}
