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
import { jobsRepo, evaluationsRepo, applicationsRepo, runsRepo, createRepositories } from '../core/db/repositories.js';
import { ulid } from 'ulid';
import { type Job, type Evaluation, type Application, type NewApplication, type NewRun } from '../core/db/schema.js';
import { jobs, evaluations } from '../core/db/schema.js';
import { eq, isNull, and } from 'drizzle-orm';
import { mkdirSync } from 'node:fs';
import { serve } from '../server/index.js';
import { syncMail, type SyncMailStats } from '../tracker/email-sync.js';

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
}

interface Repos {
  jobsRepo: typeof jobsRepo;
  evaluationsRepo: typeof evaluationsRepo;
  applicationsRepo: typeof applicationsRepo;
  runsRepo: typeof runsRepo;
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

async function cmdDiscover(ctx: WorkspaceContext, options: { source?: string }): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'discover', false);
  const startTime = Date.now();
  let totalTokens = 0;
  let totalCost = 0;
  const errors: string[] = [];

  try {
    await registerSources(ctx);

    let stats: RunStats = { discovered: 0, inserted: 0, byTrack: {}, errors: [] };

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

    await recordRunFinish(repos, runId, stats, totalTokens, totalCost);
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
    await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    console.error(`❌ Discovery failed: ${errMsg}`);
    process.exit(1);
  }
}

// ============================================================================
// Score Command
// ============================================================================

async function cmdScore(ctx: WorkspaceContext, options: { limit?: number }): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'score', false);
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
      console.log('ℹ️  No unscored jobs found');
      await recordRunFinish(repos, runId, { scored: 0, evaluated: 0 }, 0, 0);
      return;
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
    await recordRunFinish(repos, runId, stats, totalTokens, totalCost);

    console.log(`✅ Scoring complete in ${Date.now() - startTime}ms`);
    console.log(`   Scored: ${scored}, Evaluated: ${evaluated}`);
    for (const [track, count] of Object.entries(byTrack)) {
      console.log(`   ${track}: ${count}`);
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    console.error(`❌ Scoring failed: ${errMsg}`);
    process.exit(1);
  }
}

// ============================================================================
// Tailor Command
// ============================================================================

async function cmdTailor(ctx: WorkspaceContext, args: { jobId?: string; shortlisted?: boolean }): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'tailor', false);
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
      console.log('ℹ️  No jobs to tailor');
      await recordRunFinish(repos, runId, { tailored: 0 }, 0, 0);
      return;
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
    await recordRunFinish(repos, runId, stats, totalTokens, totalCost, errors.length > 0 ? errors.join('; ') : undefined);

    console.log(`\n✅ Tailoring complete in ${Date.now() - startTime}ms`);
    console.log(`   Tailored: ${tailored}, Verified: ${verified}, Rendered: ${rendered}, Cover Letters: ${coverLetters}`);
    if (errors.length > 0) {
      console.log(`   Errors: ${errors.length}`);
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    console.error(`❌ Tailoring failed: ${errMsg}`);
    process.exit(1);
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

async function cmdSyncMail(ctx: WorkspaceContext): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'sync_mail', ctx.preferences.safety.dryRun);
  const startTime = Date.now();
  try {
    const stats: SyncMailStats = await syncMail(ctx);
    await recordRunFinish(repos, runId, {
      scanned: stats.scanned,
      newEmails: stats.newEmails,
      matched: stats.matched,
      statusUpdated: stats.statusUpdated,
      classified: stats.classified,
      errors: stats.errors,
    }, 0, 0);

    console.log(`✅ Mail sync complete in ${Date.now() - startTime}ms`);
    console.log(`   Scanned: ${stats.scanned}, New: ${stats.newEmails}, Matched: ${stats.matched}, StatusUpdated: ${stats.statusUpdated}`);
    if (Object.keys(stats.classified).length > 0) {
      console.log(`   Classification: ${JSON.stringify(stats.classified)}`);
    }
    if (stats.errors.length > 0) {
      console.log(`   Errors: ${stats.errors.length}`);
      for (const e of stats.errors) console.warn(`   ⚠️  ${e}`);
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    await recordRunFinish(repos, runId, { errors: [errMsg] }, 0, 0, errMsg);
    console.error(`❌ Mail sync failed: ${errMsg}`);
    process.exit(1);
  }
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