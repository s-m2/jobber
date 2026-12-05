import { ulid } from 'ulid';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { jobs, evaluations, applications, runs, schema } from '../core/db/schema.js';
import { eq, isNull } from 'drizzle-orm';
import { discoverWorkspaces, createWorkspaceContext, resolveWorkspacePaths } from '../core/workspace.js';
import { openDb } from '../core/db/index.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '../..');
const MIGRATIONS_FOLDER = resolve(PROJECT_ROOT, 'drizzle');

/**
 * Seed realistic anonymized sample data into example-us and example-eu workspaces.
 * Idempotent: only seeds if the jobs table is empty.
 */
export async function seedDemoData(): Promise<void> {
  console.log('🎭 Demo mode: seeding example workspaces...');

  const exampleWorkspaces = ['example-us', 'example-eu'];

  for (const wsId of exampleWorkspaces) {
    try {
      const paths = resolveWorkspacePaths(wsId, PROJECT_ROOT);

      // Ensure the data directory exists (better-sqlite3 does not create parent dirs)
      mkdirSync(paths.dataDir, { recursive: true });

      // Open database and run migrations
      const sqlite = new Database(paths.dbPath);
      sqlite.pragma('journal_mode = WAL');
      sqlite.pragma('foreign_keys = ON');
      const db = drizzle(sqlite, { schema });

      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
      console.log(`   ✓ Migrations applied for ${wsId}`);

      // Check if jobs table is already populated
      const existingJobs = await db.select({ count: sql`count(*)` }).from(jobs).get();
      const jobCount = existingJobs ? Number(existingJobs.count) : 0;
      if (jobCount > 0) {
        console.log(`   ⏭  ${wsId} already has ${jobCount} jobs, skipping seed`);
        sqlite.close();
        continue;
      }

      // Seed sample jobs
      await seedSampleJobs(db, wsId);

      // Seed sample evaluations, applications, and runs
      await seedSampleEvaluations(db);
      await seedSampleApplications(db);
      await seedSampleRuns(db);

      console.log(`   ✓ Seeded demo data for ${wsId}`);
      sqlite.close();
    } catch (error) {
      console.error(`   ✗ Failed to seed ${wsId}:`, error instanceof Error ? error.message : 'Unknown error');
    }
  }
}

async function seedSampleJobs(db: ReturnType<typeof drizzle>, wsId: string): Promise<void> {
  const track: 'us_remote' | 'pl_eu_english' = wsId === 'example-us' ? 'us_remote' : 'pl_eu_english';
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  const usJobs = [
    {
      id: ulid(),
      source: 'greenhouse' as const,
      externalId: 'gh-1001',
      url: 'https://boards.greenhouse.io/acmecloud/jobs/1001',
      applyUrl: 'https://boards.greenhouse.io/acmecloud/jobs/1001',
      atsType: 'greenhouse' as const,
      company: 'Acme Cloud Inc.',
      companyNormalized: 'acmecloud',
      title: 'Senior Backend Engineer',
      track: 'us_remote' as const,
      contractTypesJson: JSON.stringify(['1099', 'c2c', 'b2b', 'eor', 'w2']),
      location: 'Remote (US)',
      remotePolicy: 'remote_us' as const,
      salaryMin: 160000,
      salaryMax: 220000,
      salaryCurrency: 'USD',
      descriptionMd: `We're looking for a Senior Backend Engineer to join our distributed systems team.

**Responsibilities:**
- Design and build scalable backend services in TypeScript/Node.js
- Work with PostgreSQL, Redis, and event-driven architectures
- Collaborate with frontend and platform teams on API design
- Mentor junior engineers and drive technical excellence

**Requirements:**
- 5+ years backend development experience
- Strong TypeScript and Node.js skills
- Experience with PostgreSQL and distributed systems
- US work authorization (no sponsorship available)

**Nice to have:**
- AWS, Docker, Kubernetes
- GraphQL, gRPC
- Event sourcing / CQRS`,
      dedupHash: 'demo-dedup-acme-backend-001',
      discoveredAt: now - 5 * day,
    },
    {
      id: ulid(),
      source: 'lever' as const,
      externalId: 'lv-2002',
      url: 'https://jobs.lever.co/northstar/2002',
      applyUrl: 'https://jobs.lever.co/northstar/2002',
      atsType: 'lever' as const,
      company: 'Northstar Systems',
      companyNormalized: 'northstar',
      title: 'Full Stack Engineer',
      track: 'us_remote' as const,
      contractTypesJson: JSON.stringify(['1099', 'b2b', 'w2']),
      location: 'Remote (US Timezone)',
      remotePolicy: 'remote_us' as const,
      salaryMin: 140000,
      salaryMax: 190000,
      salaryCurrency: 'USD',
      descriptionMd: `Join Northstar Systems as a Full Stack Engineer building customer-facing analytics dashboards and internal developer tooling.

**What you'll do:**
- Build React/TypeScript dashboards with Vite and Tailwind
- Develop Node.js APIs and GraphQL services
- Optimize database queries and reduce infrastructure costs
- Participate in code reviews and architecture discussions

**Requirements:**
- 3+ years full-stack experience
- React, TypeScript, Node.js
- PostgreSQL, AWS experience
- Must be authorized to work in the US`,
      dedupHash: 'demo-dedup-northstar-fullstack-002',
      discoveredAt: now - 3 * day,
    },
    {
      id: ulid(),
      source: 'ashby' as const,
      externalId: 'ab-3003',
      url: 'https://jobs.ashbyhq.com/stellar/3003',
      applyUrl: 'https://jobs.ashbyhq.com/stellar/3003',
      atsType: 'ashby' as const,
      company: 'Stellar Data',
      companyNormalized: 'stellardata',
      title: 'Staff Software Engineer - Platform',
      track: 'us_remote' as const,
      contractTypesJson: JSON.stringify(['w2', 'eor']),
      location: 'Remote (US)',
      remotePolicy: 'remote_global' as const,
      salaryMin: 200000,
      salaryMax: 280000,
      salaryCurrency: 'USD',
      descriptionMd: `Stellar Data is seeking a Staff Engineer to lead our platform team.

**Role:**
- Define technical strategy for data platform infrastructure
- Lead migration to cloud-native architecture
- Build developer productivity tooling
- Drive cross-team initiatives and technical standards

**Requirements:**
- 8+ years experience, 3+ in staff/lead roles
- Deep expertise in distributed systems, TypeScript/Go
- Kubernetes, Terraform, AWS/GCP
- US citizenship or permanent residency required`,
      dedupHash: 'demo-dedup-stellar-platform-003',
      discoveredAt: now - 1 * day,
    },
    {
      id: ulid(),
      source: 'hn_hiring' as const,
      externalId: 'hn-4004',
      url: 'https://news.ycombinator.com/item?id=4004',
      applyUrl: 'https://boards.greenhouse.io/quantumleap/jobs/4004',
      atsType: 'greenhouse' as const,
      company: 'QuantumLeap AI',
      companyNormalized: 'quantumleapai',
      title: 'ML Engineer (Remote)',
      track: 'us_remote' as const,
      contractTypesJson: JSON.stringify(['w2', '1099']),
      location: 'Remote (US/Canada)',
      remotePolicy: 'remote_global' as const,
      salaryMin: 180000,
      salaryMax: 250000,
      salaryCurrency: 'USD',
      descriptionMd: `QuantumLeap AI is building the next generation of LLM inference infrastructure.

**Requirements:**
- Strong Python, PyTorch/TensorFlow experience
- Kubernetes, CUDA, distributed training
- Publications or open-source ML contributions a plus
- US/Canada work authorization`,
      dedupHash: 'demo-dedup-quantumleap-ml-004',
      discoveredAt: now - 2 * day,
    },
    {
      id: ulid(),
      source: 'remotive' as const,
      externalId: 'rm-5005',
      url: 'https://remotive.io/remote-jobs/5005',
      applyUrl: 'https://remotive.io/remote-jobs/5005/apply',
      atsType: 'generic' as const,
      company: 'RemoteFirst Co',
      companyNormalized: 'remotefirstco',
      title: 'Senior DevOps Engineer',
      track: 'us_remote' as const,
      contractTypesJson: JSON.stringify(['w2', 'b2b', '1099']),
      location: 'Remote (Americas)',
      remotePolicy: 'remote_global' as const,
      salaryMin: 150000,
      salaryMax: 200000,
      salaryCurrency: 'USD',
      descriptionMd: `RemoteFirst Co is hiring a Senior DevOps Engineer to manage our cloud infrastructure.

**Responsibilities:**
- Design and maintain AWS/GCP infrastructure with Terraform
- Build CI/CD pipelines for microservices
- Implement observability (Prometheus, Grafana, Loki)
- Security hardening and compliance

**Requirements:**
- 5+ years DevOps/SRE experience
- Terraform, Kubernetes, AWS
- Strong scripting (Python, Bash)
- Americas timezone preferred`,
      dedupHash: 'demo-dedup-remotefirst-devops-005',
      discoveredAt: now - 4 * day,
    },
  ];

  const euJobs = [
    {
      id: ulid(),
      source: 'justjoin' as const,
      externalId: 'jj-6001',
      url: 'https://justjoin.it/offers/6001',
      applyUrl: 'https://justjoin.it/offers/6001/apply',
      atsType: 'justjoin' as const,
      company: 'Berlin Tech GmbH',
      companyNormalized: 'berlintech',
      title: 'Senior Backend Engineer (TypeScript/Node.js)',
      track: 'pl_eu_english' as const,
      contractTypesJson: JSON.stringify(['b2b']),
      location: 'Berlin, Germany (Remote OK)',
      remotePolicy: 'remote_eu' as const,
      salaryMin: 85000,
      salaryMax: 120000,
      salaryCurrency: 'EUR',
      descriptionMd: `Berlin Tech is looking for a Senior Backend Engineer to join our international team.

**Stack:** TypeScript, Node.js, PostgreSQL, Redis, Kubernetes, AWS

**Requirements:**
- 5+ years backend experience
- Strong TypeScript/Node.js
- B2B contract preferred
- Fluent English (German not required)
- EU work authorization or B2B setup`,
      dedupHash: 'demo-dedup-berlintech-backend-001',
      discoveredAt: now - 6 * day,
    },
    {
      id: ulid(),
      source: 'nofluffjobs' as const,
      externalId: 'nf-7002',
      url: 'https://nofluffjobs.com/pl/job/7002',
      applyUrl: 'https://nofluffjobs.com/pl/job/7002/apply',
      atsType: 'nofluffjobs' as const,
      company: 'Krakow Software House',
      companyNormalized: 'krakowsoftware',
      title: 'Full Stack Developer (React + Node.js)',
      track: 'pl_eu_english' as const,
      contractTypesJson: JSON.stringify(['b2b']),
      location: 'Krakow, Poland (Hybrid/Remote)',
      remotePolicy: 'hybrid' as const,
      salaryMin: 18000,
      salaryMax: 26000,
      salaryCurrency: 'PLN',
      descriptionMd: `Join our product team building SaaS solutions for global clients.

**Technologies:** React, TypeScript, Node.js, PostgreSQL, AWS

**Offer:**
- B2B contract (18,000 - 26,000 PLN/month)
- Flexible hours, remote-friendly
- English-speaking environment
- Learning budget and conferences`,
      dedupHash: 'demo-dedup-krakow-fullstack-002',
      discoveredAt: now - 2 * day,
    },
    {
      id: ulid(),
      source: 'greenhouse' as const,
      externalId: 'gh-8003',
      url: 'https://boards.greenhouse.io/amsterdamai/jobs/8003',
      applyUrl: 'https://boards.greenhouse.io/amsterdamai/jobs/8003',
      atsType: 'greenhouse' as const,
      company: 'Amsterdam AI Labs',
      companyNormalized: 'amsterdamai',
      title: 'ML Platform Engineer',
      track: 'pl_eu_english' as const,
      contractTypesJson: JSON.stringify(['b2b', 'w2']),
      location: 'Amsterdam, Netherlands (Remote EU)',
      remotePolicy: 'remote_eu' as const,
      salaryMin: 90000,
      salaryMax: 130000,
      salaryCurrency: 'EUR',
      descriptionMd: `Amsterdam AI Labs is building MLOps infrastructure for computer vision at scale.

**Requirements:**
- Python, Kubernetes, Kubeflow, MLflow
- Experience with GPU clusters and distributed training
- B2B or Dutch employment contract
- EU work authorization`,
      dedupHash: 'demo-dedup-amsterdamai-ml-003',
      discoveredAt: now - 1 * day,
    },
    {
      id: ulid(),
      source: 'ashby' as const,
      externalId: 'ab-9004',
      url: 'https://jobs.ashbyhq.com/dublinfintech/jobs/9004',
      applyUrl: 'https://jobs.ashbyhq.com/dublinfintech/jobs/9004',
      atsType: 'ashby' as const,
      company: 'Dublin FinTech',
      companyNormalized: 'dublinfintech',
      title: 'Senior Software Engineer - Payments',
      track: 'pl_eu_english' as const,
      contractTypesJson: JSON.stringify(['b2b', 'w2']),
      location: 'Dublin, Ireland (Hybrid)',
      remotePolicy: 'hybrid' as const,
      salaryMin: 95000,
      salaryMax: 140000,
      salaryCurrency: 'EUR',
      descriptionMd: `Dublin FinTech is scaling its payment processing platform.

**Role:**
- Build high-throughput payment APIs in Go/TypeScript
- Ensure PCI-DSS compliance and security
- Work with PostgreSQL, Kafka, Redis
- Mentor team members

**Requirements:**
- 5+ years backend, fintech experience preferred
- Go or TypeScript/Node.js
- EU work authorization or B2B`,
      dedupHash: 'demo-dedup-dublinfintech-payments-004',
      discoveredAt: now - 3 * day,
    },
    {
      id: ulid(),
      source: 'lever' as const,
      externalId: 'lv-10005',
      url: 'https://jobs.lever.co/lisboncloud/10005',
      applyUrl: 'https://jobs.lever.co/lisboncloud/10005',
      atsType: 'lever' as const,
      company: 'Lisbon Cloud Native',
      companyNormalized: 'lisboncloud',
      title: 'Platform Engineer (Kubernetes)',
      track: 'pl_eu_english' as const,
      contractTypesJson: JSON.stringify(['b2b']),
      location: 'Lisbon, Portugal (Remote EU)',
      remotePolicy: 'remote_eu' as const,
      salaryMin: 70000,
      salaryMax: 100000,
      salaryCurrency: 'EUR',
      descriptionMd: `Lisbon Cloud Native is hiring a Platform Engineer to build internal developer platforms.

**Stack:** Kubernetes, Crossplane, ArgoCD, Go, TypeScript

**Requirements:**
- Strong Kubernetes and GitOps experience
- Infrastructure as Code (Terraform, Crossplane)
- B2B contract
- EU timezone, English fluency`,
      dedupHash: 'demo-dedup-lisboncloud-platform-005',
      discoveredAt: now - 4 * day,
    },
  ];

  const sampleJobs = track === 'us_remote' ? usJobs : euJobs;

  for (const job of sampleJobs) {
    await db.insert(jobs).values(job);
  }
}

async function seedSampleEvaluations(db: ReturnType<typeof drizzle>): Promise<void> {
  const allJobs = await db.select().from(jobs).all();

  for (const job of allJobs) {
    // Generate realistic scores based on track
    const baseScore = job.track === 'us_remote' ? 75 : 70;
    const variance = Math.floor(Math.random() * 20) - 10; // -10 to +10
    const score = Math.max(40, Math.min(98, baseScore + variance));

    let verdict: 'pass' | 'borderline' | 'reject';
    if (score >= 70) verdict = 'pass';
    else if (score >= 55) verdict = 'borderline';
    else verdict = 'reject';

    const reasons = verdict === 'reject' ? ['salary_below_minimum', 'contract_type_mismatch'] : [];
    if (verdict === 'borderline') reasons.push('seniority_slightly_low');

    await db.insert(evaluations).values({
      id: ulid(),
      jobId: job.id,
      eligibilityVerdict: verdict,
      disqualificationReasonsJson: JSON.stringify(reasons),
      score,
      rubricJson: JSON.stringify({
        skills: Math.max(50, score + Math.floor(Math.random() * 10) - 5),
        seniority: Math.max(50, score + Math.floor(Math.random() * 10) - 5),
        domain: Math.max(50, score + Math.floor(Math.random() * 10) - 5),
        contractFit: verdict === 'pass' ? 90 : 60,
        timezoneFit: 85,
      }),
      rationale: `Automated evaluation: ${verdict === 'pass' ? 'Strong match' : verdict === 'borderline' ? 'Good match with minor gaps' : 'Does not meet minimum requirements'}. Score: ${score}/100.`,
      evaluatedAt: Date.now() - Math.floor(Math.random() * 7 * 24 * 60 * 60 * 1000),
    });
  }
}

async function seedSampleApplications(db: ReturnType<typeof drizzle>): Promise<void> {
  const allJobs = await db.select().from(jobs).all();
  const evals = await db.select().from(evaluations).all();
  const evalByJob = new Map(evals.map(e => [e.jobId, e]));

  const statuses = [
    'tailored',
    'tailored',
    'applying',
    'applied',
    'no_response',
    'interviewing',
    'offer',
    'rejected',
  ] as const;

  for (const job of allJobs) {
    const evaluation = evalByJob.get(job.id);
    if (!evaluation || evaluation.eligibilityVerdict === 'reject') continue;

    // ~70% chance of having an application for passed jobs
    if (Math.random() > 0.7) continue;

    const statusIndex = Math.floor(Math.random() * statuses.length);
    const status = statuses[statusIndex] as 'discovered' | 'rejected_by_filter' | 'shortlisted' | 'tailored' | 'applying' | 'applied' | 'no_response' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn' | 'needs_review' | 'skipped';

    const appId = ulid();
    const artifactsDir = `data/${job.track === 'us_remote' ? 'example-us' : 'example-eu'}/artifacts/${job.id}`;

    await db.insert(applications).values({
      id: appId,
      jobId: job.id,
      status,
      resumeTypPath: `${artifactsDir}/resume.typ`,
      resumePdfPath: status !== 'tailored' ? `${artifactsDir}/resume.pdf` : null,
      coverLetterPath: `${artifactsDir}/cover-letter.md`,
      factCheckJson: JSON.stringify({ passed: true, issues: [] }),
      submittedAnswersJson: JSON.stringify({}),
      receiptScreenshotPath: status === 'applied' || status === 'interviewing' || status === 'offer' ? `${artifactsDir}/receipt.png` : null,
      needsReviewReason: null,
      needsReviewPayloadJson: JSON.stringify({}),
      notes: status === 'interviewing' ? 'Phone screen scheduled for next week' : status === 'offer' ? 'Offer received, reviewing details' : null,
      appliedAt: status === 'applied' || status === 'no_response' || status === 'interviewing' || status === 'offer' ? Date.now() - Math.floor(Math.random() * 14 * 24 * 60 * 60 * 1000) : null,
      lastEventAt: Date.now() - Math.floor(Math.random() * 7 * 24 * 60 * 60 * 1000),
    });
  }
}

async function seedSampleRuns(db: ReturnType<typeof drizzle>): Promise<void> {
  const modes = ['discover', 'score', 'tailor', 'apply', 'sync_mail', 'full'] as const;

  for (let i = 0; i < 12; i++) {
    const mode = modes[Math.floor(Math.random() * modes.length)] as 'discover' | 'score' | 'tailor' | 'apply' | 'sync_mail' | 'full';
    const finished = Math.random() > 0.1;
    const startedAt = Date.now() - Math.floor(Math.random() * 30 * 24 * 60 * 60 * 1000);

    const stats: Record<string, number> = {};
    switch (mode) {
      case 'discover':
        stats.discovered = Math.floor(Math.random() * 50) + 10;
        stats.inserted = Math.floor(stats.discovered * 0.6);
        stats.byTrack_us_remote = Math.floor(stats.inserted * 0.6);
        stats.byTrack_pl_eu_english = Math.floor(stats.inserted * 0.4);
        break;
      case 'score':
        stats.scored = Math.floor(Math.random() * 30) + 5;
        stats.evaluated = stats.scored;
        break;
      case 'tailor':
        stats.tailored = Math.floor(Math.random() * 10) + 1;
        stats.verified = stats.tailored;
        stats.rendered = stats.tailored;
        stats.coverLetters = stats.tailored;
        break;
      case 'apply':
        stats.applied = Math.floor(Math.random() * 5) + 1;
        break;
      case 'full':
        stats.discovered = Math.floor(Math.random() * 30) + 5;
        stats.inserted = Math.floor(stats.discovered * 0.5);
        stats.scored = stats.inserted;
        stats.tailored = Math.floor(stats.inserted * 0.3);
        stats.applied = Math.floor(stats.tailored * 0.5);
        break;
    }

    await db.insert(runs).values({
      id: ulid(),
      mode,
      dryRun: Math.random() > 0.3,
      startedAt,
      finishedAt: finished ? startedAt + Math.floor(Math.random() * 3600000) : null,
      statsJson: JSON.stringify(stats),
      llmTokensUsed: Math.floor(Math.random() * 50000) + 1000,
      llmCostUsd: Math.random() * 2,
      error: null,
    });
  }
}