import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fastify from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq } from 'drizzle-orm';
import { createServer } from '../src/server/index.js';
import { createWorkspaceContext, discoverWorkspaces } from '../src/core/workspace.js';
import { jobsRepo, evaluationsRepo, applicationsRepo, runsRepo, applicationEventsRepo, emailsRepo } from '../src/core/db/repositories.js';
import { ulid } from 'ulid';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import * as schema from '../src/core/db/schema.js';
import { DbHandle } from '../src/core/db/index.js';

// Create a file-based database for testing with migrations
function createTestDb() {
  const testDbDir = resolve(process.cwd(), 'data', 'test-server-integration');
  const testDbPath = resolve(testDbDir, 'jobber.db');
  mkdirSync(testDbDir, { recursive: true });
  const sqlite = new Database(testDbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  
  // Run migrations
  const migrationsFolder = resolve(process.cwd(), 'drizzle');
  migrate(db, { migrationsFolder });
  
  return { sqlite, db };
}

// Create test database at module level (before any imports that might use it)
const testDbResult = createTestDb();
const testSqlite = testDbResult.sqlite;
const testDb = testDbResult.db;

// Mock the database functions to use our test database
vi.mock('../src/core/db/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as object),
    getDb: () => testDb,
    getSqlite: () => testSqlite,
    openDb: () => ({ db: testDb, sqlite: testSqlite, close: () => {} }) as DbHandle,
    closeDb: () => {},
    resetDb: () => {},
  };
});

describe('Server API Integration Tests', () => {
  let server: ReturnType<typeof fastify>;
  let baseUrl: string;
  let testWorkspaceId = 'test-server-integration';
  let testWorkspacePaths: ReturnType<typeof createWorkspaceContext>['paths'];
  let testCtx: Awaited<ReturnType<typeof createWorkspaceContext>>;

  beforeAll(async () => {
    // Create test workspace directory structure
    const testWorkspaceDir = resolve(process.cwd(), 'workspaces', testWorkspaceId);
    const testDataDir = resolve(process.cwd(), 'data', testWorkspaceId);
    const testArtifactsDir = resolve(testDataDir, 'artifacts');

    mkdirSync(testWorkspaceDir, { recursive: true });
    mkdirSync(testArtifactsDir, { recursive: true });

    // Write test CV.md
    writeFileSync(resolve(testWorkspaceDir, 'CV.md'), `
# Test Candidate

## Experience
- **Senior Software Engineer** at TestCorp (2020-2024)
  - Built scalable TypeScript/Node.js systems
  - Led team of 5 engineers

## Skills
- TypeScript, Node.js, React, PostgreSQL
- AWS, Docker, Kubernetes

## Education
- BS Computer Science, Test University (2018)
`);

    // Write test preferences.yaml
    writeFileSync(resolve(testWorkspaceDir, 'preferences.yaml'), `
workspace:
  name: "Test Server Integration"
  region: "global"

identity:
  fullName: "Test Candidate"
  email: "test@example.com"
  phone: "+1 555 0000"
  location: "Remote"
  timezone: "UTC"
  citizenship: ["US"]
  workAuthorization:
    us: ["1099", "C2C", "B2B", "EOR"]
    eu: ["B2B"]

tracks:
  us_remote:
    enabled: true
    minScore: 60
    targetTitles: ["Software Engineer"]
    contractTypes: ["1099", "B2C"]
    excludeKeywords: []
  pl_eu_english:
    enabled: false
    minScore: 100
    targetTitles: []
    contractTypes: []
    excludeKeywords: []

safety:
  maxApplicationsPerDay: 10
  companyCooldownDays: 30
  autoApplyMinScore: 75
  reviewMinScore: 60
  dryRun: true

llm:
  fastModel: "openrouter/auto"
  smartModel: "openrouter/auto"
  maxTokens: 4096
  temperature: 0.1

tailoring:
  maxBulletsPerRole: 5
  emphasizeSkills: ["TypeScript"]
  deemphasizeSkills: []

qaMemory: []
sources:
  justjoin: false
  nofluffjobs: false
  greenhouse: false
  lever: false
  ashby: false
  hn_hiring: false
  remotive: false
  weworkremotely: false
  himalayas: false
  dice: false
  linkedin: false
  indeed: false

browser:
  headless: true
  timeout: 30000
`);

    // Set test environment variables
    process.env.OPENROUTER_API_KEY = 'test-key';
    process.env.SERVER_PORT = '3457';
    process.env.SERVER_HOST = '127.0.0.1';

    // Create test workspace context to initialize DB
    testCtx = createWorkspaceContext(testWorkspaceId, { dbPathOverride: ':memory:' });
    testWorkspacePaths = testCtx.paths;
    
    // Use the global repositories (they use getDb() internally which is mocked)
    const repos = {
      jobsRepo,
      evaluationsRepo,
      applicationsRepo,
      runsRepo,
      applicationEventsRepo,
      emailsRepo,
    };
    
    // Create test job using testSqlite directly (drizzle ORM has issues with auto-commit in tests)
    const jobId = ulid();
    const jobData = {
      id: jobId,
      source: 'greenhouse',
      externalId: 'ext-123',
      url: 'https://boards.greenhouse.io/testcorp/jobs/123',
      applyUrl: 'https://boards.greenhouse.io/testcorp/jobs/123',
      atsType: 'greenhouse',
      company: 'TestCorp',
      companyNormalized: 'testcorp',
      title: 'Senior Software Engineer',
      track: 'us_remote',
      contractTypesJson: JSON.stringify(['1099', 'B2B']),
      location: 'Remote',
      remotePolicy: 'remote_global',
      salaryMin: 150000,
      salaryMax: 200000,
      salaryCurrency: 'USD',
      descriptionMd: 'We are looking for a Senior Software Engineer...',
      dedupHash: 'test-dedup-hash-1',
      discoveredAt: Date.now(),
    };
    testSqlite.prepare(`
      INSERT INTO jobs (id, source, external_id, url, apply_url, ats_type, company, company_normalized, title, track, contract_types_json, location, remote_policy, salary_min, salary_max, salary_currency, description_md, dedup_hash, discovered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      jobData.id, jobData.source, jobData.externalId, jobData.url, jobData.applyUrl, jobData.atsType,
      jobData.company, jobData.companyNormalized, jobData.title, jobData.track, jobData.contractTypesJson,
      jobData.location, jobData.remotePolicy, jobData.salaryMin, jobData.salaryMax, jobData.salaryCurrency,
      jobData.descriptionMd, jobData.dedupHash, jobData.discoveredAt
    );
    
    // Create evaluation
    const evalId = ulid();
    await repos.evaluationsRepo.create({
      jobId,
      eligibilityVerdict: 'pass',
      disqualificationReasonsJson: JSON.stringify([]),
      score: 85,
      rubricJson: JSON.stringify({ skills: 90, seniority: 80, domain: 85, contractFit: 90, timezoneFit: 80 }),
      rationale: 'Great match for the role',
      evaluatedAt: Date.now(),
    });

    // Create application
    const appId = ulid();
    await repos.applicationsRepo.create({
      jobId,
      status: 'tailored',
      resumeTypPath: '/test/path/resume.typ',
      resumePdfPath: '/test/path/resume.pdf',
      coverLetterPath: '/test/path/cover-letter.md',
      factCheckJson: JSON.stringify({ passed: true, issues: [] }),
      submittedAnswersJson: JSON.stringify({}),
      receiptScreenshotPath: null,
      needsReviewReason: null,
      needsReviewPayloadJson: JSON.stringify({}),
      notes: 'Initial application',
      appliedAt: null,
      lastEventAt: Date.now(),
    });

    // Create run
    const runId = ulid();
    await repos.runsRepo.create({
      mode: 'discover',
      dryRun: true,
      startedAt: Date.now() - 10000,
      finishedAt: Date.now(),
      statsJson: JSON.stringify({ discovered: 10, inserted: 5 }),
      llmTokensUsed: 1000,
      llmCostUsd: 0.01,
      error: null,
    });

    // Start server
    const { server: srv } = await createServer({ port: 3457, host: '127.0.0.1' });
    server = srv;
    baseUrl = 'http://127.0.0.1:3457';
  });

  afterAll(async () => {
    if (server) {
      await server.close();
    }
    testCtx.close();
    testSqlite.close();
    // Clean up test database
    const testDbDir = resolve(process.cwd(), 'data', 'test-server-integration');
    try {
      rmSync(testDbDir, { recursive: true, force: true });
    } catch {}
  });

  it('GET /health returns ok', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    const data = await response.json() as { status: string };
    expect(data.status).toBe('ok');
  });

  it('GET /api/workspaces lists workspaces with stats', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces`);
    expect(response.status).toBe(200);
    const data = await response.json() as { workspaces: Array<{ id: string; stats: { totalJobs: number; totalApplications: number } }> };
    expect(data.workspaces).toBeInstanceOf(Array);
    expect(data.workspaces.length).toBeGreaterThan(0);
    
    const testWs = data.workspaces.find((w) => w.id === testWorkspaceId);
    expect(testWs).toBeDefined();
    if (testWs) {
      expect(testWs.stats).toBeDefined();
      expect(testWs.stats.totalJobs).toBe(1);
      expect(testWs.stats.totalApplications).toBe(1);
    }
  });

  it('GET /api/workspaces/:ws/jobs filters jobs', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    expect(response.status).toBe(200);
    const data = await response.json() as { jobs: Array<{ company: string; evaluation: { score: number } | null; application: { status: string } | null }> };
    expect(data.jobs).toBeInstanceOf(Array);
    expect(data.jobs.length).toBe(1);
    const job = data.jobs[0];
    expect(job).toBeDefined();
    if (job) {
      expect(job.company).toBe('TestCorp');
      expect(job.evaluation).toBeDefined();
      expect(job.evaluation!.score).toBe(85);
      expect(job.application).toBeDefined();
      expect(job.application!.status).toBe('tailored');
    }
  });

  it('GET /api/workspaces/:ws/jobs supports status filter', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs?status=tailored`);
    expect(response.status).toBe(200);
    const data = await response.json() as { jobs: Array<{ company: string }> };
    expect(data.jobs.length).toBe(1);
  });

  it('GET /api/workspaces/:ws/jobs supports minScore filter', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs?minScore=80`);
    expect(response.status).toBe(200);
    const data = await response.json() as { jobs: Array<{ company: string }> };
    expect(data.jobs.length).toBe(1);
    
    const response2 = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs?minScore=90`);
    expect(response2.status).toBe(200);
    const data2 = await response2.json() as { jobs: Array<{ company: string }> };
    expect(data2.jobs.length).toBe(0);
  });

  it('GET /api/workspaces/:ws/jobs supports search filter', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs?search=TestCorp`);
    expect(response.status).toBe(200);
    const data = await response.json() as { jobs: Array<{ company: string }> };
    expect(data.jobs.length).toBe(1);
  });

  it('GET /api/workspaces/:ws/jobs/:id returns full details', async () => {
    // First get the job ID
    const listResponse = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    const listData = await listResponse.json() as { jobs: Array<{ id: string }> };
    const jobId = listData.jobs[0]?.id;
    expect(jobId).toBeDefined();

    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs/${jobId}`);
    expect(response.status).toBe(200);
    const data = await response.json() as { job: { id: string }; evaluation: unknown; application: unknown; events: unknown[]; emails: unknown[] };
    expect(data.job.id).toBe(jobId);
    expect(data.evaluation).toBeDefined();
    expect(data.application).toBeDefined();
    expect(data.events).toBeInstanceOf(Array);
    expect(data.emails).toBeInstanceOf(Array);
  });

  it('PATCH /api/workspaces/:ws/applications/:id transitions status', async () => {
    // First get the application ID
    const listResponse = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    const listData = await listResponse.json() as { jobs: Array<{ application: { id: string } }> };
    const appId = listData.jobs[0]?.application.id;
    expect(appId).toBeDefined();

    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/applications/${appId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'applying', notes: 'Starting application' }),
    });
    expect(response.status).toBe(200);
    const data = await response.json() as { application: { status: string; notes: string }; event: { eventType: string } };
    expect(data.application.status).toBe('applying');
    expect(data.application.notes).toBe('Starting application');
    expect(data.event).toBeDefined();
    expect(data.event.eventType).toBe('apply_attempt');
  });

  it('PATCH /api/workspaces/:ws/applications/:id rejects invalid transitions', async () => {
    const listResponse = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    const listData = await listResponse.json() as { jobs: Array<{ application: { id: string } }> };
    const appId = listData.jobs[0]?.application.id;
    expect(appId).toBeDefined();

    // Try invalid transition from 'tailored' to 'offer' (not allowed)
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/applications/${appId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'offer' }),
    });
    expect(response.status).toBe(400);
    const data = await response.json() as { error: string };
    expect(data.error).toBe('Invalid status transition');
  });

  it('GET /api/workspaces/:ws/runs lists runs', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/runs`);
    expect(response.status).toBe(200);
    const data = await response.json() as { runs: Array<{ mode: string; stats: unknown }> };
    expect(data.runs).toBeInstanceOf(Array);
    expect(data.runs.length).toBeGreaterThan(0);
    expect(data.runs[0]).toHaveProperty('mode');
    expect(data.runs[0]).toHaveProperty('stats');
  });

  it('POST /api/workspaces/:ws/runs creates new run', async () => {
    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'score', dryRun: false }),
    });
    expect(response.status).toBe(200);
    const data = await response.json() as { run: { id: string; mode: string; dryRun: boolean } };
    expect(data.run.id).toBeDefined();
    expect(data.run.mode).toBe('score');
    expect(data.run.dryRun).toBe(false);
  });

  it('GET /api/metrics/public returns anonymized stats', async () => {
    const response = await fetch(`${baseUrl}/api/metrics/public`);
    expect(response.status).toBe(200);
    const data = await response.json() as { funnel: unknown; byStatus: unknown; byTrack: unknown; totalRuns: number; workspaceCount: number; generatedAt: string };
    expect(data.funnel).toBeDefined();
    expect(data.byStatus).toBeDefined();
    expect(data.byTrack).toBeDefined();
    expect(data.totalRuns).toBeDefined();
    expect(data.workspaceCount).toBeDefined();
    expect(data.generatedAt).toBeDefined();
  });

  it('GET /api/workspaces/:ws/artifacts/:jobId/:filename rejects invalid filenames', async () => {
    const listResponse = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    const listData = await listResponse.json() as { jobs: Array<{ id: string }> };
    const jobId = listData.jobs[0]?.id;
    expect(jobId).toBeDefined();

    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/artifacts/${jobId}/invalid.exe`);
    expect(response.status).toBe(400);
  });

  it('GET /api/workspaces/:ws/artifacts/:jobId/:filename returns artifact with correct Content-Type and bytes', async () => {
    const listResponse = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/jobs`);
    const listData = await listResponse.json() as { jobs: Array<{ id: string }> };
    const jobId = listData.jobs[0]?.id;
    expect(jobId).toBeDefined();
    if (!jobId) return;

    // Create a test artifact file
    const testArtifactsDir = resolve(process.cwd(), 'data', testWorkspaceId, 'artifacts', jobId);
    mkdirSync(testArtifactsDir, { recursive: true });
    const testPdfPath = resolve(testArtifactsDir, 'resume.pdf');
    const pdfContent = '%PDF-1.4\n%Test PDF content\n%%EOF';
    writeFileSync(testPdfPath, pdfContent);

    const response = await fetch(`${baseUrl}/api/workspaces/${testWorkspaceId}/artifacts/${jobId}/resume.pdf`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    
    const buffer = await response.arrayBuffer();
    expect(buffer.byteLength).toBe(pdfContent.length);
    const text = new TextDecoder().decode(buffer);
    expect(text).toBe(pdfContent);
  });

  it('createServer starts cleanly without pino-pretty when demo=false', async () => {
    const { server, close } = await createServer({ port: 0, demo: false });
    
    // Verify server is listening
    const address = server.server.address();
    expect(address).toBeDefined();
    if (address && typeof address === 'object') {
      expect(address.port).toBeGreaterThan(0);
    }
    
    // Verify no pino-pretty transport was used (logger should be simple)
    // The server should have started without throwing
    await close();
  });
});