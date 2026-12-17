const CAMOFOX_BASE_URL = process.env.CAMOFOX_BASE_URL ?? 'http://localhost:9377';

interface CamofoxHealth {
  ok: boolean;
  engine: string;
  browserConnected: boolean;
  browserRunning: boolean;
  activeTabs: number;
  activeSessions: number;
}

interface CamofoxTab {
  tabId: string;
  url: string;
  httpStatus: number | null;
  navigationOk: boolean;
}

interface CamofoxSnapshot {
  url: string;
  snapshot: string;
  structure: Record<string, unknown>;
  refsCount: number;
  truncated: boolean;
  totalChars: number;
  hasMore: boolean;
  nextOffset: number | null;
}

async function camofoxRequest(
  path: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; query?: Record<string, string> } = {}
): Promise<Response> {
  const url = new URL(`${CAMOFOX_BASE_URL}${path}`);
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      url.searchParams.set(key, value);
    }
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
  };
  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }

  return fetch(url.toString(), init);
}

export async function isCamofoxAvailable(): Promise<boolean> {
  try {
    const response = await camofoxRequest('/health');
    if (!response.ok) return false;
    const data = (await response.json()) as CamofoxHealth;
    return data.ok === true && data.browserRunning === true;
  } catch {
    return false;
  }
}

export async function fetchRenderedViaCamofox(
  url: string,
  options: { userId?: string; sessionKey?: string; timeoutMs?: number } = {}
): Promise<string | null> {
  const userId = options.userId ?? 'jobber-discover';
  const sessionKey = options.sessionKey ?? 'discover-url';
  const timeoutMs = options.timeoutMs ?? 15000;

  let tabId: string | null = null;

  try {
    const available = await isCamofoxAvailable();
    if (!available) {
      return null;
    }

    const tabResponse = await camofoxRequest('/tabs', {
      method: 'POST',
      body: { userId, sessionKey, url },
    });
    if (!tabResponse.ok) {
      return null;
    }
    const tabData = (await tabResponse.json()) as CamofoxTab;
    tabId = tabData.tabId;

    if (!tabData.navigationOk) {
      return null;
    }

    const waitResponse = await camofoxRequest(`/tabs/${tabId}/wait`, {
      method: 'POST',
      body: { userId, timeout: timeoutMs },
    });
    if (!waitResponse.ok) {
      return null;
    }

    const snapshotResponse = await camofoxRequest(
      `/tabs/${tabId}/snapshot`,
      { query: { userId, format: 'json' } }
    );
    if (!snapshotResponse.ok) {
      return null;
    }
    const snapshotData = (await snapshotResponse.json()) as CamofoxSnapshot;

    if (!snapshotData.snapshot || snapshotData.snapshot.trim().length === 0) {
      return null;
    }

    return snapshotData.snapshot;
  } catch {
    return null;
  } finally {
    if (tabId) {
      try {
        await camofoxRequest(`/tabs/${tabId}`, {
          method: 'DELETE',
          query: { userId },
        });
      } catch {
        void 0;
      }
    }
  }
}