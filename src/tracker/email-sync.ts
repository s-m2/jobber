import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { z } from 'zod';
import { type Env, type Preferences } from '../core/config.js';
import { createRepositories } from '../core/db/repositories.js';
import * as schema from '../core/db/schema.js';
import { type WorkspaceContext } from '../core/workspace.js';
import { type LLMClient } from '../core/llm.js';

// ============================================================================
// Classification schema (validated LLM output)
// ============================================================================

export const EmailClassificationSchema = z.object({
  classification: z.enum([
    'confirmation',
    'assessment',
    'interview_invite',
    'rejection',
    'recruiter_reply',
    'otp',
    'other',
  ]),
  confidence: z.number().min(0).max(1).optional(),
  summary: z.string().max(500),
  matchedCompany: z.string().optional(),
  matchedTitle: z.string().optional(),
});

export type EmailClassifyResult = z.infer<typeof EmailClassificationSchema>;
export type EmailClassification = schema.EmailClassification;

// ============================================================================
// IMAP credential resolution
// ============================================================================

export interface ImapCredentials {
  host: string;
  port: number;
  user: string;
  password: string;
}

type ImapOverride = {
  hostEnv?: string;
  portEnv?: string;
  userEnv?: string;
  passwordEnv?: string;
};

/**
 * Resolve per-workspace IMAP credentials.
 *
 * `preferences.imap` names the env vars to read (hostEnv / portEnv / userEnv /
 * passwordEnv), defaulting to IMAP_HOST / IMAP_PORT / IMAP_USER /
 * IMAP_PASSWORD. This lets a US workspace use IMAP_US_* and an EU workspace
 * use IMAP_EU_* while sharing a single .env.
 */
export function resolveImapCredentials(
  preferences: Preferences,
  env: Env,
): ImapCredentials | null {
  const imap: ImapOverride | undefined = preferences.imap;
  const envRecord = env as Record<string, string | number | undefined>;

  const get = (key: string): string | undefined => {
    const value = envRecord[key] ?? process.env[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number') return String(value);
    return undefined;
  };

  const host = get(imap?.hostEnv ?? 'IMAP_HOST');
  const port = Number(get(imap?.portEnv ?? 'IMAP_PORT') ?? 993) || 993;
  const user = get(imap?.userEnv ?? 'IMAP_USER');
  const password = get(imap?.passwordEnv ?? 'IMAP_PASSWORD');

  if (!host || !user || !password) return null;
  return { host, port, user, password };
}

// ============================================================================
// LLM classification (uses the workspace's fast model via ctx.llm)
// ============================================================================

const CLASSIFY_SYSTEM_PROMPT = `You are an email classifier for an autonomous job-application agent.
Classify the inbound email into exactly one category:
- confirmation   : application received / acknowledgement from an ATS or employer
- assessment     : coding test, take-home, or assessment invite
- interview_invite: interview scheduling or phone screen invite
- rejection      : application rejected by employer or ATS
- recruiter_reply: a human recruiter or sourcer replied
- otp            : a one-time / verification code (6 digits) for an ATS account
- other          : newsletters, marketing, spam, or anything unrelated

Return JSON only: { classification, confidence (0-1), summary (<=200 chars),
matchedCompany (company name if inferable), matchedTitle (job title if inferable) }`;

async function classifyEmail(
  parsed: ParsedMail,
  subject: string,
  fromAddress: string,
  fromName: string,
  llm: LLMClient,
): Promise<EmailClassifyResult> {
  const text = parsed.text ?? '';
  const html = parsed.html ?? '';
  const body = (text || html || '').slice(0, 3000);

  const userPrompt = [
    `From: ${fromName} <${fromAddress}>`,
    `Subject: ${subject}`,
    `Body: ${body}`,
    '',
    'Classify this email.',
  ].join('\n');

  const response = await llm.call<EmailClassifyResult>({
    schema: EmailClassificationSchema,
    systemPrompt: CLASSIFY_SYSTEM_PROMPT,
    userPrompt,
    tier: 'fast',
    maxTokens: 256,
    temperature: 0,
  });
  return response.data;
}

// ============================================================================
// Application matching
// ============================================================================

interface ApplicationMatch {
  applicationId: string;
  job: schema.Job;
  score: number;
}

function tokens(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
}

async function matchEmailToApplication(
  parsed: ParsedMail,
  email: schema.Email,
  repos: ReturnType<typeof createRepositories>,
): Promise<ApplicationMatch | null> {
  const applications = await repos.applicationsRepo.findAll({ limit: 500 });
  if (applications.length === 0) return null;

  // Load jobs for the applications (cached).
  const jobCache = new Map<string, schema.Job | undefined>();
  async function getJob(jobId: string): Promise<schema.Job | undefined> {
    if (!jobCache.has(jobId)) {
      jobCache.set(jobId, await repos.jobsRepo.findById(jobId));
    }
    return jobCache.get(jobId);
  }

  const searchable = [email.fromAddress, email.subject, parsed.text ?? '', parsed.html ?? '']
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const searchTokens = new Set(tokens(searchable));

  let best: ApplicationMatch | null = null;
  for (const app of applications) {
    const job = await getJob(app.jobId);
    if (!job) continue;
    let score = 0;
    const companyTokens = tokens(job.company);
    if (companyTokens.length > 0 && companyTokens.some((t) => searchTokens.has(t))) score += 3;
    const titleTokens = tokens(job.title);
    if (titleTokens.length > 0 && titleTokens.some((t) => searchTokens.has(t))) score += 2;
    // Bonus if company appears in the From domain
    const domain = email.fromAddress.split('@')[1] ?? '';
    if (domain && job.company.toLowerCase().includes(domain.replace(/\./g, ''))) score += 1;

    if (score >= 3 && (!best || score > best.score)) {
      best = { applicationId: app.id, job, score };
    }
  }
  return best;
}

// ============================================================================
// Status transition driven by classification
// ============================================================================

/**
 * Return the status an application should move to for a given classification,
 * or null when no status change is warranted. Only transitions that are valid
 * per the application state machine are returned.
 */
export function statusForClassification(
  current: schema.ApplicationStatus,
  classification: EmailClassification,
): schema.ApplicationStatus | null {
  switch (classification) {
    case 'confirmation':
      if (current === 'applying') return 'applied';
      break;
    case 'interview_invite':
      if (current === 'applied') return 'interviewing';
      break;
    case 'rejection':
      if (current === 'applied' || current === 'interviewing') return 'rejected';
      break;
    case 'assessment':
    case 'recruiter_reply':
    case 'otp':
    case 'other':
      break;
  }
  return null;
}

// ============================================================================
// Sync entry point
// ============================================================================

export interface SyncMailStats {
  scanned: number;
  newEmails: number;
  classified: Partial<Record<EmailClassification, number>>;
  matched: number;
  statusUpdated: number;
  errors: string[];
}

export async function syncMail(ctx: WorkspaceContext): Promise<SyncMailStats> {
  const stats: SyncMailStats = {
    scanned: 0,
    newEmails: 0,
    classified: {},
    matched: 0,
    statusUpdated: 0,
    errors: [],
  };

  const credentials = resolveImapCredentials(ctx.preferences, ctx.env);
  if (!credentials) {
    stats.errors.push('IMAP credentials not configured (set preferences.imap + IMAP_* env vars)');
    return stats;
  }

  const repos = createRepositories(ctx.db, ctx.sqlite);

  const imap = new ImapFlow({
    host: credentials.host,
    port: credentials.port,
    auth: { user: credentials.user, pass: credentials.password },
    logger: false,
  });

  try {
    await imap.connect();
    await imap.mailboxOpen('INBOX');

    // Incremental fetch: only messages with UID greater than anything we've stored.
    const lastUid = await repos.emailsRepo.findMaxImapUid();
    const sinceUid = lastUid ?? 0;

    for await (const message of imap.fetch(`${sinceUid + 1}:*`, {
      uid: true,
      envelope: true,
      source: true,
    })) {
      stats.scanned++;
      const uid = message.uid;
      const envelope = message.envelope;
      if (!envelope) continue;

      const messageId = envelope.messageId;
      if (!messageId) continue;

      // Skip already-processed messages (dedup by Message-Id).
      const existing = await repos.emailsRepo.findByMessageId(messageId);
      if (existing) continue;

      const receivedAt =
        envelope.date instanceof Date
          ? envelope.date.getTime()
          : envelope.date
          ? new Date(envelope.date).getTime()
          : Date.now();
      const subject = envelope.subject ?? '(no subject)';
      const from = envelope.from?.[0];
      const fromAddress = from?.address ?? '';
      const fromName = from?.name ?? '';

      const sourceBuffer = message.source;
      if (!sourceBuffer) continue;
      let parsed: ParsedMail;
      try {
        parsed = await simpleParser(sourceBuffer.toString('utf-8'));
      } catch (err) {
        stats.errors.push(`failed to parse email uid ${uid}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }

      // Classify via LLM (workspace fast model).
      let classification: EmailClassifyResult;
      try {
        classification = await classifyEmail(parsed, subject, fromAddress, fromName, ctx.llm);
      } catch (err) {
        stats.errors.push(
          `classification failed for uid ${uid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        classification = { classification: 'other', summary: subject };
      }

      const classificationValue = classification.classification as EmailClassification;
      stats.classified[classificationValue] = (stats.classified[classificationValue] ?? 0) + 1;

      const emailData: Omit<schema.NewEmail, 'id'> = {
        imapUid: uid,
        messageId,
        fromAddress,
        subject,
        receivedAt,
        classification: classificationValue,
        matchedApplicationId: null,
        summary: classification.summary ?? subject,
      };

      const savedEmail = await repos.emailsRepo.upsert(emailData);
      stats.newEmails++;

      // Try to match to an existing application.
      const match = await matchEmailToApplication(parsed, savedEmail, repos);
      let matchedApplicationId: string | null = null;
      if (match) {
        await repos.emailsRepo.update(savedEmail.id, { matchedApplicationId: match.applicationId });
        matchedApplicationId = match.applicationId;
        stats.matched++;
      }

      // Log an email_received event and/or transition application status.
      if (matchedApplicationId) {
        const currentApp = await repos.applicationsRepo.findById(matchedApplicationId);
        if (!currentApp) continue;

        const targetStatus = statusForClassification(currentApp.status, classificationValue);

        if (targetStatus) {
          try {
            await repos.applicationsRepo.transitionStatus(
              matchedApplicationId,
              targetStatus,
              {
                eventType: 'email_received',
                source: 'email_sync',
                payload: {
                  classification: classificationValue,
                  summary: classification.summary,
                  emailId: savedEmail.id,
                  imapUid: uid,
                },
              },
            );
            stats.statusUpdated++;
          } catch (err) {
            // Invalid transition or missing app: log the event only.
            stats.errors.push(
              `status transition failed for application ${matchedApplicationId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        } else {
          await repos.applicationEventsRepo.create({
            applicationId: matchedApplicationId,
            eventType: 'email_received',
            source: 'email_sync',
            payloadJson: JSON.stringify({
              classification: classificationValue,
              summary: classification.summary,
              emailId: savedEmail.id,
              imapUid: uid,
            }),
            createdAt: Date.now(),
          });
        }
      }
    }
  } catch (err) {
    stats.errors.push(`IMAP sync failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    try {
      await imap.logout();
    } catch {
      // ignore logout errors
    }
  }

  return stats;
}
