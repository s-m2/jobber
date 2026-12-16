# Feature Plan: `jobber discover --url <url>` — Add Custom Job Posting by URL

## Goal

Allow users to add a single job posting to the discovered jobs table by providing a direct URL, even if the URL is not from any configured discovery source. The command returns the new job's ID so it can be manually scored (`score`) and tailored (`tailor`).

## Motivation

Currently `discover` only ingests jobs from registered sources (hn_hiring, greenhouse, lever, ashby, remotive, etc.). Users often find job postings through direct links (company career pages, LinkedIn, emails, etc.) that don't come from any automated source. This feature bridges that gap by letting users manually inject a job URL into the pipeline.

## CLI Interface

```bash
npm run jobber -- --workspace us discover --url https://company.com/careers/job/123
```

| Option | Required | Description |
|--------|----------|-------------|
| `--url <url>` | Yes | Direct URL to a job posting (may be any domain, not just configured sources) |
| `--track <track>` | No | Track to assign: `us_remote` or `pl_eu_english`. Defaults to `us_remote` |
| `--dry-run` | No | Inspect mode: fetch and print extracted fields, no SQLite write |

### Output

On success, prints the new job ID:

```
✅ Discovered job from URL: https://company.com/careers/job/123
   Job ID: 01JABCDEFGH...
   Title: Senior Software Engineer
   Company: Acme Corp
   ATS Type: generic
   Source: manual
   Track: us_remote

Next steps:
  npm run jobber -- --workspace us score --limit 1
  npm run jobber -- --workspace us tailor 01JABCDEFGH...
```

## Data Model Changes

### 1. Add `'manual'` to `JobSourceName` type (`src/discovery/types.ts`)

```typescript
export type JobSourceName =
  | 'justjoin'
  | 'nofluffjobs'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'hn_hiring'
  | 'remotive'
  | 'wwr'
  | 'himalayas'
  | 'dice'
  | 'linkedin'
  | 'indeed'
  | 'manual';  // NEW
```

Also add `'manual'` to the `RawJobPostingSchema` Zod enum for `source` field.

### 2. Add `'manual'` to DB `source` column enum (`src/core/db/schema.ts`)

Add `'manual'` to the `source` column enum in the `jobs` table.

### 3. Add new source files

Create `src/discovery/sources/manual-url.ts` — a lightweight source-like module that fetches a single URL and extracts job metadata.

## Implementation Details

### URL Fetching & Extraction

Use Node.js built-in `fetch()` to GET the URL. Extract:

| Field | Extraction Strategy | Fallback |
|-------|-------------------|----------|
| `title` | `<title>` tag, then `og:title` meta | Domain-derived or "Untitled Position" |
| `company` | `og:site_name`, then domain name | "Unknown Company" |
| `descriptionMd` | `og:description`, then `meta[name="description"]`, then empty | "" |
| `applyUrl` | The provided URL | — |
| `sourceUrl` | The provided URL | — |
| `externalId` | SHA-256 of URL (first 16 hex chars) | — |
| `atsType` | `detectAtsType(url)` if matches known ATS, else `'generic'` | `'generic'` |
| `source` | `'manual'` | — |
| `remotePolicy` | `'unknown'` | — |
| `contractTypes` | `[]` (empty) | — |
| `location` | `''` | — |
| `salaryMin/Max/Currency` | `null` | — |

HTML parsing uses simple regex (no heavy DOM library dependencies). Only `<title>`, `<meta name="description">`, `<meta property="og:title">`, `<meta property="og:site_name">`, `<meta property="og:description">` are extracted.

### Track Resolution

- If `--track` is provided, validate it against enabled tracks in preferences.
- If not provided, default to `us_remote`.

### Deduplication

Reuse the existing `generateDedupKeys()` + `deduplicatePostings()` flow. A custom URL job with the same URL as an existing job will be skipped (duplicate by URL hash).

### Persistence

Modify `JobPersister.persist()` to return inserted job IDs (not just a count), or add a new method `persistAndReturnIds()`. The CLI `cmdDiscover` will print the first inserted job ID.

### Integration with `cmdDiscover`

Add `options.url` handling to `cmdDiscover`. When `--url` is provided:
1. Skip `registerSources()` (no source registry needed for manual URL)
2. Fetch and extract job metadata from the URL
3. Build a single `RawJobPosting`
4. Deduplicate (single-item)
5. Persist via `JobPersister`
6. Print the job ID

Mutually exclusive with `--source` — cannot specify both `--url` and `--source`.

## Acceptance Criteria

- `jobber --workspace us discover --url https://example.com/job/123` inserts a new job row and prints its ID
- `--url` works with non-ATS URLs (company career pages, etc.)
- `--url` and `--source` are mutually exclusive (error if both provided)
- `--dry-run` prints extracted fields without writing to SQLite
- Duplicate URL (same dedupHash) is skipped with a message
- `npm run typecheck`, `npm run lint`, `npm run test:coverage`, `npm run web:build` all pass
- New tests cover: valid URL fetch, dry-run mode, duplicate URL, mutual exclusion with `--source`

## Files to Modify

| File | Change |
|------|--------|
| `src/discovery/types.ts` | Add `'manual'` to `JobSourceName` and `RawJobPostingSchema.source` enum |
| `src/core/db/schema.ts` | Add `'manual'` to `jobs.source` column enum |
| `src/discovery/sources/manual-url.ts` | New: URL fetch + HTML metadata extraction module |
| `src/discovery/registry.ts` | Modify `JobPersister.persist()` to return inserted job IDs |
| `src/cli/index.ts` | Add `--url` option to `discover` command; add `cmdDiscoverUrl()` handler |
| `docs/CLI.md` | Document `--url` option for `discover` |

## Files to Create

| File | Purpose |
|------|---------|
| `docs/DISCOVER_URL.md` | This feature plan |
| `src/discovery/sources/manual-url.ts` | URL fetch + extraction logic |
| `tests/manual-url.test.ts` | Unit tests for URL fetch/extraction |
| `tests/fixtures/manual-url-*.html` | Sample HTML fixtures for tests |

## Future Enhancements (post-MVP)

- `--track` option for non-`us_remote` workspaces
- Browser-based extraction (camofox) for JavaScript-rendered pages
- Company logo extraction from Open Graph images
- Salary extraction from page content via regex patterns
- Bulk URL import from a file (`--urls-file`)
