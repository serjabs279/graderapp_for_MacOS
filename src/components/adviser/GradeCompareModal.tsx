import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, X } from 'lucide-react';
import { ImportedSubjectGrades } from '../../types';
import { compareGradeSets } from '../../utils/adviser/subjectQuarterNaming';
import { TypeToConfirmField } from '../DangerConfirmModal';

interface Props {
  existing: ImportedSubjectGrades;
  incoming: ImportedSubjectGrades;
  sourceLabel?: string;
  studentNames?: Record<string, string>;
  onReplace: () => void;
  onKeep: () => void;
}

const DEFAULT_PHRASE = 'INITIATE';

const formatDate = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleString();
};

export default function GradeCompareModal({
  existing,
  incoming,
  sourceLabel,
  studentNames,
  onReplace,
  onKeep,
}: Props) {
  const titleId = useId();
  const [typed, setTyped] = useState('');
  const confirmed = typed.trim() === DEFAULT_PHRASE;
  const comparison = useMemo(
    () => compareGradeSets(existing.grades, incoming.grades),
    [existing.grades, incoming.grades]
  );

  const totalRows =
    comparison.changed.length + comparison.onlyInExisting.length + comparison.onlyInIncoming.length;
  const nameOf = (lrn: string) => studentNames?.[lrn] || lrn;

  return (
    <div className="ui-dialog-overlay">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="ui-dialog max-w-2xl"
      >
        <div className="ui-dialog-header">
          <AlertTriangle className="size-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="flex-1">
            <h3 id={titleId} className="ui-section-title text-balance">
              This upload is already in the system
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 text-pretty">
              {incoming.quarterKey} already has grades for this subject. Compare both files before replacing.
            </p>
          </div>
          <button type="button" onClick={onKeep} aria-label="Close comparison" className="ui-icon-button">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="ui-dialog-body space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-950/40">
              <p className="ui-label">Already in the system</p>
              <p className="mt-1 break-words font-semibold text-slate-800 dark:text-slate-100">{existing.subjectName}</p>
              <p className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-slate-400">{existing.subjectUID}</p>
              <dl className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                <div className="flex justify-between gap-3">
                  <dt>Learners</dt>
                  <dd className="font-mono tabular-nums">{Object.keys(existing.grades).length}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Uploaded</dt>
                  <dd className="text-right">{formatDate(existing.importedAt)}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
              <p className="ui-label">This upload</p>
              <p className="mt-1 break-words font-semibold text-slate-800 dark:text-slate-100">{incoming.subjectName}</p>
              <p className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-slate-400">{incoming.subjectUID}</p>
              <dl className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                <div className="flex justify-between gap-3">
                  <dt>Learners</dt>
                  <dd className="font-mono tabular-nums">{Object.keys(incoming.grades).length}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>File</dt>
                  <dd className="max-w-40 truncate text-right" title={sourceLabel}>{sourceLabel || 'Selected file'}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Identical', value: comparison.unchanged },
              { label: 'Changed', value: comparison.changed.length },
              { label: 'Only in system', value: comparison.onlyInExisting.length },
              { label: 'Only in upload', value: comparison.onlyInIncoming.length },
            ].map(stat => (
              <div key={stat.label} className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700">
                <div className="font-mono text-lg font-semibold tabular-nums text-slate-800 dark:text-slate-100">{stat.value}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</div>
              </div>
            ))}
          </div>

          {comparison.identical ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="text-pretty">
                Every grade matches. Replacing only refreshes the upload date — keeping the existing upload avoids a duplicate.
              </span>
            </div>
          ) : totalRows > 0 ? (
            <div className="overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700">
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Learner</th>
                      <th scope="col" className="px-3 py-2 text-center font-medium">In system</th>
                      <th scope="col" className="px-3 py-2 text-center font-medium">In upload</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {comparison.changed.map(row => (
                      <tr key={`changed-${row.lrn}`}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-800 dark:text-slate-100">{nameOf(row.lrn)}</div>
                          <div className="font-mono text-xs text-slate-500">{row.lrn}</div>
                        </td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums text-slate-500">{row.before}</td>
                        <td className="px-3 py-2 text-center">
                          <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                            <ArrowRight className="size-3.5" aria-hidden="true" />
                            {row.after}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {comparison.onlyInExisting.map(row => (
                      <tr key={`old-${row.lrn}`}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-800 dark:text-slate-100">{nameOf(row.lrn)}</div>
                          <div className="font-mono text-xs text-slate-500">{row.lrn}</div>
                        </td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums text-slate-500">{row.before}</td>
                        <td className="px-3 py-2 text-center text-xs text-red-600 dark:text-red-400">Removed</td>
                      </tr>
                    ))}
                    {comparison.onlyInIncoming.map(row => (
                      <tr key={`new-${row.lrn}`}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-800 dark:text-slate-100">{nameOf(row.lrn)}</div>
                          <div className="font-mono text-xs text-slate-500">{row.lrn}</div>
                        </td>
                        <td className="px-3 py-2 text-center text-xs text-slate-400">—</td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums text-amber-700 dark:text-amber-400">{row.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-300">
            Replacing overwrites <strong>{incoming.quarterKey}</strong> only. Other quarters of this subject are not changed.
          </div>

          <TypeToConfirmField value={typed} onChange={setTyped} requireText={DEFAULT_PHRASE} />
        </div>

        <div className="ui-dialog-footer">
          <button type="button" onClick={onKeep} className="ui-button">
            Keep existing
          </button>
          <button
            type="button"
            onClick={onReplace}
            disabled={!confirmed}
            className="ui-button-danger"
          >
            Replace upload
          </button>
        </div>
      </div>
    </div>
  );
}
