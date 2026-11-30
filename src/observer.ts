// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/observer.ts - the live story of a run, on screen, and the subtitle rule.
//
// A headed run is otherwise opaque: the browser shows a Flutter canvas that
// says nothing about WHICH scenario is executing or what the suite is proving.
// This paints that over whatever page is open, in three sections:
//
//   +--------------------------------------------------------------+
//   | 12 - S-C-03   Sam triages in Desk; the clocks render          |
//   | Triage stamps which selection rule chose the commitment.      |
//   | > the desk triaged the ticket and all three clocks render     |
//   +--------------------------------------------------------------+
//     head                    story                        step
//
// The head names the scenario and carries the verdict (amber running, green
// passed, red failed). The story is the test's OWN
// `annotation: { type: 'subtitle', description }` - the same sentence a reader
// sees scanning the spec - and it STAYS for the whole scenario. The step line
// narrates `logStep` messages as they live.
//
// The subtitle is not decoration: a scenario must state WHY it exists, in terms
// of what breaks in the business when the behaviour is wrong. The coverage
// guard (src/guards.ts) makes that mandatory - a spec without a subtitle fails
// the run (DESIGN.md §2.3, invariant 7).

import { test as base, expect, type TestInfo } from '@playwright/test';
import { setCaptionSink, logStep } from './log.js';

/** The subtitle annotation type every test carries. */
export const SUBTITLE_ANNOTATION = 'subtitle';

/** The DOM id the overlay card is painted under, per document. */
const CARD_ID = 'sentin8-e2e-observer';

/**
 * Whether the overlay should be on.
 *
 * Explicit `E2E_OVERLAY` wins (`true` forces it on even headless, for a CI
 * recording). Otherwise a headed run shows it and a headless run does not -
 * nobody is looking at a headless canvas, and the suite is often serial.
 *
 * @returns True when the overlay should paint.
 */
function overlayEnabled(): boolean {
  const explicit = process.env.E2E_OVERLAY;
  if (explicit !== undefined) return explicit === 'true' || explicit === '1';
  if (process.env.PLAYWRIGHT_HEADLESS === 'true') return false;
  return process.env.PLAYWRIGHT_HEADED === 'true' || process.env.PLAYWRIGHT_HEADED === undefined;
}

/**
 * Read a test's subtitle annotation.
 *
 * Duplicate annotations are joined, so a parametrised test can add a case
 * qualifier without a second mechanism.
 *
 * @param testInfo - Playwright's per-test info.
 * @returns The subtitle, or undefined when the test declares none.
 */
export function subtitleOf(testInfo: TestInfo): string | undefined {
  const parts = testInfo.annotations
    .filter((a) => a.type === SUBTITLE_ANNOTATION)
    .map((a) => (a.description ?? '').trim())
    .filter((d) => d.length > 0);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * Derive the scenario id from a test title.
 *
 * The convention is `ID: sentence` - the id is everything before the first
 * colon (`S-C-03`, `ACC-06`, `PAY-15`). A title without a colon is its own id,
 * which the subtitle guard reports so the convention spreads.
 *
 * @param title - The test title.
 * @returns The scenario id.
 */
export function scenarioIdOf(title: string): string {
  return title.split(':')[0]?.trim() || title.trim();
}

/**
 * The prefixes whose log lines are plumbing, not narration.
 *
 * The fixtures log transport detail (`[harness] clicked: Sign In`,
 * `[cli] signed in`, `[api] carrying N cookie(s)`). That is useful in the
 * terminal trail and noise on the card: the viewer wants the plot, not the
 * gears. These never displace scenario narration; they only show while no real
 * step has narrated yet.
 */
const PLUMBING = /^\[(harness|state|cli|api|session|config|guard|warmup|sign-in)\]/i;

/**
 * Whether a log line is plumbing rather than scenario narration.
 *
 * @param message - The log line.
 * @returns True when it should not displace the story line.
 */
export function isPlumbing(message: string): boolean {
  return PLUMBING.test(message.trim());
}

/** The narratable state of one running scenario. */
interface Scenario {
  seq: number;
  id: string;
  title: string;
  story: string;
  step: string;
  hasRealStep: boolean;
  verdict: 'running' | 'passed' | 'failed';
}

let current: Scenario | null = null;
let scenarioSeq = 0;

/**
 * Paint (or repaint) the overlay card into a page's current document.
 *
 * Idempotent per document: the card is created once and then mutated, so
 * repaints do not stack DOM nodes.
 *
 * @param page - The Playwright page.
 * @param scenario - The scenario to render.
 */
async function paint(page: import('@playwright/test').Page, scenario: Scenario): Promise<void> {
  if (page.isClosed()) return;
  const colour =
    scenario.verdict === 'failed' ? '#c0392b' : scenario.verdict === 'passed' ? '#27ae60' : '#d4af37';
  const payload = {
    cardId: CARD_ID,
    head: `${scenario.seq} - ${scenario.id}`,
    title: scenario.title,
    story: scenario.story,
    step: scenario.step,
    colour,
  };
  await page
    .evaluate((p) => {
      let card = document.getElementById(p.cardId);
      if (!card) {
        card = document.createElement('div');
        card.id = p.cardId;
        card.setAttribute('data-e2e-observer', 'true');
        card.style.cssText = [
          'position:fixed',
          'right:16px',
          'bottom:16px',
          'max-width:520px',
          'z-index:2147483647',
          'font:13px/1.45 system-ui,sans-serif',
          'color:#f5f5f5',
          'background:rgba(10,15,24,0.92)',
          'border-radius:10px',
          'padding:12px 14px',
          'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
          'pointer-events:none',
          'white-space:pre-wrap',
        ].join(';');
        document.documentElement.appendChild(card);
      }
      card.innerHTML = '';
      const head = document.createElement('div');
      head.style.cssText = `color:${p.colour};font-weight:600;letter-spacing:0.04em`;
      head.textContent = p.head;
      const title = document.createElement('div');
      title.style.cssText = 'margin-top:4px;font-weight:600';
      title.textContent = p.title;
      const story = document.createElement('div');
      story.style.cssText = 'margin-top:6px;opacity:0.92';
      story.textContent = p.story;
      const step = document.createElement('div');
      step.style.cssText = 'margin-top:8px;opacity:0.75;font-style:italic';
      step.textContent = p.step;
      card.appendChild(head);
      card.appendChild(title);
      card.appendChild(story);
      card.appendChild(step);
    }, payload)
    .catch(() => undefined);
}

/** Remember which pages this scenario has painted, so a step repaint reaches them. */
const livePages = new Set<import('@playwright/test').Page>();

/**
 * Record a step, repainting every live page when it is real narration.
 *
 * @param message - The log line.
 */
function recordStep(message: string): void {
  if (!current) return;
  const clean = message.replace(/^\[[^\]]+\]\s*/, '');
  if (isPlumbing(clean) && current.hasRealStep) return;
  current.step = clean;
  if (!isPlumbing(clean)) current.hasRealStep = true;
  for (const page of livePages) {
    void paint(page, current);
  }
}

/** Observe every page a context opens, however it is born. */
function observeContext(context: import('@playwright/test').BrowserContext): void {
  const attach = (page: import('@playwright/test').Page): void => {
    livePages.add(page);
    page.on('close', () => livePages.delete(page));
    page.on('domcontentloaded', () => {
      if (current) void paint(page, current);
    });
    if (current) void paint(page, current);
  };
  for (const page of context.pages()) attach(page);
  context.on('page', attach);
}

/** Observe a browser and every context it creates. */
function observeBrowser(browser: import('@playwright/test').Browser): void {
  const marked = browser as unknown as { __e2eObserverWired?: boolean };
  if (marked.__e2eObserverWired) return;
  marked.__e2eObserverWired = true;
  for (const context of browser.contexts()) observeContext(context);
  const original = browser.newContext.bind(browser);
  (browser as unknown as { newContext: typeof browser.newContext }).newContext = async (
    ...args: Parameters<typeof browser.newContext>
  ) => {
    const context = await original(...args);
    observeContext(context);
    return context;
  };
}

/**
 * The suite's `test` - Playwright's own, plus the live on-page narration.
 *
 * Drop-in: importing `test` from the engine gives every spec the same API it had
 * from `@playwright/test`, with no per-test changes. A spec supplies its
 * subtitle through the standard annotation:
 *
 * ```ts
 * test(
 *   'S-C-03: the desk triages a ticket',
 *   { annotation: { type: 'subtitle', description: 'Triage stamps which rule chose the commitment.' } },
 *   async ({ page }) => { ... },
 * );
 * ```
 *
 * @example
 * ```ts
 * import { test, expect } from '@sentin8/e2e-engine';
 * ```
 */
export const test = base.extend<{ observer: void }>({
  observer: [
    async ({ browser }, use, testInfo: TestInfo) => {
      if (!overlayEnabled()) {
        await use();
        return;
      }
      livePages.clear();
      current = {
        seq: ++scenarioSeq,
        id: scenarioIdOf(testInfo.title),
        title: testInfo.title,
        story: subtitleOf(testInfo) ?? testInfo.title,
        step: 'starting...',
        hasRealStep: false,
        verdict: 'running',
      };
      observeBrowser(browser);
      setCaptionSink(recordStep);

      await use();

      const finished = current;
      current?.hasRealStep;
      if (finished) {
        const passed = testInfo.status === testInfo.expectedStatus;
        finished.verdict = passed ? 'passed' : 'failed';
        finished.step = passed ? 'done - next scenario' : 'FAILED - see the terminal';
        for (const page of livePages) void paint(page, finished);
      }
      setCaptionSink(null);
      current = null;
    },
    { auto: true },
  ],
});

export { expect };

/** Re-exported so a spec can narrate without importing the log module directly. */
export { logStep };
