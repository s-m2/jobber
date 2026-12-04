import type { Preferences } from '../../core/config.js';
import type { JobSource, RawJobPosting, Track, ContractType, RemotePolicy, AtsType } from '../types.js';

const SEARXNG_BASE_URL = process.env.SEARXNG_URL ?? 'http://localhost:8080';

interface SearxngResult {
  url: string;
  title: string;
  content: string;
  engine: string;
  parsed_url: string[];
  template: string;
  engines: string[];
  positions: number[];
  score: number;
}

interface SearxngResponse {
  results: SearxngResult[];
  query: string;
  number_of_results: number;
  suggestions: string[];
  corrections: string[];
  answers: unknown[];
  infoboxes: unknown[];
}

/**
 * ATS-specific search queries for SearXNG.
 * Targets boards.greenhouse.io, jobs.lever.co, jobs.ashbyhq.com
 */
const ATS_SEARCH_QUERIES = {
  greenhouse: {
    domain: 'boards.greenhouse.io',
    jsonEndpointPattern: '/api/boards/{boardToken}/jobs/{jobId}',
  },
  lever: {
    domain: 'jobs.lever.co',
    jsonEndpointPattern: '/api/v0/postings/{postingId}',
  },
  ashby: {
    domain: 'jobs.ashbyhq.com',
    jsonEndpointPattern: '/api/job-board/{boardToken}/job/{jobId}',
  },
} as const;

/**
 * Remote/contract keywords for filtering
 */
const REMOTE_CONTRACT_KEYWORDS = [
  'remote',
  'distributed',
  'anywhere',
  'worldwide',
  'global',
  '1099',
  'c2c',
  'c2c',
  'b2b',
  'eor',
  'employer of record',
  'contractor',
  'contract',
  'freelance',
  'international',
];

/**
 * Builds search queries for SearXNG based on target titles and remote/contract keywords.
 */
function buildSearchQueries(prefs: Preferences, track: Track): string[] {
  const trackConfig = prefs.tracks[track];
  const targetTitles = trackConfig.targetTitles;
  const queries: string[] = [];

  // For each target title, create queries for each ATS domain
  for (const title of targetTitles) {
    for (const [, config] of Object.entries(ATS_SEARCH_QUERIES)) {
      // Query: "title site:domain.com remote|contract keywords"
      const keywordPart = REMOTE_CONTRACT_KEYWORDS.slice(0, 5).join(' OR ');
      const query = `"${title}" site:${config.domain} (${keywordPart})`;
      queries.push(query);
    }
  }

  // Also add broader queries without specific titles
  for (const [, config] of Object.entries(ATS_SEARCH_QUERIES)) {
    const keywordPart = REMOTE_CONTRACT_KEYWORDS.slice(0, 8).join(' OR ');
    queries.push(`site:${config.domain} (${keywordPart})`);
  }

  return queries;
}

/**
 * Performs a search via local SearXNG instance.
 */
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

  const data = await response.json();
  // Validate response structure
  if (data && typeof data === 'object' && 'results' in data && Array.isArray((data as SearxngResponse).results)) {
    return (data as SearxngResponse).results;
  }
  return [];
}

/**
 * Extracts the job ID from a Greenhouse/Lever/Ashby URL.
 */
function extractJobIdFromUrl(url: string, atsType: keyof typeof ATS_SEARCH_QUERIES): string | null {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (atsType === 'greenhouse' && hostname.includes('greenhouse.io')) {
      // boards.greenhouse.io/{boardToken}/jobs/{jobId}
      const match = pathname.match(/\/jobs\/([a-zA-Z0-9_-]+)/);
      return match?.[1] ?? null;
    }

    if (atsType === 'lever' && hostname.includes('lever.co')) {
      // jobs.lever.co/{company}/{postingId}
      const match = pathname.match(/\/([a-zA-Z0-9_-]+)$/);
      return match?.[1] ?? null;
    }

    if (atsType === 'ashby' && hostname.includes('ashbyhq.com')) {
      // jobs.ashbyhq.com/{boardToken}/{jobId}
      const match = pathname.match(/\/([a-zA-Z0-9_-]+)$/);
      return match?.[1] ?? null;
    }

    return null;
  } catch {
    return null;
  }
}

interface GreenhouseJob {
  id?: number | string;
  title?: string;
  company_name?: string;
  location?: { name?: string };
  content?: string;
  metadata?: {
    salary?: { min?: number; max?: number; currency?: string };
    telecommuting?: boolean;
    employment_type?: string;
  };
}

interface LeverJob {
  id?: string;
  text?: string;
  descriptionPlain?: string;
  description?: string;
  categories?: { location?: string; commitment?: string };
  salary?: { min?: number; max?: number; currency?: string };
  workplaceType?: string;
}

interface AshbyJob {
  id?: string;
  title?: string;
  location?: string;
  descriptionHtml?: string;
  description?: string;
  compensation?: { min?: number; max?: number; currency?: string };
  compensationTierSummary?: string;
  isRemote?: boolean;
  employmentType?: string;
}

/**
 * Fetches job details from public ATS JSON endpoints.
 */
async function enrichFromAtsApi(url: string, atsType: keyof typeof ATS_SEARCH_QUERIES): Promise<Partial<RawJobPosting> | null> {
  const jobId = extractJobIdFromUrl(url, atsType);
  if (!jobId) return null;

  try {
    let apiUrl: string;
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (atsType === 'greenhouse') {
      // Extract board token from URL: boards.greenhouse.io/{boardToken}/jobs/{jobId}
      const boardMatch = pathname.match(/\/([a-zA-Z0-9_-]+)\/jobs\//);
      const boardToken = boardMatch?.[1] ?? null;
      if (!boardToken) return null;
      apiUrl = `https://boards-api.greenhouse.io/v1/boards/${boardToken}/jobs/${jobId}`;
    } else if (atsType === 'lever') {
      // jobs.lever.co/{company}/{postingId}
      // Lever public API: https://api.lever.co/v0/postings/{company}/{postingId}
      const companyMatch = pathname.match(/^\/([a-zA-Z0-9_-]+)\//);
      const company = companyMatch?.[1] ?? null;
      if (!company) return null;
      apiUrl = `https://api.lever.co/v0/postings/${company}/${jobId}`;
    } else if (atsType === 'ashby') {
      // jobs.ashbyhq.com/{boardToken}/{jobId}
      // Ashby public API: https://jobs.ashbyhq.com/api/job-board/{boardToken}/job/{jobId}
      const boardMatch = pathname.match(/^\/([a-zA-Z0-9_-]+)\//);
      const boardToken = boardMatch?.[1] ?? null;
      if (!boardToken) return null;
      apiUrl = `https://jobs.ashbyhq.com/api/job-board/${boardToken}/job/${jobId}`;
    } else {
      return null;
    }

    const response = await fetch(apiUrl, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) return null;

    const data = await response.json();

    if (atsType === 'greenhouse') {
      return parseGreenhouseJob(data as GreenhouseJob);
    } else if (atsType === 'lever') {
      return parseLeverJob(data as LeverJob);
    } else if (atsType === 'ashby') {
      return parseAshbyJob(data as AshbyJob);
    }

    return null;
  } catch {
    return null;
  }
}

function parseGreenhouseJob(job: GreenhouseJob): Partial<RawJobPosting> {
  return {
    externalId: String(job.id ?? ''),
    company: String(job.company_name ?? ''),
    title: String(job.title ?? ''),
    location: String(job.location?.name ?? ''),
    descriptionMd: String(job.content ?? ''),
    salaryMin: job.metadata?.salary?.min ? Number(job.metadata.salary.min) : null,
    salaryMax: job.metadata?.salary?.max ? Number(job.metadata.salary.max) : null,
    salaryCurrency: job.metadata?.salary?.currency ? String(job.metadata.salary.currency) : null,
    remotePolicy: job.metadata?.telecommuting === true ? 'remote_global' : 'unknown',
    metadata: { greenhouse: job },
  };
}

function parseLeverJob(job: LeverJob): Partial<RawJobPosting> {
  return {
    externalId: String(job.id ?? ''),
    company: '', // Lever doesn't include company in posting
    title: String(job.text ?? ''),
    location: String(job.categories?.location ?? ''),
    descriptionMd: String(job.descriptionPlain ?? job.description ?? ''),
    salaryMin: job.salary?.min ? Number(job.salary.min) : null,
    salaryMax: job.salary?.max ? Number(job.salary.max) : null,
    salaryCurrency: job.salary?.currency ? String(job.salary.currency) : null,
    remotePolicy: job.workplaceType === 'remote' ? 'remote_global' : 'unknown',
    metadata: { lever: job },
  };
}

function parseAshbyJob(job: AshbyJob): Partial<RawJobPosting> {
  return {
    externalId: String(job.id ?? ''),
    company: '', // Ashby doesn't include company in job endpoint
    title: String(job.title ?? ''),
    location: String(job.location ?? ''),
    descriptionMd: String(job.descriptionHtml ?? job.description ?? ''),
    salaryMin: job.compensation?.min ? Number(job.compensation.min) : null,
    salaryMax: job.compensation?.max ? Number(job.compensation.max) : null,
    salaryCurrency: job.compensation?.currency ? String(job.compensation.currency) : null,
    remotePolicy: job.isRemote === true ? 'remote_global' : 'unknown',
    metadata: { ashby: job },
  };
}

/**
 * Determines contract types from job description and metadata.
 */
function extractContractTypes(description: string, metadata?: Record<string, unknown>): ContractType[] {
  const text = description.toLowerCase();
  const types = new Set<ContractType>();

  const contractPatterns: Record<ContractType, string[]> = {
    '1099': ['1099', 'independent contractor'],
    c2c: ['c2c', 'corp-to-corp', 'corp2corp', 'corporate to corporate'],
    b2b: ['b2b', 'business-to-business', 'business to business'],
    eor: ['eor', 'employer of record', 'employer-of-record'],
    w2: ['w-2', 'w2', 'full-time', 'full time', 'permanent', 'employee'],
    uop: ['uop', 'umowa o pracę', 'umowa-o-pracy'],
  };

  for (const [type, patterns] of Object.entries(contractPatterns)) {
    for (const pattern of patterns) {
      if (text.includes(pattern)) {
        types.add(type as ContractType);
        break;
      }
    }
  }

  // Check metadata for workplace type
  if (metadata) {
    if (metadata.greenhouse) {
      const gh = metadata.greenhouse as Record<string, unknown>;
      if (gh.metadata && typeof gh.metadata === 'object' && 'employment_type' in gh.metadata) {
        const empType = String((gh.metadata as Record<string, unknown>).employment_type).toLowerCase();
        if (empType.includes('contract')) types.add('1099');
        if (empType.includes('full')) types.add('w2');
      }
    }
    if (metadata.lever) {
      const lev = metadata.lever as Record<string, unknown>;
      if (lev.categories && typeof lev.categories === 'object' && 'commitment' in lev.categories) {
        const commitment = String((lev.categories as Record<string, unknown>).commitment).toLowerCase();
        if (commitment.includes('contract')) types.add('1099');
        if (commitment.includes('full')) types.add('w2');
      }
    }
    if (metadata.ashby) {
      const ash = metadata.ashby as Record<string, unknown>;
      if ('employmentType' in ash) {
        const empType = String(ash.employmentType).toLowerCase();
        if (empType.includes('contract')) types.add('1099');
        if (empType.includes('full')) types.add('w2');
      }
    }
  }

  return Array.from(types);
}

/**
 * Determines remote policy from job data.
 * Text-based detection takes priority over metadata.
 */
function determineRemotePolicy(description: string, location: string, metadata?: Record<string, unknown>): RemotePolicy {
  const text = `${description} ${location}`.toLowerCase();

  // Helper to check for US references in remote context
  const hasUsRemote = text.includes('united states') ||
    text.includes('us only') ||
    text.includes('u.s. only') ||
    text.includes('remote us') ||
    text.includes('remote u.s.') ||
    (text.includes('remote') && (text.includes(' us') || text.includes(' u.s.') || text.includes('united states')));

  // Helper to check for EU references in remote context
  const hasEuRemote = text.includes('europe') ||
    text.includes('eu only') ||
    text.includes('european union') ||
    text.includes('remote eu') ||
    text.includes('remote europe') ||
    (text.includes('remote') && (text.includes(' eu') || text.includes('europe')));

  // Text-based detection (highest priority)
  if (text.includes('anywhere') || text.includes('worldwide') || text.includes('global')) {
    return 'remote_global';
  }
  if (hasUsRemote) {
    return 'remote_us';
  }
  if (hasEuRemote) {
    return 'remote_eu';
  }
  if (text.includes('poland') || text.includes('krakow') || text.includes('warsaw')) {
    return 'remote_pl';
  }
  if (text.includes('hybrid')) {
    return 'hybrid';
  }
  if (text.includes('onsite') || text.includes('on-site') || text.includes('office required') || text.includes('in office')) {
    return 'onsite';
  }

  // Metadata-based detection (fallback when text doesn't specify)
  if (metadata) {
    if (metadata.greenhouse) {
      const gh = metadata.greenhouse as Record<string, unknown>;
      if (gh.metadata && typeof gh.metadata === 'object' && 'telecommuting' in gh.metadata) {
        if ((gh.metadata as Record<string, unknown>).telecommuting === true) return 'remote_global';
      }
    }
    if (metadata.lever) {
      const lev = metadata.lever as Record<string, unknown>;
      if ('workplaceType' in lev) {
        const wp = String(lev.workplaceType);
        if (wp === 'remote') return 'remote_global';
        if (wp === 'hybrid') return 'hybrid';
        if (wp === 'onsite') return 'onsite';
      }
    }
    if (metadata.ashby) {
      const ash = metadata.ashby as Record<string, unknown>;
      if ('isRemote' in ash && ash.isRemote === true) return 'remote_global';
    }
  }

  return 'unknown';
}

/**
 * Normalizes company name from ATS data or URL.
 */
function extractCompanyName(url: string, enrichedData?: Partial<RawJobPosting> | null): string {
  if (enrichedData?.company) return enrichedData.company;

  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();

    if (hostname.includes('greenhouse.io')) {
      // boards.greenhouse.io/{boardToken}/jobs/{jobId}
      const match = parsed.pathname.match(/\/([a-zA-Z0-9_-]+)\/jobs\//);
      if (match?.[1]) return match[1].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
    if (hostname.includes('lever.co')) {
      // jobs.lever.co/{company}/{postingId}
      const match = parsed.pathname.match(/\/([a-zA-Z0-9_-]+)\//);
      if (match?.[1]) return match[1].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
    if (hostname.includes('ashbyhq.com')) {
      // jobs.ashbyhq.com/{boardToken}/{jobId}
      const match = parsed.pathname.match(/\/([a-zA-Z0-9_-]+)\//);
      if (match?.[1]) return match[1].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
  } catch {
    // Ignore
  }

  return 'Unknown Company';
}

/**
 * ATS SearXNG Source - Discovers Greenhouse, Lever, and Ashby jobs via SearXNG
 * and enriches them via public ATS JSON APIs.
 */
export class AtsSearxngSource implements JobSource {
  readonly name: 'greenhouse' | 'lever' | 'ashby' = 'greenhouse'; // Will be overridden per posting
  readonly track: 'us_remote' = 'us_remote';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const queries = buildSearchQueries(prefs, this.track);
    const allResults: SearxngResult[] = [];

    // Execute searches in parallel (with concurrency limit)
    const concurrency = 3;
    for (let i = 0; i < queries.length; i += concurrency) {
      const batch = queries.slice(i, i + concurrency);
      const results = await Promise.allSettled(
        batch.map(q => searchSearxng(q))
      );

      for (const result of results) {
        if (result.status === 'fulfilled') {
          allResults.push(...result.value);
        } else {
          console.error('[ATS SearXNG] Search failed:', result.reason);
        }
      }
    }

    // Deduplicate by URL
    const seenUrls = new Set<string>();
    const uniqueResults = allResults.filter(r => {
      const canonical = this.canonicalizeUrl(r.url);
      if (seenUrls.has(canonical)) return false;
      seenUrls.add(canonical);
      return true;
    });

    // Filter and convert to RawJobPosting
    const postings: RawJobPosting[] = [];

    for (const result of uniqueResults) {
      const atsType = this.detectAtsTypeFromUrl(result.url);
      if (!atsType) continue;

      // Check if the result matches our target titles
      const trackConfig = prefs.tracks[this.track];
      const titleMatches = trackConfig.targetTitles.some(targetTitle =>
        result.title.toLowerCase().includes(targetTitle.toLowerCase())
      );

      // Also check for remote/contract keywords in title/snippet
      const snippet = result.content.toLowerCase();
      const hasRemoteContractKeyword = REMOTE_CONTRACT_KEYWORDS.some(kw =>
        snippet.includes(kw.toLowerCase()) || result.title.toLowerCase().includes(kw.toLowerCase())
      );

      if (!titleMatches && !hasRemoteContractKeyword) continue;

      // Enrich from ATS API
      const enriched = await enrichFromAtsApi(result.url, atsType);

      const company = extractCompanyName(result.url, enriched);
      const contractTypes = extractContractTypes(
        enriched?.descriptionMd ?? result.content,
        enriched?.metadata
      );
      const remotePolicy = determineRemotePolicy(
        enriched?.descriptionMd ?? result.content,
        enriched?.location ?? '',
        enriched?.metadata
      );

      const posting: RawJobPosting = {
        externalId: enriched?.externalId ?? this.generateExternalId(result.url, atsType),
        applyUrl: result.url,
        sourceUrl: result.url,
        company,
        title: enriched?.title ?? result.title,
        track: this.track,
        contractTypes: contractTypes.length > 0 ? contractTypes : ['b2b', '1099', 'c2c'],
        location: enriched?.location ?? '',
        remotePolicy,
        salaryMin: enriched?.salaryMin ?? null,
        salaryMax: enriched?.salaryMax ?? null,
        salaryCurrency: enriched?.salaryCurrency ?? null,
        descriptionMd: enriched?.descriptionMd ?? result.content,
        atsType,
        discoveredAt: Date.now(),
        metadata: {
          searxngEngine: result.engine,
          searxngScore: result.score,
          ...enriched?.metadata,
        },
      };

      postings.push(posting);
    }

    return postings;
  }

  private canonicalizeUrl(url: string): string {
    try {
      const parsed = new URL(url);
      parsed.protocol = 'https:';
      parsed.hostname = parsed.hostname.toLowerCase();
      parsed.search = '';
      if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
        parsed.pathname = parsed.pathname.slice(0, -1);
      }
      return parsed.toString();
    } catch {
      return url.toLowerCase();
    }
  }

  private detectAtsTypeFromUrl(url: string): keyof typeof ATS_SEARCH_QUERIES | null {
    const lower = url.toLowerCase();
    if (lower.includes('greenhouse.io') || lower.includes('boards.greenhouse.io')) return 'greenhouse';
    if (lower.includes('lever.co') || lower.includes('jobs.lever.co')) return 'lever';
    if (lower.includes('ashbyhq.com') || lower.includes('jobs.ashbyhq.com')) return 'ashby';
    return null;
  }

  private generateExternalId(url: string, atsType: string): string {
    const parsed = new URL(url);
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    return `${atsType}_${pathParts.slice(-2).join('_')}`;
  }
}

/**
 * Factory function to create source instances for each ATS type.
 * This allows the registry to track them separately if needed.
 */
export function createAtsSearxngSources(): JobSource[] {
  return [new AtsSearxngSource()];
}