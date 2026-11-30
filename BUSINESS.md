# Sentin8:E2E-Engine - Business Requirements & Functionality

> Audience: product owners, business analysts, and anyone evaluating what the
> E2E engine **does for the business**. For architecture read `README.md`; for
> wire-level detail read `DESIGN.md`.

## 1. Business Purpose

The engine makes end-to-end confidence a **product of the platform, not of each
team's spare capacity**.

* A new vertical gets a working end-to-end foundation in hours, not weeks.
* A fix to a shared capability reaches every suite at once, by version bump.
* The platform's user-facing promises are proven the same way everywhere, so a
  green vertical run means the same thing as a green platform run.
* Governance rules (no backdoor access, one run per fleet, every test explains
  itself) hold everywhere instead of where someone remembered.

## 2. Business Scope (What the Service Provides)

| Capability | What the business gets |
|---|---|
| Configuration inheritance | Every suite tests the deployment the operator actually booted - never a compiled default |
| CLI provisioning | Org, environment, vertical, app and user setup with a real CLI and real authorization |
| Browser driving | Flutter apps are drivable by the labels a user sees, so tests behave like users |
| Native driving | The same journeys are provable on an Android device through the same engine, with a screenshot and a log captured on every run so a failure is diagnosable without the device |
| Transport-level proofs | Wire contracts and governance rules are provable without a browser, quickly and stably |
| Live narration | A reviewer can watch a run and read the reason for each scenario on screen |
| Integrity guards | A suite physically cannot slip into database access, fleet collisions, or unexplained tests |
| Shared fixes | One release corrects every consumer simultaneously |

**What the service does NOT own (business boundary):**

| Concern | Owning service / team |
|---|---|
| What a vertical's personas and business rules are | the vertical |
| The scenario catalogue and its documentation | the vertical |
| The platform services themselves and their contracts | the platform services |
| Fleet lifecycle (start, stop, upgrade) | Sentin8:Captain / operations |
| Product gaps a suite uncovers (e.g. a missing admin write API) | the owning service's backlog |

## 3. Business Capabilities

| Area | Business rule |
|---|---|
| Configuration | A suite is only allowed to point at the fleet the operator configured; a guessed target is forbidden because it produces meaningless results |
| Provisioning | Setup uses the same permissions and flows a customer or operator would, so setup cannot mask an authorization defect |
| Browser driving | A test proves what a person sees and does, so a passing test is evidence about the user experience |
| Transport | Where a canvas cannot express a contract, the test speaks the application's own transport, so it stays a product test rather than a backdoor |
| Narration | Every scenario states its business consequence, so a failure is diagnosable without an engineer reading code |
| Guards | A suite runs to completion or fails loudly; it never quietly loses its integrity |
| Reuse | A capability is written once and maintained once |

## 4. Business Events (Outbound)

The engine emits no domain events. Its observable outputs are:

| Output | Meaning |
|---|---|
| Guard failure with `file:line: reason` | A suite stopped testing the product |
| Lock refusal naming the holder | A run was protected from disturbing another |
| Coverage failure naming a spec | A scenario does not explain itself |
| Configuration failure naming the searched `.env` | The run could not establish a trustworthy target |

Inbound: none. The engine consumes a booted fleet through the CLI, the browser,
and the application's own BFF transport.

## 5. Business Rules & Invariants

1. A suite must test the fleet the operator booted; a literal fallback target is
   not acceptable.
2. Setup must be earned through real authorization, never injected.
3. A direct database connection or raw service port in a test is a failure.
4. One run per fleet at a time; a second run refuses and names the holder.
5. Every test explains the business consequence of its behaviour being wrong.
6. A missing precondition fails, never skips.
7. No certificate-verification bypass may exist in test code.
8. Shared capability fixes reach every suite by version, not by copy.
9. A vertical-specific need must be expressed as a parameter, never by forking
   the engine.

## 6. Target-User Roles & Use Cases

| Persona | What they do |
|---|---|
| Vertical engineering team | Builds a new end-to-end foundation from the engine and writes only vertical scenarios |
| Platform engineering | Maintains the shared capabilities once and releases them to all suites |
| Release manager | Reads a run as evidence that the platform's promises hold |
| Reviewer / auditor | Watches the narrated run and reads each scenario's stated consequence |
| New joiner | Onboards to end-to-end testing through one documented engine instead of six forked suites |

## 7. KPIs / Success Criteria

| KPI | Target |
|---|---|
| Duplicated fixture code across suites | eliminated - shared substrate lives only in the engine |
| Wire-contract defects caused by copy drift | zero |
| New-vertical onboarding time | hours, measured from enrollment to a first green scenario |
| Fix propagation | one release, all consumers |
| Suites running the integrity guards | all |
| Specs carrying an explanatory subtitle | all |
| Time from a broken shared capability to a fix in every suite | one version bump |

## 8. Dependencies & Reliance on Other Services

| Dependency | Reliance |
|---|---|
| Sentin8:CLI | All setup and device-flow authentication |
| Sentin8:Auth | Sign-in, device flow, the CSRF/session contract |
| Sentin8:BFF | The application's own proxy transport |
| Sentin8:Sys / Sentin8:App | Org, environment, and app-instance provisioning |
| Sentin8:Captain | A booted fleet (never driven by the engine) |
| `@sentin8/site-engine` | Precedent and distribution pattern, not a runtime dependency |

## 9. Acceptance Criteria

1. A suite can consume the engine as a versioned dependency and run unchanged
   behaviourally.
2. A new suite can provision a fleet and drive one scenario with only personas,
   vocabulary, seeds, and a spec.
3. Every consumer runs the no-backdoor guard, the fleet lock, and the subtitle
   coverage guard.
4. The BFF host and its mutation header are correct in every consumer.
5. The tree root resolves correctly from inside a dependency directory.
6. The CLI inherits the fleet TLS posture in every consumer.
7. A broken shared capability is fixed in one release and reaches every suite.
8. Removing a suite's forked substrate removes no capability: the union of what
   the suites do today is preserved.

## 10. Open Business Questions

* Should cross-suite parallelism be a business requirement (faster feedback) or
  is serialisation acceptable? It depends on a platform change to the auth rate
  limiter.
* Should end-to-end coverage of a vertical be a release gate? If yes, the
  subtitle coverage guarantee becomes part of the release definition.
