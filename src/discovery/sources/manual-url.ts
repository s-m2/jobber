import type { RawJobPosting, ContractType, RemotePolicy, AtsType } from '../types.js';
import { detectAtsType } from '../types.js';
import { createHash } from 'node:crypto';

const HTML_TITLE_REGEX = /<title[^>]*>([\s\S]*?)<\/title>/i;
const HTML_META_DESC_REGEX = /<meta[^>]+name\s*=\s*["']description["'][^>]+content\s*=\s*["']([^"']*)["'][^>]*>/i;
const HTML_OG_TITLE_REGEX = /<meta[^>]+property\s*=\s*["']og:title["'][^>]+content\s*=\s*["']([^"']*)["'][^>]*>/i;
const HTML_OG_SITE_NAME_REGEX = /<meta[^>]+property\s*=\s*["']og:site_name["'][^>]+content\s*=\s*["']([^"']*)["'][^>]*>/i;
const HTML_OG_DESC_REGEX = /<meta[^>]+property\s*=\s*["']og:description["'][^>]+content\s*=\s*["']([^"']*)["'][^>]*>/i;

const HTML_ENTITY_REGEX = /&([a-z]+|#\d+|#x[0-9a-fA-F]+);/g;

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(HTML_ENTITY_REGEX, (match, entity) => {
    if (entity.startsWith('#')) {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        return String.fromCharCode(parseInt(entity.slice(2), 16));
      }
      return String.fromCharCode(parseInt(entity.slice(1), 10));
    }
    return HTML_ENTITIES[entity] ?? match;
  });
}

export function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractFirstMatch(html: string, regex: RegExp): string | null {
  const match = html.match(regex);
  if (!match) return null;
  return decodeHtmlEntities(match[1]!.trim());
}

export function deriveCompanyFromUrl(url: string): string {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    const parts = hostname.split('.');
    const domain = parts[parts.length - 2] ?? parts[parts.length - 1] ?? hostname;
    return domain
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return 'Unknown Company';
  }
}

export async function fetchJobFromUrl(url: string, track: 'us_remote' | 'pl_eu_english'): Promise<RawJobPosting> {
  const response = await fetch(url, {
    headers: {
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'User-Agent': 'Jobber/0.1.0 (local-first job discovery)',
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    throw new Error(`URL does not serve HTML content (content-type: ${contentType})`);
  }

  const html = await response.text();

  const title = extractFirstMatch(html, HTML_OG_TITLE_REGEX)
    ?? extractFirstMatch(html, HTML_TITLE_REGEX)
    ?? 'Untitled Position';

  const company = extractFirstMatch(html, HTML_OG_SITE_NAME_REGEX)
    ?? deriveCompanyFromUrl(url);

  const descriptionMd = extractFirstMatch(html, HTML_OG_DESC_REGEX)
    ?? extractFirstMatch(html, HTML_META_DESC_REGEX)
    ?? '';

  const externalId = createHash('sha256').update(url).digest('hex').slice(0, 16);

  const atsType = detectAtsType(url) ?? 'generic';

  const posting: RawJobPosting = {
    externalId: `manual_${externalId}`,
    applyUrl: url,
    sourceUrl: url,
    company,
    title: stripHtmlTags(title),
    track,
    contractTypes: [] as ContractType[],
    location: '',
    remotePolicy: 'unknown' as RemotePolicy,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    descriptionMd: stripHtmlTags(descriptionMd),
    atsType: atsType as AtsType,
    discoveredAt: Date.now(),
    metadata: {
      source: 'manual',
      fetchedAt: new Date().toISOString(),
      contentLength: html.length,
    },
    source: 'manual',
  };

  return posting;
}