// ============================================================================
// Applier Adapters — Ashby
// ============================================================================

import { BaseAtsAdapter } from './base.js';

/**
 * Ashby ATS adapter (jobs.ashbyhq.com).
 */
export class AshbyAdapter extends BaseAtsAdapter {
  readonly atsType = 'ashby';

  canHandle(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.includes('ashbyhq.com') || lower.includes('jobs.ashbyhq.com');
  }
}
