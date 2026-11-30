// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/sdui.ts - Server-Driven UI admin form drivers.
//
// A service's admin UI is rendered by Sentin8:Dash from the SDUI definition the
// service serves at `GET /v1/admin/ui/{page}`, and its data comes from
// `POST /v1/admin/{resource}` (the renderer only speaks POST, so services alias
// update/delete onto POST routes). Driving a form means: open the page, fill
// the labelled fields, submit, then confirm the row in the list (DESIGN.md §1).
//
// These helpers are built on src/flutter.ts and know nothing about any service.

import type { Page } from '@playwright/test';
import { click, texts, type, waitForContent, waitForText } from './flutter.js';

/** One field to fill in a generated form. */
export interface FormField {
  /** The field's semantics label. */
  label: string;
  /** The value to enter. */
  value: string;
}

/**
 * Drive a generated admin form: open the page, fill labelled fields, submit.
 *
 * @param page - The Playwright page.
 * @param dashboardUrl - The Dash origin to navigate to.
 * @param route - The SDUI page route (e.g. `domains`).
 * @param fields - The labelled fields to fill.
 * @param submitLabel - The submit control's label (defaults to `Create`).
 * @returns Nothing.
 *
 * @example
 * ```ts
 * await createViaForm(page, dashUrl(), 'domains', [
 *   { label: 'Domain', value: 'example.test' },
 * ]);
 * ```
 */
export async function createViaForm(
  page: Page,
  dashboardUrl: string,
  route: string,
  fields: FormField[],
  submitLabel = 'Create',
): Promise<void> {
  await page.goto(`${dashboardUrl}/#/${route}`, { waitUntil: 'domcontentloaded' });
  await waitForContent(page);
  for (const field of fields) {
    await type(page, field.label, field.value);
  }
  await click(page, submitLabel);
  await waitForContent(page);
}

/**
 * Assert a value appears on the current SDUI listing page.
 *
 * @param page - The Playwright page.
 * @param value - The text expected somewhere in the listing.
 * @param timeoutMs - How long to wait for it.
 */
export async function verifyInList(page: Page, value: string, timeoutMs = 10_000): Promise<void> {
  await waitForContent(page, timeoutMs);
  await waitForText(page, value, timeoutMs);
  const visible = await texts(page);
  if (!visible.some((t) => t.toLowerCase().includes(value.toLowerCase()))) {
    throw new Error(`"${value}" is not in the rendered listing`);
  }
}

/**
 * Invoke a row action (a POST alias route) on a row identified by nearby text.
 *
 * @param page - The Playwright page.
 * @param actionLabel - The action control's label.
 * @param rowText - Text identifying the row.
 */
export async function rowAction(page: Page, actionLabel: string, rowText: string): Promise<void> {
  const { clickNearText } = await import('./flutter.js');
  await clickNearText(page, actionLabel, rowText);
  await waitForContent(page);
}
