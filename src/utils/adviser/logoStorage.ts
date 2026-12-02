/**
 * Logo storage cleanup.
 *
 * Adviser classes may hold their own copy of the school / DepEd logo even
 * though they render the System Settings copy by default. When both copies are
 * identical the class copy is pure duplication, so it can be dropped without
 * changing what is printed on SF-9s, certificates, or exports.
 */

import { AdviserClass } from '../../types';

export interface LogoSet {
  schoolLogoBase64?: string;
  depedLogoBase64?: string;
}

export interface DuplicateLogoCleanup {
  classes: AdviserClass[];
  removed: number;
}

function stripField(
  cls: AdviserClass,
  field: 'schoolLogoBase64' | 'depedLogoBase64',
  globalLogo?: string
): { cls: AdviserClass; removed: boolean } {
  const value = cls[field];
  if (!value) {
    if (value === '') {
      const cleaned = { ...cls };
      delete cleaned[field];
      return { cls: cleaned, removed: false };
    }
    return { cls, removed: false };
  }
  if (globalLogo && value === globalLogo) {
    const cleaned = { ...cls };
    delete cleaned[field];
    return { cls: cleaned, removed: true };
  }
  return { cls, removed: false };
}

/**
 * Drops class logo overrides that are identical to the System Settings logos.
 * Empty-string placeholders (saved by older versions) are also removed.
 */
export function stripDuplicateClassLogos(
  classes: AdviserClass[],
  globalLogos: LogoSet
): DuplicateLogoCleanup {
  let removed = 0;
  const next = classes.map(cls => {
    const school = stripField(cls, 'schoolLogoBase64', globalLogos.schoolLogoBase64);
    const deped = stripField(school.cls, 'depedLogoBase64', globalLogos.depedLogoBase64);
    removed += Number(school.removed) + Number(deped.removed);
    return school.cls === cls && deped.cls === school.cls ? cls : deped.cls;
  });
  return { classes: next, removed };
}

export function classStorageBytes(cls: AdviserClass): number {
  const serialized = JSON.stringify(cls);
  if (typeof Blob !== 'undefined') {
    return new Blob([serialized]).size;
  }
  return serialized.length * 2;
}

export interface ClassSizeInfo {
  id: string;
  bytes: number;
}

/** Largest adviser classes first, for the storage cleanup dialog. */
export function largestAdviserClasses(classes: AdviserClass[], limit = 3): ClassSizeInfo[] {
  return classes
    .map(cls => ({ id: cls.id, bytes: classStorageBytes(cls) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit);
}
