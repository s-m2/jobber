import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCV,
  resetProfileCache,
  ContactInfoSchema,
  ExperienceEntrySchema,
  EducationEntrySchema,
  ProjectEntrySchema,
  LanguageEntrySchema,
  SkillsSchema,
  FactInventorySchema,
  CandidateProfileSchema,
  type CandidateProfile,
  type ExperienceEntry,
  type EducationEntry,
  type ContactInfo,
  type Skills,
  type FactInventory,
} from '../src/core/profile-parser.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '..');
const TEST_CV_PATH = resolve(PROJECT_ROOT, 'profile/CV.test.md');
const EXAMPLE_CV_PATH = resolve(PROJECT_ROOT, 'profile/CV.md.example');

describe('Profile Parser', () => {
  beforeEach(() => {
    resetProfileCache();
  });

  afterEach(() => {
    resetProfileCache();
  });

  describe('Schema Validation', () => {
    it('should validate ContactInfoSchema with required fields', () => {
      const result = ContactInfoSchema.safeParse({
        fullName: 'Jan Kowalski',
        email: 'jan@example.com',
        location: 'Krakow, Poland',
      });
      expect(result.success).toBe(true);
    });

    it('should reject ContactInfoSchema with invalid email', () => {
      const result = ContactInfoSchema.safeParse({
        fullName: 'Jan Kowalski',
        email: 'invalid-email',
        location: 'Krakow, Poland',
      });
      expect(result.success).toBe(false);
    });

    it('should validate ExperienceEntrySchema with required fields', () => {
      const result = ExperienceEntrySchema.safeParse({
        title: 'Senior Software Engineer',
        company: 'Acme Inc.',
        startDate: '2022-01',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.isCurrent).toBe(false);
        expect(result.data.bullets).toEqual([]);
        expect(result.data.technologies).toEqual([]);
      }
    });

    it('should validate EducationEntrySchema with required fields', () => {
      const result = EducationEntrySchema.safeParse({
        degree: 'Master of Science in Computer Science',
        institution: 'Jagiellonian University',
        startDate: '2014',
      });
      expect(result.success).toBe(true);
    });

    it('should validate ProjectEntrySchema with required fields', () => {
      const result = ProjectEntrySchema.safeParse({
        name: 'My Project',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.technologies).toEqual([]);
      }
    });

    it('should validate LanguageEntrySchema with required fields', () => {
      const result = LanguageEntrySchema.safeParse({
        language: 'English',
        proficiency: 'Fluent (C1)',
      });
      expect(result.success).toBe(true);
    });

    it('should validate SkillsSchema with defaults', () => {
      const result = SkillsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.languages).toEqual([]);
        expect(result.data.frontend).toEqual([]);
        expect(result.data.backend).toEqual([]);
        expect(result.data.databases).toEqual([]);
        expect(result.data.cloudDevOps).toEqual([]);
        expect(result.data.testing).toEqual([]);
        expect(result.data.architecture).toEqual([]);
        expect(result.data.other).toEqual([]);
      }
    });

    it('should validate FactInventorySchema with defaults', () => {
      const result = FactInventorySchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.employers).toEqual([]);
        expect(result.data.dateRanges).toEqual([]);
        expect(result.data.degrees).toEqual([]);
        expect(result.data.skills).toEqual([]);
      }
    });
  });

  describe('parseCV with example file', () => {
    let profile: CandidateProfile;

    beforeEach(() => {
      profile = parseCV(EXAMPLE_CV_PATH);
    });

    it('should parse without throwing', () => {
      expect(profile).toBeDefined();
    });

    it('should have valid CandidateProfileSchema', () => {
      const result = CandidateProfileSchema.safeParse(profile);
      expect(result.success).toBe(true);
    });

    it('should parse contact info correctly', () => {
      expect(profile.contact.fullName).toBe('Jan Kowalski');
      expect(profile.contact.headline).toBe('Senior Software Engineer');
      expect(profile.contact.location).toBe('Krakow, Poland');
      expect(profile.contact.phone).toBe('+48 123 456 789');
      expect(profile.contact.email).toBe('jan.kowalski@example.com');
      expect(profile.contact.linkedin).toBe('https://linkedin.com/in/jankowalski');
      expect(profile.contact.github).toBe('https://github.com/jankowalski');
      expect(profile.contact.citizenship).toEqual(['US', 'Poland']);
      expect(profile.contact.workAuthorization.us).toEqual(['1099', 'C2C', 'B2B', 'EOR']);
      expect(profile.contact.workAuthorization.eu).toEqual(['B2B', 'JDG', 'UOP']);
    });

    it('should parse summary correctly', () => {
      expect(profile.summary).toContain('Senior full-stack engineer');
      expect(profile.summary).toContain('8+ years');
      expect(profile.summary).toContain('TypeScript, React, Node.js, PostgreSQL');
      expect(profile.summary).toContain('US remote');
      expect(profile.summary).toContain('Poland/EU remote/hybrid');
    });

    it('should parse 3 experience entries', () => {
      expect(profile.experience).toHaveLength(3);
    });

    it('should parse first experience entry (Acme FinTech) correctly', () => {
      const exp = profile.experience[0]!;
      expect(exp.title).toBe('Staff Software Engineer');
      expect(exp.company).toBe('Acme FinTech Inc.');
      expect(exp.companyLocation).toBe('US-based, remote from Krakow');
      expect(exp.startDate).toBe('2022-01');
      expect(exp.endDate).toBeUndefined();
      expect(exp.isCurrent).toBe(true);
      expect(exp.technologies).toContain('TypeScript');
      expect(exp.technologies).toContain('React');
      expect(exp.technologies).toContain('Node.js');
      expect(exp.technologies).toContain('PostgreSQL');
      expect(exp.technologies).toContain('AWS');
      expect(exp.technologies).toContain('Kubernetes');
      expect(exp.technologies).toContain('GraphQL');
      expect(exp.bullets).toHaveLength(5);
      expect(exp.bullets[0]!).toContain('micro-frontend architecture');
      expect(exp.bullets[4]!).toContain('$200K/yr infrastructure savings');
    });

    it('should parse second experience entry (GlobalPay Solutions) correctly', () => {
      const exp = profile.experience[1]!;
      expect(exp.title).toBe('Senior Software Engineer');
      expect(exp.company).toBe('GlobalPay Solutions');
      expect(exp.companyLocation).toBe('Poland, hybrid');
      expect(exp.startDate).toBe('2019-03');
      expect(exp.endDate).toBe('2021-12');
      expect(exp.isCurrent).toBe(false);
      expect(exp.technologies).toContain('TypeScript');
      expect(exp.technologies).toContain('React');
      expect(exp.technologies).toContain('Redux');
      expect(exp.technologies).toContain('Node.js');
      expect(exp.technologies).toContain('PostgreSQL');
      expect(exp.technologies).toContain('Docker');
      expect(exp.technologies).toContain('GCP');
      expect(exp.bullets).toHaveLength(4);
    });

    it('should parse third experience entry (TechStart) correctly', () => {
      const exp = profile.experience[2]!;
      expect(exp.title).toBe('Software Engineer');
      expect(exp.company).toBe('TechStart Sp. z o.o.');
      expect(exp.companyLocation).toBe('Krakow, onsite');
      expect(exp.startDate).toBe('2016-06');
      expect(exp.endDate).toBe('2019-02');
      expect(exp.isCurrent).toBe(false);
      expect(exp.technologies).toContain('JavaScript (ES6+)');
      expect(exp.technologies).toContain('React');
      expect(exp.technologies).toContain('Node.js');
      expect(exp.technologies).toContain('Express');
      expect(exp.technologies).toContain('MongoDB');
      expect(exp.technologies).toContain('Redis');
      expect(exp.bullets).toHaveLength(3);
    });

    it('should parse 2 education entries', () => {
      expect(profile.education).toHaveLength(2);
    });

    it('should parse first education entry (MSc) correctly', () => {
      const edu = profile.education[0]!;
      expect(edu.degree).toBe('Master of Science in Computer Science');
      expect(edu.institution).toBe('Jagiellonian University');
      expect(edu.location).toBe('Krakow, Poland');
      expect(edu.startDate).toBe('2014');
      expect(edu.endDate).toBe('2016');
      expect(edu.thesis).toBe('Distributed Consensus in Byzantine Environments');
    });

    it('should parse second education entry (BSc) correctly', () => {
      const edu = profile.education[1]!;
      expect(edu.degree).toBe('Bachelor of Science in Computer Science');
      expect(edu.institution).toBe('Jagiellonian University');
      expect(edu.location).toBe('Krakow, Poland');
      expect(edu.startDate).toBe('2011');
      expect(edu.endDate).toBe('2014');
      expect(edu.thesis).toBeUndefined();
    });

    it('should parse 2 projects', () => {
      expect(profile.projects).toHaveLength(2);
    });

    it('should parse first project (typst-resume) correctly', () => {
      const proj = profile.projects[0]!;
      expect(proj.name).toBe('Open Source: typst-resume');
      expect(proj.technologies).toContain('TypeScript');
      expect(proj.technologies).toContain('Typst');
      expect(proj.technologies).toContain('Node.js');
      expect(proj.description).toContain('ATS-friendly PDF resumes');
    });

    it('should parse second project (devdeck.io) correctly', () => {
      const proj = profile.projects[1]!;
      expect(proj.name).toBe('Side Project: devdeck.io');
      expect(proj.technologies).toContain('React');
      expect(proj.technologies).toContain('Node.js');
      expect(proj.technologies).toContain('PostgreSQL');
      expect(proj.technologies).toContain('AWS');
      expect(proj.description).toContain('Developer portfolio platform');
    });

    it('should parse skills with all categories', () => {
      expect(profile.skills.languages).toContain('TypeScript (expert)');
      expect(profile.skills.languages).toContain('JavaScript (expert)');
      expect(profile.skills.languages).toContain('Python (proficient)');
      expect(profile.skills.languages).toContain('Go (intermediate)');
      expect(profile.skills.languages).toContain('SQL (expert)');
      expect(profile.skills.languages).toContain('Rust (learning)');

      expect(profile.skills.frontend).toContain('React 18+');
      expect(profile.skills.frontend).toContain('Next.js');
      expect(profile.skills.frontend).toContain('Redux Toolkit');
      expect(profile.skills.frontend).toContain('React Query');
      expect(profile.skills.frontend).toContain('Vite');
      expect(profile.skills.frontend).toContain('Storybook');
      expect(profile.skills.frontend).toContain('Tailwind CSS');
      expect(profile.skills.frontend).toContain('CSS Modules');
      expect(profile.skills.frontend).toContain('Web Components');

      expect(profile.skills.backend).toContain('Node.js 20+');
      expect(profile.skills.backend).toContain('Express');
      expect(profile.skills.backend).toContain('Fastify');
      expect(profile.skills.backend).toContain('tRPC');
      expect(profile.skills.backend).toContain('GraphQL (Apollo, Yoga)');
      expect(profile.skills.backend).toContain('REST');
      expect(profile.skills.backend).toContain('gRPC');
      expect(profile.skills.backend).toContain('WebSockets');

      expect(profile.skills.databases).toContain('PostgreSQL (expert)');
      expect(profile.skills.databases).toContain('Redis');
      expect(profile.skills.databases).toContain('MongoDB');
      expect(profile.skills.databases).toContain('SQLite');
      expect(profile.skills.databases).toContain('TimescaleDB');
      expect(profile.skills.databases).toContain('vector databases (pgvector)');

      expect(profile.skills.cloudDevOps).toContain('AWS (ECS, Lambda, RDS, S3, CloudFront)');
      expect(profile.skills.cloudDevOps).toContain('GCP (Cloud Run, Cloud SQL)');
      expect(profile.skills.cloudDevOps).toContain('Docker');
      expect(profile.skills.cloudDevOps).toContain('Kubernetes (EKS, GKE)');
      expect(profile.skills.cloudDevOps).toContain('Terraform');
      expect(profile.skills.cloudDevOps).toContain('GitLab CI/GitHub Actions');
      expect(profile.skills.cloudDevOps).toContain('ArgoCD');

      expect(profile.skills.testing).toContain('Vitest');
      expect(profile.skills.testing).toContain('Jest');
      expect(profile.skills.testing).toContain('React Testing Library');
      expect(profile.skills.testing).toContain('Cypress');
      expect(profile.skills.testing).toContain('Playwright');
      expect(profile.skills.testing).toContain('Pact');
      expect(profile.skills.testing).toContain('k6');

      expect(profile.skills.architecture).toContain('Micro-frontends');
      expect(profile.skills.architecture).toContain('Microservices');
      expect(profile.skills.architecture).toContain('Event-driven (Kafka, RabbitMQ)');
      expect(profile.skills.architecture).toContain('CQRS');
      expect(profile.skills.architecture).toContain('Event Sourcing');
      expect(profile.skills.architecture).toContain('Domain-Driven Design');

      expect(profile.skills.other).toContain('Git');
      expect(profile.skills.other).toContain('Linux');
      expect(profile.skills.other).toContain('CI/CD');
      expect(profile.skills.other).toContain('Observability (Datadog, Prometheus, Grafana, OpenTelemetry)');
      expect(profile.skills.other).toContain('Security (OWASP, JWT, mTLS)');
    });

    it('should parse 3 languages', () => {
      expect(profile.languages).toHaveLength(3);
      expect(profile.languages[0]!.language).toBe('English');
      expect(profile.languages[0]!.proficiency).toBe('Fluent (C1)');
      expect(profile.languages[0]!.details).toBe('daily professional use since 2018');
      expect(profile.languages[1]!.language).toBe('Polish');
      expect(profile.languages[1]!.proficiency).toBe('Native');
      expect(profile.languages[2]!.language).toBe('German');
      expect(profile.languages[2]!.proficiency).toBe('Basic (A2)');
    });

    it('should build correct fact inventory', () => {
      const facts = profile.factInventory;
      
      // Employers
      expect(facts.employers).toHaveLength(3);
      expect(facts.employers).toContain('Acme FinTech Inc.');
      expect(facts.employers).toContain('GlobalPay Solutions');
      expect(facts.employers).toContain('TechStart Sp. z o.o.');
      
      // Date ranges
      expect(facts.dateRanges).toHaveLength(3);
      expect(facts.dateRanges[0]).toEqual({
        employer: 'Acme FinTech Inc.',
        startDate: '2022-01',
        endDate: undefined,
        isCurrent: true,
      });
      expect(facts.dateRanges[1]).toEqual({
        employer: 'GlobalPay Solutions',
        startDate: '2019-03',
        endDate: '2021-12',
        isCurrent: false,
      });
      expect(facts.dateRanges[2]).toEqual({
        employer: 'TechStart Sp. z o.o.',
        startDate: '2016-06',
        endDate: '2019-02',
        isCurrent: false,
      });
      
      // Degrees
      expect(facts.degrees).toHaveLength(2);
      expect(facts.degrees[0]).toEqual({
        degree: 'Master of Science in Computer Science',
        institution: 'Jagiellonian University',
        year: '2016',
      });
      expect(facts.degrees[1]).toEqual({
        degree: 'Bachelor of Science in Computer Science',
        institution: 'Jagiellonian University',
        year: '2014',
      });
      
      // Skills (should have many unique skills)
      expect(facts.skills.length).toBeGreaterThan(30);
      expect(facts.skills).toContain('TypeScript (expert)');
      expect(facts.skills).toContain('React 18+');
      expect(facts.skills).toContain('PostgreSQL (expert)');
      expect(facts.skills).toContain('AWS (ECS, Lambda, RDS, S3, CloudFront)');
    });

    it('should include rawMarkdown', () => {
      expect(profile.rawMarkdown).toBeDefined();
      expect(profile.rawMarkdown.length).toBeGreaterThan(1000);
      expect(profile.rawMarkdown).toContain('Jan Kowalski');
    });
  });

  describe('parseCV with custom test file', () => {
    it('should parse minimal CV with only required sections', () => {
      const minimalCV = `# Jane Doe
**Software Engineer** | San Francisco, CA | +1 555 123 4567 | jane.doe@example.com
**LinkedIn:** linkedin.com/in/janedoe | **GitHub:** github.com/janedoe
**Citizenship:** US | **Work Auth:** US (W2, 1099)

---

## Summary
Experienced software engineer with 5 years in web development.

---

## Experience

### Senior Engineer | TechCorp (Remote)
**Jan 2022 – Present** | TypeScript, React, Node.js

- Built scalable APIs
- Led team of 3

### Engineer | StartupXYZ (SF)
**Jun 2019 – Dec 2021** | Python, Django, PostgreSQL

- Developed core product

---

## Education

**Bachelor of Science in Computer Science** | Stanford University, Stanford, CA
**2015 – 2019**

---

## Skills

**Languages:** TypeScript, Python, JavaScript
**Frontend:** React, Vue
**Backend:** Node.js, Django
**Databases:** PostgreSQL, Redis
**Cloud & DevOps:** AWS, Docker
**Testing:** Jest, PyTest
**Architecture:** Microservices
**Other:** Git, Linux

---

## Projects

**My Project** | TypeScript, React
A cool project.

---

## Languages

**English:** Native
**Spanish:** Conversational
`;
      
      writeFileSync(TEST_CV_PATH, minimalCV);
      const profile = parseCV(TEST_CV_PATH);
      
      expect(profile.contact.fullName).toBe('Jane Doe');
      expect(profile.contact.headline).toBe('Software Engineer');
      expect(profile.contact.location).toBe('San Francisco, CA');
      expect(profile.contact.email).toBe('jane.doe@example.com');
      expect(profile.contact.citizenship).toEqual(['US']);
      expect(profile.contact.workAuthorization.us).toEqual(['W2', '1099']);
      expect(profile.contact.workAuthorization.eu).toEqual([]);
      
      expect(profile.experience).toHaveLength(2);
      const exp0 = profile.experience[0]!;
      expect(exp0.title).toBe('Senior Engineer');
      expect(exp0.company).toBe('TechCorp');
      expect(exp0.isCurrent).toBe(true);
      
      const exp1 = profile.experience[1]!;
      expect(exp1.title).toBe('Engineer');
      expect(exp1.company).toBe('StartupXYZ');
      expect(exp1.isCurrent).toBe(false);
      
      expect(profile.education).toHaveLength(1);
      const edu = profile.education[0]!;
      expect(edu.degree).toBe('Bachelor of Science in Computer Science');
      expect(edu.institution).toBe('Stanford University');
      expect(edu.startDate).toBe('2015');
      expect(edu.endDate).toBe('2019');
      
      expect(profile.projects).toHaveLength(1);
      const proj = profile.projects[0]!;
      expect(proj.name).toBe('My Project');
      
      expect(profile.languages).toHaveLength(2);
      expect(profile.languages[0]!.language).toBe('English');
      expect(profile.languages[1]!.language).toBe('Spanish');
      
      expect(profile.factInventory.employers).toEqual(['TechCorp', 'StartupXYZ']);
      expect(profile.factInventory.degrees).toHaveLength(1);
    });
  });

  describe('Error Handling', () => {
    it('should throw on missing CV file', () => {
      expect(() => parseCV('/nonexistent/path/CV.md')).toThrow('Failed to read CV file');
    });

    it('should produce valid profile even with minimal sections', () => {
      const invalidCV = `# Invalid
**Title** | Loc | Phone | email@test.com

---

## Summary
Missing required sections.
`;
      writeFileSync(TEST_CV_PATH, invalidCV);
      
      const profile = parseCV(TEST_CV_PATH);
      expect(profile.contact.fullName).toBe('Invalid');
      const result = CandidateProfileSchema.safeParse(profile);
      expect(result.success).toBe(true);
    });
  });

  describe('Caching', () => {
    it('should return cached profile on subsequent calls', () => {
      const profile1 = parseCV(EXAMPLE_CV_PATH);
      const profile2 = parseCV(EXAMPLE_CV_PATH);
      expect(profile1).toBe(profile2);
    });

    it('should reset cache when resetProfileCache is called', () => {
      const profile1 = parseCV(EXAMPLE_CV_PATH);
      resetProfileCache();
      const profile2 = parseCV(EXAMPLE_CV_PATH);
      expect(profile1).not.toBe(profile2);
      expect(profile1.contact.fullName).toBe(profile2.contact.fullName);
    });
  });

  describe('Date Parsing Edge Cases', () => {
    it('should handle various date formats in experience', () => {
      const cvWithDates = `# Test User
**Engineer** | Location | Phone | test@test.com

---

## Summary
Test

---

## Experience

### Role 1 | Company A
**Jan 2022 – Present** | Tech

- Bullet

### Role 2 | Company B
**March 2020 – Dec 2021** | Tech

- Bullet

### Role 3 | Company C
**2019 – 2020** | Tech

- Bullet

### Role 4 | Company D
**Jun 2018 – Feb 2019** | Tech

- Bullet

---

## Education
**BS CS** | Uni
**2018**

---

## Skills
**Languages:** JS

---

## Projects
**Proj** | JS

---

## Languages
**English:** Native
`;
      writeFileSync(TEST_CV_PATH, cvWithDates);
      const profile = parseCV(TEST_CV_PATH);
      
      expect(profile.experience).toHaveLength(4);
      expect(profile.experience[0]!.startDate).toBe('2022-01');
      expect(profile.experience[0]!.isCurrent).toBe(true);
      expect(profile.experience[1]!.startDate).toBe('2020-03');
      expect(profile.experience[1]!.endDate).toBe('2021-12');
      expect(profile.experience[2]!.startDate).toBe('2019');
      expect(profile.experience[2]!.endDate).toBe('2020');
      expect(profile.experience[3]!.startDate).toBe('2018-06');
      expect(profile.experience[3]!.endDate).toBe('2019-02');
    });
  });
});