# AGENTS.md — Jobber Engineering & Browsing Instructions

## Project Architecture & Engineering Rules

Before implementing any feature or ticket in this repository, read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

- **Stack:** TypeScript (strict mode, ESM) on Node 26, SQLite via `better-sqlite3` + `drizzle-orm`, `zod` for all config/API/LLM schema validation, `vitest` for tests, local `typst` CLI for resume PDFs, and React + Vite + Tailwind CSS in `web/`.
- **Multi-Workspace Isolation:** Each target region/domain runs as an isolated workspace under `workspaces/<id>/` (`CV.md`, `preferences.yaml`) with its own SQLite DB (`data/<id>/jobber.db`) and artifacts (`data/<id>/artifacts/`). Always use `createWorkspaceContext(workspaceId)` or `WorkspaceManager` from `src/core/workspace.ts` instead of global singletons.
- **Self-Contained Runtime:** Never introduce runtime dependencies on Multica, Hermes Agent, or hosted cloud databases. Keep `jobber` 100% local-first and portable.
- **Privacy & Secrets:** NEVER commit `workspaces/<real>/` (only `workspaces/example-us/` and `workspaces/example-eu/`), `profile/CV.md`, `profile/preferences.yaml`, `.env`, or `data/`. Keep all committed examples generic and anonymized for public sharing.
- **LLM Guardrails:** All LLM calls go through `src/core/llm.ts` (OpenAI-compatible client defaulting to OpenRouter) with Zod-validated structured outputs and token/cost logging. Tailored resumes MUST pass `src/tailoring/fact-verifier.ts` before PDF compilation.
- **Applier Safety:** Every ATS adapter in `src/applier/adapters/` MUST support `dryRun: true` (fills form, captures screenshot, stops before Submit) and return `needs_review` on CAPTCHAs, login walls, or unknown required questions.
- **Code Comments & Linting:** No inline or block comments in `src/` or `web/src/` (enforced by ESLint `jobber/no-comments`). Code must be self-documenting; rare justified `eslint-disable-next-line` exceptions only. Human-facing example configs (`workspaces/example-*`, `.env.example`, `deploy/*`) are exempt.
- **Verification:** Run `npm run typecheck`, `npm run lint`, `npm run test:coverage`, and `npm run test:e2e` after every change. Keep commits focused on the assigned ticket's scope and acceptance criteria.

---

# Web Browsing & Search Instructions

## Overview

This project uses **camofox-browser** (stealth Firefox at `http://localhost:9377`) and **SearXNG MCP** (at `http://localhost:8080`) for all web browsing and search tasks. These provide bot-resistant, JavaScript-capable browsing with structured extraction.

---

## Required Setup

### Services Must Be Running

```bash
# Start camofox-browser (port 9377)
camofox-browser --port 9377

# Start SearXNG (port 8080)
docker run -d -p 8080:8080 searxng/searxng:latest
```

### Verify Health

```bash
curl http://localhost:9377/health    # → {"status":"ok"}
curl http://localhost:8080           # → SearXNG UI loads
```

---

## Agent Instructions

### 1. ALWAYS Load the Skill First

Before any web task, load the camofox-browser skill:

```python
# In your reasoning/tool calls:
skill("camofox-browser")
```

This makes the API reference and patterns available in context.

### 2. Search → Browse → Extract Workflow

**Default pattern for all web research:**

```python
# Step 1: Search via SearXNG MCP
results = searxng.searxng_search({
    "query": "your search query",
    "category": "general",      # or "news", "github", "reddit", etc.
    "safesearch": 1,            # 0=off, 1=moderate, 2=strict
    "language": "en"
})

# Step 2: Open top result in camofox
tab = POST http://localhost:9377/tabs {
    "userId": "agent-{session}",
    "sessionKey": "research-{task}",
    "url": results[0].url
}

# Step 3: Get accessibility snapshot (find element refs)
snapshot = GET http://localhost:9377/tabs/{tabId}/snapshot?userId=agent-{session}

# Step 4: Extract structured data via JSON Schema
data = POST http://localhost:9377/tabs/{tabId}/extract {
    "userId": "agent-{session}",
    "schema": {
        "type": "object",
        "properties": {
            "title": {"type": "string", "x-ref": "e1"},
            "price": {"type": "string", "x-ref": "e3"},
            "description": {"type": "string", "x-ref": "e5"}
        }
    }
}
```

### 3. Use Search Macros for Common Sites

Prefer macros over raw URLs — they handle search + navigation atomically:

| Macro | Use Case |
|-------|----------|
| `@google_search` | General web search |
| `@github_search` | Code, repos, issues |
| `@reddit_search` | Discussions, opinions |
| `@youtube_search` | Video content |
| `@wikipedia_search` | Factual reference |
| `@amazon_search` | Products |
| `@twitter_search` | Real-time updates |
| `@linkedin_search` | Professional profiles |

```python
# Example: Search GitHub directly
POST http://localhost:9377/tabs/{tabId}/navigate {
    "userId": "agent-{session}",
    "macro": "@github_search",
    "query": "camofox-browser authentication"
}
```

### 4. Session Management

- **`userId`**: Isolate cookies/storage per agent/session (e.g., `"agent-research-001"`)
- **`sessionKey`**: Group tabs by task (e.g., `"task-competitor-analysis"`)
- **Close tabs** when done: `DELETE /tabs/{tabId}?userId=...`
- **Clean up sessions**: `DELETE /sessions/{userId}`

### 5. Structured Extraction Schema Patterns

Always use `x-ref` to bind schema fields to ARIA snapshot element refs:

```json
{
  "type": "object",
  "properties": {
    "headline": {"type": "string", "x-ref": "e1"},
    "author": {"type": "string", "x-ref": "e2"},
    "publishedAt": {"type": "string", "format": "date-time", "x-ref": "e3"},
    "content": {"type": "string", "x-ref": "e4"},
    "tags": {"type": "array", "items": {"type": "string"}, "x-ref": "e5"}
  },
  "required": ["headline", "content"]
}
```

### 6. Pagination & Infinite Scroll

```python
# Scroll to load more content
POST http://localhost:9377/tabs/{tabId}/scroll {
    "userId": "agent-{session}",
    "direction": "down",
    "amount": 2000
}

# Wait for dynamic content
POST http://localhost:9377/tabs/{tabId}/wait {
    "userId": "agent-{session}",
    "timeout": 5000
}
```

### 7. Screenshots for Visual Verification

```python
# Full-page screenshot (binary PNG)
GET http://localhost:9377/tabs/{tabId}/screenshot?userId=agent-{session}&fullPage=true
```

### 8. YouTube Transcripts

```python
POST http://localhost:9377/youtube/transcript {
    "url": "https://www.youtube.com/watch?v=VIDEO_ID",
    "languages": ["en"]
}
```

---

## SearXNG MCP Tools Reference

### `searxng_search`
```json
{
  "query": "string",
  "category": "general|news|github|reddit|youtube|...",
  "safesearch": 0|1|2,
  "language": "en|auto|...",
  "page": 1,
  "time_range": "day|week|month|year"
}
```

### `searxng_search_suggestions`
```json
{ "query": "partial query", "language": "en" }
```

### `searxng_instance_info`
```json
{ "includeEngines": true, "includeDisabled": false }
```

---

## Error Handling

| Error | Action |
|-------|--------|
| `Connection refused` | Verify services running (`curl /health`) |
| `Tab not found` | Tab expired/closed — create new tab |
| `Ref not found` | Re-fetch snapshot — DOM changed |
| `Extraction failed` | Adjust schema, check refs in snapshot |
| `Navigation timeout` | Increase wait timeout, check macro validity |

---

## Prohibited Patterns

❌ **Don't** use `webfetch` for JavaScript-heavy sites — use camofox
❌ **Don't** use `websearch` when SearXNG MCP is available — use `searxng_search`
❌ **Don't** hardcode URLs — use search macros when possible
❌ **Don't** leave tabs open — always clean up with DELETE
❌ **Don't** guess element selectors — use snapshot refs (`e1`, `e2`, ...)

---

## Quick Reference Card

| Task | HTTP Call |
|------|-----------|
| Search web | `searxng.searxng_search({query, category})` |
| New tab + navigate | `POST /tabs` with `url` or `macro` |
| Get element refs | `GET /tabs/{id}/snapshot?userId=...` |
| Click element | `POST /tabs/{id}/click` with `ref: "e1"` |
| Type in input | `POST /tabs/{id}/type` with `ref`, `text` |
| Extract data | `POST /tabs/{id}/extract` with JSON Schema |
| Scroll page | `POST /tabs/{id}/scroll` with `direction`, `amount` |
| Screenshot | `GET /tabs/{id}/screenshot?fullPage=true` |
| Get links | `GET /tabs/{id}/links?limit=50` |
| Close tab | `DELETE /tabs/{id}?userId=...` |

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CAMOFOX_PORT` | `9377` | Browser server port |
| `CAMOFOX_API_KEY` | — | Bearer token for cookie import |
| `CAMOFOX_ADMIN_KEY` | — | Admin key for `/stop` endpoint |

---

## MCP Server Integration (Optional)

For native tool calling, install and configure:

```bash
npm install -g camofox-browser-mcp
```

```json
// .opencode/mcp.json
{
  "mcpServers": {
    "camofox-browser": {
      "command": "camofox-browser-mcp",
      "env": {
        "CAMOFOX_BASE_URL": "http://localhost:9377",
        "CAMOFOX_DEFAULT_USER_ID": "agent-default",
        "CAMOFOX_DEFAULT_SESSION_KEY": "default"
      }
    }
  }
}
```

**MCP Tools**: `camofox_create_tab`, `camofox_navigate_tab`, `camofox_get_snapshot`, `camofox_click`, `camofox_type`, `camofox_scroll`, `camofox_screenshot`, `camofox_close_tab`, `camofox_list_tabs`, `camofox_import_cookies`, `camofox_health`

---

## References

- **camofox-browser GitHub**: https://github.com/jo-inc/camofox-browser
- **API Docs**: http://localhost:9377/docs
- **OpenAPI Spec**: http://localhost:9377/openapi.json
- **SearXNG Instance**: http://localhost:8080
- **MCP Server**: https://github.com/Microck/camofox-browser-mcp

---

*This file is loaded by agents in this workspace. Follow these instructions for all web browsing and search tasks.*