import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RawJobPosting, ContractType, RemotePolicy } from '../src/discovery/types.js';
import type { Preferences } from '../src/core/config.js';
import { nofluffjobsSource } from '../src/discovery/sources/nofluffjobs.js';
import { justjoinSource } from '../src/discovery/sources/justjoin.js';

// Import helper functions for direct testing
import {
  mapEmploymentType as nfjMapEmploymentType,
  mapLocation as nfjMapLocation,
  extractSalary as nfjExtractSalary,
} from '../src/discovery/sources/nofluffjobs.js';
import type { NoFluffJobsPosting } from '../src/discovery/sources/nofluffjobs.js';

import {
  mapEmploymentType as jjMapEmploymentType,
  mapWorkplaceType as jjMapWorkplaceType,
  extractSalary as jjExtractSalary,
  mapLocation as jjMapLocation,
} from '../src/discovery/sources/justjoin.js';

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

function createMockPreferences(overrides: Partial<Preferences> = {}): Preferences {
  return {
    workspace: { name: 'test', region: 'eu', w2Policy: 'permissive' },
    identity: {
      fullName: 'Test User',
      email: 'test@example.com',
      phone: '+48 123 456 789',
      location: 'Krakow, Poland',
      timezone: 'Europe/Warsaw',
      citizenship: ['US', 'Poland'],
      workAuthorization: { us: ['1099', 'C2C', 'B2B', 'EOR'], eu: ['B2B', 'UoP'] },
    },
    tracks: {
      us_remote: {
        enabled: true,
        minScore: 60,
        targetTitles: [],
        contractTypes: [],
        excludeKeywords: [],
      },
      pl_eu_english: {
        enabled: true,
        minScore: 60,
        targetTitles: ['Software Engineer', 'Backend Engineer'],
        contractTypes: ['B2B', 'UoP'],
        excludeKeywords: ['polish', 'polski', 'język polski'],
      },
    },
    safety: {
      maxApplicationsPerDay: 10,
      companyCooldownDays: 30,
      autoApplyMinScore: 75,
      reviewMinScore: 60,
      dryRun: true,
    },
    llm: {
      fastModel: 'openrouter/auto',
      smartModel: 'openrouter/auto',
      maxTokens: 4096,
      temperature: 0.1,
    },
    tailoring: {
      maxBulletsPerRole: 5,
      emphasizeSkills: [],
      deemphasizeSkills: [],
    },
    qaMemory: [],
    sources: {
      justjoin: true,
      nofluffjobs: true,
      greenhouse: false,
      lever: false,
      ashby: false,
      hn_hiring: false,
      remotive: false,
      weworkremotely: false,
      himalayas: false,
      dice: false,
      linkedin: false,
      indeed: false,
    },
    browser: {
      headless: true,
      timeout: 30000,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
    },
    ...overrides,
  };
}

describe('Track B Discovery Sources', () => {
  const prefs = createMockPreferences();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('NoFluffJobs Source', () => {
    it('should have correct name and track', () => {
      expect(nofluffjobsSource.name).toBe('nofluffjobs');
      expect(nofluffjobsSource.track).toBe('pl_eu_english');
    });

    it('should parse employment types correctly', () => {
      expect(nfjMapEmploymentType('B2B')).toBe('b2b');
      expect(nfjMapEmploymentType('UoP')).toBe('uop');
      expect(nfjMapEmploymentType('Umowa Zlecenie')).toBe('b2b');
      expect(nfjMapEmploymentType('Umowa o Dzieło')).toBe('b2b');
    });

    it('should map location and remote policy correctly', () => {
      // Test Krakow onsite
      const krakowPosting = {
        location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: false },
      } as Pick<NoFluffJobsPosting, 'location'>;
      const result = nfjMapLocation(krakowPosting as NoFluffJobsPosting);
      expect(result.location).toContain('Krakow');
      expect(result.remotePolicy).toBe('hybrid'); // Onsite in Krakow -> hybrid assumption

      // Test remote Poland
      const remotePlPosting = {
        location: { places: [{ city: 'Warsaw', country: 'Poland', geoLocation: { latitude: 52.23, longitude: 21.01 } }], remote: true },
      } as Pick<NoFluffJobsPosting, 'location'>;
      const result2 = nfjMapLocation(remotePlPosting as NoFluffJobsPosting);
      expect(result2.remotePolicy).toBe('remote_pl');

      // Test remote EU
      const remoteEuPosting = {
        location: { places: [{ city: 'Berlin', country: 'Germany', geoLocation: { latitude: 52.52, longitude: 13.41 } }], remote: true },
      } as Pick<NoFluffJobsPosting, 'location'>;
      const result3 = nfjMapLocation(remoteEuPosting as NoFluffJobsPosting);
      expect(result3.remotePolicy).toBe('remote_eu');
    });

    it('should extract salary correctly', () => {
      const withSalary = { salary: { from: 15000, to: 25000, currency: 'PLN', period: 'monthly' } } as Pick<NoFluffJobsPosting, 'salary'>;
      const result = nfjExtractSalary(withSalary as NoFluffJobsPosting);
      expect(result).toEqual({ salaryMin: 15000, salaryMax: 25000, salaryCurrency: 'PLN' });

      const withoutSalary = { salary: null } as Pick<NoFluffJobsPosting, 'salary'>;
      const result2 = nfjExtractSalary(withoutSalary as NoFluffJobsPosting);
      expect(result2).toEqual({ salaryMin: null, salaryMax: null, salaryCurrency: null });
    });

    it('should filter out postings with excluded keywords', async () => {
      const mockPostings = [
        {
          id: 'job-1',
          name: 'Company A',
          location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: true },
          salary: { from: 15000, to: 25000, currency: 'PLN', period: 'monthly' },
          employmentTypes: [{ type: 'B2B', name: 'B2B' }],
          seniority: 'mid',
          technology: 'Software Engineer',
          url: 'https://nofluffjobs.com/job/job-1',
          criteriaSearch: 'Software Engineer',
          description: 'Great job for Software Engineer',
          publishedAt: '2024-01-01',
          updatedAt: '2024-01-01',
        },
        {
          id: 'job-2',
          name: 'Company B',
          location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: true },
          salary: { from: 15000, to: 25000, currency: 'PLN', period: 'monthly' },
          employmentTypes: [{ type: 'B2B', name: 'B2B' }],
          seniority: 'mid',
          technology: 'Backend Engineer',
          url: 'https://nofluffjobs.com/job/job-2',
          criteriaSearch: 'Backend Engineer',
          description: 'Requires fluent polish language',
          publishedAt: '2024-01-01',
          updatedAt: '2024-01-01',
        },
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ postings: mockPostings, total: 2, page: 1, limit: 50 }),
      });

      const results = await nofluffjobsSource.discover(prefs);

      // Should only return the first job (second has excluded keyword)
      expect(results.length).toBe(1);
      const posting = results[0]!;
      expect(posting.externalId).toBe('job-1');
      expect(posting.company).toBe('Company A');
      expect(posting.title).toBe('Software Engineer');
      expect(posting.track).toBe('pl_eu_english');
      expect(posting.contractTypes).toContain('b2b');
      expect(posting.salaryMin).toBe(15000);
      expect(posting.salaryMax).toBe(25000);
      expect(posting.salaryCurrency).toBe('PLN');
      expect(posting.remotePolicy).toBe('remote_pl');
      expect(posting.atsType).toBe('nofluffjobs');
    });

    it('should return normalized RawJobPosting array', async () => {
      const mockPostings = [{
        id: 'job-123',
        name: 'Test Company Sp. z o.o.',
        location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: true },
        salary: { from: 18000, to: 30000, currency: 'PLN', period: 'monthly' },
        employmentTypes: [{ type: 'B2B', name: 'B2B' }, { type: 'UoP', name: 'UoP' }],
        seniority: 'senior',
        technology: 'Senior Software Engineer',
        url: 'https://nofluffjobs.com/job/job-123',
        criteriaSearch: 'Software Engineer',
        description: 'We are looking for a Senior Software Engineer...',
        publishedAt: '2024-01-15',
        updatedAt: '2024-01-15',
      }];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ postings: mockPostings, total: 1, page: 1, limit: 50 }),
      });

      const results = await nofluffjobsSource.discover(prefs);

      expect(results).toHaveLength(1);
      const posting = results[0]!;

      // Validate RawJobPosting structure
      expect(posting.externalId).toBe('job-123');
      expect(posting.applyUrl).toBe('https://nofluffjobs.com/job/job-123');
      expect(posting.sourceUrl).toBe('https://nofluffjobs.com/job/job-123');
      expect(posting.company).toBe('Test Company Sp. z o.o.');
      expect(posting.title).toBe('Senior Software Engineer');
      expect(posting.track).toBe('pl_eu_english');
      expect(posting.contractTypes).toEqual(expect.arrayContaining(['b2b', 'uop']));
      expect(posting.location).toContain('Krakow');
      expect(posting.remotePolicy).toBe('remote_pl');
      expect(typeof posting.salaryMin).toBe('number');
      expect(typeof posting.salaryMax).toBe('number');
      expect(posting.salaryCurrency).toBe('PLN');
      expect(posting.descriptionMd).toContain('Senior Software Engineer');
      expect(posting.atsType).toBe('nofluffjobs');
      expect(typeof posting.discoveredAt).toBe('number');
      expect(posting.metadata).toBeDefined();
    });
  });

  describe('JustJoin.it Source', () => {
    it('should have correct name and track', () => {
      expect(justjoinSource.name).toBe('justjoin');
      expect(justjoinSource.track).toBe('pl_eu_english');
    });

    it('should parse employment types correctly', () => {
      expect(jjMapEmploymentType('B2B')).toBe('b2b');
      expect(jjMapEmploymentType('UoP')).toBe('uop');
    });

    it('should map workplace type to remote policy', () => {
      expect(jjMapWorkplaceType('remote', true)).toBe('remote_pl');
      expect(jjMapWorkplaceType('hybrid', false)).toBe('hybrid');
      expect(jjMapWorkplaceType('onsite', false)).toBe('onsite');
    });

    it('should extract salary from employment types', () => {
      const withB2BSalary = [
        { type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } },
        { type: 'UoP', salary: { from: 12000, to: 20000, currency: 'PLN' } },
      ];
      const result = jjExtractSalary(withB2BSalary);
      expect(result).toEqual({ salaryMin: 15000, salaryMax: 25000, salaryCurrency: 'PLN' });

      const withoutSalary = [{ type: 'B2B' }];
      const result2 = jjExtractSalary(withoutSalary);
      expect(result2).toEqual({ salaryMin: null, salaryMax: null, salaryCurrency: null });
    });

    it('should filter out Polish language requirements', async () => {
      // Mock the API response
      const mockOffers = [
        {
          id: 'offer-1',
          title: 'Software Engineer',
          company_name: 'Company A',
          marker_icon: 'backend',
          workplace_type: 'remote',
          remote_interview: true,
          country_code: 'PL',
          city: 'Krakow',
          employment_types: [{ type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } }],
          multilocation: [],
          published_at: '2024-01-01',
          experience_level: 'mid',
          skills: [{ name: 'TypeScript', level: 4 }],
          description: 'Great job for Software Engineer',
        },
        {
          id: 'offer-2',
          title: 'Backend Engineer',
          company_name: 'Company B',
          marker_icon: 'backend',
          workplace_type: 'remote',
          remote_interview: true,
          country_code: 'PL',
          city: 'Warsaw',
          employment_types: [{ type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } }],
          multilocation: [],
          published_at: '2024-01-01',
          experience_level: 'mid',
          skills: [{ name: 'Python', level: 4 }],
          description: 'Requires fluent polski language',
        },
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: mockOffers, meta: { total: 2, page: 1, per_page: 50 } }),
      });

      const results = await justjoinSource.discover(prefs);

      // Should only return the first job (second has excluded keyword)
      expect(results.length).toBe(1);
      const posting = results[0]!;
      expect(posting.externalId).toBe('offer-1');
      expect(posting.company).toBe('Company A');
      expect(posting.title).toBe('Software Engineer');
      expect(posting.track).toBe('pl_eu_english');
      expect(posting.contractTypes).toContain('b2b');
      expect(posting.remotePolicy).toBe('remote_pl');
      expect(posting.atsType).toBe('justjoin');
    });

    it('should return normalized RawJobPosting array from API', async () => {
      const mockOffers = [{
        id: 'offer-456',
        title: 'Senior Backend Engineer',
        company_name: 'Test Corp Sp. z o.o.',
        marker_icon: 'backend',
        workplace_type: 'remote',
        remote_interview: true,
        country_code: 'PL',
        city: 'Krakow',
        employment_types: [
          { type: 'B2B', salary: { from: 20000, to: 35000, currency: 'PLN' } },
          { type: 'UoP', salary: { from: 16000, to: 28000, currency: 'PLN' } },
        ],
        multilocation: [{ city: 'Warsaw', country_code: 'PL' }],
        published_at: '2024-01-20',
        experience_level: 'senior',
        skills: [{ name: 'Node.js', level: 5 }, { name: 'PostgreSQL', level: 4 }],
        description: 'We are looking for a Senior Backend Engineer...',
      }];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: mockOffers, meta: { total: 1, page: 1, per_page: 50 } }),
      });

      const results = await justjoinSource.discover(prefs);

      expect(results).toHaveLength(1);
      const posting = results[0]!;

      // Validate RawJobPosting structure
      expect(posting.externalId).toBe('offer-456');
      expect(posting.applyUrl).toBe('https://justjoin.it/job-offers/offer-456');
      expect(posting.sourceUrl).toBe('https://justjoin.it/job-offers/offer-456');
      expect(posting.company).toBe('Test Corp Sp. z o.o.');
      expect(posting.title).toBe('Senior Backend Engineer');
      expect(posting.track).toBe('pl_eu_english');
      expect(posting.contractTypes).toEqual(expect.arrayContaining(['b2b', 'uop']));
      expect(posting.location).toContain('Krakow');
      expect(posting.remotePolicy).toBe('remote_pl');
      expect(posting.salaryMin).toBe(20000);
      expect(posting.salaryMax).toBe(35000);
      expect(posting.salaryCurrency).toBe('PLN');
      expect(posting.descriptionMd).toContain('Senior Backend Engineer');
      expect(posting.atsType).toBe('justjoin');
      expect(typeof posting.discoveredAt).toBe('number');
      expect(posting.metadata).toBeDefined();
      expect(posting.metadata?.experienceLevel).toBe('senior');
      expect(posting.metadata?.skills).toHaveLength(2);
    });

    it('should handle multilocation correctly', async () => {
      const mockOffers = [{
        id: 'offer-multi',
        title: 'Full Stack Engineer',
        company_name: 'Multi Location Corp',
        marker_icon: 'fullstack',
        workplace_type: 'hybrid',
        remote_interview: false,
        country_code: 'PL',
        city: 'Krakow',
        employment_types: [{ type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } }],
        multilocation: [
          { city: 'Warsaw', country_code: 'PL' },
          { city: 'Gdansk', country_code: 'PL' },
        ],
        published_at: '2024-01-01',
        experience_level: 'mid',
        skills: [],
        description: 'Hybrid role in multiple cities',
      }];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: mockOffers, meta: { total: 1, page: 1, per_page: 50 } }),
      });

      const results = await justjoinSource.discover(prefs);

      expect(results).toHaveLength(1);
      const posting = results[0]!;
      expect(posting.location).toContain('Krakow');
      expect(posting.location).toContain('Warsaw');
      expect(posting.location).toContain('Gdansk');
      expect(posting.remotePolicy).toBe('hybrid');
    });
  });

  describe('Both sources return track=pl_eu_english', () => {
    it('nofluffjobsSource returns pl_eu_english track', async () => {
      const mockPostings = [{
        id: 'job-1',
        name: 'Company A',
        location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: true },
        salary: { from: 15000, to: 25000, currency: 'PLN', period: 'monthly' },
        employmentTypes: [{ type: 'B2B', name: 'B2B' }],
        seniority: 'mid',
        technology: 'Software Engineer',
        url: 'https://nofluffjobs.com/job/job-1',
        criteriaSearch: 'Software Engineer',
        description: 'Great job',
        publishedAt: '2024-01-01',
        updatedAt: '2024-01-01',
      }];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ postings: mockPostings, total: 1, page: 1, limit: 50 }),
      });

      const results = await nofluffjobsSource.discover(prefs);
      expect(results.every(r => r.track === 'pl_eu_english')).toBe(true);
    });

    it('justjoinSource returns pl_eu_english track', async () => {
      const mockOffers = [{
        id: 'offer-1',
        title: 'Software Engineer',
        company_name: 'Company A',
        marker_icon: 'backend',
        workplace_type: 'remote',
        remote_interview: true,
        country_code: 'PL',
        city: 'Krakow',
        employment_types: [{ type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } }],
        multilocation: [],
        published_at: '2024-01-01',
        experience_level: 'mid',
        skills: [],
        description: 'Great job',
      }];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: mockOffers, meta: { total: 1, page: 1, per_page: 50 } }),
      });

      const results = await justjoinSource.discover(prefs);
      expect(results.every(r => r.track === 'pl_eu_english')).toBe(true);
    });

    it('both sources return accurate contractTypes', async () => {
      const mockPostings = [{
        id: 'job-1',
        name: 'Company A',
        location: { places: [{ city: 'Krakow', country: 'Poland', geoLocation: { latitude: 50.06, longitude: 19.94 } }], remote: true },
        salary: { from: 15000, to: 25000, currency: 'PLN', period: 'monthly' },
        employmentTypes: [{ type: 'B2B', name: 'B2B' }, { type: 'UoP', name: 'UoP' }],
        seniority: 'mid',
        technology: 'Software Engineer',
        url: 'https://nofluffjobs.com/job/job-1',
        criteriaSearch: 'Software Engineer',
        description: 'Great job',
        publishedAt: '2024-01-01',
        updatedAt: '2024-01-01',
      }];

      const mockOffers = [{
        id: 'offer-1',
        title: 'Software Engineer',
        company_name: 'Company B',
        marker_icon: 'backend',
        workplace_type: 'remote',
        remote_interview: true,
        country_code: 'PL',
        city: 'Krakow',
        employment_types: [{ type: 'B2B', salary: { from: 15000, to: 25000, currency: 'PLN' } }],
        multilocation: [],
        published_at: '2024-01-01',
        experience_level: 'mid',
        skills: [],
        description: 'Great job',
      }];

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ postings: mockPostings, total: 1, page: 1, limit: 50 }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: mockOffers, meta: { total: 1, page: 1, per_page: 50 } }),
        });

      const nfjResults = await nofluffjobsSource.discover(prefs);
      const jjResults = await justjoinSource.discover(prefs);

      // NoFluffJobs should have both b2b and uop
      expect(nfjResults[0]!.contractTypes).toEqual(expect.arrayContaining(['b2b', 'uop']));

      // JustJoin should have b2b
      expect(jjResults[0]!.contractTypes).toEqual(expect.arrayContaining(['b2b']));
    });
  });
});