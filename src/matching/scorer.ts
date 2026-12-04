import type { Job } from '../core/db/schema.js';
import type { Preferences } from '../core/config.js';
import type { WorkspaceContext } from '../core/workspace.js';
import { type LLMClient } from '../core/llm.js';
import { z } from 'zod';

/**
 * Scoring rubric dimensions (0-20 each, total 0-100).
 */
export interface ScoringRubric {
  skills: number;           // 0-20: Technical skills match
  seniority: number;        // 0-20: Seniority level match
  domain: number;           // 0-20: Domain/industry experience match
  contractFit: number;      // 0-20: Contract type preference match
  timezoneFit: number;      // 0-20: Timezone overlap feasibility
}

/**
 * Complete scoring result.
 */
export interface ScoringResult {
  score: number;            // 0-100 total
  rubric: ScoringRubric;
  rationale: string;        // Human-readable explanation
  tokensUsed?: number;      // Total tokens used for this scoring call
  costUsd?: number;         // Estimated cost in USD for this scoring call
}

/**
 * Zod schema for LLM structured output.
 */
const ScoringRubricSchema = z.object({
  skills: z.number().int().min(0).max(20),
  seniority: z.number().int().min(0).max(20),
  domain: z.number().int().min(0).max(20),
  contractFit: z.number().int().min(0).max(20),
  timezoneFit: z.number().int().min(0).max(20),
});

const ScoringOutputSchema = z.object({
  rubric: ScoringRubricSchema,
  rationale: z.string().min(1).max(500),
});

type ScoringOutput = z.infer<typeof ScoringOutputSchema>;

/**
 * System prompt for the LLM scorer.
 */
const SCORING_SYSTEM_PROMPT = `You are an expert technical recruiter evaluating job fit for a specific candidate.
Score each dimension 0-20 based on the candidate profile and job requirements.
Be strict but fair - a score of 20 means exceptional match, 10 means adequate, 0 means no match.
Provide a concise rationale (max 500 chars) explaining the total score.

Candidate Context:
- Region: {region}
- Target Tracks: {tracks}
- Preferred Contract Types: {contractTypes}
- Target Titles: {targetTitles}
- Key Skills: {emphasizeSkills}
- Timezone: {timezone}
- Citizenship: {citizenship}
- Work Authorization: {workAuth}

Job Details:
- Title: {jobTitle}
- Company: {company}
- Track: {jobTrack}
- Contract Types: {jobContractTypes}
- Location: {location}
- Remote Policy: {remotePolicy}
- Description: {description}

/Rubric Dimensions:
1. skills (0-20): Match between candidate's emphasized skills and job requirements
2. seniority (0-20): Match between candidate's implied level and job seniority
3. domain (0-20): Match between candidate's experience domain and job domain
4. contractFit (0-20): How well job contract types match candidate preferences
5. timezoneFit (0-20): Feasibility of timezone overlap for collaboration`;

/**
 * Build the user prompt for scoring.
 */
function buildScoringPrompt(job: Job, prefs: Preferences): string {
  const jobContractTypes: string[] = JSON.parse(job.contractTypesJson || '[]');
  const trackConfig = prefs.tracks[job.track];

  return SCORING_SYSTEM_PROMPT
    .replace('{region}', prefs.workspace?.region ?? 'global')
    .replace('{tracks}', Object.entries(prefs.tracks)
      .filter(([, v]) => v.enabled)
      .map(([k]) => k)
      .join(', '))
    .replace('{contractTypes}', prefs.identity.workAuthorization?.us.join(', ') + ', ' + prefs.identity.workAuthorization?.eu.join(', '))
    .replace('{targetTitles}', trackConfig.targetTitles.join(', ') || 'Any')
    .replace('{emphasizeSkills}', prefs.tailoring.emphasizeSkills.join(', ') || 'None specified')
    .replace('{timezone}', prefs.identity.timezone)
    .replace('{citizenship}', prefs.identity.citizenship.join(', '))
    .replace('{workAuth}', JSON.stringify(prefs.identity.workAuthorization))
    .replace('{jobTitle}', job.title)
    .replace('{company}', job.company)
    .replace('{jobTrack}', job.track)
    .replace('{jobContractTypes}', jobContractTypes.join(', ') || 'Not specified')
    .replace('{location}', job.location || 'Not specified')
    .replace('{remotePolicy}', job.remotePolicy)
    .replace('{description}', job.descriptionMd.slice(0, 3000)); // Limit description length
}

/**
 * LLM-based job scorer.
 */
export class JobScorer {
  private llm: LLMClient;

  constructor(llm: LLMClient) {
    this.llm = llm;
  }

  /**
   * Score a single job using the LLM.
   */
  async score(job: Job, prefs: Preferences): Promise<ScoringResult> {
    const prompt = buildScoringPrompt(job, prefs);

    const result = await this.llm.call<ScoringOutput>({
      schema: ScoringOutputSchema,
      systemPrompt: 'You are an expert technical recruiter. Output only valid JSON.',
      userPrompt: prompt,
      tier: 'fast',
      temperature: 0.1,
      maxTokens: 1024,
    });

    const rubric: ScoringRubric = {
      skills: result.data.rubric.skills,
      seniority: result.data.rubric.seniority,
      domain: result.data.rubric.domain,
      contractFit: result.data.rubric.contractFit,
      timezoneFit: result.data.rubric.timezoneFit,
    };
    const totalScore = rubric.skills + rubric.seniority + rubric.domain + rubric.contractFit + rubric.timezoneFit;

    return {
      score: Math.min(100, Math.max(0, totalScore)),
      rubric,
      rationale: result.data.rationale,
      tokensUsed: result.usage.totalTokens,
      costUsd: result.usage.estimatedCostUsd,
    };
  }

  /**
   * Score multiple jobs in batch (sequential to avoid rate limits).
   */
  async scoreBatch(
    jobs: Job[],
    prefs: Preferences
  ): Promise<Map<string, ScoringResult>> {
    const results = new Map<string, ScoringResult>();

    for (const job of jobs) {
      try {
        results.set(job.id, await this.score(job, prefs));
      } catch (error) {
        console.error(`[Scorer] Failed to score job ${job.id}:`, error);
        // Default low score on error
        results.set(job.id, {
          score: 0,
          rubric: { skills: 0, seniority: 0, domain: 0, contractFit: 0, timezoneFit: 0 },
          rationale: `Scoring failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      }
    }

    return results;
  }
}

/**
 * Create a scorer instance from workspace context.
 */
export function createScorer(ctx: WorkspaceContext): JobScorer {
  return new JobScorer(ctx.llm);
}

/**
 * Deterministic fallback scorer (no LLM) for testing/offline use.
 * Uses simple keyword matching and heuristics.
 */
export function deterministicScore(job: Job, prefs: Preferences): ScoringResult {
  const trackConfig = prefs.tracks[job.track];
  const jobContractTypes: string[] = JSON.parse(job.contractTypesJson || '[]');
  const description = job.descriptionMd.toLowerCase();
  const title = job.title.toLowerCase();

  let skills = 0;
  let seniority = 0;
  let domain = 0;
  let contractFit = 0;
  let timezoneFit = 0;

  // Skills match (check emphasized skills in description)
  for (const skill of prefs.tailoring.emphasizeSkills) {
    if (description.includes(skill.toLowerCase())) {
      skills += 4;
    }
  }
  skills = Math.min(20, skills);

  // Seniority match
  const targetTitles = trackConfig.targetTitles.map(t => t.toLowerCase());
  const seniorKeywords = ['senior', 'lead', 'principal', 'staff', 'architect'];
  const juniorKeywords = ['junior', 'entry', 'graduate', 'intern'];

  const hasSeniorTitle = targetTitles.some(t => seniorKeywords.some(k => t.includes(k)));
  const hasJuniorTitle = targetTitles.some(t => juniorKeywords.some(k => t.includes(k)));
  const jobIsSenior = seniorKeywords.some(k => title.includes(k));
  const jobIsJunior = juniorKeywords.some(k => title.includes(k));

  if (hasSeniorTitle && jobIsSenior) seniority = 20;
  else if (hasJuniorTitle && jobIsJunior) seniority = 20;
  else if ((hasSeniorTitle && !jobIsJunior) || (!hasSeniorTitle && !hasJuniorTitle)) seniority = 15;
  else seniority = 5;

  // Domain match (simple heuristic based on keywords)
  const domainKeywords = ['backend', 'frontend', 'fullstack', 'full stack', 'devops', 'data', 'ml', 'ai', 'platform', 'infrastructure'];
  let domainMatches = 0;
  for (const kw of domainKeywords) {
    if (description.includes(kw) && trackConfig.targetTitles.some(t => t.toLowerCase().includes(kw))) {
      domainMatches++;
    }
  }
  domain = Math.min(20, domainMatches * 5);

  // Contract fit
  const allowedTypes = prefs.identity.workAuthorization?.[job.track === 'us_remote' ? 'us' : 'eu'] ?? [];
  const allowedNormalized = new Set(allowedTypes.map(t => t.toLowerCase().replace(/[\s\-]/g, '')));
  let contractMatches = 0;
  for (const ct of jobContractTypes) {
    const norm = ct.toLowerCase().replace(/[\s\-]/g, '');
    if (allowedNormalized.has(norm)) contractMatches++;
  }
  contractFit = jobContractTypes.length > 0 ? Math.min(20, contractMatches * 10) : 5;

  // Timezone fit
  if (job.remotePolicy === 'remote_global') timezoneFit = 20;
  else if (job.remotePolicy === 'remote_us' && prefs.workspace?.region === 'us') timezoneFit = 15;
  else if (job.remotePolicy === 'remote_eu' && prefs.workspace?.region === 'eu') timezoneFit = 15;
  else if (job.remotePolicy === 'remote_pl' && prefs.identity.timezone.includes('Warsaw')) timezoneFit = 20;
  else if (job.remotePolicy === 'hybrid') timezoneFit = 10;
  else if (job.remotePolicy === 'onsite') timezoneFit = 0;
  else timezoneFit = 10; // unknown

  const totalScore = skills + seniority + domain + contractFit + timezoneFit;

  return {
    score: Math.min(100, Math.max(0, totalScore)),
    rubric: { skills, seniority, domain, contractFit, timezoneFit },
    rationale: `Deterministic scoring: skills=${skills}, seniority=${seniority}, domain=${domain}, contractFit=${contractFit}, timezoneFit=${timezoneFit}`,
  };
}