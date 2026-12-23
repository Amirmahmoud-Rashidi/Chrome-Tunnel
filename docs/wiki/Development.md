# Development Guide

## Prerequisites

- Node.js 22 or 24 and npm.
- Git.
- Google Chrome and Windows for installing and exercising the registered
  native-messaging host end to end. The syntax, unit, and local integration
  test suites can also run on supported Node.js environments without
  registering the host in Chrome.

## Get the code ready

Clone your fork or a local checkout, then install the locked native-host
dependency without running lifecycle scripts:

```sh
npm ci --prefix native-host --ignore-scripts --no-audit --no-fund
```

The test workflow uses the same command. The root `npm install` also installs
the native-host dependency through a postinstall script, but the command above
is more explicit and avoids unrelated lifecycle scripts during development.

## Run checks

Run all tests:

```sh
npm test
```

Or run a focused suite:

```sh
npm run test:core
npm run test:regressions
npm run test:syntax
```

The CI workflow runs syntax, core, and regression checks on Windows and Ubuntu
with Node.js 22 and 24. Add focused regression coverage for behavior your
change fixes.

## Explore the code

- [Code guide](Code-Guide.md): detailed responsibilities and a map from
  common changes to source files and tests.
- [Architecture](Architecture.md): request flow and trust boundaries.
- `extension/background.js`: Chrome service worker, upstream `fetch()`,
  WebSocket sessions, timeouts, and native-message handling.
- `native-host/host.js` and `native-host/native-messaging.js`: host startup and
  Chrome's length-prefixed JSON message protocol.
- `native-host/core/`: socket dispatch, protocol sniffing, request/response
  relay, header handling, and CORS helpers.
- `native-host/protocols/`: HTTP, HTTPS/TLS, SOCKS5, WebSocket, and PAC handlers.
- `tests/unit/`, `tests/integration/`, and `tests/regressions/`: focused
  behavior tests, local end-to-end paths, and cases for previously fixed bugs.

## A practical change workflow

1. Trace the request from the local socket, through the native relay, to the
   extension and back. Decide which layer owns the behavior before editing.
2. Find the nearest test file under `tests/unit/` or `tests/integration/`.
   Extend that test for a behavior change; put a previously fixed bug's
   reproducer in `tests/regressions/bugs.test.cjs`.
3. Keep protocol-specific logic in its `native-host/protocols/<name>/`
   directory. Put behavior shared by multiple protocols in `native-host/core/`
   rather than copying it.
4. Run the focused test file while iterating, then run `npm test` and
   `npm run test:syntax` before submitting.
5. Review the diff for changes to data flow, TLS trust, framing limits,
   timeouts, error handling, and logging. Redact any logs before sharing.

For example, a change to SOCKS5 greeting parsing belongs first in
`native-host/protocols/socks5/parser.js` and its parser/handshake tests; a
change to native message framing belongs in both `native-host/chunking.js`
and the matching helpers in `extension/background.js`.

## Troubleshooting during development

- Check `native-host/host-error.log` for startup or dispatcher failures.
- Check `native-host/requests-failed.log` for failed relays, TLS errors,
  extension errors, and HTTP error statuses. These entries can contain
  sensitive URLs; redact them before sharing.
- Inspect the service worker console from `chrome://extensions` for extension
  connection and fetch errors.
- Confirm Chrome was fully restarted after native-host registration and that
  the extension ID in the native host manifest matches the unpacked extension.
