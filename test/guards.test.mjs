// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/guards.test.mjs - the subtitle rule, the no-backdoor scan, and the
// documented device-flow exemption.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { scanSubtitles, scanBackdoor, assertSubtitles, assertNoBackdoor, takeFleetLock } = await import(
  '../src/guards.ts'
);
const { subtitleOf, scenarioIdOf, isPlumbing } = await import('../src/observer.ts');

/** Create a temp `tests/` dir with one file. */
function withSpec(source) {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-guard-'));
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, 'tests', 'x.spec.ts'), source, 'utf-8');
  return dir;
}

/** A fake Playwright TestInfo carrying the given annotations. */
function testInfo(annotations) {
  return { annotations };
}

test('scenarioIdOf takes everything before the first colon', () => {
  assert.equal(scenarioIdOf('S-C-03: the desk triages a ticket'), 'S-C-03');
  assert.equal(scenarioIdOf('ACC-06: debits equal credits'), 'ACC-06');
  assert.equal(scenarioIdOf('no colon title'), 'no colon title');
});

test('subtitleOf joins duplicate annotations and trims them', () => {
  assert.equal(
    subtitleOf(testInfo([{ type: 'subtitle', description: ' first ' }, { type: 'subtitle', description: 'second' }])),
    'first second',
  );
  assert.equal(subtitleOf(testInfo([{ type: 'issue', description: 'x' }])), undefined);
});

test('isPlumbing recognises fixture noise but not scenario narration', () => {
  assert.equal(isPlumbing('[cli] signed in'), true);
  assert.equal(isPlumbing('[api] GET -> 200'), true);
  assert.equal(isPlumbing('the desk triaged the ticket'), false);
});

test('scanSubtitles flags a test without a subtitle annotation', () => {
  const dir = withSpec(`
test('ACC-06: debits equal credits', async ({ page }) => { await page.goto('/'); });
`);
  try {
    const gaps = scanSubtitles(join(dir, 'tests'));
    assert.equal(gaps.length, 1);
    assert.match(gaps[0].title, /ACC-06/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanSubtitles accepts a test that carries one', () => {
  const dir = withSpec(`
test(
  'ACC-06: debits equal credits',
  { annotation: { type: 'subtitle', description: 'If the trial balance disagrees nothing else can be trusted.' } },
  async ({ page }) => { await page.goto('/'); },
);
`);
  try {
    assert.deepEqual(scanSubtitles(join(dir, 'tests')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('assertSubtitles fails loudly naming the spec', () => {
  const dir = withSpec(`test('X-1: no subtitle here', async () => {});\n`);
  try {
    assert.throws(() => assertSubtitles(join(dir, 'tests')), /X-1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanBackdoor flags psql, a DSN, and a raw infra port', () => {
  const dir = withSpec(`
const a = 'psql -c "select 1"';
const b = process.env.DATABASE_URL;
const c = 'http://localhost:5432';
`);
  try {
    const violations = scanBackdoor(join(dir, 'tests'));
    assert.ok(violations.length >= 3, `expected >=3 violations, got ${violations.length}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanBackdoor skips a line carrying a documented exemption marker', () => {
  const dir = withSpec(`
const device = fetch('https://auth/oauth/device'); // e2e-exempt: device-flow
const token = fetch('https://auth/oauth/token');   // e2e-exempt: device-flow
`);
  try {
    assert.deepEqual(scanBackdoor(join(dir, 'tests')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanBackdoor ignores SQL-looking text inside a comment', () => {
  const dir = withSpec(`// never do INSERT INTO email8.domains here\nconst x = 1;\n`);
  try {
    assert.deepEqual(scanBackdoor(join(dir, 'tests')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('assertNoBackdoor passes a clean suite and fails a dirty one', () => {
  const clean = withSpec(`const x = 1;\n`);
  const dirty = withSpec(`const dsn = process.env.DATABASE_URL;\n`);
  try {
    assert.doesNotThrow(() => assertNoBackdoor(join(clean, 'tests')));
    assert.throws(() => assertNoBackdoor(join(dirty, 'tests')), /no-backdoor guard/);
  } finally {
    rmSync(clean, { recursive: true, force: true });
    rmSync(dirty, { recursive: true, force: true });
  }
});

test('takeFleetLock refuses a second holder and names it', () => {
  const root = mkdtempSync(join(tmpdir(), 'e2e-lock-'));
  try {
    mkdirSync(join(root, 'sentin8'), { recursive: true });
    writeFileSync(join(root, '.env'), 'SENTIN8_DOMAIN=x.dev\n');
    const held = takeFleetLock(root, 'run-a');
    try {
      assert.throws(() => takeFleetLock(root, 'run-b'), /another run holds/);
    } finally {
      held.release();
    }
    // After release a new run may take it.
    const again = takeFleetLock(root, 'run-c');
    again.release();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
