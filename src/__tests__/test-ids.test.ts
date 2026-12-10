// Node types are scoped to this file; app code must not see Node globals.
/// <reference types="node" />
import fs from 'fs';
import path from 'path';

import { ALL_TEST_IDS, TEST_IDS } from '@/constants/test-ids';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC_DIR = path.join(ROOT, 'src');
const FLOWS_DIR = path.join(ROOT, '.maestro');

function listFiles(dir: string, ext: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : listFiles(full, ext);
    return ext.test(entry.name) ? [full] : [];
  });
}

// `id: "feeding-start"`, `id: 'feeding-start'` or `id: feeding-start` in a Maestro selector, and ids
// handed to a sub-flow through its env, like `SAVE_ID: feeding-save`
const FLOW_ID = /^\s*-?\s*(?:id|[A-Z][A-Z_]*_ID):\s*["']?([^"'\s#]+)["']?/gm;

describe('E2E test ids', () => {
  it('are unique', () => {
    expect(new Set(ALL_TEST_IDS).size).toBe(ALL_TEST_IDS.length);
  });

  it('cover every id the Maestro flows use', () => {
    const missing = listFiles(FLOWS_DIR, /\.ya?ml$/).flatMap((file) =>
      [...fs.readFileSync(file, 'utf8').matchAll(FLOW_ID)]
        .map((match) => match[1])
        // Flow parameters like ${ID} are resolved by the runner
        .filter((id) => !id.startsWith('${') && !ALL_TEST_IDS.includes(id))
        .map((id) => `${path.relative(ROOT, file)}: ${id}`),
    );
    expect(missing).toEqual([]);
  });

  it('are all rendered somewhere in src/', () => {
    const source = listFiles(SRC_DIR, /\.tsx?$/)
      .filter((file) => !file.endsWith(path.join('constants', 'test-ids.ts')))
      .map((file) => fs.readFileSync(file, 'utf8'))
      .join('\n');
    const unused = Object.keys(TEST_IDS).filter((key) => !source.includes(`TEST_IDS.${key}`));
    expect(unused).toEqual([]);
    expect(source).toContain('contractionStrengthId(');
    expect(source).toContain('sleepTypeId(');
  });
});
