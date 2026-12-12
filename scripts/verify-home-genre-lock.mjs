/*
 * Verifies the frozen home-genre lock in docs/frozen-home-genre.lock.json.
 *
 * The user explicitly froze the Preyone Home "carbon control-room" design
 * (electric cyan signal palette, amber energy accent, Space Grotesk +
 * JetBrains Mono type) on 2026-12-12 after it was deployed to
 * homeautomate.preyone.com and verified end to end. A mismatch means the
 * locked design changed without approval.
 *
 * Hashes are SHA-256 of LF-normalized bytes (CRLF-insensitive), so Windows
 * and Linux checkouts agree.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = path.join(root, 'docs', 'frozen-home-genre.lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

const lf = (buf) => buf.toString('utf8').replace(/\r\n/g, '\n');

let failed = 0;
console.log(`Home genre lock: ${lock.lock} (${lock.lockedAt})`);
for (const [rel, expected] of Object.entries(lock.files)) {
  let actual;
  try {
    actual = createHash('sha256').update(lf(readFileSync(path.join(root, rel)))).digest('hex');
  } catch {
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
  console.error(`\n${failed} locked file(s) differ. Get explicit user approval and update docs/frozen-home-genre.lock.json before changing them.`);
  process.exit(1);
}
console.log('\nAll locked files match.');
