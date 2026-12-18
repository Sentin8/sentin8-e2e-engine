// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/session.ts - one signed-in principal on one app instance.
//
// THIS is the layer every suite actually needed and each re-derived. Opening a
// session is pure platform mechanics: navigate to the app (absorbing the
// on-demand certificate mint), sign in, then read what the platform published -
// the BFF session cookie and, from `GET /auth/session`, the CSRF token a
// mutation must carry.
//
// The caller supplies WHICH app and WHICH persona; the engine owns the
// mechanics. An app-specific composition (e.g. a staff session whose CIBA
// `act` claim needs a human behind it) is built ON this, never replaces it
// (DESIGN.md §1, §5).

import type { BrowserContext, Page } from '@playwright/test';
import { BFF_SESSION_COOKIE, CSRF_HEADER, appBffUrl, appUrl } from './urls.js';
import { EngineError } from './errors.js';
import { logStep } from './log.js';

/** The minimum a persona must carry to sign in. */
export interface SessionPersona {
  /** The persona's email. */
  email: string;
  /** The persona's password. */
  password: string;
}

/**
 * A live authenticated session on one app instance.
 *
 * Everything a spec needs to act as this principal: the page (cookies attached),
 * the BFF origin, the raw session id, the Auth user id, and the headers a BFF
 * MUTATION must carry.
 */
export interface AuthSession {
  /** The page driving the app, carrying the session cookies. */
  page: Page;
  /** The app's BFF proxy origin (`https://bff.{app}.{env}.{org}`). */
  bff: string;
  /** The Auth session token (`__session`), usable as a Bearer on Auth. */
  session: string;
  /** The BFF session id (`bff-session`). */
  bffSession: string;
  /** The Auth user id behind this session, when resolvable. */
  userId: string;
  /** Headers a BFF mutation must carry (the CSRF token). */
  mutationHeaders: Record<string, string>;
  /** Close the page this session opened. */
  close: () => Promise<void>;
}

/**
 * How to fill the credential step of the hosted sign-in for this app.
 *
 * Injected by the caller because the two transports (Flutter semantics vs real
 * DOM inputs) genuinely differ per deployment, and both are legitimate - the
 * engine must not hard-code one strategy.
 */
export type CredentialStep = (page: Page, persona: SessionPersona) => Promise<void>;

/** Options for {@link openSession}. */
export interface OpenSessionOptions {
  /** The app instance subdomain, e.g. `example-desk`. */
  appSlug: string;
  /** The environment slug. */
  envSlug: string;
  /** The org slug or qualified domain. */
  org: string;
  /** The persona to sign in as. */
  persona: SessionPersona;
  /** Fills the credential step after the email/continue step. */
  credentialStep: CredentialStep;
  /** How many certificate-mint retries to allow (defaults to 3). */
  tlsRetries?: number;
}

/**
 * Navigate to a URL, absorbing the on-demand certificate mint.
 *
 * A fresh run provisions a NEW org domain, so every tenant hostname is new and
 * the ingress mints its leaf on demand. A request that arrives during the mint
 * loses the race; a retry succeeds. This is a real deployment property, not a
 * test defect (DESIGN.md §6).
 *
 * @param page - The Playwright page.
 * @param url - The URL to open.
 * @param retries - How many retries to attempt.
 * @ throws {EngineError} When every attempt fails.
 */
export async function gotoWarm(page: Page, url: string, retries = 3): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      return;
    } catch (err) {
      lastErr = err;
      logStep(`navigate ${url} retry ${attempt + 1}/${retries + 1}`, 'session');
      await page.waitForTimeout(600);
    }
  }
  throw new EngineError(
    'open the app instance',
    `${url}: ${(lastErr as Error)?.message ?? 'unknown'}`,
    'check the app instance is installed and the ingress can mint its certificate',
  );
}

/**
 * Read the Auth session token from a context's cookies.
 *
 * @param context - The browser context.
 * @returns The `__session` value.
 * @throws {EngineError} When the cookie is absent (the sign-in did not complete).
 */
export async function readAuthSession(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === '__session');
  if (!session?.value) {
    throw new EngineError(
      'read the Auth session',
      `no __session cookie; present: ${cookies.map((c) => `${c.name}@${c.domain}`).join(', ') || 'none'}`,
      'the sign-in did not complete - check the credential step',
    );
  }
  return session.value;
}

/**
 * Read the BFF session id from a context's cookies.
 *
 * @param context - The browser context.
 * @returns The `bff-session` value, or an empty string when absent.
 */
export async function readBffSession(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies();
  return cookies.find((c) => c.name === BFF_SESSION_COOKIE)?.value ?? '';
}

/**
 * Fetch the CSRF token a BFF mutation must carry.
 *
 * The token is NOT a cookie: it is minted with the session and published by
 * `GET /auth/session`, which is exactly how the apps obtain it. Sourcing it
 * from that endpoint keeps the engine on the app's own contract rather than
 * guessing (DESIGN.md §5 "CSRF").
 *
 * @param page - A page whose request context carries the BFF session.
 * @param bff - The BFF origin.
 * @returns The CSRF token.
 * @throws {EngineError} When the endpoint returns no token.
 */
export async function fetchCsrfToken(page: Page, bff: string): Promise<string> {
  const res = await page.request.get(`${bff}/auth/session`, { failOnStatusCode: false });
  if (!res.ok()) {
    throw new EngineError(
      'fetch the CSRF token',
      `GET ${bff}/auth/session returned ${res.status()}`,
      'the BFF session is not established - check the sign-in',
    );
  }
  const doc = (await res.json().catch(() => ({}))) as { csrf_token?: string; csrfToken?: string };
  const token = doc.csrf_token ?? doc.csrfToken ?? '';
  if (!token) {
    throw new EngineError(
      'fetch the CSRF token',
      `GET ${bff}/auth/session returned no csrf token`,
      'a mutation without it will be refused - inspect the BFF session response shape',
    );
  }
  return token;
}

/**
 * Open an authenticated session on an app instance.
 *
 * Sequence: navigate (absorbing the mint), run the caller's credential step,
 * read the cookies, then publish the mutation headers. The CSRF token is
 * fetched unconditionally so a read-only spec still gets a correct session
 * object, and a mutation spec cannot silently proceed without one.
 *
 * @param context - The browser context (caller owns it).
 * @param options - The app, org, persona, and credential step.
 * @param rootDomain - The platform root domain (defaults to the configured one).
 * @returns The live {@link AuthSession}.
 * @throws {EngineError} On a failed navigation, sign-in, or token fetch.
 *
 * @example
 * ```ts
 * const session = await openSession(context, {
 *   appSlug: 'example-desk', envSlug: 'staff', org: orgDomain('example-1234'),
 *   persona: Personas.mira, credentialStep: domCredentialStep,
 * });
 * const api = await ProxiedApi.forSession(session, 'ticket');
 * ```
 */
export async function openSession(
  context: BrowserContext,
  options: OpenSessionOptions,
  rootDomain?: string,
): Promise<AuthSession> {
  const page = await context.newPage();
  const origin = appUrl(options.appSlug, options.envSlug, options.org, rootDomain);
  const bff = appBffUrl(options.appSlug, options.envSlug, options.org, rootDomain);

  await gotoWarm(page, origin, options.tlsRetries ?? 3);
  await options.credentialStep(page, options.persona);

  const session = await readAuthSession(context);
  const bffSession = await readBffSession(context);
  if (!bffSession) {
    throw new EngineError(
      'open the app session',
      `no ${BFF_SESSION_COOKIE} cookie after signing in at ${origin}`,
      'the app BFF did not issue a session - check the app instance registration',
    );
  }

  const csrf = await fetchCsrfToken(page, bff);
  const userId = await readUserId(page, bff);

  logStep(`session open: ${options.persona.email} -> ${bff}`, 'session');
  return {
    page,
    bff,
    session,
    bffSession,
    userId,
    mutationHeaders: { [CSRF_HEADER]: csrf },
    close: async () => {
      await page.close();
    },
  };
}

/**
 * Resolve the Auth user id behind a session, when the BFF exposes it.
 *
 * Best-effort: a deployment may not surface the id, in which case the session
 * is still usable for everything except the specs that need the id.
 *
 * @param page - The page carrying the session.
 * @param bff - The BFF origin.
 * @returns The user id, or an empty string.
 */
async function readUserId(page: Page, bff: string): Promise<string> {
  try {
    const res = await page.request.get(`${bff}/auth/session`, { failOnStatusCode: false });
    if (!res.ok()) return '';
    const doc = (await res.json().catch(() => ({}))) as { user_id?: string; userId?: string; sub?: string };
    return doc.user_id ?? doc.userId ?? doc.sub ?? '';
  } catch {
    return '';
  }
}
