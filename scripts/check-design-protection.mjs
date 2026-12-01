import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Existing KY-031 logic was pinned before ANY visual changes. Compare to that,
// not to 0.19.0 (which would incorrectly attribute upstream notification work).
const baseline = 'da6b8b6d2b12294992a7b5182182484dc9f4b0db';
const files = execFileSync('git', ['diff', '--name-only', baseline], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
const protectedFiles = files.filter(file => (/^(backend\/|src\/(domain|application|infrastructure)\/)/.test(file)
  && file !== 'backend/deploy/upgrade-design.py')
  || /^src\/features\/[^/]+\/model\//.test(file)
  || /^src\/app\/(router|useNavigation|providers\/AppProvider|useNativeSmsReader)/.test(file)
  || /^(src\/sw\.ts|src\/shared\/lib\/(money|currency|format|digits|jalali)\.)/.test(file));
assert.deepEqual(protectedFiles, [], 'visual work must not change protected logic or contracts');
const previousLock = JSON.parse(execFileSync('git', ['show', baseline + ':package-lock.json'], { encoding: 'utf8' }));
const currentLock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
for (const lock of [previousLock, currentLock]) { delete lock.version; delete lock.packages[''].version; }
assert.deepEqual(currentLock, previousLock, 'only release version fields may change in the lockfile');
console.log(`PASS design protection: runtime, financial logic, API/schema and dependencies unchanged from ${baseline}; release installer/version metadata checked separately`);
