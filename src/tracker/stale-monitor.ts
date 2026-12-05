// ============================================================================
// Tracker — Stale Application Monitor
// ============================================================================
//
// Transitions applications in `applied` status to `no_response` after a
// configurable number of days (default 14) since their last event, and flags
// follow-up suggestions for applications that have languished in `no_response`
// or `interviewing` without progress.
//
// All functions take an explicit WorkspaceContext so they work with
// workspace-isolated databases (see src/core/workspace.ts).
// ============================================================================

import { createRepositories } from '../core/db/repositories.js';
import type { WorkspaceContext } from '../core/workspace.js';
import type { ApplicationStatus } from '../core/db/schema.js';

export interface StaleMonitorConfig {
  /** Days after which an `applied` application is considered stale. Default 14. */
  staleAfterDays: number;
  /** Days after which a `no_response` application warrants a follow-up nudge. Default 7. */
  followUpAfterDays: number;
  /** Days after which an `interviewing` application warrants a follow-up nudge. Default 7. */
  interviewFollowUpAfterDays: number;
}

export const DEFAULT_CONFIG: StaleMonitorConfig = {
  staleAfterDays: 14,
  followUpAfterDays: 7,
  interviewFollowUpAfterDays: 7,
};

export interface StaleFollowUp {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  status: ApplicationStatus;
  daysSinceLastEvent: number;
  reason: string;
}

export interface StaleMonitorStats {
  scanned: number;
  transitioned: number;
  followUps: StaleFollowUp[];
  errors: string[];
}

/**
 * Number of days between two Unix-ms timestamps.
 */
function daysBetween(olderMs: number, newerMs: number): number {
  return Math.floor((newerMs - olderMs) / (24 * 60 * 60 * 1000));
}

/**
 * Scan all `applied` applications and transition those whose last event is
 * older than `staleAfterDays` to `no_response`. Also collect follow-up
 * suggestions for applications in `no_response` or `interviewing` that have
 * not progressed.
 *
 * @param ctx - Workspace context (provides db, sqlite, preferences).
 * @param config - Partial config; defaults applied for missing fields.
 * @returns Stats including transition count and follow-up suggestions.
 */
export async function checkStaleApplications(
  ctx: WorkspaceContext,
  config: Partial<StaleMonitorConfig> = {}
): Promise<StaleMonitorStats> {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const now = Date.now();
  const stats: StaleMonitorStats = { scanned: 0, transitioned: 0, followUps: [], errors: [] };

  const staleCutoffMs = now - cfg.staleAfterDays * 24 * 60 * 60 * 1000;

  // --- 1. Transition `applied` -> `no_response` when stale ---
  const appliedApps = await repos.applicationsRepo.findByStatus('applied');
  stats.scanned = appliedApps.length;

  for (const app of appliedApps) {
    try {
      const daysSince = daysBetween(app.lastEventAt, now);
      if (daysSince >= cfg.staleAfterDays) {
        await repos.applicationsRepo.transitionStatus(app.id, 'no_response', {
          eventType: 'status_changed',
          source: 'pipeline',
          payload: {
            reason: 'stale_no_response',
            staleAfterDays: cfg.staleAfterDays,
            daysSinceLastEvent: daysSince,
          },
        });
        stats.transitioned++;
      }
    } catch (error) {
      stats.errors.push(
        `Failed to transition application ${app.id} to no_response: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      );
    }
  }

  // --- 2. Collect follow-up suggestions for `no_response` and `interviewing` ---
  const followUpStatuses: ApplicationStatus[] = ['no_response', 'interviewing'];

  for (const status of followUpStatuses) {
    const apps = await repos.applicationsRepo.findByStatus(status);
    const followUpDays = status === 'interviewing' ? cfg.interviewFollowUpAfterDays : cfg.followUpAfterDays;

    for (const app of apps) {
      const daysSince = daysBetween(app.lastEventAt, now);
      if (daysSince >= followUpDays) {
        // Load the job for company/title context
        const job = await repos.jobsRepo.findById(app.jobId);
        if (!job) continue;

        stats.followUps.push({
          applicationId: app.id,
          jobId: job.id,
          company: job.company,
          title: job.title,
          status: app.status,
          daysSinceLastEvent: daysSince,
          reason:
            status === 'no_response'
              ? `No response for ${daysSince} day(s) since application — consider following up`
              : `Interviewing for ${daysSince} day(s) without update — consider checking in`,
        });
      }
    }
  }

  return stats;
}
