import { APP_VERSION, Student } from '../types';
import { normalizeLrn } from './tsekScoresImport';

/**
 * Exports the class roster in the formats TSEK and teachers need.
 *
 * Design rules:
 * - The gradebook roster is the single source of truth. Active learners are
 *   exported by default; transferred/dropped learners are opt-in and keep
 *   their status so TSEK can ignore them.
 * - TSEK matches learners by LRN only, so the JSON export is blocked when an
 *   included learner has a missing, malformed, or duplicated LRN.
 * - The JSON mirrors TSEK's own SRPHS_EXAM_SCORES conventions (camelCase,
 *   exportType + version) so TSEK can recognise the file type outright.
 */

export const TSEK_ROSTER_EXPORT_TYPE = 'SRPHS_CLASS_ROSTER';
export const TSEK_ROSTER_VERSION = '1.0';

export type RosterExportFormat = 'json' | 'docx' | 'txt';

export interface RosterLearner {
  lrn: string;
  studentName: string;
  sex: 'Male' | 'Female';
  status: 'Active' | 'Dropped' | 'Transferred';
  studentNumber?: string;
}

export interface RosterExportSnapshot {
  schoolName: string;
  schoolYear: string;
  gradeLevel: string;
  section: string;
  teacherName: string;
  workspace: 'JHS' | 'SHS' | '';
  generatedAt: string;
  learners: RosterLearner[];
  excludedInactiveCount: number;
}

export interface RosterExportOptions {
  includeInactive?: boolean;
}

export type RosterLrnIssueKind = 'missing' | 'format' | 'duplicate';

export interface RosterLrnIssue {
  studentName: string;
  lrn: string;
  kind: RosterLrnIssueKind;
}

export interface RosterLrnReport {
  issues: RosterLrnIssue[];
  validCount: number;
  isClean: boolean;
}

const LRN_PATTERN = /^\d{12}$/;

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function studentStatus(student: Student): RosterLearner['status'] {
  return student.status === 'Dropped' || student.status === 'Transferred' ? student.status : 'Active';
}

/** Seeded and legacy projects predate the workspace flag; grade level decides. */
function resolveWorkspace(project: { workspace?: 'JHS' | 'SHS'; gradeLevel: string }): 'JHS' | 'SHS' {
  if (project.workspace === 'SHS' || project.workspace === 'JHS') return project.workspace;
  return /grade\s*1[12]/i.test(text(project.gradeLevel)) ? 'SHS' : 'JHS';
}

/** Builds the export snapshot for a project's roster. */
export function buildRosterSnapshot(
  project: {
    schoolName: string;
    schoolYear: string;
    gradeLevel: string;
    section: string;
    teacherName: string;
    workspace?: 'JHS' | 'SHS';
    students: Student[];
  },
  options: RosterExportOptions = {}
): RosterExportSnapshot {
  const all = project.students.map(student => {
    const learner: RosterLearner = {
      lrn: normalizeLrn(student.lrn),
      studentName: text(student.name),
      sex: student.sex === 'Female' ? 'Female' : 'Male',
      status: studentStatus(student),
    };
    const number = text(student.studentNumber);
    if (number) learner.studentNumber = number;
    return learner;
  });

  const included = options.includeInactive
    ? all
    : all.filter(learner => learner.status === 'Active');

  included.sort((a, b) => a.studentName.localeCompare(b.studentName));

  return {
    schoolName: text(project.schoolName),
    schoolYear: text(project.schoolYear),
    gradeLevel: text(project.gradeLevel),
    section: text(project.section),
    teacherName: text(project.teacherName),
    workspace: resolveWorkspace(project),
    generatedAt: new Date().toISOString(),
    learners: included,
    excludedInactiveCount: all.length - included.length,
  };
}

/**
 * Checks the LRNs that TSEK will match on. Any issue means a learner would be
 * rejected or silently mixed up on the TSEK side.
 */
export function inspectRosterLrns(learners: RosterLearner[]): RosterLrnReport {
  const counts = new Map<string, number>();
  learners.forEach(learner => {
    if (learner.lrn) counts.set(learner.lrn, (counts.get(learner.lrn) ?? 0) + 1);
  });

  const issues: RosterLrnIssue[] = [];
  const seen = new Set<string>();
  let validCount = 0;

  learners.forEach(learner => {
    const base = { studentName: learner.studentName || 'Unnamed learner', lrn: learner.lrn };
    if (!learner.lrn) {
      issues.push({ ...base, kind: 'missing' });
      return;
    }
    if (!LRN_PATTERN.test(learner.lrn)) {
      issues.push({ ...base, kind: 'format' });
      return;
    }
    if ((counts.get(learner.lrn) ?? 0) > 1) {
      // Report each LRN once, but point at every learner that shares it.
      if (!seen.has(learner.lrn)) {
        seen.add(learner.lrn);
        learners
          .filter(other => other.lrn === learner.lrn)
          .forEach(other =>
            issues.push({
              studentName: other.studentName || 'Unnamed learner',
              lrn: other.lrn,
              kind: 'duplicate',
            })
          );
      }
      return;
    }
    validCount += 1;
  });

  return { issues, validCount, isClean: issues.length === 0 };
}

/** Serialisable TSEK roster file (SRPHS_CLASS_ROSTER v1.0). */
export interface TsekRosterFile {
  version: string;
  exportType: typeof TSEK_ROSTER_EXPORT_TYPE;
  exportTimestamp: string;
  source: string;
  schoolName: string;
  workspace: 'JHS' | 'SHS' | '';
  schoolYear: string;
  gradeLevel: string;
  section: string;
  teacherName: string;
  learnerCount: number;
  learners: RosterLearner[];
}

export function buildTsekRosterFile(snapshot: RosterExportSnapshot): TsekRosterFile {
  return {
    version: TSEK_ROSTER_VERSION,
    exportType: TSEK_ROSTER_EXPORT_TYPE,
    exportTimestamp: snapshot.generatedAt,
    source: `SRPHSI Grade App ${APP_VERSION}`,
    schoolName: snapshot.schoolName,
    workspace: snapshot.workspace,
    schoolYear: snapshot.schoolYear,
    gradeLevel: snapshot.gradeLevel,
    section: snapshot.section,
    teacherName: snapshot.teacherName,
    learnerCount: snapshot.learners.length,
    learners: snapshot.learners.map(learner => ({ ...learner })),
  };
}

export function buildRosterJson(snapshot: RosterExportSnapshot): string {
  return `${JSON.stringify(buildTsekRosterFile(snapshot), null, 2)}\n`;
}

function stamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-PH', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

/**
 * Plain-text roster for TSEK: a header row plus one tab-separated line per
 * active learner (LRN, Complete Name, Sex). Transferred and dropped learners
 * are left out because the three-column layout carries no status for the
 * importing app to filter on.
 */
export function buildRosterText(snapshot: RosterExportSnapshot): string {
  const lines = ['LRN\tComplete Name\tSex'];
  snapshot.learners
    .filter(learner => learner.status === 'Active')
    .forEach(learner => {
      lines.push(`${learner.lrn}\t${learner.studentName}\t${learner.sex}`);
    });
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// Word (.docx) writer
//
// A .docx is a ZIP of XML parts. Entries are stored uncompressed so the file
// can be built without a compression dependency; a roster is only a few KB.
// The markup uses explicit run formatting, so no styles part is required.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function buildStoredZip(entries: ZipEntry[], modified: Date): Uint8Array {
  const encoder = new TextEncoder();
  const dosTime =
    (modified.getHours() << 11) | (modified.getMinutes() << 5) | Math.floor(modified.getSeconds() / 2);
  const dosDate =
    (((modified.getFullYear() - 1980) & 0x7f) << 9) |
    ((modified.getMonth() + 1) << 5) |
    modified.getDate();

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  entries.forEach(entry => {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, entry.data);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  });

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  [...localParts, ...centralParts, eocd].forEach(part => {
    output.set(part, cursor);
    cursor += part.length;
  });
  return output;
}

function xmlEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface RunOptions {
  bold?: boolean;
  italic?: boolean;
  size?: number; // half-points
}

function runXml(value: string, options: RunOptions = {}): string {
  const size = options.size ?? 20;
  return (
    '<w:r><w:rPr>' +
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>' +
    (options.bold ? '<w:b/>' : '') +
    (options.italic ? '<w:i/>' : '') +
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` +
    '</w:rPr>' +
    `<w:t xml:space="preserve">${xmlEscape(value)}</w:t>` +
    '</w:r>'
  );
}

function paragraphXml(runs: string, options: { align?: 'left' | 'center'; after?: number } = {}): string {
  return (
    '<w:p><w:pPr>' +
    `<w:spacing w:before="0" w:after="${options.after ?? 0}"/>` +
    `<w:jc w:val="${options.align ?? 'left'}"/>` +
    '</w:pPr>' +
    runs +
    '</w:p>'
  );
}

interface CellOptions {
  width: number;
  bold?: boolean;
  fill?: string;
  align?: 'left' | 'center';
}

function cellXml(value: string, options: CellOptions): string {
  return (
    '<w:tc><w:tcPr>' +
    `<w:tcW w:w="${options.width}" w:type="dxa"/>` +
    (options.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${options.fill}"/>` : '') +
    '<w:vAlign w:val="center"/>' +
    '</w:tcPr>' +
    paragraphXml(runXml(value, { bold: options.bold, size: 18 }), { align: options.align ?? 'left' }) +
    '</w:tc>'
  );
}

const TABLE_BORDERS =
  '<w:tblBorders>' +
  ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`)
    .join('') +
  '</w:tblBorders>';

function documentXml(snapshot: RosterExportSnapshot): string {
  const columns: { key: string; label: string; width: number; align?: 'center' }[] = [
    { key: 'index', label: '#', width: 500, align: 'center' },
    { key: 'lrn', label: 'LRN', width: 1900 },
    { key: 'name', label: 'LEARNER NAME', width: 4200 },
    { key: 'sex', label: 'SEX', width: 900 },
    { key: 'number', label: 'STUDENT NO.', width: 1600 },
    { key: 'status', label: 'STATUS', width: 1200 },
  ];

  const showNumber = snapshot.learners.some(learner => learner.studentNumber);
  const visibleColumns = showNumber ? columns : columns.filter(column => column.key !== 'number');

  const headerRow =
    '<w:tr><w:trPr><w:tblHeader/></w:trPr>' +
    visibleColumns
      .map(column =>
        cellXml(column.label, { width: column.width, bold: true, fill: 'EDEFF2', align: column.align })
      )
      .join('') +
    '</w:tr>';

  const bodyRows = snapshot.learners
    .map((learner, index) => {
      const values: Record<string, string> = {
        index: String(index + 1),
        lrn: learner.lrn || '(missing)',
        name: learner.studentName,
        sex: learner.sex,
        number: learner.studentNumber ?? '',
        status: learner.status,
      };
      return (
        '<w:tr>' +
        visibleColumns
          .map(column =>
            cellXml(values[column.key], { width: column.width, align: column.align })
          )
          .join('') +
        '</w:tr>'
      );
    })
    .join('');

  const emptyRow =
    snapshot.learners.length === 0
      ? `<w:tr>${cellXml('No learners in this export.', { width: 10300 })}</w:tr>`
      : '';

  const classLine = [snapshot.gradeLevel, snapshot.section].filter(Boolean).join(' - ');
  const metaLine = [
    snapshot.schoolYear ? `S.Y. ${snapshot.schoolYear}` : '',
    snapshot.teacherName ? `Teacher: ${snapshot.teacherName}` : '',
    snapshot.learners.length > 0
      ? `${snapshot.learners.length} learner(s) listed`
      : 'No learners listed',
    `Generated ${stamp(snapshot.generatedAt)}`,
  ]
    .filter(Boolean)
    .join('  |  ');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' +
    paragraphXml(runXml(snapshot.schoolName || 'School', { bold: true, size: 32 }), {
      align: 'center',
      after: 60,
    }) +
    paragraphXml(runXml('CLASS ROSTER', { bold: true, size: 24 }), { align: 'center', after: 60 }) +
    paragraphXml(runXml(classLine || 'Class', { size: 22 }), { align: 'center', after: 200 }) +
    paragraphXml(runXml(metaLine, { size: 18 }), { after: 160 }) +
    '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="fixed"/>' +
    TABLE_BORDERS +
    '<w:tblCellMar>' +
    '<w:top w:w="60" w:type="dxa"/><w:left w:w="80" w:type="dxa"/>' +
    '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="80" w:type="dxa"/>' +
    '</w:tblCellMar></w:tblPr>' +
    '<w:tblGrid>' +
    visibleColumns.map(column => `<w:gridCol w:w="${column.width}"/>`).join('') +
    '</w:tblGrid>' +
    headerRow +
    bodyRows +
    emptyRow +
    '</w:tbl>' +
    paragraphXml(runXml('', { size: 18 }), { after: 120 }) +
    paragraphXml(
      runXml(
        'LRNs are the matching key for TSEK. Verify each number against the DepEd LIS record before scanning.',
        { italic: true, size: 16 }
      ),
      { after: 0 }
    ) +
    '<w:sectPr>' +
    '<w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/>' +
    '</w:sectPr>' +
    '</w:body></w:document>'
  );
}

const CONTENT_TYPES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';

const ROOT_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

/** Builds a Word document (.docx) with the roster as a table. */
export function buildRosterDocx(snapshot: RosterExportSnapshot): Uint8Array {
  const encoder = new TextEncoder();
  const generated = new Date(snapshot.generatedAt);
  const modified = Number.isNaN(generated.getTime()) ? new Date() : generated;

  return buildStoredZip(
    [
      { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES_XML) },
      { name: '_rels/.rels', data: encoder.encode(ROOT_RELS_XML) },
      { name: 'word/document.xml', data: encoder.encode(documentXml(snapshot)) },
    ],
    modified
  );
}

function filePart(value: string): string {
  return (
    value
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'Class'
  );
}

export function buildRosterFilename(snapshot: RosterExportSnapshot, format: RosterExportFormat): string {
  return `Roster_${filePart(snapshot.gradeLevel)}-${filePart(snapshot.section)}_SY${filePart(
    snapshot.schoolYear
  )}.${format}`;
}
