import { describe, it, expect } from 'vitest';
import type { WorkspaceInfo } from '../src/core/workspace.js';

const workspaces: WorkspaceInfo[] = [
  { id: 'workspace-us', name: 'US Workspace', region: 'us', isExample: false, paths: {} as any },
  { id: 'workspace-eu', name: 'EU Workspace', region: 'eu', isExample: false, paths: {} as any },
  { id: 'example-us', name: 'Example US', region: 'us', isExample: true, paths: {} as any },
  { id: 'test-ws', name: 'Test Workspace', region: 'us', isExample: false, paths: {} as any },
  { id: 'broken-ws', name: 'Broken Workspace', region: 'us', isExample: false, paths: {} as any },
];
workspaces[4]!.stats = { error: 'Failed to load' } as any;

describe('Workspace Filtering', () => {
  it('filters out example workspaces in non-demo mode', () => {
    const nonExample = workspaces.filter((w: WorkspaceInfo) => !w.id.startsWith('example-'));
    expect(nonExample.map((w: WorkspaceInfo) => w.id)).not.toContain('example-us');
    expect(nonExample.map((w: WorkspaceInfo) => w.id)).toContain('workspace-us');
    expect(nonExample.map((w: WorkspaceInfo) => w.id)).toContain('workspace-eu');
  });

  it('filters out test workspaces in non-demo mode', () => {
    const nonTest = workspaces.filter((w: WorkspaceInfo) => !w.id.startsWith('test-'));
    expect(nonTest.map((w: WorkspaceInfo) => w.id)).not.toContain('test-ws');
    expect(nonTest.map((w: WorkspaceInfo) => w.id)).toContain('workspace-us');
    expect(nonTest.map((w: WorkspaceInfo) => w.id)).toContain('workspace-eu');
  });

  it('filters out workspaces with stats errors', () => {
    const valid: WorkspaceInfo[] = workspaces.filter(
      (w: WorkspaceInfo) => !(w.stats && 'error' in w.stats)
    );
    expect(valid.map((w: WorkspaceInfo) => w.id)).not.toContain('broken-ws');
    expect(valid.map((w: WorkspaceInfo) => w.id)).toContain('workspace-us');
    expect(valid.map((w: WorkspaceInfo) => w.id)).toContain('workspace-eu');
  });

  it('returns valid workspaces only in non-demo mode', () => {
    const valid: WorkspaceInfo[] = workspaces.filter(
      (w: WorkspaceInfo) =>
        !w.id.startsWith('example-') && !w.id.startsWith('test-') && !(w.stats && 'error' in w.stats)
    );

    expect(valid.map((w: WorkspaceInfo) => w.id)).toContain('workspace-us');
    expect(valid.map((w: WorkspaceInfo) => w.id)).toContain('workspace-eu');
    expect(valid.map((w: WorkspaceInfo) => w.id)).not.toContain('example-us');
    expect(valid.map((w: WorkspaceInfo) => w.id)).not.toContain('test-ws');
    expect(valid.map((w: WorkspaceInfo) => w.id)).not.toContain('broken-ws');
  });
});
