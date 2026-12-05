import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { type WorkspaceContext } from '../src/core/workspace.js';
import {
  resolveImapCredentials,
  type ImapCredentials,
  type EmailClassifyResult,
  EmailClassificationSchema,
  statusForClassification,
} from '../src/tracker/email-sync.js';
import { type Env, type Preferences } from '../src/core/config.js';
import { extractCode } from '../src/tracker/otp-reader.js';
import { type ApplicationStatus } from '../src/core/db/schema.js';

// Minimal stub context used to satisfy the WorkspaceContext type in tests.
function stubCtx(overrides: {
  preferences?: Partial<Preferences>;
  env?: Partial<Env>;
}): WorkspaceContext {
  return {
    id: 'test-ws',
    name: 'Test',
    region: 'us',
    paths: {} as any,
    env: { OPENROUTER_API_KEY: 'test-key', ...(overrides.env as any) } as Env,
    preferences: {
      workspace: { name: 'Test', region: 'us' },
      identity: { fullName: 'T', email: 't@example.com', phone: '1', location: 'L' },
      tracks: { us_remote: {}, pl_eu_english: {} },
      safety: {},
      llm: {},
      tailoring: {},
      sources: {},
      browser: {},
      ...overrides.preferences,
    } as Preferences,
    db: {} as any,
    sqlite: {} as any,
    llm: {} as any,
    close: () => {},
  } as unknown as WorkspaceContext;
}

// ---------------------------------------------------------------------------
// resolveImapCredentials
// ---------------------------------------------------------------------------

describe('resolveImapCredentials', () => {
  const baseEnv: Env = {
    OPENROUTER_API_KEY: 'k',
    IMAP_HOST: 'mail.example.com',
    IMAP_PORT: 993,
    IMAP_USER: 'user@example.com',
    IMAP_PASSWORD: 'pass',
  } as Env;

  it('returns credentials from default IMAP_* env vars', () => {
    const ctx = stubCtx({ env: baseEnv });
    const creds = resolveImapCredentials(ctx.preferences, ctx.env);
    expect(creds).toEqual({
      host: 'mail.example.com',
      port: 993,
      user: 'user@example.com',
      password: 'pass',
    } as ImapCredentials);
  });

  it('uses preferences.imap override env names (IMAP_US_* / IMAP_EU_*)', () => {
    const env: Env = {
      ...baseEnv,
      IMAP_US_HOST: 'us.mail.example.com',
      IMAP_US_USER: 'us@example.com',
      IMAP_US_PASSWORD: 'uspass',
    } as Env;
    const ctx = stubCtx({
      env,
      preferences: {
        imap: {
          hostEnv: 'IMAP_US_HOST',
          portEnv: 'IMAP_PORT',
          userEnv: 'IMAP_US_USER',
          passwordEnv: 'IMAP_US_PASSWORD',
        },
      },
    });
    const creds = resolveImapCredentials(ctx.preferences, ctx.env);
    expect(creds?.host).toBe('us.mail.example.com');
    expect(creds?.user).toBe('us@example.com');
    expect(creds?.password).toBe('uspass');
  });

  it('returns null when credentials are missing', () => {
    const ctx = stubCtx({ env: { OPENROUTER_API_KEY: 'k' } as Env });
    expect(resolveImapCredentials(ctx.preferences, ctx.env)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// EmailClassificationSchema
// ---------------------------------------------------------------------------

describe('EmailClassificationSchema', () => {
  it('accepts all valid classifications', () => {
    for (const c of [
      'confirmation',
      'assessment',
      'interview_invite',
      'rejection',
      'recruiter_reply',
      'otp',
      'other',
    ] as const) {
      const r = EmailClassificationSchema.safeParse({ classification: c, summary: 's' });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.classification).toBe(c);
    }
  });

  it('rejects invalid classification', () => {
    const r = EmailClassificationSchema.safeParse({
      classification: 'newsletter',
      summary: 's',
    });
    expect(r.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// statusForClassification
// ---------------------------------------------------------------------------

describe('statusForClassification', () => {
  it('confirmation moves applying -> applied', () => {
    expect(statusForClassification('applying', 'confirmation')).toBe('applied');
  });
  it('confirmation does not move applied (no direct tailored->applied)', () => {
    expect(statusForClassification('applied', 'confirmation')).toBeNull();
  });
  it('interview_invite moves applied -> interviewing', () => {
    expect(statusForClassification('applied', 'interview_invite')).toBe('interviewing');
  });
  it('rejection moves applied -> rejected', () => {
    expect(statusForClassification('applied', 'rejection')).toBe('rejected');
  });
  it('rejection moves interviewing -> rejected', () => {
    expect(statusForClassification('interviewing', 'rejection')).toBe('rejected');
  });
  it('other returns null (no status change)', () => {
    expect(statusForClassification('applied', 'other')).toBeNull();
    expect(statusForClassification('applied', 'otp')).toBeNull();
    expect(statusForClassification('applied', 'assessment')).toBeNull();
  });
  it('invalid transition target returns null', () => {
    // shortlisted -> applied is not a valid transition
    expect(statusForClassification('shortlisted', 'confirmation')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// OTP extraction & numeric IMAP port regression tests
// ---------------------------------------------------------------------------

describe('extractCode', () => {
  it('extracts 6-digit OTP from subject or body without throwing on matchAll', () => {
    expect(extractCode({ text: 'Your verification code is 482910.' } as any, 'Verify login')).toBe('482910');
    expect(extractCode({ text: 'No code here' } as any, 'Code: 123456')).toBe('123456');
    expect(extractCode({ text: 'Nothing to see' } as any, 'Hello')).toBeNull();
  });
});

describe('resolveImapCredentials (numeric port & process.env fallback)', () => {
  it('respects numeric IMAP_PORT from Zod-parsed env', () => {
    const creds = resolveImapCredentials(
      {} as any,
      { IMAP_HOST: 'mail.example.com', IMAP_PORT: 1993, IMAP_USER: 'u', IMAP_PASSWORD: 'p' } as any,
    );
    expect(creds?.port).toBe(1993);
  });
});
