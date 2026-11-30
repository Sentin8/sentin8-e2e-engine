// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/state.test.mjs - the run-scoped state channel: atomic writes, merge
// rules, and the loudly-failing precondition.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { StateStore } = await import('../src/state.ts');
const { writeRunId, readRunId, generateRunId } = await import('../src/run-id.ts');

/** A store backed by a fresh temp directory. */
function freshStore() {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-state-'));
  return { store: new StateStore(join(dir, '.e2e-state.json')), dir };
}

test('a missing state file reads as an empty object', () => {
  const { store, dir } = freshStore();
  try {
    assert.deepEqual(store.load(), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('update merges and persists, ignoring empty values', () => {
  const { store, dir } = freshStore();
  try {
    store.update({ orgId: 'o-1', envId: 'e-1' });
    store.update({ orgId: '', envId: undefined, appId: 'a-1' });
    const s = store.load();
    assert.equal(s.orgId, 'o-1');
    assert.equal(s.envId, 'e-1');
    assert.equal(s.appId, 'a-1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('require throws naming the producer when a key is missing', () => {
  const { store, dir } = freshStore();
  try {
    assert.throws(() => store.require('ticketId', 'group C'), /group "group C" must run first/);
    store.update({ ticketId: 't-1' });
    assert.equal(store.require('ticketId', 'group C'), 't-1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reset removes the file', () => {
  const { store, dir } = freshStore();
  try {
    store.update({ id: '1' });
    store.reset();
    assert.deepEqual(store.load(), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run id is persisted once and read back by another reader', () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-runid-'));
  try {
    const id = writeRunId(undefined, dir);
    assert.match(id, /^[a-z0-9]+$/);
    // A fresh module-level read would hit the cache; the FILE is the contract.
    assert.equal(readRunId(dir), id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('generateRunId is short slug-safe and varies', () => {
  const a = generateRunId();
  const b = generateRunId();
  assert.match(a, /^[a-z0-9]{1,16}$/);
  assert.notEqual(a, b);
});
