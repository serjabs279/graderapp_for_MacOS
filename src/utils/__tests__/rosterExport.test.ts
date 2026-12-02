import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TSEK_ROSTER_EXPORT_TYPE,
  TSEK_ROSTER_VERSION,
  buildRosterDocx,
  buildRosterFilename,
  buildRosterJson,
  buildRosterSnapshot,
  buildRosterText,
  buildTsekRosterFile,
  inspectRosterLrns,
} from '../rosterExport.ts';
import type { Project, Student } from '../../types.ts';

function makeProject(students: Student[]): Project {
  return {
    id: 'project-1',
    schoolName: 'SRPHS',
    schoolYear: '2026-2027',
    gradeLevel: 'Grade 10',
    section: 'ST. THOMAS AQUINAS',
    subject: 'TLE 10',
    teacherName: 'RICHMOND C. JABLA',
    passingGrade: 75,
    depedPolicy: '2015',
    workspace: 'JHS',
    students,
    quarters: {},
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  };
}

const JUAN: Student = {
  id: 's-1',
  lrn: '1234 5678 9012',
  name: 'DELA CRUZ, JUAN',
  sex: 'Male',
  studentNumber: '2026-001',
  status: 'Active',
};
const ANA: Student = {
  id: 's-2',
  lrn: '123456789013',
  name: 'PEÑA & SONS, MARIA',
  sex: 'Female',
  status: 'Active',
};
const MARK: Student = {
  id: 's-3',
  lrn: '123456789014',
  name: 'REYES, MARK',
  sex: 'Male',
  status: 'Transferred',
};

test('snapshot exports active learners only by default', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, ANA, MARK]));
  assert.equal(snapshot.learners.length, 2);
  assert.equal(snapshot.excludedInactiveCount, 1);
  assert.equal(snapshot.learners[0].studentName, 'DELA CRUZ, JUAN');
  assert.equal(snapshot.learners[1].studentName, 'PEÑA & SONS, MARIA');
  assert.equal(snapshot.learners[0].lrn, '123456789012');
  assert.equal(snapshot.learners[0].studentNumber, '2026-001');
  assert.equal(snapshot.learners[1].studentNumber, undefined);
});

test('snapshot includes inactive learners when asked and sorts by name', () => {
  const snapshot = buildRosterSnapshot(makeProject([MARK, ANA, JUAN]), { includeInactive: true });
  assert.equal(snapshot.learners.length, 3);
  assert.equal(snapshot.excludedInactiveCount, 0);
  assert.deepEqual(
    snapshot.learners.map(learner => learner.studentName),
    ['DELA CRUZ, JUAN', 'PEÑA & SONS, MARIA', 'REYES, MARK']
  );
  assert.equal(snapshot.learners[2].status, 'Transferred');
});

test('inspectRosterLrns accepts a clean roster', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, ANA]));
  const report = inspectRosterLrns(snapshot.learners);
  assert.equal(report.isClean, true);
  assert.equal(report.validCount, 2);
  assert.equal(report.issues.length, 0);
});

test('inspectRosterLrns flags missing, malformed, and duplicate LRNs', () => {
  const project = makeProject([
    { id: 'a', lrn: '', name: 'NO LRN', sex: 'Male', status: 'Active' },
    { id: 'b', lrn: '12345', name: 'SHORT LRN', sex: 'Female', status: 'Active' },
    { id: 'c', lrn: '123456789012', name: 'FIRST TWIN', sex: 'Male', status: 'Active' },
    { id: 'd', lrn: '123456789012', name: 'SECOND TWIN', sex: 'Female', status: 'Active' },
  ]);
  const report = inspectRosterLrns(buildRosterSnapshot(project).learners);
  assert.equal(report.isClean, false);
  assert.equal(report.validCount, 0);
  assert.deepEqual(
    report.issues.map(issue => `${issue.kind}:${issue.studentName}`).sort(),
    [
      'missing:NO LRN',
      'format:SHORT LRN',
      'duplicate:FIRST TWIN',
      'duplicate:SECOND TWIN',
    ].sort()
  );
});

test('JSON export carries TSEK metadata and learner fields', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, ANA]));
  const parsed = JSON.parse(buildRosterJson(snapshot));
  assert.equal(parsed.exportType, TSEK_ROSTER_EXPORT_TYPE);
  assert.equal(parsed.exportType, 'SRPHS_CLASS_ROSTER');
  assert.equal(parsed.version, TSEK_ROSTER_VERSION);
  assert.equal(parsed.schoolYear, '2026-2027');
  assert.equal(parsed.gradeLevel, 'Grade 10');
  assert.equal(parsed.section, 'ST. THOMAS AQUINAS');
  assert.equal(parsed.workspace, 'JHS');
  assert.equal(parsed.learnerCount, 2);
  assert.equal(parsed.learners[0].lrn, '123456789012');
  assert.equal(parsed.learners[0].status, 'Active');
  assert.equal(parsed.learners[0].studentNumber, '2026-001');
  assert.ok(parsed.source.includes('SRPHSI Grade App'));
  assert.equal('studentNumber' in parsed.learners[1], false);
});

test('workspace falls back to grade level for seeded and legacy projects', () => {
  const legacy = buildRosterSnapshot({ ...makeProject([JUAN]), workspace: undefined, gradeLevel: 'Grade 11' });
  assert.equal(legacy.workspace, 'SHS');
  assert.equal(JSON.parse(buildRosterJson(legacy)).workspace, 'SHS');

  const seeded = buildRosterSnapshot({ ...makeProject([JUAN]), workspace: undefined });
  assert.equal(seeded.workspace, 'JHS');
});

test('buildTsekRosterFile copies learners instead of aliasing the snapshot', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN]));
  const file = buildTsekRosterFile(snapshot);
  file.learners[0].studentName = 'CHANGED';
  assert.equal(snapshot.learners[0].studentName, 'DELA CRUZ, JUAN');
});

test('text export is three tab-separated columns for active learners', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, ANA, MARK]));
  const output = buildRosterText(snapshot);
  const lines = output.split('\r\n').filter(Boolean);
  assert.equal(lines[0], 'LRN\tComplete Name\tSex');
  assert.deepEqual(lines.slice(1), [
    '123456789012\tDELA CRUZ, JUAN\tMale',
    '123456789013\tPEÑA & SONS, MARIA\tFemale',
  ]);
});

test('text export omits transferred and dropped learners even when included', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, MARK]), { includeInactive: true });
  const output = buildRosterText(snapshot);
  assert.ok(output.includes('DELA CRUZ, JUAN'));
  assert.equal(output.includes('REYES, MARK'), false);
});

test('Word export is a valid stored ZIP with the expected parts', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN, ANA]));
  const bytes = buildRosterDocx(snapshot);
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  assert.deepEqual(Array.from(bytes.slice(bytes.length - 22, bytes.length - 18)), [0x50, 0x4b, 0x05, 0x06]);

  const text = new TextDecoder('utf-8').decode(bytes);
  assert.ok(text.includes('[Content_Types].xml'));
  assert.ok(text.includes('_rels/.rels'));
  assert.ok(text.includes('word/document.xml'));
  assert.ok(text.includes('CLASS ROSTER'));
  assert.ok(text.includes('LEARNER NAME'));
  assert.ok(text.includes('PEÑA &amp; SONS, MARIA'));
  assert.ok(text.includes('123456789012'));
});

test('Word export renders an empty-state row for an empty roster', () => {
  const snapshot = buildRosterSnapshot(makeProject([]));
  const text = new TextDecoder('utf-8').decode(buildRosterDocx(snapshot));
  assert.ok(text.includes('No learners in this export.'));
});

test('filename is safe for every export format', () => {
  const snapshot = buildRosterSnapshot(makeProject([JUAN]));
  assert.equal(buildRosterFilename(snapshot, 'json'), 'Roster_Grade-10-ST-THOMAS-AQUINAS_SY2026-2027.json');
  assert.equal(buildRosterFilename(snapshot, 'docx'), 'Roster_Grade-10-ST-THOMAS-AQUINAS_SY2026-2027.docx');
  assert.equal(buildRosterFilename(snapshot, 'txt'), 'Roster_Grade-10-ST-THOMAS-AQUINAS_SY2026-2027.txt');
});
