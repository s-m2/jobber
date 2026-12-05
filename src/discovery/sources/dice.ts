// ============================================================================
// Discovery — Dice Source (Track A: us_remote, C2C / 1099 / contract)
// ============================================================================
//
// Discovers contract/C2C/1099 tech roles from Dice (dice.com).
// Tries the Dice job search API first, falls back to camofox-browser scraping.
// ============================================================================

import type { JobSource, RawJobPosting, ContractType, RemotePolicy } from '../types.js';
import type { Preferences } from '../../core/config.js';
import { normalizeContractType, normalizeRemotePolicy, detectAtsType } from '../types.js';

interface DiceJob {
  id: string;
  jobTitle: string;
  company: { name: string };
  location: { city: string; state: string; country: string; remote?: boolean };
  employmentType?: string;
  salary?: { min?: number; max?: number; currency?: string };
  url: string;
  description?: string;
  postedDate?: string;
}

interface DiceApiResponse {
  data: DiceJob[];
  total: number;
  page: number;
  limit: number;
}

interface CamofoxTabResponse {
  id: string;
  url: string;
  title: string;
}

interface CamofoxSnapshotResponse {
  elements: Array<{
    ref: string;
    role: string;
    name: string;
    attributes: Record<string, string>;
    children: string[];
  }>;
}

interface CamofoxExtractResponse<T> {
  data: T;
}

const CAMOFOX_URL = process.env.CAMOFOX_URL ?? 'http://localhost:9377';
const USER_ID = 'agent-jobber-discovery';
const SESSION_KEY = 'dice-discovery';

async function createCamofoxTab(url: string): Promise<string> {
  const response = await fetch(`${CAMOFOX_URL}/tabs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: USER_ID,
      sessionKey: SESSION_KEY,
      url,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to create tab: ${response.status} ${response.statusText}`);
  }

  const tab = await response.json() as CamofoxTabResponse;
  return tab.id;
}

async function waitForTabReady(tabId: string, timeout = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const response = await fetch(`${CAMOFOX_URL}/tabs/${tabId}/snapshot?userId=${USER_ID}`);
      if (response.ok) {
        const snapshot = await response.json() as CamofoxSnapshotResponse;
        if (snapshot.elements && snapshot.elements.length > 0) {
          return;
        }
      }
    } catch {
      // Ignore errors, keep waiting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Tab ${tabId} not ready after ${timeout}ms`);
}

async function extractPageData<T>(tabId: string, schema: object): Promise<T> {
  const response = await fetch(`${CAMOFOX_URL}/tabs/${tabId}/extract`, {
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

  const result = await response.json() as CamofoxExtractResponse<T>;
  return result.data;
}

async function closeTab(tabId: string): Promise<void> {
  await fetch(`${CAMOFOX_URL}/tabs/${tabId}?userId=${USER_ID}`, {
    method: 'DELETE',
  });
}

/** Map a Dice employment type string to a ContractType. */
export function mapEmploymentType(type: string): ContractType | null {
  const normalized = type.toLowerCase().replace(/[\s\-_]/g, '');
  const mapping: Record<string, ContractType> = {
    c2c: 'c2c',
    corp2corp: 'c2c',
    'corp-to-corp': 'c2c',
    '1099': '1099',
    contract: 'c2c',
    w2: 'w2',
    fulltime: 'w2',
    'full-time': 'w2',
    eor: 'eor',
    employerofrecord: 'eor',
    'employer-of-record': 'eor',
  };
  return mapping[normalized] ?? normalizeContractType(type);
}

export class DiceSource implements JobSource {
  readonly name = 'dice' as const;
  readonly track = 'us_remote' as const;

  private baseUrl = 'https://www.dice.com';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks.us_remote;
    const targetTitles = trackConfig.targetTitles.length > 0 ? trackConfig.targetTitles : [
      'Software Engineer', 'Backend Engineer', 'Frontend Engineer', 'Full Stack Engineer',
      'DevOps Engineer', 'Data Engineer', 'Platform Engineer', 'Site Reliability Engineer',
      'ML Engineer', 'AI Engineer', 'Software Developer', 'Web Developer',
      'Engineering Manager', 'Tech Lead', 'Architect',
    ];

    const excludeKeywords = trackConfig.excludeKeywords.length > 0 ? trackConfig.excludeKeywords : [
      'clearance', 'us citizenship', 'must reside', 'onsite', 'on-site',
    ];

    const contractTypes = trackConfig.contractTypes.length > 0 ? trackConfig.contractTypes : ['C2C', '1099', 'Contract'];

    const allPostings: RawJobPosting[] = [];

    // Try the Dice API first (may be blocked/require auth)
    try {
      const apiPostings = await this.fetchFromApi(targetTitles, contractTypes);
      allPostings.push(...apiPostings);
    } catch (apiError) {
      console.log('[Dice] API blocked, falling back to camofox-browser:', apiError);
      const browserPostings = await this.fetchWithBrowser(targetTitles, excludeKeywords);
      allPostings.push(...browserPostings);
    }

    // Deduplicate by externalId
    const seen = new Set<string>();
    return allPostings.filter((p) => {
      if (seen.has(p.externalId)) return false;
      seen.add(p.externalId);
      return true;
    });
  }

  private async fetchFromApi(targetTitles: string[], contractTypes: string[]): Promise<RawJobPosting[]> {
    const params = new URLSearchParams({
      q: targetTitles.join(' '),
      location: 'Remote',
      employmentType: contractTypes.join(','),
      page: '1',
      limit: '50',
    });

    const response = await fetch(`https://api.jobdice.com/jobs/v1/search?${params}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      },
    });

    if (!response.ok) {
      throw new Error(`Dice API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json() as DiceApiResponse;
    return this.parseJobs(data.data);
  }

  private async fetchWithBrowser(targetTitles: string[], excludeKeywords: string[]): Promise<RawJobPosting[]> {
    const searchUrl = `${this.baseUrl}/jobs?q=${encodeURIComponent(targetTitles.join(' '))}&location=Remote`;

    const tabId = await createCamofoxTab(searchUrl);
    try {
      await waitForTabReady(tabId);

      const schema = {
        type: 'object',
        properties: {
          jobs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', 'x-ref': 'e1' },
                title: { type: 'string', 'x-ref': 'e2' },
                company: { type: 'string', 'x-ref': 'e3' },
                location: { type: 'string', 'x-ref': 'e4' },
                employmentType: { type: 'string', 'x-ref': 'e5' },
                salary: { type: 'string', 'x-ref': 'e6' },
                url: { type: 'string', 'x-ref': 'e7' },
              },
              required: ['id', 'title', 'company', 'url'],
            },
          },
        },
        required: ['jobs'],
      };

      const result = await extractPageData<{
        jobs: Array<{
          id: string;
          title: string;
          company: string;
          location: string;
          employmentType: string;
          salary: string;
          url: string;
        }>;
      }>(tabId, schema);

      return this.parseBrowserResults(result.jobs, excludeKeywords);
    } finally {
      await closeTab(tabId);
    }
  }

  private parseJobs(jobs: DiceJob[]): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    for (const job of jobs) {
      const contractTypes: ContractType[] = [];
      if (job.employmentType) {
        const mapped = mapEmploymentType(job.employmentType);
        if (mapped && !contractTypes.includes(mapped)) {
          contractTypes.push(mapped);
        }
      }
      if (contractTypes.length === 0) {
        contractTypes.push('c2c'); // Default for Dice contract roles
      }

      const loc = job.location;
      const isRemote = loc?.remote ?? false;
      const locationParts = [loc?.city, loc?.state, loc?.country].filter(Boolean);
      const location = locationParts.length > 0 ? locationParts.join(', ') : 'Remote, US';
      const remotePolicy = isRemote ? 'remote_us' : normalizeRemotePolicy(location);

      const { salaryMin, salaryMax, salaryCurrency } = this.extractSalary(job.salary);

      const applyUrl = job.url.startsWith('http') ? job.url : `${this.baseUrl}${job.url}`;
      const sourceUrl = applyUrl;

      const rawPosting: RawJobPosting = {
        externalId: job.id,
        applyUrl,
        sourceUrl,
        company: job.company?.name ?? 'Unknown',
        title: job.jobTitle,
        track: 'us_remote',
        contractTypes,
        location,
        remotePolicy,
        salaryMin,
        salaryMax,
        salaryCurrency,
        descriptionMd: job.description ?? '',
        atsType: detectAtsType(applyUrl),
        discoveredAt: Date.now(),
        metadata: {
          state: loc?.state,
          country: loc?.country,
          postedAt: job.postedDate,
          employmentType: job.employmentType,
        },
      };

      results.push(rawPosting);
    }

    return results;
  }

  private parseBrowserResults(
    jobs: Array<{
      id: string;
      title: string;
      company: string;
      location: string;
      employmentType: string;
      salary: string;
      url: string;
    }>,
    excludeKeywords: string[]
  ): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    for (const job of jobs) {
      const searchText = `${job.title} ${job.company} ${job.location}`.toLowerCase();
      if (excludeKeywords.some((kw) => searchText.includes(kw.toLowerCase()))) {
        continue;
      }

      const contractType = mapEmploymentType(job.employmentType) || 'c2c';
      const location = job.location || 'Remote, US';
      const remotePolicy = normalizeRemotePolicy(location);

      // Parse salary string if present
      let salaryMin: number | null = null;
      let salaryMax: number | null = null;
      let salaryCurrency: string | null = null;
      const salaryMatch = job.salary.match(/(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s*(\w+)/);
      if (salaryMatch) {
        salaryMin = parseInt(salaryMatch[1]!.replace(/,/g, ''), 10);
        salaryMax = parseInt(salaryMatch[2]!.replace(/,/g, ''), 10);
        salaryCurrency = salaryMatch[3]!.toUpperCase();
      }

      const applyUrl = job.url.startsWith('http') ? job.url : `${this.baseUrl}${job.url}`;
      const sourceUrl = applyUrl;

      const rawPosting: RawJobPosting = {
        externalId: job.id,
        applyUrl,
        sourceUrl,
        company: job.company,
        title: job.title,
        track: 'us_remote',
        contractTypes: [contractType],
        location,
        remotePolicy,
        salaryMin,
        salaryMax,
        salaryCurrency,
        descriptionMd: '',
        atsType: detectAtsType(applyUrl),
        discoveredAt: Date.now(),
        metadata: {
          workplaceType: job.employmentType,
          salaryRaw: job.salary,
        },
      };

      results.push(rawPosting);
    }

    return results;
  }

  private extractSalary(salary: { min?: number; max?: number; currency?: string } | undefined): {
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string | null;
  } {
    if (!salary) {
      return { salaryMin: null, salaryMax: null, salaryCurrency: null };
    }
    return {
      salaryMin: salary.min ?? null,
      salaryMax: salary.max ?? null,
      salaryCurrency: salary.currency ?? null,
    };
  }
}

export const diceSource = new DiceSource();
