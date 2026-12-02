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

## Architecture & Roadmap

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the complete database schema, interfaces, and system design.

- **Phase 1:** Foundation, SQLite/Drizzle schema, `CV.md` parser, Typst resume tailoring + fact-verifier
- **Phase 2:** Two-track discovery sources, deduplicator, eligibility filter & rubric scorer
- **Phase 3:** Local web dashboard (Pipeline + Job & Artifact Inspector)
- **Phase 4:** Autonomous `camofox-browser` applier, ATS adapters, safety rails & Review Queue
- **Phase 5:** Mail-in-a-Box IMAP sync, OTP reader, stale monitor, `systemd`/`cron` templates & polish
