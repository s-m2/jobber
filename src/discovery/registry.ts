import type { JobSource, RawJobPosting, Track, JobSourceName } from './types.js';
import type { Preferences } from '../core/config.js';
import { deduplicatePostings, generateDedupKeys } from './deduplicator.js';
import type { WorkspaceContext } from '../core/workspace.js';
import { jobsTable } from '../core/db/schema.js';
import { eq } from 'drizzle-orm';

/**
 * Registry of all available job sources.
 * Sources are registered here and can be enabled/disabled via preferences.
 */
export class DiscoveryRegistry {
  private sources = new Map<JobSourceName, JobSource>();

  /**
   * Register a job source.
   */
  register(source: JobSource): void {
    this.sources.set(source.name, source);
  }

  /**
   * Get a source by name.
   */
  get(name: JobSourceName): JobSource | undefined {
    return this.sources.get(name);
  }

  /**
   * Get all registered sources.
   */
  getAll(): JobSource[] {
    return [...this.sources.values()];
  }

  /**
   * Get sources enabled for a specific track based on preferences.
   */
  getEnabledForTrack(track: Track, prefs: Preferences): JobSource[] {
    const trackConfig = prefs.tracks[track];
    if (!trackConfig.enabled) return [];

    const enabledSourceNames = this.getEnabledSourceNames(prefs);
    return this.getAll()
      .filter(s => enabledSourceNames.has(s.name) && (s.track === track || s.track === 'both'));
  }

  /**
   * Get the set of enabled source names from preferences.
   */
  private getEnabledSourceNames(prefs: Preferences): Set<JobSourceName> {
    const enabled = new Set<JobSourceName>();
    const sources = prefs.sources;

    // Map preference keys to source names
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

  /**
   * Run discovery for a specific track using enabled sources.
   * Returns deduplicated raw job postings.
   */
  async discoverForTrack(
    track: Track,
    prefs: Preferences
  ): Promise<RawJobPosting[]> {
    const sources = this.getEnabledForTrack(track, prefs);
    const allPostings: RawJobPosting[] = [];

    for (const source of sources) {
      try {
        const postings = await source.discover(prefs);
        // Tag each posting with its source track and source name
        for (const posting of postings) {
          posting.track = track;
          posting.source = source.name;
        }
        allPostings.push(...postings);
      } catch (error) {
        console.error(`[Discovery] Source ${source.name} failed:`, error);
        // Continue with other sources
      }
    }

    // Deduplicate across all sources
    const { unique } = deduplicatePostings(allPostings);
    return unique;
  }

  /**
   * Run discovery for all enabled tracks.
   */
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

/**
 * Persists discovered job postings to the database.
 * Handles deduplication at the database level using dedupHash.
 */
export class JobPersister {
  constructor(private ctx: WorkspaceContext) {}

  /**
   * Persist a batch of raw job postings.
   * Returns the count of newly inserted jobs.
   */
  async persist(postings: RawJobPosting[]): Promise<number> {
    let inserted = 0;

    for (const posting of postings) {
      const keys = generateDedupKeys(posting);
      const dedupHash = `${keys.urlHash}:${keys.fuzzyHash}`;

      // Check if already exists
      const existing = await this.ctx.db
        .select({ id: jobsTable.id })
        .from(jobsTable)
        .where(eq(jobsTable.dedupHash, dedupHash))
        .limit(1);

      if (existing.length > 0) {
        continue; // Already exists
      }

      // Insert new job
      await this.ctx.db.insert(jobsTable).values({
        id: crypto.randomUUID(),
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

      inserted++;
    }

    return inserted;
  }

  /**
   * Infer source name from apply URL.
   */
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
    return 'greenhouse'; // Default fallback - use a valid JobSourceName
  }
}

/**
 * High-level discovery orchestrator.
 * Runs discovery for a workspace, persists results, and returns stats.
 */
export async function runDiscovery(ctx: WorkspaceContext, registry: DiscoveryRegistry = discoveryRegistry): Promise<{
  discovered: number;
  inserted: number;
  byTrack: Record<Track, number>;
}> {
  const persister = new JobPersister(ctx);

  // Note: Sources are imported and registered by the CLI or tests
  // This avoids circular dependencies and allows lazy loading

  const results = await registry.discoverAll(ctx.preferences);

  let totalDiscovered = 0;
  let totalInserted = 0;
  const byTrack: Record<Track, number> = { us_remote: 0, pl_eu_english: 0 };

  for (const [track, postings] of results) {
    totalDiscovered += postings.length;
    const inserted = await persister.persist(postings);
    totalInserted += inserted;
    byTrack[track] = inserted;
  }

  return { discovered: totalDiscovered, inserted: totalInserted, byTrack };
}

// Singleton registry instance for CLI usage
export const discoveryRegistry = new DiscoveryRegistry();