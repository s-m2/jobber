import {
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useState, useCallback } from 'react';
import { ScorePill } from './ScorePill';
import { ArtifactViewer } from './ArtifactViewer';
import type { Job, ApplicationStatus } from '../types';
import { jobsApi } from '../lib/api';

const STATUS_GROUPS: Record<string, ApplicationStatus[]> = {
  'Active': ['discovered', 'shortlisted', 'tailored', 'applying', 'applied', 'interviewing', 'offer'],
  'Terminal': ['rejected', 'no_response', 'withdrawn', 'rejected_by_filter', 'skipped'],
  'Review': ['needs_review'],
};

interface JobInspectorProps {
  job: Job | null;
  workspaceId: string;
  onClose: () => void;
  onJobUpdated: () => void;
}

export function JobInspector({
  job,
  workspaceId,
  onClose,
  onJobUpdated,
}: JobInspectorProps) {
  const application = job?.application ?? null;
  const evaluation = job?.evaluation;
  const [currentStatus, setCurrentStatus] = useState(
    application?.status ?? 'discovered'
  );
  const [notes, setNotes] = useState(application?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [statusTouched, setStatusTouched] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const handleOpenUrl = (url: string) => {
    try {
      const opened = window.open(url, '_blank');
      if (!opened) {
        showToast('Popup blocked - please allow popups for this site', 'error');
      }
    } catch {
      showToast('Failed to open link', 'error');
    }
  };

  const handleSave = useCallback(async () => {
    if (!application) return;
    setSaving(true);
    setSaveError(null);
    try {
      await jobsApi.patchApplication(workspaceId, application.id, {
        status: currentStatus,
        notes: notes || undefined,
      });
      onJobUpdated();
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Failed to save changes'
      );
    } finally {
      setSaving(false);
    }
  }, [application, workspaceId, currentStatus, notes, onJobUpdated]);

  if (!job) return null;

  const statusOptions = Object.values(STATUS_GROUPS).flat();

  return (
    <>
      {}
      <div
        className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-40 flex items-center justify-center"
        onClick={onClose}
      >
        {}
        <div
          className="absolute inset-0"
          onClick={(e) => e.stopPropagation()}
        />
      </div>

      {}
      <div
        className="fixed inset-y-0 right-0 z-50 w-full max-w-2xl bg-background border-l border-border flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-background/50">
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <div>
              <h2 className="font-semibold text-sm leading-tight">{job.company}</h2>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className={[
                  'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border',
                  job.track === 'us_remote'
                    ? 'bg-blue-500/10 text-blue-400 border-blue-500/30'
                    : 'bg-purple-500/10 text-purple-400 border-purple-500/30',
                ].join(' ')}>
                  {job.track === 'us_remote' ? 'US Remote' : 'EU B2B'}
                </span>
                <span className="text-slate-500">·</span>
                <span>{job.source}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ScorePill
              score={evaluation?.score ?? null}
              verdict={evaluation?.eligibilityVerdict ?? null}
            />
            <button
              onClick={() => {
                if (job.url) window.open(job.url, '_blank');
              }}
              className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              title="Open job posting"
            >
              <ExternalLinkIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-foreground mb-1">{job.title}</h1>
              <span className="text-xs text-muted-foreground">{job.id}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {job.location ?? 'Remote'} · {job.contractTypes.join(', ')}
            </p>
          </div>

          {}
          <div className="rounded-xl border border-border bg-secondary/30 overflow-hidden">
            <div className="px-4 py-3 border-b border-border bg-secondary/50 flex items-center justify-between">
              <h3 className="font-semibold text-sm">Job Description</h3>
              <div className="flex items-center gap-2">
                <button
                  className="text-xs text-primary hover:text-primary/80"
                  onClick={() => {
                    if (job.url) window.open(job.url, '_blank');
                  }}
                >
                  View original posting
                </button>
                {job.applyUrl && (
                  <button
                    className="text-xs text-primary hover:text-primary/80"
                    onClick={() => {
                      handleOpenUrl(job.applyUrl);
                    }}
                  >
                    Apply
                  </button>
                )}
              </div>
            </div>
            <div className="p-4 text-sm text-slate-300 prose prose-sm max-w-none">
              {job.descriptionMd ? (
                <div
                  dangerouslySetInnerHTML={{
                    __html: markdownToHtml(job.descriptionMd),
                  }}
                />
              ) : (
                <p className="text-muted-foreground italic">No description available.</p>
              )}
            </div>
          </div>

          {}
          {evaluation && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-secondary/30 p-4">
                <h3 className="font-semibold text-sm mb-3">Fit Score</h3>
                <div className="flex items-end gap-2 mb-3">
                  <span className="text-4xl font-bold text-foreground">{evaluation.score}</span>
                  <span className="text-xs text-muted-foreground">/ 100</span>
                </div>
                <ScorePill
                  score={evaluation.score}
                  verdict={evaluation.eligibilityVerdict}
                />
                <p className="text-xs text-muted-foreground mt-2">
                  {evaluation.eligibilityVerdict.charAt(0).toUpperCase() +
                    evaluation.eligibilityVerdict.slice(1)}
                  candidate
                </p>
              </div>

              <div className="rounded-xl border border-border bg-secondary/30 p-4">
                <h3 className="font-semibold text-sm mb-3">Rubric Breakdown</h3>
                <div className="space-y-3">
                  {Object.entries(evaluation.rubric).map(([key, value]) => {
                    const label = key
                      .replace(/([A-Z])/g, ' $1')
                      .replace(/^\w/, (c) => c.toUpperCase());
                    const numValue = value as number;
                    return (
                      <div key={key} className="flex justify-between items-center">
                        <span className="text-xs text-muted-foreground">{label}</span>
                        <div className="w-16 bg-slate-800 rounded-full h-2 overflow-hidden">
                          <div
                            className="h-full bg-primary transition-all duration-500"
                            style={{ width: `${numValue}%` }}
                          />
                        </div>
                        <span className="text-xs font-medium w-8 text-right">{numValue}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="col-span-2 rounded-xl border border-border bg-secondary/30 p-4">
                <h3 className="font-semibold text-sm mb-3">Rationale</h3>
                <p className="text-sm text-slate-300 italic">
                  {evaluation.rationale}
                </p>
              </div>

              {evaluation.disqualificationReasons?.length > 0 && evaluation.eligibilityVerdict === 'reject' && (
                <div className="col-span-2 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                  <h3 className="font-semibold text-sm text-red-400 mb-2 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4" />
                    Disqualification Reasons
                  </h3>
                  <ul className="text-xs text-red-300 space-y-1 list-disc list-inside">
                    {evaluation.disqualificationReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {}
          <ArtifactViewer job={job} application={application} workspaceId={workspaceId} />

          {}
          {application && (
            <div className="rounded-xl border border-border bg-secondary/30 p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-sm">Application Status</h3>
                <span className="text-xs text-muted-foreground">
                  Last updated: {new Date(application.lastEventAt).toLocaleDateString()}
                </span>
              </div>
              <div className="space-y-2">
                {statusOptions.map((status) => (
                  <button
                    key={status}
                    onClick={() => {
                      setCurrentStatus(status);
                      setStatusTouched(true);
                    }}
                    className={[
                      'w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm border transition-colors',
                      currentStatus === status
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-secondary text-secondary-foreground border-transparent hover:bg-secondary-hover hover:border-border',
                    ].join(' ')}
                  >
                    <span className={`flex items-center gap-2`}>
                      <span className={`${currentStatus === status ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground transition-colors'}`}>
                        {status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      </span>
                    </span>
                    {currentStatus === status && (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                  </button>
                ))}
              </div>
              <div className="mt-4">
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  Notes
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-slate-900 border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-primary text-sm"
                  placeholder="Add notes about this application…"
                />
              </div>
              {saveError && (
                <div className="mt-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
                  {saveError}
                </div>
              )}
              <div className="mt-4 flex items-center gap-2">
                <button
                  onClick={() => {
                    void handleSave();
                  }}
                  disabled={saving || !statusTouched}
                  className="flex-1 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
                <button
                  onClick={() => {
                    setCurrentStatus(application.status);
                    setNotes(application.notes ?? '');
                    setStatusTouched(false);
                    setSaveError(null);
                  }}
                  className="px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary-hover transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {}
          <div className="rounded-xl border border-border bg-secondary/30 p-4">
            <h3 className="font-semibold text-sm mb-3">Event Timeline</h3>
            {job.application && (
              <div className="space-y-4">
                {}
                <div className="flex items-start gap-3">
                  <div className="w-2 h-2 rounded-full bg-primary mt-1 shrink-0" />
                  <div className="flex-1">
                    <div className="text-sm font-medium">
                      Application created
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(job.application!.lastEventAt).toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            )}
            {!job.application && (
              <p className="text-xs text-muted-foreground italic">
                No events yet — application will appear here once created.
              </p>
            )}
          </div>
        </div>

        {}
        <div className="px-6 py-4 border-t border-border bg-background/50 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-secondary text-secondary-foreground hover:bg-secondary-hover transition-colors"
          >
            Close
          </button>
        </div>
      </div>

      {toast && (
        <div className="fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2 animate-in slide-in-from-top-2">
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-green-400" />
          )}
          <span className="text-sm font-medium">{toast.message}</span>
        </div>
      )}
    </>
  );
}

function ExternalLinkIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function markdownToHtml(md: string): string {
  return md
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^- (.*$)/gim, '<li>$1</li>')
    .replace(/\n/g, '<br>');
}
