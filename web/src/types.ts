export interface Job {
  id: string;
  source: string;
  externalId: string | null;
  url: string;
  applyUrl: string;
  atsType: string;
  company: string;
  companyNormalized: string;
  title: string;
  track: 'us_remote' | 'pl_eu_english';
  contractTypes: string[];
  location: string | null;
  remotePolicy: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  descriptionMd: string;
  dedupHash: string;
  discoveredAt: number;
  evaluation: JobEvaluation | null;
  application: JobApplication | null;
}

export interface JobEvaluation {
  id: string;
  jobId: string;
  eligibilityVerdict: 'pass' | 'borderline' | 'reject';
  disqualificationReasons: string[];
  score: number;
  rubric: {
    skills: number;
    seniority: number;
    domain: number;
    contractFit: number;
    timezoneFit: number;
  };
  rationale: string;
  evaluatedAt: number;
}

export interface JobApplication {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  resumeTypPath: string | null;
  resumePdfPath: string | null;
  coverLetterPath: string | null;
  factCheckJson: string | null;
  submittedAnswersJson: string | null;
  receiptScreenshotPath: string | null;
  needsReviewReason: string | null;
  needsReviewPayloadJson: string | null;
  notes: string | null;
  appliedAt: number | null;
  lastEventAt: number;
  submittedAnswers: Record<string, string>;
  needsReviewPayload: Record<string, unknown>;
  factCheck: Record<string, unknown>;
}

export type ApplicationStatus =
  | 'discovered'
  | 'rejected_by_filter'
  | 'shortlisted'
  | 'tailored'
  | 'applying'
  | 'applied'
  | 'no_response'
  | 'interviewing'
  | 'offer'
  | 'rejected'
  | 'withdrawn'
  | 'needs_review'
  | 'skipped';

export interface ApplicationEvent {
  id: string;
  applicationId: string;
  eventType: string;
  source: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface Workspace {
  id: string;
  name: string;
  region: 'us' | 'eu' | 'global';
  isExample: boolean;
  stats: {
    totalJobs: number;
    jobsByTrack: Record<string, number>;
    totalApplications: number;
    applicationsByStatus: Record<string, number>;
    recentRuns: Array<{
      id: string;
      mode: string;
      startedAt: number;
      finishedAt: number | null;
      error: string | null;
    }>;
  };
}

export interface PublicMetrics {
  funnel: {
    jobsDiscovered: number;
    applicationsCreated: number;
  };
  byStatus: Record<string, number>;
  byTrack: Record<string, number>;
  totalRuns: number;
  totalLLMTokens: number;
  totalLLMCostUsd: number;
  workspaceCount: number;
  generatedAt: string;
}

export interface PaginatedJobsResponse {
  jobs: Job[];
  total: number;
  limit: number;
  offset: number;
}

export interface PatchApplicationBody {
  status: ApplicationStatus;
  notes?: string;
}

/**
 * A single pending question from a needs_review application payload.
 * Mirrors src/applier/types.ts PendingQuestion.
 */
export interface PendingQuestion {
  fieldRef: string;
  fieldLabel: string;
  question: string;
  fieldType: string;
  required: boolean;
  options?: string[];
}

/**
 * A needs_review application enriched with job info and parsed payload,
 * returned by GET /api/workspaces/:ws/review-queue.
 */
export interface ReviewQueueItem {
  id: string;
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  track: 'us_remote' | 'pl_eu_english';
  status: ApplicationStatus;
  reason: string | null;
  screenshotPath: string | null;
  pendingQuestions: PendingQuestion[];
  lastEventAt: number;
}
