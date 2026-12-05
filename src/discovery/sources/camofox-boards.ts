// ============================================================================
// Discovery Sources — Camofox Boards (LinkedIn & Indeed)
// ============================================================================
//
// Discovers jobs on LinkedIn and Indeed by searching via SearXNG, opening each
// job listing page in camofox-browser, and extracting the external company ATS
// URL from the Apply button/link. Prefers direct ATS apply URLs (Greenhouse,
// Lever, Ashby, company career portals) over LinkedIn Easy Apply / Indeed Apply
// to protect accounts from automated third-party applications.
//
// Every discovered posting carries the external ATS URL as its `applyUrl`, so
// downstream adapters (generic or dedicated) can apply directly on the company's
// own ATS.
// ============================================================================

import type { Preferences } from '../../core/config.js';
import type { JobSource, RawJobPosting, Track, ContractType, RemotePolicy, AtsType, JobSourceName } from '../types.js';
import { normalizeContractType, normalizeRemotePolicy, detectAtsType } from '../types.js';

const SEARXNG_BASE_URL = process.env.SEARXNG_URL ?? 'http://localhost:8080';
const CAMOFOX_BASE_URL = process.env.CAMOFOX_URL ?? 'http://localhost:9377';

const USER_ID = 'agent-jobber-camofox-boards';
const SESSION_KEY = 'linkedin-indeed-discovery';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SearxngResult {
  url: string;
  title: string;
  content: string;
  engine: string;
  score: number;
}

interface SearxngResponse {
  results: SearxngResult[];
  query: string;
  number_of_results: number;
}

interface CamofoxTabResponse {
  id: string;
  url: string;
  title: string;
}

interface CamofoxExtractResponse<T> {
  data: T;
}

// ---------------------------------------------------------------------------
// SearXNG search helper
// ---------------------------------------------------------------------------

async function searchSearxng(query: string): Promise<SearxngResult[]> {
  const url = new URL(`${SEARXNG_BASE_URL}/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('categories', 'general');
  url.searchParams.set('safesearch', '1');
  url.searchParams.set('language', 'en');

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`SearXNG search failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json() as SearxngResponse;
  return data.results ?? [];
}

// ---------------------------------------------------------------------------
// Camofox-browser helpers (thin wrappers over the REST API)
// ---------------------------------------------------------------------------

async function createCamofoxTab(url: string): Promise<string> {
  const response = await fetch(`${CAMOFOX_BASE_URL}/tabs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: USER_ID,
      sessionKey: SESSION_KEY,
      url,
    }),
  });
  if (!response.ok) {
    throw new Error(`Failed to create camofox tab: ${response.status} ${response.statusText}`);
  }
  const tab = (await response.json()) as CamofoxTabResponse;
  return tab.id;
}

async function closeCamofoxTab(tabId: string): Promise<void> {
  await fetch(`${CAMOFOX_BASE_URL}/tabs/${tabId}?userId=${encodeURIComponent(USER_ID)}`, {
    method: 'DELETE',
  });
}

async function waitForTabReady(tabId: string, timeout = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const response = await fetch(`${CAMOFOX_BASE_URL}/tabs/${tabId}/snapshot?userId=${USER_ID}`);
      if (response.ok) {
        const snapshot = await response.json() as { elements?: Array<{ ref: string; role: string; name: string }> };
        if (snapshot.elements && snapshot.elements.length > 0) {
          return;
        }
      }
    } catch {
      // Ignore, keep waiting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Tab ${tabId} not ready after ${timeout}ms`);
}

async function extractPageData<T>(tabId: string, schema: object): Promise<T> {
  const response = await fetch(`${CAMOFOX_BASE_URL}/tabs/${tabId}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: USER_ID,
      schema,
    }),
  });
  if (!response.ok) {
    throw new Error(`Extraction failed: ${response.status} ${response.statusText}`);
  }
  const result = (await response.json()) as CamofoxExtractResponse<T>;
  return result.data;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const REMOTE_CONTRACT_KEYWORDS = [
  'remote', 'distributed', 'anywhere', 'worldwide', 'global',
  '1099', 'c2c', 'b2b', 'eor', 'employer of record',
  'contractor', 'contract', 'freelance', 'international',
];

const EASY_APPLY_KEYWORDS = [
  'easy apply', 'indeed apply', 'apply on linkedin', 'apply on indeed',
  'linkedin easy apply',
];

const ATS_DOMAIN_HINTS = [
  'greenhouse.io', 'lever.co', 'ashbyhq.com',
  'workday.com', 'myworkdayjobs.com',
  'bamboohr.com', 'smartrecruiters.com', 'icims.com',
  'jobvite.com', 'taleo.net', 'successfactors.com',
  'workable.com', 'teamtailor.com', 'carbon60.com',
];

function isEasyApplyUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return EASY_APPLY_KEYWORDS.some((kw) => lower.includes(kw)) || lower.includes('linkedin.com/easy-apply') || lower.includes('indeed.com/apply');
}

function isExternalAtsUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return ATS_DOMAIN_HINTS.some((d) => lower.includes(d));
}

function normalizeContractTypes(text: string): ContractType[] {
  const types = new Set<ContractType>();
  const lower = text.toLowerCase();
  for (const kw of ['1099', 'independent contractor']) { if (lower.includes(kw)) { types.add('1099'); break; } }
  for (const kw of ['c2c', 'corp-to-corp', 'corp2corp', 'corporate to corporate']) { if (lower.includes(kw)) { types.add('c2c'); break; } }
  for (const kw of ['b2b', 'business-to-business', 'business to business']) { if (lower.includes(kw)) { types.add('b2b'); break; } }
  for (const kw of ['eor', 'employer of record', 'employer-of-record']) { if (lower.includes(kw)) { types.add('eor'); break; } }
  for (const kw of ['w-2', 'w2', 'full-time', 'full time', 'permanent', 'employee']) { if (lower.includes(kw)) { types.add('w2'); break; } }
  for (const kw of ['uop', 'umowa o prac', 'umowa-o-prace']) { if (lower.includes(kw)) { types.add('uop'); break; } }
  if (types.size === 0) types.add('b2b');
  return Array.from(types);
}

// ---------------------------------------------------------------------------
// CamofoxBoardsSource
// ---------------------------------------------------------------------------

export class CamofoxBoardsSource implements JobSource {
  readonly name: JobSourceName = 'linkedin';
  readonly track: Track = 'us_remote';

  private baseUrl = 'https://www.linkedin.com';
  private indeedBaseUrl = 'https://www.indeed.com';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks.us_remote;
    const targetTitles = trackConfig.targetTitles.length > 0
      ? trackConfig.targetTitles
      : [
          'Software Engineer', 'Backend Engineer', 'Frontend Engineer', 'Full Stack Engineer',
          'DevOps Engineer', 'Data Engineer', 'Platform Engineer', 'Site Reliability Engineer',
          'ML Engineer', 'AI Engineer', 'Software Developer', 'Web Developer',
          'Engineering Manager', 'Tech Lead', 'Architect',
        ];

    const excludeKeywords = trackConfig.excludeKeywords.length > 0
      ? trackConfig.excludeKeywords
      : [];

    const allPostings: RawJobPosting[] = [];

    // Search both LinkedIn and Indeed via SearXNG
    for (const title of targetTitles.slice(0, 6)) {
      const keywordPart = REMOTE_CONTRACT_KEYWORDS.slice(0, 6).join(' OR ');
      const queries = [
        `"${title}" site:linkedin.com/jobs (${keywordPart})`,
        `"${title}" site:indeed.com/viewjob (${keywordPart})`,
      ];

      for (const query of queries) {
        try {
          const results = await searchSearxng(query);
          for (const result of results) {
            const posting = await this.processListing(result.url, result.title, result.content, excludeKeywords);
            if (posting) allPostings.push(posting);
          }
        } catch (error) {
          console.error('[Camofox Boards] Search failed:', error instanceof Error ? error.message : String(error));
        }
      }
    }

    // Deduplicate by applyUrl
    const seen = new Set<string>();
    return allPostings.filter((p) => {
      if (seen.has(p.applyUrl)) return false;
      seen.add(p.applyUrl);
      return true;
    });
  }

  /**
   * Process a single LinkedIn/Indeed job listing URL: open it in camofox,
   * find the Apply button, extract the external ATS URL, and build a posting.
   * Returns null if the listing is Easy Apply / Indeed Apply or unusable.
   */
  private async processListing(
    listingUrl: string,
    listingTitle: string,
    listingSnippet: string,
    excludeKeywords: string[]
  ): Promise<RawJobPosting | null> {
    const searchText = `${listingTitle} ${listingSnippet}`.toLowerCase();
    if (excludeKeywords.some((kw) => searchText.includes(kw.toLowerCase()))) {
      return null;
    }

    const tabId = await createCamofoxTab(listingUrl);
    try {
      await waitForTabReady(tabId);

      // Extract the Apply button/link URL from the page
      const schema = {
        type: 'object',
        properties: {
          company: { type: 'string', 'x-ref': 'e1' },
          applyUrl: { type: 'string', 'x-ref': 'e2' },
          location: { type: 'string', 'x-ref': 'e3' },
          applyButtonText: { type: 'string', 'x-ref': 'e4' },
        },
        required: ['company', 'applyUrl'],
      };

      const result = await extractPageData<{
        company: string;
        applyUrl: string;
        location: string;
        applyButtonText: string;
      }>(tabId, schema);

      const applyButtonText = (result.applyButtonText ?? '').toLowerCase();

      // Skip Easy Apply / Indeed Apply to protect accounts
      if (isEasyApplyUrl(result.applyUrl) || isEasyApplyUrl(applyButtonText)) {
        return null;
      }

      // Company name from extraction or fall back to URL/title
      const company = result.company || this.extractCompanyFromUrl(listingUrl) || 'Unknown Company';

      const location = result.location || '';

      // Determine contract types from snippet + extracted text
      const contractTypes = normalizeContractTypes(`${listingSnippet} ${result.applyButtonText}`);

      // Determine remote policy
      const remotePolicy = normalizeRemotePolicy(`${listingSnippet} ${location}`);

      // Detect ATS type from the external apply URL
      const atsType = detectAtsType(result.applyUrl) ?? null;

      const externalId = this.generateExternalId(result.applyUrl, atsType);

      return {
        externalId,
        applyUrl: result.applyUrl,
        sourceUrl: listingUrl,
        company,
        title: listingTitle,
        track: 'us_remote',
        contractTypes,
        location,
        remotePolicy,
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
        descriptionMd: listingSnippet,
        atsType,
        discoveredAt: Date.now(),
        metadata: {
          sourcePlatform: listingUrl.includes('linkedin.com') ? 'linkedin' : 'indeed',
          listingUrl,
          applyButtonText: result.applyButtonText,
          isExternalAts: isExternalAtsUrl(result.applyUrl),
        },
      };
    } catch (error) {
      console.error(`[Camofox Boards] Failed to process ${listingUrl}:`, error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      await closeCamofoxTab(tabId).catch(() => {
        // Swallow cleanup errors
      });
    }
  }

  private extractCompanyFromUrl(url: string): string | undefined {
    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes('linkedin.com')) {
        const match = parsed.pathname.match(/\/company\/([^/?#]+)/);
        if (match?.[1]) return match[1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      }
      if (parsed.hostname.includes('indeed.com')) {
        const match = parsed.pathname.match(/\/cmp\/([^/?#]+)/);
        if (match?.[1]) return match[1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      }
    } catch {
      // Ignore
    }
    return undefined;
  }

  private generateExternalId(applyUrl: string, atsType: AtsType | null): string {
    try {
      const parsed = new URL(applyUrl);
      const pathParts = parsed.pathname.split('/').filter(Boolean);
      const prefix = atsType ?? 'external';
      return `${prefix}_${pathParts.slice(-2).join('_')}`;
    } catch {
      return `external_${applyUrl.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 50)}`;
    }
  }
}

export const camofoxBoardsSource = new CamofoxBoardsSource();
