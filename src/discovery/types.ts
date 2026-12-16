import { z } from 'zod';
import type { Preferences } from '../core/config.js';


export type Track = 'us_remote' | 'pl_eu_english';


export type ContractType =
  | '1099'
  | 'c2c'
  | 'b2b'
  | 'eor'
  | 'w2'
  | 'uop';


export type RemotePolicy =
  | 'remote_global'
  | 'remote_us'
  | 'remote_eu'
  | 'remote_pl'
  | 'hybrid'
  | 'onsite'
  | 'unknown';


export type AtsType =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'justjoin'
  | 'nofluffjobs'
  | 'dice'
  | 'workday'
  | 'linkedin_easy'
  | 'generic';


export type JobSourceName =
  | 'justjoin'
  | 'nofluffjobs'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'hn_hiring'
  | 'remotive'
  | 'wwr'
  | 'himalayas'
  | 'dice'
  | 'linkedin'
  | 'indeed'
  | 'manual';


export interface JobSource {
  readonly name: JobSourceName;
  readonly track: Track | 'both';
  discover(prefs: Preferences): Promise<RawJobPosting[]>;
}


export interface RawJobPosting {
  
  externalId: string;
  
  applyUrl: string;
  
  sourceUrl: string;
  
  company: string;
  
  title: string;
  
  track: Track;
  
  contractTypes: ContractType[];
  
  location: string;
  
  remotePolicy: RemotePolicy;
  
  salaryMin: number | null;
  
  salaryMax: number | null,
  
  salaryCurrency: string | null,
  
  descriptionMd: string;
  
  atsType: AtsType | null;
  
  discoveredAt: number;
  
  metadata?: Record<string, unknown>;
  
  source?: JobSourceName;
}


export const RawJobPostingSchema = z.object({
  externalId: z.string().min(1),
  applyUrl: z.string().url(),
  sourceUrl: z.string().url(),
  company: z.string().min(1),
  title: z.string().min(1),
  track: z.enum(['us_remote', 'pl_eu_english']),
  contractTypes: z.array(z.enum(['1099', 'c2c', 'b2b', 'eor', 'w2', 'uop'])).default([]),
  location: z.string().default(''),
  remotePolicy: z.enum(['remote_global', 'remote_us', 'remote_eu', 'remote_pl', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  salaryMin: z.number().int().nullable().default(null),
  salaryMax: z.number().int().nullable().default(null),
  salaryCurrency: z.string().nullable().default(null),
  descriptionMd: z.string().default(''),
  atsType: z.enum(['greenhouse', 'lever', 'ashby', 'justjoin', 'nofluffjobs', 'dice', 'workday', 'linkedin_easy', 'generic']).nullable().default(null),
  discoveredAt: z.number().int().positive(),
  metadata: z.record(z.unknown()).optional(),
  source: z.enum(['justjoin', 'nofluffjobs', 'greenhouse', 'lever', 'ashby', 'hn_hiring', 'remotive', 'wwr', 'himalayas', 'dice', 'linkedin', 'indeed', 'manual']).optional(),
});

export type ValidatedRawJobPosting = z.infer<typeof RawJobPostingSchema>;


export function normalizeContractType(input: string): ContractType | null {
  const normalized = input.toLowerCase().trim().replace(/[\s\-_]/g, '');
  const mapping: Record<string, ContractType> = {
    '1099': '1099',
    'c2c': 'c2c',
    'corp2corp': 'c2c',
    'corp-to-corp': 'c2c',
    'b2b': 'b2b',
    'business2business': 'b2b',
    'business-to-business': 'b2b',
    'eor': 'eor',
    'employerofrecord': 'eor',
    'employer-of-record': 'eor',
    'w2': 'w2',
    'fulltime': 'w2',
    'full-time': 'w2',
    'uop': 'uop',
    'umowaoprace': 'uop',
    'umowa-o-prace': 'uop',
  };
  return mapping[normalized] ?? null;
}


export function normalizeRemotePolicy(input: string): RemotePolicy {
  const normalized = input.toLowerCase().trim().replace(/[\s\-_]/g, '');
  if (normalized.includes('global') || normalized.includes('worldwide') || normalized.includes('anywhere')) {
    return 'remote_global';
  }
  if (normalized.includes('us') || normalized.includes('unitedstates') || normalized.includes('america')) {
    return 'remote_us';
  }
  if (normalized.includes('eu') || normalized.includes('europe')) {
    return 'remote_eu';
  }
  if (normalized.includes('pl') || normalized.includes('poland')) {
    return 'remote_pl';
  }
  if (normalized.includes('hybrid')) {
    return 'hybrid';
  }
  if (normalized.includes('onsite') || normalized.includes('on-site') || normalized.includes('office')) {
    return 'onsite';
  }
  return 'unknown';
}


export function detectAtsType(url: string): AtsType | null {
  const lower = url.toLowerCase();
  if (lower.includes('greenhouse.io') || lower.includes('boards.greenhouse.io')) return 'greenhouse';
  if (lower.includes('lever.co') || lower.includes('jobs.lever.co')) return 'lever';
  if (lower.includes('ashbyhq.com') || lower.includes('jobs.ashbyhq.com')) return 'ashby';
  if (lower.includes('justjoin.it')) return 'justjoin';
  if (lower.includes('nofluffjobs.com')) return 'nofluffjobs';
  if (lower.includes('dice.com')) return 'dice';
  if (lower.includes('myworkdayjobs.com') || lower.includes('workday.com')) return 'workday';
  if (lower.includes('linkedin.com/jobs') || lower.includes('linkedin.com/easy-apply')) return 'linkedin_easy';
  return null;
}