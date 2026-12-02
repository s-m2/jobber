import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, resetConfigCache, getConfig, Config } from '../src/core/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const TEST_PREFS_PATH = path.join(PROJECT_ROOT, 'profile/preferences.yaml.example');

// Save original env
const originalEnv = { ...process.env };

describe('config', () => {
  beforeEach(() => {
    resetConfigCache();
    // Reset env to clean state
    process.env = { ...originalEnv };
    process.env.OPENROUTER_API_KEY = 'test-api-key-12345';
    process.env.OPENROUTER_FAST_MODEL = 'openai/gpt-4o-mini';
    process.env.OPENROUTER_SMART_MODEL = 'openai/gpt-4o';
    process.env.DATABASE_PATH = './data/test.db';
    process.env.LOG_LEVEL = 'info';
  });

  afterEach(() => {
    resetConfigCache();
    process.env = { ...originalEnv };
  });

  it('loads config successfully with valid env and preferences', () => {
    const config = loadConfig(TEST_PREFS_PATH);
    
    expect(config).toBeDefined();
    expect(config.env.OPENROUTER_API_KEY).toBe('test-api-key-12345');
    expect(config.env.OPENROUTER_FAST_MODEL).toBe('openai/gpt-4o-mini');
    expect(config.env.OPENROUTER_SMART_MODEL).toBe('openai/gpt-4o');
    expect(config.preferences.personal.full_name).toBe('John Doe');
    expect(config.preferences.personal.email).toBe('john.doe@example.com');
    expect(config.preferences.work_authorization.track).toBe('A');
    expect(config.preferences.job_preferences.roles).toContain('Senior Software Engineer');
  });

  it('throws when OPENROUTER_API_KEY is missing', () => {
    delete process.env.OPENROUTER_API_KEY;
    
    expect(() => loadConfig(TEST_PREFS_PATH)).toThrow('Environment validation failed');
    expect(() => loadConfig(TEST_PREFS_PATH)).toThrow('OPENROUTER_API_KEY: Required');
  });

  it('throws when preferences file does not exist', () => {
    expect(() => loadConfig('/nonexistent/path.yaml')).toThrow('Preferences file not found');
  });

  it('throws when preferences validation fails', () => {
    // Create a temp invalid preferences file
    const invalidPrefs = path.join(PROJECT_ROOT, 'profile/invalid-prefs.yaml');
    fs.writeFileSync(invalidPrefs, 'personal: {}\nwork_authorization: { track: "A" }\n');
    
    try {
      expect(() => loadConfig(invalidPrefs)).toThrow('Preferences validation failed');
    } finally {
      fs.unlinkSync(invalidPrefs);
    }
  });

  it('uses default values for optional env vars', () => {
    delete process.env.OPENROUTER_FAST_MODEL;
    delete process.env.OPENROUTER_SMART_MODEL;
    delete process.env.DATABASE_PATH;
    delete process.env.LOG_LEVEL;
    
    const config = loadConfig(TEST_PREFS_PATH);
    
    expect(config.env.OPENROUTER_FAST_MODEL).toBe('openai/gpt-4o-mini');
    expect(config.env.OPENROUTER_SMART_MODEL).toBe('openai/gpt-4o');
    expect(config.env.DATABASE_PATH).toBe('./data/jobber.db');
    expect(config.env.LOG_LEVEL).toBe('info');
  });

  it('caches config on subsequent calls', () => {
    const config1 = loadConfig(TEST_PREFS_PATH);
    const config2 = getConfig();
    
    expect(config1).toBe(config2); // Same object reference
  });

  it('resetConfigCache clears the cache and reloads on next getConfig', () => {
    const config1 = loadConfig(TEST_PREFS_PATH);
    resetConfigCache();
    
    // Should reload config automatically
    const config2 = getConfig();
    expect(config2).toBeDefined();
    expect(config2.env.OPENROUTER_API_KEY).toBe('test-api-key-12345');
    // Should be a new object (not the same reference)
    expect(config1).not.toBe(config2);
  });

  it('validates track A work authorization', () => {
    const config = loadConfig(TEST_PREFS_PATH);
    
    expect(config.preferences.work_authorization.track).toBe('A');
    expect(config.preferences.work_authorization.us).toBeDefined();
    expect(config.preferences.work_authorization.us?.preferred_engagement).toBe('C2C');
  });

  it('validates job preferences structure', () => {
    const config = loadConfig(TEST_PREFS_PATH);
    
    expect(config.preferences.job_preferences.roles).toBeInstanceOf(Array);
    expect(config.preferences.job_preferences.roles.length).toBeGreaterThan(0);
    expect(config.preferences.job_preferences.technologies).toBeInstanceOf(Array);
    expect(config.preferences.job_preferences.locations).toBeInstanceOf(Array);
    expect(config.preferences.job_preferences.salary_expectations.track_a_usd_per_year).toBe(180000);
    expect(config.preferences.job_preferences.employment_types).toContain('Full-time');
    expect(config.preferences.job_preferences.seniority).toBe('senior');
  });

  it('validates LLM preferences', () => {
    const config = loadConfig(TEST_PREFS_PATH);
    
    expect(config.preferences.llm.fast_model).toBe('openai/gpt-4o-mini');
    expect(config.preferences.llm.smart_model).toBe('openai/gpt-4o');
    expect(config.preferences.llm.temperature).toBe(0.2);
    expect(config.preferences.llm.max_tokens).toBe(4096);
  });
});