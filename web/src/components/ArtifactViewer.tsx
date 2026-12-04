import {
  FileText,
  AlertCircle,
  CheckCircle,
  ExternalLink,
  Download,
} from 'lucide-react';
import type { Job } from '../types';

interface ArtifactViewerProps {
  job: Job;
  application: Job['application'];
  workspaceId: string;
}

const ALLOWED_ARTIFACTS: Array<{ key: string; filename: string; label: string; icon: React.ReactNode }> = [
  {
    key: 'resume',
    filename: 'resume.pdf',
    label: 'Resume PDF',
    icon: <FileText className="w-4 h-4" />,
  },
  {
    key: 'coverLetter',
    filename: 'cover-letter.md',
    label: 'Cover Letter',
    icon: <FileText className="w-4 h-4" />,
  },
  {
    key: 'factCheck',
    filename: 'fact-check.json',
    label: 'Fact Check',
    icon: <CheckCircle className="w-4 h-4" />,
  },
  {
    key: 'receipt',
    filename: 'receipt.png',
    label: 'Receipt',
    icon: <Download className="w-4 h-4" />,
  },
];

export function ArtifactViewer({
  job,
  application,
  workspaceId,
}: ArtifactViewerProps) {
  const hasApplication = !!application;
  const resumePdfPath = application?.resumePdfPath ?? null;
  const coverLetterPath = application?.coverLetterPath ?? null;
  const factCheck = application?.factCheck ?? {};

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-sm">Artifacts</h3>
        <p className="text-xs text-muted-foreground">
          {hasApplication
            ? `${application.resumePdfPath ? 'Resume' : 'No resume'} · ${
                application.coverLetterPath ? 'Cover letter' : 'No cover letter'
              }`
            : 'No application yet — artifacts appear after tailoring'}
        </p>
      </div>

      <div className="grid gap-3">
        {ALLOWED_ARTIFACTS.map((artifact) => {
          const isPdf = artifact.filename.endsWith('.pdf');
          const isImage = artifact.filename.endsWith('.png') || artifact.filename.endsWith('.jpg');
          const artifactUrl = `/api/workspaces/${workspaceId}/artifacts/${encodeURIComponent(job.id)}/${encodeURIComponent(artifact.filename)}`;

          // Determine availability based on artifact type
          let available = false;
          if (artifact.key === 'resume') available = !!resumePdfPath;
          else if (artifact.key === 'coverLetter') available = !!coverLetterPath;
          else if (artifact.key === 'factCheck') available = Object.keys(factCheck).length > 0;
          else if (artifact.key === 'receipt') available = !!application?.receiptScreenshotPath;

          return (
            <div
              key={artifact.key}
              className="flex items-center gap-3 px-4 py-3 rounded-lg border border-border/50 bg-secondary/30"
            >
              <div className="w-8 h-8 rounded bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                {artifact.icon}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="font-medium text-sm">{artifact.label}</span>
                  {!available && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/50 text-slate-500">
                      Not available
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {isPdf ? 'PDF document' : isImage ? 'Screenshot' : 'Markdown'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {available ? (
                  <>
                    <a
                      href={artifactUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-8 h-8 rounded bg-primary/10 flex items-center justify-center text-primary hover:bg-primary/20 transition-colors"
                      title={`Open ${artifact.label}`}
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                    {isPdf && (
                      <button
                        className="w-8 h-8 rounded bg-slate-700 flex items-center justify-center text-slate-300 hover:bg-slate-600 hover:text-white transition-colors"
                        title="Download"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                ) : (
                  <span className="w-8 h-8 rounded bg-slate-800/50 flex items-center justify-center text-slate-600">
                    <AlertCircle className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Inline PDF preview for resume */}
      {resumePdfPath && (
        <div className="rounded-xl border border-border bg-slate-900/50 overflow-hidden">
          <div className="px-4 py-2 border-b border-border bg-slate-900/30 flex items-center justify-between">
            <span className="text-xs font-medium">Resume Preview</span>
            <a
              href={`/api/workspaces/${workspaceId}/artifacts/${encodeURIComponent(job.id)}/resume.pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-primary underline underline-offset-2 hover:text-primary"
            >
              Open in new tab
            </a>
          </div>
          <iframe
            src={`/api/workspaces/${workspaceId}/artifacts/${encodeURIComponent(job.id)}/resume.pdf`}
            className="w-full h-[500px] block"
            title="Resume PDF preview"
          />
        </div>
      )}

      {/* Fact check summary */}
      {Object.keys(factCheck).length > 0 && (
        <div className="rounded-xl border border-border bg-slate-900/50 overflow-hidden">
          <div className="px-4 py-3">
            <div className="flex items-center gap-2 mb-3">
              <CheckCircle className="w-4 h-4 text-green-400" />
              <h4 className="font-semibold text-sm">Fact-Check Summary</h4>
            </div>
            <div className="text-xs text-muted-foreground space-y-2">
              {Object.entries(factCheck as Record<string, unknown>).map(([key, value]) => (
                <div key={key} className="flex justify-between">
                  <span className="text-slate-400">{key}</span>
                  <span className="text-slate-200">{String(value)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Cover letter preview */}
      {coverLetterPath && (
        <div className="rounded-xl border border-border bg-slate-900/50 overflow-hidden">
          <div className="px-4 py-3 border-b border-border bg-slate-900/30">
            <h4 className="font-semibold text-sm">Cover Letter</h4>
          </div>
          <div className="p-4 text-xs text-slate-300 italic max-h-[200px] overflow-y-auto">
            Cover letter available at: {coverLetterPath}
          </div>
        </div>
      )}
    </div>
  );
}

export type { Job };
