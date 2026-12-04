/*
 * Verifies the frozen invoice workspace (invoice.preyone.com SPA).
 *
 * The user froze invoice development on 2026-12-04 after the Dashboard
 * landing, trade-in deductions and POS receipt-logo fixes shipped. Any change
 * to the manifest files requires explicit approval and a refreshed manifest in
 * the same commit.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(path.join(root, 'docs/frozen-invoice-workspace.lock.json'), 'utf8'));
const normalized = (rel) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
console.log(`Invoice workspace lock: ${lock.lock} (${lock.lockedAt})`);

for (const [rel, expected] of Object.entries(lock.files)) {
  let actual;
  try {
    actual = createHash('sha256').update(readFileSync(path.join(root, rel))).digest('hex');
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

function expectContains(rel, needle, label) {
  try {
    if (normalized(rel).includes(needle)) {
      console.log(`  ok       ${label}`);
    } else {
      failed += 1;
      console.error(`  BROKEN   ${label} (${rel})`);
    }
  } catch {
    failed += 1;
    console.error(`  MISSING  ${rel}`);
  }
}

// The two behaviours the freeze is protecting at the shell level.
expectContains('invoice/src/App.tsx', "if (clean.endsWith('/documents')) return 'documents';", 'explicit /documents route');
expectContains('invoice/src/App.tsx', '// on the Dashboard. The documents register is reached explicitly at', 'root/unknown paths land on Dashboard');
expectContains('invoice/src/App.tsx', "navigate('dashboard');", 'sign-in lands on Dashboard');
expectContains('invoice/src/DocumentSheet.tsx', 'trade_in_figure', 'A4 sheet renders the trade-in allowance');

if (failed) {
  console.error(`\n${failed} locked invoice-workspace check(s) failed.`);
  process.exit(1);
}
console.log('\nAll invoice workspace lock checks match.');
