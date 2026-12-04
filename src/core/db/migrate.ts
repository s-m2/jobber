import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { getDb, closeDb, openDb } from './index.js';
import { discoverWorkspaces, resolveWorkspacePaths } from '../workspace.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

async function main() {
  const migrationsFolder = resolve(__dirname, '../../../drizzle');
  const args = process.argv.slice(2);
  const wsFlagIdx = args.indexOf('--workspace');
  const workspaceId = wsFlagIdx !== -1 ? args[wsFlagIdx + 1] : undefined;

  if (workspaceId) {
    const paths = resolveWorkspacePaths(workspaceId);
    console.log(`Running migrations for workspace "${workspaceId}" (${paths.dbPath})...`);
    const handle = openDb(paths.dbPath);
    try {
      await migrate(handle.db, { migrationsFolder });
      console.log(`Migrations completed for workspace "${workspaceId}".`);
    } finally {
      handle.close();
    }
    return;
  }

  const workspaces = discoverWorkspaces();
  if (workspaces.length > 0) {
    for (const ws of workspaces) {
      console.log(`Running migrations for workspace "${ws.id}" (${ws.paths.dbPath})...`);
      const handle = openDb(ws.paths.dbPath);
      try {
        await migrate(handle.db, { migrationsFolder });
      } finally {
        handle.close();
      }
    }
    console.log(`Migrations completed for ${workspaces.length} workspace(s).`);
    return;
  }

  console.log('No workspaces found in workspaces/. Running migrations for default database...');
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
