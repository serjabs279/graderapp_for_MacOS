import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { AdviserClass, OverrideLogEntry } from '../../types';
import { getQuarterKeys } from '../../utils/adviserUtils';
import {
  buildDirectEntryRecords,
  finalizeQuarterOnClass,
  getBlockingQuarter,
  getDefaultTimeframes,
  getDirectEntryNamesInQuarter,
  getQuarterSubjectNames,
  hasGradesInBothSemesters,
  validateNewDirectEntry,
} from '../../utils/adviser/quarterFinalization';
import { globalToast } from '../../context/ToastContext';
import { AlertCircle, CheckCircle2, LockKeyhole, Plus, RotateCcw, X } from 'lucide-react';

interface Props {
  isOpen: boolean;
  adviserClass: AdviserClass;
  quarterKey: string;
  onClose: () => void;
}

type Timeframe = 'Whole Year' | 'One Semester';

/**
 * "Finalize quarter" popup: one timeframe per subject, plus an explicit
 * gateway for direct-entry subjects ("no subjects" or add one or more).
 * Confirming locks the quarter and opens the next one.
 */
export default function FinalizeQuarterModal({ isOpen, adviserClass, quarterKey, onClose }: Props) {
  const { finalizeQuarter, reopenQuarter, updateAdviserClass, addOverrideLogEntry } = useApp();
  const quarterKeys = useMemo(() => getQuarterKeys(adviserClass.workspace), [adviserClass.workspace]);

  const [timeframes, setTimeframes] = useState<Record<string, Timeframe>>({});
  const [directChoice, setDirectChoice] = useState<'none' | 'add' | null>(null);
  const [addName, setAddName] = useState('');
  const [addTeacher, setAddTeacher] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const finalizedAt = adviserClass.finalizedQuarters?.[quarterKey];

  useEffect(() => {
    if (!isOpen) return;
    setTimeframes(getDefaultTimeframes(adviserClass, quarterKey));
    const existingDirect = getDirectEntryNamesInQuarter(adviserClass, quarterKey);
    setDirectChoice(existingDirect.length > 0 ? 'add' : null);
    setAddName('');
    setAddTeacher('');
    setAddError(null);
    // Re-seed only when the dialog opens or switches quarter; class prop updates
    // from adding a direct subject are merged manually below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, quarterKey]);

  if (!isOpen) return null;

  const subjectNames = getQuarterSubjectNames(adviserClass, quarterKey);
  const directNameList = getDirectEntryNamesInQuarter(adviserClass, quarterKey);
  const directNames = new Set(directNameList);
  const directCount = directNames.size;
  const index = quarterKeys.indexOf(quarterKey);
  const semesterQuarters = index < 2 ? quarterKeys.slice(0, 2) : quarterKeys.slice(2, 4);
  const semesterLabel = semesterQuarters.join(' & ');
  const needsDirectChoice = adviserClass.workspace === 'SHS' && !finalizedAt;
  const directGateSatisfied =
    directChoice === 'none' || (directChoice === 'add' && directCount > 0);
  // Quarters must be finalized in order: an earlier quarter with real grades
  // must be finalized before this one, or later edits would be locked out.
  const blockingQuarter = adviserClass.workspace === 'SHS'
    ? getBlockingQuarter(adviserClass, quarterKey)
    : null;

  const handleAddDirectEntry = () => {
    setDirectChoice('add');
    const error = validateNewDirectEntry(adviserClass, addName, quarterKey);
    if (error) {
      setAddError(error);
      return;
    }

    const trimmedName = addName.trim();
    const records = buildDirectEntryRecords(adviserClass, trimmedName, addTeacher, quarterKey);
    const logEntry: OverrideLogEntry = {
      id: `log-${Date.now()}`,
      timestamp: new Date().toISOString(),
      adviserName: adviserClass.adviserName,
      studentLRN: 'ALL',
      studentName: 'ALL',
      subjectUID: records[0]?.subjectUID,
      subjectName: trimmedName,
      quarterKey,
      action: 'Direct Grade Entry Created',
      newValue: `Teacher: ${addTeacher.trim() || 'Part-time'}`,
      reason: `Created direct-entry subject while finalizing ${quarterKey}`,
    };

    updateAdviserClass(adviserClass.id, cls => ({
      ...cls,
      subjectOrder: cls.subjectOrder.includes(trimmedName)
        ? cls.subjectOrder
        : [...cls.subjectOrder, trimmedName],
      importedGrades: [...cls.importedGrades, ...records],
      overrideLog: [logEntry, ...(cls.overrideLog || [])],
    }));

    setTimeframes(prev => ({ ...prev, [trimmedName]: 'One Semester' }));
    setAddName('');
    setAddTeacher('');
    setAddError(null);
    const scope = records.length > 2
      ? 'the whole year'
      : records.map(r => r.quarterKey).join(' & ');
    globalToast.success(`"${trimmedName}" was added for ${scope}.`, 'Direct Subject Added');
  };

  const handleFinalize = () => {
    if (subjectNames.length === 0) return;
    if (needsDirectChoice && !directGateSatisfied) return;
    if (blockingQuarter) {
      globalToast.error(
        `${blockingQuarter} still has grades and must be finalized before ${quarterKey}. Finalize it in the Import Grades log first.`,
        'Finalize the Earlier Quarter First'
      );
      return;
    }
    const result = finalizeQuarterOnClass(adviserClass, quarterKey, timeframes);
    finalizeQuarter(adviserClass.id, quarterKey, timeframes);
    const notes = [
      result.renamedRecords > 0 ? `${result.renamedRecords} record${result.renamedRecords === 1 ? '' : 's'} renamed` : '',
      result.removedEmptyRecords > 0
        ? `${result.removedEmptyRecords} empty extra record${result.removedEmptyRecords === 1 ? '' : 's'} removed`
        : '',
    ].filter(Boolean);
    globalToast.success(
      `${quarterKey} is finalized and locked.${notes.length ? ` ${notes.join(', ')}.` : ''}`,
      'Quarter Finalized'
    );
    onClose();
  };

  const handleReopen = () => {
    reopenQuarter(adviserClass.id, quarterKey);
    globalToast.info(`${quarterKey} is unlocked for edits.`, 'Quarter Reopened');
    onClose();
  };

  // Reopening while the dialog is open (e.g. from the log) is also supported.
  const isFinalized = Boolean(finalizedAt);

  return (
    <div className="ui-dialog-overlay">
      <div role="dialog" aria-modal="true" aria-label={`Finalize ${quarterKey}`} className="ui-dialog max-w-2xl">
        <div className="ui-dialog-header">
          <div className="flex items-center gap-2">
            <LockKeyhole className="size-5 text-amber-600" aria-hidden="true" />
            <h3 className="ui-section-title">Finalize {quarterKey}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close finalize dialog" className="ui-icon-button">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="ui-dialog-body max-h-[65vh] space-y-5 overflow-y-auto">
          {isFinalized ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
              <p className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="size-4" aria-hidden="true" /> This quarter is already finalized.
              </p>
              <p className="mt-1 text-pretty">
                Finalized on {new Date(finalizedAt as string).toLocaleDateString()}. Reopen it if you need to
                change a timeframe or add grades.
              </p>
            </div>
          ) : (
            <p className="text-pretty text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Tell us how far each subject runs. Semestral subjects stay inside {semesterLabel}; whole-year
              subjects keep one name across all four quarters. Finalizing locks this quarter and lets you move
              ahead.
            </p>
          )}

          {!isFinalized && blockingQuarter && (
            <div
              role="alert"
              className="ui-notice border-red-200 bg-red-50 font-normal text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">Finalize {blockingQuarter} first</p>
                <p className="mt-1 text-pretty">
                  {blockingQuarter} still holds grades but has not been finalized. Quarters are finalized in
                  order, so finalize {blockingQuarter} in the Import Grades log first, then come back to{' '}
                  {quarterKey}.
                </p>
              </div>
            </div>
          )}

          {isFinalized && (
            <button type="button" onClick={handleReopen} className="adviser-button">
              <RotateCcw className="size-4" aria-hidden="true" /> Reopen quarter for edits
            </button>
          )}

          {subjectNames.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              This quarter has no subjects yet. Import at least one subject file or add a direct-entry subject
              below.
            </div>
          ) : (
            <div className="space-y-2">
              {subjectNames.map(name => {
                const value = timeframes[name] ?? 'One Semester';
                const bothSemesters =
                  adviserClass.workspace === 'SHS' && hasGradesInBothSemesters(adviserClass, name);
                return (
                  <div
                    key={name}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100" title={name}>
                        {name}
                      </p>
                      {directNames.has(name) && (
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                          Direct grade entry • {adviserClass.importedGrades.find(g => g.quarterKey === quarterKey && g.subjectName === name)?.directEntryTeacher || 'Part-time teacher'}
                        </p>
                      )}
                      {bothSemesters && value === 'One Semester' && (
                        <p className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
                          <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                          This subject already has grades in both semesters. Choose Whole Year to keep one column.
                        </p>
                      )}
                    </div>
                    <label className="flex shrink-0 items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                      <span className="sr-only">Timeframe for {name}</span>
                      <select
                        value={value}
                        disabled={isFinalized}
                        onChange={e => setTimeframes(prev => ({ ...prev, [name]: e.target.value as Timeframe }))}
                        className="adviser-field min-w-56"
                      >
                        <option value="One Semester">This semester only ({semesterLabel})</option>
                        <option value="Whole Year">Whole year (all four quarters)</option>
                      </select>
                    </label>
                  </div>
                );
              })}
            </div>
          )}

          {adviserClass.workspace === 'SHS' && !isFinalized && (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/40 dark:bg-amber-950/20">
              <div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Direct grade entry subjects
                </p>
                <p className="mt-0.5 text-pretty text-xs text-slate-600 dark:text-slate-400">
                  Part-time teachers can submit grades without a gradebook file. Pick one option below — you can
                  still change it later by reopening the quarter.
                </p>
              </div>

              <div role="radiogroup" aria-label="Direct grade entry subjects" className="grid gap-2 sm:grid-cols-2">
                <label
                  className={`flex items-start gap-3 rounded-xl border p-3 transition-colors ${
                    directChoice === 'none'
                      ? 'border-amber-500 bg-white dark:border-amber-400 dark:bg-slate-900'
                      : 'border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/60'
                  } ${directCount > 0 ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-amber-300'}`}
                >
                  <input
                    type="radio"
                    name={`direct-gate-${quarterKey}`}
                    value="none"
                    checked={directChoice === 'none'}
                    disabled={directCount > 0}
                    onChange={() => {
                      setDirectChoice('none');
                      setAddError(null);
                    }}
                    className="mt-0.5 size-4 accent-amber-600"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                      No subjects
                    </span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      No part-time teacher needs direct entry this quarter.
                    </span>
                  </span>
                </label>

                <label
                  className={`flex items-start gap-3 rounded-xl border p-3 transition-colors ${
                    directChoice === 'add'
                      ? 'border-amber-500 bg-white dark:border-amber-400 dark:bg-slate-900'
                      : 'border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/60'
                  } cursor-pointer hover:border-amber-300`}
                >
                  <input
                    type="radio"
                    name={`direct-gate-${quarterKey}`}
                    value="add"
                    checked={directChoice === 'add'}
                    onChange={() => setDirectChoice('add')}
                    className="mt-0.5 size-4 accent-amber-600"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                      Add subject(s)
                    </span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      One or more part-time teachers need direct entry.
                    </span>
                  </span>
                </label>
              </div>

              {directCount > 0 && directChoice !== 'add' && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  This quarter already has direct-entry subjects. Remove them from the Direct Grade Entry tab
                  first if they should not be here.
                </p>
              )}

              {directChoice === 'none' && (
                <p className="flex items-center gap-2 text-sm text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  No direct-entry subjects will be recorded for {quarterKey}.
                </p>
              )}

              {directChoice === null && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Choose one option to enable the Finalize button.
                </p>
              )}

              {directChoice === 'add' && directCount === 0 && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  Add at least one subject below, or choose No subjects.
                </p>
              )}

              {directChoice === 'add' && (
                <div className="space-y-3">
                  {directNameList.length > 0 && (
                    <ul className="space-y-1 rounded-lg border border-amber-200/70 bg-white/70 p-2 text-sm dark:border-amber-900/40 dark:bg-slate-900/60">
                      {directNameList.map(name => {
                        const teacher =
                          adviserClass.importedGrades.find(
                            g => g.quarterKey === quarterKey && g.subjectName === name
                          )?.directEntryTeacher || 'Part-time teacher';
                        return (
                          <li key={name} className="flex items-center justify-between gap-2 px-1">
                            <span className="truncate text-slate-800 dark:text-slate-100" title={name}>
                              {name}
                            </span>
                            <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{teacher}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {addError && (
                    <div role="alert" className="flex items-start gap-2 text-sm text-red-700 dark:text-red-400">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>{addError}</span>
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={addName}
                      onChange={e => setAddName(e.target.value)}
                      placeholder="Subject name"
                      aria-label="Direct-entry subject name"
                      className="adviser-field"
                    />
                    <input
                      type="text"
                      value={addTeacher}
                      onChange={e => setAddTeacher(e.target.value)}
                      placeholder="Teacher name (optional)"
                      aria-label="Direct-entry teacher name"
                      className="adviser-field"
                    />
                  </div>
                  <button type="button" onClick={handleAddDirectEntry} className="adviser-button">
                    <Plus className="size-4" aria-hidden="true" /> Add direct-entry subject
                  </button>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Add as many subjects as this quarter needs. SHS subjects are created for their whole
                    semester, so the other quarter continues the same subject. Duplicate names are blocked.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="ui-dialog-footer">
          <button type="button" onClick={onClose} className="ui-button">
            Cancel
          </button>
          {!isFinalized && (
            <button
              type="button"
              onClick={handleFinalize}
              disabled={subjectNames.length === 0 || (needsDirectChoice && !directGateSatisfied) || Boolean(blockingQuarter)}
              title={
                blockingQuarter
                  ? `Finalize ${blockingQuarter} first. It still has grades and must be finalized before ${quarterKey}.`
                  : needsDirectChoice && !directGateSatisfied
                    ? 'Choose No subjects, or add at least one direct-entry subject first.'
                    : undefined
              }
              className="adviser-button adviser-button-primary"
            >
              <LockKeyhole className="size-4" aria-hidden="true" /> Finalize {quarterKey}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
