// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/driver.ts - the web/android seam's compatibility surface.
//
// The implementation moved to src/android.ts when the engine took ownership of
// the whole native leg (device discovery, reachability, port forwarding, runner
// resolution, and artefact capture). This module keeps the `driver` export path
// stable for callers that import it by name.

export {
  activeDriver,
  isAndroid,
  androidRunner,
  androidDeviceId,
  attachedDevices,
  deviceCanResolve,
  forwardPort,
  resolveAppOrigin,
  resolvePatrolCli,
  resolveSdkRoot,
  runAndroid,
  type AndroidRunResult,
  type AndroidRunner,
  type DriverKind,
  type RunAndroidOptions,
} from './android.js';
