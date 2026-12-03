import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');

// ============================================================================
// Zod Schemas for CandidateProfile
// ============================================================================

export const ContactInfoSchema = z.object({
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
});

export type ContactInfo = z.infer<typeof ContactInfoSchema>;

export const ExperienceEntrySchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  companyLocation: z.string().optional(),
  startDate: z.string().min(1),
  endDate: z.string().optional(),
  isCurrent: z.boolean().default(false),
  bullets: z.array(z.string()).default([]),
  technologies: z.array(z.string()).default([]),
});

export type ExperienceEntry = z.infer<typeof ExperienceEntrySchema>;

export const EducationEntrySchema = z.object({
  degree: z.string().min(1),
  institution: z.string().min(1),
  location: z.string().optional(),
  startDate: z.string().min(1),
  endDate: z.string().optional(),
  thesis: z.string().optional(),
});

export type EducationEntry = z.infer<typeof EducationEntrySchema>;

export const ProjectEntrySchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  technologies: z.array(z.string()).default([]),
  url: z.string().url().optional(),
});

export type ProjectEntry = z.infer<typeof ProjectEntrySchema>;

export const LanguageEntrySchema = z.object({
  language: z.string().min(1),
  proficiency: z.string().min(1),
  details: z.string().optional(),
});

export type LanguageEntry = z.infer<typeof LanguageEntrySchema>;

export const SkillsSchema = z.object({
  languages: z.array(z.string()).default([]),
  frontend: z.array(z.string()).default([]),
  backend: z.array(z.string()).default([]),
  databases: z.array(z.string()).default([]),
  cloudDevOps: z.array(z.string()).default([]),
  testing: z.array(z.string()).default([]),
  architecture: z.array(z.string()).default([]),
  other: z.array(z.string()).default([]),
});

export type Skills = z.infer<typeof SkillsSchema>;

export const FactInventorySchema = z.object({
  employers: z.array(z.string()).default([]),
  dateRanges: z.array(z.object({
    employer: z.string(),
    startDate: z.string(),
    endDate: z.string().optional(),
    isCurrent: z.boolean(),
  })).default([]),
  degrees: z.array(z.object({
    degree: z.string(),
    institution: z.string(),
    year: z.string(),
  })).default([]),
  skills: z.array(z.string()).default([]),
});

export type FactInventory = z.infer<typeof FactInventorySchema>;

export const CandidateProfileSchema = z.object({
  contact: ContactInfoSchema,
  summary: z.string().min(1),
  experience: z.array(ExperienceEntrySchema).default([]),
  education: z.array(EducationEntrySchema).default([]),
  projects: z.array(ProjectEntrySchema).default([]),
  skills: SkillsSchema,
  languages: z.array(LanguageEntrySchema).default([]),
  factInventory: FactInventorySchema,
  rawMarkdown: z.string(),
});

export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;

// ============================================================================
// Parsing Utilities
// ============================================================================

function normalizeDate(dateStr: string): string {
  // Remove markdown bold markers and normalize dashes
  const cleaned = dateStr.trim().replace(/\*/g, '').replace(/[–—]/g, '-');
  
  if (cleaned.toLowerCase() === 'present') {
    return 'Present';
  }
  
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
    const month = parts[0]!;
    const year = parts[1]!;
    const monthNum = monthMap[month.toLowerCase()];
    if (monthNum && /^\d{4}$/.test(year)) {
      return `${year}-${monthNum}`;
    }
  }
  
  if (parts.length === 1) {
    const first = parts[0]!;
    if (/^\d{4}$/.test(first)) {
      return first;
    }
  }
  
  return cleaned;
}

function parseDateRange(dateRange: string): { startDate: string; endDate: string | undefined; isCurrent: boolean } {
  const parts = dateRange.split(/\s*[–—-]\s*/);
  const startDate = normalizeDate(parts[0] ?? '');
  
  if (parts.length < 2 || !parts[1]) {
    return { startDate, endDate: undefined, isCurrent: false };
  }
  
  const endPart = parts[1].trim().toLowerCase();
  if (endPart === 'present') {
    return { startDate, endDate: undefined, isCurrent: true };
  }
  
  const endDate = normalizeDate(parts[1]);
  // If normalizeDate returns "Present", treat as current
  if (endDate === 'Present') {
    return { startDate, endDate: undefined, isCurrent: true };
  }
  return { startDate, endDate, isCurrent: false };
}

function splitSection(content: string, header: string): string | null {
  const regex = new RegExp(`^##\\s+${header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'im');
  const match = content.match(regex);
  if (!match || match.index === undefined) return null;
  
  const startIdx = match.index + match[0].length;
  const nextSection = content.substring(startIdx).match(/^##\s+/m);
  const endIdx = nextSection && nextSection.index !== undefined ? startIdx + nextSection.index : content.length;
  
  return content.substring(startIdx, endIdx).trim();
}

function parseContactInfo(headerContent: string): ContactInfo {
  const lines = headerContent.split('\n').map(l => l.trim()).filter(Boolean);
  
  const fullName = lines[0]?.replace(/^#\s*/, '').trim() ?? '';
  
  let headline = '';
  let location = '';
  let phone = '';
  let email = '';
  
  if (lines.length > 1) {
    const line1 = lines[1]!;
    const parts = line1.split('|').map(p => p.trim().replace(/^\*\*/, '').replace(/\*\*$/, ''));
    if (parts.length >= 4) {
      headline = parts[0]!;
      location = parts[1]!;
      phone = parts[2]!;
      email = parts[3]!;
    }
  }
  
  let linkedin = '';
  let github = '';
  if (lines.length > 2) {
    const line2 = lines[2]!;
    // Match LinkedIn URL before the | or end of string, excluding markdown **
    const linkedinMatch = line2.match(/LinkedIn:\s*\*?\*?([^|*]+)/i);
    const githubMatch = line2.match(/GitHub:\s*\*?\*?([^|*]+)/i);
    if (linkedinMatch && linkedinMatch[1]) {
      const url = linkedinMatch[1].trim().replace(/\*/g, '');
      linkedin = url.startsWith('http') ? url : `https://${url}`;
    }
    if (githubMatch && githubMatch[1]) {
      const url = githubMatch[1].trim().replace(/\*/g, '');
      github = url.startsWith('http') ? url : `https://${url}`;
    }
  }
  
  let citizenship: string[] = [];
  let workAuth = { us: [] as string[], eu: [] as string[] };
  if (lines.length > 3) {
    const line3 = lines[3]!;
    // Match citizenship before the | or end, excluding markdown **
    const citizenshipMatch = line3.match(/Citizenship:\s*\*?\*?([^|*]+)/i);
    const workAuthMatch = line3.match(/Work Auth:\s*\*?\*?(.+)$/i);
    if (citizenshipMatch && citizenshipMatch[1]) {
      citizenship = citizenshipMatch[1].split('&').map(c => c.trim().replace(/\*/g, ''));
    }
    if (workAuthMatch && workAuthMatch[1]) {
      const authText = workAuthMatch[1].replace(/\*/g, '');
      const usMatch = authText.match(/US\s*\(([^)]+)\)/i);
      const euMatch = authText.match(/EU\s*\(([^)]+)\)/i);
      if (usMatch && usMatch[1]) workAuth.us = usMatch[1].split(/[\/,]/).map(s => s.trim().toUpperCase()).filter(Boolean);
      if (euMatch && euMatch[1]) workAuth.eu = euMatch[1].split(/[\/,]/).map(s => s.trim().toUpperCase()).filter(Boolean);
    }
  }
  
  return {
    fullName,
    headline,
    location,
    phone,
    email,
    linkedin: linkedin || undefined,
    github: github || undefined,
    citizenship,
    workAuthorization: workAuth,
  };
}

function parseSummary(content: string): string {
  const summarySection = splitSection(content, 'Summary');
  if (!summarySection) return '';
  return summarySection.split('\n').map(l => l.trim()).filter(Boolean).join(' ');
}

function parseExperience(content: string): ExperienceEntry[] {
  const expSection = splitSection(content, 'Experience');
  if (!expSection) return [];
  
  const entries: ExperienceEntry[] = [];
  const roleBlocks = expSection.split(/^###\s+/m).filter(Boolean);
  
  for (const block of roleBlocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    
    const titleCompanyLine = lines[0]!;
    const titleCompanyParts = titleCompanyLine.split('|').map(p => p.trim());
    const title = titleCompanyParts[0]!;
    const companyRaw = titleCompanyParts[1] ?? '';
    
    const companyMatch = companyRaw.match(/^([^(]+)(?:\s*\(([^)]+)\))?$/);
    const company = companyMatch && companyMatch[1] ? companyMatch[1].trim() : companyRaw;
    const companyLocation = companyMatch && companyMatch[2] ? companyMatch[2].trim() : undefined;
    
    const line1 = lines[1]!;
    const dateTechLine = line1.replace(/^\*\*/, '').replace(/\*\*$/, '');
    const dateTechParts = dateTechLine.split('|').map(p => p.trim());
    const dateRange = dateTechParts[0] ?? '';
    const technologies = dateTechParts[1] ? dateTechParts[1].split(',').map(t => t.trim()) : [];
    
    const { startDate, endDate, isCurrent } = parseDateRange(dateRange);
    
    const bullets: string[] = [];
    for (let i = 2; i < lines.length; i++) {
      const line = lines[i]!;
      // Skip separator lines and non-bullet lines
      if (line === '---') continue;
      if (line.startsWith('-') || line.startsWith('•') || line.startsWith('*')) {
        bullets.push(line.replace(/^[-•*]\s*/, ''));
      }
    }
    
    entries.push({
      title,
      company,
      companyLocation,
      startDate,
      endDate,
      isCurrent,
      bullets,
      technologies,
    });
  }
  
  return entries;
}

function parseEducation(content: string): EducationEntry[] {
  const eduSection = splitSection(content, 'Education');
  if (!eduSection) return [];
  
  const entries: EducationEntry[] = [];
  const lines = eduSection.split('\n').map(l => l.trim()).filter(Boolean);
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // Look for degree line: **Degree Name** | Institution, Location
    const degreeMatch = line.match(/^\*\*([^*]+)\*\*\s*\|\s*(.+)$/);
    if (!degreeMatch || !degreeMatch[1] || !degreeMatch[2]) continue;
    
    const degree = degreeMatch[1]!.trim();
    const institutionLine = degreeMatch[2]!.trim();
    
    // Next line should be date range: **2014 – 2016** | Thesis: ...
    let startDate = '';
    let endDate = '';
    let thesis = '';
    let institution = '';
    let location = '';
    
    // Parse institution and location from the first line
    const instParts = institutionLine.split(',').map(p => p.trim());
    institution = instParts[0]!;
    if (instParts.length > 1) {
      location = instParts.slice(1).join(', ');
    }
    
    // Check next line for date/thesis
    if (i + 1 < lines.length) {
      const nextLine = lines[i + 1]!;
      // Match date range: **2014 – 2016** | Thesis: ...
      // Or year only: **2018**
      const dateRangeMatch = nextLine.match(/^\*\*(\d{4})\s*[–—-]\s*(\d{4}|Present)\*\*(?:\s*\|\s*(.+))?$/);
      const yearOnlyMatch = nextLine.match(/^\*\*(\d{4})\*\*$/);
      
      if (dateRangeMatch) {
        startDate = dateRangeMatch[1]!;
        endDate = dateRangeMatch[2]!.toLowerCase() === 'present' ? '' : dateRangeMatch[2]!;
        const thesisPart = dateRangeMatch[3] ?? '';
        const thesisMatch = thesisPart.match(/Thesis:\s*"?([^"]+)"?/i);
        if (thesisMatch && thesisMatch[1]) {
          thesis = thesisMatch[1];
        }
        i++; // Skip the date line
      } else if (yearOnlyMatch) {
        startDate = yearOnlyMatch[1]!;
        endDate = yearOnlyMatch[1]!;
        i++; // Skip the date line
      }
    }
    
    if (degree && institution) {
      entries.push({
        degree,
        institution,
        location: location || undefined,
        startDate,
        endDate: endDate || undefined,
        thesis: thesis || undefined,
      });
    }
  }
  
  return entries;
}

function splitSkillsLine(line: string): string[] {
  // Split on commas but respect parentheses
  const items: string[] = [];
  let current = '';
  let parenDepth = 0;
  
  for (const char of line) {
    if (char === '(') {
      parenDepth++;
      current += char;
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += char;
    } else if (char === ',' && parenDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) items.push(trimmed);
      current = '';
    } else {
      current += char;
    }
  }
  
  const trimmed = current.trim();
  if (trimmed) items.push(trimmed);
  
  return items;
}

function parseSkills(content: string): Skills {
  const skillsSection = splitSection(content, 'Skills');
  if (!skillsSection) {
    return {
      languages: [],
      frontend: [],
      backend: [],
      databases: [],
      cloudDevOps: [],
      testing: [],
      architecture: [],
      other: [],
    };
  }
  
  const skills: Skills = {
    languages: [],
    frontend: [],
    backend: [],
    databases: [],
    cloudDevOps: [],
    testing: [],
    architecture: [],
    other: [],
  };
  
  const categoryMap: Record<string, keyof Skills> = {
    'Languages': 'languages',
    'Frontend': 'frontend',
    'Backend': 'backend',
    'Databases': 'databases',
    'Cloud': 'cloudDevOps',
    'Cloud & DevOps': 'cloudDevOps',
    'Testing': 'testing',
    'Architecture': 'architecture',
    'Other': 'other',
  };
  
  const lines = skillsSection.split('\n').map(l => l.trim()).filter(Boolean);
  let currentCategory: keyof Skills | null = null;
  
  for (const line of lines) {
    const categoryMatch = line.match(/^\*\*([^*]+):\*\*\s*(.*)$/);
    if (categoryMatch) {
      const categoryName = categoryMatch[1]?.trim() ?? '';
      const categoryKey = categoryMap[categoryName];
      if (categoryKey) {
        currentCategory = categoryKey;
        const items = splitSkillsLine(categoryMatch[2] ?? '');
        skills[currentCategory].push(...items);
      } else {
        currentCategory = null;
      }
      continue;
    }
    
    if (currentCategory && line) {
      const items = splitSkillsLine(line);
      skills[currentCategory].push(...items);
    }
  }
  
  return skills;
}

function parseProjects(content: string): ProjectEntry[] {
  const projectsSection = splitSection(content, 'Projects');
  if (!projectsSection) return [];
  
  const entries: ProjectEntry[] = [];
  const projectBlocks = projectsSection.split(/\*\*([^*]+)\*\*/).filter(Boolean);
  
  for (let i = 0; i < projectBlocks.length; i += 2) {
    const name = projectBlocks[i]?.trim() ?? '';
    const details = projectBlocks[i + 1]?.trim() ?? '';
    
    if (!name) continue;
    
    const detailLines = details.split('\n').map(l => l.trim()).filter(Boolean);
    let description = '';
    let technologies: string[] = [];
    let url: string | undefined;
    
    for (const line of detailLines) {
      const urlMatch = line.match(/(https?:\/\/[^\s]+)/);
      if (urlMatch) {
        url = urlMatch[1];
        continue;
      }
      
      const techMatch = line.match(/\|\s*(.+)$/);
      if (techMatch) {
        technologies = (techMatch[1] ?? '').split(',').map(t => t.trim());
        description = line.replace(/\|\s*.+$/, '').trim();
        continue;
      }
      
      if (!description) {
        description = line;
      }
    }
    
    entries.push({
      name,
      description: description || undefined,
      technologies,
      url,
    });
  }
  
  return entries;
}

function parseLanguages(content: string): LanguageEntry[] {
  const langSection = splitSection(content, 'Languages');
  if (!langSection) return [];
  
  const entries: LanguageEntry[] = [];
  const lines = langSection.split('\n').map(l => l.trim()).filter(Boolean);
  
  for (const line of lines) {
    const match = line.match(/^\*\*([^*]+):\*\*\s*(.+)$/);
    if (match) {
      const language = match[1]!.trim();
      const rest = match[2]!.trim();
      
      const parts = rest.split('—').map(p => p.trim());
      const proficiency = parts[0]!;
      const details = parts[1];
      
      entries.push({
        language,
        proficiency,
        details: details || undefined,
      });
    }
  }
  
  return entries;
}

function buildFactInventory(
  experience: ExperienceEntry[],
  education: EducationEntry[],
  skills: Skills
): FactInventory {
  const employers = [...new Set(experience.map(e => e.company))];
  
  const dateRanges = experience.map(e => ({
    employer: e.company,
    startDate: e.startDate,
    endDate: e.endDate,
    isCurrent: e.isCurrent,
  }));
  
  const degrees = education.map(e => ({
    degree: e.degree,
    institution: e.institution,
    year: e.endDate || e.startDate,
  }));
  
  const allSkills = [
    ...skills.languages,
    ...skills.frontend,
    ...skills.backend,
    ...skills.databases,
    ...skills.cloudDevOps,
    ...skills.testing,
    ...skills.architecture,
    ...skills.other,
  ];
  const uniqueSkills = [...new Set(allSkills)];
  
  return {
    employers,
    dateRanges,
    degrees,
    skills: uniqueSkills,
  };
}

// ============================================================================
// Public API
// ============================================================================

let cachedProfile: CandidateProfile | null = null;
let cachedProfilePath: string | null = null;

export function parseCV(cvPath?: string): CandidateProfile {
  const path = cvPath ?? resolve(__dirname, '../../profile/CV.md');
  
  if (cachedProfile && cachedProfilePath === path) {
    return cachedProfile;
  }
  
  let markdown: string;
  try {
    markdown = readFileSync(path, 'utf-8');
  } catch (error) {
    throw new Error(
      `Failed to read CV file at ${path}. ` +
      `Copy profile/CV.md.example to profile/CV.md and customize it.`
    );
  }
  
  const contact = parseContactInfo(markdown);
  const summary = parseSummary(markdown);
  const experience = parseExperience(markdown);
  const education = parseEducation(markdown);
  const projects = parseProjects(markdown);
  const skills = parseSkills(markdown);
  const languages = parseLanguages(markdown);
  const factInventory = buildFactInventory(experience, education, skills);
  
  const profile: CandidateProfile = {
    contact,
    summary,
    experience,
    education,
    projects,
    skills,
    languages,
    factInventory,
    rawMarkdown: markdown,
  };
  
  const result = CandidateProfileSchema.safeParse(profile);
  if (!result.success) {
    throw new Error(`CV parsing produced invalid profile: ${result.error.message}`);
  }
  
  cachedProfile = result.data;
  cachedProfilePath = path;
  return cachedProfile;
}

export function resetProfileCache(): void {
  cachedProfile = null;
  cachedProfilePath = null;
}