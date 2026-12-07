import { z } from 'zod';
import { type LLMClient } from '../core/llm.js';
import type { CandidateProfile, FactInventory, ExperienceEntry, EducationEntry } from '../core/profile-parser.js';
import type { TailoredResume, TailoredExperienceEntry } from './resume-tailor.js';


export const FactCheckResultSchema = z.object({
  passed: z.boolean(),
  issues: z.array(
    z.object({
      type: z.enum([
        'employer_mismatch',
        'date_mismatch',
        'degree_mismatch',
        'skill_hallucination',
        'title_mismatch',
        'company_location_mismatch',
        'bullet_hallucination',
        'technology_hallucination',
      ]),
      severity: z.enum(['error', 'warning']),
      field: z.string(),
      expected: z.string(),
      found: z.string(),
      message: z.string(),
    })
  ),
  summary: z.object({
    totalChecks: z.number(),
    passed: z.number(),
    warnings: z.number(),
    errors: z.number(),
  }),
});

export type FactCheckResult = z.infer<typeof FactCheckResultSchema>;

export interface VerificationContext {
  profile: CandidateProfile;
  tailoredResume: TailoredResume;
  jobDescription?: string;
}


function verifyEmployers(
  tailored: TailoredResume,
  facts: FactInventory
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];
  const knownEmployers = new Set(facts.employers.map((e) => e.toLowerCase().trim()));

  for (const exp of tailored.experience) {
    const normalized = exp.company.toLowerCase().trim();
    if (!knownEmployers.has(normalized)) {
      issues.push({
        type: 'employer_mismatch',
        severity: 'error',
        field: `experience[${tailored.experience.indexOf(exp)}].company`,
        expected: `One of: ${facts.employers.join(', ')}`,
        found: exp.company,
        message: `Employer "${exp.company}" not found in CV. Known employers: ${facts.employers.join(', ')}`,
      });
    }
  }

  return issues;
}

function verifyDates(
  tailored: TailoredResume,
  facts: FactInventory
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const dateMap = new Map<string, FactInventory['dateRanges'][0][]>();
  for (const dr of facts.dateRanges) {
    const key = dr.employer.toLowerCase().trim();
    if (!dateMap.has(key)) dateMap.set(key, []);
    dateMap.get(key)!.push(dr);
  }

  for (const exp of tailored.experience) {
    const key = exp.company.toLowerCase().trim();
    const allowedRanges = dateMap.get(key);

    if (!allowedRanges || allowedRanges.length === 0) {
      continue;
    }

    let matched = false;
    for (const allowed of allowedRanges) {
      const startMatch = normalizeDateForCompare(exp.startDate) === normalizeDateForCompare(allowed.startDate);
      const expEnd = exp.endDate ?? (exp.isCurrent ? 'Present' : undefined);
      const allowedEnd = allowed.endDate ?? (allowed.isCurrent ? 'Present' : undefined);
      const endMatch =
        (expEnd === undefined && allowedEnd === undefined && allowed.isCurrent) ||
        (expEnd !== undefined &&
          allowedEnd !== undefined &&
          normalizeDateForCompare(expEnd) === normalizeDateForCompare(allowedEnd));

      if (startMatch && endMatch) {
        matched = true;
        break;
      }
    }

    if (!matched) {
      const expectedRanges = allowedRanges
        .map(
          (dr) =>
            `${dr.startDate} – ${dr.endDate ?? (dr.isCurrent ? 'Present' : '?')}`
        )
        .join('; ');
      issues.push({
        type: 'date_mismatch',
        severity: 'error',
        field: `experience[${tailored.experience.indexOf(exp)}].dates`,
        expected: expectedRanges,
        found: `${exp.startDate} – ${exp.endDate ?? (exp.isCurrent ? 'Present' : '?')}`,
        message: `Date range for "${exp.company}" does not match CV. Allowed: ${expectedRanges}`,
      });
    }
  }

  return issues;
}

function normalizeDateForCompare(date: string): string {
  const cleaned = date.replace(/[–—]/g, '-').trim();
  if (cleaned.toLowerCase() === 'present') return 'present';
  if (/^\d{4}-\d{2}$/.test(cleaned)) return cleaned;
  if (/^\d{4}$/.test(cleaned)) return cleaned;
  const monthMap: Record<string, string> = {
    jan: '01', january: '01',
    feb: '02', february: '02',
    mar: '03', march: '03',
    apr: '04', april: '04',
    may: '05',
    jun: '06', june: '06',
    jul: '07', july: '07',
    aug: '08', august: '08',
    sep: '09', september: '09',
    oct: '10', october: '10',
    nov: '11', november: '11',
    dec: '12', december: '12',
  };
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    const month = monthMap[parts[0]!.toLowerCase()];
    const year = parts[1]!;
    if (month && /^\d{4}$/.test(year)) return `${year}-${month}`;
  }
  return cleaned;
}

function verifyDegrees(
  tailored: TailoredResume,
  facts: FactInventory
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const knownDegrees = new Set(
    facts.degrees.map(
      (d) =>
        `${d.degree.toLowerCase().trim()}|${d.institution.toLowerCase().trim()}|${d.year}`
    )
  );

  for (const edu of tailored.education) {
    const key = `${edu.degree.toLowerCase().trim()}|${edu.institution.toLowerCase().trim()}|${edu.endDate ?? edu.startDate}`;
    if (!knownDegrees.has(key)) {
      const fuzzyMatch = facts.degrees.some(
        (d) =>
          d.degree.toLowerCase().trim() === edu.degree.toLowerCase().trim() &&
          d.institution.toLowerCase().trim() === edu.institution.toLowerCase().trim()
      );
      if (!fuzzyMatch) {
        issues.push({
          type: 'degree_mismatch',
          severity: 'error',
          field: `education[${tailored.education.indexOf(edu)}]`,
          expected: facts.degrees
            .map((d) => `${d.degree} @ ${d.institution} (${d.year})`)
            .join('; '),
          found: `${edu.degree} @ ${edu.institution} (${edu.endDate ?? edu.startDate})`,
          message: `Degree "${edu.degree}" from "${edu.institution}" not found in CV`,
        });
      }
    }
  }

  return issues;
}

function verifySkills(
  tailored: TailoredResume,
  facts: FactInventory
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];
  const knownSkills = new Set(facts.skills.map((s) => s.toLowerCase().trim()));

  const skillCategories: (keyof typeof tailored.skills)[] = [
    'languages',
    'frontend',
    'backend',
    'databases',
    'cloudDevOps',
    'testing',
    'architecture',
    'other',
  ];

  for (const cat of skillCategories) {
    for (const skill of tailored.skills[cat]) {
      const normalized = skill.toLowerCase().trim();
      if (!knownSkills.has(normalized)) {
        const coreSkill = skill.split(' (')[0]!.toLowerCase().trim();
        const fuzzyMatch = facts.skills.some((s) =>
          s.toLowerCase().trim().startsWith(coreSkill)
        );
        if (!fuzzyMatch) {
          issues.push({
            type: 'skill_hallucination',
            severity: 'warning', 
            field: `skills.${cat}[${tailored.skills[cat].indexOf(skill)}]`,
            expected: `One of known skills: ${facts.skills.slice(0, 20).join(', ')}...`,
            found: skill,
            message: `Skill "${skill}" not found in CV skills inventory`,
          });
        }
      }
    }
  }

  return issues;
}

function verifyTitles(
  tailored: TailoredResume,
  profile: CandidateProfile
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const titleMap = new Map<string, Set<string>>();
  for (const exp of profile.experience) {
    const key = exp.company.toLowerCase().trim();
    if (!titleMap.has(key)) titleMap.set(key, new Set());
    titleMap.get(key)!.add(exp.title.toLowerCase().trim());
  }

  for (const exp of tailored.experience) {
    const key = exp.company.toLowerCase().trim();
    const allowedTitles = titleMap.get(key);
    if (allowedTitles && !allowedTitles.has(exp.title.toLowerCase().trim())) {
      issues.push({
        type: 'title_mismatch',
        severity: 'error',
        field: `experience[${tailored.experience.indexOf(exp)}].title`,
        expected: `One of: ${Array.from(allowedTitles).join(', ')}`,
        found: exp.title,
        message: `Title "${exp.title}" for "${exp.company}" not found in CV`,
      });
    }
  }

  return issues;
}

function verifyCompanyLocations(
  tailored: TailoredResume,
  profile: CandidateProfile
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const locationMap = new Map<string, Set<string>>();
  for (const exp of profile.experience) {
    const key = exp.company.toLowerCase().trim();
    if (!locationMap.has(key)) locationMap.set(key, new Set());
    if (exp.companyLocation) {
      locationMap.get(key)!.add(exp.companyLocation.toLowerCase().trim());
    }
  }

  for (const exp of tailored.experience) {
    const key = exp.company.toLowerCase().trim();
    const allowedLocations = locationMap.get(key);
    if (
      allowedLocations &&
      exp.companyLocation &&
      !allowedLocations.has(exp.companyLocation.toLowerCase().trim())
    ) {
      issues.push({
        type: 'company_location_mismatch',
        severity: 'warning',
        field: `experience[${tailored.experience.indexOf(exp)}].companyLocation`,
        expected: `One of: ${Array.from(allowedLocations).join(', ')}`,
        found: exp.companyLocation,
        message: `Location "${exp.companyLocation}" for "${exp.company}" not found in CV`,
      });
    }
  }

  return issues;
}

function verifyBullets(
  tailored: TailoredResume,
  profile: CandidateProfile
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const bulletMap = new Map<string, string[]>();
  for (const exp of profile.experience) {
    const key = exp.company.toLowerCase().trim();
    if (!bulletMap.has(key)) bulletMap.set(key, []);
    bulletMap.get(key)!.push(...exp.bullets.map((b) => b.toLowerCase().trim()));
  }

  for (const exp of tailored.experience) {
    const key = exp.company.toLowerCase().trim();
    const originalBullets = bulletMap.get(key) ?? [];

    for (const bullet of exp.bullets) {
      const normalized = bullet.toLowerCase().trim();

      let matched = false;
      for (const orig of originalBullets) {
        if (bulletsSubstantiallyMatch(normalized, orig)) {
          matched = true;
          break;
        }
      }

      if (!matched && originalBullets.length > 0) {
        issues.push({
          type: 'bullet_hallucination',
          severity: 'error',
          field: `experience[${tailored.experience.indexOf(exp)}].bullets[${exp.bullets.indexOf(bullet)}]`,
          expected: `Derived from: ${originalBullets.slice(0, 3).join('; ')}`,
          found: bullet,
          message: `Bullet for "${exp.company}" does not trace back to any original CV bullet`,
        });
      }
    }
  }

  return issues;
}

function bulletsSubstantiallyMatch(tailored: string, original: string): boolean {
  const tailoredMetrics = extractMetrics(tailored);
  const originalMetrics = extractMetrics(original);

  if (tailoredMetrics.length > 0 && originalMetrics.length > 0) {
    const metricsMatch = tailoredMetrics.some((m) =>
      originalMetrics.some((om) => om.includes(m) || m.includes(om))
    );
    if (!metricsMatch) return false;
  }

  const tailoredWords = new Set(
    tailored
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .map((w) => w.replace(/[.,;:()]/g, ''))
  );
  const originalWords = new Set(
    original
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .map((w) => w.replace(/[.,;:()]/g, ''))
  );

  let overlap = 0;
  for (const w of tailoredWords) {
    if (originalWords.has(w)) overlap++;
  }

  const overlapRatio = tailoredWords.size > 0 ? overlap / tailoredWords.size : 0;
  return overlapRatio >= 0.5; 
}

function extractMetrics(text: string): string[] {
  const metricRegex =
    /(\d+(?:\.\d+)?%|\$\d+(?:[KM]|\.\d+[KM]?)?|\d+(?:,\d{3})*(?:\.\d+)?[KM]?|\d+x|\d+\.\d+x)/gi;
  const matches = text.match(metricRegex);
  return matches ?? [];
}

function verifyTechnologies(
  tailored: TailoredResume,
  profile: CandidateProfile
): FactCheckResult['issues'] {
  const issues: FactCheckResult['issues'] = [];

  const techMap = new Map<string, Set<string>>();
  for (const exp of profile.experience) {
    const key = exp.company.toLowerCase().trim();
    if (!techMap.has(key)) techMap.set(key, new Set());
    for (const tech of exp.technologies) {
      techMap.get(key)!.add(tech.toLowerCase().trim());
    }
  }

  const allSkills = new Set<string>();
  for (const cat of Object.values(profile.skills)) {
    for (const skill of cat) {
      allSkills.add(skill.toLowerCase().trim());
    }
  }

  for (const exp of tailored.experience) {
    const key = exp.company.toLowerCase().trim();
    const allowedTechs = techMap.get(key) ?? new Set();

    for (const tech of exp.technologies) {
      const normalized = tech.toLowerCase().trim();
      if (!allowedTechs.has(normalized) && !allSkills.has(normalized)) {
        issues.push({
          type: 'technology_hallucination',
          severity: 'warning',
          field: `experience[${tailored.experience.indexOf(exp)}].technologies[${exp.technologies.indexOf(tech)}]`,
          expected: `Known at ${exp.company}: ${Array.from(allowedTechs).join(', ')}`,
          found: tech,
          message: `Technology "${tech}" for "${exp.company}" not found in CV for that role or globally`,
        });
      }
    }
  }

  return issues;
}


async function llmVerifyBullets(
  tailored: TailoredResume,
  profile: CandidateProfile,
  llm: LLMClient
): Promise<FactCheckResult['issues']> {
  const comparisonData = tailored.experience.map((exp) => {
    const original = profile.experience.find(
      (e) => e.company.toLowerCase().trim() === exp.company.toLowerCase().trim()
    );
    return {
      company: exp.company,
      tailoredBullets: exp.bullets,
      originalBullets: original?.bullets ?? [],
    };
  });

  const schema = z.object({
    issues: z.array(
      z.object({
        company: z.string(),
        bulletIndex: z.number().optional(),
        issue: z.string().optional(),
        severity: z.string().optional(),
      })
    ),
  });

  try {
    const result = await llm.call({
      schema,
      responseFormat: 'json_object',
      systemPrompt:
        'You are a fact-checker. Compare tailored resume bullets against original CV bullets. Identify any hallucinated claims, exaggerated metrics, or invented technologies. Be strict but fair - rewording is OK, invention is not. Return a JSON object with an "issues" array. Each issue has: company (string), bulletIndex (number, optional), issue (string, optional), severity (string, optional - "error" or "warning").',
      userPrompt: `Compare tailored bullets against original CV bullets:\n\n${JSON.stringify(comparisonData, null, 2)}\n\nReturn JSON with issues array.`,
      temperature: 0.1,
      maxTokens: 2000,
    });

    return result.data.issues.map((i) => {
      const idx = i.bulletIndex ?? 0;
      const exp = tailored.experience.find((e) => e.company === i.company);
      const severity: 'error' | 'warning' = i.severity === 'warning' ? 'warning' : 'error';
      return {
        type: 'bullet_hallucination' as const,
        severity,
        field: `experience[${tailored.experience.findIndex((e) => e.company === i.company)}].bullets[${idx}]`,
        expected: 'Original CV bullet',
        found: exp?.bullets[idx] ?? '',
        message: i.issue ?? 'Hallucinated bullet',
      };
    });
  } catch (error) {
    console.warn('LLM bullet verification failed:', (error as Error).message);
    return [];
  }
}


export async function verifyTailoredResume(
  context: VerificationContext,
  options?: { skipLLM?: boolean },
  llm?: LLMClient
): Promise<FactCheckResult> {
  const { profile, tailoredResume } = context;
  const allIssues: FactCheckResult['issues'] = [];

  allIssues.push(...verifyEmployers(tailoredResume, profile.factInventory));
  allIssues.push(...verifyDates(tailoredResume, profile.factInventory));
  allIssues.push(...verifyDegrees(tailoredResume, profile.factInventory));
  allIssues.push(...verifySkills(tailoredResume, profile.factInventory));
  allIssues.push(...verifyTitles(tailoredResume, profile));
  allIssues.push(...verifyCompanyLocations(tailoredResume, profile));
  allIssues.push(...verifyBullets(tailoredResume, profile));
  allIssues.push(...verifyTechnologies(tailoredResume, profile));

  if (!options?.skipLLM && llm) {
    const llmIssues = await llmVerifyBullets(tailoredResume, profile, llm);
    allIssues.push(...llmIssues);
  }

  const errors = allIssues.filter((i) => i.severity === 'error').length;
  const warnings = allIssues.filter((i) => i.severity === 'warning').length;
  const passed = allIssues.length - errors - warnings;

  const result: FactCheckResult = {
    passed: errors === 0,
    issues: allIssues,
    summary: {
      totalChecks: allIssues.length,
      passed: passed,
      warnings,
      errors,
    },
  };

  return FactCheckResultSchema.parse(result);
}


export function quickVerifyTailoredResume(
  tailored: TailoredResume,
  profile: CandidateProfile
): FactCheckResult {
  const allIssues: FactCheckResult['issues'] = [];

  allIssues.push(...verifyEmployers(tailored, profile.factInventory));
  allIssues.push(...verifyDates(tailored, profile.factInventory));
  allIssues.push(...verifyDegrees(tailored, profile.factInventory));
  allIssues.push(...verifySkills(tailored, profile.factInventory));
  allIssues.push(...verifyTitles(tailored, profile));
  allIssues.push(...verifyCompanyLocations(tailored, profile));
  allIssues.push(...verifyBullets(tailored, profile));
  allIssues.push(...verifyTechnologies(tailored, profile));

  const errors = allIssues.filter((i) => i.severity === 'error').length;
  const warnings = allIssues.filter((i) => i.severity === 'warning').length;
  const passed = allIssues.length - errors - warnings;

  return FactCheckResultSchema.parse({
    passed: errors === 0,
    issues: allIssues,
    summary: {
      totalChecks: allIssues.length,
      passed,
      warnings,
      errors,
    },
  });
}