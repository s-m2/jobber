import type { JobSource, RawJobPosting, Track, JobSourceName } from './types.js';
import type { Preferences } from '../core/config.js';
import { deduplicatePostings, generateDedupKeys } from './deduplicator.js';
import type { WorkspaceContext } from '../core/workspace.js';
import { jobsTable } from '../core/db/schema.js';
import { eq } from 'drizzle-orm';


export class DiscoveryRegistry {
  private sources = new Map<JobSourceName, JobSource>();

  
  register(source: JobSource): void {
    this.sources.set(source.name, source);
  }

  
  get(name: JobSourceName): JobSource | undefined {
    return this.sources.get(name);
  }

  
  getAll(): JobSource[] {
    return [...this.sources.values()];
  }

  
  getEnabledForTrack(track: Track, prefs: Preferences): JobSource[] {
    const trackConfig = prefs.tracks[track];
    if (!trackConfig.enabled) return [];

    const enabledSourceNames = this.getEnabledSourceNames(prefs);
    return this.getAll()
      .filter(s => enabledSourceNames.has(s.name) && (s.track === track || s.track === 'both'));
  }

  
  private getEnabledSourceNames(prefs: Preferences): Set<JobSourceName> {
    const enabled = new Set<JobSourceName>();
    const sources = prefs.sources;

    const sourceMap: Record<string, JobSourceName> = {
      justjoin: 'justjoin',
      nofluffjobs: 'nofluffjobs',
      greenhouse: 'greenhouse',
      lever: 'lever',
      ashby: 'ashby',
      hn_hiring: 'hn_hiring',
      remotive: 'remotive',
      weworkremotely: 'wwr',
      himalayas: 'himalayas',
      dice: 'dice',
      linkedin: 'linkedin',
      indeed: 'indeed',
    };

    for (const [prefKey, sourceName] of Object.entries(sourceMap)) {
      if (sources[prefKey as keyof typeof sources] === true) {
        enabled.add(sourceName);
      }
    }

    return enabled;
  }

  
  async discoverForTrack(
    track: Track,
    prefs: Preferences
  ): Promise<RawJobPosting[]> {
    const sources = this.getEnabledForTrack(track, prefs);
    const allPostings: RawJobPosting[] = [];

    for (const source of sources) {
      try {
        const postings = await source.discover(prefs);
        for (const posting of postings) {
          posting.track = track;
          posting.source = source.name;
        }
        allPostings.push(...postings);
      } catch (error) {
        console.error(`[Discovery] Source ${source.name} failed:`, error);
      }
    }

    const { unique } = deduplicatePostings(allPostings);
    return unique;
  }

  
  async discoverAll(prefs: Preferences): Promise<Map<Track, RawJobPosting[]>> {
    const results = new Map<Track, RawJobPosting[]>();

    const tracks: Track[] = ['us_remote', 'pl_eu_english'];
    for (const track of tracks) {
      const postings = await this.discoverForTrack(track, prefs);
      if (postings.length > 0) {
        results.set(track, postings);
      }
    }

    return results;
  }
}


export class JobPersister {
  constructor(private ctx: WorkspaceContext) {}

  
  async persist(postings: RawJobPosting[]): Promise<{ count: number; ids: string[] }> {
    const insertedIds: string[] = [];
    let inserted = 0;

    for (const posting of postings) {
      const keys = generateDedupKeys(posting);
      const dedupHash = `${keys.urlHash}:${keys.fuzzyHash}`;

      const existing = await this.ctx.db
        .select({ id: jobsTable.id })
        .from(jobsTable)
        .where(eq(jobsTable.dedupHash, dedupHash))
        .limit(1);

      if (existing.length > 0) {
        continue; 
      }

      const id = crypto.randomUUID();
      await this.ctx.db.insert(jobsTable).values({
        id,
        source: posting.source ?? this.inferSourceFromUrl(posting.applyUrl),
        externalId: posting.externalId,
        url: posting.sourceUrl,
        applyUrl: posting.applyUrl,
        atsType: posting.atsType ?? 'generic',
        company: posting.company,
        companyNormalized: posting.company.toLowerCase().trim(),
        title: posting.title,
        track: posting.track,
        contractTypesJson: JSON.stringify(posting.contractTypes),
        location: posting.location,
        remotePolicy: posting.remotePolicy,
        salaryMin: posting.salaryMin,
        salaryMax: posting.salaryMax,
        salaryCurrency: posting.salaryCurrency,
        descriptionMd: posting.descriptionMd,
        dedupHash,
        discoveredAt: posting.discoveredAt,
      });

      insertedIds.push(id);
      inserted++;
    }

    return { count: inserted, ids: insertedIds };
  }

  
  private inferSourceFromUrl(url: string): JobSourceName {
    const lower = url.toLowerCase();
    if (lower.includes('greenhouse.io') || lower.includes('boards.greenhouse.io')) return 'greenhouse';
    if (lower.includes('lever.co') || lower.includes('jobs.lever.co')) return 'lever';
    if (lower.includes('ashbyhq.com') || lower.includes('jobs.ashbyhq.com')) return 'ashby';
    if (lower.includes('justjoin.it')) return 'justjoin';
    if (lower.includes('nofluffjobs.com')) return 'nofluffjobs';
    if (lower.includes('dice.com')) return 'dice';
    if (lower.includes('hn.algolia.com') || lower.includes('hiring')) return 'hn_hiring';
    if (lower.includes('remotive.io') || lower.includes('remotive.com')) return 'remotive';
    if (lower.includes('weworkremotely.com')) return 'wwr';
    if (lower.includes('himalayas.app')) return 'himalayas';
    if (lower.includes('linkedin.com')) return 'linkedin';
    if (lower.includes('indeed.com')) return 'indeed';
    return 'greenhouse'; 
  }
}


export async function runDiscovery(ctx: WorkspaceContext, registry: DiscoveryRegistry = discoveryRegistry): Promise<{
  discovered: number;
  inserted: number;
  byTrack: Record<Track, number>;
}> {
  const persister = new JobPersister(ctx);


  const results = await registry.discoverAll(ctx.preferences);

  let totalDiscovered = 0;
  let totalInserted = 0;
  const byTrack: Record<Track, number> = { us_remote: 0, pl_eu_english: 0 };

  for (const [track, postings] of results) {
    totalDiscovered += postings.length;
    const { count: inserted } = await persister.persist(postings);
    totalInserted += inserted;
    byTrack[track] = inserted;
  }

  return { discovered: totalDiscovered, inserted: totalInserted, byTrack };
}

export const discoveryRegistry = new DiscoveryRegistry();