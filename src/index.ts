// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// Sentin8:E2E-Engine - the shared end-to-end test engine.
//
// # Overview
//
// Every Sentin8 suite (the platform's own `sentin8-e2e` and each vertical's)
// needs the same platform-facing machinery to talk to a booted fleet: tree-root
// configuration, the `sentin8-cli` subprocess runner, Flutter CanvasKit
// semantics, authenticated sessions, the BFF-proxied API client, the live run
// narrator, and the integrity guards. This package owns that machinery once.
//
// A suite keeps only what is genuinely its own: personas, domain vocabulary,
// seed payloads, the provisioning graph, and the specs.
//
// # Quick start
//
// ```ts
// // playwright.config.ts
// import { loadConfig, assertConfig, domain } from '@sentin8/e2e-engine/config';
// const config = loadConfig();
// assertConfig(config);
// export default defineConfig({ use: { baseURL: `https://dash.ops.sys.${domain()}` } });
// ```
//
// ```ts
// // tests/some.spec.ts
// import { test, expect } from '@sentin8/e2e-engine/observer';
// import { click, type, waitForText } from '@sentin8/e2e-engine/flutter';
//
// test(
//   'ACC-06: debits equal credits',
//   { annotation: { type: 'subtitle', description: 'If the trial balance disagrees, no other report can be trusted.' } },
//   async ({ page }) => {
//     await click(page, 'Reports');
//     await waitForText(page, 'Trial balance');
//     await expect(page).toBeTruthy();
//   },
// );
// ```
//
// # Modules
//
// - [`config`](./config.ts) - tree-root resolution, `.env` loading, CLI path
// - [`cli`](./cli.ts) - subprocess runner, provisioning, device-flow sign-in
// - [`flutter`](./flutter.ts) - CanvasKit semantics primitives
// - [`sdui`](./sdui.ts) - server-driven UI admin form drivers
// - [`session`](./session.ts) - authenticated sessions, CSRF sourcing
// - [`proxied-api`](./proxied-api.ts) - the BFF `/proxy/{service}` client
// - [`observer`](./observer.ts) - the `test` export, overlay, subtitle rule
// - [`log`](./log.ts) - the shared step log and caption sink
// - [`state`](./state.ts) - the run-scoped state channel
// - [`guards`](./guards.ts) - no-backdoor, fleet lock, subtitle coverage
// - [`driver`](./driver.ts) - the web / Android seam
// - [`urls`](./urls.ts) - every hostname derivation
//
// # Invariants
//
// See `DESIGN.md` §8. The load-bearing ones: no vertical name in the engine;
// every URL derived from `SENTIN8_DOMAIN`; the tree root resolved by identity;
// the BFF is `bff.` with `x-bff-csrf`; every suite runs the same guards.

export * from './errors.js';
export * from './env.js';
export * from './urls.js';
export * from './log.js';
export * from './run-id.js';
export * from './state.js';
export * from './cli.js';
export * from './flutter.js';
export * from './sdui.js';
export * from './session.js';
export * from './proxied-api.js';
export * from './observer.js';
export * from './guards.js';
export * from './android.js';
export * from './driver.js';
export * from './strictpage.js';
