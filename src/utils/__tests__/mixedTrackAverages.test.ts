import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass, AdviserStudent, ImportedSubjectGrades } from '../../types.ts';
import {
  buildGradeMatrix,
  createDefaultAdviserClass,
  getQuarterHonors,
  getQuarterKeys,
  getQuarterScopeKeys,
  getQuarterTrackedSubjects,
  isQuarterComplete,
} from '../adviserUtils.ts';

const Q = getQuarterKeys('SHS');
const [Q1, Q2, Q3, Q4] = Q;

function allQuarters(grade: number): Record<string, number> {
  return { [Q1]: grade, [Q2]: grade, [Q3]: grade, [Q4]: grade };
}

/**
 * Grades are keyed "Subject|LRN" and may omit a quarter (partial encoding) or
 * the learner entirely (subject not taken, e.g. ICT for a HUMSS learner).
 */
function makeClass(
  workspace: 'JHS' | 'SHS',
  students: AdviserStudent[],
  subjects: string[],
  grades: Record<string, Record<string, number>>
): AdviserClass {
  const cls = createDefaultAdviserClass(
    '2026-2027',
    workspace === 'SHS' ? 'Grade 11' : 'Grade 8',
    'Rizal',
    workspace
  );
  cls.students = students;
  cls.subjectOrder = [...subjects];
  cls.importedGrades = [];
  subjects.forEach((subject, sIdx) => {
    Q.forEach(qk => {
      const map: Record<string, number> = {};
      students.forEach(st => {
        const g = grades[`${subject}|${st.lrn}`]?.[qk];
        if (g !== undefined) map[st.lrn] = g;
      });
      cls.importedGrades.push({
        subjectUID: `UID-${sIdx}`,
        subjectName: subject,
        quarterKey: qk,
        isLanguageGroup: false,
        grades: map,
        isLocked: false,
        importedAt: '',
      } satisfies ImportedSubjectGrades);
    });
  });
  return cls;
}

const A: AdviserStudent = { lrn: '1001', name: 'A TVL', sex: 'Male' };
const B: AdviserStudent = { lrn: '1002', name: 'B HUMSS', sex: 'Female' };
const C: AdviserStudent = { lrn: '1003', name: 'C HUMSS', sex: 'Female' };

test('SHS mixed tracks: each learner divides by his own subjects only', () => {
  const cls = makeClass('SHS', [A, B, C], ['English', 'Math', 'ICT'], {
    'English|1001': allQuarters(88),
    'Math|1001': allQuarters(90),
    'ICT|1001': allQuarters(92),
    'English|1002': allQuarters(88),
    'Math|1002': allQuarters(90),
    'English|1003': allQuarters(88),
    'Math|1003': allQuarters(90),
  });

  const matrix = buildGradeMatrix(cls);
  const a = matrix.find(r => r.lrn === '1001')!;
  const b = matrix.find(r => r.lrn === '1002')!;
  const c = matrix.find(r => r.lrn === '1003')!;

  // TVL learner: 11 subjects in a real section means divide by 11, not by the
  // section-wide union. Here that is three subjects instead of two.
  assert.equal(a.generalAverage, 90);
  assert.equal(b.generalAverage, 89);
  assert.equal(c.generalAverage, 89);
  assert.deepEqual(a.pendingSubjects, []);
  assert.deepEqual(b.pendingSubjects, []);

  assert.equal(a.rank, 1);
  assert.equal(b.rank, 2);
  assert.equal(c.rank, 2);
  assert.equal(a.honorsLabel, 'With Honors');
  assert.equal(b.honorsLabel, null);
  assert.equal(a.promotionStatus, 'Promoted');
  assert.equal(b.promotionStatus, 'Promoted');
});

test('a learner with one extra subject divides by his own larger count', () => {
  const cls = makeClass('SHS', [A, B], ['English', 'Math', 'ICT', 'Research Capstone'], {
    'English|1001': allQuarters(90),
    'Math|1001': allQuarters(90),
    'ICT|1001': allQuarters(90),
    'Research Capstone|1001': allQuarters(100),
    'English|1002': allQuarters(90),
    'Math|1002': allQuarters(90),
    'ICT|1002': allQuarters(90),
  });

  const matrix = buildGradeMatrix(cls);
  assert.equal(matrix.find(r => r.lrn === '1001')!.generalAverage, 92.5);
  assert.equal(matrix.find(r => r.lrn === '1002')!.generalAverage, 90);
});

test('a partial own subject stays out of the mean but is listed as pending', () => {
  const cls = makeClass('SHS', [A, B], ['English', 'Math'], {
    'English|1001': allQuarters(90),
    'Math|1001': allQuarters(90),
    'English|1002': allQuarters(95),
    'Math|1002': { [Q1]: 80 },
  });

  const matrix = buildGradeMatrix(cls);
  const b = matrix.find(r => r.lrn === '1002')!;

  // The average never says "Incomplete": it covers the completed subject and
  // flags Math as pending until its final is complete.
  assert.equal(b.generalAverage, 95);
  assert.deepEqual(b.pendingSubjects, ['Math']);
  assert.equal(b.honorsLabel, null);
  assert.equal(b.promotionStatus, 'To be Finalized');
  // A provisional average never outranks a finished record.
  assert.equal(b.rank, undefined);
});

test('quarter awards ignore subjects only section-mates take', () => {
  const cls = makeClass('SHS', [A, B], ['English', 'Math', 'ICT'], {
    'English|1001': allQuarters(90),
    'Math|1001': allQuarters(90),
    'ICT|1001': allQuarters(92),
    'English|1002': allQuarters(93),
    'Math|1002': allQuarters(93),
  });

  const matrix = buildGradeMatrix(cls);
  const a = matrix.find(r => r.lrn === '1001')!;
  const b = matrix.find(r => r.lrn === '1002')!;

  assert.equal(isQuarterComplete(a, Q2, 'SHS'), true);
  assert.equal(isQuarterComplete(b, Q2, 'SHS'), true);

  const honors = getQuarterHonors(b, Q2, cls.honorsCriteria);
  assert.equal(honors.average, 93);
  assert.equal(honors.gradedSubjects, 2);

  // The learner who takes ICT becomes incomplete when his ICT grade is missing.
  const ictQ2 = cls.importedGrades.find(g => g.subjectName === 'ICT' && g.quarterKey === Q2)!;
  delete ictQ2.grades['1001'];
  const updated = buildGradeMatrix(cls);
  assert.equal(isQuarterComplete(updated.find(r => r.lrn === '1001')!, Q2, 'SHS'), false);
  assert.equal(isQuarterComplete(updated.find(r => r.lrn === '1002')!, Q2, 'SHS'), true);
});

test('SHS quarter scope is the semester, so first-semester subjects do not block Q3', () => {
  assert.deepEqual(getQuarterScopeKeys('SHS', Q1), [Q1, Q2]);
  assert.deepEqual(getQuarterScopeKeys('SHS', Q3), [Q3, Q4]);
  assert.deepEqual(getQuarterScopeKeys('JHS', Q3), [Q1, Q2, Q3, Q4]);

  const cls = makeClass('SHS', [A], ['Gen Math', 'Research'], {
    'Gen Math|1001': { [Q1]: 90, [Q2]: 90 },
    'Research|1001': { [Q3]: 88, [Q4]: 88 },
  });

  const a = buildGradeMatrix(cls).find(r => r.lrn === '1001')!;
  assert.equal(isQuarterComplete(a, Q3, 'SHS'), true);
  assert.equal(isQuarterComplete(a, Q1, 'SHS'), true);

  const tracked = getQuarterTrackedSubjects(buildGradeMatrix(cls), Q3);
  assert.equal(tracked.has('Research'), true);
  assert.equal(tracked.has('Gen Math'), false);
});

test('JHS keeps the strict rule: every class subject must be complete', () => {
  const e: AdviserStudent = { lrn: '2001', name: 'E JHS', sex: 'Male' };
  const f: AdviserStudent = { lrn: '2002', name: 'F JHS', sex: 'Female' };

  // E is missing Math entirely; JHS has no tracked subjects, so that must still
  // block his average rather than silently dropping the subject.
  const cls = makeClass('JHS', [e, f], ['English', 'Math'], {
    'English|2001': allQuarters(90),
    'English|2002': allQuarters(90),
    'Math|2002': allQuarters(90),
  });

  const matrix = buildGradeMatrix(cls);
  const rowE = matrix.find(r => r.lrn === '2001')!;
  const rowF = matrix.find(r => r.lrn === '2002')!;

  assert.equal(rowE.generalAverage, null);
  assert.deepEqual(rowE.pendingSubjects, ['Math']);
  assert.equal(rowE.promotionStatus, 'To be Finalized');

  assert.equal(rowF.generalAverage, 90);
  assert.deepEqual(rowF.pendingSubjects, []);
  assert.equal(rowF.promotionStatus, 'Promoted');
});

test('a learner with no grades at all has no average and no pending list', () => {
  const cls = makeClass('SHS', [A], ['English'], {});
  const row = buildGradeMatrix(cls)[0];
  assert.equal(row.generalAverage, null);
  assert.deepEqual(row.pendingSubjects, []);
  assert.equal(row.promotionStatus, 'To be Finalized');
});
