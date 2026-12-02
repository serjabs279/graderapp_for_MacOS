import React, { useState, useRef, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { globalToast } from '../context/ToastContext';
import { SubjectType, ArchiveFile, APP_VERSION } from '../types';
import { validateArchive } from '../utils/archiveValidation';
import {
  Building2,
  RotateCcw,
  Database,
  FileCode,
  Upload,
  BookOpen,
  GraduationCap,
  ShieldCheck,
  AlertTriangle,
  Download,
  CheckCircle,
  FileUp,
  Languages,
  Archive,
  HardDrive,
  X,
  Bug,
  Terminal,
  Sparkles,
  ArrowLeft,
  Cloud,
  Link
} from 'lucide-react';
import DevErrorLogModal from './DevErrorLogModal';
import DangerConfirmModal, { TypeToConfirmField } from './DangerConfirmModal';
import { errorLogger } from '../utils/errorLogger';
import { exportFile } from '../utils/fileExportAdapter';
import { compressLogoDataUrl, textByteLength } from '../utils/imageOptimization';
import { largestAdviserClasses } from '../utils/adviser/logoStorage';

export default function SettingsView() {
  const {
    globalSettings,
    updateGlobalSettings,
    resetDatabase,
    backupData,
    restoreData,
    restoreArchive,
    rolloverAcademicYear,
    authUsername,
    authPassword,
    updateCredentials,
    adviserClasses,
    compactStorage,
    setActiveRoute
  } = useApp();

  const [schoolName, setSchoolName] = useState(globalSettings.schoolName);
  const [teacherName, setTeacherName] = useState(globalSettings.teacherName);
  const [principalName, setPrincipalName] = useState(globalSettings.principalName || '');
  const [defaultPassingGrade, setDefaultPassingGrade] = useState(globalSettings.defaultPassingGrade);
  const [theme, setTheme] = useState(globalSettings.theme);
  const [language, setLanguage] = useState(globalSettings.language);
  const [depedPolicy, setDepedPolicy] = useState(globalSettings.depedPolicy);
  const [calendarType, setCalendarType] = useState(globalSettings.calendarType || 'Quarter');
  const [subjects, setSubjects] = useState(globalSettings.subjects);
  const [depedLogoBase64, setDepedLogoBase64] = useState<string | undefined>(globalSettings.depedLogoBase64);
  const [schoolLogoBase64, setSchoolLogoBase64] = useState<string | undefined>(globalSettings.schoolLogoBase64);
  const [googleDriveLink, setGoogleDriveLink] = useState(globalSettings.googleDriveLink || '');
  const [schoolId, setSchoolId] = useState(globalSettings.schoolId || '');
  const [division, setDivision] = useState(globalSettings.division || '');
  const [region, setRegion] = useState(globalSettings.region || '');
  const [district, setDistrict] = useState(globalSettings.district || '');
  const [driveLinkSaved, setDriveLinkSaved] = useState(false);

  const [saved, setSaved] = useState(false);
  const [restored, setRestored] = useState<boolean | null>(null);

  // Rollover States
  const [showRolloverModal, setShowRolloverModal] = useState(false);
  const [rolloverYear, setRolloverYear] = useState('');
  const [rolloverCalendar, setRolloverCalendar] = useState<'Quarter' | 'Trimester'>('Quarter');
  const [rolloverError, setRolloverError] = useState<string | null>(null);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [showRolloverConfirm, setShowRolloverConfirm] = useState(false);

  // Database reset gate
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  // Archive Restore States
  const [pendingArchive, setPendingArchive] = useState<ArchiveFile | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [restoreSuccess, setRestoreSuccess] = useState(false);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');

  // Storage cleanup (logo compression + duplicate class logo copies)
  const [showCleanupConfirm, setShowCleanupConfirm] = useState(false);
  const [cleanupRunning, setCleanupRunning] = useState(false);

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const storageSnapshot = React.useMemo(() => {
    const quotaBytes = 5 * 1024 * 1024;
    let totalBytes = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        totalBytes += textByteLength(key) + textByteLength(localStorage.getItem(key));
      }
    } catch {
      totalBytes = 0;
    }

    const adviserBytes = textByteLength(localStorage.getItem('srphs_adviser_classes'));
    const settingsBytes = textByteLength(localStorage.getItem('srphs_settings_p2'));
    const settingsLogoBytes =
      textByteLength(globalSettings.schoolLogoBase64) + textByteLength(globalSettings.depedLogoBase64);

    let classLogoBytes = 0;
    let classLogoCopies = 0;
    let duplicateLogoBytes = 0;
    let duplicateLogoCopies = 0;
    adviserClasses.forEach(cls => {
      const pairs: Array<[string | undefined, string | undefined]> = [
        [cls.schoolLogoBase64, globalSettings.schoolLogoBase64],
        [cls.depedLogoBase64, globalSettings.depedLogoBase64],
      ];
      for (const [value, globalValue] of pairs) {
        if (!value) continue;
        classLogoCopies += 1;
        classLogoBytes += textByteLength(value);
        if (globalValue && value === globalValue) {
          duplicateLogoCopies += 1;
          duplicateLogoBytes += textByteLength(value);
        }
      }
    });

    return {
      quotaBytes,
      totalBytes,
      adviserBytes,
      settingsBytes,
      settingsLogoBytes,
      classLogoBytes,
      classLogoCopies,
      duplicateLogoBytes,
      duplicateLogoCopies,
      heaviest: largestAdviserClasses(adviserClasses, 3),
      usagePercent: Math.min(100, Math.round((totalBytes / quotaBytes) * 1000) / 10),
    };
  }, [adviserClasses, globalSettings]);

  const readLogoFile = (file: File, onReady: (dataUrl: string) => void) => {
    const reader = new FileReader();
    reader.onload = async (evt) => {
      const raw = evt.target?.result as string;
      if (!raw) return;
      onReady(await compressLogoDataUrl(raw));
    };
    reader.readAsDataURL(file);
  };

  const handleStorageCleanup = async () => {
    setShowCleanupConfirm(false);
    setCleanupRunning(true);
    try {
      const result = await compactStorage();
      if (result.schoolLogoBase64 !== undefined) setSchoolLogoBase64(result.schoolLogoBase64);
      if (result.depedLogoBase64 !== undefined) setDepedLogoBase64(result.depedLogoBase64);
      if (result.savedBytes > 0) {
        globalToast.success(
          `Freed ${formatBytes(result.savedBytes)} of browser storage. Grades and records were not changed.`,
          'Storage Cleaned'
        );
      } else {
        globalToast.info(
          'Stored logos are already small and no duplicate class copies were found.',
          'Nothing to Clean'
        );
      }
    } catch (err: any) {
      console.error('Storage cleanup failed:', err);
      globalToast.error(err?.message || 'Could not clean up storage.', 'Cleanup Failed');
    } finally {
      setCleanupRunning(false);
    }
  };

  // New states for custom credentials
  const [newUsername, setNewUsername] = useState(authUsername);
  const [newPassword, setNewPassword] = useState(authPassword);
  const [confirmPassword, setConfirmPassword] = useState(authPassword);
  const [credMessage, setCredMessage] = useState<string | null>(null);

  const getSubjectWeightObj = (subj: SubjectType) => {
    const w = subjects?.[subj];
    if (!w) return { wow: 0.3, ppt: 0.5, qste: 0.2 };
    return {
      wow: typeof w.wow === 'number' ? w.wow : ((w as any).ww ?? 0.3),
      ppt: typeof w.ppt === 'number' ? w.ppt : ((w as any).pt ?? 0.5),
      qste: typeof w.qste === 'number' ? w.qste : ((w as any).qa ?? 0.2)
    };
  };

  const handleWeightChange = (subj: SubjectType, component: 'wow' | 'ppt' | 'qste', value: string) => {
    const rawVal = parseInt(value);
    const safeRaw = isNaN(rawVal) ? 0 : Math.max(0, Math.min(100, rawVal));
    const numVal = safeRaw / 100;
    setSubjects(prev => {
      const cur = getSubjectWeightObj(subj);
      return {
        ...prev,
        [subj]: {
          ...cur,
          [component]: numVal
        }
      };
    });
  };

  // ─── Developer Mode Secret Unlock (tap version badge 5x) ──────────────────
  const [devClickCount, setDevClickCount] = useState(0);
  const [devUnlocked, setDevUnlocked] = useState(false);
  const [showDevLog, setShowDevLog] = useState(false);
  const devClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleDevTap = useCallback(() => {
    const newCount = devClickCount + 1;
    setDevClickCount(newCount);

    if (devClickTimer.current) clearTimeout(devClickTimer.current);
    devClickTimer.current = setTimeout(() => setDevClickCount(0), 3000);

    if (newCount >= 5) {
      setDevUnlocked(true);
      setDevClickCount(0);
      errorLogger.info('Developer mode unlocked via Settings', 'SettingsView.tsx');
      globalToast.success('Developer console unlocked.', '🛠 Developer Mode');
    }
  }, [devClickCount]);

  const devSummary = errorLogger.getSummary();

  const getSubjectSum = (subj: SubjectType) => {
    const w = getSubjectWeightObj(subj);
    return Math.round((w.wow + w.ppt + w.qste) * 100);
  };

  const isAllWeightsValid = Object.keys(subjects).every(
    (subj) => getSubjectSum(subj as SubjectType) === 100
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAllWeightsValid) {
      globalToast.error("Please ensure Written/Oral Works, Performance/Product tasks, and Quarterly/Summative/Term Exams weights sum to exactly 100% for each subject.", 'Validation Error');
      return;
    }

    updateGlobalSettings({
      schoolName: schoolName.toUpperCase(),
      teacherName,
      principalName: principalName.trim() || undefined,
      defaultPassingGrade,
      theme,
      language,
      depedPolicy,
      calendarType,
      subjects,
      depedLogoBase64,
      schoolLogoBase64,
      googleDriveLink: googleDriveLink.trim() || undefined,
      schoolId: schoolId.trim() || undefined,
      division: division.trim() || undefined,
      region: region.trim() || undefined,
      district: district.trim() || undefined,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const handleSaveDriveLink = () => {
    updateGlobalSettings({ googleDriveLink: googleDriveLink.trim() || undefined });
    setDriveLinkSaved(true);
    setTimeout(() => setDriveLinkSaved(false), 2500);
    globalToast.success('Google Drive folder link saved!', 'Cloud Settings');
  };

  // Phase 9: Export backup as file download
  const handleBackupDownload = async () => {
    try {
      const jsonStr = backupData();
      const exportFileDefaultName = `srphs_grading_backup_${new Date().toISOString().split('T')[0]}.json`;

      const saved = await exportFile({
        filename: exportFileDefaultName,
        content: jsonStr,
        mimeType: 'application/json',
        title: 'Save Database Backup',
      });
      if (saved) {
        setBackupDownloaded(true);
      }
    } catch (err: any) {
      console.error('Backup download error:', err);
      globalToast.error('Failed to create backup: ' + (err.message || String(err)), 'Backup Export Failed');
    }
  };

  // ─── Archive Upload Handler ───────────────────────────────────────────────
  const handleArchiveUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so re-selecting the same file still fires onChange
    e.target.value = '';
    if (!file) return;

    setArchiveError(null);
    setPendingArchive(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      const result = validateArchive(text);
      if (!result.valid) {
        setArchiveError(result.error);
        globalToast.error(result.error || 'Invalid archive format.', 'Archive Import Error');
        return;
      }
      setPendingArchive(result.archive);
      setRestoreConfirmText('');
      setShowRestoreModal(true);
      if (result.archive) {
        globalToast.info(`Archive verified: S.Y. ${result.archive.metadata.schoolYear} (${result.archive.projects.length} classes). Confirm to restore.`, 'Archive Ready');
      }
    };
    reader.readAsText(file);
  };

  // ─── Confirm Restore ─────────────────────────────────────────────────────
  const handleConfirmRestore = () => {
    if (!pendingArchive) return;
    if (restoreConfirmText.trim() !== 'INITIATE') return;
    const success = restoreArchive(pendingArchive);
    if (success) {
      setRestoreSuccess(true);
      setShowRestoreModal(false);
      globalToast.success('Archive successfully restored. Refreshing workspace...', 'Archive Restored');
      setTimeout(() => window.location.reload(), 1500);
    } else {
      setArchiveError('Restore failed unexpectedly. Please try again.');
      globalToast.error('Restore failed unexpectedly. Please try again.', 'Restore Failed');
      setShowRestoreModal(false);
    }
  };

  // ─── Confirm Year Rollover ───────────────────────────────────────────────
  const executeRollover = () => {
    setShowRolloverConfirm(false);
    const success = rolloverAcademicYear(rolloverYear, rolloverCalendar);
    if (success) {
      window.location.reload();
    } else {
      setRolloverError('Rollover failed. Please try again.');
    }
  };

  // Phase 9: Restore database from JSON (legacy — kept for old backup files)
  const handleRestoreUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result as string;
        const success = restoreData(text);
        setRestored(success);
        if (success) {
          globalToast.success('Database backup restored successfully. Refreshing...', 'Database Restored');
          setTimeout(() => { window.location.reload(); }, 1500);
        } else {
          globalToast.error('Failed to restore backup. Invalid JSON file format.', 'Restore Failed');
        }
      };
      reader.readAsText(file);
    }
  };

  const sqliteSchema = `CREATE TABLE IF NOT EXISTS global_settings (
  id TEXT PRIMARY KEY DEFAULT 'config',
  school_name TEXT NOT NULL,
  teacher_name TEXT NOT NULL,
  default_passing_grade INTEGER NOT NULL DEFAULT 75,
  theme TEXT CHECK(theme IN ('light', 'dark')) DEFAULT 'light',
  language TEXT NOT NULL DEFAULT 'English',
  deped_policy TEXT CHECK(deped_policy IN ('2015', '2027')) DEFAULT '2015',
  subjects_weights_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS grading_projects (
  id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  school_year TEXT NOT NULL,
  quarter TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  section TEXT NOT NULL,
  subject TEXT NOT NULL,
  teacher_name TEXT NOT NULL,
  passing_grade INTEGER NOT NULL,
  deped_policy TEXT CHECK(deped_policy IN ('2015', '2027')) DEFAULT '2015',
  students_json TEXT NOT NULL,     -- Array of Student records
  assessments_json TEXT NOT NULL,  -- Array of Assessment settings
  scores_json TEXT NOT NULL,       -- Matrix of student scores
  is_archived INTEGER DEFAULT 0
);`;

  return (
    <div className="ui-page pb-12">
      {/* Title */}
      <div className="border-b border-slate-100 dark:border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="ui-heading">System Settings</h2>
          <p className="ui-description">Manage default school information, DepEd assessment weight matrices, and local database backup tools.</p>
        </div>
        <button
          type="button"
          onClick={() => setActiveRoute('portal-select')}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold transition border border-slate-200 dark:border-slate-800 cursor-pointer self-start sm:self-auto shrink-0 shadow-xs"
        >
          <ArrowLeft className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <span>Back to Portal Selection</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid min-w-0 grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Main Config columns (Col 1 & 2) */}
          <div className="min-w-0 xl:col-span-2 space-y-6">

            {/* General Settings */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-6">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <Building2 className="h-5 w-5 text-emerald-600 " />
                School & Teacher Defaults
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="ui-label">Default School Name</label>
                  <input
                    type="text"
                    required
                    value={schoolName}
                    onChange={(e) => setSchoolName(e.target.value)}
                    className="ui-field mt-1.5 font-extrabold uppercase"
                  />
                </div>
                <div>
                  <label className="ui-label">Default Teacher Name</label>
                  <input
                    type="text"
                    required
                    value={teacherName}
                    onChange={(e) => setTeacherName(e.target.value)}
                    className="ui-field mt-1.5 font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">School Principal / Head Teacher</label>
                  <input
                    type="text"
                    value={principalName}
                    onChange={(e) => setPrincipalName(e.target.value)}
                    placeholder="e.g. Juan D. Dela Cruz, MAEM"
                    className="ui-field mt-1.5 font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">DepEd School ID (6 Digits)</label>
                  <input
                    type="text"
                    value={schoolId}
                    onChange={(e) => setSchoolId(e.target.value)}
                    placeholder="e.g. 301234"
                    className="ui-field mt-1.5 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">DepEd Division</label>
                  <input
                    type="text"
                    value={division}
                    onChange={(e) => setDivision(e.target.value)}
                    placeholder="e.g. Division of Bohol"
                    className="ui-field mt-1.5 font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">DepEd Region</label>
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="e.g. Region VII - Central Visayas"
                    className="ui-field mt-1.5 font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">District (Optional)</label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="e.g. Talibon II"
                    className="ui-field mt-1.5 font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">Default Passing Grade</label>
                  <input
                    type="number"
                    required
                    min={50}
                    max={100}
                    value={defaultPassingGrade}
                    onChange={(e) => setDefaultPassingGrade(parseInt(e.target.value) || 75)}
                    className="ui-field mt-1.5 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="ui-label">System Theme</label>
                  <select
                    value={theme}
                    onChange={(e) => setTheme(e.target.value as any)}
                    className="ui-field mt-1.5 font-bold"
                  >
                    <option value="light">Light Aesthetic</option>
                    <option value="dark">Dark Aesthetic</option>
                  </select>
                </div>
                <div>
                  <label className="ui-label">System Language</label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as any)}
                    className="ui-field mt-1.5 font-bold"
                  >
                    <option value="English">English</option>
                    <option value="Filipino">Filipino (Tagalog)</option>
                  </select>
                </div>
                <div>
                  <label className="ui-label">Default Transmutation Policy</label>
                  <select
                    value={depedPolicy}
                    onChange={(e) => setDepedPolicy(e.target.value as any)}
                    className="ui-field mt-1.5 font-bold"
                  >
                    <option value="2015">0-Based Grading (0=0, 70=70, 100=100)</option>
                    <option value="2027">MATATAG Adjusted Transmutation (SY 2027-2028 onwards)</option>
                  </select>
                </div>

                <div>
                  <label className="ui-label">Academic Calendar Mode (JHS Only)</label>
                  <select
                    value={calendarType}
                    onChange={(e) => setCalendarType(e.target.value as 'Quarter' | 'Trimester')}
                    className="ui-field mt-1.5 font-bold"
                  >
                    <option value="Quarter">Quarter Calendar (4 Terms)</option>
                    <option value="Trimester">Trimester Calendar (3 Terms)</option>
                  </select>
                </div>
              </div>

              {/* Logo Uploads */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label className="ui-label block mb-2">
                    Default School Logo
                  </label>
                  <div className="flex items-center gap-4">
                    <div className="h-16 w-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                      {schoolLogoBase64 ? (
                        <img src={schoolLogoBase64} alt="School Logo" className="h-full w-full object-contain p-1" />
                      ) : (
                        <Building2 className="h-6 w-6 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                    <label className="flex-1">
                      <div className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-lg transition-colors cursor-pointer border border-slate-200 dark:border-slate-700">
                        <Upload className="h-3.5 w-3.5" /> Upload PNG
                      </div>
                      <input
                        type="file"
                        accept="image/png, image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) readLogoFile(file, setSchoolLogoBase64);
                        }}
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <label className="ui-label block mb-2">
                    Default DepEd Logo
                  </label>
                  <div className="flex items-center gap-4">
                    <div className="h-16 w-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                      {depedLogoBase64 ? (
                        <img src={depedLogoBase64} alt="DepEd Logo" className="h-full w-full object-contain p-1" />
                      ) : (
                        <Building2 className="h-6 w-6 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                    <label className="flex-1">
                      <div className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-lg transition-colors cursor-pointer border border-slate-200 dark:border-slate-700">
                        <Upload className="h-3.5 w-3.5" /> Upload PNG
                      </div>
                      <input
                        type="file"
                        accept="image/png, image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) readLogoFile(file, setDepedLogoBase64);
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

            </div>

            {/* Assessment Weights Configuration */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-6">
              <div className="flex justify-between items-start">
                <div className="space-y-1">
                  <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                    <GraduationCap className="h-5 w-5 text-emerald-600" />
                    Default DepEd Weights Matrix
                  </h3>
                  <p className="text-sm text-slate-400 dark:text-slate-500 leading-relaxed font-semibold">
                    Define the default ratios of student assessments. Ratios must sum to 100% per subject row.
                  </p>
                </div>
                {!isAllWeightsValid && (
                  <span className="text-xs text-red-600 bg-red-50 dark:bg-red-950/20 px-2 py-0.5 rounded-lg font-mono font-bold  border border-red-200">
                    Sum mismatch!
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[500px]">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-mono text-slate-600 text-pretty font-bold">
                      <th className="py-2.5">Subject</th>
                      <th className="py-2.5 text-center w-24">WOW (%)</th>
                      <th className="py-2.5 text-center w-24">PPT (%)</th>
                      <th className="py-2.5 text-center w-24">QSTE (%)</th>
                      <th className="py-2.5 text-center w-28">Validation Sum</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(Object.keys(subjects) as SubjectType[]).map((subj) => {
                      const wObj = getSubjectWeightObj(subj);
                      const sum = getSubjectSum(subj);
                      const isValid = sum === 100;
                      return (
                        <tr key={subj} className="hover:bg-slate-50/40 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {subj}
                          </td>
                          <td className="py-3 px-1 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={isNaN(wObj.wow) ? '' : Math.round(wObj.wow * 100)}
                              onChange={(e) => handleWeightChange(subj, 'wow', e.target.value)}
                              className="w-16 text-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg py-1 px-1.5 font-mono text-xs font-bold focus:outline-hidden"
                            />
                          </td>
                          <td className="py-3 px-1 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={isNaN(wObj.ppt) ? '' : Math.round(wObj.ppt * 100)}
                              onChange={(e) => handleWeightChange(subj, 'ppt', e.target.value)}
                              className="w-16 text-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg py-1 px-1.5 font-mono text-xs font-bold focus:outline-hidden"
                            />
                          </td>
                          <td className="py-3 px-1 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={isNaN(wObj.qste) ? '' : Math.round(wObj.qste * 100)}
                              onChange={(e) => handleWeightChange(subj, 'qste', e.target.value)}
                              className="w-16 text-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg py-1 px-1.5 font-mono text-xs font-bold focus:outline-hidden"
                            />
                          </td>
                          <td className="py-3 text-center">
                            <span className={`text-xs font-mono font-bold px-2.5 py-0.5 rounded-md inline-block ${
                              isValid
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/20 dark:text-red-400 '
                            }`}>
                              {sum}% {isValid ? 'OK' : 'FAIL'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex justify-end gap-3 items-center bg-slate-50 dark:bg-slate-950 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
              {saved && (
                <span className="text-sm text-emerald-600 font-mono font-bold flex items-center gap-1.5 mr-auto">
                  <ShieldCheck className="h-4 w-4" /> Global defaults updated!
                </span>
              )}
              {!isAllWeightsValid && (
                <span className="text-sm text-red-500 font-mono font-bold flex items-center gap-1.5 mr-auto ">
                  <AlertTriangle className="h-4 w-4" /> Errors in weights matrix.
                </span>
              )}
              <button
                type="submit"
                disabled={!isAllWeightsValid}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white font-semibold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Save System Defaults
              </button>
            </div>
          </div>

          {/* Right Column: Database Maintenance & SQLite Schema */}
          <div className="space-y-6">

            {/* ─── Google Drive Integration Card ─── */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <Cloud className="h-5 w-5 text-emerald-500" />
                Cloud Share Destination
              </h3>
              <p className="ui-description">
                Paste your Google Drive folder link below. After exporting a JSON, the <span className="text-slate-700 dark:text-slate-300">Downloaded File Locator</span> pop-up will have a direct <strong>Upload to Drive</strong> button pointing here.
              </p>

              <div className="space-y-2">
                <label className="text-sm font-mono font-bold text-pretty text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                  <Link className="w-3 h-3" /> Google Drive Folder URL
                </label>
                <input
                  type="url"
                  value={googleDriveLink}
                  onChange={(e) => setGoogleDriveLink(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3.5 text-xs font-mono focus:outline-hidden focus:ring-2 focus:ring-emerald-400/30 placeholder:text-slate-400"
                />
                {googleDriveLink && !googleDriveLink.startsWith('https://drive.google.com') && (
                  <p className="text-sm text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Link should be a Google Drive URL.
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveDriveLink}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl transition-all cursor-pointer shadow-3xs"
              >
                {driveLinkSaved ? <CheckCircle className="h-4 w-4" /> : <Cloud className="h-4 w-4" />}
                {driveLinkSaved ? 'Drive Link Saved!' : 'Save Drive Folder Link'}
              </button>

              {globalSettings.googleDriveLink && (
                <div className="bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/30 rounded-xl p-2.5 text-sm text-emerald-700 dark:text-emerald-300 font-mono truncate">
                  ✓ {globalSettings.googleDriveLink}
                </div>
              )}
            </div>

            {/* Account Credentials Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                Customize Portal Login
              </h3>
              <p className="ui-description">
                Configure your custom username and password to secure your local offline records.
              </p>

              {credMessage && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/20 text-emerald-700 dark:text-emerald-400 text-xs font-bold rounded-lg text-center">
                  {credMessage}
                </div>
              )}

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-sm font-sans font-bold text-slate-400 dark:text-slate-500 text-pretty">
                    Login Username
                  </label>
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="Enter username"
                    className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3.5 text-xs font-bold focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-sans font-bold text-slate-400 dark:text-slate-500 text-pretty">
                    New Password
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3.5 text-xs font-bold focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-sans font-bold text-slate-400 dark:text-slate-500 text-pretty">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm password"
                    className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3.5 text-xs font-bold focus:outline-hidden"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCredMessage(null);
                    if (!newUsername.trim()) {
                      globalToast.error('Username cannot be empty.', 'Validation Error');
                      return;
                    }
                    if (newPassword !== confirmPassword) {
                      globalToast.error('Passwords do not match.', 'Validation Error');
                      return;
                    }
                    updateCredentials(newUsername.trim(), newPassword);
                    setCredMessage("✓ Credentials updated successfully!");
                    setTimeout(() => setCredMessage(null), 3000);
                  }}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl transition-all cursor-pointer shadow-3xs mt-2"
                >
                  Update Credentials
                </button>
              </div>
            </div>

            {/* Phase 9: Backup and Restore Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <Database className="h-5 w-5 text-emerald-600" />
                Backup & Restore (Phase 9)
              </h3>
              <p className="ui-description">
                Export all custom grading projects, student rosters, and records to a physical `.json` backup file.
              </p>

              <button
                type="button"
                onClick={handleBackupDownload}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-xl transition-colors cursor-pointer border border-slate-200 dark:border-slate-800"
              >
                <Download className="h-4 w-4" /> Export Backup File
              </button>

              {/* Archive Restore Section */}
              <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
                <p className="text-xs text-slate-400 dark:text-slate-500 font-semibold">
                  Restore a previous academic year from an archive file:
                </p>

                {archiveError && (
                  <div className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/30 rounded-xl">
                    <AlertTriangle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <p className="text-sm text-red-700 dark:text-red-400 font-bold leading-normal">{archiveError}</p>
                  </div>
                )}

                {restoreSuccess && (
                  <div className="flex items-center gap-2 p-3 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/30 rounded-xl">
                    <CheckCircle className="h-4 w-4 text-emerald-500 shrink-0" />
                    <p className="text-sm text-emerald-700 dark:text-emerald-400 font-bold">Restore successful! Reloading portal...</p>
                  </div>
                )}

                <label className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 text-xs font-semibold rounded-xl transition-colors cursor-pointer border border-dashed border-emerald-200 dark:border-emerald-900/60">
                  <FileUp className="h-4 w-4" />
                  <span>Select Archive File (.json)</span>
                  <input type="file" accept=".json" onChange={handleArchiveUpload} className="hidden" />
                </label>
              </div>
            </div>

            {/* Storage Cleanup Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <HardDrive className="h-5 w-5 text-amber-600" />
                Storage Cleanup
              </h3>
              <p className="ui-description">
                Logo images are usually the largest items in this device's offline storage. Cleaning them leaves grades,
                rosters, attendance, and audit logs untouched.
              </p>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  <span>
                    {formatBytes(storageSnapshot.totalBytes)} of {formatBytes(storageSnapshot.quotaBytes)} used
                  </span>
                  <span className={storageSnapshot.usagePercent > 80 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}>
                    {storageSnapshot.usagePercent}% full
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="meter" aria-label="Offline storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={storageSnapshot.usagePercent}>
                  <div
                    className={`h-full rounded-full ${storageSnapshot.usagePercent > 80 ? 'bg-red-600' : storageSnapshot.usagePercent > 50 ? 'bg-amber-500' : 'bg-emerald-700'}`}
                    style={{ width: `${Math.max(2, storageSnapshot.usagePercent)}%` }}
                  />
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-1.5 text-xs text-slate-600 dark:text-slate-400 sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2">
                    <dt>Logos in System Settings</dt>
                    <dd className="tabular-nums font-medium text-slate-800 dark:text-slate-200">{formatBytes(storageSnapshot.settingsLogoBytes)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt>Logo copies inside classes ({storageSnapshot.classLogoCopies})</dt>
                    <dd className="tabular-nums font-medium text-slate-800 dark:text-slate-200">{formatBytes(storageSnapshot.classLogoBytes)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt>Duplicates of the System Settings logos</dt>
                    <dd className="tabular-nums font-medium text-slate-800 dark:text-slate-200">{formatBytes(storageSnapshot.duplicateLogoBytes)}</dd>
                  </div>
                </dl>
              </div>

              {storageSnapshot.heaviest.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Largest classes</p>
                  <ul className="mt-1.5 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                    {storageSnapshot.heaviest.map(cls => (
                      <li key={cls.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">{cls.id.replace(/\|/g, ' · ')}</span>
                        <span className="shrink-0 tabular-nums">{formatBytes(cls.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowCleanupConfirm(true)}
                disabled={cleanupRunning}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/20 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer border border-amber-200 dark:border-amber-900/50 disabled:cursor-wait disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4" /> {cleanupRunning ? 'Cleaning…' : 'Free up space'}
              </button>
              <p className="text-pretty text-xs text-slate-500 dark:text-slate-400">
                Shrinks stored logos to a print-friendly size and removes class logo copies that are identical to the
                System Settings logos. Export a backup first if you want an extra copy.
              </p>
            </div>

            {/* Academic Year Rollover Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <Archive className="h-5 w-5 text-emerald-500" />
                Academic Year Rollover
              </h3>
              <p className="ui-description">
                Officially close the current academic year. Generates an archive, then resets all active data to prepare for the new year.
              </p>

              <button
                type="button"
                onClick={() => setShowRolloverModal(true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400 text-xs font-semibold rounded-xl transition-colors cursor-pointer border border-emerald-200 dark:border-emerald-900/50"
              >
                Initiate Year Rollover
              </button>
            </div>

            {/* Database Purge/Reset Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <RotateCcw className="h-5 w-5 text-red-500" />
                Reset System DB
              </h3>
              <p className="ui-description">
                Purges all active projects, student profiles, and grade sheets from local storage, reloading seed data.
              </p>

              <div className="bg-red-50 dark:bg-red-950/10 p-3 rounded-xl border border-red-100 dark:border-red-900/30">
                <div className="text-sm text-red-700 dark:text-red-400 font-bold leading-normal uppercase">
                  ⚡ Warning: This action cannot be undone. All custom records will be deleted.
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Reset Offline Storage
              </button>
            </div>

            {/* SQLite Schema Blueprints Card */}
            <div className="ui-panel min-w-0 p-4 sm:p-6 space-y-4">
              <h3 className="ui-section-title flex items-start gap-2 [&>svg]:shrink-0">
                <FileCode className="h-5 w-5 text-emerald-600" />
                SQLite3 DDL Schema
              </h3>
              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-900">
                <pre className="text-xs font-mono text-slate-300 leading-normal max-h-[150px] overflow-y-auto whitespace-pre-wrap select-all">
                  {sqliteSchema}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* ── Developer-Only Section (hidden, unlocked via version badge 5-tap) ── */}
      {devUnlocked && (
        <div className="mt-6 bg-slate-950 border border-red-900/40 rounded-2xl overflow-hidden">
          {/* Header */}
          <div className="px-6 py-4 border-b border-red-900/30 bg-black/40 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center">
                <Terminal className="w-4 h-4 text-red-400" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-red-300 tracking-tight flex items-center gap-2">
                  Developer Console
                  <span className="text-sm px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/20 text-red-400">PRIVATE</span>
                </h3>
                <p className="text-sm text-slate-500">Error traceback & anomaly log — not visible to users</p>
              </div>
            </div>
            <button
              onClick={() => setDevUnlocked(false)}
              className="text-slate-600 hover:text-red-400 transition cursor-pointer"
              title="Lock developer console"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Log Summary Stats */}
          <div className="p-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Critical', value: devSummary.critical, color: 'text-red-400' },
              { label: 'Errors', value: devSummary.errors, color: 'text-orange-400' },
              { label: 'Warnings', value: devSummary.warnings, color: 'text-amber-400' },
              { label: 'Total Entries', value: devSummary.total, color: 'text-slate-300' },
            ].map(({ label, value, color }) => (
              <div key={label} className="bg-black/40 border border-slate-800 rounded-xl p-3.5">
                <div className="text-sm font-bold text-slate-500 text-prettyr">{label}</div>
                <div className={`text-2xl font-semibold mt-1 ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          {/* Session Info */}
          <div className="px-6 pb-3 text-sm text-slate-600 font-mono">
            Session ID: <span className="text-slate-400">{devSummary.sessionId}</span>
            {devSummary.oldestEntry && (
              <span className="ml-4">Oldest: <span className="text-slate-400">{new Date(devSummary.oldestEntry).toLocaleString()}</span></span>
            )}
          </div>

          {/* Actions */}
          <div className="px-6 pb-6 flex flex-wrap gap-2">
            <button
              onClick={() => setShowDevLog(true)}
              className="flex items-center gap-2 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-xl transition cursor-pointer"
            >
              <Bug className="w-4 h-4" /> Open Error Log Console
            </button>
            <button
              onClick={() => {
                if (confirm('Clear all error logs? This cannot be undone.')) {
                  errorLogger.clearAll();
                  globalToast.success('Error log cleared.', 'Dev Console');
                }
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition cursor-pointer"
            >
              Clear All Logs
            </button>
            <button
              onClick={async () => {
                const json = errorLogger.exportJSON();
                await exportFile({
                  filename: `srphs_dev_log_${new Date().toISOString().slice(0, 10)}.json`,
                  content: json,
                  mimeType: 'application/json',
                  title: 'Export Dev Log JSON',
                });
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-emerald-400 text-xs font-bold rounded-xl transition cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export Log JSON
            </button>
          </div>
        </div>
      )}

      {/* Hidden Dev Mode Easter Egg Note */}
      {!devUnlocked && (
        <div
          className="mt-6 text-center cursor-default select-none"
          onClick={handleDevTap}
          title=""
        >
          <p className="text-xs text-slate-700 dark:text-slate-700 font-mono">
            v{APP_VERSION} Stable · AR-Tech Solutions 2025
            {devClickCount > 0 && devClickCount < 5 && (
              <span className="ml-2 text-red-800">{5 - devClickCount} more tap{5 - devClickCount !== 1 ? 's' : ''}...</span>
            )}
          </p>
        </div>
      )}


      {showRolloverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl shadow-xl overflow-hidden border border-slate-200 dark:border-slate-800">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-950">
              <h3 className="font-semibold text-sm text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Archive className="h-4 w-4 text-emerald-500" />
                Academic Year Rollover
              </h3>
              <button onClick={() => {
                setShowRolloverModal(false);
                setBackupDownloaded(false);
              }} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {rolloverError && (
                <div className="p-3 bg-red-50 text-red-700 text-xs font-bold rounded-xl border border-red-100">
                  {rolloverError}
                </div>
              )}

              <div className="space-y-4">
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 text-xs font-semibold rounded-xl border border-emerald-100 dark:border-emerald-900/30">
                  Step 1: Download backup archive of current academic year before proceeding.
                </div>
                <button
                  type="button"
                  onClick={handleBackupDownload}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer border border-slate-300 dark:border-slate-700"
                >
                  <Download className="h-4 w-4" /> Download Backup Archive
                </button>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-500 text-pretty">
                  New Academic Year (e.g. 2026-2027)
                </label>
                <input
                  type="text"
                  placeholder="YYYY-YYYY"
                  value={rolloverYear}
                  onChange={(e) => {
                    setRolloverYear(e.target.value);
                    setRolloverError(null);
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3 text-sm font-bold focus:outline-hidden"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-500 text-pretty">
                  Calendar Type
                </label>
                <select
                  value={rolloverCalendar}
                  onChange={(e) => setRolloverCalendar(e.target.value as 'Quarter' | 'Trimester')}
                  className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-3 text-sm font-bold focus:outline-hidden"
                >
                  <option value="Quarter">Quarter</option>
                  <option value="Trimester">Trimester</option>
                </select>
              </div>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowRolloverModal(false);
                  setBackupDownloaded(false);
                }}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!backupDownloaded}
                onClick={() => {
                  if (!backupDownloaded) return;
                  if (!/^\d{4}-\d{4}$/.test(rolloverYear)) {
                    setRolloverError('Invalid format. Please use YYYY-YYYY format (e.g. 2026-2027).');
                    return;
                  }
                  setShowRolloverConfirm(true);
                }}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors shadow-sm ${backupDownloaded ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer' : 'bg-slate-300 dark:bg-slate-800 text-slate-500 dark:text-slate-600 cursor-not-allowed'}`}
              >
                Confirm and Rollover
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Archive Restore Preview Modal */}
      {showRestoreModal && pendingArchive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-800">
            {/* Header */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-950">
              <h3 className="font-semibold text-sm text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Archive className="h-4 w-4 text-emerald-500" />
                Restore Archive — Preview
              </h3>
              <button
                onClick={() => { setShowRestoreModal(false); setPendingArchive(null); setRestoreConfirmText(''); }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Preview Table */}
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold leading-relaxed">
                The following academic year archive will be restored. Review the details carefully before confirming.
              </p>

              <div className="bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-300 dark:border-slate-800 overflow-hidden">
                <table className="w-full text-xs">
                  <tbody>
                    {[
                      { label: 'Academic Year', value: pendingArchive.metadata.schoolYear },
                      { label: 'Calendar Type', value: pendingArchive.metadata.calendarType },
                      { label: 'Created By', value: pendingArchive.metadata.createdBy },
                      { label: 'Export Date', value: new Date(pendingArchive.metadata.createdAt).toLocaleString() },
                      { label: 'Archive Version', value: `v${pendingArchive.metadata.archiveVersion}` },
                      { label: 'Projects', value: String(pendingArchive.metadata.totalProjects) },
                      { label: 'Students (total)', value: String(pendingArchive.metadata.totalStudents) },
                      { label: 'Adviser Classes', value: String(pendingArchive.metadata.totalAdviserClasses) },
                    ].map(({ label, value }, i) => (
                      <tr key={label} className={i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-950'}>
                        <td className="py-2 px-4 font-bold text-slate-500 dark:text-slate-400 w-40">{label}</td>
                        <td className="py-2 px-4 font-semibold text-slate-800 dark:text-slate-200 font-mono">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Danger Warning */}
              <div className="flex items-start gap-2.5 p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 rounded-xl">
                <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800 dark:text-amber-300 font-bold leading-normal">
                  <span className="text-pretty">Warning:</span> This will permanently replace all current academic year data — projects, students, assessments, scores, adviser classes, and settings. This action cannot be undone.
                </p>
              </div>

              <TypeToConfirmField
                value={restoreConfirmText}
                onChange={setRestoreConfirmText}
                inputId="restore-archive-confirm"
                onEnter={handleConfirmRestore}
              />
            </div>

            {/* Footer Actions */}
            <div className="p-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => { setShowRestoreModal(false); setPendingArchive(null); setRestoreConfirmText(''); }}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={restoreConfirmText.trim() !== 'INITIATE'}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors shadow-sm ${
                  restoreConfirmText.trim() === 'INITIATE'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed'
                }`}
              >
                Restore Archive
              </button>
            </div>
          </div>
        </div>
      )}

      <DangerConfirmModal
        isOpen={showResetConfirm}
        title="Reset Offline Storage"
        confirmLabel="Wipe and Reset"
        onClose={() => setShowResetConfirm(false)}
        onConfirm={() => {
          setShowResetConfirm(false);
          resetDatabase();
          window.location.reload();
        }}
      >
        Every grading project, learner roster, adviser section, imported grade, and recorded score stored on this device
        will be erased and replaced with sample seed data. Files you already saved in the Download folder are not affected.
        <span className="block mt-2 font-semibold text-pretty text-red-600 dark:text-red-400">
          This cannot be undone and there is no automatic backup.
        </span>
      </DangerConfirmModal>

      <DangerConfirmModal
        isOpen={showRolloverConfirm}
        title="Academic Year Rollover"
        confirmLabel="Wipe and Advance Year"
        onClose={() => setShowRolloverConfirm(false)}
        onConfirm={executeRollover}
      >
        All grading projects, adviser sections, imported grades, overrides, and attendance records for SY{' '}
        <span className="font-semibold text-slate-700 dark:text-slate-200">{globalSettings.activeSchoolYear}</span> will be
        erased, and the app will restart empty on SY{' '}
        <span className="font-semibold text-slate-700 dark:text-slate-200">{rolloverYear}</span>. Confirm that the backup
        archive you downloaded is saved somewhere safe before proceeding.
        <span className="block mt-2 font-semibold text-pretty text-red-600 dark:text-red-400">
          This cannot be undone.
        </span>
      </DangerConfirmModal>

      <DangerConfirmModal
        isOpen={showCleanupConfirm}
        title="Free Up Storage"
        confirmLabel="Free up space"
        onClose={() => setShowCleanupConfirm(false)}
        onConfirm={handleStorageCleanup}
      >
        This shrinks the logos stored on this device to a print-friendly size
        {storageSnapshot.duplicateLogoCopies > 0 && (
          <>
            {' '}and removes {storageSnapshot.duplicateLogoCopies} class logo
            {storageSnapshot.duplicateLogoCopies === 1 ? ' copy' : ' copies'} that{' '}
            {storageSnapshot.duplicateLogoCopies === 1 ? 'matches' : 'match'} the System Settings logos
            ({formatBytes(storageSnapshot.duplicateLogoBytes)})
          </>
        )}
        .
        <span className="mt-2 block">
          Grades, rosters, attendance, and audit logs are not deleted. Current usage is{' '}
          {formatBytes(storageSnapshot.totalBytes)} of {formatBytes(storageSnapshot.quotaBytes)}.
        </span>
      </DangerConfirmModal>

      {/* Developer Error Log Console Modal */}
      {showDevLog && (
        <DevErrorLogModal
          isOpen={showDevLog}
          onClose={() => setShowDevLog(false)}
        />
      )}
    </div>
  );
}
