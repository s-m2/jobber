
import type { ApplicationStatus } from '../core/db/schema.js';
import type { SafetyResult } from './types.js';


export interface ApplicationLike {
  id: string;
  company: string;
  companyNormalized: string;
  status: ApplicationStatus;
  
  appliedAt: number | null;
}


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


function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}


export function countApplicationsToday(applications: ApplicationLike[]): number {
  const today = startOfToday();
  return applications.filter(
    (a) => a.status === 'applied' && a.appliedAt !== null && a.appliedAt! >= today
  ).length;
}


export interface DailyCapResult {
  ok: boolean;
  count: number;
  limit: number;
}


export function checkDailyCap(applications: ApplicationLike[], maxPerDay: number): DailyCapResult {
  const count = countApplicationsToday(applications);
  return { ok: count < maxPerDay, count, limit: maxPerDay };
}


export interface CompanyCooldownResult {
  ok: boolean;
  
  lastApplied?: ApplicationLike;
  
  daysSince?: number | null;
}


export function checkCompanyCooldown(
  applications: ApplicationLike[],
  company: string,
  companyNormalized: string,
  cooldownDays: number
): CompanyCooldownResult {
  const normalized = companyNormalized.toLowerCase();
  const sameCompany = applications.filter((a) => a.companyNormalized.toLowerCase() === normalized);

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


export interface BlockerScanResult {
  isCaptcha: boolean;
  isLoginWall: boolean;
  reason?: string;
}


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


export function scanSnapshotForBlockers(elements: { name?: string; value?: string; role?: string }[]): BlockerScanResult {
  const text = elements
    .map((e) => [e.name, e.value, e.role].filter(Boolean).join(' '))
    .join(' ');
  return scanForBlockers(text);
}


export function evaluateSafety(
  applications: ApplicationLike[],
  company: string,
  companyNormalized: string,
  config: Partial<SafetyConfig> = {},
  blocker?: BlockerScanResult
): SafetyResult {
  const cfg = { ...DEFAULT_CONFIG, ...config };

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

  const cap = checkDailyCap(applications, cfg.maxApplicationsPerDay);
  if (!cap.ok) {
    return {
      allowed: false,
      dryRun: cfg.dryRun,
      reason: `Daily application cap reached (${cap.count}/${cap.limit})`,
      needsReview: false,
    };
  }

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
