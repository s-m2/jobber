import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../config.js';
import * as schema from './schema.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

let dbInstance: ReturnType<typeof drizzle> | null = null;
let sqliteInstance: Database.Database | null = null;

/**
 * Initialize the SQLite database connection with WAL mode and foreign keys enabled.
 * @param dbPath Optional custom database path (for testing)
 * @returns Drizzle database instance
 */
export function getDb(dbPath?: string): ReturnType<typeof drizzle> {
  if (dbInstance && !dbPath) return dbInstance;

  const env = getEnv();
  const path = dbPath ?? resolve(__dirname, '../../../', env.DATABASE_PATH);

  // Ensure directory exists
  const dir = resolve(path, '..');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(path);
  sqliteInstance = sqlite;

  // Enable WAL mode for better concurrency
  sqlite.pragma('journal_mode = WAL');
  // Enable foreign key constraints
  sqlite.pragma('foreign_keys = ON');
  // Optimize for performance
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('cache_size = -32768'); // 32MB cache

  dbInstance = drizzle(sqlite, { schema });
  return dbInstance;
}

/**
 * Get the raw SQLite instance for direct queries if needed.
 */
export function getSqlite(): Database.Database | null {
  return sqliteInstance;
}

/**
 * Close the database connection.
 */
export function closeDb(): void {
  if (sqliteInstance) {
    sqliteInstance.close();
    sqliteInstance = null;
    dbInstance = null;
  }
}

/**
 * Reset the database instance (for testing).
 */
export function resetDb(): void {
  closeDb();
}

// Re-export schema for convenience
export * from './schema.js';