import type { JobSource, RawJobPosting, ContractType, RemotePolicy } from '../types.js';
import type { Preferences } from '../../core/config.js';
import { normalizeContractType, normalizeRemotePolicy, detectAtsType } from '../types.js';

interface JustJoinOffer {
  id: string;
  title: string;
  company_name: string;
  marker_icon: string;
  workplace_type: string;
  remote_interview: boolean;
  country_code: string;
  city: string;
  employment_types: Array<{
    type: string;
    salary?: {
      from: number;
      to: number;
      currency: string;
    };
  }>;
  multilocation: Array<{
    city: string;
    country_code: string;
  }>;
  published_at: string;
  experience_level: string;
  skills: Array<{
    name: string;
    level: number;
  }>;
  description: string;
}

interface JustJoinResponse {
  data: JustJoinOffer[];
  meta: {
    total: number;
    page: number;
    per_page: number;
  };
}

interface CamofoxTabResponse {
  tabId: string;
  url: string;
  httpStatus: number | null;
  navigationOk: boolean;
}

interface CamofoxSnapshotResponse {
  url: string;
  snapshot: string;
  structure: Record<string, unknown>;
  refsCount: number;
  truncated: boolean;
  totalChars: number;
  hasMore: boolean;
  nextOffset: number | null;
}

const CAMOFOX_URL = process.env.CAMOFOX_URL ?? 'http://localhost:9377';
const USER_ID = 'agent-jobber-discovery';
const SESSION_KEY = 'justjoin-discovery';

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
  return tab.tabId;
}

async function waitForTabReady(tabId: string, timeout = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const response = await fetch(`${CAMOFOX_URL}/tabs/${tabId}/snapshot?userId=${USER_ID}`);
      if (response.ok) {
        const snapshot = await response.json() as CamofoxSnapshotResponse;
        if (snapshot.refsCount && snapshot.refsCount > 0) {
          return;
        }
      }
    } catch (_err) {
      void _err;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error(`Tab ${tabId} not ready after ${timeout}ms`);
}

async function closeTab(tabId: string): Promise<void> {
  await fetch(`${CAMOFOX_URL}/tabs/${tabId}?userId=${USER_ID}`, {
    method: 'DELETE',
  });
}

export function mapEmploymentType(type: string): ContractType | null {
  const normalized = type.toLowerCase().replace(/[\s\-_]/g, '');
  const mapping: Record<string, ContractType> = {
    b2b: 'b2b',
    uop: 'uop',
    mandatecontract: 'b2b',
    contract: 'b2b',
    uod: 'b2b',
  };
  return mapping[normalized] ?? normalizeContractType(type);
}

export function mapWorkplaceType(type: string, remoteInterview: boolean): RemotePolicy {
  const normalized = type.toLowerCase();
  if (normalized.includes('remote') || remoteInterview) {
    return 'remote_pl';
  }
  if (normalized.includes('hybrid')) {
    return 'hybrid';
  }
  return 'onsite';
}

export function extractSalary(employmentTypes: Array<{ type: string; salary?: { from: number; to: number; currency: string } }>): { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null } {
  const b2bSalary = employmentTypes.find(et => et.type.toLowerCase() === 'b2b' && et.salary);
  if (b2bSalary?.salary) {
    return {
      salaryMin: b2bSalary.salary.from,
      salaryMax: b2bSalary.salary.to,
      salaryCurrency: b2bSalary.salary.currency.toUpperCase(),
    };
  }
  const anySalary = employmentTypes.find(et => et.salary);
  if (anySalary?.salary) {
    return {
      salaryMin: anySalary.salary.from,
      salaryMax: anySalary.salary.to,
      salaryCurrency: anySalary.salary.currency.toUpperCase(),
    };
  }
  return { salaryMin: null, salaryMax: null, salaryCurrency: null };
}

export function mapLocation(offer: JustJoinOffer): string {
  const locations = [offer.city];
  if (offer.multilocation && offer.multilocation.length > 0) {
    locations.push(...offer.multilocation.map(m => m.city));
  }
  return [...new Set(locations)].join(', ');
}

export class JustJoinSource implements JobSource {
  readonly name = 'justjoin' as const;
  readonly track = 'pl_eu_english' as const;

  private baseUrl = 'https://justjoin.it';

  async discover(prefs: Preferences): Promise<RawJobPosting[]> {
    const trackConfig = prefs.tracks.pl_eu_english;
    const targetTitles = trackConfig.targetTitles.length > 0 ? trackConfig.targetTitles : [
      'Software Engineer', 'Backend Engineer', 'Frontend Engineer', 'Full Stack Engineer',
      'DevOps Engineer', 'Data Engineer', 'Platform Engineer', 'Site Reliability Engineer',
      'ML Engineer', 'AI Engineer', 'Software Developer', 'Web Developer',
      'Engineering Manager', 'Tech Lead', 'Architect'
    ];

    const excludeKeywords = trackConfig.excludeKeywords.length > 0 ? trackConfig.excludeKeywords : [
      'polish', 'polski', 'język polski', 'fluent polish', 'native polish'
    ];

    const allPostings: RawJobPosting[] = [];

    try {
      const apiPostings = await this.fetchFromApi(targetTitles);
      allPostings.push(...apiPostings);
    } catch (apiError) {
      console.log('[JustJoin.it] API blocked, falling back to camofox-browser:', apiError);
      const browserPostings = await this.fetchWithBrowser(targetTitles, excludeKeywords);
      allPostings.push(...browserPostings);
    }

    const seen = new Set<string>();
    return allPostings.filter(p => {
      if (seen.has(p.externalId)) return false;
      seen.add(p.externalId);
      return true;
    });
  }

  private async fetchFromApi(_targetTitles: string[]): Promise<RawJobPosting[]> {
    const params = new URLSearchParams({
      page: '1',
      per_page: '50',
      city: 'Krakow',
      remote: 'true',
    });

    const response = await fetch(`${this.baseUrl}/api/job-offers?${params}`, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      },
    });

    if (!response.ok) {
      throw new Error(`JustJoin.it API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json() as JustJoinResponse;
    return this.parseOffers(data.data);
  }

  private async fetchWithBrowser(targetTitles: string[], excludeKeywords: string[]): Promise<RawJobPosting[]> {
    const searchUrl = `${this.baseUrl}/job-offers?city=Krakow&remote=true&keyword=${encodeURIComponent(targetTitles.join(' OR '))}`;

    const tabId = await createCamofoxTab(searchUrl);
    try {
      await waitForTabReady(tabId);

      const snapshotResponse = await fetch(`${CAMOFOX_URL}/tabs/${tabId}/snapshot?userId=${USER_ID}`);
      if (!snapshotResponse.ok) {
        throw new Error(`Snapshot failed: ${snapshotResponse.status}`);
      }
      const snapshotData = await snapshotResponse.json() as { snapshot: string };
      const snapshotText = snapshotData.snapshot;

      return this.parseSnapshotJobs(snapshotText, excludeKeywords);
    } finally {
      await closeTab(tabId);
    }
  }

  private parseSnapshotJobs(snapshotText: string, excludeKeywords: string[]): RawJobPosting[] {
    const results: RawJobPosting[] = [];
    const lines = snapshotText.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const linkMatch = line.match(/^- link "([^"]+)" \[e\d+\]:/);
      if (!linkMatch) continue;

      let jobUrl = '';
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (!nextLine || !nextLine.startsWith('  ')) break;
        const urlMatch = nextLine.match(/- \/url:\s*"([^"]+)"/);
        if (urlMatch) {
          jobUrl = urlMatch[1]!;
          break;
        }
        j++;
      }

      if (!jobUrl || !jobUrl.includes('/offers/')) continue;

      const title = linkMatch[1]!;
      const searchText = title.toLowerCase();
      if (excludeKeywords.some(kw => searchText.includes(kw.toLowerCase()))) continue;

      let company = 'Unknown Company';
      let location = 'Krakow';
      let workplaceType = 'remote';
      let salaryText = '';

      let k = i + 1;
      let textCount = 0;
      while (k < lines.length && textCount < 5) {
        const nextLine = lines[k];
        if (!nextLine || !nextLine.startsWith('  ')) break;

        const textMatch = nextLine.match(/- text:\s*"([^"]+)"/);
        if (textMatch) {
          const text = textMatch[1]!;
          textCount++;
          if (!company || company === 'Unknown Company') {
            if (text !== title && text.length > 1 && text.length < 50) {
              company = text;
            }
          } else if (!location || location === 'Krakow') {
            if (text.length > 1 && text.length < 50 && !text.includes('PLN') && !text.includes('B2B')) {
              location = text;
            }
          } else if (!salaryText) {
            if (text.includes('PLN') || text.includes('B2B') || text.includes('remote') || text.includes('hybrid')) {
              salaryText = text;
              if (text.toLowerCase().includes('remote')) workplaceType = 'remote_global';
              else if (text.toLowerCase().includes('hybrid')) workplaceType = 'hybrid';
            }
          }
        }
        k++;
      }

      const applyUrl = jobUrl.startsWith('http') ? jobUrl : `https://justjoin.it${jobUrl}`;
      const contractType = mapEmploymentType(salaryText) || 'b2b';
      const remotePolicy = normalizeRemotePolicy(`${workplaceType} ${location}`);

      let salaryMin: number | null = null;
      let salaryMax: number | null = null;
      let salaryCurrency: string | null = null;
      const salaryMatch = salaryText.match(/(\d+)\s*[-–]\s*(\d+)\s*(\w+)/);
      if (salaryMatch) {
        salaryMin = parseInt(salaryMatch[1]!, 10);
        salaryMax = parseInt(salaryMatch[2]!, 10);
        salaryCurrency = salaryMatch[3]!.toUpperCase();
      }

      const externalId = jobUrl.split('/offers/')[1]?.split('?')[0] || jobUrl.split('/').pop() || 'unknown';

      const rawPosting: RawJobPosting = {
        externalId,
        applyUrl,
        sourceUrl: applyUrl,
        company,
        title,
        track: 'pl_eu_english',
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
          source: 'manual',
          fetchedAt: new Date().toISOString(),
          discoveryMethod: 'camofox-browser',
        },
        source: 'manual',
      };

      results.push(rawPosting);
    }

    return results;
  }

  private parseOffers(offers: JustJoinOffer[]): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    for (const offer of offers) {
      const descLower = offer.description.toLowerCase();
      if (descLower.includes('polish') || descLower.includes('polski') || descLower.includes('język polski')) {
        continue;
      }

      const contractTypes: ContractType[] = [];
      for (const et of offer.employment_types) {
        const mapped = mapEmploymentType(et.type);
        if (mapped && !contractTypes.includes(mapped)) {
          contractTypes.push(mapped);
        }
      }

      if (contractTypes.length === 0) {
        contractTypes.push('b2b');
      }

      const remotePolicy = mapWorkplaceType(offer.workplace_type, offer.remote_interview);
      const { salaryMin, salaryMax, salaryCurrency } = extractSalary(offer.employment_types);
      const location = mapLocation(offer);
      const applyUrl = `${this.baseUrl}/job-offers/${offer.id}`;
      const sourceUrl = applyUrl;

      const rawPosting: RawJobPosting = {
        externalId: offer.id,
        applyUrl,
        sourceUrl,
        company: offer.company_name,
        title: offer.title,
        track: 'pl_eu_english',
        contractTypes,
        location,
        remotePolicy,
        salaryMin,
        salaryMax,
        salaryCurrency,
        descriptionMd: offer.description,
        atsType: detectAtsType(applyUrl),
        discoveredAt: Date.now(),
        metadata: {
          markerIcon: offer.marker_icon,
          experienceLevel: offer.experience_level,
          skills: offer.skills,
          publishedAt: offer.published_at,
          countryCode: offer.country_code,
          city: offer.city,
          multilocation: offer.multilocation,
        },
      };

      results.push(rawPosting);
    }

    return results;
  }
}

export const justjoinSource = new JustJoinSource();