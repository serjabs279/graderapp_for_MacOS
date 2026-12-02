/**
 * Subject rename / delete scoped by identity.
 *
 * Imported subjects span quarters under one title. SHS direct-entry subjects
 * are separate per quarter and only share a title by coincidence, so a rename
 * made in one quarter must not sweep the other quarters' records with it.
 *
 * Rules:
 *  - A supplied `subjectUID` targets exactly that record identity (one quarter
 *    for SHS direct entries).
 *  - Without a UID, SHS renames/deletes only imported records with the title;
 *    JHS keeps the historical all-quarters behavior.
 *  - A title that another record still uses stays in the subject order.
 */

import { AdviserClass, ImportedSubjectGrades, OverrideLogEntry } from '../../types';

export interface SubjectIdentityOptions {
  /** Identity of the direct-entry record selected in the active quarter. */
  subjectUID?: string;
}

const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

function hasUsableUid(record: ImportedSubjectGrades): boolean {
  const uid = (record.subjectUID || '').trim();
  return uid.length > 0 && uid.toUpperCase() !== 'N/A';
}

function materializeSubjectOrder(adviserClass: AdviserClass): string[] {
  const defaultStdSubjects =
    adviserClass.workspace === 'JHS'
      ? ['English', 'Filipino', 'Mathematics', 'Science', 'AP', 'MAPEH', 'Values Education', 'TLE']
      : [];
  const importedNames = Array.from(new Set(adviserClass.importedGrades.map(g => g.subjectName)));
  const existingOrder =
    adviserClass.subjectOrder && adviserClass.subjectOrder.length > 0
      ? adviserClass.subjectOrder
      : defaultStdSubjects;

  return Array.from(new Set([...existingOrder, ...importedNames]));
}

function isDirectTarget(
  adviserClass: AdviserClass,
  record: ImportedSubjectGrades,
  subjectName: string,
  options: SubjectIdentityOptions
): boolean {
  const uid = options.subjectUID?.trim();
  if (uid) {
    return hasUsableUid(record) && record.subjectUID.trim() === uid;
  }
  if (adviserClass.workspace === 'SHS') {
    return record.subjectName === subjectName && !record.isDirectEntry;
  }
  return record.subjectName === subjectName;
}

/** Blocks empty names and titles already used by a different subject. */
export function validateSubjectRename(
  adviserClass: AdviserClass,
  oldSubjectName: string,
  newSubjectName: string,
  options: SubjectIdentityOptions = {}
): string | null {
  const trimmedOld = oldSubjectName.trim();
  const trimmedNew = newSubjectName.trim();
  if (!trimmedNew) return 'Subject name cannot be empty.';
  if (trimmedOld === trimmedNew) return null;

  const normalizedNew = normalizeName(trimmedNew);
  if (!normalizedNew) return 'Please use letters or numbers in the subject name.';

  const targetUid = options.subjectUID?.trim();
  const isTarget = (record: ImportedSubjectGrades) =>
    isDirectTarget(adviserClass, record, trimmedOld, { subjectUID: targetUid });

  if (adviserClass.importedGrades.some(g => !isTarget(g) && normalizeName(g.subjectName) === normalizedNew)) {
    return `A subject named "${trimmedNew}" already exists in this advisory class.`;
  }

  const orderCollision = materializeSubjectOrder(adviserClass).some(
    name => name !== trimmedOld && normalizeName(name) === normalizedNew
  );
  if (orderCollision) {
    return `A subject named "${trimmedNew}" already exists in this advisory class.`;
  }

  return null;
}

/** Renames the selected subject identity and keeps the order column consistent. */
export function renameSubjectOnClass(
  adviserClass: AdviserClass,
  oldSubjectName: string,
  newSubjectName: string,
  options: SubjectIdentityOptions = {}
): AdviserClass {
  const trimmedOld = oldSubjectName.trim();
  const trimmedNew = newSubjectName.trim();
  if (!trimmedNew || trimmedOld === trimmedNew) return adviserClass;

  const isTarget = (record: ImportedSubjectGrades) =>
    isDirectTarget(adviserClass, record, trimmedOld, options);
  const targets = adviserClass.importedGrades.filter(isTarget);
  if (targets.length === 0) return adviserClass;

  const updatedGrades = adviserClass.importedGrades.map(record => {
    if (!isTarget(record)) return record;

    const updated: ImportedSubjectGrades = { ...record, subjectName: trimmedNew };
    if (record.languageRawGrades && record.languageRawGrades[trimmedOld] !== undefined) {
      const raw = { ...record.languageRawGrades };
      raw[trimmedNew] = raw[trimmedOld];
      delete raw[trimmedOld];
      updated.languageRawGrades = raw;
    }
    return updated;
  });
  // A scoped rename splits one quarter-specific subject off from its
  // same-named sibling. The stored semester timeframe (One Semester) would
  // otherwise re-create both titles as empty placeholder columns in the other
  // quarter of the semester. Clearing it makes each title appear only where a
  // record actually exists; grades, locks and the finalized flag are untouched.
  const scopedGrades = options.subjectUID?.trim()
    ? updatedGrades.map(record =>
        record.subjectName === trimmedOld || record.subjectName === trimmedNew
          ? { ...record, subjectDuration: undefined }
          : record
      )
    : updatedGrades;

  const materializedOrder = materializeSubjectOrder(adviserClass);
  const oldStillUsed = scopedGrades.some(g => g.subjectName === trimmedOld);
  let updatedOrder: string[];
  if (oldStillUsed) {
    // Another quarter still owns the old title; add the new column beside it.
    updatedOrder = materializedOrder.includes(trimmedNew)
      ? materializedOrder
      : [...materializedOrder, trimmedNew];
    if (!updatedOrder.includes(trimmedOld)) updatedOrder = [...updatedOrder, trimmedOld];
  } else {
    updatedOrder = materializedOrder.map(name => (name === trimmedOld ? trimmedNew : name));
    if (!updatedOrder.includes(trimmedNew)) updatedOrder = [...updatedOrder, trimmedNew];
  }
  updatedOrder = Array.from(new Set(updatedOrder));

  const updatedLanguageGroups = (adviserClass.languageGroups || []).map(group => ({
    ...group,
    label: group.label === trimmedOld ? trimmedNew : group.label,
    subjects: group.subjects.map(subject => (subject === trimmedOld ? trimmedNew : subject)),
  }));

  const scopedQuarter = options.subjectUID?.trim()
    ? targets.map(record => record.quarterKey).find(Boolean)
    : undefined;

  const logEntry: OverrideLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    adviserName: adviserClass.adviserName,
    studentLRN: 'ALL',
    studentName: 'CLASS',
    subjectUID: options.subjectUID?.trim() || undefined,
    subjectName: trimmedNew,
    quarterKey: scopedQuarter,
    action: 'Subject Renamed',
    previousValue: trimmedOld,
    newValue: trimmedNew,
    reason: scopedQuarter
      ? `Adviser renamed the direct-entry subject in ${scopedQuarter} from "${trimmedOld}" to "${trimmedNew}"`
      : `Adviser renamed subject from "${trimmedOld}" to "${trimmedNew}"`,
  };

  return {
    ...adviserClass,
    importedGrades: scopedGrades,
    subjectOrder: updatedOrder,
    languageGroups: updatedLanguageGroups,
    overrideLog: [logEntry, ...(adviserClass.overrideLog || [])],
  };
}

/** Deletes the selected subject identity, leaving other same-title records alone. */
export function deleteSubjectOnClass(
  adviserClass: AdviserClass,
  subjectName: string,
  options: SubjectIdentityOptions = {}
): AdviserClass {
  const trimmed = subjectName.trim();
  if (!trimmed) return adviserClass;

  const isTarget = (record: ImportedSubjectGrades) =>
    isDirectTarget(adviserClass, record, trimmed, options);
  const removedRecords = adviserClass.importedGrades.filter(isTarget);
  const materializedOrder = materializeSubjectOrder(adviserClass);

  if (removedRecords.length === 0 && !materializedOrder.includes(trimmed)) {
    return adviserClass;
  }

  const remainingGrades = adviserClass.importedGrades.filter(record => !isTarget(record));
  const nameStillUsed = remainingGrades.some(g => g.subjectName === trimmed);
  const updatedOrder = nameStillUsed
    ? materializedOrder
    : materializedOrder.filter(name => name !== trimmed);

  const scopedQuarter = options.subjectUID?.trim()
    ? removedRecords.map(record => record.quarterKey).find(Boolean)
    : undefined;

  const logEntry: OverrideLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    adviserName: adviserClass.adviserName,
    studentLRN: 'ALL',
    studentName: 'CLASS',
    subjectUID: options.subjectUID?.trim() || undefined,
    subjectName: trimmed,
    quarterKey: scopedQuarter,
    action: 'Subject Deleted',
    reason: scopedQuarter
      ? `Adviser deleted the direct-entry subject from ${scopedQuarter} (${removedRecords.length} record${removedRecords.length === 1 ? '' : 's'} removed)`
      : `Adviser deleted "${trimmed}" from the grade matrix (${removedRecords.length} quarter upload${removedRecords.length === 1 ? '' : 's'} removed)`,
  };

  return {
    ...adviserClass,
    importedGrades: remainingGrades,
    subjectOrder: updatedOrder,
    // Override history is kept as an audit trail of what was deleted.
    overrideLog: [logEntry, ...(adviserClass.overrideLog || [])],
  };
}
