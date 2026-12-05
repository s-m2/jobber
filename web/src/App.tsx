import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LayoutDashboard,
  Kanban,
  Table,
  Settings,
  Share2,
  Plus,
  RefreshCw,
  BarChart3,
  FileText,
  Bell,
} from 'lucide-react';
import { WorkspaceSwitcher } from './components/WorkspaceSwitcher';
import { KanbanBoard } from './components/KanbanBoard';
import { JobTable } from './components/JobTable';
import { JobInspector } from './components/JobInspector';
import { ReviewQueue } from './components/ReviewQueue';
import { PublicStatsModal } from './components/PublicStatsModal';
import { ScorePill, StatusPill } from './components/ScorePill';
import { jobsApi, metricsApi } from './lib/api';
import type { Job, Workspace, PublicMetrics } from './types';

type ViewMode = 'kanban' | 'table' | 'review';

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [publicStatsOpen, setPublicStatsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters for table view
  const [filters, setFilters] = useState({
    status: '',
    source: '',
    search: '',
    minScore: '',
  });

  // Load workspaces on mount
  useEffect(() => {
    loadWorkspaces();
  }, []);

  const loadWorkspaces = useCallback(async () => {
    setError(null);
    try {
      setLoading(true);
      const data = await jobsApi.listWorkspaces();
      setWorkspaces(data.workspaces);
      // Default to first non-example workspace, or null for "All"
      const firstReal = data.workspaces.find((w) => !w.isExample);
      setActiveWorkspaceId(firstReal ? firstReal.id : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspaces');
    } finally {
      setLoading(false);
    }
  }, []);

  // Load jobs when workspace or filters change
  useEffect(() => {
    if (!activeWorkspaceId) {
      setJobs([]);
      return;
    }
    loadJobs();
  }, [activeWorkspaceId, filters.status, filters.source, filters.search, filters.minScore]);

  const loadJobs = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      const data = await jobsApi.listJobs(activeWorkspaceId, {
        status: filters.status || undefined,
        minScore: filters.minScore ? Number(filters.minScore) : undefined,
        source: filters.source || undefined,
        search: filters.search || undefined,
        limit: 500,
      });
      setJobs(data.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load jobs');
    }
  }, [activeWorkspaceId, filters]);

  // Resolve workspace filter display names
  const getWorkspaceLabel = (id: string | null): string => {
    if (!id) return 'All Workspaces';
    const ws = workspaces.find((w) => w.id === id);
    return ws ? ws.name : id;
  };

  // Filter jobs for the region-specific views (us-filter / eu-filter)
  const displayJobs = useMemo(() => {
    if (!activeWorkspaceId) return jobs;
    if (activeWorkspaceId === 'us-filter') {
      return jobs.filter((j) => j.track === 'us_remote');
    }
    if (activeWorkspaceId === 'eu-filter') {
      return jobs.filter((j) => j.track === 'pl_eu_english');
    }
    const ws = workspaces.find((w) => w.id === activeWorkspaceId);
    if (ws?.region === 'us') return jobs.filter((j) => j.track === 'us_remote');
    if (ws?.region === 'eu') return jobs.filter((j) => j.track === 'pl_eu_english');
    return jobs;
  }, [jobs, activeWorkspaceId, workspaces]);

  const handleJobSelect = (job: Job) => {
    setSelectedJob(job);
  };

  const handleJobUpdated = useCallback(() => {
    loadJobs();
  }, [loadJobs]);

  const handleRefresh = async () => {
    setLoading(true);
    try {
      await loadWorkspaces();
      await loadJobs();
    } finally {
      setLoading(false);
    }
  };

  const getFunnelStats = () => {
    const byStatus: Record<string, number> = {};
    for (const job of displayJobs) {
      const status = job.application?.status ?? 'discovered';
      byStatus[status] = (byStatus[status] || 0) + 1;
    }
    return byStatus;
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-background">
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full mb-4" />
        <p className="text-sm text-muted-foreground">Loading dashboard…</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-background">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 border-b border-border bg-background/50 backdrop-blur shrink-0 z-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-bold text-sm tracking-tight">Jobber</h1>
            <p className="text-xs text-muted-foreground">
              Pipeline Dashboard · {getWorkspaceLabel(activeWorkspaceId)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleRefresh}
            className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
            title="Refresh"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={() => setPublicStatsOpen(true)}
            className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
            title="Public Experiment Stats"
          >
            <BarChart3 className="w-4 h-4" />
          </button>
          <button
            onClick={handleRefresh}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-secondary hover:bg-slate-700 text-xs font-medium text-slate-300 transition-colors"
          >
            <Plus className="w-3 h-3" />
            Run Pipeline
          </button>
        </div>
      </header>

      {/* Workspace Switcher */}
      <WorkspaceSwitcher
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onWorkspaceChange={(id: string | null) => {
          setActiveWorkspaceId(id);
          setSelectedJob(null);
        }}
      />

      {/* Error banner */}
      {error && (
        <div className="px-6 py-3 border-b border-border bg-red-500/10">
          <div className="flex items-center gap-2">
            <AlertCircleIcon className="w-4 h-4 text-red-400" />
            <span className="text-sm text-red-400">{error}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex flex-col">
        {/* Pipeline Toolbar */}
        <div className="px-6 py-4 border-b border-border bg-background/50 shrink-0 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Pipeline View
              </span>
              <div className="flex rounded-lg border border-border bg-secondary">
                <button
                  onClick={() => setViewMode('kanban')}
                  className={[
                    'px-3 py-1.5 text-xs font-medium rounded-l-lg transition-colors',
                    viewMode === 'kanban'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700',
                  ].join(' ')}
                >
                  <Kanban className="w-3 h-3 mr-1.5" />
                  Kanban
                </button>
                <button
                  onClick={() => setViewMode('table')}
                  className={[
                    'px-3 py-1.5 text-xs font-medium rounded-r-lg transition-colors',
                    viewMode === 'table'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700',
                  ].join(' ')}
                >
                  <Table className="w-3 h-3 mr-1.5" />
                  Table
                </button>
                <button
                  onClick={() => {
                    setViewMode('review');
                    setSelectedJob(null);
                  }}
                  className={[
                    'px-3 py-1.5 text-xs font-medium transition-colors',
                    viewMode === 'review'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700',
                  ].join(' ')}
                >
                  <Bell className="w-3 h-3 mr-1.5" />
                  Review
                </button>
              </div>
            </div>

            <div className="hidden md:flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {displayJobs.length} job{displayJobs.length !== 1 ? 's' : ''}
              </span>
              <ScorePill
                score={null}
                variant="neutral"
                className="hidden sm:inline-block"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <StatusPill
              status={activeWorkspaceId ? 'active' : 'discovered'}
              className="hidden sm:inline-block"
            />
          </div>
        </div>

        {/* Pipeline View */}
        <div className="flex-1 overflow-y-auto p-6">
          {viewMode === 'kanban' ? (
            <KanbanBoard
              jobs={displayJobs}
              onJobSelect={handleJobSelect}
            />
          ) : viewMode === 'table' ? (
            <JobTable
              jobs={displayJobs}
              onJobSelect={handleJobSelect}
            />
          ) : (
            <ReviewQueue
              workspaceId={activeWorkspaceId ?? ''}
              onItemResolved={handleJobUpdated}
            />
          )}
        </div>
      </div>

      {/* Job Inspector Drawer */}
      <JobInspector
        job={selectedJob}
        workspaceId={activeWorkspaceId ?? ''}
        onClose={() => setSelectedJob(null)}
        onJobUpdated={handleJobUpdated}
      />

      {/* Public Stats Modal */}
      <PublicStatsModal
        open={publicStatsOpen}
        onClose={() => setPublicStatsOpen(false)}
      />
    </div>
  );
}

function AlertCircleIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}
