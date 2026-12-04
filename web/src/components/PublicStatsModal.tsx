import {
  X,
  ArrowUpRightFromSquare,
  Share2,
  Copy,
  BarChart3,
  Users,
  TrendingUp,
} from 'lucide-react';
import { useState } from 'react';
import { metricsApi } from '../lib/api';
import type { PublicMetrics } from '../types';

interface PublicStatsModalProps {
  open: boolean;
  onClose: () => void;
}

export function PublicStatsModal({ open, onClose }: PublicStatsModalProps) {
  const [metrics, setMetrics] = useState<PublicMetrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMetrics = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await metricsApi.getPublic();
      setMetrics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load metrics');
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/90 backdrop-blur-sm z-50 flex items-center justify-center"
        onClick={onClose}
      >
        <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />
      </div>

      {/* Modal */}
      <div
        className="fixed left-[50%] top-[50%] z-50 -translate-x-1/2 -translate-y-1/2 w-full max-w-2xl bg-background border border-border rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-background/50 shrink-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-primary" />
            <h2 className="font-semibold text-sm">Public Experiment Stats</h2>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Loading / Error */}
        {loading && !metrics && (
          <div className="flex flex-col items-center justify-center py-10">
            <div className="animate-spin h-6 w-6 border-2 border-primary border-t-transparent rounded-full mb-3" />
            <p className="text-sm text-muted-foreground">Loading experiment stats…</p>
          </div>
        )}

        {error && !metrics && (
          <div className="flex flex-col items-center justify-center py-10 text-center px-4">
            <AlertCircleIcon className="w-8 h-8 text-red-400 mb-3" />
            <p className="text-sm text-red-400">{error}</p>
            <button
              onClick={fetchMetrics}
              className="mt-4 text-xs text-primary underline underline-offset-2 hover:text-primary/80"
            >
              Retry
            </button>
          </div>
        )}

        {metrics && (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
              Anonymized cross-workspace funnel metrics · US vs EU
            </div>

            {/* Funnel overview */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <StatCard
                label="Jobs Discovered"
                value={metrics.funnel.jobsDiscovered}
                icon={<Users className="w-5 h-5" />}
                color="text-blue-400"
              />
              <StatCard
                label="Applications Created"
                value={metrics.funnel.applicationsCreated}
                icon={<TrendingUp className="w-5 h-5" />}
                color="text-green-400"
              />
              <StatCard
                label="Workspaces"
                value={metrics.workspaceCount}
                icon={<BarChart3 className="w-5 h-5" />}
                color="text-purple-400"
              />
              <StatCard
                label="Total Runs"
                value={metrics.totalRuns}
                icon={<ArrowUpRightFromSquare className="w-5 h-5" />}
                color="text-indigo-400"
              />
            </div>

            {/* By Track (US vs EU) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-xl border border-border bg-secondary/30 p-5">
                <h3 className="font-semibold text-sm mb-4">Track Breakdown</h3>
                <div className="space-y-3">
                  {Object.entries(metrics.byTrack).map(([track, count]) => (
                    <div key={track} className="flex items-center justify-between">
                      <span className="text-sm text-slate-300">
                        {track === 'us_remote' ? 'US Remote' : 'EU / English B2B'}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{count}</span>
                        <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-primary"
                            style={{
                              width: `${
                                (count /
                                  Math.max(
                                    1,
                                    Math.max(
                                      ...Object.values(metrics.byTrack)
                                    )
                                  )) *
                                100
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-secondary/30 p-5">
                <h3 className="font-semibold text-sm mb-4">By Status</h3>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {Object.entries(metrics.byStatus).map(([status, count]) => (
                    <div key={status} className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">
                        {status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      </span>
                      <span className="text-sm font-medium text-foreground">{count}</span>
                    </div>
                  ))}
                  {Object.keys(metrics.byStatus).length === 0 && (
                    <p className="text-xs text-muted-foreground italic">No data</p>
                  )}
                </div>
              </div>
            </div>

            {/* Totals */}
            <div className="rounded-xl border border-border bg-secondary/30 p-5">
              <h3 className="font-semibold text-sm mb-4">Usage Totals</h3>
              <div className="space-y-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">LLM Tokens Used</span>
                  <span className="text-slate-200">{metrics.totalLLMTokens.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Estimated LLM Cost</span>
                  <span className="text-slate-200">${metrics.totalLLMCostUsd.toFixed(4)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Generated At</span>
                  <span className="text-slate-200">{new Date(metrics.generatedAt).toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Share / Export */}
            <div className="rounded-xl border border-border bg-secondary/30 p-5">
              <h3 className="font-semibold text-sm mb-4">Share on X / LinkedIn</h3>
              <p className="text-xs text-muted-foreground mb-4">
                Anonymized snapshot ready to share. No personal data is included.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={shareStats}
                  className="flex-1 px-4 py-2.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 flex items-center justify-center gap-2 text-sm font-medium transition-colors"
                >
                  <Share2 className="w-4 h-4" />
                  Share
                </button>
                <button
                  onClick={copyStats}
                  className="flex-1 px-4 py-2.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 flex items-center justify-center gap-2 text-sm font-medium transition-colors"
                >
                  <Copy className="w-4 h-4" />
                  Copy
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function StatCard({
  label,
  value,
  icon,
  color,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  color: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-secondary/30 p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <div className="w-6 h-6 rounded bg-slate-800 flex items-center justify-center {color}">
          {icon}
        </div>
      </div>
      <div className="text-2xl font-bold text-foreground">{value.toLocaleString()}</div>
    </div>
  );
}

function shareStats() {
  const text = `Jobber experiment stats: anonymized US vs EU job application funnel. Local-first, privacy-respecting. #Jobber #JobSearch #B2B`;
  if (typeof navigator !== 'undefined' && (navigator as any).share) {
    (navigator as any).share({ title: 'Jobber Experiment Stats', text });
  } else {
    // Fallback: construct a tweet intent URL
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  }
}

function copyStats() {
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    navigator.clipboard.writeText(
      'Jobber experiment stats: anonymized US vs EU job application funnel.'
    );
  }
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
