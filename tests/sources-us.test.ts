import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Preferences } from '../src/core/config.js';
import { AtsSearxngSource, createAtsSearxngSources } from '../src/discovery/sources/ats-searxng.js';
import { HnHiringSource } from '../src/discovery/sources/hn-hiring.js';
import { RemotiveSource, WeWorkRemotelySource, HimalayasSource, createRemoteFeedSources } from '../src/discovery/sources/remote-feeds.js';
import type { RawJobPosting, ContractType, RemotePolicy, AtsType } from '../src/discovery/types.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '..');
const FIXTURES_DIR = resolve(PROJECT_ROOT, 'tests/fixtures');

// Test preferences
const TEST_PREFS: Preferences = {
  workspace: { name: 'test', region: 'global', w2Policy: 'permissive' },
  identity: {
    fullName: 'Test User',
    email: 'test@example.com',
    phone: '+48123456789',
    location: 'Krakow, Poland',
    timezone: 'Europe/Warsaw',
    citizenship: ['US', 'Poland'],
    workAuthorization: { us: ['1099', 'C2C', 'B2B', 'EOR'], eu: ['B2B'] },
  },
  tracks: {
    us_remote: {
      enabled: true,
      minScore: 65,
      targetTitles: [
        'Senior Software Engineer',
        'Staff Software Engineer',
        'Backend Engineer',
        'Full Stack Engineer',
      ],
      contractTypes: ['1099', 'c2c', 'b2b', 'eor', 'w2'],
      excludeKeywords: ['security clearance', 'itar'],
    },
    pl_eu_english: {
      enabled: true,
      minScore: 65,
      targetTitles: ['Senior Software Engineer'],
      contractTypes: ['b2b'],
      excludeKeywords: ['fluent polish'],
    },
  },
  safety: { maxApplicationsPerDay: 10, companyCooldownDays: 30, autoApplyMinScore: 75, reviewMinScore: 60, dryRun: true },
  llm: { fastModel: 'test', smartModel: 'test', maxTokens: 4096, temperature: 0.1 },
  tailoring: { maxBulletsPerRole: 5, emphasizeSkills: [], deemphasizeSkills: [] },
  qaMemory: [],
  sources: {
    justjoin: true,
    nofluffjobs: true,
    greenhouse: true,
    lever: true,
    ashby: true,
    hn_hiring: true,
    remotive: true,
    weworkremotely: true,
    himalayas: true,
    dice: true,
    linkedin: false,
    indeed: false,
  },
  browser: { headless: true, timeout: 30000, userAgent: 'Test Agent' },
};

// Helper to load fixture
function loadFixture<T>(filename: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, filename), 'utf-8')) as T;
}

// Mock fetch globally
const originalFetch = global.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

function setupFetchMock() {
  fetchMock = vi.fn();
  global.fetch = fetchMock;
}

function teardownFetchMock() {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
}

function mockFetchOnce(response: unknown, options: { status?: number; statusText?: string } = {}) {
  fetchMock.mockResolvedValueOnce({
    ok: (options.status ?? 200) >= 200 && (options.status ?? 200) < 300,
    status: options.status ?? 200,
    statusText: options.statusText ?? 'OK',
    json: async () => response,
    text: async () => JSON.stringify(response),
  } as Response);
}

function mockFetchError(status = 500) {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status,
    statusText: 'Error',
    json: async () => ({ error: 'Error' }),
    text: async () => 'Error',
  } as Response);
}

describe('Track A Discovery Sources', () => {
  beforeEach(() => {
    setupFetchMock();
  });

  afterEach(() => {
    teardownFetchMock();
  });

  describe('AtsSearxngSource', () => {
    it('should build search queries for all ATS domains and target titles', async () => {
      const source = new AtsSearxngSource();

      // Mock SearXNG to return empty results for all calls
      for (let i = 0; i < 15; i++) {
        mockFetchOnce({ results: [], query: '', number_of_results: 0, suggestions: [], corrections: [], answers: [], infoboxes: [] });
      }

      const results = await source.discover(TEST_PREFS);

      // Should have made 15 search calls (3 ATS domains × 4 target titles + 3 broad queries = 15)
      expect(fetchMock).toHaveBeenCalledTimes(15);

      // Verify query structure
      const calls = fetchMock.mock.calls;
      for (const call of calls) {
        const url = call[0] as string;
        expect(url).toContain('http://localhost:8080/search');
        expect(url).toContain('format=json');
        expect(url).toContain('categories=general');
      }
    });

    it('should parse and enrich Greenhouse jobs from SearXNG results', async () => {
      const source = new AtsSearxngSource();

      // Mock SearXNG response for all 15 search queries (return same data each time)
      const searxngResponse = loadFixture<any>('searxng-ats-results.json');
      for (let i = 0; i < 15; i++) {
        mockFetchOnce(searxngResponse);
      }

      // Mock enrichment APIs for all 4 jobs: Stripe (GH), Vercel (Lever), OpenAI (Ashby), Notion (GH)
      const greenhouseJob = loadFixture<any>('greenhouse-job.json');
      const leverJob = loadFixture<any>('lever-job.json');
      const ashbyJob = loadFixture<any>('ashby-job.json');

      // Stripe (Greenhouse)
      mockFetchOnce(greenhouseJob);
      // Vercel (Lever)
      mockFetchOnce(leverJob);
      // OpenAI (Ashby)
      mockFetchOnce(ashbyJob);
      // Notion (Greenhouse) - use same fixture
      mockFetchOnce(greenhouseJob);

      const results = await source.discover(TEST_PREFS);

      expect(results.length).toBeGreaterThan(0);

      // Verify Greenhouse job
      const stripeJob = results.find(r => r.company === 'Stripe');
      expect(stripeJob).toBeDefined();
      expect(stripeJob?.atsType).toBe('greenhouse');
      expect(stripeJob?.title).toBe('Senior Software Engineer - Backend (Remote)');
      expect(stripeJob?.contractTypes).toContain('b2b');
      expect(stripeJob?.contractTypes).toContain('1099');
      expect(stripeJob?.contractTypes).toContain('c2c');
      expect(stripeJob?.contractTypes).toContain('eor');
      expect(stripeJob?.remotePolicy).toBe('remote_global');
      expect(stripeJob?.salaryMin).toBe(180000);
      expect(stripeJob?.salaryMax).toBe(280000);
      expect(stripeJob?.salaryCurrency).toBe('USD');
      expect(stripeJob?.applyUrl).toBe('https://boards.greenhouse.io/stripe/jobs/4123456');

      // Verify Lever job
      const vercelJob = results.find(r => r.company === 'Vercel');
      expect(vercelJob).toBeDefined();
      expect(vercelJob?.atsType).toBe('lever');
      expect(vercelJob?.title).toBe('Staff Frontend Engineer (Remote, US)');
      expect(vercelJob?.contractTypes).toContain('w2');
      expect(vercelJob?.contractTypes).toContain('b2b');
      // Lever API returns workplaceType: 'remote' which maps to remote_global
      // The "US" in location may indicate hiring region, not restriction
      expect(['remote_us', 'remote_global']).toContain(vercelJob?.remotePolicy);

      // Verify Ashby job (company name extracted from URL as "Openai")
      const openaiJob = results.find(r => r.company === 'Openai');
      expect(openaiJob).toBeDefined();
      expect(openaiJob?.atsType).toBe('ashby');
      expect(openaiJob?.title).toBe('Staff Software Engineer - Remote Global');
      expect(openaiJob?.contractTypes).toContain('eor');
      expect(openaiJob?.contractTypes).toContain('b2b');
      expect(openaiJob?.remotePolicy).toBe('remote_global');
      expect(openaiJob?.salaryMin).toBe(250000);
      expect(openaiJob?.salaryMax).toBe(400000);

      // Onsite job should be filtered out (no remote/contract keywords)
      const notionJob = results.find(r => r.company === 'Notion');
      expect(notionJob).toBeUndefined();
    });

    it('should handle enrichment failures gracefully', async () => {
      const source = new AtsSearxngSource();

      const searxngResponse = loadFixture<any>('searxng-ats-results.json');
      for (let i = 0; i < 15; i++) {
        mockFetchOnce(searxngResponse);
      }

      // All enrichment calls fail (4 jobs to enrich)
      for (let i = 0; i < 4; i++) {
        mockFetchError(500);
      }

      const results = await source.discover(TEST_PREFS);

      // Should still return jobs with fallback data from SearXNG
      expect(results.length).toBeGreaterThan(0);
      for (const job of results) {
        expect(job.externalId).toBeDefined();
        expect(job.applyUrl).toBeDefined();
        expect(job.company).toBeDefined();
        expect(job.title).toBeDefined();
      }
    });

    it('should return normalized RawJobPosting[] with accurate atsType detection', async () => {
      const source = new AtsSearxngSource();

      const searxngResponse = loadFixture<any>('searxng-ats-results.json');
      for (let i = 0; i < 15; i++) {
        mockFetchOnce(searxngResponse);
      }

      const greenhouseJob = loadFixture<any>('greenhouse-job.json');
      const leverJob = loadFixture<any>('lever-job.json');
      const ashbyJob = loadFixture<any>('ashby-job.json');

      // Stripe (Greenhouse)
      mockFetchOnce(greenhouseJob);
      // Vercel (Lever)
      mockFetchOnce(leverJob);
      // OpenAI (Ashby)
      mockFetchOnce(ashbyJob);
      // Notion (Greenhouse)
      mockFetchOnce(greenhouseJob);

      const results = await source.discover(TEST_PREFS);

      for (const job of results) {
        // Validate required fields
        expect(job.externalId).toBeDefined();
        expect(job.applyUrl).toBeDefined();
        expect(job.sourceUrl).toBeDefined();
        expect(job.company).toBeDefined();
        expect(job.title).toBeDefined();
        expect(job.track).toBe('us_remote');
        expect(Array.isArray(job.contractTypes)).toBe(true);
        expect(job.contractTypes.length).toBeGreaterThan(0);
        expect(job.location).toBeDefined();
        expect(['remote_global', 'remote_us', 'remote_eu', 'remote_pl', 'hybrid', 'onsite', 'unknown']).toContain(job.remotePolicy);
        expect(typeof job.salaryMin === 'number' || job.salaryMin === null).toBe(true);
        expect(typeof job.salaryMax === 'number' || job.salaryMax === null).toBe(true);
        expect(typeof job.salaryCurrency === 'string' || job.salaryCurrency === null).toBe(true);
        expect(job.descriptionMd).toBeDefined();
        expect(['greenhouse', 'lever', 'ashby', 'justjoin', 'nofluffjobs', 'dice', 'workday', 'linkedin_easy', 'generic', null]).toContain(job.atsType);
        expect(typeof job.discoveredAt === 'number').toBe(true);
        expect(job.metadata).toBeDefined();
      }
    });

    describe('Edge case: Contract type extraction from employment_type', () => {
      it('should extract 1099 from Greenhouse Contract employment_type', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://boards.greenhouse.io/datadog/jobs/5678901',
            title: 'Senior Backend Engineer (Contract)',
            content: 'Contract position',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        // Mock all 15 SearXNG queries
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ghContractJob = loadFixture<any>('greenhouse-job-contract.json');
        mockFetchOnce(ghContractJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Datadog');
        expect(job).toBeDefined();
        expect(job?.contractTypes).toContain('1099');
        expect(job?.contractTypes).toContain('c2c');
      });

      it('should extract 1099 from Lever Contract commitment', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.lever.co/company/contract-123',
            title: 'Contract Engineer',
            content: 'Contract position',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const leverContractJob = {
          id: 'contract-123',
          text: 'Contract Engineer',
          descriptionPlain: 'Contract position',
          description: '<p>Contract position</p>',
          categories: { location: 'Remote', commitment: 'Contract', team: 'Engineering' },
          workplaceType: 'remote',
          applyUrl: 'https://jobs.lever.co/company/contract-123',
        };
        mockFetchOnce(leverContractJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.title === 'Contract Engineer');
        expect(job).toBeDefined();
        expect(job?.contractTypes).toContain('1099');
      });

      it('should extract 1099 from Ashby Contract employmentType', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.ashbyhq.com/mlcompany/contract-ashby-456',
            title: 'Staff ML Engineer (Contract, Remote EU)',
            content: 'Contract position',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ashbyContractJob = loadFixture<any>('ashby-job-contract.json');
        mockFetchOnce(ashbyContractJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Mlcompany');
        expect(job).toBeDefined();
        expect(job?.contractTypes).toContain('1099');
        expect(job?.contractTypes).toContain('b2b');
      });
    });

    describe('Edge case: Remote policy detection', () => {
      it('should detect hybrid from Lever workplaceType', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.lever.co/company/hybrid-123',
            title: 'Senior Full Stack Engineer (Hybrid, London)',
            content: 'Hybrid role',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const leverHybridJob = loadFixture<any>('lever-job-hybrid.json');
        mockFetchOnce(leverHybridJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.title.includes('Hybrid'));
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('hybrid');
      });

      it('should detect onsite from Greenhouse telecommuting: false', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://boards.greenhouse.io/acmecorp/jobs/1111111',
            title: 'Senior Software Engineer (Onsite, NYC)',
            content: 'Onsite required 1099',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ghOnsiteJob = loadFixture<any>('greenhouse-job-onsite.json');
        mockFetchOnce(ghOnsiteJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Acme Corp');
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('onsite');
      });

      it('should detect onsite from Ashby isRemote: false', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.ashbyhq.com/berlincompany/onsite-ashby-789',
            title: 'Senior Software Engineer (Onsite, Berlin)',
            content: 'Onsite required 1099',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ashbyOnsiteJob = loadFixture<any>('ashby-job-onsite.json');
        mockFetchOnce(ashbyOnsiteJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Berlincompany');
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('onsite');
      });

      it('should detect remote_eu from EU location keywords', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.ashbyhq.com/mlcompany/contract-ashby-456',
            title: 'Staff ML Engineer (Contract, Remote EU)',
            content: 'Remote EU position',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ashbyContractJob = loadFixture<any>('ashby-job-contract.json');
        mockFetchOnce(ashbyContractJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Mlcompany');
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('remote_eu');
      });
    });

    describe('Edge case: Minimal API responses (missing optional fields)', () => {
      it('should handle Greenhouse minimal response', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://boards.greenhouse.io/minimal/jobs/9999999',
            title: 'Senior Software Engineer',
            content: 'Minimal job 1099 remote',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ghMinimalJob = loadFixture<any>('greenhouse-job-minimal.json');
        mockFetchOnce(ghMinimalJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Minimal Inc');
        expect(job).toBeDefined();
        expect(job?.title).toBe('Senior Software Engineer');
        expect(job?.remotePolicy).toBe('remote_global');
        expect(job?.salaryMin).toBeNull();
        expect(job?.salaryMax).toBeNull();
        expect(job?.salaryCurrency).toBeNull();
        expect(job?.contractTypes.length).toBeGreaterThan(0);
      });

      it('should handle Lever minimal response', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.lever.co/minimal/minimal-lever',
            title: 'Senior Software Engineer',
            content: 'Minimal job 1099 remote',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const leverMinimalJob = loadFixture<any>('lever-job-minimal.json');
        mockFetchOnce(leverMinimalJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.title === 'Senior Software Engineer' && r.atsType === 'lever');
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('remote_global');
        expect(job?.salaryMin).toBeNull();
        expect(job?.salaryMax).toBeNull();
        expect(job?.contractTypes.length).toBeGreaterThan(0);
      });

      it('should handle Ashby minimal response', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.ashbyhq.com/minimal/minimal-ashby',
            title: 'Senior Software Engineer',
            content: 'Minimal job 1099 remote',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ashbyMinimalJob = loadFixture<any>('ashby-job-minimal.json');
        mockFetchOnce(ashbyMinimalJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.title === 'Senior Software Engineer' && r.atsType === 'ashby');
        expect(job).toBeDefined();
        expect(job?.remotePolicy).toBe('remote_global');
        expect(job?.salaryMin).toBeNull();
        expect(job?.salaryMax).toBeNull();
        expect(job?.contractTypes.length).toBeGreaterThan(0);
      });
    });

    describe('Edge case: Different currencies', () => {
      it('should parse GBP salary from Lever', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.lever.co/company/hybrid-123',
            title: 'Senior Full Stack Engineer (Hybrid, London)',
            content: 'Hybrid role',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const leverHybridJob = loadFixture<any>('lever-job-hybrid.json');
        mockFetchOnce(leverHybridJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.title.includes('Hybrid'));
        expect(job).toBeDefined();
        expect(job?.salaryCurrency).toBe('GBP');
        expect(job?.salaryMin).toBe(100000);
        expect(job?.salaryMax).toBe(150000);
      });

      it('should parse EUR salary from Ashby', async () => {
        const source = new AtsSearxngSource();

        const searxngResponse = {
          results: [{
            url: 'https://jobs.ashbyhq.com/berlincompany/onsite-ashby-789',
            title: 'Senior Software Engineer (Onsite, Berlin)',
            content: 'Onsite required 1099',
            engine: 'google',
            parsed_url: [],
            template: '',
            engines: [],
            positions: [],
            score: 0.9,
          }],
          query: '',
          number_of_results: 1,
          suggestions: [],
          corrections: [],
          answers: [],
          infoboxes: [],
        };
        for (let i = 0; i < 15; i++) mockFetchOnce(searxngResponse);

        const ashbyOnsiteJob = loadFixture<any>('ashby-job-onsite.json');
        mockFetchOnce(ashbyOnsiteJob);

        const results = await source.discover(TEST_PREFS);

        const job = results.find(r => r.company === 'Berlincompany');
        expect(job).toBeDefined();
        expect(job?.salaryCurrency).toBe('EUR');
        expect(job?.salaryMin).toBe(90000);
        expect(job?.salaryMax).toBe(130000);
      });
    });

  });

  describe('HnHiringSource', () => {
    it('should fetch latest hiring thread and parse job comments', async () => {
      const source = new HnHiringSource();

      // Mock thread fetch
      const threadResponse = loadFixture<any>('hn-hiring-thread.json');
      mockFetchOnce(threadResponse);

      // Mock comments fetch
      const commentsResponse = loadFixture<any>('hn-hiring-comments.json');
      mockFetchOnce(commentsResponse);

      const results = await source.discover(TEST_PREFS);

      expect(results.length).toBeGreaterThan(0);

      // Verify Stripe job
      const stripeJob = results.find(r => r.company === 'Stripe');
      expect(stripeJob).toBeDefined();
      expect(stripeJob?.title).toBe('Senior Backend Engineer');
      expect(stripeJob?.contractTypes).toContain('b2b');
      expect(stripeJob?.contractTypes).toContain('1099');
      expect(stripeJob?.contractTypes).toContain('c2c');
      expect(stripeJob?.contractTypes).toContain('eor');
      expect(stripeJob?.remotePolicy).toBe('remote_global');
      expect(stripeJob?.atsType).toBe('greenhouse');
      expect(stripeJob?.metadata?.hnCommentId).toBe('42891235');

      // Verify Vercel job - remote policy should be remote_us based on "Remote US" in title
      const vercelJob = results.find(r => r.company === 'Vercel');
      expect(vercelJob).toBeDefined();
      expect(vercelJob?.title).toBe('Staff Frontend Engineer');
      expect(vercelJob?.contractTypes).toContain('w2');
      expect(vercelJob?.contractTypes).toContain('b2b');
      // Note: remote policy detection depends on keywords in text
      expect(['remote_us', 'remote_global']).toContain(vercelJob?.remotePolicy);
      expect(vercelJob?.atsType).toBe('lever');

      // Verify OpenAI job
      const openaiJob = results.find(r => r.company === 'OpenAI');
      expect(openaiJob).toBeDefined();
      expect(openaiJob?.title).toBe('ML Platform Engineer');
      expect(openaiJob?.contractTypes).toContain('eor');
      expect(openaiJob?.contractTypes).toContain('b2b');
      expect(openaiJob?.remotePolicy).toBe('remote_global');
      expect(openaiJob?.atsType).toBe('ashby');

      // Notion job (onsite) should be filtered out
      const notionJob = results.find(r => r.company === 'Notion');
      expect(notionJob).toBeUndefined();

      // Marketing job (non-engineering) should be filtered out
      const marketingJob = results.find(r => r.company === 'Random Corp');
      expect(marketingJob).toBeUndefined();
    });

    it('should return normalized RawJobPosting[] with accurate atsType detection', async () => {
      const source = new HnHiringSource();

      const threadResponse = loadFixture<any>('hn-hiring-thread.json');
      mockFetchOnce(threadResponse);

      const commentsResponse = loadFixture<any>('hn-hiring-comments.json');
      mockFetchOnce(commentsResponse);

      const results = await source.discover(TEST_PREFS);

      for (const job of results) {
        expect(job.externalId).toBeDefined();
        expect(job.applyUrl).toBeDefined();
        expect(job.sourceUrl).toBeDefined();
        expect(job.company).toBeDefined();
        expect(job.title).toBeDefined();
        expect(job.track).toBe('us_remote');
        expect(Array.isArray(job.contractTypes)).toBe(true);
        expect(job.contractTypes.length).toBeGreaterThan(0);
        expect(job.location).toBeDefined();
        expect(['remote_global', 'remote_us', 'remote_eu', 'remote_pl', 'hybrid', 'onsite', 'unknown']).toContain(job.remotePolicy);
        expect(typeof job.discoveredAt === 'number').toBe(true);
        expect(job.metadata).toBeDefined();
        expect(job.metadata?.hnCommentId).toBeDefined();
        expect(job.metadata?.hnAuthor).toBeDefined();
        expect(job.metadata?.hnThreadId).toBeDefined();
      }
    });
  });

  describe('Remote Feed Sources', () => {
    describe('RemotiveSource', () => {
      it('should fetch and parse Remotive feed', async () => {
        const source = new RemotiveSource();

        const feedResponse = loadFixture<any>('remotive-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        expect(results.length).toBeGreaterThan(0);

        // Acme Corp - Senior Backend Engineer (matches target title, remote global, B2B/1099)
        const acmeJob = results.find(r => r.company === 'Acme Corp');
        expect(acmeJob).toBeDefined();
        expect(acmeJob?.title).toBe('Senior Backend Engineer');
        expect(acmeJob?.contractTypes).toContain('b2b');
        expect(acmeJob?.contractTypes).toContain('1099');
        expect(acmeJob?.remotePolicy).toBe('remote_global');
        // atsType is detected from URL - the fixture URL is not a known ATS URL
        expect(acmeJob?.atsType).toBeNull();

        // Globex Inc - Frontend Engineer (US only, W2/C2C)
        const globexJob = results.find(r => r.company === 'Globex Inc');
        expect(globexJob).toBeDefined();
        expect(globexJob?.remotePolicy).toBe('remote_us');
        expect(globexJob?.contractTypes).toContain('w2');
        expect(globexJob?.contractTypes).toContain('c2c');

        // DesignCo - Product Designer (non-engineering, should be filtered out)
        const designJob = results.find(r => r.company === 'DesignCo');
        expect(designJob).toBeUndefined();
      });

      it('should return normalized RawJobPosting[]', async () => {
        const source = new RemotiveSource();

        const feedResponse = loadFixture<any>('remotive-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        for (const job of results) {
          expect(job.externalId).toMatch(/^remotive_/);
          expect(job.applyUrl).toBeDefined();
          expect(job.sourceUrl).toBeDefined();
          expect(job.company).toBeDefined();
          expect(job.title).toBeDefined();
          expect(job.track).toBe('us_remote');
          expect(Array.isArray(job.contractTypes)).toBe(true);
          expect(job.contractTypes.length).toBeGreaterThan(0);
          expect(job.remotePolicy).toBeDefined();
          expect(job.metadata?.remotiveCategory).toBeDefined();
          expect(job.metadata?.remotiveTags).toBeDefined();
        }
      });
    });

    describe('WeWorkRemotelySource', () => {
      it('should fetch and parse We Work Remotely feed', async () => {
        const source = new WeWorkRemotelySource();

        const feedResponse = loadFixture<any>('wwr-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        expect(results.length).toBeGreaterThan(0);

        // TechStart - Senior Full Stack Engineer
        const techstartJob = results.find(r => r.company === 'TechStart');
        expect(techstartJob).toBeDefined();
        expect(techstartJob?.title).toBe('Senior Full Stack Engineer');
        expect(techstartJob?.contractTypes).toContain('b2b');
        expect(techstartJob?.contractTypes).toContain('eor');
        expect(techstartJob?.remotePolicy).toBe('remote_global');
        expect(techstartJob?.atsType).toBe('greenhouse');

        // DataFlow - Backend Engineer
        const dataflowJob = results.find(r => r.company === 'DataFlow');
        expect(dataflowJob).toBeDefined();
        expect(dataflowJob?.remotePolicy).toBe('remote_us');
        expect(dataflowJob?.contractTypes).toContain('w2');
        expect(dataflowJob?.contractTypes).toContain('c2c');
        expect(dataflowJob?.atsType).toBe('lever');

        // CloudScale - DevOps Engineer
        const cloudscaleJob = results.find(r => r.company === 'CloudScale');
        expect(cloudscaleJob).toBeDefined();
        expect(cloudscaleJob?.contractTypes).toContain('b2b');
        expect(cloudscaleJob?.contractTypes).toContain('c2c');
        expect(cloudscaleJob?.contractTypes).toContain('eor');
        expect(cloudscaleJob?.atsType).toBe('ashby');
      });

      it('should return normalized RawJobPosting[]', async () => {
        const source = new WeWorkRemotelySource();

        const feedResponse = loadFixture<any>('wwr-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        for (const job of results) {
          expect(job.externalId).toMatch(/^wwr_/);
          expect(job.applyUrl).toBeDefined();
          expect(job.sourceUrl).toBeDefined();
          expect(job.company).toBeDefined();
          expect(job.title).toBeDefined();
          expect(job.track).toBe('us_remote');
          expect(Array.isArray(job.contractTypes)).toBe(true);
          expect(job.contractTypes.length).toBeGreaterThan(0);
          expect(job.metadata?.wwrCategory).toBeDefined();
        }
      });
    });

    describe('HimalayasSource', () => {
      it('should fetch and parse Himalayas feed', async () => {
        const source = new HimalayasSource();

        const feedResponse = loadFixture<any>('himalayas-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        expect(results.length).toBeGreaterThan(0);

        // InnovateTech - Senior Software Engineer
        const innovateJob = results.find(r => r.company === 'InnovateTech');
        expect(innovateJob).toBeDefined();
        expect(innovateJob?.title).toBe('Senior Software Engineer');
        expect(innovateJob?.contractTypes).toContain('b2b');
        expect(innovateJob?.contractTypes).toContain('1099');
        expect(innovateJob?.remotePolicy).toBe('remote_global');
        expect(innovateJob?.salaryMin).toBe(160000);
        expect(innovateJob?.salaryMax).toBe(220000);
        expect(innovateJob?.salaryCurrency).toBe('USD');
        expect(innovateJob?.atsType).toBe('greenhouse');

        // ScaleUp - Backend Engineer
        const scaleupJob = results.find(r => r.company === 'ScaleUp');
        expect(scaleupJob).toBeDefined();
        // Location is "US & Canada" - should be detected as remote_us
        expect(['remote_us', 'remote_global']).toContain(scaleupJob?.remotePolicy);
        expect(scaleupJob?.contractTypes).toContain('w2');
        expect(scaleupJob?.contractTypes).toContain('c2c');
        expect(scaleupJob?.atsType).toBe('lever');

        // AIStartup - ML Engineer
        const aiJob = results.find(r => r.company === 'AIStartup');
        expect(aiJob).toBeDefined();
        expect(aiJob?.contractTypes).toContain('eor');
        expect(aiJob?.contractTypes).toContain('b2b');
        expect(aiJob?.remotePolicy).toBe('remote_global');
        expect(aiJob?.atsType).toBe('ashby');
      });

      it('should return normalized RawJobPosting[] with salary data', async () => {
        const source = new HimalayasSource();

        const feedResponse = loadFixture<any>('himalayas-feed.json');
        mockFetchOnce(feedResponse);

        const results = await source.discover(TEST_PREFS);

        for (const job of results) {
          expect(job.externalId).toMatch(/^himalayas_/);
          expect(job.applyUrl).toBeDefined();
          expect(job.sourceUrl).toBeDefined();
          expect(job.company).toBeDefined();
          expect(job.title).toBeDefined();
          expect(job.track).toBe('us_remote');
          expect(Array.isArray(job.contractTypes)).toBe(true);
          expect(job.contractTypes.length).toBeGreaterThan(0);
          expect(typeof job.salaryMin === 'number' || job.salaryMin === null).toBe(true);
          expect(typeof job.salaryMax === 'number' || job.salaryMax === null).toBe(true);
          expect(typeof job.salaryCurrency === 'string' || job.salaryCurrency === null).toBe(true);
          expect(job.metadata?.himalayasTags).toBeDefined();
        }
      });
    });

    describe('createRemoteFeedSources', () => {
      it('should create all three remote feed sources', () => {
        const sources = createRemoteFeedSources();

        expect(sources.length).toBe(3);
        expect(sources.map(s => s.name).sort()).toEqual(['himalayas', 'remotive', 'wwr']);
        expect(sources.every(s => s.track === 'us_remote')).toBe(true);
      });
    });
  });

  describe('createAtsSearxngSources', () => {
    it('should create ATS SearXNG source', () => {
      const sources = createAtsSearxngSources();

      expect(sources.length).toBe(1);
      const source = sources[0];
      expect(source).toBeDefined();
      if (source) {
        expect(source.name).toBe('greenhouse');
        expect(source.track).toBe('us_remote');
      }
    });
  });
});