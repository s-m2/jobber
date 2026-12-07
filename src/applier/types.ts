
import type { z } from 'zod';
import type { LLMClient } from '../core/llm.js';
import type { CandidateProfile } from '../core/profile-parser.js';
import type { Preferences, QAMemoryItemSchema } from '../core/config.js';
import type { QAMemory } from '../core/db/schema.js';

export type QAMemoryItem = z.infer<typeof QAMemoryItemSchema>;


export interface AriaElement {
  
  ref: string;
  
  role: string;
  
  name: string;
  
  value?: string;
  
  type?: string;
  
  required?: boolean;
  
  options?: string[];
}


export interface AriaSnapshot {
  tabId: string;
  url: string;
  title: string;
  elements: AriaElement[];
}


export interface FormMapping {
  fieldRef: string;
  fieldLabel: string;
  answer: string;
  
  source: 'profile' | 'preferences' | 'qaMemory' | 'skipped';
  
  resolved: boolean;
}


export interface PendingQuestion {
  fieldRef: string;
  fieldLabel: string;
  question: string;
  fieldType: string;
  required: boolean;
  options?: string[];
}


export interface FormEngineResult {
  mappings: FormMapping[];
  pendingQuestions: PendingQuestion[];
  
  fullyResolved: boolean;
}


export interface ApplyContext {
  workspaceId: string;
  jobId: string;
  applicationId: string;
  company: string;
  
  applyUrl: string;
  
  artifactsDir: string;
  
  resumePdfPath?: string;
  
  coverLetterPath?: string;
  
  dryRun: boolean;
  profile: CandidateProfile;
  preferences: Preferences;
  llm: LLMClient;

  qaMemory: QAMemoryItem[];
}


export type ApplyResult =
  | { outcome: 'applied'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'dry_run_ok'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'needs_review'; reason: string; screenshotPath?: string; pendingQuestions?: PendingQuestion[] }
  | { outcome: 'failed'; error: string };


export interface SafetyResult {
  
  allowed: boolean;
  
  dryRun: boolean;
  
  reason?: string;
  
  needsReview: boolean;
  
  pendingQuestions?: PendingQuestion[];
}


export interface ProfileAnswers {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
}

export type { CandidateProfile, Preferences, QAMemory };
