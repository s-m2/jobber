import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { getDb, closeDb } from './index.js';
import { getEnv } from '../config.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

async function main() {
  console.log('Running database migrations...');

  const env = getEnv();
  const migrationsFolder = resolve(__dirname, '../../../drizzle');

  const db = getDb();
  await migrate(db, { migrationsFolder });
  console.log('Migrations completed successfully!');

  closeDb();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  closeDb();
  process.exit(1);
});