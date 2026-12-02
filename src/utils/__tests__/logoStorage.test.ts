import test from 'node:test';
import assert from 'node:assert/strict';
import { AdviserClass } from '../../types.ts';
import { createDefaultAdviserClass } from '../adviserUtils.ts';
import {
  classStorageBytes,
  largestAdviserClasses,
  stripDuplicateClassLogos,
} from '../adviser/logoStorage.ts';

const LOGO = 'data:image/png;base64,AAAA';
const OTHER_LOGO = 'data:image/png;base64,BBBB';

function makeClass(workspace: 'JHS' | 'SHS' = 'SHS'): AdviserClass {
  return createDefaultAdviserClass('2026-2027', workspace === 'SHS' ? 'Grade 11' : 'Grade 8', 'Rizal', workspace);
}

test('removes class logo copies that match the System Settings logos', () => {
  const cls: AdviserClass = {
    ...makeClass(),
    schoolLogoBase64: LOGO,
    depedLogoBase64: OTHER_LOGO,
  };

  const { classes, removed } = stripDuplicateClassLogos([cls], {
    schoolLogoBase64: LOGO,
    depedLogoBase64: OTHER_LOGO,
  });

  assert.equal(removed, 2);
  assert.equal(classes[0].schoolLogoBase64, undefined);
  assert.equal(classes[0].depedLogoBase64, undefined);
});

test('keeps a class logo that differs from the System Settings logo', () => {
  const cls: AdviserClass = { ...makeClass(), schoolLogoBase64: OTHER_LOGO };
  const original = cls.schoolLogoBase64;

  const { classes, removed } = stripDuplicateClassLogos([cls], { schoolLogoBase64: LOGO });

  assert.equal(removed, 0);
  assert.equal(classes[0].schoolLogoBase64, original);
});

test('keeps class logos when System Settings has no logo to fall back to', () => {
  const cls: AdviserClass = { ...makeClass(), schoolLogoBase64: LOGO };

  const { classes, removed } = stripDuplicateClassLogos([cls], {});

  assert.equal(removed, 0);
  assert.equal(classes[0].schoolLogoBase64, LOGO);
});

test('drops empty-string logo placeholders without counting them as removed copies', () => {
  const cls = { ...makeClass(), schoolLogoBase64: '', depedLogoBase64: '' } as AdviserClass;

  const { classes, removed } = stripDuplicateClassLogos([cls], { schoolLogoBase64: LOGO });

  assert.equal(removed, 0);
  assert.equal('schoolLogoBase64' in classes[0], false);
  assert.equal('depedLogoBase64' in classes[0], false);
});

test('largestAdviserClasses orders by serialized size and honours the limit', () => {
  const small = makeClass();
  const big: AdviserClass = {
    ...makeClass(),
    // Padding-like bulk keeps the fixture honest about size ordering.
    languageGroups: Array.from({ length: 40 }, (_, i) => ({
      label: `Group ${i}`,
      subjects: [`Subject ${i}`, `Subject ${i} B`],
    })),
  };

  assert.ok(classStorageBytes(big) > classStorageBytes(small));
  const sizes = largestAdviserClasses([small, big], 1);
  assert.equal(sizes.length, 1);
  assert.equal(sizes[0].id, big.id);
});
