import {
  Search,
  Table,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { ScorePill, StatusPill } from './ScorePill';
import type { Job } from '../types';

interface JobTableProps {
  jobs: Job[];
  onJobSelect: (job: Job) => void;
}

const SOURCE_OPTIONS = [
  'greenhouse',
  'lever',
  'ashby',
  'justjoin',
  'nofluffjobs',
  'dice',
  'hn_hiring',
  'remotive',
  'wwr',
  'himalayas',
  'linkedin',
  'indeed',
];

const STATUS_OPTIONS = [
  'discovered',
  'shortlisted',
  'tailored',
  'applying',
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'no_response',
  'withdrawn',
  'needs_review',
];

export function JobTable({ jobs, onJobSelect }: JobTableProps) {
  const [filter, setFilter] = useState<{
    status: string;
    source: string;
    search: string;
    minScore: string;
  }>({ status: '', source: '', search: '', minScore: '' });

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      const statusMatch =
        !filter.status ||
        job.application?.status === filter.status ||
        (!filter.status && !job.application);
      const sourceMatch = !filter.source || job.source === filter.source;
      const searchMatch =
        !filter.search ||
        job.company.toLowerCase().includes(filter.search.toLowerCase()) ||
        job.title.toLowerCase().includes(filter.search.toLowerCase());
      const scoreMatch =
        !filter.minScore ||
        (job.evaluation?.score ?? 0) >= Number(filter.minScore);
      return statusMatch && sourceMatch && searchMatch && scoreMatch;
    });
  }, [jobs, filter]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Pipeline — Table
          </span>
          <span className="text-xs text-muted-foreground">
            {filteredJobs.length} of {jobs.length} job{jobs.length !== 1 ? 's' : ''}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search company or title…"
              value={filter.search}
              onChange={(e) => setFilter({ ...filter, search: e.target.value })}
              className="pl-9 pr-3 py-1.5 text-sm bg-secondary border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-primary text-sm"
            />
          </div>
          <select
            value={filter.status}
            onChange={(e) => setFilter({ ...filter, status: e.target.value })}
            className="text-sm bg-secondary border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
              </option>
            ))}
          </select>
          <select
            value={filter.source}
            onChange={(e) => setFilter({ ...filter, source: e.target.value })}
            className="text-sm bg-secondary border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">All sources</option>
            {SOURCE_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <input
            type="number"
            placeholder="Min score"
            value={filter.minScore}
            onChange={(e) => setFilter({ ...filter, minScore: e.target.value })}
            className="text-sm w-20 bg-secondary border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      <div className="rounded-xl border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider w-32">
                Company
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Title
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider w-24">
                Track
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider w-20">
                Source
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider w-16">
                Score
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider w-40">
                Status
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Location
              </th>
              <th className="px-4 py-3 text-right w-12">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {filteredJobs.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="px-6 py-8 text-center text-sm text-muted-foreground"
                >
                  No matching jobs
                </td>
              </tr>
            ) : (
              filteredJobs.map((job) => (
                <tr
                  key={job.id}
                  onClick={() => onJobSelect(job)}
                  className="cursor-pointer hover:bg-secondary/50 transition-colors group"
                >
                  <td className="px-4 py-3">
                    <div className="font-medium">{job.company}</div>
                    <div className="text-xs text-muted-foreground">{job.source}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{job.title}</div>
                    {job.applyUrl && (
                      <a
                        href={job.applyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-primary underline underline-offset-2 mt-1 inline-block"
                      >
                        Apply <ExternalLink className="w-3 h-3 inline -mt-0.5" />
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={[
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border',
                      job.track === 'us_remote'
                        ? 'bg-blue-500/10 text-blue-400 border-blue-500/30'
                        : 'bg-purple-500/10 text-purple-400 border-purple-500/30',
                    ].join(' ')}>
                      {job.track === 'us_remote' ? 'US Remote' : 'EU B2B'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-xs text-muted-foreground">{job.source}</span>
                  </td>
                  <td className="px-4 py-3">
                    <ScorePill
                      score={job.evaluation?.score ?? null}
                      verdict={job.evaluation?.eligibilityVerdict ?? null}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill
                      status={job.application?.status ?? 'discovered'}
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className="text-xs text-muted-foreground truncate max-w-[120px]">
                      {job.location ?? '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
