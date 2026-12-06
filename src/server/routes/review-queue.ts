
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { WorkspaceManager } from '../../core/workspace.js';
import { createRepositories } from '../../core/db/repositories.js';
import { normalizeQuestion } from '../../applier/form-engine.js';
import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';

const ReviewAnswersSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

const ReviewResolveSchema = z.object({
  status: z.enum(['applying', 'applied', 'skipped']),
});

interface PendingQuestion {
  fieldRef: string;
  fieldLabel: string;
  question: string;
  fieldType: string;
  required: boolean;
  options?: string[];
}

interface NeedsReviewPayload {
  screenshotPath?: string;
  pendingQuestions?: PendingQuestion[];
}

export async function registerReviewQueueRoutes(
  app: FastifyInstance,
  opts?: { manager?: WorkspaceManager }
) {
  const manager = opts?.manager ?? new WorkspaceManager({ includeExamples: true });

  app.get('/api/workspaces/:ws/review-queue', async (request, reply) => {
    const { ws } = request.params as { ws: string };

    try {
      const ctx = manager.get(ws);
      const repos = createRepositories(ctx.db, ctx.sqlite);

      const applications = await repos.applicationsRepo.findByStatus('needs_review');

      const items = await Promise.all(
        applications.map(async (app) => {
          const job = await repos.jobsRepo.findById(app.jobId);
          const payload = (JSON.parse(app.needsReviewPayloadJson || '{}') as NeedsReviewPayload) ?? {};

          return {
            id: app.id,
            applicationId: app.id,
            jobId: app.jobId,
            company: job?.company ?? 'Unknown',
            title: job?.title ?? 'Unknown',
            track: (job?.track ?? 'us_remote') as 'us_remote' | 'pl_eu_english',
            status: app.status,
            reason: app.needsReviewReason ?? null,
            screenshotPath: payload.screenshotPath ?? app.receiptScreenshotPath ?? null,
            pendingQuestions: payload.pendingQuestions ?? [],
            lastEventAt: app.lastEventAt,
          };
        })
      );

      return { items };
    } catch (error) {
      reply.code(404);
      return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  app.post(
    '/api/workspaces/:ws/review-queue/:applicationId/answers',
    async (request, reply) => {
      const { ws, applicationId } = request.params as { ws: string; applicationId: string };
      const body = ReviewAnswersSchema.parse(request.body);

      try {
        const ctx = manager.get(ws);
        const repos = createRepositories(ctx.db, ctx.sqlite);

        const application = await repos.applicationsRepo.findById(applicationId);
        if (!application) {
          reply.code(404);
          return { error: 'Application not found' };
        }

        const payload = (JSON.parse(
          application.needsReviewPayloadJson || '{}'
        ) as NeedsReviewPayload) ?? {};
        const pendingQuestions = payload.pendingQuestions ?? [];

        const now = Date.now();
        for (const question of pendingQuestions) {
          const answer = body.answers[question.fieldRef];
          if (answer === undefined || answer === '') continue;
          await repos.qaMemoryRepo.upsert({
            questionPattern: question.question,
            normalizedKey: normalizeQuestion(question.question),
            answer,
            source: 'user_review',
            updatedAt: now,
          });
        }

        const submittedAnswers: Record<string, string> = {};
        for (const question of pendingQuestions) {
          const answer = body.answers[question.fieldRef];
          if (answer !== undefined && answer !== '') {
            submittedAnswers[question.fieldLabel] = answer;
          }
        }

        const existingSubmitted = (JSON.parse(
          application.submittedAnswersJson || '{}'
        ) as Record<string, string>) ?? {};
        await repos.applicationsRepo.update(applicationId, {
          submittedAnswersJson: JSON.stringify({ ...existingSubmitted, ...submittedAnswers }),
        });

        return {
          applicationId,
          upserted: Object.keys(submittedAnswers).length,
        };
      } catch (error) {
        reply.code(404);
        return {
          error: 'Workspace or application not found',
          details: error instanceof Error ? error.message : 'Unknown error',
        };
      }
    }
  );

  app.post(
    '/api/workspaces/:ws/review-queue/:applicationId/resolve',
    async (request, reply) => {
      const { ws, applicationId } = request.params as { ws: string; applicationId: string };
      const body = ReviewResolveSchema.parse(request.body);

      try {
        const ctx = manager.get(ws);
        const repos = createRepositories(ctx.db, ctx.sqlite);

        const application = await repos.applicationsRepo.findById(applicationId);
        if (!application) {
          reply.code(404);
          return { error: 'Application not found' };
        }

        const { application: updatedApp, event } = await repos.applicationsRepo.transitionStatus(
          applicationId,
          body.status,
          { source: 'user', payload: { resolvedVia: 'review-queue' } }
        );

        return {
          application: {
            ...updatedApp,
            submittedAnswers: JSON.parse(updatedApp.submittedAnswersJson || '{}'),
            needsReviewPayload: JSON.parse(updatedApp.needsReviewPayloadJson || '{}'),
          },
          event: {
            ...event,
            payload: JSON.parse(event.payloadJson),
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        if (message.includes('Invalid status transition')) {
          reply.code(400);
          return { error: 'Invalid status transition', details: message };
        }
        reply.code(404);
        return { error: 'Workspace or application not found', details: message };
      }
    }
  );

  app.get(
    '/api/workspaces/:ws/review-queue/:applicationId/receipt.png',
    async (request, reply) => {
      const { ws, applicationId } = request.params as { ws: string; applicationId: string };

      try {
        const ctx = manager.get(ws);
        const repos = createRepositories(ctx.db, ctx.sqlite);

        const application = await repos.applicationsRepo.findById(applicationId);
        if (!application) {
          reply.code(404);
          return { error: 'Application not found' };
        }

        const payload = (JSON.parse(
          application.needsReviewPayloadJson || '{}'
        ) as NeedsReviewPayload) ?? {};
        const filePath = payload.screenshotPath ?? application.receiptScreenshotPath;
        if (!filePath) {
          reply.code(404);
          return { error: 'No receipt screenshot available' };
        }

        const normalizedBase = ctx.paths.artifactsDir.replace(/\\/g, '/');
        const normalizedRequested = filePath.replace(/\\/g, '/');
        if (!normalizedRequested.startsWith(normalizedBase + '/')) {
          reply.code(403);
          return { error: 'Access denied' };
        }

        if (!existsSync(filePath)) {
          reply.code(404);
          return { error: 'Receipt screenshot not found' };
        }

        const stream = createReadStream(filePath);
        return reply.type('image/png').send(stream);
      } catch (error) {
        reply.code(404);
        return { error: 'Workspace not found', details: error instanceof Error ? error.message : 'Unknown error' };
      }
    }
  );
}
