/*
 * Verifies the frozen invoice A4 document print/PDF layout.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(path.join(root, 'docs/frozen-invoice-a4.lock.json'), 'utf8'));
const normalized = (rel) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
console.log(`Invoice A4 layout lock: ${lock.lock} (${lock.lockedAt})`);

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

expectContains('invoice/src/document.css', '@page { size: A4 portrait; margin: 8mm; }', 'A4 page margin');
expectContains('invoice/src/DocumentSheet.tsx', 'className="a4-band-doc-id-code"', 'document ID rendered in footer');
expectContains('invoice/src/pdf.ts', 'A4_SHEET_WIDTH_MM', 'PDF uses shared A4 geometry');

const sheet = normalized('invoice/src/DocumentSheet.tsx');
const pdf = normalized('invoice/src/pdf.ts');
// The Preyone-only footer QR encodes the verify link (uppercase alphanumeric
// payload so the QR stays compact); the /verify URL must never be printed as
// visible text, and the vector fallback must not carry it at all.
const sheetWithoutQrPayload = sheet.replace(/HTTPS:\/\/PREYONE\.COM\/V\/[^`'"]*/gi, '');
if (sheetWithoutQrPayload.includes('preyone.com/verify') || pdf.includes('preyone.com/verify')) {
  failed += 1;
  console.error('  BROKEN   A4 footer still prints a /verify URL as visible text');
} else if (!sheet.includes('a4-band-verify-qr') || !/HTTPS:\/\/PREYONE\.COM\/V\//.test(sheet)) {
  failed += 1;
  console.error('  BROKEN   A4 footer is missing the Preyone verify QR payload');
} else {
  console.log('  ok       verify QR payload inside footer, no visible /verify URL');
}

if (failed) {
  console.error(`\n${failed} locked invoice-layout check(s) failed.`);
  process.exit(1);
}
console.log('\nAll invoice A4 layout lock checks match.');
