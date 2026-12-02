# Jobber — Architecture & Implementation Blueprint

> Single source of truth for building **Jobber**, a self-contained, local-first autonomous job application agent.

---

## 1. Design Principles

1. **Self-Contained & Portable:** Zero runtime dependency on external orchestrators (no Hermes, no Multica runtime coupling, no cloud DB). Clones cleanly, runs locally via Node 26 + SQLite + local `typst` + local `camofox-browser` + local `SearXNG`.
2. **Two-Track Cross-Border Intelligence:** Explicitly models a US citizen residing in Krakow, Poland (`Europe/Warsaw`), working in English, invoicing via a Polish sole proprietorship (**JDG / B2B**), willing to overlap US timezones:
   - **Track A (`us_remote`):** US-based companies open to 1099, C2C, international B2B (invoicing via Polish JDG), EOR (Deel/Remote/Oyster), or W2 permitting work from outside the US. Automatically rejects US security clearance, ITAR/EAR physical US residency, and strict "must reside in [US states]" W2 nexus clauses.
   - **Track B (`pl_eu_english`):** English-speaking tech roles in Krakow (hybrid/onsite) or Poland/EU remote, preferring B2B (JDG) contracts. Automatically rejects roles requiring fluent Polish.
3. **Grounded Tailoring (Zero Hallucination):** Every tailored resume and cover letter is derived strictly from `profile/CV.md` and verified by a deterministic + LLM fact-check pass that blocks fabricated employers, dates, titles, degrees, or unlisted skills.
4. **Safe Autonomy:** Every ATS adapter supports `--dry-run` (fills forms, captures screenshot, stops before Submit). Autonomous mode enforces daily caps, per-company cooldowns, minimum fit-score thresholds, and automatic escalation to `needs_review` on CAPTCHAs, login walls, or unknown required screening questions.
5. **Isolated Email Ownership:** Uses a dedicated mailbox on a private Mail-in-a-Box server via IMAP (`imapflow`) for ATS confirmations, rejections, interview invites, and ATS verification codes. Legacy Gmail accounts (LinkedIn/Indeed/Dice) stay isolated behind selective Gmail forwarding rules—zero Gmail credentials in `jobber`.

---

## 2. Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Runtime & Language | TypeScript (Node 26, ESM) | Strict mode (`"strict": true`), `tsx` for dev |
| Database | SQLite (`better-sqlite3` + `drizzle-orm`) | Stored at `data/jobber.db`, WAL mode enabled |
| Validation | `zod` | Config, preferences, LLM JSON outputs, API payloads |
| LLM Client | OpenAI-compatible SDK (`openai`) | Default: **OpenRouter** (`OPENROUTER_API_KEY`); supports `fastModel` (scoring/classification) + `smartModel` (tailoring/forms) |
| Resume PDF | Local `typst` CLI (Apache-2.0) | Offline binary; compiles structured JSON → `.typ` → ATS-clean `.pdf` |
| Search & Browser | Local `SearXNG` (`:8080`) + `camofox-browser` (`:9377`) | Stealth Firefox with ARIA snapshots & screenshots |
| Email Sync | `imapflow` + `mailparser` | Read-only IMAP polling on Mail-in-a-Box |
| Backend API | `fastify` (or `hono`) | Serves `/api/*` + built static `web/dist` on `http://localhost:3456` |
| Frontend Dashboard | React + Vite + Tailwind CSS | Local Kanban/Table, Artifact Inspector (PDF preview), Review Queue |
| Testing | `vitest` | Unit tests for parsers, eligibility, dedup, verifier, adapters (mocked) |

---

## 3. Repository Layout

```text
jobber/
├── docs/
│   ├── ARCHITECTURE.md              # This file
│   └── EMAIL_SETUP.md               # Mail-in-a-Box + Gmail forwarding filter guide (Phase 5)
├── profile/                         # Personal files gitignored; *.example committed
│   ├── CV.md.example
│   └── preferences.yaml.example
├── templates/
│   └── resume.typ                   # ATS-safe single-column Typst template
├── src/
│   ├── core/
│   │   ├── config.ts                # Env + YAML loader (Zod-validated)
│   │   ├── llm.ts                   # OpenRouter/OpenAI-compatible structured JSON client + cost logging
│   │   ├── profile-parser.ts        # Parses CV.md into structured CandidateProfile
│   │   └── db/
│   │       ├── index.ts             # SQLite connection + WAL setup
│   │       ├── schema.ts            # Drizzle schema
│   │       └── repositories.ts      # Typed CRUD & state-transition helpers
│   ├── discovery/
│   │   ├── types.ts                 # JobSource interface & RawJobPosting
│   │   ├── registry.ts              # Runs enabled sources, normalizes & persists
│   │   ├── deduplicator.ts          # Canonical URL + fuzzy (company, title) dedup
│   │   └── sources/
│   │       ├── justjoin.ts          # Track B: JustJoin.it
│   │       ├── nofluffjobs.ts       # Track B: NoFluffJobs
│   │       ├── ats-searxng.ts       # Track A: Greenhouse / Lever / Ashby via SearXNG + public APIs
│   │       ├── hn-hiring.ts         # Track A: HN "Who is Hiring" (Algolia API)
│   │       ├── remote-feeds.ts      # Track A: Remotive, We Work Remotely, Himalayas
│   │       ├── dice.ts              # Track A: Dice (C2C / 1099 / contract)
│   │       └── camofox-boards.ts    # LinkedIn & Indeed discovery (extracts external ATS URLs)
│   ├── matching/
│   │   ├── eligibility.ts           # Deterministic Track A/B eligibility filter
│   │   └── scorer.ts                # Rubric-based fit scoring (0–100) + rationale
│   ├── tailoring/
│   │   ├── resume-tailor.ts         # Grounded resume tailoring from CV.md
│   │   ├── fact-verifier.ts         # Blocks fabricated employers/dates/skills
│   │   ├── typst-renderer.ts        # Renders TailoredResume -> .typ -> .pdf
│   │   └── cover-letter.ts          # Role-specific cover letter generator
│   ├── applier/
│   │   ├── camofox-client.ts        # Typed HTTP client for localhost:9377
│   │   ├── form-engine.ts           # Maps ARIA snapshot fields -> profile / qa_memory / LLM
│   │   ├── safety.ts                # Daily cap, per-company cooldown, dry-run, CAPTCHA detection
│   │   └── adapters/
│   │       ├── types.ts             # AtsAdapter interface
│   │       ├── greenhouse.ts
│   │       ├── lever.ts
│   │       ├── ashby.ts
│   │       ├── justjoin.ts
│   │       ├── nofluffjobs.ts
│   │       ├── dice.ts
│   │       └── generic.ts           # LLM-guided fallback
│   ├── tracker/
│   │   ├── email-sync.ts            # Mail-in-a-Box IMAP polling + email classifier
│   │   ├── otp-reader.ts            # Fetches ATS verification codes via IMAP
│   │   └── stale-monitor.ts         # Marks no_response after N days
│   ├── server/
│   │   ├── index.ts                 # HTTP API + static web dashboard server
│   │   └── routes/                  # jobs, applications, review-queue, runs, artifacts
│   └── cli/
│       └── index.ts                 # CLI entrypoint (`jobber discover|score|tailor|apply|sync-mail|run|serve`)
├── web/                             # React + Vite + Tailwind dashboard
├── data/                            # Gitignored runtime state (jobber.db + artifacts/<job-id>/)
└── tests/
```

---

## 4. Database Schema (Drizzle / SQLite)

### Tables
1. **`jobs`**
   - `id` (text PK, ULID/UUID)
   - `source` (text: `justjoin`, `nofluffjobs`, `greenhouse`, `lever`, `ashby`, `hn_hiring`, `remotive`, `wwr`, `himalayas`, `dice`, `linkedin`, `indeed`)
   - `externalId` (text, nullable)
   - `url` (text, not null)
   - `applyUrl` (text, not null)
   - `atsType` (text: `greenhouse`, `lever`, `ashby`, `justjoin`, `nofluffjobs`, `dice`, `workday`, `linkedin_easy`, `generic`)
   - `company` (text, not null)
   - `companyNormalized` (text, not null, indexed)
   - `title` (text, not null)
   - `track` (text: `us_remote` | `pl_eu_english`)
   - `contractTypesJson` (text JSON array: `["b2b","1099","c2c","eor","w2","uop"]`)
   - `location` (text)
   - `remotePolicy` (text: `remote_global` | `remote_us` | `remote_eu` | `remote_pl` | `hybrid` | `onsite` | `unknown`)
   - `salaryMin` / `salaryMax` (integer, nullable), `salaryCurrency` (text, nullable)
   - `descriptionMd` (text, not null)
   - `dedupHash` (text, unique, not null)
   - `discoveredAt` (integer unix ms, not null)

2. **`evaluations`**
   - `id` (text PK)
   - `jobId` (text FK → `jobs.id`, unique)
   - `eligibilityVerdict` (text: `pass` | `borderline` | `reject`)
   - `disqualificationReasonsJson` (text JSON array)
   - `score` (integer 0–100)
   - `rubricJson` (text JSON: `{ skills, seniority, domain, contractFit, timezoneFit }`)
   - `rationale` (text)
   - `evaluatedAt` (integer unix ms)

3. **`applications`**
   - `id` (text PK)
   - `jobId` (text FK → `jobs.id`, unique)
   - `status` (text enum — see State Machine below)
   - `resumeTypPath` (text, nullable)
   - `resumePdfPath` (text, nullable)
   - `coverLetterPath` (text, nullable)
   - `factCheckJson` (text, nullable)
   - `submittedAnswersJson` (text, nullable)
   - `receiptScreenshotPath` (text, nullable)
   - `needsReviewReason` (text, nullable)
   - `needsReviewPayloadJson` (text, nullable — screenshot path + unanswered fields)
   - `notes` (text, nullable)
   - `appliedAt` (integer unix ms, nullable)
   - `lastEventAt` (integer unix ms, not null)

4. **`applicationEvents`**
   - `id` (text PK)
   - `applicationId` (text FK → `applications.id`)
   - `eventType` (text: `status_changed` | `tailored` | `apply_attempt` | `needs_review` | `email_received` | `note_added` | `error`)
   - `source` (text: `pipeline` | `applier` | `email_sync` | `user`)
   - `payloadJson` (text)
   - `createdAt` (integer unix ms)

5. **`emails`**
   - `id` (text PK)
   - `imapUid` (integer, unique)
   - `messageId` (text, unique)
   - `fromAddress` (text)
   - `subject` (text)
   - `receivedAt` (integer unix ms)
   - `classification` (text: `confirmation` | `assessment` | `interview_invite` | `rejection` | `recruiter_reply` | `otp` | `other`)
   - `matchedApplicationId` (text FK → `applications.id`, nullable)
   - `summary` (text)

6. **`qaMemory`**
   - `id` (text PK)
   - `questionPattern` (text, not null)
   - `normalizedKey` (text, unique)
   - `answer` (text, not null)
   - `source` (text: `preferences` | `user_review`)
   - `updatedAt` (integer unix ms)

7. **`runs`**
   - `id` (text PK)
   - `mode` (text: `discover` | `score` | `tailor` | `apply` | `sync_mail` | `full`)
   - `dryRun` (integer boolean)
   - `startedAt` (integer unix ms)
   - `finishedAt` (integer unix ms, nullable)
   - `statsJson` (text)
   - `llmTokensUsed` (integer, default 0)
   - `llmCostUsd` (real, default 0)
   - `error` (text, nullable)

### Application State Machine
```text
discovered → rejected_by_filter
           → shortlisted → tailored → applying → applied ──→ no_response
                                               │          ├──→ interviewing → offer
                                               │          ├──→ rejected
                                               │          └──→ withdrawn
                                               └──→ needs_review
                                                        └──→ applying | applied | skipped
```

---

## 5. Core Interfaces

```ts
export interface JobSource {
  readonly name: string;
  readonly track: 'us_remote' | 'pl_eu_english' | 'both';
  discover(prefs: Preferences): Promise<RawJobPosting[]>;
}

export interface AtsAdapter {
  readonly atsType: string;
  canHandle(url: string): boolean;
  apply(ctx: ApplyContext): Promise<ApplyResult>;
}

export type ApplyResult =
  | { outcome: 'applied'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'dry_run_ok'; receiptScreenshotPath: string; submittedAnswers: Record<string, string> }
  | { outcome: 'needs_review'; reason: string; screenshotPath?: string; pendingQuestions?: PendingQuestion[] }
  | { outcome: 'failed'; error: string };
```

---

## 6. Safety Rails & Verification

- **Per-adapter dry-run:** Default `dryRun: true` in `preferences.yaml` until each adapter is verified via screenshot inspection.
- **Rate limits:** Configurable `maxApplicationsPerDay` (default `10`), `companyCooldownDays` (default `30`), and score thresholds (`autoApplyMinScore: 75`, `reviewMinScore: 60`).
- **Fact-verification gate:** Tailored resume JSON must pass `fact-verifier.ts` (all employer names, date ranges, degrees, and core skills must trace back to `profile/CV.md`) before `typst compile` runs.
- **No silent bad submits:** CAPTCHAs, login walls, or required screening questions not answerable from `preferences.yaml` / `qa_memory` immediately transition the application to `needs_review` with a screenshot and structured pending questions for the web dashboard.
