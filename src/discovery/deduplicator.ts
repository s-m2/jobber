import { createHash } from 'node:crypto';
import { URL } from 'node:url';
import type { RawJobPosting } from './types.js';


export function canonicalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.protocol = 'https:';
    parsed.hostname = parsed.hostname.toLowerCase();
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
    const sortedParams = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    parsed.search = '';
    for (const [key, value] of sortedParams) {
      parsed.searchParams.append(key, value);
    }
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return url.toLowerCase().replace(/\/+$/, '');
  }
}


export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\b(inc\.?|llc\.?|ltd\.?|gmbh|sp\.?\s*z\.?\s*o\.?\s*o\.?|s\.?\s*a\.?|ag|plc|co\.?|group|holdings?|technologies?|tech|solutions?|systems?|software|services?|consulting|digital|labs?|studio|ventures?)\b\.?/gi, '')
    .replace(/^\b(the|a|an)\s+/i, '')
    .replace(/[.,'"()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}


export function normalizeJobTitle(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/^\b(senior|lead|principal|staff|junior|entry|mid|level\s*\d+)\s+/i, '')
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
    .replace(/[.,'"()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}


export function generateDedupHash(posting: RawJobPosting): string {
  const companyNorm = normalizeCompanyName(posting.company);
  const titleNorm = normalizeJobTitle(posting.title);
  const combined = `${companyNorm}|${titleNorm}`;
  return createHash('sha256').update(combined).digest('hex').slice(0, 16);
}


export function generateUrlHash(url: string): string {
  const canonical = canonicalizeUrl(url);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}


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


export interface DedupResult {
  isDuplicate: boolean;
  matchedBy: 'url' | 'fuzzy' | null;
  existingPosting?: RawJobPosting;
}


export function findDuplicate(
  newPosting: RawJobPosting,
  existingPostings: RawJobPosting[]
): DedupResult {
  const newKeys = generateDedupKeys(newPosting);

  for (const existing of existingPostings) {
    const existingKeys = generateDedupKeys(existing);

    if (newKeys.urlHash === existingKeys.urlHash) {
      return {
        isDuplicate: true,
        matchedBy: 'url',
        existingPosting: existing,
      };
    }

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