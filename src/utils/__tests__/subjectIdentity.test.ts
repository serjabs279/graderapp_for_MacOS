import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass, ImportedSubjectGrades } from '../../types.ts';
import { createDefaultAdviserClass } from '../adviserUtils.ts';
import { getScopedSubjectNames } from '../adviser/quarterFinalization.ts';
import {
  deleteSubjectOnClass,
  renameSubjectOnClass,
  validateSubjectRename,
} from '../adviser/subjectIdentity.ts';

function makeClass(workspace: 'JHS' | 'SHS' = 'SHS'): AdviserClass {
  return createDefaultAdviserClass('2026-2027', workspace === 'SHS' ? 'Grade 11' : 'Grade 8', 'Rizal', workspace);
}

function record(
  uid: string,
  subjectName: string,
  quarterKey: string,
  extra: Partial<ImportedSubjectGrades> = {}
): ImportedSubjectGrades {
  return {
    subjectUID: uid,
    subjectName,
    quarterKey,
    isLanguageGroup: false,
    grades: { '1001': 90 },
    isLocked: false,
    importedAt: '2026-12-01T00:00:00.000Z',
    ...extra,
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

test('renaming a Q2 direct-entry subject by UID leaves the Q1 same-named subject alone', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-A-Q1', 'Oral Communication', Q.q1),
    record('DIR-B-Q2', 'Oral Communication', Q.q2, { isDirectEntry: true }),
  ]);

  const updated = renameSubjectOnClass(cls, 'Oral Communication', 'Oral Communication Q2', {
    subjectUID: 'DIR-B-Q2',
  });

  const q1 = updated.importedGrades.find(g => g.quarterKey === Q.q1);
  const q2 = updated.importedGrades.find(g => g.quarterKey === Q.q2);
  assert.equal(q1?.subjectName, 'Oral Communication');
  assert.equal(q2?.subjectName, 'Oral Communication Q2');
  // Both titles stay in the order because Q1 still uses the old one.
  assert.deepEqual(updated.subjectOrder, ['Oral Communication', 'Oral Communication Q2']);
  assert.equal(updated.overrideLog[0].action, 'Subject Renamed');
  assert.equal(updated.overrideLog[0].quarterKey, Q.q2);
  assert.equal(updated.overrideLog[0].subjectUID, 'DIR-B-Q2');
});

test('a scoped rename keeps stored timeframes and leaves no placeholder in the sibling quarter', () => {
  const cls = {
    ...withRecords(makeClass(), [
      record('DIR-A-Q1', 'Oral Communication', Q.q1, { subjectDuration: 'One Semester' }),
      record('DIR-B-Q2', 'Oral Communication', Q.q2, {
        isDirectEntry: true,
        subjectDuration: 'One Semester',
      }),
    ]),
    finalizedQuarters: { [Q.q2]: '2026-12-01T00:00:00.000Z' },
  };

  const updated = renameSubjectOnClass(cls, 'Oral Communication', 'Oral Communication Q2', {
    subjectUID: 'DIR-B-Q2',
  });

  // Finalization memory survives a rename so locking the quarter again still works.
  assert.equal(updated.importedGrades.find(g => g.quarterKey === Q.q1)?.subjectDuration, 'One Semester');
  assert.equal(updated.importedGrades.find(g => g.quarterKey === Q.q2)?.subjectDuration, 'One Semester');

  const q1Names = getScopedSubjectNames(updated, Q.q1);
  const q2Names = getScopedSubjectNames(updated, Q.q2);
  assert.ok(q1Names?.has('Oral Communication'));
  assert.ok(!q1Names?.has('Oral Communication Q2'));
  assert.ok(q2Names?.has('Oral Communication Q2'));
  // The old title still shows in Q2 only because the Q1 upload is a
  // one-semester subject; the rename left no Q2 record under it.
  assert.ok(
    !updated.importedGrades.some(g => g.quarterKey === Q.q2 && g.subjectName === 'Oral Communication')
  );
});

test('a semester direct-entry subject renames and deletes all its quarter records as one', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-CSS', 'CSS 5&6', Q.q1, { isDirectEntry: true }),
    record('DIR-CSS', 'CSS 5&6', Q.q2, { isDirectEntry: true }),
    record('ENG', 'English', Q.q1),
  ]);

  const renamed = renameSubjectOnClass(cls, 'CSS 5&6', 'CSS 5 & 6', { subjectUID: 'DIR-CSS' });
  const cssRecords = renamed.importedGrades.filter(g => g.subjectUID === 'DIR-CSS');
  assert.equal(cssRecords.length, 2);
  assert.ok(cssRecords.every(r => r.subjectName === 'CSS 5 & 6'));
  assert.ok(renamed.subjectOrder.includes('CSS 5 & 6'));
  assert.ok(!renamed.subjectOrder.includes('CSS 5&6'));

  const deleted = deleteSubjectOnClass(renamed, 'CSS 5 & 6', { subjectUID: 'DIR-CSS' });
  assert.equal(deleted.importedGrades.filter(g => g.subjectUID === 'DIR-CSS').length, 0);
  assert.equal(deleted.importedGrades.length, 1); // English stays.
  assert.ok(!deleted.subjectOrder.includes('CSS 5 & 6'));
});

test('a legacy finalized direct entry never creates a placeholder in the sibling quarter', () => {
  const cls = {
    ...withRecords(makeClass(), [
      record('DIR-B-Q2', 'Oral Communication', Q.q2, {
        isDirectEntry: true,
        subjectDuration: 'One Semester',
      }),
    ]),
    finalizedQuarters: { [Q.q2]: '2026-12-01T00:00:00.000Z' },
  };

  assert.ok(!getScopedSubjectNames(cls, Q.q1)?.has('Oral Communication'));
  assert.ok(getScopedSubjectNames(cls, Q.q2)?.has('Oral Communication'));
});

test('renaming without a UID in SHS only touches imported records, never direct entries', () => {
  const cls = withRecords(makeClass(), [
    record('ENG', 'English', Q.q1),
    record('ENG', 'English', Q.q2),
    record('DIR-X-Q2', 'English', Q.q2, { isDirectEntry: true }),
  ]);

  const updated = renameSubjectOnClass(cls, 'English', 'English 11');

  const imported = updated.importedGrades.filter(g => g.subjectUID === 'ENG');
  const direct = updated.importedGrades.find(g => g.subjectUID === 'DIR-X-Q2');
  assert.ok(imported.every(g => g.subjectName === 'English 11'));
  assert.equal(direct?.subjectName, 'English');
  assert.deepEqual(updated.subjectOrder, ['English', 'English 11']);
});

test('JHS keeps the historical name-wide rename', () => {
  const cls = withRecords(makeClass('JHS'), [
    record('JHS-ENG-Q1', 'English', Q.q1),
    record('JHS-ENG-Q2', 'English', Q.q2),
  ]);

  const updated = renameSubjectOnClass(cls, 'English', 'English Language');

  assert.ok(updated.importedGrades.every(g => g.subjectName === 'English Language'));
  assert.deepEqual(updated.subjectOrder, ['English Language']);
});

test('scoped delete removes only the active quarter direct-entry record', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-A-Q1', 'Oral Communication', Q.q1),
    record('DIR-B-Q2', 'Oral Communication', Q.q2, { isDirectEntry: true }),
  ]);

  const updated = deleteSubjectOnClass(cls, 'Oral Communication', { subjectUID: 'DIR-B-Q2' });

  assert.equal(updated.importedGrades.length, 1);
  assert.equal(updated.importedGrades[0].subjectUID, 'DIR-A-Q1');
  // The old title is still used by Q1, so the column stays.
  assert.deepEqual(updated.subjectOrder, ['Oral Communication']);
  assert.equal(updated.overrideLog[0].action, 'Subject Deleted');
  assert.equal(updated.overrideLog[0].quarterKey, Q.q2);
});

test('deleting an imported SHS subject leaves same-named direct entries intact', () => {
  const cls = withRecords(makeClass(), [
    record('ENG-Q1', 'English', Q.q1),
    record('ENG-Q2', 'English', Q.q2),
    record('DIR-ENG-Q3', 'English', Q.q3, { isDirectEntry: true }),
  ]);

  const updated = deleteSubjectOnClass(cls, 'English');

  assert.equal(updated.importedGrades.length, 1);
  assert.equal(updated.importedGrades[0].subjectUID, 'DIR-ENG-Q3');
  assert.deepEqual(updated.subjectOrder, ['English']);
});

test('validation blocks a title another subject already uses', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-A-Q1', 'Oral Communication', Q.q1),
    record('DIR-B-Q2', 'Oral Communication', Q.q2, { isDirectEntry: true }),
    record('VE-Q3', 'Values Education', Q.q3, { isDirectEntry: true }),
  ]);

  const sameTitle = validateSubjectRename(cls, 'Oral Communication', 'Oral Communication', {
    subjectUID: 'DIR-B-Q2',
  });
  assert.equal(sameTitle, null); // Same title is a no-op, not an error.

  const unused = validateSubjectRename(cls, 'Oral Communication', 'Oral Communication Q2', {
    subjectUID: 'DIR-B-Q2',
  });
  assert.equal(unused, null);

  const blocked = validateSubjectRename(cls, 'Oral Communication', 'values education', {
    subjectUID: 'DIR-B-Q2',
  });
  assert.match(blocked ?? '', /already exists/);

  const empty = validateSubjectRename(cls, 'Oral Communication', '   ', { subjectUID: 'DIR-B-Q2' });
  assert.match(empty ?? '', /cannot be empty/);
});

test('a scoped rename keeps other quarters and their language raw grades consistent', () => {
  const cls = withRecords(makeClass(), [
    record('DIR-A-Q1', 'Oral Communication', Q.q1, {
      languageRawGrades: { 'Oral Communication': { '1001': 88 } },
    }),
    record('DIR-B-Q2', 'Oral Communication', Q.q2, {
      isDirectEntry: true,
      languageRawGrades: { 'Oral Communication': { '1001': 91 } },
    }),
  ]);

  const updated = renameSubjectOnClass(cls, 'Oral Communication', 'Oral Communication Q2', {
    subjectUID: 'DIR-B-Q2',
  });

  const q1 = updated.importedGrades.find(g => g.quarterKey === Q.q1);
  const q2 = updated.importedGrades.find(g => g.quarterKey === Q.q2);
  assert.deepEqual(q1?.languageRawGrades, { 'Oral Communication': { '1001': 88 } });
  assert.deepEqual(q2?.languageRawGrades, { 'Oral Communication Q2': { '1001': 91 } });
});
