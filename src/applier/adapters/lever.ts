// ============================================================================
// Applier Adapters — Lever
// ============================================================================

import { BaseAtsAdapter } from './base.js';

/**
 * Lever ATS adapter (jobs.lever.co).
 */
export class LeverAdapter extends BaseAtsAdapter {
  readonly atsType = 'lever';

  canHandle(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.includes('lever.co') || lower.includes('jobs.lever.co');
  }
}
