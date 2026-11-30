// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/state.ts - cross-suite state hand-off via an atomic JSON file.
//
// Serial groups pass ids and tokens forward through this file so a later group
// can read what an earlier one produced. The write is atomic (temp file then
// rename) so a crash mid-write can never leave a truncated state file, and a
// missing precondition throws naming its producer rather than skipping
// (DESIGN.md §3, invariant 10).

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EngineError } from './errors.js';

/** The default state file name, relative to the suite's cwd. */
const DEFAULT_STATE_FILE = '.e2e-state.json';

/** Arbitrary run state: a suite defines its own id keys on top of this shape. */
export interface RunState {
  [key: string]: unknown;
}

/**
 * A typed, run-scoped state channel backed by one JSON file.
 *
 * A suite constructs one at module load (`new StateStore()`) and shares it; the
 * default file is `.e2e-state.json` in the suite directory. The shape is open -
 * a suite declares its own id keys - but the persistence rules are fixed.
 */
export class StateStore {
  private readonly path: string;
  private cache: RunState | undefined;

  /**
   * @param path - The state file path (defaults to `.e2e-state.json` under cwd).
   */
  constructor(path: string = join(process.cwd(), DEFAULT_STATE_FILE)) {
    this.path = path;
  }

  /** The absolute state-file path. */
  get filePath(): string {
    return this.path;
  }

  /**
   * Read the whole state, returning an empty object when the file is absent.
   *
   * @returns The current state.
   */
  load(): RunState {
    if (this.cache) return this.cache;
    try {
      this.cache = JSON.parse(readFileSync(this.path, 'utf-8')) as RunState;
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  /**
   * Atomically persist the whole state.
   *
   * @param state - The state to write.
   */
  save<T extends object>(state: T): void {
    mkdirSync(dirname(this.path) || '.', { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    renameSync(tmp, this.path);
    this.cache = state as RunState;
  }

  /**
   * Merge a partial update into the state, ignoring empty values.
   *
   * An empty string or undefined never overwrites a previously recorded value,
   * so a group that re-runs with a blank id cannot erase an earlier hand-off.
   *
   * @param partial - The values to merge.
   * @returns The merged state.
   */
  update<T extends object>(partial: Partial<T>): RunState {
    const merged: RunState = { ...this.load() };
    for (const [key, value] of Object.entries(partial)) {
      if (value !== undefined && value !== '') merged[key] = value;
    }
    this.save(merged);
    return merged;
  }

  /**
   * Read one value, failing loudly when it is absent.
   *
   * The error names the producer group so an ordering defect is obvious rather
   * than a bare "undefined" deep inside a spec.
   *
   * @param key - The state key.
   * @param producer - The group that was supposed to produce it.
   * @returns The recorded value.
   * @throws {EngineError} When the key has no value.
   */
  require<T = unknown>(key: string, producer: string): T {
    const value = this.load()[key];
    if (value === undefined || value === null || value === '') {
      throw new EngineError(
        `read run state "${key}"`,
        `no value recorded - group "${producer}" must run first`,
        'run the suite in order; groups hand ids forward through the state file',
      );
    }
    return value as T;
  }

  /**
   * Read one value, returning undefined when absent.
   *
   * @param key - The state key.
   * @returns The recorded value, or undefined.
   */
  get<T = unknown>(key: string): T | undefined {
    const value = this.load()[key];
    return value === undefined || value === null || value === '' ? undefined : (value as T);
  }

  /** Delete the state file and clear the cache. */
  reset(): void {
    this.cache = undefined;
    try {
      unlinkSync(this.path);
    } catch {
      // already gone
    }
  }
}
