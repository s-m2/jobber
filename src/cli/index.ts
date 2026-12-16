
import { Command } from 'commander';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkspaceContext, discoverWorkspaces, type WorkspaceContext } from '../core/workspace.js';
import { runDiscovery, discoveryRegistry } from '../discovery/registry.js';
import type { JobSourceName } from '../discovery/types.js';
import { createScorer } from '../matching/scorer.js';
import { checkEligibility, type EligibilityResult } from '../matching/eligibility.js';
import { parseCV } from '../core/profile-parser.js';
import { tailorResume, type JobDescription } from '../tailoring/resume-tailor.js';
import { verifyTailoredResume } from '../tailoring/fact-verifier.js';
import { renderResume } from '../tailoring/typst-renderer.js';
import { generateCoverLetter } from '../tailoring/cover-letter.js';
import { createRepositories } from '../core/db/repositories.js';
import { type Job, type NewApplication, type NewRun } from '../core/db/schema.js';
import { jobs, evaluations } from '../core/db/schema.js';
import { eq, isNull } from 'drizzle-orm';
import { mkdirSync } from 'node:fs';
import { serve } from '../server/index.js';
import { syncMail, type SyncMailStats } from '../tracker/email-sync.js';
import { checkStaleApplications } from '../tracker/stale-monitor.js';
import { type AtsAdapter } from '../applier/adapters/types.js';
import type { ApplyContext } from '../applier/types.js';
import {
  resolveWebhookConfig,
  buildWebhookUrl,
  sendWebhook,
  formatDailyDigest,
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


async function registerSources(_ctx: WorkspaceContext): Promise<void> {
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

type Repos = ReturnType<typeof createRepositories>;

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


async function cmdDiscover(
  ctx: WorkspaceContext,
  options: { source?: string; url?: string; track?: string; dryRun?: boolean; limit?: number },
  runContext?: { repos: Repos; runId: string; dryRun: boolean }
): Promise<RunStats> {
  const effectiveDryRun = options.dryRun ?? runContext?.dryRun ?? false;
  const repos = runContext?.repos ?? createRepositories(ctx.db, ctx.sqlite);
  const runId = runContext?.runId ?? await recordRunStart(repos, 'discover', effectiveDryRun);
  const startTime = Date.now();
  const totalTokens = 0;
  const totalCost = 0;
  const errors: string[] = [];
  let stats: RunStats;

  try {
    if (options.url && options.source) {
      throw new Error('Cannot specify both --url and --source');
    }

    if (options.url) {
      const track = (options.track ?? 'us_remote') as 'us_remote' | 'pl_eu_english';
      const trackConfig = ctx.preferences.tracks[track];
      if (!trackConfig) {
        throw new Error(`Unknown track: ${track}`);
      }

      const { fetchJobFromUrl } = await import('../discovery/sources/manual-url.js');
      const posting = await fetchJobFromUrl(options.url, track);

      const { deduplicatePostings } = await import('../discovery/deduplicator.js');
      const { unique } = deduplicatePostings([posting]);

      if (effectiveDryRun) {
        console.log(`\n🔍 Dry-run inspect for URL: ${options.url}`);
        console.log(`\n📋 Extracted fields (no SQLite write):\n`);
        console.log(`  externalId: ${posting.externalId}`);
        console.log(`  applyUrl: ${posting.applyUrl}`);
        console.log(`  sourceUrl: ${posting.sourceUrl}`);
        console.log(`  company: ${posting.company}`);
        console.log(`  title: ${posting.title}`);
        console.log(`  track: ${posting.track}`);
        console.log(`  contractTypes: ${JSON.stringify(posting.contractTypes)}`);
        console.log(`  location: ${posting.location || '(empty)'}`);
        console.log(`  remotePolicy: ${posting.remotePolicy}`);
        console.log(`  salaryMin: ${posting.salaryMin ?? 'null'}`);
        console.log(`  salaryMax: ${posting.salaryMax ?? 'null'}`);
        console.log(`  salaryCurrency: ${posting.salaryCurrency ?? 'null'}`);
        console.log(`  atsType: ${posting.atsType ?? 'null'}`);
        console.log(`  descriptionMd: ${posting.descriptionMd.slice(0, 200)}...`);
        console.log(`  metadata: ${JSON.stringify(posting.metadata, null, 2)}`);
        console.log('');
        stats = { discovered: 1, inserted: 0, byTrack: { [track]: 0 }, errors: [] };
      } else {
        if (unique.length === 0) {
          console.log(`ℹ️  Job already exists (duplicate URL): ${options.url}`);
          stats = { discovered: 1, inserted: 0, byTrack: { [track]: 0 }, errors: [] };
        } else {
          const { JobPersister } = await import('../discovery/registry.js');
          const persister = new JobPersister(ctx);
          const { count: inserted, ids } = await persister.persist(unique);

          stats = { discovered: 1, inserted, byTrack: { [track]: inserted }, errors: [] };

          if (ids.length > 0) {
            console.log(`\n✅ Discovered job from URL: ${options.url}`);
            console.log(`   Job ID: ${ids[0]}`);
            console.log(`   Title: ${posting.title}`);
            console.log(`   Company: ${posting.company}`);
            console.log(`   ATS Type: ${posting.atsType ?? 'generic'}`);
            console.log(`   Source: manual`);
            console.log(`   Track: ${track}`);
            console.log(`\n   Next steps:`);
            console.log(`     npm run jobber -- --workspace ${ctx.name} score --limit 1`);
            console.log(`     npm run jobber -- --workspace ${ctx.name} tailor ${ids[0]}`);
          } else {
            console.log(`ℹ️  Job already exists (duplicate URL): ${options.url}`);
          }
        }
      }
      return stats as RunStats;
    }

    await registerSources(ctx);

    if (options.source) {
      const source = discoveryRegistry.get(options.source as JobSourceName);
      if (!source) {
        throw new Error(`Unknown source: ${options.source}`);
      }

      const track = source.track === 'both' ? 'us_remote' : source.track;
      const postings = await source.discover(ctx.preferences);
      for (const p of postings) p.track = track;

      const { deduplicatePostings } = await import('../discovery/deduplicator.js');
      const { unique } = deduplicatePostings(postings);

      const limited = options.limit ? unique.slice(0, options.limit) : unique;

      if (effectiveDryRun) {
        console.log(`\n🔍 Dry-run inspect for source: ${options.source}`);
        console.log(`   Found ${postings.length} postings (${unique.length} unique, showing ${limited.length})`);
        console.log(`\n📋 Sample normalized fields (no SQLite write):\n`);
        for (const posting of limited) {
          console.log(`  externalId: ${posting.externalId}`);
          console.log(`  applyUrl: ${posting.applyUrl}`);
          console.log(`  sourceUrl: ${posting.sourceUrl}`);
          console.log(`  company: ${posting.company}`);
          console.log(`  title: ${posting.title}`);
          console.log(`  track: ${posting.track}`);
          console.log(`  contractTypes: ${JSON.stringify(posting.contractTypes)}`);
          console.log(`  location: ${posting.location || '(empty)'}`);
          console.log(`  remotePolicy: ${posting.remotePolicy}`);
          console.log(`  salaryMin: ${posting.salaryMin ?? 'null'}`);
          console.log(`  salaryMax: ${posting.salaryMax ?? 'null'}`);
          console.log(`  salaryCurrency: ${posting.salaryCurrency ?? 'null'}`);
          console.log(`  atsType: ${posting.atsType ?? 'null'}`);
          console.log(`  descriptionMd: ${posting.descriptionMd.slice(0, 120)}...`);
          console.log(`  metadata: ${JSON.stringify(posting.metadata, null, 2)}`);
          console.log('');
        }
        stats = { discovered: postings.length, inserted: 0, byTrack: { [track]: 0 }, errors: [] };
      } else {
        const { JobPersister } = await import('../discovery/registry.js');
        const persister = new JobPersister(ctx);
        const { count: inserted, ids } = await persister.persist(unique);

        stats = { discovered: postings.length, inserted, byTrack: { [track]: inserted }, errors: [] };

        if (ids.length > 0) {
          console.log(`\n🆔 New job ID(s):`);
          for (const id of ids) {
            console.log(`   ${id}`);
          }
        }
      }
    } else {
      if (effectiveDryRun) {
        console.log(`❌ --dry-run requires --source <name>`);
        process.exit(1);
      }
      const result = await runDiscovery(ctx);
      stats = {
        discovered: result.discovered,
        inserted: result.inserted,
        byTrack: result.byTrack,
        errors: [],
      };
    }

    if (!runContext && !effectiveDryRun) {
      await recordRunFinish(repos, runId, stats, totalTokens, totalCost);
    }
    if (!effectiveDryRun) {
      console.log(`✅ Discovery complete in ${Date.now() - startTime}ms`);
      console.log(`   Discovered: ${stats.discovered}, Inserted: ${stats.inserted}`);
      if (stats.byTrack) {
        for (const [track, count] of Object.entries(stats.byTrack)) {
          console.log(`   ${track}: ${count} new jobs`);
        }
      }
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    errors.push(errMsg);
    if (!runContext && !effectiveDryRun) {
      await recordRunFinish(repos, runId, { errors }, totalTokens, totalCost, errMsg);
    }
    console.error(`❌ Discovery failed: ${errMsg}`);
    if (!runContext) process.exit(1);
    throw error;
  }

  return stats as RunStats;
}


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

    const scorer = createScorer(ctx);

    const eligibilityMap = new Map<string, EligibilityResult>();
    const eligibleJobs: Job[] = [];
    const preRejected: string[] = [];

    for (const job of jobsList) {
      const eligibility = checkEligibility(job, ctx.preferences);
      eligibilityMap.set(job.id, eligibility);
      if (eligibility.verdict === 'reject') {
        preRejected.push(job.id);
        await repos.evaluationsRepo.upsert({
          jobId: job.id,
          eligibilityVerdict: 'reject',
          disqualificationReasonsJson: JSON.stringify(eligibility.reasons),
          score: 0,
          rubricJson: JSON.stringify({}),
          rationale: 'Skipped LLM scoring: deterministic eligibility reject',
          evaluatedAt: Date.now(),
        });
        continue;
      }
      eligibleJobs.push(job);
    }

    console.log(
      `Scoring ${eligibleJobs.length} job(s) (${preRejected.length} pre-rejected by eligibility)...`
    );
    const results = await scorer.scoreBatch(eligibleJobs, ctx.preferences);

    let scored = 0;
    let evaluated = 0;
    const byTrack: Record<string, number> = { us_remote: 0, pl_eu_english: 0 };

    for (const job of eligibleJobs) {
      const scoringResult = results.get(job.id)!;
      const eligibility = eligibilityMap.get(job.id)!;

      const sr = scoringResult as { tokensUsed?: number; costUsd?: number };
      if (sr.tokensUsed) totalTokens += sr.tokensUsed;
      if (sr.costUsd) totalCost += sr.costUsd;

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


async function cmdTailor(
  ctx: WorkspaceContext,
  args: { jobId?: string; shortlisted?: boolean; minScore?: number },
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
      const minScore = args.minScore ?? ctx.preferences.tracks.us_remote.minScore;
      const evaluations = await repos.evaluationsRepo.findPassed(minScore);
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
        const existingTailored = await repos.applicationsRepo.findByJobId(job.id);
        if (existingTailored?.status === 'tailored') {
          console.log(`⏭️  Skip tailor: ${job.title} @ ${job.company} (already tailored)`);
          continue;
        }

        const jobDesc: JobDescription = {
          title: job.title,
          company: job.company,
          description: job.descriptionMd,
          location: job.location ?? undefined,
          contractTypes: JSON.parse(job.contractTypesJson || '[]'),
          remotePolicy: job.remotePolicy,
        };

        const tailoredResume = await tailorResume(profile, jobDesc, ctx.llm, {
          maxTokens: ctx.preferences.llm.maxTokens,
          temperature: ctx.preferences.llm.temperature,
        });
        totalTokens += tailoredResume.metadata.promptTokens + tailoredResume.metadata.completionTokens;
        totalCost += tailoredResume.metadata.estimatedCostUsd;

        const factCheck = await verifyTailoredResume({ profile, tailoredResume }, { skipLLM: false }, ctx.llm);
        if (!factCheck.passed) {
          const errMsg = `Fact check failed for ${job.id}: ${factCheck.issues.filter(i => i.severity === 'error').map(i => i.message).join('; ')}`;
          errors.push(errMsg);
          console.warn(`⚠️  ${errMsg}`);
          continue;
        }
        verified++;

        const artifactsDir = resolve(ctx.paths.artifactsDir, job.id);
        mkdirSync(artifactsDir, { recursive: true });
        const renderResult = await renderResume({
          jobId: job.id,
          tailoredResume,
          outputDir: ctx.paths.artifactsDir,
          dryRun: ctx.preferences.safety.dryRun,
          workAuthSummary: ctx.preferences.identity.workAuthSummary ?? null,
          announceJobber: ctx.preferences.tailoring.announceJobber ?? false,
          announceJobberUrl: ctx.preferences.tailoring.announceJobberUrl ?? null,
          announceJobberText: ctx.preferences.tailoring.announceJobberText ?? null,
        });

        if (!renderResult.success) {
          errors.push(`PDF render failed for ${job.id}: ${renderResult.error}`);
          console.warn(`⚠️  ${renderResult.error}`);
          continue;
        }
        rendered++;

        const coverLetter = await generateCoverLetter(
          {
            profile,
            job: jobDesc,
            tone: 'professional',
            length: 'medium',
            projects: tailoredResume.projects.map((p) => ({
              name: p.name,
              description: p.description,
              technologies: p.technologies,
              url: p.url,
            })),
            github: profile.contact.github,
          },
          ctx.llm
        );
        totalTokens += coverLetter.metadata.promptTokens + coverLetter.metadata.completionTokens;
        totalCost += coverLetter.metadata.estimatedCostUsd;
        coverLetters++;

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
          await repos.applicationsRepo.update(existingApp.id, {
            resumeTypPath: renderResult.typPath,
            resumePdfPath: renderResult.pdfPath,
            coverLetterPath: resolve(artifactsDir, 'cover-letter.md'),
            factCheckJson: JSON.stringify(factCheck),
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


async function cmdStatus(ctx: WorkspaceContext): Promise<void> {
  const repos = createRepositories(ctx.db);
  try {
    const jobsCount = await repos.jobsRepo.count();
    const applications = await repos.applicationsRepo.findAll({ limit: 1000 });

    const byStatus: Record<string, number> = {};
    for (const app of applications) {
      byStatus[app.status] = (byStatus[app.status] || 0) + 1;
    }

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
      const hasError = run.error ? ' ❌' : '';
      const keyStats = Object.entries(stats)
        .filter(([k]) => k !== 'errors')
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      const errorNote = run.error ? ` error="${run.error.slice(0, 60)}${run.error.length > 60 ? '…' : ''}"` : '';
      console.log(`   ${run.mode} | ${new Date(run.startedAt).toLocaleString()} | ${duration}ms | ${keyStats}${errorNote}${hasError}`);
    }

    const totalTokens = recentRuns.reduce((sum, r) => sum + r.llmTokensUsed, 0);
    const totalCost = recentRuns.reduce((sum, r) => sum + r.llmCostUsd, 0);
    console.log(`\n💰 LLM Usage (last 10 runs): ${totalTokens} tokens, $${totalCost.toFixed(4)}`);
  } catch (error) {
    console.error(`❌ Status failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    process.exit(1);
  }
}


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


async function cmdValidateCv(ctx: WorkspaceContext): Promise<void> {
  try {
    const profile = parseCV(ctx.paths.cvPath);

    const warnings: string[] = [];

    if (profile.projects.some((p) => p.technologies.length === 0)) {
      warnings.push(`project '${profile.projects.find((p) => p.technologies.length === 0)!.name}' has empty technologies`);
    }

    if (profile.education.length === 0) {
      warnings.push('education section is empty');
    }

    const leakedCitizenship = profile.contact.citizenship.some((c) => /work auth/i.test(c));
    if (leakedCitizenship) {
      warnings.push('work authorization text found in citizenship field');
    }

    const expYears = profile.experience.length > 0 ? profile.experience.reduce((acc, e) => {
      const start = parseInt(e.startDate.substring(0, 4), 10);
      const end = e.endDate ? parseInt(e.endDate.substring(0, 4), 10) : new Date().getFullYear();
      return acc + (end - start);
    }, 0) : 0;
    const summaryYearsMatch = profile.summary.match(/(\d+)\+?\s*years/i);
    if (summaryYearsMatch && expYears > 0) {
      const summaryYears = parseInt(summaryYearsMatch[1]!, 10);
      if (Math.abs(expYears - summaryYears) > 5) {
        warnings.push(`summary claims ${summaryYears}+ years but experience spans ${expYears} years`);
      }
    }

    console.log(`\n✅ CV valid: ${profile.contact.fullName}`);
    console.log(`   Experience: ${profile.experience.length} entries`);
    console.log(`   Projects: ${profile.projects.length}`);
    const skillCategories = Object.entries(profile.skills)
      .filter(([_, skills]) => skills.length > 0)
      .map(([cat]) => cat);
    console.log(`   Skills: ${skillCategories.join(', ')}`);
    console.log(`   Languages: ${profile.languages.map((l) => l.language).join(', ')}`);

    if (warnings.length > 0) {
      console.log('\n⚠️  Warnings:');
      for (const w of warnings) {
        console.log(`   - ${w}`);
      }
    }

    console.log();
  } catch (error) {
    if (error instanceof Error && 'issues' in error) {
      const zodError = error as { issues: Array<{ path: string[]; message: string }> };
      console.error(`\n❌ CV invalid:`);
      for (const issue of zodError.issues) {
        console.error(`   ${issue.path.join('.')}: ${issue.message}`);
      }
    } else {
      console.error(`\n❌ CV invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.error();
    process.exit(1);
  }
}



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

      const adapter = findAdapter(job.atsType);
      if (!adapter) {
        errors.push(`No adapter for atsType ${job.atsType} (job ${job.id})`);
        continue;
      }

      const artifactsDir = resolve(ctx.paths.artifactsDir, job.id);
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
        llm: ctx.llm,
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


async function cmdRun(ctx: WorkspaceContext, options: { dryRun: boolean }): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const effectiveDryRun = options.dryRun ?? ctx.preferences.safety.dryRun;
  const runId = await recordRunStart(repos, 'full', effectiveDryRun);
  const startTime = Date.now();
  const stats: RunStats = {};
  const errors: string[] = [];
  const totalTokens = 0;
  const totalCost = 0;

  console.log(`\n🚀 Jobber Run — full pipeline (dry-run: ${effectiveDryRun})`);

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

  const durationMs = Date.now() - startTime;
  await recordRunFinish(repos, runId, stats, totalTokens, totalCost, errors.length > 0 ? errors.join('; ') : undefined);

  console.log(`\n✅ Run complete in ${durationMs}ms`);
  console.log(`   Mode: full | dry-run: ${effectiveDryRun} | ${errors.length > 0 ? errors.length + ' error(s)' : 'OK'}`);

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


async function cmdExportMetrics(options: { format?: 'json' | 'md' }): Promise<void> {
  const allWorkspaces = discoverWorkspaces({
    rootDir: PROJECT_ROOT,
    includeExamples: false, 
  });

  if (allWorkspaces.length === 0) {
    console.log('No real workspaces found for metrics export');
    return;
  }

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


async function cmdJobs(ctx: WorkspaceContext, options: {
  minScore?: number;
  verdict?: string;
  status?: string;
  ats?: string;
}): Promise<void> {
  const repos = createRepositories(ctx.db);
  const allJobs = await repos.jobsRepo.findAll({ limit: 10000 });

  const enriched = await Promise.all(allJobs.map(async (job) => {
    const evaluation = await repos.evaluationsRepo.findByJobId(job.id);
    const app = await repos.applicationsRepo.findByJobId(job.id);
    return { job, evaluation, app };
  }));

  let filtered = enriched;
  if (options.minScore !== undefined) {
    filtered = filtered.filter((e) => e.evaluation?.score !== undefined && e.evaluation.score >= options.minScore!);
  }
  if (options.verdict) {
    filtered = filtered.filter((e) => e.evaluation?.eligibilityVerdict === options.verdict);
  }
  if (options.status) {
    filtered = filtered.filter((e) => e.app?.status === options.status);
  }
  if (options.ats) {
    filtered = filtered.filter((e) => e.job.atsType === options.ats);
  }

  console.log(`\n📋 Jobs (${filtered.length} of ${allJobs.length}):\n`);
  console.log('| ID | Title | Company | Score | Verdict | ATS | Track | Status |');
  console.log('|----|-------|---------|-------|---------|-----|-------|--------|');
  for (const e of filtered) {
    const shortId = e.job.id.slice(0, 8);
    const title = e.job.title.slice(0, 40);
    const company = e.job.company.slice(0, 30);
    const score = e.evaluation?.score ?? '-';
    const verdict = e.evaluation?.eligibilityVerdict ?? '-';
    const ats = e.job.atsType;
    const track = e.job.track;
    const status = e.app?.status ?? '-';
    console.log(`| ${shortId} | ${title} | ${company} | ${score} | ${verdict} | ${ats} | ${track} | ${status} |`);
  }
  console.log();
}


async function cmdInspect(ctx: WorkspaceContext, jobId: string): Promise<void> {
  const repos = createRepositories(ctx.db);
  const job = await repos.jobsRepo.findById(jobId);
  if (!job) {
    console.error(`❌ Job not found: ${jobId}`);
    process.exit(1);
  }

  const evaluation = await repos.evaluationsRepo.findByJobId(job.id);
  const app = await repos.applicationsRepo.findByJobId(job.id);

  console.log(`\n🔍 Job: ${job.title}`);
  console.log(`   Company: ${job.company}`);
  console.log(`   ID: ${job.id}`);
  console.log(`   Track: ${job.track}`);
  console.log(`   ATS Type: ${job.atsType}`);
  console.log(`   Apply URL: ${job.applyUrl}`);
  console.log(`   Location: ${job.location ?? 'Not specified'}`);
  console.log(`   Remote Policy: ${job.remotePolicy ?? 'Not specified'}`);

  if (evaluation) {
    console.log(`\n📊 Evaluation:`);
    console.log(`   Score: ${evaluation.score}`);
    console.log(`   Eligibility: ${evaluation.eligibilityVerdict}`);
    console.log(`   Rationale: ${evaluation.rationale}`);
    if (evaluation.disqualificationReasonsJson) {
      try {
        const reasons = JSON.parse(evaluation.disqualificationReasonsJson);
        if (reasons.length > 0) {
          console.log(`   Disqualification Reasons: ${reasons.join(', ')}`);
        }
      } catch {
        void 0;
      }
    }
  } else {
    console.log(`\n📊 Evaluation: Not yet scored`);
  }

  if (app) {
    console.log(`\n📄 Application:`);
    console.log(`   Status: ${app.status}`);
    console.log(`   Resume PDF: ${app.resumePdfPath ?? 'Not rendered'}`);
    console.log(`   Cover Letter: ${app.coverLetterPath ?? 'Not rendered'}`);
    console.log(`   Fact Check: ${app.factCheckJson ?? 'Not run'}`);
    console.log(`   Applied At: ${app.appliedAt ?? 'Not applied'}`);
  } else {
    console.log(`\n📄 Application: Not yet created`);
  }

  console.log();
}


const program = new Command();

program
  .name('jobber')
  .description('Autonomous job application agent - local-first, privacy-preserving')
  .version('0.1.0');

program
  .option('-w, --workspace <id>', 'Workspace ID (required for pipeline commands)');

program
  .command('workspaces')
  .description('List all discovered workspaces')
  .option('--include-examples', 'Include example workspaces', true)
  .action(cmdWorkspaces);

program
  .command('export-metrics')
  .description('Export anonymized cross-workspace funnel stats (safe for public sharing)')
  .option('-f, --format <format>', 'Output format: json or md', 'md')
  .action(cmdExportMetrics);

const _pipeline = program
  .command('discover')
  .description('Discover jobs from enabled sources')
  .option('-s, --source <name>', 'Run single source only')
  .option('--url <url>', 'Discover a single job from a direct URL (any domain)')
  .option('--track <track>', 'Track for --url: us_remote or pl_eu_english (default: us_remote)')
  .option('--dry-run', 'Inspect mode: fetch and print normalized fields, no SQLite write')
  .option('-l, --limit <n>', 'Max postings to show in dry-run', (val) => parseInt(val, 10), 10)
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
  .option('--min-score <n>', 'Minimum score threshold for --shortlisted', (val) => parseInt(val, 10))
  .action(async (jobId, options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for tailor');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdTailor(ctx, { jobId, shortlisted: options.shortlisted, minScore: options.minScore });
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
  .command('validate-cv')
  .description('Validate workspace CV.md against the profile parser schema')
  .action(async () => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for validate-cv');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdValidateCv(ctx);
    ctx.close();
  });

async function cmdApplyStandalone(ctx: WorkspaceContext, dryRun: boolean): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'apply', dryRun);
  try {
    const stats = await cmdApply(ctx, { repos, runId, dryRun });
    await recordRunFinish(repos, runId, stats, 0, 0);
    console.log(`\n✅ Apply complete: ${stats.applied} applied${stats.errors ? `, ${stats.errors.length} error(s)` : ''}`);
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    await recordRunFinish(repos, runId, { errors: [errMsg] }, 0, 0, errMsg);
    console.error(`❌ Apply failed: ${errMsg}`);
    process.exit(1);
  } finally {
    ctx.close();
  }
}

program
  .command('apply')
  .description('Apply to tailored jobs via ATS adapters')
  .option('--dry-run', 'Run in dry-run mode (no real submissions)')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for apply');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    const dryRun = options.dryRun ?? ctx.preferences.safety.dryRun;
    await cmdApplyStandalone(ctx, dryRun);
  });

program
  .command('jobs')
  .description('List jobs with optional filters')
  .option('--min-score <n>', 'Minimum score threshold', (val) => parseInt(val, 10))
  .option('--verdict <v>', 'Filter by eligibility verdict: pass, borderline, reject')
  .option('--status <s>', 'Filter by application status')
  .option('--ats <t>', 'Filter by ATS type')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for jobs');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdJobs(ctx, {
      minScore: options.minScore,
      verdict: options.verdict,
      status: options.status,
      ats: options.ats,
    });
    ctx.close();
  });

program
  .command('inspect <jobId>')
  .description('Show detailed view of a single job')
  .action(async (jobId) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for inspect');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdInspect(ctx, jobId);
    ctx.close();
  });

program
  .command('run')
  .description('Run the full end-to-end pipeline: sync-mail → discover → score → tailor → apply → stale-check')
  .option('--dry-run', 'Run in dry-run mode (no real submissions)')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for run');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdRun(ctx, { dryRun: options.dryRun ?? ctx.preferences.safety.dryRun });
    ctx.close();
  });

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

program.parseAsync(process.argv).catch((error) => {
  console.error(`❌ CLI Error: ${error.message}`);
  process.exit(1);
});