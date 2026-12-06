import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, getEnv, getPreferences, resetConfigCache, EnvSchema, PreferencesSchema } from '../src/core/config.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '..');
const TEST_ENV_PATH = resolve(PROJECT_ROOT, '.env.test');
const TEST_PREFS_PATH = resolve(PROJECT_ROOT, 'profile/preferences.test.yaml');

describe('Config Module', () => {
  beforeEach(() => {
    resetConfigCache();
    vi.resetModules();
    // Clean up test files
    if (existsSync(TEST_ENV_PATH)) {
      // Don't delete, just ensure we can overwrite
    }
    if (existsSync(TEST_PREFS_PATH)) {
      // Don't delete
    }
  });

  describe('EnvSchema', () => {
    it('should validate required OPENROUTER_API_KEY', () => {
      const result = EnvSchema.safeParse({
        OPENROUTER_API_KEY: 'test-key',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.OPENROUTER_API_KEY).toBe('test-key');
      }
    });

    it('should reject missing OPENROUTER_API_KEY', () => {
      const result = EnvSchema.safeParse({});
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.errors.some(e => e.path.includes('OPENROUTER_API_KEY'))).toBe(true);
      }
    });

    it('should apply defaults for optional fields', () => {
      const result = EnvSchema.safeParse({
        OPENROUTER_API_KEY: 'test-key',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.OPENAI_BASE_URL).toBe('https://openrouter.ai/api/v1');
        expect(result.data.FAST_MODEL).toBe('openrouter/auto');
        expect(result.data.SMART_MODEL).toBe('openrouter/auto');
        expect(result.data.DATABASE_PATH).toBe('data/jobber.db');
        expect(result.data.CAMOFOX_URL).toBe('http://localhost:9377');
        expect(result.data.SEARXNG_URL).toBe('http://localhost:8080');
        expect(result.data.SERVER_PORT).toBe(3456);
      }
    });

    it('should allow overriding defaults', () => {
      const result = EnvSchema.safeParse({
        OPENROUTER_API_KEY: 'test-key',
        FAST_MODEL: 'gpt-4o-mini',
        SMART_MODEL: 'gpt-4o',
        SERVER_PORT: '8080',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.FAST_MODEL).toBe('gpt-4o-mini');
        expect(result.data.SMART_MODEL).toBe('gpt-4o');
        expect(result.data.SERVER_PORT).toBe(8080);
      }
    });
  });

  describe('PreferencesSchema', () => {
    const validPrefs = {
      identity: {
        fullName: 'Test User',
        email: 'test@example.com',
        phone: '+1234567890',
        location: 'Krakow, Poland',
        timezone: 'Europe/Warsaw',
        citizenship: ['US', 'Poland'],
        workAuthorization: {
          us: ['1099', 'B2B'],
          eu: ['B2B'],
        },
      },
      tracks: {
        us_remote: {
          enabled: true,
          minScore: 70,
          contractTypes: ['b2b', '1099'],
          excludeKeywords: ['clearance'],
        },
        pl_eu_english: {
          enabled: true,
          minScore: 65,
          contractTypes: ['b2b'],
          excludeKeywords: ['polish required'],
        },
      },
      safety: {
        maxApplicationsPerDay: 10,
        companyCooldownDays: 30,
        autoApplyMinScore: 75,
        reviewMinScore: 60,
        dryRun: true,
      },
      llm: {
        fastModel: 'openrouter/auto',
        smartModel: 'openrouter/auto',
        maxTokens: 4096,
        temperature: 0.1,
      },
      tailoring: {
        maxBulletsPerRole: 5,
        emphasizeSkills: ['TypeScript', 'React'],
        deemphasizeSkills: ['jQuery'],
      },
      qaMemory: [
        { question: 'years of experience', answer: '5 years' },
      ],
      sources: {
        justjoin: true,
        nofluffjobs: true,
        greenhouse: true,
        lever: true,
        ashby: true,
        hn_hiring: true,
        remotive: true,
        weworkremotely: true,
        himalayas: true,
        dice: true,
        linkedin: false,
        indeed: false,
      },
      browser: {
        headless: true,
        timeout: 30000,
        userAgent: 'Mozilla/5.0 Test Agent',
      },
    };

    it('should validate complete valid preferences', () => {
      const result = PreferencesSchema.safeParse(validPrefs);
      expect(result.success).toBe(true);
    });

    it('should apply defaults for optional fields', () => {
      const minimalPrefs = {
        identity: {
          fullName: 'Test',
          email: 'test@test.com',
          phone: '123',
          location: 'Krakow',
        },
        tracks: {
          us_remote: {},
          pl_eu_english: {},
        },
        safety: {},
        llm: {},
        tailoring: {},
        qaMemory: [],
        sources: {},
        browser: {},
      };
      const result = PreferencesSchema.safeParse(minimalPrefs);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.identity.timezone).toBe('Europe/Warsaw');
        expect(result.data.tracks.us_remote.enabled).toBe(true);
        expect(result.data.safety.dryRun).toBe(true);
        expect(result.data.llm.temperature).toBe(0.1);
      }
    });

    it('should reject invalid email', () => {
      const prefs = { ...validPrefs, identity: { ...validPrefs.identity, email: 'invalid' } };
      const result = PreferencesSchema.safeParse(prefs);
      expect(result.success).toBe(false);
    });

    it('should reject negative maxApplicationsPerDay', () => {
      const prefs = { ...validPrefs, safety: { ...validPrefs.safety, maxApplicationsPerDay: -1 } };
      const result = PreferencesSchema.safeParse(prefs);
      expect(result.success).toBe(false);
    });

    it('should reject temperature out of range', () => {
      const prefs = { ...validPrefs, llm: { ...validPrefs.llm, temperature: 3 } };
      const result = PreferencesSchema.safeParse(prefs);
      expect(result.success).toBe(false);
    });
  });

  describe('getConfig', () => {
    it('should load config from .env.example and preferences.yaml.example in test environment', () => {
      // Create a test .env file
      const envContent = `OPENROUTER_API_KEY=test-api-key-123
FAST_MODEL=gpt-4o-mini
SMART_MODEL=gpt-4o
`;
      writeFileSync(TEST_ENV_PATH, envContent);
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.FAST_MODEL;
      delete process.env.SMART_MODEL;

      // Use the example preferences file
      const config = getConfig({
        prefsPath: resolve(PROJECT_ROOT, 'profile/preferences.yaml.example'),
        envPath: TEST_ENV_PATH,
      });

      expect(config.env.OPENROUTER_API_KEY).toBe('test-api-key-123');
      expect(config.env.FAST_MODEL).toBe('gpt-4o-mini');
      expect(config.env.SMART_MODEL).toBe('gpt-4o');
      expect(config.preferences.identity.fullName).toBe('Your Name');
      expect(config.preferences.tracks.us_remote.enabled).toBe(true);
      expect(config.preferences.safety.dryRun).toBe(true);
    });

    it('should cache env and preferences', () => {
      const envContent = `OPENROUTER_API_KEY=test-key`;
      writeFileSync(TEST_ENV_PATH, envContent);

      const opts = {
        prefsPath: resolve(PROJECT_ROOT, 'profile/preferences.yaml.example'),
        envPath: TEST_ENV_PATH,
      };
      const config1 = getConfig(opts);
      const config2 = getConfig(opts);

      expect(config1.env).toBe(config2.env);
      expect(config1.preferences).toBe(config2.preferences);
    });

    it('should throw on missing preferences file', () => {
      const envContent = `OPENROUTER_API_KEY=test-key`;
      writeFileSync(TEST_ENV_PATH, envContent);

      expect(() => getConfig({ prefsPath: '/nonexistent/path.yaml', envPath: TEST_ENV_PATH })).toThrow();
    });
  });

  describe('getEnv / getPreferences', () => {
    it('should return cached values on subsequent calls', () => {
      const envContent = `OPENROUTER_API_KEY=test-key`;
      writeFileSync(TEST_ENV_PATH, envContent);

      const env1 = getEnv(TEST_ENV_PATH);
      const env2 = getEnv(TEST_ENV_PATH);
      expect(env1).toBe(env2);
    });

    it('should reset cache when resetConfigCache is called', () => {
      const envContent = `OPENROUTER_API_KEY=test-key`;
      writeFileSync(TEST_ENV_PATH, envContent);

      const env1 = getEnv(TEST_ENV_PATH);
      resetConfigCache();
      const env2 = getEnv(TEST_ENV_PATH);

      // Should be new instances
      expect(env1).not.toBe(env2);
    });
  });
});