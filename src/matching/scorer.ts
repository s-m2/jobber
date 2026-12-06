import type { Job } from '../core/db/schema.js';
import type { Preferences } from '../core/config.js';
import type { WorkspaceContext } from '../core/workspace.js';
import { type LLMClient } from '../core/llm.js';
import { z } from 'zod';


export interface ScoringRubric {
  skills: number;           
  seniority: number;        
  domain: number;           
  contractFit: number;      
  timezoneFit: number;      
}


export interface ScoringResult {
  score: number;            
  rubric: ScoringRubric;
  rationale: string;        
  tokensUsed?: number;      
  costUsd?: number;         
}


const ScoringRubricSchema = z.object({
  skills: z.number().int().min(0).max(20),
  seniority: z.number().int().min(0).max(20),
  domain: z.number().int().min(0).max(20),
  contractFit: z.number().int().min(0).max(20),
  timezoneFit: z.number().int().min(0).max(20),
});

const ScoringOutputSchema = z.object({
  rubric: ScoringRubricSchema,
  rationale: z.string().min(1).max(1000),
});

type ScoringOutput = z.infer<typeof ScoringOutputSchema>;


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
    .replace('{description}', job.descriptionMd.slice(0, 3000)); 
}


export class JobScorer {
  private llm: LLMClient;

  constructor(llm: LLMClient) {
    this.llm = llm;
  }

  
  async score(job: Job, prefs: Preferences): Promise<ScoringResult> {
    const prompt = buildScoringPrompt(job, prefs);

    const result = await this.llm.call<ScoringOutput>({
      schema: ScoringOutputSchema,
      systemPrompt: `You are an expert technical recruiter. Output only valid JSON matching this exact schema: { "rubric": { "skills": number 0-20, "seniority": number 0-20, "domain": number 0-20, "contractFit": number 0-20, "timezoneFit": number 0-20 }, "rationale": "concise string, max 500 characters" }. Keep the rationale under 500 characters total. No other keys, no markdown fences.

Example rationale: "Strong React and TypeScript skills match requirements. Senior title aligns with target titles. B2B contract is authorized. US timezone overlap is good."`,
      userPrompt: prompt,
      tier: 'fast',
      temperature: 0.1,
      maxTokens: 4096,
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
      rationale: result.data.rationale.slice(0, 500),
      tokensUsed: result.usage.totalTokens,
      costUsd: result.usage.estimatedCostUsd,
    };
  }

  
  async scoreBatch(
    jobs: Job[],
    prefs: Preferences
  ): Promise<Map<string, ScoringResult>> {
    const results = new Map<string, ScoringResult>();
    const total = jobs.length;
    let completed = 0;

    const isTTY = process.stdout.isTTY;
    const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let spinnerIdx = 0;
    let spinnerInterval: NodeJS.Timeout | null = null;

    const startSpinner = () => {
      if (!isTTY) return;
      spinnerInterval = setInterval(() => {
        spinnerIdx = (spinnerIdx + 1) % spinnerFrames.length;
        process.stdout.write(`\r\x1b[K${spinnerFrames[spinnerIdx]} Scoring: ${completed}/${total}`);
      }, 100);
    };

    const stopSpinner = () => {
      if (!isTTY || !spinnerInterval) return;
      clearInterval(spinnerInterval);
      spinnerInterval = null;
      process.stdout.write('\r\x1b[K');
    };

    startSpinner();

    for (const job of jobs) {
      try {
        const result = await this.score(job, prefs);
        completed++;
        stopSpinner();
        console.log(`${job.id} scored: ${result.score}`);
        startSpinner();
        results.set(job.id, result);
      } catch (error) {
        completed++;
        stopSpinner();
        console.log(`${job.id} scored: 0 (failed)`);
        startSpinner();
        results.set(job.id, {
          score: 0,
          rubric: { skills: 0, seniority: 0, domain: 0, contractFit: 0, timezoneFit: 0 },
          rationale: `Scoring failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      }
    }

    stopSpinner();
    return results;
  }
}


export function createScorer(ctx: WorkspaceContext): JobScorer {
  return new JobScorer(ctx.llm);
}


export function deterministicScore(job: Job, prefs: Preferences): ScoringResult {
  const trackConfig = prefs.tracks[job.track];
  const jobContractTypes: string[] = JSON.parse(job.contractTypesJson || '[]');
  const description = job.descriptionMd.toLowerCase();
  const title = job.title.toLowerCase();

  let skills = 0;
  // eslint-disable-next-line no-useless-assignment -- Reassigned in exhaustive if-else chain below
  let seniority = 0;
  // eslint-disable-next-line no-useless-assignment -- Reassigned in exhaustive if-else chain below
  let domain = 0;
  // eslint-disable-next-line no-useless-assignment -- Reassigned in exhaustive if-else chain below
  let contractFit = 0;
  // eslint-disable-next-line no-useless-assignment -- Reassigned in exhaustive if-else chain below
  let timezoneFit = 0;

  for (const skill of prefs.tailoring.emphasizeSkills) {
    if (description.includes(skill.toLowerCase())) {
      skills += 4;
    }
  }
  skills = Math.min(20, skills);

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

  const domainKeywords = ['backend', 'frontend', 'fullstack', 'full stack', 'devops', 'data', 'ml', 'ai', 'platform', 'infrastructure'];
  let domainMatches = 0;
  for (const kw of domainKeywords) {
    if (description.includes(kw) && trackConfig.targetTitles.some(t => t.toLowerCase().includes(kw))) {
      domainMatches++;
    }
  }
  domain = Math.min(20, domainMatches * 5);

  const allowedTypes = prefs.identity.workAuthorization?.[job.track === 'us_remote' ? 'us' : 'eu'] ?? [];
  const allowedNormalized = new Set(allowedTypes.map(t => t.toLowerCase().replace(/[\s-]/g, '')));
  let contractMatches = 0;
  for (const ct of jobContractTypes) {
    const norm = ct.toLowerCase().replace(/[\s-]/g, '');
    if (allowedNormalized.has(norm)) contractMatches++;
  }
  contractFit = jobContractTypes.length > 0 ? Math.min(20, contractMatches * 10) : 5;

  if (job.remotePolicy === 'remote_global') timezoneFit = 20;
  else if (job.remotePolicy === 'remote_us' && prefs.workspace?.region === 'us') timezoneFit = 15;
  else if (job.remotePolicy === 'remote_eu' && prefs.workspace?.region === 'eu') timezoneFit = 15;
  else if (job.remotePolicy === 'remote_pl' && prefs.identity.timezone.includes('Warsaw')) timezoneFit = 20;
  else if (job.remotePolicy === 'hybrid') timezoneFit = 10;
  else if (job.remotePolicy === 'onsite') timezoneFit = 0;
  else timezoneFit = 10; 

  const totalScore = skills + seniority + domain + contractFit + timezoneFit;

  return {
    score: Math.min(100, Math.max(0, totalScore)),
    rubric: { skills, seniority, domain, contractFit, timezoneFit },
    rationale: `Deterministic scoring: skills=${skills}, seniority=${seniority}, domain=${domain}, contractFit=${contractFit}, timezoneFit=${timezoneFit}`,
  };
}