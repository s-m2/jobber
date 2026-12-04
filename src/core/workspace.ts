import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { getEnv, PreferencesSchema, type Env, type Preferences } from './config.js';
import { openDb, type DbHandle } from './db/index.js';
import { createLLMClient, type LLMClient } from './llm.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const DEFAULT_ROOT = resolve(__dirname, '../..');

export interface WorkspacePaths {
  id: string;
  workspaceDir: string;
  cvPath: string;
  prefsPath: string;
  dataDir: string;
  dbPath: string;
  artifactsDir: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  region: 'us' | 'eu' | 'global';
  isExample: boolean;
  paths: WorkspacePaths;
}

export interface WorkspaceContext {
  readonly id: string;
  readonly name: string;
  readonly region: 'us' | 'eu' | 'global';
  readonly paths: WorkspacePaths;
  readonly env: Env;
  readonly preferences: Preferences;
  readonly db: DbHandle['db'];
  readonly sqlite: DbHandle['sqlite'];
  readonly llm: LLMClient;
  close(): void;
}

/**
 * Resolve all filesystem paths for a given workspace ID.
 */
export function resolveWorkspacePaths(workspaceId: string, rootDir = DEFAULT_ROOT): WorkspacePaths {
  if (!/^[a-zA-Z0-9_-]+$/.test(workspaceId)) {
    throw new Error(`Invalid workspace ID "${workspaceId}". Use only letters, numbers, hyphens, and underscores.`);
  }
  const workspaceDir = resolve(rootDir, 'workspaces', workspaceId);
  const dataDir = resolve(rootDir, 'data', workspaceId);
  return {
    id: workspaceId,
    workspaceDir,
    cvPath: resolve(workspaceDir, 'CV.md'),
    prefsPath: resolve(workspaceDir, 'preferences.yaml'),
    dataDir,
    dbPath: resolve(dataDir, 'jobber.db'),
    artifactsDir: resolve(dataDir, 'artifacts'),
  };
}

/**
 * Discover all valid workspaces under workspaces/.
 * Excludes example-* workspaces by default unless includeExamples is true.
 */
export function discoverWorkspaces(options?: {
  rootDir?: string;
  includeExamples?: boolean;
}): WorkspaceInfo[] {
  const rootDir = options?.rootDir ?? DEFAULT_ROOT;
  const includeExamples = options?.includeExamples ?? false;
  const workspacesDir = resolve(rootDir, 'workspaces');

  if (!existsSync(workspacesDir)) {
    return [];
  }

  const entries = readdirSync(workspacesDir, { withFileTypes: true });
  const results: WorkspaceInfo[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    const isExample = id.startsWith('example-');
    if (isExample && !includeExamples) continue;

    const paths = resolveWorkspacePaths(id, rootDir);
    if (!existsSync(paths.prefsPath) || !existsSync(paths.cvPath)) continue;

    const raw = yaml.load(readFileSync(paths.prefsPath, 'utf-8'));
    const prefs = PreferencesSchema.parse(raw);

    results.push({
      id,
      name: prefs.workspace?.name ?? id,
      region: prefs.workspace?.region ?? 'global',
      isExample,
      paths,
    });
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Create an isolated, non-singleton runtime context for a single workspace.
 */
export function createWorkspaceContext(
  workspaceId: string,
  options?: { rootDir?: string; envPath?: string; dbPathOverride?: string }
): WorkspaceContext {
  const paths = resolveWorkspacePaths(workspaceId, options?.rootDir);

  if (!existsSync(paths.prefsPath)) {
    throw new Error(
      `Workspace "${workspaceId}" not found at ${paths.prefsPath}. ` +
        `Copy workspaces/example-us/ or workspaces/example-eu/ to workspaces/${workspaceId}/.`
    );
  }

  const env = getEnv(options?.envPath);
  const rawYaml = yaml.load(readFileSync(paths.prefsPath, 'utf-8'));
  const preferences = PreferencesSchema.parse(rawYaml);
  const dbHandle = openDb(options?.dbPathOverride ?? paths.dbPath);
  const llm = createLLMClient({
    fastModel: preferences.llm.fastModel,
    smartModel: preferences.llm.smartModel,
  });

  return {
    id: workspaceId,
    name: preferences.workspace?.name ?? workspaceId,
    region: preferences.workspace?.region ?? 'global',
    paths,
    env,
    preferences,
    db: dbHandle.db,
    sqlite: dbHandle.sqlite,
    llm,
    close: () => dbHandle.close(),
  };
}

/**
 * Manages multiple isolated WorkspaceContexts concurrently (for the unified Web UI Dashboard).
 */
export class WorkspaceManager {
  private contexts = new Map<string, WorkspaceContext>();
  private readonly rootDir: string;
  private readonly includeExamples: boolean;

  constructor(options?: { rootDir?: string; includeExamples?: boolean }) {
    this.rootDir = options?.rootDir ?? DEFAULT_ROOT;
    this.includeExamples = options?.includeExamples ?? false;
  }

  list(): WorkspaceInfo[] {
    return discoverWorkspaces({
      rootDir: this.rootDir,
      includeExamples: this.includeExamples,
    });
  }

  get(workspaceId: string): WorkspaceContext {
    let ctx = this.contexts.get(workspaceId);
    if (!ctx) {
      ctx = createWorkspaceContext(workspaceId, { rootDir: this.rootDir });
      this.contexts.set(workspaceId, ctx);
    }
    return ctx;
  }

  closeAll(): void {
    for (const ctx of this.contexts.values()) {
      ctx.close();
    }
    this.contexts.clear();
  }
}
