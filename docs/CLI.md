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
| `-w, --workspace <id>` | Target workspace ID under `workspaces/<id>/` (required for workspace-scoped commands: `discover`, `score`, `tailor`, `status`, `sync-mail`, `run`) |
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
```

| Option | Description |
|---|---|
| `-s, --source <name>` | Run a single source only (e.g., `remotive`, `himalayas`, `hn_hiring`, `wwr`, `greenhouse`, `lever`, `ashby`, `justjoin`, `nofluffjobs`, `dice`) |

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
| `--dry-run` | `false` | Force dry-run mode (no real ATS submissions) |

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
