// ============================================================================
// Tests — Stale Application Monitor
// ============================================================================

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../src/core/db/schema.js';
import { createRepositories } from '../src/core/db/repositories.js';
import { checkStaleApplications } from '../src/tracker/stale-monitor.js';
import type { WorkspaceContext } from '../src/core/workspace.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  const migrationsFolder = resolve(__dirname, '../drizzle');
  migrate(db, { migrationsFolder });
  return { sqlite, db };
}

let testDb: ReturnType<typeof createTestDb>;
let repos: ReturnType<typeof createRepositories>;

beforeEach(() => {
  testDb = createTestDb();
  repos = createRepositories(testDb.db, testDb.sqlite);
});

afterEach(() => {
  testDb.sqlite.close();
});

const oneDayMs = 24 * 60 * 60 * 1000;

async function createJob(overrides: Partial<typeof schema.jobs.$inferInsert> = {}) {
  const now = Date.now();
  return await repos.jobsRepo.create({
    source: 'greenhouse',
    externalId: 'ext-' + Math.random().toString(36).slice(2),
    url: 'https://example.com/job/1',
    applyUrl: 'https://example.com/apply/1',
    atsType: 'greenhouse',
    company: 'Test Co',
    companyNormalized: 'test co',
    title: 'Software Engineer',
    track: 'us_remote',
    contractTypesJson: JSON.stringify(['b2b']),
    location: 'Remote',
    remotePolicy: 'remote_us',
    descriptionMd: '# Job',
    dedupHash: 'dedup-' + Math.random().toString(36).slice(2),
    discoveredAt: now,
    ...overrides,
  });
}

async function createApplication(jobId: string, overrides: Partial<{ status: string; lastEventAt: number; appliedAt: number | null }> = {}) {
  const now = Date.now();
  const app = await repos.applicationsRepo.create({
    jobId,
    status: 'applied',
    lastEventAt: now,
    appliedAt: overrides.appliedAt ?? now,
  });
  // Override lastEventAt to simulate an older application (create() always sets now)
  if (overrides.lastEventAt !== undefined) {
    await repos.applicationsRepo.update(app.id, { lastEventAt: overrides.lastEventAt });
  }
  return app;
}

function makeContext(): WorkspaceContext {
  return { db: testDb.db, sqlite: testDb.sqlite } as unknown as WorkspaceContext;
}

describe('checkStaleApplications', () => {
  it('transitions applied applications older than staleAfterDays to no_response', async () => {
    const fifteenDaysAgo = Date.now() - 15 * oneDayMs;

    const job = await createJob();
    const app = await createApplication(job.id, { lastEventAt: fifteenDaysAgo });

    const stats = await checkStaleApplications(makeContext(), { staleAfterDays: 14 });

    expect(stats.scanned).toBe(1);
    expect(stats.transitioned).toBe(1);
    expect(stats.errors).toHaveLength(0);

    const updated = await repos.applicationsRepo.findById(app.id);
    expect(updated?.status).toBe('no_response');
  });

  it('does not transition applied applications within staleAfterDays', async () => {
    const fiveDaysAgo = Date.now() - 5 * oneDayMs;

    const job = await createJob();
    const app = await createApplication(job.id, { lastEventAt: fiveDaysAgo });

    const stats = await checkStaleApplications(makeContext(), { staleAfterDays: 14 });

    expect(stats.scanned).toBe(1);
    expect(stats.transitioned).toBe(0);

    const updated = await repos.applicationsRepo.findById(app.id);
    expect(updated?.status).toBe('applied');
  });

  it('uses default staleAfterDays of 14', async () => {
    const fifteenDaysAgo = Date.now() - 15 * oneDayMs;
    const thirteenDaysAgo = Date.now() - 13 * oneDayMs;

    const job1 = await createJob();
    const job2 = await createJob({ company: 'Other Co', companyNormalized: 'other co', title: 'Dev' });

    await createApplication(job1.id, { lastEventAt: fifteenDaysAgo });
    await createApplication(job2.id, { lastEventAt: thirteenDaysAgo });

    const stats = await checkStaleApplications(makeContext());

    expect(stats.scanned).toBe(2);
    expect(stats.transitioned).toBe(1);
  });

  it('returns 0 scanned when no applied applications exist', async () => {
    const stats = await checkStaleApplications(makeContext());
    expect(stats.scanned).toBe(0);
    expect(stats.transitioned).toBe(0);
  });

  it('collects follow-up suggestions for no_response applications past followUpAfterDays', async () => {
    const tenDaysAgo = Date.now() - 10 * oneDayMs;

    const job = await createJob();
    const app = await repos.applicationsRepo.create({
      jobId: job.id,
      status: 'no_response',
      lastEventAt: Date.now(),
      appliedAt: Date.now() - 20 * oneDayMs,
    });
    await repos.applicationsRepo.update(app.id, { lastEventAt: tenDaysAgo });

    const stats = await checkStaleApplications(makeContext(), { followUpAfterDays: 7 });

    expect(stats.followUps.length).toBe(1);
    expect(stats.followUps[0]?.applicationId).toBe(app.id);
    expect(stats.followUps[0]?.company).toBe('Test Co');
    expect(stats.followUps[0]?.reason).toContain('following up');
  });

  it('collects follow-up suggestions for interviewing applications past interviewFollowUpAfterDays', async () => {
    const tenDaysAgo = Date.now() - 10 * oneDayMs;

    const job = await createJob();
    const app = await repos.applicationsRepo.create({
      jobId: job.id,
      status: 'interviewing',
      lastEventAt: Date.now(),
      appliedAt: Date.now() - 15 * oneDayMs,
    });
    await repos.applicationsRepo.update(app.id, { lastEventAt: tenDaysAgo });

    const stats = await checkStaleApplications(makeContext(), { interviewFollowUpAfterDays: 7 });

    const interviewingFollowUps = stats.followUps.filter(f => f.status === 'interviewing');
    expect(interviewingFollowUps.length).toBe(1);
    expect(interviewingFollowUps[0]?.reason).toContain('checking in');
  });

  it('does not suggest follow-up for recent no_response applications', async () => {
    const twoDaysAgo = Date.now() - 2 * oneDayMs;

    const job = await createJob();
    const app = await repos.applicationsRepo.create({
      jobId: job.id,
      status: 'no_response',
      lastEventAt: Date.now(),
      appliedAt: Date.now() - 10 * oneDayMs,
    });
    await repos.applicationsRepo.update(app.id, { lastEventAt: twoDaysAgo });

    const stats = await checkStaleApplications(makeContext(), { followUpAfterDays: 7 });
    expect(stats.followUps.length).toBe(0);
  });
});
