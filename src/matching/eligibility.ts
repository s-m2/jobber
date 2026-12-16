import type { Job } from '../core/db/schema.js';
import type { Preferences, ContractType } from '../core/config.js';


export type EligibilityVerdict = 'pass' | 'borderline' | 'reject';


export interface EligibilityResult {
  verdict: EligibilityVerdict;
  reasons: string[];
}


const US_HARD_REJECTION_PATTERNS = [
  /security\s+clearance/i,
  /\bts\s*\/\s*sci\b/i,
  /\btop\s+secret\b/i,
  /\bsecret\s+clearance\b/i,
  /\bclearance\s+required\b/i,
  /\bitar\b/i,
  /\bEAR\b/,
  /\bexport\s+administration\s+regulations\b/i,
  /\bexport\s+control\b/i,
  /\bittar\b/i,
  /\bmust\s+reside\s+in\s+(the\s+)?united\s+states\b/i,
  /\bmust\s+be\s+(a\s+)?(us|u\.s\.)\s+resident\b/i,
  /\bus\s+residency\s+required\b/i,
  /\bphysical\s+presence\s+in\s+(the\s+)?us\b/i,
  /\bon\s*[- ]?site\s+(in|required)\b/i,
  /\bin[-\s]?office\b/i,
  /\bin[-\s]?person\b/i,
  /\bon[-\s]?site\s+(required|only|must)\b/i,
  /\bgovernment\s+contract\b/i,
  /\bdod\b/i,
  /\bdepartment\s+of\s+defense\b/i,
  /\bfederal\s+contract\b/i,
];


const EU_HARD_REJECTION_PATTERNS = [
  /\bfluent\s+polish\b/i,
  /\bpolish\s+language\s+required\b/i,
  /\bjęzyk\s+polski\b/i,
  /\bpolski\s+(wymagany|konieczny|obowiązkowy)\b/i,
  /\bnative\s+polish\b/i,
  /\bmust\s+speak\s+polish\b/i,
  /\bpolish\s+(fluency|proficiency)\s+required\b/i,
  /\bwersja\s+polska\b/i,
];


const STRICT_W2_PATTERNS = [
  /\bw2\s+only\b/i,
  /\bonly\s+w2\b/i,
  /\bno\s+1099\b/i,
  /\bno\s+c2c\b/i,
  /\bno\s+corp[-\s]?to[-\s]?corp\b/i,
  /\bno\s+b2b\b/i,
  /\bno\s+independent\s+contractor\b/i,
  /\bemployee\s+only\b/i,
  /\bmust\s+be\s+(on\s+)?payroll\b/i,
  /\bno\s+contractors\b/i,
];


const AMBIGUOUS_REMOTE_US_W2_PATTERNS = [
  /\bremote\s+(us|united\s+states)\b/i,
  /\bus\s+remote\b/i,
  /\bwork\s+from\s+(us|united\s+states)\b/i,
  /\bremote\s+within\s+(us|united\s+states)\b/i,
  /\bremote\s+-\s*us\b/i,
];


const PERMISSIVE_W2_PATTERNS = [
  /\bremote\s+(global|worldwide|anywhere)\b/i,
  /\bwork\s+from\s+anywhere\b/i,
  /\bfully\s+remote\b/i,
  /\bremote\s+first\b/i,
  /\bdistributed\s+team\b/i,
  /\bremote\s+ok\b/i,
  /\bremote\s+friendly\b/i,
];


const CONTRACT_TYPE_ALIASES: Record<string, ContractType[]> = {
  '1099': ['1099'],
  'c2c': ['c2c'],
  'corp2corp': ['c2c'],
  'corp-to-corp': ['c2c'],
  'b2b': ['b2b'],
  'business2business': ['b2b'],
  'business-to-business': ['b2b'],
  'eor': ['eor'],
  'employerofrecord': ['eor'],
  'employer-of-record': ['eor'],
  'deel': ['eor'],
  'remote.com': ['eor'],
  'oyster': ['eor'],
  'w2': ['w2'],
  'fulltime': ['w2'],
  'full-time': ['w2'],
  'employee': ['w2'],
  'uop': ['uop'],
  'umowaoprace': ['uop'],
  'umowa-o-prace': ['uop'],
};


export function extractContractTypes(text: string): ContractType[] {
  const found = new Set<ContractType>();
  const lower = text.toLowerCase();

  for (const [pattern, types] of Object.entries(CONTRACT_TYPE_ALIASES)) {
    if (lower.includes(pattern)) {
      for (const t of types) found.add(t);
    }
  }

  return [...found];
}


function matchesAnyPattern(text: string, patterns: RegExp[]): boolean {
  return patterns.some(p => p.test(text));
}


function hasAcceptableContractType(
  job: Job,
  prefs: Preferences,
  track: 'us_remote' | 'pl_eu_english'
): boolean {
  const jobContractTypes: ContractType[] = JSON.parse(job.contractTypesJson || '[]');
  if (jobContractTypes.length === 0) return false; 

  const allowedTypes = prefs.identity.workAuthorization?.[track === 'us_remote' ? 'us' : 'eu'] ?? [];
  if (allowedTypes.length === 0) return false;

  const allowedNormalized = new Set<ContractType>();
  for (const t of allowedTypes) {
    const normalized = t.toLowerCase().replace(/[\s-]/g, '');
    if (normalized === '1099') allowedNormalized.add('1099');
    else if (['c2c', 'corp2corp', 'corptocorp'].includes(normalized)) allowedNormalized.add('c2c');
    else if (['b2b', 'business2business', 'businesstobusiness'].includes(normalized)) allowedNormalized.add('b2b');
    else if (['eor', 'employerofrecord'].includes(normalized)) allowedNormalized.add('eor');
    else if (['w2', 'fulltime', 'employee'].includes(normalized)) allowedNormalized.add('w2');
    else if (['uop', 'umowaoprace'].includes(normalized)) allowedNormalized.add('uop');
  }

  if (track === 'us_remote' && prefs.workspace?.w2Policy === 'permissive') {
    allowedNormalized.add('w2');
  }

  return jobContractTypes.some(ct => allowedNormalized.has(ct));
}


function checkUsEligibility(job: Job, prefs: Preferences): EligibilityResult {
  const description = job.descriptionMd.toLowerCase();
  const title = job.title.toLowerCase();
  const location = (job.location ?? '').toLowerCase();
  const combinedText = `${title} ${location} ${description}`;

  const trackConfig = prefs.tracks?.us_remote;
  if (trackConfig?.excludeKeywords?.length) {
    for (const kw of trackConfig.excludeKeywords) {
      if (combinedText.includes(kw.toLowerCase())) {
        return {
          verdict: 'reject',
          reasons: [`Excluded keyword matched: ${kw}`],
        };
      }
    }
  }

  if (matchesAnyPattern(combinedText, US_HARD_REJECTION_PATTERNS)) {
    return {
      verdict: 'reject',
      reasons: ['Hard rejection: Security clearance, ITAR, or physical US residency required'],
    };
  }

  const jobContractTypes: ContractType[] = JSON.parse(job.contractTypesJson || '[]');

  if (jobContractTypes.length === 0) {
    return {
      verdict: 'borderline',
      reasons: ['Contract type not specified; manual review recommended'],
    };
  }

  if (!hasAcceptableContractType(job, prefs, 'us_remote')) {
    return {
      verdict: 'reject',
      reasons: ['No compatible contract type found for US workspace'],
    };
  }

  const w2Policy = prefs.workspace?.w2Policy ?? 'permissive';

  const hasStrictW2Language = matchesAnyPattern(combinedText, STRICT_W2_PATTERNS);
  const hasPermissiveW2Language = matchesAnyPattern(combinedText, PERMISSIVE_W2_PATTERNS);
  const hasAmbiguousRemoteUsW2 = matchesAnyPattern(combinedText, AMBIGUOUS_REMOTE_US_W2_PATTERNS);

  const hasW2 = jobContractTypes.includes('w2');
  const hasNonW2 = jobContractTypes.some(ct => ct !== 'w2');

  if (hasNonW2) {
    return { verdict: 'pass', reasons: ['Compatible non-W2 contract type available'] };
  }

  if (hasW2 && !hasNonW2) {
    if (w2Policy === 'ignore') {
      return {
        verdict: 'reject',
        reasons: ['W2-only role and w2Policy is ignore'],
      };
    }

    if (w2Policy === 'strict') {
      if (hasPermissiveW2Language && !hasStrictW2Language) {
        return { verdict: 'pass', reasons: ['W2 with explicit global remote policy'] };
      }
      return {
        verdict: 'reject',
        reasons: ['W2-only role and w2Policy is strict; no global remote confirmation'],
      };
    }

    if (hasStrictW2Language) {
      return {
        verdict: 'reject',
        reasons: ['W2-only with explicit "no contractors/1099/C2C" language'],
      };
    }

    if (hasPermissiveW2Language) {
      return { verdict: 'pass', reasons: ['W2 with global remote language'] };
    }

    if (hasAmbiguousRemoteUsW2) {
      return {
        verdict: 'borderline',
        reasons: ['W2-only role with ambiguous "Remote US" language; may require US residency'],
      };
    }

    return {
      verdict: 'borderline',
      reasons: ['W2-only role; remote policy unclear'],
    };
  }

  return {
    verdict: 'borderline',
    reasons: ['Unable to determine eligibility'],
  };
}


function checkEuEligibility(job: Job, prefs: Preferences): EligibilityResult {
  const description = job.descriptionMd.toLowerCase();
  const title = job.title.toLowerCase();
  const location = (job.location ?? '').toLowerCase();
  const combinedText = `${title} ${location} ${description}`;

  const trackConfig = prefs.tracks?.pl_eu_english;
  if (trackConfig?.excludeKeywords?.length) {
    for (const kw of trackConfig.excludeKeywords) {
      if (combinedText.includes(kw.toLowerCase())) {
        return {
          verdict: 'reject',
          reasons: [`Excluded keyword matched: ${kw}`],
        };
      }
    }
  }

  if (matchesAnyPattern(combinedText, EU_HARD_REJECTION_PATTERNS)) {
    return {
      verdict: 'reject',
      reasons: ['Hard rejection: Fluent Polish language required'],
    };
  }

  if (!hasAcceptableContractType(job, prefs, 'pl_eu_english')) {
    return {
      verdict: 'reject',
      reasons: ['No B2B contract type found for EU workspace'],
    };
  }

  const hasEnglishRequirement = /english/i.test(combinedText);
  if (!hasEnglishRequirement) {
    return {
      verdict: 'borderline',
      reasons: ['English language requirement not explicitly stated'],
    };
  }

  return { verdict: 'pass', reasons: ['B2B contract type available, English role confirmed'] };
}


export function checkEligibility(job: Job, prefs: Preferences): EligibilityResult {
  const track = job.track;

  if (track === 'us_remote') {
    return checkUsEligibility(job, prefs);
  } else if (track === 'pl_eu_english') {
    return checkEuEligibility(job, prefs);
  }

  return {
    verdict: 'reject',
    reasons: [`Unknown track: ${track}`],
  };
}


export function checkEligibilityBatch(
  jobs: Job[],
  prefs: Preferences
): Map<string, EligibilityResult> {
  const results = new Map<string, EligibilityResult>();
  for (const job of jobs) {
    results.set(job.id, checkEligibility(job, prefs));
  }
  return results;
}