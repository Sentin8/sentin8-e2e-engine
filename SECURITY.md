# Security Policy

## Scope

`sentin8-e2e-engine` is a test harness. It runs against a booted Sentin8 fleet
and holds no production credentials. Its security surface is therefore narrow but
real:

- it spawns the `sentin8-cli` binary and a native test runner;
- it drives a browser against a deployment's own hosts;
- it reads the tree-root `.env` for the target configuration.

## Reporting

Report a suspected vulnerability privately to <security@sentin8.dev>. Do not open
a public issue.

## Design rules this package enforces

1. **No TLS verification bypass in code.** The platform root CA is installed in
   the OS trust store; the browser is launched with
   `--ignore-certificate-errors` only because the local CA is self-signed for
   in-page `fetch()`. A rejected certificate is a provisioning defect.
2. **No embedded secrets.** Credentials come from the environment or the tree-root
   `.env`; nothing is committed.
3. **No database or raw-port access.** The `guards` module fails a run that
   imports a database client, a DSN, or a raw service port.
4. **One run per fleet.** The fleet lock prevents two runs from disturbing each
   other's rate-limit windows and tenant state.
