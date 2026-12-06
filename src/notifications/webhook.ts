
export interface WebhookConfig {
  enabled: boolean;
  type: 'http' | 'telegram' | 'discord';
  url: string;
  
  botToken?: string;
  
  chatId?: string;
}

export const DEFAULT_WEBHOOK_CONFIG: WebhookConfig = {
  enabled: false,
  type: 'http',
  url: '',
};

export interface WebhookPayload {
  text: string;
  blocks?: Array<{ type: string; text: { type: string; text: string } }>;
}

export interface WebhookResult {
  sent: boolean;
  statusCode?: number;
  error?: string;
}


export function resolveWebhookConfig(
  preferences: { notifications?: { webhook?: Partial<WebhookConfig> } },
  env: Record<string, string | undefined>
): WebhookConfig {
  const cfg: WebhookConfig = { ...DEFAULT_WEBHOOK_CONFIG };

  const pref = preferences.notifications?.webhook;
  if (pref?.enabled !== undefined) cfg.enabled = pref.enabled;
  if (pref?.type) cfg.type = pref.type;
  if (pref?.url) cfg.url = pref.url;
  if (pref?.botToken) cfg.botToken = pref.botToken;
  if (pref?.chatId) cfg.chatId = pref.chatId;

  const url = env.JOBBER_WEBHOOK_URL;
  if (url) cfg.url = url;
  const type = env.JOBBER_WEBHOOK_TYPE;
  if (type === 'http' || type === 'telegram' || type === 'discord') cfg.type = type;
  if (env.JOBBER_WEBHOOK_BOT_TOKEN) cfg.botToken = env.JOBBER_WEBHOOK_BOT_TOKEN;
  if (env.JOBBER_WEBHOOK_CHAT_ID) cfg.chatId = env.JOBBER_WEBHOOK_CHAT_ID;
  if (env.JOBBER_WEBHOOK_ENABLED !== undefined) {
    cfg.enabled = env.JOBBER_WEBHOOK_ENABLED === 'true' || env.JOBBER_WEBHOOK_ENABLED === '1';
  }

  return cfg;
}


export function buildWebhookUrl(cfg: WebhookConfig): string | null {
  if (!cfg.enabled || !cfg.url) return null;

  switch (cfg.type) {
    case 'telegram':
      if (!cfg.botToken || !cfg.chatId) return null;
      return `https://api.telegram.org/bot${cfg.botToken}/sendMessage?chat_id=${encodeURIComponent(cfg.chatId)}`;
    case 'discord':
      return cfg.url;
    case 'http':
    default:
      return cfg.url;
  }
}


export function buildWebhookBody(cfg: WebhookConfig, payload: WebhookPayload): unknown {
  switch (cfg.type) {
    case 'telegram':
      return {
        chat_id: cfg.chatId,
        text: payload.text,
        parse_mode: 'Markdown',
      };
    case 'discord':
      return {
        content: payload.text,
        embeds: payload.blocks
          ? [{ title: 'Jobber Notification', description: payload.text, color: 0x00ff00 }]
          : undefined,
      };
    case 'http':
    default:
      return payload;
  }
}


export async function sendWebhook(cfg: WebhookConfig, payload: WebhookPayload): Promise<WebhookResult> {
  const url = buildWebhookUrl(cfg);
  if (!url) {
    return { sent: false, error: 'Webhook not configured (missing URL or credentials)' };
  }

  const body = buildWebhookBody(cfg, payload);
  const headers: Record<string, string> = cfg.type === 'discord' ? { 'Content-Type': 'application/json' } : {};

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const statusCode = res.status;
    const ok = statusCode >= 200 && statusCode < 300;

    if (!ok) {
      const text = await res.text().catch(() => '');
      return { sent: false, statusCode, error: `HTTP ${statusCode}: ${text.slice(0, 200)}` };
    }

    return { sent: true, statusCode };
  } catch (error) {
    return {
      sent: false,
      error: error instanceof Error ? error.message : 'Unknown error sending webhook',
    };
  }
}


export function formatDailyDigest(run: {
  mode: string;
  dryRun: boolean;
  durationMs: number;
  stats: Record<string, unknown>;
  error?: string;
}): WebhookPayload {
  const stats = run.stats;
  const lines = [
    `*Jobber Run Report*`,
    `• Mode: ${run.mode} ${run.dryRun ? '(dry-run)' : ''}`,
    `• Duration: ${run.durationMs}ms`,
    `• Status: ${run.error ? `❌ Failed: ${run.error}` : '✅ OK'}`,
  ];

  for (const [key, value] of Object.entries(stats)) {
    if (value !== undefined && value !== null) {
      lines.push(`• ${key}: ${value}`);
    }
  }

  return { text: lines.join('\n') };
}


export function formatNeedsReviewAlert(app: {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  reason: string;
  track?: string;
}): WebhookPayload {
  return {
    text:
      `*⚠️ Jobber needs_review alert*\n` +
      `• Job: ${app.title} @ ${app.company}\n` +
      `• Reason: ${app.reason}\n` +
      `• Application: ${app.applicationId}`,
  };
}
