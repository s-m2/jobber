import type { JobSource, RawJobPosting, ContractType, RemotePolicy, Track } from '../types.js';
import type { Preferences } from '../../core/config.js';
import { normalizeContractType, normalizeRemotePolicy, detectAtsType } from '../types.js';

export interface NoFluffJobsPosting {
  id: string;
  name: string;
  location: {
    places: Array<{
      city: string;
      country: string;
      geoLocation: {
        latitude: number;
        longitude: number;
      };
    }>;
    remote: boolean;
  };
  salary: {
    from: number;
    to: number;
    currency: string;
    period: string;
  } | null;
  employmentTypes: Array<{
    type: string;
    name: string;
  }>;
  seniority: string;
  technology: string;
  url: string;
  criteriaSearch: string;
  description: string;
  publishedAt: string;
  updatedAt: string;
}

interface NoFluffJobsResponse {
  postings: NoFluffJobsPosting[];
  total: number;
  page: number;
  limit: number;
}

export function mapEmploymentType(type: string): ContractType | null {
  const normalized = type.toLowerCase().replace(/[\s\-_]/g, '');
  const mapping: Record<string, ContractType> = {
    b2b: 'b2b',
    uop: 'uop',
    mandatecontract: 'b2b', // umowa zlecenie
    umowazlecenie: 'b2b', // umowa zlecenie
    contract: 'b2b',
    uod: 'b2b', // umowa o dzieło
    umowaodzielo: 'b2b', // umowa o dzieło
    umowaodzieło: 'b2b', // umowa o dzieło (with Polish character)
  };
  return mapping[normalized] ?? normalizeContractType(type);
}

export function mapLocation(posting: NoFluffJobsPosting): { location: string; remotePolicy: RemotePolicy } {
  const places = posting.location.places;
  const isRemote = posting.location.remote;

  if (places.length === 0) {
    return { location: 'Remote', remotePolicy: isRemote ? 'remote_global' : 'unknown' };
  }

  const cities = places.map(p => p.city).filter(Boolean);
  const countries = places.map(p => p.country).filter(Boolean);

  let location = cities.join(', ');
  if (countries.length > 0) {
    location += `, ${countries.join(', ')}`;
  }

  let remotePolicy: RemotePolicy = 'unknown';
  if (isRemote) {
    // Check if Poland-specific remote
    if (countries.some(c => c.toLowerCase().includes('poland') || c.toLowerCase() === 'pl')) {
      remotePolicy = 'remote_pl';
    } else if (countries.some(c => {
      const lower = c.toLowerCase();
      return ['de', 'fr', 'nl', 'es', 'it', 'se', 'no', 'dk', 'fi', 'at', 'be', 'ie', 'pt', 'cz', 'sk', 'hu', 'ro', 'bg', 'hr', 'si', 'ee', 'lv', 'lt', 'gr', 'cy', 'mt', 'lu', 'germany', 'france', 'netherlands', 'spain', 'italy', 'sweden', 'norway', 'denmark', 'finland', 'austria', 'belgium', 'ireland', 'portugal', 'czechia', 'slovakia', 'hungary', 'romania', 'bulgaria', 'croatia', 'slovenia', 'estonia', 'latvia', 'lithuania', 'greece', 'cyprus', 'malta', 'luxembourg'].includes(lower);
    })) {
      remotePolicy = 'remote_eu';
    } else {
      remotePolicy = 'remote_global';
    }
  } else if (cities.some(c => c.toLowerCase().includes('krakow') || c.toLowerCase().includes('kraków'))) {
    remotePolicy = 'hybrid'; // Assuming hybrid if onsite in Krakow
  } else {
    remotePolicy = 'onsite';
  }

  return { location, remotePolicy };
}

export function extractSalary(posting: NoFluffJobsPosting): { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null } {
  if (!posting.salary) {
    return { salaryMin: null, salaryMax: null, salaryCurrency: null };
  }
  return {
    salaryMin: posting.salary.from,
    salaryMax: posting.salary.to,
    salaryCurrency: posting.salary.currency.toUpperCase(),
  };
}

function mapRemotePolicyFromEmploymentType(employmentTypes: Array<{ type: string; name: string }>): RemotePolicy {
  const types = employmentTypes.map(e => e.type.toLowerCase());
  if (types.some(t => t.includes('remote'))) {
    return 'remote_pl'; // Default to Poland remote for NoFluffJobs
  }
  return 'unknown';
}

export class NoFluffJobsSource implements JobSource {
  readonly name = 'nofluffjobs' as const;
  readonly track = 'pl_eu_english' as const;

  private baseUrl = 'https://nofluffjobs.com/api/search/posting';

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

    const contractTypes = trackConfig.contractTypes.length > 0 ? trackConfig.contractTypes : ['B2B', 'UoP'];

    const allPostings: RawJobPosting[] = [];

    // Fetch first few pages (limit to 3 pages to avoid too many requests)
    for (let page = 1; page <= 3; page++) {
      try {
        const response = await this.fetchPage(page, targetTitles, contractTypes);
        const postings = this.parsePostings(response.postings, excludeKeywords);
        allPostings.push(...postings);

        if (postings.length === 0 || response.postings.length < response.limit) {
          break; // No more results
        }
      } catch (error) {
        console.error(`[NoFluffJobs] Failed to fetch page ${page}:`, error);
        break;
      }
    }

    return allPostings;
  }

  private async fetchPage(
    page: number,
    targetTitles: string[],
    contractTypes: string[]
  ): Promise<NoFluffJobsResponse> {
    // Build criteria search from target titles
    const criteriaSearch = targetTitles.join(' OR ');

    const body = {
      criteriaSearch,
      page,
      limit: 50,
      salaryCurrency: 'PLN',
      salaryPeriod: 'monthly',
      region: 'pl', // Poland
      employmentTypes: contractTypes.map(t => t.toLowerCase()),
      seniority: [],
      technology: [],
      city: ['Krakow', 'Kraków'], // Focus on Krakow
      remote: true, // Include remote
    };

    const response = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
        'Origin': 'https://nofluffjobs.com',
        'Referer': 'https://nofluffjobs.com/',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(`NoFluffJobs API error: ${response.status} ${response.statusText}`);
    }

    return response.json() as Promise<NoFluffJobsResponse>;
  }

  private parsePostings(postings: NoFluffJobsPosting[], excludeKeywords: string[]): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    for (const posting of postings) {
      // Check for excluded keywords in description/title
      const searchText = `${posting.name} ${posting.technology} ${posting.description}`.toLowerCase();
      if (excludeKeywords.some(kw => searchText.includes(kw.toLowerCase()))) {
        continue;
      }

      const { location, remotePolicy } = mapLocation(posting);
      const { salaryMin, salaryMax, salaryCurrency } = extractSalary(posting);

      // Map employment types
      const contractTypes: ContractType[] = [];
      for (const et of posting.employmentTypes) {
        const mapped = mapEmploymentType(et.type);
        if (mapped && !contractTypes.includes(mapped)) {
          contractTypes.push(mapped);
        }
      }

      // If no contract types mapped, default to B2B for Poland
      if (contractTypes.length === 0) {
        contractTypes.push('b2b');
      }

      const applyUrl = `https://nofluffjobs.com/job/${posting.id}`;
      const sourceUrl = applyUrl;

      const rawPosting: RawJobPosting = {
        externalId: posting.id,
        applyUrl,
        sourceUrl,
        company: posting.name,
        title: posting.technology,
        track: 'pl_eu_english',
        contractTypes,
        location,
        remotePolicy,
        salaryMin,
        salaryMax,
        salaryCurrency,
        descriptionMd: posting.description,
        atsType: detectAtsType(applyUrl),
        discoveredAt: Date.now(),
        metadata: {
          seniority: posting.seniority,
          publishedAt: posting.publishedAt,
          updatedAt: posting.updatedAt,
          employmentTypes: posting.employmentTypes.map(e => ({ type: e.type, name: e.name })),
        },
      };

      results.push(rawPosting);
    }

    return results;
  }
}

export const nofluffjobsSource = new NoFluffJobsSource();