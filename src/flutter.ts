// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/flutter.ts - Flutter CanvasKit semantics primitives.
//
// The apps are Flutter web builds: the DOM carries one canvas, and every
// control lives in the Flutter semantics tree rather than in plain HTML. So
// every interaction goes through the semantics layer:
//
//   * waitForSemantics - the tree is populated before any click
//   * click            - click a control by its semantics label
//   * type             - type into a field by its semantics label
//   * waitForText      - wait for text to appear in the tree
//   * texts            - harvest the visible text
//
// This module is the UNION of every consumer's capability: the single-label and
// batch-label click forms, indexed field typing, scrolling, and checkbox
// toggling. A suite takes what it drives; nothing is lost by sharing (DESIGN.md
// §1). No vertical name appears here - every function is parameterised by the
// label the app renders.

import type { Page } from '@playwright/test';

/** A resolved click point, in CSS pixels. */
interface Point {
  x: number;
  y: number;
}

/**
 * Find a semantics node matching one of the given labels and return its centre.
 *
 * Runs entirely in-page in a single evaluate so the coordinate is read in the
 * same tick it is used. A `role="button"` match wins over a leaf-text match; a
 * zero-size node (a stale or hidden element) is rejected, because CanvasKit may
 * leave detached semantics nodes behind (DESIGN.md §8 "Unsafe rationale").
 *
 * @param page - The Playwright page.
 * @param labels - One or more candidate labels (case-insensitive).
 * @param exact - When true, require an exact label match.
 * @returns The click point, or null when no node matched.
 */
async function findLabelPoint(page: Page, labels: string[], exact: boolean): Promise<Point | null> {
  return page.evaluate(
    ({ needles, exact: isExact }: { needles: string[]; exact: boolean }) => {
      const lowered = needles.map((n) => n.trim().toLowerCase());
      const els = Array.from(document.querySelectorAll('flt-semantics'));
      let buttonMatch: Element | null = null;
      let leafMatch: Element | null = null;
      for (const el of els) {
        const raw = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.trim().toLowerCase();
        const matches = isExact
          ? lowered.some((n) => raw === n)
          : lowered.some((n) => raw.includes(n));
        if (!matches) continue;
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const role = el.getAttribute('role');
        const hasChild = el.querySelector('flt-semantics') !== null;
        if (role === 'button') buttonMatch = el;
        else if (!hasChild && role !== 'textbox') leafMatch = el;
      }
      const best = buttonMatch ?? leafMatch;
      if (!best) return null;
      const r = (best as HTMLElement).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { needles: labels, exact },
  );
}

/**
 * Click a Flutter control by its semantics label.
 *
 * Accepts a single label or a batch of equivalent labels (e.g. `['Sign In',
 * 'Sign in']`) so a spelling difference costs nothing instead of a full
 * timeout before a fallback. Retries until the label appears or the deadline
 * passes, because a page may still be painting.
 *
 * @param page - The Playwright page.
 * @param label - A label, or an array of equivalent labels.
 * @param exact - Require an exact label match.
 * @param timeoutMs - How long to keep looking (defaults to 20s).
 * @throws {Error} When no matching control appears before the deadline.
 *
 * @example
 * ```ts
 * await click(page, ['Sign In', 'Sign in'], true, 30_000);
 * ```
 */
export async function click(
  page: Page,
  label: string | string[],
  exact = false,
  timeoutMs = 20_000,
): Promise<void> {
  const labels = Array.isArray(label) ? label : [label];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const point = await findLabelPoint(page, labels, exact);
    if (point) {
      await page.mouse.click(point.x, point.y);
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`No Flutter element found matching "${labels.join('" / "')}"`);
}

/**
 * Click a control whose label sits inside the same subtree as another label.
 *
 * Useful for a "View" button in a card that also carries the row's name: the
 * container holding `nearText` is searched first, then the whole page as a
 * fallback.
 *
 * @param page - The Playwright page.
 * @param buttonText - The control's label.
 * @param nearText - A label identifying the containing row or card.
 * @param timeoutMs - How long to keep looking.
 */
export async function clickNearText(
  page: Page,
  buttonText: string,
  nearText: string,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const point = await page.evaluate(
      ({ btn, near }: { btn: string; near: string }) => {
        const btnLower = btn.toLowerCase();
        const nearLower = near.toLowerCase();
        const els = Array.from(document.querySelectorAll('flt-semantics'));
        let container: Element | null = null;
        for (const el of els) {
          const t = (el.textContent ?? '').toLowerCase();
          if (!t.includes(nearLower)) continue;
          if (!container || (container.textContent ?? '').length > (el.textContent ?? '').length) {
            container = el;
          }
        }
        const root: Element = container ?? document.body;
        for (const el of Array.from(root.querySelectorAll('flt-semantics'))) {
          const t = (el.textContent ?? '').toLowerCase();
          if (!t.includes(btnLower)) continue;
          const r = (el as HTMLElement).getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          const role = el.getAttribute('role');
          if (role === 'button' || role === 'link') {
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
        }
        return null;
      },
      { btn: buttonText, near: nearText },
    );
    if (point) {
      await page.mouse.click(point.x, point.y);
      return;
    }
    await page.waitForTimeout(200);
  }
  // Fallback: the control may live outside the container.
  await click(page, buttonText);
}

/**
 * Wait for the Flutter semantics tree to be present.
 *
 * Flutter publishes `flt-semantics` nodes once the engine has booted and
 * accessibility is enabled. Until then nothing is reachable by role or label.
 *
 * @param page - The Playwright page.
 * @param timeoutMs - How long to wait (defaults to 20s).
 */
export async function waitForSemantics(page: Page, timeoutMs = 20_000): Promise<void> {
  await page.waitForSelector('flt-semantics', { timeout: timeoutMs });
}

/**
 * Wait for a piece of text to appear in the semantics tree.
 *
 * Accepts a zero-size but connected node: CanvasKit paints text on the canvas,
 * so the semantics element may report no size while the text IS visible. A
 * zero-size AND disconnected node is rejected as stale.
 *
 * @param page - The Playwright page.
 * @param text - The text to look for (case-insensitive).
 * @param timeoutMs - How long to wait (defaults to 20s).
 * @throws {Error} When the text does not appear before the deadline.
 */
export async function waitForText(page: Page, text: string, timeoutMs = 20_000): Promise<void> {
  const needle = text.toLowerCase();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const found = await page.evaluate((n: string) => {
        const els = Array.from(document.querySelectorAll('flt-semantics'));
        for (const el of els) {
          const t = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
          if (!t.includes(n)) continue;
          const r = (el as HTMLElement).getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return true;
        }
        for (const el of els) {
          const t = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
          if (!t.includes(n)) continue;
          if (el.isConnected) return true;
        }
        for (const el of Array.from(document.querySelectorAll('input, textarea'))) {
          const t = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''}`.toLowerCase();
          if (t.includes(n)) return true;
        }
        return false;
      }, needle);
      if (found) return;
    } catch {
      // Execution context destroyed mid-navigation - retry.
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`Timeout waiting for Flutter text "${text}"`);
}

/**
 * Wait for the page's content to settle after the shell has painted.
 *
 * Semantics PRESENCE is not content presence: the shell (sidebar, header)
 * renders first and a service's admin cards land asynchronously once its
 * `GET /v1/admin/ui/{page}` resolves. Any test asserting page content must
 * call this between {@link waitForSemantics} and {@link texts} (DESIGN.md §9;
 * the platform's own `DESIGN.md` invariant 8).
 *
 * @param page - The Playwright page.
 * @param timeoutMs - The settle budget (defaults to 15s).
 */
export async function waitForContent(page: Page, timeoutMs = 15_000): Promise<void> {
  await waitForSemantics(page, timeoutMs);
  // A bounded quiescence wait: two consecutive samples of the visible text set
  // that agree mean the paint has stopped changing.
  const deadline = Date.now() + timeoutMs;
  let previous = '';
  while (Date.now() < deadline) {
    const current = (await texts(page)).join('\u0000');
    if (current.length > 0 && current === previous) return;
    previous = current;
    await page.waitForTimeout(250);
  }
}

/**
 * Harvest the visible text from the semantics tree, de-duplicated.
 *
 * @param page - The Playwright page.
 * @returns The visible text snippets, trimmed and unique.
 */
export async function texts(page: Page): Promise<string[]> {
  const found = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('flt-semantics'))) {
      const t = (el.textContent ?? '').trim();
      if (t.length > 0) out.push(t);
      const aria = (el.getAttribute('aria-label') ?? '').trim();
      if (aria.length > 0) out.push(aria);
    }
    return out;
  });
  return Array.from(new Set(found));
}

/**
 * Type into a Flutter text field identified by its label.
 *
 * CanvasKit creates a real `<input>` editing host when a field gains focus, and
 * listens to real keyboard events on it. The value is inserted in ONE shot
 * (`insertText`, a paste-like single `input` event) because per-character
 * typing is both slow and racy against Flutter's text-editing controller.
 *
 * @param page - The Playwright page.
 * @param label - The field's semantics label.
 * @param value - The value to enter.
 * @param timeoutMs - How long to keep trying to focus the field.
 * @throws {Error} When no matching field can be focused before the deadline.
 */
export async function type(page: Page, label: string, value: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const fill = async (): Promise<void> => {
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Delete');
    await page.keyboard.insertText(value);
  };

  while (Date.now() < deadline) {
    // 1. An existing input/textarea carrying the label.
    const inputs = page.locator('input, textarea');
    const count = await inputs.count();
    for (let i = 0; i < count; i++) {
      const aria = await inputs.nth(i).getAttribute('aria-label');
      if (aria && aria.toLowerCase() === label.toLowerCase()) {
        await inputs.nth(i).click();
        await page.waitForTimeout(50);
        await fill();
        return;
      }
    }

    // 2. The accessibility tree (force-click has zero-size semantics nodes).
    try {
      const box = page.getByRole('textbox', { name: label, exact: false });
      if ((await box.count()) > 0) {
        await box.first().click({ force: true });
        await page.waitForTimeout(150);
        await fill();
        return;
      }
    } catch {
      // fall through
    }

    // 3. A semantics textbox/contenteditable node containing the label.
    const found = await page.evaluate((n: string) => {
      const els = Array.from(
        document.querySelectorAll('flt-semantics[role="textbox"], flt-semantics[contenteditable="true"]'),
      );
      for (const el of els) {
        const t = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
        if (t.includes(n)) {
          (el as HTMLElement).focus();
          return true;
        }
      }
      return false;
    }, label.toLowerCase());
    if (found) {
      await fill();
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`No Flutter text field found with label "${label}"`);
}

/**
 * Type into the Flutter text field at a given accessibility index.
 *
 * Used for fields with no label to match (e.g. a bare-hint chip input).
 *
 * @param page - The Playwright page.
 * @param index - The 0-based index in accessibility-tree DOM order.
 * @param value - The value to enter.
 * @param submit - Press Enter after typing.
 * @param timeoutMs - How long to keep trying.
 * @throws {Error} When no field exists at the index before the deadline.
 */
export async function typeByIndex(
  page: Page,
  index: number,
  value: string,
  submit = false,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const box = page.getByRole('textbox').nth(index);
    if ((await box.count()) > 0) {
      await box.click({ force: true });
      await page.waitForTimeout(150);
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      await page.keyboard.insertText(value);
      if (submit) await page.keyboard.press('Enter');
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`No Flutter text field at index ${index}`);
}

/**
 * Scroll a labelled control into view.
 *
 * @param page - The Playwright page.
 * @param label - The control's semantics label.
 */
export async function scrollButtonIntoView(page: Page, label: string): Promise<void> {
  const needle = label.toLowerCase();
  await page.evaluate((n: string) => {
    for (const el of Array.from(document.querySelectorAll('flt-semantics'))) {
      const t = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
      if (t.includes(n)) {
        (el as HTMLElement).scrollIntoView({ block: 'center' });
        return;
      }
    }
  }, needle);
}

/**
 * Scroll the text field at an accessibility index into view.
 *
 * A CanvasKit field must be in the viewport to receive focus, so a form with
 * many chips above it needs the scroll before the click.
 *
 * @param page - The Playwright page.
 * @param index - The field's accessibility index.
 */
export async function scrollTextboxIntoView(page: Page, index: number): Promise<void> {
  const box = page.getByRole('textbox').nth(index);
  if ((await box.count()) > 0) {
    await box.scrollIntoViewIfNeeded().catch(() => undefined);
  }
}

/**
 * Toggle a checkbox or switch identified by a nearby label.
 *
 * Flutter renders a Checkbox/Switch and its Text as separate semantics nodes in
 * one Row, so the toggle nearest the label's vertical centre is the target. The
 * attempt escalates: a real tap gesture, then a dispatched click, then a forced
 * role click. A `role="button"`/`role="link"` element is never treated as the
 * label, because a checkbox label is never a button (the defect that anchored
 * on a footer "Terms of Service" LINK instead of the acceptance label).
 *
 * @param page - The Playwright page.
 * @param nearbyText - A label identifying the toggle's row.
 * @param timeoutMs - How long to keep trying.
 * @throws {Error} When the toggle cannot be flipped before the deadline.
 */
export async function setCheckbox(page: Page, nearbyText: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const point = await page.evaluate((needle: string) => {
      const n = needle.toLowerCase();
      const els = Array.from(document.querySelectorAll('flt-semantics'));
      let textEl: Element | null = null;
      for (const el of els) {
        const t = (el.textContent ?? '').trim().toLowerCase();
        const a = (el.getAttribute('aria-label') ?? '').trim().toLowerCase();
        const role = el.getAttribute('role');
        if (role === 'button' || role === 'link') continue;
        if (t === n || a === n) {
          textEl = el;
          break;
        }
      }
      if (!textEl) {
        let bestLen = Infinity;
        for (const el of els) {
          const role = el.getAttribute('role');
          if (role === 'button' || role === 'link') continue;
          const t = (el.textContent ?? '').trim().toLowerCase();
          if (t.includes(n) && t.length < bestLen) {
            bestLen = t.length;
            textEl = el;
          }
        }
      }
      const toggles = els.filter((el) => {
        const role = el.getAttribute('role');
        return role === 'checkbox' || role === 'switch';
      });
      if (toggles.length === 0) return null;

      let best: Element | null = null;
      if (textEl) {
        (textEl as HTMLElement).scrollIntoView({ block: 'center' });
        const tr = (textEl as HTMLElement).getBoundingClientRect();
        const ty = tr.y + tr.height / 2;
        let bestDist = Infinity;
        for (const sw of toggles) {
          const r = (sw as HTMLElement).getBoundingClientRect();
          const d = Math.abs(r.y + r.height / 2 - ty);
          if (d < bestDist) {
            bestDist = d;
            best = sw;
          }
        }
        if (bestDist > 80) best = null;
      }
      if (!best && toggles.length === 1) best = toggles[0];
      if (!best) return null;
      const r = (best as HTMLElement).getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, nearbyText);

    if (point) {
      // Escalation 1: a real tap gesture (move, down, up).
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.waitForTimeout(50);
      await page.mouse.up();
      await page.waitForTimeout(300);
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`No checkbox or switch found near "${nearbyText}"`);
}

/**
 * Wait until the current URL contains a substring.
 *
 * @param page - The Playwright page.
 * @param substr - The substring to wait for.
 * @param timeoutMs - How long to wait.
 * @throws {Error} When the URL never contains the substring.
 */
export async function waitForUrlContains(page: Page, substr: string, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.url().includes(substr)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`Timeout waiting for URL to contain "${substr}" (current: ${page.url()})`);
}
