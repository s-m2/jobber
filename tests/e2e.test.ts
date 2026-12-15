import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
process.env.OPENROUTER_API_KEY ??= 'test-key';
import { mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { ulid } from 'ulid';
import { createServer } from '../src/server/index.js';
import { createWorkspaceContext, resolveWorkspacePaths, WorkspaceContext } from '../src/core/workspace.js';
import { checkEligibility } from '../src/matching/eligibility.js';
import { createRepositories } from '../src/core/db/repositories.js';
import { verifyTailoredResume, quickVerifyTailoredResume, type FactCheckResult } from '../src/tailoring/fact-verifier.js';
import { checkStaleApplications } from '../src/tracker/stale-monitor.js';
import { seedDemoData } from '../src/server/demo.js';
import * as schema from '../src/core/db/schema.js';
import { eq } from 'drizzle-orm';
import type { Job } from '../src/core/db/schema.js';
import type { Preferences } from '../src/core/config.js';
import type { CandidateProfile } from '../src/core/profile-parser.js';
import type { TailoredResume, TailoredExperienceEntry } from '../src/tailoring/resume-tailor.js';
import type { VerificationContext } from '../src/tailoring/fact-verifier.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');
const EXAMPLE_US_DIR = resolve(PROJECT_ROOT, 'workspaces', 'example-us');
const MIGRATIONS_FOLDER = resolve(PROJECT_ROOT, 'drizzle');

let testWorkspaceId: string;
let testRootDir: string;
let testWorkspaceDir: string;
let testDataDir: string;
let testDbPath: string;
let testArtifactsDir: string;
let ctx: WorkspaceContext;
let repos: ReturnType<typeof createRepositories>;
let server: Awaited<ReturnType<typeof createServer>>['server'];
let closeServer: Awaited<ReturnType<typeof createServer>>['close'];

function createTestPreferences(): Preferences {
  return {
    workspace: {
      name: 'E2E Test Workspace',
      region: 'us',
      w2Policy: 'permissive',
    },
    identity: {
      fullName: 'Test User',
      email: 'test@example.com',
      phone: '+1234567890',
      location: 'Remote (US)',
      timezone: 'America/New_York',
      citizenship: ['US'],
      workAuthorization: {
        us: ['1099', 'C2C', 'B2B', 'EOR', 'W2'],
        eu: [],
      },
    },
    tracks: {
      us_remote: {
        enabled: true,
        minScore: 65,
        targetTitles: ['Senior Software Engineer', 'Staff Software Engineer'],
        contractTypes: ['1099', 'c2c', 'b2b', 'eor', 'w2'],
        excludeKeywords: ['clearance', 'itar'],
      },
      pl_eu_english: {
        enabled: false,
        minScore: 100,
        targetTitles: [],
        contractTypes: [],
        excludeKeywords: [],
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
      fastModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      smartModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      maxTokens: 4096,
      temperature: 0.1,
    },
    tailoring: {
      maxBulletsPerRole: 5,
      emphasizeSkills: ['TypeScript', 'Node.js'],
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
}

function createTestWorkspace(): WorkspaceContext {
  testWorkspaceId = `e2e-test-${ulid().toLowerCase()}`;
  testRootDir = resolve(tmpdir(), 'jobber-test', testWorkspaceId);
  testWorkspaceDir = resolve(testRootDir, 'workspaces', testWorkspaceId);
  testDataDir = resolve(testRootDir, 'data', testWorkspaceId);
  testDbPath = resolve(testDataDir, 'jobber.db');
  testArtifactsDir = resolve(testDataDir, 'artifacts');

  mkdirSync(testWorkspaceDir, { recursive: true });
  mkdirSync(testDataDir, { recursive: true });
  mkdirSync(testArtifactsDir, { recursive: true });

  copyFileSync(resolve(EXAMPLE_US_DIR, 'CV.md'), resolve(testWorkspaceDir, 'CV.md'));
  copyFileSync(resolve(EXAMPLE_US_DIR, 'preferences.yaml'), resolve(testWorkspaceDir, 'preferences.yaml'));

  const paths = resolveWorkspacePaths(testWorkspaceId, testRootDir);
  const ctx = createWorkspaceContext(testWorkspaceId, { rootDir: testRootDir, dbPathOverride: testDbPath });

  const sqlite = new Database(testDbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  sqlite.close();

  return ctx;
}

function createMockJob(overrides: Partial<Job> = {}): Job {
  return {
    id: ulid(),
    source: 'greenhouse',
    externalId: 'ext-test-1',
    url: 'https://boards.greenhouse.io/test/jobs/1',
    applyUrl: 'https://boards.greenhouse.io/test/jobs/1',
    atsType: 'greenhouse',
    company: 'TestCorp',
    companyNormalized: 'testcorp',
    title: 'Senior Software Engineer',
    track: 'us_remote',
    contractTypesJson: JSON.stringify(['b2b', '1099']),
    location: 'Remote (US)',
    remotePolicy: 'remote_global',
    salaryMin: 150000,
    salaryMax: 200000,
    salaryCurrency: 'USD',
    descriptionMd: 'We are looking for a Senior Software Engineer. Fully remote, work from anywhere. We hire contractors (1099, C2C, B2B).',
    dedupHash: `dedup-${ulid()}`,
    discoveredAt: Date.now(),
    ...overrides,
  };
}

function createMockProfile(): CandidateProfile {
  return {
    contact: {
      fullName: 'Alex Rivera',
      email: 'alex.us@example.com',
      phone: '+1 (555) 010-2000',
      location: 'Remote (US Timezone Overlap)',
      citizenship: ['US'],
      workAuthorization: {
        us: ['1099', 'C2C', 'B2B', 'EOR', 'W2'],
        eu: [],
      },
    },
    languages: [{ language: 'English', proficiency: 'Native' }],
    rawMarkdown: '# Alex Rivera',
    summary: 'Senior Software Engineer with 7+ years of experience building distributed backend systems, TypeScript/Node.js services, and cloud infrastructure for remote-first engineering teams.',
    experience: [
      {
        company: 'Acme Cloud Inc.',
        title: 'Senior Software Engineer',
        startDate: '2022-03',
        endDate: undefined,
        isCurrent: true,
        companyLocation: 'Remote (US)',
        bullets: [
          'Architected high-throughput event ingestion pipelines processing 50M+ events/day.',
          'Led migration from legacy monolith to modular TypeScript services, cutting p95 latency by 42%.',
          'Mentored 4 engineers and improved service reliability to 99.95% uptime.',
        ],
        technologies: ['TypeScript', 'Node.js', 'PostgreSQL', 'Redis', 'AWS', 'Docker'],
      },
      {
        company: 'Northstar Systems',
        title: 'Software Engineer',
        startDate: '2019-01',
        endDate: '2022-02',
        isCurrent: false,
        companyLocation: 'Remote',
        bullets: [
          'Built customer-facing analytics dashboards and internal developer tooling in React and Node.js.',
          'Reduced AWS infrastructure spend by 28% through query optimization and right-sizing compute.',
        ],
        technologies: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'AWS'],
      },
    ],
    education: [
      {
        institution: 'State University',
        degree: 'B.S. in Computer Science',
        startDate: '2014',
        endDate: '2018',
      },
    ],
    skills: {
      languages: ['TypeScript', 'JavaScript', 'Python', 'Go', 'SQL'],
      frontend: ['React', 'Tailwind CSS', 'Vite'],
      backend: ['Node.js', 'GraphQL', 'REST'],
      databases: ['PostgreSQL', 'SQLite', 'Redis'],
      cloudDevOps: ['AWS', 'Docker', 'Linux', 'Terraform', 'CI/CD'],
      testing: [],
      architecture: [],
      other: [],
    },
    projects: [
      {
        name: 'Jobber',
        url: 'https://github.com/alexrivera/jobber',
        technologies: ['TypeScript', 'Node.js'],
        description: 'Local-first TypeScript agent with SQLite tracking, grounded Typst resume tailoring, and stealth browser ATS automation.',
      },
    ],
    factInventory: {
      employers: ['Acme Cloud Inc.', 'Northstar Systems'],
      dateRanges: [
        { employer: 'Acme Cloud Inc.', startDate: '2022-03', endDate: undefined, isCurrent: true },
        { employer: 'Northstar Systems', startDate: '2019-01', endDate: '2022-02', isCurrent: false },
      ],
      degrees: [
        { degree: 'B.S. in Computer Science', institution: 'State University', year: '2018' },
      ],
      skills: ['TypeScript', 'JavaScript', 'Python', 'Go', 'SQL', 'React', 'Tailwind CSS', 'Vite', 'Node.js', 'GraphQL', 'REST', 'PostgreSQL', 'SQLite', 'Redis', 'AWS', 'Docker', 'Linux', 'Terraform', 'CI/CD'],
    },
  };
}

function createMockTailoredResume(profile: CandidateProfile): TailoredResume {
  const baseExp = profile.experience[0]!;
  const tailoredExp: TailoredExperienceEntry = {
    company: baseExp.company,
    title: baseExp.title,
    startDate: baseExp.startDate,
    endDate: baseExp.endDate,
    isCurrent: baseExp.isCurrent,
    companyLocation: baseExp.companyLocation,
    bullets: baseExp.bullets.map(b => b.replace('50M+', '50M+').replace('42%', '42%').replace('4 engineers', '4 engineers').replace('99.95%', '99.95%')),
    technologies: [...baseExp.technologies],
    relevanceScore: 95,
  };

  return {
    contact: profile.contact,
    summary: 'Senior Software Engineer with 7+ years of experience building distributed backend systems in TypeScript/Node.js. Expert in PostgreSQL, Redis, AWS, and event-driven architectures. Proven track record of reducing latency by 42% and cutting infrastructure costs by 28%.',
    experience: [tailoredExp],
    education: profile.education.map(e => ({
      institution: e.institution,
      degree: e.degree,
      startDate: e.startDate,
      endDate: e.endDate,
      relevanceScore: 90,
    })),
    skills: {
      languages: ['TypeScript', 'JavaScript', 'Python', 'Go', 'SQL'],
      frontend: ['React', 'Tailwind CSS'],
      backend: ['Node.js', 'GraphQL', 'REST'],
      databases: ['PostgreSQL', 'Redis'],
      cloudDevOps: ['AWS', 'Docker', 'Terraform', 'CI/CD'],
      testing: [],
      architecture: ['Event-driven', 'Microservices'],
      other: [],
    },
    projects: profile.projects.map(p => ({ ...p, relevanceScore: 90 })),
    languages: profile.languages,
    metadata: {
      tailoredAt: new Date().toISOString(),
      jobDescriptionHash: 'abc123',
      modelUsed: 'mock-model',
      promptTokens: 100,
      completionTokens: 50,
      estimatedCostUsd: 0,
    },
  };
}

const testPrefs = createTestPreferences();

describe('E2E Smoke Test Suite (Offline)', () => {
  beforeAll(async () => {
    ctx = createTestWorkspace();
    repos = createRepositories(ctx.db, ctx.sqlite);

    await seedDemoData();

    const { server: srv, close } = await createServer({ port: 0, demo: true });
    server = srv;
    closeServer = close;
  });

  afterAll(async () => {
    if (closeServer) {
      await closeServer();
    }
    if (ctx) {
      ctx.close();
    }
    try {
      rmSync(testRootDir, { recursive: true, force: true });
    } catch {}
  });

  describe('Eligibility Check', () => {
    it('should pass US remote job with compatible contract types', () => {
      const job = createMockJob();
      const result = checkEligibility(job, testPrefs);
      expect(result.verdict).toBe('pass');
      expect(result.reasons).toContain('Compatible non-W2 contract type available');
    });

    it('should reject US remote job with security clearance requirement via excludeKeywords', () => {
      const job = createMockJob({
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'This position requires active security clearance. B2B contract available.',
      });
      const result = checkEligibility(job, testPrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: clearance'))).toBe(true);
    });

    it('should reject US remote job with ITAR requirement via excludeKeywords', () => {
      const job = createMockJob({
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'ITAR controlled position. US Person required. B2B contract available.',
      });
      const result = checkEligibility(job, testPrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('Excluded keyword matched: itar'))).toBe(true);
    });

    it('should reject US remote job with physical US residency requirement (hard rejection)', () => {
      const job = createMockJob({
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'Must reside in the United States. No exceptions. B2B contract available.',
      });
      const result = checkEligibility(job, testPrefs);
      expect(result.verdict).toBe('reject');
      expect(result.reasons.some(r => r.includes('physical US residency') || r.includes('hard rejection'))).toBe(true);
    });

    it('should not hard-reject for US citizenship requirement (candidate is US citizen)', () => {
      const job = createMockJob({
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        descriptionMd: 'US Citizenship required for this role. B2B contract available.',
      });
      const result = checkEligibility(job, testPrefs);
      expect(result.verdict).not.toBe('reject');
      expect(result.verdict).toBe('pass');
    });
  });

  describe('Jobs & Evaluations Persistence', () => {
    it('should create and retrieve a job', async () => {
      const job = createMockJob();
      const created = await repos.jobsRepo.create(job);
      expect(created.id).toBeDefined();
      expect(created.company).toBe('TestCorp');

      const found = await repos.jobsRepo.findById(created.id);
      expect(found).toBeDefined();
      expect(found?.company).toBe('TestCorp');
    });

    it('should find job by dedupHash', async () => {
      const job = createMockJob();
      const created = await repos.jobsRepo.create(job);
      expect(created).toBeDefined();
      
      const found = await repos.jobsRepo.findByDedupHash(job.dedupHash);
      expect(found).toBeDefined();
      expect(found?.id).toBe(created.id);
    });

    it('should create and retrieve an evaluation', async () => {
      const job = await repos.jobsRepo.create(createMockJob());
      const evalData = {
        jobId: job.id,
        eligibilityVerdict: 'pass' as const,
        disqualificationReasonsJson: JSON.stringify([]),
        score: 85,
        rubricJson: JSON.stringify({ skills: 90, seniority: 80, domain: 85, contractFit: 90, timezoneFit: 80 }),
        rationale: 'Great match for the role',
        evaluatedAt: Date.now(),
      };
      const created = await repos.evaluationsRepo.create(evalData);
      expect(created.id).toBeDefined();
      expect(created.score).toBe(85);

      const found = await repos.evaluationsRepo.findByJobId(job.id);
      expect(found).toBeDefined();
      expect(found?.score).toBe(85);
    });

    it('should find passed evaluations with minScore filter', async () => {
      const job1 = await repos.jobsRepo.create(createMockJob({ company: 'Corp1' }));
      const job2 = await repos.jobsRepo.create(createMockJob({ company: 'Corp2' }));
      await repos.evaluationsRepo.create({ jobId: job1.id, eligibilityVerdict: 'pass', disqualificationReasonsJson: '[]', score: 80, rubricJson: '{}', rationale: 'ok', evaluatedAt: Date.now() });
      await repos.evaluationsRepo.create({ jobId: job2.id, eligibilityVerdict: 'pass', disqualificationReasonsJson: '[]', score: 90, rubricJson: '{}', rationale: 'ok', evaluatedAt: Date.now() });

      const passed = await repos.evaluationsRepo.findPassed(85);
      expect(passed.length).toBeGreaterThanOrEqual(1);
      const highScore = passed.find(p => p.score >= 90);
      expect(highScore).toBeDefined();
    });
  });

  describe('Fact Verification', () => {
    it('should pass deterministic verification for accurate tailored resume', async () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      const context: VerificationContext = { profile, tailoredResume: tailored };
      const result = await verifyTailoredResume(context, { skipLLM: true });
      expect(result.passed).toBe(true);
      expect(result.issues.filter(i => i.severity === 'error').length).toBe(0);
    });

    it('should catch employer mismatch', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.experience[0]!.company = 'Fake Company Inc.';
      const result = quickVerifyTailoredResume(tailored, profile);
      expect(result.passed).toBe(false);
      expect(result.issues.some(i => i.type === 'employer_mismatch' && i.severity === 'error')).toBe(true);
    });

    it('should catch date mismatch', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.experience[0]!.startDate = '2020-01';
      const result = quickVerifyTailoredResume(tailored, profile);
      expect(result.passed).toBe(false);
      expect(result.issues.some(i => i.type === 'date_mismatch' && i.severity === 'error')).toBe(true);
    });

    it('should catch degree mismatch', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.education[0]!.degree = 'Ph.D. in Physics';
      const result = quickVerifyTailoredResume(tailored, profile);
      expect(result.passed).toBe(false);
      expect(result.issues.some(i => i.type === 'degree_mismatch' && i.severity === 'error')).toBe(true);
    });

    it('should catch skill hallucination as warning', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.skills.languages.push('ZyxwvutsUnknownSkill');
      const result = quickVerifyTailoredResume(tailored, profile);
      // Skill hallucination is a warning, not an error, so passed=true but issues contain warning
      expect(result.issues.some(i => i.type === 'skill_hallucination' && i.severity === 'warning')).toBe(true);
    });

    it('should catch title mismatch', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.experience[0]!.title = 'VP of Engineering';
      const result = quickVerifyTailoredResume(tailored, profile);
      expect(result.passed).toBe(false);
      expect(result.issues.some(i => i.type === 'title_mismatch' && i.severity === 'error')).toBe(true);
    });

    it('should catch bullet hallucination', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.experience[0]!.bullets.push('Invented a new programming language that compiles to brainwaves.');
      const result = quickVerifyTailoredResume(tailored, profile);
      expect(result.passed).toBe(false);
      expect(result.issues.some(i => i.type === 'bullet_hallucination' && i.severity === 'error')).toBe(true);
    });

    it('should catch technology hallucination as warning', () => {
      const profile = createMockProfile();
      const tailored = createMockTailoredResume(profile);
      tailored.experience[0]!.technologies.push('QuantumComputingXYZUnknown');
      const result = quickVerifyTailoredResume(tailored, profile);
      // Technology hallucination is a warning
      expect(result.issues.some(i => i.type === 'technology_hallucination' && i.severity === 'warning')).toBe(true);
    });
  });

  describe('Application State Transitions', () => {
    let jobId: string;
    let appId: string;

    beforeEach(async () => {
      const job = await repos.jobsRepo.create(createMockJob());
      jobId = job.id;
      const app = await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });
      appId = app.id;
    });

    it('should transition discovered -> shortlisted', async () => {
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      expect(application.status).toBe('shortlisted');
      expect(event.eventType).toBe('status_changed');
      expect(JSON.parse(event.payloadJson).fromStatus).toBe('discovered');
      expect(JSON.parse(event.payloadJson).toStatus).toBe('shortlisted');
    });

    it('should transition shortlisted -> tailored', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      expect(application.status).toBe('tailored');
      expect(event.eventType).toBe('tailored');
    });

    it('should transition tailored -> applying', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'applying');
      expect(application.status).toBe('applying');
      expect(event.eventType).toBe('apply_attempt');
    });

    it('should transition applying -> applied', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      await repos.applicationsRepo.transitionStatus(appId, 'applying');
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'applied');
      expect(application.status).toBe('applied');
      expect(event.eventType).toBe('apply_attempt');
    });

    it('should transition applying -> needs_review', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      await repos.applicationsRepo.transitionStatus(appId, 'applying');
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'needs_review', {
        payload: { reason: 'CAPTCHA detected' },
      });
      expect(application.status).toBe('needs_review');
      expect(event.eventType).toBe('needs_review');
      expect(JSON.parse(event.payloadJson).reason).toBe('CAPTCHA detected');
    });

    it('should transition needs_review -> applying (retry)', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      await repos.applicationsRepo.transitionStatus(appId, 'applying');
      await repos.applicationsRepo.transitionStatus(appId, 'needs_review', { payload: { reason: 'CAPTCHA' } });
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'applying');
      expect(application.status).toBe('applying');
      expect(event.eventType).toBe('status_changed');
    });

    it('should transition needs_review -> applied (manual submit)', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(appId, 'tailored');
      await repos.applicationsRepo.transitionStatus(appId, 'applying');
      await repos.applicationsRepo.transitionStatus(appId, 'needs_review', { payload: { reason: 'CAPTCHA' } });
      const { application, event } = await repos.applicationsRepo.transitionStatus(appId, 'applied');
      expect(application.status).toBe('applied');
      expect(event.eventType).toBe('status_changed');
    });

    it('should reject invalid transitions', async () => {
      await repos.applicationsRepo.transitionStatus(appId, 'shortlisted');
      await expect(repos.applicationsRepo.transitionStatus(appId, 'offer')).rejects.toThrow('Invalid status transition');
    });
  });

  describe('Stale Monitor', () => {
    it('should transition applied -> no_response after stale period', async () => {
      const job = await repos.jobsRepo.create(createMockJob());
      const now = Date.now();
      const staleDate = now - 15 * 24 * 60 * 60 * 1000; // 15 days ago

      const app = await repos.applicationsRepo.create({
        jobId: job.id,
        status: 'applied',
        appliedAt: staleDate,
        lastEventAt: now, // Will be overwritten by create
      });
      
      // Manually update lastEventAt to stale date
      await repos.applicationsRepo.update(app.id, { lastEventAt: staleDate, appliedAt: staleDate });

      const stats = await checkStaleApplications(ctx, { staleAfterDays: 14 });
      expect(stats.transitioned).toBeGreaterThanOrEqual(1);

      const updated = await repos.applicationsRepo.findById(app.id);
      expect(updated?.status).toBe('no_response');
    });

    it('should not transition recently applied applications', async () => {
      const job = await repos.jobsRepo.create(createMockJob());
      const now = Date.now();
      const recentDate = now - 2 * 24 * 60 * 60 * 1000; // 2 days ago

      const app = await repos.applicationsRepo.create({
        jobId: job.id,
        status: 'applied',
        appliedAt: recentDate,
        lastEventAt: now,
      });
      
      await repos.applicationsRepo.update(app.id, { lastEventAt: recentDate, appliedAt: recentDate });

      const stats = await checkStaleApplications(ctx, { staleAfterDays: 14 });
      const updated = await repos.applicationsRepo.findById(app.id);
      expect(updated?.status).toBe('applied');
    });

    it('should collect follow-ups for no_response applications', async () => {
      const job = await repos.jobsRepo.create(createMockJob({ company: 'FollowUpCorp' }));
      const staleDate = Date.now() - 10 * 24 * 60 * 60 * 1000; // 10 days ago

      const app = await repos.applicationsRepo.create({
        jobId: job.id,
        status: 'no_response',
        appliedAt: staleDate,
        lastEventAt: Date.now(),
      });
      
      await repos.applicationsRepo.update(app.id, { lastEventAt: staleDate, appliedAt: staleDate });

      const stats = await checkStaleApplications(ctx, { followUpAfterDays: 7 });
      const followUp = stats.followUps.find(f => f.company === 'FollowUpCorp');
      expect(followUp).toBeDefined();
      expect(followUp?.status).toBe('no_response');
      expect(followUp?.daysSinceLastEvent).toBeGreaterThanOrEqual(7);
    });

    it('should collect follow-ups for interviewing applications', async () => {
      const job = await repos.jobsRepo.create(createMockJob({ company: 'InterviewCorp' }));
      const staleDate = Date.now() - 10 * 24 * 60 * 60 * 1000;

      const app = await repos.applicationsRepo.create({
        jobId: job.id,
        status: 'interviewing',
        appliedAt: staleDate,
        lastEventAt: Date.now(),
      });
      
      await repos.applicationsRepo.update(app.id, { lastEventAt: staleDate, appliedAt: staleDate });

      const stats = await checkStaleApplications(ctx, { interviewFollowUpAfterDays: 7 });
      const followUp = stats.followUps.find(f => f.company === 'InterviewCorp');
      expect(followUp).toBeDefined();
      expect(followUp?.status).toBe('interviewing');
    });
  });

  describe('Server API', () => {
    it('GET /health returns ok', async () => {
      const response = await server.inject({ method: 'GET', url: '/health' });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data.status).toBe('ok');
    });

    it('GET /api/workspaces lists workspaces with stats', async () => {
      const response = await server.inject({ method: 'GET', url: '/api/workspaces?demo=true' });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data.workspaces).toBeInstanceOf(Array);
      expect(data.workspaces.length).toBeGreaterThan(0);
      
      const exampleUs = data.workspaces.find((w: any) => w.id === 'example-us');
      expect(exampleUs).toBeDefined();
      expect(exampleUs.stats).toBeDefined();
      expect(typeof exampleUs.stats.totalJobs).toBe('number');
      expect(typeof exampleUs.stats.totalApplications).toBe('number');
    });

    it('GET /api/workspaces excludes example workspaces when demo is not set', async () => {
      const response = await server.inject({ method: 'GET', url: '/api/workspaces' });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data.workspaces).toBeInstanceOf(Array);
      // example-us should NOT be in the list without demo=true
      const exampleUs = data.workspaces.find((w: any) => w.id === 'example-us');
      expect(exampleUs).toBeUndefined();
    });
    });

    it('GET /api/metrics/public returns anonymized stats', async () => {
      const response = await server.inject({ method: 'GET', url: '/api/metrics/public' });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data.funnel).toBeDefined();
      expect(data.byStatus).toBeDefined();
      expect(data.byTrack).toBeDefined();
      expect(typeof data.totalRuns).toBe('number');
      expect(typeof data.workspaceCount).toBe('number');
      expect(data.generatedAt).toBeDefined();
    });

    it('GET /api/workspaces/example-us/review-queue returns needs_review applications', async () => {
      const response = await server.inject({ method: 'GET', url: '/api/workspaces/example-us/review-queue' });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data).toBeDefined();
    });

    it('GET /api/workspaces/:ws/jobs includes disqualificationReasons as array', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/api/workspaces/example-us/jobs',
      });
      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.payload);
      expect(data.jobs).toBeInstanceOf(Array);

      // Every job should have evaluation with disqualificationReasons as an array
      for (const job of data.jobs) {
        if (job.evaluation) {
          expect(Array.isArray(job.evaluation.disqualificationReasons)).toBe(true);
        }
      }
    });
  });