// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/strictpage.ts - console-error and HTTP-error assertions for UI tests.
//
// A page wrapped by StrictPage records console errors and HTTP >= 400 responses
// during browser interaction, then asserts on demand. Nothing here silently
// disables the check: a test that EXPECTS a failure declares it, which keeps the
// expectation visible in the spec instead of hidden in a filter.
//
// Flutter web apps emit benign noise in normal operation (bootstrap warnings,
// SSE reconnects, transient certificate retries while an ACME leaf is minting).
// So the recorder separates "observed" from "should have failed": ignored
// patterns are never recorded, and an expected failure is declared by a
// negative test (DESIGN.md §9).

import type { ConsoleMessage, Page, Response } from '@playwright/test';

/** One recorded browser failure. */
export interface PageFailure {
  /** Whether it came from the console or an HTTP response. */
  kind: 'console' | 'http';
  /** The console message text, or the request URL. */
  detail: string;
  /** The HTTP status, for `kind: 'http'`. */
  status?: number;
}

/** Options for a {@link StrictPage}. */
export interface StrictPageOptions {
  /**
   * Console-message substrings that are benign on this deployment. A message
   * matching one is never recorded.
   */
  ignoreConsole?: string[];
  /**
   * URL substrings whose HTTP errors are expected (e.g. a negative test's 403).
   * A response matching one is never recorded.
   */
  allowHttpErrors?: RegExp[];
}

/** A page wrapper that records and asserts on browser failures. */
export class StrictPage {
  /** The wrapped page. */
  readonly page: Page;
  private readonly failures: PageFailure[] = [];
  private readonly options: StrictPageOptions;

  /**
   * Wrap a page and begin recording.
   *
   * @param page - The Playwright page.
   * @param options - Ignored console patterns and expected HTTP errors.
   */
  constructor(page: Page, options: StrictPageOptions = {}) {
    this.page = page;
    this.options = options;
    page.on('console', (msg: ConsoleMessage) => this.onConsole(msg));
    page.on('response', (res: Response) => this.onResponse(res));
    page.on('pageerror', (err: Error) => {
      this.failures.push({ kind: 'console', detail: `pageerror: ${err.message}` });
    });
  }

  /** Record a console error unless it matches an ignore pattern. */
  private onConsole(msg: ConsoleMessage): void {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if ((this.options.ignoreConsole ?? []).some((needle) => text.includes(needle))) return;
    this.failures.push({ kind: 'console', detail: text });
  }

  /** Record an HTTP error response unless it is expected. */
  private onResponse(res: Response): void {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    if ((this.options.allowHttpErrors ?? []).some((re) => re.test(url))) return;
    // A favicon 404 is browser noise on every app, never a product defect.
    if (/\/favicon\.ico$/.test(url)) return;
    this.failures.push({ kind: 'http', detail: url, status });
  }

  /** Every failure recorded so far. */
  get observed(): PageFailure[] {
    return [...this.failures];
  }

  /** Clear the recorded failures. */
  clear(): void {
    this.failures.length = 0;
  }

  /**
   * Assert no failure was recorded. Fails on ANY error - no silent ignores.
   *
   * @param context - A label describing what the page was doing, for the message.
   * @throws {Error} Listing every recorded failure.
   */
  assertNoFailures(context = 'the page'): void {
    if (this.failures.length === 0) return;
    const detail = this.failures
      .map((f) => (f.kind === 'http' ? `HTTP ${f.status} ${f.detail}` : `console: ${f.detail}`))
      .join('\n  ');
    throw new Error(`StrictPage: ${this.failures.length} failure(s) while driving ${context}:\n  ${detail}`);
  }
}
