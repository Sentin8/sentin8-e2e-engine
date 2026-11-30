// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/cli.test.mjs - the CLI envelope parser and idempotency rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { parseCliJson, jsonObj, extractId, assertCliOk } = await import('../src/cli.ts');

test('parseCliJson starts at the first JSON line, skipping a version banner', () => {
  const out = ['sentin8-cli v1.0.0 (debug build)', '{"id":"abc","name":"x"}'].join('\n');
  assert.deepEqual(parseCliJson(out), { id: 'abc', name: 'x' });
});

test('parseCliJson accepts an array body', () => {
  assert.deepEqual(parseCliJson('[{"id":1}]'), [{ id: 1 }]);
});

test('parseCliJson ignores a brace inside a log line', () => {
  const out = ['warn: saw { during work', '{"ok":true}'].join('\n');
  assert.deepEqual(parseCliJson(out), { ok: true });
});

test('parseCliJson returns undefined for non-JSON output', () => {
  assert.equal(parseCliJson('just text'), undefined);
});

test('jsonObj throws an actionable error when the body is absent', () => {
  assert.throws(
    () => jsonObj({ exitCode: 0, stdout: 'no json', stderr: '', cmdLine: 'x y' }),
    /expected an object body/,
  );
});

test('extractId prefers the body id over a stray UUID in text', () => {
  const body = { id: 'body-id' };
  const stdout = '11111111-2222-3333-4444-555555555555';
  assert.equal(extractId({ exitCode: 0, stdout, stderr: '', json: body, cmdLine: '' }), 'body-id');
});

test('extractId falls back to the first UUID in text', () => {
  const stdout = 'created 11111111-2222-3333-4444-555555555555 ok';
  assert.equal(
    extractId({ exitCode: 0, stdout, stderr: '', cmdLine: '' }),
    '11111111-2222-3333-4444-555555555555',
  );
});

test('assertCliOk surfaces stderr on a non-zero exit', () => {
  assert.throws(
    () => assertCliOk({ exitCode: 2, stdout: '', stderr: 'boom', cmdLine: 'x' }, 'create the org'),
    /create the org[\s\S]*boom/,
  );
});
