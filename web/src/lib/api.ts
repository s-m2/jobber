import type {
  Workspace,
  Job,
  JobEvaluation,
  JobApplication,
  ApplicationEvent,
  PatchApplicationBody,
  PublicMetrics,
  PaginatedJobsResponse,
  ReviewQueueItem,
} from '../types';

const API_BASE = '/api';

export async function apiRequest<T>(
  input: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_BASE}${input}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; details?: string };
    throw new Error(body.error || body.details || `Request failed with status ${res.status}`);
  }

  return res.json();
}

export const jobsApi = {
  listWorkspaces: () => apiRequest<{ workspaces: Workspace[] }>('/workspaces'),
  listJobs: (workspaceId: string, params?: {
    status?: string;
    minScore?: number;
    source?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.status) search.set('status', params.status);
    if (params?.minScore !== undefined) search.set('minScore', String(params.minScore));
    if (params?.source) search.set('source', params.source);
    if (params?.search) search.set('search', params.search);
    if (params?.limit !== undefined) search.set('limit', String(params.limit));
    if (params?.offset !== undefined) search.set('offset', String(params.offset));
    return apiRequest<PaginatedJobsResponse>(`/workspaces/${workspaceId}/jobs?${search}`);
  },
  getJob: (workspaceId: string, jobId: string) =>
    apiRequest<{
      job: Job;
      evaluation: JobEvaluation | null;
      application: JobApplication | null;
      events: ApplicationEvent[];
      emails: Array<Record<string, unknown>>;
    }>(`/workspaces/${workspaceId}/jobs/${jobId}`),
  patchApplication: (workspaceId: string, applicationId: string, body: PatchApplicationBody) =>
    apiRequest<{
      application: JobApplication;
      event: ApplicationEvent;
    }>(`/workspaces/${workspaceId}/applications/${applicationId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listRuns: (workspaceId: string, limit?: number) => {
    const search = limit !== undefined ? `?limit=${limit}` : '';
    return apiRequest<{ runs: Array<Record<string, unknown>> }>(`/workspaces/${workspaceId}/runs${search}`);
  },
  createRun: (workspaceId: string, body: { mode: string; dryRun?: boolean }) =>
    apiRequest<{ run: Record<string, unknown> }>(`/workspaces/${workspaceId}/runs`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const metricsApi = {
  getPublic: () => apiRequest<PublicMetrics>('/metrics/public'),
};

export const reviewQueueApi = {
  listReviewQueue: (workspaceId: string) =>
    apiRequest<{ items: ReviewQueueItem[] }>(`/workspaces/${workspaceId}/review-queue`),
  submitReviewAnswers: (
    workspaceId: string,
    applicationId: string,
    answers: Record<string, string>
  ) =>
    apiRequest<{ applicationId: string; upserted: number }>(
      `/workspaces/${workspaceId}/review-queue/${applicationId}/answers`,
      { method: 'POST', body: JSON.stringify({ answers }) }
    ),
  resolveReview: (
    workspaceId: string,
    applicationId: string,
    status: 'applying' | 'applied' | 'skipped'
  ) =>
    apiRequest<{ application: JobApplication; event: ApplicationEvent }>(
      `/workspaces/${workspaceId}/review-queue/${applicationId}/resolve`,
      { method: 'POST', body: JSON.stringify({ status }) }
    ),
  getReviewReceiptUrl: (workspaceId: string, applicationId: string) =>
    `/api/workspaces/${workspaceId}/review-queue/${applicationId}/receipt.png`,
};

export const artifactsApi = {
  getArtifactUrl: (workspaceId: string, jobId: string, filename: string) =>
    `/api/workspaces/${workspaceId}/artifacts/${jobId}/${encodeURIComponent(filename)}`,
};

export const ALLOWED_ARTIFACTS = [
  'resume.pdf',
  'cover-letter.md',
  'receipt.png',
  'tailored-resume.json',
  'fact-check.json',
] as const;
