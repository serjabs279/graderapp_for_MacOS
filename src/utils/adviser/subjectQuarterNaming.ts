/**
 * SHS/JHS subject naming across quarters.
 *
 * A subject is identified by its immutable subjectUID. A teacher may rename a
 * project between quarter exports, so without anchoring the same subject can
 * appear as several columns in the adviser grade matrix.
 *
 * Rules:
 *  - Semestral subject: 2nd Quarter follows the 1st Quarter name,
 *    4th Quarter follows the 3rd Quarter name (Q1/Q2 = 1st sem, Q3/Q4 = 2nd).
 *  - Whole-year subject: every quarter follows the 1st Quarter name.
 *  - Composites behave the same way; their synthetic GRP- UID is stable.
 */

export type SubjectDuration = 'Whole Year' | 'One Semester';

export interface QuarterSubjectRef {
  subjectUID: string;
  subjectName: string;
  quarterKey: string;
  isLanguageGroup?: boolean;
}

export interface AnchorResult {
  record: QuarterSubjectRef;
  quarterKey: string;
}

const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

function hasUsableUid(record: QuarterSubjectRef): boolean {
  const uid = (record.subjectUID || '').trim();
  return uid.length > 0 && uid.toUpperCase() !== 'N/A';
}

/** UID identity when both sides have one; otherwise fall back to the name. */
export function isSameSubject(a: QuarterSubjectRef, b: QuarterSubjectRef): boolean {
  if (hasUsableUid(a) && hasUsableUid(b)) {
    return a.subjectUID.trim() === b.subjectUID.trim();
  }
  return normalizeName(a.subjectName) === normalizeName(b.subjectName);
}

/**
 * The record for this subject in this exact quarter, if one was already uploaded.
 * Same name also counts: a teacher may recreate a subject with a fresh UID, and
 * that must still open the comparison dialog instead of adding a second column.
 */
export function findQuarterRecord<T extends QuarterSubjectRef>(
  incoming: QuarterSubjectRef,
  records: T[]
): T | undefined {
  return records.find(
    record =>
      record.quarterKey === incoming.quarterKey &&
      (isSameSubject(record, incoming) ||
        normalizeName(record.subjectName) === normalizeName(incoming.subjectName))
  );
}

function findRecordInQuarter<T extends QuarterSubjectRef>(
  incoming: QuarterSubjectRef,
  records: T[],
  quarterKey: string
): T | undefined {
  return records.find(
    record => record.quarterKey === quarterKey && isSameSubject(record, incoming)
  );
}

/**
 * Resolves which earlier quarter this upload should copy its name from.
 * `quarterKeys` is the ordered period list for the class (4 quarters today).
 */
export function resolveQuarterAnchor<T extends QuarterSubjectRef>(
  incoming: QuarterSubjectRef,
  records: T[],
  quarterKeys: string[],
  duration?: SubjectDuration
): AnchorResult | null {
  const index = quarterKeys.indexOf(incoming.quarterKey);
  if (index <= 0) return null;

  let candidates: number[] = [];

  if (duration === 'One Semester') {
    // Only within the same semester: Q2 → Q1, Q4 → Q3. Q3 starts a new semester.
    if (index === 1) candidates = [0];
    else if (index === 3) candidates = [2];
  } else if (duration === 'Whole Year') {
    candidates = [0];
  } else if (index === 1 || index === 2) {
    // Q2 is always anchored; for Q3 only a whole-year subject can reappear
    // under the same UID (a semestral Q3 subject has a different UID).
    candidates = [0];
  } else if (index === 3) {
    // Unknown duration: a subject present in Q1 and Q2 is whole-year;
    // otherwise a Q3 record indicates a semestral subject.
    const hasQ2 = Boolean(findRecordInQuarter(incoming, records, quarterKeys[1]));
    candidates = hasQ2 ? [0] : [2, 0];
  }

  for (const candidateIndex of candidates) {
    const quarterKey = quarterKeys[candidateIndex];
    const record = findRecordInQuarter(incoming, records, quarterKey);
    if (record) return { record, quarterKey };
  }
  return null;
}

/**
 * The name an upload should be stored under. Falls back to the name already
 * used for this quarter, then to the uploaded name.
 */
export function resolveCanonicalSubjectName(
  incoming: QuarterSubjectRef,
  records: QuarterSubjectRef[],
  quarterKeys: string[],
  duration?: SubjectDuration,
  fallbackName?: string
): { name: string; anchor: AnchorResult | null } {
  const anchor = resolveQuarterAnchor(incoming, records, quarterKeys, duration);
  const name = anchor?.record.subjectName || fallbackName || incoming.subjectName;
  return { name, anchor };
}

export interface GradeChange {
  lrn: string;
  before: number;
  after: number;
}

export interface GradeComparison {
  unchanged: number;
  changed: GradeChange[];
  onlyInExisting: Array<{ lrn: string; before: number }>;
  onlyInIncoming: Array<{ lrn: string; after: number }>;
  identical: boolean;
}

/** Compares an existing upload with the incoming one, for the replace dialog. */
export function compareGradeSets(
  before: Record<string, number>,
  after: Record<string, number>
): GradeComparison {
  const changed: GradeChange[] = [];
  const onlyInExisting: Array<{ lrn: string; before: number }> = [];
  let unchanged = 0;

  Object.keys(before).forEach(lrn => {
    if (after[lrn] === undefined) {
      onlyInExisting.push({ lrn, before: before[lrn] });
    } else if (after[lrn] !== before[lrn]) {
      changed.push({ lrn, before: before[lrn], after: after[lrn] });
    } else {
      unchanged++;
    }
  });

  const onlyInIncoming = Object.keys(after)
    .filter(lrn => before[lrn] === undefined)
    .map(lrn => ({ lrn, after: after[lrn] }));

  const sortByLrn = (a: { lrn: string }, b: { lrn: string }) => a.lrn.localeCompare(b.lrn);
  changed.sort(sortByLrn);
  onlyInExisting.sort(sortByLrn);
  onlyInIncoming.sort(sortByLrn);

  return {
    unchanged,
    changed,
    onlyInExisting,
    onlyInIncoming,
    identical:
      changed.length === 0 && onlyInExisting.length === 0 && onlyInIncoming.length === 0,
  };
}
