import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  discoverWorkspaces,
  resolveWorkspacePaths,
  createWorkspaceContext,
  WorkspaceManager,
} from '../src/core/workspace.js';
import { resetConfigCache } from '../src/core/config.js';

describe('Multi-Workspace Support', () => {
  const originalKey = process.env.OPENROUTER_API_KEY;

  beforeEach(() => {
    resetConfigCache();
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.OPENROUTER_API_KEY;
    } else {
      process.env.OPENROUTER_API_KEY = originalKey;
    }
    resetConfigCache();
  });

  it('rejects invalid workspace IDs (path traversal protection)', () => {
    expect(() => resolveWorkspacePaths('../etc')).toThrow(/Invalid workspace ID/);
    expect(() => resolveWorkspacePaths('us/eu')).toThrow(/Invalid workspace ID/);
  });

  it('discovers example-us and example-eu when includeExamples is true', () => {
    const examples = discoverWorkspaces({ includeExamples: true });
    const ids = examples.map((w) => w.id);
    expect(ids).toContain('example-us');
    expect(ids).toContain('example-eu');

    const us = examples.find((w) => w.id === 'example-us')!;
    const eu = examples.find((w) => w.id === 'example-eu')!;
    expect(us.region).toBe('us');
    expect(eu.region).toBe('eu');
  });

  it('excludes example-* workspaces by default', () => {
    const active = discoverWorkspaces();
    expect(active.every((w) => !w.id.startsWith('example-'))).toBe(true);
  });

  it('opens isolated WorkspaceContexts concurrently with distinct contact info and DBs', () => {
    const usCtx = createWorkspaceContext('example-us', { dbPathOverride: ':memory:' });
    const euCtx = createWorkspaceContext('example-eu', { dbPathOverride: ':memory:' });

    try {
      expect(usCtx.id).toBe('example-us');
      expect(euCtx.id).toBe('example-eu');
      expect(usCtx.preferences.identity.email).not.toBe(euCtx.preferences.identity.email);
      expect(usCtx.preferences.tracks.us_remote.enabled).toBe(true);
      expect(usCtx.preferences.tracks.pl_eu_english.enabled).toBe(false);
      expect(euCtx.preferences.tracks.us_remote.enabled).toBe(false);
      expect(euCtx.preferences.tracks.pl_eu_english.enabled).toBe(true);
      expect(usCtx.preferences.workspace?.w2Policy).toBe('permissive');
      expect(usCtx.sqlite).not.toBe(euCtx.sqlite);
    } finally {
      usCtx.close();
      euCtx.close();
    }
  });

  it('WorkspaceManager lists and closes workspaces cleanly', () => {
    const manager = new WorkspaceManager({ includeExamples: true });
    const list = manager.list();
    expect(list.length).toBeGreaterThanOrEqual(2);
    manager.closeAll();
  });
});
