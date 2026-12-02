/**
 * Quarter finalization for SHS advisory classes.
 *
 * A subject can either run the whole year (one name across every quarter) or
 * only inside its semester (Q1-Q2 or Q3-Q4). The adviser confirms that scope
 * once per quarter, which:
 *  - renames later uploads to the defining quarter's name,
 *  - stores the chosen duration on every record of the subject,
 *  - locks the quarter, and
 *  - lets later quarters be imported / edited.
 *
 * JHS stays whole-year and does not expose the finalize flow in the UI, but
 * the helpers still default safely to Whole Year.
 */

import { AdviserClass, ImportedSubjectGrades, OverrideLogEntry } from '../../types';
import { getQuarterKeys } from '../adviserUtils';
import type { SubjectDuration } from './subjectQuarterNaming';

const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

function hasUsableUid(record: ImportedSubjectGrades): boolean {
  const uid = (record.subjectUID || '').trim();
  return uid.length > 0 && uid.toUpperCase() !== 'N/A';
}

/** 0 for the first semester (Q1-Q2), 1 for the second (Q3-Q4). */
function semesterIndex(quarterKey: string, quarterKeys: string[]): number {
  const index = quarterKeys.indexOf(quarterKey);
  return index < 2 ? 0 : 1;
}

function semesterQuarters(quarterKey: string, quarterKeys: string[]): string[] {
  const start = semesterIndex(quarterKey, quarterKeys) * 2;
  return quarterKeys.slice(start, start + 2);
}

/** Unique subject names recorded in a quarter, in adviser/matrix order. */
export function getQuarterSubjectNames(adviserClass: AdviserClass, quarterKey: string): string[] {
  const names = new Set(
    adviserClass.importedGrades
      .filter(g => g.quarterKey === quarterKey)
      .map(g => g.subjectName)
  );
  const orderIndex = new Map(adviserClass.subjectOrder.map((s, i) => [s, i]));
  return Array.from(names).sort((a, b) => {
    const ai = orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER;
    const bi = orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER;
    return ai === bi ? a.localeCompare(b) : ai - bi;
  });
}

/**
 * A quarter "needs finalizing" only when it holds real grades. Empty
 * placeholder records (a direct-entry subject created but never graded, or an
 * upload with no scores) must not block work in later quarters.
 */
export function hasQuarterRecords(adviserClass: AdviserClass, quarterKey: string): boolean {
  return adviserClass.importedGrades.some(
    g => g.quarterKey === quarterKey && Object.keys(g.grades).length > 0
  );
}

export function isQuarterFinalized(adviserClass: AdviserClass, quarterKey: string): boolean {
  return Boolean(adviserClass.finalizedQuarters?.[quarterKey]);
}

/** Earlier quarters that still hold records but were never finalized. */
export function getUnfinalizedQuarters(adviserClass: AdviserClass): string[] {
  return getQuarterKeys(adviserClass.workspace).filter(
    q => hasQuarterRecords(adviserClass, q) && !isQuarterFinalized(adviserClass, q)
  );
}

/**
 * Quarters that should trigger the portal's finalize gate. The quarter the
 * adviser is actively editing is exempt so reopening it for changes never
 * locks the adviser out with "finish this quarter first".
 */
export function getPendingFinalizeQuarters(adviserClass: AdviserClass): string[] {
  return getUnfinalizedQuarters(adviserClass).filter(q => q !== adviserClass.editingQuarter);
}

/**
 * The first earlier quarter that must be finalized before work can continue in
 * `targetQuarter`, or null when the path is clear.
 */
export function getBlockingQuarter(adviserClass: AdviserClass, targetQuarter: string): string | null {
  const quarterKeys = getQuarterKeys(adviserClass.workspace);
  const targetIndex = quarterKeys.indexOf(targetQuarter);
  if (targetIndex <= 0) return null;
  return (
    quarterKeys
      .slice(0, targetIndex)
      .find(q => hasQuarterRecords(adviserClass, q) && !isQuarterFinalized(adviserClass, q)) ?? null
  );
}

/** Suggested timeframe for every subject in a quarter, based on existing data. */
export function getDefaultTimeframes(
  adviserClass: AdviserClass,
  quarterKey: string
): Record<string, SubjectDuration> {
  const quarterKeys = getQuarterKeys(adviserClass.workspace);
  const firstSemester = quarterKeys.slice(0, 2);
  const secondSemester = quarterKeys.slice(2, 4);
  const defaults: Record<string, SubjectDuration> = {};

  getQuarterSubjectNames(adviserClass, quarterKey).forEach(name => {
    const records = adviserClass.importedGrades.filter(g => g.subjectName === name);
    const stored = records.find(g => g.subjectDuration)?.subjectDuration;
    if (stored) {
      defaults[name] = stored;
      return;
    }
    if (adviserClass.workspace === 'JHS') {
      defaults[name] = 'Whole Year';
      return;
    }
    const gradedFirst = records.some(
      g => firstSemester.includes(g.quarterKey) && Object.keys(g.grades).length > 0
    );
    const gradedSecond = records.some(
      g => secondSemester.includes(g.quarterKey) && Object.keys(g.grades).length > 0
    );
    // A subject graded in both semesters can only be one whole-year column.
    defaults[name] = gradedFirst && gradedSecond ? 'Whole Year' : 'One Semester';
  });

  return defaults;
}

/** True when a subject already has grades in both semesters. */
export function hasGradesInBothSemesters(adviserClass: AdviserClass, subjectName: string): boolean {
  const quarterKeys = getQuarterKeys(adviserClass.workspace);
  const records = adviserClass.importedGrades.filter(g => g.subjectName === subjectName);
  const firstSemester = quarterKeys.slice(0, 2);
  const secondSemester = quarterKeys.slice(2, 4);
  return (
    records.some(g => firstSemester.includes(g.quarterKey) && Object.keys(g.grades).length > 0) &&
    records.some(g => secondSemester.includes(g.quarterKey) && Object.keys(g.grades).length > 0)
  );
}

/**
 * True when the quarter still remembers the subject timeframes chosen at its
 * last finalization. A reopened quarter keeps them, so it can be locked again
 * without re-confirming every subject.
 */
export function hasStoredTimeframes(adviserClass: AdviserClass, quarterKey: string): boolean {
  return adviserClass.importedGrades.some(
    g => g.quarterKey === quarterKey && Boolean(g.subjectDuration)
  );
}

export interface FinalizeResult {
  adviserClass: AdviserClass;
  renamedRecords: number;
  removedEmptyRecords: number;
}

/**
 * Applies the adviser's timeframes, locks the quarter, and records the
 * finalization. Pure: the caller persists the returned class.
 */
export function finalizeQuarterOnClass(
  adviserClass: AdviserClass,
  quarterKey: string,
  timeframes: Record<string, SubjectDuration>
): FinalizeResult {
  const quarterKeys = getQuarterKeys(adviserClass.workspace);
  if (!quarterKeys.includes(quarterKey)) {
    return { adviserClass, renamedRecords: 0, removedEmptyRecords: 0 };
  }

  const now = new Date().toISOString();
  let records = [...adviserClass.importedGrades];
  let renamedRecords = 0;
  let removedEmptyRecords = 0;
  let wholeYearCount = 0;
  let semestralCount = 0;

  getQuarterSubjectNames(adviserClass, quarterKey).forEach(name => {
    const duration: SubjectDuration =
      timeframes[name] || (adviserClass.workspace === 'JHS' ? 'Whole Year' : 'One Semester');
    const scope = duration === 'Whole Year' ? quarterKeys : semesterQuarters(quarterKey, quarterKeys);

    const current = records.filter(g => g.quarterKey === quarterKey && g.subjectName === name);
    if (current.length === 0) return;

    const uid = current
      .map(g => g.subjectUID)
      .find(value => value.trim().length > 0 && value.trim().toUpperCase() !== 'N/A');
    // Same immutable UID, or the same name when a teacher recreated the subject.
    const isThisSubject = (g: ImportedSubjectGrades) =>
      g.subjectName === name ||
      Boolean(uid && hasUsableUid(g) && g.subjectUID.trim() === uid.trim());

    // The defining quarter is the earliest quarter in scope that holds this subject.
    let canonicalName = current[0].subjectName;
    for (const scopedQuarter of scope) {
      const anchor = records.find(g => g.quarterKey === scopedQuarter && isThisSubject(g));
      if (anchor) {
        canonicalName = anchor.subjectName;
        break;
      }
    }

    records = records
      .map(g => {
        if (!isThisSubject(g)) return g;
        if (!scope.includes(g.quarterKey)) return g;
        if (g.subjectName !== canonicalName) renamedRecords++;
        return { ...g, subjectName: canonicalName, subjectDuration: duration };
      })
      // Drop empty placeholder records that were created outside the subject's scope.
      .filter(g => {
        if (!isThisSubject(g)) return true;
        if (scope.includes(g.quarterKey)) return true;
        if (Object.keys(g.grades).length > 0) return true;
        removedEmptyRecords++;
        return false;
      });

    if (duration === 'Whole Year') wholeYearCount++;
    else semestralCount++;
  });

  records = records.map(g =>
    g.quarterKey === quarterKey ? { ...g, isLocked: true, lockedAt: now } : g
  );

  const subjectCount = getQuarterSubjectNames(adviserClass, quarterKey).length;
  const logEntry: OverrideLogEntry = {
    id: `log-${Date.now()}-finalize`,
    timestamp: now,
    adviserName: adviserClass.adviserName,
    studentLRN: 'ALL',
    studentName: 'ALL',
    quarterKey,
    action: 'Quarter Finalized',
    newValue: `${subjectCount} subject${subjectCount === 1 ? '' : 's'}`,
    reason: `${wholeYearCount} whole-year, ${semestralCount} semestral`,
  };

  return {
    adviserClass: {
      ...adviserClass,
      importedGrades: records,
      finalizedQuarters: { ...(adviserClass.finalizedQuarters || {}), [quarterKey]: now },
      editingQuarter: adviserClass.editingQuarter === quarterKey ? undefined : adviserClass.editingQuarter,
      overrideLog: [logEntry, ...(adviserClass.overrideLog || [])],
    },
    renamedRecords,
    removedEmptyRecords,
  };
}

/** Unlocks every record in the quarter and clears the finalized flag. */
export function reopenQuarterOnClass(adviserClass: AdviserClass, quarterKey: string): AdviserClass {
  const now = new Date().toISOString();
  const finalizedQuarters = { ...(adviserClass.finalizedQuarters || {}) };
  const wasFinalized = Boolean(finalizedQuarters[quarterKey]);
  delete finalizedQuarters[quarterKey];

  const logEntry: OverrideLogEntry = {
    id: `log-${Date.now()}-reopen`,
    timestamp: now,
    adviserName: adviserClass.adviserName,
    studentLRN: 'ALL',
    studentName: 'ALL',
    quarterKey,
    action: 'Quarter Reopened',
    reason: 'Quarter reopened for edits',
  };

  return {
    ...adviserClass,
    importedGrades: adviserClass.importedGrades.map(g =>
      g.quarterKey === quarterKey ? { ...g, isLocked: false, lockedAt: undefined } : g
    ),
    finalizedQuarters,
    // Remember which quarter is being edited so the portal's finalize gate
    // does not immediately block the very quarter the adviser just reopened.
    editingQuarter: quarterKey,
    overrideLog: wasFinalized ? [logEntry, ...(adviserClass.overrideLog || [])] : adviserClass.overrideLog,
  };
}

/**
 * Subject names the SHS matrix should show for a quarter once timeframes are
 * known. Returns null when the class has no finalization data yet, so legacy
 * classes keep showing every subject in every quarter.
 */
export function getScopedSubjectNames(
  adviserClass: AdviserClass,
  quarterKey: string
): Set<string> | null {
  if (adviserClass.workspace !== 'SHS') return null;
  if (!adviserClass.finalizedQuarters || Object.keys(adviserClass.finalizedQuarters).length === 0) {
    return null;
  }

  const quarterKeys = getQuarterKeys(adviserClass.workspace);
  const names = new Set(adviserClass.importedGrades.map(g => g.subjectName));
  const visible = new Set<string>();

  names.forEach(name => {
    const records = adviserClass.importedGrades.filter(g => g.subjectName === name);
    const stored = records.find(g => g.subjectDuration)?.subjectDuration;

    // Direct-entry subjects are quarter-specific identities. Even if they carry
    // a semester timeframe from an earlier finalization, they must not leave a
    // placeholder column in a quarter they were never entered in.
    if (records.some(g => g.isDirectEntry)) {
      if (records.some(g => g.quarterKey === quarterKey)) visible.add(name);
      return;
    }

    if (stored === 'Whole Year') {
      visible.add(name);
      return;
    }
    if (stored === 'One Semester') {
      const targetSemester = semesterIndex(quarterKey, quarterKeys);
      const belongsHere = records.some(
        g => semesterIndex(g.quarterKey, quarterKeys) === targetSemester
      );
      if (belongsHere) visible.add(name);
      return;
    }

    // No timeframe recorded yet: only show it where it actually has a record.
    if (records.some(g => g.quarterKey === quarterKey)) visible.add(name);
  });

  return visible;
}

/** Distinct direct-entry subjects already stored in a quarter. */
export function getDirectEntryNamesInQuarter(adviserClass: AdviserClass, quarterKey: string): string[] {
  return Array.from(
    new Set(
      adviserClass.importedGrades
        .filter(g => g.isDirectEntry && g.quarterKey === quarterKey)
        .map(g => g.subjectName)
    )
  );
}

/** Validation shared by the Direct Entry tab and the finalize modal. */
export function validateNewDirectEntry(
  adviserClass: AdviserClass,
  rawName: string,
  quarterKey: string
): string | null {
  const name = rawName.trim();
  if (!name) return 'Please enter a subject title.';

  const normalized = normalizeName(name);
  const exists =
    adviserClass.importedGrades.some(g => normalizeName(g.subjectName) === normalized) ||
    adviserClass.subjectOrder.some(s => normalizeName(s) === normalized);
  if (exists) return `A subject named "${name}" already exists in this advisory class.`;

  if (isQuarterFinalized(adviserClass, quarterKey)) {
    return `${quarterKey} is finalized and locked. Reopen it in Import Grades before adding a subject.`;
  }

  const blockingQuarter = getBlockingQuarter(adviserClass, quarterKey);
  if (blockingQuarter) {
    return `Finalize ${blockingQuarter} before adding a subject to ${quarterKey}.`;
  }

  // No per-quarter cap: a quarter may need several part-time teacher subjects.
  return null;
}

/**
 * Builds the record(s) for a new direct-entry subject. SHS owns exactly one
 * quarter; JHS keeps the historical all-quarters behavior.
 */
export function buildDirectEntryRecords(
  adviserClass: AdviserClass,
  subjectName: string,
  teacherName: string,
  quarterKey: string
): ImportedSubjectGrades[] {
  const quarters =
    adviserClass.workspace === 'SHS' ? [quarterKey] : getQuarterKeys(adviserClass.workspace);
  const baseUid = `DIR-${adviserClass.schoolYear.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now().toString().slice(-6)}`;
  const importedAt = new Date().toISOString();

  return quarters.map(qk => ({
    subjectUID: `${baseUid}-${qk.replace(/\s+/g, '')}`,
    subjectName,
    quarterKey: qk,
    isLanguageGroup: false,
    grades: {},
    isLocked: false,
    importedAt,
    isDirectEntry: true,
    directEntryTeacher: teacherName.trim() || 'Part-time Teacher',
  }));
}
