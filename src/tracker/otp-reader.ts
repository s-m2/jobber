import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { type WorkspaceContext } from '../core/workspace.js';
import { resolveImapCredentials } from './email-sync.js';

// ============================================================================
// OTP reader — polls for recent 6-digit ATS verification codes
// ============================================================================

export interface OtpCode {
  code: string;
  fromAddress: string;
  fromName: string;
  subject: string;
  receivedAt: number;
  imapUid: number;
  messageId: string;
}

export interface OtpReaderOptions {
  /** Look back this many minutes (default 30). */
  sinceMinutes?: number;
  /** Maximum number of recent messages to scan (default 50). */
  maxMessages?: number;
}

const OTP_KEYWORDS = [
  'otp',
  'verification',
  'verify',
  'verification code',
  'confirmation code',
  'sign in',
  'login',
  'access code',
  'authenticator',
  'two-factor',
  '2fa',
];

const SIX_DIGIT = /\b\d{6}\b/;
const SIX_DIGIT_GLOBAL = /\b\d{6}\b/g;

function looksLikeOtp(parsed: ParsedMail, subject: string): boolean {
  const blob = [subject, parsed.from?.text, parsed.text ?? '', parsed.html ?? '']
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const hasKeyword = OTP_KEYWORDS.some((k) => blob.includes(k));
  const hasSixDigit = SIX_DIGIT.test(blob);
  return hasKeyword && hasSixDigit;
}

export function extractCode(parsed: ParsedMail, subject: string): string | null {
  const candidates: string[] = [];
  const collect = (text: string | undefined | null | false) => {
    if (typeof text !== 'string') return;
    for (const m of text.matchAll(SIX_DIGIT_GLOBAL)) candidates.push(m[0]);
  };
  collect(subject);
  collect(parsed.text);
  collect(parsed.html);

  if (candidates.length === 0) return null;
  // Prefer the first candidate found (subject first, then body, in document order).
  return candidates[0] ?? null;
}

export async function fetchRecentOTP(
  ctx: WorkspaceContext,
  options: OtpReaderOptions = {},
): Promise<OtpCode | null> {
  const credentials = resolveImapCredentials(ctx.preferences, ctx.env);
  if (!credentials) return null;

  const since = Date.now() - ((options.sinceMinutes ?? 30) * 60 * 1000);

  const imap = new ImapFlow({
    host: credentials.host,
    port: credentials.port,
    auth: { user: credentials.user, pass: credentials.password },
    logger: false,
  });

  try {
    await imap.connect();
    await imap.mailboxOpen('INBOX');

    const searchResult = await imap.search({ since: new Date(since) });
    const seqs: number[] = Array.isArray(searchResult) ? searchResult : [];
    if (seqs.length === 0) return null;

    // Scan newest-first by taking the tail (IMAP search returns sequence order).
    const toScan = seqs.slice(-(options.maxMessages ?? 50));
    let best: OtpCode | null = null;

    for await (const message of imap.fetch(toScan.join(','), {
      envelope: true,
      source: true,
    })) {
      const envelope = message.envelope;
      if (!envelope) continue;
      const messageId = envelope.messageId;
      if (!messageId) continue;

      const receivedAt =
        envelope.date instanceof Date
          ? envelope.date.getTime()
          : envelope.date
          ? new Date(envelope.date).getTime()
          : Date.now();

      const subject = envelope.subject ?? '';
      const from = envelope.from?.[0];
      const fromAddress = from?.address ?? '';
      const fromName = from?.name ?? '';

      const sourceBuffer = message.source;
      if (!sourceBuffer) continue;
      let parsed: ParsedMail;
      try {
        parsed = await simpleParser(sourceBuffer.toString('utf-8'));
      } catch {
        continue;
      }

      if (!looksLikeOtp(parsed, subject)) continue;
      const code = extractCode(parsed, subject);
      if (!code) continue;

      const candidate: OtpCode = {
        code,
        fromAddress,
        fromName,
        subject,
        receivedAt,
        imapUid: message.uid,
        messageId,
      };

      if (!best || candidate.receivedAt > best.receivedAt) {
        best = candidate;
      }
    }

    return best;
  } finally {
    try {
      await imap.logout();
    } catch {
      // ignore
    }
  }
}

/**
 * Convenience: return just the most recent 6-digit code string, or null.
 */
export async function readOTP(ctx: WorkspaceContext, options?: OtpReaderOptions): Promise<string | null> {
  const otp = await fetchRecentOTP(ctx, options);
  return otp ? otp.code : null;
}
