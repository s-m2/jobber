import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import type { TailoredResume } from './resume-tailor.js';

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ROOT = resolve(__dirname, '..');
const TEMPLATE_PATH = resolve(PROJECT_ROOT, 'templates/resume.typ');
const ARTIFACTS_DIR = resolve(PROJECT_ROOT, 'data/artifacts');

// ============================================================================
// Types
// ============================================================================

export interface RenderResult {
  typPath: string;
  pdfPath: string;
  success: boolean;
  error?: string;
  compileOutput?: string;
}

export interface RenderOptions {
  jobId: string;
  tailoredResume: TailoredResume;
  outputDir?: string;
  dryRun?: boolean; // If true, only write .typ, don't compile
}

// ============================================================================
// Data Transformation for Typst Template
// ============================================================================

function formatDateForTypst(dateStr: string, isCurrent: boolean): string {
  if (!dateStr) return '';
  if (isCurrent) return `${formatMonthYear(dateStr)} – Present`;

  const parts = dateStr.split('-');
  if (parts.length === 2) {
    return `${formatMonthYear(dateStr)} – ${formatMonthYear(dateStr)}`;
  }
  if (parts.length === 1 && /^\d{4}$/.test(parts[0]!)) {
    return parts[0]!;
  }
  return dateStr;
}

function formatMonthYear(dateStr: string): string {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];
  const parts = dateStr.split('-');
  if (parts.length === 2) {
    const year = parts[0]!;
    const month = parseInt(parts[1]!, 10);
    if (month >= 1 && month <= 12) {
      return `${months[month - 1]} ${year}`;
    }
  }
  if (parts.length === 1 && /^\d{4}$/.test(parts[0]!)) {
    return parts[0]!;
  }
  return dateStr;
}

function escapeTypstString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function transformForTypst(resume: TailoredResume) {
  return {
    contact: {
      fullName: resume.contact.fullName,
      headline: resume.contact.headline ?? null,
      location: resume.contact.location,
      phone: resume.contact.phone ?? null,
      email: resume.contact.email,
      linkedin: resume.contact.linkedin ?? null,
      github: resume.contact.github ?? null,
      citizenship: resume.contact.citizenship,
      workAuthorization: {
        us: resume.contact.workAuthorization.us,
        eu: resume.contact.workAuthorization.eu,
      },
    },
    summary: resume.summary,
    experience: resume.experience.map((exp) => ({
      title: exp.title,
      company: exp.company,
      companyLocation: exp.companyLocation ?? null,
      startDate: exp.startDate,
      endDate: exp.endDate ?? null,
      isCurrent: exp.isCurrent,
      bullets: exp.bullets,
      technologies: exp.technologies,
    })),
    education: resume.education.map((edu) => ({
      degree: edu.degree,
      institution: edu.institution,
      location: edu.location ?? null,
      startDate: edu.startDate,
      endDate: edu.endDate ?? null,
      thesis: edu.thesis ?? null,
    })),
    skills: {
      languages: resume.skills.languages,
      frontend: resume.skills.frontend,
      backend: resume.skills.backend,
      databases: resume.skills.databases,
      cloudDevOps: resume.skills.cloudDevOps,
      testing: resume.skills.testing,
      architecture: resume.skills.architecture,
      other: resume.skills.other,
    },
    projects: resume.projects.map((proj) => ({
      name: proj.name,
      description: proj.description ?? null,
      technologies: proj.technologies,
      url: proj.url ?? null,
    })),
    languages: resume.languages.map((lang) => ({
      language: lang.language,
      proficiency: lang.proficiency,
      details: lang.details ?? null,
    })),
  };
}

// ============================================================================
// Template Rendering
// ============================================================================

function toTypstValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'none';
  }
  if (typeof value === 'string') {
    return `"${escapeTypstString(value)}"`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '()';
    if (value.length === 1) return `(${toTypstValue(value[0])},)`;
    return `(${value.map(toTypstValue).join(', ')})`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '(:)';
    return `(${entries.map(([k, v]) => `${k}: ${toTypstValue(v)}`).join(', ')})`;
  }
  return 'none';
}

function renderTypstTemplate(data: ReturnType<typeof transformForTypst>): string {
  const templateContent = readFileSync(TEMPLATE_PATH, 'utf-8');
  const typstData = toTypstValue(data);
  const dataInjection = `#let resume-data = ${typstData}`;

  const markerRegex = /\/\/ __RESUME_DATA_START__[\s\S]*?\/\/ __RESUME_DATA_END__/;
  if (markerRegex.test(templateContent)) {
    return templateContent.replace(markerRegex, dataInjection);
  }

  return `${dataInjection}\n\n${templateContent}`;
}

// ============================================================================
// Typst Compilation
// ============================================================================

function checkTypstAvailable(): { available: boolean; version?: string; error?: string } {
  try {
    const result = spawnSync('typst', ['--version'], { encoding: 'utf-8', timeout: 5000 });
    if (result.status === 0 && result.stdout) {
      return { available: true, version: result.stdout.trim() };
    }
    return { available: false, error: result.stderr?.toString() ?? 'typst not found' };
  } catch (error) {
    return { available: false, error: (error as Error).message };
  }
}

function compileTypst(typPath: string, pdfPath: string): { success: boolean; output: string; error?: string } {
  try {
    const result = spawnSync('typst', ['compile', typPath, pdfPath], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: dirname(typPath),
    });

    const output = result.stdout?.toString() ?? '';
    const error = result.stderr?.toString() ?? '';

    if (result.status === 0) {
      return { success: true, output };
    }
    return { success: false, output, error: error || `typst exited with code ${result.status}` };
  } catch (error) {
    return { success: false, output: '', error: (error as Error).message };
  }
}

// ============================================================================
// Public API
// ============================================================================

export async function renderResume(options: RenderOptions): Promise<RenderResult> {
  const { jobId, tailoredResume, outputDir = ARTIFACTS_DIR, dryRun = false } = options;

  // Ensure output directory exists
  const jobArtifactDir = resolve(outputDir, jobId);
  if (!existsSync(jobArtifactDir)) {
    mkdirSync(jobArtifactDir, { recursive: true });
  }

  const typPath = resolve(jobArtifactDir, 'resume.typ');
  const pdfPath = resolve(jobArtifactDir, 'resume.pdf');

  try {
    // Transform data for template
    const templateData = transformForTypst(tailoredResume);

    // Render template
    const typContent = renderTypstTemplate(templateData);

    // Write .typ file
    writeFileSync(typPath, typContent, 'utf-8');

    if (dryRun) {
      return {
        typPath,
        pdfPath,
        success: true,
        error: undefined,
        compileOutput: 'Dry run - .typ file written, PDF compilation skipped',
      };
    }

    // Check typst availability
    const typstCheck = checkTypstAvailable();
    if (!typstCheck.available) {
      const errorMsg = `typst binary not found or not working. ${typstCheck.error ?? ''}. Install typst: https://typst.app/docs/install/`;
      return {
        typPath,
        pdfPath,
        success: false,
        error: errorMsg,
        compileOutput: typstCheck.error,
      };
    }

    // Compile to PDF
    const compileResult = compileTypst(typPath, pdfPath);

    if (!compileResult.success) {
      return {
        typPath,
        pdfPath,
        success: false,
        error: `typst compilation failed: ${compileResult.error}`,
        compileOutput: compileResult.output,
      };
    }

    // Verify PDF was created
    if (!existsSync(pdfPath)) {
      return {
        typPath,
        pdfPath,
        success: false,
        error: 'PDF file was not created after successful compilation',
        compileOutput: compileResult.output,
      };
    }

    return {
      typPath,
      pdfPath,
      success: true,
      compileOutput: compileResult.output,
    };
  } catch (error) {
    return {
      typPath,
      pdfPath,
      success: false,
      error: `Render failed: ${(error as Error).message}`,
    };
  }
}

// ============================================================================
// Convenience: Render from JSON file
// ============================================================================

export async function renderResumeFromJson(
  jsonPath: string,
  jobId: string,
  outputDir?: string,
  dryRun?: boolean
): Promise<RenderResult> {
  const jsonContent = readFileSync(jsonPath, 'utf-8');
  const tailoredResume = JSON.parse(jsonContent) as TailoredResume;
  return renderResume({ jobId, tailoredResume, outputDir, dryRun });
}