// ============================================================================
// Tests — Applier Generic Adapter
// ============================================================================

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted mocks (must be declared before vi.mock factories)
// ---------------------------------------------------------------------------

const hoisted = vi.hoisted(() => ({
  mockCreateTab: vi.fn(),
  mockWithTab: vi.fn(),
  mockSnapshot: vi.fn(),
  mockClick: vi.fn(),
  mockType: vi.fn(),
  mockWait: vi.fn(),
  mockScreenshot: vi.fn(),
  mockCloseTab: vi.fn(),
  mockLlmSmartCall: vi.fn(),
}));

vi.mock('../src/applier/camofox-client.js', () => ({
  createCamofoxClient: vi.fn(() => ({
    withTab: hoisted.mockWithTab,
    snapshot: hoisted.mockSnapshot,
    click: hoisted.mockClick,
    type: hoisted.mockType,
    wait: hoisted.mockWait,
    screenshot: hoisted.mockScreenshot,
    closeTab: hoisted.mockCloseTab,
  })),
}));

vi.mock('../src/core/llm.js', () => ({
  llmSmartCall: hoisted.mockLlmSmartCall,
}));

import { GenericAdapter, genericAdapter } from '../src/applier/adapters/generic.js';
import type { ApplyContext, CandidateProfile, Preferences } from '../src/applier/types.js';
import type { LLMClient } from '../src/core/llm.js';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeCtx(overrides: Partial<ApplyContext> = {}): ApplyContext {
  const mockLlm = { call: vi.fn() } as unknown as LLMClient;
  const base: ApplyContext = {
    workspaceId: 'ws-1',
    jobId: 'job-1',
    applicationId: 'app-1',
    company: 'Acme Corp',
    applyUrl: 'https://acme.careers/apply/123',
    artifactsDir: '/tmp/jobber/artifacts/ws-1',
    dryRun: true,
    profile: {
      contact: {
        fullName: 'Ada Lovelace',
        email: 'ada@example.com',
        phone: '+1 555-0100',
        location: 'Krakow, Poland',
        citizenship: ['US', 'Poland'],
        workAuthorization: { us: ['1099', 'C2C'], eu: ['B2B', 'UoP'] },
      },
    } as unknown as CandidateProfile,
    preferences: { qaMemory: [] } as unknown as Preferences,
    llm: mockLlm,
    qaMemory: [],
  };
  return { ...base, ...overrides };
}

// ---------------------------------------------------------------------------
// canHandle tests
// ---------------------------------------------------------------------------

describe('GenericAdapter — canHandle', () => {
  const adapter = new GenericAdapter();

  it('returns true for unknown company career portals', () => {
    expect(adapter.canHandle('https://acme.careers/apply/123')).toBe(true);
    expect(adapter.canHandle('https://stripe.com/jobs/engineering')).toBe(true);
    expect(adapter.canHandle('https://notion.so/careers')).toBe(true);
  });

  it('returns false for Greenhouse URLs', () => {
    expect(adapter.canHandle('https://boards.greenhouse.io/acme/jobs/1')).toBe(false);
    expect(adapter.canHandle('https://greenhouse.io/x')).toBe(false);
  });

  it('returns false for Lever URLs', () => {
    expect(adapter.canHandle('https://jobs.lever.co/acme/123')).toBe(false);
    expect(adapter.canHandle('https://lever.co/x')).toBe(false);
  });

  it('returns false for Ashby URLs', () => {
    expect(adapter.canHandle('https://jobs.ashbyhq.com/acme/123')).toBe(false);
    expect(adapter.canHandle('https://ashbyhq.com/x')).toBe(false);
  });

  it('returns false for JustJoin, NoFluffJobs, Dice, Workday', () => {
    expect(adapter.canHandle('https://justjoin.it/offers/1')).toBe(false);
    expect(adapter.canHandle('https://nofluffjobs.com/job/1')).toBe(false);
    expect(adapter.canHandle('https://dice.com/job/1')).toBe(false);
    expect(adapter.canHandle('https://myworkdayjobs.com/acme/1')).toBe(false);
    expect(adapter.canHandle('https://workday.com/x')).toBe(false);
  });

  it('returns false for LinkedIn Easy Apply and Indeed Apply', () => {
    expect(adapter.canHandle('https://linkedin.com/jobs/view/123')).toBe(false);
    expect(adapter.canHandle('https://linkedin.com/easy-apply/123')).toBe(false);
    expect(adapter.canHandle('https://indeed.com/apply/123')).toBe(false);
    expect(adapter.canHandle('https://indeed.com/viewjob?jk=123')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ApplyContext has required fields
// ---------------------------------------------------------------------------

describe('ApplyContext has required fields', () => {
  it('ApplyContext includes applyUrl and artifactsDir', () => {
    const ctx = makeCtx();
    expect(ctx.applyUrl).toBe('https://acme.careers/apply/123');
    expect(ctx.artifactsDir).toBe('/tmp/jobber/artifacts/ws-1');
  });
});

// ---------------------------------------------------------------------------
// singleton export
// ---------------------------------------------------------------------------

describe('genericAdapter export', () => {
  it('is an instance of GenericAdapter with atsType generic', () => {
    expect(genericAdapter).toBeInstanceOf(GenericAdapter);
    expect(genericAdapter.atsType).toBe('generic');
  });
});
