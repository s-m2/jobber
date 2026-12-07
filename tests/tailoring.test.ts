import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Mock OpenAI before importing the modules
const mockCreate = vi.fn();

vi.mock('openai', () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    })),
  };
});

// Import after mock
import {
  tailorResume,
  type TailoredResume,
  type JobDescription,
} from '../src/tailoring/resume-tailor.js';
import {
  verifyTailoredResume,
  quickVerifyTailoredResume,
  type FactCheckResult,
} from '../src/tailoring/fact-verifier.js';
import {
  renderResume,
  type RenderResult,
} from '../src/tailoring/typst-renderer.js';
import {
  generateCoverLetter,
  verifyCoverLetter,
  type CoverLetter,
} from '../src/tailoring/cover-letter.js';
import { parseCV, resetProfileCache, type CandidateProfile } from '../src/core/profile-parser.js';
import { resetLLMClient, LLMClient } from '../src/core/llm.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '..');
const EXAMPLE_CV_PATH = resolve(PROJECT_ROOT, 'profile/CV.md.example');
const TEST_ARTIFACTS_DIR = resolve(PROJECT_ROOT, 'data/test-artifacts');

// Mock job description for testing
const MOCK_JOB: JobDescription = {
  title: 'Senior Software Engineer',
  company: 'TestCorp Inc.',
  description: `We are looking for a Senior Software Engineer with 5+ years of experience in TypeScript, React, Node.js, and PostgreSQL. Experience with AWS, Kubernetes, and GraphQL is a plus. You will be building scalable web applications and distributed systems for our fintech platform.`,
  requirements: `Required: TypeScript, React, Node.js, PostgreSQL, 5+ years experience. Preferred: AWS, Kubernetes, GraphQL, fintech experience.`,
  location: 'Remote (US)',
  contractTypes: ['B2B', '1099', 'C2C'],
  remotePolicy: 'remote_global',
};

const MOCK_JOB_MISMATCH: JobDescription = {
  title: 'Python Data Scientist',
  company: 'DataCorp',
  description: `Seeking a Data Scientist with deep Python, PyTorch, TensorFlow, and machine learning experience. Must have published research in NLP.`,
  requirements: `Python, PyTorch, TensorFlow, NLP, PhD preferred.`,
  location: 'San Francisco, CA',
  contractTypes: ['W2'],
  remotePolicy: 'onsite',
};

// Mock LLM client instance (OpenAI is mocked in this file, so new LLMClient() uses mockCreate).
let mockLlm: LLMClient;
function getMockLlm(): LLMClient {
  if (!mockLlm) mockLlm = new LLMClient();
  return mockLlm;
}

// Test profile
let testProfile: CandidateProfile;

function setupLLMMocks() {
  // Mock responses for tailorResume - use implementation that routes based on prompt content
  mockCreate.mockImplementation((params: any) => {
    const userPrompt = params.messages?.[1]?.content || '';
    
    if (userPrompt.includes('Select and tailor experience entries')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [
              {
                title: 'Staff Software Engineer',
                company: 'Acme FinTech Inc.',
                companyLocation: 'US-based, remote from Krakow',
                startDate: '2022-01',
                endDate: undefined,
                isCurrent: true,
                bullets: [
                  'Architected and led migration from monolithic Rails API to micro-frontend architecture with 12 independently deployable React applications',
                  'Designed and implemented a real-time transaction processing pipeline using Node.js workers and Kafka, handling 10M+ transactions/day',
                  'Built internal developer platform (CLI, scaffolding, shared component library) adopted by 60+ engineers',
                ],
                technologies: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'AWS', 'Kubernetes', 'GraphQL'],
                relevanceScore: 95,
              },
              {
                title: 'Senior Software Engineer',
                company: 'GlobalPay Solutions',
                companyLocation: 'Poland, hybrid',
                startDate: '2019-03',
                endDate: '2021-12',
                isCurrent: false,
                bullets: [
                  'Led frontend rewrite of customer dashboard from AngularJS to React/TypeScript, improving LCP by 65%',
                  'Designed RESTful API gateway with rate limiting, auth (OAuth2/OIDC), and request validation',
                ],
                technologies: ['TypeScript', 'React', 'Redux', 'Node.js', 'PostgreSQL', 'Docker', 'GCP'],
                relevanceScore: 85,
              },
            ],
          }),
          },
        }],
        usage: { prompt_tokens: 500, completion_tokens: 300, total_tokens: 800 },
        model: 'gpt-4o',
      });
    }
    
    if (userPrompt.includes('Select and score education entries')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [
                {
                  degree: 'Master of Science in Computer Science',
                  institution: 'Jagiellonian University',
                  location: 'Krakow, Poland',
                  startDate: '2014',
                  endDate: '2016',
                  thesis: 'Distributed Consensus in Byzantine Environments',
                  relevanceScore: 90,
                },
                {
                  degree: 'Bachelor of Science in Computer Science',
                  institution: 'Jagiellonian University',
                  location: 'Krakow, Poland',
                  startDate: '2011',
                  endDate: '2014',
                  thesis: undefined,
                  relevanceScore: 80,
                },
              ],
            }),
          },
        }],
        usage: { prompt_tokens: 200, completion_tokens: 150, total_tokens: 350 },
        model: 'gpt-4o',
      });
    }
    
    if (userPrompt.includes('Select and score project entries')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [
                {
                  name: 'Open Source: typst-resume',
                  description: 'CLI tool to generate ATS-friendly PDF resumes from structured JSON using Typst. 500+ stars on GitHub.',
                  technologies: ['TypeScript', 'Typst', 'Node.js'],
                  url: 'https://github.com/jankowalski/typst-resume',
                  relevanceScore: 85,
                },
              ],
            }),
          },
        }],
        usage: { prompt_tokens: 200, completion_tokens: 150, total_tokens: 350 },
        model: 'gpt-4o',
      });
    }
    
    if (userPrompt.includes('Select and prioritize skills')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              languages: ['TypeScript (expert)', 'JavaScript (expert)', 'Python (proficient)', 'SQL (expert)'],
              frontend: ['React 18+', 'Next.js', 'Redux Toolkit', 'React Query', 'Tailwind CSS'],
              backend: ['Node.js 20+', 'Express', 'Fastify', 'tRPC', 'GraphQL (Apollo, Yoga)', 'REST'],
              databases: ['PostgreSQL (expert)', 'Redis', 'MongoDB', 'TimescaleDB'],
              cloudDevOps: ['AWS (ECS, Lambda, RDS, S3, CloudFront)', 'Docker', 'Kubernetes (EKS, GKE)', 'Terraform', 'GitLab CI/GitHub Actions'],
              testing: ['Vitest', 'Jest', 'React Testing Library', 'Cypress', 'Playwright'],
              architecture: ['Micro-frontends', 'Microservices', 'Event-driven (Kafka, RabbitMQ)', 'CQRS', 'Domain-Driven Design'],
              other: ['Git', 'Linux', 'CI/CD', 'Observability (Datadog, Prometheus, Grafana, OpenTelemetry)'],
            }),
          },
        }],
        usage: { prompt_tokens: 300, completion_tokens: 200, total_tokens: 500 },
        model: 'gpt-4o',
      });
    }
    
    if (userPrompt.includes('Write a tailored professional summary')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              summary: 'Senior full-stack engineer with 8+ years building scalable web applications and distributed systems using TypeScript, React, Node.js, and PostgreSQL. Expert in cloud infrastructure (AWS, Kubernetes) and micro-frontend architecture. Proven track record in fintech, delivering high-impact products with 40% latency reduction and 60% fewer incidents. Open to US remote (B2B/1099/C2C) and Poland/EU roles.',
            }),
          },
        }],
        usage: { prompt_tokens: 150, completion_tokens: 100, total_tokens: 250 },
        model: 'gpt-4o',
      });
    }
    
    // Cover letter response
    if (userPrompt.includes('Write a grounded, tailored cover letter')) {
      return Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              markdown: `Dear Hiring Team,

I am writing to express my strong interest in the Senior Software Engineer position at TestCorp Inc. With 8+ years of experience building scalable web applications and distributed systems using TypeScript, React, Node.js, and PostgreSQL, I am confident I can contribute immediately to your fintech platform.

At Acme FinTech Inc., I architected a migration from a monolithic Rails API to a micro-frontend architecture with 12 independently deployable React applications, reducing deployment risk by 80% and enabling 50+ deployments per day. I also designed a real-time transaction processing pipeline using Node.js workers and Kafka, handling 10M+ transactions daily with 99.99% uptime. These experiences align directly with your need for scalable, high-performance systems.

My background in cloud infrastructure (AWS, Kubernetes, Terraform) and event-driven architecture (Kafka, RabbitMQ) would allow me to hit the ground running on your platform. As a US citizen authorized for B2B/1099/C2C arrangements, I am well-positioned for remote collaboration with your US-based team.

I would welcome the opportunity to discuss how my experience can benefit TestCorp Inc. Thank you for your consideration.

Sincerely,
Jan Kowalski`,
            }),
          },
        }],
        usage: { prompt_tokens: 400, completion_tokens: 300, total_tokens: 700 },
        model: 'gpt-4o',
      });
    }
    
    // Default fallback
    return Promise.resolve({
      choices: [{ message: { content: '{}' } }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      model: 'gpt-4o',
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetProfileCache();
  resetLLMClient();
  testProfile = parseCV(EXAMPLE_CV_PATH);
  
  // Set required env
  process.env.OPENROUTER_API_KEY = 'test-key';
  
  // Clean test artifacts
  if (existsSync(TEST_ARTIFACTS_DIR)) {
    rmSync(TEST_ARTIFACTS_DIR, { recursive: true });
  }
  mkdirSync(TEST_ARTIFACTS_DIR, { recursive: true });
});

afterEach(() => {
  resetProfileCache();
  resetLLMClient();
});

describe('Resume Tailoring (with LLM mock)', () => {
  beforeEach(() => {
    setupLLMMocks();
  });

  it('should tailor resume for a matching job', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    expect(tailored).toBeDefined();
    expect(tailored.contact.fullName).toBe(testProfile.contact.fullName);
    expect(tailored.summary).toBeDefined();
    expect(tailored.summary.length).toBeGreaterThan(50);
    expect(tailored.experience.length).toBeGreaterThan(0);
    expect(tailored.experience.length).toBeLessThanOrEqual(3);
    expect(tailored.education.length).toBeGreaterThan(0);
    expect(tailored.skills).toBeDefined();
    expect(tailored.metadata).toBeDefined();
    expect(tailored.metadata.jobDescriptionHash).toBeDefined();
    expect(tailored.metadata.tailoredAt).toBeDefined();
  });

  it('should preserve contact info exactly', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    expect(tailored.contact.fullName).toBe(testProfile.contact.fullName);
    expect(tailored.contact.email).toBe(testProfile.contact.email);
    expect(tailored.contact.phone).toBe(testProfile.contact.phone);
    expect(tailored.contact.location).toBe(testProfile.contact.location);
    expect(tailored.contact.linkedin).toBe(testProfile.contact.linkedin);
    expect(tailored.contact.github).toBe(testProfile.contact.github);
    expect(tailored.contact.citizenship).toEqual(testProfile.contact.citizenship);
    expect(tailored.contact.workAuthorization).toEqual(testProfile.contact.workAuthorization);
  });

  it('should only include experience from CV', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    const cvEmployers = new Set(testProfile.experience.map(e => e.company));
    for (const exp of tailored.experience) {
      expect(cvEmployers.has(exp.company)).toBe(true);
    }
  });

  it('should only include skills from CV', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    const cvSkills = new Set([
      ...testProfile.skills.languages,
      ...testProfile.skills.frontend,
      ...testProfile.skills.backend,
      ...testProfile.skills.databases,
      ...testProfile.skills.cloudDevOps,
      ...testProfile.skills.testing,
      ...testProfile.skills.architecture,
      ...testProfile.skills.other,
    ]);
    
    for (const cat of Object.keys(tailored.skills) as (keyof typeof tailored.skills)[]) {
      for (const skill of tailored.skills[cat]) {
        expect(cvSkills.has(skill)).toBe(true);
      }
    }
  });

  it('should assign relevance scores to experience entries', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    for (const exp of tailored.experience) {
      expect(exp.relevanceScore).toBeDefined();
      expect(exp.relevanceScore).toBeGreaterThanOrEqual(0);
      expect(exp.relevanceScore).toBeLessThanOrEqual(100);
    }
  });

  it('should preserve original dates and titles exactly', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    for (const tailoredExp of tailored.experience) {
      const originalExp = testProfile.experience.find(e => e.company === tailoredExp.company);
      expect(originalExp).toBeDefined();
      expect(tailoredExp.title).toBe(originalExp!.title);
      expect(tailoredExp.startDate).toBe(originalExp!.startDate);
      expect(tailoredExp.endDate).toBe(originalExp!.endDate);
      expect(tailoredExp.isCurrent).toBe(originalExp!.isCurrent);
    }
  });
});

describe('Fact Verifier - Deterministic Checks (no LLM)', () => {
  let validTailored: TailoredResume;

  beforeEach(async () => {
    setupLLMMocks();
    validTailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
  });

  it('should pass verification for a valid tailored resume', () => {
    const result = quickVerifyTailoredResume(validTailored, testProfile);
    
    expect(result.passed).toBe(true);
    expect(result.issues.length).toBe(0);
  });

  it('should catch fabricated employer', () => {
    const badTailored = { ...validTailored, experience: [
      ...validTailored.experience,
      { ...validTailored.experience[0]!, company: 'Fake Company Inc.', title: 'Fake Role' }
    ]};
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.passed).toBe(false);
    expect(result.issues.some(i => i.type === 'employer_mismatch')).toBe(true);
    expect(result.issues.some(i => i.severity === 'error')).toBe(true);
  });

  it('should catch mismatched dates', () => {
    const badTailored = {
      ...validTailored,
      experience: validTailored.experience.map(e => 
        e.company === 'Acme FinTech Inc.' ? { ...e, startDate: '2020-01' } : e
      )
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.passed).toBe(false);
    expect(result.issues.some(i => i.type === 'date_mismatch')).toBe(true);
  });

  it('should catch fabricated degree', () => {
    const badTailored = {
      ...validTailored,
      education: [
        ...validTailored.education,
        { degree: 'PhD in Quantum Computing', institution: 'MIT', startDate: '2020', endDate: '2024', relevanceScore: 50 }
      ]
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.passed).toBe(false);
    expect(result.issues.some(i => i.type === 'degree_mismatch')).toBe(true);
  });

  it('should catch hallucinated skill (warning)', () => {
    const badTailored = {
      ...validTailored,
      skills: {
        ...validTailored.skills,
        languages: [...validTailored.skills.languages, 'COBOL (expert)']
      }
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    // Warnings don't make passed=false, but the issue should be caught
    expect(result.passed).toBe(true);
    expect(result.summary.warnings).toBeGreaterThan(0);
    expect(result.issues.some(i => i.type === 'skill_hallucination')).toBe(true);
    expect(result.issues.some(i => i.severity === 'warning')).toBe(true);
  });

  it('should catch mismatched title for known employer', () => {
    const badTailored = {
      ...validTailored,
      experience: validTailored.experience.map(e =>
        e.company === 'Acme FinTech Inc.' ? { ...e, title: 'CEO' } : e
      )
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.passed).toBe(false);
    expect(result.issues.some(i => i.type === 'title_mismatch')).toBe(true);
  });

  it('should catch hallucinated bullet (not tracing to CV)', () => {
    const badTailored = {
      ...validTailored,
      experience: validTailored.experience.map(e =>
        e.company === 'Acme FinTech Inc.' 
          ? { ...e, bullets: [...e.bullets, 'Invented a time machine that increased revenue by 1000%'] }
          : e
      )
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.passed).toBe(false);
    expect(result.issues.some(i => i.type === 'bullet_hallucination')).toBe(true);
  });

  it('should catch technology not used at that company (warning)', () => {
    const badTailored = {
      ...validTailored,
      experience: validTailored.experience.map(e =>
        e.company === 'Acme FinTech Inc.'
          ? { ...e, technologies: [...e.technologies, 'COBOL'] }
          : e
      )
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    // Warnings don't make passed=false, but the issue should be caught
    expect(result.passed).toBe(true);
    expect(result.summary.warnings).toBeGreaterThan(0);
    expect(result.issues.some(i => i.type === 'technology_hallucination')).toBe(true);
  });

  it('should provide detailed issue information', () => {
    const badTailored = { ...validTailored, experience: [
      ...validTailored.experience,
      { ...validTailored.experience[0]!, company: 'Fake Company Inc.', title: 'Fake Role' }
    ]};
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    const employerIssue = result.issues.find(i => i.type === 'employer_mismatch');
    expect(employerIssue).toBeDefined();
    expect(employerIssue!.field).toContain('company');
    expect(employerIssue!.expected).toContain('Acme FinTech Inc.');
    expect(employerIssue!.found).toBe('Fake Company Inc.');
  });

  it('should count errors and warnings correctly in summary', () => {
    const badTailored = {
      ...validTailored,
      experience: [
        ...validTailored.experience,
        { ...validTailored.experience[0]!, company: 'Fake Company Inc.' }, // error
      ],
      skills: {
        ...validTailored.skills,
        languages: [...validTailored.skills.languages, 'COBOL (expert)'], // warning
      }
    };
    
    const result = quickVerifyTailoredResume(badTailored, testProfile);
    
    expect(result.summary.errors).toBeGreaterThan(0);
    expect(result.summary.warnings).toBeGreaterThan(0);
  });
});

describe('Fact Verifier - Full Verification (with LLM skip)', () => {
  beforeEach(() => {
    setupLLMMocks();
  });

  it('should run full verification without throwing', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    const result = await verifyTailoredResume({ profile: testProfile, tailoredResume: tailored }, { skipLLM: true });
    
    expect(result).toBeDefined();
    expect(typeof result.passed).toBe('boolean');
    expect(Array.isArray(result.issues)).toBe(true);
  });
});

describe('Typst Renderer', () => {
  let validTailored: TailoredResume;

  beforeEach(async () => {
    setupLLMMocks();
    validTailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
  });

  it('should render .typ file in dry-run mode', async () => {
    const result = await renderResume({
      jobId: 'test-job-1',
      tailoredResume: validTailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: true,
    });
    
    expect(result.success).toBe(true);
    expect(result.typPath).toContain('test-job-1');
    expect(result.typPath).toMatch(/resume\.typ$/);
    expect(existsSync(result.typPath)).toBe(true);
    
    const content = readFileSync(result.typPath, 'utf-8');
    expect(content).toContain(testProfile.contact.fullName);
    expect(content).toContain('Acme FinTech Inc.');
  });

  it('should produce valid Typst syntax', async () => {
    const result = await renderResume({
      jobId: 'test-job-2',
      tailoredResume: validTailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: true,
    });
    
    const content = readFileSync(result.typPath, 'utf-8');
    // Basic syntax checks for new template
    expect(content).toContain('#let resume-data =');
    expect(content).toContain('primary-color');
    expect(content).toContain('format-date');
    expect(content).toContain('section-title');
  });

  it('should compile to PDF when typst is available', async () => {
    const result = await renderResume({
      jobId: 'test-job-3',
      tailoredResume: validTailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: false,
    });
    
    // typst is available in the environment
    if (!result.success) {
      console.log('PDF compilation failed:', result.error);
      console.log('Compile output:', result.compileOutput);
    }
    expect(result.success).toBe(true);
    expect(result.pdfPath).toContain('test-job-3');
    expect(result.pdfPath).toMatch(/resume\.pdf$/);
    expect(existsSync(result.pdfPath)).toBe(true);
    
    // Verify PDF has content (non-zero size)
    const stats = require('node:fs').statSync(result.pdfPath);
    expect(stats.size).toBeGreaterThan(1000);
  });

  it('should include all resume sections in output', async () => {
    const result = await renderResume({
      jobId: 'test-job-4',
      tailoredResume: validTailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: true,
    });
    
    const content = readFileSync(result.typPath, 'utf-8');
    expect(content).toContain('PROFESSIONAL SUMMARY');
    expect(content).toContain('EXPERIENCE');
    expect(content).toContain('EDUCATION');
    expect(content).toContain('TECHNICAL SKILLS');
    expect(content).toContain('SELECTED PROJECTS');
    expect(content).toContain('LANGUAGES');
  });
});

describe('Cover Letter Generation (with LLM mock)', () => {
  beforeEach(() => {
    setupLLMMocks();
  });

  it('should generate a cover letter for a matching job', async () => {
    const coverLetter = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
      tone: 'professional',
      length: 'medium',
    }, getMockLlm());
    
    expect(coverLetter).toBeDefined();
    expect(coverLetter.markdown).toBeDefined();
    expect(coverLetter.markdown.length).toBeGreaterThan(100);
    expect(coverLetter.metadata).toBeDefined();
    expect(coverLetter.metadata.generatedAt).toBeDefined();
    expect(coverLetter.metadata.jobDescriptionHash).toBeDefined();
  });

  it('should include candidate name and job details', async () => {
    const coverLetter = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
    }, getMockLlm());
    
    expect(coverLetter.markdown).toContain(testProfile.contact.fullName);
    expect(coverLetter.markdown).toContain(MOCK_JOB.company);
    expect(coverLetter.markdown).toContain(MOCK_JOB.title);
  });

  it('should reference actual CV facts', async () => {
    const coverLetter = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
    }, getMockLlm());
    
    // Should mention at least one real employer from CV
    const mentionsRealEmployer = testProfile.experience.some(e => 
      coverLetter.markdown.includes(e.company)
    );
    expect(mentionsRealEmployer).toBe(true);
  });

  it('should pass deterministic verification', async () => {
    const coverLetter = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
    }, getMockLlm());
    
    const verification = verifyCoverLetter(coverLetter, testProfile);
    expect(verification.passed).toBe(true);
    expect(verification.issues.length).toBe(0);
  });

  it('should respect tone parameter', async () => {
    // Since the mock returns the same response regardless of tone,
    // we just verify the function accepts the parameter without error
    const formal = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
      tone: 'professional',
    }, getMockLlm());
    
    const enthusiastic = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
      tone: 'enthusiastic',
    }, getMockLlm());
    
    // Both should be valid
    expect(formal.markdown.length).toBeGreaterThan(50);
    expect(enthusiastic.markdown.length).toBeGreaterThan(50);
  });

  it('should respect length parameter', async () => {
    // Since the mock returns the same response regardless of length,
    // we just verify the function accepts the parameter without error
    const short = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
      length: 'short',
    }, getMockLlm());
    
    const long = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
      length: 'long',
    }, getMockLlm());
    
    expect(short.markdown.length).toBeGreaterThan(50);
    expect(long.markdown.length).toBeGreaterThan(50);
  });
});

describe('End-to-End Integration', () => {
  beforeEach(() => {
    setupLLMMocks();
  });

  it('should complete full pipeline: parse -> tailor -> verify -> render -> cover letter', async () => {
    // 1. Parse (already done in beforeEach)
    expect(testProfile).toBeDefined();
    
    // 2. Tailor
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    expect(tailored).toBeDefined();
    
    // 3. Verify
    const verification = quickVerifyTailoredResume(tailored, testProfile);
    expect(verification.passed).toBe(true);
    
    // 4. Render (dry run)
    const renderResult = await renderResume({
      jobId: 'e2e-test',
      tailoredResume: tailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: true,
    });
    expect(renderResult.success).toBe(true);
    expect(existsSync(renderResult.typPath)).toBe(true);
    
    // 5. Cover letter
    setupLLMMocks();
    const coverLetter = await generateCoverLetter({
      profile: testProfile,
      job: MOCK_JOB,
    }, getMockLlm());
    expect(coverLetter.markdown.length).toBeGreaterThan(100);
    
    // 6. Verify cover letter
    const clVerification = verifyCoverLetter(coverLetter, testProfile);
    expect(clVerification.passed).toBe(true);
  });

  it('should produce valid PDF in full pipeline', async () => {
    const tailored = await tailorResume(testProfile, MOCK_JOB, getMockLlm());
    
    const renderResult = await renderResume({
      jobId: 'e2e-pdf-test',
      tailoredResume: tailored,
      outputDir: TEST_ARTIFACTS_DIR,
      dryRun: false,
    });
    
    expect(renderResult.success).toBe(true);
    expect(existsSync(renderResult.pdfPath)).toBe(true);
    const stats = require('node:fs').statSync(renderResult.pdfPath);
    expect(stats.size).toBeGreaterThan(1000);
  });
});

describe('Hallucination Rejection Test Case', () => {
  beforeEach(async () => {
    setupLLMMocks();
  });

  it('should reject a resume with fabricated employer, dates, and skills', async () => {
    // Create a deliberately hallucinated tailored resume
    const hallucinatedResume: TailoredResume = {
      contact: testProfile.contact,
      summary: 'I worked at Google and Microsoft for 20 years building AI systems.',
      experience: [
        {
          title: 'Principal AI Architect',
          company: 'Google', // NOT in CV
          companyLocation: 'Mountain View, CA',
          startDate: '2010-01',
          endDate: '2020-12',
          isCurrent: false,
          bullets: [
            'Led team of 500 engineers building AGI',
            'Invented transformer architecture',
            'Achieved 99.9% accuracy on all benchmarks',
          ],
          technologies: ['Python', 'TensorFlow', 'TPU', 'Quantum Computing'], // Mostly not in CV
          relevanceScore: 95,
        },
        {
          title: 'CTO',
          company: 'Microsoft', // NOT in CV
          companyLocation: 'Redmond, WA',
          startDate: '2021-01',
          endDate: undefined,
          isCurrent: true,
          bullets: [
            'Managed $10B budget',
            'Launched Windows 12',
          ],
          technologies: ['C#', 'Azure', 'OpenAI'],
          relevanceScore: 90,
        },
        // Known employer with fabricated title
        {
          title: 'CEO', // NOT a real title for Acme FinTech
          company: 'Acme FinTech Inc.', // Known employer
          companyLocation: 'US-based, remote from Krakow',
          startDate: '2022-01',
          endDate: undefined,
          isCurrent: true,
          bullets: ['Fake bullet'],
          technologies: ['TypeScript'],
          relevanceScore: 50,
        },
      ],
      education: [
        {
          degree: 'PhD in Artificial Intelligence',
          institution: 'Stanford University', // NOT in CV
          location: 'Stanford, CA',
          startDate: '2006',
          endDate: '2010',
          thesis: 'Solving AGI',
          relevanceScore: 100,
        },
      ],
      projects: [],
      skills: {
        languages: ['Python (expert)', 'Rust (expert)', 'COBOL (expert)'],
        frontend: ['React', 'Vue', 'Svelte', 'SolidJS'],
        backend: ['Python', 'Go', 'Rust', 'Node.js'],
        databases: ['PostgreSQL', 'MongoDB', 'Cassandra', 'DynamoDB'],
        cloudDevOps: ['AWS', 'GCP', 'Azure', 'Kubernetes'],
        testing: ['PyTest', 'Jest'],
        architecture: ['Microservices', 'Event-driven'],
        other: ['Git', 'Linux'],
      },
      languages: [
        { language: 'English', proficiency: 'Native' },
        { language: 'Mandarin', proficiency: 'Fluent' }, // NOT in CV
      ],
      metadata: {
        tailoredAt: new Date().toISOString(),
        jobDescriptionHash: 'fake',
        modelUsed: 'fake',
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
      },
    };
    
    const result = quickVerifyTailoredResume(hallucinatedResume, testProfile);
    
    // Should fail with multiple errors
    expect(result.passed).toBe(false);
    expect(result.summary.errors).toBeGreaterThanOrEqual(3); // At least employer, degree, title mismatches
    
    // Check specific hallucination types caught
    const issueTypes = new Set(result.issues.map(i => i.type));
    expect(issueTypes.has('employer_mismatch')).toBe(true);
    expect(issueTypes.has('degree_mismatch')).toBe(true);
    expect(issueTypes.has('title_mismatch')).toBe(true);
    expect(issueTypes.has('skill_hallucination')).toBe(true);
  });
});