import { z } from 'zod';
import { type LLMClient, type LLMResponse } from '../core/llm.js';
import type { CandidateProfile, ExperienceEntry } from '../core/profile-parser';


export const TailoredExperienceEntrySchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  companyLocation: z.string().nullable().optional(),
  startDate: z.string().min(1),
  endDate: z.string().nullable().optional(),
  isCurrent: z.boolean(),
  bullets: z.array(z.string()),
  technologies: z.array(z.string()),
  relevanceScore: z.number().min(0).max(100),
});

export type TailoredExperienceEntry = z.infer<typeof TailoredExperienceEntrySchema>;


/**
 * Sanitize placeholder text that reasoning models sometimes emit instead of real content.
 * Detects patterns like {"summary": "string"}, {"markdown": "string"}, etc.
 */
function sanitizePlaceholderText(text: string): string {
  if (!text || typeof text !== 'string') return text;

  // Replace patterns like {"summary": "string"}, {"markdown": "string"}, etc.
  return text.replace(
    /\{\s*"[a-zA-Z_]+":\s*"[a-zA-Z_]+"\}/g,
    ''
  ).trim();
}

export const TailoredEducationEntrySchema = z.object({
  degree: z.string().min(1),
  institution: z.string().min(1),
  location: z.string().nullable().optional(),
  startDate: z.string().min(1),
  endDate: z.string().nullable().optional(),
  thesis: z.string().nullable().optional(),
  relevanceScore: z.number().min(0).max(100),
});

export type TailoredEducationEntry = z.infer<typeof TailoredEducationEntrySchema>;

export const TailoredProjectEntrySchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  technologies: z.array(z.string()),
  url: z.string().nullable().optional(),
  relevanceScore: z.number().min(0).max(100),
});

export type TailoredProjectEntry = z.infer<typeof TailoredProjectEntrySchema>;

export const TailoredSkillsSchema = z.object({
  languages: z.array(z.string()),
  frontend: z.array(z.string()),
  backend: z.array(z.string()),
  databases: z.array(z.string()),
  cloudDevOps: z.array(z.string()),
  testing: z.array(z.string()),
  architecture: z.array(z.string()),
  other: z.array(z.string()),
});

export type TailoredSkills = z.infer<typeof TailoredSkillsSchema>;

export const TailoredLanguageEntrySchema = z.object({
  language: z.string().min(1),
  proficiency: z.string().min(1),
  details: z.string().optional(),
});

export type TailoredLanguageEntry = z.infer<typeof TailoredLanguageEntrySchema>;

export const TailoredResumeSchema = z.object({
  contact: z.object({
    fullName: z.string().min(1),
    headline: z.string().optional(),
    location: z.string().min(1),
    phone: z.string().optional(),
    email: z.string().email(),
    linkedin: z.string().url().optional(),
    github: z.string().url().optional(),
    citizenship: z.array(z.string()).default([]),
    workAuthorization: z.object({
      us: z.array(z.string()).default([]),
      eu: z.array(z.string()).default([]),
    }).default({ us: [], eu: [] }),
  }),
  summary: z.string().min(1).max(1000),
  experience: z.array(TailoredExperienceEntrySchema).default([]),
  education: z.array(TailoredEducationEntrySchema).default([]),
  projects: z.array(TailoredProjectEntrySchema).default([]),
  skills: TailoredSkillsSchema,
  languages: z.array(TailoredLanguageEntrySchema).default([]),
  metadata: z.object({
    tailoredAt: z.string().datetime(),
    jobDescriptionHash: z.string(),
    modelUsed: z.string(),
    promptTokens: z.number(),
    completionTokens: z.number(),
    estimatedCostUsd: z.number(),
  }),
});

export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

export interface JobDescription {
  title: string;
  company: string;
  description: string;
  requirements?: string;
  location?: string;
  contractTypes?: string[];
  remotePolicy?: string;
}


function buildExperiencePrompt(profile: CandidateProfile, job: JobDescription): string {
  const expEntries = profile.experience.map((exp, idx) => ({
    index: idx,
    title: exp.title,
    company: exp.company,
    companyLocation: exp.companyLocation,
    startDate: exp.startDate,
    endDate: exp.endDate,
    isCurrent: exp.isCurrent,
    bullets: exp.bullets,
    technologies: exp.technologies,
  }));

  return `TASK: Select and tailor experience entries for a targeted resume.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}
- Location: ${job.location ?? 'Not specified'}
- Contract Types: ${job.contractTypes?.join(', ') ?? 'Not specified'}
- Remote Policy: ${job.remotePolicy ?? 'Not specified'}
- Description:
${job.description}
${job.requirements ? `\n- Requirements:\n${job.requirements}` : ''}

CANDIDATE EXPERIENCE (${expEntries.length} entries):
${JSON.stringify(expEntries, null, 2)}

INSTRUCTIONS:
1. Select the MOST RELEVANT 2-3 experience entries for this job (prioritize recent + relevant)
2. For each selected entry, pick the TOP 3-5 most relevant bullets (reorder by relevance)
3. You may lightly REWORD bullets to match job keywords, but DO NOT invent new facts, metrics, or technologies
4. Every bullet MUST trace back to an original bullet in the candidate's CV
5. Assign a relevanceScore (0-100) for each entry
6. Keep original dates, titles, companies EXACTLY as in CV

Return JSON matching the TailoredExperienceEntrySchema array.`;
}

function buildEducationPrompt(profile: CandidateProfile, job: JobDescription): string {
  const eduEntries = profile.education.map((edu, idx) => ({
    index: idx,
    degree: edu.degree,
    institution: edu.institution,
    location: edu.location,
    startDate: edu.startDate,
    endDate: edu.endDate,
    thesis: edu.thesis,
  }));

  return `TASK: Select and score education entries for a targeted resume.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}

CANDIDATE EDUCATION (${eduEntries.length} entries):
${JSON.stringify(eduEntries, null, 2)}

INSTRUCTIONS:
1. Select ALL relevant education entries (typically all, but score by relevance)
2. Assign a relevanceScore (0-100) for each entry
3. Keep all fields EXACTLY as in CV

Return JSON matching the TailoredEducationEntrySchema array.`;
}

function buildProjectsPrompt(profile: CandidateProfile, job: JobDescription): string {
  const projEntries = profile.projects.map((proj, idx) => ({
    index: idx,
    name: proj.name,
    description: proj.description,
    technologies: proj.technologies,
    url: proj.url,
  }));

  return `TASK: Select and score project entries for a targeted resume.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}

CANDIDATE PROJECTS (${projEntries.length} entries):
${JSON.stringify(projEntries, null, 2)}

INSTRUCTIONS:
1. Select the TOP 2-3 most relevant projects
2. Assign a relevanceScore (0-100) for each entry
3. Keep all fields EXACTLY as in CV

Return JSON matching the TailoredProjectEntrySchema array.`;
}

function buildSkillsPrompt(profile: CandidateProfile, job: JobDescription): string {
  return `TASK: Select and prioritize skills for a targeted resume.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}
- Description: ${job.description}
${job.requirements ? `\n- Requirements: ${job.requirements}` : ''}

CANDIDATE SKILLS:
${JSON.stringify(profile.skills, null, 2)}

INSTRUCTIONS:
1. For each category, select the TOP 8-12 most relevant skills for this job
2. Reorder skills within each category by relevance (most relevant first)
3. Do NOT add skills not present in the candidate's CV
4. Keep skill names EXACTLY as in CV (including proficiency markers like "(expert)")

Return JSON matching the TailoredSkillsSchema.`;
}

function buildSummaryPrompt(profile: CandidateProfile, job: JobDescription): string {
  return `TASK: Write a tailored professional summary (3-5 sentences) for a targeted resume.

JOB TARGET:
- Title: ${job.title}
- Company: ${job.company}
- Description: ${job.description}
${job.requirements ? `\n- Requirements: ${job.requirements}` : ''}

CANDIDATE PROFILE:
- Current Headline: ${profile.contact.headline ?? 'N/A'}
- Original Summary: ${profile.summary}
- Top Skills: ${[
    ...profile.skills.languages.slice(0, 3),
    ...profile.skills.frontend.slice(0, 3),
    ...profile.skills.backend.slice(0, 3),
    ...profile.skills.databases.slice(0, 2),
    ...profile.skills.cloudDevOps.slice(0, 3),
  ].join(', ')}
- Years Experience: ${profile.experience.length} roles, ${computeYearsExperience(profile.experience)}+ years

INSTRUCTIONS:
1. Write 3-5 sentences highlighting the most relevant experience for THIS specific job
2. Reference specific technologies/keywords from the job description that match the candidate's actual skills
3. Include years of experience and domain expertise (fintech, SaaS, etc.) from actual CV
4. Do NOT claim skills, domains, or achievements not in the CV
5. Keep it concise and impactful

Return JSON: { "summary": "string" }`;
}
export function computeYearsExperience(experience: ExperienceEntry[]): number {
  const intervals: Array<{ start: number; end: number }> = [];
  const now = new Date().getFullYear();

  for (const exp of experience) {
    const start = parseInt(exp.startDate.substring(0, 4), 10);
    const endStr = exp.endDate ?? (exp.isCurrent ? String(now) : exp.startDate);
    const end = parseInt(String(endStr).substring(0, 4), 10);
    if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
    intervals.push({ start, end });
  }

  if (intervals.length === 0) return 0;

  intervals.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [intervals[0]!];
  for (let i = 1; i < intervals.length; i++) {
    const last = merged[merged.length - 1]!;
    const cur = intervals[i]!;
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push(cur);
    }
  }

  let total = 0;
  for (const m of merged) {
    total += m.end - m.start;
  }
  return total;
}


export async function tailorResume(
  profile: CandidateProfile,
  job: JobDescription,
  llm: LLMClient,
  opts?: { maxTokens?: number; temperature?: number }
): Promise<TailoredResume> {
  const jobDescriptionHash = hashString(`${job.title}|${job.company}|${job.description}`);

  const maxTokens = opts?.maxTokens ?? 8192;

  const emptyLLMResponse = <T>(items: T[]): LLMResponse<{ items: T[] }> => ({
    data: { items },
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
    model: '',
    tier: 'smart',
  });

  const educationSkipped = profile.education.length === 0;
  const projectsSkipped = profile.projects.length === 0;

  const [experienceResult, educationResult, projectsResult, skillsResult, summaryResult] =
    await Promise.all([
      llm.call<{ items: TailoredExperienceEntry[] }>({
        schema: z.object({ items: z.array(TailoredExperienceEntrySchema) }),
        responseFormat: 'json_object',
        systemPrompt:
          'You are an expert resume writer. Select and tailor experience entries for a targeted resume. Never invent facts. Only reword and select from provided data. Return a JSON object with an "items" array of experience entries.',
        userPrompt: buildExperiencePrompt(profile, job),
        temperature: 0.2,
        maxTokens,
      }),
      educationSkipped
        ? Promise.resolve(emptyLLMResponse<TailoredEducationEntry>([]))
        : llm.call<{ items: TailoredEducationEntry[] }>({
            schema: z.object({ items: z.array(TailoredEducationEntrySchema) }),
            responseFormat: 'json_object',
            systemPrompt:
              'You are an expert resume writer. Select and score education entries for a targeted resume. Never invent facts. Return a JSON object with an "items" array of education entries.',
            userPrompt: buildEducationPrompt(profile, job),
            temperature: 0.1,
            maxTokens,
          }),
      projectsSkipped
        ? Promise.resolve(emptyLLMResponse<TailoredProjectEntry>([]))
        : llm.call<{ items: TailoredProjectEntry[] }>({
            schema: z.object({ items: z.array(TailoredProjectEntrySchema) }),
            responseFormat: 'json_object',
            systemPrompt:
              'You are an expert resume writer. Select and score project entries for a targeted resume. Never invent facts. Return a JSON object with an "items" array of project entries.',
            userPrompt: buildProjectsPrompt(profile, job),
            temperature: 0.1,
            maxTokens,
          }),
      llm.call<TailoredSkills>({
        schema: TailoredSkillsSchema,
        responseFormat: 'json_object',
        systemPrompt:
          'You are an expert resume writer. Select and prioritize skills for a targeted resume. Never add skills not in the CV. Return a JSON object.',
        userPrompt: buildSkillsPrompt(profile, job),
        temperature: 0.1,
        maxTokens,
      }),
      llm.call<string>({
        schema: z.string().min(1).max(1000),
        plainText: true,
        systemPrompt:
          'You are an expert resume writer. Write a tailored professional summary. Never invent facts or skills. Keep the summary under 500 characters total. Return plain text only, no JSON, no JSON object wrapper, no markdown code blocks. Write actual sentences describing the candidate\'s experience.',
        userPrompt: buildSummaryPrompt(profile, job),
        temperature: 0.3,
        maxTokens: 1500,
      }),
    ]);

  const totalPromptTokens =
    experienceResult.usage.promptTokens +
    educationResult.usage.promptTokens +
    projectsResult.usage.promptTokens +
    skillsResult.usage.promptTokens +
    summaryResult.usage.promptTokens;
  const totalCompletionTokens =
    experienceResult.usage.completionTokens +
    educationResult.usage.completionTokens +
    projectsResult.usage.completionTokens +
    skillsResult.usage.completionTokens +
    summaryResult.usage.completionTokens;
  const totalCostUsd =
    experienceResult.usage.estimatedCostUsd +
    educationResult.usage.estimatedCostUsd +
    projectsResult.usage.estimatedCostUsd +
    skillsResult.usage.estimatedCostUsd +
    summaryResult.usage.estimatedCostUsd;

  const tailoredResume: TailoredResume = {
    contact: {
      fullName: profile.contact.fullName,
      headline: profile.contact.headline,
      location: profile.contact.location,
      phone: profile.contact.phone,
      email: profile.contact.email,
      linkedin: profile.contact.linkedin,
      github: profile.contact.github,
      citizenship: profile.contact.citizenship,
      workAuthorization: profile.contact.workAuthorization,
    },
    summary: sanitizePlaceholderText(summaryResult.data).slice(0, 500),
    experience: experienceResult.data.items.map((e) => ({
      ...e,
      companyLocation: e.companyLocation ?? undefined,
      endDate: e.endDate ?? undefined,
      isCurrent: e.isCurrent ?? false,
      bullets: e.bullets ?? [],
      technologies: e.technologies ?? [],
      relevanceScore: e.relevanceScore ?? 50,
    })),
    education: educationResult.data.items.map((e) => ({
      ...e,
      location: e.location ?? undefined,
      endDate: e.endDate ?? undefined,
      thesis: e.thesis ?? undefined,
      relevanceScore: e.relevanceScore ?? 50,
    })),
    projects: projectsResult.data.items.map((p) => {
      const url = p.url ? String(p.url).trim() : undefined;
      const urlValid = url ? /^https?:\/\//i.test(url) : true;
      return {
        ...p,
        url: urlValid ? url : undefined,
        technologies: p.technologies ?? [],
        relevanceScore: p.relevanceScore ?? 50,
      };
    }),
    skills: {
      languages: skillsResult.data.languages ?? [],
      frontend: skillsResult.data.frontend ?? [],
      backend: skillsResult.data.backend ?? [],
      databases: skillsResult.data.databases ?? [],
      cloudDevOps: skillsResult.data.cloudDevOps ?? [],
      testing: skillsResult.data.testing ?? [],
      architecture: skillsResult.data.architecture ?? [],
      other: skillsResult.data.other ?? [],
    },
    languages: profile.languages.map((l) => ({
      language: l.language,
      proficiency: l.proficiency,
      details: l.details,
    })),
    metadata: {
      tailoredAt: new Date().toISOString(),
      jobDescriptionHash,
      modelUsed: experienceResult.model,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      estimatedCostUsd: totalCostUsd,
    },
  };

  const validated = TailoredResumeSchema.parse(tailoredResume);
  return validated;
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