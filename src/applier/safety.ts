// ============================================================================
// Applier — Safety Limiter
// ============================================================================
//
// Enforces application safety rails:
//   - maxApplicationsPerDay (daily cap)
//   - companyCooldownDays (per-company cooldown)
//   - dryRun default (stop before Submit unless explicitly disabled)
//   - CAPTCHA / login-wall detection -> needs_review
//
// All functions are pure and take explicit parameters so they can be unit
// tested without a database. `evaluateSafety` ties them together into a
// SafetyResult that the apply pipeline consumes.
// ============================================================================

import type { ApplicationStatus } from '../core/db/schema.js';
import type { PendingQuestion, SafetyResult } from './types.js';

/** Minimal application shape the safety limiter needs. */
export interface ApplicationLike {
  id: string;
  company: string;
  companyNormalized: string;
  status: ApplicationStatus;
  /** Unix ms when the application was submitted (null when not yet applied). */
  appliedAt: number | null;
}

/** Safety configuration (mirrors preferences.yaml `safety`). */
export interface SafetyConfig {
  maxApplicationsPerDay: number;
  companyCooldownDays: number;
  dryRun: boolean;
}

const DEFAULT_CONFIG: SafetyConfig = {
  maxApplicationsPerDay: 10,
  companyCooldownDays: 30,
  dryRun: true,
};

/** Start of today in Unix ms (local time). */
function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** Number of applications submitted today (status 'applied' with appliedAt today). */
export function countApplicationsToday(applications: ApplicationLike[]): number {
  const today = startOfToday();
  return applications.filter(
    (a) => a.status === 'applied' && a.appliedAt !== null && a.appliedAt! >= today
  ).length;
}

/** Result of a daily-cap check. */
export interface DailyCapResult {
  ok: boolean;
  count: number;
  limit: number;
}

/** Check whether applying now would exceed the daily cap. */
export function checkDailyCap(applications: ApplicationLike[], maxPerDay: number): DailyCapResult {
  const count = countApplicationsToday(applications);
  return { ok: count < maxPerDay, count, limit: maxPerDay };
}

/** Result of a company-cooldown check. */
export interface CompanyCooldownResult {
  ok: boolean;
  /** Most recent application to this company, if any. */
  lastApplied?: ApplicationLike;
  /** Days since the most recent application (null when none). */
  daysSince?: number | null;
}

/** Check whether the per-company cooldown has elapsed. */
export function checkCompanyCooldown(
  applications: ApplicationLike[],
  company: string,
  companyNormalized: string,
  cooldownDays: number
): CompanyCooldownResult {
  const normalized = companyNormalized.toLowerCase();
  const sameCompany = applications.filter((a) => a.companyNormalized.toLowerCase() === normalized);

  // Only count applications that were actually submitted.
  const submitted = sameCompany.filter((a) => a.status === 'applied' && a.appliedAt !== null);

  let lastApplied: ApplicationLike | undefined;
  let daysSince: number | null = null;

  if (submitted.length > 0) {
    submitted.sort((a, b) => (b.appliedAt ?? 0) - (a.appliedAt ?? 0));
    const mostRecent = submitted[0]!;
    lastApplied = mostRecent;
    daysSince = Math.floor((Date.now() - mostRecent.appliedAt!) / (1000 * 60 * 60 * 24));
  }

  const ok = !lastApplied || (daysSince !== null && daysSince >= cooldownDays);
  return { ok, lastApplied, daysSince };
}

/** Result of a CAPTCHA / login-wall scan. */
export interface BlockerScanResult {
  isCaptcha: boolean;
  isLoginWall: boolean;
  reason?: string;
}

/** Keywords indicating a CAPTCHA or human-verification challenge. */
const CAPTCHA_KEYWORDS = [
  'captcha',
  'recaptcha',
  'hcaptcha',
  'verify you are human',
  'prove you are not a robot',
  'cloudflare',
  'bot detection',
  'security check',
  'complete the challenge',
];

/** Keywords indicating a login wall (must sign in to proceed). */
const LOGIN_WALL_KEYWORDS = [
  'login',
  'log in',
  'sign in',
  'signin',
  'login wall',
  'sign in to continue',
  'log in to continue',
  'create an account',
  'register to apply',
  'membership required',
];

/**
 * Scan page text (or ARIA snapshot element names/values) for CAPTCHA or
 * login-wall indicators. Returns what was detected, if anything.
 */
export function scanForBlockers(text: string): BlockerScanResult {
  const lower = text.toLowerCase();

  const isCaptcha = CAPTCHA_KEYWORDS.some((k) => lower.includes(k));
  const isLoginWall = LOGIN_WALL_KEYWORDS.some((k) => lower.includes(k));

  let reason: string | undefined;
  if (isCaptcha) {
    reason = 'CAPTCHA or human-verification challenge detected';
  } else if (isLoginWall) {
    reason = 'Login wall detected — application requires sign-in';
  }

  return { isCaptcha, isLoginWall, reason };
}

/**
 * Scan an ARIA snapshot's element names/values for blockers. Useful when the
 * adapter already has a snapshot but not raw page text.
 */
export function scanSnapshotForBlockers(elements: { name?: string; value?: string; role?: string }[]): BlockerScanResult {
  const text = elements
    .map((e) => [e.name, e.value, e.role].filter(Boolean).join(' '))
    .join(' ');
  return scanForBlockers(text);
}

/**
 * Evaluate whether an application attempt is allowed under the safety rails.
 *
 * @param applications - previously recorded applications (used for cap/cooldown).
 * @param company - company name of the job being applied to.
 * @param companyNormalized - normalized company name.
 * @param config - safety config (defaults applied when fields are missing).
 * @param blocker - optional pre-scanned blocker result (CAPTCHA/login wall).
 * @returns SafetyResult. When `allowed` is false, `reason` explains why.
 *          When `needsReview` is true, the caller should escalate to needs_review.
 */
export function evaluateSafety(
  applications: ApplicationLike[],
  company: string,
  companyNormalized: string,
  config: Partial<SafetyConfig> = {},
  blocker?: BlockerScanResult
): SafetyResult {
  const cfg = { ...DEFAULT_CONFIG, ...config };

  // --- Blocker (CAPTCHA / login wall) takes precedence -> needs_review ---
  if (blocker?.isCaptcha) {
    return {
      allowed: false,
      dryRun: cfg.dryRun,
      reason: blocker.reason ?? 'CAPTCHA detected',
      needsReview: true,
    };
  }
  if (blocker?.isLoginWall) {
    return {
      allowed: false,
      dryRun: cfg.dryRun,
      reason: blocker.reason ?? 'Login wall detected',
      needsReview: true,
    };
  }

  // --- Daily cap ---
  const cap = checkDailyCap(applications, cfg.maxApplicationsPerDay);
  if (!cap.ok) {
    return {
      allowed: false,
      dryRun: cfg.dryRun,
      reason: `Daily application cap reached (${cap.count}/${cap.limit})`,
      needsReview: false,
    };
  }

  // --- Per-company cooldown ---
  const cooldown = checkCompanyCooldown(applications, company, companyNormalized, cfg.companyCooldownDays);
  if (!cooldown.ok) {
    const days = cooldown.daysSince ?? 0;
    return {
      allowed: false,
      dryRun: cfg.dryRun,
      reason: `Company cooldown active: ${company} applied ${days} day(s) ago, cooldown is ${cfg.companyCooldownDays} day(s)`,
      needsReview: false,
    };
  }

  return { allowed: true, dryRun: cfg.dryRun, needsReview: false };
}

/** Build the default safety config from preferences. */
export function safetyConfigFromPreferences(safety: {
  maxApplicationsPerDay?: number;
  companyCooldownDays?: number;
  dryRun?: boolean;
}): SafetyConfig {
  return {
    maxApplicationsPerDay: safety.maxApplicationsPerDay ?? DEFAULT_CONFIG.maxApplicationsPerDay,
    companyCooldownDays: safety.companyCooldownDays ?? DEFAULT_CONFIG.companyCooldownDays,
    dryRun: safety.dryRun ?? DEFAULT_CONFIG.dryRun,
  };
}
