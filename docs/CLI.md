# Jobber CLI Reference

Invoke the CLI via npm:

```bash
npm run jobber -- [global options] <command> [command options]
```

Or directly with `tsx`:

```bash
npx tsx src/cli/index.ts [global options] <command> [command options]
```

---

## Global Options

| Flag | Description |
|---|---|
| `-w, --workspace <id>` | Target workspace ID under `workspaces/<id>/` (required for workspace-scoped commands: `discover`, `score`, `tailor`, `status`, `sync-mail`, `validate-cv`, `apply`, `jobs`, `inspect`, `run`) |
| `-h, --help` | Display help for any command |
| `-V, --version` | Display CLI version |

---

## Workspace & Reporting Commands

### `workspaces`

Lists all discovered workspaces under `workspaces/`.

```bash
npm run jobber -- workspaces
npm run jobber -- workspaces --include-examples
```

| Option | Default | Description |
|---|---|---|
| `--include-examples` | `true` | Include `example-*` template workspaces in the output |

---

### `export-metrics`

Exports anonymized cross-workspace funnel metrics (zero PII, zero company names) suitable for public sharing on X/LinkedIn.

```bash
npm run jobber -- export-metrics
npm run jobber -- export-metrics --format json
```

| Option | Default | Description |
|---|---|---|
| `-f, --format <format>` | `md` | Output format: `md` (Markdown) or `json` |

---

## Pipeline Commands (Workspace-Scoped)

All commands below require `--workspace <id>` (or `-w <id>`).

### `discover`

Fetches new job postings from all sources enabled in `workspaces/<id>/preferences.yaml`, deduplicates them, and inserts new jobs into `data/<id>/jobber.db`.

```bash
npm run jobber -- --workspace us discover
npm run jobber -- --workspace us discover --source hn_hiring
npm run jobber -- --workspace us discover --url https://company.com/careers/job/123
```

| Option | Description |
|---|---|
| `-s, --source <name>` | Run a single source only (e.g., `remotive`, `himalayas`, `hn_hiring`, `wwr`, `greenhouse`, `lever`, `ashby`, `justjoin`, `nofluffjobs`, `dice`) |
| `--url <url>` | Discover a single job from a direct URL (any domain, not just configured sources) |
| `--track <track>` | Track for `--url`: `us_remote` or `pl_eu_english` (default: `us_remote`) |

---

### `score`

Runs deterministic eligibility filtering (region, contract types, `w2Policy`, `excludeKeywords`) and LLM rubric fit scoring (`0`–`100`) on unscored jobs in the workspace.

```bash
npm run jobber -- --workspace us score
npm run jobber -- --workspace us score --limit 25
```

| Option | Default | Description |
|---|---|---|
| `-l, --limit <n>` | `100` | Maximum number of unscored jobs to evaluate in this run |

---

### `tailor [jobId]`

Generates a grounded tailored resume (`.typ` + compiled Typst `.pdf`), cover letter (`.md`), and fact-verification report (`fact-check.json`) in `data/<id>/artifacts/<jobId>/`.

```bash
# Tailor a single job by ID
npm run jobber -- --workspace us tailor 01J...

# Tailor all shortlisted (eligible) jobs
npm run jobber -- --workspace us tailor --shortlisted
```

| Option | Description |
|---|---|
| `--shortlisted` | Tailor all jobs currently in `shortlisted` status |

---

### `status`

Prints a summary of the workspace's funnel counts (discovered, shortlisted, tailored, applied, interviewing, needs_review, rejected) and recent pipeline runs.

```bash
npm run jobber -- --workspace us status
```

---

### `sync-mail`

Connects to the workspace's configured IMAP mailbox (resolved via `preferences.yaml` `imap.*Env` keys) to classify incoming emails (`confirmation`, `assessment`, `interview_invite`, `rejection`, `recruiter_reply`, `otp`), update application statuses, and log events.

```bash
npm run jobber -- --workspace us sync-mail
```


### `validate-cv`

Validates `workspaces/<id>/CV.md` against the profile parser schema used by `tailor`. Reports validation errors with field paths, prints a summary on success, and emits non-fatal warnings for common silent issues.

```bash
npm run jobber -- --workspace us validate-cv
```

Exits with code 0 on success, non-zero on failure.

---

### `apply`

Applies to tailored applications (`status ==='tailored'`) via the appropriate ATS adapter. Enforces `autoApplyMinScore` (default 75), daily caps, and company cooldowns from `preferences.yaml`. Supports `--dry-run` (fills form, captures screenshot, stops before Submit).

```bash
npm run jobber -- --workspace us apply
npm run jobber -- --workspace us apply --dry-run
```

| Option | Description |
|---|---|
| `--dry-run` | Force dry-run mode (no real ATS submissions); when omitted, respects `safety.dryRun` from `preferences.yaml` |

---

### `jobs`

Lists jobs in a table with optional filters for minimum score, eligibility verdict, application status, and ATS type.

```bash
npm run jobber -- --workspace us jobs --min-score 70 --verdict pass --ats generic
```

| Option | Description |
|---|---|
| `--min-score <n>` | Minimum evaluation score threshold |
| `--verdict <v>` | Filter by eligibility verdict: `pass`, `borderline`, `reject` |
| `--status ` | Filter by application status: `shortlisted`, `tailored`, `applied`, etc. |
| `--ats <t>` | Filter by ATS type: `generic`, `greenhouse`, `lever`, `ashby`, etc. |

---

### `inspect <jobId>`

Shows a detailed view of a single job: title, company, score, verdict, rationale, disqualification reasons, apply URL, and application status + artifact paths.

```bash
npm run jobber -- --workspace us inspect 01J...
```

---

---

### `run`

Runs the full end-to-end pipeline for a workspace (`discover` → `score` → `tailor` → `apply` → `sync-mail` → stale monitor) and dispatches optional webhook summaries.

```bash
# Safe dry-run (fills forms & captures screenshots, stops before Submit)
npm run jobber -- --workspace us run --dry-run

# Live run (respects safety.dryRun in preferences.yaml, daily caps & cooldowns)
npm run jobber -- --workspace us run
```

| Option | Default | Description |
|---|---|---|
| `--dry-run` | Respects `safety.dryRun` from `preferences.yaml` when omitted; force dry-run mode when provided | no real ATS submissions |

---

## Dashboard Server

### `serve`

Starts the Fastify REST API and serves the React/Tailwind web dashboard (`web/dist`).

```bash
npm run jobber -- serve
npm run jobber -- serve --port 3456 --host 0.0.0.0
npm run jobber -- serve --demo
```

| Option | Default | Description |
|---|---|---|
| `-p, --port <number>` | `3456` | HTTP port to listen on |
| `-H, --host <host>` | `0.0.0.0` | Host interface to bind to |
| `--demo` | `false` | Seed anonymized sample data into `example-us` & `example-eu` and serve them |

---

## Convenience `npm` Scripts

| Script | Equivalent |
|---|---|
| `npm run db:migrate -- --workspace <id>` | Run Drizzle SQLite migrations for a workspace (or all discovered workspaces if omitted) |
| `npm run serve` | `tsx src/cli/index.ts serve` |
| `npm run demo` | `tsx src/cli/index.ts serve --demo` |
| `npm run web:build` | Build the React dashboard into `web/dist` |
| `npm run web:dev` | Run the Vite dev server for `web/` |
