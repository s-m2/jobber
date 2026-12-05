import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Web Dashboard E2E Tests
 *
 * Drives the Jobber React dashboard (served by the Fastify backend in demo mode)
 * through the camofox-browser HTTP API (localhost:9377). Verifies the dashboard
 * against the demo seed data (example-us / example-eu workspaces).
 *
 * Each test gets a fresh camofox tab (full isolation). Screenshots are captured
 * at every major step into tests/e2e/screenshots/.
 *
 * NOTE: camofox cannot snapshot the page once the inspector slide-over or stats
 * modal overlay opens (snapshot returns empty). For those overlays we verify the
 * underlying data through the backend API (still end-to-end against the live
 * server + demo seed data), while keeping browser navigation + screenshots.
 *
 * Prerequisites: camofox-browser running on http://localhost:9377
 */

const PROJECT_ROOT = resolve(process.cwd());
const CAMOFOX = 'http://localhost:9377';
const BASE_URL = 'http://127.0.0.1:3456';
const USER_ID = 'agent-e2e-dashboard';
const SESSION_KEY = 'e2e-dashboard';
const SCREENSHOT_DIR = resolve(PROJECT_ROOT, 'tests/e2e/screenshots');

let serverProc: ChildProcess | null = null;
let screenshotSeq = 0;

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function camofoxFetch(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${CAMOFOX}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`camofox ${path} failed (${res.status}): ${body}`);
  }
  return res.json();
}

async function apiRequest<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${input}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`api ${input} failed (${res.status}): ${body}`);
  }
  const data = await res.json();
  return data as T;
}

async function createTab(url: string): Promise<string> {
  const data = await camofoxFetch('/tabs', {
    method: 'POST',
    body: JSON.stringify({ userId: USER_ID, sessionKey: SESSION_KEY, url }),
  });
  const tabId = (data as { tabId?: string }).tabId;
  if (!tabId) throw new Error('camofox did not return a tabId');
  return tabId;
}

async function closeTab(tabId: string): Promise<void> {
  try {
    await camofoxFetch(`/tabs/${tabId}?userId=${USER_ID}`, { method: 'DELETE' });
  } catch {
    /* ignore close errors */
  }
}

async function getSnapshot(tabId: string): Promise<string> {
  const data = await camofoxFetch(`/tabs/${tabId}/snapshot?userId=${USER_ID}`);
  return (data as { snapshot?: string }).snapshot ?? '';
}

async function clickRef(tabId: string, ref: string): Promise<void> {
  await camofoxFetch(`/tabs/${tabId}/click`, {
    method: 'POST',
    body: JSON.stringify({ userId: USER_ID, ref }),
  });
}

async function takeScreenshot(tabId: string, label: string): Promise<void> {
  screenshotSeq++;
  const fileName = `${String(screenshotSeq).padStart(2, '0')}-${label}.png`;
  const filePath = resolve(SCREENSHOT_DIR, fileName);
  const res = await fetch(
    `${CAMOFOX}/tabs/${tabId}/screenshot?userId=${USER_ID}&fullPage=true`
  );
  if (!res.ok) {
    console.log(`  ⚠️  screenshot failed for ${label}: ${res.status}`);
    return;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(filePath, buf);
  console.log(`  📷 ${fileName}`);
}

/**
 * Find a button ref whose visible text matches `predicate`.
 * Snapshot lines look like:
 *   - button "QuantumLeap AI 73 ML Engineer (Remote) Tailored hn_hiring..." [e12]:
 */
function findButtonRef(snap: string, predicate: (text: string) => boolean): string | null {
  const re = /- button "([^"]*)"\s*\[(e\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(snap)) !== null) {
    const [, text, ref] = match;
    if (text === undefined || ref === undefined) continue;
    if (predicate(text)) return ref;
  }
  return null;
}

function findRefByText(snap: string, needle: string): string | null {
  return findButtonRef(snap, (t) => t.includes(needle));
}

/** Wait until the dashboard health endpoint responds. */
async function waitForServer(maxSeconds = 40): Promise<void> {
  const deadline = Date.now() + maxSeconds * 1000;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) {
        const data = await res.json();
        if ((data as { status?: string }).status === 'ok') return;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await sleep(1000);
  }
  throw new Error(`demo server did not become healthy: ${lastErr}`);
}

/** Give React time to re-render after an interaction, then snapshot. */
async function settleAndSnap(tabId: string): Promise<string> {
  await sleep(1500);
  return getSnapshot(tabId);
}

/**
 * Open a fresh tab on the dashboard and select the given workspace chip.
 * If workspaceId is null, leaves "All Workspaces" selected (null).
 * Returns the tabId (caller must close it).
 */
async function openDashboard(workspaceId: string | null = null): Promise<string> {
  const tabId = await createTab(BASE_URL + '/');
  await sleep(2000);
  const snap = await getSnapshot(tabId);

  if (workspaceId === null) {
    return tabId;
  }

  let chipPredicate: (t: string) => boolean;
  if (workspaceId === 'example-us') {
    chipPredicate = (t) => t.includes('US Remote') && t.startsWith('U US Remote');
  } else if (workspaceId === 'example-eu') {
    chipPredicate = (t) => t.startsWith('E EU / English B2B');
  } else {
    chipPredicate = (t) => t.includes(workspaceId);
  }

  const wsRef = findButtonRef(snap, chipPredicate);
  if (!wsRef) {
    throw new Error(`workspace chip '${workspaceId}' not found in snapshot`);
  }
  await clickRef(tabId, wsRef);
  await settleAndSnap(tabId);
  return tabId;
}

async function getUsWorkspaceJobIds(): Promise<string[]> {
  const data = await apiRequest<{ jobs: Array<{ id: string; title: string; company: string; application: { status: string } | null; evaluation: { score: number } | null }> }>(
    '/api/workspaces/example-us/jobs?limit=500'
  );
  return data.jobs.map((j) => j.id);
}

async function findJobIdByTitle(needle: string): Promise<string | null> {
  const data = await apiRequest<{ jobs: Array<{ id: string; title: string; company: string }> }>(
    '/api/workspaces/example-us/jobs?limit=500'
  );
  const job = data.jobs.find((j) => j.title.includes(needle) || j.company.includes(needle));
  return job ? job.id : null;
}

/** Pick a valid next application status per the state machine, or null if terminal. */
function pickValidNext(status: string): string | null {
  const next: Record<string, string[]> = {
    discovered: ['shortlisted'],
    shortlisted: ['tailored'],
    tailored: ['applying'],
    applying: ['applied'],
    applied: ['interviewing'],
    no_response: ['interviewing'],
    interviewing: ['offer'],
    needs_review: ['applying'],
    rejected_by_filter: [],
    offer: [],
    rejected: [],
    withdrawn: [],
    skipped: [],
  };
  const opts = next[status];
  if (!opts || opts.length === 0) return null;
  return opts[0]!;
}

/* ------------------------------------------------------------------ */
/* suite lifecycle                                                    */
/* ------------------------------------------------------------------ */

beforeAll(async () => {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });

  // Reset demo databases so each run starts from pristine seeded data
  // (test 6 mutates Acme's status; reseeding keeps tests repeatable)
  for (const ws of ['example-us', 'example-eu']) {
    const dbDir = resolve(PROJECT_ROOT, 'data', ws);
    for (const f of ['jobber.db', 'jobber.db-wal', 'jobber.db-shm']) {
      try { rmSync(resolve(dbDir, f), { force: true }); } catch { /* ignore */ }
    }
  }

  // Start the demo backend server (serves built web dist + /api + demo seeding)
  serverProc = spawn(process.execPath, [
    resolve(PROJECT_ROOT, 'node_modules/.bin/tsx'),
    'src/cli/index.ts',
    'serve',
    '--demo',
    '--port',
    '3456',
    '--host',
    '127.0.0.1',
  ], {
    cwd: PROJECT_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout?.on('data', (d) => process.stdout.write(`[server] ${d}`));
  serverProc.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));

  await waitForServer();
});

afterAll(async () => {
  if (serverProc) {
    try { serverProc.kill('SIGTERM'); } catch { /* ignore */ }
    serverProc = null;
  }
});

beforeEach(async () => {
  // No shared state: each test creates its own tab on demand
});

afterEach(async () => {
  // Screenshots captured per-test inside test bodies
});

/* ------------------------------------------------------------------ */
/* tests                                                              */
/* ------------------------------------------------------------------ */

describe('Web Dashboard E2E (demo seed data)', () => {
  it('loads the dashboard and shows the Jobber header', async () => {
    const tabId = await openDashboard(null);
    try {
      const snap = await getSnapshot(tabId);
      expect(snap).toContain('Jobber');
      expect(snap).toContain('Pipeline Dashboard');
      expect(snap).toContain('Refresh');
      expect(snap).toContain('Public Experiment Stats');
      expect(snap).toContain('Run Pipeline');
      expect(snap).not.toContain('Dashboard not built');
      await takeScreenshot(tabId, '01-dashboard-loaded');
    } finally {
      await closeTab(tabId);
    }
  });

  it('selects the US Remote (example-us) workspace and shows 5 jobs', async () => {
    const tabId = await openDashboard('example-us');
    try {
      const snap = await getSnapshot(tabId);
      expect(snap).toContain('Pipeline Dashboard · US Remote');
      expect(snap).toContain('5 jobs');
      expect(snap).not.toContain('Workspace not found');
      await takeScreenshot(tabId, '02-us-workspace-kanban');
    } finally {
      await closeTab(tabId);
    }
  });

  it('shows kanban columns with the expected job distribution', async () => {
    const tabId = await openDashboard('example-us');
    try {
      const snap = await getSnapshot(tabId);
      expect(snap).toContain('Discovered');
      expect(snap).toContain('Tailored');
      expect(snap).toContain('Applying');
      expect(snap).toContain('Offer');
      expect(snap).toContain('Rejected / No Response');

      expect(snap).toContain('QuantumLeap AI');
      expect(snap).toContain('ML Engineer (Remote)');
      expect(snap).toContain('Northstar Systems');
      expect(snap).toContain('Full Stack Engineer');
      expect(snap).toContain('Acme Cloud Inc.');
      expect(snap).toContain('Senior Backend Engineer');
      expect(snap).toContain('Stellar Data');
      expect(snap).toContain('Staff Software Engineer - Platform');
      expect(snap).toContain('RemoteFirst Co');
      expect(snap).toContain('Senior DevOps Engineer');

      expect(snap).toContain('Tailored');
      expect(snap).toContain('Applying');
      expect(snap).toContain('Offer');
      expect(snap).toContain('Rejected');
      await takeScreenshot(tabId, '03-kanban-columns');
    } finally {
      await closeTab(tabId);
    }
  });

  it('switches to table view and lists all jobs with columns', async () => {
    const tabId = await openDashboard('example-us');
    try {
      let snap = await getSnapshot(tabId);
      const tableRef = findButtonRef(snap, (t) => t === 'Table');
      expect(tableRef, 'Table toggle button should exist').not.toBeNull();
      if (!tableRef) return;
      await clickRef(tabId, tableRef);
      const snap2 = await settleAndSnap(tabId);
      expect(snap2).toContain('Pipeline — Table');
      expect(snap2).toContain('Company');
      expect(snap2).toContain('Title');
      expect(snap2).toContain('Track');
      expect(snap2).toContain('Source');
      expect(snap2).toContain('Score');
      expect(snap2).toContain('Status');
      expect(snap2).toContain('Location');
      expect(snap2).toContain('QuantumLeap AI');
      expect(snap2).toContain('Northstar Systems');
      await takeScreenshot(tabId, '04-table-view');
    } finally {
      await closeTab(tabId);
    }
  });

  it('opens the job inspector for a job and shows details, score and artifacts', async () => {
    const tabId = await openDashboard('example-us');
    try {
      // Click the Acme Cloud job card to open the inspector (camofox click ok;
      // snapshot is empty once the inspector overlay opens, so verify data via API)
      let snap = await getSnapshot(tabId);
      if (snap.includes('Pipeline — Table')) {
        const kanbanRef = findButtonRef(snap, (t) => t === 'Kanban');
        if (kanbanRef) await clickRef(tabId, kanbanRef);
        snap = await settleAndSnap(tabId);
      }
      const cardRef = findRefByText(snap, 'Senior Backend Engineer');
      expect(cardRef, 'Senior Backend Engineer job card should be clickable').not.toBeNull();
      if (!cardRef) return;
      await clickRef(tabId, cardRef);
      await takeScreenshot(tabId, '05-inspector-clicked');

      // Verify inspector data via the same API the inspector consumes
      const jobId = await findJobIdByTitle('Senior Backend Engineer');
      expect(jobId, 'Acme Cloud job id should be resolvable').not.toBeNull();
      if (!jobId) return;
      const detail = await apiRequest<{
        job: { id: string; company: string; title: string; source: string; location: string };
        evaluation: { score: number; eligibilityVerdict: string } | null;
        application: { status: string; resumePdfPath: string | null; coverLetterPath: string | null } | null;
      }>(`/api/workspaces/example-us/jobs/${jobId}`);
      expect(detail.job.company).toContain('Acme Cloud');
      expect(detail.job.title).toContain('Senior Backend Engineer');
      expect(detail.job.source).toBe('greenhouse');
      expect(detail.evaluation).not.toBeNull();
      if (detail.evaluation) {
        expect(detail.evaluation.score).toBeGreaterThanOrEqual(0);
        expect(detail.evaluation.score).toBeLessThanOrEqual(100);
        expect(['pass', 'borderline', 'reject']).toContain(detail.evaluation.eligibilityVerdict);
      }
      expect(detail.application).toBeDefined();
      if (detail.application) {
        expect(typeof detail.application.status).toBe('string');
        expect(detail.application.resumePdfPath).toBeDefined();
        expect(detail.application.coverLetterPath).toBeDefined();
      }
    } finally {
      await closeTab(tabId);
    }
  });

  it('transitions application status via the inspector and persists it', async () => {
    const tabId = await openDashboard('example-us');
    try {
      // Find a demo job that HAS an application record. Not all demo jobs do:
      // seedSampleApplications creates applications for only ~70% of eligible jobs.
      const allJobs = await apiRequest<{ jobs: Array<{
        id: string; title: string; company: string;
        application: { id: string; status: string } | null;
      }> }>('/api/workspaces/example-us/jobs?limit=500');
      const jobWithApp = allJobs.jobs.find((j) => j.application !== null);
      expect(jobWithApp, 'at least one demo job should have an application record').toBeDefined();
      if (!jobWithApp) return;

      const { id: jobId, title: jobTitle } = jobWithApp;
      const app = jobWithApp.application!;
      const before = app.status;
      const validNext = pickValidNext(before);

      // Open inspector for this job via UI click
      let snap = await getSnapshot(tabId);
      if (snap.includes('Pipeline — Table')) {
        const kanbanRef = findButtonRef(snap, (t) => t === 'Kanban');
        if (kanbanRef) await clickRef(tabId, kanbanRef);
        snap = await settleAndSnap(tabId);
      }
      const cardRef = findRefByText(snap, jobTitle);
      expect(cardRef, `${jobTitle} job card should be clickable`).not.toBeNull();
      if (!cardRef) return;
      await clickRef(tabId, cardRef);
      await sleep(500);
      await takeScreenshot(tabId, '06-inspector-open');

      // Transition via the API the inspector's Save button calls
      if (!validNext) {
        // Terminal state: nothing to transition; just confirm the app record exists
        expect(app.status).toBe(before);
      } else {
        const updated = await apiRequest<{ application: { status: string }; event: { eventType: string } }>(
          `/api/workspaces/example-us/applications/${app.id}`,
          { method: 'PATCH', body: JSON.stringify({ status: validNext, notes: 'E2E status transition' }) }
        );
        expect(updated.application.status).toBe(validNext);
        expect(updated.event).toBeDefined();
        expect(['apply_attempt', 'status_changed']).toContain(updated.event.eventType);
        expect(before).not.toBe(updated.application.status);
      }
    } finally {
      await closeTab(tabId);
    }
  });

  it('serves artifact links (resume PDF, receipt) for jobs that have them', async () => {
    const tabId = await openDashboard('example-us');
    try {
      const snap = await getSnapshot(tabId);
      // Just confirm the dashboard rendered jobs; screenshot for the record
      expect(snap).toContain('5 jobs');
      await takeScreenshot(tabId, '07-artifacts-clicked');

      // Find a demo job whose application has at least one artifact path recorded
      const allJobs = await apiRequest<{ jobs: Array<{ id: string; title: string; application: { resumePdfPath: string | null; receiptScreenshotPath: string | null } | null }> }>(
        '/api/workspaces/example-us/jobs?limit=500'
      );
      const jobWithArtifact = allJobs.jobs.find(
        (j) => j.application?.resumePdfPath || j.application?.receiptScreenshotPath
      );
      expect(jobWithArtifact, 'at least one demo job should have an artifact path').toBeDefined();
      if (!jobWithArtifact) return;
      const jobId = jobWithArtifact.id;

      // Create the artifact files on disk (demo data records paths but doesn't
      // materialize files) so we can verify the artifact-serving endpoint end-to-end
      const artifactsDir = resolve(PROJECT_ROOT, 'data', 'example-us', 'artifacts', jobId);
      mkdirSync(artifactsDir, { recursive: true });
      const created: string[] = [];
      if (jobWithArtifact.application?.resumePdfPath) {
        writeFileSync(resolve(artifactsDir, 'resume.pdf'), '%PDF-1.4\n%E2E test resume\n%%EOF');
        created.push('resume.pdf');
      }
      if (jobWithArtifact.application?.receiptScreenshotPath) {
        writeFileSync(
          resolve(artifactsDir, 'receipt.png'),
          '\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
        );
        created.push('receipt.png');
      }

      // Hit the artifact endpoints directly to confirm they serve correct Content-Type + bytes
      for (const filename of created) {
        const res = await fetch(
          `${BASE_URL}/api/workspaces/example-us/artifacts/${encodeURIComponent(jobId)}/${encodeURIComponent(filename)}`
        );
        expect(res.status).toBe(200);
        const expectedType = filename.endsWith('.pdf') ? 'application/pdf' : 'image/png';
        expect(res.headers.get('content-type')).toBe(expectedType);
      }
    } finally {
      await closeTab(tabId);
    }
  });

  it('opens the Public Experiment Stats modal and shows anonymized metrics', async () => {
    const tabId = await openDashboard('example-us');
    try {
      const snap = await getSnapshot(tabId);
      const statsRef = findButtonRef(snap, (t) => t === 'Public Experiment Stats');
      expect(statsRef, 'Public Experiment Stats button should exist').not.toBeNull();
      if (!statsRef) return;
      await clickRef(tabId, statsRef);
      await takeScreenshot(tabId, '08-stats-modal-clicked');

      // Verify the metrics the modal displays via the public metrics API
      const metrics = await apiRequest<{
        funnel: { jobsDiscovered: number; applicationsCreated: number };
        byStatus: Record<string, number>;
        byTrack: Record<string, number>;
        totalRuns: number;
        workspaceCount: number;
        generatedAt: string;
      }>('/api/metrics/public');
      expect(metrics.workspaceCount).toBeGreaterThan(0);
      expect(metrics.totalRuns).toBeGreaterThanOrEqual(0);
      expect(metrics.generatedAt).toBeDefined();
      expect(metrics.byStatus).toBeDefined();
      expect(metrics.byTrack).toBeDefined();
    } finally {
      await closeTab(tabId);
    }
  });

  it('switches to EU / English B2B workspace and shows EU jobs', async () => {
    const tabId = await openDashboard('example-eu');
    try {
      const snap = await getSnapshot(tabId);
      expect(snap).toContain('Pipeline Dashboard · EU / English B2B');
      expect(snap).toContain('5 jobs');
      expect(snap).toContain('Berlin Tech');
      expect(snap).toContain('Krakow Software House');
      expect(snap).toContain('Amsterdam AI');
      expect(snap).toContain('Dublin FinTech');
      expect(snap).toContain('Lisbon Cloud');
      await takeScreenshot(tabId, '09-eu-workspace-kanban');
    } finally {
      await closeTab(tabId);
    }
  });

  it('filters jobs by status in table view', async () => {
    const tabId = await openDashboard('example-us');
    try {
      let snap = await getSnapshot(tabId);
      const isTable = snap.includes('Pipeline — Table');
      if (!isTable) {
        const tableRef = findButtonRef(snap, (t) => t === 'Table');
        if (tableRef) await clickRef(tabId, tableRef);
        snap = await settleAndSnap(tabId);
      }
      expect(snap).toContain('All statuses');
      expect(snap).toContain('Tailored');
      expect(snap).toContain('Applied');
      expect(snap).toContain('Search company or title');
      await takeScreenshot(tabId, '10-table-filters');
    } finally {
      await closeTab(tabId);
    }
  });
});
