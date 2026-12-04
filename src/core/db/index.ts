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

export interface DbHandle {
  db: ReturnType<typeof drizzle<typeof schema>>;
  sqlite: Database.Database;
  close: () => void;
}

/**
 * Open an isolated SQLite database connection (non-singleton).
 * Used by WorkspaceContext so multiple workspaces can be served concurrently.
 */
export function openDb(dbPath: string): DbHandle {
  const dir = resolve(dbPath, '..');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('cache_size = -32768');

  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => {
      sqlite.close();
    },
  };
}

/**
 * Initialize the SQLite database connection with WAL mode and foreign keys enabled.
 * @param dbPath Optional custom database path (for testing)
 * @returns Drizzle database instance
 */
export function getDb(dbPath?: string): ReturnType<typeof drizzle> {
  if (dbInstance && !dbPath) return dbInstance;

  const env = getEnv();
  const path = dbPath ?? resolve(__dirname, '../../../', env.DATABASE_PATH);

  if (sqliteInstance) {
    sqliteInstance.close();
  }

  const handle = openDb(path);
  sqliteInstance = handle.sqlite;
  dbInstance = handle.db;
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