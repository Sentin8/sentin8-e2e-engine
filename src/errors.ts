// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/errors.ts - the engine's single error type.
//
// Every failure the engine raises names WHAT was attempted, WHERE the engine
// looked, and WHAT the operator can do. A bare `Error('something failed')` is a
// defect class: it turns a configuration mistake into an unexplained red run
// (DESIGN.md §6).

/**
 * An engine failure that carries actionable context.
 *
 * `what` is a short imperative phrase ("resolve the tree root"), `detail` is the
 * evidence the engine gathered (candidate paths, statuses), and `hint` is the
 * operator's next action. All three survive into the terminal.
 */
export class EngineError extends Error {
  /** Short imperative phrase naming the attempted operation. */
  readonly what: string;
  /** Evidence the engine gathered before failing. */
  readonly detail?: string;
  /** The operator's next action. */
  readonly hint?: string;

  constructor(what: string, detail?: string, hint?: string) {
    super([what, detail, hint].filter((p) => p && p.length > 0).join(' - '));
    this.name = 'EngineError';
    this.what = what;
    this.detail = detail;
    this.hint = hint;
  }
}

/**
 * Assert a condition, raising an {@link EngineError} when it is false.
 *
 * A narrow assertion helper keeps every engine failure in one shape instead of
 * scattering bespoke `throw new Error(...)` sites.
 *
 * @param condition - The condition that must hold.
 * @param what - Short imperative phrase naming the attempted operation.
 * @param detail - Evidence to include when the assertion fails.
 * @param hint - The operator's next action.
 * @throws {EngineError} When `condition` is false.
 *
 * @example
 * ```ts
 * assertDefined(process.env.SENTIN8_DOMAIN, 'load the suite configuration',
 *   'SENTIN8_DOMAIN is unset', 'export it or define it in the tree-root .env');
 * ```
 */
export function assertDefined<T>(
  condition: T | undefined | null | '',
  what: string,
  detail: string,
  hint: string,
): asserts condition {
  if (condition === undefined || condition === null || condition === '') {
    throw new EngineError(what, detail, hint);
  }
}
