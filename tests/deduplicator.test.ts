import { describe, it, expect } from 'vitest';
import {
  canonicalizeUrl,
  normalizeCompanyName,
  normalizeJobTitle,
  generateDedupHash,
  generateUrlHash,
  generateDedupKeys,
  findDuplicate,
  deduplicatePostings,
} from '../src/discovery/deduplicator.js';
import type { RawJobPosting } from '../src/discovery/types.js';

function createPosting(overrides: Partial<RawJobPosting> = {}): RawJobPosting {
  return {
    externalId: 'ext-123',
    applyUrl: 'https://boards.greenhouse.io/testcorp/jobs/123',
    sourceUrl: 'https://boards.greenhouse.io/testcorp/jobs/123',
    company: 'Test Corp',
    title: 'Senior Software Engineer',
    track: 'us_remote',
    contractTypes: ['b2b', '1099'],
    location: 'Remote, US',
    remotePolicy: 'remote_us',
    salaryMin: 150000,
    salaryMax: 200000,
    salaryCurrency: 'USD',
    descriptionMd: 'Great job description',
    atsType: 'greenhouse',
    discoveredAt: Date.now(),
    ...overrides,
  };
}

describe('Deduplicator Module', () => {
  describe('canonicalizeUrl', () => {
    it('should remove tracking parameters', () => {
      const url = 'https://example.com/job/123?utm_source=linkedin&utm_medium=social&ref=homepage';
      const result = canonicalizeUrl(url);
      expect(result).not.toContain('utm_source');
      expect(result).not.toContain('utm_medium');
      expect(result).not.toContain('ref');
    });

    it('should normalize protocol to https', () => {
      const url = 'http://example.com/job/123';
      const result = canonicalizeUrl(url);
      expect(result.startsWith('https://')).toBe(true);
    });

    it('should lowercase hostname', () => {
      const url = 'https://EXAMPLE.COM/job/123';
      const result = canonicalizeUrl(url);
      expect(result).toContain('example.com');
    });

    it('should remove trailing slash', () => {
      const url = 'https://example.com/job/123/';
      const result = canonicalizeUrl(url);
      expect(result.endsWith('/')).toBe(false);
    });

    it('should sort query parameters', () => {
      const url = 'https://example.com/job?b=2&a=1';
      const result = canonicalizeUrl(url);
      expect(result).toContain('a=1&b=2');
    });

    it('should keep non-tracking parameters', () => {
      const url = 'https://example.com/job?source=greenhouse&id=123';
      const result = canonicalizeUrl(url);
      expect(result).toContain('id=123');
    });
  });

  describe('normalizeCompanyName', () => {
    it('should lowercase and trim', () => {
      expect(normalizeCompanyName('  Test Corp  ')).toBe('test corp');
    });

    it('should remove common suffixes', () => {
      expect(normalizeCompanyName('Test Corp Inc.')).toBe('test corp');
      expect(normalizeCompanyName('Test Corp LLC')).toBe('test corp');
      expect(normalizeCompanyName('Test Corp Ltd')).toBe('test corp');
      expect(normalizeCompanyName('Test Corp GmbH')).toBe('test corp');
      expect(normalizeCompanyName('Test Corp Sp. z o.o.')).toBe('test corp');
      expect(normalizeCompanyName('Test Corp S.A.')).toBe('test corp');
    });

    it('should remove "the" prefix', () => {
      expect(normalizeCompanyName('The Test Corp')).toBe('test corp');
    });

    it('should remove punctuation', () => {
      expect(normalizeCompanyName('Test, Corp.')).toBe('test corp');
      expect(normalizeCompanyName("Test Corp's")).toBe('test corps');
    });

    it('should collapse whitespace', () => {
      expect(normalizeCompanyName('Test   Corp')).toBe('test corp');
    });
  });

  describe('normalizeJobTitle', () => {
    it('should lowercase and trim', () => {
      expect(normalizeJobTitle('  Senior Software Engineer  ')).toBe('software engineer');
    });

    it('should remove seniority prefixes', () => {
      expect(normalizeJobTitle('Senior Software Engineer')).toBe('software engineer');
      expect(normalizeJobTitle('Lead Backend Engineer')).toBe('backend engineer');
      expect(normalizeJobTitle('Principal Engineer')).toBe('engineer');
      expect(normalizeJobTitle('Staff Software Engineer')).toBe('software engineer');
      expect(normalizeJobTitle('Junior Developer')).toBe('developer');
    });

    it('should normalize common title variations', () => {
      expect(normalizeJobTitle('Software Engineer')).toBe('software engineer');
      expect(normalizeJobTitle('Backend Engineer')).toBe('backend engineer');
      expect(normalizeJobTitle('Frontend Engineer')).toBe('frontend engineer');
      expect(normalizeJobTitle('Full Stack Engineer')).toBe('fullstack engineer');
      expect(normalizeJobTitle('DevOps Engineer')).toBe('devops engineer');
      expect(normalizeJobTitle('Data Engineer')).toBe('data engineer');
      expect(normalizeJobTitle('ML Engineer')).toBe('ml engineer');
      expect(normalizeJobTitle('AI Engineer')).toBe('ai engineer');
      expect(normalizeJobTitle('Platform Engineer')).toBe('platform engineer');
      expect(normalizeJobTitle('Site Reliability Engineer')).toBe('sre');
      expect(normalizeJobTitle('Software Developer')).toBe('software engineer');
      expect(normalizeJobTitle('Web Developer')).toBe('web developer');
      expect(normalizeJobTitle('Programmer')).toBe('software engineer');
    });

    it('should remove punctuation', () => {
      expect(normalizeJobTitle('Senior Software Engineer (Remote)')).toBe('software engineer remote');
    });
  });

  describe('generateDedupHash', () => {
    it('should generate consistent hash for same company and title', () => {
      const posting1 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer' });
      const posting2 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer' });
      expect(generateDedupHash(posting1)).toBe(generateDedupHash(posting2));
    });

    it('should generate different hash for different company', () => {
      const posting1 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer' });
      const posting2 = createPosting({ company: 'Other Corp', title: 'Senior Software Engineer' });
      expect(generateDedupHash(posting1)).not.toBe(generateDedupHash(posting2));
    });

    it('should generate different hash for different title', () => {
      const posting1 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer' });
      const posting2 = createPosting({ company: 'Test Corp', title: 'Backend Engineer' });
      expect(generateDedupHash(posting1)).not.toBe(generateDedupHash(posting2));
    });

    it('should be case-insensitive', () => {
      const posting1 = createPosting({ company: 'TEST CORP', title: 'SENIOR SOFTWARE ENGINEER' });
      const posting2 = createPosting({ company: 'test corp', title: 'senior software engineer' });
      expect(generateDedupHash(posting1)).toBe(generateDedupHash(posting2));
    });

    it('should ignore legal suffixes in company name', () => {
      const posting1 = createPosting({ company: 'Test Corp Inc.', title: 'Senior Software Engineer' });
      const posting2 = createPosting({ company: 'Test Corp LLC', title: 'Senior Software Engineer' });
      expect(generateDedupHash(posting1)).toBe(generateDedupHash(posting2));
    });

    it('should ignore seniority prefixes in title', () => {
      const posting1 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer' });
      const posting2 = createPosting({ company: 'Test Corp', title: 'Lead Software Engineer' });
      expect(generateDedupHash(posting1)).toBe(generateDedupHash(posting2));
    });
  });

  describe('generateUrlHash', () => {
    it('should generate consistent hash for same canonical URL', () => {
      const url1 = 'https://boards.greenhouse.io/testcorp/jobs/123?utm_source=linkedin';
      const url2 = 'https://boards.greenhouse.io/testcorp/jobs/123?utm_medium=social';
      expect(generateUrlHash(url1)).toBe(generateUrlHash(url2));
    });

    it('should generate different hash for different URLs', () => {
      expect(generateUrlHash('https://example.com/job/1')).not.toBe(generateUrlHash('https://example.com/job/2'));
    });
  });

  describe('generateDedupKeys', () => {
    it('should return both urlHash and fuzzyHash', () => {
      const posting = createPosting();
      const keys = generateDedupKeys(posting);
      expect(keys).toHaveProperty('urlHash');
      expect(keys).toHaveProperty('fuzzyHash');
      expect(typeof keys.urlHash).toBe('string');
      expect(typeof keys.fuzzyHash).toBe('string');
      expect(keys.urlHash.length).toBe(16);
      expect(keys.fuzzyHash.length).toBe(16);
    });
  });

  describe('findDuplicate', () => {
    it('should detect exact URL match', () => {
      const existing = createPosting({ applyUrl: 'https://example.com/job/123' });
      const newPosting = createPosting({ applyUrl: 'https://example.com/job/123?utm_source=test' });
      const result = findDuplicate(newPosting, [existing]);
      expect(result.isDuplicate).toBe(true);
      expect(result.matchedBy).toBe('url');
    });

    it('should detect fuzzy company+title match', () => {
      const existing = createPosting({ 
        company: 'Test Corp Inc.', 
        title: 'Senior Software Engineer',
        applyUrl: 'https://example.com/job/1'
      });
      const newPosting = createPosting({ 
        company: 'Test Corp LLC', 
        title: 'Lead Software Engineer',
        applyUrl: 'https://example.com/job/2'
      });
      const result = findDuplicate(newPosting, [existing]);
      expect(result.isDuplicate).toBe(true);
      expect(result.matchedBy).toBe('fuzzy');
    });

    it('should return no duplicate for different job', () => {
      const existing = createPosting({ 
        company: 'Test Corp', 
        title: 'Senior Software Engineer',
        applyUrl: 'https://example.com/job/1'
      });
      const newPosting = createPosting({ 
        company: 'Other Corp', 
        title: 'Backend Engineer',
        applyUrl: 'https://example.com/job/2'
      });
      const result = findDuplicate(newPosting, [existing]);
      expect(result.isDuplicate).toBe(false);
    });

    it('should prioritize URL match over fuzzy match', () => {
      const existing1 = createPosting({ company: 'Test Corp', title: 'Senior Software Engineer', applyUrl: 'https://example.com/job/1' });
      const existing2 = createPosting({ company: 'Test Corp Inc.', title: 'Lead Software Engineer', applyUrl: 'https://example.com/job/2' });
      const newPosting = createPosting({ company: 'Test Corp LLC', title: 'Software Engineer', applyUrl: 'https://example.com/job/1?ref=test' });
      const result = findDuplicate(newPosting, [existing1, existing2]);
      expect(result.isDuplicate).toBe(true);
      expect(result.matchedBy).toBe('url');
      expect(result.existingPosting).toBeDefined();
      if (result.existingPosting) {
        expect(result.existingPosting.applyUrl).toBe('https://example.com/job/1');
      }
    });
  });

  describe('deduplicatePostings', () => {
    it('should keep first occurrence and mark rest as duplicates', () => {
      const postings = [
        createPosting({ externalId: '1', company: 'Test Corp', title: 'Senior Software Engineer', applyUrl: 'https://example.com/job/1' }),
        createPosting({ externalId: '2', company: 'Test Corp Inc.', title: 'Lead Software Engineer', applyUrl: 'https://example.com/job/2' }),
        createPosting({ externalId: '3', company: 'Other Corp', title: 'Backend Engineer', applyUrl: 'https://example.com/job/3' }),
      ];
      const { unique, duplicates } = deduplicatePostings(postings);
      expect(unique.length).toBe(2);
      expect(duplicates.size).toBe(1);
      // Find the duplicate entry
      const dupEntry = [...duplicates.entries()].find(([k]) => k.externalId === '2');
      expect(dupEntry).toBeDefined();
      if (dupEntry) {
        expect(dupEntry[1].matchedBy).toBe('fuzzy');
      }
    });

    it('should handle URL-based deduplication', () => {
      const postings = [
        createPosting({ externalId: '1', applyUrl: 'https://example.com/job/123', company: 'Test Corp', title: 'Senior Software Engineer' }),
        createPosting({ externalId: '2', applyUrl: 'https://example.com/job/123?utm_source=linkedin', company: 'Test Corp', title: 'Senior Software Engineer' }),
        createPosting({ externalId: '3', applyUrl: 'https://example.com/job/456', company: 'Other Corp', title: 'Backend Engineer' }),
      ];
      const { unique, duplicates } = deduplicatePostings(postings);
      expect(unique.length).toBe(2);
      expect(duplicates.size).toBe(1);
      const dupEntry = [...duplicates.entries()].find(([k]) => k.externalId === '2');
      expect(dupEntry).toBeDefined();
      if (dupEntry) {
        expect(dupEntry[1].matchedBy).toBe('url');
        expect(dupEntry[1].existingPosting).toBeDefined();
        if (dupEntry[1].existingPosting) {
          expect(dupEntry[1].existingPosting!.applyUrl).toBe('https://example.com/job/123');
        }
      }
    });

    it('should return all unique when no duplicates', () => {
      const postings = [
        createPosting({ externalId: '1', company: 'Corp A', title: 'Engineer', applyUrl: 'https://example.com/job/1' }),
        createPosting({ externalId: '2', company: 'Corp B', title: 'Engineer', applyUrl: 'https://example.com/job/2' }),
        createPosting({ externalId: '3', company: 'Corp C', title: 'Engineer', applyUrl: 'https://example.com/job/3' }),
      ];
      const { unique, duplicates } = deduplicatePostings(postings);
      expect(unique.length).toBe(3);
      expect(duplicates.size).toBe(0);
    });

    it('should handle empty array', () => {
      const { unique, duplicates } = deduplicatePostings([]);
      expect(unique.length).toBe(0);
      expect(duplicates.size).toBe(0);
    });
  });
});