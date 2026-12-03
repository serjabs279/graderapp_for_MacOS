import React, { useState, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { AdviserClass, ImportedSubjectGrades } from '../../types';
import { getQuarterKeys } from '../../utils/adviserUtils';
import { parseGradeJSON } from '../../utils/subjectGradeExport';
import { globalToast } from '../../context/ToastContext';
import ImportedSubjectSummaryModal from './ImportedSubjectSummaryModal';
import GradeCompareModal from './GradeCompareModal';
import FinalizeQuarterModal from './FinalizeQuarterModal';
import DangerConfirmModal from '../DangerConfirmModal';
import {
  Upload, FileSpreadsheet, FileCode, AlertCircle, CheckCircle2, Lock, Unlock, Trash2,
  LockKeyhole, RotateCcw
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  SubjectDuration,
  findQuarterRecord,
  resolveCanonicalSubjectName,
} from '../../utils/adviser/subjectQuarterNaming';
import {
  getBlockingQuarter,
  isQuarterFinalized,
} from '../../utils/adviser/quarterFinalization';

interface Props {
  adviserClass: AdviserClass;
}

interface ParsedImportFile {
  subjectUID: string;
  subjectName: string;
  grades: Record<string, number>;
  /** LRN → learner name as printed on the uploaded file. */
  studentNames: Record<string, string>;
  duration?: SubjectDuration;
  semester?: 'Semester 1' | 'Semester 2';
}

interface PendingComparison {
  existing: ImportedSubjectGrades;
  incoming: ImportedSubjectGrades;
  sourceLabel?: string;
  duration?: SubjectDuration;
}

export default function GradeImportPanel({ adviserClass }: Props) {
  const {
    importSubjectGrades,
    replaceSubjectGrades,
    lockSubjectGrades,
    addOverrideLogEntry,
    deleteImportedSubject,
    renameImportedSubjectRecords,
    reopenQuarter,
  } = useApp();
  const quarterKeys = getQuarterKeys(adviserClass.workspace);

  const [subjectType, setSubjectType] = useState<'languages' | 'other' | null>(null);
  // SHS only: 'auto' trusts the JSON file (or the existing quarters), otherwise the adviser decides.
  const [subjectDuration, setSubjectDuration] = useState<'auto' | SubjectDuration>('auto');

  // Per-form quarter selections
  const [otherQuarter, setOtherQuarter] = useState<string>(quarterKeys[0] || '');
  const [langQuarter, setLangQuarter] = useState<string>(quarterKeys[0] || '');

  // Form State
  const [subjectName, setSubjectName] = useState('');
  const [selectedLanguageGroup, setSelectedLanguageGroup] = useState<string>('');
  
  const [fileOne, setFileOne] = useState<File | null>(null);
  const [fileTwo, setFileTwo] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedSubjectRecord, setSelectedSubjectRecord] = useState<ImportedSubjectGrades | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<ImportedSubjectGrades | null>(null);
  const [finalizingQuarter, setFinalizingQuarter] = useState<string | null>(null);

  const fileOneRef = useRef<HTMLInputElement>(null);
  const fileTwoRef = useRef<HTMLInputElement>(null);

  // Old-vs-new comparison before an existing upload is overwritten.
  const [pendingComparison, setPendingComparison] = useState<PendingComparison | null>(null);

  const studentNames = React.useMemo(
    () => Object.fromEntries(adviserClass.students.map(s => [s.lrn, s.name])),
    [adviserClass.students]
  );


  const resetForm = () => {
    setSubjectName('');
    setFileOne(null);
    setFileTwo(null);
    setErrorMsg(null);
    // Note: successMsg is intentionally NOT cleared here so the user sees the confirmation.
    if (fileOneRef.current) fileOneRef.current.value = '';
    if (fileTwoRef.current) fileTwoRef.current.value = '';
  };

  // ── Robust Excel parser ──────────────────────────────────────────────────────
  // Reads any file produced by teacherExcelExport.ts.
  // Returns the subjectUID, subjectName, and a map of LRN → grade for the
  // requested quarter column. If quarterToFind is null, it takes the first
  // numeric grade column it can find.
  const parseExcelFile = async (
    file: File,
    quarterToFind: string | null = null
  ): Promise<ParsedImportFile> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: 'array' });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows: any[][] = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });

          console.log('[GradeImport] Raw rows from Excel:', rows);

          // ── 1. Scan info block for Subject UID / Subject Name ────────
          let subjectUID = '';
          let excelSubjectName = '';
          let dataStartIndex = -1;

          for (let i = 0; i < rows.length; i++) {
            const col0 = String(rows[i][0] ?? '').trim();
            const col1 = String(rows[i][1] ?? '').trim();

            if (col0 === 'Subject UID') subjectUID = col1;
            if (col0 === 'Subject Name') excelSubjectName = col1;
            if (col0 === 'LRN') {
              dataStartIndex = i + 1;
              break;
            }
          }

          console.log('[GradeImport] Parsed header → subjectUID:', subjectUID, '| subjectName:', excelSubjectName, '| dataStart:', dataStartIndex);

          if (!subjectUID) {
            return reject(new Error('Invalid file format: "Subject UID" row not found. Make sure you are uploading a file exported from the Teacher Gradebook.'));
          }
          if (dataStartIndex === -1) {
            return reject(new Error('Invalid file format: "LRN" header row not found.'));
          }

          // ── 2. Identify which column to use for grades ───────────────
          const headerRow = rows[dataStartIndex - 1];
          console.log('[GradeImport] Header row:', headerRow);

          let nameColIndex = 1;
          for (let c = 0; c < headerRow.length; c++) {
            const h = String(headerRow[c] ?? '').trim().toLowerCase();
            if (h === 'learner name' || h === 'student name' || h === 'name') {
              nameColIndex = c;
              break;
            }
          }

          let gradeColIndex = -1;

          if (quarterToFind) {
            // Exact match first
            for (let c = 0; c < headerRow.length; c++) {
              if (String(headerRow[c]).trim() === quarterToFind) {
                gradeColIndex = c;
                break;
              }
            }
            // Soft match (e.g. "1st" inside "1st Quarter")
            if (gradeColIndex === -1) {
              for (let c = 0; c < headerRow.length; c++) {
                const h = String(headerRow[c]).trim();
                if (h.includes(quarterToFind) || quarterToFind.includes(h)) {
                  gradeColIndex = c;
                  break;
                }
              }
            }
          }

          // Fallback: first non-LRN, non-name column that contains a number somewhere
          if (gradeColIndex === -1) {
            for (let c = 2; c < headerRow.length; c++) {
              const h = String(headerRow[c]).trim();
              if (h && h !== 'Remarks' && h !== 'Student Name') {
                gradeColIndex = c;
                break;
              }
            }
          }

          console.log('[GradeImport] Using grade column index:', gradeColIndex, '→', headerRow[gradeColIndex]);

          if (gradeColIndex === -1) {
            return reject(new Error('Could not find a grade column in the Excel file. Make sure the exported file contains quarter grade columns.'));
          }

          // ── 3. Read LRN → grade pairs ────────────────────────────────
          const grades: Record<string, number> = {};
          const studentNames: Record<string, string> = {};
          for (let i = dataStartIndex; i < rows.length; i++) {
            const row = rows[i];
            const rawLRN = String(row[0] ?? '').trim();
            if (!rawLRN || rawLRN === 'Remarks') continue;

            const rawGrade = row[gradeColIndex];
            const gradeVal = Number(rawGrade);
            if (!isNaN(gradeVal) && gradeVal > 0) {
              grades[rawLRN] = gradeVal;
              const printedName = String(row[nameColIndex] ?? '').trim();
              if (printedName) studentNames[rawLRN] = printedName;
            }
          }

          console.log('[GradeImport] Parsed grades:', grades);

          if (Object.keys(grades).length === 0) {
            return reject(new Error(`No valid grade data found in the "${String(headerRow[gradeColIndex])}" column. Make sure grades have been computed for this quarter.`));
          }

          resolve({ subjectUID, subjectName: excelSubjectName, grades, studentNames });
        } catch (err: any) {
          console.error('[GradeImport] Parse error:', err);
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsArrayBuffer(file);
    });
  };

  // Unified parser supporting JSON (native) & Excel (legacy fallback)
  const parseImportFile = async (
    file: File,
    quarterToFind: string | null = null
  ): Promise<ParsedImportFile> => {
    if (file.name.toLowerCase().endsWith('.json')) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          try {
            const content = e.target?.result as string;
            const parsed = parseGradeJSON(content);

            let targetQuarterData = quarterToFind
              ? parsed.quarters.find(
                  q => q.quarterKey === quarterToFind ||
                  q.quarterKey.includes(quarterToFind) ||
                  quarterToFind.includes(q.quarterKey)
                )
              : parsed.quarters[0];

            if (!targetQuarterData && parsed.quarters.length > 0) {
              targetQuarterData = parsed.quarters[0];
            }

            if (!targetQuarterData) {
              return reject(new Error('No quarter grade data found in JSON file.'));
            }

            const grades: Record<string, number> = {};
            const studentNames: Record<string, string> = {};
            targetQuarterData.grades.forEach(g => {
              if (g.lrn && typeof g.grade === 'number' && !isNaN(g.grade)) {
                grades[g.lrn] = g.grade;
                if (g.studentName) studentNames[g.lrn] = g.studentName;
              }
            });

            if (Object.keys(grades).length === 0) {
              return reject(new Error(`No valid student grades found for "${quarterToFind || 'selected quarter'}" in JSON file.`));
            }

            const snapshotProject = parsed.gradebookSnapshot?.project;
            resolve({
              subjectUID: parsed.subjectUID,
              subjectName: parsed.subjectName,
              grades,
              studentNames,
              // JSON exports carry the teacher's own duration/semester metadata.
              duration: snapshotProject?.projectDuration,
              semester: snapshotProject?.semester,
            });
          } catch (err: any) {
            reject(err);
          }
        };
        reader.onerror = () => reject(new Error('Failed to read JSON file.'));
        reader.readAsText(file);
      });
    } else {
      return parseExcelFile(file, quarterToFind);
    }
  };

  /** JHS is whole-year; for SHS the finalized timeframe wins, then the file, then the adviser's pick. */
  const resolveDuration = (parsed: ParsedImportFile): SubjectDuration | undefined => {
    if (adviserClass.workspace === 'JHS') return 'Whole Year';

    const parsedUid = (parsed.subjectUID || '').trim();
    const parsedName = (parsed.subjectName || '').trim().toLowerCase();
    const stored = adviserClass.importedGrades.find(
      g =>
        g.subjectDuration &&
        ((parsedUid.length > 0 && g.subjectUID.trim() === parsedUid) ||
          (parsedName.length > 0 && g.subjectName.trim().toLowerCase() === parsedName))
    )?.subjectDuration;
    if (stored) return stored;

    return subjectDuration === 'auto' ? parsed.duration : subjectDuration;
  };

  /**
   * A finalized quarter is locked; an earlier quarter with records must be
   * finalized before grades can be imported into this one.
   */
  const importGate = (quarter: string): string | null => {
    if (adviserClass.workspace !== 'SHS') return null;
    if (isQuarterFinalized(adviserClass, quarter)) {
      return `${quarter} is finalized and locked. Reopen it below before importing new grades.`;
    }
    const blocking = getBlockingQuarter(adviserClass, quarter);
    if (blocking) {
      return `Finalize ${blocking} before importing ${quarter}. Use the Finalize quarter button in the Imported Subjects Log below.`;
    }
    return null;
  };

  /**
   * When the defining quarter is uploaded after later quarters (Q1 after Q2,
   * or Q3 after Q4), rename those later uploads so the subject stays one column.
   */
  const harmonizeFollowerQuarters = (
    subjectUID: string,
    canonicalName: string,
    sourceQuarter: string,
    duration?: SubjectDuration
  ): string[] => {
    const uid = (subjectUID || '').trim();
    if (!uid || uid.toUpperCase() === 'N/A') return [];
    const index = quarterKeys.indexOf(sourceQuarter);
    const followers = index === 0
      ? (duration === 'One Semester' ? quarterKeys.slice(1, 2) : quarterKeys.slice(1))
      : index === 2
        ? quarterKeys.slice(3, 4)
        : [];
    const renames = adviserClass.importedGrades
      .filter(g =>
        followers.includes(g.quarterKey) &&
        g.subjectUID.trim() === uid &&
        g.subjectName !== canonicalName
      )
      .map(g => ({
        subjectUID: g.subjectUID,
        quarterKey: g.quarterKey,
        subjectName: g.subjectName,
        newName: canonicalName,
      }));

    if (renames.length === 0) return [];

    renameImportedSubjectRecords(adviserClass.id, renames);
    addOverrideLogEntry(adviserClass.id, {
      adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
      subjectUID: uid, subjectName: canonicalName, quarterKey: sourceQuarter,
      action: 'Subject Renamed',
      previousValue: renames.map(r => r.quarterKey).join(', '),
      newValue: canonicalName,
      reason: `Harmonized subject name with ${sourceQuarter}`
    });
    return renames.map(r => r.quarterKey);
  };

  const handleImportOther = async () => {
    if (!fileOne || !otherQuarter) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const gate = importGate(otherQuarter);
    if (gate) {
      setErrorMsg(gate);
      globalToast.error(gate, 'Finalize the earlier quarter first');
      return;
    }
    try {
      const parsed = await parseImportFile(fileOne, otherQuarter);

      // Use subject name from the Excel file itself — no longer require adviser to type it
      const resolvedName = parsed.subjectName || subjectName;
      if (!resolvedName) {
        setErrorMsg('Could not determine subject name. Please type the subject name in the field above.');
        return;
      }

      // Check whether this subject already has an upload for this quarter
      const incomingRef = {
        subjectUID: parsed.subjectUID,
        subjectName: resolvedName,
        quarterKey: otherQuarter,
        isLanguageGroup: false,
      };
      const existing = findQuarterRecord(incomingRef, adviserClass.importedGrades);
      const duration = resolveDuration(parsed);

      // Q2 → Q1, Q4 → Q3 for semestral subjects; whole-year keeps the Q1 name.
      const canonical = resolveCanonicalSubjectName(
        incomingRef,
        adviserClass.importedGrades,
        quarterKeys,
        duration,
        existing?.subjectName
      );

      const payload: ImportedSubjectGrades = {
        subjectUID: parsed.subjectUID,
        subjectName: canonical.name,
        quarterKey: otherQuarter,
        isLanguageGroup: false,
        grades: parsed.grades,
        studentNames: parsed.studentNames,
        isLocked: false,
        importedAt: new Date().toISOString(),
        subjectDuration: duration
      };

      if (existing) {
        if (existing.isLocked) {
          throw new Error('This subject has already been uploaded and is locked. Unlock it first before replacing.');
        }
        setPendingComparison({
          existing,
          incoming: payload,
          sourceLabel: fileOne.name,
          duration,
        });
        return;
      }

      importSubjectGrades(adviserClass.id, payload);
      const harmonizedQuarters = harmonizeFollowerQuarters(
        parsed.subjectUID,
        canonical.name,
        otherQuarter,
        duration
      );
      addOverrideLogEntry(adviserClass.id, {
        adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
        subjectUID: parsed.subjectUID, subjectName: canonical.name, quarterKey: otherQuarter,
        action: 'Subject Imported',
        reason: canonical.anchor
          ? `Uploaded ${fileOne.name}; subject name matched to ${canonical.anchor.quarterKey}`
          : `Initial upload (${fileOne.name})`
      });

      const anchoredNote = canonical.anchor
        ? ` Name kept as "${canonical.name}" to match ${canonical.anchor.quarterKey}.`
        : '';
      const harmonizedNote = harmonizedQuarters.length > 0
        ? ` ${harmonizedQuarters.join(' and ')} renamed to match.`
        : '';
      globalToast.success(
        `Imported ${Object.keys(parsed.grades).length} student grades for "${canonical.name}" (${otherQuarter}).${anchoredNote}${harmonizedNote}`,
        'Grade Import Successful'
      );

      setSuccessMsg(`✅ Successfully imported ${Object.keys(parsed.grades).length} student grades for "${canonical.name}" (${otherQuarter}).${anchoredNote}${harmonizedNote} Open Grade Matrix → ${otherQuarter} to review them.`);
      resetForm();
    } catch (err: any) {
      console.error('[GradeImport] Import failed:', err);
      setErrorMsg(err.message || 'Failed to parse or import the Excel file.');
      globalToast.error(err.message || 'Failed to parse or import the file.', 'Grade Import Failed');
    }
  };


  const handleImportLanguage = async () => {
    if (!fileOne || !fileTwo || !selectedLanguageGroup || !langQuarter) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const gate = importGate(langQuarter);
    if (gate) {
      setErrorMsg(gate);
      globalToast.error(gate, 'Finalize the earlier quarter first');
      return;
    }
    try {
      // BUG FIX: pass langQuarter so JSON parser selects the correct quarter
      const parsedOne = await parseImportFile(fileOne, langQuarter);
      const parsedTwo = await parseImportFile(fileTwo, langQuarter);
      
      const lg = adviserClass.languageGroups.find(g => g.label === selectedLanguageGroup);
      if (!lg) throw new Error("Composite group not found");

      const normalizeName = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
      const lgNormalized = lg.subjects.map(normalizeName);
      const fileOneNorm = normalizeName(parsedOne.subjectName);
      const fileTwoNorm = normalizeName(parsedTwo.subjectName);

      const matchesGroup = lgNormalized.includes(fileOneNorm) && lgNormalized.includes(fileTwoNorm) && fileOneNorm !== fileTwoNorm;

      if (!matchesGroup) {
        throw new Error(`The uploaded files ("${parsedOne.subjectName}" and "${parsedTwo.subjectName}") do not match the required subjects for ${selectedLanguageGroup} (${lg.subjects.join(', ')}).`);
      }

      // Merge grades
      const finalGrades: Record<string, number> = {};
      const allLrn = new Set([...Object.keys(parsedOne.grades), ...Object.keys(parsedTwo.grades)]);
      
      allLrn.forEach(lrn => {
        const g1 = parsedOne.grades[lrn] || 0;
        const g2 = parsedTwo.grades[lrn] || 0;
        if (g1 > 0 || g2 > 0) {
          const divisor = (g1 > 0 && g2 > 0) ? 2 : 1;
          // Composite language/MAPEH grades are whole numbers.
          finalGrades[lrn] = Math.round((g1 + g2) / divisor);
        }
      });

      const isMAPEH = selectedLanguageGroup === 'MAPEH';
      const syntheticUID = `GRP-${parsedOne.subjectUID}-${parsedTwo.subjectUID}`;
      const duration = resolveDuration(parsedOne);
      const payload: ImportedSubjectGrades = {
        subjectUID: syntheticUID,
        subjectName: selectedLanguageGroup,
        quarterKey: langQuarter,
        isLanguageGroup: true,
        isMAPEHGroup: isMAPEH,
        grades: finalGrades,
        studentNames: { ...parsedOne.studentNames, ...parsedTwo.studentNames },
        languageRawGrades: {
          [parsedOne.subjectName]: parsedOne.grades,
          [parsedTwo.subjectName]: parsedTwo.grades
        },
        isLocked: false,
        importedAt: new Date().toISOString(),
        subjectDuration: duration
      };

      const existing = adviserClass.importedGrades.find(
        g => g.quarterKey === langQuarter &&
          (g.subjectName === selectedLanguageGroup || g.subjectUID === syntheticUID)
      );

      if (existing) {
        if (existing.isLocked) {
          throw new Error("This composite subject group has already been uploaded and is locked.");
        }
        setPendingComparison({
          existing,
          incoming: payload,
          sourceLabel: `${fileOne.name} + ${fileTwo.name}`,
          duration,
        });
        return;
      }

      importSubjectGrades(adviserClass.id, payload);
      harmonizeFollowerQuarters(syntheticUID, selectedLanguageGroup, langQuarter, duration);
      addOverrideLogEntry(adviserClass.id, {
        adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
        subjectUID: syntheticUID, subjectName: selectedLanguageGroup, quarterKey: langQuarter,
        action: 'Subject Imported',
        reason: `Composite upload (${fileOne.name} + ${fileTwo.name})`
      });
      globalToast.success(`Successfully imported and merged grades for "${selectedLanguageGroup}" (${langQuarter}).`, 'Composite Import Successful');

      setSuccessMsg(`Successfully imported and merged grades for ${selectedLanguageGroup}.`);
      resetForm();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to parse Excel files.");
      globalToast.error(err.message || "Failed to parse composite Excel files.", "Composite Import Failed");
    }
  };

  const handleLockToggle = (g: ImportedSubjectGrades) => {
    // Unlocking a subject in a finalized quarter reopens the whole quarter,
    // so the quarter's "finalized" flag never contradicts editable grades.
    if (g.isLocked && isQuarterFinalized(adviserClass, g.quarterKey)) {
      reopenQuarter(adviserClass.id, g.quarterKey);
      globalToast.info(
        `${g.quarterKey} was reopened for edits. Finalize it again when you are done.`,
        'Quarter Reopened'
      );
      return;
    }
    lockSubjectGrades(adviserClass.id, g.subjectUID, g.quarterKey, !g.isLocked);
    addOverrideLogEntry(adviserClass.id, {
      adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
      subjectUID: g.subjectUID, subjectName: g.subjectName, quarterKey: g.quarterKey,
      action: !g.isLocked ? 'Subject Locked' : 'Subject Unlocked', reason: 'Adviser toggled lock state'
    });
    globalToast.info(`Subject "${g.subjectName}" (${g.quarterKey}) is now ${!g.isLocked ? 'Locked' : 'Unlocked'}.`, !g.isLocked ? 'Subject Locked' : 'Subject Unlocked');
  };

  const requestDeleteRecord = (g: ImportedSubjectGrades) => {
    if (g.isLocked) {
      globalToast.warning(`"${g.subjectName}" is locked. Unlock it first before deleting.`, 'Subject Locked');
      return;
    }
    setDeletingRecord(g);
  };

  const confirmDeleteRecord = () => {
    if (!deletingRecord) return;
    deleteImportedSubject(adviserClass.id, deletingRecord.subjectUID, deletingRecord.quarterKey);
    addOverrideLogEntry(adviserClass.id, {
      adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
      subjectUID: deletingRecord.subjectUID, subjectName: deletingRecord.subjectName,
      quarterKey: deletingRecord.quarterKey,
      action: 'Subject Deleted', reason: 'Adviser removed imported subject record'
    });
    globalToast.success(
      `"${deletingRecord.subjectName}" (${deletingRecord.quarterKey}) has been removed from the grade matrix.`,
      'Subject Deleted'
    );
    setDeletingRecord(null);
  };

  const confirmReplace = () => {
    if (!pendingComparison) return;
    const { existing, incoming, sourceLabel, duration } = pendingComparison;
    // Reuse the stored UID so a legacy 'N/A' upload keeps matching its record.
    const payload: ImportedSubjectGrades = { ...incoming, subjectUID: existing.subjectUID };
    replaceSubjectGrades(adviserClass.id, existing.subjectUID, existing.quarterKey, payload);
    const harmonizedQuarters = harmonizeFollowerQuarters(
      existing.subjectUID,
      payload.subjectName,
      existing.quarterKey,
      duration
    );
    addOverrideLogEntry(adviserClass.id, {
      adviserName: adviserClass.adviserName, studentLRN: 'ALL', studentName: 'ALL',
      subjectUID: existing.subjectUID, subjectName: payload.subjectName,
      quarterKey: existing.quarterKey,
      action: 'Subject Replaced',
      reason: `Replaced ${existing.quarterKey} upload${sourceLabel ? ` with ${sourceLabel}` : ''}`
    });
    const harmonizedNote = harmonizedQuarters.length > 0
      ? ` ${harmonizedQuarters.join(' and ')} renamed to match.`
      : '';
    globalToast.info(
      `Replaced grades for "${payload.subjectName}" (${existing.quarterKey}).${harmonizedNote}`,
      'Subject Grades Replaced'
    );
    setSuccessMsg(`✅ Successfully replaced grades for "${payload.subjectName}" (${existing.quarterKey}).${harmonizedNote}`);
    setPendingComparison(null);
    resetForm();
  };

  const keepExistingUpload = () => {
    if (!pendingComparison) return;
    globalToast.info(
      `Kept the existing ${pendingComparison.existing.quarterKey} upload for "${pendingComparison.existing.subjectName}".`,
      'Upload Kept'
    );
    setPendingComparison(null);
    resetForm();
  };

  // Imported log is grouped by quarter, in calendar order, then by the
  // adviser's subject order.
  const knownQuarters = new Set(quarterKeys);
  const extraQuarters = Array.from(new Set(adviserClass.importedGrades.map(g => g.quarterKey)))
    .filter(q => !knownQuarters.has(q));
  const importQuarterOrder = [...quarterKeys, ...extraQuarters];
  const subjectOrderIndex = new Map(adviserClass.subjectOrder.map((s, i) => [s, i]));
  const importGroups = importQuarterOrder
    .map(quarter => ({
      quarter,
      records: adviserClass.importedGrades
        .filter(g => g.quarterKey === quarter)
        .sort((a, b) => {
          const ai = subjectOrderIndex.get(a.subjectName) ?? Number.MAX_SAFE_INTEGER;
          const bi = subjectOrderIndex.get(b.subjectName) ?? Number.MAX_SAFE_INTEGER;
          return ai === bi ? a.subjectName.localeCompare(b.subjectName) : ai - bi;
        }),
    }))
    .filter(group => group.records.length > 0);

  const otherGate = importGate(otherQuarter);
  const langGate = importGate(langQuarter);

  return (
    <div className="adviser-page">
      <div>
        <h2 className="adviser-heading">
          <Upload className="h-5 w-5 shrink-0 text-amber-600" /> Import grades
        </h2>
        <p className="adviser-description">Upload official final quarter grades exported by subject teachers.</p>
      </div>

      {/* Import Panel - always visible, no quarter gating */}
      <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/40 rounded-xl p-6">

        {errorMsg && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
            <div className="text-sm font-semibold text-red-800 dark:text-red-300">{errorMsg}</div>
          </div>
        )}

        {successMsg && (
          <div className="mb-6 p-4 bg-slate-50 dark:bg-slate-950/30 border border-slate-200 dark:border-slate-900/50 rounded-xl flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-slate-500 shrink-0 mt-0.5" />
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-300">{successMsg}</div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-8">
          {/* Subject Type Selector */}
          <div className="space-y-4">
            <label className="ui-label">Select Subject Type</label>
            
            {adviserClass.languageGroups.length > 0 && (
              <label className={`flex items-center gap-3 p-4 border rounded-xl cursor-pointer transition-colors ${
                subjectType === "languages" ? "border-amber-500 bg-amber-50 dark:bg-amber-900/20" : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              } `}>
                <input type="radio" name="subjectType" checked={subjectType === 'languages'} onChange={() => { setSubjectType('languages'); resetForm(); }} className="w-4 h-4 text-amber-600 focus:ring-amber-500" />
                <div>
                  <div className="font-medium text-slate-800 dark:text-slate-200">
                    {adviserClass.workspace === 'JHS' ? 'Composite MAPEH' : 'Composite Languages'}
                  </div>
                  <div className="text-sm text-slate-500 mt-0.5">
                    {adviserClass.workspace === 'JHS'
                      ? 'Upload both component files (Music & Arts and PE & Health) together'
                      : 'Upload both language files (e.g., English & Filipino) to merge'}
                  </div>
                </div>
              </label>
            )}
            
            <label className={`flex items-center gap-3 p-4 border rounded-xl cursor-pointer transition-colors ${
              subjectType === "other" ? "border-amber-500 bg-amber-50 dark:bg-amber-900/20" : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            } `}>
              <input type="radio" name="subjectType" checked={subjectType === 'other'} onChange={() => { setSubjectType('other'); resetForm(); }} className="w-4 h-4 text-amber-600 focus:ring-amber-500" />
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">Standard Subject</div>
                <div className="text-sm text-slate-500 mt-0.5">Upload a single subject excel export</div>
              </div>
            </label>

            {adviserClass.workspace === 'SHS' && (
              <div className="space-y-1.5 rounded-xl border border-slate-300 p-4 dark:border-slate-800">
                <label htmlFor="import-subject-duration" className="ui-label">Subject duration (until finalized)</label>
                <select
                  id="import-subject-duration"
                  value={subjectDuration}
                  onChange={e => setSubjectDuration(e.target.value as 'auto' | SubjectDuration)}
                  className="ui-field"
                >
                  <option value="auto">Auto-detect (file or existing quarters)</option>
                  <option value="Whole Year">Whole Year</option>
                  <option value="One Semester">One Semester</option>
                </select>
                <p className="text-pretty text-sm text-slate-500 dark:text-slate-400">
                  This only names the columns while a quarter is open. The Finalize quarter popup is what
                  locks each subject&apos;s timeframe for the rest of the year.
                </p>
              </div>
            )}
          </div>

          {/* Upload Forms */}
          <div className="bg-slate-50 dark:bg-slate-900/50 rounded-xl p-5 border border-slate-300 dark:border-slate-800">
            {!subjectType && <div className="text-center text-sm text-slate-500 py-12">Select a subject type to continue</div>}
            
            {subjectType === 'other' && (
              <div className="space-y-5">
                {/* Quarter Selector inline */}
                <div className="space-y-1.5">
                  <label className="ui-label">Quarter <span className="text-red-500">*</span></label>
                  <select
                    value={otherQuarter}
                    onChange={e => setOtherQuarter(e.target.value)}
                    className="ui-field"
                  >
                    {quarterKeys.map(q => (
                      <option key={q} value={q}>{q}</option>
                    ))}
                  </select>
                  {otherGate && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span className="text-pretty">{otherGate}</span>
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="ui-label">
                    Subject Name
                    <span className="ml-1 font-normal text-slate-500">(optional — auto-read from file)</span>
                  </label>
                  <input
                    type="text"
                    value={subjectName}
                    onChange={e => setSubjectName(e.target.value)}
                    placeholder="Leave blank to use name from the Excel file"
                    className="ui-field"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="ui-label">Grade File (JSON / Excel) <span className="text-red-500">*</span></label>
                  <input
                    type="file"
                    ref={fileOneRef}
                    accept=".json, .xlsx, .xls"
                    onChange={e => setFileOne(e.target.files?.[0] || null)}
                    className="block min-h-10 w-full min-w-0 text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 dark:file:bg-slate-800 dark:file:text-slate-200"
                  />
                  <p className="text-sm text-slate-500 text-pretty">
                    Upload the JSON (or Excel) file exported from the Teacher Gradebook.
                  </p>
                </div>
                <button
                  onClick={handleImportOther}
                  disabled={!fileOne || Boolean(otherGate)}
                  className="adviser-button-primary w-full"
                >
                  <FileCode className="h-4 w-4" /> Import Standard Subject
                </button>
              </div>
            )}

            {subjectType === 'languages' && (
              <div className="space-y-5">
                {/* Quarter Selector inline */}
                <div className="space-y-1.5">
                  <label className="ui-label">Quarter <span className="text-red-500">*</span></label>
                  <select
                    value={langQuarter}
                    onChange={e => setLangQuarter(e.target.value)}
                    className="ui-field"
                  >
                    {quarterKeys.map(q => (
                      <option key={q} value={q}>{q}</option>
                    ))}
                  </select>
                  {langGate && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span className="text-pretty">{langGate}</span>
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="ui-label">{adviserClass.workspace === 'JHS' ? 'MAPEH Group' : 'Language Group'}</label>
                  <select
                    value={selectedLanguageGroup}
                    onChange={e => setSelectedLanguageGroup(e.target.value)}
                    className="ui-field"
                  >
                    <option value="">Select Group...</option>
                    {adviserClass.languageGroups.map(lg => (
                      <option key={lg.label} value={lg.label}>{lg.label} ({lg.subjects.join(', ')})</option>
                    ))}
                  </select>
                </div>

                {selectedLanguageGroup && (() => {
                  const lg = adviserClass.languageGroups.find(g => g.label === selectedLanguageGroup)!;
                  return (
                    <>
                      <div className="space-y-1.5">
                        <label className="ui-label">{lg.subjects[0]} File (JSON / Excel)</label>
                        <input
                          type="file"
                          ref={fileOneRef}
                          accept=".json, .xlsx, .xls"
                          onChange={e => setFileOne(e.target.files?.[0] || null)}
                          className="block min-h-10 w-full min-w-0 text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 dark:file:bg-slate-800 dark:file:text-slate-200"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="ui-label">{lg.subjects[1]} File (JSON / Excel)</label>
                        <input
                          type="file"
                          ref={fileTwoRef}
                          accept=".json, .xlsx, .xls"
                          onChange={e => setFileTwo(e.target.files?.[0] || null)}
                          className="block min-h-10 w-full min-w-0 text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 dark:file:bg-slate-800 dark:file:text-slate-200"
                        />
                      </div>
                      <button
                        onClick={handleImportLanguage}
                        disabled={!fileOne || !fileTwo || Boolean(langGate)}
                        className="adviser-button-primary w-full"
                      >
                        <FileSpreadsheet className="h-4 w-4" /> Import Composite Group
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Imported Subject Summaries, grouped by quarter */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="font-semibold text-slate-800 dark:text-slate-200 text-lg text-balance">Imported Subjects Log</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 text-pretty">
            Every uploaded subject, separated by grading period.
            {adviserClass.workspace === 'SHS' && ' Finalize a quarter to confirm which subjects run all year and which stay in their semester.'}
          </p>
        </div>

        {importGroups.length === 0 ? (
          <div className="p-8 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl text-center text-slate-500 text-sm">
            No subjects have been imported yet.
          </div>
        ) : (
          <div className="space-y-8">
            {importGroups.map(group => (
              <section key={group.quarter} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 pb-2 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">{group.quarter}</h4>
                    {isQuarterFinalized(adviserClass, group.quarter) && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                        <CheckCircle2 className="size-3" aria-hidden="true" /> Finalized
                      </span>
                    )}
                    <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {group.records.length} subject{group.records.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {adviserClass.workspace === 'SHS' && (
                    isQuarterFinalized(adviserClass, group.quarter) ? (
                      <button
                        type="button"
                        onClick={() => {
                          reopenQuarter(adviserClass.id, group.quarter);
                          globalToast.info(`${group.quarter} is unlocked for edits.`, 'Quarter Reopened');
                        }}
                        className="adviser-button"
                        title={`Reopen ${group.quarter} for edits`}
                      >
                        <RotateCcw className="size-4" aria-hidden="true" /> Reopen
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFinalizingQuarter(group.quarter)}
                        className="adviser-button adviser-button-primary"
                        title={`Finalize subject timeframes for ${group.quarter}`}
                      >
                        <LockKeyhole className="size-4" aria-hidden="true" /> Finalize quarter
                      </button>
                    )
                  )}
                </div>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {group.records.map(g => {
                    const cardKey = `${g.subjectUID}-${g.quarterKey}`;
                    return (
                      <div key={cardKey} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col">
                        {/* Lock / Unlock / Delete */}
                        <div className="mb-4 flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => handleLockToggle(g)}
                            className="adviser-button"
                            aria-pressed={g.isLocked}
                            title={g.isLocked ? 'Unlock Subject' : 'Lock Subject'}
                          >
                            {g.isLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                            {g.isLocked ? 'Unlock' : 'Lock'}
                          </button>
                          <button
                            onClick={() => requestDeleteRecord(g)}
                            className="adviser-button text-red-700 dark:text-red-400"
                            title="Delete this imported subject upload"
                          >
                            <Trash2 className="h-4 w-4" /> Delete
                          </button>
                        </div>

                        <button
                          type="button"
                          className="min-h-10 break-words text-left text-base font-semibold text-slate-800 hover:text-amber-700 hover:underline dark:text-slate-100 dark:hover:text-amber-400"
                          title={g.subjectName}
                          onClick={() => setSelectedSubjectRecord(g)}
                        >
                          {g.subjectName}
                        </button>
                        <div className="mt-1 break-all text-xs tabular-nums text-slate-500">{g.subjectUID}</div>

                        <div className="flex-1" />

                        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center text-sm text-slate-500">
                          <div>
                            {Object.keys(g.grades).length} Student{Object.keys(g.grades).length === 1 ? '' : 's'}
                          </div>
                          <div>{new Date(g.importedAt).toLocaleDateString()}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {finalizingQuarter && (
        <FinalizeQuarterModal
          isOpen={finalizingQuarter !== null}
          adviserClass={adviserClass}
          quarterKey={finalizingQuarter}
          onClose={() => setFinalizingQuarter(null)}
        />
      )}

      {selectedSubjectRecord && (
        <ImportedSubjectSummaryModal
          adviserClass={adviserClass}
          subjectData={selectedSubjectRecord}
          onClose={() => setSelectedSubjectRecord(null)}
        />
      )}

      {/* Duplicate-upload gateway: compare the old and new files before replacing */}
      {pendingComparison && (
        <GradeCompareModal
          existing={pendingComparison.existing}
          incoming={pendingComparison.incoming}
          sourceLabel={pendingComparison.sourceLabel}
          studentNames={studentNames}
          onReplace={confirmReplace}
          onKeep={keepExistingUpload}
        />
      )}

      {/* Delete one quarter upload (typed confirmation) */}
      <DangerConfirmModal
        isOpen={deletingRecord !== null}
        title={`Delete ${deletingRecord?.subjectName ?? ''} — ${deletingRecord?.quarterKey ?? ''}?`}
        confirmLabel="Delete upload"
        onConfirm={confirmDeleteRecord}
        onClose={() => setDeletingRecord(null)}
      >
        <p className="text-pretty">
          This removes the {deletingRecord?.quarterKey} upload for <strong>{deletingRecord?.subjectName}</strong>
          {deletingRecord && (
            <> ({Object.keys(deletingRecord.grades).length} learner grade{Object.keys(deletingRecord.grades).length === 1 ? '' : 's'})</>
          )} from the grade matrix.
          Other quarters of this subject stay untouched, and the teacher file on your device is not affected.
        </p>
      </DangerConfirmModal>
    </div>
  );
}
