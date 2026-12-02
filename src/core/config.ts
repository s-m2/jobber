import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import YAML from 'yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../../');

// Environment schema
const EnvSchema = z.object({
  OPENROUTER_API_KEY: z.string().min(1, 'OPENROUTER_API_KEY is required'),
  OPENROUTER_FAST_MODEL: z.string().default('openai/gpt-4o-mini'),
  OPENROUTER_SMART_MODEL: z.string().default('openai/gpt-4o'),
  DATABASE_PATH: z.string().default('./data/jobber.db'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

// Profile preferences schema
const PersonalSchema = z.object({
  full_name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1),
  location: z.string().min(1),
  linkedin: z.string().url().optional(),
  github: z.string().url().optional(),
  portfolio: z.string().url().optional(),
});

const WorkAuthUSSchema = z.object({
  citizenship: z.string().min(1),
  visa_status: z.string().min(1),
  preferred_engagement: z.enum(['C2C', '1099', 'B2B', 'EOR']),
});

const WorkAuthEUSchema = z.object({
  citizenship: z.string().min(1),
  visa_status: z.string().min(1),
  company_type: z.string().default('JDG'),
  vat_id: z.string().optional(),
});

const WorkAuthorizationSchema = z.object({
  track: z.enum(['A', 'B']),
  us: WorkAuthUSSchema.optional(),
  eu: WorkAuthEUSchema.optional(),
});

const JobPreferencesSchema = z.object({
  roles: z.array(z.string()).min(1),
  technologies: z.array(z.string()).min(1),
  locations: z.array(z.string()).min(1),
  salary_expectations: z.object({
    track_a_usd_per_year: z.number().positive().optional(),
    track_b_eur_per_month: z.number().positive().optional(),
  }),
  employment_types: z.array(z.enum(['Full-time', 'Contract', 'Part-time', 'Internship'])).min(1),
  seniority: z.enum(['junior', 'mid', 'senior', 'lead', 'principal']),
});

const ApplicationSchema = z.object({
  cover_letter_template: z.string().default('default'),
  auto_apply: z.boolean().default(false),
  max_applications_per_day: z.number().int().positive().default(10),
  preferred_job_boards: z.array(z.string()).default([]),
});

const LLMSchema = z.object({
  fast_model: z.string().default('openai/gpt-4o-mini'),
  smart_model: z.string().default('openai/gpt-4o'),
  temperature: z.number().min(0).max(2).default(0.2),
  max_tokens: z.number().int().positive().default(4096),
});

const PreferencesSchema = z.object({
  personal: PersonalSchema,
  work_authorization: WorkAuthorizationSchema,
  job_preferences: JobPreferencesSchema,
  application: ApplicationSchema,
  llm: LLMSchema,
});

// Config types
export type EnvConfig = z.infer<typeof EnvSchema>;
export type PreferencesConfig = z.infer<typeof PreferencesSchema>;

export interface Config {
  env: EnvConfig;
  preferences: PreferencesConfig;
}

let cachedConfig: Config | null = null;

export function loadConfig(preferencesPath?: string): Config {
  if (cachedConfig) return cachedConfig;

  // Load and validate environment
  const envResult = EnvSchema.safeParse(process.env);
  if (!envResult.success) {
    const issues = envResult.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Environment validation failed:\n${issues}`);
  }

  // Load and validate preferences
  const prefsPath = preferencesPath || path.join(PROJECT_ROOT, 'profile/preferences.yaml');
  if (!fs.existsSync(prefsPath)) {
    throw new Error(`Preferences file not found: ${prefsPath}. Copy profile/preferences.yaml.example to profile/preferences.yaml`);
  }

  const prefsContent = fs.readFileSync(prefsPath, 'utf-8');
  const prefsParsed = YAML.parse(prefsContent);
  const prefsResult = PreferencesSchema.safeParse(prefsParsed);
  if (!prefsResult.success) {
    const issues = prefsResult.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Preferences validation failed:\n${issues}`);
  }

  cachedConfig = {
    env: envResult.data,
    preferences: prefsResult.data,
  };

  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}

export function getConfig(): Config {
  if (!cachedConfig) {
    return loadConfig();
  }
  return cachedConfig;
}