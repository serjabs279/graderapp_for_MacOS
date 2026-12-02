import React, { useId, useMemo, useState } from 'react';
import { Project } from '../types';
import { globalToast } from '../context/ToastContext';
import { exportFile } from '../utils/fileExportAdapter';
import {
  RosterExportFormat,
  RosterLrnIssueKind,
  buildRosterDocx,
  buildRosterFilename,
  buildRosterJson,
  buildRosterSnapshot,
  buildRosterText,
  inspectRosterLrns,
} from '../utils/rosterExport';
import { AlertCircle, AlignLeft, CheckCircle2, Download, FileCode, FileText, X } from 'lucide-react';

interface Props {
  project: Project;
  onClose: () => void;
}

const FORMATS: {
  id: RosterExportFormat;
  title: string;
  extension: string;
  description: string;
  icon: typeof FileCode;
}[] = [
  {
    id: 'txt',
    title: 'Plain text',
    extension: '.txt',
    description:
      'Three tab-separated columns — LRN, Complete Name, Sex — one line per active learner. Ready to import or paste.',
    icon: AlignLeft,
  },
  {
    id: 'json',
    title: 'TSEK roster',
    extension: '.json',
    description:
      'The file TSEK opens to load this section. Learners are matched by LRN, and statuses let TSEK skip transferred or dropped learners.',
    icon: FileCode,
  },
  {
    id: 'docx',
    title: 'Word document',
    extension: '.docx',
    description: 'An editable table for printing, signatures, or pasting into other school documents.',
    icon: FileText,
  },
];

const ISSUE_LABEL: Record<RosterLrnIssueKind, string> = {
  missing: 'no LRN',
  format: 'not 12 digits',
  duplicate: 'duplicate LRN',
};

const MIME_BY_FORMAT: Record<RosterExportFormat, string> = {
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain;charset=utf-8',
};

export default function RosterExportModal({ project, onClose }: Props) {
  const titleId = useId();
  const toggleId = useId();
  const [format, setFormat] = useState<RosterExportFormat>('txt');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const snapshot = useMemo(
    () => buildRosterSnapshot(project, { includeInactive }),
    [project, includeInactive]
  );
  // The three-column text file has no status field, so it always carries the
  // active roster only regardless of the toggle.
  const exportedLearners = useMemo(
    () =>
      format === 'txt'
        ? snapshot.learners.filter(learner => learner.status === 'Active')
        : snapshot.learners,
    [snapshot, format]
  );
  const excludedInactiveCount = project.students.length - exportedLearners.length;
  const lrnReport = useMemo(() => inspectRosterLrns(exportedLearners), [exportedLearners]);
  const isEmpty = exportedLearners.length === 0;
  const jsonBlocked = !lrnReport.isClean;
  const selected = FORMATS.find(option => option.id === format) ?? FORMATS[0];
  const canExport = !isEmpty && !isSaving && !(format === 'json' && jsonBlocked);

  const handleExport = async () => {
    if (!canExport) return;
    setIsSaving(true);
    setError(null);
    try {
      const filename = buildRosterFilename(snapshot, format);
      const content =
        format === 'json'
          ? buildRosterJson(snapshot)
          : format === 'docx'
            ? buildRosterDocx(snapshot)
            : buildRosterText(snapshot);

      const saved = await exportFile({
        filename,
        content,
        mimeType: MIME_BY_FORMAT[format],
        title: 'Export class roster',
      });
      if (!saved) {
        setIsSaving(false);
        return;
      }

      const label = FORMATS.find(option => option.id === format)?.title ?? 'Roster';
      globalToast.success(
        `${exportedLearners.length} learner(s) exported as ${label}.` +
          (format === 'json' ? ' All LRNs were verified before export.' : ''),
        'Roster Exported'
      );
      onClose();
    } catch (err: any) {
      const message = err?.message || 'Could not build the roster file.';
      setError(message);
      globalToast.error(message, 'Roster Export Failed');
      setIsSaving(false);
    }
  };

  return (
    <div className="ui-dialog-overlay z-[100]">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="ui-dialog max-w-2xl"
      >
        <header className="ui-dialog-header items-start">
          <div className="flex min-w-0 items-start gap-3">
            <Download aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <div className="min-w-0">
              <h3 id={titleId} className="ui-section-title text-balance">Export class roster</h3>
              <p className="ui-description mt-1 break-words">
                {project.subject} · {project.gradeLevel} - {project.section} · S.Y. {project.schoolYear}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="ui-icon-button" aria-label="Close roster export">
            <X aria-hidden="true" className="size-5" />
          </button>
        </header>

        <div className="ui-dialog-body space-y-5 break-words">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="text-pretty">{error}</span>
            </div>
          )}

          <section className="ui-panel space-y-1 p-4">
            <p className="text-balance text-sm font-semibold text-slate-800 dark:text-slate-200">
              {exportedLearners.length} learner(s) in this export
            </p>
            <p className="text-pretty text-xs text-slate-600 tabular-nums dark:text-slate-400">
              {project.schoolName || 'School'} · {project.teacherName || 'Teacher not recorded'}
              {excludedInactiveCount > 0
                ? ` · ${excludedInactiveCount} transferred/dropped learner(s) excluded`
                : ''}
            </p>
          </section>

          <div className="flex items-start gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <input
              id={toggleId}
              type="checkbox"
              checked={includeInactive}
              onChange={event => setIncludeInactive(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-emerald-700"
            />
            <div className="min-w-0">
              <label htmlFor={toggleId} className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Include transferred and dropped learners
              </label>
              <p className="ui-description">
                Applies to the TSEK and Word files. The plain text file always lists active learners
                only.
              </p>
            </div>
          </div>

          <div role="group" aria-label="Roster file format" className="space-y-2">
            {FORMATS.map(option => {
              const Icon = option.icon;
              const active = format === option.id;
              const blocked = option.id === 'json' && jsonBlocked;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFormat(option.id)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? 'border-emerald-500 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/20'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/40'
                  }`}
                >
                  <Icon
                    aria-hidden="true"
                    className={`mt-0.5 size-4 shrink-0 ${
                      active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'
                    }`}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        {option.title}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
                        {option.extension}
                      </span>
                      {blocked && (
                        <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                          Fix LRNs first
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-pretty text-xs text-slate-600 dark:text-slate-400">
                      {option.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {isEmpty ? (
            <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900/40">
              <p className="text-balance text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nothing to export yet
              </p>
              <p className="text-pretty text-sm text-slate-600 dark:text-slate-400">
                {includeInactive
                  ? 'This class has no learners at all. Register learners or use batch import first.'
                  : 'This class has no active learners. Register learners, or turn on the toggle above to include transferred and dropped learners.'}
              </p>
            </div>
          ) : lrnReport.isClean ? (
            <div className="flex items-start gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold">All {lrnReport.validCount} LRNs are complete and unique</p>
                <p className="text-pretty">
                  TSEK will match every learner in this file to the same learner in this gradebook.
                </p>
              </div>
            </div>
          ) : (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30"
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-300">
                <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
                {lrnReport.issues.length} LRN problem(s) found
              </p>
              <ul className="space-y-1.5 text-pretty text-sm text-amber-900 dark:text-amber-300">
                {lrnReport.issues.slice(0, 6).map(issue => (
                  <li key={`${issue.kind}-${issue.lrn}-${issue.studentName}`} className="flex items-start gap-2">
                    <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-600" />
                    <span>
                      {issue.studentName}
                      {issue.lrn ? ` (${issue.lrn})` : ''} — {ISSUE_LABEL[issue.kind]}
                    </span>
                  </li>
                ))}
                {lrnReport.issues.length > 6 && (
                  <li className="tabular-nums">…and {lrnReport.issues.length - 6} more.</li>
                )}
              </ul>
              <p className="text-pretty text-sm text-amber-900 dark:text-amber-300">
                TSEK matches on LRN only, so the TSEK roster export is disabled until these are fixed in
                the Roster tab. Word and text exports are still available.
              </p>
            </div>
          )}
        </div>

        <footer className="ui-dialog-footer">
          <button type="button" onClick={onClose} className="ui-button">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={!canExport}
            className="ui-button-primary"
            title={format === 'json' && jsonBlocked ? 'Fix the LRN problems before exporting for TSEK.' : undefined}
          >
            <Download aria-hidden="true" className="size-4" />
            {isSaving ? 'Saving…' : `Export ${selected.title}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
