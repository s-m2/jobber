import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import yaml from 'js-yaml';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

// ============================================================================
// Environment Schema
// ============================================================================

const EnvSchema = z.object({
  // LLM Provider
  OPENROUTER_API_KEY: z.string().min(1, 'OPENROUTER_API_KEY is required'),
  OPENAI_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  FAST_MODEL: z.string().default('openrouter/auto'),
  SMART_MODEL: z.string().default('openrouter/auto'),

  // Database
  DATABASE_PATH: z.string().default('data/jobber.db'),

  // Browser / Search
  CAMOFOX_URL: z.string().url().default('http://localhost:9377'),
  SEARXNG_URL: z.string().url().default('http://localhost:8080'),

  // Email (Mail-in-a-Box IMAP)
  // Default mailbox (single workspace) and per-workspace overrides (e.g. IMAP_US_* / IMAP_EU_*).
  IMAP_HOST: z.string().optional(),
  IMAP_PORT: z.coerce.number().default(993),
  IMAP_USER: z.string().optional(),
  IMAP_PASSWORD: z.string().optional(),
  IMAP_US_HOST: z.string().optional(),
  IMAP_US_PORT: z.coerce.number().default(993),
  IMAP_US_USER: z.string().optional(),
  IMAP_US_PASSWORD: z.string().optional(),
  IMAP_EU_HOST: z.string().optional(),
  IMAP_EU_PORT: z.coerce.number().default(993),
  IMAP_EU_USER: z.string().optional(),
  IMAP_EU_PASSWORD: z.string().optional(),

  // Server
  SERVER_PORT: z.coerce.number().default(3456),
  SERVER_HOST: z.string().default('0.0.0.0'),
});

export type Env = z.infer<typeof EnvSchema>;

// ============================================================================
// Preferences Schema (profile/preferences.yaml)
// ============================================================================

const IdentitySchema = z.object({
  fullName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1),
  location: z.string().min(1),
  timezone: z.string().optional().default('Europe/Warsaw'),
  citizenship: z.array(z.string()).optional().default(['US', 'Poland']),
  workAuthorization: z.object({
    us: z.array(z.string()).optional().default(['1099', 'C2C', 'B2B', 'EOR']),
    eu: z.array(z.string()).optional().default(['B2B', 'UoP']),
  }).optional().default({ us: ['1099', 'C2C', 'B2B', 'EOR'], eu: ['B2B', 'UoP'] }),
});

const TrackConfigSchema = z.object({
  enabled: z.boolean().default(true),
  minScore: z.number().int().min(0).max(100).default(60),
  targetTitles: z.array(z.string()).default([]),
  contractTypes: z.array(z.string()).default([]),
  excludeKeywords: z.array(z.string()).default([]),
});

const SafetySchema = z.object({
  maxApplicationsPerDay: z.number().int().positive().default(10),
  companyCooldownDays: z.number().int().nonnegative().default(30),
  autoApplyMinScore: z.number().int().min(0).max(100).default(75),
  reviewMinScore: z.number().int().min(0).max(100).default(60),
  dryRun: z.boolean().default(true),
});

const LLMSchema = z.object({
  fastModel: z.string().default('openrouter/auto'),
  smartModel: z.string().default('openrouter/auto'),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.1),
});

const TailoringSchema = z.object({
  maxBulletsPerRole: z.number().int().positive().default(5),
  emphasizeSkills: z.array(z.string()).default([]),
  deemphasizeSkills: z.array(z.string()).default([]),
});

const QAMemoryItemSchema = z.object({
  question: z.string().min(1),
  answer: z.string().min(1),
});

const SourcesSchema = z.object({
  justjoin: z.boolean().default(true),
  nofluffjobs: z.boolean().default(true),
  greenhouse: z.boolean().default(true),
  lever: z.boolean().default(true),
  ashby: z.boolean().default(true),
  hn_hiring: z.boolean().default(true),
  remotive: z.boolean().default(true),
  weworkremotely: z.boolean().default(true),
  himalayas: z.boolean().default(true),
  dice: z.boolean().default(true),
  linkedin: z.boolean().default(false),
  indeed: z.boolean().default(false),
});

const BrowserSchema = z.object({
  headless: z.boolean().default(true),
  timeout: z.number().int().positive().default(30000),
  userAgent: z.string().default(
    'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0'
  ),
});

const WorkspaceMetaSchema = z.object({
  name: z.string().min(1),
  region: z.enum(['us', 'eu', 'global']).default('global'),
  w2Policy: z.enum(['permissive', 'strict', 'ignore']).default('permissive'),
});

const ImapOverrideSchema = z.object({
  hostEnv: z.string().default('IMAP_HOST'),
  portEnv: z.string().default('IMAP_PORT'),
  userEnv: z.string().default('IMAP_USER'),
  passwordEnv: z.string().default('IMAP_PASSWORD'),
});

const PreferencesSchema = z.object({
  workspace: WorkspaceMetaSchema.optional(),
  identity: IdentitySchema,
  tracks: z.object({
    us_remote: TrackConfigSchema,
    pl_eu_english: TrackConfigSchema,
  }),
  safety: SafetySchema,
  llm: LLMSchema,
  tailoring: TailoringSchema,
  qaMemory: z.array(QAMemoryItemSchema).default([]),
  sources: SourcesSchema,
  browser: BrowserSchema,
  imap: ImapOverrideSchema.optional(),
});

export type Preferences = z.infer<typeof PreferencesSchema>;

// ============================================================================
// Config Loader
// ============================================================================

let cachedEnv: Env | null = null;
let cachedPreferences: Preferences | null = null;
let cachedEnvPath: string | null = null;
let cachedPrefsPath: string | null = null;

function loadEnv(envPath?: string): Env {
  const path = envPath ?? resolve(__dirname, '../../.env');
  if (cachedEnv && cachedEnvPath === path) return cachedEnv;

  let envContent = '';
  try {
    envContent = readFileSync(path, 'utf-8');
  } catch {
    // .env file is optional
  }

  // Parse .env content
  const envVars: Record<string, string> = {};
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    envVars[key] = value;
  }

  // Merge with process.env (process.env takes precedence)
  const merged = { ...envVars, ...process.env };

  cachedEnv = EnvSchema.parse(merged);
  cachedEnvPath = path;
  return cachedEnv;
}

function loadPreferences(prefsPath?: string): Preferences {
  const path = prefsPath ?? resolve(__dirname, '../../profile/preferences.yaml');
  if (cachedPreferences && cachedPrefsPath === path) return cachedPreferences;

  let yamlContent: string;
  try {
    yamlContent = readFileSync(path, 'utf-8');
  } catch (error) {
    throw new Error(
      `Failed to read preferences file at ${path}. ` +
        `Copy profile/preferences.yaml.example to profile/preferences.yaml and customize it.`
    );
  }

  const parsed = yaml.load(yamlContent);
  cachedPreferences = PreferencesSchema.parse(parsed);
  cachedPrefsPath = path;
  return cachedPreferences;
}

export function getConfig(options?: string | { prefsPath?: string; envPath?: string }): { env: Env; preferences: Preferences } {
  const prefsPath = typeof options === 'string' ? options : options?.prefsPath;
  const envPath = typeof options === 'object' ? options?.envPath : undefined;
  return {
    env: loadEnv(envPath),
    preferences: loadPreferences(prefsPath),
  };
}

export function getEnv(envPath?: string): Env {
  return loadEnv(envPath);
}

export function getPreferences(prefsPath?: string): Preferences {
  return loadPreferences(prefsPath);
}

export function resetConfigCache(): void {
  cachedEnv = null;
  cachedPreferences = null;
  cachedEnvPath = null;
  cachedPrefsPath = null;
}

// ============================================================================
// Re-export Zod schemas for testing
// ============================================================================

export { EnvSchema, PreferencesSchema, IdentitySchema, TrackConfigSchema, SafetySchema, LLMSchema, TailoringSchema, QAMemoryItemSchema, SourcesSchema, BrowserSchema };
export type { ContractType } from '../discovery/types.js';