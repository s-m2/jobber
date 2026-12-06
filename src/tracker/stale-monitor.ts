
import { createRepositories } from '../core/db/repositories.js';
import type { WorkspaceContext } from '../core/workspace.js';
import type { ApplicationStatus } from '../core/db/schema.js';

export interface StaleMonitorConfig {
  
  staleAfterDays: number;
  
  followUpAfterDays: number;
  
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


function daysBetween(olderMs: number, newerMs: number): number {
  return Math.floor((newerMs - olderMs) / (24 * 60 * 60 * 1000));
}


export async function checkStaleApplications(
  ctx: WorkspaceContext,
  config: Partial<StaleMonitorConfig> = {}
): Promise<StaleMonitorStats> {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const now = Date.now();
  const stats: StaleMonitorStats = { scanned: 0, transitioned: 0, followUps: [], errors: [] };

  const staleCutoffMs = now - cfg.staleAfterDays * 24 * 60 * 60 * 1000;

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

  const followUpStatuses: ApplicationStatus[] = ['no_response', 'interviewing'];

  for (const status of followUpStatuses) {
    const apps = await repos.applicationsRepo.findByStatus(status);
    const followUpDays = status === 'interviewing' ? cfg.interviewFollowUpAfterDays : cfg.followUpAfterDays;

    for (const app of apps) {
      const daysSince = daysBetween(app.lastEventAt, now);
      if (daysSince >= followUpDays) {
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
