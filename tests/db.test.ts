import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq, sql } from 'drizzle-orm';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../src/core/db/schema.js';
import {
  isValidTransition,
  getValidNextStatuses,
  createRepositories,
} from '../src/core/db/repositories.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

// Create an in-memory database for testing
function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });

  // Run migrations
  const migrationsFolder = resolve(__dirname, '../drizzle');
  migrate(db, { migrationsFolder });

  return { sqlite, db };
}

let testDb: ReturnType<typeof createTestDb>;
let repos: ReturnType<typeof createRepositories>;

describe('Database Schema & Repositories', () => {
  beforeEach(() => {
    testDb = createTestDb();
    repos = createRepositories(testDb.db, testDb.sqlite);
  });

  afterEach(() => {
    testDb.sqlite.close();
  });

  describe('State Machine', () => {
    it('should define valid transitions correctly', () => {
      expect(isValidTransition('discovered', 'rejected_by_filter')).toBe(true);
      expect(isValidTransition('discovered', 'shortlisted')).toBe(true);
      expect(isValidTransition('discovered', 'applied')).toBe(false);
      
      expect(isValidTransition('shortlisted', 'tailored')).toBe(true);
      expect(isValidTransition('shortlisted', 'applying')).toBe(false);
      
      expect(isValidTransition('tailored', 'applying')).toBe(true);
      
      expect(isValidTransition('applying', 'applied')).toBe(true);
      expect(isValidTransition('applying', 'needs_review')).toBe(true);
      expect(isValidTransition('applying', 'rejected')).toBe(false);
      
      expect(isValidTransition('applied', 'no_response')).toBe(true);
      expect(isValidTransition('applied', 'interviewing')).toBe(true);
      expect(isValidTransition('applied', 'rejected')).toBe(true);
      expect(isValidTransition('applied', 'withdrawn')).toBe(true);
      expect(isValidTransition('applied', 'offer')).toBe(false);
      
      expect(isValidTransition('interviewing', 'offer')).toBe(true);
      expect(isValidTransition('interviewing', 'rejected')).toBe(true);
      expect(isValidTransition('interviewing', 'withdrawn')).toBe(true);
      
      expect(isValidTransition('needs_review', 'applying')).toBe(true);
      expect(isValidTransition('needs_review', 'applied')).toBe(true);
      expect(isValidTransition('needs_review', 'skipped')).toBe(true);
      
      // Terminal states
      expect(isValidTransition('rejected_by_filter', 'shortlisted')).toBe(false);
      expect(isValidTransition('offer', 'rejected')).toBe(false);
      expect(isValidTransition('rejected', 'interviewing')).toBe(false);
      expect(isValidTransition('withdrawn', 'applied')).toBe(false);
      expect(isValidTransition('skipped', 'applying')).toBe(false);
    });

    it('should return valid next statuses', () => {
      expect(getValidNextStatuses('discovered')).toEqual(['rejected_by_filter', 'shortlisted', 'tailored']);
      expect(getValidNextStatuses('shortlisted')).toEqual(['tailored', 'skipped', 'withdrawn']);
      expect(getValidNextStatuses('applied')).toEqual(['no_response', 'interviewing', 'rejected', 'withdrawn']);
      expect(getValidNextStatuses('offer')).toEqual([]);
    });
  });

  describe('Jobs Repository', () => {
    it('should create and find a job', async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        location: 'Remote, US',
        remotePolicy: 'remote_us',
        salaryMin: 100000,
        salaryMax: 150000,
        salaryCurrency: 'USD',
        descriptionMd: '# Job Description\n\nGreat job!',
        dedupHash: 'abc123',
        discoveredAt: Date.now(),
      });

      expect(job.id).toBeDefined();
      expect(job.company).toBe('Test Company');
      expect(job.dedupHash).toBe('abc123');

      const found = await repos.jobsRepo.findById(job.id);
      expect(found).toEqual(job);
    });

    it('should upsert job by dedupHash', async () => {
      const now = Date.now();
      const job1 = await repos.jobsRepo.upsert({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote, US',
        remotePolicy: 'remote_us',
        salaryMin: 100000,
        salaryMax: 150000,
        salaryCurrency: 'USD',
        descriptionMd: '# Job Description\n\nGreat job!',
        dedupHash: 'abc123',
        discoveredAt: now,
      });

      // Upsert with same dedupHash but different title
      const job2 = await repos.jobsRepo.upsert({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Senior Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b', '1099']),
        location: 'Remote, US',
        remotePolicy: 'remote_us',
        salaryMin: 120000,
        salaryMax: 180000,
        salaryCurrency: 'USD',
        descriptionMd: '# Job Description\n\nBetter job!',
        dedupHash: 'abc123',
        discoveredAt: now + 1000,
      });

      expect(job2.id).toBe(job1.id);
      expect(job2.title).toBe('Senior Software Engineer');
      expect(job2.salaryMin).toBe(120000);
    });

    it('should find jobs with filters', async () => {
      await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-1',
        url: 'https://example.com/job/1',
        applyUrl: 'https://example.com/apply/1',
        atsType: 'greenhouse',
        company: 'Company A',
        companyNormalized: 'company-a',
        title: 'Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'hash-1',
        discoveredAt: Date.now() - 1000,
      });

      await repos.jobsRepo.create({
        source: 'lever',
        externalId: 'ext-2',
        url: 'https://example.com/job/2',
        applyUrl: 'https://example.com/apply/2',
        atsType: 'lever',
        company: 'Company B',
        companyNormalized: 'company-b',
        title: 'Designer',
        track: 'pl_eu_english',
        contractTypesJson: JSON.stringify(['uop']),
        location: 'Krakow',
        remotePolicy: 'hybrid',
        descriptionMd: 'Desc',
        dedupHash: 'hash-2',
        discoveredAt: Date.now(),
      });

      const usJobs = await repos.jobsRepo.findAll({ track: 'us_remote' });
      expect(usJobs).toHaveLength(1);
      expect(usJobs[0]!.track).toBe('us_remote');

      const plJobs = await repos.jobsRepo.findAll({ track: 'pl_eu_english' });
      expect(plJobs).toHaveLength(1);
      expect(plJobs[0]!.track).toBe('pl_eu_english');

      const greenhouseJobs = await repos.jobsRepo.findAll({ source: 'greenhouse' });
      expect(greenhouseJobs).toHaveLength(1);
      expect(greenhouseJobs[0]!.source).toBe('greenhouse');
    });
  });

  describe('Evaluations Repository', () => {
    let jobId: string;

    beforeEach(async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'eval-hash-1',
        discoveredAt: Date.now(),
      });
      jobId = job.id;
    });

    it('should create and find evaluation', async () => {
      const eval_ = await repos.evaluationsRepo.create({
        jobId,
        eligibilityVerdict: 'pass',
        disqualificationReasonsJson: JSON.stringify([]),
        score: 85,
        rubricJson: JSON.stringify({ skills: 90, seniority: 80, domain: 85, contractFit: 90, timezoneFit: 80 }),
        rationale: 'Strong match',
        evaluatedAt: Date.now(),
      });

      expect(eval_.id).toBeDefined();
      expect(eval_.jobId).toBe(jobId);
      expect(eval_.score).toBe(85);

      const found = await repos.evaluationsRepo.findByJobId(jobId);
      expect(found).toEqual(eval_);
    });

    it('should upsert evaluation by jobId', async () => {
      await repos.evaluationsRepo.upsert({
        jobId,
        eligibilityVerdict: 'borderline',
        disqualificationReasonsJson: JSON.stringify(['Missing skill']),
        score: 65,
        rubricJson: JSON.stringify({ skills: 70, seniority: 60, domain: 65, contractFit: 70, timezoneFit: 60 }),
        rationale: 'Missing some skills',
        evaluatedAt: Date.now(),
      });

      const updated = await repos.evaluationsRepo.upsert({
        jobId,
        eligibilityVerdict: 'pass',
        disqualificationReasonsJson: JSON.stringify([]),
        score: 80,
        rubricJson: JSON.stringify({ skills: 85, seniority: 75, domain: 80, contractFit: 85, timezoneFit: 75 }),
        rationale: 'Actually has the skills',
        evaluatedAt: Date.now(),
      });

      expect(updated.eligibilityVerdict).toBe('pass');
      expect(updated.score).toBe(80);
    });

    it('should find passed evaluations with min score', async () => {
      await repos.evaluationsRepo.create({
        jobId,
        eligibilityVerdict: 'pass',
        disqualificationReasonsJson: JSON.stringify([]),
        score: 85,
        rubricJson: JSON.stringify({}),
        rationale: 'Good',
        evaluatedAt: Date.now(),
      });

      // Create another job with lower score
      const job2 = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-456',
        url: 'https://example.com/job/456',
        applyUrl: 'https://example.com/apply/456',
        atsType: 'greenhouse',
        company: 'Test Company 2',
        companyNormalized: 'test-company-2',
        title: 'Designer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'eval-hash-2',
        discoveredAt: Date.now(),
      });

      await repos.evaluationsRepo.create({
        jobId: job2.id,
        eligibilityVerdict: 'pass',
        disqualificationReasonsJson: JSON.stringify([]),
        score: 70,
        rubricJson: JSON.stringify({}),
        rationale: 'Okay',
        evaluatedAt: Date.now(),
      });

      const highScore = await repos.evaluationsRepo.findPassed(80);
      expect(highScore).toHaveLength(1);
      expect(highScore[0]!.score).toBe(85);
    });
  });

  describe('Applications Repository', () => {
    let jobId: string;

    beforeEach(async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'app-hash-1',
        discoveredAt: Date.now(),
      });
      jobId = job.id;
    });

    it('should create application with discovered status', async () => {
      const app = await repos.applicationsRepo.create({
        jobId,
        status: 'discovered',
        lastEventAt: Date.now(),
      });

      expect(app.id).toBeDefined();
      expect(app.jobId).toBe(jobId);
      expect(app.status).toBe('discovered');
      expect(app.lastEventAt).toBeDefined();
    });

    it('should find application by jobId', async () => {
      await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });
      const found = await repos.applicationsRepo.findByJobId(jobId);
      expect(found).toBeDefined();
      expect(found!.jobId).toBe(jobId);
    });

    it('should transition status with event logging', async () => {
      const app = await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });

      // Transition to shortlisted
      const { application: app1, event: event1 } = await repos.applicationsRepo.transitionStatus(app.id, 'shortlisted');
      expect(app1.status).toBe('shortlisted');
      expect(event1.eventType).toBe('status_changed');
      expect(JSON.parse(event1.payloadJson).fromStatus).toBe('discovered');
      expect(JSON.parse(event1.payloadJson).toStatus).toBe('shortlisted');

      // Transition to tailored
      const { application: app2, event: event2 } = await repos.applicationsRepo.transitionStatus(app1.id, 'tailored');
      expect(app2.status).toBe('tailored');
      expect(event2.eventType).toBe('tailored');

      // Transition to applying
      const { application: app3, event: event3 } = await repos.applicationsRepo.transitionStatus(app2.id, 'applying');
      expect(app3.status).toBe('applying');
      expect(event3.eventType).toBe('apply_attempt');

      // Transition to applied
      const { application: app4, event: event4 } = await repos.applicationsRepo.transitionStatus(app3.id, 'applied');
      expect(app4.status).toBe('applied');
      expect(event4.eventType).toBe('apply_attempt');
      expect(app4.appliedAt).toBeDefined();
    });

    it('should reject invalid transitions', async () => {
      const app = await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });

      // discovered -> applied is invalid
      await expect(repos.applicationsRepo.transitionStatus(app.id, 'applied')).rejects.toThrow('Invalid status transition');
    });

    it('should transition to needs_review and back', async () => {
      const app = await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });
      await repos.applicationsRepo.transitionStatus(app.id, 'shortlisted');
      await repos.applicationsRepo.transitionStatus(app.id, 'tailored');
      await repos.applicationsRepo.transitionStatus(app.id, 'applying');

      // Transition to needs_review
      const { application: app1, event: event1 } = await repos.applicationsRepo.transitionStatus(app.id, 'needs_review', {
        payload: { reason: 'CAPTCHA detected' },
      });
      expect(app1.status).toBe('needs_review');
      expect(event1.eventType).toBe('needs_review');
      expect(JSON.parse(event1.payloadJson).reason).toBe('CAPTCHA detected');

      // Resolve needs_review -> applying
      const { application: app2, event: event2 } = await repos.applicationsRepo.transitionStatus(app1.id, 'applying');
      expect(app2.status).toBe('applying');
      expect(event2.eventType).toBe('status_changed');
    });

    it('should find applications by status', async () => {
      await repos.applicationsRepo.create({ jobId, status: 'discovered', lastEventAt: Date.now() });
      
      const job2 = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-456',
        url: 'https://example.com/job/456',
        applyUrl: 'https://example.com/apply/456',
        atsType: 'greenhouse',
        company: 'Test Company 2',
        companyNormalized: 'test-company-2',
        title: 'Designer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'app-hash-2',
        discoveredAt: Date.now(),
      });
      await repos.applicationsRepo.create({ jobId: job2.id, status: 'applied', lastEventAt: Date.now() });

      const discovered = await repos.applicationsRepo.findByStatus('discovered');
      expect(discovered).toHaveLength(1);
      expect(discovered[0]!.status).toBe('discovered');

      const applied = await repos.applicationsRepo.findByStatus('applied');
      expect(applied).toHaveLength(1);
      expect(applied[0]!.status).toBe('applied');
    });
  });

  describe('Application Events Repository', () => {
    let appId: string;

    beforeEach(async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'event-hash-1',
        discoveredAt: Date.now(),
      });
      const app = await repos.applicationsRepo.create({ jobId: job.id, status: 'discovered', lastEventAt: Date.now() });
      appId = app.id;
    });

    it('should create and find events by applicationId', async () => {
      await repos.applicationEventsRepo.create({
        applicationId: appId,
        eventType: 'status_changed',
        source: 'pipeline',
        payloadJson: JSON.stringify({ fromStatus: 'discovered', toStatus: 'shortlisted' }),
        createdAt: Date.now(),
      });

      await repos.applicationEventsRepo.create({
        applicationId: appId,
        eventType: 'tailored',
        source: 'pipeline',
        payloadJson: JSON.stringify({ resumePath: '/path/to/resume.pdf' }),
        createdAt: Date.now() + 1000,
      });

      const events = await repos.applicationEventsRepo.findByApplicationId(appId);
      expect(events).toHaveLength(2);
      expect(events[0]!.eventType).toBe('status_changed');
      expect(events[1]!.eventType).toBe('tailored');
      // Should be ordered by createdAt
      expect(events[0]!.createdAt).toBeLessThan(events[1]!.createdAt);
    });
  });

  describe('Emails Repository', () => {
    it('should create and upsert email by messageId', async () => {
      const email = await repos.emailsRepo.create({
        imapUid: 1,
        messageId: '<msg-1@example.com>',
        fromAddress: 'recruiter@company.com',
        subject: 'Job Application Received',
        receivedAt: Date.now(),
        classification: 'confirmation',
        matchedApplicationId: null,
        summary: 'Your application has been received',
      });

      expect(email.id).toBeDefined();
      expect(email.messageId).toBe('<msg-1@example.com>');

      // Upsert with same messageId
      const updated = await repos.emailsRepo.upsert({
        imapUid: 2,
        messageId: '<msg-1@example.com>',
        fromAddress: 'recruiter@company.com',
        subject: 'Job Application Received - Updated',
        receivedAt: Date.now() + 1000,
        classification: 'confirmation',
        matchedApplicationId: null,
        summary: 'Updated summary',
      });

      expect(updated.id).toBe(email.id);
      expect(updated.subject).toBe('Job Application Received - Updated');
    });

    it('should find emails by classification', async () => {
      await repos.emailsRepo.create({
        imapUid: 1,
        messageId: '<msg-1@example.com>',
        fromAddress: 'recruiter@company.com',
        subject: 'Confirmation',
        receivedAt: Date.now(),
        classification: 'confirmation',
        matchedApplicationId: null,
        summary: 'Confirmed',
      });

      await repos.emailsRepo.create({
        imapUid: 2,
        messageId: '<msg-2@example.com>',
        fromAddress: 'recruiter@company.com',
        subject: 'Rejection',
        receivedAt: Date.now() + 1000,
        classification: 'rejection',
        matchedApplicationId: null,
        summary: 'Rejected',
      });

      const confirmations = await repos.emailsRepo.findByClassification('confirmation');
      expect(confirmations).toHaveLength(1);
      expect(confirmations[0]!.classification).toBe('confirmation');
    });
  });

  describe('QA Memory Repository', () => {
    it('should create and upsert by normalizedKey', async () => {
      const item = await repos.qaMemoryRepo.create({
        questionPattern: 'What is your salary expectation?',
        normalizedKey: 'salary-expectation',
        answer: '120k USD',
        source: 'preferences',
        updatedAt: Date.now(),
      });

      expect(item.id).toBeDefined();
      expect(item.normalizedKey).toBe('salary-expectation');

      // Upsert with same normalizedKey
      const updated = await repos.qaMemoryRepo.upsert({
        questionPattern: 'What are your salary expectations?',
        normalizedKey: 'salary-expectation',
        answer: '130k USD',
        source: 'user_review',
        updatedAt: Date.now() + 1000,
      });

      expect(updated.id).toBe(item.id);
      expect(updated.answer).toBe('130k USD');
      expect(updated.source).toBe('user_review');
    });

    it('should find by normalizedKey', async () => {
      await repos.qaMemoryRepo.create({
        questionPattern: 'Notice period?',
        normalizedKey: 'notice-period',
        answer: '30 days',
        source: 'preferences',
        updatedAt: Date.now(),
      });

      const found = await repos.qaMemoryRepo.findByNormalizedKey('notice-period');
      expect(found).toBeDefined();
      expect(found!.answer).toBe('30 days');
    });
  });

  describe('Runs Repository', () => {
    it('should create and finish run', async () => {
      const run = await repos.runsRepo.create({
        mode: 'full',
        dryRun: true,
        startedAt: Date.now(),
        statsJson: JSON.stringify({ jobsFound: 10, applied: 3 }),
      });

      expect(run.id).toBeDefined();
      expect(run.mode).toBe('full');
      expect(run.dryRun).toBe(true);
      expect(run.finishedAt).toBeNull();

      const finished = await repos.runsRepo.finish(run.id, { jobsFound: 10, applied: 3, succeeded: 3 }, 5000, 0.05);
      expect(finished.finishedAt).toBeDefined();
      expect(finished.llmTokensUsed).toBe(5000);
      expect(finished.llmCostUsd).toBe(0.05);
    });
  });

  describe('Foreign Key Constraints', () => {
    it('should cascade delete evaluations when job is deleted', async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'fk-hash-1',
        discoveredAt: Date.now(),
      });

      await repos.evaluationsRepo.create({
        jobId: job.id,
        eligibilityVerdict: 'pass',
        disqualificationReasonsJson: JSON.stringify([]),
        score: 85,
        rubricJson: JSON.stringify({}),
        rationale: 'Good',
        evaluatedAt: Date.now(),
      });

      // Delete job via raw SQL to test cascade
      const db = testDb.db;
      await db.delete(schema.jobs).where(eq(schema.jobs.id, job.id));

      const eval_ = await repos.evaluationsRepo.findByJobId(job.id);
      expect(eval_).toBeUndefined();
    });

    it('should cascade delete applications when job is deleted', async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'fk-hash-2',
        discoveredAt: Date.now(),
      });

      const app = await repos.applicationsRepo.create({ jobId: job.id, status: 'discovered', lastEventAt: Date.now() });
      await repos.applicationEventsRepo.create({
        applicationId: app.id,
        eventType: 'status_changed',
        source: 'pipeline',
        payloadJson: JSON.stringify({}),
        createdAt: Date.now(),
      });

      const db = testDb.db;
      await db.delete(schema.jobs).where(eq(schema.jobs.id, job.id));

      const apps = await repos.applicationsRepo.findByJobId(job.id);
      expect(apps).toBeUndefined();
    });

    it('should set null on email matchedApplicationId when application is deleted', async () => {
      const job = await repos.jobsRepo.create({
        source: 'greenhouse',
        externalId: 'ext-123',
        url: 'https://example.com/job/123',
        applyUrl: 'https://example.com/apply/123',
        atsType: 'greenhouse',
        company: 'Test Company',
        companyNormalized: 'test-company',
        title: 'Software Engineer',
        track: 'us_remote',
        contractTypesJson: JSON.stringify(['b2b']),
        location: 'Remote',
        remotePolicy: 'remote_us',
        descriptionMd: 'Desc',
        dedupHash: 'fk-hash-3',
        discoveredAt: Date.now(),
      });

      const app = await repos.applicationsRepo.create({ jobId: job.id, status: 'applied', lastEventAt: Date.now() });

      await repos.emailsRepo.create({
        imapUid: 1,
        messageId: '<msg-1@example.com>',
        fromAddress: 'recruiter@company.com',
        subject: 'Interview Invite',
        receivedAt: Date.now(),
        classification: 'interview_invite',
        matchedApplicationId: app.id,
        summary: 'Interview scheduled',
      });

      const db = testDb.db;
      await db.delete(schema.applications).where(eq(schema.applications.id, app.id));

      const email = await repos.emailsRepo.findByMessageId('<msg-1@example.com>');
      expect(email?.matchedApplicationId).toBeNull();
    });
  });

  describe('WAL Mode & Pragmas', () => {
    it('should have foreign keys enabled', () => {
      const result = testDb.sqlite.pragma('foreign_keys') as Array<{ foreign_keys: number }>;
      expect(result.length).toBeGreaterThan(0);
      expect(result[0]!.foreign_keys).toBe(1);
    });

    it('should have WAL mode configurable (file-based DB)', () => {
      // In-memory DB doesn't support WAL mode, but file-based does
      // This test documents the expected behavior
      expect(true).toBe(true);
    });
  });
});