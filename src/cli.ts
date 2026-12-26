// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/cli.ts - the sentin8-cli subprocess runner and provisioning helpers.
//
// Every PLATFORM setup step (org/environment creation, vertical init and
// enroll, app install, staff users) is driven through the real CLI binary, not
// a re-implementation of its executor. That exercises the actual binary, its
// token storage, and its delegation path, and keeps the browser reserved for
// the suite's own applications (DESIGN.md §2).
//
// Two invariants make this reliable:
//   * the isolated HOME, so this suite's credentials never collide with another
//     suite writing the same shared file;
//   * the fleet TLS posture on EVERY child, because the operator's Playwright
//     process is not a fleet boot and carries none of the fleet environment.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SuiteConfig } from './env.js';
import { loadConfig } from './env.js';
import { EngineError } from './errors.js';
import { logStep } from './log.js';

/**
 * One CLI invocation's captured result.
 *
 * `json` is populated when the output ends in a parseable JSON value; the CLI
 * prints a version banner line before any command output, so the parse starts
 * at the first line that begins a JSON value (never at offset zero).
 */
export interface CliResult {
  /** The process exit code, or `-1` when the process never started. */
  exitCode: number;
  /** Captured standard output, trimmed. */
  stdout: string;
  /** Captured standard error, trimmed. */
  stderr: string;
  /** The parsed JSON body, when the output carried one. */
  json?: unknown;
  /** The full command line, for logging and failure messages. */
  cmdLine: string;
}

/** A record view of a CLI JSON body, for property access in specs. */
export type CliJson = Record<string, unknown>;

/**
 * Parse a CLI stdout body.
 *
 * The CLI prints a version banner before the body, so the parse starts at the
 * first line that begins with `{` or `[` and consumes the rest. A line that
 * merely contains a brace is skipped, so a log line cannot derail the parse.
 *
 * @param stdout - The captured standard output.
 * @returns The parsed value, or undefined when no line starts JSON.
 */
export function parseCliJson(stdout: string): unknown | undefined {
  const lines = stdout.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
    try {
      return JSON.parse(lines.slice(i).join('\n'));
    } catch {
      // Not the start of the body - keep scanning.
    }
  }
  return undefined;
}

/**
 * Typed record view of a CLI result's JSON body.
 *
 * @param result - The CLI result.
 * @returns The body as an object.
 * @throws {EngineError} When the body is absent or not an object.
 */
export function jsonObj(result: CliResult): CliJson {
  if (result.json && typeof result.json === 'object' && !Array.isArray(result.json)) {
    return result.json as CliJson;
  }
  throw new EngineError(
    'read the CLI JSON body',
    `expected an object body from \`${result.cmdLine}\`; got: ${result.stdout.slice(0, 200)}`,
    'check the command actually returns JSON on stdout',
  );
}

/** Options for a single {@link runCli} invocation. */
export interface RunCliOptions {
  /** Extra environment variables merged over the inherited environment. */
  env?: Record<string, string>;
  /** A timeout in milliseconds after which the child is killed. */
  timeoutMs?: number;
}

/**
 * Run the `sentin8-cli` binary once and capture its result.
 *
 * Never throws on a non-zero exit: the caller decides what an acceptable exit
 * is (some commands are idempotent and report "already exists"). It DOES throw
 * when the binary cannot be spawned at all, because that is a configuration
 * defect, not a command outcome.
 *
 * @param args - The CLI arguments.
 * @param config - The run configuration supplying the binary path and HOME.
 * @param options - Extra environment and a timeout.
 * @returns The captured result.
 * @throws {EngineError} When the binary cannot be spawned or the timeout fires.
 */
export function runCli(
  args: string[],
  config: SuiteConfig = loadConfig(),
  options: RunCliOptions = {},
): Promise<CliResult> {
  const cliHome = join(process.cwd(), '.tmp', 'cli-home');
  mkdirSync(cliHome, { recursive: true });

  // The state home (`$HOME/.sentin8`) holds the fleet's secrets; the
  // credential isolation below redirects HOME, so pin it before the swap
  // or the child would look for secrets under the isolated HOME.
  const stateDir =
    process.env.SENTIN8_STATE_DIR ?? join(process.env.HOME ?? cliHome, '.sentin8');

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Credential isolation: a private HOME so this suite's token never
    // collides with another suite writing the same shared file.
    HOME: cliHome,
    SENTIN8_STATE_DIR: stateDir,
    SENTIN8_REPO_ROOT: config.treeRoot,
    SENTIN8_DOMAIN: config.domain,
    ...config.fleetTls,
    ...options.env,
  };

  const cmdLine = `${config.cliBin} ${args.join(' ')}`;

  return new Promise<CliResult>((resolveP, rejectP) => {
    let child;
    try {
      child = spawn(config.cliBin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      rejectP(
        new EngineError(
          'spawn sentin8-cli',
          `${config.cliBin}: ${(err as Error).message}`,
          'build sentin8-cli (`make build-debug`) or set SENTIN8_CLI_BIN',
        ),
      );
      return;
    }

    let stdout = '';
    let stderr = '';
    let timer: NodeJS.Timeout | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGTERM');
        rejectP(
          new EngineError(
            'run sentin8-cli',
            `timed out after ${options.timeoutMs}ms: ${args.join(' ')}`,
            'raise the timeout or check the fleet is responsive',
          ),
        );
      }, options.timeoutMs);
    }

    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', (err: Error) => {
      if (timer) clearTimeout(timer);
      rejectP(
        new EngineError(
          'spawn sentin8-cli',
          `${config.cliBin}: ${err.message}`,
          'build sentin8-cli (`make build-debug`) or set SENTIN8_CLI_BIN',
        ),
      );
    });
    child.on('close', (code: number | null) => {
      if (timer) clearTimeout(timer);
      const trimmedOut = stdout.trim();
      resolveP({
        exitCode: code ?? -1,
        stdout: trimmedOut,
        stderr: stderr.trim(),
        json: parseCliJson(trimmedOut),
        cmdLine,
      });
    });
  });
}

/**
 * Execute a declarative service command:
 * `do <command> <subcommand> <action> [--field value ...] [--env ID]`.
 *
 * @param command - The command group, e.g. `sys`.
 * @param subcommand - The subcommand, e.g. `org`.
 * @param action - The action, e.g. `create`.
 * @param fields - Field flags.
 * @param config - The run configuration.
 * @param options - Extra environment, timeout, and an optional target env id.
 * @returns The captured result.
 */
export function cliDo(
  command: string,
  subcommand: string,
  action: string,
  fields: Record<string, string> = {},
  config: SuiteConfig = loadConfig(),
  options: RunCliOptions & { envId?: string } = {},
): Promise<CliResult> {
  const args = ['do', command, subcommand, action];
  for (const [key, value] of Object.entries(fields)) args.push(`--${key}=${value}`);
  if (options.envId) args.push(`--env=${options.envId}`);
  return runCli(args, config, options);
}

/**
 * Execute the generic passthrough:
 * `call <service> <method> <path> [--body=JSON] [--env=ENV_ID]`.
 *
 * @param service - The service leaf.
 * @param method - The HTTP method.
 * @param path - The request path.
 * @param body - An optional JSON body.
 * @param config - The run configuration.
 * @param options - Extra environment, timeout, and an optional target env id.
 * @returns The captured result.
 */
export function cliCall(
  service: string,
  method: string,
  path: string,
  body?: unknown,
  config: SuiteConfig = loadConfig(),
  options: RunCliOptions & { envId?: string } = {},
): Promise<CliResult> {
  const args = ['call', service, method, path];
  if (body !== undefined) args.push(`--body=${JSON.stringify(body)}`);
  if (options.envId) args.push(`--env=${options.envId}`);
  return runCli(args, config, options);
}

/**
 * Assert a CLI result succeeded, surfacing its stderr when it did not.
 *
 * @param result - The captured result.
 * @param what - What the command was meant to achieve.
 * @returns The result, for chaining.
 * @throws {EngineError} When the exit code is non-zero.
 */
export function assertCliOk(result: CliResult, what: string): CliResult {
  if (result.exitCode !== 0) {
    throw new EngineError(
      what,
      `exit ${result.exitCode} from \`${result.cmdLine}\`: ` +
        `${(result.stderr || result.stdout).slice(0, 800)}`,
      'inspect the CLI output above; a non-zero exit is a real failure, not noise',
    );
  }
  return result;
}

/**
 * Sign up a user (idempotent on "already registered").
 *
 * ONLY the CLI's own idempotency signal is tolerated. This used to accept any
 * non-zero exit, which discarded real sign-up failures (a bad password policy,
 * an unreachable Auth, a 500) and pushed them into the device flow, where they
 * surfaced minutes later as an opaque "device flow timed out" (DESIGN.md §6).
 *
 * @param email - The user's email.
 * @param password - The user's password.
 * @param firstName - The user's first name.
 * @param lastName - The user's last name.
 * @param config - The run configuration.
 * @returns The captured result (either success or an already-registered outcome).
 * @throws {EngineError} On any other non-zero exit.
 */
export async function signUp(
  email: string,
  password: string,
  firstName: string,
  lastName: string,
  config: SuiteConfig = loadConfig(),
): Promise<CliResult> {
  const result = await runCli(
    ['signup', '--email', email, '--password', password, '--first-name', firstName, '--last-name', lastName],
    config,
  );
  if (result.exitCode === 0) return result;
  const combined = `${result.stdout}\n${result.stderr}`;
  if (/already registered|already exists/i.test(combined)) {
    logStep(`signup: ${email} already registered - continuing`, 'cli');
    return result;
  }
  throw new EngineError(
    'sign up the persona',
    `exit ${result.exitCode} for ${email}: ${combined.trim().slice(0, 600)}`,
    'a real sign-up failure is surfaced here, not inside the device flow',
  );
}

/**
 * Whether the CLI is currently signed in as a specific user with scopes.
 *
 * @param config - The run configuration.
 * @returns A record with the current user and scope, or undefined when signed out.
 */
export async function whoami(config: SuiteConfig = loadConfig()): Promise<{ email: string; scope: string } | undefined> {
  const result = await runCli(['whoami'], config);
  if (result.exitCode !== 0) return undefined;
  const email = result.stdout.match(/User:\s*(\S+)/)?.[1] ?? '';
  const scope = result.stdout.match(/Scopes:\s*(.*)/)?.[1]?.trim() ?? '';
  return { email, scope };
}

/**
 * Sign the CLI in as a user, reusing a valid session when one already holds.
 *
 * Re-signs when the CLI is signed out, signed in as a different user, or signed
 * in without scopes (an old token predating scope discovery). The actual
 * sign-in is the caller-supplied device-flow completion, injected so the engine
 * never hard-codes a browser strategy.
 *
 * @param email - The user's email.
 * @param config - The run configuration.
 * @param completeDeviceFlow - Drives the interactive approval; receives the
 *   verification URL the CLI printed.
 * @returns Nothing.
 */
export async function ensureSignedIn(
  email: string,
  config: SuiteConfig,
  completeDeviceFlow: (verificationUri: string) => Promise<void>,
): Promise<void> {
  const current = await whoami(config);
  if (current && current.email === email && current.scope.length > 0) {
    logStep(`already signed in as ${email}`, 'cli');
    return;
  }
  if (current) {
    logStep(`re-signing in (was ${current.email || 'unknown'}, need ${email})`, 'cli');
    await runCli(['signout'], config).catch(() => undefined);
  }

  const device = await runCli(['signin', '--no-browser'], config, { timeoutMs: 120_000 });
  const url = device.stdout.match(/https?:\/\/\S+/)?.[0];
  if (!url) {
    throw new EngineError(
      'start the device-flow sign-in',
      `the CLI printed no verification URL: ${device.stdout.slice(0, 400)}`,
      'check the CLI signature of `signin` in this version (the engine supports --no-browser)',
    );
  }
  await completeDeviceFlow(url);
  // The CLI's own poll loop completes the flow and writes credentials.
  const done = await runCli(['whoami'], config, { timeoutMs: 180_000 });
  assertCliOk(done, 'confirm the device-flow sign-in completed');
  logStep(`signed in as ${email}`, 'cli');
}

/**
 * Create an organization, tolerating an already-existing one (idempotent).
 *
 * A run-scoped slug encodes the run window it belongs to, so a 409 means "this
 * window already provisioned" rather than "something is wrong". The existing
 * org's id is returned in that case.
 *
 * @param fields - The org fields (`name`, `slug`, `domain`, `display_name`).
 * @param config - The run configuration.
 * @returns The created or existing org's id.
 */
export async function provisionOrg(
  fields: { name: string; slug: string; domain: string; display_name: string },
  config: SuiteConfig = loadConfig(),
): Promise<string> {
  const created = await cliDo('sys', 'org', 'create', fields, config);
  const createdId = extractId(created);
  if (created.exitCode === 0 && createdId) {
    logStep(`org ${fields.slug} created`, 'cli');
    return createdId;
  }
  if (/HTTP 409|already exists|Conflict/i.test(`${created.stderr} ${created.stdout}`)) {
    logStep(`org ${fields.slug} already exists (same run window) - reusing`, 'cli');
    const listed = await runCli(['call', 'sys', 'GET', '/v1/o?limit=200'], config);
    const items = Array.isArray(listed.json) ? (listed.json as Array<{ id?: string; slug?: string }>) : [];
    const found = items.find((o) => o.slug === fields.slug);
    if (found?.id) return found.id;
    throw new EngineError(
      'reuse the existing organization',
      `org ${fields.slug} reported a conflict but is not in the listing`,
      'check the sys org listing endpoint still returns slug',
    );
  }
  throw new EngineError(
    'create the organization',
    `exit ${created.exitCode}: ${(created.stderr || created.stdout).slice(0, 600)}`,
    'inspect the sys org create contract',
  );
}

/**
 * Create an environment inside an organization.
 *
 * @param orgId - The owning org id.
 * @param fields - The env fields (`name`, `slug`).
 * @param config - The run configuration.
 * @returns The created env's id.
 */
export async function provisionEnv(
  orgId: string,
  fields: { name: string; slug: string },
  config: SuiteConfig = loadConfig(),
): Promise<string> {
  const result = await cliCall('sys', 'POST', `/v1/org/${orgId}/e`, fields, config);
  const id = extractId(result);
  if (result.exitCode === 0 && id) {
    logStep(`env ${fields.slug} created`, 'cli');
    return id;
  }
  throw new EngineError(
    'create the environment',
    `exit ${result.exitCode}: ${(result.stderr || result.stdout).slice(0, 600)}`,
    'inspect the sys env create contract',
  );
}

/**
 * Extract an id from a CLI result body.
 *
 * Prefers the body's `id` field; falls back to the first UUID in the text,
 * which is what the CLI prints for a few create commands.
 *
 * @param result - The CLI result.
 * @returns The id, or undefined when none is present.
 */
export function extractId(result: CliResult): string | undefined {
  const body = result.json;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const id = (body as Record<string, unknown>).id;
    if (typeof id === 'string' && id.length > 0) return id;
  }
  const uuid = result.stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return uuid?.[0];
}
