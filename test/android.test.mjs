// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/android.test.mjs - driver selection, target alignment, and origin
// resolution. These are the decisions that silently sent a run down the wrong
// path before the engine owned them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { activeDriver, isAndroid, androidRunner, androidDeviceId, resolveAppOrigin, resolveSdkRoot } =
  await import('../src/android.ts');

/** Set env vars for one test, restoring afterwards. */
function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('E2E_TARGET selects the driver and defaults to web', () => {
  withEnv({ E2E_TARGET: undefined, E2E_DRIVER: undefined }, () => {
    assert.equal(activeDriver(), 'web');
    assert.equal(isAndroid(), false);
  });
  withEnv({ E2E_TARGET: 'android' }, () => {
    assert.equal(activeDriver(), 'android');
    assert.equal(isAndroid(), true);
  });
});

test('E2E_TARGET wins over the E2E_DRIVER alias so the spellings cannot disagree', () => {
  withEnv({ E2E_TARGET: 'web', E2E_DRIVER: 'android' }, () => {
    assert.equal(activeDriver(), 'web');
  });
  withEnv({ E2E_TARGET: undefined, E2E_DRIVER: 'android' }, () => {
    assert.equal(activeDriver(), 'android', 'the alias still works alone');
  });
});

test('an unknown target fails loudly instead of defaulting to web', () => {
  withEnv({ E2E_TARGET: 'ios' }, () => {
    assert.throws(() => activeDriver(), /not a known target/);
  });
});

test('the runner defaults to patrol and rejects an unknown name', () => {
  withEnv({ E2E_ANDROID_DRIVER: undefined }, () => {
    assert.equal(androidRunner(), 'patrol');
  });
  withEnv({ E2E_ANDROID_DRIVER: 'integration' }, () => {
    assert.equal(androidRunner(), 'integration');
  });
  withEnv({ E2E_ANDROID_DRIVER: 'appium' }, () => {
    assert.throws(() => androidRunner(), /not a known runner/);
  });
});

test('androidDeviceId is undefined when unset or blank', () => {
  withEnv({ ANDROID_DEVICE_ID: undefined }, () => assert.equal(androidDeviceId(), undefined));
  withEnv({ ANDROID_DEVICE_ID: '   ' }, () => assert.equal(androidDeviceId(), undefined));
  withEnv({ ANDROID_DEVICE_ID: 'emulator-5554' }, () => assert.equal(androidDeviceId(), 'emulator-5554'));
});

test('resolveAppOrigin prefers the explicit override and strips a trailing slash', () => {
  withEnv({ E2E_APP_ORIGIN: 'https://explicit.test/' }, () => {
    assert.equal(resolveAppOrigin('appHostname'), 'https://explicit.test');
  });
});

test('resolveAppOrigin reads the meta key recorded by the web leg', () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-origin-'));
  const prev = process.cwd();
  try {
    mkdirSync(join(dir, '.tmp'), { recursive: true });
    writeFileSync(join(dir, '.tmp', 'test-meta.json'), JSON.stringify({ appHostname: 'app.prod.acme.x.test' }));
    process.chdir(dir);
    withEnv({ E2E_APP_ORIGIN: undefined }, () => {
      assert.equal(resolveAppOrigin('appHostname'), 'https://app.prod.acme.x.test');
    });
  } finally {
    process.chdir(prev);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveAppOrigin fails loudly naming the key and the files searched', () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-origin-'));
  const prev = process.cwd();
  try {
    process.chdir(dir);
    withEnv({ E2E_APP_ORIGIN: undefined }, () => {
      assert.throws(
        () => resolveAppOrigin('appHostname'),
        /appHostname[\s\S]*\.tmp\/test-meta\.json/,
        'the error must name both the missing key and the files it looked in',
      );
    });
  } finally {
    process.chdir(prev);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveSdkRoot rejects an SDK without platform-tools', () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-sdk-'));
  try {
    withEnv({ ANDROID_SDK_ROOT: dir, ANDROID_HOME: undefined, HOME: dir }, () => {
      assert.equal(resolveSdkRoot(), null, 'a bare directory is not an SDK root');
    });
    mkdirSync(join(dir, 'platform-tools'));
    withEnv({ ANDROID_SDK_ROOT: dir, ANDROID_HOME: undefined, HOME: dir }, () => {
      assert.equal(resolveSdkRoot(), dir);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
