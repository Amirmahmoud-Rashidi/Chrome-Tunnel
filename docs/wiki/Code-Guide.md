# Code Guide

This page maps the source tree to its job in a request. For the high-level
design and trust boundaries, see [Architecture](Architecture.md).

## Follow one HTTP request

1. A client such as `curl` opens a TCP connection to `127.0.0.1:8765`.
2. `native-host/host.js` starts the native messaging bridge and creates the
   dispatcher. `native-host/core/dispatcher.js` owns the listening socket.
3. `native-host/core/sniffer.js` reads the first bytes. A SOCKS5 version byte
   (`0x05`) goes to the SOCKS5 handler; other traffic is handed to Node's HTTP
   server.
4. The selected handler validates/parses the request and calls the relay
   function supplied by the dispatcher.
5. `native-host/core/relay.js` assigns an ID, removes hop-by-hop headers,
   tracks the pending request, and sends the job to the extension. It matches
   later response messages by ID and applies inactivity timeouts.
6. `native-host/native-messaging.js` transports length-prefixed JSON between
   Chrome and Node. If a message is too large, `native-host/chunking.js` splits
   it into bounded parts.
7. `extension/background.js` checks the message, queues work under its
   concurrency limit, calls Chrome's `fetch()`, and sends response headers,
   body chunks, completion, or an error back to the host.
8. The relay resolves the waiting handler, which writes the status, headers,
   and response body to the local client.

HTTPS adds local TLS termination between steps 3 and 4. WebSocket requests
switch from the HTTP handshake to a long-lived session after the `101`
response; frame data then follows the WebSocket relay rather than the ordinary
HTTP response path.

## Source map

| Path | Responsibility | Start here when... |
| --- | --- | --- |
| `extension/background.js` | MV3 service worker; native connection, HTTP `fetch()`, streaming, queue/timeouts, and upstream WebSockets | Chrome behavior, fetch/stream errors, service-worker reconnects, or extension-side limits change |
| `native-host/host.js` | Process startup, dispatcher wiring, host error logging, and native-message routing | Startup, registration, process lifecycle, or top-level wiring changes |
| `native-host/native-messaging.js` | Four-byte little-endian length prefix, JSON parsing, stdin/stdout | Chrome-to-host message framing or broken-pipe behavior changes |
| `native-host/chunking.js` | Splitting/reassembly and bounds for messages larger than the native-message budget | Large request/response bodies or chunk limits change |
| `native-host/core/dispatcher.js` | Local listener, protocol-handler wiring, WebSocket target routing, listen retries | A new connection path or handler registration is needed |
| `native-host/core/sniffer.js` | Selects SOCKS5 versus HTTP-family handling from initial socket bytes | Initial protocol detection or socket handoff changes |
| `native-host/core/relay.js` | Request IDs, extension response matching, streaming callbacks, timeouts, WebSocket sessions | Shared extension relay behavior or deadlines change |
| `native-host/core/headers.js`, `cors.js` | Shared header filtering and CORS behavior | Header forwarding or preflight handling changes across protocols |
| `native-host/protocols/http/` | Absolute-form HTTP proxy requests and local PAC/WPAD dispatch | Plain HTTP proxy behavior changes |
| `native-host/protocols/https/` | CONNECT authority validation, local TLS, decrypted HTTP parsing and response framing | HTTPS, certificates, TLS, request parsing, or TLS streaming changes |
| `native-host/protocols/socks5/` | SOCKS5 handshake plus HTTP/TLS/WebSocket handling over the SOCKS connection | SOCKS5 greeting, address parsing, or tunneled request behavior changes |
| `native-host/protocols/ws/` | Upgrade handshake, frame parsing/encoding, and bidirectional session lifecycle | WebSocket frames, close handling, or upgrade behavior changes |
| `native-host/protocols/pac/` | PAC/WPAD script generation and local responses | Proxy auto-configuration or fallback routing changes |
| `native-host/failure-logger.js` | Writes failed request details to `requests-failed.log` | Failure classification or diagnostics change |
| `native-host/install.ps1` | Fills the local manifest and registers the native host on Windows | Developer installation or Chrome native-host registration changes |
| `tests/` | Unit, local integration, and regression coverage | Any behavior changes; see the test map below |

## How to choose where a change belongs

- **One protocol only:** change that protocol handler and its tests.
- **Shared request/response mechanics:** look in `native-host/core/` before
  adding logic to a protocol. The relay and header helpers are used across
  protocols.
- **Browser networking:** change `extension/background.js`; the native host
  still owns the client-facing protocol and response framing.
- **A new local connection type:** add a protocol handler and wire it through
  `core/dispatcher.js`. If its initial bytes are not HTTP or SOCKS5, update
  `core/sniffer.js` as well. A new folder by itself does not make the
  dispatcher recognize a protocol.
- **Large-message framing:** keep `native-host/chunking.js` and the equivalent
  implementation in `extension/background.js` in sync, including limits and
  malformed/duplicate chunk behavior.
- **Logging:** remember that URLs and error messages can include private
  details. Keep logging failure-focused and do not add request bodies,
  credentials, certificates, or unrelated telemetry.

## Test map

Run a focused file with Node's test runner, for example:

```sh
node --test tests/unit/relay.test.cjs
node --test tests/unit/socks5-parser.test.cjs
node --test tests/integration/proxy.test.cjs
```

Useful starting points:

- `tests/unit/extension.test.cjs`: extension-side request and message behavior.
- `tests/unit/native-messaging.test.cjs` and `tests/unit/chunking.test.cjs`:
  framing and large-message handling.
- `tests/unit/relay.test.cjs`: pending requests, stream messages, and timeout
  behavior.
- `tests/unit/socks5-parser.test.cjs` and
  `tests/unit/socks5-handshake.test.cjs`: SOCKS5 frames and handshake.
- `tests/unit/ws-frames.test.cjs` and `tests/unit/ws-protocol.test.cjs`:
  WebSocket frames and proxy session behavior.
- `tests/integration/`: local proxy flows across protocols.
- `tests/regressions/bugs.test.cjs`: regression cases.

After a focused test passes, run `npm test` and `npm run test:syntax`. The
development setup and troubleshooting notes are in [Development](Development.md).
