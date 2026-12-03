import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass, AdviserStudent, ImportedSubjectGrades } from '../../types.ts';
import {
  buildGradeMatrix,
  createDefaultAdviserClass,
  getQuarterKeys,
  resolveLanguageComponentKey,
} from '../adviserUtils.ts';

const [Q1, Q2] = getQuarterKeys('SHS');

const A: AdviserStudent = { lrn: '222222222222', name: 'A Learner', sex: 'Female' };

function compositeRecord(
  quarterKey: string,
  raw: Record<string, Record<string, number>>,
  composite: number
): ImportedSubjectGrades {
  return {
    subjectUID: `GRP-${quarterKey}`,
    subjectName: 'Languages',
    quarterKey,
    isLanguageGroup: true,
    grades: { [A.lrn]: composite },
    languageRawGrades: raw,
    isLocked: false,
    importedAt: '',
  } satisfies ImportedSubjectGrades;
}

function makeClass(importedGrades: ImportedSubjectGrades[]): AdviserClass {
  const cls = createDefaultAdviserClass('2026-2027', 'Grade 11', 'Rizal', 'SHS');
  cls.students = [A];
  cls.subjectOrder = [];
  cls.importedGrades = importedGrades;
  return cls;
}

test('component keys accept case, spacing and grade-level suffixes', () => {
  const raw = {
    'English 11': { '1': 90 },
    'FILIPINO': { '1': 84 },
    'Music/Arts': { '1': 88 },
    'PE & Health': { '1': 92 },
  };
  assert.equal(resolveLanguageComponentKey(raw, 'English'), 'English 11');
  assert.equal(resolveLanguageComponentKey(raw, 'Filipino'), 'FILIPINO');
  assert.equal(resolveLanguageComponentKey(raw, 'Music & Arts'), 'Music/Arts');
  assert.equal(resolveLanguageComponentKey(raw, 'PE/Health'), 'PE & Health');
  assert.equal(resolveLanguageComponentKey(raw, 'Science'), null);
  assert.equal(resolveLanguageComponentKey(undefined, 'English'), null);
});

test('a suffixed component file still fills the Filipino column in later quarters', () => {
  const fileRaw = { English: { [A.lrn]: 90 }, Filipino: { [A.lrn]: 84 } };
  const cls = makeClass([
    compositeRecord(Q1, fileRaw, 87),
    // Import accepts "Filipino 11" for the Filipino component, so the stored
    // raw key carries the file's own title instead of the configured name.
    compositeRecord(Q2, { English: { [A.lrn]: 91 }, 'Filipino 11': { [A.lrn]: 85 } }, 88),
  ]);

  const languages = buildGradeMatrix(cls)[0].subjects.find(s => s.subjectName === 'Languages')!;

  assert.equal(languages.quarters[Q1], 87);
  assert.equal(languages.quarters[Q2], 88);
  assert.equal(languages.languageQuarters?.['English']?.[Q2], 91);
  assert.equal(languages.languageQuarters?.['Filipino']?.[Q2], 85);
});

test('component grades tolerate LRNs stored with spaces or dashes', () => {
  const cls = makeClass([
    compositeRecord(Q1, { English: { '2222-2222-2222': 91 }, Filipino: { '222 222 222 222': 85 } }, 88),
  ]);

  const languages = buildGradeMatrix(cls)[0].subjects.find(s => s.subjectName === 'Languages')!;

  assert.equal(languages.languageQuarters?.['English']?.[Q1], 91);
  assert.equal(languages.languageQuarters?.['Filipino']?.[Q1], 85);
  assert.equal(languages.quarters[Q1], 88);
});

test('a component missing from the file leaves the composite on the remaining component', () => {
  const cls = makeClass([
    compositeRecord(Q2, { English: { [A.lrn]: 91 } }, 91),
  ]);

  const languages = buildGradeMatrix(cls)[0].subjects.find(s => s.subjectName === 'Languages')!;

  assert.equal(languages.languageQuarters?.['Filipino']?.[Q2], null);
  assert.equal(languages.quarters[Q2], 91);
});

test('language grades are reported as whole numbers', () => {
  const cls = makeClass([
    compositeRecord(Q1, { English: { [A.lrn]: 90.5 }, 'Filipino 11': { [A.lrn]: 84.5 } }, 87.5),
    compositeRecord(Q2, { English: { [A.lrn]: 88 }, Filipino: { [A.lrn]: 84 } }, 86),
  ]);

  const languages = buildGradeMatrix(cls)[0].subjects.find(s => s.subjectName === 'Languages')!;

  // 90.5 → 91, 84.5 → 85, composite (91 + 85) / 2 = 88.
  assert.equal(languages.languageQuarters?.['English']?.[Q1], 91);
  assert.equal(languages.languageQuarters?.['Filipino']?.[Q1], 85);
  assert.equal(languages.quarters[Q1], 88);
  assert.equal(languages.quarters[Q2], 86);
  // Semester final (88 + 86) / 2 = 87, whole.
  assert.equal(languages.finalGrade, 87);
  Object.values(languages.quarters).forEach(v => {
    assert.ok(v === null || Number.isInteger(v), `expected whole number, got ${v}`);
  });
});
