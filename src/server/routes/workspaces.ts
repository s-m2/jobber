import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { WorkspaceManager, discoverWorkspaces, createWorkspaceContext } from '../../core/workspace.js';
import { createRepositories } from '../../core/db/repositories.js';
import { jobs as jobsTable, evaluations, type ApplicationStatus } from '../../core/db/schema.js';
import { eq, sql, and } from 'drizzle-orm';
import { createReadStream } from 'node:fs';
import { extname } from 'node:path';

const JobsQuerySchema = z.object({
  status: z.string().optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  source: z.string().optional(),
  search: z.string().optional(),
  limit: z.coerce.number().int().positive().default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});

const ApplicationPatchSchema = z.object({
  status: z.string(),
  notes: z.string().optional(),
});

function getContentType(filename: string): string {
  const ext = extname(filename).toLowerCase();
  switch (ext) {
    case '.pdf':
      return 'application/pdf';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

export async function registerWorkspaceRoutes(
  app: FastifyInstance,
  opts?: { demo?: boolean; manager?: WorkspaceManager }
) {
  const manager = opts?.manager ?? new WorkspaceManager({ includeExamples: true });

  app.get('/api/workspaces', async (request, reply) => {
    try {
      const { demo } = request.query as { demo?: string };
      const isDemo = demo === 'true';
      const workspaces = manager.list();
      const results = [];

      for (const ws of workspaces) {
        const isExample = ws.id.startsWith('example-');
        const isTest = ws.id.startsWith('test-');
        const hasStatsError = Boolean(
          ws.stats?.recentRuns?.some((r) => r.error)
        );

        if (isDemo) {
          if (!isExample || hasStatsError) continue;
        } else {
          if (isExample || isTest || hasStatsError) continue;
        }

        try {
          const ctx = manager.get(ws.id);
          const repos = createRepositories(ctx.db, ctx.sqlite);

          const jobsCount = await repos.jobsRepo.count();
          const jobsByTrack = await ctx.db
            .select({ track: jobsTable.track, count: sql<number>`count(*)` })
            .from(jobsTable)
            .groupBy(jobsTable.track)
            .all();

          const apps = await repos.applicationsRepo.findAll({ limit: 10000 });
          const byStatus: Record<string, number> = {};
          for (const app of apps) {
            byStatus[app.status] = (byStatus[app.status] || 0) + 1;
          }

          const recentRuns = await repos.runsRepo.findRecent(5);

          results.push({
            id: ws.id,
            name: ws.name,
            region: ws.region,
            isExample: ws.isExample,
            stats: {
              totalJobs: jobsCount,
              jobsByTrack: Object.fromEntries(jobsByTrack.map(t => [t.track, Number(t.count)])),
              totalApplications: apps.length,
              applicationsByStatus: byStatus,
              recentRuns: recentRuns.map(r => ({
                id: r.id,
                mode: r.mode,
                startedAt: r.startedAt,
                finishedAt: r.finishedAt,
                error: r.error,
              })),
            },
          });
        } catch (error) {
          console.warn(`Failed to get stats for workspace ${ws.id}:`, error);
          results.push({
            id: ws.id,
            name: ws.name,
            region: ws.region,
            isExample: ws.isExample,
            stats: { error: 'Failed to load workspace stats' },
          });
        }
      }

      return { workspaces: results };
    } catch (error) {
      reply.code(500);
      return { error: 'Failed to list workspaces', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.get('/api/workspaces/:ws/jobs', async (request, reply) => {
    const { ws } = request.params as { ws: string };
    const query = JobsQuerySchema.parse(request.query);

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const conditions = [];

      if (query.status) {
        const apps = await repos.applicationsRepo.findAll({ status: query.status as ApplicationStatus, limit: 10000 });
        const jobIds = apps.map(a => a.jobId);
        if (jobIds.length === 0) {
          return { jobs: [], total: 0, limit: query.limit, offset: query.offset };
        }
        conditions.push(sql`${jobsTable.id} IN (${sql.join(jobIds.map(id => sql`${id}`), sql`, `)})`);
      }

      if (query.minScore !== undefined) {
        const evals = await ctx.db
          .select({ jobId: evaluations.jobId })
          .from(evaluations)
          .where(sql`${evaluations.score} >= ${query.minScore}`)
          .all();
        const jobIds = evals.map(e => e.jobId);
        if (jobIds.length === 0) {
          return { jobs: [], total: 0, limit: query.limit, offset: query.offset };
        }
        conditions.push(sql`${jobsTable.id} IN (${sql.join(jobIds.map(id => sql`${id}`), sql`, `)})`);
      }

      if (query.source) {
        conditions.push(eq(jobsTable.source, sql`${query.source}`));
      }

      if (query.search) {
        const searchTerm = `%${query.search}%`;
        conditions.push(sql`(${jobsTable.company} LIKE ${searchTerm} OR ${jobsTable.title} LIKE ${searchTerm} OR ${jobsTable.descriptionMd} LIKE ${searchTerm})`);
      }

      const baseQuery = ctx.db.select().from(jobsTable);
      const whereQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
      const orderedQuery = whereQuery.orderBy(sql`${jobsTable.discoveredAt} DESC`);

      const countResult = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(jobsTable)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .get();
      const total = Number(countResult?.count ?? 0);

      const limitedQuery = orderedQuery.limit(query.limit).offset(query.offset);
      const jobs = await limitedQuery.all();

      const enrichedJobs = await Promise.all(jobs.map(async (job) => {
        const evaluation = await repos.evaluationsRepo.findByJobId(job.id);
        const application = await repos.applicationsRepo.findByJobId(job.id);
        return {
          ...job,
          contractTypes: JSON.parse(job.contractTypesJson || '[]'),
          evaluation: evaluation ? {
            eligibilityVerdict: evaluation.eligibilityVerdict,
            score: evaluation.score,
            rationale: evaluation.rationale,
            rubric: JSON.parse(evaluation.rubricJson || '{}'),
            disqualificationReasons: JSON.parse(evaluation.disqualificationReasonsJson || '[]'),
          } : null,
          application: application ? {
            id: application.id,
            status: application.status,
            notes: application.notes,
            resumePdfPath: application.resumePdfPath,
            coverLetterPath: application.coverLetterPath,
            appliedAt: application.appliedAt,
          } : null,
        };
      }));

      return { jobs: enrichedJobs, total, limit: query.limit, offset: query.offset };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.get('/api/workspaces/:ws/jobs/:id', async (request, reply) => {
    const { ws, id } = request.params as { ws: string; id: string };

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const job = await repos.jobsRepo.findById(id);
      if (!job) {
        reply.code(404);
        return { error: 'Job not found' };
      }

      const evaluation = await repos.evaluationsRepo.findByJobId(id);
      const application = await repos.applicationsRepo.findByJobId(id);
      const events = application ? await repos.applicationEventsRepo.findByApplicationId(application.id) : [];
      const emails = application ? await repos.emailsRepo.findByApplicationId(application.id) : [];

      return {
        job: {
          ...job,
          contractTypes: JSON.parse(job.contractTypesJson || '[]'),
        },
        evaluation: evaluation ? {
          ...evaluation,
          disqualificationReasons: JSON.parse(evaluation.disqualificationReasonsJson || '[]'),
          rubric: JSON.parse(evaluation.rubricJson || '{}'),
        } : null,
        application: application ? {
          ...application,
          submittedAnswers: JSON.parse(application.submittedAnswersJson || '{}'),
          needsReviewPayload: JSON.parse(application.needsReviewPayloadJson || '{}'),
          factCheck: JSON.parse(application.factCheckJson || '{}'),
        } : null,
        events: events.map(e => ({
          ...e,
          payload: JSON.parse(e.payloadJson),
        })),
        emails: emails.map(e => ({
          ...e,
        })),
      };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace or job not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.patch('/api/workspaces/:ws/applications/:id', async (request, reply) => {
    const { ws, id } = request.params as { ws: string; id: string };
    const body = ApplicationPatchSchema.parse(request.body);

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const application = await repos.applicationsRepo.findById(id);
      if (!application) {
        reply.code(404);
        return { error: 'Application not found' };
      }

      const { isValidTransition, getValidNextStatuses } = await import('../../core/db/repositories.js');
      if (!isValidTransition(application.status, body.status as ApplicationStatus)) {
        reply.code(400);
        return {
          error: 'Invalid status transition',
          from: application.status,
          to: body.status,
          validNext: getValidNextStatuses(application.status),
        };
      }

      const { application: _updatedApp, event } = await repos.applicationsRepo.transitionStatus(id, body.status as ApplicationStatus, {
        source: 'user',
        payload: { notes: body.notes ?? '' },
      });

      if (body.notes !== undefined) {
        await repos.applicationsRepo.update(id, { notes: body.notes });
      }

      const finalApp = await repos.applicationsRepo.findById(id);

      return {
        application: {
          ...finalApp!,
          submittedAnswers: JSON.parse(finalApp!.submittedAnswersJson || '{}'),
          needsReviewPayload: JSON.parse(finalApp!.needsReviewPayloadJson || '{}'),
          factCheck: JSON.parse(finalApp!.factCheckJson || '{}'),
        },
        event: {
          ...event,
          payload: JSON.parse(event.payloadJson),
        },
      };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace or application not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.get('/api/workspaces/:ws/artifacts/:jobId/:filename', async (request, reply) => {
    const { ws, jobId, filename } = request.params as { ws: string; jobId: string; filename: string };

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const job = await repos.jobsRepo.findById(jobId);
      if (!job) {
        reply.code(404);
        return { error: 'Job not found' };
      }

      const allowedFiles = ['resume.pdf', 'cover-letter.md', 'receipt.png', 'tailored-resume.json', 'fact-check.json'];
      if (!allowedFiles.includes(filename)) {
        reply.code(400);
        return { error: 'Invalid artifact filename' };
      }

      const resolvedArtifactsDir = ctx.paths.artifactsDir;
      const requestedPath = new URL(`file://${resolvedArtifactsDir}/${jobId}/${filename}`).pathname;
      const normalizedRequestedPath = requestedPath.replace(/\\/g, '/');
      const normalizedBasePath = resolvedArtifactsDir.replace(/\\/g, '/');

      if (!normalizedRequestedPath.startsWith(normalizedBasePath + '/')) {
        reply.code(403);
        return { error: 'Access denied' };
      }

      const { existsSync } = await import('node:fs');
      if (!existsSync(requestedPath)) {
        reply.code(404);
        return { error: 'Artifact not found' };
      }

      const contentType = getContentType(filename);
      const stream = createReadStream(requestedPath);
      return reply.type(contentType).send(stream);
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.get('/api/workspaces/:ws/runs', async (request, reply) => {
    const { ws } = request.params as { ws: string };
    const query = request.query as { limit?: string };
    const limit = parseInt(query.limit || '20', 10);

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const runsList = await repos.runsRepo.findRecent(limit);

      return {
        runs: runsList.map(r => ({
          ...r,
          stats: JSON.parse(r.statsJson || '{}'),
        })),
      };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.post('/api/workspaces/:ws/runs', async (request, reply) => {
    const { ws } = request.params as { ws: string };
    const body = z.object({
      mode: z.enum(['discover', 'score', 'tailor', 'apply', 'sync_mail', 'full']),
      dryRun: z.boolean().default(true),
    }).parse(request.body);

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const { ulid } = await import('ulid');
      const runId = ulid();

      const newRun = {
        id: runId,
        mode: body.mode,
        dryRun: body.dryRun,
        startedAt: Date.now(),
        finishedAt: null,
        statsJson: '{}',
        llmTokensUsed: 0,
        llmCostUsd: 0,
        error: null,
      };

      await repos.runsRepo.create(newRun);

      return { run: { ...newRun, stats: {} } };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.get('/api/metrics/public', async (request, reply) => {
    try {
      const workspaces = discoverWorkspaces({ includeExamples: Boolean(opts?.demo) });

      if (workspaces.length === 0) {
        return {
          funnel: { jobsDiscovered: 0, applicationsCreated: 0 },
          byStatus: {},
          byTrack: {},
          totalRuns: 0,
          totalLLMTokens: 0,
          totalLLMCostUsd: 0,
          workspaceCount: 0,
          generatedAt: new Date().toISOString(),
        };
      }

      let totalJobs = 0;
      let totalApplications = 0;
      const byStatus: Record<string, number> = {};
      const byTrack: Record<string, number> = {};
      let totalRuns = 0;
      let totalTokens = 0;
      let totalCost = 0;

      for (const ws of workspaces) {
        try {
          const ctx = createWorkspaceContext(ws.id);
          const repos = createRepositories(ctx.db);

          const jobs = await repos.jobsRepo.findAll({ limit: 10000 });
          totalJobs += jobs.length;

          for (const job of jobs) {
            byTrack[job.track] = (byTrack[job.track] || 0) + 1;
          }

          const apps = await repos.applicationsRepo.findAll({ limit: 10000 });
          totalApplications += apps.length;
          for (const app of apps) {
            byStatus[app.status] = (byStatus[app.status] || 0) + 1;
          }

          const runsList = await repos.runsRepo.findRecent(1000);
          totalRuns += runsList.length;
          for (const run of runsList) {
            totalTokens += run.llmTokensUsed;
            totalCost += run.llmCostUsd;
          }

          ctx.close();
        } catch (error) {
          console.warn(`Failed to read workspace ${ws.id} for metrics:`, error);
        }
      }

      return {
        funnel: {
          jobsDiscovered: totalJobs,
          applicationsCreated: totalApplications,
        },
        byStatus,
        byTrack,
        totalRuns,
        totalLLMTokens: totalTokens,
        totalLLMCostUsd: Number(totalCost.toFixed(4)),
        workspaceCount: workspaces.length,
        generatedAt: new Date().toISOString(),
      };
    } catch (error) {
      reply.code(500);
      return { error: 'Failed to generate metrics', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });
}