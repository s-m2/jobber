// ============================================================================
// Tests — ATS Adapters (Greenhouse, Lever, Ashby)
// ============================================================================
// Mocked camofox tests. The camofox client and database repositories are
// mocked so the adapter logic can be tested in isolation without a running
// browser or database server.
// ============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ApplyContext } from '../src/applier/types.js';
import type { AriaSnapshot, AriaElement, PendingQuestion } from '../src/applier/types.js';
import type { CamofoxBrowserClient } from '../src/applier/camofox-client.js';
import type { LLMClient } from '../src/core/llm.js';

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock('node:fs', () => ({
  mkdirSync: vi.fn(),
  existsSync: vi.fn(() => true),
}));

import { GreenhouseAdapter } from '../src/applier/adapters/greenhouse.js';
import { LeverAdapter } from '../src/applier/adapters/lever.js';
import { AshbyAdapter } from '../src/applier/adapters/ashby.js';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';

const mockReadFile = vi.mocked(readFile);
const mockWriteFile = vi.mocked(writeFile);
const mockExistsSync = vi.mocked(existsSync);
vi.mocked(mkdirSync).mockReturnValue(undefined);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockClient(snapshot: AriaSnapshot): CamofoxBrowserClient {
  return {
    withTab: vi.fn(async (_createParams: unknown, fn: (tabId: string) => Promise<unknown>) => {
      return fn('tab-1');
    }),
    snapshot: vi.fn(async () => snapshot),
    type: vi.fn(async () => {}),
    upload: vi.fn(async () => {}),
    screenshot: vi.fn(async () => new Uint8Array([1, 2, 3])),
    wait: vi.fn(async () => {}),
    navigate: vi.fn(async () => {}),
    click: vi.fn(async () => {}),
    closeTab: vi.fn(async () => {}),
    createTab: vi.fn(async () => ({ tabId: 'tab-1' })),
    health: vi.fn(async () => ({ status: 'ok' })),
  } as unknown as CamofoxBrowserClient;
}

function element(overrides: Partial<AriaElement> = {}): AriaElement {
  return {
    ref: 'e1',
    role: 'textbox',
    name: '',
    value: '',
    ...overrides,
  };
}

function snapshot(elements: AriaElement[]): AriaSnapshot {
  return { tabId: 'tab-1', url: 'https://example.com/apply', title: 'Apply', elements };
}

const baseContext: ApplyContext = {
  workspaceId: 'test-ws',
  jobId: 'job-1',
  applicationId: 'app-1',
  company: 'Test Co',
  applyUrl: 'https://boards.greenhouse.io/stripe/jobs/4123456',
  artifactsDir: '/data/test-ws/artifacts',
  resumePdfPath: '/data/test-ws/artifacts/app-1/resume.pdf',
  dryRun: true,
  profile: {
    contact: {
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+1 555-0100',
      location: 'Krakow, Poland',
    },
  } as unknown as NonNullable<ApplyContext['profile']>,
  preferences: {} as unknown as NonNullable<ApplyContext['preferences']>,
  llm: { call: vi.fn() } as unknown as LLMClient,
  qaMemory: [],
};

// ---------------------------------------------------------------------------
// canHandle
// ---------------------------------------------------------------------------

describe('canHandle — GreenhouseAdapter', () => {
  it('matches boards.greenhouse.io URLs', () => {
    const adapter = new GreenhouseAdapter();
    expect(adapter.canHandle('https://boards.greenhouse.io/stripe/jobs/4123456')).toBe(true);
  });

  it('matches greenhouse.io URLs', () => {
    const adapter = new GreenhouseAdapter();
    expect(adapter.canHandle('https://greenhouse.io/company/jobs/123')).toBe(true);
  });

  it('does not match Lever URLs', () => {
    const adapter = new GreenhouseAdapter();
    expect(adapter.canHandle('https://jobs.lever.co/vercel/abc123')).toBe(false);
  });

  it('does not match Ashby URLs', () => {
    const adapter = new GreenhouseAdapter();
    expect(adapter.canHandle('https://jobs.ashbyhq.com/openai/xyz789')).toBe(false);
  });
});

describe('canHandle — LeverAdapter', () => {
  it('matches jobs.lever.co URLs', () => {
    const adapter = new LeverAdapter();
    expect(adapter.canHandle('https://jobs.lever.co/vercel/abc123-def456')).toBe(true);
  });

  it('matches lever.co URLs', () => {
    const adapter = new LeverAdapter();
    expect(adapter.canHandle('https://lever.co/company/postings/123')).toBe(true);
  });

  it('does not match Greenhouse URLs', () => {
    const adapter = new LeverAdapter();
    expect(adapter.canHandle('https://boards.greenhouse.io/stripe/jobs/4123456')).toBe(false);
  });

  it('does not match Ashby URLs', () => {
    const adapter = new LeverAdapter();
    expect(adapter.canHandle('https://jobs.ashbyhq.com/openai/xyz789')).toBe(false);
  });
});

describe('canHandle — AshbyAdapter', () => {
  it('matches jobs.ashbyhq.com URLs', () => {
    const adapter = new AshbyAdapter();
    expect(adapter.canHandle('https://jobs.ashbyhq.com/openai/xyz789')).toBe(true);
  });

  it('matches ashbyhq.com URLs', () => {
    const adapter = new AshbyAdapter();
    expect(adapter.canHandle('https://ashbyhq.com/company/jobs/123')).toBe(true);
  });

  it('does not match Greenhouse URLs', () => {
    const adapter = new AshbyAdapter();
    expect(adapter.canHandle('https://boards.greenhouse.io/stripe/jobs/4123456')).toBe(false);
  });

  it('does not match Lever URLs', () => {
    const adapter = new AshbyAdapter();
    expect(adapter.canHandle('https://jobs.lever.co/vercel/abc123')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// apply — dry run success
// ---------------------------------------------------------------------------

describe('apply — dry run success', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadFile.mockResolvedValue('');
    mockWriteFile.mockResolvedValue(undefined);
    mockExistsSync.mockReturnValue(true);
  });

  it('fills contact fields, uploads resume, captures screenshot, returns dry_run_ok', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Email' }),
        element({ ref: 'e3', name: 'Phone' }),
        element({ ref: 'e4', name: 'Location' }),
        element({ ref: 'e5', type: 'file', name: 'Resume' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: true });

    expect(result.outcome).toBe('dry_run_ok');
    expect((result as { receiptScreenshotPath: string }).receiptScreenshotPath).toBeDefined();
    expect((result as { submittedAnswers?: Record<string, string> }).submittedAnswers).toBeDefined();
    expect(client.type).toHaveBeenCalled();
    expect(client.upload).toHaveBeenCalled();
  });

  it('works for Lever adapter', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Email' }),
        element({ ref: 'e5', type: 'file', name: 'Resume' }),
      ])
    );
    const adapter = new LeverAdapter(client);

    const result = await adapter.apply({
      ...baseContext,
      dryRun: true,
      applyUrl: 'https://jobs.lever.co/vercel/abc123-def456',
    });

    expect(result.outcome).toBe('dry_run_ok');
    expect((result as { receiptScreenshotPath: string }).receiptScreenshotPath).toBeDefined();
  });

  it('works for Ashby adapter', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Email' }),
        element({ ref: 'e5', type: 'file', name: 'Resume' }),
      ])
    );
    const adapter = new AshbyAdapter(client);

    const result = await adapter.apply({
      ...baseContext,
      dryRun: true,
      applyUrl: 'https://jobs.ashbyhq.com/openai/xyz789',
    });

    expect(result.outcome).toBe('dry_run_ok');
    expect((result as { receiptScreenshotPath: string }).receiptScreenshotPath).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// apply — needs_review on CAPTCHA
// ---------------------------------------------------------------------------

describe('apply — needs_review on CAPTCHA', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
  });

  it('escalates to needs_review when CAPTCHA detected', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'Please complete the reCAPTCHA to continue', role: 'textbox' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: true });

    expect(result.outcome).toBe('needs_review');
    expect((result as { reason?: string }).reason).toContain('CAPTCHA');
    expect((result as { screenshotPath?: string }).screenshotPath).toBeDefined();
  });

  it('escalates to needs_review when login wall detected', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'Sign in to continue', role: 'button' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: true });

    expect(result.outcome).toBe('needs_review');
    expect((result as { reason?: string }).reason).toContain('Login wall');
    expect((result as { screenshotPath?: string }).screenshotPath).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// apply — needs_review on pending required questions
// ---------------------------------------------------------------------------

describe('apply — needs_review on pending questions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
  });

  it('returns needs_review with pending questions for unresolved required fields', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Salary expectation', required: true, type: 'text' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: true });

    expect(result.outcome).toBe('needs_review');
    expect((result as { pendingQuestions?: PendingQuestion[] }).pendingQuestions).toHaveLength(1);
    expect((result as { pendingQuestions?: PendingQuestion[] }).pendingQuestions?.[0]?.fieldLabel).toBe('Salary expectation');
    expect((result as { screenshotPath?: string }).screenshotPath).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// apply — failed
// ---------------------------------------------------------------------------

describe('apply — failed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
  });

  it('returns failed when the resume PDF does not exist', async () => {
    mockExistsSync.mockReturnValue(false);
    const client = createMockClient(snapshot([]));
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, resumePdfPath: undefined });

    expect(result.outcome).toBe('failed');
    expect((result as { error?: string }).error).toContain('No resume PDF');
  });
});

// ---------------------------------------------------------------------------
// apply — live (dryRun=false)
// ---------------------------------------------------------------------------

describe('apply — live (dryRun=false)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadFile.mockResolvedValue('');
    mockWriteFile.mockResolvedValue(undefined);
    mockExistsSync.mockReturnValue(true);
  });

  it('clicks Submit before returning applied when dryRun is false', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Email' }),
        element({ ref: 'e5', type: 'file', name: 'Resume' }),
        element({ ref: 'e6', role: 'button', name: 'Submit Application' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: false });

    expect(result.outcome).toBe('applied');
    expect(client.click).toHaveBeenCalledWith({
      tabId: 'tab-1',
      userId: 'agent-test-ws',
      ref: 'e6',
    });
    expect(client.wait).toHaveBeenCalledWith({
      tabId: 'tab-1',
      userId: 'agent-test-ws',
      timeout: 3000,
    });
    expect((result as { receiptScreenshotPath: string }).receiptScreenshotPath).toBeDefined();
    expect((result as { submittedAnswers?: Record<string, string> }).submittedAnswers).toBeDefined();
  });

  it('escalates to needs_review when no submit button is found in live mode', async () => {
    const client = createMockClient(
      snapshot([
        element({ ref: 'e1', name: 'First name' }),
        element({ ref: 'e2', name: 'Email' }),
        element({ ref: 'e5', type: 'file', name: 'Resume' }),
      ])
    );
    const adapter = new GreenhouseAdapter(client);

    const result = await adapter.apply({ ...baseContext, dryRun: false });

    expect(result.outcome).toBe('needs_review');
    expect((result as { reason?: string }).reason).toBe('Submit button not found');
    expect((result as { screenshotPath?: string }).screenshotPath).toBeDefined();
    expect(client.click).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// apply — atsType
// ---------------------------------------------------------------------------

describe('atsType', () => {
  it('GreenhouseAdapter has atsType greenhouse', () => {
    expect(new GreenhouseAdapter().atsType).toBe('greenhouse');
  });
  it('LeverAdapter has atsType lever', () => {
    expect(new LeverAdapter().atsType).toBe('lever');
  });
  it('AshbyAdapter has atsType ashby', () => {
    expect(new AshbyAdapter().atsType).toBe('ashby');
  });
});
