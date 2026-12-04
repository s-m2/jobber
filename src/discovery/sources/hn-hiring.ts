import type { Preferences } from '../../core/config.js';
import type { JobSource, RawJobPosting, Track, ContractType, RemotePolicy, AtsType } from '../types.js';

const ALGOLIA_API_URL = 'https://hn.algolia.com/api/v1';
const HIRING_THREAD_QUERY = 'who is hiring';
const HIRING_THREAD_AUTHOR = 'whoishiring';

interface AlgoliaHit {
  objectID: string;
  author: string;
  created_at: string;
  title: string;
  url: string | null;
  text: string | null;
  children: AlgoliaHit[];
  story_id: number | null;
  parent_id: number | null;
}

interface AlgoliaSearchResponse {
  hits: AlgoliaHit[];
  nbHits: number;
  page: number;
  nbPages: number;
  hitsPerPage: number;
  exhaustiveNbHits: boolean;
  query: string;
  params: string;
  processingTimeMS: number;
}

/**
 * Remote/contract keywords for filtering HN posts
 */
const HN_REMOTE_CONTRACT_KEYWORDS = [
  'remote',
  'distributed',
  'anywhere',
  'worldwide',
  'global',
  '1099',
  'c2c',
  'b2b',
  'eor',
  'employer of record',
  'contractor',
  'contract',
  'freelance',
  'international',
  'poland',
  'krakow',
  'warsaw',
  'europe',
  'eu',
];

/**
 * Job title keywords to match against target titles
 */
const HN_TITLE_KEYWORDS = [
  'engineer',
  'developer',
  'backend',
  'frontend',
  'fullstack',
  'full stack',
  'software',
  'devops',
  'platform',
  'data',
  'ml',
  'ai',
  'architect',
  'lead',
  'staff',
  'principal',
  'senior',
];

/**
 * Fetches the latest "Who is Hiring" thread from Algolia.
 */
async function fetchLatestHiringThread(): Promise<AlgoliaHit | null> {
  // Search for the latest hiring thread by author
  const searchUrl = new URL(`${ALGOLIA_API_URL}/search`);
  searchUrl.searchParams.set('query', HIRING_THREAD_QUERY);
  searchUrl.searchParams.set('tags', `author_${HIRING_THREAD_AUTHOR},story`);
  searchUrl.searchParams.set('hitsPerPage', '10');
  searchUrl.searchParams.set('page', '0');

  const response = await fetch(searchUrl.toString(), {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Algolia search failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  // Validate response structure
  if (!data || typeof data !== 'object' || !('hits' in data) || !Array.isArray((data as AlgoliaSearchResponse).hits)) {
    return null;
  }

  const searchResponse = data as AlgoliaSearchResponse;

  // Find the most recent hiring thread (should be first hit)
  const hiringThread = searchResponse.hits.find(hit =>
    hit.title.toLowerCase().includes('who is hiring') &&
    hit.author === HIRING_THREAD_AUTHOR
  );

  return hiringThread ?? null;
}

/**
 * Fetches all comments (job postings) for a hiring thread.
 */
async function fetchThreadComments(threadId: string): Promise<AlgoliaHit[]> {
  const searchUrl = new URL(`${ALGOLIA_API_URL}/search`);
  searchUrl.searchParams.set('query', '');
  searchUrl.searchParams.set('tags', `story_${threadId}`);
  searchUrl.searchParams.set('hitsPerPage', '1000');
  searchUrl.searchParams.set('page', '0');

  const response = await fetch(searchUrl.toString(), {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Algolia comments fetch failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  // Validate response structure
  if (!data || typeof data !== 'object' || !('hits' in data) || !Array.isArray((data as AlgoliaSearchResponse).hits)) {
    return [];
  }

  const searchResponse = data as AlgoliaSearchResponse;

  // Filter to only top-level comments (direct replies to the thread)
  // These are the actual job postings
  return searchResponse.hits.filter(hit =>
    hit.parent_id !== null &&
    hit.story_id !== null &&
    hit.text !== null &&
    hit.text.length > 100 // Filter out very short comments
  );
}

/**
 * Extracts structured job info from an HN comment text.
 */
function parseHnJobComment(comment: AlgoliaHit, targetTitles: string[]): Partial<RawJobPosting> | null {
  const text = comment.text ?? '';
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  if (lines.length < 2) return null;

  // First line often contains company and title
  const firstLine = lines[0]!;

  // Try to extract company name (often in format "Company Name - Title" or "Company Name | Title")
  let company = 'Unknown Company';
  let title = 'Software Engineer';

  const separators = [' - ', ' | ', ' – ', ' — ', ' :: ', ': '];
  let foundSeparator = false;

  for (const sep of separators) {
    const parts = firstLine.split(sep);
    if (parts.length >= 2) {
      company = parts[0]!.trim();
      title = parts[1]!.trim();
      foundSeparator = true;
      break;
    }
  }

  if (!foundSeparator) {
    // Try to extract from title field
    title = comment.title || 'Software Engineer';
    // Try to extract company from first line
    company = firstLine.split(' ').slice(0, 3).join(' ');
  }

  // Extract location
  let location = '';
  const locationPatterns = [
    /(?:location|based in|located in|office in)\s*[:|]\s*([^\n]+)/i,
    /(?:remote|worldwide|anywhere|global|distributed)/i,
    /\b(?:san francisco|new york|london|berlin|amsterdam|paris|krakow|warsaw|poland|europe|us|usa)\b/i,
  ];

  for (const pattern of locationPatterns) {
    const match = text.match(pattern);
    if (match) {
      location = match[0];
      break;
    }
  }

  // Extract URL if present
  let applyUrl = comment.url ?? `https://news.ycombinator.com/item?id=${comment.objectID}`;
  const urlMatch = text.match(/https?:\/\/[^\s)]+/);
  if (urlMatch) {
    applyUrl = urlMatch[0];
  }

  // Determine contract types
  const contractTypes = extractContractTypes(text);

  // Determine remote policy
  const remotePolicy = determineRemotePolicy(text, location);

  // Check if matches target titles
  const titleLower = title.toLowerCase();
  const matchesTargetTitle = targetTitles.some(target =>
    titleLower.includes(target.toLowerCase())
  );

  // Also check for engineering keywords
  const hasEngineeringKeyword = HN_TITLE_KEYWORDS.some(kw =>
    titleLower.includes(kw) || text.toLowerCase().includes(kw)
  );

  if (!matchesTargetTitle && !hasEngineeringKeyword) {
    return null;
  }

  // Filter out onsite-only jobs (we only want remote/contractor roles)
  const lowerText = text.toLowerCase();
  const onsiteKeywords = ['onsite', 'on-site', 'office required', 'in office', 'onsite only', 'on-site only'];
  if (onsiteKeywords.some(kw => lowerText.includes(kw)) && !lowerText.includes('remote')) {
    return null;
  }

  const detectedAtsType = detectAtsType(applyUrl) ?? null;

  return {
    externalId: `hn_${comment.objectID}`,
    applyUrl,
    sourceUrl: `https://news.ycombinator.com/item?id=${comment.objectID}`,
    company,
    title,
    location,
    contractTypes: contractTypes.length > 0 ? contractTypes : ['b2b', '1099'],
    remotePolicy,
    descriptionMd: text,
    atsType: detectedAtsType,
    metadata: {
      hnCommentId: comment.objectID,
      hnAuthor: comment.author,
      hnCreatedAt: comment.created_at,
      hnThreadId: comment.story_id,
    },
  };
}

function extractContractTypes(text: string): ContractType[] {
  const lower = text.toLowerCase();
  const types = new Set<ContractType>();

  const contractPatterns: Record<ContractType, string[]> = {
    '1099': ['1099', 'independent contractor', '1099 contract'],
    c2c: ['c2c', 'corp-to-corp', 'corp2corp', 'corporate to corporate'],
    b2b: ['b2b', 'business-to-business', 'business to business', 'b2b contract'],
    eor: ['eor', 'employer of record', 'employer-of-record', 'deeel', 'remote.com', 'oyster'],
    w2: ['w-2', 'w2', 'full-time', 'full time', 'permanent', 'employee', 'w2 employee'],
    uop: ['uop', 'umowa o pracę', 'umowa-o-pracy', 'polish contract'],
  };

  for (const [type, patterns] of Object.entries(contractPatterns)) {
    for (const pattern of patterns) {
      if (lower.includes(pattern)) {
        types.add(type as ContractType);
        break;
      }
    }
  }

  return Array.from(types);
}

function determineRemotePolicy(text: string, location: string): RemotePolicy {
  const lower = `${text} ${location}`.toLowerCase();

  if (lower.includes('anywhere') || lower.includes('worldwide') || lower.includes('global') || lower.includes('fully remote')) {
    return 'remote_global';
  }
  if (lower.includes('united states') || lower.includes('us only') || lower.includes('u.s.') || lower.includes('america')) {
    return 'remote_us';
  }
  if (lower.includes('europe') || lower.includes('eu only') || lower.includes('european union') || lower.includes('european')) {
    return 'remote_eu';
  }
  if (lower.includes('poland') || lower.includes('krakow') || lower.includes('warsaw') || lower.includes('gdansk') || lower.includes('wroclaw') || lower.includes('poznan')) {
    return 'remote_pl';
  }
  if (lower.includes('hybrid')) {
    return 'hybrid';
  }
  if (lower.includes('onsite') || lower.includes('on-site') || lower.includes('office required') || lower.includes('in office')) {
    return 'onsite';
  }

  return 'unknown';
}

function detectAtsType(url: string): AtsType | null {
  const lower = url.toLowerCase();
  if (lower.includes('greenhouse.io') || lower.includes('boards.greenhouse.io')) return 'greenhouse';
  if (lower.includes('lever.co') || lower.includes('jobs.lever.co')) return 'lever';
  if (lower.includes('ashbyhq.com') || lower.includes('jobs.ashbyhq.com')) return 'ashby';
  if (lower.includes('justjoin.it')) return 'justjoin';
  if (lower.includes('nofluffjobs.com')) return 'nofluffjobs';
  if (lower.includes('dice.com')) return 'dice';
  if (lower.includes('myworkdayjobs.com') || lower.includes('workday.com')) return 'workday';
  if (lower.includes('linkedin.com/jobs') || lower.includes('linkedin.com/easy-apply')) return 'linkedin_easy';
  return null;
}

/**
 * HN Hiring Source - Fetches latest "Who is Hiring" thread from Hacker News via Algolia API
 * and extracts remote/contractor postings.
 */
export class HnHiringSource implements JobSource {
  readonly name: 'hn_hiring' = 'hn_hiring';
  readonly track: 'us_remote' = 'us_remote';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks[this.track];
    const targetTitles = trackConfig.targetTitles;

    // Fetch the latest hiring thread
    const thread = await fetchLatestHiringThread();
    if (!thread) {
      console.warn('[HN Hiring] No hiring thread found');
      return [];
    }

    console.log(`[HN Hiring] Found thread: ${thread.title} (${thread.objectID})`);

    // Fetch all comments from the thread
    const comments = await fetchThreadComments(thread.objectID);
    console.log(`[HN Hiring] Fetched ${comments.length} comments`);

    // Parse each comment for job postings
    const postings: RawJobPosting[] = [];

    for (const comment of comments) {
      const parsed = parseHnJobComment(comment, targetTitles);
      if (parsed) {
        const posting: RawJobPosting = {
          externalId: parsed.externalId!,
          applyUrl: parsed.applyUrl!,
          sourceUrl: parsed.sourceUrl!,
          company: parsed.company!,
          title: parsed.title!,
          track: this.track,
          contractTypes: parsed.contractTypes!,
          location: parsed.location!,
          remotePolicy: parsed.remotePolicy!,
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: null,
          descriptionMd: parsed.descriptionMd!,
          atsType: parsed.atsType ?? null,
          discoveredAt: new Date(comment.created_at).getTime(),
          metadata: parsed.metadata,
        };
        postings.push(posting);
      }
    }

    console.log(`[HN Hiring] Parsed ${postings.length} job postings`);
    return postings;
  }
}