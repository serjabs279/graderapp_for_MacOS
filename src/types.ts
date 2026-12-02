export type SubjectType = 'English' | 'Filipino' | 'Mathematics' | 'Science' | 'AP' | 'Values Education' | 'Music & Arts' | 'PE & Health' | 'TLE';

// ─── Adviser Portal Types ────────────────────────────────────────────────────

export type HonorsLabel = 'With Highest Honors' | 'With High Honors' | 'With Honors' | null;
export type PromotionStatus = 'Promoted' | 'Retained' | 'To be Finalized';
export type ObservedValueRating = 'AO' | 'SO' | 'RO' | 'NO' | '';

export interface HonorsCriteria {
  highestHonors: { minAverage: number; minAnySubject: number };
  highHonors:    { minAverage: number; minAnySubject: number };
  honors:        { minAverage: number; minAnySubject: number };
}

export interface LanguageSubjectGroup {
  label: string;     // e.g. 'Languages'
  subjects: string[]; // e.g. ['English', 'Filipino']
}

export interface LearnerObservedValues {
  studentLRN: string;
  quarters: Record<string, {
    responsible:     ObservedValueRating;
    obedient:        ObservedValueRating;
    compassionate:   ObservedValueRating;
    kind:            ObservedValueRating;
    serviceOriented: ObservedValueRating;
  }>;
}

export interface MonthAttendance {
  schoolDays: number;  // total school days (set globally per month)
  daysAbsent: number;  // adviser-entered per student
}

export interface StudentAttendance {
  studentLRN: string;
  months: Record<string, MonthAttendance>; // key = month label e.g. 'June'
}

export interface AttendanceConfig {
  months: string[];                           // ordered month labels
  schoolDaysPerMonth: Record<string, number>; // global school days per month
}

export interface ImportedSubjectGrades {
  subjectUID: string;
  subjectName: string;
  quarterKey: string;               // e.g. '1st Quarter' or 'Semester 1'
  isLanguageGroup: boolean;
  isMAPEHGroup?: boolean;           // JHS-only composite marker
  grades: Record<string, number>;   // LRN → final grade
  // LRN → learner name as printed on the imported file. Kept so data-health
  // reports can name a learner whose LRN is missing from the Masterlist.
  studentNames?: Record<string, string>;
  // For language/composite groups only: raw per-component grades before averaging
  languageRawGrades?: Record<string, Record<string, number>>; // subjectName → LRN → grade
  isLocked: boolean;
  lockedAt?: string;
  importedAt: string;
  isDirectEntry?: boolean;          // true when created by Adviser Direct Grade Entry
  directEntryTeacher?: string;       // Optional name of part-time teacher
  // Locked in when the adviser finalizes the quarter: does this subject run all year
  // (one name across every quarter) or only inside its semester (Q1-Q2 or Q3-Q4)?
  subjectDuration?: 'Whole Year' | 'One Semester';
}

export interface GradebookSnapshot {
  schemaVersion: 1;
  exportedAt: string;
  project: Project;
}

export interface SubjectGradeExportJSON {
  version: '1.0';
  exportType: 'SRPHS_SUBJECT_GRADES';
  exportTimestamp: string;
  subjectUID: string;
  subjectName: string;
  schoolYear: string;
  gradeLevel: string;
  section: string;
  teacherName: string;
  workspace: 'JHS' | 'SHS';
  quarters: {
    quarterKey: string;
    grades: {
      lrn: string;
      studentName: string;
      grade: number;
      status?: 'Active' | 'Transferred' | 'Dropped';
    }[];
  }[];
  /** Full raw gradebook included so the same file can restore this section. */
  gradebookSnapshot?: GradebookSnapshot;
}

export interface OverrideLogEntry {
  id: string;
  timestamp: string;
  adviserName: string;
  studentLRN: string;
  studentName: string;
  subjectUID?: string;
  subjectName?: string;
  quarterKey?: string;
  action:
    | 'Student Added'
    | 'Student Edited'
    | 'Student Deleted'
    | 'Manual Grade Entry'
    | 'Grade Edited'
    | 'Subject Imported'
    | 'Subject Replaced'
    | 'Subject Locked'
    | 'Subject Unlocked'
    | 'Direct Grade Entry Created'
    | 'Direct Grade Saved'
    | 'Direct Grade Edited'
    | 'Subject Renamed'
    | 'Subject Deleted'
    | 'Quarter Finalized'
    | 'Quarter Reopened';
  previousValue?: string;
  newValue?: string;
  reason: string;
}

export interface AdviserStudent {
  lrn: string;
  name: string;
  sex: 'Male' | 'Female';
  age?: number;
  birthdate?: string;     // YYYY-MM-DD or MM/DD/YYYY for DepEd SF10
  trackStrand?: string;   // SHS student-specific track & strand
}

export interface AdviserClass {
  id: string;              // group key: 'SY|GradeLevel|Section'
  schoolYear: string;
  gradeLevel: string;
  section: string;
  workspace: 'JHS' | 'SHS';
  adviserName: string;
  principalName: string;
  students: AdviserStudent[];
  subjectOrder: string[];
  languageGroups: LanguageSubjectGroup[];
  honorsCriteria: HonorsCriteria;
  promotionPassingGrade: number;
  manualPromotionStatus: Record<string, 'Promoted' | 'Retained'>; // LRN → override
  observedValues: LearnerObservedValues[];
  attendance: StudentAttendance[];
  attendanceConfig: AttendanceConfig;
  importedGrades: ImportedSubjectGrades[];
  overrideLog: OverrideLogEntry[];
  // quarterKey → ISO timestamp when the adviser finalized that quarter's
  // subject timeframes. A finalized quarter is locked until it is reopened.
  finalizedQuarters?: Record<string, string>;
  // Quarter the adviser is actively editing (reopened, or grades saved through
  // direct entry). The portal's finalize gate skips it so editing never
  // deadlocks on asking to finalize the very quarter being worked on.
  editingQuarter?: string;
  schoolLogoBase64?: string;
  depedLogoBase64?: string;
  trackStrand?: string;   // SHS only — default / section track & strand
  availableTracksStrands?: string[]; // SHS only — global list of selectable tracks & strands
  schoolId?: string;      // DepEd 6-digit School ID (e.g. '301234')
  division?: string;      // DepEd Division (e.g. 'Division of Bohol')
  region?: string;        // DepEd Region (e.g. 'Region VII - Central Visayas')
  district?: string;      // DepEd District
}


export interface Assessment {
  id: string;
  name: string;
  category: 'WOW' | 'PPT' | 'QSTE';
  perfectScore: number;
  date?: string;
  description?: string;
  order: number;
  reassessmentEnabled?: boolean; // mastery-based reassessment trigger
  externalSource?: {
    app: 'tsek';
    examCode: string;
    exportTimestamp: string;
    importedAt: string;
  };
}

export interface Student {
  id: string;
  lrn: string; // 12-digit Learner Reference Number
  name: string;
  sex: 'Male' | 'Female';
  studentNumber?: string;
  status: 'Active' | 'Dropped' | 'Transferred';
}

export interface SubjectWeight {
  wow: number; // e.g. 0.30
  ppt: number; // e.g. 0.50
  qste: number; // e.g. 0.20
}

export interface ReassessmentSettings {
  enabled: boolean;
  masteryThreshold: number; // e.g. 75 (percentage of perfect score)
  interventionThreshold: number; // e.g. 50 (percentage of class below mastery to trigger reteach recommendation)
  policy: 'Average' | 'Highest' | 'Replacement';
}

export interface GradeAdjustmentEntry {
  studentId: string;
  studentName?: string;
  originalGrade: number;
  adjustedGrade: number;
  difference: number;
  wwAdjustment: number;
  ptAdjustment: number;
  qeAdjustment: number;
  reason: string;
  teacherName: string;
  subject: string;
  timestamp: string;
}

export interface QuarterData {
  assessments: Assessment[];
  scores: Record<string, Record<string, number>>; // studentId -> assessmentId -> score
  reassessmentScores?: Record<string, Record<string, number>>; // studentId -> assessmentId -> reassessmentScore
  adjustmentModeEnabled?: boolean;
  adjustments?: Record<string, GradeAdjustmentEntry>; // studentId -> GradeAdjustmentEntry
}

export interface Project {
  id: string;
  schoolName: string;
  schoolYear: string;
  gradeLevel: string;
  section: string;
  subject: string; // Changed from SubjectType to allow custom SHS subjects
  teacherName: string;
  passingGrade: number; // e.g. 75
  depedPolicy: '2015' | '2027'; // '2015' = 0-Based Grading, '2027' = MATATAG
  students: Student[];
  quarters: Record<string, QuarterData>;
  lastActiveQuarter?: string;
  isArchived?: boolean;
  isCompleted?: boolean;
  createdAt: string;
  updatedAt: string;
  reassessmentSettings?: ReassessmentSettings; // mastery-based reassessment settings
  // Senior High School Specific Workspace fields
  workspace?: 'JHS' | 'SHS';
  semester?: 'Semester 1' | 'Semester 2';
  projectDuration?: 'Whole Year' | 'One Semester';
  assessmentProfileId?: string; // e.g. 'profile-1', 'old-core', 'custom', etc.
  customWeights?: { wow: number; ppt: number; qste: number }; // used when assessmentProfileId === 'custom'
  subjectUID?: string;           // e.g. 'SUB-2026-000145' — auto-generated, immutable
}

export interface GlobalSettings {
  schoolName: string;
  teacherName: string;
  principalName?: string;    // School Principal / Head Teacher shown on printed reports
  defaultPassingGrade: number;
  theme: 'light' | 'dark';
  language: 'English' | 'Filipino';
  depedPolicy: '2015' | '2027';
  calendarType?: 'Quarter' | 'Trimester'; // Defines active academic structure
  subjects: Record<SubjectType, SubjectWeight>;
  // Adviser Portal
  adviserClasses?: AdviserClass[];
  activeAdviserClassId?: string;
  subjectUIDCounter?: number;  // increments each time a new project is created
  // System-wide logos (used as defaults for SF9 when adviser class has no logos)
  depedLogoBase64?: string;
  schoolLogoBase64?: string;
  // Academic Year Rollover
  activeSchoolYear?: string;
  // Cloud integrations
  googleDriveLink?: string;  // Permanently saved Google Drive folder URL for file sharing
  // DepEd Institutional Details (for SF9 and SF10 permanent records)
  schoolId?: string;         // DepEd 6-digit School ID (e.g. 301234)
  division?: string;         // DepEd Division (e.g. Division of Bohol)
  region?: string;           // DepEd Region (e.g. Region VII - Central Visayas)
  district?: string;         // DepEd District (e.g. Talibon II)
}

// ─── Archive System ──────────────────────────────────────────────────────────

export const ARCHIVE_VERSION = '1.0';
export const APP_VERSION = '2.0.5';
// Keep older versions listed here whenever ARCHIVE_VERSION is bumped, so old
// archives stay readable. Shape changes need a normalizer in archiveValidation.
export const SUPPORTED_ARCHIVE_VERSIONS: readonly string[] = ['1.0'];

export interface ArchiveMetadata {
  archiveVersion: string;   // ARCHIVE_VERSION — used for compatibility checks
  appVersion: string;       // APP_VERSION — for informational display
  schoolYear: string;       // e.g. '2026-2027'
  calendarType: 'Quarter' | 'Trimester';
  createdAt: string;        // ISO timestamp
  createdBy: string;        // teacherName at time of export
  totalProjects: number;
  totalStudents: number;
  totalAdviserClasses: number;
}

export interface ArchiveFile {
  metadata: ArchiveMetadata;
  projects: Project[];
  adviserClasses: AdviserClass[];
  globalSettings: GlobalSettings;
}

/** Validation result returned by validateArchive() */
export interface ArchiveValidationResult {
  valid: boolean;
  archive: ArchiveFile | null;
  error: string | null;
}
