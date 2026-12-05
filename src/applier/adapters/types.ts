// ============================================================================
// Applier Adapters — ATS Adapter Interface
// ============================================================================
//
// Defines the AtsAdapter contract implemented by Greenhouse, Lever, and Ashby
// adapters. Each adapter handles a specific ATS domain, fills application forms
// via the form engine, uploads the tailored resume PDF, captures a receipt
// screenshot, and stops before Submit when dryRun is true.
// ============================================================================

import type { ApplyContext, ApplyResult } from '../types.js';

/**
 * An ATS-specific application adapter.
 *
 * Implementations must:
 *   - Declare their `atsType` (e.g. 'greenhouse', 'lever', 'ashby').
 *   - Implement `canHandle(url)` to match their ATS domain.
 *   - Implement `apply(ctx)` to fill the form, upload the resume, and return
 *     an ApplyResult (applied / dry_run_ok / needs_review / failed).
 */
export interface AtsAdapter {
  readonly atsType: string;
  canHandle(url: string): boolean;
  apply(ctx: ApplyContext): Promise<ApplyResult>;
}
