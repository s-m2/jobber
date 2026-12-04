import { createHash } from 'node:crypto';
import { URL } from 'node:url';
import type { RawJobPosting } from './types.js';

/**
 * Canonicalizes a URL for deduplication purposes.
 * - Removes tracking parameters (utm_*, ref, source, etc.)
 * - Normalizes protocol to https
 * - Removes trailing slashes
 * - Lowercases hostname
 * - Sorts query parameters for consistency
 */
export function canonicalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.protocol = 'https:';
    parsed.hostname = parsed.hostname.toLowerCase();
    // Remove common tracking parameters
    const trackingParams = new Set([
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'ref', 'referrer', 'source', 'origin', 'campaign', 'medium',
      'gclid', 'fbclid', 'msclkid', 'twclid', 'igshid',
      '_ga', '_gl', 'cmpid', 'cmp', 'mkt_tok',
    ]);
    for (const key of [...parsed.searchParams.keys()]) {
      if (trackingParams.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    // Sort remaining params for consistency
    const sortedParams = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    parsed.search = '';
    for (const [key, value] of sortedParams) {
      parsed.searchParams.append(key, value);
    }
    // Remove trailing slash from pathname unless it's the root
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    // If URL parsing fails, return a best-effort lowercase version
    return url.toLowerCase().replace(/\/+$/, '');
  }
}

/**
 * Normalizes a company name for fuzzy matching.
 * - Lowercase
 * - Remove common legal suffixes (inc, llc, ltd, gmbh, sp. z o.o., etc.)
 * - Note: "corp", "corporation", "company" are NOT removed as they're often part of the actual name
 * - Remove punctuation and extra whitespace
 * - Remove common prefixes (the, a, an)
 */
export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    // Remove common legal suffixes (at word boundaries, with optional punctuation)
    // Note: corp, corporation, company are often part of the actual brand name
    .replace(/\b(inc\.?|llc\.?|ltd\.?|gmbh|sp\.?\s*z\.?\s*o\.?\s*o\.?|s\.?\s*a\.?|ag|plc|co\.?|group|holdings?|technologies?|tech|solutions?|systems?|software|services?|consulting|digital|labs?|studio|ventures?)\b\.?/gi, '')
    // Remove common prefixes
    .replace(/^\b(the|a|an)\s+/i, '')
    // Remove punctuation
    .replace(/[.,'\"()\[\]{}]/g, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes a job title for fuzzy matching.
 * - Lowercase
 * - Remove seniority prefixes (senior, lead, principal, staff, junior, entry)
 * - Normalize common variations (but keep "software engineer" as "software engineer")
 * - Remove punctuation and extra whitespace
 */
export function normalizeJobTitle(title: string): string {
  return title
    .toLowerCase()
    .trim()
    // Remove seniority prefixes
    .replace(/^\b(senior|lead|principal|staff|junior|entry|mid|level\s*\d+)\s+/i, '')
    // Normalize common variations (keep "software engineer" as-is for better matching)
    .replace(/\bbackend\s+engineer\b/gi, 'backend engineer')
    .replace(/\bfrontend\s+engineer\b/gi, 'frontend engineer')
    .replace(/\bfull\s*stack\s+engineer\b/gi, 'fullstack engineer')
    .replace(/\bdevops\s+engineer\b/gi, 'devops engineer')
    .replace(/\bdata\s+engineer\b/gi, 'data engineer')
    .replace(/\bml\s+engineer\b/gi, 'ml engineer')
    .replace(/\bai\s+engineer\b/gi, 'ai engineer')
    .replace(/\bplatform\s+engineer\b/gi, 'platform engineer')
    .replace(/\bsite\s+reliability\s+engineer\b/gi, 'sre')
    .replace(/\bsoftware\s+developer\b/gi, 'software engineer')
    .replace(/\bweb\s+developer\b/gi, 'web developer')
    .replace(/\bprogrammer\b/gi, 'software engineer')
    .replace(/\bcoder\b/gi, 'software engineer')
    // Remove punctuation
    .replace(/[.,'\"()\[\]{}]/g, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates a fuzzy hash for a job posting based on normalized company and title.
 * Used for deduplication when URLs differ but represent the same role.
 */
export function generateDedupHash(posting: RawJobPosting): string {
  const companyNorm = normalizeCompanyName(posting.company);
  const titleNorm = normalizeJobTitle(posting.title);
  const combined = `${companyNorm}|${titleNorm}`;
  return createHash('sha256').update(combined).digest('hex').slice(0, 16);
}

/**
 * Generates a canonical URL hash for exact URL matching.
 */
export function generateUrlHash(url: string): string {
  const canonical = canonicalizeUrl(url);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/**
 * Combined deduplication key: uses both URL hash and fuzzy hash.
 * Two postings are considered duplicates if EITHER:
 * 1. Their canonical URLs match (same apply page)
 * 2. Their fuzzy company+title hashes match (same role at same company)
 */
export interface DedupKeys {
  urlHash: string;
  fuzzyHash: string;
}

export function generateDedupKeys(posting: RawJobPosting): DedupKeys {
  return {
    urlHash: generateUrlHash(posting.applyUrl),
    fuzzyHash: generateDedupHash(posting),
  };
}

/**
 * Result of deduplication check.
 */
export interface DedupResult {
  isDuplicate: boolean;
  matchedBy: 'url' | 'fuzzy' | null;
  existingPosting?: RawJobPosting;
}

/**
 * Checks if a new posting is a duplicate of any in the existing set.
 */
export function findDuplicate(
  newPosting: RawJobPosting,
  existingPostings: RawJobPosting[]
): DedupResult {
  const newKeys = generateDedupKeys(newPosting);

  for (const existing of existingPostings) {
    const existingKeys = generateDedupKeys(existing);

    // Exact URL match (highest confidence)
    if (newKeys.urlHash === existingKeys.urlHash) {
      return {
        isDuplicate: true,
        matchedBy: 'url',
        existingPosting: existing,
      };
    }

    // Fuzzy company+title match
    if (newKeys.fuzzyHash === existingKeys.fuzzyHash) {
      return {
        isDuplicate: true,
        matchedBy: 'fuzzy',
        existingPosting: existing,
      };
    }
  }

  return { isDuplicate: false, matchedBy: null };
}

/**
 * Deduplicates an array of postings, keeping the first occurrence of each unique job.
 * Returns unique postings and a map of duplicates to their matches.
 */
export function deduplicatePostings(postings: RawJobPosting[]): {
  unique: RawJobPosting[];
  duplicates: Map<RawJobPosting, DedupResult>;
} {
  const unique: RawJobPosting[] = [];
  const duplicates = new Map<RawJobPosting, DedupResult>();

  for (const posting of postings) {
    const result = findDuplicate(posting, unique);
    if (result.isDuplicate) {
      duplicates.set(posting, result);
    } else {
      unique.push(posting);
    }
  }

  return { unique, duplicates };
}