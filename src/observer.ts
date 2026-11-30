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
function overlayEnabled(testInfo: TestInfo): boolean {
  // Explicit override wins, in both directions: E2E_OVERLAY=true records a
  // headless CI run, E2E_OVERLAY=false silences a headed one.
  const explicit = process.env.E2E_OVERLAY;
  if (explicit !== undefined) return explicit === 'true' || explicit === '1';

  // Otherwise the resolved PROJECT decides. `testInfo.project.use.headless` is
  // what Playwright actually did, whether that came from the config's `use`,
  // a project override, or the `--headed` CLI flag - none of which necessarily
  // sets an environment variable. Consulting PLAYWRIGHT_HEADED here was wrong:
  // `--headed` sets no env var at all, so a headed run by the documented
  // `test:ui` script looked headless and the viewer saw nothing.
  return testInfo.project.use.headless !== true;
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
  const m = splitTitle(title);
  return (m.id || title).trim();
}

/**
 * Split a test title into its id and its sentence.
 *
 * The suites use two separators: `ACC-06: debits equal credits` and
 * `sign/requests - create a request`. Both mean "id, then wording", so the
 * first colon OR the first ` - ` ends the id. A title with neither is its own
 * id and its own sentence.
 *
 * @param title - The test title.
 * @returns The id and the sentence, both trimmed.
 */
function splitTitle(title: string): { id: string; sentence: string } {
  const t = title.trim();
  const colon = t.indexOf(':');
  const dash = t.indexOf(' - ');
  let cut = -1;
  let sepLen = 0;
  if (colon > 0 && (dash < 0 || colon < dash)) {
    cut = colon;
    sepLen = 1;
  } else if (dash > 0) {
    cut = dash;
    sepLen = 3;
  }
  if (cut <= 0) return { id: t, sentence: t };
  return { id: t.slice(0, cut).trim(), sentence: t.slice(cut + sepLen).trim() || t };
}

/**
 * The descriptive part of a test title, with its scenario-id prefix removed.
 *
 * The card's head already prints the id (`12 · S-C-03`), so showing the full
 * title beside it renders the id twice. The sentence after the first colon is
 * what a reader needs there.
 *
 * @param title - The test title, conventionally `ID: sentence`.
 * @returns The sentence, or the whole title when there is no prefix.
 */
export function titleSentenceOf(title: string): string {
  return splitTitle(title).sentence;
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
 * THREE sections, bottom-centre, in the shape a viewer can actually read while
 * watching a run - the layout serv8's suite established and every consumer
 * expects:
 *
 * ```
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ 12 · S-C-03   S-C-03/S-C-05: Sam triages in Desk; the clocks...  │  head
 * │ Triage stamps which selection rule chose the commitment, so the  │  story
 * │ choice is auditable later.                                       │
 * │ ▸ the desk triaged the ticket and all three clocks render         │  step
 * └──────────────────────────────────────────────────────────────────┘
 * ```
 *
 * The story is the test's own subtitle - the reason the scenario exists - and
 * it is PINNED: only the step line changes as `logStep` narrates. Sharing one
 * slot between them meant the story flashed for a second and was then replaced
 * by machinery, which is what the three sections exist to prevent.
 *
 * The card is pinned to the middle of the bottom edge: centred horizontally so
 * it never clips off a narrow viewport, and clear of the page content above it
 * so it does not cover what is being asserted.
 *
 * Idempotent per document: the card and its stylesheet are created once and
 * then mutated, so repaints do not stack DOM nodes. `data-role` hooks are on
 * every section so a suite can assert what the viewer sees.
 *
 * @param page - The Playwright page.
 * @param scenario - The scenario to render.
 */
async function paint(page: import('@playwright/test').Page, scenario: Scenario): Promise<void> {
  if (page.isClosed()) return;
  const titleSentence = titleSentenceOf(scenario.title);
  // A story identical to the title sentence adds nothing but a second copy of
  // the same words, so it is suppressed rather than rendered twice.
  const story = scenario.story.trim() === titleSentence ? '' : scenario.story;
  const payload = {
    cardId: CARD_ID,
    seq: scenario.seq,
    scenarioId: scenario.id,
    titleSentence,
    story,
    step: scenario.step,
    verdict: scenario.verdict,
  };
  await page
    .evaluate((p) => {
      const styleId = `${p.cardId}-style`;
      if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
          #${p.cardId} {
            position: fixed; left: 50%; bottom: 28px;
            transform: translateX(-50%);
            z-index: 2147483647;
            width: max-content;
            max-width: min(88vw, 1100px);
            padding: 12px 18px 11px;
            border-radius: 10px;
            border: 1px solid rgba(122, 180, 255, 0.28);
            background: rgba(9, 13, 21, 0.93);
            box-shadow: 0 12px 42px rgba(0, 0, 0, 0.6);
            color: #ffffff;
            text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
            pointer-events: none; user-select: none;
          }
          #${p.cardId} [data-role="head"] {
            display: flex; align-items: baseline; gap: 10px;
            margin-bottom: 6px;
          }
          #${p.cardId} [data-role="id"] {
            flex: none;
            font: 700 12px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.05em;
            color: #ffd479;
            text-transform: uppercase;
          }
          #${p.cardId}[data-verdict="passed"] [data-role="id"] { color: #6ee7a0; }
          #${p.cardId}[data-verdict="failed"] [data-role="id"] { color: #ff8080; }
          #${p.cardId} [data-role="title"] {
            font: 500 13px/1.3 ui-sans-serif, system-ui, sans-serif;
            color: #c9dcf7;
          }
          #${p.cardId} [data-role="story"] {
            font: 600 20px/1.42 ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif;
            letter-spacing: 0.005em;
            color: #ffffff;
            white-space: pre-wrap;
          }
          #${p.cardId} [data-role="step"] {
            margin-top: 8px;
            font: 400 13px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
            color: #93adcf;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          }
          #${p.cardId} [data-role="step"]::before {
            content: "\u25b8 ";
            color: #5f7ea8;
          }
        `;
        document.documentElement.appendChild(style);
      }
      document.getElementById(p.cardId)?.remove();
      const card = document.createElement('div');
      card.id = p.cardId;
      card.setAttribute('data-e2e-observer', 'true');
      card.setAttribute('data-verdict', p.verdict);
      card.innerHTML =
        `<div data-role="head"><span data-role="id"></span>` +
        `<span data-role="title"></span></div>` +
        (p.story.length > 0 ? `<div data-role="story"></div>` : '') +
        `<div data-role="step"></div>`;
      // textContent for every slot: a title can contain markup characters.
      const set = (role: string, text: string): void => {
        const el = card.querySelector(`[data-role="${role}"]`);
        if (el) el.textContent = text;
      };
      set('id', `${p.seq} \u00b7 ${p.scenarioId}`);
      set('title', p.titleSentence);
      set('story', p.story);
      set('step', p.step);
      document.documentElement.appendChild(card);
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
  // Test the tag BEFORE stripping it. `PLUMBING` matches the leading `[scope]`
  // bracket, so classifying the stripped text matched nothing and every
  // harness line displaced real narration.
  const plumbing = isPlumbing(message);
  const clean = message.replace(/^\[[^\]]+\]\s*/, '');
  if (plumbing && current.hasRealStep) return;
  current.step = clean;
  if (!plumbing) current.hasRealStep = true;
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
      if (!overlayEnabled(testInfo)) {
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

/**
 * Narrate a phase that runs OUTSIDE the test/fixture system.
 *
 * Playwright's `globalSetup` runs in its own process, before any `test(...)` and
 * therefore before the `observer` fixture exists. Everything a suite does there -
 * signing in, creating the organization and environments, installing apps - is
 * real work a viewer watches happen with no explanation at all: the very first
 * browser window of a run was completely silent.
 *
 * This narrates it with the same card, under a `SETUP` head, so the first page a
 * viewer sees says what is happening instead of showing an unexplained form.
 *
 * @param page - The page to narrate on.
 * @param label - The phase name shown in the head, e.g. `provisioning`.
 * @param story - One sentence: what this phase is establishing, and why.
 * @returns A narrator whose `step()` repaints the card's step line.
 *
 * @example
 * ```ts
 * const setup = await narrateSetup(page, 'provisioning',
 *   'Every later scenario depends on the org and environment this phase creates.');
 * setup.step('creating organization "Acme"');
 * ```
 */
export async function narrateSetup(
  page: import('@playwright/test').Page,
  label: string,
  story: string,
): Promise<{ step: (message: string) => Promise<void>; done: () => Promise<void> }> {
  const state: Scenario = {
    seq: 0,
    id: `SETUP \u00b7 ${label}`,
    // A title identical to the head's label would render the same word twice.
    title: '',
    story,
    step: 'starting...',
    hasRealStep: true,
    verdict: 'running',
  };
  livePages.clear();
  livePages.add(page);
  page.on('close', () => livePages.delete(page));
  // A navigation replaces the document, so the card must be repainted after each
  // load; without this the narration vanishes the moment setup changes page.
  page.on('domcontentloaded', () => void paint(page, state));
  await paint(page, state);
  setCaptionSink((message) => {
    // `logStep` also carries browser console traffic; that is plumbing, and it
    // must not overwrite the phase the viewer is being told about.
    if (isPlumbing(message) || message.includes('[console:') || message.includes('[pageerror]')) return;
    state.step = message.replace(/^\[[^\]]+\]\s*/, '');
    for (const p of livePages) void paint(p, state);
  });
  return {
    step: async (message: string) => {
      state.step = message;
      for (const p of livePages) void paint(p, state);
    },
    done: async () => {
      state.verdict = 'passed';
      state.step = 'setup complete';
      for (const p of livePages) void paint(p, state);
      setCaptionSink(null);
    },
  };
}

export { expect };

/** Re-exported so a spec can narrate without importing the log module directly. */
export { logStep };
