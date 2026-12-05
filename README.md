# Jobber

A self-contained, local-first autonomous job application agent built with TypeScript, SQLite, Typst, `camofox-browser`, and `SearXNG`.

Designed for cross-border remote engineering searches—handling both **US-based remote roles** (1099 / C2C / international B2B / EOR / permissive W2) and **Poland/EU English-speaking tech roles** (B2B via Polish JDG)—with grounded resume tailoring, full artifact traceability, isolated Mail-in-a-Box IMAP tracking, and a local web dashboard.

---

## Key Features

- **Two-Track Discovery:** Pluggable sources for Track A (Greenhouse/Lever/Ashby via SearXNG, HN Who is Hiring, Remotive, We Work Remotely, Himalayas, Dice, LinkedIn/Indeed discovery) and Track B (JustJoin.it, NoFluffJobs).
- **Policy-Aware Eligibility & Scoring:** Deterministic cross-border work-authorization filter + rubric-based LLM fit scoring (0–100).
- **Grounded Resume & Cover Letter Tailoring:** Derives tailored resumes strictly from `profile/CV.md`, runs a fact-verification pass to prevent hallucinations, and compiles ATS-clean PDFs offline via local **Typst**.
- **Safe Autonomous Applying (`camofox-browser`):** Dedicated ATS adapters (Greenhouse, Lever, Ashby, JustJoin.it, NoFluffJobs, Dice) + LLM-guided fallback, with `--dry-run`, daily caps, per-company cooldowns, and automatic `needs_review` escalation on CAPTCHAs or novel screening questions.
- **Isolated Email Tracking:** Connects read-only via IMAP to a dedicated Mail-in-a-Box mailbox to detect confirmations, rejections, interview invites, and ATS verification codes (with optional selective Gmail forwarding for legacy accounts).
- **Local Web Dashboard:** Kanban/table pipeline, artifact inspector (embedded PDF preview, cover letter, fact-check diff, receipt screenshots), and interactive Review Queue that learns new screening answers into `qa_memory`.

---

## Prerequisites

- **Node.js 26+**
- **Typst CLI** (local open-source binary, no account required): https://github.com/typst/typst
- **camofox-browser** running on `http://localhost:9377`
- **SearXNG** running on `http://localhost:8080`
- **OpenRouter API key** (or any OpenAI-compatible endpoint)
- **Mail-in-a-Box** (or any IMAP mailbox) for automated status sync (optional until Phase 5)

---

## Quick Start *(Once Phase 1 is implemented)*

```bash
# 1. Install dependencies
npm install

# 2. Configure environment & personal profile (both gitignored)
cp .env.example .env
cp profile/CV.md.example profile/CV.md
cp profile/preferences.yaml.example profile/preferences.yaml

# 3. Run database migrations
npm run db:migrate

# 4. Run pipeline or launch local dashboard
npm run jobber -- discover
npm run jobber -- score
npm run jobber -- serve   # http://localhost:3456
```

---

## Architecture

Jobber is a local-first, self-contained agent. Data flows from discovery through matching, tailoring, applying, and tracking, all persisted in a per-workspace SQLite database.

```mermaid
flowchart TD
    CLI[CLI: jobber discover / score / tailor / apply / serve]
    Discovery[Discovery Sources<br/>JustJoin · NoFluffJobs · Greenhouse<br/>Lever · Ashby · HN · Dice · Remotive · LinkedIn/Indeed]
    Matching[Matching & Scoring<br/>Eligibility filter · Rubric fit score 0–100]
    Tailoring[Tailoring<br/>CV-based resume · Fact verifier<br/>Typst ATS-clean PDF render]
    Applier[Applier<br/>camofox-browser ATS adapters<br/>dry-run · daily caps · cooldowns · needs_review]
    Tracker[Tracker<br/>IMAP sync · OTP reader · Stale monitor]
    Server["Backend Server (Fastify)<br/>REST API + static web dashboard"]
    Dashboard["Web Dashboard (React + Vite + Tailwind)<br/>Kanban · Artifact Inspector · Review Queue"]
    DB[(SQLite / Drizzle<br/>data/<workspace>/jobber.db)]
    CV[profile/CV.md]
    Prefs[preferences.yaml]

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

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the complete database schema, interfaces, and system design.

## Demo Mode

Jobber ships with a `--demo` mode that seeds anonymized sample data into the `example-us` and `example-eu` workspaces, so anyone cloning the repo can explore the UI immediately with no real personal data.

```bash
# 1. Install dependencies
npm install

# 2. Configure the example environment (gitignored, already present in workspaces/example-*)
cp .env.example .env

# 3. Run database migrations
npm run db:migrate

# 4. Launch the demo server (seeds sample data + starts API + dashboard)
npm run demo   # → tsx src/cli/index.ts serve --demo  (http://localhost:3456)
```

Open `http://localhost:3456` to browse the Kanban pipeline, job inspector, artifact viewer, and Review Queue. All companies, salaries, and profiles are fictional placeholders safe for public demos.

### Dashboard Screenshots (demo mode, anonymized data)

| Kanban — US Remote | Table — US Remote | Kanban — EU / English B2B |
|---|---|---|
| ![Jobber Kanban dashboard — US Remote](docs/screenshots/dashboard-kanban-us.png) | ![Jobber table dashboard — US Remote](docs/screenshots/dashboard-table-us.png) | ![Jobber Kanban dashboard — EU / English B2B](docs/screenshots/dashboard-kanban-eu.png) |

## Responsible Automation

Jobber is designed for **assisted, human-in-the-loop job searching**, not unattended mass applications.

- Every ATS adapter supports `--dry-run`: it fills forms and captures a receipt screenshot but stops before Submit.
- Autonomous mode enforces daily caps, per-company cooldowns, and minimum fit-score thresholds.
- CAPTCHAs, login walls, and unanswerable screening questions escalate to `needs_review` for a human to decide.
- Never automate applications to employers you would not personally apply to, and always respect each ATS's terms of service.

Jobber does not collect, transmit, or sell your data. All processing runs locally on your machine; your `CV.md`, `preferences.yaml`, and `data/` directory never leave your computer.

## Roadmap

- **Phase 1:** Foundation, SQLite/Drizzle schema, `CV.md` parser, Typst resume tailoring + fact-verifier
- **Phase 2:** Two-track discovery sources, deduplicator, eligibility filter & rubric scorer
- **Phase 3:** Local web dashboard (Pipeline + Job & Artifact Inspector)
- **Phase 4:** Autonomous `camofox-browser` applier, ATS adapters, safety rails & Review Queue
- **Phase 5:** Mail-in-a-Box IMAP sync, OTP reader, stale monitor, `systemd`/`cron` templates & polish

## License

Jobber is released under the [MIT License](LICENSE).
