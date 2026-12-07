// ============================================================================
// Tests — Applier Board Adapters (JustJoin.it, NoFluffJobs, Dice)
// ============================================================================
// Mocked tests for the three dedicated board adapters. The CamofoxBrowserClient
// is replaced with a test double so no real browser is required.
// ============================================================================

import { describe, it, expect, vi } from 'vitest';
import type {
  ApplyContext,
  AriaElement,
  AriaSnapshot,
  ApplyResult,
} from '../src/applier/types.js';
import type { CandidateProfile } from '../src/core/profile-parser.js';
import type { Preferences } from '../src/core/config.js';
import type { LLMClient } from '../src/core/llm.js';
import { JustJoinAdapter } from '../src/applier/adapters/justjoin.js';
import { NoFluffJobsAdapter } from '../src/applier/adapters/nofluffjobs.js';
import { DiceAdapter } from '../src/applier/adapters/dice.js';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const contact = {
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+1 555-0100',
  location: 'Krakow, Poland',
};

const qaMemory: Array<{ question: string; answer: string }> = [];

const emptyPrefs: Preferences = {
  workspace: { name: 'test', region: 'eu', w2Policy: 'permissive' },
  identity: {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+1 555-0100',
    location: 'Krakow, Poland',
    timezone: 'Europe/Warsaw',
    citizenship: ['US', 'Poland'],
    workAuthorization: { us: ['1099', 'C2C', 'B2B', 'EOR'], eu: ['B2B', 'UoP'] },
  },
  tracks: {
    us_remote: { enabled: true, minScore: 60, targetTitles: [], contractTypes: [], excludeKeywords: [] },
    pl_eu_english: { enabled: true, minScore: 60, targetTitles: [], contractTypes: [], excludeKeywords: [] },
  },
  safety: { maxApplicationsPerDay: 10, companyCooldownDays: 30, autoApplyMinScore: 75, reviewMinScore: 60, dryRun: true },
  llm: { fastModel: 'openrouter/auto', smartModel: 'openrouter/auto', maxTokens: 4096, temperature: 0.1 },
  tailoring: { maxBulletsPerRole: 5, emphasizeSkills: [], deemphasizeSkills: [] },
  qaMemory: [],
  sources: { justjoin: true, nofluffjobs: true, greenhouse: true, lever: true, ashby: true, hn_hiring: true, remotive: true, weworkremotely: true, himalayas: true, dice: true, linkedin: false, indeed: false },
  browser: { headless: true, timeout: 30000, userAgent: 'Mozilla/5.0' },
};

function makeContext(overrides: Partial<ApplyContext> = {}): ApplyContext {
  const mockLlm = { call: vi.fn() } as unknown as LLMClient;
  return {
    workspaceId: 'test-ws',
    jobId: 'job-1',
    applicationId: 'app-1',
    company: 'Test Co',
    applyUrl: 'https://example.com/apply',
    artifactsDir: '/tmp/jobber/artifacts/test-ws',
    dryRun: true,
    profile: { contact } as unknown as CandidateProfile,
    preferences: emptyPrefs,
    llm: mockLlm,
    qaMemory,
    ...overrides,
  };
}

function element(overrides: Partial<AriaElement> = {}): AriaElement {
  return {
    ref: 'e1',
    role: 'textbox',
    name: '',
    value: '',
    required: false,
    options: [],
    ...overrides,
  };
}

function snapshot(elements: AriaElement[]): AriaSnapshot {
  return { tabId: 'tab-1', url: 'https://example.com/apply', title: 'Apply', elements };
}

function createMockClient(snapshotElements: AriaElement[] = []) {
  return {
    withTab: vi.fn(async (_cp: unknown, fn: (tabId: string) => Promise<unknown>) => {
      return fn('tab-1');
    }),
    navigate: vi.fn().mockResolvedValue(undefined),
    snapshot: vi.fn().mockResolvedValue(snapshot(snapshotElements)),
    click: vi.fn().mockResolvedValue(undefined),
    type: vi.fn().mockResolvedValue(undefined),
    screenshot: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
    wait: vi.fn().mockResolvedValue(undefined),
    closeTab: vi.fn().mockResolvedValue(undefined),
    health: vi.fn().mockResolvedValue({ status: 'ok' }),
  };
}

function resolvedSnapshot(): AriaSnapshot {
  return snapshot([
    element({ ref: 'e1', role: 'textbox', name: 'Full name', required: true }),
    element({ ref: 'e2', role: 'textbox', name: 'Email', required: true }),
    element({ ref: 'e3', role: 'textbox', name: 'Phone', required: false }),
    element({ ref: 'e4', role: 'textbox', name: 'Location', required: false }),
    element({ ref: 'e5', role: 'button', name: 'Submit Application' }),
  ]);
}

function captchaSnapshot(): AriaSnapshot {
  return snapshot([
    element({ ref: 'e1', role: 'textbox', name: 'reCAPTCHA verification', required: true }),
    element({ ref: 'e2', role: 'button', name: 'Submit Application' }),
  ]);
}

function loginWallSnapshot(): AriaSnapshot {
  return snapshot([
    element({ ref: 'e1', role: 'textbox', name: 'username', required: true }),
    element({ ref: 'e2', role: 'textbox', name: 'password', required: true }),
    element({ ref: 'e3', role: 'button', name: 'Sign in to continue' }),
  ]);
}

function unresolvedSnapshot(): AriaSnapshot {
  return snapshot([
    element({ ref: 'e1', role: 'textbox', name: 'Full name', required: true }),
    element({ ref: 'e2', role: 'textbox', name: 'Email', required: true }),
    element({ ref: 'e3', role: 'textbox', name: 'Salary expectation', required: true }),
    element({ ref: 'e4', role: 'button', name: 'Submit Application' }),
  ]);
}

// ---------------------------------------------------------------------------
// Type-narrowed result accessors (ApplyResult is a discriminated union)
// ---------------------------------------------------------------------------

type DryRunOk = Extract<ApplyResult, { outcome: 'dry_run_ok' }>;
type NeedsReview = Extract<ApplyResult, { outcome: 'needs_review' }>;
type Applied = Extract<ApplyResult, { outcome: 'applied' }>;

function expectDryRunOk(result: ApplyResult): DryRunOk {
  expect(result.outcome).toBe('dry_run_ok');
  return result as DryRunOk;
}

function expectNeedsReview(result: ApplyResult): NeedsReview {
  expect(result.outcome).toBe('needs_review');
  return result as NeedsReview;
}

function expectApplied(result: ApplyResult): Applied {
  expect(result.outcome).toBe('applied');
  return result as Applied;
}

// ---------------------------------------------------------------------------
// JustJoin.it adapter
// ---------------------------------------------------------------------------

describe('JustJoinAdapter', () => {
  it('has correct atsType', () => {
    const adapter = new JustJoinAdapter();
    expect(adapter.atsType).toBe('justjoin');
  });

  it('canHandle matches justjoin.it URLs', () => {
    const adapter = new JustJoinAdapter();
    expect(adapter.canHandle('https://justjoin.it/offers/abc-123')).toBe(true);
    expect(adapter.canHandle('https://justjoin.it/offers/xyz?source=email')).toBe(true);
  });

  it('canHandle rejects other domains', () => {
    const adapter = new JustJoinAdapter();
    expect(adapter.canHandle('https://nofluffjobs.com/job/123')).toBe(false);
    expect(adapter.canHandle('https://dice.com/jobs/123')).toBe(false);
    expect(adapter.canHandle('https://boards.greenhouse.io/xyz')).toBe(false);
  });

  describe('apply — dry run', () => {
    it('returns dry_run_ok with a screenshot when all fields resolve', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
      expect(client.type).toHaveBeenCalled();
      expect(client.screenshot).toHaveBeenCalled();
    });

    it('escalates to needs_review on CAPTCHA', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(captchaSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123' }))
      );
      expect(result.reason).toContain('CAPTCHA');
      expect(result.screenshotPath).toBeDefined();
    });

    it('escalates to needs_review on login wall', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(loginWallSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123' }))
      );
      expect(result.reason).toMatch(/login/i);
      expect(result.screenshotPath).toBeDefined();
    });

    it('returns dry_run_ok when required fields are unresolved (dry run stops before Submit)', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
    });
  });

  describe('apply — live (dryRun=false)', () => {
    it('returns applied when fully resolved and submit button clicked', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectApplied(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123', dryRun: false }))
      );
      expect(client.click).toHaveBeenCalled();
      expect(result.receiptScreenshotPath).toBeDefined();
    });

    it('returns needs_review when required fields unresolved in live mode', async () => {
      const client = createMockClient();
      const adapter = new JustJoinAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123', dryRun: false }))
      );
      expect(result.pendingQuestions).toBeDefined();
    });
  });
});

// ---------------------------------------------------------------------------
// NoFluffJobs adapter
// ---------------------------------------------------------------------------

describe('NoFluffJobsAdapter', () => {
  it('has correct atsType', () => {
    const adapter = new NoFluffJobsAdapter();
    expect(adapter.atsType).toBe('nofluffjobs');
  });

  it('canHandle matches nofluffjobs.com URLs', () => {
    const adapter = new NoFluffJobsAdapter();
    expect(adapter.canHandle('https://nofluffjobs.com/job/abc-123')).toBe(true);
  });

  it('canHandle rejects other domains', () => {
    const adapter = new NoFluffJobsAdapter();
    expect(adapter.canHandle('https://justjoin.it/offers/123')).toBe(false);
    expect(adapter.canHandle('https://dice.com/jobs/123')).toBe(false);
  });

  describe('apply — dry run', () => {
    it('returns dry_run_ok with a screenshot when all fields resolve', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
      expect(client.type).toHaveBeenCalled();
      expect(client.screenshot).toHaveBeenCalled();
    });

    it('escalates to needs_review on CAPTCHA', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(captchaSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123' }))
      );
      expect(result.reason).toContain('CAPTCHA');
      expect(result.screenshotPath).toBeDefined();
    });

    it('escalates to needs_review on login wall', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(loginWallSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123' }))
      );
      expect(result.reason).toMatch(/login/i);
      expect(result.screenshotPath).toBeDefined();
    });

    it('returns dry_run_ok when required fields are unresolved (dry run stops before Submit)', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
    });
  });

  describe('apply — live (dryRun=false)', () => {
    it('returns applied when fully resolved and submit button clicked', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectApplied(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123', dryRun: false }))
      );
      expect(client.click).toHaveBeenCalled();
      expect(result.receiptScreenshotPath).toBeDefined();
    });

    it('returns needs_review when required fields unresolved in live mode', async () => {
      const client = createMockClient();
      const adapter = new NoFluffJobsAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123', dryRun: false }))
      );
      expect(result.pendingQuestions).toBeDefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Dice adapter
// ---------------------------------------------------------------------------

describe('DiceAdapter', () => {
  it('has correct atsType', () => {
    const adapter = new DiceAdapter();
    expect(adapter.atsType).toBe('dice');
  });

  it('canHandle matches dice.com job detail URLs', () => {
    const adapter = new DiceAdapter();
    expect(adapter.canHandle('https://dice.com/jobs/detail/123')).toBe(true);
  });

  it('canHandle rejects dice.com search listings and other domains', () => {
    const adapter = new DiceAdapter();
    expect(adapter.canHandle('https://dice.com/jobs?q=engineer')).toBe(false);
    expect(adapter.canHandle('https://justjoin.it/offers/123')).toBe(false);
    expect(adapter.canHandle('https://boards.greenhouse.io/xyz')).toBe(false);
  });

  describe('apply — dry run', () => {
    it('returns dry_run_ok with a screenshot when all fields resolve', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
      expect(client.type).toHaveBeenCalled();
      expect(client.screenshot).toHaveBeenCalled();
    });

    it('escalates to needs_review on CAPTCHA', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(captchaSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123' }))
      );
      expect(result.reason).toContain('CAPTCHA');
      expect(result.screenshotPath).toBeDefined();
    });

    it('escalates to needs_review on login wall', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(loginWallSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123' }))
      );
      expect(result.reason).toMatch(/login/i);
      expect(result.screenshotPath).toBeDefined();
    });

    it('returns dry_run_ok when required fields are unresolved (dry run stops before Submit)', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectDryRunOk(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123' }))
      );
      expect(result.receiptScreenshotPath).toBeDefined();
    });
  });

  describe('apply — live (dryRun=false)', () => {
    it('returns applied when fully resolved and submit button clicked', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(resolvedSnapshot());

      const result = expectApplied(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123', dryRun: false }))
      );
      expect(client.click).toHaveBeenCalled();
      expect(result.receiptScreenshotPath).toBeDefined();
    });

    it('returns needs_review when required fields unresolved in live mode', async () => {
      const client = createMockClient();
      const adapter = new DiceAdapter(client as never);
      client.snapshot.mockResolvedValue(unresolvedSnapshot());

      const result = expectNeedsReview(
        await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123', dryRun: false }))
      );
      expect(result.pendingQuestions).toBeDefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Dry-run screenshot capture verification (all three adapters)
// ---------------------------------------------------------------------------

describe('dry-run screenshot capture', () => {
  it('captures a full-page screenshot before Submit for JustJoin', async () => {
    const client = createMockClient();
    const adapter = new JustJoinAdapter(client as never);
    client.snapshot.mockResolvedValue(resolvedSnapshot());

    await adapter.apply(makeContext({ applyUrl: 'https://justjoin.it/offers/123' }));

    expect(client.screenshot).toHaveBeenCalled();
    const screenshotCall = client.screenshot.mock.calls[0]![0];
    expect(screenshotCall.fullPage).toBe(true);
  });

  it('captures a full-page screenshot before Submit for NoFluffJobs', async () => {
    const client = createMockClient();
    const adapter = new NoFluffJobsAdapter(client as never);
    client.snapshot.mockResolvedValue(resolvedSnapshot());

    await adapter.apply(makeContext({ applyUrl: 'https://nofluffjobs.com/job/123' }));

    expect(client.screenshot).toHaveBeenCalled();
    const screenshotCall = client.screenshot.mock.calls[0]![0];
    expect(screenshotCall.fullPage).toBe(true);
  });

  it('captures a full-page screenshot before Submit for Dice', async () => {
    const client = createMockClient();
    const adapter = new DiceAdapter(client as never);
    client.snapshot.mockResolvedValue(resolvedSnapshot());

    await adapter.apply(makeContext({ applyUrl: 'https://dice.com/jobs/detail/123' }));

    expect(client.screenshot).toHaveBeenCalled();
    const screenshotCall = client.screenshot.mock.calls[0]![0];
    expect(screenshotCall.fullPage).toBe(true);
  });
});
