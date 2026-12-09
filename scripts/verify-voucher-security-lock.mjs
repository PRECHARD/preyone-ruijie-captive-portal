/*
 * Verifies the frozen voucher-security lock in docs/frozen-voucher-security.lock.json.
 *
 * The user explicitly froze these files on 2026-12-09 after the signed-serial /
 * shelf-life / verify-link / device-lock work was deployed and verified in
 * production. Run this before any task that touches voucher security: a
 * mismatch means the freeze was broken (or deliberately re-approved and the
 * manifest was not updated).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = path.join(root, 'docs', 'frozen-voucher-security.lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

let failed = 0;
console.log(`Voucher security lock: ${lock.lock} (${lock.lockedAt})`);
for (const [rel, expected] of Object.entries(lock.files)) {
  let actual;
  try {
    actual = createHash('sha256').update(readFileSync(path.join(root, rel))).digest('hex');
  } catch (err) {
    failed += 1;
    console.error(`  MISSING  ${rel}`);
    continue;
  }
  if (actual === expected) {
    console.log(`  ok       ${rel}`);
  } else {
    failed += 1;
    console.error(`  CHANGED  ${rel}`);
    console.error(`           expected ${expected}`);
    console.error(`           actual   ${actual}`);
  }
}

if (failed) {
  console.error(`\n${failed} locked file(s) differ. Get explicit user approval and update docs/frozen-voucher-security.lock.json before changing them.`);
  process.exit(1);
}
console.log('\nAll locked files match.');
