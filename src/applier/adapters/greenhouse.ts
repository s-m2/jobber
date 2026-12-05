// ============================================================================
// Applier Adapters — Greenhouse
// ============================================================================

import { BaseAtsAdapter } from './base.js';

/**
 * Greenhouse ATS adapter (boards.greenhouse.io).
 */
export class GreenhouseAdapter extends BaseAtsAdapter {
  readonly atsType = 'greenhouse';

  canHandle(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.includes('greenhouse.io') || lower.includes('boards.greenhouse.io');
  }
}
