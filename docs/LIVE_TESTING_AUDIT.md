# Live Smoke-Testing Audit & Remediation Plan

**Date:** 2026-12-06  
**Scope:** End-to-end review of live smoke testing on the `us` workspace (`discover` → `score` → `tailor`), uncommitted working-tree changes, live SQLite database state, CV parsing, and alignment with [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).  
**Status:** Review & planning only — ready for implementation in a follow-up session.

---

## Executive Summary

Live smoke testing uncovered real runtime gaps that unit tests (with mocked OpenAI responses) did not catch:

1. **Workspace LLM model preferences are bypassed in `tailor` & `generic` apply** — `resume-tailor.ts`, `fact-verifier.ts`, `cover-letter.ts`, and `applier/adapters/generic.ts` call the global `llmSmartCall()` singleton (`openrouter/auto`) instead of `ctx.llm`, silently routing tailoring traffic to unconfigured paid models (e.g., DeepSeek) and ignoring `preferences.yaml`.
2. **Reasoning models + low `maxTokens` + missing schemas caused severe retry storms** — 7 LLM calls per job × up to 4 retries exhausted daily OpenRouter limits and produced frequent empty-content (reasoning-only) or truncated-JSON failures.
3. **Several session fixes were band-aids that weakened guardrails** — removing `response_format: { type: 'json_object' }` globally broke structured-JSON guarantees for object calls, and widening `fact-verifier.ts` `severity` to `z.string().optional()` silently lets non-`'error'` severities pass fact-checking.
4. **Typst template bug fixed, minor polish remaining** — `templates/resume.typ` was missing `#` prefixes and compiled raw Typst code into PDFs; it now compiles to real PDFs under `typst 0.15.1` (two minor template bugs remain).
5. **Live data & CV parsing defects** — `hn_hiring` parsed reply comments and in-office postings as top-scoring US remote jobs (24 of 25 passing jobs with score ≥ 70); `workspaces/us/CV.md` formatting caused corrupted `citizenship` and empty project `technologies`; `cmdTailor`/`cmdApply`/`run` have latent `artifactsDir`, stale-column, and `--dry-run` bugs.

---

## 1. Current Git Working Tree State

**Branch:** `main` (HEAD `364cdb3`, clean against `origin/main` before uncommitted session edits).

### Modified Tracked Files (6)

| File | Uncommitted Changes | Assessment |
|---|---|---|
| `src/core/llm.ts` | Removed `response_format: { type: 'json_object' }` (line 120); added `(completion.choices[0]?.message as any)?.reasoning` check for empty content (line 126). | **Rework:** Restore `json_object` by wrapping array outputs in objects; remove `as any` (ESLint warning); avoid 4x retries on deterministic token-budget errors. |
| `src/matching/scorer.ts` | Bumped `rationale` schema max `500 → 1000` (line 36); explicit JSON schema + example in system prompt (lines 113–115); `maxTokens: 1024 → 4096` (line 119); `.slice(0, 500)` truncation (line 136); added TTY spinner + per-job logging in `scoreBatch` (lines 145–193). | **Mostly good:** Keep spinner, schema prompt, and `maxTokens`; restore error-reason logging on failed jobs (currently only logs `0 (failed)`). |
| `src/tailoring/resume-tailor.ts` | Made optional fields `.nullable().optional()`; removed `.url()` validator on project URLs; bumped `summary` schema max `500 → 1000` + `.slice(0, 500)`; bumped `maxTokens` (exp `4096`, edu/proj/skills `3000`, summary `1500`); added array instructions to prompts; null→undefined coercion and basic `^https?://` check. | **Rework:** Thread `ctx.llm`; wrap array schemas in objects (or consolidate 5 calls → 1–2); add explicit inline JSON schemas to prompts; skip empty `education`/`projects` calls. |
| `src/tailoring/fact-verifier.ts` | Added `exp.endDate !== null` guard in `verifyDates` (line 96); widened `severity` in both `FactCheckResultSchema` (line 21) and `llmVerifyBullets` (line 455) from `z.enum(['error', 'warning'])` to `z.string().optional()`; made `bulletIndex`/`issue` optional. | **Regression:** Keep `endDate !== null` guard, but restore strict `z.enum(['error', 'warning'])` on `FactCheckResultSchema` and normalize LLM severity strings. |
| `src/cli/index.ts` | Added `Scoring N job(s)...` log (line 250); hardcoded `minScore = 70` in `cmdTailor` `findPassed(70)` (lines 323–324); added skip when `existingTailored?.status === 'tailored'` (lines 351–355). | **Needs refinement:** Read `minScore` from preferences / CLI flag; update `applications` artifact columns on re-tailor; fix `artifactsDir` and `--dry-run` bugs. |
| `templates/resume.typ` | Added `#` markup prefixes to main document statements and changed header separators to `" | " + ...`. | **Mostly good:** Compiles cleanly to formatted PDF with `typst 0.15.1`; fix 2 small remaining template edge cases (lines 193, 241). |

### Untracked Files (2)

- `docs/APPLY_CLI_PLAN.md` — Plan for standalone `jobber apply` CLI command (needs refinements noted in Section 6).
- `docs/CV_VALIDATION_PLAN.md` — Plan for `jobber validate-cv` CLI command (needs format-example corrections noted in Section 6).

---

## 2. Critical Code & Architecture Findings

### 2.1 Workspace LLM Preferences Ignored (Root Cause of Unconfigured DeepSeek Usage)

- `src/core/workspace.ts:119-122` builds `ctx.llm = createLLMClient({ fastModel: preferences.llm.fastModel, smartModel: preferences.llm.smartModel })`.
- `src/core/llm.ts:208-231` defines a legacy global singleton `getLLMClient()` with **no overrides**, reading `env.FAST_MODEL` / `env.SMART_MODEL` (`src/core/config.ts:13-14`, both defaulting to `'openrouter/auto'`).

| Caller | File & Lines | Uses | Honors `preferences.yaml`? |
|---|---|---|---|
| `JobScorer` | `src/matching/scorer.ts:111, 199` | `ctx.llm` | **Yes** |
| `syncMail` | `src/tracker/email-sync.ts:271` | `ctx.llm` | **Yes** |
| `tailorResume` (×5 calls) | `src/tailoring/resume-tailor.ts:265,273,281,289,297` | `llmSmartCall` (global) | **NO (`openrouter/auto`)** |
| `verifyTailoredResume` | `src/tailoring/fact-verifier.ts:461` | `llmSmartCall` (global) | **NO (`openrouter/auto`)** |
| `generateCoverLetter` | `src/tailoring/cover-letter.ts:117` | `llmSmartCall` (global) | **NO (`openrouter/auto`)** |
| `GenericAdapter` | `src/applier/adapters/generic.ts:365` | `llmSmartCall` (global) | **NO (`openrouter/auto`)** |

**Additional LLM config / pricing gaps:**
- `preferences.llm.maxTokens` and `preferences.llm.temperature` (`src/core/config.ts:73-74`) are dead config — never wired into `LLMClient` or callers.
- `MODEL_PRICING` (`src/core/llm.ts:33-46`) does not recognize `:free` models (they fall back to `$1.00 / $3.00` per 1M tokens, overstating reported cost) and does not read OpenRouter's returned `usage.cost` when available.
- `tests/tailoring.test.ts` routes all mocked LLM calls through `llmSmartCall()`, so tests never caught the missing `ctx.llm` plumbing.

### 2.2 Fact-Verifier Guardrail Regression & Date Matching Bug (`src/tailoring/fact-verifier.ts`)

1. **Weakened severity check (lines 21, 455, 510–515):**
   - `errors = allIssues.filter(i => i.severity === 'error').length`
   - `warnings = allIssues.filter(i => i.severity === 'warning').length`
   - `passed = allIssues.length - errors - warnings`
   - With `severity: z.string().optional()`, if the LLM outputs `'critical'`, `'high'`, `'major'`, `'Error'`, or omits `severity`, the issue is counted as `passed`, and `passed: errors === 0` evaluates to `true`.
2. **Double-counted `totalChecks` (line 518 vs line 552):**
   - `verifyTailoredResume` computes `totalChecks: allIssues.length + (errors + warnings + passed)` which equals `2 * allIssues.length`. `quickVerifyTailoredResume` (line 552) uses `allIssues.length`.
3. **`verifyDates` rejects `"Present"` / `null` for current roles (lines 93–99):**
   - A current role in the CV (`2025 – Present`) parses to `{ startDate: "2025", endDate: undefined, isCurrent: true }`.
   - When the LLM emits `{ startDate: "2025", endDate: "Present", isCurrent: true }` or `endDate: null`, `verifyDates` fails with `Date range for "Alignerr" does not match CV. Allowed: 2025 – Present`.
   - Note also: `llmVerifyBullets` uses `maxTokens: 2000` (line 467) and doesn't specify the exact JSON schema in its prompt, causing frequent `reasoning only` and missing-field (`bulletIndex`/`issue`/`severity`) failures.

### 2.3 Tailoring & Cover Letter Bottlenecks (`src/tailoring/resume-tailor.ts`, `src/tailoring/cover-letter.ts`)

- **7 LLM calls per job** (5 in `tailorResume` + 1 in `fact-verifier` + 1 in `cover-letter`), multiplied by up to 4 retries each = up to 28 requests per job.
- **Wasted call on empty sections:** `tailorResume` (line 273) calls the LLM for `education` even when `profile.education.length === 0` (same if `profile.projects` is empty).
- **Prompts reference unseen TypeScript/Zod names:** Prompts say `"Return JSON matching the TailoredExperienceEntrySchema array"` without showing the JSON keys, causing missing `technologies`, extra `index` fields, `null`s, and malformed URLs.
- **Cover letter token & length limits (`src/tailoring/cover-letter.ts:118, 123`):** Still hardcoded at `maxTokens: 1000` (too small for reasoning models → empty content) and `markdown: z.string().min(100).max(2000)` (occasionally exceeded, causing Zod failure).
- **Contradictory years of experience (`resume-tailor.ts:240-244`, `cover-letter.ts:59-63`):** Summing `(end - start)` across all 4 experience entries produces `21+ years`, directly contradicting the CV Summary's `12+ years` — reasoning traces showed the LLM burning tokens trying to reconcile the two numbers.

### 2.4 Typst Template Remaining Minor Bugs (`templates/resume.typ`)

- **Line 241:** `text(size: 10pt, style: "italic")["Thesis: " + edu.thesis]` — inside `[...]` content brackets, `"Thesis: " + edu.thesis` renders literally as `"Thesis: " + edu.thesis` instead of evaluating. Should be `[Thesis: #edu.thesis]`.
- **Lines 192–194:** If `c.citizenship` is empty and `c.workAuthorization.us` is non-empty, output begins with a leading `" | "`.

### 2.5 CLI & Lifecycle Inconsistencies (`src/cli/index.ts`)

1. **`--dry-run` safety trap (`src/cli/index.ts:1035, 1042`):**
   - `.option('--dry-run', 'Run in dry-run mode (no real submissions)', false)` gives `options.dryRun` a default of `false`.
   - `options.dryRun ?? ctx.preferences.safety.dryRun` therefore **always evaluates to `false`** when `--dry-run` is omitted, silently overriding `safety.dryRun: true` in `preferences.yaml`!
2. **`artifactsDir` path mismatch (`src/cli/index.ts:379` vs `647`):**
   - `cmdTailor` writes artifacts to `resolve(ctx.paths.artifactsDir, job.id)`.
   - `cmdApply` sets `artifactsDir = resolve(ctx.paths.artifactsDir, app.id)` (ULID ≠ `job.id`), putting adapter screenshots in a different directory and breaking the `resumePdfPath` fallback if null.
3. **Stale columns on re-tailor (`src/cli/index.ts:411-421`):**
   - When an application already exists (e.g., the 17 rows reset to `shortlisted`), `cmdTailor` calls `transitionStatus(existingApp.id, 'tailored', ...)` which updates `status` and logs an event, but does **not** update `resumeTypPath`, `resumePdfPath`, `coverLetterPath`, or `factCheckJson` columns on `applications`.
4. **Application status lifecycle drift:**
   - `docs/ARCHITECTURE.md` & `docs/CLI.md` describe `score` → `shortlisted` → `tailor --shortlisted`, yet `cmdScore` never creates/transitions `applications` to `shortlisted`, `cmdTailor --shortlisted` queries `evaluationsRepo.findPassed(70)` instead of `applications`, and `cmdTailor` creates applications directly in `tailored` status.

---

## 3. Live US Workspace Database & Filesystem State (`data/us/jobber.db`)

- **Jobs:** `167` total (`hn_hiring: 139`, `himalayas: 15`, `remotive: 13`; all `track = us_remote`).
  - **ATS Types:** `generic: 159`, `ashby: 4`, `workday: 2`, `greenhouse: 2`.
- **Evaluations:** `167` evaluated (1:1 with jobs).
  - **Verdicts:** `pass: 82`, `borderline: 77`, `reject: 8`.
  - **Score Buckets:** `0` (12 failed/zero scores), `1–69` (95), `70–74` (16), `75+` (44).
  - **`pass` + `score >= 70`:** `25` jobs (`24` from `hn_hiring`, `1` from `remotive`).
- **Applications:** `17` rows, all currently `status = 'shortlisted'` after the manual reset.
  - **Leftover artifact:** `data/us/artifacts/` still contains **1** directory (`024b6d76-7f7a-48a8-b8e9-b06f18cd97be/`, written by a background `tailor` run that finished right after `rm -rf data/us/artifacts/*`); the other 16 application rows hold stale `resume_pdf_path` / `cover_letter_path` / `fact_check_json` values pointing to deleted files.
- **Runs history:** Last 10 runs were `tailor` runs (`dry_run: 0`), consuming 71K–120K tokens ($0.15–$0.26 reported) per run with recurring reasoning-only, truncated-JSON, and Alignerr fact-check failures.

### Severe `hn_hiring` Discovery Quality & Eligibility Gaps

24 of the 25 jobs qualifying for `tailor --shortlisted` came from `hn_hiring`, and many are malformed or non-remote:
- Reply comments parsed as companies/jobs: `"Software Engineer @ Thank you!"`, `"Software Engineer @ I think you"`, `"Software Engineer @ Hey! Just sent"`, `"Software Engineer @ Interested in the"`.
- Broken field splitting: `"$300,000 @ Backed by Sequoia Capital, Peregrine ... | In-office 4 days | $175,000"`, `"https://www.sentilink.com/ @ SentiLink"`, `"Remote (US, Canada) @ Nova Credit"`, `"Full Time @ Bantor"`, `"LegalTech @ Sustaind"`, `"Seattle, LA @ Small company"`.
- In-office roles passing eligibility: `"In-office 4 days"` and `"(In-Person)"` were not rejected because `src/matching/eligibility.ts` only matches `/on\s*[- ]?site\s+(in|required)/i` (not `in-office` / `in-person`).
- 159/167 jobs have `ats_type: generic` (only 8 map to structured ATS types: `ashby: 4`, `workday: 2`, `greenhouse: 2`) — partly because several ATS/board providers failed during `discover` and were disabled.

---

## 4. `workspaces/us/CV.md` & `src/core/profile-parser.ts` Findings

`parseCV('workspaces/us/CV.md')` passes Zod validation, but produces two silent parsing bugs:

1. **Corrupted `contact.citizenship` (`src/core/profile-parser.ts:228-232`):**
   - Parsed as `["US", "Work Auth: US (1099 / C2C / B2B / EOR / W2)"]` (which rendered directly into the PDF header).
   - Cause: `CV.md` line 7 uses `&` between `Citizenship:` and `Work Auth:`; the parser regex `/Citizenship:\s*\*?\*?([^|*]+)/i` captures up to `|` and splits on `&`. The expected separator between Citizenship and Work Auth is `|`.
2. **Empty `projects[*].technologies` (`src/core/profile-parser.ts:485-497`):**
   - All 5 projects parsed with `technologies: []`.
   - Cause: `CV.md` places URL and `| Tech1, Tech2` on the same line, and `parseProjects()` hits `urlMatch` → `continue;` before checking for `|`. Putting `Description | Tech1, Tech2` on one line and the URL on its own line (or fixing `parseProjects` to parse both) fixes this.

---

## 5. Test Suite & Stray Workspace Findings

- **Stray directories & DB files:** Leftover artifacts/workspaces on disk include `data/jobber.db` (`-shm`/`-wal`), `data/example-eu/`, `data/example-us/`, `data/test-artifacts/`, `data/test-server-integration/`, `data/test-ws/`, and `workspaces/test-server-integration/`. The stray `workspaces/test-server-integration/` workspace causes `SqliteError: no such table: jobs` stderr noise during `tests/e2e.test.ts`.
- **4 failures in `tests/coverage-boost.test.ts` (lines 519–719):** The repository tests create a fresh SQLite DB (or hit the default `data/jobber.db` singleton) without running Drizzle migrations first, failing with `SqliteError: no such table: jobs` at lines 568, 603, 648, and 685. Using `openDb()` (which applies migrations automatically) or running migrations in `beforeEach()` resolves all 4 failures.

---

## 6. Refinements Needed for Existing Plan Docs

- **`docs/APPLY_CLI_PLAN.md`:**
  - Instantiate `createRepositories(ctx.db, ctx.sqlite)` once instead of twice.
  - Wrap `cmdApply` in `try/catch` and call `recordRunFinish(...)` (matching `cmdScore` / `cmdTailor`).
  - Fix the `--dry-run` default trap (omit default `false` on the option or use `--live` / explicit boolean resolution so `preferences.safety.dryRun: true` is respected).
  - Align `artifactsDir` between `cmdTailor` (`job.id`) and `cmdApply` (`app.id`).
- **`docs/CV_VALIDATION_PLAN.md`:**
  - Fix the documented CV example format (`|` separator between `Citizenship:` and `Work Auth:`; URL on a separate line from `Description | Tech1, Tech2`).
  - Add non-fatal warnings in `validate-cv` output for common silent issues (empty `projects[*].technologies`, empty `education`, `Work Auth:` leaked into `citizenship`, contradictory summary vs experience span).

---

## 7. User Observations, Product Improvements & Additional Suggestions

### 7.1 Resume Work-Authorization De-emphasis
- **Observed:** Tailored PDFs rendered repetitive, robotic work-auth text: `Citizenship: US, Work Auth: US (1099 / C2C / B2B / EOR / W2) | US Work Auth: 1099, C2C, B2B, EOR, W2` (compounded by the `CV.md` `&` parsing bug and `templates/resume.typ:192-194` printing both fields).
- **Plan:**
  - Add an optional human-readable display field in `preferences.yaml` (e.g. `identity.workAuthSummary: "US citizen (open to 1099, C2C, flexible W2)"`), falling back to a concise formatted line only if explicitly desired.
  - Update `templates/resume.typ` to render this single understated line once (never duplicating citizenship + work auth lists).

### 7.2 Cover Letters: Natural Language, No Headers, Include GitHub Portfolio
- **Observed:**
  1. Cover letters never mention relevant GitHub portfolio projects. **Root cause:** `src/tailoring/cover-letter.ts:77-88` does not pass `profile.projects` or `profile.contact.github` into `buildCoverLetterPrompt()`, while Grounding Rule #1 forbids referencing anything not in the prompt.
  2. Cover letters sometimes emit formal metadata headers (`Date:`, `Re:`, job title, work authorization block). **Root cause:** `src/tailoring/cover-letter.ts:92` explicitly requests `"Markdown with proper business letter structure"`.
- **Plan:**
  - Pass the selected `tailoredResume.projects` (name, description, technologies, URL) and `profile.contact.github` into `generateCoverLetter()` so the cover letter aligns with the exact projects/roles emphasized in the tailored resume.
  - Instruct the LLM to weave 1–2 relevant portfolio pieces naturally into the body paragraphs when relevant to the role.
  - Replace `"proper business letter structure"` with explicit natural-language instructions: start directly with `"Dear Hiring Team,"` (or `"Hi <Company> team,"`), zero metadata headers (`Date:`, `Re:`, `Subject:`, `Work Authorization:`, or `#` headings), and add a deterministic post-processor to strip any accidental pre-greeting header block.

### 7.3 Optional "Announce Jobber" Footer (`announceJobber` Flag)
- **Requirement:** Append a clean last-line footer on both tailored resumes and cover letters noting that the role was found, tailored, and submitted by the candidate's autonomous job application bot, with a link to the Jobber GitHub repository — gated by a `preferences.yaml` flag (e.g. `tailoring.announceJobber: true`, default `false` in committed `example-*` templates, plus optional `tailoring.announceJobberUrl` / `tailoring.announceJobberText`).
- **Plan:**
  - **Cover letters:** Append deterministically in `src/tailoring/cover-letter.ts` *after* LLM generation and verification (guarantees exact copy, valid link, zero hallucination, and no false positives in `verifyCoverLetter()`).
  - **Resumes:** Pass `announceJobber` (and URL/text) into `resume-data` in `src/tailoring/typst-renderer.ts` and render a subtle muted footer in `templates/resume.typ` (via `#set page(footer: ...)` or bottom-aligned muted caption so it doesn't crowd the body).

### 7.4 Discovery Providers Audit (API Shape Mismatches & Untested Sources)
- **Observed:** `hn_hiring`, `remotive`, and `himalayas` return jobs, while `greenhouse`, `lever`, `ashby` (enabled in `us` via SearXNG) returned `0` jobs in `data/us/jobber.db`, and `weworkremotely`, `dice`, `justjoin`, `nofluffjobs`, `linkedin`, `indeed` are disabled or untested live.
- **Plan:**
  - Add a `--dry-run` / `--inspect` flag to `jobber discover --source <name>` that fetches a small sample and prints raw count + normalized fields (`title`, `company`, `atsType`, `applyUrl`) without writing to SQLite — makes diagnosing API shape mismatches fast and clean.
  - **Prioritize Greenhouse, Lever, and Ashby discovery first:** Dedicated ATS applier adapters already exist for these three, whereas 159/167 current jobs are `ats_type: generic`.
  - Live-verify and update `weworkremotely` (RSS schema), `dice`, `justjoin`, and `nofluffjobs` one by one, capturing anonymized response fixtures in unit tests.

### 7.5 Full Workspace-First Architecture (Remove Legacy Non-Workspace Paths)
- **Observed:** Legacy non-workspace config, DB, and CLI defaults remain throughout the codebase and actively caused multiple bugs in this session (`openrouter/auto` DeepSeek spend, stray `data/jobber.db`, 4 failing `coverage-boost.test.ts` tests). Users will want multiple workspaces both for **different roles in the same locale** (e.g. `us-frontend`, `us-ai`) and **the same role across different locales** (e.g. `us-frontend`, `eu-frontend`).
- **Legacy code to remove:**
  - `src/core/config.ts`: Remove root `DATABASE_PATH`, `profile/preferences.yaml` default loader, and global `FAST_MODEL`/`SMART_MODEL`/`IMAP_*` fallback ambiguity where workspace config should own it.
  - `src/core/profile-parser.ts`: Remove `profile/CV.md` default fallback and module-level `cachedProfile` singleton.
  - `src/core/llm.ts`: Remove or deprecate global `getLLMClient()`, `llmCall()`, `llmFastCall()`, `llmSmartCall()` singletons in favor of passing `ctx.llm`.
  - `src/core/db/index.ts` & `src/core/db/repositories.ts`: Remove legacy `getDb()` and global `jobsRepo` / `evaluationsRepo` / `applicationsRepo` / `applicationEventsRepo` singletons (all callers must use `createRepositories(ctx.db, ctx.sqlite)`).
  - `src/tailoring/typst-renderer.ts`: Remove `data/artifacts` root default fallback.
- **Additional multi-workspace schema suggestion:**
  - Decouple workspace config from the hardcoded two-track structure (`tracks.us_remote` + `tracks.pl_eu_english`) so each workspace defines its own clean targeting criteria (locale/region, target titles, contract types, `minScore`, `w2Policy`, `excludeKeywords`) without needing a dummy disabled track.
  - Optionally support `workspace.cvPath` (relative path, e.g. `../shared/CV.md`) so multiple role-focused workspaces in the same locale can share one canonical `CV.md` without duplicating edits, while keeping `preferences.yaml`, DB, and artifacts 100% isolated.

### 7.6 Additional High-Leverage Suggestions
- **Run `checkEligibility()` *before* LLM scoring (`src/cli/index.ts` `cmdScore`):** Currently `score` pays for an LLM call on every job, even jobs that deterministic eligibility immediately rejects. Filter `reject` jobs first and skip LLM scoring on them to cut token burn immediately.
- **Add `jobber jobs` / `jobber inspect <jobId>` CLI commands:** A quick read-only table listing (`--min-score`, `--verdict`, `--status`, `--ats`) and single-job detail view (rationale, eligibility reasons, artifact paths) makes manual smoke-testing much faster than ad-hoc SQLite queries.
- **Clean up `data/us/` before next smoke test:** Delete leftover `data/us/artifacts/024b6d76-7f7a-48a8-b8e9-b06f18cd97be/`, null out stale artifact paths on the 17 reset `shortlisted` applications, and purge malformed `hn_hiring` rows once `hn-hiring.ts` is hardened.

---

## 8. Prioritized Remediation Roadmap (Next Session)

### Phase 1 — LLM Wiring, Cost Control & Reliability (Do First)
1. **Eliminate global LLM singletons:** Thread `ctx.llm` into `tailorResume`, `verifyTailoredResume`, `generateCoverLetter`, and `GenericAdapter` so `preferences.yaml` is strictly honored (zero surprise `openrouter/auto` / DeepSeek spend).
2. **Wire `preferences.llm` config & cost tracking:** Pass `maxTokens`/`temperature` (and optional OpenRouter `reasoning` control, e.g. disabling reasoning for structured JSON steps) into `LLMClient`; treat `:free` pricing as `$0.00` and prefer OpenRouter's returned `usage.cost`.
3. **Restore `response_format: { type: 'json_object' }`:** Wrap array schemas (`experience`, `education`, `projects`) in JSON objects, include explicit inline JSON schemas in every prompt, remove the `as any` cast in `src/core/llm.ts`, and avoid 4x retries on deterministic token-truncation / reasoning-only failures.
4. **Cut LLM calls per tailored job (7 → 2–3):** Skip empty sections (`education: []`, `projects: []`), consider consolidating `tailorResume` into 1 structured call, and run deterministic `checkEligibility()` *before* LLM scoring in `cmdScore`.
5. **Fix `cover-letter.ts` & `fact-verifier.ts` token budgets:** Bump `maxTokens` and align length limits with truncation/buffer.

### Phase 2 — Resume/Cover-Letter Quality, Guardrails & Legacy Cleanup
6. **Restore `fact-verifier.ts` guardrails:** Restore strict `severity: z.enum(['error', 'warning'])` with normalization of LLM severities, explicit JSON schema in `llmVerifyBullets`, accept `"Present"` / `null` / `undefined` in `verifyDates` for `isCurrent` roles, and fix the `totalChecks` double-count.
7. **Upgrade resume & cover letter output:**
   - Replace repetitive work-auth header with single human-readable `identity.workAuthSummary` in `templates/resume.typ` (plus fix `[Thesis: #edu.thesis]` and leading separator).
   - Pass `tailoredResume.projects` + GitHub URL into `generateCoverLetter()`, remove business-letter headers, and enforce natural-language output.
   - Add `tailoring.announceJobber` footer to both Typst resumes and cover letters (appended deterministically in code/template).
8. **Fix CV parsing & years-of-experience:** Fix `workspaces/us/CV.md` + harden `profile-parser.ts` (`citizenship` separator and URL + `| tech` on one line), and reconcile the `12+` vs `21+` years calculation.
9. **Remove legacy non-workspace code & fix tests:** Remove legacy `profile/*`, global `getDb()` / global repos / global `getLLMClient()`, clean up stray `data/*` & `workspaces/test-server-integration`, fix the 4 `tests/coverage-boost.test.ts` failures, and update `cmdTailor` to read `minScore` from preferences and update `applications` artifact columns on re-tailor.

### Phase 3 — Standalone CLI Tooling for Manual Workflow Verification
10. Implement `jobber validate-cv` (per refined `docs/CV_VALIDATION_PLAN.md`, including non-fatal warnings).
11. Implement standalone `jobber apply` (per refined `docs/APPLY_CLI_PLAN.md`), fixing the `--dry-run` override trap in `run` and the `<job.id>` vs `<app.id>` `artifactsDir` mismatch.
12. Add `jobber jobs` / `jobber inspect <jobId>` read-only CLI helpers for manual pipeline inspection.

### Phase 4 — Discovery Quality & Disabled Providers
13. Harden `src/discovery/sources/hn-hiring.ts` (filter reply/non-posting comments, tighten company/title parsing) and add `in-office` / `in-person` rejection patterns to `src/matching/eligibility.ts`.
14. Add `jobber discover --source <name> --dry-run` inspection mode and debug/fix Greenhouse, Lever, Ashby (SearXNG), WeWorkRemotely, Dice, JustJoin, and NoFluffJobs with real fixture tests.
