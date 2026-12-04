import type { Preferences } from '../../core/config.js';
import type { JobSource, RawJobPosting, Track, ContractType, RemotePolicy, AtsType } from '../types.js';

/**
 * Remote feeds source - aggregates jobs from Remotive, We Work Remotely, and Himalayas.
 * These sources provide RSS/JSON feeds or APIs for remote job listings.
 */

// ============================================================================
// Types for each feed
// ============================================================================

interface RemotiveJob {
  id: string;
  url: string;
  title: string;
  company_name: string;
  company_logo: string;
  category: string;
  job_type: string;
  publication_date: string;
  candidate_required_location: string;
  salary: string;
  description: string;
  tags: string[];
}

interface RemotiveFeedResponse {
  jobs: RemotiveJob[];
}

interface WWRJob {
  id: string;
  title: string;
  company: string;
  url: string;
  date: string;
  location: string;
  description: string;
  apply_url: string;
  category: string;
}

interface WWRFeedResponse {
  jobs: WWRJob[];
}

interface HimalayasJob {
  id: string;
  title: string;
  company: string;
  company_logo: string;
  url: string;
  apply_url: string;
  location: string;
  job_type: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  description: string;
  tags: string[];
  is_featured: boolean;
  published_at: string;
}

interface HimalayasFeedResponse {
  jobs: HimalayasJob[];
}

// ============================================================================
// Feed URLs
// ============================================================================

const FEED_URLS = {
  remotive: 'https://remotive.io/api/remote-jobs',
  wwr: 'https://weworkremotely.com/categories/remote-programming-jobs.json',
  himalayas: 'https://himalayas.app/jobs/api?search=&remote=true&job_type=full-time&category=software-development',
} as const;

// ============================================================================
// Keywords for filtering
// ============================================================================

const REMOTE_CONTRACT_KEYWORDS = [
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
];

const ENGINEERING_KEYWORDS = [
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
  'node',
  'react',
  'typescript',
  'python',
  'go',
  'golang',
  'java',
  'kubernetes',
  'aws',
  'cloud',
];

// ============================================================================
// Utility functions
// ============================================================================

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

  for (const [type, patternList] of Object.entries(contractPatterns)) {
    for (const pattern of patternList) {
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

  // Default for these remote job boards
  return 'remote_global';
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

function matchesTargetTitles(title: string, targetTitles: string[]): boolean {
  const titleLower = title.toLowerCase();
  return targetTitles.some(target => titleLower.includes(target.toLowerCase()));
}

function hasEngineeringKeywords(text: string): boolean {
  const lower = text.toLowerCase();
  return ENGINEERING_KEYWORDS.some(kw => lower.includes(kw));
}

function hasRemoteContractKeywords(text: string): boolean {
  const lower = text.toLowerCase();
  return REMOTE_CONTRACT_KEYWORDS.some(kw => lower.includes(kw));
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'Jobber/1.0 (Job Discovery Bot)',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  return response.json() as Promise<T>;
}

// ============================================================================
// Remotive Source
// ============================================================================

export class RemotiveSource implements JobSource {
  readonly name: 'remotive' = 'remotive';
  readonly track: 'us_remote' = 'us_remote';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks[this.track];
    const targetTitles = trackConfig.targetTitles;

    try {
      const data = await fetchJson<RemotiveFeedResponse>(FEED_URLS.remotive);
      const postings: RawJobPosting[] = [];

      for (const job of data.jobs) {
        const title = job.title;
        const description = job.description;
        const combinedText = `${title} ${description} ${job.tags.join(' ')}`;

        // Filter by target titles or engineering keywords
        if (!matchesTargetTitles(title, targetTitles) && !hasEngineeringKeywords(combinedText)) {
          continue;
        }

        // Filter by remote/contract keywords
        if (!hasRemoteContractKeywords(combinedText) && !job.candidate_required_location.toLowerCase().includes('anywhere')) {
          continue;
        }

        const contractTypes = extractContractTypes(combinedText);
        const remotePolicy = determineRemotePolicy(combinedText, job.candidate_required_location);
        const atsType = detectAtsType(job.url);

        const posting: RawJobPosting = {
          externalId: `remotive_${job.id}`,
          applyUrl: job.url,
          sourceUrl: job.url,
          company: job.company_name,
          title,
          track: this.track,
          contractTypes: contractTypes.length > 0 ? contractTypes : ['b2b', '1099'],
          location: job.candidate_required_location,
          remotePolicy,
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: null,
          descriptionMd: description,
          atsType,
          discoveredAt: new Date(job.publication_date).getTime(),
          metadata: {
            remotiveCategory: job.category,
            remotiveJobType: job.job_type,
            remotiveTags: job.tags,
          },
        };

        postings.push(posting);
      }

      console.log(`[Remotive] Discovered ${postings.length} jobs`);
      return postings;
    } catch (error) {
      console.error('[Remotive] Fetch failed:', error);
      return [];
    }
  }
}

// ============================================================================
// We Work Remotely Source
// ============================================================================

export class WeWorkRemotelySource implements JobSource {
  readonly name: 'wwr' = 'wwr';
  readonly track: 'us_remote' = 'us_remote';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks[this.track];
    const targetTitles = trackConfig.targetTitles;

    try {
      const data = await fetchJson<WWRFeedResponse>(FEED_URLS.wwr);
      const postings: RawJobPosting[] = [];

      for (const job of data.jobs) {
        const title = job.title;
        const description = job.description;
        const combinedText = `${title} ${description} ${job.category}`;

        // Filter by target titles or engineering keywords
        if (!matchesTargetTitles(title, targetTitles) && !hasEngineeringKeywords(combinedText)) {
          continue;
        }

        // Filter by remote/contract keywords
        if (!hasRemoteContractKeywords(combinedText) && !job.location.toLowerCase().includes('anywhere')) {
          continue;
        }

        const contractTypes = extractContractTypes(combinedText);
        const remotePolicy = determineRemotePolicy(combinedText, job.location);
        const applyUrl = job.apply_url || job.url;
        const atsType = detectAtsType(applyUrl);

        const posting: RawJobPosting = {
          externalId: `wwr_${job.id}`,
          applyUrl,
          sourceUrl: job.url,
          company: job.company,
          title,
          track: this.track,
          contractTypes: contractTypes.length > 0 ? contractTypes : ['b2b', '1099'],
          location: job.location,
          remotePolicy,
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: null,
          descriptionMd: description,
          atsType,
          discoveredAt: new Date(job.date).getTime(),
          metadata: {
            wwrCategory: job.category,
          },
        };

        postings.push(posting);
      }

      console.log(`[We Work Remotely] Discovered ${postings.length} jobs`);
      return postings;
    } catch (error) {
      console.error('[We Work Remotely] Fetch failed:', error);
      return [];
    }
  }
}

// ============================================================================
// Himalayas Source
// ============================================================================

export class HimalayasSource implements JobSource {
  readonly name: 'himalayas' = 'himalayas';
  readonly track: 'us_remote' = 'us_remote';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks[this.track];
    const targetTitles = trackConfig.targetTitles;

    try {
      const data = await fetchJson<HimalayasFeedResponse>(FEED_URLS.himalayas);
      const postings: RawJobPosting[] = [];

      for (const job of data.jobs) {
        const title = job.title;
        const description = job.description;
        const combinedText = `${title} ${description} ${job.tags.join(' ')}`;

        // Filter by target titles or engineering keywords
        if (!matchesTargetTitles(title, targetTitles) && !hasEngineeringKeywords(combinedText)) {
          continue;
        }

        // Filter by remote/contract keywords
        if (!hasRemoteContractKeywords(combinedText) && !job.location.toLowerCase().includes('anywhere')) {
          continue;
        }

        const contractTypes = extractContractTypes(combinedText);
        const remotePolicy = determineRemotePolicy(combinedText, job.location);
        const atsType = detectAtsType(job.apply_url);

        const posting: RawJobPosting = {
          externalId: `himalayas_${job.id}`,
          applyUrl: job.apply_url,
          sourceUrl: job.url,
          company: job.company,
          title,
          track: this.track,
          contractTypes: contractTypes.length > 0 ? contractTypes : ['b2b', '1099'],
          location: job.location,
          remotePolicy,
          salaryMin: job.salary_min,
          salaryMax: job.salary_max,
          salaryCurrency: job.salary_currency,
          descriptionMd: description,
          atsType,
          discoveredAt: new Date(job.published_at).getTime(),
          metadata: {
            himalayasJobType: job.job_type,
            himalayasTags: job.tags,
            himalayasFeatured: job.is_featured,
          },
        };

        postings.push(posting);
      }

      console.log(`[Himalayas] Discovered ${postings.length} jobs`);
      return postings;
    } catch (error) {
      console.error('[Himalayas] Fetch failed:', error);
      return [];
    }
  }
}

// ============================================================================
// Factory function
// ============================================================================

export function createRemoteFeedSources(): JobSource[] {
  return [
    new RemotiveSource(),
    new WeWorkRemotelySource(),
    new HimalayasSource(),
  ];
}