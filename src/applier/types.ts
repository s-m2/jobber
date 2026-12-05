// ============================================================================
// Applier Module — Shared Types
// ============================================================================

import { z } from 'zod';
import type { CandidateProfile } from '../core/profile-parser.js';
import type { Preferences, QAMemoryItemSchema } from '../core/config.js';
import type { QAMemory } from '../core/db/schema.js';

export type QAMemoryItem = z.infer<typeof QAMemoryItemSchema>;

/**
 * An ARIA snapshot element returned by the camofox-browser `/snapshot` endpoint.
 */
export interface AriaElement {
  /** Element reference, e.g. "e1" — used by click/type/upload calls. */
  ref: string;
  /** ARIA role (e.g. "textbox", "combobox", "button", "checkbox"). */
  role: string;
  /** Accessible name / visible label. */
  name: string;
  /** Current input value, if any. */
  value?: string;
  /** HTML input type (e.g. "text", "email", "tel", "file"). */
  type?: string;
  /** Whether the field is required. */
  required?: boolean;
  /** Select / radio / checkbox options. */
  options?: string[];
}

/**
 * ARIA snapshot for a page/tab.
 */
export interface AriaSnapshot {
  tabId: string;
  url: string;
  title: string;
  elements: AriaElement[];
}

/**
 * A single resolved form-field mapping: field -> answer + where it came from.
 */
export interface FormMapping {
  fieldRef: string;
  fieldLabel: string;
  answer: string;
  /** Where the answer was resolved from. */
  source: 'profile' | 'preferences' | 'qaMemory' | 'skipped';
  /** Whether a non-empty answer was found. */
  resolved: boolean;
}

/**
 * A required field that could not be resolved from any known source.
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
 * Result of running the form engine over an ARIA snapshot.
 */
export interface FormEngineResult {
  mappings: FormMapping[];
  pendingQuestions: PendingQuestion[];
  /** True when every required field was resolved. */
  fullyResolved: boolean;
}

/**
 * Context passed into an apply attempt.
 */
export interface ApplyContext {
  workspaceId: string;
  jobId: string;
  applicationId: string;
  company: string;
  /** The job's apply URL (the page to navigate to). */
  applyUrl: string;
  /** Directory for saving screenshots / artifacts for this workspace. */
  artifactsDir: string;
  /** Optional path to the tailored resume PDF. Falls back to `<artifactsDir>/resume.pdf`. */
  resumePdfPath?: string;
  /** Optional path to the cover letter text/markdown file. */
  coverLetterPath?: string;
  /** Whether this is a dry run (fill form, screenshot, stop before submit). */
  dryRun: boolean;
  profile: CandidateProfile;
  preferences: Preferences;
  /** Q&A memory items (preferences + DB, DB takes precedence). */
  qaMemory: QAMemoryItem[];
}

/**
 * Apply outcome, one of: applied / dry_run_ok / needs_review / failed.
 */
export type ApplyResult =
  | { outcome: 'applied'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'dry_run_ok'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'needs_review'; reason: string; screenshotPath?: string; pendingQuestions?: PendingQuestion[] }
  | { outcome: 'failed'; error: string };

/**
 * Safety evaluation result.
 */
export interface SafetyResult {
  /** Whether the apply may proceed. */
  allowed: boolean;
  /** Effective dry-run setting (true when preferences default or a blocker forces review). */
  dryRun: boolean;
  /** Human-readable reason when not allowed or needs review. */
  reason?: string;
  /** Whether the application needs human review. */
  needsReview: boolean;
  /** Pending questions when needsReview is true. */
  pendingQuestions?: PendingQuestion[];
}

/**
 * Normalized contact answers derived from a profile, keyed by field kind.
 */
export interface ProfileAnswers {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
}

// Re-export types used across the applier layer.
export type { CandidateProfile, Preferences, QAMemory };
