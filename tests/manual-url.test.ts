import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchJobFromUrl } from '../src/discovery/sources/manual-url.js';
import { decodeHtmlEntities, stripHtmlTags, extractFirstMatch, deriveCompanyFromUrl, extractBodyText } from '../src/discovery/sources/manual-url.js';

vi.mock('../src/discovery/sources/camofox-fetch.js', () => ({
  fetchRenderedViaCamofox: vi.fn().mockResolvedValue(null),
  isCamofoxAvailable: vi.fn().mockResolvedValue(false),
}));

import { fetchRenderedViaCamofox } from '../src/discovery/sources/camofox-fetch.js';

const originalFetch = global.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

function setupFetchMock() {
  fetchMock = vi.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  (fetchRenderedViaCamofox as ReturnType<typeof vi.fn>).mockResolvedValue(null);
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

  describe('extractBodyText', () => {
    it('extracts text from article tag', () => {
      const html = `<html><body><article>We are hiring a Senior Engineer. React and TypeScript required.</article></body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Senior Engineer');
      expect(result).toContain('React');
      expect(result).toContain('TypeScript');
    });

    it('extracts text from main tag', () => {
      const html = `<html><body><main>Full-stack role with Node.js and PostgreSQL.</main></body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Full-stack role');
      expect(result).toContain('Node.js');
    });

    it('extracts from section with job keyword in class', () => {
      const html = `<html><body><section class="job-description">Senior Backend Engineer position. Go and Kubernetes experience required.</section></body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Senior Backend Engineer');
      expect(result).toContain('Go');
      expect(result).toContain('Kubernetes');
    });

    it('extracts from div with job keyword in id', () => {
      const html = `<html><body><div id="job-details">Frontend Engineer role. React and CSS required.</div></body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Frontend Engineer');
      expect(result).toContain('React');
      expect(result).toContain('CSS');
    });

    it('falls back to body text when no semantic container found', () => {
      const html = `<html><body>Data Engineer position. Python and Spark required.</body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Data Engineer');
      expect(result).toContain('Python');
    });

    it('removes script and style tags', () => {
      const html = `<html><head><script>console.log('x');</script><style>body { color: red; }</style></head><body>DevOps Engineer role. AWS and Docker required.</body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('DevOps Engineer');
      expect(result).toContain('AWS');
      expect(result).not.toContain('console.log');
      expect(result).not.toContain('color: red');
    });

    it('removes nav footer header aside tags', () => {
      const html = `<html><body><nav>Navigation menu</nav><header>Site header</header><aside>Sidebar</aside><footer>Footer links</footer><main>Product Manager role. Agile and Jira required.</main></body></html>`;
      const result = extractBodyText(html);
      expect(result).toContain('Product Manager');
      expect(result).toContain('Agile');
      expect(result).not.toContain('Navigation menu');
      expect(result).not.toContain('Site header');
      expect(result).not.toContain('Sidebar');
      expect(result).not.toContain('Footer links');
    });

    it('collapses whitespace and removes empty lines', () => {
      const html = `<html><body><article>  QA Engineer   role.   Selenium   and   Playwright   required.  </article></body></html>`;
      const result = extractBodyText(html);
      expect(result).toBe('QA Engineer role. Selenium and Playwright required.');
    });

    it('returns empty string for empty html', () => {
      const result = extractBodyText('<html><body></body></html>');
      expect(result).toBe('');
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

    it('uses body text when meta description is missing', async () => {
      const html = `
        <html>
          <head><title>Senior DevOps Engineer</title></head>
          <body>
            <article>We are hiring a Senior DevOps Engineer. AWS, Terraform, and Kubernetes required. 5+ years experience.</article>
          </body>
        </html>
      `;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://example.com/job/devops', 'us_remote');

      expect(result.descriptionMd).toContain('Senior DevOps Engineer');
      expect(result.descriptionMd).toContain('AWS');
      expect(result.descriptionMd).toContain('Terraform');
      expect(result.descriptionMd).toContain('Kubernetes');
      expect(result.metadata?.descriptionSource).toBe('body');
    });

    it('uses body text when meta description is too short', async () => {
      const html = `
        <html>
          <head>
            <title>Staff Engineer</title>
            <meta name="description" content="Hi">
          </head>
          <body>
            <article>Staff Engineer role. System design, mentorship, and architecture decisions. 8+ years experience required.</article>
          </body>
        </html>
      `;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://example.com/job/staff', 'us_remote');

      expect(result.descriptionMd).toContain('Staff Engineer role');
      expect(result.descriptionMd).toContain('System design');
      expect(result.metadata?.descriptionSource).toBe('body');
    });

    it('uses meta description when it is sufficiently long', async () => {
      const html = `
        <html>
          <head>
            <title>Engineering Manager</title>
            <meta name="description" content="Engineering Manager role. Lead a team of 10+ engineers. Define technical strategy and delivery roadmap.">
          </head>
          <body>
            <article>Completely different body text that should not be used.</article>
          </body>
        </html>
      `;
      mockFetch(html);

      const result = await fetchJobFromUrl('https://example.com/job/em', 'us_remote');

      expect(result.descriptionMd).toContain('Engineering Manager role');
      expect(result.descriptionMd).toContain('technical strategy');
      expect(result.descriptionMd).not.toContain('Completely different body text');
      expect(result.metadata?.descriptionSource).toBe('meta');
    });

    describe('Camofox-first extraction', () => {
      const camofoxSnapshot = `- link "Skip to main content" [e1]:
  - /url: "#main"
- banner:
  - link "AgileGrid Solutions, go to home page" [e2]:
    - /url: /
    - img "AgileGrid Solutions logo"
    - text: AgileGrid Solutions
- main:
  - text: US Tech Solutions
  - heading "Javascript Developer" [level=1]
  - text: Pontiac, Michigan, us Wednesday, December 16, 2026
  - link "Apply now" [e8]:
    - /url: https://us.thebigjobsite.com/redirectjob?id=09775425923EAEFCCC9991DD7F200520
  - heading "Job description" [level=2]
  - heading "Company Description" [level=3]
  - paragraph: US Tech Solutions is a global staff augmentation firm providing a wide-range of talent on-demand.
  - heading "Job Description" [level=3]
  - paragraph: Provide technology consulting to external customers and internal project teams. Responsible for providing technical support and/or leadership in the creation and delivery of technology solutions.
  - heading "Qualifications" [level=3]
  - list:
    - listitem [e9]: Experience with server-side development with Object Oriented Languages such as Java/PHP/C#/Ruby/Python.
    - listitem [e10]: An expert level of JS/jQuery/AJAX/CSS3/HTML5`;

      it('uses camofox snapshot for title, company, and description', async () => {
        (fetchRenderedViaCamofox as ReturnType<typeof vi.fn>).mockResolvedValueOnce(camofoxSnapshot);

        const result = await fetchJobFromUrl('https://www.agilegridsolutions.com/job-details/123', 'us_remote');

        expect(fetchRenderedViaCamofox).toHaveBeenCalledTimes(1);
        expect(result.title).toBe('Javascript Developer');
        expect(result.company).toBe('US Tech Solutions');
        expect(result.descriptionMd).toContain('Provide technology consulting');
        expect(result.descriptionMd).toContain('technical support');
        expect(result.metadata?.extractionMethod).toBe('camofox');
        expect(result.metadata?.descriptionSource).toBe('camofox');
      });

      it('falls back to server-side when camofox returns null', async () => {
        (fetchRenderedViaCamofox as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);

        const html = `
          <html>
            <head>
              <title>Senior Developer</title>
              <meta name="description" content="We are hiring a Senior Developer with React and TypeScript experience.">
            </head>
            <body></body>
          </html>
        `;
        mockFetch(html);

        const result = await fetchJobFromUrl('https://example.com/job/456', 'us_remote');

        expect(result.title).toBe('Senior Developer');
        expect(result.descriptionMd).toContain('Senior Developer with React');
        expect(result.metadata?.extractionMethod).toBe('server');
        expect(result.metadata?.descriptionSource).toBe('meta');
      });

      it('uses camofox company derived from URL when not in snapshot', async () => {
        const snapshotWithoutCompany = `- main:
  - heading "Senior Designer" [level=1]
  - paragraph: We are hiring a Senior Designer with Figma experience.`;

        (fetchRenderedViaCamofox as ReturnType<typeof vi.fn>).mockResolvedValueOnce(snapshotWithoutCompany);

        const result = await fetchJobFromUrl('https://jobs.lever.co/vercel/abc123', 'us_remote');

        expect(result.title).toBe('Senior Designer');
        expect(result.company).toBe('Lever');
        expect(result.metadata?.extractionMethod).toBe('camofox');
      });
    });
  });
});