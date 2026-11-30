// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/guards.ts - the three integrity guards every suite runs.
//
// Governance a suite can silently omit is not governance (DESIGN.md §5). These
// run for EVERY consumer, and each one fails loudly rather than degrading:
//
//   1. no-backdoor   - no spec reached a database, a DSN, or a raw service port
//   2. fleet-lock    - one run per fleet at a time, named when busy
//   3. subtitle      - every spec explains the business consequence of failing
//
// The no-backdoor guard carries an EXPLICIT, documented exemption for the CLI
// device flow (`/oauth/device`, `/oauth/token`) and the rate-limiter reset: the
// CLI has no BFF session, so those two paths cannot traverse the proxy. Every
// other direct call is a violation (DESIGN.md §5 "Authentication tiers").

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from './errors.js';
import { logStep } from './log.js';
import { treeRoot as resolveTreeRoot } from './env.js';

/** One guard violation. */
export interface Violation {
  /** The file, relative to the scanned root. */
  file: string;
  /** A 1-based line number. */
  line: number;
  /** Why the line is a violation. */
  why: string;
  /** The offending source line, trimmed. */
  text: string;
}

/** A forbidden pattern and the reason it would stop being an end-to-end test. */
interface Forbidden {
  re: RegExp;
  why: string;
}

/**
 * The forbidden patterns.
 *
 * Deliberately mechanical: a "convenient" test that reaches a database, a DSN,
 * or a raw service port has quietly stopped testing the product.
 */
const FORBIDDEN: Forbidden[] = [
  { re: /\bpsql\b/, why: 'direct database shell' },
  { re: /\bnew\s+PgClient|from\s+['"]pg['"]|require\(['"]pg['"]\)/, why: 'direct PostgreSQL client' },
  { re: /\bmysql2?\b|from\s+['"]mysql/, why: 'direct MySQL client' },
  { re: /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+[a-z_]+\.[a-z_]+/i, why: 'raw SQL against a schema' },
  { re: /\bDATABASE_URL\b/, why: 'a database DSN' },
  // A raw port is only a violation when it is ADDRESSED (a host:port authority),
  // never when it is a millisecond timeout (`timeout: 5000` is correct code).
  {
    re: /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+(?:\.[a-z0-9-]+)+):(?:3000|4000|5000|8000|8080|9000|5432|6379)\b/i,
    why: 'a raw service or infra host:port literal',
  },
];

/**
 * The documented device-flow exemption markers.
 *
 * A line carrying one of these markers is a legitimate direct call, and the
 * reason is recorded right beside it. The exemption is narrow on purpose:
 * device-flow endpoints cannot traverse the BFF because the CLI holds no BFF
 * session, and the rate-limiter reset is an infrastructure operation a device
 * flow genuinely needs.
 */
export const BACKDOOR_EXEMPT_MARKERS = [
  'e2e-exempt: device-flow',
  'e2e-exempt: rate-limiter',
  'e2e-exempt: infra-reset',
];

/**
 * Whether a source line opts out of the no-backdoor scan.
 *
 * @param line - The source line.
 * @returns True when an exemption marker is present.
 */
function isExempt(line: string): boolean {
  return BACKDOOR_EXEMPT_MARKERS.some((m) => line.includes(m));
}

/** Recursively collect `.ts` files under a directory. */
function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (name === 'node_modules' || name === 'test-results' || name === 'playwright-report') continue;
      out.push(...walkTs(path));
    } else if (name.endsWith('.ts') || name.endsWith('.mts')) {
      out.push(path);
    }
  }
  return out;
}

/**
 * Scan a directory tree for backdoor access.
 *
 * Comment lines are skipped; a source line carrying an exemption marker is
 * skipped and that is intentional, visible in the file, and therefore auditable.
 *
 * @param root - The directory to scan (a suite's `tests/` directory).
 * @returns Every violation found.
 */
export function scanBackdoor(root: string): Violation[] {
  const violations: Violation[] = [];
  const files = existsSync(root) ? walkTs(root) : [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf-8').split('\n');
    lines.forEach((text, i) => {
      const trimmed = text.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      if (isExempt(trimmed)) return;
      for (const { re, why } of FORBIDDEN) {
        if (re.test(text)) {
          violations.push({ file, line: i + 1, why, text: trimmed });
        }
      }
    });
  }
  return violations;
}

/**
 * Run the no-backdoor guard, throwing when any violation is found.
 *
 * @param testsDir - The suite's `tests/` directory.
 * @throws {EngineError} Listing every violation as `file:line: why`.
 */
export function assertNoBackdoor(testsDir: string): void {
  const violations = scanBackdoor(testsDir);
  if (violations.length === 0) {
    logStep('no-backdoor guard: clean', 'guard');
    return;
  }
  const detail = violations
    .map((v) => `${v.file}:${v.line}: ${v.why} -> ${v.text}`)
    .join('\n');
  throw new EngineError(
    'run the no-backdoor guard',
    `${violations.length} violation(s):\n${detail}`,
    'drive the UI or the BFF /proxy path; a direct DB/DSN/port call means the test stopped testing the product',
  );
}

/**
 * A held fleet lock.
 *
 * Holding it is what prevents one run disturbing another on the same fleet.
 */
export interface FleetLock {
  /** The lock file path. */
  path: string;
  /** Release the lock. */
  release: () => void;
}

/**
 * Take the fleet lock, or fail naming the holder.
 *
 * The lock is a tree-local file that every long-running battery (this suite and
 * the conformance runner) takes, so mutual exclusion is symmetric rather than a
 * race one side happens to lose. Refusing to start is deliberate: silently
 * queueing behind an unknown run hides the real problem and makes runtimes
 * unreadable (DESIGN.md §6).
 *
 * @param root - The tree root (the lock lives at `.tmp/e2e/run.lock`).
 * @param label - This run's label, recorded in the lock for the holder message.
 * @returns The held lock.
 * @throws {EngineError} When another run holds it.
 */
export function takeFleetLock(root: string = resolveTreeRoot(), label = 'e2e'): FleetLock {
  const dir = join(root, '.tmp', 'e2e');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'run.lock');

  let fd: number;
  try {
    fd = openSync(path, 'wx');
  } catch {
    let holder = 'unknown';
    try {
      holder = readFileSync(path, 'utf-8').trim() || 'unknown';
    } catch {
      // The file vanished between the open attempt and the read - treat as busy.
    }
    throw new EngineError(
      'take the fleet lock',
      `another run holds ${path} (holder: ${holder})`,
      'wait for it to finish; one run per fleet keeps rate-limit windows and tenant state intact',
    );
  }

  const body = JSON.stringify({ label, pid: process.pid, startedAt: new Date().toISOString() });
  writeFileSync(fd, body, 'utf-8');
  closeSync(fd);
  logStep(`fleet lock acquired (${path})`, 'guard');

  return {
    path,
    release: () => {
      try {
        if (existsSync(path)) {
          const held = JSON.parse(readFileSync(path, 'utf-8')) as { pid?: number };
          if (held.pid === process.pid) {
            unlinkSync(path);
          }
        }
      } catch {
        // Releasing is best-effort; a stale lock is visible and removable.
      }
    },
  };
}

/** One spec that fails the subtitle rule. */
export interface SubtitleGap {
  /** The spec file, relative to the scanned root. */
  file: string;
  /** The test title that lacks a subtitle. */
  title: string;
}

/**
 * Scan specs for tests without a subtitle annotation.
 *
 * Static scan (no Playwright run) so the guard can execute as a cheap CI step
 * and as a global-setup preflight. A test is recognised by `test(` /
 * `test.only(` / `test.skip(` declarations; each is checked for a nearby
 * `type: 'subtitle'` annotation within the declaration's argument list.
 *
 * @param root - The directory to scan (a suite's `tests/` directory).
 * @returns Every gap found.
 */
export function scanSubtitles(root: string): SubtitleGap[] {
  const gaps: SubtitleGap[] = [];
  const files = existsSync(root) ? walkTs(root) : [];
  for (const file of files) {
    const src = readFileSync(file, 'utf-8');
    // A conditional skip (`test.skip(!cond, 'reason')`) is not a scenario.
    const decls = [...src.matchAll(/\btest(?:\.(?:only|serial|describe))*\s*\(\s*(['"`])((?:(?!\1).){3,200})\1/g)];
    for (const decl of decls) {
      const title = decl[2];
      const start = decl.index ?? 0;
      // Look forward a bounded window for the subtitle annotation in this
      // declaration's options object (title, options, body).
      const window = src.slice(start, start + 1200);
      if (!window.includes("type: 'subtitle'") && !window.includes('type: "subtitle"')) {
        // A bare describe/`test.skip(cond, reason)` shape has no options object.
        if (/^\s*test\.describe/.test(decl[0])) continue;
        gaps.push({ file, title });
      }
    }
  }
  return gaps;
}

/**
 * Run the subtitle guard, throwing when any spec lacks a subtitle.
 *
 * @param testsDir - The suite's `tests/` directory.
 * @throws {EngineError} Listing every spec that must gain a subtitle.
 */
export function assertSubtitles(testsDir: string): void {
  const gaps = scanSubtitles(testsDir);
  if (gaps.length === 0) {
    logStep('subtitle guard: every scenario explains itself', 'guard');
    return;
  }
  const detail = gaps.map((g) => `${g.file}: "${g.title}"`).join('\n');
  throw new EngineError(
    'run the subtitle guard',
    `${gaps.length} scenario(s) carry no subtitle:\n${detail}`,
    'add `annotation: { type: "subtitle", description: "<what breaks in the business>" }`',
  );
}

/**
 * Run every preflight guard a suite should run before its specs.
 *
 * @param options - The tests directory, the tree root, and a run label.
 * @returns The held fleet lock (the caller releases it on teardown).
 * @throws {EngineError} When any guard fails.
 */
export function runPreflightGuards(options: {
  testsDir: string;
  treeRoot?: string;
  label?: string;
}): FleetLock {
  assertNoBackdoor(options.testsDir);
  assertSubtitles(options.testsDir);
  return takeFleetLock(options.treeRoot ?? resolveTreeRoot(), options.label ?? 'e2e');
}
