// ============================================================================
// Tests — Applier Safety Limiter
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  countApplicationsToday,
  checkDailyCap,
  checkCompanyCooldown,
  scanForBlockers,
  scanSnapshotForBlockers,
  evaluateSafety,
  safetyConfigFromPreferences,
  type ApplicationLike,
  type SafetyConfig,
} from '../src/applier/safety.js';

const now = Date.now();
const oneDayMs = 24 * 60 * 60 * 1000;

function makeApp(overrides: Partial<ApplicationLike> = {}): ApplicationLike {
  return {
    id: 'app-1',
    company: 'Acme Corp',
    companyNormalized: 'acme corp',
    status: 'applied',
    appliedAt: now,
    ...overrides,
  };
}

describe('countApplicationsToday', () => {
  it('counts only applications with status applied and appliedAt today', () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMs = today.getTime();
    const yesterdayMs = todayMs - oneDayMs;

    const apps: ApplicationLike[] = [
      makeApp({ status: 'applied', appliedAt: todayMs }),
      makeApp({ id: 'app-2', status: 'applied', appliedAt: todayMs }),
      makeApp({ id: 'app-3', status: 'applied', appliedAt: yesterdayMs }),
      makeApp({ id: 'app-4', status: 'tailored', appliedAt: todayMs }),
      makeApp({ id: 'app-5', status: 'applied', appliedAt: null }),
    ];

    expect(countApplicationsToday(apps)).toBe(2);
  });

  it('returns 0 for an empty list', () => {
    expect(countApplicationsToday([])).toBe(0);
  });
});

describe('checkDailyCap', () => {
  it('returns ok when below the cap', () => {
    const apps = [makeApp(), makeApp({ id: 'app-2' })];
    const result = checkDailyCap(apps, 10);
    expect(result.ok).toBe(true);
    expect(result.count).toBe(2);
    expect(result.limit).toBe(10);
  });

  it('returns not ok when at the cap', () => {
    const apps = [makeApp(), makeApp({ id: 'app-2' }), makeApp({ id: 'app-3' })];
    const result = checkDailyCap(apps, 3);
    expect(result.ok).toBe(false);
    expect(result.count).toBe(3);
    expect(result.limit).toBe(3);
  });

  it('returns not ok when over the cap', () => {
    const apps = [makeApp(), makeApp({ id: 'app-2' }), makeApp({ id: 'app-3' })];
    const result = checkDailyCap(apps, 2);
    expect(result.ok).toBe(false);
    expect(result.count).toBe(3);
  });
});

describe('checkCompanyCooldown', () => {
  it('returns ok when no prior application to the company', () => {
    const result = checkCompanyCooldown([], 'Acme Corp', 'acme corp', 30);
    expect(result.ok).toBe(true);
    expect(result.lastApplied).toBeUndefined();
    expect(result.daysSince).toBeNull();
  });

  it('returns ok when the cooldown has elapsed', () => {
    const thirtyOneDaysAgo = now - 31 * oneDayMs;
    const apps = [makeApp({ company: 'Acme Corp', companyNormalized: 'acme corp', appliedAt: thirtyOneDaysAgo })];
    const result = checkCompanyCooldown(apps, 'Acme Corp', 'acme corp', 30);
    expect(result.ok).toBe(true);
    expect(result.daysSince).toBe(31);
  });

  it('returns not ok when within the cooldown', () => {
    const fiveDaysAgo = now - 5 * oneDayMs;
    const apps = [makeApp({ company: 'Acme Corp', companyNormalized: 'acme corp', appliedAt: fiveDaysAgo })];
    const result = checkCompanyCooldown(apps, 'Acme Corp', 'acme corp', 30);
    expect(result.ok).toBe(false);
    expect(result.daysSince).toBe(5);
  });

  it('matches company case-insensitively via normalized name', () => {
    const fiveDaysAgo = now - 5 * oneDayMs;
    const apps = [makeApp({ company: 'ACME CORP', companyNormalized: 'acme corp', appliedAt: fiveDaysAgo })];
    const result = checkCompanyCooldown(apps, 'acme corp', 'acme corp', 30);
    expect(result.ok).toBe(false);
  });

  it('ignores non-applied statuses for cooldown', () => {
    const oneDayAgo = now - oneDayMs;
    const apps = [makeApp({ company: 'Acme Corp', companyNormalized: 'acme corp', status: 'tailored', appliedAt: oneDayAgo })];
    const result = checkCompanyCooldown(apps, 'Acme Corp', 'acme corp', 30);
    expect(result.ok).toBe(true);
  });
});

describe('scanForBlockers', () => {
  it('detects a CAPTCHA challenge', () => {
    const result = scanForBlockers('Please complete the reCAPTCHA to continue.');
    expect(result.isCaptcha).toBe(true);
    expect(result.isLoginWall).toBe(false);
    expect(result.reason).toContain('CAPTCHA');
  });

  it('detects Cloudflare bot detection', () => {
    const result = scanForBlockers('Cloudflare security check — verify you are human.');
    expect(result.isCaptcha).toBe(true);
  });

  it('detects a login wall', () => {
    const result = scanForBlockers('You must sign in to continue with this application.');
    expect(result.isLoginWall).toBe(true);
    expect(result.isCaptcha).toBe(false);
    expect(result.reason).toContain('Login wall');
  });

  it('detects neither on a normal application page', () => {
    const result = scanForBlockers('Apply now for the Senior Engineer role. Upload your resume.');
    expect(result.isCaptcha).toBe(false);
    expect(result.isLoginWall).toBe(false);
    expect(result.reason).toBeUndefined();
  });
});

describe('scanSnapshotForBlockers', () => {
  it('scans element names and values for a login wall', () => {
    const elements = [
      { name: 'username', value: '', role: 'textbox' },
      { name: 'password', value: '', role: 'textbox' },
      { name: 'Sign in to continue', value: '', role: 'button' },
    ];
    const result = scanSnapshotForBlockers(elements);
    expect(result.isLoginWall).toBe(true);
  });

  it('returns clean for ordinary form elements', () => {
    const elements = [
      { name: 'First name', value: 'Ada', role: 'textbox' },
      { name: 'Email', value: 'ada@example.com', role: 'textbox' },
    ];
    const result = scanSnapshotForBlockers(elements);
    expect(result.isCaptcha).toBe(false);
    expect(result.isLoginWall).toBe(false);
  });
});

describe('evaluateSafety', () => {
  const baseConfig: SafetyConfig = { maxApplicationsPerDay: 10, companyCooldownDays: 30, dryRun: true };

  it('returns allowed when all rails pass', () => {
    const result = evaluateSafety([], 'New Co', 'new co', baseConfig);
    expect(result.allowed).toBe(true);
    expect(result.needsReview).toBe(false);
    expect(result.dryRun).toBe(true);
  });

  it('blocks when the daily cap is reached', () => {
    const apps = Array.from({ length: 10 }, (_, i) => makeApp({ id: `app-${i}` }));
    const result = evaluateSafety(apps, 'New Co', 'new co', baseConfig);
    expect(result.allowed).toBe(false);
    expect(result.needsReview).toBe(false);
    expect(result.reason).toContain('Daily application cap reached');
  });

  it('blocks when within company cooldown', () => {
    const oneDayAgo = now - oneDayMs;
    const apps = [makeApp({ company: 'Acme Corp', companyNormalized: 'acme corp', appliedAt: oneDayAgo })];
    const result = evaluateSafety(apps, 'Acme Corp', 'acme corp', baseConfig);
    expect(result.allowed).toBe(false);
    expect(result.needsReview).toBe(false);
    expect(result.reason).toContain('Company cooldown active');
  });

  it('escalates to needs_review on CAPTCHA', () => {
    const result = evaluateSafety([], 'New Co', 'new co', baseConfig, { isCaptcha: true, isLoginWall: false });
    expect(result.allowed).toBe(false);
    expect(result.needsReview).toBe(true);
    expect(result.reason).toContain('CAPTCHA');
  });

  it('escalates to needs_review on login wall', () => {
    const result = evaluateSafety([], 'New Co', 'new co', baseConfig, { isCaptcha: false, isLoginWall: true });
    expect(result.allowed).toBe(false);
    expect(result.needsReview).toBe(true);
    expect(result.reason).toContain('Login wall');
  });

  it('defaults dryRun to true when not configured', () => {
    const result = evaluateSafety([], 'New Co', 'new co', {});
    expect(result.dryRun).toBe(true);
  });

  it('honors dryRun false from config', () => {
    const result = evaluateSafety([], 'New Co', 'new co', { dryRun: false });
    expect(result.dryRun).toBe(false);
  });
});

describe('safetyConfigFromPreferences', () => {
  it('applies defaults when preferences are partial', () => {
    const result = safetyConfigFromPreferences({});
    expect(result.maxApplicationsPerDay).toBe(10);
    expect(result.companyCooldownDays).toBe(30);
    expect(result.dryRun).toBe(true);
  });

  it('overrides defaults with provided values', () => {
    const result = safetyConfigFromPreferences({ maxApplicationsPerDay: 5, dryRun: false });
    expect(result.maxApplicationsPerDay).toBe(5);
    expect(result.companyCooldownDays).toBe(30);
    expect(result.dryRun).toBe(false);
  });
});
