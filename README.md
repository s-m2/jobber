# Jobber

A self-contained, local-first autonomous job application agent built with TypeScript, SQLite, Typst, `camofox-browser`, and `SearXNG`.

Designed for multi-region remote engineering searches—such as **US remote roles** (1099 / C2C / B2B / EOR / permissive W2) and **EU English-speaking B2B roles**—with isolated workspaces, grounded resume tailoring, full artifact traceability, IMAP email tracking, and a local web dashboard.

---

## Key Features

- **Multi-Workspace Isolation:** Run separate target regions or personas (`workspaces/us/`, `workspaces/eu/`, etc.), each with its own `CV.md`, `preferences.yaml`, SQLite database (`data/<id>/jobber.db`), artifacts (`data/<id>/artifacts/`), and IMAP mailbox.
- **Pluggable Discovery Sources:** Remotive, Himalayas, HN Who is Hiring, We Work Remotely, Greenhouse/Lever/Ashby (via SearXNG), JustJoin.it, NoFluffJobs, Dice, and optional LinkedIn/Indeed discovery.
- **Policy-Aware Eligibility & Scoring:** Deterministic work-authorization & contract-type gate (including `w2Policy: permissive | strict | ignore`) + rubric-based LLM fit scoring (0–100).
- **Grounded Resume & Cover Letter Tailoring:** Derives tailored resumes strictly from `workspaces/<id>/CV.md`, runs a fact-verification pass to block hallucinations, and compiles ATS-clean PDFs offline via local **Typst**.
- **Safe Autonomous Applying (`camofox-browser`):** Dedicated ATS adapters (Greenhouse, Lever, Ashby, JustJoin.it, NoFluffJobs, Dice) + LLM-guided fallback, with `--dry-run`, daily caps, per-company cooldowns, and automatic `needs_review` escalation on CAPTCHAs or novel screening questions.
- **Isolated Email Tracking:** Connects via IMAP (e.g., dedicated Mail-in-a-Box mailboxes per workspace) to detect confirmations, rejections, interview invites, and 6-digit ATS OTP codes.
- **Local Web Dashboard:** Multi-workspace switcher, Kanban/table pipeline, artifact inspector (embedded PDF preview, cover letter, fact-check summary, receipt screenshots), and interactive Review Queue that learns new screening answers into `qa_memory`.

---

## Prerequisites

- **Node.js 24+** (Node 26 recommended)
- **Typst CLI** (local open-source binary, no account required): https://github.com/typst/typst
- **OpenRouter API key** (or any OpenAI-compatible endpoint)
- **camofox-browser** running on `http://localhost:9377` (for browser-based discovery & autonomous applying)
- **SearXNG** running on `http://localhost:8080` (for Greenhouse/Lever/Ashby ATS discovery)
- **IMAP mailbox** (optional, for automated email status sync & OTP reading; see [`docs/EMAIL_SETUP.md`](docs/EMAIL_SETUP.md))

---

## Quick Start (Multi-Workspace)

Each job search region/track lives in its own gitignored folder under `workspaces/<id>/`. Two anonymized templates are included in the repo: `workspaces/example-us/` and `workspaces/example-eu/`.

```bash
# 1. Install root & web dashboard dependencies
npm install
npm --prefix web install
npm run web:build

# 2. Configure environment variables (gitignored)
cp .env.example .env
# Edit .env and set OPENROUTER_API_KEY (and optional IMAP_* / webhook vars)

# 3. Create your workspace(s) from the example templates (gitignored)
cp -r workspaces/example-us workspaces/us
# Edit workspaces/us/CV.md and workspaces/us/preferences.yaml

# 4. Initialize the workspace SQLite database
npm run db:migrate -- --workspace us

# 5. Verify workspace discovery & status
npm run jobber -- workspaces
npm run jobber -- --workspace us status
```

### Running the Pipeline

```bash
# Discover jobs from enabled sources
npm run jobber -- --workspace us discover
npm run jobber -- --workspace us discover --source hn_hiring

# Score discovered jobs against your CV & eligibility rules
npm run jobber -- --workspace us score --limit 20

# Tailor resumes (Typst PDF) & cover letters for shortlisted jobs
npm run jobber -- --workspace us tailor --shortlisted

# Run the full pipeline safely in dry-run mode (stops before Submit)
npm run jobber -- --workspace us run --dry-run

# Launch the local web dashboard (http://localhost:3456)
npm run serve
```

### Workspace Layout

```text
workspaces/
  example-us/          # Tracked, anonymized US Remote template
  example-eu/          # Tracked, anonymized EU B2B template
  us/                  # Gitignored personal workspace
    CV.md
    preferences.yaml
data/
  us/                  # Gitignored runtime data
    jobber.db
    artifacts/<jobId>/
      resume.typ
      resume.pdf
      cover-letter.md
      fact-check.json
      receipt.png
```

---

## Demo Mode

Explore the dashboard immediately with anonymized sample data (`example-us` and `example-eu`) and zero personal configuration:

```bash
npm install
npm --prefix web install && npm run web:build
npm run demo   # Seeds sample data & starts http://localhost:3456
```

### Dashboard Screenshots (Demo Mode)

| Kanban — US Remote | Table — US Remote | Kanban — EU / English B2B |
|---|---|---|
| ![Jobber Kanban dashboard — US Remote](docs/screenshots/dashboard-kanban-us.png) | ![Jobber table dashboard — US Remote](docs/screenshots/dashboard-table-us.png) | ![Jobber Kanban dashboard — EU / English B2B](docs/screenshots/dashboard-kanban-eu.png) |

---

## Architecture

```mermaid
flowchart TD
    CLI[CLI: jobber --workspace <id> discover / score / tailor / apply / run]
    Discovery[Discovery Sources<br/>Remotive · Himalayas · HN Hiring · WWR<br/>Greenhouse · Lever · Ashby · JustJoin · NoFluffJobs]
    Matching[Matching & Scoring<br/>Eligibility gate · Rubric fit score 0–100]
    Tailoring[Tailoring<br/>CV-based resume · Fact verifier<br/>Typst ATS-clean PDF render]
    Applier[Applier<br/>camofox-browser ATS adapters<br/>dry-run · daily caps · cooldowns · needs_review]
    Tracker[Tracker<br/>IMAP sync · OTP reader · Stale monitor]
    Server["Backend Server (Fastify)<br/>REST API + static web dashboard"]
    Dashboard["Web Dashboard (React + Vite + Tailwind)<br/>Workspace Switcher · Kanban · Artifact Inspector · Review Queue"]
    DB[(SQLite / Drizzle<br/>data/<workspace>/jobber.db)]
    CV[workspaces/<id>/CV.md]
    Prefs[workspaces/<id>/preferences.yaml]

    CLI --> Discovery
    Discovery --> DB
    DB --> Matching
    Matching --> Tailoring
    Tailoring --> Applier
    Applier --> Tracker
    Tracker --> Server
    Server --> Dashboard
    CV --> Tailoring
    Prefs --> Matching
    Prefs --> Applier
    DB --> Server
```

### Application State Machine

```mermaid
stateDiagram-v2
    [*] --> discovered
    discovered --> rejected_by_filter
    discovered --> shortlisted
    shortlisted --> tailored
    tailored --> applying
    applying --> applied
    applied --> no_response
    applied --> interviewing
    applied --> rejected
    applied --> withdrawn
    interviewing --> offer
    applying --> needs_review
    needs_review --> applying
    needs_review --> applied
    needs_review --> skipped
```

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System blueprint, database schema, module interfaces, and safety rails
- [`docs/CLI.md`](docs/CLI.md) — Complete CLI command & flag reference
- [`docs/API.md`](docs/API.md) — REST API reference for the Fastify server (`http://localhost:3456`)
- [`docs/EMAIL_SETUP.md`](docs/EMAIL_SETUP.md) — Dedicated IMAP mailbox setup & selective forwarding rules

---

## Development & Verification

```bash
npm run typecheck      # Strict TypeScript check
npm run lint           # ESLint (including jobber/no-comments in src/ and web/src/)
npm run test:coverage  # Vitest unit/integration suite with 70% v8 coverage gate
npm run test:e2e       # Offline end-to-end smoke suite
```

---

## Responsible Automation

Jobber is designed for **assisted, human-in-the-loop job searching**, not unattended mass applications.

- Every ATS adapter supports `--dry-run`: it fills forms and captures a receipt screenshot but stops before Submit.
- Autonomous mode enforces daily caps, per-company cooldowns, and minimum fit-score thresholds.
- CAPTCHAs, login walls, and unanswerable screening questions escalate to `needs_review` for a human to decide.
- Never automate applications to employers you would not personally apply to, and always respect each ATS's terms of service.

Jobber does not collect, transmit, or sell your data. All processing runs locally on your machine; your `workspaces/<id>/`, `.env`, and `data/` directories are gitignored and never leave your computer.

---

## License

Jobber is released under the [MIT License](LICENSE).
