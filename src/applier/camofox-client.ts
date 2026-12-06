
import type { AriaSnapshot } from './types.js';

const DEFAULT_BASE_URL = 'http://localhost:9377';


export interface CreateTabParams {
  userId: string;
  sessionKey: string;
  url?: string;
  
  macro?: string;
  
  query?: string;
}


export interface TabParams {
  tabId: string;
  userId: string;
}


export interface TabResult {
  tabId: string;
}


export interface NavigateParams extends TabParams {
  url?: string;
  macro?: string;
  query?: string;
}


export type SnapshotParams = TabParams;


export interface ClickParams extends TabParams {
  ref: string;
}


export interface TypeParams extends TabParams {
  ref: string;
  text: string;
}


export interface UploadParams extends TabParams {
  ref: string;
  filePath: string;
}


export interface ScrollParams extends TabParams {
  direction: 'up' | 'down' | 'left' | 'right';
  amount: number;
}


export interface WaitParams extends TabParams {
  timeout: number;
}


export interface ScreenshotParams extends TabParams {
  fullPage?: boolean;
}


export type CloseTabParams = TabParams;


export class CamofoxBrowserClient {
  private readonly baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl ?? DEFAULT_BASE_URL;
  }


  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetch(url, init);
    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch (_err) {
        void _err;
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


  
  async createTab(params: CreateTabParams): Promise<TabResult> {
    return this.postJson<TabResult>('/tabs', params);
  }

  
  async navigate(params: NavigateParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/navigate`, params);
  }

  
  async snapshot(params: SnapshotParams): Promise<AriaSnapshot> {
    return this.get<AriaSnapshot>(
      `/tabs/${params.tabId}/snapshot?userId=${encodeURIComponent(params.userId)}`
    );
  }

  
  async click(params: ClickParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/click`, { userId: params.userId, ref: params.ref });
  }

  
  async type(params: TypeParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/type`, {
      userId: params.userId,
      ref: params.ref,
      text: params.text,
    });
  }

  
  async upload(params: UploadParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/upload`, {
      userId: params.userId,
      ref: params.ref,
      filePath: params.filePath,
    });
  }

  
  async scroll(params: ScrollParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/scroll`, {
      userId: params.userId,
      direction: params.direction,
      amount: params.amount,
    });
  }

  
  async wait(params: WaitParams): Promise<void> {
    await this.postJson(`/tabs/${params.tabId}/wait`, {
      userId: params.userId,
      timeout: params.timeout,
    });
  }

  
  async screenshot(params: ScreenshotParams): Promise<Uint8Array> {
    const query = new URLSearchParams({ userId: params.userId });
    if (params.fullPage) query.set('fullPage', 'true');
    const buffer = await this.get<Uint8Array>(
      `/tabs/${params.tabId}/screenshot?${query.toString()}`
    );
    return buffer;
  }

  
  async closeTab(params: CloseTabParams): Promise<void> {
    await this.del(`/tabs/${params.tabId}?userId=${encodeURIComponent(params.userId)}`);
  }

  
  async health(): Promise<{ status: string }> {
    return this.get<{ status: string }>('/health');
  }


  
  async withTab<T>(
    createParams: CreateTabParams,
    fn: (tabId: string) => Promise<T>
  ): Promise<T> {
    const { tabId } = await this.createTab(createParams);
    try {
      return await fn(tabId);
    } finally {
      try {
        await this.closeTab({ tabId, userId: createParams.userId });
      } catch (_err) {
        void _err;
      }
    }
  }
}

export function createCamofoxClient(baseUrl?: string): CamofoxBrowserClient {
  return new CamofoxBrowserClient(baseUrl);
}
