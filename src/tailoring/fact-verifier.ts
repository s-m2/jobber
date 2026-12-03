import { z } from 'zod';
import { llmSmartCall } from '../core/llm.js';
import type { CandidateProfile, FactInventory, ExperienceEntry, EducationEntry } from '../core/profile-parser.js';
import type { TailoredResume, TailoredExperienceEntry } from './resume-tailor.js';

// ============================================================================
// Types & Schemas
// ============================================================================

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

// ============================================================================
// Deterministic Verification (Fast, No LLM)
// ============================================================================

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

  // Build a map of employer -> allowed date ranges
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
      // Already caught by employer check
      continue;
    }

    // Check if the tailored dates match any allowed range for this employer
    let matched = false;
    for (const allowed of allowedRanges) {
      const startMatch = normalizeDateForCompare(exp.startDate) === normalizeDateForCompare(allowed.startDate);
      const endMatch =
        (exp.endDate === undefined && allowed.endDate === undefined && allowed.isCurrent) ||
        (exp.endDate !== undefined &&
          allowed.endDate !== undefined &&
          normalizeDateForCompare(exp.endDate) === normalizeDateForCompare(allowed.endDate)) ||
        (exp.endDate === undefined && allowed.isCurrent);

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
  // Normalize to YYYY-MM or YYYY
  const cleaned = date.replace(/[–—]/g, '-').trim();
  if (/^\d{4}-\d{2}$/.test(cleaned)) return cleaned;
  if (/^\d{4}$/.test(cleaned)) return cleaned;
  // Try to parse month name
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

  // Build a set of known degrees (degree + institution + year)
  const knownDegrees = new Set(
    facts.degrees.map(
      (d) =>
        `${d.degree.toLowerCase().trim()}|${d.institution.toLowerCase().trim()}|${d.year}`
    )
  );

  for (const edu of tailored.education) {
    const key = `${edu.degree.toLowerCase().trim()}|${edu.institution.toLowerCase().trim()}|${edu.endDate ?? edu.startDate}`;
    if (!knownDegrees.has(key)) {
      // Try fuzzy match on degree + institution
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

  // Check all skill categories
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
        // Fuzzy check: does the core skill name match?
        const coreSkill = skill.split(' (')[0]!.toLowerCase().trim();
        const fuzzyMatch = facts.skills.some((s) =>
          s.toLowerCase().trim().startsWith(coreSkill)
        );
        if (!fuzzyMatch) {
          issues.push({
            type: 'skill_hallucination',
            severity: 'warning', // Warning not error - skill naming variations are common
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

  // Build map of company -> allowed titles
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

  // Build map of company -> all original bullets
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

      // Check if bullet has a substantial match with any original bullet
      // We look for at least 60% word overlap or key metric preservation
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
  // Extract key metrics/numbers from both
  const tailoredMetrics = extractMetrics(tailored);
  const originalMetrics = extractMetrics(original);

  // If both have metrics, they must match
  if (tailoredMetrics.length > 0 && originalMetrics.length > 0) {
    const metricsMatch = tailoredMetrics.some((m) =>
      originalMetrics.some((om) => om.includes(m) || m.includes(om))
    );
    if (!metricsMatch) return false;
  }

  // Word overlap check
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
  return overlapRatio >= 0.5; // 50% word overlap threshold
}

function extractMetrics(text: string): string[] {
  // Extract percentages, dollar amounts, numbers with units, etc.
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

  // Build map of company -> all technologies used
  const techMap = new Map<string, Set<string>>();
  for (const exp of profile.experience) {
    const key = exp.company.toLowerCase().trim();
    if (!techMap.has(key)) techMap.set(key, new Set());
    for (const tech of exp.technologies) {
      techMap.get(key)!.add(tech.toLowerCase().trim());
    }
  }

  // Also get global skills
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

// ============================================================================
// LLM-Assisted Verification (Catches subtle hallucinations)
// ============================================================================

async function llmVerifyBullets(
  tailored: TailoredResume,
  profile: CandidateProfile
): Promise<FactCheckResult['issues']> {
  // Prepare data for LLM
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
        bulletIndex: z.number(),
        issue: z.string(),
        severity: z.enum(['error', 'warning']),
      })
    ),
  });

  try {
    const result = await llmSmartCall({
      schema,
      systemPrompt:
        'You are a fact-checker. Compare tailored resume bullets against original CV bullets. Identify any hallucinated claims, exaggerated metrics, or invented technologies. Be strict but fair - rewording is OK, invention is not.',
      userPrompt: `Compare tailored bullets against original CV bullets:\n\n${JSON.stringify(comparisonData, null, 2)}\n\nReturn JSON with issues array.`,
      temperature: 0.1,
      maxTokens: 2000,
    });

    return result.data.issues.map((i) => ({
      type: 'bullet_hallucination' as const,
      severity: i.severity,
      field: `experience[${tailored.experience.findIndex((e) => e.company === i.company)}].bullets[${i.bulletIndex}]`,
      expected: 'Original CV bullet',
      found: tailored.experience.find((e) => e.company === i.company)?.bullets[i.bulletIndex] ?? '',
      message: i.issue,
    }));
  } catch (error) {
    // LLM verification is best-effort; don't fail the whole check
    console.warn('LLM bullet verification failed:', (error as Error).message);
    return [];
  }
}

// ============================================================================
// Main Verification Function
// ============================================================================

export async function verifyTailoredResume(
  context: VerificationContext,
  options?: { skipLLM?: boolean }
): Promise<FactCheckResult> {
  const { profile, tailoredResume } = context;
  const allIssues: FactCheckResult['issues'] = [];

  // Run deterministic checks
  allIssues.push(...verifyEmployers(tailoredResume, profile.factInventory));
  allIssues.push(...verifyDates(tailoredResume, profile.factInventory));
  allIssues.push(...verifyDegrees(tailoredResume, profile.factInventory));
  allIssues.push(...verifySkills(tailoredResume, profile.factInventory));
  allIssues.push(...verifyTitles(tailoredResume, profile));
  allIssues.push(...verifyCompanyLocations(tailoredResume, profile));
  allIssues.push(...verifyBullets(tailoredResume, profile));
  allIssues.push(...verifyTechnologies(tailoredResume, profile));

  // Run LLM-assisted check (optional)
  if (!options?.skipLLM) {
    const llmIssues = await llmVerifyBullets(tailoredResume, profile);
    allIssues.push(...llmIssues);
  }

  // Compute summary
  const errors = allIssues.filter((i) => i.severity === 'error').length;
  const warnings = allIssues.filter((i) => i.severity === 'warning').length;
  const passed = allIssues.length - errors - warnings;

  const result: FactCheckResult = {
    passed: errors === 0,
    issues: allIssues,
    summary: {
      totalChecks: allIssues.length + (errors + warnings + passed), // Approximate
      passed: passed,
      warnings,
      errors,
    },
  };

  return FactCheckResultSchema.parse(result);
}

// ============================================================================
// Convenience: Quick deterministic-only check
// ============================================================================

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