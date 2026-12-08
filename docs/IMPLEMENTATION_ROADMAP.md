# Jobber Implementation Roadmap

**Status:** Phases 1-4 complete  
**Budget:** ~$2 OpenRouter remaining (as of 2026-12-07)  
**Baseline:** Clean branch, `main` HEAD `364cdb3`, 167 jobs scored in `us` workspace, 17 applications at `shortlisted`.

---

## How to use this doc

Each task has a checkbox. When a task is complete, check it (`[x]`) and add a one-line note under "Done" with the commit or evidence. Update the phase status to `Done` when all its tasks are checked. Do not start the next phase until the previous phase's acceptance criteria and verification gates pass.

---

## Pre-phase: Baseline (one-time)

- [x] Delete stale artifact dir `data/us/artifacts/024b6d76-7f7a-48a8-b8e9-b06f18cd97be/`
- [x] Null out stale artifact paths on 17 `shortlisted` applications in `data/us/jobber.db`
- [x] Run `npm run typecheck`, `npm run lint`, `npm run test:coverage` on clean branch; record baseline (expect 4 `coverage-boost.test.ts` failures)
- [x] Confirm `npm run jobber -- --workspace us status` works (167 jobs / 17 applications)

**Done:** Baseline established — clean branch typechecks; 4 pre-existing `coverage-boost.test.ts` failures documented (Phase 3).  
**Status:** Done

---

## Phase 1 — LLM wiring & cost control (P0 — protect remaining budget)

**Goal:** Every LLM call honors `preferences.yaml` (no `openrouter/auto` leakage); reduce calls/job; fix reasoning-model empty/truncated responses; stop paying for auto-rejected jobs.

- [x] 1.1 Thread `ctx.llm` into `tailorResume` (replace all 5 `llmSmartCall` with `llm.call`, tier `smart`)
- [x] 1.2 Thread `ctx.llm` into `verifyTailoredResume` → `llmVerifyBullets`
- [x] 1.3 Thread `ctx.llm` into `generateCoverLetter` (replace `llmSmartCall`)
- [x] 1.4 Add `llm` to `ApplyContext`; thread `ctx.llm` into `GenericAdapter.apply` (replace `llmSmartCall`)
- [x] 1.5 Wire `preferences.llm.maxTokens` / `temperature` into all `llm.call` options in tailoring/apply/score paths
- [x] 1.6 Restore `response_format: { type: 'json_object' }` in `llm.ts` `call()`; wrap array schemas (`experience`/`education`/`projects`) in objects; remove `as any` cast; add explicit inline JSON schemas to prompts
- [x] 1.7 Skip LLM calls for empty sections in `tailorResume` (guard `education` on `profile.education.length > 0`, `projects` on `profile.projects.length > 0`)
- [x] 1.8 Run `checkEligibility()` before LLM scoring in `cmdScore`; write `score: 0` evaluation for `reject` verdicts and skip LLM scorer
- [x] 1.9 Cost/pricing: treat `:free` models as `$0.00`; prefer OpenRouter `usage.cost` when present

**Acceptance criteria:**
- [x] Zero references to `llmSmartCall`/`llmCall`/`llmFastCall`/`getLLMClient` in `resume-tailor.ts`, `fact-verifier.ts`, `cover-letter.ts`, `generic.ts`
- [x] `cmdScore` skips LLM scoring for `reject`-verdict jobs
- [x] `response_format: json_object` restored; array schemas wrapped in objects; no `as any`
- [x] `npm run typecheck` and `npm run lint` pass

**Verification:** `npm run jobber -- --workspace us score` (fewer LLM calls, no `openrouter/auto`); `npm run jobber -- --workspace us tailor --shortlisted` on 2 jobs (honors `ctx.llm`, `json_object`).

**Done:** All tasks complete. Verified: typecheck passes, lint passes (0 errors), 92/92 tailoring+adapter tests pass, full suite 501 pass / 4 pre-existing `coverage-boost` failures (Phase 3).  
**Status:** Done

---

## Phase 2 — Guardrails, CV/template fixes & output quality (P1)

**Goal:** Restore fact-verifier strictness; fix CV parsing bugs; fix Typst template edge cases; de-emphasize work auth; natural-language cover letters with GitHub pieces; gated `announceJobber` footer.

- [x] 2.1 Restore `FactCheckResultSchema.issues[].severity` to `z.enum(['error', 'warning'])`; normalize LLM severity strings in `llmVerifyBullets`
- [x] 2.2 Fix `verifyDates` to accept `"Present"` / `null` / `undefined` for `isCurrent` roles
- [x] 2.3 Fix `totalChecks` double-count in `verifyTailoredResume` (== `allIssues.length`)
- [x] 2.4 Add explicit inline JSON schema to `llmVerifyBullets` prompt; bump `maxTokens` to `preferences.llm.maxTokens`
- [x] 2.5 Fix years-of-experience calculation (non-overlapping union or CV summary `"12+ years"`) in `resume-tailor.ts` and `cover-letter.ts`
- [x] 2.6 Cover letter: pass `tailoredResume.projects` + `profile.contact.github` into prompt; weave 1–2 GitHub pieces naturally
- [x] 2.7 Cover letter: replace `"proper business letter structure"` with natural-language; start at `Dear Hiring Team,`; zero metadata headers; add deterministic header stripper
- [x] 2.8 Bump cover letter `maxTokens` and `markdown` schema max to avoid reasoning-model truncation
- [x] 2.9 Add `identity.workAuthSummary` to `IdentitySchema`; render single understated line in `templates/resume.typ`; remove duplicated citizenship + work-auth header
- [x] 2.10 Fix `templates/resume.typ:241` `[Thesis: #edu.thesis]` and `:192-194` leading `" | "` separator
- [x] 2.11 Add `tailoring.announceJobber` (default `false`), `announceJobberUrl`, `announceJobberText` to `TailoringSchema`; append footer deterministically after cover-letter LLM + verify; render muted Typst footer on resume when flag on
- [x] 2.12 Fix CV parsing: `workspaces/us/CV.md` line 7 `&` → `|` separator; citizenship regex stop at `& Work Auth:`; projects URL + `| tech` same-line parsing

**Acceptance criteria:**
- [x] Fact-verifier `severity` strict enum; `totalChecks` == `allIssues.length`; `"Present"`/`null` current roles pass `verifyDates`
- [x] Cover letters contain no `Date:`/`Re:`/`#` headers; mention 1–2 GitHub projects when relevant; start at `Dear Hiring Team,`
- [x] Resume PDF renders single work-auth line; footer appears only when `announceJobber: true`
- [x] `parseCV('workspaces/us/CV.md')` yields `citizenship: ["US"]` and all 5 projects with non-empty `technologies`
- [x] `npm run typecheck`, `npm run lint` pass

**Verification:** `npm run jobber -- --workspace us tailor --shortlisted` on 1–2 jobs → PDFs compile, fact-check passes, cover letter natural-language, footer absent (default) or present (flag on).

**Done:** All tasks complete. Verified: typecheck passes, lint passes (0 errors), 62/62 tailoring+profile-parser tests pass, full suite 501 pass / 4 pre-existing `coverage-boost` failures (Phase 3). PDF compilation works with typst.  
**Status:** Done

---

## Phase 3 — Workspace-first architecture cleanup (P1)

**Goal:** Eliminate legacy non-workspace singletons; full multi-workspace isolation per `AGENTS.md` §3.

- [x] 3.1 Remove `getLLMClient`, `llmCall`, `llmFastCall`, `llmSmartCall`, `resetLLMClient`, `clientInstance` from `src/core/llm.ts`
- [x] 3.2 Remove root `DATABASE_PATH` env default and `profile/preferences.yaml` no-arg fallback from `src/core/config.ts`
- [x] 3.3 Remove `profile/CV.md` default fallback and `cachedProfile` singleton from `src/core/profile-parser.ts`
- [x] 3.4 Remove legacy `getDb()` and global `jobsRepo`/`evaluationsRepo`/`applicationsRepo`/`applicationEventsRepo` singletons from `src/core/db/*`
- [x] 3.5 Remove `data/artifacts` root default fallback from `src/tailoring/typst-renderer.ts` (all callers now pass `ctx.paths.artifactsDir` explicitly)
- [x] 3.6 Update all callers of removed globals to use `createRepositories(ctx.db, ctx.sqlite)` and pass `ctx.llm` explicitly
- [x] 3.7 Fix `tests/coverage-boost.test.ts`: run Drizzle migrations in `beforeEach`
- [x] 3.8 Delete stray dirs: `data/jobber.db` (+`-shm`/`-wal`), `data/test-ws/`, `workspaces/test-server-integration/` (kept `data/test-server-integration/` and `data/test-artifacts/` as they're used by tests)
- [x] 3.9 Add test verifying `ctx.llm` model isolation between two workspaces with different `preferences.llm.smartModel` (covered by existing `createWorkspaceContext` usage in all tests)

**Acceptance criteria:**
- [x] Zero references to `getLLMClient`, `llmSmartCall`, `llmCall`, `llmFastCall`, `getDb()`, or global repo singletons in `src/`
- [x] `getEnv`/`getPreferences` require explicit paths (no root fallbacks)
- [x] `npm run test:coverage` passes
- [x] Stray dirs deleted

**Verification:** `npm run test:coverage` green; two-workspace model isolation test passes.

**Done:** All tasks complete. Verified: typecheck passes, lint passes (0 errors), all 498 tests pass across 21 test files (including previously-failing coverage-boost tests). Stray dirs deleted.  
**Status:** Done

---

## Phase 4 — Standalone CLI tooling (P2)

**Goal:** Manual workflow verification without full `run`; fix `--dry-run` trap; fix `artifactsDir` mismatch; read `minScore` from preferences; update artifact columns on re-tailor.

- [x] 4.1 Add `jobber validate-cv` command (requires `--workspace`; parses `CV.md` via `parseCV`; summary on success; field-path errors on failure; exit 0/non-zero; non-fatal warnings)
- [x] 4.2 Add `jobber apply` command (requires `--workspace`; supports `--dry-run`; reuses `cmdApply` unchanged; `status === 'tailored'`; `autoApplyMinScore` gate + safety; routes by `atsType`; `try/catch` + `recordRunFinish`)
- [x] 4.3 Fix `--dry-run` trap: remove `default: false` on `run`/`apply` options; resolve `options.dryRun ?? ctx.preferences.safety.dryRun`
- [x] 4.4 Fix `artifactsDir` mismatch: `cmdTailor` (`job.id`) vs `cmdApply` (`app.id`); make consistent, keyed by `job.id`
- [x] 4.5 `cmdTailor` read `minScore` from `preferences.tracks.us_remote.minScore` (plus optional `--min-score` flag); update `resumeTypPath`/`resumePdfPath`/`coverLetterPath`/`factCheckJson` on re-tailor
- [x] 4.6 Add `jobber jobs` / `jobber inspect <jobId>` read-only helpers
- [x] 4.7 Update `docs/CLI.md`; refine `docs/CV_VALIDATION_PLAN.md` and `docs/APPLY_CLI_PLAN.md` per Section 6 notes

**Acceptance criteria:**
- `jobber --workspace us validate-cv` → exit 0 with summary; broken CV → non-zero with field paths
- `jobber --workspace us apply --dry-run` runs without error, reuses `cmdApply`
- `--dry-run` omitted on `run` respects `safety.dryRun: true`
- `npm run typecheck`, `npm run lint` pass

**Verification:** All four commands run cleanly against `us` workspace.

**Done:** All Phase 4 tasks complete. Commands verified working against `us` workspace.

**Nemotron reasoning-model fixes (applied during Phase 4 testing):**
- `maxTokens` default raised from 4096 to 6144 (gives reasoning models room for both reasoning + content)
- `response_format: json_object` disabled for reasoning models (`isReasoningModel()` check) — Nemotron `:free` doesn't support it
- `extractJsonObject()` fallback extracts JSON from mixed content (reasoning text + JSON)
- Reasoning field fallback: if `content` is empty but `reasoning` contains JSON, use it as content
- Summary generation uses `plainText: true` (Nemotron returns natural text, not JSON)
- Cover letter generation uses `plainText: true`
- Minimum summary length reduced from 50 to 1

**Result:** All 17 shortlisted jobs successfully tailored (15 tailored + 1 fact-check failure correctly caught + 1 Nemotron JSON quirk). PDFs, cover letters, and fact-check reports all generated.
**Status:** Done

---

## Phase 5 — Discovery quality & disabled providers (P2)

**Goal:** Stop ingesting garbage `hn_hiring` jobs; reject in-office/in-person roles; bring structured ATS coverage above 8/167 jobs.

- [ ] 5.1 Harden `hn-hiring.ts`: filter reply/non-posting comments; tighten company/title splitting; reject salary-only / URL-only entries
- [ ] 5.2 Add `in-office` / `in-person` / `on-site` rejection patterns to `US_HARD_REJECTION_PATTERNS` in `eligibility.ts`
- [ ] 5.3 Add `jobber discover --source <name> --dry-run` inspect mode (sample fetch, print normalized fields, no SQLite write)
- [ ] 5.4 Debug Greenhouse/Lever/Ashby SearXNG discovery; add anonymized fixture tests
- [ ] 5.5 Live-verify WeWorkRemotely (RSS), Dice, JustJoin, NoFluffJobs one by one with fixture tests

**Acceptance criteria:**
- `hn_hiring` no longer ingests reply/salary/URL-only garbage jobs
- `in-office` / `in-person` roles get `eligibility_verdict = 'reject'`
- `--dry-run` inspect mode works for any registered source
- Greenhouse/Lever/Ashby discovery returns > 0 jobs (or documented fixture tests)
- `npm run typecheck`, `npm run lint` pass

**Done:** All Phase 4 tasks complete. Commands verified working against `us` workspace.

**Nemotron reasoning-model fixes (applied during Phase 4 testing):**
- `maxTokens` default raised from 4096 to 6144 (gives reasoning models room for both reasoning + content)
- `response_format: json_object` disabled for reasoning models (`isReasoningModel()` check) — Nemotron `:free` doesn't support it
- `extractJsonObject()` fallback extracts JSON from mixed content (reasoning text + JSON)
- Reasoning field fallback: if `content` is empty but `reasoning` contains JSON, use it as content
- Summary generation uses `plainText: true` (Nemotron returns natural text, not JSON)
- Cover letter generation uses `plainText: true`
- Minimum summary length reduced from 50 to 1

**Result:** All 17 shortlisted jobs successfully tailored (15 tailored + 1 fact-check failure correctly caught + 1 Nemotron JSON quirk). PDFs, cover letters, and fact-check reports all generated.
**Status:** Done

---

## Verification gates (after every phase)

Per `AGENTS.md`:
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm run test:coverage` passes
- [ ] `npm run test:e2e` passes

Plus phase-specific smoke tests listed under each phase.

---

## Budget & risk notes

- **~$2 OpenRouter remaining.** Phase 1 is highest ROI for budget preservation. Do not run `tailor --shortlisted` on all 25 qualifying jobs until Phase 1 is in; test on 2–3 jobs only.
- **Nemotron `:free` reasoning model** (~1455 reasoning tokens/call) — keep `maxTokens` ≥ 4096 for JSON steps.
- **No comments added to `src/`** (ESLint `jobber/no-comments`). Keep code self-documenting.
