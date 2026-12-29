// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/urls.test.mjs - every hostname derives from the domain, and the BFF is
// `bff.` - the exact defect four suites shipped independently.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  serviceUrl,
  platformAuthUrl,
  orgDomain,
  tenantAuthUrl,
  staffAuthUrl,
  appUrl,
  appBffUrl,
  dashUrl,
  BFF_SESSION_COOKIE,
  CSRF_HEADER,
  AUTH_CSRF_HEADER,
  appOriginForBff,
} = await import('../src/urls.ts');

const D = 'example.test';

test('platform service URLs follow {service}.ops.sys.{domain}', () => {
  assert.equal(serviceUrl('auth', D), `https://auth.ops.sys.${D}`);
  assert.equal(platformAuthUrl(D), `https://auth.ops.sys.${D}`);
  assert.equal(dashUrl(D), `https://dash.ops.sys.${D}`);
});

test('orgDomain appends the slug to the domain and never a .local label', () => {
  assert.equal(orgDomain('ibank', D), `ibank.${D}`);
  assert.equal(orgDomain(`ibank.${D}`, D), `ibank.${D}`);
  assert.ok(!orgDomain('ibank', D).includes('.local'));
});

test('tenant auth URLs distinguish customer and staff environments', () => {
  assert.equal(tenantAuthUrl('ibank', D), `https://auth.ibank.${D}`);
  assert.equal(staffAuthUrl('ibank', 'staff', D), `https://auth.staff.ibank.${D}`);
});

test('app runtime URL is {app}.{env}.{org-domain}', () => {
  assert.equal(appUrl('serv8-desk', 'prod', 'acme', D), `https://serv8-desk.prod.acme.${D}`);
});

test('the BFF host is bff. and NEVER bff8.', () => {
  const url = appBffUrl('serv8-desk', 'prod', 'acme', D);
  assert.equal(url, `https://bff.serv8-desk.prod.acme.${D}`);
  assert.ok(!url.includes('bff8'), 'bff8 addresses a host the platform never creates');
});

test('cookie and header constants match the BFF wire contract', () => {
  assert.equal(BFF_SESSION_COOKIE, 'bff-session');
  assert.equal(CSRF_HEADER, 'x-bff-csrf');
  // Auth's own CSRF header is a DIFFERENT header for a DIFFERENT endpoint.
  assert.notEqual(AUTH_CSRF_HEADER, CSRF_HEADER);
});

test('appOriginForBff strips only the bff. label', () => {
  const app = appUrl('example-desk', 'prod', 'ibank-1234', D);
  const bff = appBffUrl('example-desk', 'prod', 'ibank-1234', D);
  assert.equal(appOriginForBff(bff), app);
  // A non-bff host is returned unchanged, so a mis-passed value is visible.
  assert.equal(appOriginForBff(app), app);
});
