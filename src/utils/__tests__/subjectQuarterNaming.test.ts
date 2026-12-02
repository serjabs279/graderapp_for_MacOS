import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareGradeSets,
  findQuarterRecord,
  resolveCanonicalSubjectName,
  resolveQuarterAnchor,
  type QuarterSubjectRef,
} from '../adviser/subjectQuarterNaming.ts';

const QUARTERS = ['1st Quarter', '2nd Quarter', '3rd Quarter', '4th Quarter'];

const rec = (
  subjectUID: string,
  subjectName: string,
  quarterKey: string,
  isLanguageGroup = false
): QuarterSubjectRef => ({ subjectUID, subjectName, quarterKey, isLanguageGroup });

test('semestral: 2nd Quarter follows the 1st Quarter name', () => {
  const records = [rec('UID-1', 'Oral Communication', '1st Quarter')];
  const result = resolveCanonicalSubjectName(
    rec('UID-1', 'Oral Comm (renamed)', '2nd Quarter'),
    records,
    QUARTERS,
    'One Semester'
  );
  assert.equal(result.name, 'Oral Communication');
  assert.equal(result.anchor?.quarterKey, '1st Quarter');
});

test('semestral: 4th Quarter follows the 3rd Quarter name, not the 1st', () => {
  const records = [
    rec('UID-SEM1', 'General Mathematics', '1st Quarter'),
    rec('UID-SEM2', 'Statistics and Probability', '3rd Quarter'),
  ];
  const result = resolveCanonicalSubjectName(
    rec('UID-SEM2', 'Stats (renamed)', '4th Quarter'),
    records,
    QUARTERS,
    'One Semester'
  );
  assert.equal(result.name, 'Statistics and Probability');
  assert.equal(result.anchor?.quarterKey, '3rd Quarter');
});

test('semestral: 3rd Quarter starts a new semester and is not anchored to Q1', () => {
  const records = [rec('UID-1', 'General Mathematics', '1st Quarter')];
  const result = resolveCanonicalSubjectName(
    rec('UID-1', 'Statistics and Probability', '3rd Quarter'),
    records,
    QUARTERS,
    'One Semester'
  );
  assert.equal(result.name, 'Statistics and Probability');
  assert.equal(result.anchor, null);
});

test('whole year: every quarter follows the 1st Quarter name', () => {
  const records = [rec('UID-WY', 'Practical Research 1', '1st Quarter')];
  for (const quarter of ['2nd Quarter', '3rd Quarter', '4th Quarter']) {
    const result = resolveCanonicalSubjectName(
      rec('UID-WY', `Research (${quarter})`, quarter),
      records,
      QUARTERS,
      'Whole Year'
    );
    assert.equal(result.name, 'Practical Research 1', quarter);
    assert.equal(result.anchor?.quarterKey, '1st Quarter', quarter);
  }
});

test('unknown duration: Q4 prefers Q3 when no Q2 upload exists', () => {
  const records = [
    rec('UID-1', 'Subject A', '1st Quarter'),
    rec('UID-1', 'Subject B', '3rd Quarter'),
  ];
  const anchor = resolveQuarterAnchor(rec('UID-1', 'Subject C', '4th Quarter'), records, QUARTERS);
  assert.equal(anchor?.quarterKey, '3rd Quarter');
});

test('unknown duration: Q4 prefers Q1 when the subject also appears in Q2', () => {
  const records = [
    rec('UID-1', 'Subject A', '1st Quarter'),
    rec('UID-1', 'Subject B', '2nd Quarter'),
    rec('UID-1', 'Subject C', '3rd Quarter'),
  ];
  const anchor = resolveQuarterAnchor(rec('UID-1', 'Subject D', '4th Quarter'), records, QUARTERS);
  assert.equal(anchor?.quarterKey, '1st Quarter');
});

test('different subject UIDs are never merged', () => {
  const records = [rec('UID-A', 'English', '1st Quarter')];
  const result = resolveCanonicalSubjectName(
    rec('UID-B', 'Filipino', '2nd Quarter'),
    records,
    QUARTERS,
    'Whole Year'
  );
  assert.equal(result.name, 'Filipino');
  assert.equal(result.anchor, null);
});

test('legacy N/A UIDs fall back to a normalized name match', () => {
  const records = [rec('N/A', 'Mathematics 7', '1st Quarter')];
  const result = resolveCanonicalSubjectName(
    rec('N/A', 'MATHEMATICS-7', '2nd Quarter'),
    records,
    QUARTERS,
    'Whole Year'
  );
  assert.equal(result.name, 'Mathematics 7');
});

test('composite groups anchor through their synthetic UID', () => {
  const records = [rec('GRP-A-B', 'Languages', '3rd Quarter', true)];
  const result = resolveCanonicalSubjectName(
    rec('GRP-A-B', 'Languages (old export)', '4th Quarter', true),
    records,
    QUARTERS,
    'One Semester'
  );
  assert.equal(result.name, 'Languages');
});

test('findQuarterRecord detects a same-quarter duplicate by UID or name', () => {
  const records = [
    rec('UID-1', 'Oral Communication', '1st Quarter'),
    rec('N/A', 'Filipino', '2nd Quarter'),
  ];
  assert.ok(findQuarterRecord(rec('UID-1', 'Renamed', '1st Quarter'), records));
  assert.ok(findQuarterRecord(rec('N/A', 'filipino', '2nd Quarter'), records));
  // A recreated subject with a fresh UID but the same name is still a duplicate.
  assert.ok(findQuarterRecord(rec('UID-NEW', 'Oral Communication', '1st Quarter'), records));
  assert.equal(findQuarterRecord(rec('UID-1', 'Oral Communication', '3rd Quarter'), records), undefined);
});

test('compareGradeSets separates changed, missing, and new learners', () => {
  const comparison = compareGradeSets(
    { '001': 88, '002': 90, '003': 91 },
    { '001': 88, '002': 95, '004': 87 }
  );
  assert.equal(comparison.unchanged, 1);
  assert.deepEqual(comparison.changed, [{ lrn: '002', before: 90, after: 95 }]);
  assert.deepEqual(comparison.onlyInExisting, [{ lrn: '003', before: 91 }]);
  assert.deepEqual(comparison.onlyInIncoming, [{ lrn: '004', after: 87 }]);
  assert.equal(comparison.identical, false);
});

test('compareGradeSets reports identical uploads', () => {
  const comparison = compareGradeSets({ '001': 88 }, { '001': 88 });
  assert.equal(comparison.identical, true);
  assert.equal(comparison.unchanged, 1);
});
