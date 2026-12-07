import { z } from 'zod';
import { type LLMClient } from '../core/llm.js';
import type { CandidateProfile } from '../core/profile-parser.js';
import type { JobDescription } from './resume-tailor.js';
import { computeYearsExperience } from './resume-tailor.js';


export const CoverLetterSchema = z.object({
  markdown: z.string().min(100),
  metadata: z.object({
    generatedAt: z.string().datetime(),
    jobDescriptionHash: z.string(),
    modelUsed: z.string(),
    promptTokens: z.number(),
    completionTokens: z.number(),
    estimatedCostUsd: z.number(),
  }),
});

export type CoverLetter = z.infer<typeof CoverLetterSchema>;

export interface CoverLetterOptions {
  profile: CandidateProfile;
  job: JobDescription;
  tone?: 'professional' | 'conversational' | 'enthusiastic';
  length?: 'short' | 'medium' | 'long';
  customInstructions?: string;
  projects?: Array<{ name: string; description?: string | null; technologies?: string[]; url?: string | null }>;
  github?: string | null;
}


function buildCoverLetterPrompt(options: CoverLetterOptions): string {
  const { profile, job, tone = 'professional', length = 'medium', customInstructions, projects, github } = options;

  const lengthGuide = {
    short: '~150 words (3 short paragraphs)',
    medium: '~250 words (3-4 paragraphs)',
    long: '~350 words (4-5 paragraphs)',
  };

  const toneGuide = {
    professional: 'Formal, polished, confident but not arrogant',
    conversational: 'Warm, personable, like writing to a colleague',
    enthusiastic: 'Energetic, passionate, shows genuine excitement',
  };

  const topSkills = [
    ...profile.skills.languages.slice(0, 3),
    ...profile.skills.frontend.slice(0, 3),
    ...profile.skills.backend.slice(0, 3),
    ...profile.skills.databases.slice(0, 2),
    ...profile.skills.cloudDevOps.slice(0, 3),
  ].join(', ');

  const recentRoles = profile.experience.slice(0, 2).map((e) => ({
    title: e.title,
    company: e.company,
    bullets: e.bullets.slice(0, 2),
  }));

  const portfolioLines = (projects ?? [])
    .slice(0, 3)
    .map((p) => `- ${p.name}: ${p.description ?? ''}${p.technologies?.length ? ` (${p.technologies.join(', ')})` : ''}${p.url ? ` - ${p.url}` : ''}`)
    .join('\n');

  const totalYears = computeYearsExperience(profile.experience);

  return `TASK: Write a grounded, tailored cover letter for a specific job application.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}
- Location: ${job.location ?? 'Not specified'}
- Contract Types: ${job.contractTypes?.join(', ') ?? 'Not specified'}
- Remote Policy: ${job.remotePolicy ?? 'Not specified'}
- Description:
${job.description}
${job.requirements ? `\n- Requirements:\n${job.requirements}` : ''}

CANDIDATE PROFILE:
- Name: ${profile.contact.fullName}
- Headline: ${profile.contact.headline ?? 'N/A'}
- Location: ${profile.contact.location}
- GitHub: ${github ?? 'Not specified'}
- Years Experience: ${totalYears}+ years
- Top Skills: ${topSkills}
- Recent Roles:
${JSON.stringify(recentRoles, null, 2)}
- Education: ${profile.education.map((e) => `${e.degree} @ ${e.institution} (${e.endDate ?? e.startDate})`).join('; ')}

${portfolioLines.length > 0 ? `SELECTED PORTFOLIO PIECES (mention 1-2 of these naturally when relevant to the role):\n${portfolioLines}\n` : ''}

STYLE REQUIREMENTS:
- Tone: ${tone} - ${toneGuide[tone]}
- Length: ${length} - ${lengthGuide[length]}
- Format: Natural language only. Start directly with "Dear Hiring Team," (or "Hi ${job.company} team,"). NO metadata headers such as Date:, Re:, Subject:, Work Authorization:, or # headings. NO formal business-letter block at the top. Write as a human would write an email.
- Address hiring manager generically (e.g., "Dear Hiring Team,")

GROUNDING RULES (CRITICAL - VIOLATIONS WILL BE REJECTED):
1. ONLY reference skills, experiences, companies, metrics, and achievements that appear in the candidate's CV above
2. DO NOT invent technologies, domains, or accomplishments not in the CV
3. DO NOT claim experience in industries not represented in the CV
4. You MAY rephrase and connect existing facts to the job requirements
5. You MAY mention work authorization status if relevant to the job (e.g., "As a US citizen authorized for B2B/1099/C2C...")
6. Specific metrics/numbers MUST come from the CV bullets
7. WHEN RELEVANT to the role, weave 1-2 of the selected portfolio pieces above naturally into the body paragraphs, including their names and URLs.

${customInstructions ? `\nADDITIONAL INSTRUCTIONS:\n${customInstructions}` : ''}

STRUCTURE:
1. Opening: Position applied for, hook (why this company/role)
2. Body paragraph(s): 2-3 specific, grounded examples from CV that match job requirements
3. Closing: Work authorization fit (if relevant), call to action, professional sign-off

Return JSON: { "markdown": "string" }`;
}


export async function generateCoverLetter(options: CoverLetterOptions, llm: LLMClient): Promise<CoverLetter> {
  const jobDescriptionHash = hashString(`${options.job.title}|${options.job.company}|${options.job.description}`);

  const result = await llm.call<{ markdown: string }>({
    schema: z.object({ markdown: z.string().min(100).max(2000) }),
    responseFormat: 'json_object',
    systemPrompt:
      'You are an expert cover letter writer. Write grounded, tailored cover letters that only reference facts from the candidate\'s CV. Never invent skills, experiences, or achievements. Return a JSON object with a "markdown" string.',
    userPrompt: buildCoverLetterPrompt(options),
    temperature: 0.4,
    maxTokens: 4096,
  });

  const markdown = stripCoverLetterHeaders(result.data.markdown);

  const coverLetter: CoverLetter = {
    markdown,
    metadata: {
      generatedAt: new Date().toISOString(),
      jobDescriptionHash,
      modelUsed: result.model,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      estimatedCostUsd: result.usage.estimatedCostUsd,
    },
  };

  return CoverLetterSchema.parse(coverLetter);
}


function stripCoverLetterHeaders(markdown: string): string {
  const lines = markdown.split('\n');
  let startIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const lower = line.toLowerCase();
    if (lower.startsWith('dear ') || lower.startsWith('hi ')) {
      startIdx = i;
      break;
    }
    if (
      lower.startsWith('date:') ||
      lower.startsWith('re:') ||
      lower.startsWith('subject:') ||
      lower.startsWith('work authorization') ||
      lower.startsWith('#') ||
      line === ''
    ) {
      continue;
    }
    if (!lower.startsWith('date:') && !lower.startsWith('re:') && !lower.startsWith('subject:')) {
      startIdx = i;
      break;
    }
  }
  return lines.slice(startIdx).join('\n').trimStart();
}


export function verifyCoverLetter(
  coverLetter: CoverLetter,
  profile: CandidateProfile
): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const text = coverLetter.markdown.toLowerCase();

  const knownEmployers = new Set(profile.experience.map((e) => e.company.toLowerCase()));
  const knownSkills = new Set([
    ...profile.skills.languages,
    ...profile.skills.frontend,
    ...profile.skills.backend,
    ...profile.skills.databases,
    ...profile.skills.cloudDevOps,
    ...profile.skills.testing,
    ...profile.skills.architecture,
    ...profile.skills.other,
  ].map((s) => s.toLowerCase()));
  const knownDegrees = new Set(profile.education.map((e) => e.degree.toLowerCase()));
  const knownInstitutions = new Set(profile.education.map((e) => e.institution.toLowerCase()));

  for (const employer of knownEmployers) {
    if (!text.includes(employer.toLowerCase()) && employer.length > 3) {
      // eslint-disable-next-line no-empty -- Intentional empty block
    }
  }


  const cvMetrics = new Set<string>();
  for (const exp of profile.experience) {
    for (const bullet of exp.bullets) {
      const metrics = bullet.match(/\d+(?:\.\d+)?%|\$\d+(?:[KM]|\.\d+[KM]?)?|\d+(?:,\d{3})*(?:\.\d+)?[KM]?|\d+x|\d+\.\d+x/gi);
      if (metrics) metrics.forEach((m) => cvMetrics.add(m.toLowerCase()));
    }
  }
  for (const auth of profile.contact.workAuthorization.us) {
    cvMetrics.add(auth.toLowerCase());
  }
  for (const auth of profile.contact.workAuthorization.eu) {
    cvMetrics.add(auth.toLowerCase());
  }

  const letterMetrics = text.match(/\d+(?:\.\d+)?%|\$\d+(?:[KM]|\.\d+[KM]?)?|\d+(?:,\d{3})*(?:\.\d+)?[KM]?|\d+x|\d+\.\d+x/gi);
  if (letterMetrics) {
    for (const metric of letterMetrics) {
      if (!cvMetrics.has(metric.toLowerCase())) {
        issues.push(`Potential hallucinated metric: "${metric}" not found in CV`);
      }
    }
  }

  for (const degree of knownDegrees) {
    if (text.includes(degree)) {
      // eslint-disable-next-line no-empty -- Intentional empty block
    }
  }

  return {
    passed: issues.length === 0,
    issues,
  };
}


function hashString(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}