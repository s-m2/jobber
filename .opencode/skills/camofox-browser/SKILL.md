# Camofox Browser Skill

This skill provides first-class web browsing capabilities for agents in this repository using **camofox-browser** (running locally at `http://localhost:9377`) and **SearXNG MCP** for web search.

## Overview

**camofox-browser** is a stealth Firefox-based browser server that bypasses bot detection (Cloudflare, Google, etc.) via C++-level fingerprint spoofing. It exposes a REST API with 31 endpoints for browser automation.

**SearXNG MCP** provides web search via a local SearXNG instance at `http://localhost:8080`.

---

## Camofox-browser API Reference

**Base URL:** `http://localhost:9377`  
**Interactive Docs:** `http://localhost:9377/docs`  
**OpenAPI Spec:** `http://localhost:9377/openapi.json`  
**GitHub:** https://github.com/jo-inc/camofox-browser

### Core Concepts

| Concept | Description |
|---------|-------------|
| `userId` | Isolates cookies/storage between agents/sessions |
| `sessionKey` | Groups tabs by conversation/task |
| `tabId` | UUID for a specific browser tab |
| `ref` | Stable element references (`e1`, `e2`, ...) from ARIA snapshots |

### Tab Lifecycle

```bash
# Create tab
POST /tabs
{ "userId": "agent1", "sessionKey": "task1", "url": "https://example.com" }
# → { "tabId": "abc123", "url": "...", "title": "..." }

# List tabs
GET /tabs?userId=agent1

# Close tab
DELETE /tabs/:tabId?userId=agent1

# Close all tabs for user
DELETE /sessions/:userId
```

### Navigation & Interaction

```bash
# Navigate to URL
POST /tabs/:tabId/navigate
{ "userId": "agent1", "url": "https://google.com" }

# Navigate via search macro
POST /tabs/:tabId/navigate
{ "userId": "agent1", "macro": "@google_search", "query": "best coffee beans" }

# Get accessibility snapshot (with element refs)
GET /tabs/:tabId/snapshot?userId=agent1&includeScreenshot=true
# → { "url": "...", "snapshot": "[button e1] Submit [link e2] Learn more", ... }

# Click by ref
POST /tabs/:tabId/click
{ "userId": "agent1", "ref": "e1" }

# Click by CSS selector
POST /tabs/:tabId/click
{ "userId": "agent1", "selector": "button.submit" }

# Type text
POST /tabs/:tabId/type
{ "userId": "agent1", "ref": "e2", "text": "hello world", "pressEnter": true }

# Scroll
POST /tabs/:tabId/scroll
{ "userId": "agent1", "direction": "down", "amount": 500 }

# Go back/forward/refresh
POST /tabs/:tabId/back     { "userId": "agent1" }
POST /tabs/:tabId/forward  { "userId": "agent1" }
POST /tabs/:tabId/refresh  { "userId": "agent1" }

# Wait for page ready
POST /tabs/:tabId/wait
{ "userId": "agent1", "timeout": 5000 }
```

### Data Extraction

```bash
# Structured extraction via JSON Schema
POST /tabs/:tabId/extract
{ "userId": "agent1", "schema": { "type": "object", "properties": { "title": { "type": "string", "x-ref": "e1" } } } }

# Get all links
GET /tabs/:tabId/links?userId=agent1&limit=50

# Get images
GET /tabs/:tabId/images?userId=agent1&includeData=true&maxBytes=100000

# Screenshot
GET /tabs/:tabId/screenshot?userId=agent1&fullPage=true
# → Binary PNG

# YouTube transcript
POST /youtube/transcript
{ "url": "https://www.youtube.com/watch?v=...", "languages": ["en"] }
```

### Search Macros

| Macro | Site |
|-------|------|
| `@google_search` | Google |
| `@youtube_search` | YouTube |
| `@reddit_search` | Reddit (returns JSON) |
| `@reddit_subreddit` | Subreddit (e.g., `"programming"` → `/r/programming.json`) |
| `@amazon_search` | Amazon |
| `@wikipedia_search` | Wikipedia |
| `@twitter_search` | X/Twitter |
| `@linkedin_search` | LinkedIn |
| `@github_search` | GitHub |

---

## SearXNG MCP (Web Search)

**Instance:** `http://localhost:8080`  
**MCP Tools Available:**
- `searxng_search` — Search with category, language, safesearch filters
- `searxng_search_suggestions` — Autocomplete suggestions
- `searxng_instance_info` — List engines, categories, locales

### Example Search

```json
{
  "query": "camofox-browser API documentation",
  "category": "general",
  "safesearch": 1,
  "language": "en"
}
```

---

## Agent Usage Patterns

### Pattern 1: Search → Browse → Extract

```javascript
// 1. Search with SearXNG
const results = await mcp.searxng.searxng_search({ query: "topic", category: "general" });

// 2. Open result with camofox
const tab = await fetch('http://localhost:9377/tabs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: 'agent1', sessionKey: 'research', url: results[0].url })
});

// 3. Get snapshot for element refs
const snapshot = await fetch(`http://localhost:9377/tabs/${tab.tabId}/snapshot?userId=agent1`);

// 4. Extract structured data
const data = await fetch(`http://localhost:9377/tabs/${tab.tabId}/extract`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: 'agent1', schema: { ... } })
});
```

### Pattern 2: Direct Navigation with Macros

```javascript
// Search Google directly via macro
await fetch(`http://localhost:9377/tabs/${tabId}/navigate`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: 'agent1', macro: '@google_search', query: 'query' })
});
```

### Pattern 3: Session Persistence

```javascript
// Import cookies for authenticated sessions
await fetch('http://localhost:9377/sessions/agent1/cookies', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${API_KEY}` },
  body: JSON.stringify({ cookies: [...] })
});
```

---

## MCP Server (Alternative)

For MCP-native integration, install the MCP server:

```bash
npm install -g camofox-browser-mcp
```

Configure in OpenCode MCP settings:

```json
{
  "mcpServers": {
    "camofox-browser": {
      "command": "camofox-browser-mcp",
      "env": {
        "CAMOFOX_BASE_URL": "http://localhost:9377",
        "CAMOFOX_DEFAULT_USER_ID": "agent1",
        "CAMOFOX_DEFAULT_SESSION_KEY": "default"
      }
    }
  }
}
```

**MCP Tools:** `camofox_create_tab`, `camofox_navigate_tab`, `camofox_get_snapshot`, `camofox_click`, `camofox_type`, `camofox_scroll`, `camofox_screenshot`, `camofox_close_tab`, `camofox_list_tabs`, `camofox_import_cookies`, `camofox_health`

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CAMOFOX_PORT` | `9377` | Server port |
| `CAMOFOX_UPLOADS_DIR` | `/tmp/camofox-uploads` | Upload directory |
| `CAMOFOX_API_KEY` | — | Bearer token for cookie import |
| `CAMOFOX_ADMIN_KEY` | — | Admin key for `/stop` endpoint |

---

## Quick Reference Card

| Task | HTTP Call |
|------|-----------|
| New tab + navigate | `POST /tabs` with `url` |
| Search + open | `POST /tabs/:id/navigate` with `macro` |
| Find clickable elements | `GET /tabs/:id/snapshot` |
| Click element | `POST /tabs/:id/click` with `ref` |
| Type in input | `POST /tabs/:id/type` with `ref`, `text` |
| Extract structured data | `POST /tabs/:id/extract` with JSON Schema |
| Full page screenshot | `GET /tabs/:id/screenshot?fullPage=true` |
| Get all links | `GET /tabs/:id/links` |
| Close tab | `DELETE /tabs/:id?userId=...` |

---

## References

- **GitHub (jo-inc/camofox-browser):** https://github.com/jo-inc/camofox-browser
- **API Docs:** http://localhost:9377/docs
- **OpenAPI Spec:** http://localhost:9377/openapi.json
- **MCP Server:** https://github.com/Microck/camofox-browser-mcp
- **SearXNG Instance:** http://localhost:8080