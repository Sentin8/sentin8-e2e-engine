// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/android.ts - the Android leg: everything Playwright cannot reach.
//
// Playwright drives a browser. A native Flutter app is driven by a platform
// runner (`patrol`, or `flutter test integration_test`) against an attached
// device, and the work around that runner is what makes the leg usable at all:
//
//   1. find the device and prove it booted,
//   2. prove the DEVICE can resolve the tenant instance (a host-side DNS
//      override does not reach an emulator),
//   3. forward the device's 443 to the host so a loopback fleet works,
//   4. resolve the runner and the SDK it needs,
//   5. run the suite with the SAME dart-defines the web leg used,
//   6. ALWAYS capture a screenshot and a logcat tail, pass or fail.
//
// Steps 1-6 are platform mechanics; only the app directory, the launch
// activity, the test targets, and the log filter belong to a suite. Those are
// parameters (DESIGN.md §2, §10).

import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EngineError } from './errors.js';
import { logStep } from './log.js';

/** The drivers the engine knows about. */
export type DriverKind = 'web' | 'android';

/** The Android native runners. */
export type AndroidRunner = 'patrol' | 'integration';

/**
 * The driver for this run.
 *
 * `E2E_TARGET` is the platform-wide selector (it is what the suites' specs and
 * package scripts already use). `E2E_DRIVER` is accepted as an alias for older
 * invocations, and `E2E_TARGET` wins when both are set so the two spellings can
 * never disagree (DESIGN.md §8 invariant 11).
 *
 * @returns The active driver kind.
 */
export function activeDriver(): DriverKind {
  const raw = (process.env.E2E_TARGET ?? process.env.E2E_DRIVER ?? 'web').trim().toLowerCase();
  if (raw === 'android') return 'android';
  if (raw === 'web' || raw === '') return 'web';
  throw new EngineError(
    'select the driver',
    `E2E_TARGET=${raw} is not a known target`,
    'use E2E_TARGET=web (Playwright + Chromium) or E2E_TARGET=android (device)',
  );
}

/**
 * Whether the current run drives a native app.
 *
 * The idiom for a conditional skip: `test.skip(!isAndroid(), 'web-only')`. A
 * conditional skip is not a scenario and takes no subtitle.
 *
 * @returns True when the run drives a native app.
 */
export function isAndroid(): boolean {
  return activeDriver() === 'android';
}

/**
 * The Android runner selected for this run.
 *
 * `patrol` is the default because it is a superset: it reaches system back, the
 * notification shade, permission dialogs, and the launcher, which the
 * widget-tree-only `integration` driver cannot. `integration` stays available
 * for hosts without `patrol_cli`.
 *
 * @returns The runner name.
 */
export function androidRunner(): AndroidRunner {
  const raw = (process.env.E2E_ANDROID_DRIVER ?? 'patrol').trim().toLowerCase();
  if (raw === 'patrol' || raw === 'integration') return raw;
  throw new EngineError(
    'select the Android runner',
    `E2E_ANDROID_DRIVER=${raw} is not a known runner`,
    'use patrol (default, reaches native surfaces) or integration (legacy widget-tree leg)',
  );
}

/**
 * The attached device/emulator serial to target.
 *
 * Unset means "the only attached device", which is what a developer and CI both
 * want. Set `ANDROID_DEVICE_ID` when more than one is attached.
 *
 * @returns The requested serial, or undefined.
 */
export function androidDeviceId(): string | undefined {
  const id = process.env.ANDROID_DEVICE_ID?.trim();
  return id && id.length > 0 ? id : undefined;
}

/** The `adb` executable path. */
function adbBin(): string {
  const explicit = process.env.ADB_BIN;
  if (explicit && existsSync(explicit)) return explicit;
  const sdk = resolveSdkRoot();
  const candidate = sdk ? join(sdk, 'platform-tools', 'adb') : join(process.env.HOME ?? '', 'Android', 'Sdk', 'platform-tools', 'adb');
  if (!existsSync(candidate)) {
    throw new EngineError(
      'locate adb',
      `not found at ${candidate}`,
      'set ADB_BIN or install the Android SDK platform-tools',
    );
  }
  return candidate;
}

/**
 * Locate the Android SDK root (the `ANDROID_HOME` Gradle expects).
 *
 * @returns The SDK root, or null when none of the candidates exist.
 */
export function resolveSdkRoot(): string | null {
  const candidates = [
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    join(process.env.HOME ?? '', 'Android', 'Sdk'),
    '/usr/lib/android-sdk',
  ].filter((c): c is string => typeof c === 'string' && c.length > 0);
  for (const dir of candidates) {
    if (existsSync(join(dir, 'platform-tools'))) return dir;
  }
  return null;
}

/**
 * Locate the `patrol` executable.
 *
 * `dart pub global activate` installs into `~/.pub-cache/bin`, which is NOT on
 * PATH - the activation message says so and everybody ignores it. Resolving it
 * explicitly is the difference between "works on my machine" and "works in CI".
 *
 * @returns The executable path, or null.
 */
export function resolvePatrolCli(): string | null {
  if (process.env.PATROL_BIN && existsSync(process.env.PATROL_BIN)) {
    return process.env.PATROL_BIN;
  }
  const probe = spawnSync('sh', ['-c', 'command -v patrol'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim();

  const pubCacheBin = join(process.env.HOME ?? '', '.pub-cache', 'bin', 'patrol');
  if (existsSync(pubCacheBin)) return pubCacheBin;

  // Flutter bundles its own pub cache; patrol_cli may be activated there.
  const roots = [
    process.env.PUB_CACHE,
    process.env.FLUTTER_ROOT ? join(process.env.FLUTTER_ROOT, '.pub-cache') : null,
  ];
  for (const root of roots) {
    if (!root) continue;
    const candidate = join(root, 'bin', 'patrol');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Run a command and return trimmed stdout, failing loudly on a non-zero exit. */
function sh(cmd: string, args: string[], opts: { cwd?: string } = {}): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...opts }).trim();
  } catch (err) {
    const stderr = (err as { stderr?: Buffer | string }).stderr;
    throw new EngineError(
      `run ${cmd}`,
      `${args.join(' ')}: ${String(stderr ?? (err as Error).message).slice(0, 400)}`,
      'check the device is attached and the Android SDK is installed',
    );
  }
}

/**
 * Capture a frame once the screen has stopped changing.
 *
 * A fixed pause after `am start` catches the splash screen: the app relaunches
 * for the capture and its first frame is a logo, not the state a reviewer needs.
 * Two consecutive identical captures mean the paint has settled, so the artefact
 * shows what the run actually left on screen. Bounded so a genuinely animated
 * screen still yields its last frame rather than hanging.
 *
 * @param adb - The `adb` executable.
 * @param device - The device serial.
 * @param maxMs - How long to keep polling for quiescence.
 * @returns The last captured PNG bytes.
 */
function captureSettledFrame(adb: string, device: string, maxMs = 20_000): Buffer {
  const grab = (): Buffer =>
    execFileSync(adb, ['-s', device, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
  const deadline = Date.now() + maxMs;
  let previous = grab();
  while (Date.now() < deadline) {
    // ~600ms between samples: two paints of a real screen differ, two paints of a
    // settled one do not.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
    const current = grab();
    if (current.length === previous.length && current.equals(previous)) return current;
    previous = current;
  }
  return previous;
}

/** Run a command, returning `{ ok, out }` instead of throwing (best-effort work). */
function trySh(cmd: string, args: string[]): { ok: boolean; out: string } {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe' }).trim();
    return { ok: true, out };
  } catch {
    return { ok: false, out: '' };
  }
}

/**
 * The attached serials, proven present and booted.
 *
 * An attached-but-not-booted device is the most common cause of an opaque
 * mid-run failure, so it is rejected here, before any build starts.
 *
 * @returns The attached, booted serials.
 * @throws {EngineError} When no device is attached or the selected one is not.
 */
export function attachedDevices(): string[] {
  const adb = adbBin();
  const serials = sh(adb, ['devices'])
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l.endsWith('device'))
    .map((l) => l.split(/\s+/)[0]);

  if (serials.length === 0) {
    throw new EngineError(
      'find an Android device',
      'no device or emulator is attached',
      'start one (`flutter emulators --launch <id>`) or plug in a device',
    );
  }

  const requested = androidDeviceId();
  if (requested && !serials.includes(requested)) {
    throw new EngineError(
      'select the Android device',
      `ANDROID_DEVICE_ID=${requested} is not attached (found: ${serials.join(', ')})`,
      'unset it to use the only attached device, or fix the serial',
    );
  }
  const device = requested ?? serials[0];

  const booted = sh(adb, ['-s', device, 'shell', 'getprop', 'sys.boot_completed']);
  if (booted !== '1') {
    throw new EngineError(
      `wait for device ${device}`,
      'the device is attached but not booted yet (sys.boot_completed != 1)',
      'wait for the emulator to finish booting and retry',
    );
  }
  logStep(`android device ready: ${device}`, 'android');
  return serials;
}

/**
 * Prove the DEVICE can resolve the tenant instance host.
 *
 * A host-side DNS override does not reach an emulator, and the app will enroll
 * and then fail closed (correctly) at bootstrap. Detecting the mismatch here
 * turns an opaque socket error into an actionable message.
 *
 * @param device - The device serial.
 * @param host - The instance hostname.
 * @returns True when the device resolves and answers the host.
 */
export function deviceCanResolve(device: string, host: string): boolean {
  try {
    sh(adbBin(), ['-s', device, 'shell', 'ping', '-c', '1', '-W', '2', host]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Forward the device's 443 to the host's 443.
 *
 * A loopback fleet (`local.sentin8.dev`) resolves the instance to 127.0.0.1
 * EVERYWHERE, including on the device, where loopback is the device itself: the
 * handshake never completes, no exception is raised, and the app hangs until the
 * test times out. Forwarding keeps the SNI the proxy sees intact, unlike
 * pointing the app at 10.0.2.2.
 *
 * @param device - The device serial.
 * @returns True when the forward was established.
 */
export function forwardPort(device: string, port = 443): boolean {
  try {
    sh(adbBin(), ['-s', device, 'reverse', `tcp:${port}`, `tcp:${port}`]);
    logStep(`adb reverse tcp:${port} -> host`, 'android');
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the app instance origin the web leg provisioned.
 *
 * The instance host is `{app}.{env}.{org}.{SENTIN8_DOMAIN}` and the org slug is
 * run-scoped, so ONLY the global setup knows it. Rebuilding it here produced a
 * host the proxy answered with `421 Misdirected Request` - DNS resolved, TLS
 * completed, and the app still could not bootstrap, which looked exactly like a
 * device networking problem.
 *
 * Order: an explicit `E2E_APP_ORIGIN`, else the `metaKey` recorded in a run meta
 * file. Fails loudly rather than defaulting.
 *
 * @param metaKey - The meta field carrying the instance hostname.
 * @param metaNames - Candidate meta file names relative to the suite directory.
 * @returns The origin, without a trailing slash.
 * @throws {EngineError} When neither source yields one.
 */
export function resolveAppOrigin(
  metaKey: string,
  metaNames: string[] = ['.tmp/test-meta.json', '.e2e-state.json'],
): string {
  const explicit = (process.env.E2E_APP_ORIGIN ?? '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  for (const rel of metaNames) {
    const path = resolve(process.cwd(), rel);
    if (!existsSync(path)) continue;
    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
    } catch {
      continue;
    }
    const host = typeof meta[metaKey] === 'string' ? (meta[metaKey] as string).trim() : '';
    if (host.length > 0) {
      logStep(`app origin from ${rel} ("${metaKey}")`, 'android');
      return `https://${host}`;
    }
  }

  throw new EngineError(
    'resolve the app instance origin',
    `no "${metaKey}" in ${metaNames.join(' or ')} under ${process.cwd()}`,
    'run the web leg first (its global setup records the hostname), or set E2E_APP_ORIGIN=https://<host>',
  );
}

/** Options for one {@link runAndroid}. */
export interface RunAndroidOptions {
  /** The Flutter app package directory holding the native tests. */
  appDir: string;
  /** The instance origin the app enrolls against. */
  appOrigin: string;
  /** The Android launch activity for the post-run screenshot (e.g. `com.x.y/.MainActivity`). */
  launchActivity: string;
  /** Patrol test targets, relative to `appDir`. */
  patrolTargets: string[];
  /** The integration_test entrypoint, relative to `appDir`. */
  integrationEntrypoint: string;
  /** Log-line filter for the captured logcat tail. */
  logFilter: RegExp;
  /** Where artefacts land (defaults to `<cwd>/test-results/android`). */
  resultsDir?: string;
  /** The runner to use (defaults to {@link androidRunner}). */
  runner?: AndroidRunner;
  /** Extra dart-defines appended to the shared set. */
  dartDefines?: string[];
  /** Fail the run when the device cannot reach the instance. */
  expectReachable?: boolean;
}

/** One Android run's outcome. */
export interface AndroidRunResult {
  /** The runner that executed. */
  runner: AndroidRunner;
  /** The device serial used. */
  device: string;
  /** The runner's exit code (0 = pass). */
  status: number;
  /** `final-screen.png`, when captured. */
  screenshot?: string;
  /** `logcat.txt`, when captured. */
  logcat?: string;
  /** Whether the device could reach the instance. */
  reachable: boolean;
}

/**
 * Run the native suite and always capture artefacts.
 *
 * Artefacts are captured even when the tests fail, because the failure is
 * exactly when a reviewer needs the screen and the log.
 *
 * @param options - The suite's app-specific parameters.
 * @returns The run outcome.
 * @throws {EngineError} On a setup failure (no device, no runner, unreachable
 *   instance when required). A test failure is reported via `status`, not thrown.
 */
export function runAndroid(options: RunAndroidOptions): AndroidRunResult {
  const runner = options.runner ?? androidRunner();
  const results = options.resultsDir ?? join(process.cwd(), 'test-results', 'android');
  mkdirSync(results, { recursive: true });

  const devices = attachedDevices();
  const device = androidDeviceId() ?? devices[0];

  const host = new URL(options.appOrigin).hostname;
  const reachable = deviceCanResolve(device, host);
  if (!reachable) {
    logStep(
      `WARNING: the device cannot resolve/ping ${host}; the app will enroll then fail closed at bootstrap`,
      'android',
    );
  } else {
    forwardPort(device, 443);
  }

  const defines = [`--dart-define=E2E_APP_ORIGIN=${options.appOrigin}`, ...(options.dartDefines ?? [])];
  if (options.expectReachable ?? process.env.E2E_EXPECT_REACHABLE === '1') {
    defines.push('--dart-define=E2E_EXPECT_REACHABLE=1');
  }

  let status = 0;
  if (runner === 'patrol') {
    const patrol = resolvePatrolCli();
    if (!patrol) {
      throw new EngineError(
        'run the Patrol suite',
        'patrol CLI not found',
        'install it (`dart pub global activate patrol_cli`) then set PATROL_BIN or add ~/.pub-cache/bin to PATH; or use E2E_ANDROID_DRIVER=integration',
      );
    }
    logStep(`patrol CLI ${patrol}`, 'android');
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
      const sdk = resolveSdkRoot();
      if (sdk) env.ANDROID_HOME = sdk;
    }
    const res: SpawnSyncReturns<Buffer> = spawnSync(
      patrol,
      ['test', '-t', options.patrolTargets.join(','), '-d', device, '--no-uninstall', ...defines],
      { cwd: options.appDir, stdio: 'inherit', env },
    );
    if (res.error) {
      throw new EngineError('run the Patrol suite', res.error.message, 'check the patrol CLI install');
    }
    status = res.status ?? 1;
  } else {
    const res = spawnSync(
      'flutter',
      ['test', options.integrationEntrypoint, '-d', device, ...defines],
      { cwd: options.appDir, stdio: 'inherit' },
    );
    if (res.error) {
      throw new EngineError('run the integration_test suite', res.error.message, 'check the Flutter SDK');
    }
    status = res.status ?? 1;
  }

  if (status === 0) logStep(`${runner} suite passed`, 'android');
  else logStep(`${runner} suite FAILED (exit ${status})`, 'android');

  // Artefacts: always, because a failure is when they matter. Capture is
  // BEST-EFFORT and must never mask the run's real outcome - a missing
  // screenshot is worth a warning, not a thrown error.
  let screenshot: string | undefined;
  let logcat: string | undefined;
  const adb = adbBin();

  // The runner (or the Gradle build it drives) can remove the results tree
  // while it runs, so the directory is re-created immediately before capture -
  // a missing directory here is not a device problem, it is a wiped path.
  mkdirSync(results, { recursive: true });

  // Foreground the app first: after the runner returns the launcher is usually
  // on screen, so a bare screencap captures the wallpaper and tells nobody
  // anything.
  const foregrounded = trySh(adb, ['-s', device, 'shell', 'am', 'start', '-n', options.launchActivity]).ok;
  if (!foregrounded) {
    logStep('could not foreground the app; the screenshot may show the launcher', 'android');
  }

  try {
    const png = captureSettledFrame(adb, device);
    screenshot = join(results, 'final-screen.png');
    writeFileSync(screenshot, png);
    logStep(`artefact ${screenshot}`, 'android');
  } catch (err) {
    logStep(`screenshot capture failed: ${(err as Error).message}`, 'android');
  }

  const dumped = trySh(adb, ['-s', device, 'logcat', '-d', '-t', '2000']);
  if (dumped.ok) {
    const interesting = dumped.out
      .split('\n')
      .filter((l) => options.logFilter.test(l))
      .join('\n');
    logcat = join(results, 'logcat.txt');
    writeFileSync(logcat, interesting);
    logStep(`artefact ${logcat}`, 'android');
  } else {
    logStep('logcat capture failed', 'android');
  }

  if (!reachable && (options.expectReachable ?? process.env.E2E_EXPECT_REACHABLE === '1')) {
    throw new EngineError(
      'reach the app instance from the device',
      `${host} is not reachable from ${device} and E2E_EXPECT_REACHABLE=1`,
      'give the emulator DNS access to the fleet domain, or use adb reverse for a loopback fleet',
    );
  }

  return { runner, device, status, screenshot, logcat, reachable };
}
