// ============================================================================
// Applier — Camofox Browser HTTP Client
// ============================================================================
//
// Typed client for the local camofox-browser API (default http://localhost:9377).
// Provides stealth Firefox tab lifecycle + interaction primitives used by ATS
// adapters. Every tab opened via `withTab` is guaranteed to be closed in a
// `finally` block, even when the callback throws.
// ============================================================================

import type { AriaSnapshot } from './types.js';

const DEFAULT_BASE_URL = 'http://localhost:9377';

/** Parameters for creating a new tab. */
export interface CreateTabParams {
  userId: string;
  sessionKey: string;
  url?: string;
  /** Optional camofox search macro (e.g. "@google_search"). */
  macro?: string;
  /** Query used with a macro. */
  query?: string;
}

/** Parameters common to most tab-scoped operations. */
export interface TabParams {
  tabId: string;
  userId: string;
}

/** Result of creating a tab. */
export interface TabResult {
  tabId: string;
}

/** Navigation params: either a raw URL or a camofox macro + query. */
export interface NavigateParams extends TabParams {
  url?: string;
  macro?: string;
  query?: string;
}

/** Snapshot params. */
export interface SnapshotParams extends TabParams {}

/** Click params. */
export interface ClickParams extends TabParams {
  ref: string;
}

/** Type params. */
export interface TypeParams extends TabParams {
  ref: string;
  text: string;
}

/** File-upload params for `<input type="file">` fields. */
export interface UploadParams extends TabParams {
  ref: string;
  filePath: string;
}

/** Scroll params. */
export interface ScrollParams extends TabParams {
  direction: 'up' | 'down' | 'left' | 'right';
  amount: number;
}

/** Wait params. */
export interface WaitParams extends TabParams {
  timeout: number;
}

/** Screenshot params. */
export interface ScreenshotParams extends TabParams {
  fullPage?: boolean;
}

/** Close-tab params. */
export interface CloseTabParams extends TabParams {}

/**
 * CamofoxBrowserClient wraps the camofox-browser REST API with typed methods.
 *
 * Example usage with guaranteed cleanup:
 *
 * ```ts
 * const client = new CamofoxBrowserClient();
 * const result = await client.withTab(
 *   { userId: 'agent-1', sessionKey: 'apply-123', url: 'https://boards.greenhouse.io/...' },
 *   async (tabId) => {
 *     await client.snapshot({ tabId, userId: 'agent-1' });
 *     await client.click({ tabId, userId: 'agent-1', ref: 'e1' });
 *     return await client.screenshot({ tabId, userId: 'agent-1' });
 *   }
 * ); // tab is closed here, even on error
 * ```
 */
export class CamofoxBrowserClient {
  private readonly baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl ?? DEFAULT_BASE_URL;
  }

  // ------------------------------------------------------------------
  // Internal request helpers
  // ------------------------------------------------------------------

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetch(url, init);
    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch {
        // ignore body read failures
      }
      throw new Error(`Camofox request failed (${response.status}) ${path}: ${detail}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
  }

  private async postJson<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async get<T>(path: string): Promise<T> {
    return this.request<T>(path);
  }

  private async del(path: string): Promise<void> {
    await this.request<void>(path, { method: 'DELETE' });
  }

  // ------------------------------------------------------------------
  // Tab lifecycle
  // ------------------------------------------------------------------

  /**
   * Create a new tab and optionally navigate to a URL or run a search macro.
   */
  async createTab(params: CreateTabParams): Promise<TabResult> {
    return this.postJson<TabResult>('/tabs', params);
  }

  /**
   * Navigate an existing tab to a URL or run a search macro.
   */
  async navigate(params: NavigateParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/navigate`, params);
  }

  /**
   * Get the ARIA accessibility snapshot for a tab (element refs for click/type).
   */
  async snapshot(params: SnapshotParams): Promise<AriaSnapshot> {
    return this.get<AriaSnapshot>(
      `/tabs/${params.tabId}/snapshot?userId=${encodeURIComponent(params.userId)}`
    );
  }

  /**
   * Click an element by its snapshot ref.
   */
  async click(params: ClickParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/click`, { userId: params.userId, ref: params.ref });
  }

  /**
   * Type text into an input element by its snapshot ref.
   */
  async type(params: TypeParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/type`, {
      userId: params.userId,
      ref: params.ref,
      text: params.text,
    });
  }

  /**
   * Upload a file to a file input element by its snapshot ref.
   */
  async upload(params: UploadParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/upload`, {
      userId: params.userId,
      ref: params.ref,
      filePath: params.filePath,
    });
  }

  /**
   * Scroll the page.
   */
  async scroll(params: ScrollParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/scroll`, {
      userId: params.userId,
      direction: params.direction,
      amount: params.amount,
    });
  }

  /**
   * Wait for dynamic content to load.
   */
  async wait(params: WaitParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/wait`, {
      userId: params.userId,
      timeout: params.timeout,
    });
  }

  /**
   * Capture a screenshot (binary PNG) of the tab.
   */
  async screenshot(params: ScreenshotParams): Promise<Uint8Array> {
    const query = new URLSearchParams({ userId: params.userId });
    if (params.fullPage) query.set('fullPage', 'true');
    const buffer = await this.get<Uint8Array>(
      `/tabs/${params.tabId}/screenshot?${query.toString()}`
    );
    return buffer;
  }

  /**
   * Close a tab.
   */
  async closeTab(params: CloseTabParams): Promise<void> {
    await this.del(`/tabs/${params.tabId}?userId=${encodeURIComponent(params.userId)}`);
  }

  /**
   * Check the camofox-browser health endpoint.
   */
  async health(): Promise<{ status: string }> {
    return this.get<{ status: string }>('/health');
  }

  // ------------------------------------------------------------------
  // Guaranteed-cleanup helper
  // ------------------------------------------------------------------

  /**
   * Create a tab, run `fn` with its id, and always close the tab in a
   * `finally` block — even if `fn` throws. This is the pattern every ATS
   * adapter should use so tabs never leak.
   *
   * @param createParams - parameters for `createTab` (userId, sessionKey, and
   *        optionally url/macro/query).
   * @param fn - callback receiving the new tab's id.
   * @returns whatever `fn` resolves to.
   * @throws propagates any error thrown by `fn` or the underlying client calls.
   */
  async withTab<T>(
    createParams: CreateTabParams,
    fn: (tabId: string) => Promise<T>
  ): Promise<T> {
    const { tabId } = await this.createTab(createParams);
    try {
      return await fn(tabId);
    } finally {
      // Best-effort cleanup: never let a tab leak, and never mask the original error.
      try {
        await this.closeTab({ tabId, userId: createParams.userId });
      } catch {
        // Swallow cleanup errors so the original result/error is preserved.
      }
    }
  }
}

// Singleton-free convenience instance (adapters typically construct their own).
export function createCamofoxClient(baseUrl?: string): CamofoxBrowserClient {
  return new CamofoxBrowserClient(baseUrl);
}
