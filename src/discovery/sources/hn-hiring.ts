import type { Preferences } from '../../core/config.js';
import type { JobSource, RawJobPosting, ContractType, RemotePolicy, AtsType } from '../types.js';

const ALGOLIA_API_URL = 'https://hn.algolia.com/api/v1';
const HIRING_THREAD_QUERY = 'who is hiring';
const HIRING_THREAD_AUTHOR = 'whoishiring';

interface AlgoliaHit {
  objectID: string;
  author: string;
  created_at: string;
  title: string;
  url: string | null;
  text?: string | null;
  comment_text?: string | null;
  children?: AlgoliaHit[];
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

const JOB_POSTING_INDICATORS = [
  'hiring',
  'looking for',
  'seeking',
  'open position',
  'join our',
  'we are hiring',
  'position available',
  'role',
  'apply',
  'remote',
  'contract',
  'b2b',
  '1099',
  'c2c',
  'eor',
  'w2',
  'full-time',
  'full time',
  'benefits',
  'equity',
  'compensation',
  'salary',
];

const NON_JOB_PATTERNS = [
  /^salary/i,
  /^compensation only/i,
  /^pay range/i,
  /^\$?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\s*[-–—]\s*\$?\d{1,3}(?:,\d{3})*(?:\.\d{2})?/,
  /^https?:\/\//,
  /^www\./,
  /^remote\s*(only|ok|available)?\s*$/i,
  /^onsite\s*(only|required)?\s*$/i,
];

async function fetchLatestHiringThread(): Promise<AlgoliaHit | null> {
  const searchUrl = new URL(`${ALGOLIA_API_URL}/search_by_date`);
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
  if (!data || typeof data !== 'object' || !('hits' in data) || !Array.isArray((data as AlgoliaSearchResponse).hits)) {
    return null;
  }

  const searchResponse = data as AlgoliaSearchResponse;

  const hiringThread = searchResponse.hits.find(hit =>
    hit.title.toLowerCase().includes('who is hiring') &&
    hit.author === HIRING_THREAD_AUTHOR
  );

  return hiringThread ?? null;
}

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
  if (!data || typeof data !== 'object' || !('hits' in data) || !Array.isArray((data as AlgoliaSearchResponse).hits)) {
    return [];
  }

  const searchResponse = data as AlgoliaSearchResponse;

  return searchResponse.hits.filter(hit => {
    const body = hit.comment_text ?? hit.text;
    const storyId = hit.story_id;
    const parentId = hit.parent_id;

    return (
      storyId !== null &&
      parentId !== null &&
      parentId === storyId &&
      typeof body === 'string' &&
      body.length > 100
    );
  });
}

function looksLikeJobPosting(text: string): boolean {
  const lower = text.toLowerCase();

  for (const pattern of NON_JOB_PATTERNS) {
    if (pattern.test(lower)) {
      return false;
    }
  }

  let indicatorCount = 0;
  for (const indicator of JOB_POSTING_INDICATORS) {
    if (lower.includes(indicator)) {
      indicatorCount++;
    }
  }

  return indicatorCount >= 2;
}

function parseCompanyAndTitle(firstLine: string): { company: string; title: string } {
  const separators = [' - ', ' | ', ' – ', ' — ', ' :: ', ': '];

  for (const sep of separators) {
    const parts = firstLine.split(sep);
    if (parts.length >= 2) {
      const company = parts[0]!.trim();
      const title = parts[1]!.trim();
      if (company.length > 1 && title.length > 1) {
        return { company, title };
      }
    }
  }

  const words = firstLine.split(/\s+/);
  if (words.length >= 3) {
    const potentialCompany = words.slice(0, 2).join(' ');
    const potentialTitle = words.slice(2).join(' ');
    return { company: potentialCompany, title: potentialTitle };
  }

  return { company: 'Unknown Company', title: firstLine };
}

function parseHnJobComment(comment: AlgoliaHit, targetTitles: string[]): Partial<RawJobPosting> | null {
  const rawText = comment.comment_text ?? comment.text ?? '';
  const text = rawText
    .replace(/<p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/g, '/');
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  if (lines.length < 3) return null;

  if (!looksLikeJobPosting(text)) {
    return null;
  }

  const firstLine = lines[0]!;
  const { company, title } = parseCompanyAndTitle(firstLine);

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

  let applyUrl = comment.url ?? `https://news.ycombinator.com/item?id=${comment.objectID}`;
  const urlMatch = text.match(/https?:\/\/[^\s)]+/);
  if (urlMatch) {
    applyUrl = urlMatch[0];
  }

  const contractTypes = extractContractTypes(text);
  const remotePolicy = determineRemotePolicy(text, location);

  const titleLower = title.toLowerCase();
  const matchesTargetTitle = targetTitles.some(target =>
    titleLower.includes(target.toLowerCase())
  );

  const hasEngineeringKeyword = HN_TITLE_KEYWORDS.some(kw =>
    titleLower.includes(kw) || text.toLowerCase().includes(kw)
  );

  if (!matchesTargetTitle && !hasEngineeringKeyword) {
    return null;
  }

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

export class HnHiringSource implements JobSource {
  readonly name = 'hn_hiring' as const;
  readonly track = 'us_remote' as const;

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks[this.track];
    const targetTitles = trackConfig.targetTitles;

    const thread = await fetchLatestHiringThread();
    if (!thread) {
      console.warn('[HN Hiring] No hiring thread found');
      return [];
    }

    console.log(`[HN Hiring] Found thread: ${thread.title} (${thread.objectID})`);

    const comments = await fetchThreadComments(thread.objectID);
    console.log(`[HN Hiring] Fetched ${comments.length} top-level comments`);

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