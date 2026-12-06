# Jobber REST API Reference

Base URL (default): `http://localhost:3456`

Start the server with:

```bash
npm run serve          # Serves discovered workspaces under workspaces/
npm run demo           # Seeds anonymized example-us & example-eu workspaces and serves them
```

All workspace-scoped endpoints use `:ws` as the workspace ID (matching `workspaces/<ws>/`). Invalid workspace IDs return `400` or `404`.

---

## Workspaces

### `GET /api/workspaces`

Lists all discovered workspaces along with aggregate funnel counts from each workspace's SQLite database.

**Response (`200 OK`):**
```json
{
  "workspaces": [
    {
      "id": "us",
      "name": "US Remote",
      "region": "us",
      "isExample": false,
      "stats": {
        "totalJobs": 42,
        "discovered": 20,
        "shortlisted": 8,
        "tailored": 4,
        "applied": 6,
        "interviewing": 2,
        "needs_review": 2
      }
    }
  ]
}
```

---

## Jobs & Applications

### `GET /api/workspaces/:ws/jobs`

Lists jobs in a workspace with their latest evaluation and application status.

**Query Parameters:**
| Parameter | Type | Description |
|---|---|---|
| `status` | string | Filter by application status (e.g., `discovered`, `shortlisted`, `tailored`, `applied`, `needs_review`, `interviewing`, `rejected`) |
| `minScore` | number | Minimum evaluation score (`0`–`100`) |
| `source` | string | Filter by discovery source (`remotive`, `himalayas`, `hn_hiring`, `greenhouse`, `lever`, `ashby`, `justjoin`, `nofluffjobs`, etc.) |
| `search` | string | Case-insensitive search across title and company |
| `limit` | number | Max rows to return |
| `offset` | number | Pagination offset |

**Response (`200 OK`):**
```json
{
  "jobs": [
    {
      "id": "01J...",
      "company": "Acme Cloud",
      "title": "Senior Frontend Engineer",
      "source": "hn_hiring",
      "applyUrl": "https://boards.greenhouse.io/acme/jobs/123",
      "location": "Remote (US)",
      "contractTypes": ["1099", "b2b"],
      "score": 88,
      "eligibility": "pass",
      "status": "tailored"
    }
  ],
  "total": 42
}
```

---

### `GET /api/workspaces/:ws/jobs/:id`

Returns full details for a single job, including its markdown description, eligibility & rubric evaluation, application record, event timeline, and matched emails.

**Response (`200 OK`):**
```json
{
  "job": { "id": "01J...", "company": "Acme Cloud", "title": "Senior Frontend Engineer", "descriptionMd": "..." },
  "evaluation": { "score": 88, "eligibility": "pass", "reasons": ["..."] },
  "application": { "id": "01J...", "status": "tailored", "resumePdfPath": "...", "coverLetterPath": "..." },
  "events": [],
  "emails": []
}
```

---

### `PATCH /api/workspaces/:ws/applications/:id`

Manually transitions an application's status (validated against the application state machine) and/or updates notes.

**Request Body:**
```json
{
  "status": "interviewing",
  "notes": "Recruiter reached out for technical screen"
}
```

**Response (`200 OK`):** Returns the updated application record. Returns `400` if the state transition is invalid.

---

## Artifacts

### `GET /api/workspaces/:ws/artifacts/:jobId/:filename`

Streams a generated artifact from `data/<ws>/artifacts/<jobId>/<filename>` with path-traversal protection and appropriate `Content-Type` headers (`application/pdf`, `text/markdown`, `image/png`, `application/json`).

**Common filenames:**
- `resume.pdf`
- `resume.typ`
- `cover-letter.md`
- `fact-check.json`
- `receipt.png`

---

## Pipeline Runs

### `GET /api/workspaces/:ws/runs`

Lists recent pipeline runs (`discover`, `score`, `tailor`, `apply`, `email_sync`, `stale_monitor`) for the workspace, including token usage and estimated LLM cost.

---

### `POST /api/workspaces/:ws/runs`

Triggers a pipeline run for the workspace.

**Request Body:**
```json
{
  "type": "discover",
  "options": {
    "dryRun": true
  }
}
```

---

## Review Queue (`needs_review`)

### `GET /api/workspaces/:ws/review-queue`

Lists applications currently in `needs_review` status along with their reason (`captcha`, `login_wall`, `unknown_questions`, etc.), unanswered questions, and receipt screenshot availability.

---

### `POST /api/workspaces/:ws/review-queue/:applicationId/answers`

Saves human-provided answers to novel screening questions into the workspace's `qa_memory` table so future applications can answer them automatically.

**Request Body:**
```json
{
  "answers": [
    {
      "question": "What is your expected hourly rate?",
      "answer": "$95/hr on 1099/B2B"
    }
  ]
}
```

---

### `POST /api/workspaces/:ws/review-queue/:applicationId/resolve`

Resolves a `needs_review` item by transitioning it to `applied`, `applying` (retry), or `skipped`.

**Request Body:**
```json
{
  "action": "applied",
  "notes": "Submitted manually after solving CAPTCHA"
}
```

---

### `GET /api/workspaces/:ws/review-queue/:applicationId/receipt.png`

Returns the captured `camofox-browser` form-fill screenshot (`image/png`) for visual inspection before or after submission.

---

## Public Metrics

### `GET /api/metrics/public`

Returns anonymized cross-workspace funnel metrics (zero PII, zero company names, zero personal emails) suitable for public sharing or portfolio dashboards.

**Response (`200 OK`):**
```json
{
  "generatedAt": "2026-12-06T12:00:00.000Z",
  "workspaces": [
    {
      "region": "us",
      "discovered": 150,
      "shortlisted": 35,
      "applied": 18,
      "interviewing": 4,
      "offers": 1
    }
  ]
}
```
