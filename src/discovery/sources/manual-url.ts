import type { RawJobPosting, ContractType, RemotePolicy, AtsType } from '../types.js';
import { detectAtsType } from '../types.js';
import { createHash } from 'node:crypto';
import { fetchRenderedViaCamofox } from './camofox-fetch.js';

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

const JOB_CONTENT_KEYWORDS = [
  'job', 'description', 'role', 'position', 'requirement', 'responsibility',
  'about', 'details', 'overview', 'summary', 'qualification', 'duties',
];

const BOILERPLATE_TAGS = ['script', 'style', 'nav', 'footer', 'header', 'aside', 'noscript', 'form', 'input', 'button', 'select', 'textarea'];

const MAX_DESCRIPTION_LENGTH = 5000;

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

function removeBoilerplate(html: string): string {
  let cleaned = html;

  for (const tag of BOILERPLATE_TAGS) {
    const tagRegex = new RegExp(`<${tag}[\\s\\S]*?</${tag}>`, 'gi');
    cleaned = cleaned.replace(tagRegex, ' ');
  }

  cleaned = cleaned.replace(/<br\s*\/?>/gi, '\n');
  cleaned = cleaned.replace(/<hr\s*\/?>/gi, '\n');
  cleaned = cleaned.replace(/<p\s*\/?>/gi, '\n');

  return cleaned;
}

function findJobContentSection(html: string): string | null {
  const articleMatch = html.match(/<article[\s\S]*?<\/article>/i);
  if (articleMatch) return articleMatch[0];

  const mainMatch = html.match(/<main[\s\S]*?<\/main>/i);
  if (mainMatch) return mainMatch[0];

  for (const tag of ['section', 'div']) {
    const sectionRegex = new RegExp(
      `<${tag}[^>]*(?:class|id)="([^"]*)"[\\s\\S]*?<\\/${tag}>`,
      'gi',
    );
    let match: RegExpExecArray | null;
    while ((match = sectionRegex.exec(html)) !== null) {
      const attrs = match[1]!.toLowerCase();
      if (JOB_CONTENT_KEYWORDS.some(kw => attrs.includes(kw))) {
        return match[0];
      }
    }
  }

  return null;
}

export function extractBodyText(html: string): string {
  const cleaned = removeBoilerplate(html);

  const jobSection = findJobContentSection(cleaned);

  let sectionHtml: string;
  if (jobSection) {
    sectionHtml = jobSection;
  } else {
    const bodyMatch = cleaned.match(/<body[\s\S]*?<\/body>/i);
    sectionHtml = bodyMatch ? bodyMatch[0] : cleaned;
  }

  const text = stripHtmlTags(sectionHtml);

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.join('\n');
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

const SNAPSHOT_HEADING_REGEX = /- heading "([^"]+)" \[level=(\d)\]/;
const SNAPSHOT_PARAGRAPH_REGEX = /- paragraph: (.+)/;
const SNAPSHOT_TEXT_REGEX = /- text: (.+)/;
const SNAPSHOT_LISTITEM_REGEX = /- listitem(?: \[e\d+\])?: (.+)/;

function extractTitleFromSnapshot(snapshot: string): string | null {
  const lines = snapshot.split('\n');
  for (const line of lines) {
    const match = line.match(SNAPSHOT_HEADING_REGEX);
    if (match && match[2] === '1') {
      return match[1]!.trim();
    }
  }
  return null;
}

function extractCompanyFromSnapshot(snapshot: string): string | null {
  const lines = snapshot.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const match = line.match(SNAPSHOT_HEADING_REGEX);
    if (match && match[2] === '1') {
      const prevLine = lines[i - 1];
      if (prevLine) {
        const textMatch = prevLine.match(SNAPSHOT_TEXT_REGEX);
        if (textMatch) {
          return textMatch[1]!.trim();
        }
      }
    }
  }
  return null;
}

function extractDescriptionFromSnapshot(snapshot: string): string | null {
  const lines = snapshot.split('\n');
  const paragraphs: string[] = [];
  let inJobDescription = false;

  for (const line of lines) {
    const headingMatch = line.match(SNAPSHOT_HEADING_REGEX);
    if (headingMatch) {
      const level = headingMatch[2];
      const headingText = headingMatch[1]!;

      if (!inJobDescription) {
        if (/^(?:Job description|Job Description|Description)$/i.test(headingText)) {
          inJobDescription = true;
        }
        continue;
      }

      if (level === '1' || level === '2') {
        break;
      }
      continue;
    }

    if (inJobDescription) {
      const paraMatch = line.match(SNAPSHOT_PARAGRAPH_REGEX);
      if (paraMatch) {
        paragraphs.push(paraMatch[1]!.trim());
      }

      const listItemMatch = line.match(SNAPSHOT_LISTITEM_REGEX);
      if (listItemMatch) {
        paragraphs.push(listItemMatch[1]!.trim());
      }
    }
  }

  if (paragraphs.length > 0) {
    return paragraphs.join('\n');
  }
  return null;
}

function parseCamofoxSnapshot(snapshot: string): {
  title: string | null;
  company: string | null;
  descriptionMd: string | null;
} {
  return {
    title: extractTitleFromSnapshot(snapshot),
    company: extractCompanyFromSnapshot(snapshot),
    descriptionMd: extractDescriptionFromSnapshot(snapshot),
  };
}

export async function fetchJobFromUrl(url: string, track: 'us_remote' | 'pl_eu_english'): Promise<RawJobPosting> {
  const camofoxSnapshot = await fetchRenderedViaCamofox(url);
  let title: string;
  let company: string;
  let descriptionMd: string;
  let descriptionSource: string;
  let extractionMethod: string;
  let contentLength: number;

  if (camofoxSnapshot) {
    const parsed = parseCamofoxSnapshot(camofoxSnapshot);
    contentLength = camofoxSnapshot.length;
    extractionMethod = 'camofox';

    title = parsed.title ?? 'Untitled Position';
    company = parsed.company ?? deriveCompanyFromUrl(url);

    if (parsed.descriptionMd) {
      descriptionMd = parsed.descriptionMd;
      descriptionSource = 'camofox';
    } else {
      descriptionMd = '';
      descriptionSource = 'camofox-empty';
    }
  } else {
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
    contentLength = html.length;
    extractionMethod = 'server';

    title = extractFirstMatch(html, HTML_OG_TITLE_REGEX)
      ?? extractFirstMatch(html, HTML_TITLE_REGEX)
      ?? 'Untitled Position';

    company = extractFirstMatch(html, HTML_OG_SITE_NAME_REGEX)
      ?? deriveCompanyFromUrl(url);

    const metaDescription = extractFirstMatch(html, HTML_OG_DESC_REGEX)
      ?? extractFirstMatch(html, HTML_META_DESC_REGEX);

    descriptionMd = metaDescription ?? '';
    descriptionSource = 'meta';

    if (!metaDescription || metaDescription.length < 50) {
      const bodyText = extractBodyText(html);
      if (bodyText.length > (metaDescription?.length ?? 0)) {
        descriptionMd = bodyText;
        descriptionSource = 'body';
      }
    }
  }

  if (descriptionMd.length > MAX_DESCRIPTION_LENGTH) {
    descriptionMd = descriptionMd.slice(0, MAX_DESCRIPTION_LENGTH).trim();
  }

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
      contentLength,
      descriptionSource,
      extractionMethod,
    },
    source: 'manual',
  };

  return posting;
}