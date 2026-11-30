// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/env.test.mjs - configuration resolution: the packaging defect class.
//
// The tree root must resolve by IDENTITY, never by module depth: inside
// `node_modules` a `../../..` walk lands in the wrong place. These tests pin
// that behaviour, the `.env` precedence rules, and the no-fallback domain rule.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { parseDotenv, isTreeRoot, treeRoot, loadTreeEnv, domain, cliBin } = await import(
  '../src/env.ts'
);

/** Build a throwaway tree: `<root>/.env` + `<root>/sentin8/`. */
function makeTree(domainValue) {
  const root = mkdtempSync(join(tmpdir(), 'e2e-engine-'));
  mkdirSync(join(root, 'sentin8'), { recursive: true });
  writeFileSync(join(root, '.env'), `SENTIN8_DOMAIN=${domainValue}\n`, 'utf-8');
  return root;
}

test('parseDotenv reads only the recognised keys, skipping comments and blanks', () => {
  const pairs = parseDotenv([
    '# a comment',
    '',
    'SENTIN8_DOMAIN=local.sentin8.dev',
    'export SENTIN8_TLS_PQ_MODE=classical',
    'UNRELATED=ignored',
    'SENTIN8_CLI_PROFILE="debug"',
  ].join('\n'));
  const map = Object.fromEntries(pairs.map((p) => [p.key, p.value]));
  assert.equal(map.SENTIN8_DOMAIN, 'local.sentin8.dev');
  assert.equal(map.SENTIN8_TLS_PQ_MODE, 'classical');
  assert.equal(map.SENTIN8_CLI_PROFILE, 'debug');
  assert.equal(map.UNRELATED, undefined);
});

test('parseDotenv does not interpolate a value', () => {
  const pairs = parseDotenv('SENTIN8_DOMAIN=${OTHER}.dev\n');
  assert.equal(pairs[0].value, '${OTHER}.dev');
});

test('isTreeRoot requires BOTH .env and sentin8/', () => {
  const root = makeTree('x.dev');
  try {
    assert.equal(isTreeRoot(root), true);
    const onlyEnv = mkdtempSync(join(tmpdir(), 'e2e-engine-'));
    try {
      writeFileSync(join(onlyEnv, '.env'), 'SENTIN8_DOMAIN=y.dev\n');
      assert.equal(isTreeRoot(onlyEnv), false);
    } finally {
      rmSync(onlyEnv, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('treeRoot walks up from a nested directory by identity', () => {
  const root = makeTree('walk.dev');
  try {
    const deep = join(root, 'a', 'b', 'c');
    mkdirSync(deep, { recursive: true });
    const saved = process.env.SENTIN8_REPO_ROOT;
    delete process.env.SENTIN8_REPO_ROOT;
    try {
      assert.equal(treeRoot(deep), root);
    } finally {
      if (saved !== undefined) process.env.SENTIN8_REPO_ROOT = saved;
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('treeRoot rejects a stale SENTIN8_REPO_ROOT instead of trusting it', () => {
  const saved = process.env.SENTIN8_REPO_ROOT;
  process.env.SENTIN8_REPO_ROOT = join(tmpdir(), 'definitely-not-a-tree');
  try {
    assert.throws(() => treeRoot(tmpdir()), /not a tree root/);
  } finally {
    if (saved === undefined) delete process.env.SENTIN8_REPO_ROOT;
    else process.env.SENTIN8_REPO_ROOT = saved;
  }
});

test('loadTreeEnv never overwrites a real environment value', () => {
  const root = makeTree('file.dev');
  const saved = process.env.SENTIN8_DOMAIN;
  process.env.SENTIN8_DOMAIN = 'env-wins.dev';
  try {
    loadTreeEnv(root);
    assert.equal(process.env.SENTIN8_DOMAIN, 'env-wins.dev');
  } finally {
    if (saved === undefined) delete process.env.SENTIN8_DOMAIN;
    else process.env.SENTIN8_DOMAIN = saved;
    rmSync(root, { recursive: true, force: true });
  }
});

test('domain has no fallback literal and fails actionably when unset', () => {
  const saved = process.env.SENTIN8_DOMAIN;
  const savedRoot = process.env.SENTIN8_REPO_ROOT;
  delete process.env.SENTIN8_DOMAIN;
  process.env.SENTIN8_REPO_ROOT = join(tmpdir(), 'definitely-not-a-tree');
  try {
    assert.throws(() => domain(), /SENTIN8_DOMAIN is not set/);
  } finally {
    if (saved === undefined) delete process.env.SENTIN8_DOMAIN;
    else process.env.SENTIN8_DOMAIN = saved;
    if (savedRoot === undefined) delete process.env.SENTIN8_REPO_ROOT;
    else process.env.SENTIN8_REPO_ROOT = savedRoot;
  }
});

test('cliBin prefers SENTIN8_CLI_BIN then the profile candidate', () => {
  const root = mkdtempSync(join(tmpdir(), 'e2e-engine-'));
  try {
    const savedBin = process.env.SENTIN8_CLI_BIN;
    const savedProfile = process.env.SENTIN8_CLI_PROFILE;
    delete process.env.SENTIN8_CLI_PROFILE;
    process.env.SENTIN8_CLI_BIN = '/explicit/sentin8-cli';
    try {
      assert.equal(cliBin(root), '/explicit/sentin8-cli');
      delete process.env.SENTIN8_CLI_BIN;
      // Nothing built: the primary (debug) candidate is returned so the spawn
      // error names the expected path.
      assert.match(cliBin(root), /target\/debug\/sentin8-cli$/);
    } finally {
      if (savedBin === undefined) delete process.env.SENTIN8_CLI_BIN;
      else process.env.SENTIN8_CLI_BIN = savedBin;
      if (savedProfile === undefined) delete process.env.SENTIN8_CLI_PROFILE;
      else process.env.SENTIN8_CLI_PROFILE = savedProfile;
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
