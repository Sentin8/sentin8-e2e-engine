// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/log.ts - the shared step log with a consistent timestamp prefix.
//
// Every line is `[YYYY-MM-DDTHH:MM:SS.sssZ] [scope] message`. The UTC ISO-8601
// form (millisecond precision, trailing `Z`) sorts and diffs cleanly against
// Playwright's own timestamps across machines and timezones.
//
// A `logStep` call is ALSO the live caption: the run narrator
// (src/observer.ts) shows the newest step on the page, so what the terminal
// records and what the browser displays are the same sentence (DESIGN.md §2.3).

/** A sink that receives each log message for on-page display. */
export type CaptionSink = (message: string) => void;

let captionSink: CaptionSink | null = null;

/**
 * Format a timestamp as a UTC ISO-8601 string.
 *
 * @param date - The instant to format (defaults to now).
 * @returns The formatted timestamp.
 */
export function fmtTimestamp(date: Date = new Date()): string {
  return date.toISOString();
}

/**
 * Register the active page's caption sink.
 *
 * A null sink means "no overlay" (a headless run, or no page yet), and
 * {@link logStep} degrades to a plain console line. The narrator registers the
 * sink per test and clears it when the test ends, so narration from one
 * scenario never bleeds into the next.
 *
 * @param sink - The sink to use, or null to detach.
 */
export function setCaptionSink(sink: CaptionSink | null): void {
  captionSink = sink;
}

/**
 * Log one step, prefixing an optional scope.
 *
 * The message is written to the console and forwarded to the caption sink when
 * one is registered.
 *
 * @param message - The step sentence.
 * @param scope - An optional scope tag shown in brackets, e.g. `cli`.
 *
 * @example
 * ```ts
 * logStep('signed in as operator', 'cli');
 * // [2026-11-30T10:00:00.000Z] [cli] signed in as operator
 * ```
 */
export function logStep(message: string, scope?: string): void {
  const prefix = scope && scope.length > 0 ? `[${scope}] ` : '';
  const line = `[${fmtTimestamp()}] ${prefix}${message}`;
  console.log(line);
  if (captionSink) {
    try {
      captionSink(line);
    } catch {
      // A caption failure must never fail a test.
    }
  }
}
