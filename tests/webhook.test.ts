// ============================================================================
// Tests — Webhook Notifications
// ============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resolveWebhookConfig,
  buildWebhookUrl,
  buildWebhookBody,
  sendWebhook,
  formatDailyDigest,
  formatNeedsReviewAlert,
  type WebhookConfig,
  type WebhookPayload,
} from '../src/notifications/webhook.js';

// Mock fetch globally
const mockFetch = vi.fn();
globalThis.fetch = mockFetch as any;

const baseConfig: WebhookConfig = {
  enabled: true,
  type: 'http',
  url: 'https://hooks.example.com/jobber',
};

beforeEach(() => {
  mockFetch.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveWebhookConfig', () => {
  it('returns defaults when nothing is configured', () => {
    const result = resolveWebhookConfig({}, {});
    expect(result.enabled).toBe(false);
    expect(result.type).toBe('http');
    expect(result.url).toBe('');
  });

  it('applies preferences', () => {
    const result = resolveWebhookConfig(
      { notifications: { webhook: { enabled: true, type: 'discord', url: 'https://discord.example.com/hook' } } },
      {}
    );
    expect(result.enabled).toBe(true);
    expect(result.type).toBe('discord');
    expect(result.url).toBe('https://discord.example.com/hook');
  });

  it('environment overrides preferences', () => {
    const result = resolveWebhookConfig(
      { notifications: { webhook: { enabled: true, type: 'http', url: 'https://pref.example.com' } } },
      { JOBBER_WEBHOOK_URL: 'https://env.example.com', JOBBER_WEBHOOK_TYPE: 'telegram' }
    );
    expect(result.url).toBe('https://env.example.com');
    expect(result.type).toBe('telegram');
  });

  it('parses JOBBER_WEBHOOK_ENABLED', () => {
    const on = resolveWebhookConfig({}, { JOBBER_WEBHOOK_ENABLED: 'true' });
    expect(on.enabled).toBe(true);

    const off = resolveWebhookConfig({}, { JOBBER_WEBHOOK_ENABLED: 'false' });
    expect(off.enabled).toBe(false);
  });
});

describe('buildWebhookUrl', () => {
  it('returns null when not enabled', () => {
    expect(buildWebhookUrl({ ...baseConfig, enabled: false })).toBeNull();
  });

  it('returns null when no URL', () => {
    expect(buildWebhookUrl({ ...baseConfig, url: '' })).toBeNull();
  });

  it('returns URL for http type', () => {
    expect(buildWebhookUrl(baseConfig)).toBe('https://hooks.example.com/jobber');
  });

  it('returns Telegram API URL for telegram type', () => {
    const cfg: WebhookConfig = { ...baseConfig, type: 'telegram', botToken: '123:ABC', chatId: '456' };
    const url = buildWebhookUrl(cfg);
    expect(url).toContain('https://api.telegram.org/bot123:ABC/sendMessage');
    expect(url).toContain('chat_id=456');
  });

  it('returns null for telegram without botToken', () => {
    const cfg: WebhookConfig = { ...baseConfig, type: 'telegram', chatId: '456' };
    expect(buildWebhookUrl(cfg)).toBeNull();
  });

  it('returns URL for discord type', () => {
    const cfg: WebhookConfig = { ...baseConfig, type: 'discord' };
    expect(buildWebhookUrl(cfg)).toBe('https://hooks.example.com/jobber');
  });
});

describe('buildWebhookBody', () => {
  const payload: WebhookPayload = { text: 'Hello, world!' };

  it('returns raw payload for http type', () => {
    const result = buildWebhookBody(baseConfig, payload);
    expect(result).toEqual(payload);
  });

  it('returns Telegram-shaped body for telegram type', () => {
    const cfg: WebhookConfig = { ...baseConfig, type: 'telegram', botToken: '123:ABC', chatId: '456' };
    const result = buildWebhookBody(cfg, payload) as Record<string, unknown>;
    expect(result.chat_id).toBe('456');
    expect(result.text).toBe('Hello, world!');
    expect(result.parse_mode).toBe('Markdown');
  });

  it('returns Discord-shaped body for discord type', () => {
    const cfg: WebhookConfig = { ...baseConfig, type: 'discord' };
    const result = buildWebhookBody(cfg, payload) as Record<string, unknown>;
    expect(result.content).toBe('Hello, world!');
  });
});

describe('sendWebhook', () => {
  it('returns not sent when webhook not configured', async () => {
    const result = await sendWebhook({ enabled: false, type: 'http', url: '' }, { text: 'test' });
    expect(result.sent).toBe(false);
    expect(result.error).toContain('not configured');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('sends POST request and returns success', async () => {
    mockFetch.mockResolvedValue(new Response('ok', { status: 200 }));
    const result = await sendWebhook(baseConfig, { text: 'test' });
    expect(result.sent).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://hooks.example.com/jobber',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ text: 'test' }) })
    );
  });

  it('returns error on non-2xx response', async () => {
    mockFetch.mockResolvedValue(new Response('error', { status: 500 }));
    const result = await sendWebhook(baseConfig, { text: 'test' });
    expect(result.sent).toBe(false);
    expect(result.statusCode).toBe(500);
    expect(result.error).toContain('HTTP 500');
  });

  it('returns error on fetch exception', async () => {
    mockFetch.mockRejectedValue(new Error('network down'));
    const result = await sendWebhook(baseConfig, { text: 'test' });
    expect(result.sent).toBe(false);
    expect(result.error).toContain('network down');
  });
});

describe('formatDailyDigest', () => {
  it('formats a successful run', () => {
    const payload = formatDailyDigest({
      mode: 'full',
      dryRun: true,
      durationMs: 5000,
      stats: { discovered: 10, inserted: 3, applied: 2, transitionedToNoResponse: 1 },
      error: undefined,
    });
    expect(payload.text).toContain('Jobber Run Report');
    expect(payload.text).toContain('Mode: full');
    expect(payload.text).toContain('(dry-run)');
    expect(payload.text).toContain('discovered: 10');
    expect(payload.text).toContain('inserted: 3');
    expect(payload.text).toContain('applied: 2');
    expect(payload.text).toContain('✅ OK');
  });

  it('formats a failed run', () => {
    const payload = formatDailyDigest({
      mode: 'full',
      dryRun: false,
      durationMs: 1000,
      stats: {},
      error: 'IMAP connection refused',
    });
    expect(payload.text).toContain('❌ Failed: IMAP connection refused');
    expect(payload.text).not.toContain('(dry-run)');
  });
});

describe('formatNeedsReviewAlert', () => {
  it('formats a needs_review alert', () => {
    const payload = formatNeedsReviewAlert({
      applicationId: 'app-123',
      jobId: 'job-456',
      company: 'Acme Corp',
      title: 'Senior Engineer',
      reason: 'CAPTCHA detected',
    });
    expect(payload.text).toContain('needs_review alert');
    expect(payload.text).toContain('Senior Engineer @ Acme Corp');
    expect(payload.text).toContain('CAPTCHA detected');
    expect(payload.text).toContain('app-123');
  });
});
