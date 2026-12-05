#!/usr/bin/env node
import { Command } from 'commander';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkspaceContext, discoverWorkspaces, type WorkspaceContext, WorkspaceManager } from '../core/workspace.js';
import { runDiscovery, discoveryRegistry } from '../discovery/registry.js';
import { createScorer, deterministicScore, type ScoringResult } from '../matching/scorer.js';
import { checkEligibility, type EligibilityResult } from '../matching/eligibility.js';
import { parseCV, type CandidateProfile } from '../core/profile-parser.js';
import { tailorResume, type TailoredResume, type JobDescription } from '../tailoring/resume-tailor.js';
import { verifyTailoredResume, quickVerifyTailoredResume, type FactCheckResult } from '../tailoring/fact-verifier.js';
import { renderResume, type RenderResult } from '../tailoring/typst-renderer.js';
import { generateCoverLetter, type CoverLetter } from '../tailoring/cover-letter.js';
import { jobsRepo, evaluationsRepo, applicationsRepo, runsRepo, qaMemoryRepo, createRepositories } from '../core/db/repositories.js';
import { ulid } from 'ulid';
import { type Job, type Evaluation, type Application, type NewApplication, type NewRun } from '../core/db/schema.js';
import { jobs, evaluations } from '../core/db/schema.js';
import { eq, isNull, and } from 'drizzle-orm';
import { mkdirSync } from 'node:fs';
import { serve } from '../server/index.js';
import { syncMail, type SyncMailStats } from '../tracker/email-sync.js';
import { checkStaleApplications, type StaleMonitorStats } from '../tracker/stale-monitor.js';
import { type AtsAdapter } from '../applier/adapters/types.js';
import type { ApplyContext } from '../applier/types.js';
import {
  resolveWebhookConfig,
  buildWebhookUrl,
  buildWebhookBody,
  sendWebhook,
  formatDailyDigest,
  formatNeedsReviewAlert,
  type WebhookConfig,
} from '../notifications/webhook.js';
import { safetyConfigFromPreferences, evaluateSafety, type ApplicationLike } from '../applier/safety.js';
import { GreenhouseAdapter } from '../applier/adapters/greenhouse.js';
import { LeverAdapter } from '../applier/adapters/lever.js';
import { AshbyAdapter } from '../applier/adapters/ashby.js';
import { JustJoinAdapter } from '../applier/adapters/justjoin.js';
import { NoFluffJobsAdapter } from '../applier/adapters/nofluffjobs.js';
import { DiceAdapter } from '../applier/adapters/dice.js';
import { GenericAdapter } from '../applier/adapters/generic.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '../..');

// ============================================================================
// Source Registration (Lazy-loaded to avoid circular deps)
// ============================================================================

async function registerSources(ctx: WorkspaceContext): Promise<void> {
  // Import and register all sources
  const { justjoinSource } = await import('../discovery/sources/justjoin.js');
  const { nofluffjobsSource } = await import('../discovery/sources/nofluffjobs.js');
  const { createAtsSearxngSources } = await import('../discovery/sources/ats-searxng.js');
  const { HnHiringSource } = await import('../discovery/sources/hn-hiring.js');
  const { createRemoteFeedSources } = await import('../discovery/sources/remote-feeds.js');
  const { diceSource } = await import('../discovery/sources/dice.js');
  const { camofoxBoardsSource } = await import('../discovery/sources/camofox-boards.js');

  discoveryRegistry.register(justjoinSource);
  discoveryRegistry.register(nofluffjobsSource);
  discoveryRegistry.register(diceSource);
  for (const source of createAtsSearxngSources()) discoveryRegistry.register(source);
  discoveryRegistry.register(new HnHiringSource());
  for (const source of createRemoteFeedSources()) discoveryRegistry.register(source);
  discoveryRegistry.register(camofoxBoardsSource);
}

// ============================================================================
// Run Recording Helpers
// ============================================================================

interface RunStats {
  discovered?: number;
  inserted?: number;
  scored?: number;
  evaluated?: number;
  tailored?: number;
  verified?: number;
  rendered?: number;
  coverLetters?: number;
  applied?: number;
  scanned?: number;
  newEmails?: number;
  matched?: number;
  statusUpdated?: number;
  classified?: Record<string, number>;
  byTrack?: Record<string, number>;
  errors?: string[];
  staleChecked?: number;
  transitionedToNoResponse?: number;
  followUps?: Array<{
    applicationId: string;
    jobId: string;
    company: string;
    title: string;
    status: string;
    daysSinceLastEvent: number;
    reason: string;
  }>;
}

interface Repos {
  jobsRepo: typeof jobsRepo;
  evaluationsRepo: typeof evaluationsRepo;
  applicationsRepo: typeof applicationsRepo;
  runsRepo: typeof runsRepo;
  qaMemoryRepo: typeof qaMemoryRepo;
}

function statsToRecord(stats: RunStats): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stats)) {
    if (value !== undefined) {
      record[key] = value;
    }
  }
  return record;
}

async function recordRunStart(
  repos: Repos,
  mode: 'discover' | 'score' | 'tailor' | 'apply' | 'sync_mail' | 'full',
  dryRun: boolean
): Promise<string> {
  const run: Omit<NewRun, 'id'> = {
    mode,
    dryRun,
    startedAt: Date.now(),
    finishedAt: null,
    statsJson: '{}',
    llmTokensUsed: 0,
    llmCostUsd: 0,
    error: null,
  };
  const created = await repos.runsRepo.create(run);
  return created.id;
}

async function recordRunFinish(
  repos: Repos,
  runId: string,
  stats: RunStats,
  llmTokensUsed: number,
  llmCostUsd: number,
  error?: string
): Promise<void> {
  await repos.runsRepo.finish(runId, statsToRecord(stats), llmTokensUsed, llmCostUsd, error);
}

// ============================================================================
// Discovery Command
// ============================================================================

async function cmdDiscover(
  ctx: WorkspaceContext,
  options: { source?: string },
  runContext?: { repos: Repos; runId: string; dryRun: boolean }
): Promise<RunStats> {
  const repos = runContext?.repos ?? createRepositories(ctx.db, ctx.sqlite);
  const runId = runContext?.runId ?? await recordRunStart(repos, 'discover', runContext?.dryRun ?? false);
  const startTime = Date.now();
  let totalTokens = 0;
  let totalCost = 0;
  const errors: string[] = [];
  let stats: RunStats = { discovered: 0, inserted: 0, byTrack: {}, errors: [] };

  try {
    await registerSources(ctx);

    if (options.source) {
      // Single source discovery
      const source = discoveryRegistry.get(options.source as any);
      if (!source) {
        throw new Error(`Unknown source: ${options.source}`);
      }

      const track = source.track === 'both' ? 'us_remote' : source.track;
      const postings = await source.discover(ctx.preferences);
      for (const p of postings) p.track = track;

      const { deduplicatePostings } = await import('../discovery/deduplicator.js');
      const { unique } = deduplicatePostings(postings);

      const { JobPersister } = await import('../discovery/registry.js');
      const persister = new JobPersister(ctx);
      const inserted = await persister.persist(unique);

      stats = { discovered: postings.length, inserted, byTrack: { [track]: inserted }, errors: [] };
    } else {
      // Full discovery across all enabled sources
      const result = await runDiscovery(ctx);
      stats = {
        discovered: result.discovered,
        inserted: result.inserted,
        byTrack: result.byTrack,
        errors: [],
      };
    }

    if (!runContext) {
      await recordRunFinish(repos, runId, stats, totalTokens, totalCost);
    }
    console.log(`✅ Discovery complete in ${Date.now() - startTime}ms`);
    console.log(`   Discovered: ${stats.discovered}, Inserted: ${stats.inserted}`);
    if (stats.byTrack) {
      for (const [track, count] of Object.entries(stats.byTrack)) {
        console.log(`   ${track}: ${count} new jobs`);
      }
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    if (!runContext) {
      await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    }
    console.error(`❌ Discovery failed: ${errMsg}`);
    if (!runContext) process.exit(1);
    throw error;
  }

  return stats as RunStats;
}

// ============================================================================
// Score Command
// ============================================================================

async function cmdScore(
  ctx: WorkspaceContext,
  options: { limit?: number },
  runContext?: { repos: Repos; runId: string; dryRun: boolean }
): Promise<RunStats> {
  const repos = runContext?.repos ?? createRepositories(ctx.db, ctx.sqlite);
  const runId = runContext?.runId ?? await recordRunStart(repos, 'score', runContext?.dryRun ?? false);
  const startTime = Date.now();
  let totalTokens = 0;
  let totalCost = 0;
  const errors: string[] = [];

  try {
    const limit = options.limit ?? 100;

    // Get jobs that need scoring (no evaluation yet)
    const unscoredJobs = await ctx.db
      .select()
      .from(jobs)
      .leftJoin(evaluations, eq(jobs.id, evaluations.jobId))
      .where(isNull(evaluations.id))
      .limit(limit)
      .all();

    const jobsList: Job[] = unscoredJobs.map((row) => row.jobs).filter((j): j is Job => j !== undefined);

    if (jobsList.length === 0) {
      if (!runContext) {
        await recordRunFinish(repos, runId, { scored: 0, evaluated: 0 }, 0, 0);
      }
      console.log('ℹ️  No unscored jobs found');
      return { scored: 0, evaluated: 0 };
    }

    // Create scorer
    const scorer = createScorer(ctx);

    // Score jobs
    const results = await scorer.scoreBatch(jobsList, ctx.preferences);

    // Check eligibility and persist evaluations
    let scored = 0;
    let evaluated = 0;
    const byTrack: Record<string, number> = { us_remote: 0, pl_eu_english: 0 };

    for (const job of jobsList) {
      const scoringResult = results.get(job.id)!;
      const eligibility = checkEligibility(job, ctx.preferences);

      // Accumulate tokens and cost from scoring result if available
      const sr = scoringResult as { tokensUsed?: number; costUsd?: number };
      if (sr.tokensUsed) totalTokens += sr.tokensUsed;
      if (sr.costUsd) totalCost += sr.costUsd;

      // Persist evaluation
      await repos.evaluationsRepo.upsert({
        jobId: job.id,
        eligibilityVerdict: eligibility.verdict,
        disqualificationReasonsJson: JSON.stringify(eligibility.reasons),
        score: scoringResult.score,
        rubricJson: JSON.stringify(scoringResult.rubric),
        rationale: scoringResult.rationale,
        evaluatedAt: Date.now(),
      });

      scored++;
      evaluated++;
      byTrack[job.track] = (byTrack[job.track] || 0) + 1;
    }

    const stats: RunStats = { scored, evaluated, byTrack };
    if (!runContext) {
      await recordRunFinish(repos, runId, stats, totalTokens, totalCost);
    }

    console.log(`✅ Scoring complete in ${Date.now() - startTime}ms`);
    console.log(`   Scored: ${scored}, Evaluated: ${evaluated}`);
    for (const [track, count] of Object.entries(byTrack)) {
      console.log(`   ${track}: ${count}`);
    }

    return stats;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    if (!runContext) {
      await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    }
    console.error(`❌ Scoring failed: ${errMsg}`);
    if (!runContext) process.exit(1);
    throw error;
  }
}

// ============================================================================
// Tailor Command
// ============================================================================

async function cmdTailor(
  ctx: WorkspaceContext,
  args: { jobId?: string; shortlisted?: boolean },
  runContext?: { repos: Repos; runId: string; dryRun: boolean }
): Promise<RunStats> {
  const repos = runContext?.repos ?? createRepositories(ctx.db, ctx.sqlite);
  const runId = runContext?.runId ?? await recordRunStart(repos, 'tailor', runContext?.dryRun ?? false);
  const startTime = Date.now();
  let totalTokens = 0;
  let totalCost = 0;
  const errors: string[] = [];

  try {
    const profile = parseCV(ctx.paths.cvPath);

    let jobsToTailor: Job[] = [];

    if (args.shortlisted) {
      // Get shortlisted jobs (evaluations with pass verdict and score >= minScore)
      const evaluations = await repos.evaluationsRepo.findPassed();
      const jobIds = evaluations.map(e => e.jobId);
      const foundJobs = await Promise.all(jobIds.map(id => repos.jobsRepo.findById(id)));
      jobsToTailor = foundJobs.filter((j): j is Job => j !== undefined);
    } else if (args.jobId) {
      const job = await repos.jobsRepo.findById(args.jobId);
      if (!job) throw new Error(`Job not found: ${args.jobId}`);
      jobsToTailor = [job];
    } else {
      throw new Error('Either --jobId or --shortlisted is required');
    }

    if (jobsToTailor.length === 0) {
      if (!runContext) {
        await recordRunFinish(repos, runId, { tailored: 0 }, 0, 0);
      }
      console.log('ℹ️  No jobs to tailor');
      return { tailored: 0 };
    }

    let tailored = 0;
    let verified = 0;
    let rendered = 0;
    let coverLetters = 0;

    for (const job of jobsToTailor) {
      try {
        // Build job description for tailoring
        const jobDesc: JobDescription = {
          title: job.title,
          company: job.company,
          description: job.descriptionMd,
          location: job.location ?? undefined,
          contractTypes: JSON.parse(job.contractTypesJson || '[]'),
          remotePolicy: job.remotePolicy,
        };

        // Tailor resume
        const tailoredResume = await tailorResume(profile, jobDesc);
        totalTokens += tailoredResume.metadata.promptTokens + tailoredResume.metadata.completionTokens;
        totalCost += tailoredResume.metadata.estimatedCostUsd;

        // Verify tailored resume
        const factCheck = await verifyTailoredResume({ profile, tailoredResume }, { skipLLM: false });
        if (!factCheck.passed) {
          const errMsg = `Fact check failed for ${job.id}: ${factCheck.issues.filter(i => i.severity === 'error').map(i => i.message).join('; ')}`;
          errors.push(errMsg);
          console.warn(`⚠️  ${errMsg}`);
          continue;
        }
        verified++;

        // Render to PDF - pass outputDir to write into workspace-specific artifacts directory
        const artifactsDir = resolve(ctx.paths.artifactsDir, job.id);
        mkdirSync(artifactsDir, { recursive: true });
        const renderResult = await renderResume({
          jobId: job.id,
          tailoredResume,
          outputDir: ctx.paths.artifactsDir,
          dryRun: ctx.preferences.safety.dryRun,
        });

        if (!renderResult.success) {
          errors.push(`PDF render failed for ${job.id}: ${renderResult.error}`);
          console.warn(`⚠️  ${renderResult.error}`);
          continue;
        }
        rendered++;

        // Generate cover letter
        const coverLetter = await generateCoverLetter({
          profile,
          job: jobDesc,
          tone: 'professional',
          length: 'medium',
        });
        totalTokens += coverLetter.metadata.promptTokens + coverLetter.metadata.completionTokens;
        totalCost += coverLetter.metadata.estimatedCostUsd;
        coverLetters++;

        // Save artifacts (PDF path, cover letter, fact check)
        await import('node:fs/promises').then(fs => fs.writeFile(
          resolve(artifactsDir, 'cover-letter.md'),
          coverLetter.markdown
        ));
        await import('node:fs/promises').then(fs => fs.writeFile(
          resolve(artifactsDir, 'fact-check.json'),
          JSON.stringify(factCheck, null, 2)
        ));
        await import('node:fs/promises').then(fs => fs.writeFile(
          resolve(artifactsDir, 'tailored-resume.json'),
          JSON.stringify(tailoredResume, null, 2)
        ));

        // Create or update application in 'tailored' status
        const existingApp = await repos.applicationsRepo.findByJobId(job.id);
        if (existingApp) {
          await repos.applicationsRepo.transitionStatus(existingApp.id, 'tailored', {
            eventType: 'tailored',
            source: 'pipeline',
            payload: {
              resumePdfPath: renderResult.pdfPath,
              coverLetterPath: resolve(artifactsDir, 'cover-letter.md'),
              factCheckJson: JSON.stringify(factCheck),
            },
          });
        } else {
          const newApp: Omit<NewApplication, 'id'> = {
            jobId: job.id,
            status: 'tailored',
            resumeTypPath: renderResult.typPath,
            resumePdfPath: renderResult.pdfPath,
            coverLetterPath: resolve(artifactsDir, 'cover-letter.md'),
            factCheckJson: JSON.stringify(factCheck),
            submittedAnswersJson: null,
            receiptScreenshotPath: null,
            needsReviewReason: null,
            needsReviewPayloadJson: null,
            notes: null,
            appliedAt: null,
            lastEventAt: Date.now(),
          };
          await repos.applicationsRepo.create(newApp);
        }

        tailored++;
        console.log(`✅ Tailored: ${job.title} @ ${job.company} (score: ${(await repos.evaluationsRepo.findByJobId(job.id))?.score ?? 'N/A'})`);
      } catch (error) {
        const errMsg = `Failed to tailor ${job.id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        errors.push(errMsg);
        console.error(`❌ ${errMsg}`);
      }
    }

    const stats: RunStats = { tailored, verified, rendered, coverLetters };
    if (!runContext) {
      await recordRunFinish(repos, runId, stats, totalTokens, totalCost, errors.length > 0 ? errors.join('; ') : undefined);
    }

    console.log(`\n✅ Tailoring complete in ${Date.now() - startTime}ms`);
    console.log(`   Tailored: ${tailored}, Verified: ${verified}, Rendered: ${rendered}, Cover Letters: ${coverLetters}`);
    if (errors.length > 0) {
      console.log(`   Errors: ${errors.length}`);
    }

    return stats;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    if (!runContext) {
      await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    }
    console.error(`❌ Tailoring failed: ${errMsg}`);
    if (!runContext) process.exit(1);
    throw error;
  }
}

// ============================================================================
// Status Command
// ============================================================================

async function cmdStatus(ctx: WorkspaceContext): Promise<void> {
  const repos = createRepositories(ctx.db);
  try {
    const jobsCount = await repos.jobsRepo.count();
    const applications = await repos.applicationsRepo.findAll({ limit: 1000 });

    // Group by status
    const byStatus: Record<string, number> = {};
    for (const app of applications) {
      byStatus[app.status] = (byStatus[app.status] || 0) + 1;
    }

    // Get recent runs
    const recentRuns = await repos.runsRepo.findRecent(10);

    console.log(`\n📊 Workspace: ${ctx.name} (${ctx.id})`);
    console.log(`   Region: ${ctx.region}`);
    console.log(`   DB: ${ctx.paths.dbPath}`);
    console.log(`\n📋 Jobs: ${jobsCount} total`);
    console.log(`\n📄 Applications by Status:`);
    for (const [status, count] of Object.entries(byStatus)) {
      console.log(`   ${status}: ${count}`);
    }

    console.log(`\n🏃 Recent Runs:`);
    for (const run of recentRuns) {
      const duration = run.finishedAt ? run.finishedAt - run.startedAt : Date.now() - run.startedAt;
      const stats = JSON.parse(run.statsJson || '{}');
      console.log(`   ${run.mode} | ${new Date(run.startedAt).toLocaleString()} | ${duration}ms | ${run.error ?? 'OK'} | ${JSON.stringify(stats)}`);
    }

    // LLM usage summary
    const totalTokens = recentRuns.reduce((sum, r) => sum + r.llmTokensUsed, 0);
    const totalCost = recentRuns.reduce((sum, r) => sum + r.llmCostUsd, 0);
    console.log(`\n💰 LLM Usage (last 10 runs): ${totalTokens} tokens, $${totalCost.toFixed(4)}`);
  } catch (error) {
    console.error(`❌ Status failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    process.exit(1);
  }
}

// ============================================================================
// Sync Mail Command
// ============================================================================

async function cmdSyncMail(
  ctx: WorkspaceContext,
  runContext?: { repos: Repos; runId: string; dryRun: boolean }
): Promise<SyncMailStats> {
  const repos = runContext?.repos ?? createRepositories(ctx.db, ctx.sqlite);
  const runId = runContext?.runId ?? await recordRunStart(repos, 'sync_mail', runContext?.dryRun ?? ctx.preferences.safety.dryRun);
  const startTime = Date.now();
  try {
    const stats: SyncMailStats = await syncMail(ctx);
    if (!runContext) {
      await recordRunFinish(repos, runId, {
        scanned: stats.scanned,
        newEmails: stats.newEmails,
        matched: stats.matched,
        statusUpdated: stats.statusUpdated,
        classified: stats.classified,
        errors: stats.errors,
      }, 0, 0);
    }

    console.log(`✅ Mail sync complete in ${Date.now() - startTime}ms`);
    console.log(`   Scanned: ${stats.scanned}, New: ${stats.newEmails}, Matched: ${stats.matched}, StatusUpdated: ${stats.statusUpdated}`);
    if (Object.keys(stats.classified).length > 0) {
      console.log(`   Classification: ${JSON.stringify(stats.classified)}`);
    }
    if (stats.errors.length > 0) {
      console.log(`   Errors: ${stats.errors.length}`);
      for (const e of stats.errors) console.warn(`   ⚠️  ${e}`);
    }

    return stats;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    if (!runContext) {
      await recordRunFinish(repos, runId, { errors: [errMsg] }, 0, 0, errMsg);
    }
    console.error(`❌ Mail sync failed: ${errMsg}`);
    if (!runContext) process.exit(1);
    throw error;
  }
}

// ============================================================================
// Apply Command (used by `run` pipeline)
// ============================================================================

/** Map of ATS type -> adapter instance. */
const ADAPTERS: Record<string, AtsAdapter> = {
  greenhouse: new GreenhouseAdapter(),
  lever: new LeverAdapter(),
  ashby: new AshbyAdapter(),
  justjoin: new JustJoinAdapter(),
  nofluffjobs: new NoFluffJobsAdapter(),
  dice: new DiceAdapter(),
  generic: new GenericAdapter(),
};

function findAdapter(atsType: string): AtsAdapter | undefined {
  return ADAPTERS[atsType] ?? ADAPTERS.generic;
}

/**
 * Apply to all `tailored` applications that pass scoring and safety thresholds.
 * Transitions to `applied` (or `dry_run_ok` -> `applied`) on success,
 * `needs_review` on blockers/failures.
 */
async function cmdApply(
  ctx: WorkspaceContext,
  runContext: { repos: Repos; runId: string; dryRun: boolean }
): Promise<RunStats> {
  const repos = runContext.repos;
  const dryRun = runContext.dryRun;
  let applied = 0;
  const errors: string[] = [];

  const tailoredApps = await repos.applicationsRepo.findByStatus('tailored');
  if (tailoredApps.length === 0) {
    console.log('ℹ️  No tailored applications to apply to');
    return { applied: 0 };
  }

  // Safety config + all applications (with company context) for cap/cooldown checks
  const safetyCfg = safetyConfigFromPreferences(ctx.preferences.safety);
  const allApps = await repos.applicationsRepo.findAll();
  const appLikes: ApplicationLike[] = await Promise.all(
    allApps.map(async (a) => {
      const job = await repos.jobsRepo.findById(a.jobId);
      return {
        id: a.id,
        company: job?.company ?? '',
        companyNormalized: job?.companyNormalized ?? a.id,
        status: a.status,
        appliedAt: a.appliedAt ?? null,
      };
    })
  );

  const profile = parseCV(ctx.paths.cvPath);
  const qaMemory = await repos.qaMemoryRepo.findAll();

  for (const app of tailoredApps) {
    try {
      const job = await repos.jobsRepo.findById(app.jobId);
      if (!job) {
        errors.push(`Job ${app.jobId} not found for application ${app.id}`);
        continue;
      }

      const evaluation = await repos.evaluationsRepo.findByJobId(job.id);
      const minScore = ctx.preferences.safety.autoApplyMinScore;
      if (!evaluation || evaluation.score < minScore) {
        console.log(
          `⏭️  Skip apply: ${job.title} @ ${job.company} (score: ${evaluation?.score ?? 'N/A'} < minScore ${minScore})`
        );
        continue;
      }

      // Safety check: daily cap + company cooldown
      const safety = evaluateSafety(
        appLikes,
        job.company,
        job.companyNormalized,
        safetyCfg
      );
      if (!safety.allowed) {
        console.log(`⏭️  Skip apply: ${job.title} @ ${job.company} — ${safety.reason}`);
        continue;
      }

      // Find the right adapter
      const adapter = findAdapter(job.atsType);
      if (!adapter) {
        errors.push(`No adapter for atsType ${job.atsType} (job ${job.id})`);
        continue;
      }

      // Resume PDF path: from application artifact or default
      const artifactsDir = resolve(ctx.paths.artifactsDir, app.id);
      const resumePdfPath = app.resumePdfPath ?? resolve(artifactsDir, 'resume.pdf');

      const applyCtx: ApplyContext = {
        workspaceId: ctx.id,
        jobId: job.id,
        applicationId: app.id,
        company: job.company,
        applyUrl: job.applyUrl,
        artifactsDir,
        resumePdfPath,
        coverLetterPath: app.coverLetterPath ?? undefined,
        dryRun,
        profile,
        preferences: ctx.preferences,
        qaMemory: qaMemory.map((q) => ({
          question: q.questionPattern,
          answer: q.answer,
        })),
      };

      const result = await adapter.apply(applyCtx);

      if (result.outcome === 'applied' || result.outcome === 'dry_run_ok') {
        await repos.applicationsRepo.transitionStatus(app.id, 'applied', {
          eventType: 'apply_attempt',
          source: 'pipeline',
          payload: {
            outcome: result.outcome,
            receiptScreenshotPath: result.receiptScreenshotPath,
            submittedAnswers: result.submittedAnswers,
          },
        });
        applied++;
        console.log(`✅ Applied (${result.outcome}): ${job.title} @ ${job.company}`);
      } else if (result.outcome === 'needs_review') {
        await repos.applicationsRepo.transitionStatus(app.id, 'needs_review', {
          eventType: 'needs_review',
          source: 'applier',
          payload: {
            reason: result.reason,
            screenshotPath: result.screenshotPath,
            pendingQuestions: result.pendingQuestions,
          },
        });
        console.log(`⚠️  Needs review: ${job.title} @ ${job.company} — ${result.reason}`);
      } else {
        // failed
        errors.push(`Apply failed for ${job.id}: ${result.error}`);
        console.error(`❌ Apply failed: ${job.title} @ ${job.company} — ${result.error}`);
      }
    } catch (error) {
      const errMsg = `Failed to apply to application ${app.id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
      errors.push(errMsg);
      console.error(`❌ ${errMsg}`);
    }
  }

  return { applied, errors: errors.length > 0 ? errors : undefined };
}

// ============================================================================
// Run Command — Full end-to-end pipeline
// ============================================================================

async function cmdRun(ctx: WorkspaceContext, options: { dryRun: boolean }): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const effectiveDryRun = options.dryRun ?? ctx.preferences.safety.dryRun;
  const runId = await recordRunStart(repos, 'full', effectiveDryRun);
  const startTime = Date.now();
  const stats: RunStats = {};
  const errors: string[] = [];
  let totalTokens = 0;
  let totalCost = 0;

  console.log(`\n🚀 Jobber Run — full pipeline (dry-run: ${effectiveDryRun})`);

  // --- Step 1: sync-mail ---
  console.log('\n📧 Step 1/6: sync-mail');
  try {
    const mailStats = await cmdSyncMail(ctx, { repos, runId, dryRun: effectiveDryRun });
    stats.scanned = mailStats.scanned;
    stats.newEmails = mailStats.newEmails;
    stats.matched = mailStats.matched;
    stats.statusUpdated = mailStats.statusUpdated;
    stats.classified = mailStats.classified;
    stats.errors = mailStats.errors;
  } catch (error) {
    const errMsg = `sync-mail: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Step 2: discover ---
  console.log('\n🔍 Step 2/6: discover');
  try {
    const discoverStats = await cmdDiscover(ctx, {}, { repos, runId, dryRun: effectiveDryRun });
    stats.discovered = discoverStats.discovered;
    stats.inserted = discoverStats.inserted;
    stats.byTrack = discoverStats.byTrack;
  } catch (error) {
    const errMsg = `discover: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Step 3: score ---
  console.log('\n🎯 Step 3/6: score');
  try {
    const scoreStats = await cmdScore(ctx, { limit: 100 }, { repos, runId, dryRun: effectiveDryRun });
    stats.scored = scoreStats.scored;
    stats.evaluated = scoreStats.evaluated;
  } catch (error) {
    const errMsg = `score: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Step 4: tailor ---
  console.log('\n📝 Step 4/6: tailor');
  try {
    const tailorStats = await cmdTailor(ctx, { shortlisted: true }, { repos, runId, dryRun: effectiveDryRun });
    stats.tailored = tailorStats.tailored;
    stats.verified = tailorStats.verified;
    stats.rendered = tailorStats.rendered;
    stats.coverLetters = tailorStats.coverLetters;
  } catch (error) {
    const errMsg = `tailor: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Step 5: apply ---
  console.log('\n🚀 Step 5/6: apply');
  try {
    const applyStats = await cmdApply(ctx, { repos, runId, dryRun: effectiveDryRun });
    stats.applied = applyStats.applied;
    if (applyStats.errors) {
      stats.errors = [...(stats.errors || []), ...applyStats.errors];
    }
  } catch (error) {
    const errMsg = `apply: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Step 6: stale-check ---
  console.log('\n⏳ Step 6/6: stale-check');
  try {
    const staleStats = await checkStaleApplications(ctx, {
      staleAfterDays: 14,
    });
    stats.staleChecked = staleStats.scanned;
    stats.transitionedToNoResponse = staleStats.transitioned;
    stats.followUps = staleStats.followUps;
  } catch (error) {
    const errMsg = `stale-check: ${error instanceof Error ? error.message : 'Unknown error'}`;
    errors.push(errMsg);
    console.warn(`⚠️  ${errMsg}`);
  }

  // --- Finish run record ---
  const durationMs = Date.now() - startTime;
  await recordRunFinish(repos, runId, stats, totalTokens, totalCost, errors.length > 0 ? errors.join('; ') : undefined);

  console.log(`\n✅ Run complete in ${durationMs}ms`);
  console.log(`   Mode: full | dry-run: ${effectiveDryRun} | ${errors.length > 0 ? errors.length + ' error(s)' : 'OK'}`);

  // --- Send webhook notification ---
  try {
    const webhookCfg = resolveWebhookConfig(
      ctx.preferences as { notifications?: { webhook?: Partial<WebhookConfig> } },
      ctx.env as unknown as Record<string, string | undefined>
    );
    if (webhookCfg.enabled && buildWebhookUrl(webhookCfg)) {
      const payload = formatDailyDigest({
        mode: 'full',
        dryRun: effectiveDryRun,
        durationMs,
        stats: statsToRecord(stats),
        error: errors.length > 0 ? errors.join('; ') : undefined,
      });
      const result = await sendWebhook(webhookCfg, payload);
      if (result.sent) {
        console.log(`📣 Daily digest sent via webhook (status ${result.statusCode})`);
      } else {
        console.warn(`⚠️  Webhook notification failed: ${result.error}`);
      }
    }
  } catch (error) {
    console.warn(`⚠️  Webhook notification error: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  ctx.close();
}

// ============================================================================
// Workspaces Command (Global, no --workspace)
// ============================================================================

async function cmdWorkspaces(options: { includeExamples?: boolean }): Promise<void> {
  const workspaces = discoverWorkspaces({
    rootDir: PROJECT_ROOT,
    includeExamples: options.includeExamples ?? true,
  });

  if (workspaces.length === 0) {
    console.log('No workspaces found. Create one by copying workspaces/example-us/ or workspaces/example-eu/');
    return;
  }

  console.log('\n📁 Available Workspaces:\n');
  for (const ws of workspaces) {
    const marker = ws.isExample ? ' (example)' : '';
    console.log(`   ${ws.id}${marker}`);
    console.log(`      Name: ${ws.name}`);
    console.log(`      Region: ${ws.region}`);
    console.log(`      Path: ${ws.paths.workspaceDir}`);
    console.log('');
  }
}

// ============================================================================
// Export Metrics Command (Global, anonymized)
// ============================================================================

async function cmdExportMetrics(options: { format?: 'json' | 'md' }): Promise<void> {
  const allWorkspaces = discoverWorkspaces({
    rootDir: PROJECT_ROOT,
    includeExamples: false, // Only real workspaces for metrics
  });

  if (allWorkspaces.length === 0) {
    console.log('No real workspaces found for metrics export');
    return;
  }

  // Aggregate across workspaces
  let totalJobs = 0;
  let totalApplications = 0;
  const byStatus: Record<string, number> = {};
  const byTrack: Record<string, number> = {};
  let totalRuns = 0;
  let totalTokens = 0;
  let totalCost = 0;

  for (const ws of allWorkspaces) {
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

      const runs = await repos.runsRepo.findRecent(1000);
      totalRuns += runs.length;
      for (const run of runs) {
        totalTokens += run.llmTokensUsed;
        totalCost += run.llmCostUsd;
      }

      ctx.close();
    } catch (error) {
      console.warn(`⚠️  Failed to read workspace ${ws.id}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  const funnel = {
    jobsDiscovered: totalJobs,
    applicationsCreated: totalApplications,
    byStatus,
    byTrack,
    totalRuns,
    totalLLMTokens: totalTokens,
    totalLLMCostUsd: Number(totalCost.toFixed(4)),
    workspaceCount: allWorkspaces.length,
    generatedAt: new Date().toISOString(),
  };

  if (options.format === 'json') {
    console.log(JSON.stringify(funnel, null, 2));
  } else {
    // Markdown format for social sharing
    console.log('# Jobber Metrics (Anonymized)\n');
    console.log(`*Generated: ${funnel.generatedAt}*\n`);
    console.log('## Funnel\n');
    console.log('| Stage | Count |');
    console.log('|-------|-------|');
    console.log(`| Jobs Discovered | ${funnel.jobsDiscovered} |`);
    console.log(`| Applications Created | ${funnel.applicationsCreated} |`);
    console.log(`| Workspaces Active | ${funnel.workspaceCount} |`);
    console.log(`| Pipeline Runs | ${funnel.totalRuns} |`);
    console.log(`| LLM Tokens | ${funnel.totalLLMTokens.toLocaleString()} |`);
    console.log(`| LLM Cost | $${funnel.totalLLMCostUsd} |`);
    console.log('\n## By Track\n');
    console.log('| Track | Jobs |');
    console.log('|-------|------|');
    for (const [track, count] of Object.entries(funnel.byTrack)) {
      console.log(`| ${track} | ${count} |`);
    }
    console.log('\n## By Application Status\n');
    console.log('| Status | Count |');
    console.log('|--------|-------|');
    for (const [status, count] of Object.entries(funnel.byStatus)) {
      console.log(`| ${status} | ${count} |`);
    }
    console.log('\n---\n*No PII or company names included. Safe for public sharing.*');
  }
}

// ============================================================================
// CLI Setup
// ============================================================================

const program = new Command();

program
  .name('jobber')
  .description('Autonomous job application agent - local-first, privacy-preserving')
  .version('0.1.0');

// Global options
program
  .option('-w, --workspace <id>', 'Workspace ID (required for pipeline commands)');

// Workspaces command (global)
program
  .command('workspaces')
  .description('List all discovered workspaces')
  .option('--include-examples', 'Include example workspaces', true)
  .action(cmdWorkspaces);

// Export metrics command (global)
program
  .command('export-metrics')
  .description('Export anonymized cross-workspace funnel stats (safe for public sharing)')
  .option('-f, --format <format>', 'Output format: json or md', 'md')
  .action(cmdExportMetrics);

// Pipeline commands (require --workspace)
const pipeline = program
  .command('discover')
  .description('Discover jobs from enabled sources')
  .option('-s, --source <name>', 'Run single source only')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for discover');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdDiscover(ctx, options);
    ctx.close();
  });

program
  .command('score')
  .description('Score and evaluate discovered jobs')
  .option('-l, --limit <n>', 'Max jobs to score', '100')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for score');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdScore(ctx, { limit: parseInt(options.limit, 10) });
    ctx.close();
  });

program
  .command('tailor')
  .description('Tailor resume and cover letter for job(s)')
  .argument('[jobId]', 'Specific job ID to tailor')
  .option('--shortlisted', 'Tailor all shortlisted (passed eligibility) jobs')
  .action(async (jobId, options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for tailor');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdTailor(ctx, { jobId, shortlisted: options.shortlisted });
    ctx.close();
  });

program
  .command('status')
  .description('Show workspace status and pipeline stats')
  .action(async () => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for status');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdStatus(ctx);
    ctx.close();
  });

program
  .command('sync-mail')
  .description('Sync inbound IMAP mail and classify/match it to applications')
  .action(async () => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for sync-mail');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdSyncMail(ctx);
    ctx.close();
  });

program
  .command('run')
  .description('Run the full end-to-end pipeline: sync-mail → discover → score → tailor → apply → stale-check')
  .option('--dry-run', 'Run in dry-run mode (no real submissions)', false)
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for run');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdRun(ctx, { dryRun: options.dryRun ?? ctx.preferences.safety.dryRun });
    ctx.close();
  });

// Serve command (global, serves all workspaces)
program
  .command('serve')
  .description('Start the local backend REST API server and web dashboard')
  .option('-p, --port <number>', 'Port to listen on', '3456')
  .option('-H, --host <host>', 'Host to bind to', '0.0.0.0')
  .option('--demo', 'Enable demo mode with example workspaces (seeds sample data)')
  .action(async (options) => {
    console.log('🚀 Starting Jobber server...');
    if (options.demo) {
      console.log('🎭 Demo mode: enabling example workspaces');
    }
    await serve({
      port: parseInt(options.port, 10),
      host: options.host,
      demo: options.demo,
    });
  });

// Parse and handle errors
program.parseAsync(process.argv).catch((error) => {
  console.error(`❌ CLI Error: ${error.message}`);
  process.exit(1);
});