// ============================================================================
// Applier Adapters — Shared Types
// ============================================================================
//
// Defines the `AtsAdapter` contract implemented by every ATS-specific adapter
// (Greenhouse, Lever, Ashby, Generic, ...). Adapters are registered by the
// apply pipeline and selected via `canHandle(url)`.
// ============================================================================

import type { ApplyContext, ApplyResult } from '../types.js';

/**
 * Contract for an ATS (Applicant Tracking System) adapter.
 *
 * Each adapter owns a specific `atsType` (e.g. 'greenhouse', 'lever', 'generic')
 * and decides via `canHandle(url)` whether it can apply to a given URL.
 */
export interface AtsAdapter {
  readonly atsType: string;
  canHandle(url: string): boolean;
  apply(ctx: ApplyContext): Promise<ApplyResult>;
}
