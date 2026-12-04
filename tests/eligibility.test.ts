import { describe, it, expect, beforeEach } from 'vitest';
import { checkEligibility, checkEligibilityBatch } from '../src/matching/eligibility.js';
import type { Job } from '../src/core/db/schema.js';
import type { Preferences } from '../src/core/config.js';

// Helper to create a base job object
function createBaseJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'test-job-1',
    source: 'greenhouse',
    externalId: 'ext-123',
    url: 'https://boards.greenhouse.io/test/jobs/123',
    applyUrl: 'https://boards.greenhouse.io/test/jobs/123',
    atsType: 'greenhouse',
    company: 'Test Corp',
    companyNormalized: 'test corp',
    title: 'Senior Software Engineer',
    track: 'us_remote',
    contractTypesJson: JSON.stringify(['b2b', '1099']),
    location: 'Remote, US',
    remotePolicy: 'remote_us',
    salaryMin: 150000,
    salaryMax: 200000,
    salaryCurrency: 'USD',
    descriptionMd: 'We are looking for a Senior Software Engineer to join our team. This is a fully remote position open to contractors.',
    dedupHash: 'abc123',
    discoveredAt: Date.now(),
    ...overrides,
  };
}

// Helper to create base preferences
function createBasePrefs(overrides: Partial<Preferences> = {}): Preferences {
  const base: Preferences = {
    workspace: {
      name: 'Test Workspace',
      region: 'us',
      w2Policy: 'permissive',
    },
    identity: {
      fullName: 'Test User',
      email: 'test@example.com',
      phone: '+1234567890',
      location: 'Krakow, Poland',
      timezone: 'Europe/Warsaw',
      citizenship: ['US', 'Poland'],
      workAuthorization: {
        us: ['1099', 'C2C', 'B2B', 'EOR'],
        eu: ['B2B', 'UoP'],
      },
    },
    tracks: {
      us_remote: {
        enabled: true,
        minScore: 65,
        targetTitles: ['Senior Software Engineer', 'Staff Software Engineer'],
        contractTypes: ['1099', 'c2c', 'b2b', 'eor'],
        excludeKeywords: ['clearance', 'itar'],
      },
      pl_eu_english: {
        enabled: true,
        minScore: 65,
        targetTitles: ['Senior Software Engineer'],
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
      emphasizeSkills: ['TypeScript', 'Node.js', 'React'],
      deemphasizeSkills: [],
    },
    qaMemory: [],
    sources: {
      justjoin: false,
      nofluffjobs: false,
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
  return { ...base, ...overrides };
}

describe('Eligibility Module', () => {
  let basePrefs: Preferences;

  beforeEach(() => {
    basePrefs = createBasePrefs();
  });

  describe('US Workspace (Track A: us_remote)', () => {
    it('should PASS for B2B/1099 contract types', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'Remote position. We hire contractors (1099, C2C, B2B).',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('pass');
    });

    it('should PASS for EOR contract types', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['eor']),
        descriptionMd: 'We hire via EOR (Deel, Remote.com, Oyster).',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('pass');
    });

    it('should PASS for W2 with permissive policy and global remote language', () => {
      const prefs = createBasePrefs({ workspace: { ...basePrefs.workspace!, w2Policy: 'permissive' } });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'Fully remote, work from anywhere. We are a distributed team.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('pass');
    });

    it('should be BORDERLINE for W2 with ambiguous "Remote US" language and permissive policy', () => {
      const prefs = createBasePrefs({ workspace: { ...basePrefs.workspace!, w2Policy: 'permissive' } });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'Remote US position. Must be located in United States.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('borderline');
    });

    it('should REJECT for W2 with strict policy and no global remote language', () => {
      const prefs = createBasePrefs({ workspace: { ...basePrefs.workspace!, w2Policy: 'strict' } });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'Remote position. W2 only, no contractors.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
    });

    it('should REJECT for W2 with ignore policy', () => {
      const prefs = createBasePrefs({ workspace: { ...basePrefs.workspace!, w2Policy: 'ignore' } });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'Fully remote, work from anywhere.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
    });

    it('should REJECT for security clearance requirements', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'This position requires active TS/SCI.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Security clearance') || r.includes('hard rejection'))).toBe(true);
    });

    it('should REJECT for ITAR requirements', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'ITAR controlled position. US Person required.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('reject');
    });

    it('should REJECT for physical US residency requirement', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Must reside in the United States. No exceptions.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('reject');
    });

    it('should NOT hard-reject for "US citizenship required" (candidate is US citizen)', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'US Citizenship required for this role.',
      });
      const result = checkEligibility(job, basePrefs);
      // US citizenship is no longer a hard rejection since candidate is a US citizen
      expect(result.verdict).not.toBe('reject');
      // Should pass because b2b is an acceptable contract type
      expect(result.verdict).toBe('pass');
    });

    it('should NOT hard-reject for "US work authorization required" (candidate is US citizen)', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'US work authorization required.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).not.toBe('reject');
      expect(result.verdict).toBe('pass');
    });

    it('should REJECT for "Must reside in the United States" (physical residency)', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Must reside in the United States. No exceptions.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('physical US residency'))).toBe(true);
    });

    it('should REJECT for "US residency required" (physical residency)', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'US residency required for this position.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('physical US residency'))).toBe(true);
    });

    it('should REJECT when no compatible contract type', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'W2 only. No contractors, no C2C, no 1099.',
      });
      const prefs = createBasePrefs({
        workspace: { ...basePrefs.workspace!, w2Policy: 'ignore' },
        identity: { ...basePrefs.identity, workAuthorization: { us: ['1099', 'B2B'], eu: [] } },
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
    });

    it('should be BORDERLINE when contract type not specified', () => {
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify([]),
        descriptionMd: 'Great remote opportunity for a senior engineer.',
      });
      const result = checkEligibility(job, basePrefs);
      expect(result.verdict).toBe('borderline');
    });

    it('should REJECT when excludeKeywords matches (US track)', () => {
      const prefs = createBasePrefs({
        tracks: {
          ...basePrefs.tracks!,
          us_remote: {
            ...basePrefs.tracks!.us_remote!,
            excludeKeywords: ['clearance', 'itar', 'crypto', 'blockchain'],
          },
        },
      });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'We are a blockchain company hiring remote engineers.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: blockchain'))).toBe(true);
    });

    it('should REJECT when excludeKeywords matches case-insensitively (US track)', () => {
      const prefs = createBasePrefs({
        tracks: {
          ...basePrefs.tracks!,
          us_remote: {
            ...basePrefs.tracks!.us_remote!,
            excludeKeywords: ['CLEARANCE', 'ITAR'],
          },
        },
      });
      const job = createBaseJob({
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'This role requires Security Clearance.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: CLEARANCE'))).toBe(true);
    });
  });

  describe('EU Workspace (Track B: pl_eu_english)', () => {
    const euPrefs = createBasePrefs({
      workspace: { name: 'EU Workspace', region: 'eu', w2Policy: 'ignore' },
      tracks: {
        us_remote: { enabled: false, minScore: 100, targetTitles: [], contractTypes: [], excludeKeywords: [] },
        pl_eu_english: { enabled: true, minScore: 65, targetTitles: ['Senior Software Engineer'], contractTypes: ['b2b'], excludeKeywords: ['polish required'] },
      },
      sources: {
        justjoin: true,
        nofluffjobs: true,
        greenhouse: false,
        lever: false,
        ashby: false,
        hn_hiring: false,
        remotive: false,
        weworkremotely: false,
        himalayas: false,
        dice: false,
        linkedin: false,
        indeed: false,
      },
    });

    it('should PASS for B2B contract type with English requirement', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'English speaking role. B2B contract. Fluent English required.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('pass');
    });

    it('should REJECT for fluent Polish requirement', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Must speak fluent Polish. B2B contract.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Polish'))).toBe(true);
    });

    it('should REJECT for "polish language required"', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Polish language required for daily communication.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('reject');
    });

    it('should REJECT for "język polski"', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Wymagany język polski. B2B.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('reject');
    });

    it('should REJECT when no B2B contract type', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['w2']),
        descriptionMd: 'Full-time employment. English speaking.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('reject');
    });

    it('should be BORDERLINE when English not explicitly mentioned', () => {
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Senior Software Engineer. B2B contract. Krakow based.',
      });
      const result = checkEligibility(job, euPrefs);
      expect(result.verdict).toBe('borderline');
    });

    it('should REJECT when excludeKeywords matches (EU track)', () => {
      const prefs = createBasePrefs({
        workspace: { name: 'EU Workspace', region: 'eu', w2Policy: 'ignore' },
        tracks: {
          us_remote: { enabled: false, minScore: 100, targetTitles: [], contractTypes: [], excludeKeywords: [] },
          pl_eu_english: {
            enabled: true,
            minScore: 65,
            targetTitles: ['Senior Software Engineer'],
            contractTypes: ['b2b'],
            excludeKeywords: ['polish required', 'senior', 'lead'],
          },
        },
        sources: euPrefs.sources,
      });
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Senior Software Engineer. B2B contract. English speaking.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: senior'))).toBe(true);
    });

    it('should REJECT when excludeKeywords matches case-insensitively (EU track)', () => {
      const prefs = createBasePrefs({
        workspace: { name: 'EU Workspace', region: 'eu', w2Policy: 'ignore' },
        tracks: {
          us_remote: { enabled: false, minScore: 100, targetTitles: [], contractTypes: [], excludeKeywords: [] },
          pl_eu_english: {
            enabled: true,
            minScore: 65,
            targetTitles: ['Senior Software Engineer'],
            contractTypes: ['b2b'],
            excludeKeywords: ['POLISH REQUIRED'],
          },
        },
        sources: euPrefs.sources,
      });
      const job = createBaseJob({
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['b2b']),
        descriptionMd: 'Polish required for this role. B2B contract.',
      });
      const result = checkEligibility(job, prefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: POLISH REQUIRED'))).toBe(true);
    });
  });

  describe('Batch eligibility check', () => {
    it('should process multiple jobs', () => {
      const jobs = [
        createBaseJob({ id: 'job-1', track: 'us_remote', contractTypesJson: JSON.stringify(['b2b']) }),
        createBaseJob({ id: 'job-2', track: 'us_remote', contractTypesJson: JSON.stringify(['w2']), descriptionMd: 'W2 only, no contractors.' }),
        createBaseJob({ id: 'job-3', track: 'pl_eu_english', contractTypesJson: JSON.stringify(['b2b']), descriptionMd: 'English speaking. B2B.' }),
      ];
      const results = checkEligibilityBatch(jobs, basePrefs);

      expect(results.size).toBe(3);
      expect(results.get('job-1')?.verdict).toBe('pass');
      expect(results.get('job-2')?.verdict).toBe('reject');
      expect(results.get('job-3')?.verdict).toBe('pass');
    });
  });
});