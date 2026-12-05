import { ulid } from 'ulid';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { getDb, getSqlite, type DbHandle } from './index.js';
import type Database from 'better-sqlite3';
import * as schema from './schema.js';

// ============================================================================
// Type Aliases
// ============================================================================

type Job = schema.Job;
type NewJob = schema.NewJob;
type Evaluation = schema.Evaluation;
type NewEvaluation = schema.NewEvaluation;
type Application = schema.Application;
type NewApplication = schema.NewApplication;
type ApplicationStatus = schema.ApplicationStatus;
type ApplicationEvent = schema.ApplicationEvent;
type NewApplicationEvent = schema.NewApplicationEvent;
type ApplicationEventType = schema.ApplicationEventType;
type ApplicationEventSource = schema.ApplicationEventSource;
type Email = schema.Email;
type NewEmail = schema.NewEmail;
type QAMemory = schema.QAMemory;
type NewQAMemory = schema.NewQAMemory;
type Run = schema.Run;
type NewRun = schema.NewRun;

// ============================================================================
// State Machine Definition
// ============================================================================

const VALID_TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  discovered: ['rejected_by_filter', 'shortlisted'],
  rejected_by_filter: [],
  shortlisted: ['tailored', 'skipped', 'withdrawn'],
  tailored: ['applying', 'skipped', 'withdrawn'],
  applying: ['applied', 'needs_review'],
  applied: ['no_response', 'interviewing', 'rejected', 'withdrawn'],
  no_response: ['interviewing', 'rejected', 'withdrawn'],
  interviewing: ['offer', 'rejected', 'withdrawn'],
  offer: [],
  rejected: [],
  withdrawn: [],
  needs_review: ['applying', 'applied', 'skipped'],
  skipped: [],
};

/**
 * Check if a status transition is valid.
 */
export function isValidTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Get all valid next states for a given status.
 */
export function getValidNextStatuses(status: ApplicationStatus): ApplicationStatus[] {
  return VALID_TRANSITIONS[status] ?? [];
}

// ============================================================================
// ULID Generator
// ============================================================================

function generateId(): string {
  return ulid();
}

// ============================================================================
// Jobs Repository
// ============================================================================

export const jobsRepo = {
  async create(job: Omit<NewJob, 'id'>): Promise<Job> {
    const db = getDb();
    const id = generateId();
    const now = Date.now();
    const newJob: NewJob = { ...job, id };
    await db.insert(schema.jobs).values(newJob);
    return db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get() as Job;
  },

  async upsert(job: Omit<NewJob, 'id'>): Promise<Job> {
    const db = getDb();
    const existing = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.dedupHash, job.dedupHash))
      .get();

    if (existing) {
      await db.update(schema.jobs).set(job).where(eq(schema.jobs.id, existing.id));
      return db.select().from(schema.jobs).where(eq(schema.jobs.id, existing.id)).get() as Job;
    }

    return this.create(job);
  },

  async findById(id: string): Promise<Job | undefined> {
    const db = getDb();
    return db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
  },

  async findByDedupHash(dedupHash: string): Promise<Job | undefined> {
    const db = getDb();
    return db.select().from(schema.jobs).where(eq(schema.jobs.dedupHash, dedupHash)).get();
  },

  async findAll(filters?: {
    track?: 'us_remote' | 'pl_eu_english';
    source?: string;
    companyNormalized?: string;
    limit?: number;
    offset?: number;
  }): Promise<Job[]> {
    const db = getDb();
    const conditions = [];
    if (filters?.track) conditions.push(eq(schema.jobs.track, filters.track));
    if (filters?.source) conditions.push(eq(schema.jobs.source, filters.source as typeof schema.jobs.$inferSelect.source));
    if (filters?.companyNormalized) conditions.push(eq(schema.jobs.companyNormalized, filters.companyNormalized));

    const baseQuery = db.select().from(schema.jobs);
    const whereQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
    const orderedQuery = whereQuery.orderBy(desc(schema.jobs.discoveredAt));
    const limitedQuery = filters?.limit ? orderedQuery.limit(filters.limit) : orderedQuery;
    const offsetQuery = filters?.offset ? limitedQuery.offset(filters.offset) : limitedQuery;

    return offsetQuery.all();
  },

  async count(): Promise<number> {
    const db = getDb();
    const result = await db.select({ count: sql`count(*)` }).from(schema.jobs).get();
    return Number(result?.count ?? 0);
  },
};

// ============================================================================
// Evaluations Repository
// ============================================================================

export const evaluationsRepo = {
  async create(evaluation: Omit<NewEvaluation, 'id'>): Promise<Evaluation> {
    const db = getDb();
    const id = generateId();
    const newEval: NewEvaluation = { ...evaluation, id };
    await db.insert(schema.evaluations).values(newEval);
    return db.select().from(schema.evaluations).where(eq(schema.evaluations.id, id)).get() as Evaluation;
  },

  async upsert(evaluation: Omit<NewEvaluation, 'id'>): Promise<Evaluation> {
    const db = getDb();
    const existing = await db
      .select()
      .from(schema.evaluations)
      .where(eq(schema.evaluations.jobId, evaluation.jobId))
      .get();

    if (existing) {
      await db.update(schema.evaluations).set(evaluation).where(eq(schema.evaluations.id, existing.id));
      return db.select().from(schema.evaluations).where(eq(schema.evaluations.id, existing.id)).get() as Evaluation;
    }

    return this.create(evaluation);
  },

  async findByJobId(jobId: string): Promise<Evaluation | undefined> {
    const db = getDb();
    return db.select().from(schema.evaluations).where(eq(schema.evaluations.jobId, jobId)).get();
  },

  async findPassed(minScore?: number): Promise<Evaluation[]> {
    const db = getDb();
    const conditions = [eq(schema.evaluations.eligibilityVerdict, 'pass')];
    if (minScore !== undefined) {
      conditions.push(gte(schema.evaluations.score, minScore));
    }
    return db
      .select()
      .from(schema.evaluations)
      .where(and(...conditions))
      .orderBy(desc(schema.evaluations.score))
      .all();
  },
};

// ============================================================================
// Applications Repository
// ============================================================================

export const applicationsRepo = {
  async create(application: Omit<NewApplication, 'id'>): Promise<Application> {
    const db = getDb();
    const id = generateId();
    const now = Date.now();
    const newApp: NewApplication = { ...application, id, lastEventAt: now };
    await db.insert(schema.applications).values(newApp);
    return db.select().from(schema.applications).where(eq(schema.applications.id, id)).get() as Application;
  },

  async findById(id: string): Promise<Application | undefined> {
    const db = getDb();
    return db.select().from(schema.applications).where(eq(schema.applications.id, id)).get();
  },

  async findByJobId(jobId: string): Promise<Application | undefined> {
    const db = getDb();
    return db.select().from(schema.applications).where(eq(schema.applications.jobId, jobId)).get();
  },

  async findByStatus(status: ApplicationStatus): Promise<Application[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.applications)
      .where(eq(schema.applications.status, status))
      .orderBy(desc(schema.applications.lastEventAt))
      .all();
  },

  async findAll(filters?: {
    status?: ApplicationStatus;
    limit?: number;
    offset?: number;
  }): Promise<Application[]> {
    const db = getDb();
    const conditions = [];
    if (filters?.status) conditions.push(eq(schema.applications.status, filters.status));

    const baseQuery = db.select().from(schema.applications);
    const whereQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
    const orderedQuery = whereQuery.orderBy(desc(schema.applications.lastEventAt));
    const limitedQuery = filters?.limit ? orderedQuery.limit(filters.limit) : orderedQuery;
    const offsetQuery = filters?.offset ? limitedQuery.offset(filters.offset) : limitedQuery;

    return offsetQuery.all();
  },

  async update(id: string, data: Partial<Omit<Application, 'id' | 'jobId'>>): Promise<Application> {
    const db = getDb();
    await db.update(schema.applications).set(data).where(eq(schema.applications.id, id));
    const updated = await db.select().from(schema.applications).where(eq(schema.applications.id, id)).get();
    if (!updated) throw new Error(`Application ${id} not found`);
    return updated;
  },

  /**
   * Transition application status with validation and automatic event logging.
   * This is the primary way to change application status.
   */
  async transitionStatus(
    applicationId: string,
    newStatus: ApplicationStatus,
    options: {
      eventType?: ApplicationEventType;
      source?: ApplicationEventSource;
      payload?: Record<string, unknown>;
      eventId?: string;
    } = {}
  ): Promise<{ application: Application; event: ApplicationEvent }> {
    const db = getDb();
    const now = Date.now();

    // Get current application
    const current = await db
      .select()
      .from(schema.applications)
      .where(eq(schema.applications.id, applicationId))
      .get();

    if (!current) {
      throw new Error(`Application ${applicationId} not found`);
    }

    // Validate transition
    if (!isValidTransition(current.status, newStatus)) {
      throw new Error(
        `Invalid status transition: ${current.status} -> ${newStatus}. Valid: ${getValidNextStatuses(current.status).join(', ')}`
      );
    }

    // Determine event type based on transition
    const eventType = options.eventType ?? inferEventType(current.status, newStatus);
    const source = options.source ?? 'pipeline';

    // Prepare payload
    const payload = {
      fromStatus: current.status,
      toStatus: newStatus,
      ...options.payload,
    };

    const eventId = options.eventId ?? generateId();
    const event: NewApplicationEvent = {
      id: eventId,
      applicationId,
      eventType,
      source,
      payloadJson: JSON.stringify(payload),
      createdAt: now,
    };

    // Transaction: update application + insert event using raw SQLite transaction
    const sqlite = getSqlite();
    if (!sqlite) {
      throw new Error('SQLite instance not available');
    }

    let updatedApp: Application | undefined;
    let createdEvent: ApplicationEvent | undefined;

    sqlite.transaction(() => {
      // Update application status and lastEventAt
      db.update(schema.applications)
        .set({ status: newStatus, lastEventAt: now })
        .where(eq(schema.applications.id, applicationId))
        .run();

      // Insert event
      db.insert(schema.applicationEvents).values(event).run();

      // Return updated application and event
      updatedApp = db
        .select()
        .from(schema.applications)
        .where(eq(schema.applications.id, applicationId))
        .get() as Application;

      createdEvent = db
        .select()
        .from(schema.applicationEvents)
        .where(eq(schema.applicationEvents.id, eventId))
        .get() as ApplicationEvent;
    })();

    if (!updatedApp || !createdEvent) {
      throw new Error('Transaction failed to return updated application or event');
    }

    return { application: updatedApp, event: createdEvent };
  },

  async countByStatus(status: ApplicationStatus): Promise<number> {
    const db = getDb();
    const result = await db
      .select({ count: sql`count(*)` })
      .from(schema.applications)
      .where(eq(schema.applications.status, status))
      .get();
    return Number(result?.count ?? 0);
  },
};

/**
 * Infer event type from status transition.
 */
function inferEventType(from: ApplicationStatus, to: ApplicationStatus): ApplicationEventType {
  if (from === 'discovered' && to === 'rejected_by_filter') return 'status_changed';
  if (from === 'discovered' && to === 'shortlisted') return 'status_changed';
  if (from === 'shortlisted' && to === 'tailored') return 'tailored';
  if (from === 'tailored' && to === 'applying') return 'apply_attempt';
  if (from === 'applying' && to === 'applied') return 'apply_attempt';
  if (from === 'applying' && to === 'needs_review') return 'needs_review';
  if (from === 'applied' && ['no_response', 'interviewing', 'rejected', 'withdrawn'].includes(to)) return 'status_changed';
  if (from === 'interviewing' && ['offer', 'rejected', 'withdrawn'].includes(to)) return 'status_changed';
  if (from === 'needs_review' && ['applying', 'applied', 'skipped'].includes(to)) return 'status_changed';
  if (to === 'needs_review') return 'needs_review';
  return 'status_changed';
}

// ============================================================================
// Application Events Repository
// ============================================================================

export const applicationEventsRepo = {
  async create(event: Omit<NewApplicationEvent, 'id'>): Promise<ApplicationEvent> {
    const db = getDb();
    const id = generateId();
    const newEvent: NewApplicationEvent = { ...event, id };
    await db.insert(schema.applicationEvents).values(newEvent);
    return db.select().from(schema.applicationEvents).where(eq(schema.applicationEvents.id, id)).get() as ApplicationEvent;
  },

  async findByApplicationId(applicationId: string): Promise<ApplicationEvent[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.applicationEvents)
      .where(eq(schema.applicationEvents.applicationId, applicationId))
      .orderBy(schema.applicationEvents.createdAt)
      .all();
  },

  async findRecent(limit = 50): Promise<ApplicationEvent[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.applicationEvents)
      .orderBy(desc(schema.applicationEvents.createdAt))
      .limit(limit)
      .all();
  },
};

// ============================================================================
// Emails Repository
// ============================================================================

export const emailsRepo = {
  async create(email: Omit<NewEmail, 'id'>): Promise<Email> {
    const db = getDb();
    const id = generateId();
    const newEmail: NewEmail = { ...email, id };
    await db.insert(schema.emails).values(newEmail);
    return db.select().from(schema.emails).where(eq(schema.emails.id, id)).get() as Email;
  },

  async upsert(email: Omit<NewEmail, 'id'>): Promise<Email> {
    const db = getDb();
    const existing = await db
      .select()
      .from(schema.emails)
      .where(eq(schema.emails.messageId, email.messageId))
      .get();

    if (existing) {
      await db.update(schema.emails).set(email).where(eq(schema.emails.id, existing.id));
      return db.select().from(schema.emails).where(eq(schema.emails.id, existing.id)).get() as Email;
    }

    return this.create(email);
  },

  async findById(id: string): Promise<Email | undefined> {
    const db = getDb();
    return db.select().from(schema.emails).where(eq(schema.emails.id, id)).get();
  },

  async findByMessageId(messageId: string): Promise<Email | undefined> {
    const db = getDb();
    return db.select().from(schema.emails).where(eq(schema.emails.messageId, messageId)).get();
  },

  async findByApplicationId(applicationId: string): Promise<Email[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.emails)
      .where(eq(schema.emails.matchedApplicationId, applicationId))
      .orderBy(desc(schema.emails.receivedAt))
      .all();
  },

  async findUnmatched(limit = 100): Promise<Email[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.emails)
      .where(sql`${schema.emails.matchedApplicationId} IS NULL`)
      .orderBy(desc(schema.emails.receivedAt))
      .limit(limit)
      .all();
  },

  async findByClassification(classification: schema.EmailClassification): Promise<Email[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.emails)
      .where(eq(schema.emails.classification, classification))
      .orderBy(desc(schema.emails.receivedAt))
      .all();
  },

  async findSince(timestamp: number): Promise<Email[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.emails)
      .where(gte(schema.emails.receivedAt, timestamp))
      .orderBy(desc(schema.emails.receivedAt))
      .all();
  },

  async update(id: string, data: Partial<Omit<Email, 'id'>>): Promise<Email> {
    const db = getDb();
    await db.update(schema.emails).set(data).where(eq(schema.emails.id, id));
    const updated = await db.select().from(schema.emails).where(eq(schema.emails.id, id)).get();
    if (!updated) throw new Error(`Email ${id} not found`);
    return updated as Email;
  },

  async findMaxImapUid(): Promise<number | null> {
    const db = getDb();
    const result = await db
      .select({ maxUid: sql`max(${schema.emails.imapUid})` })
      .from(schema.emails)
      .get();
    const value = result?.maxUid ?? null;
    return value === null ? null : Number(value);
  },
};

// ============================================================================
// QA Memory Repository
// ============================================================================

export const qaMemoryRepo = {
  async create(item: Omit<NewQAMemory, 'id'>): Promise<QAMemory> {
    const db = getDb();
    const id = generateId();
    const newItem: NewQAMemory = { ...item, id };
    await db.insert(schema.qaMemory).values(newItem);
    return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, id)).get() as QAMemory;
  },

  async upsert(item: Omit<NewQAMemory, 'id'>): Promise<QAMemory> {
    const db = getDb();
    const existing = await db
      .select()
      .from(schema.qaMemory)
      .where(eq(schema.qaMemory.normalizedKey, item.normalizedKey))
      .get();

    if (existing) {
      await db.update(schema.qaMemory).set(item).where(eq(schema.qaMemory.id, existing.id));
      return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, existing.id)).get() as QAMemory;
    }

    return this.create(item);
  },

  async findById(id: string): Promise<QAMemory | undefined> {
    const db = getDb();
    return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, id)).get();
  },

  async findByNormalizedKey(key: string): Promise<QAMemory | undefined> {
    const db = getDb();
    return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.normalizedKey, key)).get();
  },

  async findAll(): Promise<QAMemory[]> {
    const db = getDb();
    return db.select().from(schema.qaMemory).orderBy(desc(schema.qaMemory.updatedAt)).all();
  },

  async search(pattern: string): Promise<QAMemory[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.qaMemory)
      .where(sql`${schema.qaMemory.questionPattern} LIKE ${'%' + pattern + '%'}`)
      .orderBy(desc(schema.qaMemory.updatedAt))
      .all();
  },
};

// ============================================================================
// Runs Repository
// ============================================================================

export const runsRepo = {
  async create(run: Omit<NewRun, 'id'>): Promise<Run> {
    const db = getDb();
    const id = generateId();
    const newRun: NewRun = { ...run, id };
    await db.insert(schema.runs).values(newRun);
    return db.select().from(schema.runs).where(eq(schema.runs.id, id)).get() as Run;
  },

  async findById(id: string): Promise<Run | undefined> {
    const db = getDb();
    return db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
  },

  async findRecent(limit = 20): Promise<Run[]> {
    const db = getDb();
    return db
      .select()
      .from(schema.runs)
      .orderBy(desc(schema.runs.startedAt))
      .limit(limit)
      .all();
  },

  async update(id: string, data: Partial<Omit<Run, 'id'>>): Promise<Run> {
    const db = getDb();
    await db.update(schema.runs).set(data).where(eq(schema.runs.id, id));
    const updated = await db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
    if (!updated) throw new Error(`Run ${id} not found`);
    return updated;
  },

  async finish(id: string, stats: Record<string, unknown>, tokensUsed: number, costUsd: number, error?: string): Promise<Run> {
    const now = Date.now();
    return this.update(id, {
      finishedAt: now,
      statsJson: JSON.stringify(stats),
      llmTokensUsed: tokensUsed,
      llmCostUsd: costUsd,
      error: error ?? null,
    });
  },
};

// ============================================================================
// Utility: Get Application with Job and Evaluation
// ============================================================================

export async function getApplicationWithDetails(applicationId: string): Promise<{
  application: Application;
  job: Job;
  evaluation: Evaluation | null;
  events: ApplicationEvent[];
} | null> {
  const db = getDb();

  const application = await applicationsRepo.findById(applicationId);
  if (!application) return null;

  const job = await jobsRepo.findById(application.jobId);
  if (!job) return null;

  const evaluation = await evaluationsRepo.findByJobId(job.id);
  const events = await applicationEventsRepo.findByApplicationId(applicationId);

  return { application, job, evaluation: evaluation ?? null, events };
}

// ============================================================================
// Repository Factory for Workspace-Isolated Database Access
// ============================================================================

/**
 * Create a set of repositories bound to a specific database instance.
 * This enables multi-workspace isolation by avoiding the global singleton getDb().
 */
export function createRepositories(db: ReturnType<typeof drizzle<typeof schema>>, sqlite?: Database.Database) {
  return {
    jobsRepo: {
      async create(job: Omit<NewJob, 'id'>): Promise<Job> {
        const id = generateId();
        const newJob: NewJob = { ...job, id };
        await db.insert(schema.jobs).values(newJob);
        return db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get() as Job;
      },

      async upsert(job: Omit<NewJob, 'id'>): Promise<Job> {
        const existing = await db
          .select()
          .from(schema.jobs)
          .where(eq(schema.jobs.dedupHash, job.dedupHash))
          .get();

        if (existing) {
          await db.update(schema.jobs).set(job).where(eq(schema.jobs.id, existing.id));
          return db.select().from(schema.jobs).where(eq(schema.jobs.id, existing.id)).get() as Job;
        }

        return this.create(job);
      },

      async findById(id: string): Promise<Job | undefined> {
        return db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
      },

      async findByDedupHash(dedupHash: string): Promise<Job | undefined> {
        return db.select().from(schema.jobs).where(eq(schema.jobs.dedupHash, dedupHash)).get();
      },

      async findAll(filters?: {
        track?: 'us_remote' | 'pl_eu_english';
        source?: string;
        companyNormalized?: string;
        limit?: number;
        offset?: number;
      }): Promise<Job[]> {
        const conditions = [];
        if (filters?.track) conditions.push(eq(schema.jobs.track, filters.track));
        if (filters?.source) conditions.push(eq(schema.jobs.source, filters.source as typeof schema.jobs.$inferSelect.source));
        if (filters?.companyNormalized) conditions.push(eq(schema.jobs.companyNormalized, filters.companyNormalized));

        const baseQuery = db.select().from(schema.jobs);
        const whereQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
        const orderedQuery = whereQuery.orderBy(desc(schema.jobs.discoveredAt));
        const limitedQuery = filters?.limit ? orderedQuery.limit(filters.limit) : orderedQuery;
        const offsetQuery = filters?.offset ? limitedQuery.offset(filters.offset) : limitedQuery;

        return offsetQuery.all();
      },

      async count(): Promise<number> {
        const result = await db.select({ count: sql`count(*)` }).from(schema.jobs).get();
        return Number(result?.count ?? 0);
      },
    },

    evaluationsRepo: {
      async create(evaluation: Omit<NewEvaluation, 'id'>): Promise<Evaluation> {
        const id = generateId();
        const newEval: NewEvaluation = { ...evaluation, id };
        await db.insert(schema.evaluations).values(newEval);
        return db.select().from(schema.evaluations).where(eq(schema.evaluations.id, id)).get() as Evaluation;
      },

      async upsert(evaluation: Omit<NewEvaluation, 'id'>): Promise<Evaluation> {
        const existing = await db
          .select()
          .from(schema.evaluations)
          .where(eq(schema.evaluations.jobId, evaluation.jobId))
          .get();

        if (existing) {
          await db.update(schema.evaluations).set(evaluation).where(eq(schema.evaluations.id, existing.id));
          return db.select().from(schema.evaluations).where(eq(schema.evaluations.id, existing.id)).get() as Evaluation;
        }

        return this.create(evaluation);
      },

      async findByJobId(jobId: string): Promise<Evaluation | undefined> {
        return db.select().from(schema.evaluations).where(eq(schema.evaluations.jobId, jobId)).get();
      },

      async findPassed(minScore?: number): Promise<Evaluation[]> {
        const conditions = [eq(schema.evaluations.eligibilityVerdict, 'pass')];
        if (minScore !== undefined) {
          conditions.push(gte(schema.evaluations.score, minScore));
        }
        return db
          .select()
          .from(schema.evaluations)
          .where(and(...conditions))
          .orderBy(desc(schema.evaluations.score))
          .all();
      },
    },

    applicationsRepo: {
      async create(application: Omit<NewApplication, 'id'>): Promise<Application> {
        const id = generateId();
        const now = Date.now();
        const newApp: NewApplication = { ...application, id, lastEventAt: now };
        await db.insert(schema.applications).values(newApp);
        return db.select().from(schema.applications).where(eq(schema.applications.id, id)).get() as Application;
      },

      async findById(id: string): Promise<Application | undefined> {
        return db.select().from(schema.applications).where(eq(schema.applications.id, id)).get();
      },

      async findByJobId(jobId: string): Promise<Application | undefined> {
        return db.select().from(schema.applications).where(eq(schema.applications.jobId, jobId)).get();
      },

      async findByStatus(status: ApplicationStatus): Promise<Application[]> {
        return db
          .select()
          .from(schema.applications)
          .where(eq(schema.applications.status, status))
          .orderBy(desc(schema.applications.lastEventAt))
          .all();
      },

      async findAll(filters?: {
        status?: ApplicationStatus;
        limit?: number;
        offset?: number;
      }): Promise<Application[]> {
        const conditions = [];
        if (filters?.status) conditions.push(eq(schema.applications.status, filters.status));

        const baseQuery = db.select().from(schema.applications);
        const whereQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
        const orderedQuery = whereQuery.orderBy(desc(schema.applications.lastEventAt));
        const limitedQuery = filters?.limit ? orderedQuery.limit(filters.limit) : orderedQuery;
        const offsetQuery = filters?.offset ? limitedQuery.offset(filters.offset) : limitedQuery;

        return offsetQuery.all();
      },

      async update(id: string, data: Partial<Omit<Application, 'id' | 'jobId'>>): Promise<Application> {
        await db.update(schema.applications).set(data).where(eq(schema.applications.id, id));
        const updated = await db.select().from(schema.applications).where(eq(schema.applications.id, id)).get();
        if (!updated) throw new Error(`Application ${id} not found`);
        return updated;
      },

      async transitionStatus(
        applicationId: string,
        newStatus: ApplicationStatus,
        options: {
          eventType?: ApplicationEventType;
          source?: ApplicationEventSource;
          payload?: Record<string, unknown>;
          eventId?: string;
        } = {}
      ): Promise<{ application: Application; event: ApplicationEvent }> {
        if (!sqlite) {
          throw new Error('transitionStatus requires sqlite instance. Pass sqlite to createRepositories().');
        }
        const now = Date.now();

        // Get current application
        const current = await db
          .select()
          .from(schema.applications)
          .where(eq(schema.applications.id, applicationId))
          .get();

        if (!current) {
          throw new Error(`Application ${applicationId} not found`);
        }

        // Validate transition
        if (!isValidTransition(current.status, newStatus)) {
          throw new Error(
            `Invalid status transition: ${current.status} -> ${newStatus}. Valid: ${getValidNextStatuses(current.status).join(', ')}`
          );
        }

        // Determine event type based on transition
        const eventType = options.eventType ?? inferEventType(current.status, newStatus);
        const source = options.source ?? 'pipeline';

        // Prepare payload
        const payload = {
          fromStatus: current.status,
          toStatus: newStatus,
          ...options.payload,
        };

        const eventId = options.eventId ?? generateId();
        const event: NewApplicationEvent = {
          id: eventId,
          applicationId,
          eventType,
          source,
          payloadJson: JSON.stringify(payload),
          createdAt: now,
        };

        // Transaction: update application + insert event using raw SQLite transaction
        let updatedApp: Application | undefined;
        let createdEvent: ApplicationEvent | undefined;

        sqlite.transaction(() => {
          // Update application status and lastEventAt
          db.update(schema.applications)
            .set({ status: newStatus, lastEventAt: now })
            .where(eq(schema.applications.id, applicationId))
            .run();

          // Insert event
          db.insert(schema.applicationEvents).values(event).run();

          // Return updated application and event
          updatedApp = db
            .select()
            .from(schema.applications)
            .where(eq(schema.applications.id, applicationId))
            .get() as Application;

          createdEvent = db
            .select()
            .from(schema.applicationEvents)
            .where(eq(schema.applicationEvents.id, eventId))
            .get() as ApplicationEvent;
        })();

        if (!updatedApp || !createdEvent) {
          throw new Error('Transaction failed to return updated application or event');
        }

        return { application: updatedApp, event: createdEvent };
      },

      async countByStatus(status: ApplicationStatus): Promise<number> {
        const result = await db
          .select({ count: sql`count(*)` })
          .from(schema.applications)
          .where(eq(schema.applications.status, status))
          .get();
        return Number(result?.count ?? 0);
      },
    },

    applicationEventsRepo: {
      async create(event: Omit<NewApplicationEvent, 'id'>): Promise<ApplicationEvent> {
        const id = generateId();
        const newEvent: NewApplicationEvent = { ...event, id };
        await db.insert(schema.applicationEvents).values(newEvent);
        return db.select().from(schema.applicationEvents).where(eq(schema.applicationEvents.id, id)).get() as ApplicationEvent;
      },

      async findByApplicationId(applicationId: string): Promise<ApplicationEvent[]> {
        return db
          .select()
          .from(schema.applicationEvents)
          .where(eq(schema.applicationEvents.applicationId, applicationId))
          .orderBy(schema.applicationEvents.createdAt)
          .all();
      },

      async findRecent(limit = 50): Promise<ApplicationEvent[]> {
        return db
          .select()
          .from(schema.applicationEvents)
          .orderBy(desc(schema.applicationEvents.createdAt))
          .limit(limit)
          .all();
      },
    },

    emailsRepo: {
      async create(email: Omit<NewEmail, 'id'>): Promise<Email> {
        const id = generateId();
        const newEmail: NewEmail = { ...email, id };
        await db.insert(schema.emails).values(newEmail);
        return db.select().from(schema.emails).where(eq(schema.emails.id, id)).get() as Email;
      },

      async upsert(email: Omit<NewEmail, 'id'>): Promise<Email> {
        const existing = await db
          .select()
          .from(schema.emails)
          .where(eq(schema.emails.messageId, email.messageId))
          .get();

        if (existing) {
          await db.update(schema.emails).set(email).where(eq(schema.emails.id, existing.id));
          return db.select().from(schema.emails).where(eq(schema.emails.id, existing.id)).get() as Email;
        }

        return this.create(email);
      },

      async findById(id: string): Promise<Email | undefined> {
        return db.select().from(schema.emails).where(eq(schema.emails.id, id)).get();
      },

      async findByMessageId(messageId: string): Promise<Email | undefined> {
        return db.select().from(schema.emails).where(eq(schema.emails.messageId, messageId)).get();
      },

      async findByApplicationId(applicationId: string): Promise<Email[]> {
        return db
          .select()
          .from(schema.emails)
          .where(eq(schema.emails.matchedApplicationId, applicationId))
          .orderBy(desc(schema.emails.receivedAt))
          .all();
      },

      async findUnmatched(limit = 100): Promise<Email[]> {
        return db
          .select()
          .from(schema.emails)
          .where(sql`${schema.emails.matchedApplicationId} IS NULL`)
          .orderBy(desc(schema.emails.receivedAt))
          .limit(limit)
          .all();
      },

      async findByClassification(classification: schema.EmailClassification): Promise<Email[]> {
        return db
          .select()
          .from(schema.emails)
          .where(eq(schema.emails.classification, classification))
          .orderBy(desc(schema.emails.receivedAt))
          .all();
      },

      async findSince(timestamp: number): Promise<Email[]> {
        return db
          .select()
          .from(schema.emails)
          .where(gte(schema.emails.receivedAt, timestamp))
          .orderBy(desc(schema.emails.receivedAt))
          .all();
      },

      async update(id: string, data: Partial<Omit<Email, 'id'>>): Promise<Email> {
        await db.update(schema.emails).set(data).where(eq(schema.emails.id, id));
        const updated = await db.select().from(schema.emails).where(eq(schema.emails.id, id)).get();
        if (!updated) throw new Error(`Email ${id} not found`);
        return updated as Email;
      },

      async findMaxImapUid(): Promise<number | null> {
        const result = await db
          .select({ maxUid: sql`max(${schema.emails.imapUid})` })
          .from(schema.emails)
          .get();
        const value = result?.maxUid ?? null;
        return value === null ? null : Number(value);
      },
    },

    qaMemoryRepo: {
      async create(item: Omit<NewQAMemory, 'id'>): Promise<QAMemory> {
        const id = generateId();
        const newItem: NewQAMemory = { ...item, id };
        await db.insert(schema.qaMemory).values(newItem);
        return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, id)).get() as QAMemory;
      },

      async upsert(item: Omit<NewQAMemory, 'id'>): Promise<QAMemory> {
        const existing = await db
          .select()
          .from(schema.qaMemory)
          .where(eq(schema.qaMemory.normalizedKey, item.normalizedKey))
          .get();

        if (existing) {
          await db.update(schema.qaMemory).set(item).where(eq(schema.qaMemory.id, existing.id));
          return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, existing.id)).get() as QAMemory;
        }

        return this.create(item);
      },

      async findById(id: string): Promise<QAMemory | undefined> {
        return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.id, id)).get();
      },

      async findByNormalizedKey(key: string): Promise<QAMemory | undefined> {
        return db.select().from(schema.qaMemory).where(eq(schema.qaMemory.normalizedKey, key)).get();
      },

      async findAll(): Promise<QAMemory[]> {
        return db.select().from(schema.qaMemory).orderBy(desc(schema.qaMemory.updatedAt)).all();
      },

      async search(pattern: string): Promise<QAMemory[]> {
        return db
          .select()
          .from(schema.qaMemory)
          .where(sql`${schema.qaMemory.questionPattern} LIKE ${'%' + pattern + '%'}`)
          .orderBy(desc(schema.qaMemory.updatedAt))
          .all();
      },
    },

    runsRepo: {
      async create(run: Omit<NewRun, 'id'>): Promise<Run> {
        const id = generateId();
        const newRun: NewRun = { ...run, id };
        await db.insert(schema.runs).values(newRun);
        return db.select().from(schema.runs).where(eq(schema.runs.id, id)).get() as Run;
      },

      async findById(id: string): Promise<Run | undefined> {
        return db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
      },

      async findRecent(limit = 20): Promise<Run[]> {
        return db
          .select()
          .from(schema.runs)
          .orderBy(desc(schema.runs.startedAt))
          .limit(limit)
          .all();
      },

      async update(id: string, data: Partial<Omit<Run, 'id'>>): Promise<Run> {
        await db.update(schema.runs).set(data).where(eq(schema.runs.id, id));
        const updated = await db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
        if (!updated) throw new Error(`Run ${id} not found`);
        return updated;
      },

      async finish(id: string, stats: Record<string, unknown>, tokensUsed: number, costUsd: number, error?: string): Promise<Run> {
        const now = Date.now();
        return this.update(id, {
          finishedAt: now,
          statsJson: JSON.stringify(stats),
          llmTokensUsed: tokensUsed,
          llmCostUsd: costUsd,
          error: error ?? null,
        });
      },
    },
  };
}