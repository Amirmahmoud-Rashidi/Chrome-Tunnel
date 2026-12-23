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

- `extension/background.js`: Chrome extension service worker and request
  relay.
- `native-host/host.js`: native-messaging host startup and local dispatcher.
- `native-host/core/`: dispatching, relay, header, CORS, and sniffing utilities.
- `native-host/protocols/`: HTTP, HTTPS/TLS, SOCKS5, WebSocket, and PAC handlers.
- `tests/`: unit, integration, and regression tests.

See [Architecture](Architecture.md) for the request flow and trust boundaries.
