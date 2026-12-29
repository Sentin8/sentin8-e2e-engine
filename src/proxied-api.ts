// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// src/proxied-api.ts - the BFF-proxied HTTP client for protocol-level specs.
//
// A scenario about a WIRE CONTRACT or a GOVERNANCE RULE (an event name, an
// audit family, a tenant-isolation rule) is provable without a browser - and
// driving a canvas to prove "the event name matches the family" is both
// fragile and slow. This client speaks the SAME `/proxy/{service}/...` path the
// apps use, carrying a session a real sign-in produced, so it is the app's own
// transport without the pixels - not a backdoor.
//
// Two rules are encoded here, and they are the ones each suite used to get
// wrong independently (DESIGN.md §5):
//   * the BFF host is `bff.` and never `bff8.`;
//   * a mutation's CSRF header is `x-bff-csrf`, sourced from `GET /auth/session`.

import type { APIRequestContext } from '@playwright/test';
import { CSRF_HEADER, appOriginForBff } from './urls.js';
import type { AuthSession } from './session.js';
import { EngineError } from './errors.js';
import { logStep } from './log.js';

/** One API response. */
export interface ApiResult<T = unknown> {
  /** The HTTP status. */
  status: number;
  /** The parsed JSON body (or the raw text when it was not JSON). */
  body: T;
  /** Whether the status is in the 2xx range. */
  ok: boolean;
}

/**
 * One proxied service client, bound to a session and a service leaf.
 *
 * `serviceLeaf` is the enrolled leaf WITHOUT the vertical prefix (`ticket`,
 * `cmdb`, ...) - the exact segment the apps use in `/proxy/{leaf}/...`.
 */
export class ProxiedApi {
  private readonly request: APIRequestContext;
  private readonly bffBaseUrl: string;
  private readonly csrf: string;
  private readonly serviceLeaf: string;

  private constructor(request: APIRequestContext, bffBaseUrl: string, csrf: string, serviceLeaf: string) {
    this.request = request;
    this.bffBaseUrl = bffBaseUrl;
    this.csrf = csrf;
    this.serviceLeaf = serviceLeaf;
  }

  /**
   * Build a client from a live session.
   *
   * The session's own page request context carries the BFF cookie, so the
   * client inherits the exact authentication the browser has - no separate
   * cookie juggling.
   *
   * @param session - The live session.
   * @param serviceLeaf - The service leaf, e.g. `ticket`.
   * @returns The client.
   */
  static forSession(session: AuthSession, serviceLeaf: string): ProxiedApi {
    return new ProxiedApi(session.page.request, session.bff, session.mutationHeaders[CSRF_HEADER] ?? '', serviceLeaf);
  }

  /** The BFF origin this client talks to. */
  get baseUrl(): string {
    return this.bffBaseUrl;
  }

  /** The absolute URL for a proxied path. */
  private proxiedUrl(path: string): string {
    const suffix = path.startsWith('/') ? path : `/${path}`;
    return `${this.bffBaseUrl}/proxy/${this.serviceLeaf}${suffix}`;
  }

  /**
   * Perform one proxied request.
   *
   * @param method - The HTTP method.
   * @param path - The path within the service (e.g. `/v1/tickets`).
   * @param body - An optional JSON body.
   * @returns The response.
   */
  private async call<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    // Every mutation carries the CSRF token; the double-submit rule applies to
    // every mutating request, Bearer auth included.
    if (method !== 'GET' && method !== 'HEAD') {
      if (!this.csrf) {
        throw new EngineError(
          'mutate through the proxy',
          `${method} ${path}: the session carries no CSRF token`,
          'the session was opened without a CSRF fetch - a mutation would be refused',
        );
      }
      headers[CSRF_HEADER] = this.csrf;
      // The BFF origin gate refuses a cookie-authenticated mutation with no
      // `Origin` (and one that is not the host's own app origin). A proxied
      // write leaves the browser, so the client supplies the app origin the
      // session was opened on - what the console's own in-page fetch sends.
      headers.origin = appOriginForBff(this.bffBaseUrl);
    }
    if (body !== undefined) headers['content-type'] = 'application/json';

    const res = await this.request.fetch(this.proxiedUrl(path), {
      method,
      headers,
      data: body === undefined ? undefined : JSON.stringify(body),
      failOnStatusCode: false,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      // Not JSON - keep the raw text.
    }
    logStep(`${method} ${this.serviceLeaf}${path} -> ${res.status()}`, 'api');
    return { status: res.status(), body: parsed as T, ok: res.ok() };
  }

  /** GET a path. */
  get<T = unknown>(path: string): Promise<ApiResult<T>> {
    return this.call<T>('GET', path);
  }

  /** POST JSON to a path. */
  post<T = unknown>(path: string, body?: unknown): Promise<ApiResult<T>> {
    return this.call<T>('POST', path, body);
  }

  /** PUT JSON to a path. */
  put<T = unknown>(path: string, body?: unknown): Promise<ApiResult<T>> {
    return this.call<T>('PUT', path, body);
  }

  /** DELETE a path. */
  delete<T = unknown>(path: string): Promise<ApiResult<T>> {
    return this.call<T>('DELETE', path);
  }
}
