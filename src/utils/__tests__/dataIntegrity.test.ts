import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass, ImportedSubjectGrades, Project } from '../../types.ts';
import { createDefaultAdviserClass } from '../adviserUtils.ts';
import {
  runDataIntegrityCheck,
  storageIssuesToIntegrityIssues,
  StorageLoadIssue,
} from '../dataIntegrity.ts';

function makeProject(scores: Record<string, Record<string, number>> = {}): Project {
  return {
    id: 'proj-1',
    schoolName: 'SRPHSI',
    schoolYear: '2026-2027',
    gradeLevel: 'Grade 11',
    section: 'STEM-A',
    subject: 'General Mathematics',
    teacherName: 'Teacher',
    passingGrade: 75,
    depedPolicy: '2027',
    students: [
      { id: 's1', lrn: '123456789012', name: 'Juan Dela Cruz', sex: 'Male', status: 'Active' },
    ],
    quarters: {
      '1st Quarter': {
        assessments: [
          { id: 'a1', name: 'Quiz 1', category: 'WOW', perfectScore: 10, order: 1 },
        ],
        scores,
      },
    },
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  };
}

function makeClass(overrides: Partial<AdviserClass> = {}): AdviserClass {
  return {
    ...createDefaultAdviserClass('2026-2027', 'Grade 11', 'STEM-A', 'SHS'),
    ...overrides,
  };
}

function unlistedRecord(overrides: Partial<ImportedSubjectGrades> = {}): ImportedSubjectGrades {
  return {
    subjectUID: 'SUB-1',
    subjectName: 'English',
    quarterKey: '1st Quarter',
    isLanguageGroup: false,
    grades: { '126894130045': 88 },
    isLocked: false,
    importedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function storageIssue(overrides: Partial<StorageLoadIssue> = {}): StorageLoadIssue {
  return {
    key: 'srphs_projects_p2',
    label: 'Grading projects',
    message: 'The saved value could not be read (Unexpected token).',
    consequence: 'Class records cannot be read.',
    severity: 'critical',
    detectedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

test('clean data reports no issues', () => {
  const report = runDataIntegrityCheck([makeProject({ s1: { a1: 9 } })], []);
  assert.equal(report.totalIssues, 0);
  assert.equal(report.isHealthy, true);
});

test('a NaN score is flagged as critical corruption', () => {
  const report = runDataIntegrityCheck([makeProject({ s1: { a1: NaN } })], []);
  assert.ok(report.criticalCount >= 1);
  assert.equal(report.isHealthy, false);
  assert.ok(report.issues.some((issue) => issue.title.includes('Corrupted Score')));
});

test('unreadable saved data is folded into the report as a critical storage issue', () => {
  const report = runDataIntegrityCheck([], [], [storageIssue()]);
  assert.equal(report.criticalCount, 1);
  assert.equal(report.isHealthy, false);
  const [issue] = report.issues;
  assert.equal(issue.category, 'storage');
  assert.equal(issue.severity, 'critical');
  assert.match(issue.title, /Unreadable saved data: Grading projects/);
  assert.match(issue.fixSuggestion ?? '', /Restore a recent backup/);
});

test('unreadable minor preferences are listed as info, not corruption', () => {
  const report = runDataIntegrityCheck([], [], [
    storageIssue({
      key: 'srphs_dark_mode',
      label: 'Dark mode preference',
      severity: 'info',
      consequence: 'The setting was reset to its default value.',
    }),
  ]);
  assert.equal(report.criticalCount, 0);
  assert.equal(report.infoCount, 1);
  assert.equal(report.isHealthy, true);
});

test('an unlisted imported LRN is named from the imported file', () => {
  const cls = makeClass({
    importedGrades: [
      unlistedRecord({ studentNames: { '126894130045': 'CORTEZ, Gabriella V.' } }),
    ],
  });
  const report = runDataIntegrityCheck([], [cls]);
  const issue = report.issues.find((i) => i.title.includes('Unlisted'));
  assert.ok(issue);
  assert.match(issue.title, /CORTEZ, Gabriella V\./);
  assert.match(issue.description, /\(CORTEZ, Gabriella V\.\)/);
});

test('an unlisted LRN falls back to the teacher roster when the import has no names', () => {
  const project = makeProject({ s1: { a1: 9 } });
  project.students[0].lrn = '126894130045';
  const report = runDataIntegrityCheck([project], [makeClass({ importedGrades: [unlistedRecord()] })]);
  const issue = report.issues.find((i) => i.title.includes('Unlisted'));
  assert.ok(issue);
  assert.match(issue.description, /Juan Dela Cruz/);
  assert.match(issue.description, /General Mathematics \(Grade 11 - STEM-A\)/);
});

test('an unlisted LRN found in another advisory class names that section', () => {
  const otherClass = makeClass({
    id: '2026-2027|Grade 11|STEM-B',
    section: 'STEM-B',
    students: [{ lrn: '126894130045', name: 'SANTOS, Maria Theresa B.', sex: 'Female' }],
  });
  const report = runDataIntegrityCheck(
    [],
    [makeClass({ importedGrades: [unlistedRecord()] }), otherClass]
  );
  const issue = report.issues.find((i) => i.title.includes('Unlisted'));
  assert.ok(issue);
  assert.match(issue.description, /SANTOS, Maria Theresa B\./);
  assert.match(issue.description, /Advisory Grade 11 - STEM-B/);
});

test('storage issues get unique ids so the list renders every entry', () => {
  const issues = storageIssuesToIntegrityIssues([
    storageIssue(),
    storageIssue({ key: 'srphs_adviser_classes', label: 'Adviser Portal data' }),
  ]);
  assert.equal(issues.length, 2);
  assert.notEqual(issues[0].id, issues[1].id);
});
