# Sentin8:E2E-Engine

> The shared end-to-end test engine for every Sentin8 suite - the platform's own
> `sentin8-e2e` and every vertical's suite (`bank8-e2e`, `serv8-e2e`,
> `openfin8-e2e`, `email8-e2e`). For the wire-level construction read
> `DESIGN.md`; for the business framing read `BUSINESS.md`.

**Website: [sentin8.dev](https://sentin8.dev/)** - the platform overview, the security model, and every service reference.

## 1. Summary

Sentin8:E2E-Engine is a versioned npm library - consumed exactly like
`@sentin8/site-engine` (`"@sentin8/e2e-engine": "github:Sentin8/sentin8-e2e-engine#e2e-engine-v1.0.0"`) -
that owns the *how to talk to the platform* half of every end-to-end suite:
tree-root configuration, the `sentin8-cli` subprocess runner, Flutter CanvasKit
semantics, authenticated sessions, the BFF-proxied API client, the live run
narrator, and the integrity guards.

A suite keeps only *what to assert*: personas, domain vocabulary, seed
payloads, the provisioning graph, and the specs themselves.

## 2. Motivation

Six suites grew up independently and forked the same substrate. The measured
state before this engine:

| Problem | Evidence |
|---|---|
| 72% of fixture code is duplicated | 13,918 of 19,204 lines across six suites |
| Forks produce wrong wire contracts | `openfin8` calls `/proxy/sys8/...` and sends `x-bff8-csrf` - neither exists in `sentin8-bff`; `bank8` sends Auth's `X-Sentin8-CSRF` on BFF mutations |
| Forks produce wrong hostnames | `bank8`/`openfin8` build `https://bff8.{app}...`; the platform composes `format!("bff.{host}")` |
| A fix in one suite never reaches the others | `BANK8E2E-IDFIRST1` - bank8 shipped a broken sign-in months after the platform fixed it |
| Governance is optional | the no-backdoor guard exists only in `serv8`; the fleet lock only in `sentin8` |
| The flagship suite lacks narration | `sentin8-e2e` has 0 subtitles and no observer; `serv8` has 117 |
| New verticals pay a 2-4k-line entry tax | `serv8` and `wallet8` each re-derived it |

Every one of those is a consequence of *copying* rather than *depending*.

## 3. Architecture & High-Level Design

The engine is layered so that a suite composes only the tiers it needs. Nothing
in the engine knows a vertical's name.

```mermaid
graph TD
    subgraph engine["@sentin8/e2e-engine"]
        CFG["config<br/>tree-root .env (repo-root or cwd walk-up)"]
        GOV["guards<br/>no-backdoor · fleet lock · subtitle coverage"]
        CLI["cli<br/>sentin8-cli runner · device flow · provisioning"]
        T1["tier 1 semantics<br/>flutter · sdui"]
        T2["tier 2 transport<br/>session · proxied-api"]
        RUN["run narrator<br/>observer · log · states"]
        DRV["android leg<br/>device · patrol · artefacts"]
    end
    PLAT["sentin8-e2e<br/>platform user-truth"]
    BANK["bank8-e2e"]
    SERV["serv8-e2e"]
    OPEN["openfin8-e2e"]
    MAIL["email8-e2e"]
    PLAT --> engine
    BANK --> engine
    SERV --> engine
    OPEN --> engine
    MAIL --> engine
```

Tier 1 (semantics) and tier 2 (transport) are independent: `openfin8` uses tier
2 plus the narrator, `sentin8` uses tier 1 plus SDUI helpers, `bank8` and
`serv8` use both. No suite is forced into a shape it does not drive.

## 4. Key Traits and Data Structures

* `SuiteConfig` - the resolved run configuration: `domain`, `treeRoot`,
  `cliBin`, `fleetTls`. Built once from the tree-root `.env`, never from a
  literal.
* `AuthSession` - one signed-in principal on one app instance:
  `{ page, bff, session, bffSession, userId, mutationHeaders, close }`. The
  caller supplies *which app* and *which persona*; the engine owns the mechanics.
* `ProxiedApi` - the app's own `/proxy/{service}/...` transport carrying that
  session, with the `x-bff-csrf` header sourced from `GET /auth/session`.
* `Flutter` helpers - `click`, `type`, `wait`, `texts`, plus `sdui*` form
  drivers, all parameterised by the semantics label the app renders.
* `Narrator` - the `test` export: Playwright's own `test` plus the live overlay,
  reading each test's `subtitle` annotation and its `logStep` captions.

## 5. Rationale, Trade-offs, and Alternatives

**Why a library and not a monorepo.** The suites are separate git repositories
in separate organisations (`Sentin8/*`, `Bank8-dev/*`, `serv-8/*`). A shared
workspace cannot span them. A versioned dependency can - and the tree already
does this for the docs sites via `@sentin8/site-engine`.

**Why two tiers rather than one "harness".** The suites are not variations of a
single approach - each is missing something another has (`serv8` has no session
type; `sentin8` has no API client; `bank8` has no SDUI helpers). A single
harness would force the union on every suite or delete working capability.
Composable tiers let each suite take exactly what it drives.

**Why `SENTIN8_REPO_ROOT` plus a cwd walk-up, never `import.meta.dirname`.**
Inside `node_modules` a module-relative path resolves to the wrong place. The
tree root is an operator anchor (the fleet's own `.env` lives there, beside the
`*.sh` scripts that already treat it as such), so it is resolved by identity,
not by file depth.

**Rejected: an npm-published package.** Registry publishing adds a release lane
and a trust surface for zero benefit; the git-tag dependency matches every other
shared library in the tree.

**Rejected: keeping the guards per-suite.** Governance that a suite can silently
omit is not governance. Both guards move into the engine and run unconditionally.

## 6. Internal Implementation & Invariants

* **Invariants.** See `DESIGN.md` §8. The load-bearing ones: no vertical name in
  the engine; every URL derived from `SENTIN8_DOMAIN`; every suite runs the same
  guards; a missing precondition fails loudly.
* **Unsafe rationales.** The browser-driving path dispatches synthetic pointer
  events at semantics-node coordinates because Flutter CanvasKit renders text to
  a canvas rather than the DOM. The coordinates are derived from live bounding
  rects, so no invariant beyond "the node is visible" is assumed.
* **Native leg.** Playwright cannot drive a native app, so the engine spawns the
  platform runner (patrol or `flutter test integration_test`) against an attached
  device and owns everything around it: device discovery and boot proof, a
  device-side reachability probe, the `adb reverse` that makes a loopback fleet
  work, runner and SDK resolution, the shared dart-defines, and the always-on
  screenshot + logcat artefacts. A suite passes its app directory, launch
  activity, targets, and log filter - nothing else.
* **Subtitle coverage.** The narrator's coverage guard fails a run when a spec
  carries no `subtitle` annotation - the convention is enforced by the engine,
  not left to review.

## 7. Unresolved Questions / Future Designs

* Cross-suite parallelism on one fleet - the fleet lock serialises today; a
  per-run Valkey namespace would allow overlap. Deferred: it needs a platform
  change (run-scoped rate-limit prefixes), not an engine change.
* A visual-diff tier for the SDUI pages. Deferred: the design-system doc owns the
  rendering contract, and pixel stability across PQ-certificate boot noise is
  not yet proven.
