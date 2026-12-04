import {
  Plus,
  Briefcase,
  FileText,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import { useState } from 'react';
import { ScorePill, StatusPill } from './ScorePill';
import type { Job } from '../types';

type KanbanColumn =
  | 'discovered'
  | 'shortlisted'
  | 'tailored'
  | 'applying'
  | 'applied'
  | 'interviewing'
  | 'offer'
  | 'rejected';

interface KanbanColumnDef {
  id: KanbanColumn;
  label: string;
  color: string;
  icon: React.ReactNode;
}

const KANBAN_COLUMNS: KanbanColumnDef[] = [
  {
    id: 'discovered',
    label: 'Discovered',
    color: 'bg-slate-700/50 border-slate-700',
    icon: <FileText className="w-5 h-5" />,
  },
  {
    id: 'shortlisted',
    label: 'Shortlisted',
    color: 'bg-purple-500/10 border-purple-500/30 text-purple-400',
    icon: <Briefcase className="w-5 h-5" />,
  },
  {
    id: 'tailored',
    label: 'Tailored',
    color: 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400',
    icon: <FileText className="w-5 h-5" />,
  },
  {
    id: 'applying',
    label: 'Applying',
    color: 'bg-amber-500/10 border-amber-500/30 text-amber-400',
    icon: <Clock className="w-5 h-5" />,
  },
  {
    id: 'applied',
    label: 'Applied',
    color: 'bg-green-500/10 border-green-500/30 text-green-400',
    icon: <CheckCircle className="w-5 h-5" />,
  },
  {
    id: 'interviewing',
    label: 'Interviewing',
    color: 'bg-blue-500/10 border-blue-500/30 text-blue-400',
    icon: <Clock className="w-5 h-5" />,
  },
  {
    id: 'offer',
    label: 'Offer',
    color: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400',
    icon: <CheckCircle className="w-5 h-5" />,
  },
  {
    id: 'rejected',
    label: 'Rejected / No Response',
    color: 'bg-red-500/10 border-red-500/30 text-red-400',
    icon: <XCircle className="w-5 h-5" />,
  },
];

function statusToColumn(status: string | null): KanbanColumn {
  switch (status) {
    case 'discovered':
      return 'discovered';
    case 'shortlisted':
      return 'shortlisted';
    case 'tailored':
      return 'tailored';
    case 'applying':
      return 'applying';
    case 'applied':
      return 'applied';
    case 'interviewing':
      return 'interviewing';
    case 'offer':
      return 'offer';
    case 'rejected':
    case 'no_response':
    case 'withdrawn':
    case 'rejected_by_filter':
    case 'skipped':
      return 'rejected';
    case 'needs_review':
    default:
      return 'discovered';
  }
}

export interface KanbanBoardProps {
  jobs: Job[];
  onJobSelect: (job: Job) => void;
}

export function KanbanBoard({ jobs, onJobSelect }: KanbanBoardProps) {
  const [expandedColumn, setExpandedColumn] = useState<string | null>(null);

  // Group jobs by column
  const columns = new Map<KanbanColumn, Job[]>();
  for (const col of KANBAN_COLUMNS) {
    columns.set(col.id, []);
  }

  for (const job of jobs) {
    const col = statusToColumn(job.application?.status ?? null);
    columns.get(col)!.push(job);
  }

  // Sort each column by discoveredAt descending
  for (const [colId, jobsList] of columns) {
    jobsList.sort((a, b) => b.discoveredAt - a.discoveredAt);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
          Pipeline — Kanban Board
        </span>
        <span className="text-xs text-muted-foreground">
          {jobs.length} job{jobs.length !== 1 ? 's' : ''}
        </span>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-4">
        {KANBAN_COLUMNS.map((col) => {
          const colJobs = columns.get(col.id) ?? [];
          const isExpanded = expandedColumn === col.id;
          return (
            <div
              key={col.id}
              className={[
                'flex-shrink-0 w-[320px] min-w-[320px] rounded-xl border p-4 flex flex-col gap-3',
                col.color,
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2">
                  {col.icon}
                  <h3 className="font-semibold text-sm">{col.label}</h3>
                </div>
                <span className="text-xs font-medium text-muted-foreground">
                  {colJobs.length}
                </span>
              </div>

              <div className="flex-1 min-h-[200px] flex flex-col gap-2 overflow-y-auto max-h-[65vh]">
                {colJobs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-4 text-xs text-muted-foreground">
                    <span>No jobs</span>
                  </div>
                ) : (
                  colJobs.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      isExpanded={isExpanded}
                      onSelect={onJobSelect}
                      onToggleExpand={() =>
                        setExpandedColumn(isExpanded ? null : col.id)
                      }
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface JobCardProps {
  job: Job;
  isExpanded: boolean;
  onSelect: (job: Job) => void;
  onToggleExpand: () => void;
}

function JobCard({ job, isExpanded, onSelect, onToggleExpand }: JobCardProps) {
  const app = job.application;
  const evalData = job.evaluation;

  return (
    <button
      onClick={() => onSelect(job)}
      className="flex flex-col gap-2 p-3 rounded-lg border border-transparent hover:border-border hover:bg-secondary transition-colors cursor-pointer group"
    >
      <div className="flex justify-between items-start gap-2">
        <span className="text-xs font-medium">{job.company}</span>
        <ScorePill score={evalData?.score ?? null} verdict={evalData?.eligibilityVerdict ?? null} />
      </div>
      <h4 className="font-semibold text-sm truncate leading-tight group-hover:text-primary transition-colors">
        {job.title}
      </h4>
      <div className="flex items-center gap-1.5 mt-1">
        <StatusPill status={app?.status ?? 'discovered'} />
        {job.source && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
            {job.source}
          </span>
        )}
      </div>
      {job.location && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="w-3 h-3" />
          <span className="truncate">{job.location}</span>
        </div>
      )}
      {evalData?.rationale && isExpanded && (
        <div className="mt-2 pt-2 border-t border-border/50 text-xs text-muted-foreground italic max-h-[4rem] overflow-hidden">
          {evalData.rationale}
        </div>
      )}
    </button>
  );
}
