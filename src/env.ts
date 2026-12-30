// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/env.ts - tree-root `.env` loading and run configuration.
//
// The suite must test the deployment the operator actually booted, so its
// target configuration is read from the SAME `.env` the fleet is booted from:
// the tree-root `.env`. There is NO hardcoded-domain fallback - URLs are
// DERIVED from `SENTIN8_DOMAIN`, and when nothing defines it the run fails at
// configuration load, never mid-test with a browser pointed at a domain
// nothing serves (DESIGN.md §5 "Configuration", invariant 2).
//
// The tree root is resolved by IDENTITY, never by module depth: the engine
// lives inside a consuming suite's `node_modules`, where a relative
// `../..`/`../../..` walk resolves to the wrong place (DESIGN.md §8 invariant 3).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';
import { cwd } from 'node:process';
import { EngineError, assertDefined } from './errors.js';

/**
 * Variables the engine reads from the tree-root `.env`.
 *
 * The TLS posture vars are load-bearing: the CLI is a rustls client whose
 * key-exchange offer must match the fleet's posture. The client provider
 * offers X25519MLKEM768 plus the classical fallback, so it reaches any fleet
 * posture; forwarding the vars keeps the child on the same plane defaults
 * (DESIGN.md §5 "Fleet TLS posture").
 */
const DOTENV_VARS = [
  'SENTIN8_DOMAIN',
  'SENTIN8_REPO_ROOT',
  'SENTIN8_CLI_BIN',
  'SENTIN8_CLI_PROFILE',
  'SENTIN8_TLS_PQ_MODE',
  'SENTIN8_TLS_CIPHER_PROFILE',
  'SENTIN8_TLS_CLIENT_AUTH',
  'SENTIN8_MTLS_CLIENT_AUTH',
  'SENTIN8_RUN_DIR',
  'SENTIN8_LOG_DIR',
  'SENTIN8_STATE_DIR',
  'SENTIN8_SECRETS_DIR',
  'SENTIN8_M2M_CREDENTIALS_DIR',
  'SENTIN8_INFRA_TLS_DIR',
] as const;

/** A tree-root `.env` value as a `KEY=value` pair. */
interface DotenvPair {
  key: string;
  value: string;
}

/**
 * Parse the subset of `.env` syntax the engine supports.
 *
 * Comments (`#`) and blank lines are skipped, an optional `export ` prefix is
 * dropped, and a single layer of matching single or double quotes is stripped.
 * A value is never interpolated - the fleet's `.env` is data, not a script.
 *
 * @param raw - The file's text.
 * @returns Every recognised pair whose key is in {@link DOTENV_VARS}.
 */
export function parseDotenv(raw: string): DotenvPair[] {
  const out: DotenvPair[] = [];
  for (const line of raw.split('\n')) {
    let trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('export ')) trimmed = trimmed.slice('export '.length).trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!(DOTENV_VARS as readonly string[]).includes(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (value.length === 0) continue;
    out.push({ key, value });
  }
  return out;
}

/**
 * Whether a directory looks like a Sentin8 tree root.
 *
 * A tree root carries the fleet's `.env` beside the `sentin8/` group repo - the
 * same two anchors every operator script already relies on.
 *
 * @param dir - The candidate directory.
 * @returns True when both anchors exist.
 */
export function isTreeRoot(dir: string): boolean {
  return existsSync(join(dir, '.env')) && existsSync(join(dir, 'sentin8'));
}

/**
 * Resolve the tree root by identity.
 *
 * Resolution order (DESIGN.md §5):
 * 1. `SENTIN8_REPO_ROOT`, an explicit operator override - validated, not trusted
 *    blindly, so a stale export fails here rather than at a confusing URL.
 * 2. A walk up from this process's working directory, stopping at the first
 *    directory that {@link isTreeRoot looks like a tree root}.
 *
 * Module-relative depth is deliberately absent: inside `node_modules` it
 * resolves to the wrong place.
 *
 * @param startDir - The walk's starting directory (defaults to `process.cwd()`).
 * @returns The absolute tree-root path.
 * @throws {EngineError} When neither the override nor the walk finds one.
 *
 * @example
 * ```ts
 * const root = treeRoot();
 * // reads the fleet's own `.env` beside `sentin8/`
 * ```
 */
export function treeRoot(startDir: string = cwd()): string {
  const override = process.env.SENTIN8_REPO_ROOT;
  if (override && override.length > 0) {
    const candidate = resolve(override);
    if (!isTreeRoot(candidate)) {
      throw new EngineError(
        'resolve the tree root',
        `SENTIN8_REPO_ROOT=${candidate} is not a tree root ` +
          `(needs \`.env\` and \`sentin8/\`)`,
        'unset SENTIN8_REPO_ROOT to let the engine walk up from the suite directory',
      );
    }
    return candidate;
  }

  const probed: string[] = [];
  let dir = resolve(startDir);
  for (;;) {
    probed.push(dir);
    if (isTreeRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir || dir === parse(dir).root) break;
    dir = parent;
  }

  throw new EngineError(
    'resolve the tree root',
    `searched upward from ${resolve(startDir)} for a directory containing ` +
      `both \`.env\` and \`sentin8/\`; probed: ${probed.join(', ')}`,
    'run the suite from inside the Sentin8 tree, or export SENTIN8_REPO_ROOT',
  );
}

/**
 * Load the tree-root `.env` into `process.env`.
 *
 * Precedence mirrors dotenv semantics: a variable already present in the real
 * environment wins (an operator's explicit export overrides the file), and the
 * file fills in the rest. Idempotent and import-time safe.
 *
 * @param root - The tree root to read from (defaults to {@link treeRoot}).
 * @returns The pairs that were applied (empty when the file is absent).
 */
export function loadTreeEnv(root: string = treeRoot()): DotenvPair[] {
  const path = join(root, '.env');
  if (!existsSync(path)) return [];
  const pairs = parseDotenv(readFileSync(path, 'utf-8'));
  const applied: DotenvPair[] = [];
  for (const pair of pairs) {
    if (process.env[pair.key] === undefined) {
      process.env[pair.key] = pair.value;
      applied.push(pair);
    }
  }
  return applied;
}

/**
 * The platform root domain the suite and the fleet target.
 *
 * Resolution: the real environment first, then the tree-root `.env` - and a
 * hard error when NEITHER defines it. There is deliberately no fallback
 * literal: a guessed domain points the whole suite at hostnames nothing serves
 * and turns the entire run into noise (DESIGN.md invariant 2).
 *
 * @returns The platform root domain, e.g. `local.sentin8.dev`.
 * @throws {EngineError} When `SENTIN8_DOMAIN` is unset in both places.
 */
export function domain(): string {
  const value = process.env.SENTIN8_DOMAIN;
  if (!value || value.trim().length === 0) {
    // Load once more in case the caller never called loadTreeEnv.
    try {
      loadTreeEnv();
    } catch {
      // The walk-up failed - fall through to the actionable error below.
    }
  }
  const resolved = process.env.SENTIN8_DOMAIN;
  if (!resolved || resolved.trim().length === 0) {
    throw new EngineError(
      'load the suite configuration',
      'SENTIN8_DOMAIN is not set - the suite derives every target URL from it',
      'export it or define it in the tree-root .env; there is no fallback domain',
    );
  }
  return resolved.trim();
}

/**
 * The fleet's TLS posture, as the CLI children must inherit it.
 *
 * Every value is optional: an absent variable means the fleet left that setting
 * at its default, and passing `undefined` to a spawn env leaves it absent
 * rather than stringifying it.
 *
 * @returns The posture variables that are present.
 */
export function fleetTls(): Record<string, string> {
  const keys = [
    'SENTIN8_TLS_PQ_MODE',
    'SENTIN8_TLS_CIPHER_PROFILE',
    'SENTIN8_TLS_CLIENT_AUTH',
    'SENTIN8_MTLS_CLIENT_AUTH',
  ] as const;
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined && value.length > 0) out[key] = value;
  }
  return out;
}

/**
 * Resolve the built `sentin8-cli` binary path.
 *
 * Order: an explicit `SENTIN8_CLI_BIN` - else the first existing candidate
 * under the tree, trying `SENTIN8_CLI_PROFILE` (default `debug`, the documented
 * dev pipeline) then `release` then `debug`. A hard-coded operator-absolute
 * path is the same defect class as a hard-coded domain: it dies with
 * `spawn ENOENT` on any other checkout (DESIGN.md invariant 2).
 *
 * @param root - The tree root (defaults to {@link treeRoot}).
 * @returns The path to use. When nothing exists yet, the primary candidate is
 *   returned so the spawn error names the expected path.
 */
export function cliBin(root: string = treeRoot()): string {
  const explicit = process.env.SENTIN8_CLI_BIN;
  if (explicit && explicit.length > 0) return explicit;

  const profile = process.env.SENTIN8_CLI_PROFILE ?? 'debug';
  const base = join(root, 'sentin8', 'sentin8-cli', 'target');
  const preferred = join(base, profile, 'sentin8-cli');
  const candidates = [preferred, join(base, 'release', 'sentin8-cli'), join(base, 'debug', 'sentin8-cli')];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return preferred;
}

/**
 * The fully resolved suite configuration.
 *
 * Built once at configuration load and passed to the modules that need it, so
 * a suite never re-derives the tree root mid-run.
 */
export interface SuiteConfig {
  /** The platform root domain every URL is derived from. */
  domain: string;
  /** The absolute tree-root path. */
  treeRoot: string;
  /** The resolved `sentin8-cli` binary path. */
  cliBin: string;
  /** The fleet TLS posture variables present in the environment. */
  fleetTls: Record<string, string>;
}

/**
 * Build the run configuration, loading the tree-root `.env` first.
 *
 * @param startDir - Where the tree-root walk begins (defaults to `cwd()`).
 * @returns The resolved configuration.
 * @throws {EngineError} When the tree root or the domain cannot be resolved.
 */
export function loadConfig(startDir?: string): SuiteConfig {
  const root = treeRoot(startDir);
  loadTreeEnv(root);
  const resolvedDomain = domain();
  return {
    domain: resolvedDomain,
    treeRoot: root,
    cliBin: cliBin(root),
    fleetTls: fleetTls(),
  };
}

/**
 * Assert the configuration is usable, with an actionable message.
 *
 * Kept as a separate call so a `playwright.config.ts` can fail at load - before
 * a browser ever launches - rather than mid-test.
 *
 * @param config - The configuration to check.
 * @throws {EngineError} When a required field is missing.
 */
export function assertConfig(config: SuiteConfig): void {
  assertDefined(config.domain, 'validate the suite configuration', 'domain is empty', 'set SENTIN8_DOMAIN');
  assertDefined(config.treeRoot, 'validate the suite configuration', 'treeRoot is empty', 'run from inside the tree');
  assertDefined(config.cliBin, 'validate the suite configuration', 'cliBin is empty', 'build sentin8-cli or set SENTIN8_CLI_BIN');
}
