import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass, ImportedSubjectGrades } from '../../types.ts';
import { createDefaultAdviserClass } from '../adviserUtils.ts';
import {
  buildDirectEntryRecords,
  finalizeQuarterOnClass,
  getBlockingQuarter,
  getDefaultTimeframes,
  getDirectEntryNamesInQuarter,
  getPendingFinalizeQuarters,
  getScopedSubjectNames,
  getUnfinalizedQuarters,
  hasStoredTimeframes,
  isQuarterFinalized,
  reopenQuarterOnClass,
  validateNewDirectEntry,
} from '../adviser/quarterFinalization.ts';

function makeClass(workspace: 'JHS' | 'SHS' = 'SHS'): AdviserClass {
  return createDefaultAdviserClass('2026-2027', workspace === 'SHS' ? 'Grade 11' : 'Grade 8', 'Rizal', workspace);
}

function record(
  uid: string,
  subjectName: string,
  quarterKey: string,
  grades: Record<string, number> = { '1001': 90 }
): ImportedSubjectGrades {
  return {
    subjectUID: uid,
    subjectName,
    quarterKey,
    isLanguageGroup: false,
    grades,
    isLocked: false,
    importedAt: '2026-12-01T00:00:00.000Z',
  };
}

function withRecords(adviserClass: AdviserClass, records: ImportedSubjectGrades[]): AdviserClass {
  return {
    ...adviserClass,
    importedGrades: records,
    subjectOrder: Array.from(new Set(records.map(r => r.subjectName))),
  };
}

const Q = { q1: '1st Quarter', q2: '2nd Quarter', q3: '3rd Quarter', q4: '4th Quarter' };

test('finalizing a semestral Q1 renames Q2 and locks Q1 only', () => {
  const cls = withRecords(makeClass(), [
    record('ENG', 'English 11', Q.q1),
    record('ENG', 'English', Q.q2),
    record('SCI', 'Science 11', Q.q3),
  ]);

  const { adviserClass, renamedRecords } = finalizeQuarterOnClass(cls, Q.q1, {
    'English 11': 'One Semester',
  });

  assert.equal(renamedRecords, 1);
  const q1 = adviserClass.importedGrades.filter(g => g.quarterKey === Q.q1);
  const q2 = adviserClass.importedGrades.filter(g => g.quarterKey === Q.q2);
  const q3 = adviserClass.importedGrades.filter(g => g.quarterKey === Q.q3);

  assert.equal(q2[0].subjectName, 'English 11');
  assert.equal(q2[0].subjectDuration, 'One Semester');
  assert.ok(q1.every(g => g.isLocked));
  assert.ok(q2.every(g => !g.isLocked));
  assert.equal(q3[0].subjectName, 'Science 11');
  assert.equal(q3[0].subjectDuration, undefined);
  assert.ok(isQuarterFinalized(adviserClass, Q.q1));
  assert.equal(adviserClass.overrideLog[0].action, 'Quarter Finalized');
});

test('finalizing a whole-year Q1 renames every later quarter', () => {
  const cls = withRecords(makeClass(), [
    record('MATH', 'General Mathematics', Q.q1),
    record('MATH', 'Gen Math', Q.q2),
    record('MATH', 'Gen Math Q3', Q.q3),
    record('MATH', 'Gen Math Q4', Q.q4),
  ]);

  const { adviserClass, renamedRecords } = finalizeQuarterOnClass(cls, Q.q1, {
    'General Mathematics': 'Whole Year',
  });

  assert.equal(renamedRecords, 3);
  const mathRows = adviserClass.importedGrades.filter(g => g.subjectUID === 'MATH');
  assert.ok(mathRows.every(g => g.subjectName === 'General Mathematics'));
  assert.ok(mathRows.every(g => g.subjectDuration === 'Whole Year'));
});

test('semestral second-semester finalization trims empty out-of-scope placeholders', () => {
  const cls = withRecords(makeClass(), [
    record('PE', 'PE 11', Q.q1, {}),
    record('PE', 'PE 11', Q.q2, {}),
    record('PE', 'PE 11', Q.q3, {}),
    record('PE', 'PE 11', Q.q4, {}),
  ]);

  const { adviserClass, removedEmptyRecords } = finalizeQuarterOnClass(cls, Q.q3, {
    'PE 11': 'One Semester',
  });

  assert.equal(removedEmptyRecords, 2);
  assert.deepEqual(
    adviserClass.importedGrades.map(g => g.quarterKey),
    [Q.q3, Q.q4]
  );
  assert.ok(
    adviserClass.importedGrades
      .filter(g => g.quarterKey === Q.q3)
      .every(g => g.isLocked)
  );
});

test('default timeframes follow existing grades and stored choices', () => {
  const cls = withRecords(makeClass(), [
    record('A', 'English', Q.q1),
    record('A', 'English', Q.q3),
    record('B', 'Science', Q.q1),
    record('C', 'Math', Q.q1),
    { ...record('C', 'Math', Q.q2), subjectDuration: 'Whole Year' },
  ]);

  const defaults = getDefaultTimeframes(cls, Q.q1);
  assert.equal(defaults['English'], 'Whole Year');
  assert.equal(defaults['Science'], 'One Semester');
  assert.equal(defaults['Math'], 'Whole Year');
});

test('the gate blocks later imports until earlier quarters are finalized', () => {
  let cls = withRecords(makeClass(), [record('ENG', 'English', Q.q1)]);

  assert.equal(getBlockingQuarter(cls, Q.q2), Q.q1);
  assert.equal(getBlockingQuarter(cls, Q.q3), Q.q1);
  assert.equal(getBlockingQuarter(cls, Q.q1), null);
  assert.deepEqual(getUnfinalizedQuarters(cls), [Q.q1]);

  cls = finalizeQuarterOnClass(cls, Q.q1, { English: 'One Semester' }).adviserClass;
  assert.equal(getBlockingQuarter(cls, Q.q2), null);
  assert.deepEqual(getUnfinalizedQuarters(cls), []);
});

test('empty placeholder records never block later quarters', () => {
  const cls = withRecords(makeClass(), [
    record('DIR', 'Values Education', Q.q1, {}),
  ]);

  assert.equal(getBlockingQuarter(cls, Q.q2), null);
  assert.deepEqual(getUnfinalizedQuarters(cls), []);

  // Once a quarter holds real grades it gates the quarters after it again.
  const graded = withRecords(cls, [record('ENG', 'English', Q.q2)]);
  assert.equal(getBlockingQuarter(graded, Q.q2), null);
  assert.equal(getBlockingQuarter(graded, Q.q3), Q.q2);
  assert.deepEqual(getUnfinalizedQuarters(graded), [Q.q2]);
});

test('reopening unlocks the quarter and clears the finalized flag', () => {
  const finalized = finalizeQuarterOnClass(
    withRecords(makeClass(), [record('ENG', 'English', Q.q1)]),
    Q.q1,
    { English: 'One Semester' }
  ).adviserClass;

  const reopened = reopenQuarterOnClass(finalized, Q.q1);
  assert.ok(reopened.importedGrades.every(g => !g.isLocked));
  assert.equal(isQuarterFinalized(reopened, Q.q1), false);
  assert.equal(reopened.overrideLog[0].action, 'Quarter Reopened');
});

test('a reopened quarter keeps its timeframes and re-finalizes with them', () => {
  const finalized = finalizeQuarterOnClass(
    withRecords(makeClass(), [record('ENG', 'English', Q.q1), record('SCI', 'Science', Q.q1)]),
    Q.q1,
    { English: 'One Semester', Science: 'Whole Year' }
  ).adviserClass;

  const reopened = reopenQuarterOnClass(finalized, Q.q1);
  // The stored timeframes survive the unlock, so locking again needs no modal.
  assert.equal(hasStoredTimeframes(reopened, Q.q1), true);

  const refinalized = finalizeQuarterOnClass(
    reopened,
    Q.q1,
    getDefaultTimeframes(reopened, Q.q1)
  ).adviserClass;

  assert.equal(isQuarterFinalized(refinalized, Q.q1), true);
  assert.equal(refinalized.editingQuarter, undefined);
  assert.ok(refinalized.importedGrades.filter(g => g.quarterKey === Q.q1).every(g => g.isLocked));
  assert.ok(refinalized.importedGrades.every(g => g.isLocked || g.quarterKey !== Q.q1));
  const durations = Object.fromEntries(
    refinalized.importedGrades
      .filter(g => g.quarterKey === Q.q1)
      .map(g => [g.subjectName, g.subjectDuration])
  );
  assert.equal(durations['English'], 'One Semester');
  assert.equal(durations['Science'], 'Whole Year');
  assert.equal(refinalized.overrideLog[0].action, 'Quarter Finalized');
});

test('a never-finalized quarter has no stored timeframes', () => {
  const fresh = withRecords(makeClass(), [record('DIR', 'Values Education', Q.q2, { '1001': 90 })]);
  assert.equal(hasStoredTimeframes(fresh, Q.q2), false);
  // Direct entries only span their own quarter, so the default is semestral.
  assert.equal(getDefaultTimeframes(fresh, Q.q2)['Values Education'], 'One Semester');
});

test('the reopened quarter is exempt from the portal finalize gate', () => {
  const graded = withRecords(makeClass(), [record('ENG', 'English', Q.q2)]);

  assert.deepEqual(getUnfinalizedQuarters(graded), [Q.q2]);
  assert.deepEqual(getPendingFinalizeQuarters(graded), [Q.q2]);

  const reopened = reopenQuarterOnClass(graded, Q.q2);
  assert.equal(reopened.editingQuarter, Q.q2);
  assert.deepEqual(getUnfinalizedQuarters(reopened), [Q.q2]);
  assert.deepEqual(getPendingFinalizeQuarters(reopened), []);

  // Finalizing the edited quarter clears the marker and stays gate-free.
  const refinalized = finalizeQuarterOnClass(reopened, Q.q2, { English: 'One Semester' }).adviserClass;
  assert.equal(refinalized.editingQuarter, undefined);
  assert.deepEqual(getPendingFinalizeQuarters(refinalized), []);
});

test('editing one quarter does not hide a different pending quarter', () => {
  const cls = reopenQuarterOnClass(
    withRecords(makeClass(), [record('ENG', 'English', Q.q1), record('SCI', 'Science', Q.q2)]),
    Q.q2
  );

  assert.deepEqual(getPendingFinalizeQuarters(cls), [Q.q1]);
});

test('SHS scoped columns hide first-semester subjects in Q3 but keep whole-year ones', () => {
  const finalized = finalizeQuarterOnClass(
    withRecords(makeClass(), [
      record('ENG', 'English', Q.q1),
      record('ENG', 'English', Q.q2),
      record('MATH', 'Math', Q.q1),
      record('MATH', 'Math', Q.q2),
      record('PE', 'PE', Q.q1),
      record('PE', 'PE', Q.q2),
    ]),
    Q.q1,
    { English: 'Whole Year', Math: 'Whole Year', PE: 'One Semester' }
  ).adviserClass;

  const q3 = getScopedSubjectNames(finalized, Q.q3);
  assert.ok(q3);
  assert.equal(q3.has('English'), true);
  assert.equal(q3.has('Math'), true);
  assert.equal(q3.has('PE'), false);

  // Legacy classes without a finalized quarter keep every column.
  assert.equal(getScopedSubjectNames(makeClass(), Q.q3), null);
  // JHS is never scoped.
  assert.equal(getScopedSubjectNames(makeClass('JHS'), Q.q3), null);
});

test('a quarter accepts several direct-entry subjects and stays gated by earlier quarters', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-1', 'Homeroom Guidance', Q.q1, { '1001': 90 }),
  ]);
  (cls.importedGrades[0] as ImportedSubjectGrades).isDirectEntry = true;

  // No per-quarter cap: a second direct-entry subject is allowed.
  assert.equal(validateNewDirectEntry(cls, 'Values Education', Q.q1), null);

  const withSecond = withRecords(cls, [
    ...cls.importedGrades,
    ...buildDirectEntryRecords(cls, 'Values Education', 'Ms. Cruz', Q.q1),
  ]);
  assert.deepEqual(getDirectEntryNamesInQuarter(withSecond, Q.q1).sort(), [
    'Homeroom Guidance',
    'Values Education',
  ]);

  const gateError = validateNewDirectEntry(cls, 'Research', Q.q2);
  assert.match(String(gateError), /Finalize 1st Quarter/);

  const duplicateError = validateNewDirectEntry(cls, 'Homeroom Guidance', Q.q3);
  assert.match(String(duplicateError), /already exists/);
});

test('a finalized quarter rejects new direct-entry subjects until reopened', () => {
  const finalized = finalizeQuarterOnClass(
    withRecords(makeClass(), [record('ENG', 'English', Q.q1)]),
    Q.q1,
    { English: 'One Semester' }
  ).adviserClass;

  assert.match(String(validateNewDirectEntry(finalized, 'Research', Q.q1)), /finalized and locked/);
});

test('SHS direct-entry records own exactly one quarter; JHS keeps all four', () => {
  const shs = buildDirectEntryRecords(makeClass(), 'Values Education', 'Ms. Cruz', Q.q3);
  assert.equal(shs.length, 1);
  assert.equal(shs[0].quarterKey, Q.q3);
  assert.equal(shs[0].isDirectEntry, true);
  assert.equal(shs[0].directEntryTeacher, 'Ms. Cruz');

  const jhs = buildDirectEntryRecords(makeClass('JHS'), 'Values Education', '', Q.q1);
  assert.equal(jhs.length, 4);
  assert.ok(jhs.every(r => r.isDirectEntry));
  assert.equal(jhs[0].directEntryTeacher, 'Part-time Teacher');
});
