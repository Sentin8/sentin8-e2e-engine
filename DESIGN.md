# Sentin8:E2E-Engine - Detailed Design Document

> Wire-level construction of the shared end-to-end test engine. Overview in
> `README.md`; the business framing in `BUSINESS.md`.

## 1. Scope & Context

The engine owns the *platform-facing machinery* every end-to-end suite needs to
talk to a booted Sentin8 fleet. It owns nothing that a vertical would recognise
as its own business.

**Owned:**

| Area | Contents |
|---|---|
| Configuration | tree-root `.env` loading, `SENTIN8_DOMAIN` resolution, fleet TLS posture, CLI binary resolution |
| CLI | `sentin8-cli` subprocess runner, JSON envelope parsing, RFC 8628 device-flow sign-in, provisioning helpers (org/env/vertical/app/user) |
| Semantics | Flutter CanvasKit helpers (click, type, wait, texts, scroll), SDUI admin-form drivers |
| Transport | authenticated session handles, the BFF-proxied API client, CSRF sourcing |
| Narration | the `test` export, the live overlay, step captions, subtitle coverage |
| Guards | no-backdoor scan, fleet concurrency lock, subtitle coverage |
| Drivers | the web/Android seam, including the full native leg (device discovery, device-side reachability, loopback port forward, runner/SDK resolution, artefacts) |

**Explicitly NOT owned (delegated to the suite):**

| Concern | Owner |
|---|---|
| Personas and their credentials | the suite |
| Business vocabulary (states, risk classes, app slugs, service leaves) | the suite |
| Seed and listing payloads | the suite |
| The provisioning *graph* (which org/envs/apps/users this vertical needs) | the suite's `global-setup.ts` |
| The specs, and their subtitles | the suite |
| The scenario registry (`SCENARIOS.md`) | the suite |
| App-specific session composition (e.g. a delegation-capable teller session) | the suite, built on the engine's `AuthSession` |

```mermaid
graph TD
    subgraph trust["suite trust boundary"]
        SPEC["specs + subtitles"]
        GSETUP["global-setup<br/>provisioning graph"]
        PERS["personas · vocabulary · seeds"]
    end
    subgraph eng["engine (vertical-agnostic)"]
        CFG["config"]
        CLI["cli"]
        SEM["semantics"]
        TRN["transport"]
        NAR["narrator"]
        GRD["guards"]
    end
    FLEET["booted fleet<br/>captain · ~20 services · PG · Valkey"]
    SPEC --> SEM
    SPEC --> TRN
    SPEC --> NAR
    GSETUP --> CLI
    PERS --> SPEC
    CLI -->|"sentin8-cli subprocess<br/>M2M + device flow"| FLEET
    SEM -->|"browser: Flutter canvas"| FLEET
    TRN -->|"BFF /proxy/{service}/... + x-bff-csrf"| FLEET
    CFG -.->|"SENTIN8_DOMAIN, TLS posture, CLI path"| CLI
    CFG -.-> SEM
    CFG -.-> TRN
```

## 2. Runtime Architecture

```mermaid
graph TD
    subgraph api["public surface (index.ts)"]
        EXP["config · cli · flutter · sdui · session · proxied-api<br/>observer(test) · log · state · guards · drivers"]
    end
    subgraph internals["internal"]
        ENVLOAD["dotenv loader<br/>SENTIN8_REPO_ROOT -> cwd walk-up"]
        DEVFLOW["device-flow<br/>/oauth/device -> browser approve -> /oauth/token"]
        CSRF["GET /auth/session -> csrf token"]
        SEMQ["semantics query engine<br/>bounding-rect resolution"]
        OVERLAY["overlay painter<br/>annotation + logStep"]
        SCAN["backdoor scanner"]
        LOCK["fleet lock (flock)"]
    end
    EXP --> ENVLOAD
    EXP --> DEVFLOW
    EXP --> CSRF
    EXP --> SEMQ
    EXP --> OVERLAY
    EXP --> SCAN
    EXP --> LOCK
```

| Element | Role |
|---|---|
| `config.ts` | Resolves the tree root, loads `.env`, exports `domain()`, `treeRoot()`, `cliBin()`, `fleetTls()`. Fails at load when `SENTIN8_DOMAIN` is absent. |
| `cli.ts` | Spawns `sentin8-cli` with an isolated `HOME`, injects the plane directories and the fleet TLS posture, parses the version-banner-prefixed JSON envelope, exposes `runCli`/`cliDo`/`cliCall`/`signIn`. |
| `flutter.ts` | Flutter CanvasKit semantics primitives. |
| `sdui.ts` | Server-driven-UI admin form drivers built on `flutter.ts`. |
| `session.ts` | `openSession(page|context, appOrigin, persona)` returns an `AuthSession`. |
| `proxied-api.ts` | `ProxiedApi` over `/proxy/{service}/...`, carrying an `AuthSession`. |
| `observer.ts` | The `test` export plus the live overlay. |
| `log.ts` | `logStep` with the timestamp prefix and the caption sink. |
| `state.ts` | The run-scoped state channel (atomic write, `requireState`). |
| `guards.ts` | The three guards, runnable standalone and as a global-setup step. |
| `android.ts` | The full native leg: `E2E_TARGET` selection, device discovery + boot proof, device-side reachability, `adb reverse` for a loopback fleet, patrol/flutter runner + SDK resolution, shared dart-defines, and always-on screenshot + logcat artefacts. `driver.ts` re-exports it. |

### 2.1 Request lifecycle: CLI device-flow sign-in

```mermaid
sequenceDiagram
    autonumber
    participant S as suite global-setup
    participant E as engine cli
    participant C as sentin8-cli
    participant A as Sentin8:Auth
    participant B as browser
    S->>E: signIn(email, password)
    E->>E: read config (tree root, TLS posture)
    E->>C: signup (idempotent)
    C-->>E: ok | already registered (anything else fails loud)
    E->>A: POST /oauth/device (direct, RFC 8628)
    A-->>E: device_code, user_code, verification_uri_complete
    E->>B: open verification_uri_complete
    E->>B: sign in (identifier-first two-step)
    E->>A: POST /oauth/token (poll, honour slow_down)
    A-->>E: access_token, refresh_token
    E->>C: write credentials to isolated HOME
    Note over E,A: failure branch: pending keeps polling,<br/>slow_down adds interval, timeout fails loud
```

### 2.2 Request lifecycle: authenticated proxy call

```mermaid
sequenceDiagram
    autonumber
    participant S as spec
    participant E as engine session
    participant B as app BFF
    participant P as /proxy/{service}
    S->>E: openSession(context, appOrigin, persona)
    E->>B: GET appOrigin (warm TLS mint, retry)
    E->>B: sign in (semantics or DOM by driver)
    E->>B: GET /auth/session
    B-->>E: { csrf_token }
    E-->>S: AuthSession{ page, bff, bffSession, mutationHeaders }
    S->>E: api.get("/v1/tickets")
    E->>P: GET with cookie + x-bff-csrf (mutations)
    P-->>E: JSON
    Note over E,P: 401 -> session expired (fail loud)<br/>403 without csrf -> engine defect
```

### 2.3 The narrator

```mermaid
sequenceDiagram
    autonumber
    participant PW as Playwright
    participant N as engine test fixture
    participant P as every page
    participant S as spec
    PW->>N: test begins (title, annotations)
    N->>N: subtitle = annotation('subtitle') ?? title
    N->>N: id = title.split(':')[0]
    alt overlay enabled
        N->>P: paint card {id, title, story, step, verdict:running}
    end
    S->>N: logStep("...")
    N->>P: repaint step (plumbing filtered)
    PW->>N: test ends
    N->>P: paint verdict passed|failed
    Note over N: coverage guard fails the run when<br/>the subtitle annotation is absent
```

## 3. Data Model

The engine has no database. Its "data model" is the in-memory and on-disk
contracts it hands to a suite.

```mermaid
erDiagram
    SuiteConfig ||--o{ AuthSession : configures
    SuiteConfig {
        string domain
        string treeRoot
        string cliBin
        string fleetPqMode
    }
    AuthSession ||--o{ ProxiedApi : authorizes
    AuthSession {
        string appOrigin
        string bff
        string session
        string bffSession
        string userId
        map mutationHeaders
    }
    ProxiedApi {
        string bffBase
        string serviceLeaf
    }
    SuiteConfig ||--|| RunState : produces
    RunState {
        string runId
        map handoffs
    }
    Narrator ||--|| ScenarioCard : paints
    ScenarioCard {
        string id
        string title
        string story
        string step
        string verdict
    }
```

`RunState` persists to the suite's state file (`.e2e-state.json` by engine
convention; a suite may override the path, never the shape) so serial groups can
hand ids forward. `requireState(name)` throws naming the producer group when a
precondition is missing - it never skips silently.

## 4. API Surface

The engine is a library; "endpoints" here are exported functions grouped by
module. Every export is documented in rustdoc-equivalent style in-source.

| Module | Principal exports | Consumers |
|---|---|---|
| `config` | `domain`, `treeRoot`, `cliBin`, `fleetTls`, `defineE2EConfig` | all suites + `playwright.config.ts` |
| `cli` | `runCli`, `cliDo`, `cliCall`, `signIn`, `provisionOrg`, `provisionEnv`, `enrollVertical`, `provisionUser` | global-setup |
| `flutter` | `click`, `clickNearText`, `type`, `typeByIndex`, `waitForSemantics`, `waitForText`, `waitForContent`, `texts`, `scrollIntoView`, `setCheckbox` | all UI suites |
| `sdui` | `createViaForm`, `verifyInList`, `rowAction` | platform and vertical admin specs |
| `session` | `openSession`, `readAuthSession`, `readBffSession`, `clearRateLimits` | transport suites |
| `proxied-api` | `ProxiedApi` | transport suites |
| `observer` | `test`, `expect`, `logStep` | all suites |
| `state` | `loadState`, `saveState`, `requireState` | serial suites |
| `guards` | `scanBackdoor`, `takeFleetLock`, `assertSubtitles` | CI + global-setup |
| `android` / `driver` | `activeDriver`, `isAndroid`, `androidRunner`, `androidDeviceId`, `attachedDevices`, `deviceCanResolve`, `forwardPort`, `resolveAppOrigin`, `resolvePatrolCli`, `resolveSdkRoot`, `runAndroid` | suites with a native leg |

### 4.1 Event / side-effect flow

```mermaid
flowchart LR
    SPEC["spec drives engine"] -->|"logStep"| CAP["caption sink"]
    CAP --> OVER["overlay repaint"]
    SPEC -->|"guard: no-backdoor"| G1{"violation?"}
    G1 -->|yes| FAIL["run fails<br/>file:line: reason"]
    G1 -->|no| OK["continue"]
    GS["global-setup"] -->|"guard: fleet lock"| L{"lock held?"}
    L -->|no| WAIT["refuse to start<br/>name the holder"]
    L -->|yes| OK
    SPEC -->|"guard: subtitles"| S{"annotation present?"}
    S -->|no| FAIL
```

## 5. Cross-Cutting Concerns

**Configuration.** Resolution order is `SENTIN8_REPO_ROOT` (explicit operator
override) then a cwd walk-up that stops at the first directory containing both
`.env` and `sentin8/`. Module-relative depth is never used: inside `node_modules`
it resolves to the wrong place. `SENTIN8_DOMAIN` must come from the real
environment or that `.env`; there is no fallback literal.

**Fleet TLS posture.** The CLI is a rustls client whose key-exchange offer must
match the fleet's `SENTIN8_TLS_PQ_MODE`. The engine injects the posture variables
into every spawned CLI child, because the operator's Playwright process is not a
fleet boot and carries none of the fleet environment.

**Authentication tiers.** Two distinct paths, both real:

1. *UI sign-in* - the browser drives the hosted sign-in (identifier-first
   two-step) and the engine reads the resulting cookies.
2. *CLI device flow* - RFC 8628 against Auth directly. `/oauth/device` and
   `/oauth/token` cannot traverse the BFF (the CLI has no BFF session), so the
   no-backdoor guard carries an explicit, documented exemption for exactly these
   two paths and for the rate-limiter reset. Every other direct call is a
   violation.

**Tenant resolution.** All hostnames derive from `SENTIN8_DOMAIN`:
`{org}.{domain}`, `auth.{org}.{domain}`, `auth.{env}.{org}.{domain}`,
`{app}.{env}.{org}.{domain}`, and the BFF at `bff.{app}.{env}.{org}.{domain}`.
The BFF prefix is `bff.` - the platform composes `format!("bff.{host}")` and the
BFF strips that prefix when resolving, so a `bff8` variant addresses a host that
does not exist.

**CSRF.** Cookie-authenticated BFF mutations require `x-bff-csrf` equal to the
token published by `GET /auth/session`. Auth's own `X-Sentin8-CSRF` header
belongs to Auth's endpoints, not the BFF. `ProxiedApi` sources the token from the
documented endpoint rather than guessing.

**Origin.** The BFF's origin gate refuses a cookie-authenticated mutation that
carries no `Origin`, and one whose `Origin` is not the host's own app origin
(a browser cannot send one legitimately without an origin, and both same-origin
and cross-origin fetches carry it). A proxied write leaves the browser, so
`ProxiedApi` sends the app runtime origin it derives from the BFF origin
(`appOriginForBff`: `https://bff.{app}.{env}.{org}` becomes
`https://{app}.{env}.{org}`) on every mutation - the same value the console's
own in-page fetch sends. A `GET` needs no `Origin` (the gate allows safe
navigations without it).

**State hand-off.** Serial groups pass ids through the run state file with an
atomic write. A missing id throws naming its producer.

**Graceful failure.** No `NODE_TLS_REJECT_UNAUTHORIZED` flip, ever: the platform
root CA is in the OS trust store and the browser is launched with
`--ignore-certificate-errors` only for in-page `fetch()` to the self-signed
local CA. A rejected certificate is a provisioning defect.

## 6. Failure Modes & Recovery

| Failure | Detection | Behaviour |
|---|---|---|
| `SENTIN8_DOMAIN` unset | config load | Fail before any spec runs, naming the searched `.env` |
| Tree root unresolvable | config load | Fail, listing the walk-up roots probed |
| CLI binary missing | `cliBin()` | Fail, naming every candidate path |
| CLI signup fails (not "already registered") | `signIn` | Fail with the CLI stderr; never fall through to the device flow |
| Device-flow timeout | token poll | Fail naming the endpoint and the last poll response |
| App cert still minting | `openSession` navigation | Retry with bounded backoff, then fail naming the URL |
| CSRF token absent | session open | Fail - a mutation would 403 |
| Cookie mutation with no `Origin` | BFF origin gate | 403 `origin required`; `ProxiedApi` sends the app origin it derives from the BFF origin |
| State precondition missing | `requireState` | Throw naming the producer group |
| Another run holds the fleet | global-setup | Refuse to start, name the holder |
| Backdoor access in a spec | guard scan | Fail with `file:line: reason` |
| Spec missing a subtitle | guard scan | Fail naming the spec |

```mermaid
flowchart TD
    NAV["navigate to tenant app"] --> R{"TLS mint pending?"}
    R -->|yes| W["wait 600ms, retry (max 3)"]
    W --> R
    R -->|still failing| F["fail: name URL + attempt count"]
    R -->|no| OK["proceed"]
```

```mermaid
sequenceDiagram
    autonumber
    participant GS as global-setup
    participant L as fleet lock file
    participant RUN as run
    GS->>L: flock (non-blocking)
    alt acquired
        L-->>GS: held
        GS->>RUN: proceed, release on exit
    else held elsewhere
        L-->>GS: busy
        GS->>GS: read lock metadata, fail naming the holder
    end
```

## 7. Concurrency & Performance Model

The engine spawns no long-lived threads. Per-spec work is one Playwright worker;
the CLI is a short-lived subprocess per call.

```mermaid
graph LR
    PW["Playwright worker (1)"] -->|"await"| SEM["semantics calls"]
    PW -->|"await"| API["proxy calls"]
    GS["global-setup"] -->|"sequential"| CLI["cli calls"]
    GS -->|"memoized warm-up"| WARM["per-service health routes"]
    LOCK["flock"] -.->|"process lifetime"| GS
```

* **Pooling.** No connection pool in the engine; the browser context and the
  `APIRequestContext` are owned by the spec.
* **Memoization.** A suite's TLS warm-up runs once per process; repeated calls
  are no-ops.
* **Backpressure.** Serial groups are serial by contract
  (`test.describe.configure({ mode: 'serial' })`); the engine never introduces
  parallelism of its own.
* **Hot path.** The semantics query resolves bounding rects in-page in a single
  `evaluate` per attempt, then dispatches one synthetic event - the cheapest
  path that a CanvasKit app accepts.

## 8. Invariants, Insecure-Defaults Rejected, Unsafe Rationale

1. **No vertical knowledge.** No engine module names a vertical, a vertical
   scope, or a vertical table. A vertical-specific need becomes a parameter.
2. **Every URL derives from `SENTIN8_DOMAIN`.** A literal domain is a defect.
3. **The tree root is resolved by identity, never by module depth.** A
   `node_modules`-relative resolution is a defect.
4. **The CLI inherits the fleet TLS posture.** A CLI child without it fails
   silently at the TLS layer.
5. **BFF is `bff.` and its mutation header is `x-bff-csrf`.** Any other spelling
   addresses a host or a header that does not exist.
6. **Both guards run for every suite.** Governance a suite can omit is not
   governance.
7. **Every spec carries a subtitle.** The narrator asserts it.
8. **A direct call outside the documented device-flow exemption is a violation.**
9. **No TLS verification bypass in code.** Trust is a deployment property.
10. **State hand-off is atomic and typed by producer.** A missing id fails
    loudly.

**Unsafe rationale.** The semantics path is not `unsafe` Rust; the equivalent
risk is dispatching pointer events at computed coordinates. It is sound under
one invariant: the coordinate is read from the target node's live bounding rect
in the same tick as the dispatch, and zero-size or detached nodes are rejected
before dispatch.

**Insecure defaults rejected.** A hardcoded domain fallback, a
`NODE_TLS_REJECT_UNAUTHORIZED` flip, a `bff8` alias kept "for compatibility",
and a per-suite opt-out of the guards are all rejected as defect classes, not
configuration.

## 9. Testing Strategy

The engine is tested where its behaviour is deterministic; browser truth is
exercised by the consuming suites.

```mermaid
graph TD
    U["unit<br/>config resolution · dotenv parsing · JSON envelope<br/>subtitle extraction · planning of guard scans"]
    I["integration<br/>spawn a stub CLI · lock contention · state atomicity<br/>semantics against a static Flutter page"]
    E["consuming suites<br/>real browser, real fleet, real BFF"]
    U --> I --> E
```

* **Unit** - pure functions: resolution order, `.env` parsing precedence, banner
  stripping, `subtitleOf`, `scenarioId`.
* **Integration** - a stub `sentin8-cli` exercises spawn/parse/exit codes; a
  static page exercises the overlay painter and the semantics query.
* **Not tested here** - tenant journeys, RLS, provisioning convergence: those
  belong to the consuming suites, which run against a live fleet.

## 10. Open Questions

* **Run-scoped rate-limit namespace.** Cross-suite parallelism needs the auth
  limiter keyed per run; until then the fleet lock serialises.
* **A second native suite.** The leg is delivered and generic (one implementation
  serves any suite that passes its app directory, launch activity, targets, and
  log filter). Only one suite drives a native app today, so the generality is
  exercised by one consumer.
* **iOS.** No iOS leg exists. The seam models a `DriverKind` of `web | android`;
  adding `ios` means a new module beside `android.ts`, not a change to the
  selection contract.
* **Visual-diff tier.** Deferred pending pixel stability proof.
