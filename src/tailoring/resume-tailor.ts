import { z } from 'zod';
import { llmSmartCall } from '../core/llm.js';
import type { CandidateProfile, ExperienceEntry, EducationEntry, ProjectEntry, Skills } from '../core/profile-parser.js';

// ============================================================================
// Types & Schemas for Tailored Resume
// ============================================================================

export const TailoredExperienceEntrySchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  companyLocation: z.string().optional(),
  startDate: z.string().min(1),
  endDate: z.string().optional(),
  isCurrent: z.boolean(),
  bullets: z.array(z.string()),
  technologies: z.array(z.string()),
  relevanceScore: z.number().min(0).max(100),
});

export type TailoredExperienceEntry = z.infer<typeof TailoredExperienceEntrySchema>;

export const TailoredEducationEntrySchema = z.object({
  degree: z.string().min(1),
  institution: z.string().min(1),
  location: z.string().optional(),
  startDate: z.string().min(1),
  endDate: z.string().optional(),
  thesis: z.string().optional(),
  relevanceScore: z.number().min(0).max(100),
});

export type TailoredEducationEntry = z.infer<typeof TailoredEducationEntrySchema>;

export const TailoredProjectEntrySchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  technologies: z.array(z.string()),
  url: z.string().url().optional(),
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
  summary: z.string().min(1),
  experience: z.array(TailoredExperienceEntrySchema).default([]),
  education: z.array(TailoredEducationEntrySchema).default([]),
  projects: z.array(TailoredProjectEntrySchema).default([]),
  skills: TailoredSkillsSchema,
  languages: z.array(TailoredLanguageEntrySchema).default([]),
  // Metadata for audit trail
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

// ============================================================================
// Prompt Builders
// ============================================================================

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
- Years Experience: ${profile.experience.length} roles, ${profile.experience.reduce((acc, e) => {
    const start = parseInt(e.startDate.substring(0, 4));
    const end = e.endDate ? parseInt(e.endDate.substring(0, 4)) : new Date().getFullYear();
    return acc + (end - start);
  }, 0)}+ years

INSTRUCTIONS:
1. Write 3-5 sentences highlighting the most relevant experience for THIS specific job
2. Reference specific technologies/keywords from the job description that match the candidate's actual skills
3. Include years of experience and domain expertise (fintech, SaaS, etc.) from actual CV
4. Do NOT claim skills, domains, or achievements not in the CV
5. Keep it concise and impactful

Return JSON: { "summary": "string" }`;
}

// ============================================================================
// Main Tailoring Function
// ============================================================================

export async function tailorResume(
  profile: CandidateProfile,
  job: JobDescription
): Promise<TailoredResume> {
  const jobDescriptionHash = hashString(`${job.title}|${job.company}|${job.description}`);

  // Run all LLM calls in parallel
  const [experienceResult, educationResult, projectsResult, skillsResult, summaryResult] =
    await Promise.all([
      llmSmartCall({
        schema: z.array(TailoredExperienceEntrySchema),
        systemPrompt:
          'You are an expert resume writer. Select and tailor experience entries for a targeted resume. Never invent facts. Only reword and select from provided data.',
        userPrompt: buildExperiencePrompt(profile, job),
        temperature: 0.2,
        maxTokens: 3000,
      }),
      llmSmartCall({
        schema: z.array(TailoredEducationEntrySchema),
        systemPrompt:
          'You are an expert resume writer. Select and score education entries for a targeted resume. Never invent facts.',
        userPrompt: buildEducationPrompt(profile, job),
        temperature: 0.1,
        maxTokens: 1500,
      }),
      llmSmartCall({
        schema: z.array(TailoredProjectEntrySchema),
        systemPrompt:
          'You are an expert resume writer. Select and score project entries for a targeted resume. Never invent facts.',
        userPrompt: buildProjectsPrompt(profile, job),
        temperature: 0.1,
        maxTokens: 1500,
      }),
      llmSmartCall({
        schema: TailoredSkillsSchema,
        systemPrompt:
          'You are an expert resume writer. Select and prioritize skills for a targeted resume. Never add skills not in the CV.',
        userPrompt: buildSkillsPrompt(profile, job),
        temperature: 0.1,
        maxTokens: 2000,
      }),
      llmSmartCall({
        schema: z.object({ summary: z.string().min(50).max(500) }),
        systemPrompt:
          'You are an expert resume writer. Write a tailored professional summary. Never invent facts or skills.',
        userPrompt: buildSummaryPrompt(profile, job),
        temperature: 0.3,
        maxTokens: 500,
      }),
    ]);

  // Aggregate usage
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

  // Build final tailored resume with defaults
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
    summary: summaryResult.data.summary,
    experience: experienceResult.data.map((e) => ({
      ...e,
      isCurrent: e.isCurrent ?? false,
      bullets: e.bullets ?? [],
      technologies: e.technologies ?? [],
      relevanceScore: e.relevanceScore ?? 50,
    })),
    education: educationResult.data.map((e) => ({
      ...e,
      relevanceScore: e.relevanceScore ?? 50,
    })),
    projects: projectsResult.data.map((p) => ({
      ...p,
      technologies: p.technologies ?? [],
      relevanceScore: p.relevanceScore ?? 50,
    })),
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

  // Validate final output
  const validated = TailoredResumeSchema.parse(tailoredResume);
  return validated;
}

// ============================================================================
// Utility
// ============================================================================

function hashString(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}