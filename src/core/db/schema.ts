import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// ============================================================================
// Jobs Table
// ============================================================================

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  source: text('source', {
    enum: [
      'justjoin',
      'nofluffjobs',
      'greenhouse',
      'lever',
      'ashby',
      'hn_hiring',
      'remotive',
      'wwr',
      'himalayas',
      'dice',
      'linkedin',
      'indeed',
    ],
  }).notNull(),
  externalId: text('external_id'),
  url: text('url').notNull(),
  applyUrl: text('apply_url').notNull(),
  atsType: text('ats_type', {
    enum: [
      'greenhouse',
      'lever',
      'ashby',
      'justjoin',
      'nofluffjobs',
      'dice',
      'workday',
      'linkedin_easy',
      'generic',
    ],
  }).notNull(),
  company: text('company').notNull(),
  companyNormalized: text('company_normalized').notNull(),
  title: text('title').notNull(),
  track: text('track', { enum: ['us_remote', 'pl_eu_english'] }).notNull(),
  contractTypesJson: text('contract_types_json').notNull(),
  location: text('location'),
  remotePolicy: text('remote_policy', {
    enum: [
      'remote_global',
      'remote_us',
      'remote_eu',
      'remote_pl',
      'hybrid',
      'onsite',
      'unknown',
    ],
  }).notNull(),
  salaryMin: integer('salary_min'),
  salaryMax: integer('salary_max'),
  salaryCurrency: text('salary_currency'),
  descriptionMd: text('description_md').notNull(),
  dedupHash: text('dedup_hash').notNull(),
  discoveredAt: integer('discovered_at').notNull(),
}, (table) => ({
  dedupHashUnique: uniqueIndex('jobs_dedup_hash_unique').on(table.dedupHash),
  companyNormalizedIdx: index('jobs_company_normalized_idx').on(table.companyNormalized),
}));

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;

// ============================================================================
// Evaluations Table
// ============================================================================

export const evaluations = sqliteTable('evaluations', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .references(() => jobs.id, { onDelete: 'cascade' }),
  eligibilityVerdict: text('eligibility_verdict', {
    enum: ['pass', 'borderline', 'reject'],
  }).notNull(),
  disqualificationReasonsJson: text('disqualification_reasons_json').notNull(),
  score: integer('score').notNull(),
  rubricJson: text('rubric_json').notNull(),
  rationale: text('rationale').notNull(),
  evaluatedAt: integer('evaluated_at').notNull(),
}, (table) => ({
  jobIdUnique: uniqueIndex('evaluations_job_id_unique').on(table.jobId),
}));

export type Evaluation = typeof evaluations.$inferSelect;
export type NewEvaluation = typeof evaluations.$inferInsert;

// ============================================================================
// Applications Table
// ============================================================================

export const applicationStatusEnum = [
  'discovered',
  'rejected_by_filter',
  'shortlisted',
  'tailored',
  'applying',
  'applied',
  'no_response',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
  'needs_review',
  'skipped',
] as const;

export const applications = sqliteTable('applications', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .references(() => jobs.id, { onDelete: 'cascade' }),
  status: text('status', { enum: applicationStatusEnum }).notNull(),
  resumeTypPath: text('resume_typ_path'),
  resumePdfPath: text('resume_pdf_path'),
  coverLetterPath: text('cover_letter_path'),
  factCheckJson: text('fact_check_json'),
  submittedAnswersJson: text('submitted_answers_json'),
  receiptScreenshotPath: text('receipt_screenshot_path'),
  needsReviewReason: text('needs_review_reason'),
  needsReviewPayloadJson: text('needs_review_payload_json'),
  notes: text('notes'),
  appliedAt: integer('applied_at'),
  lastEventAt: integer('last_event_at').notNull(),
}, (table) => ({
  jobIdUnique: uniqueIndex('applications_job_id_unique').on(table.jobId),
}));

export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type ApplicationStatus = (typeof applicationStatusEnum)[number];

// ============================================================================
// Application Events Table
// ============================================================================

export const applicationEventTypeEnum = [
  'status_changed',
  'tailored',
  'apply_attempt',
  'needs_review',
  'email_received',
  'note_added',
  'error',
] as const;

export const applicationEventSourceEnum = [
  'pipeline',
  'applier',
  'email_sync',
  'user',
] as const;

export const applicationEvents = sqliteTable('application_events', {
  id: text('id').primaryKey(),
  applicationId: text('application_id')
    .notNull()
    .references(() => applications.id, { onDelete: 'cascade' }),
  eventType: text('event_type', { enum: applicationEventTypeEnum }).notNull(),
  source: text('source', { enum: applicationEventSourceEnum }).notNull(),
  payloadJson: text('payload_json').notNull(),
  createdAt: integer('created_at').notNull(),
});

export type ApplicationEvent = typeof applicationEvents.$inferSelect;
export type NewApplicationEvent = typeof applicationEvents.$inferInsert;
export type ApplicationEventType = (typeof applicationEventTypeEnum)[number];
export type ApplicationEventSource = (typeof applicationEventSourceEnum)[number];

// ============================================================================
// Emails Table
// ============================================================================

export const emailClassificationEnum = [
  'confirmation',
  'assessment',
  'interview_invite',
  'rejection',
  'recruiter_reply',
  'otp',
  'other',
] as const;

export const emails = sqliteTable('emails', {
  id: text('id').primaryKey(),
  imapUid: integer('imap_uid').notNull(),
  messageId: text('message_id').notNull(),
  fromAddress: text('from_address').notNull(),
  subject: text('subject').notNull(),
  receivedAt: integer('received_at').notNull(),
  classification: text('classification', { enum: emailClassificationEnum }).notNull(),
  matchedApplicationId: text('matched_application_id').references(() => applications.id, {
    onDelete: 'set null',
  }),
  summary: text('summary').notNull(),
}, (table) => ({
  imapUidUnique: uniqueIndex('emails_imap_uid_unique').on(table.imapUid),
  messageIdUnique: uniqueIndex('emails_message_id_unique').on(table.messageId),
}));

export type Email = typeof emails.$inferSelect;
export type NewEmail = typeof emails.$inferInsert;
export type EmailClassification = (typeof emailClassificationEnum)[number];

// ============================================================================
// QA Memory Table
// ============================================================================

export const qaMemory = sqliteTable('qa_memory', {
  id: text('id').primaryKey(),
  questionPattern: text('question_pattern').notNull(),
  normalizedKey: text('normalized_key').notNull(),
  answer: text('answer').notNull(),
  source: text('source', { enum: ['preferences', 'user_review'] }).notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (table) => ({
  normalizedKeyUnique: uniqueIndex('qa_memory_normalized_key_unique').on(table.normalizedKey),
}));

export type QAMemory = typeof qaMemory.$inferSelect;
export type NewQAMemory = typeof qaMemory.$inferInsert;

// ============================================================================
// Runs Table
// ============================================================================

export const runModeEnum = [
  'discover',
  'score',
  'tailor',
  'apply',
  'sync_mail',
  'full',
] as const;

export const runs = sqliteTable('runs', {
  id: text('id').primaryKey(),
  mode: text('mode', { enum: runModeEnum }).notNull(),
  dryRun: integer('dry_run', { mode: 'boolean' }).notNull(),
  startedAt: integer('started_at').notNull(),
  finishedAt: integer('finished_at'),
  statsJson: text('stats_json').notNull(),
  llmTokensUsed: integer('llm_tokens_used').default(0).notNull(),
  llmCostUsd: real('llm_cost_usd').default(0).notNull(),
  error: text('error'),
});

export type Run = typeof runs.$inferSelect;
export type NewRun = typeof runs.$inferInsert;
export type RunMode = (typeof runModeEnum)[number];

// ============================================================================
// All Tables Export
// ============================================================================

export const schema = {
  jobs,
  evaluations,
  applications,
  applicationEvents,
  emails,
  qaMemory,
  runs,
};

export type Schema = typeof schema;

// Re-export jobs table for convenience
export { jobs as jobsTable };