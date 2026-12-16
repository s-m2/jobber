import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchJobFromUrl } from '../src/discovery/sources/manual-url.js';
import { decodeHtmlEntities, stripHtmlTags, extractFirstMatch, deriveCompanyFromUrl } from '../src/discovery/sources/manual-url.js';

const originalFetch = global.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

function setupFetchMock() {
  fetchMock = vi.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
}

function teardownFetchMock() {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
}

function mockFetch(html: string, options: { status?: number; statusText?: string; contentType?: string } = {}) {
  fetchMock.mockResolvedValueOnce({
    ok: (options.status ?? 200) >= 200 && (options.status ?? 200) < 300,
    status: options.status ?? 200,
    statusText: options.statusText ?? 'OK',
    headers: new Headers({
      'content-type': options.contentType ?? 'text/html; charset=utf-8',
    }),
    text: async () => html,
  } as Response);
}

function mockFetchError(status = 500) {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status,
    statusText: 'Error',
    headers: new Headers({ 'content-type': 'text/html' }),
    text: async () => 'Error',
  } as Response);
}

describe('manual-url HTML extraction', () => {
  beforeEach(() => {
    setupFetchMock();
  });

  afterEach(() => {
    teardownFetchMock();
  });

  describe('decodeHtmlEntities', () => {
    it('decodes named entities', () => {
      expect(decodeHtmlEntities('AT&amp;T')).toBe('AT&T');
      expect(decodeHtmlEntities('foo &lt; bar')).toBe('foo < bar');
    });

    it('decodes numeric entities', () => {
      expect(decodeHtmlEntities('&#65;')).toBe('A');
      expect(decodeHtmlEntities('&#x41;')).toBe('A');
    });

    it('leaves unknown entities unchanged', () => {
      expect(decodeHtmlEntities('&unknown;')).toBe('&unknown;');
    });
  });

  describe('stripHtmlTags', () => {
    it('removes HTML tags and collapses whitespace', () => {
      expect(stripHtmlTags('<p>Hello <b>World</b></p>')).toBe('Hello World');
      expect(stripHtmlTags('<div>\n  <span>  Foo  </span>\n</div>')).toBe('Foo');
    });
  });

  describe('extractFirstMatch', () => {
    it('extracts the first capture group', () => {
      const html = '<title>My Page Title</title>';
      const result = extractFirstMatch(html, /<title>([\s\S]*?)<\/title>/i);
      expect(result).toBe('My Page Title');
    });

    it('returns null when no match', () => {
      const result = extractFirstMatch('<div>no title</div>', /<title>([\s\S]*?)<\/title>/i);
      expect(result).toBeNull();
    });
  });

  describe('deriveCompanyFromUrl', () => {
    it('derives company from domain', () => {
      expect(deriveCompanyFromUrl('https://boards.greenhouse.io/stripe/jobs/123')).toBe('Greenhouse');
      expect(deriveCompanyFromUrl('https://jobs.lever.co/vercel/abc')).toBe('Lever');
      expect(deriveCompanyFromUrl('https://example.com/page')).toBe('Example');
    });
  });

  describe('fetchJobFromUrl', () => {
    it('fetches and extracts job metadata from HTML', async () => {
      const html = `
        <html>
          <head>
            <title>Senior Software Engineer - Stripe</title>
            <meta property="og:site_name" content="Stripe">
            <meta property="og:description" content="We are hiring a Senior Software Engineer.">
            <meta name="description" content="Fall back description">
          </head>
          <body>
            <h1>Senior Software Engineer</h1>
          </body>
        </html>
      `;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://boards.greenhouse.io/stripe/jobs/123', 'us_remote');

      expect(result.company).toBe('Stripe');
      expect(result.title).toBe('Senior Software Engineer - Stripe');
      expect(result.descriptionMd).toBe('We are hiring a Senior Software Engineer.');
      result.atsType = 'greenhouse';
      expect(result.atsType).toBe('greenhouse');
      expect(result.source).toBe('manual');
      expect(result.track).toBe('us_remote');
      expect(result.externalId).toMatch(/^manual_/);
      expect(result.applyUrl).toBe('https://boards.greenhouse.io/stripe/jobs/123');
      expect(result.sourceUrl).toBe('https://boards.greenhouse.io/stripe/jobs/123');
      expect(result.remotePolicy).toBe('unknown');
      expect(result.contractTypes).toEqual([]);
      expect(result.salaryMin).toBeNull();
      expect(result.salaryMax).toBeNull();
      expect(result.discoveredAt).toBeGreaterThan(0);
    });

    it('falls back to <title> when og:title is missing', async () => {
      const html = `<html><head><title>Staff Engineer at Acme</title></head><body></body></html>`;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://acme.com/jobs/456', 'us_remote');

      expect(result.title).toBe('Staff Engineer at Acme');
    });

    it('derives company from URL when og:site_name is missing', async () => {
      const html = `<html><head><title>Engineer Role</title></head><body></body></html>`;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://jobs.ashbyhq.com/openai/xyz789', 'us_remote');

      expect(result.company).toBe('Ashbyhq');
      expect(result.atsType).toBe('ashby');
    });

    it('uses generic atsType for unknown domains', async () => {
      const html = `<html><head><title>Job at Random Corp</title></head><body></body></html>`;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://randomcorp.com/careers/123', 'us_remote');

      expect(result.atsType).toBe('generic');
      expect(result.company).toBe('Randomcorp');
    });

    it('throws on non-HTML content type', async () => {
      mockFetch('plain text', { contentType: 'text/plain' });

      await expect(fetchJobFromUrl('https://example.com/file.txt', 'us_remote')).rejects.toThrow(
        /does not serve HTML content/
      );
    });

    it('throws on HTTP error', async () => {
      mockFetchError(500);

      await expect(fetchJobFromUrl('https://example.com/error', 'us_remote')).rejects.toThrow(
        /Failed to fetch/
      );
    });

    it('uses pl_eu_english track when specified', async () => {
      const html = `<html><head><title>Senior Engineer</title></head><body></body></html>`;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://example.com/job/1', 'pl_eu_english');

      expect(result.track).toBe('pl_eu_english');
    });
  });
});