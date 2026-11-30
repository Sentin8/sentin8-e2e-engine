// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/run-id.ts - the ONE run id shared by every process in a run.
//
// Playwright executes the global setup in its own Node process and each worker
// in another. An import-time random value would therefore differ between them
// ("split-brain" run ids) and run-scoped names would stop matching. The
// global setup persists a fresh id to disk and every process reads it
// (DESIGN.md §3).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The state directory (relative to the suite's cwd) that holds the run id. */
const RUN_ID_DIR = '.tmp';
const RUN_ID_FILE = 'run-id.json';

let cached: string | undefined;

/**
 * Generate a fresh run id.
 *
 * A millisecond timestamp suffix plus four random base-36 characters keeps the
 * id short enough for a slug while remaining collision-resistant across
 * concurrent runs on the same host.
 *
 * @returns A fresh run id.
 */
export function generateRunId(): string {
  const stamp = Date.now().toString().slice(-8);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}${rand}`;
}

/**
 * Persist a run id so every other process in this run reads the same value.
 *
 * Called once, from the global setup's first import. Writes atomically enough
 * for a run-scoped scratch file (a torn write is impossible for a single
 * `writeFileSync` under the size of a page).
 *
 * @param runId - The id to persist (defaults to a fresh one).
 * @param cwd - The suite directory (defaults to `process.cwd()`).
 * @returns The persisted id.
 */
export function writeRunId(runId: string = generateRunId(), cwd: string = process.cwd()): string {
  const dir = join(cwd, RUN_ID_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, RUN_ID_FILE), JSON.stringify({ runId }), 'utf-8');
  cached = runId;
  return runId;
}

/**
 * Read the run id persisted by {@link writeRunId}.
 *
 * Returns `undefined` when nothing was persisted, so the caller can fall back
 * to {@link generateRunId} for a lone single-process run.
 *
 * @param cwd - The suite directory (defaults to `process.cwd()`).
 * @returns The persisted id, or undefined.
 */
export function readRunId(cwd: string = process.cwd()): string | undefined {
  if (cached !== undefined) return cached;
  try {
    const raw = readFileSync(join(cwd, RUN_ID_DIR, RUN_ID_FILE), 'utf-8');
    const parsed = JSON.parse(raw) as { runId?: unknown };
    if (typeof parsed.runId === 'string' && parsed.runId.length > 0) {
      cached = parsed.runId;
      return cached;
    }
  } catch {
    // No persisted id (or unreadable) - the caller falls back.
  }
  return undefined;
}

/**
 * The run id: the persisted one, else a freshly generated one.
 *
 * @param cwd - The suite directory (defaults to `process.cwd()`).
 * @returns The run id.
 */
export function currentRunId(cwd: string = process.cwd()): string {
  return readRunId(cwd) ?? generateRunId();
}
