// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/urls.ts - the single place every suite hostname is derived.
//
// Every URL derives from the platform root domain. Nothing here accepts a
// literal hostname, and nothing guesses a fallback: a wrong hostname addresses
// a vhost that does not exist, so the failure surfaces as a mysterious
// connection error rather than a configuration mistake (DESIGN.md §5).
//
// The BFF prefix is `bff.` and nothing else. The platform composes
// `format!("bff.{host}")` when it registers an app instance's BFF hostname, and
// the BFF strips that same prefix when it resolves a request, so a `bff8`
// variant would address a host the platform never creates (DESIGN.md §8
// invariant 5).

import { domain as platformDomain } from './env.js';

/** The uniform platform hostname hierarchy's fixed parts. */
const SYS_ORG = 'sys';
const OPS_ENV = 'ops';

/**
 * Platform service hostnames are `{service}.ops.sys.{domain}`.
 *
 * @param service - The service subdomain leaf, e.g. `auth`, `sys`, `bus`.
 * @param root - The platform root domain (defaults to the configured one).
 * @returns The service's absolute URL.
 *
 * @example
 * ```ts
 * serviceUrl('auth'); // https://auth.ops.sys.local.sentin8.dev
 * ```
 */
export function serviceUrl(service: string, root: string = platformDomain()): string {
  return `https://${service}.${OPS_ENV}.${SYS_ORG}.${root}`;
}

/**
 * The platform Auth issuer host.
 *
 * @param root - The platform root domain.
 * @returns The platform Auth URL.
 */
export function platformAuthUrl(root: string = platformDomain()): string {
  return serviceUrl('auth', root);
}

/**
 * A tenant org's domain: `{org-slug}.{SENTIN8_DOMAIN}`.
 *
 * Note the shape: no `.local` label, no env segment. `sys org create` stores the
 * org's `custom_domain` VERBATIM, so a short literal like `ibank.local` is
 * persisted as-is and resolves nowhere; the canonical form is the slug appended
 * to the platform domain.
 *
 * @param orgSlugOrDomain - The org slug, or an already-qualified domain.
 * @param root - The platform root domain.
 * @returns The tenant org domain.
 */
export function orgDomain(orgSlugOrDomain: string, root: string = platformDomain()): string {
  return orgSlugOrDomain.includes('.') ? orgSlugOrDomain : `${orgSlugOrDomain}.${root}`;
}

/**
 * A tenant's customer-journey auth URL: `https://auth.{org-domain}`.
 *
 * @param orgSlugOrDomain - The org slug or qualified domain.
 * @param root - The platform root domain.
 * @returns The tenant auth URL.
 */
export function tenantAuthUrl(orgSlugOrDomain: string, root: string = platformDomain()): string {
  return `https://auth.${orgDomain(orgSlugOrDomain, root)}`;
}

/**
 * A tenant's staff-journey auth URL: `https://auth.{env}.{org-domain}`.
 *
 * @param orgSlugOrDomain - The org slug or qualified domain.
 * @param envSlug - The environment slug (defaults to `staff`).
 * @param root - The platform root domain.
 * @returns The staff auth URL.
 */
export function staffAuthUrl(
  orgSlugOrDomain: string,
  envSlug = 'staff',
  root: string = platformDomain(),
): string {
  return `https://auth.${envSlug}.${orgDomain(orgSlugOrDomain, root)}`;
}

/**
 * An installed app instance's runtime URL: `https://{app}.{env}.{org-domain}`.
 *
 * @param appSlug - The app instance subdomain, e.g. `example-desk`.
 * @param envSlug - The environment slug.
 * @param orgSlugOrDomain - The org slug or qualified domain.
 * @param root - The platform root domain.
 * @returns The app runtime URL.
 */
export function appUrl(
  appSlug: string,
  envSlug: string,
  orgSlugOrDomain: string,
  root: string = platformDomain(),
): string {
  return `https://${appSlug}.${envSlug}.${orgDomain(orgSlugOrDomain, root)}`;
}

/**
 * An installed app instance's BFF proxy URL: `https://bff.{app}.{env}.{org}`.
 *
 * This is the ONLY BFF hostname shape. The platform composes `bff.{host}` and
 * the BFF strips the same prefix when resolving, so any other spelling
 * (`bff8.`) addresses a host that does not exist (DESIGN.md invariant 5).
 *
 * @param appSlug - The app instance subdomain.
 * @param envSlug - The environment slug.
 * @param orgSlugOrDomain - The org slug or qualified domain.
 * @param root - The platform root domain.
 * @returns The app's BFF proxy URL.
 */
export function appBffUrl(
  appSlug: string,
  envSlug: string,
  orgSlugOrDomain: string,
  root: string = platformDomain(),
): string {
  return `https://bff.${appSlug}.${envSlug}.${orgDomain(orgSlugOrDomain, root)}`;
}

/**
 * The platform Admin UI (Dash) URL.
 *
 * @param root - The platform root domain.
 * @returns The Dash URL.
 */
export function dashUrl(root: string = platformDomain()): string {
  return serviceUrl('dash', root);
}

/**
 * The BFF session cookie name the app proxies with.
 *
 * Cookie-authenticated BFF MUTATIONS additionally require the CSRF header
 * {@link CSRF_HEADER} carrying the token published by `GET /auth/session`.
 */
export const BFF_SESSION_COOKIE = 'bff-session';

/** The header a BFF mutation must carry, sourced from `GET /auth/session`. */
export const CSRF_HEADER = 'x-bff-csrf';

/** The Auth session cookie a browser sign-in leaves behind. */
export const AUTH_SESSION_COOKIE = '__session';

/** The CSRF header Auth's OWN endpoints use (distinct from {@link CSRF_HEADER}). */
export const AUTH_CSRF_HEADER = 'X-Sentin8-CSRF';

/**
 * The origin a cookie-authenticated BFF MUTATION presents in its `Origin`
 * header.
 *
 * The BFF's origin gate refuses a credentialed mutation with no `Origin` (a
 * browser cannot send one legitimately without an origin, and same-origin and
 * cross-origin fetches both carry it), and refuses an `Origin` that is not the
 * host's own app origin. A proxied write leaves the browser, so the suite
 * supplies the app origin the session was opened on - the same value the
 * console's own in-page fetch sends.
 *
 * @param bff - The app's BFF proxy origin (`https://bff.{app}.{env}.{org}`).
 * @returns The app runtime origin (`https://{app}.{env}.{org}`).
 */
export function appOriginForBff(bff: string): string {
  return bff.replace(/^https:\/\/bff\./, 'https://');
}
