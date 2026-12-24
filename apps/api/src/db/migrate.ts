import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { closeDb, db } from './index.js';

async function runMigrations() {
  const migrationsFolder = resolve(import.meta.dirname, '../../drizzle');
  console.log(`[DB] Applying Drizzle migrations from ${migrationsFolder}...`);
  await migrate(db, { migrationsFolder });
  console.log('[DB] Migrations applied successfully.');
}

runMigrations()
  .catch((err) => {
    console.error('[DB] Migration failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
